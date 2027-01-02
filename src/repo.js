// Transactional CRDT repository facade (Layer 2).
// DAG: imports only ./db/{idb,blob-pool,migrate}.js and ./model/{crdt,crypto,dial-visual}.js.
// No STATE_COMMIT, no full-tree diff, no chrome.storage.local['tabdial'] double-write mirror.
import { buildUndoPatch, collectSubtreeIds, countChildren, countTree, deepFreeze, diffEntityFields, enforceMonotonicLocalStamps, getAllEntities, getAllMetaRecords, getBackup, getBlobRecord, listBackupRecords, makeActorId, projectState, putMetaRecord, runEntityTx, stackTodosPatchOf, STORES } from './db/idb.js';
import { buildBlobRecord, createBlobUrlPool } from './db/blob-pool.js';
import { BEFORE_RESTORE_KEY, ensureMigrated, FULL_BACKUP_COPIES, isVisualBlobBackground, MAX_BACKUP_COPIES, prepareNoteBody, readEmergencySnapshot, stripVisualEntities, writeEmergencySnapshot } from './db/migrate.js';
import { applyEntityPatch, collectReferencedCids, compareHlc, detectActorCollision, entityKey, isLocalOnlyBackground, isPersonalEntityKey, isSyncableEntity, joinEntity, makeReg, pruneExpiredTombstones, rankForIndex, rebalanceRanks, reconcileLongOffline, resolveNoteConflict as crdtResolveNoteConflict, SET_SETTING_KEYS, TOMBSTONE_TTL_MS } from './model/crdt.js';
import { blobToDataUrl } from './model/crypto.js';
import { canOverwriteThumb } from './model/dial-visual.js';

export const PULSE_KEY = 'repo:pulse';
const MAX_UNDO_STACK = 50;
const MAX_PROXY_OPS = 256;
const SET_KEY_SET = new Set(SET_SETTING_KEYS);
const META_FIELDS = new Set(['kind', 'id', 'setKey', 'itemId', 'todos', 'active', 'seen']);
const CF_BRANCH_RE = /^cf_(.+?)__([A-Za-z0-9_-]*)$/;

const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const clone = (v) => (v === undefined ? undefined : structuredClone(v));
const genId = () => makeActorId();
const cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const localDay = (now = Date.now()) => { const d = new Date(now); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const pickFields = (src, fields, base = {}) => { for (const f of fields) if (Object.hasOwn(src, f)) base[f] = src[f]; return base; };

let committedEntities = {}, committedMeta = { rev: 0, undoStack: [] }, frozenState = null, pool = createBlobUrlPool();
let initialized = false, storageListener = null, storageAreaRef = null, proxyModeOverride = null, overlaySeq = 0;
const pendingOverlays = new Map(), listeners = new Set(), proxySeenOps = new Map(), inFlight = new Set(), PROXY_METHODS = {};
const trackTx = (p) => { inFlight.add(p); const done = () => inFlight.delete(p); p.then(done, done); return p; };
export async function whenFlushed() { while (inFlight.size) await Promise.allSettled([...inFlight]); }

export function setProxyModeForTest(enabled) { proxyModeOverride = typeof enabled === 'boolean' ? enabled : null; }
export function resetRepoStateForTest() {
  disposeRepo();
  committedEntities = {}; committedMeta = { rev: 0, undoStack: [] }; frozenState = null;
  pendingOverlays.clear(); listeners.clear(); proxySeenOps.clear();
  proxyModeOverride = null; initialized = false; pool = createBlobUrlPool();
}

const isFirefoxIncognito = () => (proxyModeOverride !== null ? proxyModeOverride : Boolean(
  globalThis.chrome?.extension?.inIncognitoContext
  && (/Firefox\//i.test(globalThis.navigator?.userAgent || '') || typeof globalThis.chrome?.runtime?.getBrowserInfo === 'function'),
));
const getStorageLocal = () => storageAreaRef || globalThis.chrome?.storage?.local || null;

async function callProxy(method, args, { mutates = false } = {}) {
  const res = await globalThis.chrome.runtime.sendMessage({ type: 'repo:proxy', opId: genId(), method, args, ...(mutates && { wantState: true }) });
  if (!res?.ok) throw new Error(res?.error || `Proxy call failed: ${method}`);
  if (mutates) {
    const next = res.state !== undefined ? res.state : await callProxy('getState', []);
    frozenState = deepFreeze(next);
    for (const fn of [...listeners]) { try { fn(frozenState); } catch {} }
  }
  return res.result;
}
// Store raw non-proxied impl in PROXY_METHODS so Event Page handling never recurses into sendMessage.
const proxied = (name, fn, mutates = true) => {
  PROXY_METHODS[name] = fn;
  return (...args) => (isFirefoxIncognito() ? callProxy(name, args, { mutates }) : fn(...args));
};

// ---------- Projection ----------

function rebuildProjection(notify = false) {
  let view = committedEntities;
  if (pendingOverlays.size) { view = { ...committedEntities }; for (const apply of pendingOverlays.values()) apply(view); }
  frozenState = projectState(view, committedMeta);
  if (notify) for (const fn of [...listeners]) { try { fn(frozenState); } catch {} }
  return frozenState;
}
export function onRepoChange(fn) {
  if (typeof fn !== 'function') return () => {};
  listeners.add(fn);
  return () => listeners.delete(fn);
}
async function emitPulse(state, now = Date.now()) {
  const storage = getStorageLocal();
  if (!storage) return;
  await storage.set({ [PULSE_KEY]: { rev: state.rev, ts: now, todos: state.todos.map((x) => ({ id: x.id, text: x.text, done: x.done, due: x.due, repeat: x.repeat, pos: x.pos })), widgets: Array.isArray(state.settings.widgets) ? JSON.parse(JSON.stringify(state.settings.widgets)) : [] } }).catch(() => {});
}
async function reloadFromIdb(notify = true) {
  const [entities, meta] = await Promise.all([getAllEntities(), getAllMetaRecords()]);
  committedEntities = entities; committedMeta = meta;
  return rebuildProjection(notify);
}

// ---------- Core Mutation Engine ----------

function pushUndo(ctx, op, entries, now) {
  const cids = new Set();
  for (const { before, after } of entries) {
    for (const ent of [before, after]) {
      if (ent?.kind && ent.id !== undefined) for (const c of collectReferencedCids({ [entityKey(ent.kind, ent.id, ent.itemId)]: ent })) cids.add(c);
    }
  }
  const item = {
    id: genId(), op, at: now,
    entries: entries.map((e) => { const d = diffEntityFields(e.before, e.after); return { key: e.key, before: clone(e.before), after: clone(e.after), ...(d.changedFields && { changedFields: d.changedFields }), ...(d.changedTodos && { changedTodos: d.changedTodos }) }; }),
    cids: [...cids],
  };
  ctx.putMeta('undoStack', [item, ...(Array.isArray(ctx.meta.undoStack) ? ctx.meta.undoStack : [])].slice(0, MAX_UNDO_STACK));
  return item.id;
}
function patchMonotonic(ctx, key, patch, now, opts = {}) {
  const before = ctx.entities[key] ? clone(ctx.entities[key]) : null;
  const after = enforceMonotonicLocalStamps(before, applyEntityPatch(before, patch, now, ctx.clock.actorId, ctx.clock.epoch, opts), now, ctx.clock);
  ctx.markClockDirty(); ctx.putEntity(key, after);
  return { key, before, after };
}
const bumpHlc = (a, b) => (compareHlc(a, b) >= 0 ? clone(a) : clone(b));
function restoreNoteEntity(ctx, key, src, cur, now, { replaceAll = false } = {}) {
  const next = clone(src);
  const actor = ctx.clock.actorId;
  const nextSeen = {};
  const noteSeen = (a, h) => { if (h) nextSeen[a] = Object.hasOwn(nextSeen, a) ? bumpHlc(nextSeen[a], h) : clone(h); };
  for (const map of [src.seen, cur?.seen]) for (const [a, h] of Object.entries(map || {})) noteSeen(a, h);
  for (const [a, e] of Object.entries(cur?.active || {})) noteSeen(a, e?.hlc);
  const srcActive = src.active || {};
  const keys = Object.keys(srcActive);
  if (keys.length) {
    let floor = cur?.deleted?.t;
    for (const h of Object.values(nextSeen)) floor = floor ? bumpHlc(floor, h) : clone(h);
    const active = {};
    const primaryKey = Object.hasOwn(srcActive, actor) ? actor : (keys.includes('') ? '' : keys[0]);
    for (const [a, entry] of Object.entries(srcActive)) {
      if (a === primaryKey) {
        if (a !== actor) noteSeen(a, entry?.hlc);
        const s = ctx.stamp(floor, now);
        active[actor] = { ...clone(entry), hlc: s };
        nextSeen[actor] = s;
      } else if (a === '') {
        noteSeen('', entry?.hlc);
      } else {
        const prevHlc = entry?.hlc || { e: 0, p: 0, l: 0, a };
        const seenFloor = nextSeen[a];
        const hlc = seenFloor && compareHlc(prevHlc, seenFloor) <= 0
          ? { ...clone(prevHlc), e: Math.max((prevHlc.e || 0) + 1, (seenFloor.e || 0) + 1, ctx.clock.epoch) }
          : clone(prevHlc);
        active[a] = { ...clone(entry), hlc };
        nextSeen[a] = hlc;
      }
    }
    next.active = active;
  } else {
    next.active = {};
  }
  next.seen = nextSeen;
  next.deleted = makeReg(Boolean(src.deleted?.v), ctx.stamp(cur?.deleted?.t, now));
  ctx.putEntity(key, next);
}
const nodeKeyOf = (entities, id) => (entities[entityKey('dial', id)] ? entityKey('dial', id) : (entities[entityKey('folder', id)] ? entityKey('folder', id) : ''));
const personalSnap = (entities, slim = false) => {
  const personal = Object.fromEntries(Object.entries(entities).filter(([k, e]) => isPersonalEntityKey(k) && e).map(([k, e]) => [k, clone(e)]));
  return slim ? stripVisualEntities(personal) : personal;
};
async function resolveMediaRef(input, fallback, now, blobRecords) {
  if (!isObj(input) || (!input.blob && !input.dataUrl)) return input;
  const built = await buildBlobRecord(input.blob || input.dataUrl, { mime: input.mime, now });
  blobRecords.push(built.record);
  const { blob: _b, dataUrl: _d, mime: _m, ...rest } = input;
  return { ...rest, cid: built.cid, ...(fallback || {}) };
}
async function resolveDialPatch(id, src, urlHint, now, blobRecords, base = {}) {
  const patch = { ...base, kind: 'dial', id };
  if (Object.hasOwn(src, 'thumb')) patch.thumb = await resolveMediaRef(src.thumb, null, now, blobRecords);
  if (Object.hasOwn(src, 'siteIcon')) patch.siteIcon = await resolveMediaRef(src.siteIcon, urlHint ? { urlKey: urlHint } : null, now, blobRecords);
  return patch;
}
async function commitEntityTx({ op, entityKeys = [], allEntities = false, blobRecords = [], metaKeys = [], overlay, run, now = Date.now(), pulse = true }) {
  const overlayId = overlay ? ++overlaySeq : 0;
  if (overlay) { pendingOverlays.set(overlayId, overlay); rebuildProjection(true); }
  const txPromise = runEntityTx(
    blobRecords.length ? [STORES.entities, STORES.blobs, STORES.meta] : [STORES.entities, STORES.meta],
    (ctx) => {
      for (const rec of blobRecords) if (rec?.cid) ctx.putBlob(rec);
      const res = run(ctx);
      if (Array.isArray(res?.undoEntries) && res.undoEntries.length) res.undoId = pushUndo(ctx, op, res.undoEntries, now);
      return res;
    },
    { entityKeys, allEntities, metaKeys: ['undoStack', ...metaKeys] },
  );
  let txOut;
  try {
    txOut = await trackTx(txPromise);
  } catch (err) {
    if (overlay) { pendingOverlays.delete(overlayId); rebuildProjection(true); }
    throw err;
  }
  if (overlay) pendingOverlays.delete(overlayId);
  const prevRev = committedMeta.rev || 0;
  let state;
  if (txOut.rev > prevRev + 1 || txOut.rev < prevRev) {
    state = await reloadFromIdb(true);
  } else {
    for (const [k, ent] of txOut.entityPuts) committedEntities[k] = ent;
    for (const k of txOut.entityDeletes) delete committedEntities[k];
    for (const [k, v] of txOut.metaPuts) committedMeta[k] = v;
    for (const k of txOut.metaDeletes) delete committedMeta[k];
    committedMeta.rev = txOut.rev; committedMeta.clock = txOut.clock;
    state = rebuildProjection(true);
  }
  if (pulse) await emitPulse(state, now);
  return { ...(txOut.result || {}), rev: txOut.rev };
}
const patchOne = (op, kind, id, patch, now, opts) => {
  const key = entityKey(kind, id);
  return commitEntityTx({ op, entityKeys: [key], now, run: (ctx) => ({ id, undoEntries: [patchMonotonic(ctx, key, { ...patch, kind, id }, now, opts)] }) });
};

// ---------- Init / Read ----------

const refreshProxyState = async () => {
  const next = deepFreeze(await callProxy('getState', [], { mutates: false }));
  frozenState = next;
  for (const fn of [...listeners]) { try { fn(frozenState); } catch {} }
  return next;
};
const attachStorageListener = () => {
  if (storageListener || !globalThis.chrome?.storage?.onChanged?.addListener) return;
  storageListener = (changes, area) => {
    const rev = changes?.[PULSE_KEY]?.newValue?.rev;
    if (area !== 'local' || !Number.isSafeInteger(rev)) return;
    const curRev = isFirefoxIncognito() ? (frozenState?.rev || 0) : (committedMeta.rev || 0);
    if (rev > curRev) (isFirefoxIncognito() ? refreshProxyState() : reloadFromIdb(true)).catch(() => {});
  };
  globalThis.chrome.storage.onChanged.addListener(storageListener);
};
export const reloadFromDb = () => (isFirefoxIncognito() ? refreshProxyState() : reloadFromIdb(true));
export async function initRepo({ now = Date.now(), storageLocal, storageSync, legacyMediaDb } = {}) {
  if (storageLocal) storageAreaRef = storageLocal;
  if (isFirefoxIncognito()) { frozenState = deepFreeze(await callProxy('getState', [], { mutates: false })); attachStorageListener(); initialized = true; return frozenState; }
  try {
    await ensureMigrated({ now, storageLocal: getStorageLocal(), storageSync, legacyMediaDb });
    const state = await reloadFromIdb(true);
    attachStorageListener();
    initialized = true;
    return state;
  } catch (err) {
    const snap = await readEmergencySnapshot({ storageLocal: getStorageLocal() }).catch(() => null);
    if (!snap?.entities || !Object.keys(snap.entities).length) throw err;
    committedEntities = clone(snap.entities);
    committedMeta = { rev: 0, undoStack: [], recoveredFromEmergency: true, emergencyDay: snap.day || '' };
    const state = rebuildProjection(true);
    attachStorageListener();
    initialized = true;
    return state;
  }
}
export function disposeRepo() {
  if (storageListener && globalThis.chrome?.storage?.onChanged?.removeListener) globalThis.chrome.storage.onChanged.removeListener(storageListener);
  storageListener = null; storageAreaRef = null; pool.revokeAll();
}
const rawGetState = () => (frozenState || rebuildProjection(false));
PROXY_METHODS.getState = rawGetState;
export const getState = rawGetState;
export const getEntities = proxied('getEntities', () => getAllEntities(), false);
export const getMeta = proxied('getMeta', () => getAllMetaRecords(), false);
export const getBlob = proxied('getBlob', async (cid) => (await getBlobRecord(cid))?.blob || null, false);
export const getBlobDataUrl = async (cid) => { const b = await getBlob(cid); return b ? blobToDataUrl(b) : ''; };
export const getPool = () => pool;
export const isRepoInitialized = () => initialized;

// ---------- Groups / Folders / Dials ----------

export const addGroup = proxied('addGroup', ({ id = genId(), name = '', rank, now = Date.now() } = {}) => {
  const key = entityKey('group', id);
  return commitEntityTx({
    op: 'addGroup', allEntities: rank === undefined, entityKeys: [key], now,
    overlay: (v) => { v[key] = applyEntityPatch(null, { kind: 'group', id, name, rank: rank ?? 'z', deleted: false }, now, committedMeta.clock?.actorId || 'opt'); },
    run: (ctx) => ({ id, undoEntries: [patchMonotonic(ctx, key, { kind: 'group', id, name, rank: rank ?? rankForIndex(countTree(ctx.entities).groups), deleted: false }, now)] }),
  });
});
export const renameGroup = proxied('renameGroup', (id, name, { now = Date.now() } = {}) => patchOne('renameGroup', 'group', id, { name }, now));
export const deleteGroup = proxied('deleteGroup', (id, { now = Date.now() } = {}) => commitEntityTx({
  op: 'deleteGroup', allEntities: true, now,
  run: (ctx) => {
    const gKey = entityKey('group', id);
    if (!ctx.entities[gKey]) return { id, deleted: false };
    const undoEntries = [patchMonotonic(ctx, gKey, { kind: 'group', id, deleted: true }, now)];
    for (const vid of collectSubtreeIds(ctx.entities, [id])) {
      const k = vid === id ? '' : nodeKeyOf(ctx.entities, vid);
      if (k) undoEntries.push(patchMonotonic(ctx, k, { kind: ctx.entities[k].kind, id: vid, deleted: true }, now));
    }
    return { id, deleted: true, undoEntries };
  },
}));
export const reorderGroups = proxied('reorderGroups', (orderedIds, { now = Date.now() } = {}) => commitEntityTx({
  op: 'reorderGroups', entityKeys: (orderedIds || []).map((id) => entityKey('group', id)), now,
  run: (ctx) => {
    const ranks = rebalanceRanks(orderedIds.length);
    const undoEntries = [];
    orderedIds.forEach((id, i) => {
      const k = entityKey('group', id);
      if (ctx.entities[k] && ctx.entities[k].rank?.v !== ranks[i]) undoEntries.push(patchMonotonic(ctx, k, { kind: 'group', id, rank: ranks[i] }, now));
    });
    return { undoEntries };
  },
}));
export const addFolder = proxied('addFolder', ({ id = genId(), parent, name = '', rank, now = Date.now() } = {}) => {
  const key = entityKey('folder', id);
  return commitEntityTx({
    op: 'addFolder', allEntities: rank === undefined, entityKeys: [key], now,
    run: (ctx) => ({ id, undoEntries: [patchMonotonic(ctx, key, { kind: 'folder', id, parent, name, rank: rank ?? rankForIndex(countChildren(ctx.entities, parent)), deleted: false }, now)] }),
  });
});
export const renameFolder = proxied('renameFolder', (id, name, { now = Date.now() } = {}) => patchOne('renameFolder', 'folder', id, { name }, now));
const rawDeleteNodes = (nodeIds, { now = Date.now() } = {}) => commitEntityTx({
  op: 'deleteNodes', allEntities: true, now,
  run: (ctx) => {
    const undoEntries = [];
    for (const id of collectSubtreeIds(ctx.entities, nodeIds)) {
      const k = nodeKeyOf(ctx.entities, id);
      if (k) undoEntries.push(patchMonotonic(ctx, k, { kind: ctx.entities[k].kind, id, deleted: true }, now));
    }
    return { undoEntries, deletedIds: undoEntries.map((u) => u.after.id) };
  },
});
export const deleteNodes = proxied('deleteNodes', rawDeleteNodes);
export const deleteFolder = proxied('deleteFolder', (id, opts) => rawDeleteNodes([id], opts));

export const addDial = proxied('addDial', async ({ id = genId(), parent, url = '', title = '', rank, thumb = null, siteIcon = null, color = '', bg = '', now = Date.now() } = {}) => {
  const blobRecords = [];
  const media = await resolveDialPatch(id, { thumb, siteIcon }, url, now, blobRecords);
  const key = entityKey('dial', id);
  return commitEntityTx({
    op: 'addDial', allEntities: rank === undefined, entityKeys: [key], blobRecords, now,
    overlay: (v) => { v[key] = applyEntityPatch(null, { ...media, parent, url, title, rank: rank ?? 'z', color, bg, deleted: false }, now, committedMeta.clock?.actorId || 'opt'); },
    run: (ctx) => ({ id, undoEntries: [patchMonotonic(ctx, key, { ...media, parent, url, title, rank: rank ?? rankForIndex(countChildren(ctx.entities, parent)), color, bg, deleted: false }, now, { forbidOverwriteCustom: false })] }),
  });
});
export const patchDial = proxied('patchDial', async (id, changes = {}, { now = Date.now(), forbidOverwriteCustom = true } = {}) => {
  const blobRecords = [];
  const patch = await resolveDialPatch(id, changes, changes.url, now, blobRecords, changes);
  const key = entityKey('dial', id);
  return commitEntityTx({
    op: 'patchDial', entityKeys: [key], blobRecords, now,
    overlay: (v) => { if (v[key]) v[key] = applyEntityPatch(v[key], patch, now, committedMeta.clock?.actorId || 'opt', committedMeta.clock?.epoch || 0, { forbidOverwriteCustom }); },
    run: (ctx) => ({ id, undoEntries: [patchMonotonic(ctx, key, patch, now, { forbidOverwriteCustom })] }),
  });
});
export const batchPatchDialMedia = proxied('batchPatchDialMedia', async (items = [], { now = Date.now(), forbidOverwriteCustom = true } = {}) => {
  const [blobRecords, prepared] = [[], []];
  for (const item of items) prepared.push(await resolveDialPatch(item.id, item, item.urlKey, now, blobRecords));
  return commitEntityTx({
    op: 'batchPatchDialMedia', entityKeys: prepared.map((p) => entityKey('dial', p.id)), blobRecords, now,
    run: (ctx) => {
      const [undoEntries, skippedCustom] = [[], []];
      for (const patch of prepared) {
        const key = entityKey('dial', patch.id);
        const cur = ctx.entities[key];
        if (!cur) continue;
        if (Object.hasOwn(patch, 'thumb') && !canOverwriteThumb(cur.thumb?.v, { source: patch.thumb?.source, forbidOverwriteCustom })) {
          skippedCustom.push(patch.id);
          if (Object.hasOwn(patch, 'siteIcon')) undoEntries.push(patchMonotonic(ctx, key, { kind: 'dial', id: patch.id, siteIcon: patch.siteIcon }, now, { forbidOverwriteCustom }));
          continue;
        }
        undoEntries.push(patchMonotonic(ctx, key, patch, now, { forbidOverwriteCustom }));
      }
      return { undoEntries, skippedCustom };
    },
  });
});
export const moveNodes = proxied('moveNodes', (nodeIds, targetParent, { ranks, now = Date.now() } = {}) => commitEntityTx({
  op: 'moveNodes', allEntities: true, now,
  run: (ctx) => {
    const undoEntries = [];
    nodeIds.forEach((id, idx) => {
      const k = nodeKeyOf(ctx.entities, id);
      if (k) undoEntries.push(patchMonotonic(ctx, k, { kind: ctx.entities[k].kind, id, parent: targetParent, ...(ranks?.[idx] !== undefined && { rank: ranks[idx] }) }, now));
    });
    return { undoEntries };
  },
}));
export const applyBatch = proxied('applyBatch', async (ops = [], { op = 'batch', now = Date.now(), forbidOverwriteCustom = false } = {}) => {
  const [blobRecords, prepared, keys] = [[], [], new Set()];
  for (const raw of ops || []) {
    if (!raw || !raw.kind || raw.kind === 'team') continue;
    const cf = raw.kind === 'note' ? CF_BRANCH_RE.exec(raw.id) : null;
    const key = raw.kind === 'setting_item' ? entityKey('setting_item', raw.setKey, raw.itemId) : entityKey(raw.kind, cf ? cf[1] : raw.id);
    if (!isPersonalEntityKey(key)) continue;
    let patch = { ...raw };
    if (raw.kind === 'dial' && (Object.hasOwn(raw, 'thumb') || Object.hasOwn(raw, 'siteIcon'))) {
      patch = await resolveDialPatch(raw.id, raw, raw.url, now, blobRecords, raw);
    } else if (raw.kind === 'setting' && raw.id === 'background' && isObj(raw.value) && (raw.value.blob || raw.value.dataUrl)) {
      patch.value = await resolveMediaRef(raw.value, null, now, blobRecords);
    } else if (raw.kind === 'note' && (raw.bodyBlob || typeof raw.inlineHtml === 'string' || raw.mediaCids)) {
      const bm = new Map();
      const prep = await prepareNoteBody({ html: raw.inlineHtml || '', bodyCid: raw.bodyCid || '', bodyBlob: raw.bodyBlob || null, mediaCids: raw.mediaCids, blobRecords: bm, now });
      blobRecords.push(...bm.values());
      patch.inlineHtml = prep.inlineHtml; patch.bodyCid = prep.bodyCid; patch.mediaCids = prep.mediaCids;
      delete patch.bodyBlob;
    }
    if (raw.kind === 'setting_item') patch.id = `${raw.setKey}:${raw.itemId}`;
    prepared.push({ key, patch });
    keys.add(key);
  }
  if (!prepared.length) return { count: 0, rev: committedMeta.rev || 0 };
  return commitEntityTx({
    op, entityKeys: [...keys], blobRecords, now,
    overlay: (v) => {
      const [actor, ep] = [committedMeta.clock?.actorId || 'opt', committedMeta.clock?.epoch || 0];
      for (const { key, patch } of prepared) if (!(patch.kind === 'note' && CF_BRANCH_RE.test(patch.id) && (patch.deleted || Object.hasOwn(patch, 'inlineHtml') || Object.hasOwn(patch, 'bodyCid')))) v[key] = applyEntityPatch(v[key] || null, patch, now, actor, ep, { forbidOverwriteCustom });
    },
    run: (ctx) => {
      const undoEntries = [];
      for (const { key, patch } of prepared) {
        const cfMatch = patch.kind === 'note' ? CF_BRANCH_RE.exec(patch.id) : null;
        if (cfMatch && (patch.deleted || Object.hasOwn(patch, 'inlineHtml') || Object.hasOwn(patch, 'bodyCid'))) {
          const nKey = entityKey('note', cfMatch[1]);
          const before = ctx.entities[nKey] ? clone(ctx.entities[nKey]) : null;
          if (!before) continue;
          const opts = patch.deleted ? { dropActor: cfMatch[2] } : { preserveBranchActor: cfMatch[2], editedHtml: patch.inlineHtml ?? '', editedBodyCid: patch.bodyCid ?? '', editedMediaCids: patch.mediaCids };
          const after = crdtResolveNoteConflict(before, opts, ctx.stamp(before.seen?.[ctx.clock.actorId] || before.deleted?.t, now));
          ctx.putEntity(nKey, after);
          undoEntries.push({ key: nKey, before, after });
          continue;
        }
        undoEntries.push(patchMonotonic(ctx, key, patch, now, { forbidOverwriteCustom }));
      }
      return { count: undoEntries.length, undoEntries };
    },
  });
});

// ---------- Settings / Notes / Todos / Stacks / Teams ----------

export const patchSettings = proxied('patchSettings', async (changes = {}, { now = Date.now() } = {}) => {
  const [blobRecords, entries] = [[], []];
  for (const [k, v] of Object.entries(changes)) {
    if (!SET_KEY_SET.has(k)) entries.push([k, k === 'background' && isObj(v) && (v.blob || v.dataUrl) ? await resolveMediaRef(v, null, now, blobRecords) : v]);
  }
  return commitEntityTx({
    op: 'patchSettings', entityKeys: entries.map(([k]) => entityKey('setting', k)), blobRecords, now,
    run: (ctx) => ({ undoEntries: entries.map(([k, v]) => patchMonotonic(ctx, entityKey('setting', k), { kind: 'setting', id: k, value: v }, now)) }),
  });
});
export const setSettingItem = proxied('setSettingItem', (setKey, itemId, value = true, { now = Date.now() } = {}) => {
  if (!SET_KEY_SET.has(setKey)) throw new TypeError(`Unsupported setting set key: ${setKey}`);
  const key = entityKey('setting_item', setKey, itemId);
  const patch = { kind: 'setting_item', id: `${setKey}:${itemId}`, setKey, itemId, value, deleted: false };
  return commitEntityTx({ op: 'setSettingItem', entityKeys: [key], now, overlay: (v) => { v[key] = applyEntityPatch(v[key] || null, patch, now, committedMeta.clock?.actorId || 'opt'); }, run: (ctx) => ({ undoEntries: [patchMonotonic(ctx, key, patch, now)] }) });
});
export const removeSettingItem = proxied('removeSettingItem', (setKey, itemId, { now = Date.now() } = {}) => {
  if (!SET_KEY_SET.has(setKey)) throw new TypeError(`Unsupported setting set key: ${setKey}`);
  const key = entityKey('setting_item', setKey, itemId);
  return commitEntityTx({ op: 'removeSettingItem', entityKeys: [key], now, run: (ctx) => ({ undoEntries: [patchMonotonic(ctx, key, { kind: 'setting_item', id: `${setKey}:${itemId}`, setKey, itemId, deleted: true }, now)] }) });
});

const rawResolveNoteConflict = (noteId, opts = {}, blobRecords = []) => {
  const now = opts.now ?? Date.now();
  const key = entityKey('note', noteId);
  return commitEntityTx({
    op: 'resolveNoteConflict', entityKeys: [key], blobRecords, now,
    run: (ctx) => {
      const before = ctx.entities[key] ? clone(ctx.entities[key]) : null;
      if (!before) return { id: noteId, resolved: false };
      const after = crdtResolveNoteConflict(before, opts, ctx.stamp(before.seen?.[ctx.clock.actorId] || before.deleted?.t, now));
      ctx.putEntity(key, after);
      return { id: noteId, resolved: true, undoEntries: [{ key, before, after }] };
    },
  });
};
export const resolveNoteConflict = proxied('resolveNoteConflict', (noteId, opts) => rawResolveNoteConflict(noteId, opts));
export const upsertNote = proxied('upsertNote', async ({ id = genId(), html = '', bodyCid = '', bodyBlob = null, mediaCids = [], baseSeen = null, now = Date.now() } = {}) => {
  const bm = new Map();
  const prep = await prepareNoteBody({ html, bodyCid, bodyBlob, mediaCids, blobRecords: bm, now });
  const blobRecords = [...bm.values()];
  const branch = CF_BRANCH_RE.exec(id);
  if (branch) return rawResolveNoteConflict(branch[1], { preserveBranchActor: branch[2], editedHtml: prep.inlineHtml, editedBodyCid: prep.bodyCid, editedMediaCids: prep.mediaCids, now }, blobRecords);
  const key = entityKey('note', id);
  return commitEntityTx({
    op: 'upsertNote', entityKeys: [key], blobRecords, now,
    run: (ctx) => ({ id, undoEntries: [patchMonotonic(ctx, key, { kind: 'note', id, inlineHtml: prep.inlineHtml, bodyCid: prep.bodyCid, mediaCids: prep.mediaCids, deleted: false }, now, { baseSeen })] }),
  });
});
export const deleteNote = proxied('deleteNote', (id, { now = Date.now() } = {}) => {
  const branch = CF_BRANCH_RE.exec(id);
  return branch ? rawResolveNoteConflict(branch[1], { dropActor: branch[2], now }) : patchOne('deleteNote', 'note', id, { deleted: true }, now);
});
export const upsertTodo = proxied('upsertTodo', (todo = {}, { now = Date.now() } = {}) => {
  const id = todo.id || genId();
  const key = entityKey('todo', id);
  const needScan = Boolean(todo.beforeId || typeof todo.posBefore === 'string');
  return commitEntityTx({
    op: 'upsertTodo', allEntities: needScan, entityKeys: [key], now,
    run: (ctx) => {
      const patch = pickFields(todo, ['text', 'done', 'due', 'repeat', 'pos', 'posBefore', 'at'], { kind: 'todo', id, deleted: todo.deleted ?? false });
      if (!Object.hasOwn(patch, 'pos') && needScan) {
        const refId = todo.beforeId || todo.posBefore;
        const pending = Object.entries(ctx.entities).filter(([k, e]) => k.startsWith('todo:') && e?.deleted?.v !== true && !e.done?.v && e.id !== id)
          .map(([, e]) => ({ id: e.id, pos: Number.isFinite(e.pos?.v) ? e.pos.v : 0 })).sort((a, b) => a.pos - b.pos);
        const idx = pending.findIndex((x) => x.id === refId);
        const i = idx >= 0 ? idx : pending.length;
        const [a, b] = [pending[i - 1]?.pos, pending[i]?.pos];
        patch.pos = a === undefined ? (b ?? 0) - 1 : b === undefined ? a + 1 : (a + b) / 2;
      }
      return { id, undoEntries: [patchMonotonic(ctx, key, patch, now)] };
    },
  });
});
export const deleteTodo = proxied('deleteTodo', (id, { now = Date.now() } = {}) => patchOne('deleteTodo', 'todo', id, { deleted: true }, now));
export const upsertStack = proxied('upsertStack', (stack = {}, { now = Date.now() } = {}) => {
  const id = stack.id || genId();
  const patch = pickFields(stack, ['name', 'at', 'pinned', 'note', 'tabs', 'archivedAt', 'lastActiveAt', 'brief'], { kind: 'stack', id, deleted: stack.deleted ?? false });
  if (Array.isArray(stack.todos)) patch.todos = Object.fromEntries(stack.todos.map((td) => [td.id || genId(), { text: td.text ?? '', done: Boolean(td.done), deleted: Boolean(td.deleted) }]));
  return patchOne('upsertStack', 'stack', id, patch, now);
});
export const deleteStack = proxied('deleteStack', (id, { now = Date.now() } = {}) => patchOne('deleteStack', 'stack', id, { deleted: true }, now));
export const patchStackTodo = proxied('patchStackTodo', (stackId, todoId, patch = {}, { now = Date.now() } = {}) => patchOne('patchStackTodo', 'stack', stackId, { todos: { [todoId]: patch } }, now));
export const setTeamDoc = proxied('setTeamDoc', (teamId, doc, { now = Date.now() } = {}) => commitEntityTx({
  op: 'setTeamDoc', entityKeys: [`team:${teamId}`], now,
  run: (ctx) => { ctx.putEntity(`team:${teamId}`, { ...clone(doc), kind: 'team', id: teamId, updatedAt: now }); return { id: teamId }; },
}));
export const deleteTeamDoc = proxied('deleteTeamDoc', (teamId, { now = Date.now() } = {}) => commitEntityTx({
  op: 'deleteTeamDoc', entityKeys: [`team:${teamId}`], now,
  run: (ctx) => { ctx.deleteEntity(`team:${teamId}`); return { id: teamId }; },
}));

// ---------- Remote Merge, Undo, Backups & Meta ----------

export const applyRemoteEntities = proxied('applyRemoteEntities', (remoteEntities, { now = Date.now(), channel, spaceId, remoteLastFullSync, version, etag } = {}) => {
  const filtered = Object.fromEntries(Object.entries(remoteEntities || {}).filter(([k, v]) => isSyncableEntity(k, v)));
  return commitEntityTx({
    op: 'applyRemoteEntities', allEntities: true, metaKeys: ['channel', 'cursors', 'siteSpace', 'siteVersion'], now,
    run: (ctx) => {
      let actorRotated = false;
      if (detectActorCollision(ctx.clock.maxLcByActor, filtered, ctx.clock.actorId)) { ctx.clock.actorId = makeActorId(); ctx.markClockDirty(); actorRotated = true; }
      const cursors = isObj(ctx.meta.cursors) ? { ...ctx.meta.cursors } : {};
      const cKey = channel && spaceId ? `${channel}:${spaceId}` : '';
      const lastFull = cKey && Number.isFinite(cursors[cKey]?.lastFullSyncAt) ? cursors[cKey].lastFullSyncAt : 0;
      const isLongOffline = lastFull > 0 && now - lastFull > TOMBSTONE_TTL_MS;
      let [changed, removedKeys, keptLocalKeys] = [false, [], []];
      const keepLocalBg = isLocalOnlyBackground(ctx.entities['setting:background']?.value?.v);
      if (isLongOffline) {
        const res = reconcileLongOffline(ctx.entities, filtered, lastFull, now);
        removedKeys = res.removedKeys.filter((k) => !(keepLocalBg && k === 'setting:background')); keptLocalKeys = res.keptLocalKeys;
        for (const k of removedKeys) { ctx.deleteEntity(k); changed = true; }
        for (const [k, ent] of Object.entries(res.entities)) if (!(keepLocalBg && k === 'setting:background') && JSON.stringify(ctx.entities[k]) !== JSON.stringify(ent)) { ctx.putEntity(k, ent); changed = true; }
      } else {
        for (const [k, ent] of Object.entries(filtered)) {
          if (keepLocalBg && k === 'setting:background') continue;
          const joined = ctx.entities[k] ? joinEntity(ctx.entities[k], ent) : clone(ent);
          if (JSON.stringify(ctx.entities[k]) !== JSON.stringify(joined)) { ctx.putEntity(k, joined); changed = true; }
        }
      }
      if (cKey) {
        const nextFull = Number.isFinite(remoteLastFullSync) ? Math.max(now, remoteLastFullSync) : now;
        cursors[cKey] = { ...(cursors[cKey] || {}), ...(version !== undefined && { version }), ...(etag !== undefined && { etag }), lastFullSyncAt: nextFull, syncedAt: now };
        ctx.putMeta('cursors', cursors);
        if (channel === 'sync_code' && version !== undefined) ctx.putMeta('siteVersion', version);
      }
      return { changed, actorRotated, longOffline: isLongOffline, removedKeys, keptLocalKeys };
    },
  });
});

export const pruneExpiredTombstonesNow = proxied('pruneExpiredTombstonesNow', (now = Date.now()) => commitEntityTx({
  op: 'pruneExpiredTombstones', allEntities: true, pulse: false, now,
  run: (ctx) => {
    const { prunedKeys } = pruneExpiredTombstones(ctx.entities, now);
    for (const k of prunedKeys) ctx.deleteEntity(k);
    return { pruned: prunedKeys.length, prunedKeys };
  },
}));

const regPatchOf = (ent, skipNullVisuals = false) => {
  const patch = { kind: ent.kind, id: ent.id, ...(ent.kind === 'setting_item' && { setKey: ent.setKey, itemId: ent.itemId }) };
  for (const [f, reg] of Object.entries(ent)) {
    if (META_FIELDS.has(f) || !isObj(reg) || !Object.hasOwn(reg, 'v')) continue;
    // Slim restore MUST NOT overwrite thumb/siteIcon/background with null.
    if (skipNullVisuals && ((ent.kind === 'dial' && (f === 'thumb' || f === 'siteIcon')) || (ent.kind === 'setting' && ent.id === 'background')) && reg.v == null) continue;
    patch[f] = reg.v;
  }
  return patch;
};

export const undo = proxied('undo', (undoId, { now = Date.now() } = {}) => commitEntityTx({
  op: 'undo', allEntities: true, now,
  run: (ctx) => {
    const stack = Array.isArray(ctx.meta.undoStack) ? [...ctx.meta.undoStack] : [];
    const idx = undoId ? stack.findIndex((x) => x.id === undoId) : 0;
    if (idx < 0 || !stack[idx]) return { undone: false };
    const [target] = stack.splice(idx, 1);
    for (const entry of target.entries || []) {
      const { key, before } = entry;
      if (!isPersonalEntityKey(key)) continue;
      const cur = ctx.entities[key];
      if (!before) {
        if (cur) patchMonotonic(ctx, key, { kind: cur.kind, id: cur.id, ...(cur.kind === 'setting_item' && { setKey: cur.setKey, itemId: cur.itemId }), deleted: true }, now);
      } else if (before.kind === 'note') restoreNoteEntity(ctx, key, before, cur, now);
      else {
        const patch = buildUndoPatch(before, entry);
        if (patch) patchMonotonic(ctx, key, patch, now, { forbidOverwriteCustom: false });
      }
    }
    ctx.putMeta('undoStack', stack);
    return { undone: true, undoId: target.id, op: target.op };
  },
}));

const rawSaveBeforeRestore = async (now = Date.now()) => {
  const out = await runEntityTx([STORES.entities, STORES.backups, STORES.meta], (ctx) => {
    const entities = personalSnap(ctx.entities, false);
    const { dials, groups } = countTree(entities);
    ctx.putBackup({ key: BEFORE_RESTORE_KEY, day: BEFORE_RESTORE_KEY, slim: false, dials, groups, activeGroup: ctx.meta['ui:activeGroup'] || '', entities, cids: [...collectReferencedCids(entities)], createdAt: now });
    return { key: BEFORE_RESTORE_KEY, dials, groups };
  }, { allEntities: true, metaKeys: ['ui:activeGroup'] });
  return out.result;
};
export const saveBeforeRestoreBackup = proxied('saveBeforeRestoreBackup', rawSaveBeforeRestore);
export const ensureDailyBackup = proxied('ensureDailyBackup', async (now = Date.now()) => {
  const day = localDay(now);
  const key = `backup:${day}`;
  const out = await runEntityTx([STORES.entities, STORES.backups, STORES.meta], (ctx) => {
    if (ctx.backups[key]) return { created: false, key, day };
    const entities = personalSnap(ctx.entities, false);
    const { dials, groups } = countTree(entities);
    ctx.putBackup({ key, day, slim: false, dials, groups, activeGroup: ctx.meta['ui:activeGroup'] || '', entities, cids: [...collectReferencedCids(entities)], createdAt: now });
    const daily = Object.values(ctx.backups).filter((b) => b && b.key !== BEFORE_RESTORE_KEY && b.day !== BEFORE_RESTORE_KEY).sort((a, b) => cmpStr(String(b.day), String(a.day)));
    daily.slice(FULL_BACKUP_COPIES, MAX_BACKUP_COPIES).forEach((b) => { if (!b.slim) ctx.putBackup({ ...b, slim: true, entities: stripVisualEntities(b.entities || {}), cids: [] }); });
    daily.slice(MAX_BACKUP_COPIES).forEach((b) => ctx.deleteBackup(b.key));
    return { created: true, key, day, dials, groups };
  }, { allEntities: true, allBackups: true, metaKeys: ['ui:activeGroup'] });
  await writeEmergencySnapshot(committedEntities, now, { storageLocal: getStorageLocal() }).catch(() => {});
  return out.result;
});
export const listBackups = proxied('listBackups', async () => (await listBackupRecords()).map(({ entities: _e, ...meta }) => meta).sort((a, b) => (a.key === BEFORE_RESTORE_KEY ? -1 : b.key === BEFORE_RESTORE_KEY ? 1 : cmpStr(String(b.day), String(a.day)))), false);
export const restoreBackup = proxied('restoreBackup', async (backupOrKey, { mode = 'rollback', slim = false, now = Date.now() } = {}) => {
  const backup = typeof backupOrKey === 'string' ? (await getBackup(backupOrKey) || await getBackup(`backup:${backupOrKey}`)) : backupOrKey;
  if (!backup?.entities) throw new Error('Backup not found');
  await rawSaveBeforeRestore(now);
  const isSlim = Boolean(slim || backup.slim);
  return commitEntityTx({
    op: 'restoreBackup', allEntities: true, metaKeys: ['ui:activeGroup'], now,
    run: (ctx) => {
      if (mode === 'rollback') { ctx.clock.epoch = (ctx.clock.epoch || 0) + 1; ctx.markClockDirty(); }
      const nextKeys = new Set();
      for (const [k, ent] of Object.entries(backup.entities)) {
        if (!isPersonalEntityKey(k) || !ent) continue;
        nextKeys.add(k);
        if (ent.kind === 'note') { restoreNoteEntity(ctx, k, ent, ctx.entities[k], now, { replaceAll: true }); continue; }
        const patch = regPatchOf(ent, isSlim);
        if (ent.kind === 'stack' && isObj(ent.todos)) {
          const todos = stackTodosPatchOf(ent) || {};
          for (const [tid, ctd] of Object.entries(ctx.entities[k]?.todos || {})) if (!Object.hasOwn(ent.todos, tid) && ctd?.deleted?.v !== true) todos[tid] = { deleted: true };
          patch.todos = todos;
        }
        patchMonotonic(ctx, k, patch, now, { forbidOverwriteCustom: isSlim });
      }
      for (const [k, cur] of Object.entries(ctx.entities)) {
        if (isPersonalEntityKey(k) && cur && cur.deleted?.v !== true && !nextKeys.has(k) && !(isSlim && isVisualBlobBackground(cur))) {
          patchMonotonic(ctx, k, { kind: cur.kind, id: cur.id, ...(cur.kind === 'setting_item' && { setKey: cur.setKey, itemId: cur.itemId }), deleted: true }, now);
        }
      }
      if (backup.activeGroup) ctx.putMeta('ui:activeGroup', backup.activeGroup);
      return { restored: true, epoch: ctx.clock.epoch, slim: isSlim };
    },
  });
});

export const patchMeta = proxied('patchMeta', async (patch = {}) => {
  const out = await runEntityTx([STORES.meta], (ctx) => { for (const [k, v] of Object.entries(patch)) ctx.putMeta(k, clone(v)); return { ok: true }; }, { metaKeys: Object.keys(patch) });
  for (const [k, v] of out.metaPuts) committedMeta[k] = v;
  return out.result;
});
export const updateChannelCursor = proxied('updateChannelCursor', async (channel, spaceId, patch = {}) => {
  const out = await runEntityTx([STORES.meta], (ctx) => {
    const cursors = isObj(ctx.meta.cursors) ? { ...ctx.meta.cursors } : {};
    const cKey = `${channel}:${spaceId}`;
    cursors[cKey] = { ...(cursors[cKey] || {}), ...clone(patch) };
    ctx.putMeta('cursors', cursors);
    if (channel === 'sync_code' && Object.hasOwn(patch, 'siteVersion')) ctx.putMeta('siteVersion', patch.siteVersion);
    return cursors[cKey];
  }, { metaKeys: ['cursors', 'siteVersion'] });
  for (const [k, v] of out.metaPuts) committedMeta[k] = v;
  return out.result;
});
export const setActiveGroup = proxied('setActiveGroup', async (groupId) => {
  // Local UI state only: never writes entities, HLC, rev, or sync dirty state.
  await trackTx(putMetaRecord('ui:activeGroup', groupId));
  committedMeta['ui:activeGroup'] = groupId;
  rebuildProjection(true);
  return { activeGroup: groupId };
});

export async function handleRepoProxyMessage(msg, { methods = PROXY_METHODS } = {}) {
  if (!msg || msg.type !== 'repo:proxy') return undefined;
  const { opId, method, args = [] } = msg;
  if (!opId || typeof opId !== 'string') return { ok: false, error: 'Missing opId' };
  if (proxySeenOps.has(opId)) return proxySeenOps.get(opId);
  const fn = Object.hasOwn(methods, method) ? methods[method] : null;
  if (!fn) return { ok: false, error: `Disallowed proxy method: ${method}` };
  const work = Promise.resolve().then(() => fn(...args)).then((result) => ({ ok: true, result, ...(msg.wantState && Object.hasOwn(methods, 'getState') && { state: methods.getState() }) }), (err) => ({ ok: false, error: err?.message || String(err) }));
  proxySeenOps.set(opId, work);
  if (proxySeenOps.size > MAX_PROXY_OPS) proxySeenOps.delete(proxySeenOps.keys().next().value);
  return work;
}
