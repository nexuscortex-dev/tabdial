// Single IndexedDB (`tabdial-v2`) storage layer (Layer 1).
// DAG: imports only ../model/crdt.js and ../model/crypto.js.
// No JS serial write queue: every mutation opens a native IDB readwrite transaction immediately
// and runs the caller callback synchronously inside the request completion turn (zero external awaits).
import { buildTreeProjection, compareHlc, HLC_ZERO, isPersonalEntityKey, nextStamp, normalizeHlc, SET_SETTING_KEYS } from '../model/crdt.js';
import { bytesToBase64Url } from '../model/crypto.js';

export const DB_NAME = 'tabdial-v2';
export const DB_VERSION = 1;
export const STORES = Object.freeze({ entities: 'entities', blobs: 'blobs', meta: 'meta', backups: 'backups' });

let customIdb = null;
let dbPromise = null;
let dbRef = null;

export function setIndexedDBForTest(fakeIdb) { customIdb = fakeIdb || null; resetIdbConnection(); }
export function resetIdbConnection() {
  if (dbRef) { try { dbRef.close(); } catch {} dbRef = null; }
  dbPromise = null;
}
export const makeActorId = () => bytesToBase64Url(crypto.getRandomValues(new Uint8Array(9)));

export function openDb() {
  if (dbPromise) return dbPromise;
  const idb = customIdb || globalThis.indexedDB;
  if (!idb) return Promise.reject(new Error('IndexedDB unavailable'));
  dbPromise = new Promise((resolve, reject) => {
    const req = idb.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORES.entities)) db.createObjectStore(STORES.entities, { keyPath: 'key' });
      if (!db.objectStoreNames.contains(STORES.blobs)) db.createObjectStore(STORES.blobs, { keyPath: 'cid' });
      if (!db.objectStoreNames.contains(STORES.meta)) db.createObjectStore(STORES.meta, { keyPath: 'key' });
      if (!db.objectStoreNames.contains(STORES.backups)) db.createObjectStore(STORES.backups, { keyPath: 'key' });
    };
    req.onsuccess = () => {
      dbRef = req.result;
      if ('onversionchange' in dbRef) dbRef.onversionchange = () => resetIdbConnection();
      resolve(dbRef);
    };
    req.onerror = () => { dbPromise = null; reject(req.error || new Error('Failed to open tabdial-v2 IDB')); };
  });
  return dbPromise;
}

const isBinaryLike = (v) => (typeof Blob !== 'undefined' && v instanceof Blob)
  || (typeof ArrayBuffer !== 'undefined' && v instanceof ArrayBuffer)
  || ArrayBuffer.isView(v);

export function deepFreeze(obj, seen = new WeakSet()) {
  if (!obj || typeof obj !== 'object' || isBinaryLike(obj) || seen.has(obj)) return obj;
  seen.add(obj);
  if (obj instanceof Map) {
    for (const [k, v] of obj.entries()) { deepFreeze(k, seen); deepFreeze(v, seen); }
    return Object.freeze(obj);
  }
  if (obj instanceof Set) {
    for (const v of obj.values()) deepFreeze(v, seen);
    return Object.freeze(obj);
  }
  for (const name of Object.getOwnPropertyNames(obj)) deepFreeze(obj[name], seen);
  return Object.freeze(obj);
}

export const withWebLock = (name, fn) => (
  typeof globalThis.navigator?.locks?.request === 'function' ? globalThis.navigator.locks.request(name, fn) : fn()
);

const maxHlc = (a, b) => (compareHlc(a, b) >= 0 ? normalizeHlc(a) : normalizeHlc(b));
const SKIP_REG_FIELDS = new Set(['kind', 'id', 'setKey', 'itemId', 'todos', 'active', 'seen']);

export const defaultClock = (actorId = makeActorId()) => ({
  actorId, epoch: 0, maxLc: 0, maxHlc: { e: 0, p: 0, l: 0, a: actorId }, maxLcByActor: {},
});

export function normalizeClock(raw) {
  if (!raw || typeof raw !== 'object') return defaultClock();
  const actorId = typeof raw.actorId === 'string' && raw.actorId ? raw.actorId : makeActorId();
  const epoch = Number.isSafeInteger(raw.epoch) && raw.epoch >= 0 ? raw.epoch : 0;
  const maxHlcObj = raw.maxHlc ? normalizeHlc(raw.maxHlc) : { e: epoch, p: 0, l: Number.isSafeInteger(raw.maxLc) ? raw.maxLc : 0, a: actorId };
  const maxLc = Number.isSafeInteger(raw.maxLc) && raw.maxLc >= maxHlcObj.l ? raw.maxLc : maxHlcObj.l;
  const maxLcByActor = {};
  if (raw.maxLcByActor && typeof raw.maxLcByActor === 'object') {
    for (const [k, v] of Object.entries(raw.maxLcByActor)) {
      maxLcByActor[k] = typeof v === 'object' && v ? normalizeHlc(v) : (Number.isSafeInteger(v) ? v : 0);
    }
  }
  return { actorId, epoch, maxLc, maxHlc: maxHlcObj, maxLcByActor };
}

export function recordLocalStamp(clock, stamp) {
  const s = normalizeHlc(stamp);
  clock.maxHlc = maxHlc(clock.maxHlc, s);
  clock.maxLc = Math.max(clock.maxLc || 0, s.l);
  if (s.a) {
    const prev = clock.maxLcByActor[s.a];
    clock.maxLcByActor[s.a] = prev && typeof prev === 'object' ? maxHlc(prev, s) : s;
  }
  return s;
}

// Ensures every newly written local register on `after` strictly exceeds `clock.maxHlc`
// without altering remote stamps or untouched fields.
export function enforceMonotonicLocalStamps(before, after, now, clock) {
  if (!after || typeof after !== 'object') return after;
  const actor = clock.actorId;
  const bump = (oldReg, newReg) => {
    if (!newReg || typeof newReg !== 'object' || !newReg.t) return newReg;
    const oldT = oldReg?.t ? normalizeHlc(oldReg.t) : null;
    const curT = normalizeHlc(newReg.t);
    if (curT.a !== actor) return newReg;
    if (oldT && compareHlc(oldT, curT) === 0 && JSON.stringify(oldReg.v) === JSON.stringify(newReg.v)) return newReg;
    const next = compareHlc(curT, clock.maxHlc) > 0 ? curT : nextStamp(clock.maxHlc, now, actor, clock.epoch);
    recordLocalStamp(clock, next);
    return { ...newReg, t: next };
  };
  if (after.kind === 'note') {
    const out = { ...after, active: { ...(after.active || {}) }, seen: { ...(after.seen || {}) } };
    const entry = out.active[actor];
    const prev = before?.active?.[actor];
    const sameMedia = JSON.stringify(prev?.mediaCids || []) === JSON.stringify(entry?.mediaCids || []);
    if (entry?.hlc && (!prev || compareHlc(prev.hlc, entry.hlc) !== 0 || prev.inlineHtml !== entry.inlineHtml || prev.bodyCid !== entry.bodyCid || !sameMedia)) {
      const curT = normalizeHlc(entry.hlc);
      const next = compareHlc(curT, clock.maxHlc) > 0 ? curT : nextStamp(clock.maxHlc, now, actor, clock.epoch);
      recordLocalStamp(clock, next);
      out.active[actor] = { ...entry, hlc: next };
      out.seen[actor] = maxHlc(out.seen[actor] || HLC_ZERO, next);
    }
    if (out.deleted) out.deleted = bump(before?.deleted, out.deleted);
    return out;
  }
  const out = { ...after };
  for (const [k, v] of Object.entries(out)) {
    if (!SKIP_REG_FIELDS.has(k) && v && typeof v === 'object' && Object.hasOwn(v, 't')) out[k] = bump(before?.[k], v);
  }
  if (out.kind === 'stack' && out.todos && typeof out.todos === 'object') {
    out.todos = Object.fromEntries(Object.entries(out.todos).map(([tid, td]) => {
      if (!td || typeof td !== 'object') return [tid, td];
      return [tid, Object.fromEntries(Object.entries(td).map(([tf, tv]) => [tf, tv?.t ? bump(before?.todos?.[tid]?.[tf], tv) : tv]))];
    }));
  }
  return out;
}

const wrapRow = (key, entity) => (entity && typeof entity === 'object' ? { ...entity, key } : entity);
const unwrapRow = (row) => { if (!row || typeof row !== 'object') return row; const { key: _k, ...rest } = row; return rest; };
const txDone = (tx, getResult) => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve(getResult());
  tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed'));
  tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted'));
});
const execSingle = (store, mode, op, map = (r) => r) => openDb().then((db) => {
  const tx = db.transaction([store], mode);
  const req = op(tx.objectStore(store));
  return txDone(tx, () => map(req?.result));
});

/**
 * Atomic readwrite transaction across `stores`. Prefetches run via native IDB requests;
 * `fn(ctx)` executes synchronously inside the final `onsuccess` callback (zero external awaits).
 */
export async function runEntityTx(stores, fn, prefetch = {}) {
  const list = Array.isArray(stores) && stores.length ? [...new Set(stores)] : [STORES.entities, STORES.meta];
  const db = await openDb();
  const tx = db.transaction(list, 'readwrite');
  const getStore = (name) => (list.includes(name) ? tx.objectStore(name) : null);
  const [sEnt, sBlob, sMeta, sBak] = [getStore(STORES.entities), getStore(STORES.blobs), getStore(STORES.meta), getStore(STORES.backups)];
  const [entities, blobs, meta, backups] = [{}, {}, {}, {}];
  let pending = 0;
  let ran = false;
  let outcome = { result: undefined, rev: 0, clock: null, entityPuts: [], entityDeletes: [], metaPuts: [], metaDeletes: [] };
  const fail = (err) => { try { tx.abort(); } catch {} outcome.error = err; };
  const track = (req, onOk) => {
    pending += 1;
    req.onsuccess = () => {
      try { onOk(req.result); } catch (err) { fail(err); return; }
      if (--pending === 0 && !ran) finalize();
    };
    req.onerror = () => fail(req.error || new Error('IndexedDB request failed'));
  };
  const loadBucket = (store, all, keys, onRow) => {
    if (!store) return;
    if (all) track(store.getAll(), (rows) => { for (const r of rows || []) onRow(r); });
    else for (const k of new Set(keys || [])) track(store.get(k), (r) => { if (r !== undefined) onRow(r); });
  };
  const finalize = () => {
    ran = true;
    const clock = structuredClone(normalizeClock(meta.clock));
    const baseRev = Number.isSafeInteger(meta.rev) && meta.rev >= 0 ? meta.rev : 0;
    const [ePuts, eDels, bPuts, bDels, mPuts, mDels, kPuts, kDels] = [new Map(), new Set(), new Map(), new Set(), new Map(), new Set(), new Map(), new Set()];
    let clockDirty = !meta.clock && Boolean(sMeta);
    let bumpRev = false;
    const put = (map, del, obj, key, v) => { obj[key] = v; del.delete(key); map.set(key, v); };
    const delKey = (map, del, obj, key) => { delete obj[key]; map.delete(key); del.add(key); };
    const ctx = {
      entities, blobs, meta, backups, clock, rev: baseRev,
      stamp(existingHlc, now = Date.now()) {
        const floor = compareHlc(existingHlc, clock.maxHlc) >= 0 ? existingHlc : clock.maxHlc;
        const s = nextStamp(floor, now, clock.actorId, clock.epoch);
        recordLocalStamp(clock, s);
        clockDirty = true;
        return s;
      },
      markClockDirty() { clockDirty = true; },
      markRevDirty() { bumpRev = true; },
      putEntity(k, e) { put(ePuts, eDels, entities, k, e); bumpRev = true; },
      deleteEntity(k) { delKey(ePuts, eDels, entities, k); bumpRev = true; },
      putBlob(rec) { if (!rec?.cid) throw new TypeError('Blob record requires cid'); put(bPuts, bDels, blobs, rec.cid, rec); },
      deleteBlob(cid) { delKey(bPuts, bDels, blobs, cid); },
      putMeta(k, v) { put(mPuts, mDels, meta, k, v); },
      deleteMeta(k) { delKey(mPuts, mDels, meta, k); },
      putBackup(rec) { if (!rec?.key) throw new TypeError('Backup record requires key'); put(kPuts, kDels, backups, rec.key, rec); },
      deleteBackup(k) { delKey(kPuts, kDels, backups, k); },
    };
    let result;
    try {
      result = fn(ctx);
      if (result && typeof result.then === 'function') {
        throw new TypeError('runEntityTx callback must be synchronous (no awaits inside IDB transaction)');
      }
    } catch (err) { fail(err); return; }
    const nextRev = bumpRev && sMeta ? baseRev + 1 : baseRev;
    if (sEnt) { for (const [k, e] of ePuts) sEnt.put(wrapRow(k, e)); for (const k of eDels) sEnt.delete(k); }
    if (sBlob) { for (const r of bPuts.values()) sBlob.put(r); for (const cid of bDels) sBlob.delete(cid); }
    if (sBak) { for (const r of kPuts.values()) sBak.put(r); for (const k of kDels) sBak.delete(k); }
    if (sMeta) {
      if (clockDirty) sMeta.put({ key: 'clock', value: clock });
      if (bumpRev) sMeta.put({ key: 'rev', value: nextRev });
      for (const [k, v] of mPuts) sMeta.put({ key: k, value: v });
      for (const k of mDels) sMeta.delete(k);
    }
    outcome = { result, rev: nextRev, clock, entityPuts: [...ePuts.entries()], entityDeletes: [...eDels], metaPuts: [...mPuts.entries()], metaDeletes: [...mDels] };
  };

  loadBucket(sEnt, prefetch.allEntities, prefetch.entityKeys, (r) => { if (r?.key) entities[r.key] = unwrapRow(r); });
  loadBucket(sBlob, prefetch.allBlobs, prefetch.blobCids, (r) => { if (r?.cid) blobs[r.cid] = r; });
  loadBucket(sBak, prefetch.allBackups, prefetch.backupKeys, (r) => { if (r?.key) backups[r.key] = r; });
  loadBucket(sMeta, prefetch.allMeta, ['clock', 'rev', ...(prefetch.metaKeys || [])], (r) => { if (r?.key && Object.hasOwn(r, 'value')) meta[r.key] = r.value; });
  if (pending === 0 && !ran) finalize();
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => (outcome.error ? reject(outcome.error) : resolve(outcome));
    tx.onerror = () => reject(outcome.error || tx.error || new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(outcome.error || tx.error || new Error('IndexedDB transaction aborted'));
  });
}

export const stackTodosPatchOf = (ent) => {
  if (!ent?.todos || typeof ent.todos !== 'object') return null;
  const out = {};
  for (const [tid, td] of Object.entries(ent.todos)) {
    if (!td || typeof td !== 'object') continue;
    out[tid] = Object.fromEntries(Object.entries(td).filter(([, r]) => r && typeof r === 'object' && Object.hasOwn(r, 'v')).map(([tf, r]) => [tf, r.v]));
  }
  return out;
};

export function diffEntityFields(before, after) {
  if (!before || !after || before.kind === 'note' || after.kind === 'note') return { changedFields: null, changedTodos: null };
  const changedFields = [];
  for (const f of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (SKIP_REG_FIELDS.has(f)) continue;
    const hadB = Object.hasOwn(before, f) && before[f] && typeof before[f] === 'object' && Object.hasOwn(before[f], 'v');
    const hadA = Object.hasOwn(after, f) && after[f] && typeof after[f] === 'object' && Object.hasOwn(after[f], 'v');
    if (hadB !== hadA || (hadB && JSON.stringify(before[f].v) !== JSON.stringify(after[f].v))) changedFields.push(f);
  }
  let changedTodos = null;
  if ((before.kind === 'stack' || after.kind === 'stack') && (before.todos || after.todos)) {
    const tdDiff = {};
    for (const tid of new Set([...Object.keys(before.todos || {}), ...Object.keys(after.todos || {})])) {
      const [tb, ta] = [before.todos?.[tid], after.todos?.[tid]];
      if (!tb && ta) { tdDiff[tid] = ['__added__']; continue; }
      const tFields = [];
      for (const tf of new Set([...Object.keys(tb || {}), ...Object.keys(ta || {})])) {
        const hadB = Object.hasOwn(tb || {}, tf) && tb[tf] && typeof tb[tf] === 'object' && Object.hasOwn(tb[tf], 'v');
        const hadA = Object.hasOwn(ta || {}, tf) && ta[tf] && typeof ta[tf] === 'object' && Object.hasOwn(ta[tf], 'v');
        if (hadB !== hadA || (hadB && JSON.stringify(tb[tf].v) !== JSON.stringify(ta[tf].v))) tFields.push(tf);
      }
      if (tFields.length) tdDiff[tid] = tFields;
    }
    if (Object.keys(tdDiff).length) changedTodos = tdDiff;
  }
  return { changedFields, changedTodos };
}

export function buildUndoPatch(before, entry) {
  const diff = Array.isArray(entry?.changedFields) ? entry : diffEntityFields(before, entry?.after);
  const fields = Array.isArray(diff.changedFields) ? diff.changedFields : Object.keys(before).filter((f) => !SKIP_REG_FIELDS.has(f));
  const patch = { kind: before.kind, id: before.id, ...(before.kind === 'setting_item' && { setKey: before.setKey, itemId: before.itemId }) };
  let hasChange = false;
  for (const f of fields) {
    if (SKIP_REG_FIELDS.has(f)) continue;
    if (Object.hasOwn(before, f) && before[f] && typeof before[f] === 'object' && Object.hasOwn(before[f], 'v')) {
      patch[f] = before[f].v;
      hasChange = true;
    } else if (before.kind === 'dial' && (f === 'thumb' || f === 'siteIcon')) {
      patch[f] = null;
      hasChange = true;
    } else {
      patch[f] = undefined;
      hasChange = true;
    }
  }
  if (before.kind === 'stack' && diff.changedTodos && Object.keys(diff.changedTodos).length) {
    const todos = {};
    for (const [tid, tFields] of Object.entries(diff.changedTodos)) {
      if (tFields.includes('__added__')) { todos[tid] = { deleted: true }; continue; }
      const tb = before.todos?.[tid];
      if (!tb) continue;
      todos[tid] = Object.fromEntries(tFields.filter((tf) => tb[tf] && typeof tb[tf] === 'object' && Object.hasOwn(tb[tf], 'v')).map((tf) => [tf, tb[tf].v]));
    }
    if (Object.keys(todos).length) { patch.todos = todos; hasChange = true; }
  }
  return hasChange ? patch : null;
}

const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const cmpStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const clone = (v) => (v === undefined ? undefined : structuredClone(v));
const toDialsNode = ({ children, ...node }) => (Array.isArray(children) || node.kind === 'group' || node.kind === 'folder' ? { ...node, dials: (children || []).map(toDialsNode) } : node);
const itemPos = (x) => (isObj(x.value) && Number.isFinite(x.value.pos) ? x.value.pos : (Number.isFinite(x.pos) ? x.pos : Infinity));

export function projectState(entities, meta) {
  const tree = buildTreeProjection(entities);
  const [teams, teamGroups, settings, todos, stacks, notes] = [{}, [], {}, [], [], []];
  const setBuckets = Object.fromEntries(SET_SETTING_KEYS.map((k) => [k, []]));
  for (const [key, e] of Object.entries(entities)) {
    if (!e) continue;
    if (key.startsWith('team:')) {
      const { kind: _k, groups = [], ...info } = e;
      teams[e.id] = { id: e.id, ...clone(info) };
      for (const g of groups) if (g) teamGroups.push({ ...clone(g), team: e.id });
    } else if (e.deleted?.v === true) continue;
    else if (key.startsWith('setting:')) settings[e.id] = clone(e.value?.v);
    else if (key.startsWith('setting_item:') && Object.hasOwn(setBuckets, e.setKey)) setBuckets[e.setKey].push({ itemId: e.itemId, value: clone(e.value?.v), pos: Number.isFinite(e.pos?.v) ? e.pos.v : undefined });
    else if (key.startsWith('todo:')) {
      todos.push({
        id: e.id, text: e.text?.v ?? '', done: Boolean(e.done?.v), due: e.due?.v ?? '', repeat: e.repeat?.v ?? '',
        pos: Number.isFinite(e.pos?.v) ? e.pos.v : 0, ...(e.posBefore?.v !== undefined && { posBefore: clone(e.posBefore.v) }),
        at: e.at?.v ?? Math.max(e.text?.t?.p || 0, e.done?.t?.p || 0, e.pos?.t?.p || 0),
      });
    } else if (key.startsWith('stack:')) {
      stacks.push({
        id: e.id, name: e.name?.v ?? '', at: e.at?.v ?? 0, pinned: Boolean(e.pinned?.v), note: e.note?.v ?? '', tabs: clone(e.tabs?.v ?? []),
        ...(e.archivedAt?.v !== undefined && { archivedAt: e.archivedAt.v }),
        ...(e.lastActiveAt?.v !== undefined && { lastActiveAt: e.lastActiveAt.v }),
        ...(e.brief?.v !== undefined && { brief: clone(e.brief.v) }),
        todos: Object.entries(e.todos || {}).filter(([, td]) => td && td.deleted?.v !== true).map(([tid, td]) => ({ id: tid, text: td.text?.v ?? '', done: Boolean(td.done?.v) })),
      });
    } else if (key.startsWith('note:')) {
      const branches = Object.entries(e.active || {}).filter(([, v]) => isObj(v)).sort((a, b) => compareHlc(b[1].hlc, a[1].hlc) || cmpStr(b[0], a[0]));
      if (!branches.length) continue;
      const [pActor, p] = branches[0];
      notes.push({ id: e.id, html: p.inlineHtml || '', bodyCid: p.bodyCid || '', ...(p.mediaCids?.length && { mediaCids: p.mediaCids }), hlc: p.hlc, at: p.hlc?.p || 0, actor: pActor, conflict: branches.length > 1 });
      for (let i = 1; i < branches.length; i++) {
        const [actor, entry] = branches[i];
        notes.push({ id: `cf_${e.id}__${actor}`, conflictOf: e.id, conflictActor: actor, html: entry.inlineHtml || '', bodyCid: entry.bodyCid || '', ...(entry.mediaCids?.length && { mediaCids: entry.mediaCids }), hlc: entry.hlc, at: entry.hlc?.p || 0, actor, conflict: true });
      }
    }
  }
  for (const sk of SET_SETTING_KEYS) {
    const ordered = sk === 'widgets' || sk === 'pinnedNotes';
    const items = setBuckets[sk].sort((a, b) => (ordered ? (itemPos(a) - itemPos(b)) : 0) || cmpStr(a.itemId, b.itemId));
    if (items.length) settings[sk] = items.map((x) => (x.value === true ? x.itemId : x.value));
  }
  todos.sort((a, b) => (a.pos - b.pos) || cmpStr(a.id, b.id));
  stacks.sort((a, b) => (b.at - a.at) || cmpStr(a.id, b.id));
  notes.sort((a, b) => (b.at - a.at) || cmpStr(a.id, b.id));
  const groups = [...tree.groups.map(toDialsNode), ...teamGroups];
  const pref = meta?.['ui:activeGroup'];
  return deepFreeze({ groups, settings, notes, todos, stacks, teams, activeGroup: groups.some((g) => g.id === pref) ? pref : (groups[0]?.id || ''), rev: Number.isSafeInteger(meta?.rev) ? meta.rev : 0 });
}

export function collectSubtreeIds(entities, seedIds) {
  const victims = new Set(seedIds || []);
  for (let grew = true; grew;) {
    grew = false;
    for (const [k, e] of Object.entries(entities)) {
      if (isPersonalEntityKey(k) && e && e.deleted?.v !== true && (e.kind === 'folder' || e.kind === 'dial') && victims.has(e.parent?.v) && !victims.has(e.id)) {
        victims.add(e.id); if (e.kind === 'folder') grew = true;
      }
    }
  }
  return victims;
}

export const countTree = (entities) => {
  let [dials, groups] = [0, 0];
  for (const [k, e] of Object.entries(entities)) if (isPersonalEntityKey(k) && e && e.deleted?.v !== true) { if (e.kind === 'dial') dials += 1; else if (e.kind === 'group') groups += 1; }
  return { dials, groups };
};

export const countChildren = (entities, parent) => Object.entries(entities).filter(([k, e]) => (k.startsWith('folder:') || k.startsWith('dial:')) && e?.parent?.v === parent && e?.deleted?.v !== true).length;

export const getAllEntities = () => execSingle(STORES.entities, 'readonly', (s) => s.getAll(), (rows) => Object.fromEntries((rows || []).filter((r) => r?.key).map((r) => [r.key, unwrapRow(r)])));
export const getEntity = (key) => execSingle(STORES.entities, 'readonly', (s) => s.get(key), (r) => (r ? unwrapRow(r) : null));
export const putBlobRecord = (rec) => execSingle(STORES.blobs, 'readwrite', (s) => s.put(rec), () => rec);
export const getBlobRecord = (cid) => execSingle(STORES.blobs, 'readonly', (s) => s.get(cid), (r) => r || null);
export const deleteBlobRecord = (cid) => execSingle(STORES.blobs, 'readwrite', (s) => s.delete(cid), () => true);
export const getAllBlobRecords = () => execSingle(STORES.blobs, 'readonly', (s) => s.getAll(), (r) => r || []);
export const getMetaRecord = (key) => execSingle(STORES.meta, 'readonly', (s) => s.get(key), (r) => (r && Object.hasOwn(r, 'value') ? r.value : undefined));
export const putMetaRecord = (key, value) => execSingle(STORES.meta, 'readwrite', (s) => s.put({ key, value }), () => value);
export const getAllMetaRecords = () => execSingle(STORES.meta, 'readonly', (s) => s.getAll(), (rows) => Object.fromEntries((rows || []).filter((r) => r?.key).map((r) => [r.key, r.value])));
export const getBackup = (key) => execSingle(STORES.backups, 'readonly', (s) => s.get(key), (r) => r || null);
export const putBackup = (rec) => execSingle(STORES.backups, 'readwrite', (s) => s.put(rec), () => rec);
export const listBackupRecords = () => execSingle(STORES.backups, 'readonly', (s) => s.getAll(), (r) => r || []);
export const deleteBackup = (key) => execSingle(STORES.backups, 'readwrite', (s) => s.delete(key), () => true);
