// WebDAV v2 transport adapter (Layer 3): single state.json + blobs/<cid>, weak-ETag self-healing,
// concurrency <= 2 with 429/503 exponential backoff, daily backups from repo.js, and recoverable v1->v2 wall.
// Zero writes to chrome.storage.sync. Strict DAG: no mailbox/browser imports (reads siteAllowed from ./site.js, exportFullState from ../import.js).
import { getEntities, getMeta, getState, updateChannelCursor } from '../repo.js';
import { getBlobRecord, putBlobRecord } from '../db/idb.js';
import { buildBlobRecord } from '../db/blob-pool.js';
import { prepareNoteBody } from '../db/migrate.js';
import { collectReferencedCids, isSyncableEntity, joinEntitiesMap, mergeRemoteLegacyWithBaseline, migrateLegacyToEntities } from '../model/crdt.js';
import { base64UrlToBytes, bytesToBase64Url, dataUrlToBlob, sha256Hex, verifyLocalCid } from '../model/crypto.js';
import { exportFullState } from '../import.js';
import { siteAllowed } from './site.js';
import { t } from '../i18n.js';

export const WEBDAV_SYNC_APP = 'tabdial-webdav-sync';
export const WEBDAV_WALL_BODY = Object.freeze({ app: WEBDAV_SYNC_APP, version: 2, migratedTo: 'Tabdial-v2/' });
const BACKUP_FILE = 'Tabdial backup.json';
const LEGACY_SYNC_FILE = 'Tabdial-sync.json';
const V2_DIR = 'Tabdial-v2/';
const V2_BLOBS_DIR = 'Tabdial-v2/blobs/';
const V2_STATE_NAME = 'state.json';
const INLINE_BLOB_MAX = 65_536;
const INLINE_BUDGET_MAX = 512 * 1024;
const LEGACY_IMPORT_NOW = 1; // beats GENESIS_HLC (p:0) while never overwriting real post-upgrade edits
const JSON_HEADERS = { 'Content-Type': 'application/json; charset=UTF-8' };
const made = (s) => [200, 201, 204, 301, 405].includes(s);
const filterPersonal = (entities) => Object.fromEntries(Object.entries(entities || {}).filter(([k, e]) => isSyncableEntity(k, e)));
const canon = (v) => (Array.isArray(v) ? `[${v.map(canon).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}` : JSON.stringify(v));
const msg = (key, fallback) => { try { return t(key) || fallback; } catch { return fallback; } };
const authErr = () => new Error(msg('webdavAuthFailed', 'WebDAV authentication failed.'));
const pausedAuth = () => ({ ok: false, code: 'PAUSED_AUTH', pausedAuth: true, error: msg('webdavPermissionMissing', 'Sync permission required.') });
const sleep = (ms) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());
const getLocal = (override) => override || globalThis.chrome?.storage?.local || null;

export function normalizeWebDavUrl(raw) {
  const text = String(raw ?? '').trim();
  if (!text || text.length > 500) return null;
  let u;
  try { u = new URL(text); } catch { return null; }
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) return null;
  const originPattern = `${u.origin}/*`;
  const displayUrl = `${u.origin}${u.pathname}`;
  if (/\.json$/i.test(u.pathname)) {
    const dir = u.pathname.slice(0, u.pathname.lastIndexOf('/') + 1);
    const dirUrl = dir === '/' ? null : `${u.origin}${dir}`;
    const companion = `${u.origin}${u.pathname.replace(/\.json$/i, '.tabdial-v2.json')}`;
    return {
      isDirectory: false, fileUrl: displayUrl, dirUrl, originPattern, displayUrl,
      stateUrl: companion, blobsDirUrl: null, legacySyncUrl: displayUrl,
    };
  }
  const dirPath = u.pathname.endsWith('/') ? u.pathname : `${u.pathname}/`;
  const dirUrl = `${u.origin}${dirPath}`;
  return {
    isDirectory: true, fileUrl: `${dirUrl}${encodeURIComponent(BACKUP_FILE)}`, dirUrl, originPattern, displayUrl,
    stateUrl: `${dirUrl}${V2_DIR}${V2_STATE_NAME}`, blobsDirUrl: `${dirUrl}${V2_BLOBS_DIR}`,
    legacySyncUrl: `${dirUrl}${LEGACY_SYNC_FILE}`,
  };
}
export const parseWebDavUrl = normalizeWebDavUrl;

export function basicAuth(username, password) {
  username = String(username ?? '');
  password = String(password ?? '');
  if (!username && !password) return '';
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return `Basic ${btoa(bin)}`;
}

function createLimiter(max = 2) {
  let active = 0;
  const queue = [];
  const next = () => {
    while (active < max && queue.length) {
      const { fn, resolve, reject } = queue.shift();
      active += 1;
      Promise.resolve().then(fn).then(resolve, reject).finally(() => { active -= 1; next(); });
    }
  };
  return (fn) => new Promise((resolve, reject) => { queue.push({ fn, resolve, reject }); next(); });
}

function makeDavClient({ auth = '', fetchImpl = globalThis.fetch, maxConcurrency = 2, maxBackoffRetries = 3, baseDelayMs = 200 } = {}) {
  const limit = createLimiter(maxConcurrency);
  const request = (url, init = {}) => limit(async () => {
    if (!(await siteAllowed())) throw Object.assign(new Error('Sync permission required.'), { code: 'PAUSED_AUTH', pausedAuth: true });
    const headers = { ...init.headers };
    if (auth) headers.Authorization = auth;
    for (let attempt = 0; attempt <= maxBackoffRetries; attempt++) {
      const res = await fetchImpl(url, { ...init, credentials: 'omit', headers });
      if ((res.status === 429 || res.status === 503) && attempt < maxBackoffRetries) {
        const ra = Number(res.headers?.get?.('Retry-After'));
        const delay = Number.isFinite(ra) && ra > 0 ? Math.min(ra * 1000, 5000) : baseDelayMs * (2 ** attempt);
        await sleep(delay);
        continue;
      }
      return res;
    }
    throw new Error('WebDAV retry exhausted');
  });
  const checked = async (url, init = {}) => {
    const res = await request(url, init);
    if (res.status === 401 || res.status === 403) throw authErr();
    return res;
  };
  const mkcol = async (url) => {
    const res = await request(url, { method: 'MKCOL' });
    if (res.status === 401) throw authErr();
    return res.status;
  };
  const ensureDir = async (dirUrl) => {
    if (!dirUrl || new URL(dirUrl).pathname === '/') return;
    const direct = await mkcol(dirUrl);
    if (made(direct)) return;
    if (direct === 403) throw authErr();
    if (direct !== 409) throw new Error(msg('webdavAnswered', `WebDAV answered ${direct}`));
    const u = new URL(dirUrl);
    const parts = u.pathname.split('/').filter(Boolean);
    let path = '/';
    for (let i = 0; i < parts.length; i++) {
      path += `${parts[i]}/`;
      const st = await mkcol(`${u.origin}${path}`);
      if (made(st) || (st === 403 && i < parts.length - 1)) continue;
      if (st === 403) throw authErr();
      throw new Error(msg('webdavAnswered', `WebDAV answered ${st}`));
    }
  };
  return { request, checked, ensureDir };
}

const isStrongEtag = (tag) => typeof tag === 'string' && tag.startsWith('"');
const readEtag = (res) => res.headers?.get?.('ETag') || '';
const deriveEndpoints = (cfg) => {
  if (!cfg) return null;
  if (cfg.stateUrl) return cfg;
  const parsed = normalizeWebDavUrl(cfg.displayUrl || cfg.dirUrl || cfg.fileUrl);
  return parsed ? { ...cfg, ...parsed } : cfg;
};
const hasOriginPermission = async (originPattern) => {
  const perms = globalThis.chrome?.permissions;
  if (!perms?.contains || !originPattern) return true;
  return Boolean(await perms.contains({ origins: [originPattern] }));
};

export async function getWebDav({ storageLocal } = {}) {
  const local = getLocal(storageLocal);
  return local ? ((await local.get('webdav')).webdav || null) : null;
}

export async function testWebDav({ url, username = '', password = '' }, { fetchImpl = globalThis.fetch, baseDelayMs = 200 } = {}) {
  if (!(await siteAllowed())) return pausedAuth();
  const parsed = normalizeWebDavUrl(url);
  if (!parsed) throw new Error(msg('webdavUrlInvalid', 'Invalid WebDAV URL.'));
  const client = makeDavClient({ auth: basicAuth(username, password), fetchImpl, baseDelayMs });
  const target = parsed.dirUrl || parsed.fileUrl;
  let res = await client.checked(target, { method: 'HEAD' });
  if (res.status === 405 || res.status === 501) res = await client.checked(parsed.fileUrl, { method: 'GET', cache: 'no-store' });
  return { ok: res.ok || res.status === 404 || res.status === 409, status: res.status, exists: res.status === 200 || res.status === 204, parsed };
}

async function syncWebDavAlarm(mode) {
  if (!globalThis.chrome?.alarms) return;
  if (mode === 'backup') await globalThis.chrome.alarms.create?.('webdav', { delayInMinutes: 60, periodInMinutes: 60 })?.catch?.(() => {});
  else await globalThis.chrome.alarms.clear?.('webdav')?.catch?.(() => {});
}

export async function connectWebDav({ url, username = '', password = '', mode = 'sync' }, { storageLocal, fetchImpl = globalThis.fetch, baseDelayMs = 200 } = {}) {
  if (!(await siteAllowed())) return pausedAuth();
  const parsed = normalizeWebDavUrl(url);
  if (!parsed) throw new Error(msg('webdavUrlInvalid', 'Invalid WebDAV URL.'));
  const probe = await testWebDav({ url, username, password }, { fetchImpl, baseDelayMs });
  if (!probe.ok && probe.pausedAuth) return probe;
  const nextMode = mode === 'backup' ? 'backup' : 'sync';
  const cfg = { ...parsed, username, password, mode: nextMode, found: probe.exists && nextMode === 'backup' ? new Date().toISOString() : '', lastAt: 0, lastSyncAt: 0, error: '' };
  const local = getLocal(storageLocal);
  if (local) {
    await local.set({ webdav: cfg });
    await local.remove('webdavRefused').catch?.(() => {});
  }
  if (nextMode === 'backup' && !probe.exists) {
    try {
      await backupWebDavNow(new Date(), { storageLocal, fetchImpl, baseDelayMs });
    } catch (err) {
      if (local) await local.remove('webdav');
      await syncWebDavAlarm('off');
      throw err;
    }
    await syncWebDavAlarm('backup');
    return (await getWebDav({ storageLocal })) || cfg;
  }
  await syncWebDavAlarm(nextMode);
  return cfg;
}

export async function disconnectWebDav({ storageLocal } = {}) {
  const cfg = await getWebDav({ storageLocal });
  const local = getLocal(storageLocal);
  if (local) await local.remove(['webdav', 'webdavSeen', 'webdavRefused']);
  await globalThis.chrome?.alarms?.clear?.('webdav')?.catch?.(() => {});
  if (cfg?.originPattern) await globalThis.chrome?.permissions?.remove?.({ origins: [cfg.originPattern] })?.catch?.(() => {});
}

export async function getWebDavMode({ storageLocal } = {}) {
  return (await getWebDav({ storageLocal }))?.mode === 'sync' ? 'sync' : 'backup';
}

export async function setWebDavMode(mode, { storageLocal } = {}) {
  const cfg = await getWebDav({ storageLocal });
  if (!cfg) throw new Error(msg('webdavNotConnected', 'WebDAV is not connected.'));
  const next = mode === 'sync' ? 'sync' : 'backup';
  const local = getLocal(storageLocal);
  if (local) await local.set({ webdav: { ...cfg, mode: next, error: '' } });
  await syncWebDavAlarm(next);
  return next;
}

export async function webDavAccessMissing(originPattern, { storageLocal } = {}) {
  const local = getLocal(storageLocal);
  const cfg = await getWebDav({ storageLocal });
  if (!local || !cfg || (originPattern && cfg.originPattern !== originPattern)) return;
  await local.set({ webdavRefused: cfg.originPattern, webdav: { ...cfg, error: msg('webdavPermissionMissing', 'WebDAV permission missing.') } });
}

export async function webDavAccessBack({ storageLocal } = {}) {
  const local = getLocal(storageLocal);
  const cfg = await getWebDav({ storageLocal });
  if (!local) return;
  await local.remove('webdavRefused');
  if (cfg?.error) await local.set({ webdav: { ...cfg, error: '' } });
}

const DATED_BACKUP_RE = /^Tabdial-\d{4}-\d{2}-\d{2}\.json$/;
const MAX_WEBDAV_COPIES = 7;
const backupDay = (date) => date.toLocaleDateString('sv');
const copyName = (date) => `Tabdial-${backupDay(date)}.json`;
export async function listWebDavBackups({ storageLocal, fetchImpl = globalThis.fetch, baseDelayMs = 200 } = {}) {
  if (!(await siteAllowed())) return pausedAuth();
  const cfg = deriveEndpoints(await getWebDav({ storageLocal }));
  if (!cfg) throw new Error(msg('webdavNotConnected', 'WebDAV is not connected.'));
  if (!cfg.isDirectory || !cfg.dirUrl) return [];
  if (!(await hasOriginPermission(cfg.originPattern))) throw new Error(msg('webdavPermissionMissing', 'WebDAV permission missing.'));
  const client = makeDavClient({ auth: basicAuth(cfg.username, cfg.password), fetchImpl, baseDelayMs });
  const res = await client.checked(cfg.dirUrl, { method: 'PROPFIND', headers: { Depth: '1', 'Content-Type': 'application/xml; charset=UTF-8' } });
  if (res.status === 404 || res.status === 405 || res.status === 501) return [];
  if (!res.ok) throw new Error(msg('webdavAnswered', `WebDAV answered ${res.status}`));
  const xml = await res.text();
  const names = new Set();
  for (const m of xml.matchAll(/<[^:>]*:?href[^>]*>([^<]+)<\/[^:>]*:?href>/gi)) {
    const raw = decodeURIComponent(m[1].trim().split('/').filter(Boolean).pop() || '');
    if (DATED_BACKUP_RE.test(raw)) names.add(raw);
  }
  return [...names].sort((a, b) => b.localeCompare(a));
}

export async function readWebDavBackup(name = '', { storageLocal, fetchImpl = globalThis.fetch, baseDelayMs = 200 } = {}) {
  if (!(await siteAllowed())) return pausedAuth();
  const cfg = deriveEndpoints(await getWebDav({ storageLocal }));
  if (!cfg) throw new Error(msg('webdavNotConnected', 'WebDAV is not connected.'));
  if (!(await hasOriginPermission(cfg.originPattern))) throw new Error(msg('webdavPermissionMissing', 'WebDAV permission missing.'));
  const target = name && DATED_BACKUP_RE.test(name) && cfg.dirUrl ? `${cfg.dirUrl}${encodeURIComponent(name)}` : cfg.fileUrl;
  const client = makeDavClient({ auth: basicAuth(cfg.username, cfg.password), fetchImpl, baseDelayMs });
  const res = await client.checked(target, { method: 'GET', cache: 'no-store' });
  if (!res.ok) throw new Error(msg('webdavAnswered', `WebDAV answered ${res.status}`));
  return res.text();
}

export async function backupWebDavNow(date = new Date(), { storageLocal, fetchImpl = globalThis.fetch, baseDelayMs = 200 } = {}) {
  if (!(await siteAllowed())) return pausedAuth();
  const cfg = deriveEndpoints(await getWebDav({ storageLocal }));
  if (!cfg) throw new Error(msg('webdavNotConnected', 'WebDAV is not connected.'));
  if (!(await hasOriginPermission(cfg.originPattern))) throw new Error(msg('webdavPermissionMissing', 'WebDAV permission missing.'));
  const [state, meta] = await Promise.all([getState(), getMeta()]);
  const body = await exportFullState(state, false, state.stacks || []);
  const client = makeDavClient({ auth: basicAuth(cfg.username, cfg.password), fetchImpl, baseDelayMs });
  let res = await client.checked(cfg.fileUrl, { method: 'PUT', headers: JSON_HEADERS, body });
  if ((res.status === 404 || res.status === 409) && cfg.dirUrl) {
    await client.ensureDir(cfg.dirUrl);
    res = await client.checked(cfg.fileUrl, { method: 'PUT', headers: JSON_HEADERS, body });
  }
  if (!res.ok) throw new Error(msg('webdavAnswered', `WebDAV answered ${res.status}`));
  let copies = Array.isArray(cfg.copies) ? cfg.copies : [];
  if (cfg.isDirectory && cfg.dirUrl) {
    const dated = copyName(date);
    const copyRes = await client.checked(`${cfg.dirUrl}${dated}`, { method: 'PUT', headers: JSON_HEADERS, body });
    if (!copyRes.ok) throw new Error(msg('webdavAnswered', `WebDAV answered ${copyRes.status}`));
    let names;
    try { names = await listWebDavBackups({ storageLocal, fetchImpl, baseDelayMs }); }
    catch { names = [...copies]; }
    names = [...new Set([...names, dated].filter((n) => DATED_BACKUP_RE.test(n)))].sort((a, b) => b.localeCompare(a));
    copies = names.slice(0, MAX_WEBDAV_COPIES);
    for (const old of names.slice(MAX_WEBDAV_COPIES)) await client.request(`${cfg.dirUrl}${old}`, { method: 'DELETE' }).catch(() => {});
  }
  const local = getLocal(storageLocal);
  if (local) await local.set({ webdav: { ...cfg, lastAt: Date.now(), rev: meta.rev || 0, copies, found: '', error: '' } });
  return { ok: true, fileUrl: cfg.fileUrl, bytes: body.length };
}

async function importLegacyV1WebDav(raw, localEntities, storageLocal, now, importSeq = LEGACY_IMPORT_NOW) {
  const cidMap = new Map();
  const collect = async (dataUrl) => {
    if (typeof dataUrl !== 'string' || !/^data:/i.test(dataUrl)) return '';
    if (cidMap.has(dataUrl)) return cidMap.get(dataUrl);
    try { const built = await buildBlobRecord(dataUrlToBlob(dataUrl), { now }); await putBlobRecord(built.record); cidMap.set(dataUrl, built.cid); return built.cid; } catch { return ''; }
  };
  const walk = async (items) => {
    for (const it of items || []) {
      if (Array.isArray(it?.dials)) await walk(it.dials);
      else { if (it?.image) await collect(it.image); if (it?.icon) await collect(it.icon); }
    }
  };
  for (const g of raw.groups || []) if (!g?.team) await walk(g.dials);
  const notes = [];
  for (const n of raw.notes || []) {
    const bm = new Map();
    const prep = await prepareNoteBody({ html: n?.html || '', bodyCid: n?.bodyCid || '', mediaCids: n?.mediaCids, cidMap, blobRecords: bm, now });
    for (const rec of bm.values()) await putBlobRecord(rec);
    notes.push({ ...n, html: prep.inlineHtml, bodyCid: prep.bodyCid, mediaCids: prep.mediaCids });
  }
  const legacyObj = { groups: raw.groups || [], settings: raw.settings || {}, notes, todos: raw.todos || [], stacks: raw.stacks || [] };
  const seen = (await getLocal(storageLocal)?.get?.('webdavSeen').catch(() => ({})))?.webdavSeen;
  const baseline = Array.isArray(seen?.groups) ? { groups: seen.groups, settings: seen.look || seen.settings || {}, notes: seen.notes || [], todos: seen.todos || [], stacks: seen.stacks || [] } : null;
  const cidOf = (u) => cidMap.get(u) || '';
  return baseline
    ? mergeRemoteLegacyWithBaseline(localEntities, legacyObj, baseline, importSeq, 'v1-remote', { cidOf })
    : migrateLegacyToEntities(legacyObj, null, importSeq, 'v1-remote', { cidOf });
}

async function readLegacyV1Wall(cfg, client) {
  if (!cfg.legacySyncUrl) return null;
  const res = await client.checked(cfg.legacySyncUrl, { method: 'GET', cache: 'no-store' });
  if (!res.ok) return null;
  try {
    const doc = JSON.parse(await res.text());
    return doc?.app === WEBDAV_SYNC_APP && doc.version === 1 ? doc : null;
  } catch { return null; }
}

async function ensureV2Dirs(cfg, client) {
  if (!cfg.isDirectory || !cfg.dirUrl) return;
  await client.ensureDir(`${cfg.dirUrl}${V2_DIR}`);
  await client.ensureDir(cfg.blobsDirUrl);
}

async function inlineSmallBlobs(entities) {
  const inline = {};
  let total = 0;
  for (const cid of collectReferencedCids(entities)) {
    if (total >= INLINE_BUDGET_MAX) break;
    const rec = await getBlobRecord(cid);
    if (!rec?.blob) continue;
    const bytes = new Uint8Array(await rec.blob.arrayBuffer());
    if (bytes.byteLength > INLINE_BLOB_MAX || total + bytes.byteLength > INLINE_BUDGET_MAX) continue;
    inline[cid] = { mime: rec.mime || rec.blob.type || 'application/octet-stream', data: bytesToBase64Url(bytes) };
    total += bytes.byteLength;
  }
  return inline;
}

async function absorbInlineBlobs(inlineBlobs, now) {
  for (const [cid, entry] of Object.entries(inlineBlobs || {})) {
    if (!entry?.data || (await getBlobRecord(cid))) continue;
    try {
      const bytes = base64UrlToBytes(entry.data);
      if (!(await verifyLocalCid(bytes, cid))) continue;
      const built = await buildBlobRecord(bytes, { mime: entry.mime || 'application/octet-stream', now });
      await putBlobRecord(built.record);
    } catch {}
  }
}

export function createWebDavAdapter({ config, storageLocal, fetchImpl = globalThis.fetch, maxConcurrency = 2, maxBackoffRetries = 3, baseDelayMs = 200 } = {}) {
  let cfg = config ? deriveEndpoints(config) : null;
  let client = null;
  let pendingWall = false;

  const ensureConfig = async () => {
    if (!cfg) cfg = deriveEndpoints(await getWebDav({ storageLocal }));
    if (!cfg?.stateUrl) return null;
    if (!client) client = makeDavClient({ auth: basicAuth(cfg.username, cfg.password), fetchImpl, maxConcurrency, maxBackoffRetries, baseDelayMs });
    return cfg;
  };
  const getUploadedSet = async (c) => new Set((await getMeta())?.cursors?.[`webdav:${c.stateUrl}`]?.uploadedCids || []);
  const stampDav = async (patch) => {
    const local = getLocal(storageLocal);
    if (!local) return;
    const cur = (await local.get('webdav')).webdav;
    if (cur) await local.set({ webdav: { ...cur, ...patch } });
  };

  return {
    channel: 'webdav',
    get spaceId() { return cfg?.stateUrl || 'webdav'; },
    async beforeSync() {
      if (!(await siteAllowed())) return pausedAuth();
      const c = await ensureConfig();
      if (!c) return { ok: false, code: 'not-connected', error: msg('webdavNotConnected', 'WebDAV is not connected.') };
      if (!(await hasOriginPermission(c.originPattern))) {
        const error = msg('webdavPermissionMissing', 'WebDAV permission missing.');
        await stampDav({ error });
        return { ok: false, code: 'permission-missing', error };
      }
      return { ok: true, spaceId: c.stateUrl };
    },
    async read({ now = Date.now(), cursor }) {
      if (!(await siteAllowed())) return pausedAuth();
      const c = await ensureConfig();
      pendingWall = false;
      const legacyDoc = await readLegacyV1Wall(c, client);
      const legacyHash = legacyDoc ? await sha256Hex(canon(legacyDoc)) : '';
      const prevCur = cursor || (await getMeta())?.cursors?.[`webdav:${c.stateUrl}`] || {};
      const prevLegacyHash = prevCur.importedLegacyHash || '';
      const shouldImportLegacy = Boolean(legacyDoc && legacyHash !== prevLegacyHash);
      const nextLegacySeq = shouldImportLegacy ? (Number(prevCur.legacyImportSeq) || 0) + 1 : (Number(prevCur.legacyImportSeq) || 0);
      const res = await client.checked(c.stateUrl, { method: 'GET', cache: 'no-store' });
      let remoteDoc = null;
      let etag = '';
      if (res.status === 200 || res.status === 201) {
        etag = readEtag(res);
        try { remoteDoc = JSON.parse(await res.text()); } catch { return { ok: false, code: 'invalid-json', error: 'Invalid WebDAV v2 state.' }; }
        if (remoteDoc?.inlineBlobs) await absorbInlineBlobs(remoteDoc.inlineBlobs, now);
      } else if (res.status === 404) {
        // Remote folder was cleared/missing: drop cached uploadedCids so blobs re-upload cleanly.
        await updateChannelCursor('webdav', c.stateUrl, { uploadedCids: [] });
      } else if (res.status !== 409) {
        return { ok: false, code: `http-${res.status}`, error: msg('webdavAnswered', `WebDAV answered ${res.status}`) };
      }
      const wallEntities = shouldImportLegacy ? await importLegacyV1WebDav(legacyDoc, filterPersonal(await getEntities()), storageLocal, now, nextLegacySeq) : null;
      pendingWall = Boolean(legacyDoc);
      const remoteEntities = remoteDoc?.entities ? filterPersonal(remoteDoc.entities) : {};
      const merged = wallEntities ? joinEntitiesMap(remoteEntities, wallEntities) : (remoteDoc ? remoteEntities : null);
      await stampDav({ lastSyncAt: now, error: '' });
      const cursorPatch = shouldImportLegacy ? { importedLegacyHash: legacyHash, legacyImportSeq: nextLegacySeq } : undefined;
      if (!merged && !legacyDoc) return { ok: true, empty: true, version: 0, etag: '' };
      if (!merged && legacyDoc) return { ok: true, empty: true, version: 0, etag: '', wallRecovered: true, forceWrite: true, ...(cursorPatch && { cursorPatch }) };
      return { ok: true, version: Number.isSafeInteger(remoteDoc?.rev) ? remoteDoc.rev : 0, etag, entities: merged, wallRecovered: Boolean(legacyDoc), forceWrite: Boolean(legacyDoc), ...(cursorPatch && { cursorPatch }) };
    },
    async write(personalEntities, { expectedVersion = 0, etag = '', now = Date.now() }) {
      if (!(await siteAllowed())) return pausedAuth();
      const c = await ensureConfig();
      const filtered = filterPersonal(personalEntities);
      const useInline = !c.isDirectory || !c.blobsDirUrl;
      let [currentEntities, currentEtag, nextRev, ensured, selfHealed] = [filtered, etag, expectedVersion + 1, false, 0];
      const finish = async (ver, tag, verified) => {
        // Crash-safe order: only build the legacy v2 wall AFTER state.json is written and verified.
        if (verified && pendingWall && c.legacySyncUrl) {
          const wr = await client.checked(c.legacySyncUrl, { method: 'PUT', headers: JSON_HEADERS, body: JSON.stringify(WEBDAV_WALL_BODY) }).catch(() => null);
          if (wr?.ok) pendingWall = false;
        }
        const uploaded = await getUploadedSet(c);
        const missingRemote = useInline ? [] : [...collectReferencedCids(currentEntities)].filter((cid) => !uploaded.has(cid));
        return { ok: true, version: ver, etag: tag, selfHealed, ...(selfHealed > 0 && { entities: currentEntities }), missingRemote };
      };

      for (let attempt = 0; attempt < 3; attempt++) {
        const writeToken = crypto.randomUUID();
        const body = JSON.stringify({
          app: WEBDAV_SYNC_APP, version: 2, rev: nextRev, writeToken, updatedAt: now, entities: currentEntities,
          ...(useInline && { inlineBlobs: await inlineSmallBlobs(currentEntities) }),
        });
        const headers = { ...JSON_HEADERS, ...(isStrongEtag(currentEtag) && { 'If-Match': currentEtag }) };
        let put = await client.checked(c.stateUrl, { method: 'PUT', headers, body });
        if ((put.status === 404 || put.status === 409) && c.isDirectory && !ensured) {
          await ensureV2Dirs(c, client);
          ensured = true;
          put = await client.checked(c.stateUrl, { method: 'PUT', headers, body });
        }
        if (put.status === 412) {
          const cur = await client.checked(c.stateUrl, { method: 'GET', cache: 'no-store' });
          if (cur.ok) { const doc = JSON.parse(await cur.text()); return { ok: false, conflict: true, version: doc.rev || expectedVersion, etag: readEtag(cur), entities: filterPersonal(doc.entities) }; }
          return { ok: false, code: 'http-412', error: 'WebDAV conflict.' };
        }
        if (!put.ok) return { ok: false, code: `http-${put.status}`, error: msg('webdavAnswered', `WebDAV answered ${put.status}`) };
        const putEtag = readEtag(put);
        if (isStrongEtag(putEtag)) return finish(nextRev, putEtag, true);
        const verify = await client.checked(c.stateUrl, { method: 'GET', cache: 'no-store' });
        if (!verify.ok) return finish(nextRev, putEtag, false);
        const verifyDoc = JSON.parse(await verify.text());
        if (verifyDoc?.writeToken === writeToken) return finish(nextRev, readEtag(verify) || putEtag, true);
        selfHealed += 1;
        const remote = filterPersonal(verifyDoc?.entities);
        currentEntities = joinEntitiesMap(currentEntities, remote);
        currentEtag = readEtag(verify);
        nextRev = Math.max(nextRev, Number(verifyDoc?.rev) || 0) + 1;
        if (attempt === 2) return { ok: false, conflict: true, version: nextRev - 1, etag: currentEtag, entities: remote, selfHealed };
      }
      return { ok: false, code: 'conflict', error: 'WebDAV weak-ETag overwrite loop.' };
    },
    async syncBlobs({ missingRemote = [], missingLocal = [], now = Date.now() }) {
      if (!(await siteAllowed())) return { ...pausedAuth(), uploaded: [], downloaded: [], failed: [], skipped: [], tampered: [], pending: [] };
      const c = await ensureConfig();
      if (!c.blobsDirUrl) return { ok: true, uploaded: [], downloaded: [], failed: [], skipped: [], tampered: [], pending: [] };
      const uploadedSet = await getUploadedSet(c);
      const [uploaded, downloaded, failed, pending, newlyConfirmed] = [[], [], [], [], []];
      let dirReady = false;
      const upTasks = [...new Set(missingRemote.filter((cid) => cid && !uploadedSet.has(cid)))].map(async (cid) => {
        const rec = await getBlobRecord(cid);
        if (!rec?.blob) return;
        const head = await client.request(`${c.blobsDirUrl}${cid}`, { method: 'HEAD' });
        if (head.status === 200 || head.status === 204) { uploaded.push(cid); uploadedSet.add(cid); newlyConfirmed.push(cid); return; }
        const putInit = { method: 'PUT', headers: { 'Content-Type': rec.mime || 'application/octet-stream' }, body: new Uint8Array(await rec.blob.arrayBuffer()) };
        let res = await client.checked(`${c.blobsDirUrl}${cid}`, putInit);
        if ((res.status === 404 || res.status === 409) && !dirReady) { await ensureV2Dirs(c, client); dirReady = true; res = await client.checked(`${c.blobsDirUrl}${cid}`, putInit); }
        if (res.ok) { uploaded.push(cid); uploadedSet.add(cid); newlyConfirmed.push(cid); }
        else { failed.push({ cid, dir: 'up', reason: `http-${res.status}` }); pending.push({ cid, dir: 'up', reason: `http-${res.status}`, at: now }); }
      });
      const downTasks = [...new Set(missingLocal.filter(Boolean))].map(async (cid) => {
        const res = await client.checked(`${c.blobsDirUrl}${cid}`, { method: 'GET', cache: 'no-store' });
        if (!res.ok) { pending.push({ cid, dir: 'down', reason: `http-${res.status}`, at: now }); return; }
        const bytes = new Uint8Array(await res.arrayBuffer());
        if (!(await verifyLocalCid(bytes, cid))) { failed.push({ cid, dir: 'down', reason: 'cid-mismatch' }); pending.push({ cid, dir: 'down', reason: 'cid-mismatch', at: now }); return; }
        const built = await buildBlobRecord(bytes, { mime: res.headers?.get?.('Content-Type') || 'application/octet-stream', now });
        await putBlobRecord(built.record);
        downloaded.push(cid);
      });
      await Promise.all([...upTasks, ...downTasks]);
      if (newlyConfirmed.length) await updateChannelCursor('webdav', c.stateUrl, { uploadedCids: [...uploadedSet] });
      return { ok: true, uploaded, downloaded, failed, skipped: [], tampered: [], pending };
    },
    sameDigest: (a, b) => canon(a) === canon(b),
  };
}
