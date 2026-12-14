// Task cards (stacks.js, `tabdialStacks`) follow the user between computers like the notes do: with a sync code through
// nexuscortex.dev (sync.js), through the user's own WebDAV server (webdav.js). Both merge with mergeStacks below, so
// the two ways can never disagree about what a card is. Pure helpers, unit-tested in Node.
//
// With a sync code the encrypted list holds only an index of the cards, [id, lastActive, ref]: each card, as stacks.js
// writes it (sanitizeStack), is kept by the site on its own, encrypted, under an id worked out from it and the key
// (forSiteStacks, as notes.js forSite does). A card whose body this browser hasn't fetched yet is only named, in
// `syncStacksPending` ({ id, at, body }), and goes on being named in the index until it is here.
import { urlKey } from './merge.js';
import { isId } from './notes.js';
import { MAX_STACKS, MAX_STACK_TABS, lastActiveOf, sanitizeStack, sanitizeStacks } from './stacks.js';

const MAX_NOTE = 4000;
const MAX_TODOS = 30;

// Chrome storage hands object keys back in another order, so cards are compared by their keys, not as written.
const canon = (v) => (Array.isArray(v) ? v.map(canon)
  : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
export const stackCanon = (stack) => JSON.stringify(canon(stack));
export const sameStack = (a, b) => stackCanon(a) === stackCanon(b);
const byId = (list) => new Map(list.map((s) => [s.id, s]));
const sortedById = (list) => [...list].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
// Two lists of cards hold the same cards, whatever order they are in.
export const sameStackList = (a, b) => stackCanon(sortedById(a || [])) === stackCanon(sortedById(b || []));

// The side a card was last active on; a tie goes the same way on every computer.
const fresher = (a, b) => {
  const d = lastActiveOf(a) - lastActiveOf(b);
  return d > 0 || (d === 0 && stackCanon(a) >= stackCanon(b)) ? a : b;
};

// One field of a card changed on both sides: a side that didn't change it (against `base`) takes the other's, else the
// side active last (`win`) is kept.
const settle = (get, m, t, b, win) => {
  const [x, y] = [get(m), get(t)];
  if (stackCanon(x) === stackCanon(y)) return x;
  if (b) {
    const was = stackCanon(get(b));
    if (was === stackCanon(x)) return y;
    if (was === stackCanon(y)) return x;
  }
  return get(win);
};

// The cards' pages, once each by address, the side active last first. A page that was in `base` and is gone from one
// side was closed there: it doesn't come back from the other.
function mergeTabs(m, t, b, win) {
  const [first, second] = win === m ? [m.tabs, t.tabs] : [t.tabs, m.tabs];
  const [inFirst, inSecond] = [new Set(first.map((x) => urlKey(x.url))), new Set(second.map((x) => urlKey(x.url)))];
  const was = b && new Set(b.tabs.map((x) => urlKey(x.url)));
  const seen = new Set();
  const out = [];
  for (const tab of [...first, ...second]) {
    const key = urlKey(tab.url);
    if (seen.has(key)) continue;
    seen.add(key);
    if (was?.has(key) && !(inFirst.has(key) && inSecond.has(key))) continue;
    out.push(tab);
  }
  return (out.length ? out : first).slice(0, MAX_STACK_TABS);
}

function mergeTodos(m, t, b, win) {
  const [x, y, z] = [byId(m.todos), byId(t.todos), b && byId(b.todos)];
  const [first, second] = win === m ? [m.todos, t.todos] : [t.todos, m.todos];
  const out = [];
  for (const id of new Set([...first, ...second].map((todo) => todo.id))) {
    const [mine, theirs, was] = [x.get(id), y.get(id), z?.get(id)];
    if (mine && theirs) {
      if (was && sameStack(was, mine)) out.push(theirs);
      else if (was && sameStack(was, theirs)) out.push(mine);
      else out.push(win === m ? mine : theirs);
    } else if (!was || !sameStack(was, mine || theirs)) out.push(mine || theirs); // else the other side deleted it
  }
  return out.slice(0, MAX_TODOS);
}

// Both sides wrote a note: the one written last stays first, and what the other wrote that it doesn't hold goes under it.
function mergeNote(m, t, b, win) {
  const [x, y] = [m.note, t.note];
  if (x === y) return x;
  if (b?.note === x) return y;
  if (b?.note === y) return x;
  const [keep, other] = win === m ? [x, y] : [y, x];
  if (!keep.trim()) return other;
  if (!other.trim() || keep.includes(other)) return keep;
  return `${keep}\n---\n${other}`.slice(0, MAX_NOTE);
}

function mergeBrief(m, t, b, win) {
  const [x, y] = [m.brief, t.brief];
  if (sameStack(x, y)) return x;
  if (b && sameStack(b.brief, x)) return y;
  if (b && sameStack(b.brief, y)) return x;
  const [at, bt] = [x?.at ?? -Infinity, y?.at ?? -Infinity];
  return at === bt ? win.brief : at > bt ? x : y;
}

// A card both sides changed, field by field. `b` is the card as the two last met (null: never).
function mergeBoth(m, t, b) {
  const win = fresher(m, t);
  const pinned = settle((s) => s.pinned, m, t, b, win);
  const out = {
    id: m.id,
    name: settle((s) => s.name, m, t, b, win),
    at: Math.min(m.at, t.at),
    lastActiveAt: Math.max(lastActiveOf(m), lastActiveOf(t)),
    archivedAt: pinned ? null : settle((s) => s.archivedAt ?? null, m, t, b, win),
    tabs: mergeTabs(m, t, b, win),
    note: mergeNote(m, t, b, win),
    todos: mergeTodos(m, t, b, win),
    brief: mergeBrief(m, t, b, win),
    pinned,
  };
  return sanitizeStack(out) || win;
}

// Three-way merge of two lists of cards against the list as the two sides last met (`base`; null/undefined: never, then
// nothing is taken for deleted). A card added on one side stays; one deleted on one side goes unless the other side
// changed it; one changed on one side takes that; one changed on both is merged field by field. Always valid cards,
// at most MAX_STACKS (stacks.js sanitizeStacks keeps the ones that matter most).
export function mergeStacks(mine, theirs, base) {
  const [m, t] = [byId(sanitizeStacks(mine)), byId(sanitizeStacks(theirs))];
  const b = base == null ? null : byId(sanitizeStacks(base));
  const out = [];
  for (const id of new Set([...m.keys(), ...t.keys()])) {
    const [x, y, z] = [m.get(id), t.get(id), b?.get(id)];
    if (x && y) {
      if (sameStack(x, y)) out.push(x);
      else if (!z) out.push(mergeBoth(x, y, null));
      else if (sameStack(z, x)) out.push(y);
      else if (sameStack(z, y)) out.push(x);
      else out.push(mergeBoth(x, y, z));
    } else if (!z || !sameStack(z, x || y)) out.push(x || y);
  }
  return sanitizeStacks(out);
}

// The same, for cards the other side only names (their body isn't here yet): `held` ids are left out of the merge, so
// neither a deletion nor a change is made to them from what isn't known, and this computer's copies stay as they are.
export function mergeHeld(mine, theirs, base, held) {
  const free = (list) => list && list.filter((s) => !held.has(s.id));
  return sanitizeStacks([...mergeStacks(free(mine), theirs, free(base)), ...mine.filter((s) => held.has(s.id))]);
}

// ---------- the sync code's index ----------
// The cards as the site keeps them: [id, last active, ref], ref being the id of the card's body, which the site keeps
// encrypted on its own (bodyId: body → id, or '' when too long, then the body stays in the index as its JSON). Cards
// that are only named by the site and not here yet (`pending`: a Map or list of { id, at, body }) are named as they
// were, so a write never takes them away. Sorted by id, so the same cards are the same index.
export async function forSiteStacks(stacks, pending, bodyId) {
  const bodies = new Map();
  const local = sanitizeStacks(stacks);
  const index = await Promise.all(local.map(async (stack) => {
    const json = JSON.stringify(stack);
    const ref = await bodyId(json);
    if (ref) bodies.set(ref, json);
    return [stack.id, lastActiveOf(stack), ref || json];
  }));
  const here = new Set(local.map((s) => s.id));
  for (const p of pending instanceof Map ? pending.values() : pending || []) {
    if (typeof p?.id === 'string' && Number.isFinite(p.at) && isId(p.body) && !here.has(p.id)) {
      here.add(p.id);
      index.push([p.id, p.at, p.body]);
    }
  }
  return { index: index.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)), bodies };
}

// An index as Tabdial writes it, or null: whoever can write to the user's list could put anything there.
export function readSyncedStacks(value) {
  const ok = Array.isArray(value) && value.length <= MAX_STACKS && value.every((r) => Array.isArray(r) && r.length === 3
    && typeof r[0] === 'string' && r[0].length > 0 && r[0].length <= 64 && Number.isFinite(r[1]) && typeof r[2] === 'string' && r[2])
    && new Set(value.map((r) => r[0])).size === value.length;
  return ok ? value : null;
}

// The ids of the bodies an index names on the site.
export const namedByStacks = (index) => (index || []).map(([, , ref]) => ref).filter(isId);

// The cards an index names, as far as they are here: `have` is id → body. { resolved: the cards, as stacks.js keeps
// them; pending: [{ id, at, body }] the bodies not here yet }. A body that isn't the card its index entry says is left out.
export function resolveSyncedStacks(index, have) {
  const resolved = [];
  const pending = [];
  for (const [id, at, ref] of index) {
    const json = isId(ref) ? have.get(ref) : ref;
    if (typeof json !== 'string') {
      pending.push({ id, at, body: ref });
      continue;
    }
    let stack = null;
    try { stack = sanitizeStack(JSON.parse(json)); } catch {}
    if (stack?.id === id) resolved.push(stack);
  }
  return { resolved, pending };
}
