// Shared by imports, sync, "add most visited sites", Sort and Jump. No imports, so store.js, sync.js and import.js can all use it.

// Two addresses are the same dial when they differ only in ways the browser ignores: "https://A.com" = "https://a.com/".
export const urlKey = (url) => { try { return new URL(url).href; } catch { return url; } };
export const sameUrl = (a, b) => urlKey(a) === urlKey(b);

export function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; }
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
    d.image ||= byId.get(d.id) || byUrl.get(d.url) || '';
    if (!d.icon && icons.has(d.url)) d.icon = icons.get(d.url);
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
  if (!to.image && from?.image) to.image = from.image;
  if (!to.icon && from?.icon) to.icon = from.icon;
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

// Whether this item changed places among the brothers and sisters that are in both lists. Insertions and deletions
// around it don't count; swapping it with another one does.
function reordered(base, side, baseIndex, sideIndex) {
  const before = siblingsOf(baseIndex, base);
  const after = siblingsOf(sideIndex, side);
  const both = before.filter((id) => after.includes(id));
  if (both.length < 2) return false;
  const pos = (list) => new Map(list.map((id, i) => [id, i]));
  const [b, s] = [pos(before), pos(after)];
  return both.some((other) => other !== base.id && (b.get(base.id) < b.get(other)) !== (s.get(side.id) < s.get(other)));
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

// Merge the order of one list of children. When nobody reordered what was already there, this computer's order stays
// and what only the other side has goes after it, as the union merge has always ordered it. If one side reordered,
// that side's order is taken; if both did, this computer wins.
function mergeOrder(baseIds, mineIds, theirsIds, finalIds) {
  const wanted = new Set(finalIds);
  const project = (ids) => (ids || []).filter((id) => wanted.has(id));
  const [mine, theirs] = [project(mineIds), project(theirsIds)];
  if (!finalIds.length) return [];
  const relative = (a, b) => {
    const common = (a || []).filter((id) => (b || []).includes(id));
    return JSON.stringify((a || []).filter((id) => common.includes(id))) !== JSON.stringify((b || []).filter((id) => common.includes(id)));
  };
  const mineMoved = relative(baseIds, mineIds);
  const theirsMoved = relative(baseIds, theirsIds);
  const [first, second] = mineMoved !== theirsMoved ? (mineMoved ? [mine, theirs] : [theirs, mine]) : [mine, theirs];
  const out = first.filter((id, i) => first.indexOf(id) === i);
  for (const id of second) if (!out.includes(id)) out.push(id);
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
// the shape of the inputs is the groups' local shape, not the string lists sync stores.
export function mergeGroupLists(baseGroups, mineGroups, theirsGroups) {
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
  out.forEach((g) => dedupeGroup(g, mineIds));
  return out;
}
