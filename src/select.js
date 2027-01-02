// Selection: several dials and folders of one list (a group's, or an open folder's) deleted, moved to another group,
// put in a folder or taken out of one at once. Each of these returns what undo() needs to put things back where they
// were. Nothing here saves; the caller does, after prune().
import { dialsOf, sameUrl } from './merge.js';
import { rankBetween, rebalanceRanks } from './model/crdt.js';

// Where an item sits: its group, the folders down to the list holding it, that list and its place in it.
export function locate(state, id) {
  for (const group of state.groups) {
    const walk = (list, chain) => {
      const index = list.findIndex((d) => d.id === id);
      if (index >= 0) return { group, chain, list, index };
      for (const f of list) if (f.dials) { const at = walk(f.dials, [...chain, f]); if (at) return at; }
      return null;
    };
    const at = walk(group.dials, []);
    if (at) return at;
  }
  return null;
}

// A folder exists only while it holds a dial, and one that held only an emptied folder goes with it.
export function prune(list) {
  for (let i = list.length; i--;) if (list[i].dials && !prune(list[i].dials).length) list.splice(i, 1);
  return list;
}

// Whether a group has the address of a dial, or of any dial in a folder, already.
export const hasAddress = (group, item) => {
  const urls = dialsOf(group).map((d) => d.url);
  return (item.dials ? dialsOf(item) : [item]).some((d) => urls.some((u) => sameUrl(u, d.url)));
};

// The ids in the order they sit in, unknown ones dropped.
const inOrder = (state, ids) => ids.map((id) => locate(state, id)).filter(Boolean).sort((a, b) => a.index - b.index);

// Where each item is now, and a copy of it for a deletion to come back from.
function remember(state, kind, places) {
  return {
    kind,
    places: places.map(({ group, chain, list, index }) => ({
      id: list[index].id,
      group: group.id,
      path: chain.map((f, i) => ({ id: f.id, name: f.name, index: (i ? chain[i - 1].dials : group.dials).indexOf(f) })),
      index,
      after: list.slice(0, index).map((d) => d.id), // what was before it: it goes back after the last still there
      copy: structuredClone(list[index]),
    })),
  };
}

export function remove(state, ids) {
  const places = inOrder(state, ids);
  const record = remember(state, 'delete', places);
  for (const at of [...places].reverse()) at.list.splice(at.index, 1);
  return record;
}

// Clear picture ids that only resolve inside the group the item is leaving.
function clearRefs(item) {
  for (const d of dialsOf({ dials: [item] })) {
    delete d.pic;
    delete d.ico;
  }
}

// One dial or folder dragged (newtab.js): before another, or into a folder, or with a dial into a new one (`folder`,
// its id and name). Nothing is taken out unless it has somewhere to go: a drop on itself, into itself, or with either
// side gone meanwhile changes nothing and returns false.
function lift(state, id, targetId) {
  const from = locate(state, id);
  const to = locate(state, targetId);
  if (!from || !to || id === targetId || to.chain.some((f) => f.id === id)) return null;
  return from.list.splice(from.index, 1)[0];
}
export function placeBefore(state, id, beforeId) {
  const item = lift(state, id, beforeId);
  if (!item) return false;
  const { list, index } = locate(state, beforeId);
  list.splice(index, 0, item);
  return true;
}
export function putInto(state, id, targetId, folder) {
  const item = lift(state, id, targetId);
  if (!item) return false;
  const { list, index } = locate(state, targetId);
  if (list[index].dials) list[index].dials.push(item);
  else list[index] = { ...folder, dials: [list[index], item] };
  return true;
}

// To the end of another group. One whose address that group has already stays where it is: `kept`.
export function moveTo(state, ids, groupId, newGroup = false) {
  const to = state.groups.find((g) => g.id === groupId);
  const places = inOrder(state, ids).filter((at) => to && at.group !== to);
  const kept = places.filter((at) => hasAddress(to, at.list[at.index])).map((at) => at.list[at.index]);
  const going = places.filter((at) => !kept.includes(at.list[at.index]));
  const record = { ...remember(state, 'move', going), ...(newGroup && { newGroup: groupId }) };
  const items = going.map((at) => at.list[at.index]);
  for (const at of [...going].reverse()) {
    const [item] = at.list.splice(at.index, 1);
    if (at.group.team !== to.team) clearRefs(item);
  }
  to?.dials.push(...items);
  return { record, moved: items, kept };
}

// Into a folder of the same group, at its end, or (no `folderId`) into `fresh`, a new `{ id, name }`, where the first
// of them was. A folder never goes into itself or one inside it.
export function putInFolder(state, ids, folderId, fresh) {
  const places = inOrder(state, ids);
  if (!places.length) return { record: remember(state, 'move', []), folder: null };
  let folder = folderId && locate(state, folderId)?.list.find((d) => d.id === folderId);
  if (folderId && !folder) return { record: remember(state, 'move', []), folder: null };
  const inside = (at) => folder && (at.list[at.index] === folder || locate(state, folder.id).chain.includes(at.list[at.index]));
  const going = places.filter((at) => !inside(at));
  const record = remember(state, 'move', going);
  const items = going.map((at) => at.list[at.index]);
  const first = going[0];
  if (!folder) {
    folder = { ...fresh, dials: [] };
    first.list.splice(first.index, 0, folder);
  }
  for (const item of items) { const at = locate(state, item.id); at.list.splice(at.index, 1); }
  folder.dials.push(...items);
  return { record, folder };
}

// From a folder to the list around it, just after the folder.
export function takeOutOfFolder(state, ids) {
  const places = inOrder(state, ids).filter((at) => at.chain.length);
  const record = remember(state, 'move', places);
  const folder = places[0]?.chain.at(-1);
  if (!folder) return record;
  const items = places.map((at) => at.list[at.index]);
  for (const at of [...places].reverse()) at.list.splice(at.index, 1);
  const outer = locate(state, folder.id);
  outer.list.splice(outer.index + 1, 0, ...items);
  return record;
}


// The addresses a dial or folder holds, for the same-address check within one batch.
const urlsOf = (item) => (item.dials ? dialsOf(item) : [item]).map((d) => d.url);
const sharesUrl = (one, two) => urlsOf(one).some((a) => urlsOf(two).some((b) => sameUrl(a, b)));

// Applies Sort's confirmed moves out of one group, either into another group or into a top-level folder of the same
// group. Entries are in the user's chosen order; the first entry for a dial is the one that counts. A move that would
// put an address where that address already is — there before, or earlier in this batch — is skipped and counted.
// Nothing is remembered for undo until every target is settled, so one undo puts the whole batch back.
export function applySort(state, fromGroupId, entries, makeId, { removeEmptyGroups = false } = {}) {
  const createdGroups = [];
  const createdFolders = [];
  const empty = (skippedCount = 0) => ({ record: remember(state, 'move', []), movedCount: 0, skippedCount, createdGroups: [], createdFolders: [], removedGroups: [] });
  const allGroups = fromGroupId === null;
  const fromGroup = allGroups ? null : state.groups.find((g) => g.id === fromGroupId);
  if (!allGroups && (!fromGroup || fromGroup.team)) return empty();

  const plannedGroups = new Map();
  const plannedFolders = new Map();
  const folderAt = new Map(); // a new folder: where the first dial it takes was in the group's top-level list
  const batch = new Map(); // target -> items already moving there in this batch
  const moves = [];
  const seen = new Set();
  const touched = new Set();
  let skippedCount = 0;

  const batchHas = (target, item) => (batch.get(target) || []).some((other) => sharesUrl(other, item));
  const targetGroup = (entry, sourceGroup) => {
    let target = null;
    if (entry.targetId) {
      target = state.groups.find((g) => g.id === entry.targetId) || null;
    } else {
      const name = String(entry.name || '').trim();
      if (!name) return null;
      const lower = name.toLowerCase();
      target = state.groups.find((g) => !g.team && g.name.toLowerCase() === lower) || plannedGroups.get(lower) || null;
      if (!target) {
        target = { id: makeId(), name, dials: [] };
        plannedGroups.set(lower, target);
        createdGroups.push(target);
      }
    }
    return target && target !== sourceGroup && !target.team ? target : null;
  };
  const targetFolder = (entry, at, item) => {
    let target = null;
    if (entry.targetId) {
      target = fromGroup.dials.find((d) => d.dials && d.id === entry.targetId) || null;
    } else {
      const name = String(entry.name || '').trim();
      if (!name) return null;
      const lower = name.toLowerCase();
      target = fromGroup.dials.find((d) => d.dials && d.name.toLowerCase() === lower) || plannedFolders.get(lower) || null;
      if (!target) {
        target = { id: makeId(), name, dials: [] };
        plannedFolders.set(lower, target);
        createdFolders.push(target);
      }
    }
    if (!target) return null;
    const inside = at.chain.includes(target);
    const targetAt = item.dials ? locate(state, target.id) : null;
    const ancestor = Boolean(item.dials && (item === target || targetAt?.chain.includes(item)));
    return inside || ancestor ? null : target;
  };

  for (const entry of entries || []) {
    if (!entry || seen.has(entry.dialId)) continue;
    seen.add(entry.dialId);
    const at = locate(state, entry.dialId);
    if (!at || at.group.team || (!allGroups && at.group !== fromGroup)) continue;
    if (allGroups && entry.kind !== 'group') continue;
    const sourceGroup = at.group;
    const item = at.list[at.index];
    const target = entry.kind === 'folder' ? targetFolder(entry, at, item) : entry.kind === 'group' ? targetGroup(entry, sourceGroup) : null;
    if (!target) continue;
    if (hasAddress(target, item) || batchHas(target, item)) {
      skippedCount++;
      continue;
    }
    if (entry.kind === 'folder' && createdFolders.includes(target) && !folderAt.has(target)) {
      folderAt.set(target, at.list === fromGroup.dials ? at.index : null);
    }
    moves.push({ at, item, target, sourceGroup });
    touched.add(sourceGroup);
    if (!batch.has(target)) batch.set(target, []);
    batch.get(target).push(item);
  }

  if (!moves.length) return empty(skippedCount);
  const record = remember(state, 'move', moves.map((m) => m.at));
  const madeGroupIds = createdGroups.filter((g) => moves.some((m) => m.target === g)).map((g) => g.id);
  if (madeGroupIds.length) record.newGroups = madeGroupIds;

  const usedGroups = createdGroups.filter((g) => moves.some((m) => m.target === g));
  const usedFolders = createdFolders.filter((f) => moves.some((m) => m.target === f));
  for (const group of usedGroups) state.groups.push(group);
  for (const folder of usedFolders.filter((f) => folderAt.get(f) === null)) fromGroup.dials.push(folder);
  for (const folder of usedFolders.filter((f) => folderAt.get(f) !== null).sort((a, b) => folderAt.get(b) - folderAt.get(a))) {
    fromGroup.dials.splice(Math.min(folderAt.get(folder), fromGroup.dials.length), 0, folder);
  }
  for (const { item, target } of moves) {
    const now = locate(state, item.id);
    if (!now) continue;
    target.dials.push(now.list.splice(now.index, 1)[0]);
  }
  for (const group of touched) prune(group.dials);

  const removedGroups = [];
  if (removeEmptyGroups) {
    const ownCount = state.groups.filter((g) => !g.team).length;
    const removable = [];
    for (const group of state.groups) {
      if (!touched.has(group) || group.team || usedGroups.includes(group) || group.dials.length !== 0) continue;
      if (ownCount - removable.length < 2) break; // one personal group always stays
      removable.push(group);
    }
    if (removable.length) {
      record.removedGroups = removable.map((group) => {
        const groupLook = state.settings?.groupLooks?.[group.id];
        const wsIds = (state.settings?.workspaces || []).filter((ws) => ws.groups?.includes(group.id)).map((ws) => ws.id);
        return {
          id: group.id,
          name: group.name,
          index: state.groups.indexOf(group),
          ...(groupLook && { groupLook: structuredClone(groupLook) }),
          ...(wsIds.length && { workspaces: wsIds }),
        };
      });
      for (const group of removable) {
        state.groups.splice(state.groups.indexOf(group), 1);
        if (state.settings?.groupLooks) delete state.settings.groupLooks[group.id];
        for (const ws of state.settings?.workspaces || []) {
          if (Array.isArray(ws.groups)) ws.groups = ws.groups.filter((id) => id !== group.id);
        }
        removedGroups.push(group);
      }
    }
  }
  return { record, movedCount: moves.length, skippedCount, createdGroups: usedGroups, createdFolders: usedFolders, removedGroups };
}

// Puts back what `record` changed: each item to its place, through folders made again if they have gone meanwhile.
// What another tab or computer changed since is left alone: a moved item deleted there stays deleted, a deleted one
// that is back already isn't added twice, and a group deleted there stays deleted. A new group the move made goes
// again once empty. True if anything changed.
export function undo(state, record) {
  let restoredGroups = false;
  if (record.removedGroups?.length) {
    const removed = [...record.removedGroups].sort((a, b) => a.index - b.index);
    for (const entry of removed) {
      if (state.groups.some((g) => g.id === entry.id)) continue;
      state.groups.splice(Math.min(entry.index, state.groups.length), 0, { id: entry.id, name: entry.name, dials: [] });
      restoredGroups = true;
      if (entry.groupLook) {
        state.settings ||= {};
        state.settings.groupLooks ||= {};
        state.settings.groupLooks[entry.id] = structuredClone(entry.groupLook);
      }
      if (entry.workspaces?.length && Array.isArray(state.settings?.workspaces)) {
        for (const ws of state.settings.workspaces) {
          if (!entry.workspaces.includes(ws.id) || !Array.isArray(ws.groups)) continue;
          if (!ws.groups.includes(entry.id)) ws.groups.push(entry.id);
        }
      }
    }
  }
  const back = [];
  for (const p of record.places) {
    const now = locate(state, p.id);
    if (record.kind === 'delete' ? now : !now) continue;
    back.push([p, now ? now.list.splice(now.index, 1)[0] : p.copy, now?.group]);
  }
  // all out first, and the folders that left empty gone, so that each goes back among the same neighbours
  state.groups.forEach((g) => prune(g.dials));
  for (const [p, item, fromGroup] of back.sort(([a], [b]) => a.index - b.index)) {
    const group = state.groups.find((g) => g.id === p.group);
    if (!group) continue;
    if (fromGroup && fromGroup.team !== group.team) {
      const origById = new Map(dialsOf({ dials: [p.copy] }).map((d) => [d.id, d]));
      for (const d of dialsOf({ dials: [item] })) {
        delete d.pic;
        delete d.ico;
        const orig = origById.get(d.id);
        if (orig && !d.image && orig.pic) d.pic = orig.pic;
        if (orig && !d.icon && orig.ico) d.ico = orig.ico;
      }
    }
    let list = group.dials;
    for (const step of p.path) {
      const at = locate(state, step.id);
      let folder = at?.group === group ? at.list[at.index] : null;
      if (!folder) list.splice(Math.min(step.index, list.length), 0, folder = { id: step.id, name: step.name, dials: [] });
      list = folder.dials;
    }
    const before = p.after.findLast((id) => list.some((d) => d.id === id));
    list.splice(before ? list.findIndex((d) => d.id === before) + 1 : 0, 0, item);
  }
  let gone = false;
  for (const id of new Set([record.newGroup, ...(record.newGroups || [])].filter(Boolean))) {
    const made = state.groups.find((g) => g.id === id);
    if (made && !prune(made.dials).length) {
      state.groups.splice(state.groups.indexOf(made), 1);
      gone = true;
    }
  }
  return back.length > 0 || gone || restoredGroups;
}

// ---------- Non-mutating CRDT plan builders (for deep-frozen repo state) ----------

const parentIdOf = (at) => (at.chain.length ? at.chain.at(-1).id : at.group.id);
const folderEmptyAfter = (folder, removedSet) => !(folder.dials || []).some((c) => (c.dials ? !folderEmptyAfter(c, removedSet) : !removedSet.has(c.id)));

function addPrunedFolderOps(state, touchedFolders, removedIds, ops) {
  const removed = new Set(removedIds);
  const seen = new Set();
  for (const folder of touchedFolders) {
    let cur = folder;
    while (cur && !seen.has(cur.id)) {
      if (!folderEmptyAfter(cur, removed)) break;
      seen.add(cur.id);
      removed.add(cur.id);
      ops.push({ kind: 'folder', id: cur.id, deleted: true });
      const at = locate(state, cur.id);
      cur = at?.chain?.at(-1) || null;
    }
  }
}

function rankListAt(list, excludeId, insertAt) {
  const others = list.filter((it) => it.id !== excludeId);
  const prev = insertAt > 0 ? others[insertAt - 1] : null;
  const next = insertAt < others.length ? others[insertAt] : null;
  return rankBetween(prev?.rank || '', next?.rank || '');
}

const tailRank = (list) => (list.length ? rankBetween(list.at(-1)?.rank || '', '') : rebalanceRanks(1)[0]);

export function planRemove(state, ids) {
  const places = inOrder(state, ids).filter((at) => !at.group.team);
  const ops = [];
  const removedIds = [];
  const touchedFolders = [];
  for (const at of places) {
    const item = at.list[at.index];
    removedIds.push(item.id);
    ops.push({ kind: item.dials ? 'folder' : 'dial', id: item.id, deleted: true });
    if (item.dials) {
      const walk = (children) => {
        for (const c of children || []) {
          removedIds.push(c.id);
          ops.push({ kind: c.dials ? 'folder' : 'dial', id: c.id, deleted: true });
          if (c.dials) walk(c.dials);
        }
      };
      walk(item.dials);
    }
    if (at.chain.length) touchedFolders.push(at.chain.at(-1));
  }
  addPrunedFolderOps(state, touchedFolders, removedIds, ops);
  return { ops, count: places.length, removedIds };
}

export function planPlaceBefore(state, id, beforeId) {
  const from = locate(state, id);
  const to = locate(state, beforeId);
  if (!from || !to || from.group.team || to.group.team || id === beforeId || to.chain.some((f) => f.id === id)) {
    return { ops: [], moved: false };
  }
  const targetParent = parentIdOf(to);
  const targetIdx = to.list.filter((it) => it.id !== id).findIndex((it) => it.id === beforeId);
  const ops = [];
  if (to.list.some((it) => !it.rank)) {
    const nextList = to.list.filter((it) => it.id !== id);
    nextList.splice(Math.max(0, targetIdx), 0, from.list[from.index]);
    const ranks = rebalanceRanks(nextList.length);
    nextList.forEach((it, idx) => ops.push({ kind: it.dials ? 'folder' : 'dial', id: it.id, parent: targetParent, rank: ranks[idx] }));
  } else {
    const rank = rankListAt(to.list, id, Math.max(0, targetIdx));
    ops.push({ kind: from.list[from.index].dials ? 'folder' : 'dial', id, parent: targetParent, rank });
  }
  if (from.chain.length && parentIdOf(from) !== targetParent) addPrunedFolderOps(state, [from.chain.at(-1)], [id], ops);
  return { ops, moved: true };
}

export function planPutInto(state, id, targetId, folder) {
  const from = locate(state, id);
  const to = locate(state, targetId);
  if (!from || !to || from.group.team || to.group.team || id === targetId || to.chain.some((f) => f.id === id)) {
    return { ops: [], moved: false, folderId: '' };
  }
  const movedItem = from.list[from.index];
  const targetItem = to.list[to.index];
  const ops = [];
  let folderId = targetItem.id;
  if (targetItem.dials) {
    ops.push({ kind: movedItem.dials ? 'folder' : 'dial', id, parent: targetItem.id, rank: tailRank(targetItem.dials) });
  } else {
    folderId = folder.id;
    const ranks = rebalanceRanks(2);
    ops.push({ kind: 'folder', id: folder.id, parent: parentIdOf(to), name: folder.name, rank: targetItem.rank || tailRank(to.list), deleted: false });
    ops.push({ kind: 'dial', id: targetItem.id, parent: folder.id, rank: ranks[0] });
    ops.push({ kind: movedItem.dials ? 'folder' : 'dial', id: movedItem.id, parent: folder.id, rank: ranks[1] });
  }
  if (from.chain.length) addPrunedFolderOps(state, [from.chain.at(-1)], [id], ops);
  return { ops, moved: true, folderId };
}

export function planMoveTo(state, ids, groupId, { createGroup = false, name = '' } = {}) {
  const to = state.groups.find((g) => g.id === groupId) || (createGroup ? { id: groupId, name, dials: [] } : null);
  if (!to || to.team) return { ops: [], moved: [], kept: [] };
  const places = inOrder(state, ids).filter((at) => !at.group.team && at.group.id !== to.id);
  const kept = places.filter((at) => hasAddress(to, at.list[at.index])).map((at) => at.list[at.index]);
  const going = places.filter((at) => !kept.includes(at.list[at.index]));
  const ops = [];
  if (createGroup && going.length) ops.push({ kind: 'group', id: to.id, name, rank: tailRank(state.groups.filter((g) => !g.team)), deleted: false });
  let lastRank = to.dials.length ? to.dials.at(-1)?.rank || '' : '';
  const touchedFolders = [];
  const movedIds = [];
  for (const at of going) {
    const item = at.list[at.index];
    lastRank = rankBetween(lastRank, '');
    movedIds.push(item.id);
    ops.push({ kind: item.dials ? 'folder' : 'dial', id: item.id, parent: to.id, rank: lastRank });
    if (at.chain.length) touchedFolders.push(at.chain.at(-1));
  }
  addPrunedFolderOps(state, touchedFolders, movedIds, ops);
  return { ops, moved: going.map((at) => at.list[at.index]), kept };
}

export function planPutInFolder(state, ids, folderId, fresh) {
  const places = inOrder(state, ids).filter((at) => !at.group.team);
  if (!places.length) return { ops: [], folder: null, count: 0 };
  const existing = folderId ? locate(state, folderId)?.list.find((d) => d.id === folderId && d.dials) : null;
  if (folderId && !existing) return { ops: [], folder: null, count: 0 };
  const folderChain = existing ? locate(state, existing.id).chain : [];
  const going = places.filter((at) => !existing || (at.list[at.index].id !== existing.id && !folderChain.some((f) => f.id === at.list[at.index].id)));
  if (!going.length) return { ops: [], folder: existing, count: 0 };
  const ops = [];
  const first = going[0];
  const folder = existing || { ...fresh, dials: [] };
  if (!existing) {
    ops.push({ kind: 'folder', id: folder.id, parent: parentIdOf(first), name: folder.name, rank: first.list[first.index].rank || tailRank(first.list), deleted: false });
  }
  let lastRank = existing?.dials?.length ? existing.dials.at(-1)?.rank || '' : '';
  const touchedFolders = [];
  const movedIds = [];
  for (const at of going) {
    const item = at.list[at.index];
    lastRank = rankBetween(lastRank, '');
    movedIds.push(item.id);
    ops.push({ kind: item.dials ? 'folder' : 'dial', id: item.id, parent: folder.id, rank: lastRank });
    if (at.chain.length) touchedFolders.push(at.chain.at(-1));
  }
  addPrunedFolderOps(state, touchedFolders, movedIds, ops);
  return { ops, folder, count: going.length };
}

export function planTakeOutOfFolder(state, ids) {
  const places = inOrder(state, ids).filter((at) => !at.group.team && at.chain.length);
  const folder = places[0]?.chain.at(-1);
  if (!folder) return { ops: [], count: 0 };
  const outer = locate(state, folder.id);
  const parent = parentIdOf(outer);
  const nextSibling = outer.list[outer.index + 1];
  const ops = [];
  let prevRank = outer.list[outer.index]?.rank || '';
  const movedIds = [];
  for (const at of places) {
    const item = at.list[at.index];
    prevRank = rankBetween(prevRank, nextSibling?.rank || '');
    movedIds.push(item.id);
    ops.push({ kind: item.dials ? 'folder' : 'dial', id: item.id, parent, rank: prevRank });
  }
  addPrunedFolderOps(state, [folder], movedIds, ops);
  return { ops, count: places.length };
}

export function planApplySort(state, fromGroupId, entries, makeId, { removeEmptyGroups = false } = {}) {
  const draft = {
    groups: structuredClone(state.groups),
    ...(state.settings && { settings: structuredClone(state.settings) }),
  };
  const beforeGroupIds = new Set(draft.groups.map((g) => g.id));
  const res = applySort(draft, fromGroupId, entries, makeId, { removeEmptyGroups });
  if (!res.movedCount) return { ops: [], movedCount: 0, skippedCount: res.skippedCount, createdGroups: [], createdFolders: [], removedGroups: [] };
  const ops = [];
  const rankMap = (list) => {
    const ranks = rebalanceRanks(list.length);
    return new Map(list.map((it, i) => [it.id, ranks[i]]));
  };
  const ownBefore = new Map(state.groups.filter((g) => !g.team).map((g) => [g.id, g]));
  const ownAfter = draft.groups.filter((g) => !g.team);
  const groupRanks = rankMap(ownAfter);
  for (const g of res.createdGroups) {
    ops.push({ kind: 'group', id: g.id, name: g.name, rank: groupRanks.get(g.id) || tailRank(state.groups), deleted: false });
  }
  for (const g of res.removedGroups) {
    ops.push({ kind: 'group', id: g.id, deleted: true });
  }
  const origNode = new Map();
  const idxOrig = (list, parent) => {
    for (const it of list || []) {
      origNode.set(it.id, { parent, rank: it.rank || '' });
      if (it.dials) idxOrig(it.dials, it.id);
    }
  };
  for (const g of state.groups.filter((x) => !x.team)) idxOrig(g.dials, g.id);
  const createdFolderIds = new Set(res.createdFolders.map((f) => f.id));
  const liveIds = new Set();
  const walkAfter = (list, parent) => {
    const ranks = rankMap(list);
    for (const it of list || []) {
      liveIds.add(it.id);
      const prev = origNode.get(it.id);
      const r = ranks.get(it.id);
      if (createdFolderIds.has(it.id)) ops.push({ kind: 'folder', id: it.id, parent, name: it.name, rank: r, deleted: false });
      else if (prev && (prev.parent !== parent || prev.rank !== r)) ops.push({ kind: it.dials ? 'folder' : 'dial', id: it.id, parent, rank: r });
      if (it.dials) walkAfter(it.dials, it.id);
    }
  };
  for (const g of ownAfter) if (beforeGroupIds.has(g.id) || res.createdGroups.some((c) => c.id === g.id)) walkAfter(g.dials, g.id);
  for (const id of origNode.keys()) if (!liveIds.has(id)) ops.push({ kind: locate(state, id)?.list.find((x) => x.id === id)?.dials ? 'folder' : 'dial', id, deleted: true });
  if (res.removedGroups.length && state.settings) {
    if (draft.settings?.groupLooks) ops.push({ kind: 'setting', id: 'groupLooks', value: draft.settings.groupLooks });
    if (draft.settings?.workspaces) ops.push({ kind: 'setting', id: 'workspaces', value: draft.settings.workspaces });
  }
  void ownBefore;
  return { ops, movedCount: res.movedCount, skippedCount: res.skippedCount, createdGroups: res.createdGroups, createdFolders: res.createdFolders, removedGroups: res.removedGroups };
}
