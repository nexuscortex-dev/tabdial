// Pure JS CRDT kernel (Layer 0). Only imports visual overwrite gate from dial-visual.js; zero chrome.* / I/O deps.
import { canOverwriteThumb, classifyLegacyThumb, readFitMarker } from './dial-visual.js';

export const HLC_ZERO = Object.freeze({ e: 0, p: 0, l: 0, a: '' });
export const GENESIS_HLC = Object.freeze({ e: 0, p: 0, l: 0, a: 'v1' });
export const TOMBSTONE_TTL_MS = 365 * 86400_000;
export const SET_SETTING_KEYS = Object.freeze(['wideDials', 'widgets', 'pinnedNotes']);

const SET_KEY_SET = new Set(SET_SETTING_KEYS);
const PERSONAL_PREFIXES = ['group:', 'folder:', 'dial:', 'note:', 'todo:', 'stack:', 'setting:', 'setting_item:'];
const META_FIELDS = new Set(['kind', 'id', 'setKey', 'itemId', 'todos', 'active', 'seen']);
const NOTE_HTML_CID_RE = /data-cid="([A-Za-z0-9_-]{32})"/g;
const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const BASE = DIGITS.length;

const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const compareStr = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const clone = (v) => (v === undefined ? undefined : structuredClone(v));
const canon = (v) => (Array.isArray(v) ? `[${v.map(canon).join(',')}]`
  : isObj(v) ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}` : JSON.stringify(v));
const mapEntries = (m) => (m instanceof Map ? m.entries() : Object.entries(m || {}));
const toContainer = (template, obj) => (template instanceof Map ? new Map(Object.entries(obj)) : obj);
const isDeleted = (e) => e?.deleted?.v === true;
const fnv1aHex = (text) => {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 16777619);
  return (hash >>> 0).toString(16).padStart(8, '0');
};

// ---------- HLC ----------

export function normalizeHlc(t) {
  if (!isObj(t)) return { e: 0, p: 0, l: 0, a: '' };
  return {
    e: Number.isSafeInteger(t.e) && t.e >= 0 ? t.e : 0,
    p: Number.isSafeInteger(t.p) && t.p >= 0 ? t.p : 0,
    l: Number.isSafeInteger(t.l) && t.l >= 0 ? t.l : 0,
    a: typeof t.a === 'string' ? t.a : '',
  };
}

export function compareHlc(a, b) {
  const x = normalizeHlc(a);
  const y = normalizeHlc(b);
  return (x.e - y.e) || (x.p - y.p) || (x.l - y.l) || compareStr(x.a, y.a);
}

const maxHlc = (a, b) => (compareHlc(a, b) >= 0 ? normalizeHlc(a) : normalizeHlc(b));

export function nextStamp(existingHlc, now, actor, epoch = 0) {
  const ex = normalizeHlc(existingHlc);
  const ep = Math.max(Number.isSafeInteger(epoch) && epoch >= 0 ? epoch : 0, ex.e);
  const pt = Number.isFinite(now) && now > 0 ? Math.floor(now) : 0;
  const a = typeof actor === 'string' ? actor : '';
  if (ep > ex.e || pt > ex.p) return { e: ep, p: pt, l: 0, a };
  return { e: ep, p: ex.p, l: ex.l + 1, a };
}

function collectHlcs(entity, out) {
  if (!isObj(entity)) return;
  if (entity.kind === 'note') {
    for (const entry of Object.values(entity.active || {})) if (entry?.hlc) out.push(normalizeHlc(entry.hlc));
    for (const hlc of Object.values(entity.seen || {})) out.push(normalizeHlc(hlc));
    if (entity.deleted?.t) out.push(normalizeHlc(entity.deleted.t));
    return;
  }
  for (const [k, v] of Object.entries(entity)) {
    if (k === 'todos' && isObj(v)) {
      for (const todo of Object.values(v)) for (const r of Object.values(todo || {})) if (isObj(r) && r.t) out.push(normalizeHlc(r.t));
    } else if (!META_FIELDS.has(k) && isObj(v) && Object.hasOwn(v, 't')) out.push(normalizeHlc(v.t));
  }
}

export function detectActorCollision(localMaxLcByActor, remoteState, myActor) {
  if (!myActor || !remoteState) return false;
  const ref = localMaxLcByActor instanceof Map ? localMaxLcByActor.get(myActor) : localMaxLcByActor?.[myActor];
  for (const [key, entity] of mapEntries(remoteState)) {
    if (!isPersonalEntityKey(key)) continue;
    const hlcs = [];
    collectHlcs(entity, hlcs);
    for (const h of hlcs) {
      if (h.a !== myActor) continue;
      if (isObj(ref) ? compareHlc(h, { ...normalizeHlc(ref), a: myActor }) > 0 : h.l > (Number.isFinite(ref) ? ref : 0)) return true;
    }
  }
  return false;
}

// ---------- Keys & Registers ----------

export function isPersonalEntityKey(key) {
  if (typeof key !== 'string' || key.startsWith('team:')) return false;
  const prefix = PERSONAL_PREFIXES.find((p) => key.startsWith(p));
  return Boolean(prefix && key.length > prefix.length);
}

export const entityKey = (kind, id, itemId) => (kind === 'setting_item' && itemId !== undefined ? `setting_item:${id}:${itemId}` : `${kind}:${id}`);

export function parseEntityKey(key) {
  if (!isPersonalEntityKey(key)) return null;
  if (key.startsWith('setting_item:')) {
    const rest = key.slice(13);
    const sep = rest.indexOf(':');
    return sep > 0 && sep < rest.length - 1 ? { kind: 'setting_item', id: rest, setKey: rest.slice(0, sep), itemId: rest.slice(sep + 1) } : null;
  }
  const sep = key.indexOf(':');
  return { kind: key.slice(0, sep), id: key.slice(sep + 1) };
}

export const makeReg = (v, t) => ({ v: clone(v), t: normalizeHlc(t) });
const cloneReg = (r) => ({ v: clone(r.v), t: normalizeHlc(r.t) });

export function joinReg(a, b) {
  if (!a) return b ? cloneReg(b) : undefined;
  if (!b) return cloneReg(a);
  const cmp = compareHlc(a.t, b.t);
  return cloneReg(cmp > 0 || (cmp === 0 && compareStr(canon(a.v), canon(b.v)) >= 0) ? a : b);
}

// ---------- Fractional Indexing ----------

const toBase62 = (num, width) => {
  let n = num;
  let out = '';
  for (let i = 0; i < width; i++, n = Math.floor(n / BASE)) out = DIGITS[n % BASE] + out;
  return out;
};

export const rankForIndex = (index) => `a${toBase62(Math.max(0, index | 0), 5)}`;

export function rankBetween(a = '', b = '') {
  if (!a && !b) return 'V';
  if (a && b && a >= b) return `${a}V`;
  let hi = b;
  let prefix = '';
  for (let i = 0; i < 64; i++) {
    const dA = i < a.length ? DIGITS.indexOf(a[i]) : 0;
    const dB = hi && i < hi.length ? DIGITS.indexOf(hi[i]) : BASE;
    if (dA < 0 || (hi && i < hi.length && dB < 0)) return `${a || '0'}V`;
    if (dA + 1 < dB) return prefix + DIGITS[(dA + dB) >> 1];
    prefix += DIGITS[dA];
    if (dA !== dB) hi = '';
  }
  return `${a}V`;
}

export function rebalanceRanks(count) {
  if (!(count > 0)) return [];
  const width = Math.max(2, Math.ceil(Math.log(count + 2) / Math.log(BASE)) + 1);
  const maxVal = BASE ** width;
  return Array.from({ length: count }, (_, i) => toBase62(Math.floor(((i + 1) * maxVal) / (count + 1)), width));
}

// ---------- Note DVV ----------

const normMediaCids = (list) => (Array.isArray(list) ? [...new Set(list.filter((c) => typeof c === 'string' && c.length > 0))].sort(compareStr) : []);
const cloneNoteEntry = (e) => {
  const mediaCids = normMediaCids(e.mediaCids);
  return {
    bodyCid: typeof e.bodyCid === 'string' ? e.bodyCid : '',
    inlineHtml: typeof e.inlineHtml === 'string' ? e.inlineHtml : '',
    hlc: normalizeHlc(e.hlc),
    ...(mediaCids.length && { mediaCids }),
  };
};
const sameNoteEntry = (a, b) => Boolean(a && b)
  && compareHlc(a.hlc, b.hlc) === 0
  && (a.bodyCid || '') === (b.bodyCid || '')
  && (a.inlineHtml || '') === (b.inlineHtml || '')
  && canon(normMediaCids(a.mediaCids)) === canon(normMediaCids(b.mediaCids));
const sortNoteBranches = (active) => Object.entries(active || {})
  .filter(([, v]) => isObj(v))
  .sort((a, b) => compareHlc(b[1].hlc, a[1].hlc) || compareStr(b[0], a[0]));

function joinNote(a, b) {
  const seenA = isObj(a.seen) ? a.seen : {};
  const seenB = isObj(b.seen) ? b.seen : {};
  const activeA = isObj(a.active) ? a.active : {};
  const activeB = isObj(b.active) ? b.active : {};
  const seen = {};
  for (const actor of new Set([...Object.keys(seenA), ...Object.keys(seenB)])) {
    const hasA = Object.hasOwn(seenA, actor);
    const hasB = Object.hasOwn(seenB, actor);
    seen[actor] = hasA && hasB ? maxHlc(seenA[actor], seenB[actor]) : normalizeHlc(hasA ? seenA[actor] : seenB[actor]);
  }
  const active = {};
  for (const actor of new Set([...Object.keys(activeA), ...Object.keys(activeB)])) {
    const ea = Object.hasOwn(activeA, actor) ? activeA[actor] : null;
    const eb = Object.hasOwn(activeB, actor) ? activeB[actor] : null;
    if (ea && eb) {
      const cmp = compareHlc(ea.hlc, eb.hlc);
      active[actor] = cloneNoteEntry(sameNoteEntry(ea, eb) || cmp > 0 || (cmp === 0 && compareStr(canon(ea), canon(eb)) >= 0) ? ea : eb);
    } else if (ea && !(Object.hasOwn(seenB, actor) && compareHlc(seenB[actor], ea.hlc) >= 0)) active[actor] = cloneNoteEntry(ea);
    else if (eb && !(Object.hasOwn(seenA, actor) && compareHlc(seenA[actor], eb.hlc) >= 0)) active[actor] = cloneNoteEntry(eb);
  }
  const deleted = joinReg(a.deleted, b.deleted);
  return { kind: 'note', id: a.id ?? b.id, active, seen, ...(deleted && { deleted }) };
}

export function resolveNoteConflict(note, { keepActor, dropActor, editedHtml, editedBodyCid, editedMediaCids, preserveBranchActor, targetActor } = {}, stamp) {
  const next = {
    kind: 'note', id: note.id,
    active: Object.fromEntries(Object.entries(note.active || {}).map(([k, v]) => [k, cloneNoteEntry(v)])),
    seen: Object.fromEntries(Object.entries(note.seen || {}).map(([k, v]) => [k, normalizeHlc(v)])),
    ...(note.deleted && { deleted: cloneReg(note.deleted) }),
  };
  const drop = (actor) => {
    if (typeof actor !== 'string' || !Object.hasOwn(next.active, actor)) return;
    next.seen[actor] = maxHlc(Object.hasOwn(next.seen, actor) ? next.seen[actor] : HLC_ZERO, next.active[actor].hlc);
    delete next.active[actor];
  };
  if (dropActor !== undefined && dropActor !== null) drop(dropActor);
  if (editedHtml !== undefined || editedBodyCid !== undefined || editedMediaCids !== undefined) {
    const s = normalizeHlc(stamp);
    const branchActor = typeof preserveBranchActor === 'string' ? preserveBranchActor : undefined;
    let target = typeof targetActor === 'string' && targetActor ? targetActor : (s.a || (typeof keepActor === 'string' ? keepActor : ''));
    if (branchActor !== undefined && !targetActor) {
      const prefix = `cf_${s.a || 'local'}_`;
      target = branchActor.startsWith(prefix) ? branchActor : `${prefix}${branchActor || 'v1'}`;
    }
    if (branchActor !== undefined) {
      if (branchActor !== target) drop(branchActor);
    } else if (keepActor !== undefined && keepActor !== null && keepActor !== target) drop(keepActor);
    let floor = maxHlc(next.active[target]?.hlc, next.seen[target]);
    if (branchActor !== undefined && Object.hasOwn(next.seen, branchActor)) floor = maxHlc(floor, next.seen[branchActor]);
    const hlc = compareHlc(s, floor) > 0 ? s : nextStamp(floor, s.p, target, s.e);
    const mediaCids = normMediaCids(editedMediaCids);
    next.active[target] = {
      bodyCid: typeof editedBodyCid === 'string' ? editedBodyCid : '',
      inlineHtml: typeof editedHtml === 'string' ? editedHtml : '',
      hlc,
      ...(mediaCids.length && { mediaCids }),
    };
    next.seen[target] = hlc;
  }
  return next;
}

// ---------- Entity Join & Patch ----------

function joinStackTodos(todosA, todosB) {
  const out = {};
  for (const tid of new Set([...Object.keys(todosA || {}), ...Object.keys(todosB || {})])) {
    const [ta, tb] = [todosA?.[tid], todosB?.[tid]];
    if (!ta || !tb) { out[tid] = clone(ta || tb); continue; }
    out[tid] = Object.fromEntries([...new Set([...Object.keys(ta), ...Object.keys(tb)])].map((f) => [f, joinReg(ta[f], tb[f])]));
  }
  return out;
}

export function joinEntity(a, b) {
  if (!a || !b) return a || b ? clone(a || b) : undefined;
  if (a.kind === 'note' || b.kind === 'note') return joinNote(a, b);
  const out = { kind: a.kind || b.kind, id: a.id ?? b.id };
  if (out.kind === 'setting_item') { out.setKey = a.setKey ?? b.setKey; out.itemId = a.itemId ?? b.itemId; }
  for (const field of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (!META_FIELDS.has(field)) out[field] = joinReg(a[field], b[field]);
  }
  if (out.kind === 'stack' && (isObj(a.todos) || isObj(b.todos))) out.todos = joinStackTodos(a.todos, b.todos);
  return out;
}

export function joinEntitiesMap(mapA, mapB) {
  const out = {};
  for (const [k, v] of mapEntries(mapA)) if (isPersonalEntityKey(k) && v) out[k] = clone(v);
  for (const [k, v] of mapEntries(mapB)) {
    if (!isPersonalEntityKey(k) || !v) continue;
    out[k] = Object.hasOwn(out, k) ? joinEntity(out[k], v) : clone(v);
  }
  return toContainer(mapA, out);
}

export function applyEntityPatch(existing, patch, now, actor, epoch = 0, opts = {}) {
  const kind = existing?.kind || patch?.kind;
  const id = existing?.id ?? patch?.id;
  if (!kind || id === undefined || id === null || kind === 'team') throw new TypeError('Invalid personal entity');
  if (kind === 'note') {
    const next = existing
      ? {
        kind: 'note', id,
        active: Object.fromEntries(Object.entries(existing.active || {}).map(([k, v]) => [k, cloneNoteEntry(v)])),
        seen: Object.fromEntries(Object.entries(existing.seen || {}).map(([k, v]) => [k, normalizeHlc(v)])),
        ...(existing.deleted && { deleted: cloneReg(existing.deleted) }),
      }
      : { kind: 'note', id, active: {}, seen: {} };
    if (Object.hasOwn(patch, 'inlineHtml') || Object.hasOwn(patch, 'bodyCid') || Object.hasOwn(patch, 'mediaCids')) {
      const baseSeen = isObj(opts.baseSeen) ? opts.baseSeen : null;
      let floor = maxHlc(next.active[actor]?.hlc, next.seen[actor]);
      // Only retire legacy '' migration branch or active branches covered by baseSeen.
      for (const [a, entry] of Object.entries(next.active)) {
        floor = maxHlc(floor, entry?.hlc);
        if (a !== actor && (a === '' || (baseSeen && Object.hasOwn(baseSeen, a) && compareHlc(baseSeen[a], entry?.hlc) >= 0))) {
          next.seen[a] = maxHlc(Object.hasOwn(next.seen, a) ? next.seen[a] : HLC_ZERO, entry?.hlc);
          delete next.active[a];
        }
      }
      const s = nextStamp(floor, now, actor, epoch);
      const mediaCids = Object.hasOwn(patch, 'mediaCids') ? normMediaCids(patch.mediaCids) : normMediaCids(next.active[actor]?.mediaCids);
      next.active[actor] = {
        bodyCid: Object.hasOwn(patch, 'bodyCid') ? (patch.bodyCid ?? '') : (next.active[actor]?.bodyCid || ''),
        inlineHtml: Object.hasOwn(patch, 'inlineHtml') ? (patch.inlineHtml ?? '') : (next.active[actor]?.inlineHtml || ''),
        hlc: s,
        ...(mediaCids.length && { mediaCids }),
      };
      next.seen[actor] = s;
    }
    if (Object.hasOwn(patch, 'deleted')) {
      if (patch.deleted === true) {
        const branches = sortNoteBranches(next.active);
        if (branches.length > 1) {
          // Deleting the main note while conflict copies remain only retires the main branch so the next branch promotes.
          const [pActor, pEntry] = branches[0];
          next.seen[pActor] = maxHlc(Object.hasOwn(next.seen, pActor) ? next.seen[pActor] : HLC_ZERO, pEntry.hlc);
          delete next.active[pActor];
          return next;
        }
      }
      next.deleted = makeReg(Boolean(patch.deleted), nextStamp(next.deleted?.t, now, actor, epoch));
    }
    return next;
  }
  const next = existing ? clone(existing) : { kind, id };
  if (kind === 'setting_item') { next.setKey = existing?.setKey ?? patch.setKey; next.itemId = existing?.itemId ?? patch.itemId; }
  if (kind === 'stack' && !isObj(next.todos)) next.todos = {};
  for (const [field, val] of Object.entries(patch)) {
    if (META_FIELDS.has(field)) continue;
    if (kind === 'dial' && field === 'thumb' && !canOverwriteThumb(existing?.thumb?.v, { source: val?.source, forbidOverwriteCustom: opts.forbidOverwriteCustom })) continue;
    next[field] = makeReg(val, nextStamp(existing?.[field]?.t, now, actor, epoch));
  }
  if (kind === 'stack' && isObj(patch.todos)) {
    for (const [tid, tPatch] of Object.entries(patch.todos)) {
      if (!isObj(tPatch)) continue;
      const cur = next.todos[tid] ? clone(next.todos[tid]) : {};
      for (const [tf, tv] of Object.entries(tPatch)) cur[tf] = makeReg(tv, nextStamp(cur[tf]?.t, now, actor, epoch));
      next.todos[tid] = cur;
    }
  }
  if (kind === 'setting' && 'value' in patch && patch.deleted !== true && next.deleted?.v) next.deleted = makeReg(false, nextStamp(next.deleted.t, now, actor, epoch));
  return next;
}

// ---------- Tree Projection (Cycle Breaking + Orphans) ----------

const virtualGroupId = (seed) => `grp_v_${fnv1aHex(String(seed || 'orphan'))}`;

export function buildTreeProjection(entities) {
  const groups = new Map();
  const nodes = new Map();
  for (const [key, e] of mapEntries(entities)) {
    if (!isPersonalEntityKey(key) || !e || isDeleted(e)) continue;
    if (e.kind === 'group') groups.set(e.id, e);
    else if (e.kind === 'folder' || e.kind === 'dial') nodes.set(e.id, e);
  }
  const parentOf = new Map([...nodes].map(([id, n]) => [id, n.parent?.v ?? '']));
  const parentReg = new Map([...nodes].map(([id, n]) => [id, n.parent?.t ?? HLC_ZERO]));
  const brokenCycles = [];
  const brokenToGroup = new Map();

  for (;;) {
    let foundCycle = null;
    const state = new Map();
    const stack = [];
    for (const id of [...nodes.keys()].sort(compareStr)) {
      if (state.get(id)) continue;
      let cur = id;
      stack.length = 0;
      while (cur && nodes.get(cur)?.kind === 'folder' && !state.get(cur)) {
        state.set(cur, 1);
        stack.push(cur);
        cur = parentOf.get(cur);
      }
      if (cur && state.get(cur) === 1) { foundCycle = stack.slice(stack.indexOf(cur)); break; }
      for (const s of stack) state.set(s, 2);
    }
    if (!foundCycle) break;
    // Break deterministically at argmin(parent.t, id).
    const victim = foundCycle.reduce((best, id) => {
      const cmp = compareHlc(parentReg.get(id), parentReg.get(best));
      return cmp < 0 || (cmp === 0 && compareStr(id, best) < 0) ? id : best;
    });
    brokenCycles.push(victim);
    const vgid = virtualGroupId(parentOf.get(victim) || victim);
    parentOf.set(victim, vgid);
    brokenToGroup.set(victim, vgid);
  }

  const virtualGroups = new Map();
  const orphans = [];
  const children = new Map();
  const ensureVirtual = (vgid) => {
    if (!virtualGroups.has(vgid)) virtualGroups.set(vgid, { id: vgid, kind: 'group', name: '', rank: '~', virtual: true });
    return vgid;
  };
  for (const id of [...nodes.keys()].sort(compareStr)) {
    let pid = parentOf.get(id);
    if (brokenToGroup.has(id)) pid = ensureVirtual(brokenToGroup.get(id));
    else if (!groups.has(pid) && nodes.get(pid)?.kind !== 'folder') { orphans.push(id); pid = ensureVirtual(virtualGroupId(pid || 'orphan')); }
    if (!children.has(pid)) children.set(pid, []);
    children.get(pid).push(id);
  }
  const sortIds = (ids) => ids.sort((a, b) => compareStr(String(nodes.get(a)?.rank?.v ?? ''), String(nodes.get(b)?.rank?.v ?? '')) || compareStr(a, b));
  const materialize = (id) => {
    const n = nodes.get(id);
    if (n.kind === 'folder') {
      return { id: n.id, kind: 'folder', name: n.name?.v ?? '', rank: n.rank?.v ?? '', parent: parentOf.get(id), children: sortIds(children.get(id) || []).map(materialize) };
    }
    return {
      id: n.id, kind: 'dial', parent: parentOf.get(id), url: n.url?.v ?? '', title: n.title?.v ?? '',
      rank: n.rank?.v ?? '', thumb: n.thumb?.v ?? null, siteIcon: n.siteIcon?.v ?? null, color: n.color?.v ?? '', bg: n.bg?.v ?? '',
    };
  };
  const realGroups = [...groups.values()].map((g) => ({ id: g.id, kind: 'group', name: g.name?.v ?? '', rank: g.rank?.v ?? '', virtual: false, children: sortIds(children.get(g.id) || []).map(materialize) }));
  const virtList = [...virtualGroups.values()].map((vg) => ({ ...vg, children: sortIds(children.get(vg.id) || []).map(materialize) })).sort((a, b) => compareStr(a.id, b.id));
  const ordered = [...realGroups, ...virtList].sort((a, b) => Number(a.virtual) - Number(b.virtual) || compareStr(String(a.rank), String(b.rank)) || compareStr(a.id, b.id));
  return { groups: ordered, virtualGroups: virtList, brokenCycles, orphans };
}

// ---------- 365-Day Tombstones & Long-Offline Reconciliation ----------

function protectedAncestors(entriesObj) {
  const byId = new Map();
  for (const [k, e] of Object.entries(entriesObj)) if (isPersonalEntityKey(k) && (e?.kind === 'group' || e?.kind === 'folder')) byId.set(e.id, e);
  const keep = new Set();
  for (const [k, e] of Object.entries(entriesObj)) {
    if (!isPersonalEntityKey(k) || !e || isDeleted(e) || (e.kind !== 'folder' && e.kind !== 'dial')) continue;
    const seen = new Set();
    for (let pid = e.parent?.v; pid && !seen.has(pid);) {
      seen.add(pid);
      const anc = byId.get(pid);
      if (!anc) break;
      keep.add(entityKey(anc.kind, anc.id));
      pid = anc.kind === 'folder' ? anc.parent?.v : '';
    }
  }
  return keep;
}

export function pruneExpiredTombstones(entities, now) {
  const copy = {};
  for (const [k, v] of mapEntries(entities)) if (isPersonalEntityKey(k) && v) copy[k] = clone(v);
  const protectedKeys = protectedAncestors(copy);
  const prunedKeys = [];
  for (const [k, e] of Object.entries(copy)) {
    if (!isDeleted(e) || protectedKeys.has(k)) continue;
    const delAt = normalizeHlc(e.deleted.t).p;
    if (delAt <= now && now - delAt > TOMBSTONE_TTL_MS) { delete copy[k]; prunedKeys.push(k); }
  }
  return { entities: toContainer(entities, copy), prunedKeys };
}

const maxEntityTime = (entity) => {
  const hlcs = [];
  collectHlcs(entity, hlcs);
  return hlcs.reduce((max, h) => (h.p > max ? h.p : max), 0);
};

export function reconcileLongOffline(localEntities, remoteEntities, lastFullSyncAt, now) {
  if (!Number.isFinite(lastFullSyncAt) || lastFullSyncAt <= 0 || now - lastFullSyncAt <= TOMBSTONE_TTL_MS) {
    return { entities: joinEntitiesMap(localEntities, remoteEntities), removedKeys: [], keptLocalKeys: [], longOffline: false };
  }
  const localObj = Object.fromEntries([...mapEntries(localEntities)].filter(([k, v]) => isPersonalEntityKey(k) && v));
  const remoteObj = Object.fromEntries([...mapEntries(remoteEntities)].filter(([k, v]) => isPersonalEntityKey(k) && v));
  const out = {};
  const removedKeys = [];
  const keptLocalKeys = [];
  for (const k of new Set([...Object.keys(localObj), ...Object.keys(remoteObj)])) {
    const [l, r] = [localObj[k], remoteObj[k]];
    if (l && r) out[k] = joinEntity(l, r);
    else if (r) out[k] = clone(r);
    else if (maxEntityTime(l) <= lastFullSyncAt) removedKeys.push(k);
    else { out[k] = clone(l); keptLocalKeys.push(k); }
  }
  return { entities: toContainer(localEntities, out), removedKeys, keptLocalKeys, longOffline: true };
}

// ---------- Three-Way Legacy Migration (Genesis Stamp) ----------

function indexLegacyTree(groups) {
  const [groupsMap, foldersMap, dialsMap] = [new Map(), new Map(), new Map()];
  const walk = (items, parent) => (items || []).forEach((it, i) => {
    const rank = rankForIndex(i);
    if (Array.isArray(it.dials)) { foldersMap.set(it.id, { id: it.id, parent, name: it.name || '', rank }); walk(it.dials, it.id); }
    else dialsMap.set(it.id, { id: it.id, parent, url: it.url || '', title: it.title || '', rank, image: it.image || '', icon: it.icon || '', color: it.color || '', bg: it.bg || '', shape: it.shape || null });
  });
  (groups || []).filter((g) => g && !g.team).forEach((g, i) => { groupsMap.set(g.id, { id: g.id, name: g.name || '', rank: rankForIndex(i) }); walk(g.dials, g.id); });
  return { groupsMap, foldersMap, dialsMap };
}

export function migrateLegacyToEntities(localLegacy, baselineLegacy, now, actor, opts = {}) {
  const effectiveBase = baselineLegacy ?? opts.baseline ?? null;
  const hasBase = Boolean(effectiveBase && isObj(effectiveBase));
  const genesis = opts.genesisStamp ? normalizeHlc(opts.genesisStamp) : GENESIS_HLC;
  const localTree = indexLegacyTree(localLegacy?.groups);
  const baseTree = hasBase ? indexLegacyTree(effectiveBase.groups) : null;
  const fresh = () => nextStamp(GENESIS_HLC, now, actor, 0);
  const stampFor = (lv, bv, had) => (!hasBase ? genesis : !had ? fresh() : canon(lv) === canon(bv) ? genesis : fresh());
  const cidOf = (url) => (!url || typeof url !== 'string' ? '' : typeof opts.cidOf === 'function' ? opts.cidOf(url) || '' : opts.cids instanceof Map ? opts.cids.get(url) || '' : opts.cids?.[url] || '');
  const thumbOf = (d) => {
    if (!d.image) return null;
    const cid = cidOf(d.image);
    return { cid, ...(!cid && !d.image.startsWith('data:') && { url: d.image }), source: classifyLegacyThumb(d.image, d.shape), fit: readFitMarker(d.image) };
  };
  const iconOf = (d) => {
    if (!d.icon) return null;
    const cid = cidOf(d.icon);
    return { cid, ...(!cid && !d.icon.startsWith('data:') && { url: d.icon }), urlKey: d.url };
  };
  const out = {};

  const migrateRecords = (kind, localMap, baseMap, project, extra = () => ({})) => {
    for (const [id, item] of localMap) {
      const b = baseMap?.get(id);
      const pv = project(item);
      const bv = b ? project(b) : null;
      const ent = { kind, id, ...extra(item, b, false), deleted: makeReg(false, b ? genesis : hasBase ? fresh() : genesis) };
      for (const [f, v] of Object.entries(pv)) ent[f] = makeReg(v, stampFor(v, bv?.[f], Boolean(b)));
      out[entityKey(kind, id)] = ent;
    }
    if (baseMap) for (const id of baseMap.keys()) if (!localMap.has(id)) {
      out[entityKey(kind, id)] = { kind, id, ...extra(null, baseMap.get(id), true), deleted: makeReg(true, fresh()) };
    }
  };

  migrateRecords('group', localTree.groupsMap, baseTree?.groupsMap, (g) => ({ name: g.name, rank: g.rank }));
  migrateRecords('folder', localTree.foldersMap, baseTree?.foldersMap, (f) => ({ parent: f.parent, name: f.name, rank: f.rank }));
  migrateRecords('dial', localTree.dialsMap, baseTree?.dialsMap, (d) => ({
    parent: d.parent, url: d.url, title: d.title, rank: d.rank, thumb: thumbOf(d), siteIcon: iconOf(d), color: d.color, bg: d.bg,
  }));
  migrateRecords('todo', new Map((localLegacy?.todos || []).map((x) => [x.id, x])), hasBase ? new Map((effectiveBase.todos || []).map((x) => [x.id, x])) : null, (x) => ({
    text: x.text || '', done: Boolean(x.done), due: x.due || '', repeat: x.repeat || '', pos: Number.isFinite(x.pos) ? x.pos : 0,
  }));
  migrateRecords('stack', new Map((localLegacy?.stacks || []).map((s) => [s.id, s])), hasBase ? new Map((effectiveBase.stacks || []).map((s) => [s.id, s])) : null,
    (s) => ({
      name: s.name || '', at: s.at || 0, pinned: Boolean(s.pinned), note: s.note ?? '', tabs: s.tabs || [],
      ...(s.lastActiveAt !== undefined && { lastActiveAt: s.lastActiveAt }),
      ...(s.archivedAt !== undefined && { archivedAt: s.archivedAt }),
      ...(s.brief !== undefined && { brief: s.brief }),
    }),
    (s, b, isDel) => {
      if (isDel) return { todos: {} };
      const lTd = new Map((s.todos || []).map((td) => [td.id, td]));
      const bTd = new Map((b?.todos || []).map((td) => [td.id, td]));
      const todos = {};
      for (const [tid, td] of lTd) {
        const bt = bTd.get(tid);
        todos[tid] = {
          text: makeReg(td.text || '', stampFor(td.text || '', bt?.text || '', Boolean(bt))),
          done: makeReg(Boolean(td.done), stampFor(Boolean(td.done), Boolean(bt?.done), Boolean(bt))),
          deleted: makeReg(false, bt ? genesis : hasBase ? fresh() : genesis),
        };
      }
      if (hasBase) for (const tid of bTd.keys()) if (!lTd.has(tid)) todos[tid] = { deleted: makeReg(true, fresh()) };
      return { todos };
    });

  const localNotes = new Map((localLegacy?.notes || []).map((n) => [n.id, n]));
  const baseNotes = hasBase ? new Map((effectiveBase.notes || []).map((n) => [n.id, n])) : null;
  for (const [id, n] of localNotes) {
    const b = baseNotes?.get(id);
    const mediaCids = normMediaCids(n.mediaCids);
    const unchanged = !hasBase || (b && (b.rev === n.rev || (b.html === n.html && (b.bodyCid || '') === (n.bodyCid || '') && canon(normMediaCids(b.mediaCids)) === canon(mediaCids))));
    const entry = { bodyCid: n.bodyCid || '', inlineHtml: n.html || '', hlc: unchanged ? genesis : fresh(), ...(mediaCids.length && { mediaCids }) };
    const seen = unchanged ? { '': genesis } : (b ? { '': genesis, [actor]: entry.hlc } : { [actor]: entry.hlc });
    out[entityKey('note', id)] = { kind: 'note', id, active: { [unchanged ? '' : actor]: entry }, seen, deleted: makeReg(false, unchanged ? genesis : fresh()) };
  }
  if (baseNotes) for (const id of baseNotes.keys()) if (!localNotes.has(id)) {
    out[entityKey('note', id)] = { kind: 'note', id, active: {}, seen: { '': genesis }, deleted: makeReg(true, fresh()) };
  }

  const readSettings = (leg) => (isObj(leg?.settings) ? leg.settings : (isObj(leg?.look) ? Object.fromEntries(Object.entries(leg.look).filter(([k]) => k !== 'setAt')) : {}));
  const lSet = readSettings(localLegacy);
  const bSet = hasBase ? readSettings(effectiveBase) : {};
  if (typeof lSet.note === 'string' && lSet.note.trim() && !localNotes.has('legacy-note')) {
    const html = lSet.note.split('\n').map((line) => `<p>${line.replace(/&/g, '&amp;').replace(/</g, '&#60;').replace(/>/g, '&#62;')}</p>`).join('');
    out[entityKey('note', 'legacy-note')] = {
      kind: 'note', id: 'legacy-note',
      active: { '': { bodyCid: '', inlineHtml: html, hlc: genesis } },
      seen: { '': genesis },
      deleted: makeReg(false, genesis),
    };
  }
  for (const [key, val] of Object.entries(lSet)) {
    if (key === 'note' || SET_KEY_SET.has(key) || (key === 'background' && typeof val === 'string' && val.startsWith('data:'))) continue;
    out[entityKey('setting', key)] = { kind: 'setting', id: key, value: makeReg(val, stampFor(val, bSet[key], hasBase && Object.hasOwn(bSet, key))) };
  }
  for (const setKey of SET_SETTING_KEYS) {
    const ordered = setKey === 'widgets' || setKey === 'pinnedNotes';
    const toMap = (arr) => new Map((Array.isArray(arr) ? arr : []).map((x, idx) => {
      const itemId = isObj(x) ? String(x.id) : String(x);
      return [itemId, { val: isObj(x) ? x : true, pos: isObj(x) && Number.isFinite(x.pos) ? x.pos : idx }];
    }));
    const [lItems, bItems] = [toMap(lSet[setKey]), hasBase ? toMap(bSet[setKey]) : null];
    for (const [itemId, rec] of lItems) {
      const had = Boolean(bItems?.has(itemId));
      const bRec = had ? bItems.get(itemId) : undefined;
      out[entityKey('setting_item', setKey, itemId)] = {
        kind: 'setting_item', id: `${setKey}:${itemId}`, setKey, itemId,
        value: makeReg(rec.val, stampFor(rec.val, bRec?.val, had)),
        ...(ordered && { pos: makeReg(rec.pos, stampFor(rec.pos, bRec?.pos, had)) }),
        deleted: makeReg(false, had ? genesis : hasBase ? fresh() : genesis),
      };
    }
    if (bItems) for (const itemId of bItems.keys()) if (!lItems.has(itemId)) {
      out[entityKey('setting_item', setKey, itemId)] = { kind: 'setting_item', id: `${setKey}:${itemId}`, setKey, itemId, deleted: makeReg(true, fresh()) };
    }
  }
  return out;
}

export function mergeRemoteLegacyWithBaseline(localEntities, remoteLegacy, baselineLegacy, now, actor = 'v1-remote', opts = {}) {
  const remoteEntities = migrateLegacyToEntities(remoteLegacy, baselineLegacy, now, actor || 'v1-remote', { ...opts, role: 'remote' });
  return joinEntitiesMap(localEntities, remoteEntities);
}

// ---------- Browser Sync Field-Subset Codec ----------

const SUBSET_FIELDS = {
  group: ['name', 'rank', 'deleted'],
  folder: ['parent', 'name', 'rank', 'deleted'],
  dial: ['parent', 'url', 'title', 'rank', 'color', 'bg', 'deleted'],
  todo: ['text', 'done', 'due', 'repeat', 'pos', 'deleted'],
  setting: ['value'],
  setting_item: ['value', 'pos', 'deleted'],
};

export function encodeBrowserSubset(entities) {
  const out = {};
  for (const [k, e] of mapEntries(entities)) {
    if (!isPersonalEntityKey(k) || !e || e.kind === 'stack') continue;
    if (e.kind === 'note') {
      const active = {};
      const omitted = new Set();
      for (const [a, entry] of Object.entries(e.active || {})) {
        if (entry?.inlineHtml) active[a] = { inlineHtml: entry.inlineHtml, hlc: normalizeHlc(entry.hlc) };
        else omitted.add(a);
      }
      // Omitted bodyCid-only branches mean "unknown" to Browser Sync, never deleted.
      const seen = Object.fromEntries(Object.entries(e.seen || {}).filter(([a]) => !omitted.has(a)).map(([a, h]) => [a, normalizeHlc(h)]));
      out[k] = { kind: 'note', id: e.id, active, seen, ...(e.deleted && { deleted: cloneReg(e.deleted) }) };
      continue;
    }
    const fields = SUBSET_FIELDS[e.kind];
    if (!fields) continue;
    const sub = { kind: e.kind, id: e.id, ...(e.kind === 'setting_item' && { setKey: e.setKey, itemId: e.itemId }) };
    for (const f of fields) if (Object.hasOwn(e, f) && e[f] !== undefined) sub[f] = cloneReg(e[f]);
    out[k] = sub;
  }
  return out;
}

export function mergeBrowserSubset(localEntities, subset) {
  const out = {};
  for (const [k, v] of mapEntries(localEntities)) if (isPersonalEntityKey(k) && v) out[k] = clone(v);
  for (const [k, sub] of mapEntries(subset)) {
    if (!isPersonalEntityKey(k) || !isObj(sub)) continue;
    const cur = out[k];
    if (!cur) { out[k] = clone(sub); continue; }
    if (cur.kind === 'note' || sub.kind === 'note') {
      const merged = joinNote(cur, { ...sub, active: isObj(sub.active) ? sub.active : {}, seen: isObj(sub.seen) ? sub.seen : {} });
      for (const [actor, entry] of Object.entries(merged.active)) {
        const prev = cur.active?.[actor];
        if (!entry.bodyCid && prev?.bodyCid && compareHlc(prev.hlc, entry.hlc) === 0) entry.bodyCid = prev.bodyCid;
        if (!entry.mediaCids?.length && prev?.mediaCids?.length && compareHlc(prev.hlc, entry.hlc) === 0) entry.mediaCids = [...prev.mediaCids];
      }
      out[k] = merged;
      continue;
    }
    const next = clone(cur);
    for (const [field, val] of Object.entries(sub)) {
      if (!META_FIELDS.has(field) && val !== undefined) next[field] = Object.hasOwn(cur, field) ? joinReg(cur[field], val) : cloneReg(val);
    }
    out[k] = next;
  }
  return toContainer(localEntities, out);
}

export const isLocalOnlyBackground = (v) => v === 'video' || (isObj(v) && typeof v.cid === 'string') || (typeof v === 'string' && (v.startsWith('data:') || v.startsWith('blob:')));
export const isSyncableEntity = (key, entity) => isPersonalEntityKey(key) && Boolean(entity) && !(key === 'setting:background' && isLocalOnlyBackground(entity.value?.v));
export function collectReferencedCids(entities) {
  const cids = new Set();
  const add = (c) => { if (typeof c === 'string' && c.length > 0) cids.add(c); };
  for (const [k, e] of mapEntries(entities)) {
    if (!isPersonalEntityKey(k) || !e || isDeleted(e)) continue;
    if (e.kind === 'dial' || e.kind === 'folder') { add(e.thumb?.v?.cid); add(e.siteIcon?.v?.cid); add(e.icon?.v?.cid); }
    else if (e.kind === 'note') {
      for (const entry of Object.values(e.active || {})) {
        add(entry?.bodyCid);
        if (Array.isArray(entry?.mediaCids)) for (const mc of entry.mediaCids) add(mc);
        if (typeof entry?.inlineHtml === 'string') for (const m of entry.inlineHtml.matchAll(NOTE_HTML_CID_RE)) add(m[1]);
      }
    } else if (e.kind === 'stack') { add(e.note?.v?.bodyCid); add(e.note?.v?.cid); add(e.brief?.v?.bodyCid); }
    else if (e.kind === 'setting' || e.kind === 'setting_item') { const v = e.value?.v; if (isObj(v)) add(v.cid); else if (typeof v === 'string' && v.startsWith('blob:')) add(v.slice(5)); }
  }
  return cids;
}
