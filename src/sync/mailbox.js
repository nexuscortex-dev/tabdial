// Unified v2 "state mailbox" sync orchestrator (Layer 3).
// Strict unidirectional DAG: mailbox.js -> {site, webdav, browser}.js (zero cycles).
import { applyRemoteEntities, getEntities, getMeta, patchMeta, updateChannelCursor } from '../repo.js';
import { getBlobRecord, withWebLock } from '../db/idb.js';
import { collectReferencedCids, isSyncableEntity } from '../model/crdt.js';
import { sha256Hex } from '../model/crypto.js';
import { createSiteAdapter, joinSyncCode, siteAllowed, startSyncCode, stopSyncCode, SYNC_DATA } from './site.js';
import { connectWebDav, createWebDavAdapter, getWebDav } from './webdav.js';
import { createBrowserAdapter, ensureBrowserWall } from './browser.js';

export { SYNC_DATA, siteAllowed };
export const SYNC_CHANNELS = Object.freeze(['off', 'browser', 'sync_code', 'webdav']);

const canon = (v) => (Array.isArray(v) ? `[${v.map(canon).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}` : JSON.stringify(v));

export function filterPersonalEntities(entitiesMap) {
  const out = {};
  for (const [k, e] of Object.entries(entitiesMap || {})) {
    if (isSyncableEntity(k, e)) out[k] = e;
  }
  return out;
}

export async function digestEntities(entitiesMap) {
  return sha256Hex(canon(filterPersonalEntities(entitiesMap)));
}

function mergeBlobQueue(existing, missingRemote, missingLocal, liveCids, initialized, now) {
  const map = new Map();
  for (const entry of Array.isArray(existing) ? existing : []) {
    if (!entry?.cid || !entry?.dir) continue;
    if (initialized && liveCids && !liveCids.has(entry.cid)) continue;
    map.set(`${entry.dir}:${entry.cid}`, entry);
  }
  for (const cid of missingRemote || []) {
    if (cid) map.set(`up:${cid}`, map.get(`up:${cid}`) || { cid, dir: 'up', reason: '', at: now });
  }
  for (const cid of missingLocal || []) {
    if (cid) map.set(`down:${cid}`, map.get(`down:${cid}`) || { cid, dir: 'down', reason: '', at: now });
  }
  return [...map.values()];
}

export async function runMailboxLoop(adapter, {
  now = Date.now(),
  channel = adapter?.channel || 'custom',
  spaceId,
  forcePush = false,
  maxRetries = 4,
  lock = true,
  skipBlobs = false,
} = {}) {
  const exec = async () => {
    if (typeof adapter?.beforeSync === 'function') {
      const gate = await adapter.beforeSync({ now });
      if (!gate?.ok) return gate || { ok: false, code: 'blocked' };
    }
    const sid = spaceId || adapter.spaceId || channel;
    const cKey = `${channel}:${sid}`;
    const meta = await getMeta();
    const cursor = meta.cursors?.[cKey] || { version: 0, etag: '', digest: '', initialized: false };

    const digestFor = (entities) => (typeof adapter?.digestOf === 'function' ? adapter.digestOf(entities) : digestEntities(entities));
    let localPersonal = filterPersonalEntities(await getEntities());
    const read = await adapter.read({ meta, cursor, now });
    if (!read?.ok) return { ok: false, code: read?.code || 'read-failed', error: read?.error, status: read?.status, pausedAuth: read?.pausedAuth };
    if (read.incomplete) {
      // Incomplete remote frame/chunks: abort immediately and release lock without pushing.
      return { ok: true, channel, spaceId: sid, incomplete: true, wrote: false, changed: false, wallRecovered: Boolean(read.wallRecovered) };
    }

    let remoteVersion = read.version ?? cursor.version ?? 0;
    let remoteEtag = read.etag ?? cursor.etag ?? '';
    let remoteDigest = cursor.digest || '';
    let changed = false;
    let upgraded = false;
    let missingRemote = [];
    let forceWrite = Boolean(forcePush || read.forceWrite);
    let initialized = Boolean(cursor.initialized);

    let effectiveRemote = read.entities ? filterPersonalEntities(read.entities) : null;
    if (read.legacy) {
      const up = await adapter.upgrade(read, { localEntities: localPersonal, meta, now });
      if (!up?.ok) return { ok: false, code: up?.code || 'upgrade-failed', error: up?.error, status: up?.status, pausedAuth: up?.pausedAuth };
      upgraded = true;
      remoteVersion = up.version;
      effectiveRemote = filterPersonalEntities(up.entities);
      missingRemote = up.missingRemote || [];
      initialized = true;
    }

    if (effectiveRemote) {
      remoteDigest = await digestFor(effectiveRemote);
      const incoming = typeof adapter.mergeRemote === 'function' ? adapter.mergeRemote(localPersonal, effectiveRemote) : effectiveRemote;
      const applied = await applyRemoteEntities(incoming, { now, channel, spaceId: sid, version: remoteVersion, etag: remoteEtag });
      changed = Boolean(applied?.changed);
      initialized = true;
      await updateChannelCursor(channel, sid, { version: remoteVersion, etag: remoteEtag, ...(!read.partial && { digest: remoteDigest }), initialized: true, syncedAt: now, ...(read.cursorPatch || {}) });
      localPersonal = filterPersonalEntities(await getEntities());
    } else if (read.empty) {
      remoteDigest = '';
      initialized = true;
      await updateChannelCursor(channel, sid, { version: 0, etag: '', digest: '', initialized: true, syncedAt: now, ...(read.cursorPatch || {}) });
    }

    let localDigest = await digestFor(localPersonal);
    let wrote = false;
    let quotaExceeded = false;
    let quotaInfo = null;
    const shouldWrite = () => forceWrite || localDigest !== remoteDigest;

    for (let attempt = 0; attempt <= maxRetries && shouldWrite(); attempt++) {
      if (!initialized && !read.empty && !effectiveRemote) break;
      const wres = await adapter.write(localPersonal, { expectedVersion: remoteVersion, etag: remoteEtag, meta, now });
      if (wres?.quotaExceeded) {
        quotaExceeded = true;
        quotaInfo = wres;
        break;
      }
      if (wres?.conflict && wres.entities) {
        const conflictPersonal = filterPersonalEntities(wres.entities);
        remoteVersion = wres.version ?? remoteVersion;
        remoteEtag = wres.etag ?? remoteEtag;
        remoteDigest = await digestFor(conflictPersonal);
        const incoming = typeof adapter.mergeRemote === 'function' ? adapter.mergeRemote(localPersonal, conflictPersonal) : conflictPersonal;
        const applied = await applyRemoteEntities(incoming, { now, channel, spaceId: sid, version: remoteVersion, etag: remoteEtag });
        if (applied?.changed) changed = true;
        localPersonal = filterPersonalEntities(await getEntities());
        localDigest = await digestFor(localPersonal);
        forceWrite = false;
        if (localDigest === remoteDigest) {
          await updateChannelCursor(channel, sid, { version: remoteVersion, etag: remoteEtag, digest: remoteDigest, initialized: true, syncedAt: now });
          break;
        }
        continue;
      }
      if (!wres?.ok) {
        return { ok: false, channel, spaceId: sid, code: wres?.code || 'write-failed', error: wres?.error, status: wres?.status, pausedAuth: wres?.pausedAuth };
      }
      wrote = true;
      if (wres.upgraded) upgraded = true;
      if (wres.entities) {
        const healedPersonal = filterPersonalEntities(wres.entities);
        await applyRemoteEntities(healedPersonal, { now, channel, spaceId: sid, version: wres.version ?? (remoteVersion + 1), etag: wres.etag ?? remoteEtag });
        localPersonal = filterPersonalEntities(await getEntities());
        localDigest = await digestFor(localPersonal);
        changed = true;
      }
      remoteVersion = wres.version ?? (remoteVersion + 1);
      remoteEtag = wres.etag ?? remoteEtag;
      if (!wres.partial) remoteDigest = localDigest;
      missingRemote = [...new Set([...missingRemote, ...(wres.missingRemote || [])])];
      await updateChannelCursor(channel, sid, { version: remoteVersion, etag: remoteEtag, ...(!wres.partial && { digest: remoteDigest }), initialized: true, syncedAt: now });
      break;
    }

    // Track and asynchronously sync missing blobs without ever failing the state write.
    let queue = Array.isArray(meta.missingBlobs) ? meta.missingBlobs : [];
    let blobResult = null;
    if (typeof adapter.syncBlobs === 'function') {
      const liveCids = collectReferencedCids(localPersonal);
      const missingLocal = [];
      for (const cid of liveCids) if (!(await getBlobRecord(cid))) missingLocal.push(cid);
      queue = mergeBlobQueue(meta.missingBlobs, missingRemote, missingLocal, liveCids, initialized, now);
      await patchMeta({ missingBlobs: queue });
      if (!skipBlobs && queue.length) {
        const upIds = queue.filter((q) => q.dir === 'up').map((q) => q.cid);
        const downIds = queue.filter((q) => q.dir === 'down').map((q) => q.cid);
        try {
          blobResult = await adapter.syncBlobs({ missingRemote: upIds, missingLocal: downIds, now });
          const pendingNext = Array.isArray(blobResult?.pending) ? blobResult.pending : [];
          queue = pendingNext.filter((p) => liveCids.has(p.cid));
          await patchMeta({ missingBlobs: queue });
        } catch (err) {
          blobResult = { ok: false, error: err?.message || String(err), pending: queue };
        }
      }
    }

    return {
      ok: true, channel, spaceId: sid, changed, wrote, upgraded,
      version: remoteVersion, wallRecovered: Boolean(read.wallRecovered),
      quotaExceeded, ...(quotaInfo && { quotaInfo }),
      missingBlobs: queue, blobResult,
    };
  };

  return lock ? withWebLock(`tabdial-sync-${channel}`, exec) : exec();
}

export async function getSyncChannel() {
  const meta = await getMeta();
  const active = meta.channel?.active;
  if (SYNC_CHANNELS.includes(active)) return active;
  return meta.pendingSyncChannel ? 'off' : 'browser';
}

export async function setSyncChannel(nextChannel, opts = {}) {
  if (!SYNC_CHANNELS.includes(nextChannel)) throw new TypeError(`Invalid sync channel: ${nextChannel}`);
  const meta = await getMeta();
  const current = SYNC_CHANNELS.includes(meta.channel?.active) ? meta.channel.active : 'off';

  if (nextChannel === 'off') {
    await patchMeta({ channel: { active: 'off', spaceId: '' }, pendingSyncChannel: '' });
    return { ok: true, channel: 'off', pending: false };
  }
  if (nextChannel === 'browser') {
    await patchMeta({ channel: { active: 'browser', spaceId: 'browser' }, pendingSyncChannel: '' });
    return { ok: true, channel: 'browser', pending: false };
  }
  if (nextChannel === 'sync_code') {
    if (opts.create) {
      const started = await startSyncCode(opts);
      if (started.ok && opts.storageSync !== null) await ensureBrowserWall({ storageSync: opts.storageSync, now: opts.now, force: true }).catch(() => {});
      return started;
    }
    if (opts.code) {
      const joined = await joinSyncCode(opts.code, opts);
      if (joined.ok && opts.storageSync !== null) await ensureBrowserWall({ storageSync: opts.storageSync, now: opts.now, force: true }).catch(() => {});
      return joined;
    }
    if (meta.siteCode) {
      await patchMeta({ channel: { active: 'sync_code', spaceId: meta.siteSpace || '' }, pendingSyncChannel: '' });
      if (opts.storageSync !== null) await ensureBrowserWall({ storageSync: opts.storageSync, now: opts.now, force: true }).catch(() => {});
      return { ok: true, channel: 'sync_code', spaceId: meta.siteSpace || '', pending: false };
    }
    // Draft state: do not silently fall back to browser sync while user hasn't entered a code.
    await patchMeta({ pendingSyncChannel: 'sync_code', channel: { active: current, spaceId: meta.channel?.spaceId || '' } });
    return { ok: true, pending: true, pendingSyncChannel: 'sync_code', channel: current };
  }
  if (opts.webdav?.url) {
    const cfg = await connectWebDav({ ...opts.webdav, mode: 'sync' }, { storageLocal: opts.storageLocal, fetchImpl: opts.fetchImpl, baseDelayMs: opts.baseDelayMs });
    if (cfg?.ok === false) return cfg;
    await patchMeta({ channel: { active: 'webdav', spaceId: cfg.stateUrl }, pendingSyncChannel: '' });
    return { ok: true, channel: 'webdav', spaceId: cfg.stateUrl, pending: false };
  }
  const existingDav = await getWebDav({ storageLocal: opts.storageLocal });
  if (existingDav?.stateUrl || existingDav?.fileUrl) {
    const spaceId = existingDav.stateUrl || existingDav.fileUrl;
    await patchMeta({ channel: { active: 'webdav', spaceId }, pendingSyncChannel: '' });
    return { ok: true, channel: 'webdav', spaceId, pending: false };
  }
  await patchMeta({ pendingSyncChannel: 'webdav', channel: { active: current, spaceId: meta.channel?.spaceId || '' } });
  return { ok: true, pending: true, pendingSyncChannel: 'webdav', channel: current };
}

export async function stopSyncCodeChannel(opts = {}) {
  return stopSyncCode(opts);
}

export async function syncNow(opts = {}) {
  const channel = await getSyncChannel();
  if (channel === 'off') return { ok: true, skipped: true, channel: 'off' };
  if (channel === 'sync_code') return runMailboxLoop(createSiteAdapter(opts), opts);
  if (channel === 'webdav') return runMailboxLoop(createWebDavAdapter(opts), opts);
  return runMailboxLoop(createBrowserAdapter(opts), opts);
}
