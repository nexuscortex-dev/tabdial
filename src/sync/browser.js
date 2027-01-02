// Browser Sync v2 transport adapter (Layer 3): fixed chunk keys written in place,
// single CRDT subset codec (encodeBrowserSubset/mergeBrowserSubset), hard quota guards,
// and detectable/recoverable v2wall sentinel against 1.2.4 / 1.4.3.
// Strict DAG: imports only ../repo.js, ../model/{crdt,crypto}.js.
import { applyRemoteEntities, getEntities, getMeta, patchMeta, updateChannelCursor } from '../repo.js';
import { encodeBrowserSubset, isSyncableEntity, mergeBrowserSubset, mergeRemoteLegacyWithBaseline, migrateLegacyToEntities } from '../model/crdt.js';
import { base64UrlToBytes, bytesToBase64Url, compressBytes, decompressBytes, sha256Hex } from '../model/crypto.js';

export const CORE_HEAD = 'v2:c:h', CORE_PREFIX = 'v2:c:', NOTES_HEAD = 'v2:n:h', NOTES_PREFIX = 'v2:n:';
export const MAX_ITEM_BYTES = 8192, MAX_TOTAL_BYTES = 102_400, CORE_BUDGET_BYTES = 65_536, NOTES_BUDGET_BYTES = 16_384;
export const WALL_REV = 'zzzzzzzzz-v2wall', WALL_REBUILD_THROTTLE_MS = 60_000, INCOMPLETE_STALE_MS = 300_000;
export const WALL_ITEMS = Object.freeze({ meta: Object.freeze({ rev: WALL_REV, n: 1 }), [`c:${WALL_REV}:0`]: 'null', notes: Object.freeze({ rev: WALL_REV, n: 9999 }), todos: Object.freeze({ rev: WALL_REV, n: 9999 }) });

const enc = new TextEncoder(), dec = new TextDecoder('utf-8', { fatal: true });
const utf8Len = (s) => enc.encode(s).byteLength;
const itemBytes = (key, value) => utf8Len(key) + utf8Len(JSON.stringify(value));
const makeRev = (now = Date.now()) => `${now.toString(36).padStart(9, '0')}-${bytesToBase64Url(crypto.getRandomValues(new Uint8Array(4)))}`;
const getSyncStorage = (override) => (override !== undefined ? override : globalThis.chrome?.storage?.sync || null);
const sleep = (ms) => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());
const filterPersonal = (entities) => Object.fromEntries(Object.entries(entities || {}).filter(([k, e]) => isSyncableEntity(k, e)));
const canon = (v) => (Array.isArray(v) ? `[${v.map(canon).join(',')}]` : v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}` : JSON.stringify(v));
const getLocal = (override) => override || globalThis.chrome?.storage?.local || null;

function splitSubset(subset) {
  const [core, notes] = [{}, {}];
  for (const [k, e] of Object.entries(subset || {})) if (isSyncableEntity(k, e)) (k.startsWith('note:') ? notes : core)[k] = e;
  return { core, notes };
}

const isWallIntact = (items) => items?.meta?.rev === WALL_REV && items[`c:${WALL_REV}:0`] === 'null' && items?.notes?.rev === WALL_REV && items.notes.n === 9999 && items?.todos?.rev === WALL_REV && items.todos.n === 9999;
const findLegacyKeys = (items) => Object.keys(items || {}).filter((k) => k !== `c:${WALL_REV}:0` && (k === 'look' || k === 'todoRepeats' || /^[cnt]:/.test(k)));

function findIncompleteLegacyRev(items) {
  for (const [metaKey, prefix] of [['meta', 'c'], ['notes', 'n'], ['todos', 't']]) {
    const head = items?.[metaKey];
    if (!head || head.rev === WALL_REV || !Number.isInteger(head.n) || head.n <= 0 || head.n > 1000) continue;
    for (let i = 0; i < head.n; i++) {
      if (typeof items[`${prefix}:${head.rev}:${i}`] !== 'string') return `${metaKey}:${head.rev}`;
    }
  }
  return '';
}

function unpackLegacyChunks(items, prefix, metaKey) {
  const head = items?.[metaKey];
  if (!head || head.rev === WALL_REV || !Number.isInteger(head.n) || head.n <= 0 || head.n > 1000) return null;
  const parts = [];
  for (let i = 0; i < head.n; i++) {
    const val = items[`${prefix}:${head.rev}:${i}`];
    if (typeof val !== 'string') return null;
    parts.push(val);
  }
  return parts.join('');
}

function parseLegacyList(rawList) {
  const parsed = typeof rawList === 'string' ? JSON.parse(rawList) : rawList;
  const walk = (ds) => (Array.isArray(ds) ? ds.map((row) => (
    Array.isArray(row?.[2])
      ? { id: row[0], name: row[1] || '', dials: walk(row[2]) }
      : { id: row[0], url: row[1] || '', title: row[2] || '', image: '', icon: '' }
  )) : []);
  return Array.isArray(parsed) ? parsed.filter((g) => Array.isArray(g) && Array.isArray(g[2])).map((g) => ({ id: g[0], name: g[1] || '', dials: walk(g[2]) })) : [];
}

function parseLegacySyncObject(items) {
  let groups = [];
  const rawList = unpackLegacyChunks(items, 'c', 'meta');
  if (rawList) { try { groups = parseLegacyList(rawList); } catch {} }
  const settings = items?.look && typeof items.look === 'object' ? Object.fromEntries(Object.entries(items.look).filter(([k]) => k !== 'setAt')) : {};
  let notes = [];
  const rawNotes = unpackLegacyChunks(items, 'n', 'notes');
  if (rawNotes) {
    try {
      const parsed = JSON.parse(rawNotes);
      if (Array.isArray(parsed)) notes = parsed.filter((n) => Array.isArray(n) && typeof n[0] === 'string').map((n) => ({ id: n[0], rev: String(n[1] || ''), at: Number(n[2]) || 0, html: String(n[3] || '') }));
    } catch {}
  }
  let todos = [];
  const rawTodos = unpackLegacyChunks(items, 't', 'todos');
  const repMap = new Map(Array.isArray(items?.todoRepeats) ? items.todoRepeats.filter((x) => Array.isArray(x) && x.length >= 2) : []);
  if (rawTodos) {
    try {
      const parsed = JSON.parse(rawTodos);
      if (Array.isArray(parsed)) todos = parsed.filter((x) => Array.isArray(x) && typeof x[0] === 'string').map((x) => ({ id: x[0], text: String(x[3] || ''), done: x[4] === 1, pos: Number.isFinite(x[5]) ? x[5] : 0, due: typeof x[6] === 'string' ? x[6] : '', repeat: String(repMap.get(x[0]) || '') }));
    } catch {}
  }
  if (!groups.length && !Object.keys(settings).length && !notes.length && !todos.length) return null;
  return { groups, settings, notes, todos, stacks: [] };
}

async function readSyncSeenBaseline(storageLocal) {
  const got = (await getLocal(storageLocal)?.get?.(['syncSeen', 'notesSeen', 'todosSeen', 'lookSeen']).catch(() => ({}))) || {};
  const seen = got.syncSeen && typeof got.syncSeen === 'object' && (!got.syncSeen.space || got.syncSeen.space === 'browser') ? got.syncSeen : null;
  const notesSeen = got.notesSeen && typeof got.notesSeen === 'object' ? got.notesSeen : null;
  const todosSeen = got.todosSeen && typeof got.todosSeen === 'object' ? got.todosSeen : null;
  const lookSeen = got.lookSeen && typeof got.lookSeen === 'object' ? got.lookSeen : null;
  if (!seen && !notesSeen && !todosSeen && !lookSeen) return null;
  let groups = [];
  if (seen?.list) { try { groups = parseLegacyList(seen.list); } catch {} }
  const pickLook = (r) => (r?.theirs && typeof r.theirs === 'object' ? r.theirs
    : (r?.mine && typeof r.mine === 'object' ? r.mine
      : (r && typeof r === 'object' ? Object.fromEntries(Object.entries(r).filter(([k]) => k !== 'setAt')) : null)));
  const settings = pickLook(lookSeen) || pickLook(seen?.look) || {};
  const rawNotes = Array.isArray(notesSeen?.notes) ? notesSeen.notes : (Array.isArray(seen?.notes) ? seen.notes : []);
  const notes = rawNotes.filter((r) => Array.isArray(r) && typeof r[0] === 'string').map((r) => ({ id: r[0], rev: String(r[1] || ''), at: Number(r[2]) || 0, html: String(r[3] || '') }));
  const rawRepeats = Array.isArray(todosSeen?.repeats) ? todosSeen.repeats : (Array.isArray(seen?.todoRepeats) ? seen.todoRepeats : []);
  const repMap = new Map(rawRepeats.filter((x) => Array.isArray(x) && x.length >= 2));
  const rawTodos = Array.isArray(todosSeen?.notes) ? todosSeen.notes : (Array.isArray(seen?.todos) ? seen.todos : []);
  const todos = rawTodos.filter((x) => Array.isArray(x) && typeof x[0] === 'string').map((x) => ({ id: x[0], text: String(x[3] || ''), done: x[4] === 1, pos: Number.isFinite(x[5]) ? x[5] : 0, due: typeof x[6] === 'string' ? x[6] : '', repeat: String(repMap.get(x[0]) || '') }));
  const stacks = Array.isArray(seen?.stacksBase) ? seen.stacksBase : [];
  return { groups, settings, notes, todos, stacks };
}

async function packSection(subsetObj, headKey, prefix, rev, budgetBytes) {
  const compressed = await compressBytes(enc.encode(JSON.stringify(subsetObj)));
  const b64 = bytesToBase64Url(compressed);
  const sha256 = await sha256Hex(b64);
  const items = {};
  let n = 0;
  let bytes = 0;
  for (let offset = 0; offset < b64.length;) {
    const key = `${prefix}${n}`;
    const overhead = itemBytes(key, { r: rev, d: '' });
    const maxChars = Math.max(1, MAX_ITEM_BYTES - overhead);
    const slice = b64.slice(offset, offset + maxChars);
    const value = { r: rev, d: slice };
    const size = itemBytes(key, value);
    if (size > MAX_ITEM_BYTES) return { ok: false, reason: 'item-quota', bytes: size, budget: MAX_ITEM_BYTES };
    items[key] = value;
    bytes += size;
    offset += slice.length;
    n += 1;
  }
  const head = { rev, n, sha256, bytes };
  const headSize = itemBytes(headKey, { ...head, bytes: bytes + MAX_ITEM_BYTES });
  bytes += headSize;
  head.bytes = bytes;
  if (itemBytes(headKey, head) > MAX_ITEM_BYTES) return { ok: false, reason: 'item-quota', bytes: itemBytes(headKey, head), budget: MAX_ITEM_BYTES };
  if (bytes > budgetBytes) return { ok: false, reason: 'section-budget', bytes, budget: budgetBytes };
  items[headKey] = head;
  return { ok: true, items, n, bytes, rev, sha256 };
}

async function unpackSection(items, headKey, prefix) {
  const head = items?.[headKey];
  if (head === undefined) return { present: false, incomplete: false };
  if (!head || typeof head !== 'object' || typeof head.rev !== 'string' || !Number.isInteger(head.n) || head.n < 0 || head.n > 64 || typeof head.sha256 !== 'string') {
    return { present: true, incomplete: true, reason: 'bad-header' };
  }
  const parts = [];
  for (let i = 0; i < head.n; i++) {
    const chunk = items[`${prefix}${i}`];
    if (!chunk || typeof chunk !== 'object' || chunk.r !== head.rev || typeof chunk.d !== 'string') {
      return { present: true, incomplete: true, reason: 'missing-or-mismatched-chunk' };
    }
    parts.push(chunk.d);
  }
  const joined = parts.join('');
  if ((await sha256Hex(joined)) !== head.sha256) {
    return { present: true, incomplete: true, reason: 'checksum-mismatch' };
  }
  if (head.n === 0 && !joined) return { present: true, incomplete: false, rev: head.rev, sha256: head.sha256, subset: {} };
  try {
    const plain = dec.decode(await decompressBytes(base64UrlToBytes(joined)));
    const obj = JSON.parse(plain);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return { present: true, incomplete: true, reason: 'bad-payload' };
    return { present: true, incomplete: false, rev: head.rev, sha256: head.sha256, subset: obj };
  } catch {
    return { present: true, incomplete: true, reason: 'corrupt-payload' };
  }
}

function estimateTotalBytes(existingItems, toSet, toRemove) {
  const merged = { ...(existingItems || {}) };
  for (const k of toRemove) delete merged[k];
  Object.assign(merged, toSet);
  let total = 0;
  for (const [k, v] of Object.entries(merged)) total += itemBytes(k, v);
  return total;
}

export async function ensureBrowserWall({ storageSync, now = Date.now(), force = false, lastWallAt = 0 } = {}) {
  const syncArea = getSyncStorage(storageSync);
  if (!syncArea) return { written: false, reason: 'no-sync-storage' };
  const items = (await syncArea.get(null)) || {};
  const intact = isWallIntact(items);
  const legacyKeys = findLegacyKeys(items);
  if (intact && !legacyKeys.length) return { written: false, intact: true, removedKeys: [] };
  if (!force && lastWallAt > 0 && now - lastWallAt < WALL_REBUILD_THROTTLE_MS) {
    return { written: false, throttled: true, intact, removedKeys: [] };
  }
  await syncArea.set({ ...WALL_ITEMS });
  if (legacyKeys.length) await syncArea.remove(legacyKeys).catch(() => {});
  await patchMeta({ browserWallRebuiltAt: now }).catch(() => {});
  return { written: true, intact: false, removedKeys: legacyKeys };
}

function normalizeIncomplete(raw) {
  if (!raw || typeof raw !== 'object') return { core: null, notes: null };
  if (typeof raw.rev === 'string') return { core: raw.rev.startsWith('c:') ? raw : null, notes: raw.rev.startsWith('n:') ? raw : null };
  return { core: raw.core || null, notes: raw.notes || null };
}

export function createBrowserAdapter({ storageSync, storageLocal, jitterMs, now: defaultNow } = {}) {
  const syncArea = getSyncStorage(storageSync);
  let pendingWall = false;
  let pendingLegacyKeys = [];
  let pendingClearIncomplete = false;
  let pendingPartialSection = '';
  let pendingIncState = null;
  let legacySafeInLocal = false;

  return {
    channel: 'browser',
    spaceId: 'browser',
    digestOf: (entities) => sha256Hex(canon(encodeBrowserSubset(entities))),
    async beforeSync() {
      if (!syncArea) return { ok: false, code: 'no-sync-storage', error: 'chrome.storage.sync unavailable.' };
      return { ok: true, spaceId: 'browser' };
    },
    async read({ now = defaultNow ?? Date.now(), cursor }) {
      const items = (await syncArea.get(null)) || {};
      const meta = await getMeta();
      const wallIntact = isWallIntact(items);
      const legacyKeys = findLegacyKeys(items);
      const hasLegacyWallWork = !wallIntact || legacyKeys.length > 0;
      const legacyObj = hasLegacyWallWork ? parseLegacySyncObject(items) : null;
      const legacyHash = legacyObj ? await sha256Hex(canon(legacyObj)) : '';
      const prevLegacyHash = cursor?.importedLegacyHash || meta.cursors?.['browser:browser']?.importedLegacyHash || '';
      const prevLegacySeq = Number(cursor?.legacyImportSeq || meta.cursors?.['browser:browser']?.legacyImportSeq || 0);
      const shouldImportLegacy = Boolean(legacyObj && legacyHash !== prevLegacyHash);
      const nextLegacySeq = shouldImportLegacy ? prevLegacySeq + 1 : prevLegacySeq;
      const legacyIncompleteRev = hasLegacyWallWork ? findIncompleteLegacyRev(items) : '';
      const [core, notes] = await Promise.all([
        unpackSection(items, CORE_HEAD, CORE_PREFIX),
        unpackSection(items, NOTES_HEAD, NOTES_PREFIX),
      ]);
      const localEntities = filterPersonal(await getEntities());
      const legacyEntities = shouldImportLegacy
        ? await (async () => {
          const base = await readSyncSeenBaseline(storageLocal);
          return base
            ? mergeRemoteLegacyWithBaseline(localEntities, legacyObj, base, nextLegacySeq, 'v1-remote')
            : migrateLegacyToEntities(legacyObj, null, nextLegacySeq, 'v1-remote');
        })()
        : null;

      pendingWall = false;
      pendingLegacyKeys = [];
      pendingClearIncomplete = false;
      pendingPartialSection = '';
      pendingIncState = null;
      legacySafeInLocal = true;
      const prevIncRaw = cursor?.incompleteSince || meta.cursors?.['browser:browser']?.incompleteSince || null;
      const prevInc = normalizeIncomplete(prevIncRaw);
      const nextInc = { core: prevInc.core, notes: prevInc.notes, legacy: prevIncRaw?.legacy || null };
      for (const [sec, info, headKey] of [['core', core, CORE_HEAD], ['notes', notes, NOTES_HEAD]]) {
        if (info.incomplete) {
          const badRev = `${sec[0]}:${items?.[headKey]?.rev || ''}:${items?.[headKey]?.sha256 || ''}`;
          if (!nextInc[sec] || nextInc[sec].rev !== badRev) nextInc[sec] = { rev: badRev, since: now };
        } else {
          nextInc[sec] = null;
        }
      }
      if (legacyIncompleteRev && !core.present && !notes.present) {
        if (!nextInc.legacy || nextInc.legacy.rev !== legacyIncompleteRev) nextInc.legacy = { rev: legacyIncompleteRev, since: now };
      } else {
        nextInc.legacy = null;
      }

      if (nextInc.legacy) {
        const legacyStale = now - nextInc.legacy.since >= INCOMPLETE_STALE_MS;
        const incPayload = nextInc.core || nextInc.notes || nextInc.legacy ? nextInc : null;
        if (JSON.stringify(prevIncRaw) !== JSON.stringify(incPayload)) await updateChannelCursor('browser', 'browser', { incompleteSince: incPayload });
        if (!legacyStale) return { ok: true, incomplete: true, reason: 'legacy_incomplete', wallRecovered: false };
      }

      if (core.incomplete || notes.incomplete) {
        // Persist intact section and any new legacy snapshot immediately; NEVER delete cloud legacy keys while incomplete.
        const intactSubset = {
          ...(core.present && !core.incomplete ? core.subset : {}),
          ...(notes.present && !notes.incomplete ? notes.subset : {}),
        };
        const hasIntact = Object.keys(intactSubset).length > 0;
        const baseToSave = hasIntact ? mergeBrowserSubset(legacyEntities || localEntities, intactSubset) : legacyEntities;
        if (baseToSave) await applyRemoteEntities(baseToSave, { now, channel: 'browser', spaceId: 'browser' });
        if (shouldImportLegacy) await updateChannelCursor('browser', 'browser', { importedLegacyHash: legacyHash, legacyImportSeq: nextLegacySeq });

        const coreStale = Boolean(core.incomplete && nextInc.core && now - nextInc.core.since >= INCOMPLETE_STALE_MS);
        const notesStale = Boolean(notes.incomplete && nextInc.notes && now - nextInc.notes.since >= INCOMPLETE_STALE_MS);
        const incPayload = nextInc.core || nextInc.notes ? nextInc : null;
        if (JSON.stringify(prevIncRaw) !== JSON.stringify(incPayload)) {
          await updateChannelCursor('browser', 'browser', { incompleteSince: incPayload });
        }
        if (!coreStale && !notesStale) {
          return { ok: true, incomplete: true, reason: core.reason || notes.reason, wallRecovered: false };
        }
        // Only rewrite the stale-incomplete section when the other section is intact and present.
        pendingClearIncomplete = true;
        if (notesStale && !core.incomplete && core.present) {
          pendingPartialSection = 'notes';
          pendingIncState = nextInc.core ? { core: nextInc.core, notes: null } : null;
        } else if (coreStale && !notes.incomplete && notes.present) {
          pendingPartialSection = 'core';
          pendingIncState = nextInc.notes ? { core: null, notes: nextInc.notes } : null;
        } else {
          pendingIncState = null;
        }
        pendingWall = !pendingPartialSection && hasLegacyWallWork;
        pendingLegacyKeys = pendingPartialSection ? [] : legacyKeys;
        return {
          ok: true,
          empty: !baseToSave,
          ...(baseToSave && { entities: baseToSave }),
          version: core.rev || notes.rev || 0,
          forceWrite: true,
          recoveredStaleIncomplete: true,
          wallRecovered: pendingWall,
          ...(pendingPartialSection && { partial: true }),
        };
      }

      if (prevIncRaw) await updateChannelCursor('browser', 'browser', { incompleteSince: null });
      if (hasLegacyWallWork) {
        const lastAt = Number(meta.browserWallRebuiltAt) || 0;
        if (lastAt === 0 || now - lastAt >= WALL_REBUILD_THROTTLE_MS || legacyEntities) {
          pendingWall = true;
          pendingLegacyKeys = legacyKeys;
        }
      }

      const cursorPatch = shouldImportLegacy ? { importedLegacyHash: legacyHash, legacyImportSeq: nextLegacySeq } : undefined;
      if (!core.present && !notes.present && !legacyEntities) {
        return { ok: true, empty: true, version: 0, wallRecovered: false, forceWrite: pendingWall, ...(cursorPatch && { cursorPatch }) };
      }
      const combined = { ...(core.subset || {}), ...(notes.subset || {}) };
      const entities = legacyEntities ? mergeBrowserSubset(legacyEntities, combined) : combined;
      return {
        ok: true,
        version: core.rev || notes.rev || 'v2',
        entities,
        wallRecovered: Boolean(pendingWall),
        forceWrite: Boolean(legacyEntities || pendingWall),
        ...(cursorPatch && { cursorPatch }),
      };
    },
    mergeRemote(localEntities, remoteSubset) {
      return mergeBrowserSubset(filterPersonal(localEntities), remoteSubset);
    },
    async write(personalEntities, { now = defaultNow ?? Date.now() }) {
      const filtered = filterPersonal(personalEntities);
      const subset = encodeBrowserSubset(filtered);
      const { core, notes } = splitSubset(subset);
      const rev = makeRev(now);
      const writeCore = pendingPartialSection !== 'notes';
      const writeNotes = pendingPartialSection !== 'core';
      const corePack = writeCore
        ? await packSection(core, CORE_HEAD, CORE_PREFIX, rev, CORE_BUDGET_BYTES)
        : { ok: true, items: {}, n: 0, bytes: 0 };
      if (!corePack.ok) {
        return { ok: true, quotaExceeded: true, section: 'core', reason: corePack.reason, bytes: corePack.bytes, budget: corePack.budget };
      }
      const notesPack = !writeNotes
        ? { ok: true, items: {}, n: 0, bytes: 0 }
        : Object.keys(notes).length
          ? await packSection(notes, NOTES_HEAD, NOTES_PREFIX, rev, NOTES_BUDGET_BYTES)
          : { ok: true, items: { [NOTES_HEAD]: { rev, n: 0, sha256: await sha256Hex(''), bytes: 0 } }, n: 0, bytes: 0 };

      const jitter = jitterMs !== undefined ? jitterMs : (Math.floor(Math.random() * 150) + 25);
      await sleep(jitter);
      const existing = (await syncArea.get(null)) || {};
      const v2Items = { ...(writeCore ? corePack.items : {}), ...(writeNotes && notesPack.ok ? notesPack.items : {}) };
      const needWall = !pendingPartialSection && (pendingWall || !isWallIntact(existing));
      const legacyDrop = pendingPartialSection ? [] : (pendingLegacyKeys.length ? pendingLegacyKeys : findLegacyKeys(existing));

      const toRemove = [];
      for (const k of Object.keys(existing)) {
        if (writeCore && k.startsWith(CORE_PREFIX) && k !== CORE_HEAD) {
          const idx = Number(k.slice(CORE_PREFIX.length));
          if (Number.isInteger(idx) && idx >= corePack.n) toRemove.push(k);
        }
        if (writeNotes && notesPack.ok && k.startsWith(NOTES_PREFIX) && k !== NOTES_HEAD) {
          const idx = Number(k.slice(NOTES_PREFIX.length));
          if (Number.isInteger(idx) && idx >= notesPack.n) toRemove.push(k);
        }
      }
      const allRemove = notesPack.ok ? [...new Set([...toRemove, ...legacyDrop])] : toRemove;
      const wallItems = needWall && notesPack.ok ? WALL_ITEMS : null;
      const totalBytes = estimateTotalBytes(existing, { ...v2Items, ...wallItems }, allRemove);
      if (totalBytes > MAX_TOTAL_BYTES) {
        return { ok: true, quotaExceeded: true, section: 'total', reason: 'total-quota', bytes: totalBytes, budget: MAX_TOTAL_BYTES };
      }
      if (writeNotes && !notesPack.ok) {
        if (writeCore) {
          await syncArea.set(corePack.items);
          const coreDrop = toRemove.filter((k) => k.startsWith(CORE_PREFIX));
          if (coreDrop.length) await syncArea.remove(coreDrop).catch(() => {});
        }
        return { ok: true, quotaExceeded: true, section: 'notes', reason: notesPack.reason, bytes: notesPack.bytes, budget: notesPack.budget, version: rev };
      }
      // If dual-copy peak exceeds 102,400 B (but final state fits) and legacy is already safe in IDB, remove legacy chunks first.
      const stagedBytes = estimateTotalBytes(existing, { ...v2Items, ...wallItems }, []);
      let preDropped = null;
      if (legacySafeInLocal && notesPack.ok && legacyDrop.length && stagedBytes > MAX_TOTAL_BYTES) {
        const afterLegacyDrop = estimateTotalBytes(existing, { ...v2Items, ...wallItems }, legacyDrop);
        const preDrop = afterLegacyDrop <= MAX_TOTAL_BYTES ? legacyDrop : allRemove;
        await syncArea.remove(preDrop);
        preDropped = new Set(preDrop);
      }
      // Crash-safe order when space permits: write full v2 chunks FIRST, then build v2wall and remove legacy keys.
      await syncArea.set(v2Items);
      if (needWall) {
        await syncArea.set({ ...WALL_ITEMS });
        await patchMeta({ browserWallRebuiltAt: now }).catch(() => {});
      }
      const leftover = preDropped ? allRemove.filter((k) => !preDropped.has(k)) : allRemove;
      if (leftover.length) await syncArea.remove(leftover).catch(() => {});
      const wasPartial = Boolean(pendingPartialSection);
      if (pendingClearIncomplete) await updateChannelCursor('browser', 'browser', { incompleteSince: pendingIncState });
      pendingWall = false;
      pendingLegacyKeys = [];
      pendingClearIncomplete = false;
      pendingPartialSection = '';
      pendingIncState = null;
      return { ok: true, version: rev, bytes: totalBytes, missingRemote: [], ...(wasPartial && { partial: true }) };
    },
  };
}
