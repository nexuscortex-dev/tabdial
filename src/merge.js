// Shared by imports, sync, "add most visited sites", Sort and Jump. No imports, so store.js, sync.js and import.js can all use it.

// Two addresses are the same dial when they differ only in ways the browser ignores: "https://A.com" = "https://a.com/".
export const urlKey = (url) => { try { return new URL(url).href; } catch { return url; } };
export const sameUrl = (a, b) => urlKey(a) === urlKey(b);

export function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; }
}

// One holder of `name` at a time, across every page of the extension and its background. A page that hangs while holding
// it must not stop the others for good: when it hasn't come free in LOCK_WAIT, `missed` runs instead, without it.
export const LOCK_WAIT = 10_000;
export async function locked(name, work, missed = work) {
  if (!globalThis.navigator?.locks) return work();
  const give = new AbortController();
  const timer = setTimeout(() => give.abort(), LOCK_WAIT);
  const run = () => { clearTimeout(timer); return work(); };
  try {
    // Firefox gives private windows locks of their own: there the background takes the shared one for the page.
    return await (globalThis.chrome?.extension?.inIncognitoContext ? heldByBackground(name, give, run)
      : navigator.locks.request(name, { signal: give.signal }, run));
  } catch (err) {
    if (!give.signal.aborted) throw err;
    return missed();
  } finally {
    clearTimeout(timer);
  }
}

// Read again when a read held up past LOCK_WAIT: another page may have given up on the lock and written meanwhile.
// Stop after three reads so a persistently slow read cannot loop forever.
export async function readAgain(read) {
  for (let i = 0; ; i++) {
    const since = Date.now();
    const got = await read();
    if (Date.now() - since <= LOCK_WAIT || i === 2) return got;
  }
}

// `work` while the background holds `name` for this page: from its word that it does until the port closes, as it also
// does when the page is closed. A background that can't be reached counts as a wait given up.
function heldByBackground(name, give, work) {
  const port = chrome.runtime.connect({ name: `lock:${name}` });
  return new Promise((resolve, reject) => {
    let got = false;
    give.signal.addEventListener('abort', () => { port.disconnect(); reject(give.signal.reason); });
    port.onDisconnect.addListener(() => { if (!got) give.abort(); });
    port.onMessage.addListener(() => { got = true; resolve(Promise.resolve().then(work).finally(() => port.disconnect())); });
  });
}

// The background's end of that port (background.js).
export function holdLockFor(port) {
  if (!port.name.startsWith('lock:')) return;
  let open = true;
  const closed = new Promise((resolve) => port.onDisconnect.addListener(() => { open = false; resolve(); }));
  navigator.locks.request(port.name.slice(5), () => { if (open) port.postMessage('held'); return closed; });
}

// The address to store, or '' if it isn't one. With a scheme, it's taken as typed; without one, it gets https:// and
// must name a real-looking host (a dot, localhost or a port), so a stray word or a typo like "githubcom" is refused.
export function normalizeUrl(raw) {
  const s = String(raw || '').trim();
  if (!s || /^(javascript|data|vbscript):/i.test(s)) return ''; // a dial must never run code
  const typedScheme = /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(s); // "localhost:3000" is a host and port, not a scheme
  try {
    const url = new URL(typedScheme ? s : `https://${s}`);
    if (!typedScheme && !/[.:]/.test(url.hostname) && url.hostname !== 'localhost' && !url.port) return '';
  } catch {
    return '';
  }
  return typedScheme ? s : `https://${s}`;
}

// A group's `dials` are its dials and its folders, in the order shown; a folder is { id, name, dials } and holds dials
// and folders. `itemsIn` is every dial and folder of a group (or of a folder), however deep; `dialsOf` its dials.
export const itemsIn = (group) => group.dials.flatMap((d) => [d, ...(d.dials ? itemsIn(d) : [])]);
export const dialsOf = (group) => itemsIn(group).filter((d) => !d.dials);

// Of dials and folders, the dials `keep` says yes to; a folder left with none is left out.
export const pick = (items, keep) => items.flatMap((d) => {
  if (!d.dials) return keep(d) ? [d] : [];
  const dials = pick(d.dials, keep);
  return dials.length ? [{ ...d, dials }] : [];
});

// Add dials to a group, skipping addresses the group already has (the same site may sit in two groups on purpose).
// A folder's contents go into the folder the list has with that id, else that name, else the folder comes along, and
// so on down; two folders can have the same name, so each of the list's takes in one. Dials come in finished: final
// id, normalized url. Returns how many were added.
export function addMissing(group, items) {
  const seen = new Set(dialsOf(group).map((d) => urlKey(d.url)));
  const fresh = (d) => {
    if (!d.url || seen.has(urlKey(d.url))) return false;
    seen.add(urlKey(d.url));
    return true;
  };
  let added = 0;
  const into = (list, items) => {
    const had = list.filter((d) => d.dials);
    for (const item of items) {
      if (!item.dials) {
        if (fresh(item)) { list.push(item); added++; }
        continue;
      }
      let i = had.findIndex((f) => f.id === item.id);
      if (i < 0) i = had.findIndex((f) => f.name.toLowerCase() === item.name.toLowerCase());
      if (i >= 0) { into(had.splice(i, 1)[0].dials, item.dials); continue; }
      const folder = { ...item, dials: [] };
      into(folder.dials, item.dials);
      if (folder.dials.length) list.push(folder);
    }
  };
  into(group.dials, items);
  return added;
}

// Give dials without a thumbnail the one a dial in `from` has, matched by id, then by address; and dials without an
// icon the one kept there for their address (an icon is its site's, whatever dial shows it).
export function fillImages(groups, from) {
  const dials = from.flatMap(dialsOf);
  const byId = new Map(dials.filter((d) => d.image).map((d) => [d.id, d.image]));
  const byUrl = new Map(dials.filter((d) => d.image).map((d) => [d.url, d.image]));
  const icons = new Map(dials.filter((d) => d.icon).map((d) => [d.url, d.icon]));
  for (const d of groups.flatMap(dialsOf)) {
    if (!d.image) {
      const img = byId.get(d.id) || byUrl.get(d.url) || '';
      if (img) { d.image = img; delete d.pic; }
      else d.image = '';
    }
    if (!d.icon && icons.has(d.url)) { d.icon = icons.get(d.url); delete d.ico; }
  }
}

// Team groups (team.js) aren't the user's own: they stay out of Chrome sync, daily copies, backups and imports.
export const ownGroups = (groups) => groups.filter((g) => !g.team);

// The user's own groups replaced by `own` (from sync or a daily copy), with the team groups kept where they were.
export function withTeamGroups(groups, own) {
  const out = [...own];
  groups.forEach((g, i) => { if (g.team) out.splice(i, 0, g); });
  return out;
}

export const countDials = (state) => state?.groups.reduce((n, g) => n + dialsOf(g).length, 0) || 0;

// ---------- three-way merging ----------
// A list written down when two computers last met (`base`) tells a later merge what each of them changed since. Without
// it the only safe answer is the union below; with it, a deletion on one side is not undone by the other side's copy.
const cloneItems = (items) => (items || []).map((d) => (Array.isArray(d.dials) ? { ...d, dials: cloneItems(d.dials) } : { ...d }));
const cloneGroups = (groups) => (groups || []).map((g) => ({ ...g, dials: cloneItems(g.dials) }));
const copyMedia = (to, from) => {
  if (!to.image && from?.image) { to.image = from.image; delete to.pic; }
  if (!to.icon && from?.icon) { to.icon = from.icon; delete to.ico; }
  if (!to.image && !to.pic && from?.pic) to.pic = from.pic; // a picture's name only while the picture itself is missing
  if (!to.icon && !to.ico && from?.ico) to.ico = from.ico;
};

// Give a dial the pictures and picture references the same dial (id, then address) has in `from`.
function fillMediaFrom(groups, from) {
  const dials = (from || []).flatMap(dialsOf);
  const byId = new Map(dials.map((d) => [d.id, d]));
  const byUrl = new Map(dials.map((d) => [urlKey(d.url), d]));
  for (const d of groups.flatMap(dialsOf)) copyMedia(d, byId.get(d.id) || byUrl.get(urlKey(d.url)));
}

// A folder exists only while it holds a dial (the same rule as select.js prune()).
function pruneFolders(list) {
  for (let i = list.length; i--;) if (list[i].dials && !pruneFolders(list[i].dials).length) list.splice(i, 1);
  return list;
}

// One address once in a group. Of two copies prefer one this computer has (`mine`); either way, a picture or a
// reference one copy lacks is taken from the other.
function dedupeGroup(group, mineIds) {
  const found = new Map();
  const walk = (items) => {
    for (const item of items) {
      if (item.dials) walk(item.dials);
      else {
        const key = urlKey(item.url);
        if (!found.has(key)) found.set(key, []);
        found.get(key).push(item);
      }
    }
  };
  walk(group.dials);
  const drop = new Set();
  for (const copies of found.values()) {
    if (copies.length < 2) continue;
    const score = (d) => (mineIds.has(d.id) ? 1 : 0);
    const keep = copies.reduce((best, d) => (score(d) > score(best) ? d : best), copies[0]);
    for (const d of copies) if (d !== keep) { copyMedia(keep, d); drop.add(d); }
  }
  const filter = (items) => items.flatMap((item) => {
    if (drop.has(item)) return [];
    if (item.dials) item.dials = filter(item.dials);
    return [item];
  });
  group.dials = filter(group.dials);
  pruneFolders(group.dials);
}

// The first meeting of two lists: keep everything, as mergeList always has. Groups that are the same by id or name
// come together; a dial already anywhere here is not added again there.
function unionGroups(mineGroups, theirsGroups) {
  const out = cloneGroups(mineGroups);
  const other = cloneGroups(theirsGroups);
  const here = new Set(out.flatMap((g) => itemsIn(g).map((d) => d.id)));
  for (const group of other) {
    let target = out.find((g) => g.id === group.id || g.name.toLowerCase() === group.name.toLowerCase());
    if (!target) {
      target = { ...group, dials: [] };
      out.push(target);
    }
    addMissing(target, pick(group.dials, (d) => !here.has(d.id)));
  }
  fillMediaFrom(out, other);
  const mineIds = new Set((mineGroups || []).flatMap((g) => itemsIn(g).map((d) => d.id)));
  out.forEach((g) => dedupeGroup(g, mineIds));
  return out;
}

function indexGroups(groups) {
  const entries = new Map();
  const rootIds = (groups || []).map((g) => g.id);
  const walk = (item, parentId, kind) => {
    const childIds = kind === 'dial' ? [] : (item.dials || []).map((d) => d.id);
    entries.set(item.id, {
      id: item.id, kind, item, parentId, childIds,
      content: kind === 'dial' ? `${urlKey(item.url)}
${item.title || ''}` : String(item.name || ''),
    });
    if (kind !== 'dial') for (const child of item.dials || []) walk(child, item.id, Array.isArray(child.dials) ? 'folder' : 'dial');
  };
  for (const group of groups || []) walk(group, null, 'group');
  return { entries, rootIds };
}

const siblingsOf = (index, node) => (node.parentId ? index.entries.get(node.parentId)?.childIds || [] : index.rootIds);

// Which of the brothers and sisters two lists share were moved: those outside the longest run that kept its order.
// Of runs equally long, the one holding the earliest of `before` stays, so every computer picks the same ones.
function movedBetween(before, after) {
  const at = new Map(after.map((id, i) => [id, i]));
  const ids = before.filter((id) => at.has(id));
  const run = ids.map(() => 1); // how long the longest run starting at each is
  for (let i = ids.length - 2; i >= 0; i--) {
    for (let j = i + 1; j < ids.length; j++) if (at.get(ids[j]) > at.get(ids[i])) run[i] = Math.max(run[i], run[j] + 1);
  }
  let need = Math.max(0, ...run);
  let last = -1;
  return new Set(ids.filter((id, i) => {
    if (run[i] !== need || at.get(id) < last) return true;
    need--;
    last = at.get(id);
    return false;
  }));
}

// Whether this item was itself moved among its brothers and sisters. Insertions and deletions around it don't count,
// and neither does another item moved past it.
const movedLists = new WeakMap(); // by one side's list: it is compared with a single base list
function reordered(base, side, baseIndex, sideIndex) {
  const after = siblingsOf(sideIndex, side);
  if (!movedLists.has(after)) movedLists.set(after, movedBetween(siblingsOf(baseIndex, base), after));
  return movedLists.get(after).has(side.id);
}

const modified = (base, side, baseIndex, sideIndex) => base.content !== side.content || base.parentId !== side.parentId
  || reordered(base, side, baseIndex, sideIndex);

// Containers whose subtree holds something this side added or changed. A deletion of the container on the other side
// must not silently throw that work away with it.
function touchedContainers(baseIndex, sideIndex) {
  const touched = new Set();
  for (const id of new Set([...baseIndex.entries.keys(), ...sideIndex.entries.keys()])) {
    const base = baseIndex.entries.get(id);
    const side = sideIndex.entries.get(id);
    if (!side || (base && !modified(base, side, baseIndex, sideIndex))) continue;
    const seen = new Set();
    for (let parent = side.parentId; parent && !seen.has(parent);) {
      seen.add(parent);
      if (baseIndex.entries.has(parent)) touched.add(parent);
      parent = sideIndex.entries.get(parent)?.parentId;
    }
  }
  return touched;
}

// Merge the order of one list of children. If only this computer reordered what was already there, its order is taken;
// else the other side's, which is what is stored already, so two computers merging the same two changes agree.
function mergeOrder(baseIds, mineIds, theirsIds, finalIds) {
  const wanted = new Set(finalIds);
  const project = (ids) => (ids || []).filter((id) => wanted.has(id));
  const [mine, theirs] = [project(mineIds), project(theirsIds)];
  if (!finalIds.length) return [];
  const relative = (a, b) => {
    const common = (a || []).filter((id) => (b || []).includes(id));
    return JSON.stringify((a || []).filter((id) => common.includes(id))) !== JSON.stringify((b || []).filter((id) => common.includes(id)));
  };
  const mineFirst = relative(baseIds, mineIds) && !relative(baseIds, theirsIds);
  const [first, second] = mineFirst ? [mine, theirs] : [theirs, mine];
  const out = first.filter((id, i) => first.indexOf(id) === i);
  // What only the second list has goes before the next one both have, so a new folder or a dragged site stays in place.
  second.forEach((id, i) => {
    if (out.includes(id)) return;
    const next = second.slice(i + 1).find((x) => first.includes(x));
    out.splice(next ? out.indexOf(next) : out.length, 0, id);
  });
  for (const id of finalIds) if (!out.includes(id)) out.push(id);
  return out;
}



// The first, name-based union can make one joined browser write the same group under its own id. Before indexing by
// id, read a group with the base group's name and its dials, but not its id, as that base group.
function adoptBaseGroupIds(groups, baseGroups) {
  const baseIds = new Set((baseGroups || []).map((g) => g.id));
  const names = new Map();
  for (const g of baseGroups || []) {
    const key = g.name.toLowerCase();
    names.set(key, names.has(key) ? null : g);
  }
  const present = new Set((groups || []).map((g) => g.id));
  return (groups || []).map((g) => {
    const base = !baseIds.has(g.id) && names.get(g.name.toLowerCase());
    const own = new Set(itemsIn(g).map((d) => d.id));
    const same = base && itemsIn(base).some((d) => own.has(d.id)); // the name alone can be a coincidence
    return base && same && !present.has(base.id) ? { ...g, id: base.id } : g;
  });
}

// Merge two versions of a personal or team list against the version both started from. Everything is matched by id;
// the shape of the inputs is the groups' local shape, not the string lists sync stores. When `media` is given,
// mergeDialMedia runs before deduplication so a duplicate URL never hides one side's picture change.
export function mergeGroupLists(baseGroups, mineGroups, theirsGroups, media = null) {
  mineGroups ||= [];
  theirsGroups ||= [];
  if (!baseGroups?.length) return unionGroups(mineGroups, theirsGroups);

  mineGroups = adoptBaseGroupIds(mineGroups, baseGroups);
  theirsGroups = adoptBaseGroupIds(theirsGroups, baseGroups);
  const [base, mine, theirs] = [baseGroups, mineGroups, theirsGroups].map(indexGroups);
  const [touchedMine, touchedTheirs] = [touchedContainers(base, mine), touchedContainers(base, theirs)];
  const all = new Set([...base.entries.keys(), ...mine.entries.keys(), ...theirs.entries.keys()]);
  const resolved = new Map();
  const mineIds = new Set(mine.entries.keys());

  const resolutionOf = (id, b, m, t) => {
    const changed = (side, index) => Boolean(b && side && modified(b, side, base, index));
    const [cm, ct] = [changed(m, mine), changed(t, theirs)];
    const content = !b ? (m ? 'mine' : 'theirs') : cm !== ct ? (cm ? 'mine' : 'theirs') : 'mine';
    const parentOf = (side) => side?.parentId ?? null;
    let parent = content === 'mine' ? parentOf(m) : parentOf(t);
    if (b && m && t) {
      const [pm, pt] = [parentOf(m) !== parentOf(b), parentOf(t) !== parentOf(b)];
      if (pm !== pt) parent = pm ? parentOf(m) : parentOf(t);
      else if (pm && parentOf(m) !== parentOf(t)) parent = parentOf(m);
      else parent = parentOf(m);
    } else if (m || t) parent = parentOf(m || t);
    return { id, b, m, t, kind: (m || t || b).kind, content, parent };
  };
  for (const id of all) {
    const [b, m, t] = [base.entries.get(id), mine.entries.get(id), theirs.entries.get(id)];
    if (!m && !t) continue;
    let keep = true;
    if (b && (!m || !t)) {
      const one = m || t;
      const touched = m ? touchedMine : touchedTheirs;
      keep = modified(b, one, base, m ? mine : theirs) || (one.kind !== 'dial' && touched.has(id));
    }
    if (keep) resolved.set(id, resolutionOf(id, b, m, t));
  }
  // A folder or group whose deletion loses the conflict (the other side changed something in it) comes back as that
  // side has it, not hollowed out: the deletion of the container is one act, not a separate deletion of everything in it.
  const revived = new Set([...resolved.values()].filter((x) => x.b && x.kind !== 'dial' && (!x.m || !x.t)).map((x) => x.id));
  for (const id of all) {
    if (resolved.has(id)) continue;
    const [b, m, t] = [base.entries.get(id), mine.entries.get(id), theirs.entries.get(id)];
    if (!b || (!m && !t) || (m && t)) continue;
    const [side, index] = m ? [m, mine] : [t, theirs];
    for (let parent = side.parentId; parent;) {
      if (revived.has(parent)) {
        resolved.set(id, resolutionOf(id, b, m, t));
        break;
      }
      parent = index.entries.get(parent)?.parentId;
    }
  }

  // Groups are the roots. Everything else needs a surviving container above it; if the container preferred for it
  // did not survive, it goes to the nearest surviving ancestor of that container, else to the first surviving group.
  const groups = [...resolved.values()].filter((x) => x.kind === 'group').map((x) => x.id);
  const groupOrder = mergeOrder(base.rootIds, mine.rootIds, theirs.rootIds, groups);
  const firstGroup = groupOrder[0];
  const parentOfFinal = new Map();
  const fallback = (entry, blocked = new Set()) => {
    for (const side of [entry.m, entry.t]) {
      const seen = new Set([entry.id, ...blocked]);
      for (let id = side?.parentId; id && !seen.has(id);) {
        const there = resolved.get(id);
        if (there && there.kind !== 'dial') return id;
        seen.add(id);
        id = (side === entry.m ? mine : theirs).entries.get(id)?.parentId;
      }
    }
    return firstGroup && !blocked.has(firstGroup) ? firstGroup : groups.find((id) => !blocked.has(id));
  };
  for (const entry of resolved.values()) {
    if (entry.kind === 'group') continue;
    let parent = entry.parent;
    if (!resolved.has(parent) || resolved.get(parent).kind === 'dial') parent = fallback(entry);
    parentOfFinal.set(entry.id, parent);
  }
  // Moving two folders into each other on the two sides would make a ring. Break one at a time into the nearest
  // container outside it rather than lose both.
  for (;;) {
    let ring = null;
    for (const id of parentOfFinal.keys()) {
      const seen = new Set();
      let at = id;
      while (at && !seen.has(at)) {
        seen.add(at);
        at = parentOfFinal.get(at);
      }
      if (at) { ring = [...seen]; break; }
    }
    if (!ring) break;
    const blocked = new Set(ring);
    const id = ring[ring.length - 1];
    parentOfFinal.set(id, fallback(resolved.get(id), blocked));
  }

  const children = new Map();
  for (const [id, parent] of parentOfFinal) {
    if (!parent || !resolved.has(parent)) continue;
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent).push(id);
  }
  const orderIn = (id) => mergeOrder(resolved.get(id)?.b?.childIds, resolved.get(id)?.m?.childIds, resolved.get(id)?.t?.childIds, children.get(id) || []);

  const materialize = (id) => {
    const entry = resolved.get(id);
    const chosen = (entry.content === 'mine' ? entry.m : entry.t) || entry.m || entry.t || entry.b;
    const local = entry.m || entry.t || entry.b;
    const out = { ...(local.item || chosen.item) };
    if (entry.kind === 'dial') {
      out.url = chosen.item.url;
      out.title = chosen.item.title;
      out.image = entry.m?.item.image || entry.t?.item.image || '';
      const icon = entry.m?.item.icon || entry.t?.item.icon;
      if (icon) out.icon = icon;
      else delete out.icon;
      // pic and ico are only the names of those pictures while they are fetched. Never let one replace a picture
      // this computer already has; fill them in only while the picture itself is missing.
      for (const [name, picture] of [['pic', out.image], ['ico', icon]]) {
        const value = !picture && (entry.m?.item[name] || entry.t?.item[name]);
        if (value) out[name] = value;
        else delete out[name];
      }
    } else {
      out.name = chosen.item.name;
      out.dials = orderIn(id).map(materialize);
    }
    return out;
  };

  const out = groupOrder.map(materialize);
  if (media) mergeDialMedia(out, baseGroups, mineGroups, theirsGroups, media);
  out.forEach((g) => dedupeGroup(g, mineIds));
  return out;
}

// One value changed against the version both sides started from: the side that changed it wins, and this computer if both did.
export const pickChanged = (base, mine, theirs) => (mine === base ? theirs : mine);

// Returned when a local picture is absent from the hash map built before an await, so it counts as changed here.
export const LOCAL_CHANGED = Symbol('local-changed');

// mergeGroupLists keeps this computer's pictures because browser sync carries none. Sync codes, teams and WebDAV do
// carry them (by picture name for sync codes and teams, or the raw value for WebDAV). Merge image and icon across
// `base`, `mine` and `theirs` matched by id: one side's change (or removal) wins, both changed keeps this computer's,
// and when the two sides disagree on a dial's URL its icon follows the side that owns the merged URL.
export function mergeDialMedia(merged, base, mine, theirs, { named = true, refOf } = {}) {
  const index = (groups) => new Map((groups || []).flatMap(dialsOf).map((d) => [d.id, d]));
  const [b, m, t] = [base, mine, theirs].map(index);
  const valueOf = (dial, key, field, isMine) => (named
    ? (isMine && refOf ? refOf(dial, key, field) : (dial[key] || ''))
    : (dial[field] || ''));

  for (const d of (merged || []).flatMap(dialsOf)) {
    const [bd, md, td] = [b.get(d.id), m.get(d.id), t.get(d.id)];
    if (!md || !td) continue;
    if (named && !bd) continue;
    const diffUrl = urlKey(md.url) !== urlKey(td.url);
    const followTheirs = diffUrl && urlKey(d.url) === urlKey(td.url);

    for (const [name, field] of [['pic', 'image'], ['ico', 'icon']]) {
      const [own, other] = [valueOf(md, name, field, true), valueOf(td, name, field, false)];
      let chosen;
      if (field === 'icon' && diffUrl) chosen = followTheirs ? other : own;
      else if (own === other) chosen = own;
      else if (!bd) chosen = own || other;
      else chosen = pickChanged(valueOf(bd, name, field, false), own, other);

      if (named) {
        const localVal = chosen === own ? (field === 'icon' ? md.icon : md.image) : '';
        if (localVal) {
          d[field] = localVal;
          delete d[name];
        } else {
          if (name === 'pic') d.image = ''; else delete d[field];
          if (chosen && chosen !== LOCAL_CHANGED) d[name] = chosen; else delete d[name];
        }
      } else {
        if (chosen) d[field] = chosen;
        else if (name === 'pic') d.image = '';
        else delete d[field];
        if (d[field]) delete d[name];
      }
    }
  }
  return merged;
}
