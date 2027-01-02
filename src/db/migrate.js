// One-shot safe migration from legacy chrome.storage (`tabdial`, `tabdialStacks`, `backup:*`, `tabdial-media`)
// into single IDB `tabdial-v2` (Layer 1).
// DAG: imports only ./idb.js, ../model/crdt.js, ../model/crypto.js, ../model/dial-visual.js.
import { getMetaRecord, makeActorId, putMetaRecord, runEntityTx, STORES, withWebLock } from './idb.js';
import { collectReferencedCids, GENESIS_HLC, HLC_ZERO, isPersonalEntityKey, makeReg, migrateLegacyToEntities, nextStamp } from '../model/crdt.js';
import { base64UrlToBytes, bytesToBase64Url, compressBytes, dataUrlToBlob, decompressBytes, deriveV2Keys, localCidOf } from '../model/crypto.js';
import { classifyLegacyThumb, readFitMarker } from '../model/dial-visual.js';

export const LEGACY_ARCHIVE_TTL_MS = 30 * 86400_000; // @sunset: 30d-post-migration
export const EMERGENCY_KEY = 'tabdial:emergency';
export const FULL_BACKUP_COPIES = 7;
export const MAX_BACKUP_COPIES = 90;
export const BEFORE_RESTORE_KEY = 'before-restore';

export const NOTE_INLINE_LIMIT = 4096;
const IMG_TAG_RE = /<img\b[^>]*>/gi;
const DATA_SRC_ATTR_RE = /\bsrc\s*=\s*(["'])(data:image\/[^"']+)\1/i;
const DATA_CID_ATTR_RE = /\bdata-cid\s*=\s*(["'])([A-Za-z0-9_-]{32})\1/gi;
const enc = new TextEncoder();
const dec = new TextDecoder();
const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const cloneJson = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const localDay = (now = Date.now()) => {
  const d = new Date(now);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export const isVisualBlobBackground = (e) => e?.kind === 'setting' && e?.id === 'background' && Boolean(e.value?.v?.cid || (typeof e.value?.v === 'string' && e.value.v.startsWith('blob:')));

export function stripVisualEntities(entities) {
  const out = {};
  for (const [k, e] of Object.entries(entities || {})) {
    if (!e || typeof e !== 'object') continue;
    if (e.kind === 'dial') {
      const { thumb: _thumb, siteIcon: _icon, ...rest } = e;
      out[k] = rest;
    } else if (isVisualBlobBackground(e)) {
      continue;
    } else out[k] = e;
  }
  return out;
}

function countLegacyDials(groups) {
  let n = 0;
  const walk = (items) => { for (const it of items || []) { if (Array.isArray(it?.dials)) walk(it.dials); else if (it) n += 1; } };
  for (const g of groups || []) if (!g?.team) walk(g.dials);
  return n;
}

async function collectDataBlob(dataUrl, cidMap, blobRecords, now) {
  if (typeof dataUrl !== 'string' || !/^data:/i.test(dataUrl)) return '';
  if (cidMap.has(dataUrl)) return cidMap.get(dataUrl);
  let blob;
  try { blob = dataUrlToBlob(dataUrl); } catch { return ''; }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const cid = await localCidOf(bytes);
  cidMap.set(dataUrl, cid);
  if (!blobRecords.has(cid)) {
    blobRecords.set(cid, { cid, blob, size: bytes.byteLength, mime: blob.type || 'application/octet-stream', createdAt: now, unreferencedAt: 0 });
  }
  return cid;
}

export async function prepareNoteBody({ html = '', bodyCid = '', bodyBlob = null, mediaCids = [], cidMap = new Map(), blobRecords = new Map(), now = Date.now() } = {}) {
  const cids = new Set(Array.isArray(mediaCids) ? mediaCids.filter((c) => typeof c === 'string' && c.length > 0) : []);
  const rewriteHtml = async (srcHtml) => {
    if (typeof srcHtml !== 'string' || !srcHtml) return '';
    let out = '';
    let cursor = 0;
    for (const m of srcHtml.matchAll(IMG_TAG_RE)) {
      out += srcHtml.slice(cursor, m.index);
      let tag = m[0];
      const srcMatch = DATA_SRC_ATTR_RE.exec(tag);
      if (srcMatch) {
        const cid = await collectDataBlob(srcMatch[2], cidMap, blobRecords, now);
        if (cid) {
          cids.add(cid);
          tag = tag.replace(/\s*\bdata-cid\s*=\s*(["'])[^"']*\1/gi, '').replace(DATA_SRC_ATTR_RE, `data-cid="${cid}"`);
        }
      }
      for (const cm of tag.matchAll(DATA_CID_ATTR_RE)) cids.add(cm[2]);
      out += tag;
      cursor = m.index + m[0].length;
    }
    out += srcHtml.slice(cursor);
    return out;
  };
  const putHtmlBlob = async (text) => {
    const bytes = enc.encode(text);
    const cid = await localCidOf(bytes);
    if (!blobRecords.has(cid)) blobRecords.set(cid, { cid, blob: new Blob([bytes], { type: 'text/html;charset=utf-8' }), size: bytes.byteLength, mime: 'text/html;charset=utf-8', createdAt: now, unreferencedAt: 0 });
    return cid;
  };
  if (bodyBlob) {
    const text = typeof bodyBlob.text === 'function' ? await bodyBlob.text() : '';
    if (text && (text.includes('data:image/') || text.includes('data-cid='))) {
      const transformed = await rewriteHtml(text);
      return { inlineHtml: '', bodyCid: transformed !== text ? await putHtmlBlob(transformed) : await (async () => { const b = new Uint8Array(await bodyBlob.arrayBuffer()); const c = await localCidOf(b); if (!blobRecords.has(c)) blobRecords.set(c, { cid: c, blob: bodyBlob, size: b.byteLength, mime: bodyBlob.type || 'text/html;charset=utf-8', createdAt: now, unreferencedAt: 0 }); return c; })(), mediaCids: [...cids].sort() };
    }
    const bytes = new Uint8Array(await bodyBlob.arrayBuffer());
    const cid = await localCidOf(bytes);
    if (!blobRecords.has(cid)) blobRecords.set(cid, { cid, blob: bodyBlob, size: bytes.byteLength, mime: bodyBlob.type || 'text/html;charset=utf-8', createdAt: now, unreferencedAt: 0 });
    return { inlineHtml: '', bodyCid: cid, mediaCids: [...cids].sort() };
  }
  const transformed = await rewriteHtml(html);
  if (transformed.length > NOTE_INLINE_LIMIT) {
    return { inlineHtml: '', bodyCid: await putHtmlBlob(transformed), mediaCids: [...cids].sort() };
  }
  return { inlineHtml: transformed, bodyCid: bodyCid || '', mediaCids: [...cids].sort() };
}

async function indexLegacyMedia(raw, cidMap, blobRecords, now) {
  const walkDials = async (items) => {
    for (const it of items || []) {
      if (!it || typeof it !== 'object') continue;
      if (Array.isArray(it.dials)) await walkDials(it.dials);
      else {
        if (typeof it.image === 'string' && it.image.startsWith('data:')) await collectDataBlob(it.image, cidMap, blobRecords, now);
        if (typeof it.icon === 'string' && it.icon.startsWith('data:')) await collectDataBlob(it.icon, cidMap, blobRecords, now);
      }
    }
  };
  for (const g of raw?.groups || []) await walkDials(g?.dials);
  for (const n of raw?.notes || []) {
    if (typeof n?.html !== 'string' || !n.html) continue;
    const prep = await prepareNoteBody({ html: n.html, bodyCid: n.bodyCid, mediaCids: n.mediaCids, cidMap, blobRecords, now });
    n.html = prep.inlineHtml;
    n.bodyCid = prep.bodyCid;
    if (prep.mediaCids.length) n.mediaCids = prep.mediaCids;
  }
  if (typeof raw?.settings?.background === 'string' && raw.settings.background.startsWith('data:')) {
    await collectDataBlob(raw.settings.background, cidMap, blobRecords, now);
  }
}

async function readLegacyMediaBlobs(legacyMediaDb, blobRecords, now) {
  const mediaRefs = {};
  const db = await (legacyMediaDb ? Promise.resolve(legacyMediaDb) : new Promise((resolve) => {
    if (typeof globalThis.indexedDB?.open !== 'function') return resolve(null);
    try {
      const req = globalThis.indexedDB.open('tabdial-media', 1);
      req.onupgradeneeded = (ev) => { try { ev.target?.transaction?.abort(); } catch {} resolve(null); };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch { resolve(null); }
  }));
  if (!db) return mediaRefs;
  try {
    if (!db.objectStoreNames?.contains('videos')) return mediaRefs;
    const rows = await new Promise((resolve) => {
      const tx = db.transaction(['videos'], 'readonly');
      const store = tx.objectStore('videos');
      let [keys, vals] = [[], []];
      store.getAllKeys().onsuccess = (e) => { keys = e.target.result || []; };
      store.getAll().onsuccess = (e) => { vals = e.target.result || []; };
      tx.oncomplete = () => resolve(keys.map((k, i) => [k, vals[i]]));
      tx.onerror = () => resolve([]);
      tx.onabort = () => resolve([]);
    });
    for (const [key, blob] of rows) {
      if (!blob || typeof blob.arrayBuffer !== 'function') continue;
      const bytes = new Uint8Array(await blob.arrayBuffer());
      const cid = await localCidOf(bytes);
      if (!blobRecords.has(cid)) blobRecords.set(cid, { cid, blob, size: bytes.byteLength, mime: blob.type || 'video/webm', createdAt: now, unreferencedAt: 0 });
      mediaRefs[String(key)] = cid;
    }
  } catch {} finally {
    if (!legacyMediaDb && typeof db.close === 'function') { try { db.close(); } catch {} }
  }
  return mediaRefs;
}

function parseSyncSeenGroups(listJson, localGroups) {
  if (typeof listJson !== 'string' || !listJson) return null;
  let raw;
  try { raw = JSON.parse(listJson); } catch { return null; }
  if (!Array.isArray(raw)) return null;
  const localById = new Map();
  const idx = (items) => { for (const it of items || []) { if (Array.isArray(it?.dials)) idx(it.dials); else if (it?.id) localById.set(it.id, it); } };
  for (const g of localGroups || []) if (!g?.team) idx(g.dials);
  const parseItem = (row) => {
    if (!Array.isArray(row) || typeof row[0] !== 'string') return null;
    if (Array.isArray(row[2])) return { id: row[0], name: String(row[1] || ''), dials: row[2].map(parseItem).filter(Boolean) };
    const ld = localById.get(row[0]);
    const preserveAll = row.length === 3;
    return {
      id: row[0], url: String(row[1] || ''), title: String(row[2] || ''),
      image: (preserveAll || row[3]) ? (ld?.image || '') : '',
      icon: (preserveAll || row[4]) ? (ld?.icon || '') : '',
      color: ld?.color || '', bg: ld?.bg || '', shape: ld?.shape || null,
    };
  };
  return raw.filter((g) => Array.isArray(g) && typeof g[0] === 'string' && Array.isArray(g[2])).map((g) => ({ id: g[0], name: String(g[1] || ''), dials: g[2].map(parseItem).filter(Boolean) }));
}

function buildBaseline(syncSeen, webdavSeen, webdavCfg, syncCode, localLegacy) {
  const fromSync = () => {
    const groups = parseSyncSeenGroups(syncSeen?.list, localLegacy?.groups);
    if (!groups) return null;
    const localNotes = new Map((localLegacy?.notes || []).map((n) => [n.id, n]));
    const notes = Array.isArray(syncSeen.notes)
      ? syncSeen.notes.filter((r) => Array.isArray(r) && typeof r[0] === 'string').map((r) => ({ id: r[0], rev: String(r[1] || ''), at: 0, html: localNotes.get(r[0])?.rev === r[1] ? (localNotes.get(r[0]).html || '') : String(r[3] || '') }))
      : (localLegacy?.notes || []);
    const rep = new Map(Array.isArray(syncSeen.todoRepeats) ? syncSeen.todoRepeats : []);
    const todos = Array.isArray(syncSeen.todos)
      ? syncSeen.todos.filter((r) => Array.isArray(r) && typeof r[0] === 'string').map((r) => ({ id: r[0], text: String(r[3] || ''), done: r[4] === 1, pos: Number.isFinite(r[5]) ? r[5] : 0, due: typeof r[6] === 'string' ? r[6] : '', repeat: rep.get(r[0]) || '' }))
      : (localLegacy?.todos || []);
    const settings = isObj(syncSeen.look?.theirs) ? syncSeen.look.theirs : (isObj(syncSeen.look?.mine) ? syncSeen.look.mine : (localLegacy?.settings || {}));
    return { groups, settings, notes, todos, stacks: Array.isArray(syncSeen.stacksBase) ? syncSeen.stacksBase : (localLegacy?.stacks || []) };
  };
  const fromDav = () => (Array.isArray(webdavSeen?.groups) ? {
    groups: webdavSeen.groups,
    settings: isObj(webdavSeen.look) ? webdavSeen.look : (isObj(webdavSeen.settings) ? webdavSeen.settings : {}),
    notes: Array.isArray(webdavSeen.notes) ? webdavSeen.notes : [],
    todos: Array.isArray(webdavSeen.todos) ? webdavSeen.todos : [],
    stacks: Array.isArray(webdavSeen.stacks) ? webdavSeen.stacks : [],
  } : null);
  return (syncCode || syncSeen?.space) ? fromSync() : (webdavCfg?.mode === 'sync' ? fromDav() : fromSync());
}

async function migrateTeamEntities(localLegacy, syncTeams, cidMap, blobRecords, now) {
  const out = {};
  const byTeam = new Map();
  for (const [id, info] of Object.entries(localLegacy?.teams || {})) byTeam.set(id, { info: isObj(info) ? cloneJson(info) : {}, groups: [] });
  for (const [id, info] of Object.entries(syncTeams || {})) {
    if (!byTeam.has(id)) byTeam.set(id, { info: {}, groups: [] });
    if (isObj(info)) byTeam.get(id).member = cloneJson(info);
  }
  const mapItem = async (it) => {
    if (Array.isArray(it.dials)) return { id: it.id, name: it.name || '', dials: await Promise.all(it.dials.map(mapItem)) };
    const thumbCid = typeof it.image === 'string' && it.image.startsWith('data:') ? await collectDataBlob(it.image, cidMap, blobRecords, now) : '';
    const iconCid = typeof it.icon === 'string' && it.icon.startsWith('data:') ? await collectDataBlob(it.icon, cidMap, blobRecords, now) : '';
    return {
      id: it.id, url: it.url || '', title: it.title || '',
      ...(thumbCid && { thumb: { cid: thumbCid, source: classifyLegacyThumb(it.image, it.shape), fit: readFitMarker(it.image) } }),
      ...(iconCid && { siteIcon: { cid: iconCid, urlKey: it.url || '' } }),
      ...(it.pic && { pic: it.pic }), ...(it.ico && { ico: it.ico }),
    };
  };
  for (const g of localLegacy?.groups || []) {
    if (!g?.team) continue;
    if (!byTeam.has(g.team)) byTeam.set(g.team, { info: {}, groups: [] });
    byTeam.get(g.team).groups.push({ id: g.id, name: g.name || '', team: g.team, dials: await Promise.all((g.dials || []).map(mapItem)) });
  }
  for (const [id, data] of byTeam) out[`team:${id}`] = { kind: 'team', id, ...data.info, ...(data.member && { member: data.member }), groups: data.groups, updatedAt: now };
  return out;
}

async function migrateLegacyBackups(localAll, cidMap, blobRecords, now, actor) {
  const metaByDay = new Map((Array.isArray(localAll.backups) ? localAll.backups : []).filter((b) => b?.day).map((b) => [b.day, b]));
  const days = new Set(metaByDay.keys());
  for (const k of Object.keys(localAll)) if (k.startsWith('backup:')) days.add(k.slice(7));
  const daily = [...days].filter((d) => d !== BEFORE_RESTORE_KEY && isObj(localAll[`backup:${d}`])).sort((a, b) => b.localeCompare(a)).slice(0, MAX_BACKUP_COPIES);
  const targets = daily.map((day, idx) => ({ day, key: `backup:${day}`, full: idx < FULL_BACKUP_COPIES }));
  if (isObj(localAll[`backup:${BEFORE_RESTORE_KEY}`])) targets.unshift({ day: BEFORE_RESTORE_KEY, key: BEFORE_RESTORE_KEY, full: true });
  const records = [];
  for (const { day, key, full } of targets) {
    const raw = cloneJson(localAll[`backup:${day}`]);
    if (full) await indexLegacyMedia(raw, cidMap, blobRecords, now);
    const fullEntities = migrateLegacyToEntities(raw, null, now, actor, { cidOf: (u) => cidMap.get(u) || '' });
    const entities = full ? fullEntities : stripVisualEntities(fullEntities);
    records.push({
      key, day, slim: !full,
      dials: metaByDay.get(day)?.dials ?? countLegacyDials(raw.groups),
      groups: metaByDay.get(day)?.groups ?? (raw.groups || []).filter((g) => !g?.team).length,
      activeGroup: raw.activeGroup || '',
      entities, cids: full ? [...collectReferencedCids(entities)] : [], createdAt: now,
    });
  }
  return records;
}

const FROSTED_DEFAULTS={layout:'grid',dialStyle:'icon',columns:7,size:100,gap:20,radius:22,text:13,titles:true,bgDim:15,bgBlur:0,cardOpacity:85,theme:'',background:'photos/lake.webp'};

export async function ensureMigrated({ now = Date.now(), storageLocal = globalThis.chrome?.storage?.local, storageSync = globalThis.chrome?.storage?.sync, legacyMediaDb = null } = {}) {
  return withWebLock('tabdial-migrate-v2', async () => {
    const existingFlag = await getMetaRecord('migratedV2');
    if (existingFlag?.done) return { migrated: false, alreadyMigrated: true, meta: existingFlag };
    if (!storageLocal) return { migrated: false, skipped: true };

    const [localAll, syncGot] = await Promise.all([
      storageLocal.get(null).then((r) => r || {}),
      storageSync ? storageSync.get(['syncCode', 'teams']).catch(() => ({})) : Promise.resolve({}),
    ]);
    const legacyTabdial = isObj(localAll.tabdial) ? cloneJson(localAll.tabdial) : null;
    const legacyStacks = Array.isArray(localAll.tabdialStacks?.stacks) && localAll.tabdialStacks.stacks.length
      ? cloneJson(localAll.tabdialStacks.stacks)
      : (Array.isArray(localAll.stacks) && localAll.stacks.length
        ? cloneJson(localAll.stacks)
        : (Array.isArray(legacyTabdial?.settings?.stacks) ? cloneJson(legacyTabdial.settings.stacks) : []));
    const [syncSeen, webdavSeen, webdavCfg] = [isObj(localAll.syncSeen) ? localAll.syncSeen : null, isObj(localAll.webdavSeen) ? localAll.webdavSeen : null, isObj(localAll.webdav) ? localAll.webdav : null];
    const syncCode = typeof syncGot?.syncCode === 'string' && syncGot.syncCode.trim() ? syncGot.syncCode.trim() : '';
    const emergencySnap = localAll[EMERGENCY_KEY]?.data ? await readEmergencySnapshot({ storageLocal }).catch(() => null) : null;
    const legacyAt = Number(legacyTabdial?.updatedAt || legacyTabdial?.at || 0);
    const useEmergency = Boolean(
      emergencySnap?.entities && isObj(emergencySnap.entities) && Object.keys(emergencySnap.entities).length > 0
      && (!legacyTabdial || !legacyAt || !(emergencySnap.at < legacyAt)),
    );
    const baseline = buildBaseline(syncSeen, webdavSeen, webdavCfg, syncCode, legacyTabdial || {});
    const isFreshInstall = !useEmergency && !legacyTabdial && !baseline;
    const defaultGroupName = isFreshInstall ? (globalThis.chrome?.i18n?.getMessage?.('defaultGroup') || 'Home') : '';
    const localLegacy = legacyTabdial
      ? { ...legacyTabdial, stacks: legacyStacks }
      : isFreshInstall
        ? { groups: [{ id: 'g1', name: defaultGroupName, dials: [] }], settings: { ...FROSTED_DEFAULTS }, notes: [], todos: [], stacks: legacyStacks, activeGroup: 'g1' }
        : { groups: [], settings: {}, notes: [], todos: [], stacks: legacyStacks };

    const cidMap = new Map();
    const blobRecords = new Map();
    if (legacyTabdial) await indexLegacyMedia(localLegacy, cidMap, blobRecords, now);
    const posterCids = {};
    if (typeof localAll.videoPoster === 'string' && localAll.videoPoster.startsWith('data:')) posterCids.videoPoster = await collectDataBlob(localAll.videoPoster, cidMap, blobRecords, now);
    if (isObj(localAll.livePoster) && typeof localAll.livePoster.image === 'string' && localAll.livePoster.image.startsWith('data:')) posterCids.livePoster = { bg: localAll.livePoster.bg || '', cid: await collectDataBlob(localAll.livePoster.image, cidMap, blobRecords, now) };
    const videoMediaRefs = await readLegacyMediaBlobs(legacyMediaDb, blobRecords, now);

    const actorId = makeActorId();
    const genesisStamp = isFreshInstall ? HLC_ZERO : GENESIS_HLC;
    const legacyEntities = (!useEmergency || legacyTabdial)
      ? migrateLegacyToEntities(localLegacy, baseline, now, actorId, { cidOf: (u) => cidMap.get(u) || '', genesisStamp })
      : null;
    const entities = useEmergency ? cloneJson(emergencySnap.entities) : legacyEntities;
    const bg = localLegacy?.settings?.background;
    if (typeof bg === 'string' && bg.startsWith('data:') && cidMap.has(bg) && (!useEmergency || !entities['setting:background'])) {
      const bgCid = cidMap.get(bg);
      entities['setting:background'] = {
        kind: 'setting', id: 'background',
        value: makeReg({ cid: bgCid, mime: blobRecords.get(bgCid)?.mime || 'application/octet-stream' }, baseline && baseline.settings?.background !== bg ? nextStamp(GENESIS_HLC, now, actorId, 0) : genesisStamp),
      };
    }
    if (useEmergency && legacyEntities) {
      for (const [k, le] of Object.entries(legacyEntities)) {
        const cur = entities[k];
        if (!cur) continue;
        if (k.startsWith('dial:')) {
          if (!cur.thumb && le.thumb) cur.thumb = le.thumb;
          if (!cur.siteIcon && le.siteIcon) cur.siteIcon = le.siteIcon;
        } else if (k.startsWith('note:') && cur.active && le.active) {
          const fallback = Object.values(le.active)[0];
          if (fallback?.bodyCid) {
            for (const entry of Object.values(cur.active)) {
              if (!entry.inlineHtml && !entry.bodyCid) entry.bodyCid = fallback.bodyCid;
            }
          }
        }
      }
    }
    if (legacyTabdial || syncGot?.teams) {
      const teams = await migrateTeamEntities(localLegacy, syncGot?.teams, cidMap, blobRecords, now);
      for (const [k, te] of Object.entries(teams)) if (!entities[k]) entities[k] = te;
    }
    const backupRecords = await migrateLegacyBackups(localAll, cidMap, blobRecords, now, actorId);

    // Channel detection checks webdav.mode, syncSeen.space, AND chrome.storage.sync.syncCode.
    let [activeChannel, spaceId] = ['browser', 'browser'];
    if (syncCode || syncSeen?.space) {
      activeChannel = 'sync_code';
      spaceId = syncSeen?.space || (await deriveV2Keys(syncCode).then((k) => k.credentialHash).catch(() => 'pending'));
    } else if (webdavCfg?.mode === 'sync') {
      activeChannel = 'webdav';
      spaceId = webdavCfg.syncFileUrl || webdavCfg.fileUrl || webdavCfg.displayUrl || 'webdav';
    }
    const cursors = { [`${activeChannel}:${spaceId}`]: { siteSpace: syncSeen?.space || '', siteVersion: Number.isSafeInteger(syncSeen?.version) ? syncSeen.version : 0, version: 0, etag: webdavSeen?.etag || webdavCfg?.syncEtag || '', legacyRev: syncSeen?.rev || '' } };
    const migratedMeta = {
      done: true, at: now, activeChannel, archiveKey: 'tabdial', legacySyncCodePreserved: Boolean(syncCode),
      blobCount: blobRecords.size, backupCount: backupRecords.length,
      ...(useEmergency && { recoveredFromEmergency: true, emergencyDay: emergencySnap.day || '' }),
    };

    // Single atomic IDB write; preserve chrome.storage.local['tabdial'] and chrome.storage.sync['syncCode'].
    let seededFresh = false;
    await runEntityTx([STORES.entities, STORES.blobs, STORES.backups, STORES.meta], (ctx) => {
      if (ctx.meta.migratedV2?.done) return;
      ctx.clock.actorId = actorId;
      ctx.clock.epoch = 0;
      ctx.markClockDirty();
      const shouldPutEntities = (!isFreshInstall && !useEmergency) || Object.keys(ctx.entities).length === 0;
      if (shouldPutEntities) {
        seededFresh = isFreshInstall;
        for (const [k, ent] of Object.entries(entities)) ctx.putEntity(k, ent);
      }
      for (const rec of blobRecords.values()) ctx.putBlob(rec);
      for (const brec of backupRecords) ctx.putBackup(brec);
      ctx.putMeta('channel', { active: activeChannel, spaceId });
      ctx.putMeta('cursors', cursors);
      ctx.putMeta('siteSpace', syncSeen?.space || '');
      ctx.putMeta('siteVersion', Number.isSafeInteger(syncSeen?.version) ? syncSeen.version : 0);
      ctx.putMeta('ui:activeGroup', localLegacy?.activeGroup || '');
      ctx.putMeta('undoStack', []);
      ctx.putMeta('missingBlobs', []);
      if (Object.keys(videoMediaRefs).length) ctx.putMeta('videoMediaRefs', videoMediaRefs);
      if (Object.keys(posterCids).length) ctx.putMeta('posterCids', posterCids);
      ctx.putMeta('migratedV2', migratedMeta);
    }, { allEntities: isFreshInstall || useEmergency, metaKeys: ['migratedV2'] });

    if (!useEmergency && (!isFreshInstall || seededFresh)) await writeEmergencySnapshot(entities, now, { storageLocal, force: true }).catch(() => {});
    return { migrated: true, activeChannel, spaceId, blobCount: blobRecords.size, backupCount: backupRecords.length, entityCount: Object.keys(entities).length, ...(useEmergency && { recoveredFromEmergency: true }) };
  });
}

export async function cleanupLegacyArchiveIfExpired({ now = Date.now(), storageLocal = globalThis.chrome?.storage?.local } = {}) {
  const meta = await getMetaRecord('migratedV2');
  if (!meta?.done) return { cleaned: false, reason: 'not-migrated' };
  if (meta.legacyArchiveCleanedAt) return { cleaned: false, reason: 'already-cleaned' };
  if (now - meta.at < LEGACY_ARCHIVE_TTL_MS) return { cleaned: false, reason: 'not-expired' };
  if (!storageLocal) return { cleaned: false, reason: 'no-storage' };
  await storageLocal.remove('tabdial');
  await putMetaRecord('migratedV2', { ...meta, legacyArchiveCleanedAt: now });
  return { cleaned: true };
}

export async function writeEmergencySnapshot(entities, now = Date.now(), { storageLocal = globalThis.chrome?.storage?.local, force = false } = {}) {
  if (!storageLocal || !entities) return { written: false, reason: 'missing-args' };
  const day = localDay(now);
  if (!force && (await storageLocal.get(EMERGENCY_KEY))?.[EMERGENCY_KEY]?.day === day) return { written: false, reason: 'already-today' };
  const personal = Object.fromEntries(Object.entries(entities).filter(([k, e]) => isPersonalEntityKey(k) && e));
  const raw = enc.encode(JSON.stringify(stripVisualEntities(personal)));
  const useDeflate = typeof CompressionStream === 'function';
  const payload = { v: 2, day, at: now, codec: useDeflate ? 'deflate-raw-b64url' : 'json-b64url', data: bytesToBase64Url(useDeflate ? await compressBytes(raw) : raw) };
  await storageLocal.set({ [EMERGENCY_KEY]: payload });
  return { written: true, day, bytes: payload.data.length };
}

export async function readEmergencySnapshot({ storageLocal = globalThis.chrome?.storage?.local } = {}) {
  const payload = (await storageLocal?.get(EMERGENCY_KEY))?.[EMERGENCY_KEY];
  if (!payload?.data) return null;
  const bytes = base64UrlToBytes(payload.data);
  const raw = payload.codec === 'deflate-raw-b64url' ? await decompressBytes(bytes) : bytes;
  return { day: payload.day, at: payload.at, entities: JSON.parse(dec.decode(raw)) };
}
