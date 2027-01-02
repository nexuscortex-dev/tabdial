// Sync Code v2 transport adapter (Layer 3): single-row encrypted mailbox + R2 encrypted blobs.
// Strict DAG: imports only ../repo.js, ../db/{idb,blob-pool,migrate}.js, ../model/{crdt,crypto}.js, ../i18n.js.
import { applyRemoteEntities, getEntities, getMeta, patchMeta, updateChannelCursor } from '../repo.js';
import { getBlobRecord, putBlobRecord } from '../db/idb.js';
import { buildBlobRecord } from '../db/blob-pool.js';
import { prepareNoteBody } from '../db/migrate.js';
import { collectReferencedCids, isSyncableEntity, joinEntitiesMap, mergeRemoteLegacyWithBaseline, migrateLegacyToEntities, SET_SETTING_KEYS } from '../model/crdt.js';
import { base64UrlToBytes, compressBytes, dataUrlToBlob, decompressBytes, deriveLegacyKeys, deriveV2Keys, encodeTextPlainFrame, openBlob, openLegacyPayload, openState, parseCode, generateCode, codeLink, remoteCidOf, sealBlob, sealState, sha256Hex, verifyLocalCid } from '../model/crypto.js';
import { t } from '../i18n.js';

export const SITE_V2 = 'https://nexuscortex.dev/api/tabdial/sync/v2';
export const SYNC_DATA = Object.freeze({ data_collection: ['authenticationInfo', 'bookmarksInfo', 'websiteContent'] });
export const MAX_BLOB_SIZE = 2_097_152;
const LEGACY_BATCH = 64;
const BLOB_GET_BATCH = 64;
const MAX_UPGRADE_RETRIES = 3;
const LEGACY_ID_RE = /^[\w-]{22}$/;
const NAMED_PIC_RE = /<img data-pic="([\w-]{22})">/g;
const SET_KEY_SET = new Set(SET_SETTING_KEYS);
const enc = new TextEncoder();
const decFatal = new TextDecoder('utf-8', { fatal: true });

const filterPersonal = (entities) => Object.fromEntries(Object.entries(entities || {}).filter(([k, e]) => isSyncableEntity(k, e)));
const canon = (v) => (Array.isArray(v) ? `[${v.map(canon).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}` : JSON.stringify(v));
const getSyncStorage = (override) => (override !== undefined ? override : globalThis.chrome?.storage?.sync || null);
const msg = (key, fallback) => { try { return t(key) || fallback; } catch { return fallback; } };

export async function siteAllowed() {
  const perms = globalThis.chrome?.permissions;
  if (!perms?.getAll) return true;
  const all = await perms.getAll();
  return !('data_collection' in (all || {})) || Boolean(await perms.contains(SYNC_DATA));
}

function sniffMime(bytes) {
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47) return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) return 'image/jpeg';
  if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[8] === 0x57 && bytes[9] === 0x45) return 'image/webp';
  if (bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) return 'image/gif';
  const head = new TextDecoder().decode(bytes.subarray(0, Math.min(bytes.length, 64))).trimStart();
  if (/^<svg\b|^<\?xml\b/i.test(head)) return 'image/svg+xml';
  if (/^<[a-z!]/i.test(head)) return 'text/html;charset=utf-8';
  return 'application/octet-stream';
}

async function rawPost(action, body, { baseUrl = SITE_V2, fetchImpl = globalThis.fetch, timeoutMs = 15_000 } = {}) {
  // Hard Firefox data_collection gate: zero outbound HTTP requests if unauthorized.
  if (!(await siteAllowed())) return { ok: false, status: 0, code: 'PAUSED_AUTH', pausedAuth: true, error: 'Sync permission required.' };
  let res;
  try {
    const init = { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body };
    if (timeoutMs > 0 && typeof AbortSignal?.timeout === 'function') init.signal = AbortSignal.timeout(timeoutMs);
    res = await fetchImpl(`${baseUrl}/${action}`, init);
  } catch (err) {
    return { ok: false, status: 0, code: 'offline', error: err?.message || 'Network unavailable' };
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) return { ok: false, status: res.status, code: data.code || `http-${res.status}`, error: data.error || `HTTP ${res.status}`, data };
  return { ok: true, status: res.status, data };
}

const postJson = (action, payload, net) => rawPost(action, JSON.stringify(payload), net);

export async function encodeStatePayload(keys, version, entities) {
  const personal = filterPersonal(entities);
  const compressed = await compressBytes(enc.encode(JSON.stringify({ v: 2, entities: personal })));
  return sealState(keys.stateKey, keys.credentialHash, version, compressed);
}

export async function decodeStatePayload(keys, version, stateBlob) {
  const compressed = await openState(keys.stateKey, keys.credentialHash, version, stateBlob);
  const parsed = JSON.parse(decFatal.decode(await decompressBytes(compressed)));
  if (!parsed || typeof parsed !== 'object' || !parsed.entities || typeof parsed.entities !== 'object') {
    throw new Error(msg('syncUnreadable', 'Unreadable sync state.'));
  }
  return filterPersonal(parsed.entities);
}

async function buildCidMaps(cidKey, localCids) {
  const l2r = new Map();
  const r2l = new Map();
  for (const lcid of new Set(localCids || [])) {
    if (!lcid) continue;
    const rcid = await remoteCidOf(cidKey, lcid);
    l2r.set(lcid, rcid);
    r2l.set(rcid, lcid);
  }
  return { l2r, r2l };
}

async function saveDataUrlBlob(dataUrl, cidMap, now) {
  if (typeof dataUrl !== 'string' || !/^data:/i.test(dataUrl)) return '';
  if (cidMap.has(dataUrl)) return cidMap.get(dataUrl);
  try {
    const built = await buildBlobRecord(dataUrlToBlob(dataUrl), { now });
    await putBlobRecord(built.record);
    cidMap.set(dataUrl, built.cid);
    return built.cid;
  } catch { return ''; }
}

async function fetchLegacyPictures(ids, keys, legacyKeys, net) {
  const out = new Map();
  const uniq = [...new Set((ids || []).filter((id) => LEGACY_ID_RE.test(id)))];
  for (let i = 0; i < uniq.length; i += LEGACY_BATCH) {
    const batch = uniq.slice(i, i + LEGACY_BATCH);
    const res = await postJson('legacy-pictures-get', { credential: keys.credential, ids: batch }, net);
    if (!res.ok) return { ok: false, error: res, pictures: out };
    for (const [id, sealed] of Object.entries(res.data?.pictures || {})) {
      try {
        const val = await openLegacyPayload(legacyKeys.key, sealed);
        if (val !== undefined) out.set(id, val);
      } catch {}
    }
  }
  return { ok: true, pictures: out };
}

function parseLegacyListToGroups(listJson, picVals) {
  const raw = typeof listJson === 'string' ? JSON.parse(listJson) : listJson;
  if (!Array.isArray(raw)) return [];
  const walk = (items) => (items || []).map((row) => {
    if (!Array.isArray(row)) return null;
    if (Array.isArray(row[2])) return { id: row[0], name: row[1] || '', dials: walk(row[2]).filter(Boolean) };
    const [, url = '', title = '', pic = '', ico = ''] = row;
    const picVal = pic && LEGACY_ID_RE.test(pic) ? (picVals.get(pic) || '') : (pic || '');
    const icoVal = ico && LEGACY_ID_RE.test(ico) ? (picVals.get(ico) || '') : '';
    return { id: row[0], url, title, image: typeof picVal === 'string' ? picVal : '', icon: typeof icoVal === 'string' ? icoVal : '' };
  }).filter(Boolean);
  return raw.filter((g) => Array.isArray(g) && Array.isArray(g[2])).map((g) => ({ id: g[0], name: g[1] || '', dials: walk(g[2]) }));
}

function parseLegacyTodos(rows, dues, repeats) {
  const dueMap = new Map(Array.isArray(dues) ? dues.filter((x) => Array.isArray(x) && x.length >= 2) : []);
  const repMap = new Map(Array.isArray(repeats) ? repeats.filter((x) => Array.isArray(x) && x.length >= 2) : []);
  return (Array.isArray(rows) ? rows : []).filter((r) => Array.isArray(r) && typeof r[0] === 'string').map((r) => ({
    id: r[0], text: String(r[3] ?? ''), done: r[4] === 1, pos: Number.isFinite(r[5]) ? r[5] : 0,
    due: String(dueMap.get(r[0]) || ''), repeat: String(repMap.get(r[0]) || ''),
  }));
}

async function readSyncSeenBaseline(storageLocal, spaceHash, picVals) {
  const seen = (await (storageLocal || globalThis.chrome?.storage?.local)?.get?.('syncSeen').catch(() => ({})))?.syncSeen;
  if (!seen || typeof seen !== 'object' || (spaceHash && seen.space !== spaceHash)) return null;
  const settings = seen.look?.theirs && typeof seen.look.theirs === 'object' ? seen.look.theirs
    : (seen.look?.mine && typeof seen.look.mine === 'object' ? seen.look.mine
      : (seen.look && typeof seen.look === 'object' ? Object.fromEntries(Object.entries(seen.look).filter(([k]) => k !== 'setAt')) : {}));
  return {
    groups: seen.list ? parseLegacyListToGroups(seen.list, picVals) : [],
    settings,
    notes: Array.isArray(seen.notes) ? seen.notes.filter((r) => Array.isArray(r) && typeof r[0] === 'string').map((r) => ({ id: r[0], rev: String(r[1] || ''), at: Number(r[2]) || 0, html: String(r[3] || '') })) : [],
    todos: parseLegacyTodos(seen.todos, seen.dues, seen.todoRepeats || seen.repeats),
    stacks: Array.isArray(seen.stacksBase) ? seen.stacksBase : [],
  };
}

async function decodeLegacyV1Payload(v1Payload, keys, legacyKeys, net, now, storageLocal) {
  const doc = await openLegacyPayload(legacyKeys.key, v1Payload);
  if (!doc || typeof doc !== 'object') throw new Error(msg('syncUnreadable', 'Unreadable legacy sync payload.'));
  const rawList = typeof doc.list === 'string' ? JSON.parse(doc.list) : (Array.isArray(doc.list) ? doc.list : []);
  const ids = new Set();
  const walkIds = (items) => {
    for (const row of items || []) {
      if (!Array.isArray(row)) continue;
      if (Array.isArray(row[2])) walkIds(row[2]);
      else { if (LEGACY_ID_RE.test(row[3] || '')) ids.add(row[3]); if (LEGACY_ID_RE.test(row[4] || '')) ids.add(row[4]); }
    }
  };
  for (const g of rawList) if (Array.isArray(g)) walkIds(g[2]);
  for (const n of Array.isArray(doc.notes) ? doc.notes : []) if (Array.isArray(n) && LEGACY_ID_RE.test(n[3] || '')) ids.add(n[3]);
  for (const s of Array.isArray(doc.stacks) ? doc.stacks : []) if (Array.isArray(s) && LEGACY_ID_RE.test(s[2] || '')) ids.add(s[2]);

  const picVals = new Map();
  if (ids.size) {
    const p1 = await fetchLegacyPictures([...ids], keys, legacyKeys, net);
    if (!p1.ok) return { ok: false, ...p1.error };
    for (const [k, v] of p1.pictures) picVals.set(k, v);
    const nested = new Set();
    for (const v of picVals.values()) {
      if (typeof v === 'string' && !v.startsWith('data:')) {
        for (const m of v.matchAll(NAMED_PIC_RE)) if (!picVals.has(m[1])) nested.add(m[1]);
      }
    }
    if (nested.size) {
      const p2 = await fetchLegacyPictures([...nested], keys, legacyKeys, net);
      if (!p2.ok) return { ok: false, ...p2.error };
      for (const [k, v] of p2.pictures) picVals.set(k, v);
    }
  }

  const cidMap = new Map();
  for (const v of picVals.values()) if (typeof v === 'string' && v.startsWith('data:')) await saveDataUrlBlob(v, cidMap, now);
  const groups = parseLegacyListToGroups(rawList, picVals);
  const settings = doc.look && typeof doc.look === 'object' ? Object.fromEntries(Object.entries(doc.look).filter(([k]) => k !== 'setAt')) : {};
  const todos = parseLegacyTodos(doc.todos, doc.dues, doc.repeats);

  const notes = [];
  for (const n of Array.isArray(doc.notes) ? doc.notes : []) {
    if (!Array.isArray(n) || typeof n[0] !== 'string') continue;
    let html = LEGACY_ID_RE.test(n[3] || '') ? (typeof picVals.get(n[3]) === 'string' ? picVals.get(n[3]) : '') : String(n[3] || '');
    html = html.replace(NAMED_PIC_RE, (all, pid) => (typeof picVals.get(pid) === 'string' ? `<img src="${picVals.get(pid)}">` : all));
    const bm = new Map();
    const prep = await prepareNoteBody({ html, cidMap, blobRecords: bm, now });
    let bodyCid = prep.bodyCid;
    if (!bodyCid && (prep.inlineHtml || prep.mediaCids.length)) {
      const built = await buildBlobRecord(enc.encode(prep.inlineHtml), { mime: 'text/html;charset=utf-8', now });
      bm.set(built.cid, built.record);
      bodyCid = built.cid;
    }
    for (const rec of bm.values()) await putBlobRecord(rec);
    notes.push({ id: n[0], rev: String(n[1] || ''), at: Number(n[2]) || 0, html: prep.inlineHtml, bodyCid, mediaCids: prep.mediaCids });
  }

  const stacks = [];
  for (const row of Array.isArray(doc.stacks) ? doc.stacks : []) {
    if (!Array.isArray(row) || typeof row[0] !== 'string') continue;
    const rawStack = LEGACY_ID_RE.test(row[2] || '') ? picVals.get(row[2]) : row[2];
    if (!rawStack) continue;
    try {
      const parsed = typeof rawStack === 'string' ? JSON.parse(rawStack) : rawStack;
      if (parsed && typeof parsed === 'object' && parsed.id) stacks.push(parsed);
    } catch {}
  }

  const legacyObj = { groups, settings, notes, todos, stacks };
  const baseline = await readSyncSeenBaseline(storageLocal, keys.credentialHash, picVals);
  const cidOf = (u) => cidMap.get(u) || '';
  return { ok: true, legacyObj, baseline, cidOf, entities: migrateLegacyToEntities(legacyObj, baseline, now, 'v1-remote', { cidOf }) };
}

export async function syncSiteBlobs(keys, { missingRemote = [], missingLocal = [], now = Date.now(), net = {} } = {}) {
  if (!(await siteAllowed())) return { ok: false, code: 'PAUSED_AUTH', pausedAuth: true, uploaded: [], downloaded: [], failed: [], skipped: [], tampered: [], pending: [] };
  const uploaded = [];
  const downloaded = [];
  const failed = [];
  const skipped = [];
  const tampered = [];
  const pending = [];

  for (const localCid of new Set(missingRemote.filter(Boolean))) {
    const rec = await getBlobRecord(localCid);
    if (!rec?.blob) { skipped.push({ cid: localCid, dir: 'up', reason: 'missing-local' }); continue; }
    const rawBytes = new Uint8Array(await rec.blob.arrayBuffer());
    if (rawBytes.byteLength > MAX_BLOB_SIZE) {
      skipped.push({ cid: localCid, dir: 'up', reason: 'too-large' });
      pending.push({ cid: localCid, dir: 'up', reason: 'too-large', at: now });
      continue;
    }
    const rcid = await remoteCidOf(keys.cidKey, localCid);
    const cipherBytes = await sealBlob(keys.blobKey, keys.credentialHash, rcid, rawBytes);
    if (cipherBytes.byteLength > MAX_BLOB_SIZE) {
      skipped.push({ cid: localCid, dir: 'up', reason: 'too-large' });
      pending.push({ cid: localCid, dir: 'up', reason: 'too-large', at: now });
      continue;
    }
    const frame = encodeTextPlainFrame({ credential: keys.credential, cid: rcid, size: cipherBytes.byteLength }, cipherBytes);
    const res = await rawPost('blob-put', frame, net);
    if (res.ok) uploaded.push(localCid);
    else if (res.status === 413 || res.status === 429) {
      skipped.push({ cid: localCid, dir: 'up', reason: res.code });
      pending.push({ cid: localCid, dir: 'up', reason: res.code, at: now });
    } else if (res.status === 409) {
      failed.push({ cid: localCid, dir: 'up', reason: res.code });
      pending.push({ cid: localCid, dir: 'up', reason: res.code, at: now });
    } else if (res.code === 'stopped') {
      return { ok: false, code: 'stopped', uploaded, downloaded, failed, skipped, tampered, pending };
    } else {
      failed.push({ cid: localCid, dir: 'up', reason: res.code });
      pending.push({ cid: localCid, dir: 'up', reason: res.code, at: now });
    }
  }

  const downList = [...new Set(missingLocal.filter(Boolean))];
  if (downList.length) {
    const { l2r, r2l } = await buildCidMaps(keys.cidKey, downList);
    const allRemote = [...l2r.values()];
    for (let i = 0; i < allRemote.length; i += BLOB_GET_BATCH) {
      const batch = allRemote.slice(i, i + BLOB_GET_BATCH);
      const res = await postJson('blob-get', { credential: keys.credential, cids: batch }, net);
      if (!res.ok) {
        for (const rcid of batch) {
          const lcid = r2l.get(rcid);
          failed.push({ cid: lcid, dir: 'down', reason: res.code });
          pending.push({ cid: lcid, dir: 'down', reason: res.code, at: now });
        }
        continue;
      }
      for (const [rcid, b64] of Object.entries(res.data?.blobs || {})) {
        const lcid = r2l.get(rcid);
        if (!lcid) continue;
        try {
          const plain = await openBlob(keys.blobKey, keys.credentialHash, rcid, base64UrlToBytes(b64));
          if (!(await verifyLocalCid(plain, lcid))) {
            tampered.push({ cid: lcid, dir: 'down', reason: 'cid-mismatch' });
            pending.push({ cid: lcid, dir: 'down', reason: 'cid-mismatch', at: now });
            continue;
          }
          const built = await buildBlobRecord(plain, { mime: sniffMime(plain), now });
          await putBlobRecord(built.record);
          downloaded.push(lcid);
        } catch {
          tampered.push({ cid: lcid, dir: 'down', reason: 'decrypt-failed' });
          pending.push({ cid: lcid, dir: 'down', reason: 'decrypt-failed', at: now });
        }
      }
      for (const rcid of res.data?.missing || []) {
        const lcid = r2l.get(rcid);
        if (lcid) pending.push({ cid: lcid, dir: 'down', reason: 'missing-remote', at: now });
      }
    }
  }
  return { ok: true, uploaded, downloaded, failed, skipped, tampered, pending };
}

export async function checkSyncCodeHint({ storageSync } = {}) {
  const meta = await getMeta();
  const code = meta.siteCode || '';
  const syncArea = getSyncStorage(storageSync);
  if (!code || !syncArea) return { syncCodeRemovedHint: Boolean(meta.syncCodeRemovedHint) };
  const got = await syncArea.get('syncCode').catch(() => ({}));
  const removed = !got?.syncCode || parseCode(got.syncCode) !== parseCode(code);
  if (Boolean(meta.syncCodeRemovedHint) !== removed) await patchMeta({ syncCodeRemovedHint: removed });
  return { syncCodeRemovedHint: removed };
}

export async function resolveSiteCode({ code, storageSync } = {}) {
  if (code) return parseCode(code);
  const meta = await getMeta();
  if (meta.siteCode) return parseCode(meta.siteCode);
  const syncArea = getSyncStorage(storageSync);
  const got = syncArea ? await syncArea.get('syncCode').catch(() => ({})) : {};
  return parseCode(got?.syncCode || '');
}

async function clearLocalCode(storageSync, fallbackChannel = 'off') {
  await patchMeta({ siteCode: '', siteSpace: '', siteVersion: 0, syncCodeRemovedHint: false, missingBlobs: [], channel: { active: fallbackChannel, spaceId: fallbackChannel === 'browser' ? 'browser' : '' } });
  const syncArea = getSyncStorage(storageSync);
  if (syncArea) await syncArea.remove(['syncCode', 'syncCodeHere']).catch(() => {});
}

export function createSiteAdapter({ code, baseUrl = SITE_V2, fetchImpl = globalThis.fetch, timeoutMs = 15_000, storageSync, storageLocal } = {}) {
  const net = { baseUrl, fetchImpl, timeoutMs };
  let keysCache = null;
  let legacyCache = null;
  let resolvedCode = code ? parseCode(code) : null;
  let r2lLast = new Map();

  const ensureKeys = async () => {
    if (!resolvedCode) resolvedCode = await resolveSiteCode({ storageSync });
    if (!resolvedCode) throw new Error(msg('syncCodeInvalid', 'Invalid sync code.'));
    if (!keysCache) keysCache = await deriveV2Keys(resolvedCode);
    if (!legacyCache) legacyCache = await deriveLegacyKeys(resolvedCode);
    return { keys: keysCache, legacyKeys: legacyCache };
  };

  return {
    channel: 'sync_code',
    get spaceId() { return keysCache?.credentialHash || ''; },
    async beforeSync() {
      if (!(await siteAllowed())) return { ok: false, code: 'PAUSED_AUTH', pausedAuth: true, error: 'Sync permission required.' };
      if (!resolvedCode) resolvedCode = await resolveSiteCode({ storageSync });
      if (!resolvedCode) return { ok: false, code: 'no-code', error: msg('syncCodeInvalid', 'Missing sync code.') };
      const { keys } = await ensureKeys();
      await checkSyncCodeHint({ storageSync }).catch(() => {});
      return { ok: true, spaceId: keys.credentialHash };
    },
    async read({ cursor }) {
      const { keys } = await ensureKeys();
      const res = await postJson('read', { credential: keys.credential, version: cursor?.version || 0 }, net);
      if (!res.ok) {
        if (res.code === 'none') return { ok: true, empty: true, version: 0 };
        if (res.code === 'stopped') await clearLocalCode(storageSync);
        return { ok: false, code: res.code, error: res.error, status: res.status, pausedAuth: res.pausedAuth };
      }
      if (res.data?.legacy) return { ok: true, legacy: true, version: res.data.version, payload: res.data.payload };
      if (!res.data?.stateBlob) return { ok: true, unchanged: true, version: res.data.version };
      try {
        const entities = await decodeStatePayload(keys, res.data.version, res.data.stateBlob);
        return { ok: true, version: res.data.version, entities };
      } catch (err) {
        return { ok: false, code: 'decrypt-failed', error: err?.message || 'Failed to decrypt remote state.' };
      }
    },
    async upgrade(remote, { localEntities, now = Date.now() }) {
      const { keys, legacyKeys } = await ensureKeys();
      let v1Version = remote.version;
      let v1Payload = remote.payload;
      for (let attempt = 0; attempt < MAX_UPGRADE_RETRIES; attempt++) {
        const dec = await decodeLegacyV1Payload(v1Payload, keys, legacyKeys, net, now, storageLocal);
        if (!dec.ok) return { ok: false, code: dec.code, error: dec.error, pausedAuth: dec.pausedAuth };
        const merged = dec.baseline
          ? mergeRemoteLegacyWithBaseline(filterPersonal(localEntities), dec.legacyObj, dec.baseline, now, 'v1-remote', { cidOf: dec.cidOf })
          : joinEntitiesMap(filterPersonal(localEntities), dec.entities);
        const stateBlob = await encodeStatePayload(keys, 1, merged);
        const { l2r, r2l } = await buildCidMaps(keys.cidKey, collectReferencedCids(merged));
        r2lLast = r2l;
        const res = await postJson('upgrade', { credential: keys.credential, expectedV1Version: v1Version, stateBlob, referencedCids: [...l2r.values()] }, net);
        if (res.ok) {
          return {
            ok: true, upgraded: true, version: res.data.version, entities: merged,
            missingRemote: (res.data.missing || []).map((r) => r2l.get(r)).filter(Boolean),
          };
        }
        if (res.code === 'already-upgraded' && res.data?.stateBlob) {
          try {
            const v2Entities = await decodeStatePayload(keys, res.data.version, res.data.stateBlob);
            return { ok: true, upgraded: true, alreadyUpgraded: true, version: res.data.version, entities: v2Entities, missingRemote: [] };
          } catch (err) {
            return { ok: false, code: 'decrypt-failed', error: err?.message || 'Failed to decrypt upgraded state.' };
          }
        }
        if (res.code === 'v1-conflict' && res.data?.payload) {
          v1Version = res.data.version;
          v1Payload = res.data.payload;
          continue;
        }
        return { ok: false, code: res.code, error: res.error, status: res.status };
      }
      return { ok: false, code: 'v1-conflict', error: 'Legacy upgrade conflicted repeatedly.' };
    },
    async write(personalEntities, { expectedVersion = 0, now = Date.now() }) {
      const { keys } = await ensureKeys();
      const targetVersion = expectedVersion + 1;
      const stateBlob = await encodeStatePayload(keys, targetVersion, personalEntities);
      const { l2r, r2l } = await buildCidMaps(keys.cidKey, collectReferencedCids(personalEntities));
      r2lLast = r2l;
      const res = await postJson('write', { credential: keys.credential, version: expectedVersion, stateBlob, referencedCids: [...l2r.values()] }, net);
      if (res.ok) {
        return { ok: true, version: res.data.version, missingRemote: (res.data.missing || []).map((r) => r2l.get(r)).filter(Boolean) };
      }
      if (res.code === 'conflict' && res.data?.stateBlob) {
        try {
          const entities = await decodeStatePayload(keys, res.data.version, res.data.stateBlob);
          return { ok: false, conflict: true, version: res.data.version, entities };
        } catch (err) {
          return { ok: false, code: 'decrypt-failed', error: err?.message || 'Conflict decrypt failed.' };
        }
      }
      if (res.code === 'legacy-exists' && res.data?.payload) {
        const up = await this.upgrade({ version: res.data.version, payload: res.data.payload }, { localEntities: personalEntities, now });
        if (!up.ok) return up;
        return { ok: true, upgraded: true, version: up.version, entities: up.entities, missingRemote: up.missingRemote || [] };
      }
      if (res.code === 'stopped') await clearLocalCode(storageSync);
      return { ok: false, code: res.code, error: res.error, status: res.status, pausedAuth: res.pausedAuth };
    },
    async syncBlobs({ missingRemote = [], missingLocal = [], now = Date.now() }) {
      const { keys } = await ensureKeys();
      return syncSiteBlobs(keys, { missingRemote, missingLocal, now, net });
    },
    resolveRemoteCid: (rcid) => r2lLast.get(rcid) || '',
  };
}

export async function startSyncCode({ now = Date.now(), baseUrl = SITE_V2, fetchImpl = globalThis.fetch, timeoutMs = 15_000, storageSync, skipBlobs = false } = {}) {
  if (!(await siteAllowed())) return { ok: false, code: 'PAUSED_AUTH', pausedAuth: true, error: 'Sync permission required.' };
  const code = generateCode();
  const keys = await deriveV2Keys(code);
  const personal = filterPersonal(await getEntities());
  const net = { baseUrl, fetchImpl, timeoutMs };
  const stateBlob = await encodeStatePayload(keys, 1, personal);
  const localCids = [...collectReferencedCids(personal)];
  const { l2r, r2l } = await buildCidMaps(keys.cidKey, localCids);
  const res = await postJson('write', { credential: keys.credential, version: 0, stateBlob, referencedCids: [...l2r.values()] }, net);
  if (!res.ok) return { ok: false, code: res.code, error: res.error, status: res.status };
  const missingRemote = (res.data.missing || []).map((r) => r2l.get(r)).filter(Boolean);
  const missingBlobs = missingRemote.map((cid) => ({ cid, dir: 'up', reason: '', at: now }));
  const digest = await sha256Hex(canon(personal));
  await patchMeta({ siteCode: code, siteSpace: keys.credentialHash, siteVersion: res.data.version, channel: { active: 'sync_code', spaceId: keys.credentialHash }, pendingSyncChannel: '', syncCodeRemovedHint: false, missingBlobs });
  await updateChannelCursor('sync_code', keys.credentialHash, { version: res.data.version, siteVersion: res.data.version, digest, initialized: true, syncedAt: now });
  const syncArea = getSyncStorage(storageSync);
  if (syncArea) await syncArea.set({ syncCode: code }).catch(() => {});
  let blobResult = null;
  if (!skipBlobs && missingRemote.length) {
    blobResult = await syncSiteBlobs(keys, { missingRemote, missingLocal: [], now, net });
    await patchMeta({ missingBlobs: blobResult.pending || [] });
  }
  return { ok: true, code, link: codeLink(code), spaceId: keys.credentialHash, version: res.data.version, missingBlobs, blobResult };
}

export async function joinSyncCode(rawCode, { now = Date.now(), baseUrl = SITE_V2, fetchImpl = globalThis.fetch, timeoutMs = 15_000, storageSync, skipBlobs = false } = {}) {
  const code = parseCode(rawCode);
  if (!code) return { ok: false, code: 'invalid-code', error: msg('syncCodeInvalid', 'Invalid sync code.') };
  if (!(await siteAllowed())) return { ok: false, code: 'PAUSED_AUTH', pausedAuth: true, error: 'Sync permission required.' };
  const adapter = createSiteAdapter({ code, baseUrl, fetchImpl, timeoutMs, storageSync });
  const before = await adapter.beforeSync();
  if (!before.ok) return before;
  const read = await adapter.read({ cursor: { version: 0 } });
  if (!read.ok) return read;
  if (read.empty) return { ok: false, code: 'none', error: msg('syncCodeUnknown', 'No dial list is synced with this code.') };
  const keys = await deriveV2Keys(code);
  const meta = await getMeta();
  let version = read.version;
  let missingRemote = [];
  let remoteBaseline = null;
  if (read.legacy) {
    const up = await adapter.upgrade(read, { localEntities: await getEntities(), now });
    if (!up.ok) return up;
    version = up.version;
    missingRemote = up.missingRemote || [];
    remoteBaseline = filterPersonal(up.entities);
    await applyRemoteEntities(up.entities, { now, channel: 'sync_code', spaceId: keys.credentialHash, version });
  } else if (read.entities) {
    remoteBaseline = filterPersonal(read.entities);
    await applyRemoteEntities(read.entities, { now, channel: 'sync_code', spaceId: keys.credentialHash, version });
  }
  const merged = filterPersonal(await getEntities());
  const digest = await sha256Hex(canon(remoteBaseline || merged));
  const missingLocal = [];
  for (const cid of collectReferencedCids(merged)) if (!(await getBlobRecord(cid))) missingLocal.push(cid);
  await patchMeta({ siteCode: code, siteSpace: keys.credentialHash, siteVersion: version, channel: { active: 'sync_code', spaceId: keys.credentialHash }, pendingSyncChannel: '', syncCodeRemovedHint: false });
  await updateChannelCursor('sync_code', keys.credentialHash, { version, siteVersion: version, digest, initialized: true, syncedAt: now });
  const syncArea = getSyncStorage(storageSync);
  if (syncArea) await syncArea.set({ syncCode: code }).catch(() => {});
  let blobResult = null;
  if (!skipBlobs && (missingRemote.length || missingLocal.length)) {
    blobResult = await syncSiteBlobs(keys, { missingRemote, missingLocal, now, net: { baseUrl, fetchImpl, timeoutMs } });
    await patchMeta({ missingBlobs: blobResult.pending || [] });
  } else if (missingRemote.length || missingLocal.length) {
    await patchMeta({ missingBlobs: [...missingRemote.map((cid) => ({ cid, dir: 'up', reason: '', at: now })), ...missingLocal.map((cid) => ({ cid, dir: 'down', reason: '', at: now }))] });
  } else if (meta.missingBlobs?.length) {
    await patchMeta({ missingBlobs: [] });
  }
  return { ok: true, code, spaceId: keys.credentialHash, version, upgraded: Boolean(read.legacy), blobResult };
}

export async function stopSyncCode({ everywhere = false, baseUrl = SITE_V2, fetchImpl = globalThis.fetch, timeoutMs = 15_000, storageSync, fallbackChannel = 'off' } = {}) {
  const code = await resolveSiteCode({ storageSync });
  if (everywhere && code) {
    if (!(await siteAllowed())) return { ok: false, code: 'PAUSED_AUTH', pausedAuth: true, error: 'Sync permission required.' };
    const keys = await deriveV2Keys(code);
    const res = await postJson('stop', { credential: keys.credential }, { baseUrl, fetchImpl, timeoutMs });
    if (!res.ok && res.code !== 'stopped' && res.code !== 'none') return { ok: false, code: res.code, error: res.error, status: res.status };
  }
  await clearLocalCode(storageSync, fallbackChannel);
  return { ok: true, stoppedEverywhere: Boolean(everywhere && code), channel: fallbackChannel };
}
