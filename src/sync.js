// Keeps the dial list (groups, folders, addresses, titles) the same on the user's other computers, and how the page
// looks ("the look", below). Only the user's own groups: team groups stay where they are, and each computer fetches
// them itself (team.js).
//
// One of two ways at a time. Without a sync code the list is in chrome.storage.sync and follows the user through the
// browser's own sync, to the same browser on their other computers; thumbnails stay on each computer. With one
// ("between browsers", below) it goes through nexuscortex.dev, encrypted, to every browser that has the code, and so
// do the dials' thumbnails and their sites' icons ("pictures", at the end).
//
// Layout in chrome.storage.sync: `meta` = { rev, n, v } names the chunks `c:<rev>:0` … `c:<rev>:<n-1>`. Every write
// uses a new rev and then drops the chunks it replaced, so a reader never mixes two writes, even when two computers
// write at once.
// Rules that keep dials from being lost:
//   1. Changes this computer hasn't sent yet are never replaced: a list from elsewhere is merged into them.
//   2. A list this computer hasn't merged yet isn't written over, and one that has never synced sends nothing before it
//      has merged what the others have.
//   3. While this computer's own write is on its way, lists read from sync are ignored.
// The browser's sync keeps only the last write, so each says which writes its list holds (`v`, "versions" below): a
// list from a computer that hadn't seen this one's changes is merged with them, against the last list both had, rather
// than taken as the newer one. Known limits: 1.2.9's writes carry no `v`, and `old` only tells when the latest of them
// was, so added dials can still be lost while some computers run 1.2.9, those added offline on one before it upgraded
// among them; and a browser profile copied to another computer writes under the same id, unnoticed when the copy's
// write comes through a third one.
//
// The pure helpers are unit-tested in Node; pull() and push() are tested there against a fake chrome.storage.
import { validPlace } from './weather.js';
import { liveId } from './live.js';
import { MAX_CUSTOM_CSS, isMeshBackground, presetById, sanitizeCustomCss, validGroupLooks } from './look.js';
import { validWorkspaces } from './workspaces.js';
import { validWidgets } from './widgets.js';
import { validWideDials } from './widedials.js';
import { addMissing, dialsOf, fillImages, LOCAL_CHANGED, locked, mergeGroupLists, normalizeUrl, ownGroups, pick, urlKey, withTeamGroups } from './merge.js';
import { ask, opened, seal, unseal } from './team.js';
import { forgetMisses, OWN_MISSES, pictureMisses } from './picmiss.js';
import { fill, forSite, local, mergeNotes, namedBy, namedIn, picturesIn, readSynced, revsOf, synced } from './notes.js';
import * as todos from './todos.js';
import { loadStacks, saveStacks } from './stacks.js';
import { forSiteStacks, mergeHeld, namedByStacks, readSyncedStacks, resolveSyncedStacks, sameStackList } from './stacks-sync.js';
import { t } from './i18n.js';
import { validCustomEngine } from './search.js';

// Characters per chunk. Chrome may store a character as a 6-byte \uXXXX escape; 1300 × 6 stays under the 8 KB per-item quota.
const CHUNK = 1300;
const STALE_MS = 60_000;

// Time-ordered, so old chunks left behind by an interrupted write can be recognised and removed.
export const newRev = () => `${Date.now().toString(36).padStart(9, '0')}-${Math.random().toString(36).slice(2, 8)}`;
const revTime = (rev) => parseInt(rev.slice(0, 9), 36);
// The list's chunks are c:…, the notes' n:… (below), each named by its own meta item.
const chunkKeys = (rev, n, prefix = 'c') => Array.from({ length: n }, (_, i) => `${prefix}:${rev}:${i}`);
// The list's chunks from writes that were interrupted or overtaken a while before the one `meta` names.
const leftovers = (items) => (items.meta ? Object.keys(items).filter((k) => k.startsWith('c:') && revTime(k.slice(2)) < revTime(items.meta.rev) - STALE_MS) : []);
// What Settings says when the browser refuses a write. Its limit on how often is called a quota too: nothing is full.
const refusal = (err, full) => (/quota/i.test(err.message) && !/MAX_WRITE_OPERATIONS/.test(err.message) ? t(full) : err.message);

// The dial list as a string, so two lists compare with ===: [[groupId, name, [[dialId, url, title], ...]], ...]. A folder
// sits among its group's dials as [folderId, name, [...]]: its third item is a list, not a title, of dials and folders.
const toList = (d) => (d.dials ? [d.id, d.name, d.dials.map(toList)] : [d.id, d.url, d.title]);
// The site's list (siteList) has more after a dial's title: its thumbnail and its icon, kept here as `pic` and `ico`
// until withPictures puts the pictures themselves in.
const fromList = ([id, a, b, pic, ico]) => (Array.isArray(b) ? { id, name: a, dials: b.map(fromList) }
  : { id, url: normalizeUrl(a), title: b, image: '', ...(pic && { pic }), ...(ico && { ico }) });
// A list's dials and folders. Whoever can write the list (anyone with the sync code) could put any address in it:
// one that isn't a dial's (javascript:, data:) is left out, as it is when typed or imported.
const itemsOf = (ds) => pick(ds.map(fromList), (d) => d.url);
export const listJson = (state) => JSON.stringify(ownGroups(state.groups).map((g) => [g.id, g.name, g.dials.map(toList)]));

export function pack(list, rev, prefix = 'c', meta = 'meta') {
  const items = {};
  let n = 0;
  for (let start = 0; start < list.length; n++) {
    let end = Math.min(start + CHUNK, list.length);
    if (end < list.length && /[\uD800-\uDBFF]/.test(list[end - 1])) end--; // don't split an emoji's surrogate pair
    items[`${prefix}:${rev}:${n}`] = list.slice(start, end);
    start = end;
  }
  items[meta] = { rev, n };
  return items;
}

// The synced list, or null if nothing is synced yet or the latest write hasn't fully arrived.
export function unpack(items, prefix = 'c', meta = 'meta') {
  if (!items[meta]) return null;
  const chunks = chunkKeys(items[meta].rev, items[meta].n, prefix).map((key) => items[key]);
  return chunks.every((c) => typeof c === 'string') ? chunks.join('') : null;
}

// Throws before anything is changed if the list isn't the shape Tabdial writes.
function parseList(list) {
  const groups = JSON.parse(list);
  const text = (v) => typeof v === 'string';
  const dial = (d) => Array.isArray(d) && d.length >= 3 && d.length <= 5 && d.every(text);
  const folder = (d) => Array.isArray(d) && text(d[0]) && text(d[1]) && Array.isArray(d[2]) && d[2].every(item);
  const item = (d) => dial(d) || folder(d);
  const ok = Array.isArray(groups) && groups.length > 0 && groups.every((g) => Array.isArray(g) && text(g[0]) && text(g[1])
    && Array.isArray(g[2]) && g[2].every(item));
  if (!ok) throw new Error(t('syncUnreadable'));
  return groups;
}

// The synced rows as groups in the shape the page keeps them.
const groupsOf = (groups) => groups.map(([id, name, ds]) => ({ id, name, dials: itemsOf(ds) }));

// Resolve a dial's picture name synchronously from `state` and `idsByData` (data → id). A local data URL absent from
// the map was set after `have` was built, so LOCAL_CHANGED guarantees it counts as changed on this computer.
export function localMediaRef(d, name, field, idsByData, maxData = MAX_DATA) {
  const data = field === 'icon' ? (d.icon?.startsWith('data:') ? d.icon : '') : (d.image || '');
  if (!data) return d[name] || '';
  if (!data.startsWith('data:')) return data;
  if (data.length > maxData) return '';
  return idsByData.get(data) || LOCAL_CHANGED;
}

export const invertPictures = (have) => new Map([...(have || [])].map(([id, data]) => [data, id]));

function sameListNow(groups, list, idsByData) {
  const ref = (d, name, field) => localMediaRef(d, name, field, idsByData);
  const walk = (items) => {
    const out = [];
    for (const d of items) {
      if (d.dials) {
        const rows = walk(d.dials);
        if (!rows) return null;
        out.push([d.id, d.name, rows]);
      } else {
        const row = [d.id, d.url, d.title, ref(d, 'pic', 'image'), ref(d, 'ico', 'icon')];
        if (row[3] === LOCAL_CHANGED || row[4] === LOCAL_CHANGED) return null;
        while (row.length > 3 && !row.at(-1)) row.pop();
        out.push(row);
      }
    }
    return out;
  };
  const out = [];
  for (const g of groups) {
    const rows = walk(g.dials);
    if (!rows) return false;
    out.push([g.id, g.name, rows]);
  }
  return JSON.stringify(out) === list;
}

export function clearMediaRefs(groups) {
  let cleared = false;
  for (const d of (groups || []).flatMap(dialsOf)) {
    if ('pic' in d) { delete d.pic; cleared = true; }
    if ('ico' in d) { delete d.ico; cleared = true; }
  }
  return cleared;
}

export function keepOversized(next, prevGroups) {
  const oldById = new Map(prevGroups.flatMap(dialsOf).map((d) => [d.id, d]));
  for (const d of next.flatMap(dialsOf)) {
    const old = oldById.get(d.id);
    if (!old) continue;
    if (!d.image && !d.pic && old.image?.startsWith('data:') && old.image.length > MAX_DATA) d.image = old.image;
    if (!d.icon && !d.ico && old.icon?.startsWith('data:') && old.icon.length > MAX_DATA) d.icon = old.icon;
  }
}

// Take the synced list as it is. From the browser's sync it has no pictures: each dial keeps its thumbnail from this
// computer (matched by id, then address). The site's list says which pictures the dials have: `have` is those this
// browser has, by id (picturesOf).
export function applyList(state, list, have) {
  const own = groupsOf(parseList(list));
  if (have) {
    own.flatMap(dialsOf).forEach((d) => withPictures(d, have));
    keepOversized(own, ownGroups(state.groups));
  } else fillImages(own, state.groups);
  state.groups = withTeamGroups(state.groups, own);
  if (!state.groups.some((g) => g.id === state.activeGroup)) state.activeGroup = state.groups[0].id;
}

// Keep this computer's dials and add what the synced list has on top. A dial that is already here (same id) stays
// where it is, even if it sits in another group or folder there. A team group named like a synced group stays separate.
// With the site's list (`have`, as in applyList), a dial that is here without a thumbnail or an icon takes the one the
// list has for it: a browser that joins with the same sites and no pictures gets them, and doesn't take them away.
// With `base` (the list as the two sides last met), the merge is a three-way one: a deletion made on one side isn't
// undone by the other side's unchanged copy (merge.js mergeGroupLists). When `have` is present, picture names are
// computed synchronously from `state` and `have` at merge time so edits made during earlier awaits are not lost.
export function mergeList(state, list, have, base = null) {
  const groups = parseList(list);
  if (base) {
    let before = null;
    try { before = groupsOf(parseList(base)); } catch {}
    if (before) {
      const mineNow = ownGroups(state.groups);
      const idsByData = have && invertPictures(have);
      const merged = mergeGroupLists(before, mineNow, groupsOf(groups), have && {
        named: true,
        refOf: (d, name, field) => localMediaRef(d, name, field, idsByData),
      });
      if (have) merged.flatMap(dialsOf).forEach((d) => withPictures(d, have));
      state.groups = withTeamGroups(state.groups, merged);
      if (!state.groups.some((g) => g.id === state.activeGroup)) state.activeGroup = state.groups[0].id;
      return;
    }
  }
  const ownDials = ownGroups(state.groups).flatMap(dialsOf);
  const allById = new Map(ownDials.map((d) => [d.id, d]));
  for (const [id, name, ds] of groups) {
    let group = ownGroups(state.groups).find((g) => g.id === id || g.name.toLowerCase() === name.toLowerCase());
    if (!group) state.groups.push(group = { id, name, dials: [] });
    const items = itemsOf(ds);
    if (have) {
      const groupByUrl = new Map(dialsOf(group).map((d) => [urlKey(d.url), d]));
      for (const theirs of dialsOf({ dials: items })) {
        const d = allById.get(theirs.id) || groupByUrl.get(urlKey(theirs.url));
        if (d && !d.image && !d.pic && theirs.pic) d.pic = theirs.pic;
        if (d && !d.icon && !d.ico && theirs.ico && urlKey(d.url) === urlKey(theirs.url)) d.ico = theirs.ico; // an icon is its address's
        withPictures(d || theirs, have);
      }
    }
    addMissing(group, pick(items, (d) => !allById.has(d.id)));
  }
}

// ---------- versions ----------
// `v` = { computer's id: how many lists it has written }. `old` stands for the writes of 1.2.9 and before, which have
// none, by the time of the latest. `syncSeen.v` is what this computer's list holds; `revV`, where it differs, is what
// the write `rev` itself holds. `syncClient` = { id, seq } is this computer's, kept for good: no count is used twice.
const newId = () => Math.random().toString(36).slice(2, 10).padEnd(8, '0');
const validVector = (v) => !!v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length <= 300
  && Object.entries(v).every(([id, count]) => /^(old|[a-z0-9]{8})$/.test(id) && Number.isSafeInteger(count) && count > 0);
const holds = (a, b) => Object.entries(b).every(([id, count]) => count <= (a[id] || 0));
const join = (a, b) => Object.fromEntries(Object.keys({ ...a, ...b }).map((id) => [id, Math.max(a[id] || 0, b[id] || 0)]));
const total = (v) => Object.values(v).reduce((sum, count) => sum + count, 0);
// A write without `v` is 1.2.9's: it counts as written over `held`.
const vectorOf = (meta, held) => (validVector(meta.v) ? meta.v : join(held, { old: revTime(meta.rev) || 0 }));
// What this computer's list holds. A record 1.2.9 left says nothing: it holds that write's while sync still names it.
const heldBy = (seen, meta) => seen?.v || (seen?.rev ? vectorOf(meta?.rev === seen.rev ? meta : { rev: seen.rev }, {}) : {});
const fact = (seen, held = seen.v) => ({ rev: seen.rev, v: seen.revV || held, list: seen.list });

// Lists this computer has had (`syncHistory`), to find the one two writes both came from. Each entry stays true, so it
// is never cleared. Any list both came from loses no dial, an older one only brings back more deleted ones: when there
// are too many, every other one of the older half goes.
const HISTORY = 20;
const HISTORY_CHARS = 250_000;
async function remember(was) {
  const { syncHistory = [] } = await chrome.storage.local.get('syncHistory');
  if (syncHistory.some((h) => h.rev === was.rev)) return;
  let kept = [...syncHistory, was];
  while (kept.length > 1 && (kept.length > HISTORY || kept.reduce((sum, h) => sum + h.list.length, 0) > HISTORY_CHARS)) {
    const thinned = kept.filter((_, i) => i >= kept.length >> 1 || i % 2 === 0);
    kept = thinned.length < kept.length ? thinned : kept.slice(1);
  }
  await chrome.storage.local.set({ syncHistory: kept });
}

// What to do with a write `seen` (the record with a rev, if any) doesn't name: merge it against `base`, the list both
// came from (none: keep both), or `keep` this computer's list as it is. `v` is what the list holds afterwards, `revV`
// what the write holds, and `renew` says another computer has been writing under this one's id.
function meet(seen, meta, client, history) {
  const held = heldBy(seen, meta);
  const revV = vectorOf(meta, held);
  const forward = { v: revV, revV, base: seen?.list };
  if (!seen?.v) return forward; // the first meeting, or the first after an upgrade: read as 1.2.9 reads it
  const inMine = holds(held, revV);
  const back = inMine && history.some((h) => h.rev === meta.rev) && { v: held, revV, keep: true }; // an older write again
  if (!validVector(meta.v)) return back || forward;
  // Another's count above this one's, or a write that says it holds only what this computer has, yet never was here.
  const renew = revV[client?.id] > client?.seq || (inMine && !back);
  if (renew) return { v: join(held, revV), revV, renew };
  if (back) return back;
  if (holds(revV, held)) return forward; // its writer had seen all this computer has
  let from;
  for (const h of [...history, fact(seen)]) {
    if (holds(held, h.v) && holds(revV, h.v) && (!from || total(h.v) >= total(from.v))) from = h;
  }
  return { v: join(held, revV), revV, base: from?.list };
}

const syncOn = (state) => state.settings.sync !== false;
const sending = (seen) => seen?.sendingSince && Date.now() - seen.sendingSince < STALE_MS;
// What this computer last saw (`syncSeen`) belongs to one way only: { rev, n, list, v } is from the browser's sync,
// { space, version, list } from the site. After a change of way, the other's record counts as never synced (rule 2).
// While push() writes, the record also holds what it is writing, `sending`: once the browser's sync names that write
// (`meta`), it has been seen, whether or not push() got as far as noting it (a page closed, another tab saving).
const viaBrowser = (seen, meta) => (seen?.space ? undefined : meta && seen?.sending?.rev === meta.rev ? seen.sending : seen);
const viaSite = (seen, space) => (seen?.space === space ? seen : null);

// A list short of its chunks is left alone, whoever wrote it, for minutes counted by this computer's clock from when it
// first saw it so: a write may still be arriving (the old chunks can go before the new `meta` comes), and another
// computer's clock says nothing. Notes that moment (`syncShort`) and says whether the time is up.
async function stayedShort(rev) {
  const { syncShort } = await chrome.storage.local.get('syncShort');
  if (syncShort?.rev === rev && syncShort.since <= Date.now()) return Date.now() - syncShort.since >= 5 * STALE_MS;
  await chrome.storage.local.set({ syncShort: { rev, since: Date.now() } }); // or anew: the clock was set back
  return false;
}

// Bring in the list from Chrome sync. Returns null if there was nothing new, else the `syncSeen` record the caller
// must store in the same write as the changed state (store.js syncNow): a page closed in between must not leave the
// list marked as seen when it was never stored.
export async function pull(state) {
  if (!syncOn(state)) return null;
  const items = await chrome.storage.sync.get(null);
  if (items.syncCode) return null; // the list comes from the site: pullSite()
  const list = unpack(items);
  if (list !== null) await chrome.storage.local.remove('syncShort');
  else if (items.meta) await stayedShort(items.meta.rev);
  const syncSeen = viaBrowser((await chrome.storage.local.get('syncSeen')).syncSeen, items.meta);
  if (!list || syncSeen?.rev === items.meta.rev || sending(syncSeen)) return null;
  const { syncError } = await chrome.storage.local.get('syncError');
  try { parseList(list); } catch {
    await chrome.storage.local.set({ syncError: t('syncUnreadable') }); // push() leaves such a list, so say why
    return null;
  }
  const known = syncSeen?.rev ? syncSeen : undefined;
  const { syncClient, syncHistory = [] } = await chrome.storage.local.get(['syncClient', 'syncHistory']);
  const { v, revV, base, keep, renew } = meet(known, items.meta, syncClient, syncHistory);
  // No await from here to the merge: a dial added between the two would be written over.
  if (!keep) {
    const unsent = base ? listJson(state) !== base : ownGroups(state.groups).some((g) => g.dials.length);
    if (unsent) mergeList(state, list, null, base);
    else applyList(state, list);
  }
  if (known) await remember(fact(known, heldBy(known, items.meta)));
  if (syncError === t('syncUnreadable')) await chrome.storage.local.set({ syncError: '' });
  const old = leftovers(items);
  if (old.length) await chrome.storage.sync.remove(old).catch(() => {});
  return { rev: items.meta.rev, n: items.meta.n, list, v, ...(revV !== v && { revV }), ...((renew || known?.renew) && { renew: true }) };
}

// Send the list to Chrome sync if it changed. A failure (quota, rate limit) is kept for Settings to show,
// and the next save tries again. With a sync code it goes to the site instead, which may answer with another browser's
// changes: then this returns the `syncSeen` record the caller must store with the state they were merged into.
export async function push(state) {
  if (!syncOn(state)) return null;
  const code = await syncCode();
  if (code) return await siteAllowed() ? pushSite(state, code) : null;
  // One page at a time: two pushing at once would count the same write twice. Without the lock in time, a later save sends.
  await locked('tabdial-sync-push', () => pushList(state), () => {});
}

async function pushList(state) {
  const list = listJson(state);
  const there = await chrome.storage.sync.get(null);
  const { meta } = there;
  const short = meta && unpack(there) === null;
  const syncSeen = viaBrowser((await chrome.storage.local.get('syncSeen')).syncSeen, meta);
  if (short) { // one that stays short is sent again, or sending would stop for good: by a computer that has synced
    if (!syncSeen?.rev || !(await stayedShort(meta.rev))) return;
  } else if (list === syncSeen?.list || (meta && meta.rev !== syncSeen?.rev)) return; // nothing new, or rule 2: pull() merges first
  const rev = newRev();
  const items = pack(list, rev);
  const { syncClient } = await chrome.storage.local.get('syncClient');
  const client = { id: !syncClient || syncSeen?.renew ? newId() : syncClient.id, seq: (syncClient?.seq || 0) + 1 };
  // Over a list short of its chunks too, only what this computer holds: its writer, back, merges the two.
  const held = heldBy(syncSeen, meta);
  const v = items.meta.v = { ...held, [client.id]: client.seq };
  await chrome.storage.local.set({ syncClient: client }); // before the write: a count skipped is fine, one used twice isn't
  if (syncSeen?.rev) await remember(fact(syncSeen, held));
  await chrome.storage.local.set({ syncSeen: { ...syncSeen, sendingSince: Date.now(), sending: { rev, n: items.meta.n, list, v } } }); // rule 3
  try {
    await chrome.storage.sync.set(items);
    // Only tidying: the list is sent whether or not the old chunks go, and a later send tries those again.
    const old = [...(syncSeen?.rev ? chunkKeys(syncSeen.rev, syncSeen.n) : []), ...leftovers(there)];
    if (old.length) await chrome.storage.sync.remove(old).catch(() => {});
    await chrome.storage.local.set({ syncSeen: { rev, n: items.meta.n, list, v }, syncError: '' });
    await chrome.storage.local.remove('syncShort');
  } catch (err) {
    await (syncSeen ? chrome.storage.local.set({ syncSeen }) : chrome.storage.local.remove('syncSeen'));
    await chrome.storage.local.set({ syncError: refusal(err, 'syncTooLong') });
  }
}

// ---------- the look ----------
// How the page looks (the settings below) follows the user the way the list does: through the browser's own sync, in
// one item, `look`, or with a sync code through nexuscortex.dev, in what is encrypted with the list. A background the
// user uploaded is too big to go: it stays on its computer, and no synced background takes its place there.
// Each setting travels on its own. { theirs, mine } is what sync held and what this computer had when the two last
// met (`lookSeen` for the browser's sync, `syncSeen.look` for the site): what this computer changed since is written
// over what sync holds, what changed there is taken, and of two computers changing the same setting one wins.
// A new install opens on the Frosted preset (look.js): the lake photo, app icons (store.js).
export const NEW_LOOK = { ...presetById('frosted').settings };
const validBackground = (v) => typeof v === 'string' && (/^($|daily$|#[0-9a-f]{6}$|photos\/[\w-]+\.webp$|linear-gradient\([\w\s#,]+\)$)/i.test(v) || isMeshBackground(v) || !!liveId(v));
const LOOK = {
  background: validBackground, // daily: the photo of the day (daily.js); mesh/<id>: built-in mesh (look.js); live/<id>: a moving background (live.js), one this version has; never 'video', the user's own
  columns: (v) => Number.isInteger(v) && v >= 3 && v <= 12,
  size: (v) => Number.isInteger(v) && v >= 60 && v <= 160,
  radius: (v) => Number.isInteger(v) && v >= 0 && v <= 32,
  gap: (v) => Number.isInteger(v) && v >= 0 && v <= 48,
  text: (v) => Number.isInteger(v) && v >= 11 && v <= 20,
  font: (v) => typeof v === 'string' && /^[^"\\\n]{0,100}$/.test(v), // a font's name, which the page puts between quotes
  titles: (v) => typeof v === 'boolean',
  titlePlace: (v) => ['inside', 'below'].includes(v), // a card's title inside it or under it (newtab.js render)
  addTile: (v) => typeof v === 'boolean',
  searchBox: (v) => typeof v === 'boolean',
  openNewTab: (v) => typeof v === 'boolean',
  clock: (v) => typeof v === 'boolean',
  clock24: (v) => ['', '12', '24'].includes(v),
  searchEngine: (v) => typeof v === 'string' && v.length <= 40,
  searchEngines: (v) => Array.isArray(v) && v.length <= 12 && v.every(validCustomEngine),
  theme: (v) => ['', 'light', 'dark'].includes(v),
  workspaces: (v) => validWorkspaces(v, validBackground),
  activeWorkspace: (v) => typeof v === 'string' && v.length <= 64,
  groupLooks: (v) => validGroupLooks(v, validBackground),
  customCss: (v) => typeof v === 'string' && v.length <= MAX_CUSTOM_CSS,
  todoOn: (v) => typeof v === 'boolean', // the to-do card shown (newtab.js)
  todoAt: (v) => Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === 'number' && n >= 0 && n <= 1), // where: 0 to 1 across the room the window leaves
  layout: (v) => ['grid', 'board'].includes(v), // the board: a group's folders as open cards (newtab.js)
  homeView: (v) => ['workspace', 'classic'].includes(v), // Tabdial 1.0's living workspace, or the classic speed dial
  dialStyle: (v) => ['card', 'icon'].includes(v),
  bgDim: (v) => Number.isInteger(v) && v >= 0 && v <= 70,
  bgBlur: (v) => Number.isInteger(v) && v >= 0 && v <= 24,
  cardOpacity: (v) => Number.isInteger(v) && v >= 40 && v <= 100,
  lists: (v) => Array.isArray(v) && v.length <= 1000 && v.every((id) => typeof id === 'string' && id.length <= 64), // the board's cards shown as a list, by id
  pinnedNotes: (v) => Array.isArray(v) && v.length <= 1000 && v.every((id) => typeof id === 'string' && id.length <= 64), // the notes pinned to the top, by id
  collapsedCards: (v) => Array.isArray(v) && v.length <= 1000 && v.every((id) => typeof id === 'string' && id.length <= 64), // the board's collapsed cards, by id
  wheelGroups: (v) => typeof v === 'boolean', // the mouse wheel switches groups (newtab.js)
  stickyNote: (v) => typeof v === 'string' && v.length <= 64, // the note pinned to the page, by id ('' = none)
  stickyAt: (v) => Array.isArray(v) && v.length === 2 && v.every((n) => typeof n === 'number' && n >= 0 && n <= 1), // where the note card is
  weatherOn: (v) => typeof v === 'boolean', // the weather under the date (weather.js)
  weatherAt: validPlace, // its place: { name, where, lat, lon }
  tempUnit: (v) => ['c', 'f'].includes(v),
  googleApps: (v) => typeof v === 'boolean', // the Google apps header button (apps.js)
  widgets: validWidgets, // home page widgets, up to 3 (widgets.js)
  wideDials: validWideDials, // enlarged dial ids, up to 24 (widedials.js)
};
// Those of these settings that `settings` has, each only as Tabdial writes it: whoever can write to the user's sync
// could put anything there, and a background could then name a picture on a server of theirs.
export const lookOf = (settings) => Object.fromEntries(Object.keys(LOOK).filter((name) => LOOK[name](settings?.[name])).map((name) => [name, settings[name]]));
// The browser's storage hands objects back with their keys in another order (Chrome sorts them), so two values are
// compared by their keys, not by the order they were written in. Comparing JSON as written made a stored look never
// equal the synced one: every load saved, every save made each open page load again, and the pages never stopped.
const canon = (v) => (Array.isArray(v) ? v.map(canon)
  : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
const same = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));
const readLook = async () => {
  const [{ look }, { lookSeen, lookEdits, lookCarried, syncSeen }] = await Promise.all([
    chrome.storage.sync.get('look'),
    chrome.storage.local.get(['lookSeen', 'lookEdits', 'lookCarried', 'syncSeen']),
  ]);
  const siteLook = syncSeen?.space ? syncSeen.look : null;
  return { look, seen: mergeSiteLook(lookSeen, siteLook), stored: { lookEdits, lookSeen, lookCarried, syncSeen }, prior: siteLook || lookCarried };
};

// Take into the settings what the synced look (`theirs`) changed since this computer last saw it, and return the
// record of this meeting. The first time (no `seen`), a computer whose look is still as installed takes all of it; one
// the user has set up keeps its own, and from then on gives and takes what changes.
// `STAMPED` lists settings 1.3.0 doesn't know; every later added setting goes in this list too. Each is a
// last-writer-wins register carrying a time in `setAt: { <name>: ms }` alongside the look (1.3.0 drops both together).
// `extra` holds keys this version does not know or finds invalid (capped at MAX_EXTRA_BYTES); they are preserved in
// `seen` and re-emitted on write, never applied to `state.settings`.
// `lookKeys` tracks `Object.keys(LOOK).length` on `syncSeen` so an upgraded browser re-reads once with version 0.
const STAMPED = ['widgets', 'wideDials', 'googleApps'];
const STAMPED_SET = new Set(STAMPED);
const LOOK_KEY_COUNT = Object.keys(LOOK).length;
const MAX_EXTRA_BYTES = 2000;
const LOOK_ITEM_BYTES = 7000;
const jsonBytes = (value) => new TextEncoder().encode(JSON.stringify(value)).length;
const isPlainObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const droppedSet = (seen) => new Set(Array.isArray(seen?.dropped) ? seen.dropped.filter((k) => typeof k === 'string' && Object.hasOwn(LOOK, k)) : []);
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

// A time is kept for a stamped name, and for a name this version doesn't know (a later version's, held in `extra`):
// written back without it, that version would take an older value for the newer one.
const timed = (name) => STAMPED_SET.has(name) || (!Object.hasOwn(LOOK, name) && !UNSAFE_KEYS.has(name));
const readTimes = (raw) => (isPlainObj(raw)
  ? Object.fromEntries(Object.entries(raw).filter(([name, v]) => timed(name) && typeof v === 'number' && Number.isFinite(v) && v > 0)) : {});
// The times stored with a look, of what is in it.
const readSetAt = (look) => (isPlainObj(look) ? buildSetAt(look, look.setAt) : {});
const buildSetAt = (look, times) => Object.fromEntries(Object.entries(readTimes(times)).filter(([name]) => Object.hasOwn(look, name)));

const withSetAt = (lookObj, times) => {
  const clean = { ...lookObj };
  delete clean.setAt;
  const setAt = buildSetAt(clean, times);
  return Object.keys(setAt).length ? { ...clean, setAt } : clean;
};

const nextStamp = (myAt, theirsAt) => Math.max(Date.now(), (myAt || 0) + 1, (theirsAt || 0) + 1);
const editStamp = (edit, value, myAt, remoteAt) => (
  edit && same(edit.v, value)
    ? Math.max(edit.at, (myAt || 0) + 1, (remoteAt || 0) + 1)
    : nextStamp(myAt, remoteAt)
);

function readLookEdits(raw) {
  if (!isPlainObj(raw)) return {};
  const out = {};
  for (const name of STAMPED) {
    const e = raw[name];
    if (isPlainObj(e) && typeof e.at === 'number' && Number.isFinite(e.at) && e.at > 0 && Object.hasOwn(e, 'v') && LOOK[name](e.v)) {
      out[name] = { at: e.at, v: e.v };
    }
  }
  return out;
}

// When this computer's values of the settings with a time were set, for a meeting or a write: from the changes not sent
// yet, which every save keeps, else from its records of the look (stored: lookSeen, lookCarried, syncSeen). What a place
// hasn't yet, such as a code entered again, is as old as that, not new.
function knownEdits(state, { lookEdits, lookSeen, lookCarried, syncSeen }) {
  const local = lookOf(state?.settings);
  const out = readLookEdits(lookEdits);
  for (const name of STAMPED) {
    if (!Object.hasOwn(local, name) || (out[name] && same(out[name].v, local[name]))) continue;
    const at = Math.max(0, ...[lookSeen, lookCarried, syncSeen?.look].map((r) => (same(r?.mine?.[name], local[name]) && readTimes(r.at)[name]) || 0));
    if (at) out[name] = { at, v: local[name] };
  }
  return out;
}
const EDIT_RECORDS = ['lookEdits', 'lookSeen', 'lookCarried', 'syncSeen'];

// Track unsent local changes to STAMPED settings alongside the state (store.js writeHeld).
// `last`: the record up to this write. What it has is no change made now, it only meets another record (`seen`): it
// keeps its time.
// Returns the new `lookEdits` object only when it differs from `prevEdits`, else null.
export function nextLookEdits(state, seen, prevEdits, last = seen) {
  const prev = readLookEdits(prevEdits);
  const local = lookOf(state?.settings);
  const myAt = readTimes(seen?.at);
  const theirsAt = readTimes(seen?.theirsAt);
  const next = {};
  for (const name of STAMPED) {
    if (!Object.hasOwn(local, name)) continue;
    if (same(local[name], seen?.mine?.[name])) continue;
    const at = same(last?.mine?.[name], local[name]) && readTimes(last.at)[name];
    if (prev[name] && same(prev[name].v, local[name])) next[name] = prev[name];
    else next[name] = { at: at || nextStamp(myAt[name], theirsAt[name]), v: structuredClone(local[name]) };
  }
  return same(next, prev) ? null : next;
}

// The newer stamped values and times of the record with the site, taken into the one with the browser's look.
function mergeSiteLook(lookSeen, siteLook) {
  if (!siteLook?.at || !lookSeen) return lookSeen;
  const siteAt = readTimes(siteLook.at);
  const prevAt = readTimes(lookSeen.at);
  const nextAt = { ...prevAt };
  const nextMine = { ...lookSeen.mine };
  let changed = false;
  for (const name of STAMPED) {
    if (siteAt[name] > (prevAt[name] || 0) && Object.hasOwn(siteLook.mine || {}, name)) {
      nextAt[name] = siteAt[name];
      nextMine[name] = siteLook.mine[name];
      changed = true;
    }
  }
  return changed ? { ...lookSeen, mine: nextMine, at: nextAt } : lookSeen;
}

// What to store when a sync code is left, for this computer or, while it was off, by another: the times go into
// `lookSeen`, and the whole record waits in `lookCarried`, the last state this computer shared, for a first meeting with
// the browser's look or with a new code. Once it has met the browser's look, that is the last one (`metBrowser`): only
// `from` stays, so the same record of the site, which may lie about for a while, isn't carried a second time.
export function carriedLook({ lookSeen, lookCarried, syncSeen }) {
  if (!syncSeen?.space) return {};
  const from = carriedFrom(syncSeen);
  if (wasLeft({ syncSeen, lookCarried })) return {};
  const { look } = syncSeen;
  if (!isPlainObj(look)) return lookCarried ? { lookCarried: { from } } : {};
  const last = { from, theirs: look.theirs, mine: look.mine, at: look.at, theirsAt: look.theirsAt };
  return lookSeen ? { lookSeen: mergeSiteLook(lookSeen, look), lookCarried: last } : { lookCarried: mergeSiteLook(last, lookCarried) };
}
// The record of a code that was left. One entered again finds it still there, older than what came after it.
const carriedFrom = ({ space, version }) => `${space}|${version}`;
export const wasLeft = ({ syncSeen, lookCarried }) => Boolean(syncSeen?.space) && lookCarried?.from === carriedFrom(syncSeen);
export const metBrowser = (lookCarried) => (lookCarried?.theirs ? { lookCarried: { from: lookCarried.from } } : {});

const carrySiteLook = async () => {
  const carried = carriedLook(await chrome.storage.local.get(['lookSeen', 'lookCarried', 'syncSeen']));
  if (Object.keys(carried).length) await chrome.storage.local.set(carried);
};

// A first meeting with the look under a new code, by a computer that has shared its look with the same computers before
// (`browser`, the record with the browser's look, and `last`, the one with the code before): the last state they shared.
function sharedBefore(browser, last) {
  if (!last) return browser || undefined;
  const untimed = (values) => Object.fromEntries(Object.entries(values || {}).filter(([name]) => !STAMPED_SET.has(name)));
  const timedPart = browser || stampedPart(last);
  return { theirs: { ...timedPart.theirs, ...untimed(last.theirs) }, mine: { ...timedPart.mine, ...untimed(last.mine) }, at: timedPart.at, theirsAt: timedPart.theirsAt };
}

// The changes not sent yet, in the records of what this computer shared, with their times. Returns what to store.
function keptEdits(state, { lookSeen, lookCarried }, edits) {
  const local = lookOf(state.settings);
  const mine = Object.entries(readLookEdits(edits)).filter(([name, e]) => same(e.v, local[name]));
  if (!mine.length) return {};
  const look = { mine: Object.fromEntries(mine.map(([name, e]) => [name, e.v])), at: Object.fromEntries(mine.map(([name, e]) => [name, e.at])) };
  if (lookSeen) return { lookSeen: mergeSiteLook(lookSeen, look) };
  return { lookCarried: mergeSiteLook(lookCarried || { theirs: {}, mine: {}, at: {}, theirsAt: {} }, look) };
}

// Of a record of the look, the settings with a time: what this computer had of them, and since when.
const stampedPart = (record) => {
  const mine = Object.fromEntries(Object.entries(record?.mine || {}).filter(([name]) => STAMPED_SET.has(name)));
  return { theirs: {}, mine, at: buildSetAt(mine, record?.at), theirsAt: {} };
};

export function extraLook(raw) {
  if (!isPlainObj(raw)) return {};
  const out = {};
  for (const [name, v] of Object.entries(raw)) {
    if (UNSAFE_KEYS.has(name) || name === 'setAt') continue;
    if (Object.hasOwn(LOOK, name) && LOOK[name](v)) continue;
    if (v === undefined || typeof v === 'function' || typeof v === 'symbol') continue;
    try {
      const candidate = { ...out, [name]: v };
      if (jsonBytes(candidate) <= MAX_EXTRA_BYTES) out[name] = v;
    } catch {}
  }
  return out;
}

export function hasResendLook(seen, state, rawLook = null) {
  if (!seen?.at) return false;
  const local = lookOf(state?.settings);
  const myAt = readTimes(seen.at);
  const remoteTimes = rawLook ? readSetAt(rawLook) : readTimes(seen.theirsAt);
  const extra = rawLook ? extraLook(rawLook) : (seen.extra || {});
  return STAMPED.some((name) => Object.hasOwn(local, name)
    && same(local[name], seen.mine?.[name])
    && (myAt[name] || 0) > 0
    && (remoteTimes[name] || 0) < myAt[name]
    && !Object.hasOwn(extra, name));
}

// Take in a look from the browser's sync or the site, against `seen`, the record of the last meeting there. At a first
// meeting what the user has set up stays. But a computer that shared its look with the same computers another way
// (`prior`, the record of that) has met them before: of a setting with a time the newer wins, as at any later meeting.
function takeLook(state, look, seen, edits, prior = null) {
  const theirs = lookOf(look);
  const theirsAt = readSetAt(look);
  const prevTheirsAt = readTimes(seen?.theirsAt);
  const extra = extraLook(look);
  const extraPart = Object.keys(extra).length ? { extra } : {};
  const shared = seen ? null : stampedPart(prior);
  if (!seen && !same(lookOf(state.settings), lookOf(NEW_LOOK))) {
    const withTime = prior ? STAMPED : [];
    const pick = (from) => Object.fromEntries(withTime.filter((name) => Object.hasOwn(from, name)).map((name) => [name, from[name]]));
    const met = takeLook(state, withSetAt(pick(theirs), theirsAt), shared, edits);
    const own = Object.fromEntries(Object.entries(lookOf(state.settings)).filter(([name]) => !withTime.includes(name)));
    return { theirs: { ...theirs, ...met.theirs }, mine: { ...own, ...met.mine }, at: met.at, theirsAt: { ...theirsAt, ...met.theirsAt },
      ...(met.held && { held: met.held }), ...extraPart };
  }
  seen ??= shared;
  const uploaded = state.settings.background?.startsWith('data:');
  const local = lookOf(state.settings);
  const parsedEdits = readLookEdits(edits);
  const myAt = readTimes(seen?.at);
  const isUnsent = (name) => Object.hasOwn(local, name) && !same(local[name], seen?.mine?.[name]);
  const heldAt = (name) => { // one kept at a first meeting has its time in another record (keptEdits)
    const e = parsedEdits[name];
    const at = e && same(e.v, local[name]) ? e.at : 0;
    return isUnsent(name) ? at : Math.max(at, myAt[name] || 0);
  };
  const nextTheirs = { ...theirs };
  const nextTheirsAt = { ...theirsAt };
  const changed = {};
  const kept = {}; // what is really there, of what an unsent change of ours is newer than (takeHeld)
  for (const [name, v] of Object.entries(theirs)) {
    if (name === 'background' && uploaded) continue;
    const differsFromTheirs = !same(v, seen?.theirs?.[name]);
    if (STAMPED_SET.has(name)) {
      const t = theirsAt[name] || 0;
      const unsent = isUnsent(name);
      const held = heldAt(name);
      const newerThere = t > (prevTheirsAt[name] || 0);
      if (differsFromTheirs || (newerThere && t > held)) {
        if (t < held) {
          // Kept our newer unsent edit over a remote value newer than our last synced value: leave
          // theirs/theirsAt as last seen so reverting the edit before sending still adopts it.
          if (unsent && t > (myAt[name] || 0)) {
            kept[name] = { v, at: t };
            if (Object.hasOwn(seen?.theirs || {}, name)) nextTheirs[name] = seen.theirs[name];
            else delete nextTheirs[name];
            if (prevTheirsAt[name]) nextTheirsAt[name] = prevTheirsAt[name];
            else delete nextTheirsAt[name];
          }
          if (!unsent) myAt[name] = held; // and goes there (lookResends)
          continue; // ours is newer
        }
        changed[name] = v;
        if (t) myAt[name] = t;
        else delete myAt[name];
      } else if (same(v, state.settings[name]) && t > (myAt[name] || 0)) {
        myAt[name] = t;
      }
    } else if (differsFromTheirs) {
      changed[name] = name === 'customCss' ? sanitizeCustomCss(v) : v;
    }
  }
  Object.assign(state.settings, changed);
  const dropped = droppedSet(seen);
  for (const name of Object.keys(changed)) dropped.delete(name);
  for (const name of Object.keys(theirs)) dropped.delete(name);
  return {
    theirs: nextTheirs,
    mine: { ...seen?.mine, ...changed },
    at: myAt,
    theirsAt: nextTheirsAt,
    ...(dropped.size && { dropped: [...dropped].sort() }),
    ...(Object.keys(kept).length && { held: kept }),
    ...extraPart,
  };
}

// The user took back an unsent change that was newer than what another computer had set: that setting is theirs now.
// The browser's sync can be read again for it; the site only answers with what is new, so its value was kept (`held`).
// Returns the record to store with the changed state, or null.
function takeHeld(state, seen) {
  const local = lookOf(state.settings);
  const back = Object.entries(seen?.held || {}).filter(([name, { v, at }]) => STAMPED_SET.has(name) && LOOK[name](v)
    && same(local[name], seen.mine?.[name]) && at > (readTimes(seen.at)[name] || 0));
  if (!back.length) return null;
  const values = Object.fromEntries(back.map(([name, { v }]) => [name, v]));
  const times = Object.fromEntries(back.map(([name, { at }]) => [name, at]));
  Object.assign(state.settings, structuredClone(values));
  const { held, ...rest } = seen;
  const left = Object.fromEntries(Object.entries(held).filter(([name]) => !Object.hasOwn(values, name)));
  return { ...rest, theirs: { ...seen.theirs, ...values }, mine: { ...seen.mine, ...values }, at: { ...seen.at, ...times }, theirsAt: { ...seen.theirsAt, ...times },
    ...(Object.keys(left).length && { held: left }) };
}

function browserLook(look, extraKeys = [], times = {}) {
  let out = { ...look };
  delete out.setAt;
  const full = () => withSetAt(out, times);
  const size = () => jsonBytes(full());
  if (size() <= LOOK_ITEM_BYTES) return full();
  const extraLargest = extraKeys.filter((k) => Object.hasOwn(out, k)).sort((a, b) => jsonBytes(out[b]) - jsonBytes(out[a]) || a.localeCompare(b));
  for (const key of extraLargest) {
    if (size() <= LOOK_ITEM_BYTES) break;
    delete out[key];
  }
  if (size() <= LOOK_ITEM_BYTES) return full();
  delete out.customCss;
  const largestFirst = Object.keys(out).sort((a, b) => jsonBytes(out[b]) - jsonBytes(out[a]) || a.localeCompare(b));
  for (const key of largestFirst) {
    if (size() <= LOOK_ITEM_BYTES) break;
    delete out[key];
  }
  return full();
}

// What this computer changed in the look since that meeting.
const lookChanges = (state, seen) => Object.fromEntries(Object.entries(lookOf(state.settings)).filter(([name, v]) => !same(v, seen?.mine?.[name])));
// Stamped names unchanged locally whose time here is newer than the time stored remotely (missing or older there).
function lookResends(state, seen, remoteTimes, remoteExtra) {
  const out = {};
  const local = lookOf(state.settings);
  const myAt = readTimes(seen?.at);
  for (const name of STAMPED) {
    if (!Object.hasOwn(local, name)) continue;
    if (!same(local[name], seen?.mine?.[name])) continue;
    if (!(myAt[name] > 0)) continue;
    if ((remoteTimes[name] || 0) >= myAt[name]) continue;
    if (Object.hasOwn(remoteExtra, name)) continue;
    out[name] = local[name];
  }
  return out;
}

// Take what changed in the look the browser's sync holds. Returns null if nothing did, else the `lookSeen` record the
// caller must store in the same write as the changed state, as with pull(). With a sync code the look comes with the
// list: pullSite().
export async function pullLook(state) {
  if (!syncOn(state) || await syncCode()) return null;
  const { look, seen, stored, prior } = await readLook();
  if (!look) return null;
  const changed = !same(lookOf(look), seen?.theirs)
    || !same(extraLook(look), seen?.extra || {})
    || !same(readSetAt(look), readTimes(seen?.theirsAt));
  if (!changed) return null;
  const next = takeLook(state, look, seen, knownEdits(state, stored), prior);
  return same(next, seen) ? null : next;
}

// Send what this computer changed in the look. Not with every save: a slider saves many times a second, so the page
// calls this once things are quiet (newtab.js shareLook, through store.js sendLook). With a sync code it goes to the
// site with the list, and as with push() the answer may be a `syncSeen` record to store with the merged state.
// Otherwise it is written over what the browser's sync holds; what is there that this computer hasn't taken yet stays,
// and stays unseen, for pullLook.
export async function pushLook(state) {
  if (!syncOn(state)) return null;
  const code = await syncCode();
  if (code) return await siteAllowed() ? pushSite(state, code, true) : null;
  const { look, seen, stored } = await readLook();
  if (look && !seen) return null; // as rule 2: pullLook first
  const before = lookOf(look);
  const beforeExtra = extraLook(look);
  const beforeTimes = readSetAt(look);
  const rawBefore = withSetAt({ ...beforeExtra, ...before }, beforeTimes);
  const myAt = readTimes(seen?.at);
  const theirsAt = readTimes(seen?.theirsAt);
  const local = lookOf(state.settings);
  const parsedEdits = knownEdits(state, stored);
  const changed = lookChanges(state, seen);
  // What another computer set later, and this one hasn't taken in yet, is not written over: pullLook takes it.
  for (const name of Object.keys(changed)) {
    const edit = parsedEdits[name];
    if (edit && same(edit.v, local[name]) && beforeTimes[name] > Math.max(edit.at, theirsAt[name] || 0)) delete changed[name];
  }
  const changeTimes = { ...beforeTimes };
  for (const name of Object.keys(changed)) {
    if (STAMPED_SET.has(name)) {
      changeTimes[name] = editStamp(parsedEdits[name], local[name], myAt[name], Math.max(theirsAt[name] || 0, beforeTimes[name] || 0));
    }
  }
  const resends = lookResends(state, seen, beforeTimes, beforeExtra);
  const droppedPrev = droppedSet(seen);

  // Step 1: user's changes must never push other settings out when the change itself cannot fit.
  const remaining = { ...changed };
  const extraKeys = Object.keys(beforeExtra);
  let writing = rawBefore;
  if (Object.keys(remaining).length) {
    for (;;) {
      const merged = { ...beforeExtra, ...lookOf({ ...before, ...remaining }) };
      const attempt = browserLook(merged, extraKeys, changeTimes);
      const evictedChanges = Object.keys(remaining).filter((k) => !Object.hasOwn(attempt, k));
      if (!evictedChanges.length) {
        writing = attempt;
        break;
      }
      for (const k of evictedChanges) delete remaining[k];
      if (!Object.keys(remaining).length) {
        writing = rawBefore;
        break;
      }
    }
  }

  // Step 2: add resends (missing OR older timestamp remotely) and previously dropped keys ONLY if everything still fits with nothing removed.
  const candidateTimes = { ...changeTimes };
  const restoreKeys = [...new Set([...Object.keys(resends), ...droppedPrev])].sort();
  for (const name of restoreKeys) {
    if (Object.hasOwn(remaining, name)) continue;
    const isResend = Object.hasOwn(resends, name);
    if (Object.hasOwn(writing, name) && !isResend) continue;
    if (!Object.hasOwn(local, name) || !same(local[name], seen?.mine?.[name])) continue;
    if (STAMPED_SET.has(name) && Object.hasOwn(beforeExtra, name)) continue;
    const trialTimes = { ...candidateTimes };
    if (STAMPED_SET.has(name)) {
      if (myAt[name] > 0) trialTimes[name] = myAt[name];
      else if (beforeTimes[name] > 0) trialTimes[name] = beforeTimes[name];
      else continue;
    }
    const trialBase = { ...writing };
    delete trialBase.setAt;
    trialBase[name] = local[name];
    const trial = withSetAt(trialBase, trialTimes);
    if (jsonBytes(trial) <= LOOK_ITEM_BYTES) {
      writing = trial;
      if (STAMPED_SET.has(name) && trialTimes[name]) candidateTimes[name] = trialTimes[name];
    }
  }

  const writtenValid = lookOf(writing);
  const writtenExtra = extraLook(writing);
  const writtenTimes = readSetAt(writing);
  const sent = Object.fromEntries(Object.entries(remaining).filter(([name, v]) => Object.hasOwn(writtenValid, name) && same(writtenValid[name], v)));
  const restored = Object.fromEntries(restoreKeys.filter((name) => Object.hasOwn(writtenValid, name) && !Object.hasOwn(sent, name)).map((name) => [name, writtenValid[name]]));
  const applied = { ...sent, ...restored };
  const syncChanged = !same(writing, rawBefore);
  const nextAt = { ...myAt };
  for (const name of Object.keys(sent)) {
    if (STAMPED_SET.has(name) && writtenTimes[name]) nextAt[name] = writtenTimes[name];
  }
  const nextDropped = new Set(droppedPrev);
  for (const name of Object.keys(writtenValid)) nextDropped.delete(name);
  for (const name of Object.keys(before)) {
    if (!Object.hasOwn(writtenValid, name)) nextDropped.add(name);
  }
  const extraPart = Object.keys(writtenExtra).length ? { extra: writtenExtra } : {};
  const nextSeen = {
    theirs: lookOf({ ...seen?.theirs, ...applied }),
    mine: { ...seen?.mine, ...sent },
    at: nextAt,
    theirsAt: readTimes({ ...readTimes(seen?.theirsAt), ...buildSetAt(applied, writtenTimes) }),
    ...(nextDropped.size && { dropped: [...nextDropped].sort() }),
    ...extraPart,
  };
  if (syncChanged) await chrome.storage.sync.set({ look: writing });
  if (!same(nextSeen, stored.lookSeen)) await chrome.storage.local.set({ lookSeen: nextSeen, ...metBrowser(stored.lookCarried) });
  return null;
}

// ---------- notes and to-dos ----------
// The user's notes (notes.js) and to-dos (todos.js) follow them as the look does: through the browser's own sync, each
// in chunks like the list's (`notes` names n:<rev>:0 …, `todos` t:<rev>:0 …), or with a sync code in what is
// encrypted with the list. Each side keeps them as it last saw them synced (`notesSeen` and `todosSeen` { rev, n, notes }
// for the browser's sync, `syncSeen.notes` and `syncSeen.todos` for the site): a merge knows from them which side
// changed what (notes.js mergeNotes). Like the look they go when things are quiet (store.js sendLook), not with every
// save. The browser's sync carries no pictures: a picture is named there by a hash of itself, and comes back from this
// computer's own notes if it has it.
// ponytail: two computers writing the browser's sync in the same moment: the last write wins there, and the other's
// change comes back with its next write (it is still in its notes). The site has versions, so not there.
const browserIds = (data) => pictureId('', data);
const repeatList = (value) => todos.readRepeats(value) ?? undefined;
const havePictures = async (notes, key) => new Map(await Promise.all(picturesIn(notes).map(async (data) => [await pictureId(key, data), data])));
const KINDS = {
  notes: { prefix: 'n', seenKey: 'notesSeen', tooLong: 'notesTooLong', read: readSynced, out: (state) => synced(state.notes, browserIds),
    take: async (state, theirs, seen) => { state.notes = mergeNotes(state.notes, local(theirs, await havePictures(state.notes, '')), revsOf(seen)); } },
  todos: { prefix: 't', seenKey: 'todosSeen', tooLong: 'todosTooLong', read: todos.readSynced, out: (state) => todos.synced(state.todos),
    take: (state, theirs, seen, repeats) => { state.todos = todos.mergeTodos(state.todos, theirs, seen, repeats?.theirs, repeats?.seen); } },
};

// Take in what changed in the notes (or the to-dos, `kind`) the browser's sync holds. Returns null if nothing did, else
// the `notesSeen` (`todosSeen`) record to store in the same write as the changed state, as pull() does.
export async function pullNotes(state, kind = 'notes') {
  if (!syncOn(state) || await syncCode()) return null;
  const { prefix, seenKey, read, take } = KINDS[kind];
  const items = await chrome.storage.sync.get(null);
  const { [seenKey]: seen } = await chrome.storage.local.get(seenKey);
  if (!items[kind] || seen?.rev === items[kind].rev) return null;
  let theirs;
  try { theirs = read(JSON.parse(unpack(items, prefix, kind))); } catch {}
  if (!theirs) return null; // not all there yet, or not as Tabdial writes it
  const repeats = kind === 'todos' ? todos.readRepeats(items.todoRepeats) ?? undefined : undefined;
  await take(state, theirs, seen?.notes, { theirs: repeats, seen: seen?.repeats });
  return { ...items[kind], notes: theirs, ...(repeats && { repeats }) };
}

// Write the notes (or the to-dos) over what the browser's sync holds, if they changed. What another computer wrote there
// since this one last took it in is taken in first (the caller has: store.js sendLook), so nothing of it is written over.
export async function pushNotes(state, kind = 'notes') {
  if (!syncOn(state) || await syncCode()) return;
  const { prefix, seenKey, tooLong, out } = KINDS[kind];
  const { [seenKey]: seen } = await chrome.storage.local.get(seenKey);
  const { [kind]: meta } = await chrome.storage.sync.get(kind);
  if (meta && meta.rev !== seen?.rev) return; // not taken in yet
  const notes = await out(state);
  const repeats = kind === 'todos' ? todos.repeatsOf(state.todos) : undefined;
  const text = JSON.stringify(notes);
  if (same(notes, seen?.notes || []) && (kind !== 'todos' || same(repeats, seen?.repeats))) return;
  const rev = newRev();
  const items = pack(text, rev, prefix, kind);
  if (kind === 'todos') items.todoRepeats = repeats;
  try {
    await chrome.storage.sync.set(items);
    // what this one replaced, and what writes interrupted or overtaken a while ago left behind
    const mine = `${prefix}:`;
    const old = (k) => k.startsWith(mine) && !k.startsWith(`${mine}${rev}:`) && (k.startsWith(`${mine}${seen?.rev}:`) || revTime(k.slice(2)) < Date.now() - STALE_MS);
    await chrome.storage.sync.remove(Object.keys(await chrome.storage.sync.get(null)).filter(old));
    await chrome.storage.local.set({ [seenKey]: { rev, n: items[kind].n, notes, ...(repeats && { repeats }) } });
  } catch (err) {
    await chrome.storage.local.set({ syncError: refusal(err, tooLong) });
  }
}

// ---------- between browsers ----------
// The browser's own sync stops at the browser: Chrome's never reaches Firefox. With a sync code the list goes through
// nexuscortex.dev instead (tabdial/web/api/sync.js), and chrome.storage.sync carries only the code, so the same browser
// on the user's other computers joins by itself. The code is 25 letters and digits made here, 125 random bits. From it
// come, by HKDF, a credential that names the list on the site and an AES-GCM key that never leaves the browser, neither
// of which tells the other or the code: the site keeps a list it can't read, and whoever has the code has the list.
// There is no account, so no way back in without the code: lost with every browser that had it, the list on the site
// stays shut (each browser still has its own dials).
//
// The three rules above hold here too. The site stores a write only if it is based on the version it has; told that
// another browser wrote first, pushSite() merges that list into this one and sends the result, so here the last writer
// doesn't win. What is encrypted is { v, list, look, notes, todos, dues, repeats, stacks }, v being the version the write makes: the site
// can't pass an old list off as a newer one (team.js opened). `look` is the look as above, `notes` the notes, `todos`
// the to-dos, `dues` their due dates and `repeats` their repeat settings (todos.js forSite), `stacks` an index of the
// task cards (stacks-sync.js; each card's body is kept on its own, as a note's is); a list written by 0.4 (or, for
// `stacks`, by 1.1) has none of them, and then nothing is known of them (none is taken for deleted).
const SITE = 'https://nexuscortex.dev/api/tabdial/sync';
// The join page hands the code to Tabdial in Chrome and Edge (background.js), as it does an invite link.
export const codeLink = (code) => `https://nexuscortex.dev/tabdial/join/#${code}`;
const CHECK_EVERY = 60e3;
const LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // Crockford's base 32: no I, L, O or U

export const syncCode = async () => (await chrome.storage.sync.get('syncCode')).syncCode || null;

// Firefox asks the user before an extension sends their data anywhere (manifest: data_collection_permissions), and
// Settings does at the click that starts or enters a code. The code then reaches their other Firefoxes through
// Firefox's own sync, where nobody was asked: there the list waits until the code is confirmed in Settings. What goes:
// the credential, the list, and the dials' pictures (a thumbnail can be a picture of a page).
export const SYNC_DATA = { data_collection: ['authenticationInfo', 'bookmarksInfo', 'websiteContent'] };
export const siteAllowed = async () => !('data_collection' in await chrome.permissions.getAll()) || chrome.permissions.contains(SYNC_DATA);

// A code as typed, pasted, or in the link Settings gives: any case, any spacing, and O, I and L read as the digits
// they look like. Returns it as Tabdial writes it (XXXXX-XXXXX-XXXXX-XXXXX-XXXXX), or null.
export function parseCode(text) {
  const s = String(text ?? '').trim().replace(/^https?:[^#]*#/, '').toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return s.length === 25 && [...s].every((c) => LETTERS.includes(c)) ? s.match(/.{5}/g).join('-') : null;
}

const B64 = { alphabet: 'base64url', omitPadding: true };
const bytes = (text) => new TextEncoder().encode(text);

async function keysOf(code) {
  const secret = await crypto.subtle.importKey('raw', bytes(code.replaceAll('-', '')), 'HKDF', false, ['deriveBits']);
  const part = async (info) => new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: bytes(info) }, secret, 256))
    .toBase64(B64);
  return { credential: await part('Tabdial sync credential'), key: await part('Tabdial sync key') };
}

export const syncSpaceOf = async (code) => {
  const parsed = parseCode(code);
  return parsed ? (await keysOf(parsed)).credential : null;
};

// The list no longer travels in the browser's sync: left there, a later "Stop" would bring back what it held.
const leaveBrowserSync = async () => chrome.storage.sync.remove(Object.keys(await chrome.storage.sync.get(null))
  .filter((k) => ['meta', 'notes', 'todos', 'todoRepeats'].includes(k) || /^[cnt]:/.test(k)));

// What is remembered of this code's pictures (at the end): those the site didn't have, and that it had no room.
const forgetPictureWaits = async () => {
  await forgetMisses(OWN_MISSES);
  await chrome.storage.local.remove('syncFullWait');
};

export const clearSiteSeen = async () => {
  await forgetPictureWaits();
  const { syncSeen } = await chrome.storage.local.get('syncSeen');
  if (syncSeen?.space) {
    await carrySiteLook();
    await chrome.storage.local.remove('syncSeen');
  }
};

// Handle a chrome.storage.sync change to syncCode on an open tab. Switching codes is left to pullSite(), whose
// !seen check drops stale names only once the new space is actually reached, so a brief C -> D -> C keeps both
// syncSeen and pending picture names. Only when the code is gone and own groups carry pic/ico do we drop the site
// baseline and clear them. Returns true when the caller should save and redraw.
export async function syncCodeChanged(state, { oldValue, newValue }) {
  if (!oldValue || newValue || oldValue === newValue) return false;
  if (await syncCode()) return false;
  await forgetPictureWaits();
  await carrySiteLook();
  const own = ownGroups(state.groups);
  if (!own.flatMap(dialsOf).some((d) => 'pic' in d || 'ico' in d)) return false;
  await clearSiteSeen();
  if (await syncCode()) return false;
  return clearMediaRefs(own);
}

// "stopped": the list was deleted from another of the user's browsers ("Stop everywhere"). This browser keeps its dials
// and goes back to the browser's own sync. Unfetched pic/ico names from the stopped code can never be resolved again.
const stopped = async (err, state) => {
  if (err.code === 'stopped') {
    await chrome.storage.sync.remove(['syncCode', 'syncCodeHere']);
    await clearSiteSeen();
    if (state) clearMediaRefs(ownGroups(state.groups));
  }
  throw err;
};

// Settings, "Sync between browsers": a new code, with this browser's list as the first one stored under it. The code is
// kept only once the site has the list, so a code Settings shows always opens one.
export async function startSync(state) {
  const code = Array.from(crypto.getRandomValues(new Uint8Array(25)), (b) => LETTERS[b & 31]).join('').match(/.{5}/g).join('-');
  const { credential, key } = await keysOf(code);
  const list = await siteList(state, key);
  const look = lookOf(state.settings);
  const known = knownEdits(state, await chrome.storage.local.get(EDIT_RECORDS));
  const now = Math.max(1, Date.now());
  const startAt = Object.fromEntries(STAMPED.filter((name) => Object.hasOwn(look, name)).map((name) => [name, same(known[name]?.v, look[name]) ? known[name].at : now]));
  const lookPayload = withSetAt(look, startAt);
  const { index: notes, bodies } = await siteNotes(state, key);
  const todo = todos.synced(state.todos);
  const repeats = todos.repeatsOf(state.todos);
  const { stacks, index: stacksIndex } = await siteStacks(key, []);
  const { version, missing = [] } = await ask('write', { credential, version: 0, payload: await seal(key, { v: 1, list, look: lookPayload, notes, ...todos.forSite(todo, repeats), stacks: stacksIndex }), pictures: named(list, notes, bodies, stacksIndex) }, SITE);
  // The time too: this page hears of its own new code (newtab.js) and needn't ask the site for what it just sent.
  await chrome.storage.local.set({ syncSeen: { space: credential, version, lookKeys: LOOK_KEY_COUNT, list, look: { theirs: look, mine: look, at: startAt, theirsAt: startAt }, notes, todos: todo, todoRepeats: repeats, stacks: stacksIndex, stacksBase: stacks }, syncCheckedAt: Date.now(), syncError: '', syncWanted: missing, syncStacksPending: [] });
  await chrome.storage.sync.set({ syncCode: code, syncCodeHere: code }); // the second for pullSite, on the user's other computers
  await leaveBrowserSync();
  return code;
}

// Settings, or the link another browser's Settings gave: sync this browser with that code. The caller then asks the site
// (store.js syncSite), which merges the list there with this browser's, or forgets a code the site has no list for.
export async function useCode(text) {
  const code = parseCode(text);
  if (!code) throw new Error(t('syncCodeInvalid'));
  await forgetPictureWaits();
  await chrome.storage.local.set({ syncCheckedAt: Date.now() }); // as in startSync
  await chrome.storage.sync.set({ syncCode: code });
}

// Settings: stop here (this browser, and through its own sync the same browser on the user's other computers), or
// everywhere: then the list is deleted from the site, and the other browsers stop when they next ask for it. Every
// browser keeps its dials.
export async function stopSync(everywhere, state) {
  const code = await syncCode();
  if (code && everywhere) await ask('delete', { credential: (await keysOf(code)).credential }, SITE);
  await chrome.storage.sync.remove(['syncCode', 'syncCodeHere']);
  await chrome.storage.local.remove('syncStacksPending');
  await clearSiteSeen();
  if (state) clearMediaRefs(ownGroups(state.groups));
}

// The site has lost the list (`none`), or lost it and another browser stored its own again (its version is behind ours).
// What this browser saw there last is then no base for a merge: what the other one never had would look deleted. The
// look keeps its record, with its times: as new, it would win over what another computer set later.
const startOver = ({ space, look }) => ({ space, version: 0, lookKeys: LOOK_KEY_COUNT, list: '', ...(look && { look }) });

// Ask the site for the list: at most once a minute per computer unless `now`, and never while a page is loading
// (store.js syncSite). Returns null if there was nothing new, else the `syncSeen` record to store with the changed
// state, as pull() does. A browser new to the code keeps its own dials and adds the list's (rule 2).
// "none", no list and never one: from a browser new to the code, the code is wrong, and forgotten. From one that has
// synced with it, the site has lost the list: this browser's is sent again by the save that follows (version 0).
export async function pullSite(state, now = false) {
  const code = syncOn(state) && await syncCode();
  if (!code || !(await siteAllowed())) return null;
  const { syncSeen: sent, syncCheckedAt = 0 } = await chrome.storage.local.get(['syncSeen', 'syncCheckedAt']);
  const { credential, key } = await keysOf(code);
  const prevSeen = viaSite(sent, credential);
  // Taken in by a version that knew fewer settings: read it again whole. Until then pushSite doesn't write either.
  const staleLookKeys = Boolean(prevSeen) && prevSeen.lookKeys !== LOOK_KEY_COUNT;
  if (!now && Date.now() - syncCheckedAt < CHECK_EVERY) return null;
  await chrome.storage.local.set({ syncCheckedAt: Date.now() });
  const answer = await ask('read', { credential, version: staleLookKeys ? 0 : (prevSeen?.version || 0) }, SITE).catch(async (err) => {
    if (err.code !== 'none') return stopped(err, state);
    if (!prevSeen) {
      await chrome.storage.sync.remove(['syncCode', 'syncCodeHere']);
      await clearSiteSeen();
      clearMediaRefs(ownGroups(state.groups));
      throw err;
    }
    await chrome.storage.local.set({ syncSeen: startOver(prevSeen) });
    return {};
  });
  if (!answer.payload) return null;
  const { list, look, notes, todos: rows, dues, repeats: payloadRepeats, stacks: stackRows } = await opened(key, answer);
  const repeats = repeatList(payloadRepeats);
  const todo = todos.fromSite(rows, dues, repeats);
  // Read again: while the site was answering, a save may have sent this browser's list, or been given this very one.
  let seen = viaSite((await chrome.storage.local.get('syncSeen')).syncSeen, credential);
  if (seen && seen.version === prevSeen?.version && answer.version < seen.version) seen = startOver(seen);
  const needUpgradeRead = Boolean(seen) && seen.lookKeys !== LOOK_KEY_COUNT;
  if (!needUpgradeRead && seen?.version >= answer.version) return null;
  const sameVersionUpgrade = needUpgradeRead && seen.version === answer.version;
  const { lookEdits, ...records } = await chrome.storage.local.get(['lookEdits', 'lookSeen', 'lookCarried']);
  // First meeting, with a code made in this same browser: what is there grew out of the look its computers share
  // already, so it is met as the next version of that. One that was entered here holds another browser's look, and
  // this one keeps its own: a change of it not sent yet keeps its time, for when the code is given up.
  const sharedHere = !seen && (await chrome.storage.sync.get('syncCodeHere')).syncCodeHere === code;
  if (!seen) {
    const carried = carriedLook({ ...records, syncSeen: sent });
    Object.assign(records, carried);
    if (!sharedHere) Object.assign(carried, keptEdits(state, records, lookEdits));
    if (Object.keys(carried).length) await chrome.storage.local.set(carried);
  }
  const edits = knownEdits(state, { lookEdits, ...records, syncSeen: sent });
  const lookBase = seen ? seen.look : sharedHere ? sharedBefore(records.lookSeen, records.lookCarried?.theirs && records.lookCarried) : undefined;
  if (!sameVersionUpgrade) {
    const unsent = seen ? await siteList(state, key) !== seen.list : ownGroups(state.groups).some((g) => g.dials.length);
    // No baseline for this space means any local pic/ico names belong to a previous space and must not enter it.
    if (!seen) clearMediaRefs(ownGroups(state.groups));
    const { stacks } = await loadStacks();
    const have = await picturesOf(ownGroups(state.groups), key, state.notes, stacks);
    // Check synchronously again after awaiting stacks and picture hashes in case the user edited a dial meanwhile.
    const changedNow = seen ? !sameListNow(ownGroups(state.groups), seen.list, invertPictures(have)) : ownGroups(state.groups).some((g) => g.dials.length);
    if (unsent || changedNow) mergeList(state, list, have, seen?.list);
    else applyList(state, list, have);
    if (!seen) await leaveBrowserSync();
    return { space: credential, version: answer.version, lookKeys: LOOK_KEY_COUNT, list, look: look ? takeLook(state, look, lookBase, edits) : seen?.look,
      notes: takeNotes(state, notes, seen?.notes, have), todos: takeTodos(state, todo, seen?.todos, repeats, seen?.todoRepeats), ...((repeats || seen?.todoRepeats) && { todoRepeats: repeats || seen.todoRepeats }),
      ...await takeStacks(stackRows, seen, have) };
  }
  return { ...seen, lookKeys: LOOK_KEY_COUNT, look: look ? takeLook(state, look, seen?.look, edits) : seen?.look };
}

// Send the list to the site if it changed. A failure is kept for Settings to show, and the next save or new tab tries
// again. Told that another browser wrote first, merge its list into this one (rule 1) and send that: the record
// returned then, and only then, is for the caller to store in the same write as the merged state. Stored on its own,
// it would say this browser has a list it could still lose by closing.
// `withLook` (pushLook): what this browser changed in the look goes too, and is reason enough to write. Every write
// carries the look as the site last had it, so a save that sends only the list doesn't drop it.
async function pushSite(state, code, withLook = false) {
  const { credential, key } = await keysOf(code);
  let seen = viaSite((await chrome.storage.local.get('syncSeen')).syncSeen, credential);
  if (!seen) return null; // rule 2: pullSite() merges first
  const taken = takeHeld(state, seen.look);
  if (taken) seen = { ...seen, look: taken };
  let merged = Boolean(taken);
  try {
    // ponytail: three tries. Two browsers writing over each other for longer are settled by the next save.
    for (let tries = 3; tries--;) {
      const needsUpgradeRead = seen.lookKeys !== LOOK_KEY_COUNT;
      const list = await siteList(state, key);
      const parsedEdits = knownEdits(state, await chrome.storage.local.get(EDIT_RECORDS));
      // The look waits until things are quiet. What has a time goes along with any write, though: without it, the site
      // would get the value from before the change, and lose a newer one of another computer.
      const unsent = lookChanges(state, seen.look);
      const changed = withLook ? unsent : Object.fromEntries(Object.entries(unsent).filter(([name]) => STAMPED_SET.has(name)));
      const myAt = readTimes(seen.look?.at);
      const theirsAt = readTimes(seen.look?.theirsAt);
      const extra = seen.look?.extra && Object.keys(seen.look.extra).length ? seen.look.extra : {};
      const resends = withLook ? lookResends(state, seen.look, theirsAt, extra) : {};
      const toSend = { ...resends, ...changed };
      const { index, bodies } = await siteNotes(state, key);
      const notes = withLook ? index : seen.notes; // as the site last had them, else
      const todo = withLook ? todos.synced(state.todos) : seen.todos;
      const repeats = withLook ? todos.repeatsOf(state.todos) : seen.todoRepeats;
      const { stacks, pending: heldStacks, index: stacksIndex } = await siteStacks(key); // task cards go with every write, not only the look's
      if (!needsUpgradeRead && list === seen.list && !(withLook && Object.keys(toSend).length) && same(notes, seen.notes) && same(todo, seen.todos) && same(repeats, seen.todoRepeats) && same(stacksIndex, seen.stacks ?? [])) break;
      const writeTimes = { ...theirsAt };
      for (const name of Object.keys(resends)) {
        if (myAt[name] > 0) writeTimes[name] = myAt[name];
      }
      for (const name of Object.keys(changed)) {
        if (STAMPED_SET.has(name)) writeTimes[name] = editStamp(parsedEdits[name], changed[name], myAt[name], theirsAt[name]);
      }
      const validLook = lookOf({ ...seen.look?.theirs, ...toSend });
      const look = withSetAt({ ...extra, ...validLook }, writeTimes);
      const pictures = named(list, notes, bodies, stacksIndex); // this browser's bodies too, so the site keeps what a later write names
      const answer = needsUpgradeRead
        ? await ask('read', { credential, version: 0 }, SITE).catch((err) => {
          if (err.code === 'none') return { version: 0 };
          return stopped(err, state);
        })
        : await ask('write', { credential, version: seen.version, payload: await seal(key, { v: seen.version + 1, list, look, ...(notes && { notes }), ...(todo && todos.forSite(todo, repeats)), stacks: stacksIndex }), pictures }, SITE).catch((err) => {
          if (err.code === 'conflict') return err.answer;
          if (err.code === 'none') return { version: 0 }; // the site has lost the list: store it again
          return stopped(err, state);
        });
      if (answer.version === 0) seen = { space: credential, version: 0, lookKeys: LOOK_KEY_COUNT, list: '', look: seen.look, notes: seen.notes, todos: seen.todos, todoRepeats: seen.todoRepeats, ...(seen.stacksBase && { stacksBase: seen.stacksBase }) };
      else if (answer.payload) {
        if (answer.version < seen.version) seen = startOver(seen);
        const { list: theirs, look: theirLook, notes: theirNotes, todos: theirRows, dues, repeats: theirPayloadRepeats, stacks: theirStacks } = await opened(key, answer);
        const theirRepeats = repeatList(theirPayloadRepeats);
        const theirTodos = todos.fromSite(theirRows, dues, theirRepeats);
        const have = await picturesOf(ownGroups(state.groups), key, state.notes, stacks);
        mergeList(state, theirs, have, seen.list);
        merged = true;
        seen = { space: credential, version: answer.version, lookKeys: LOOK_KEY_COUNT, list: theirs, look: theirLook ? takeLook(state, theirLook, seen.look, knownEdits(state, await chrome.storage.local.get(EDIT_RECORDS))) : seen.look,
          notes: takeNotes(state, theirNotes, seen.notes, have), todos: takeTodos(state, theirTodos, seen.todos, theirRepeats, seen.todoRepeats), ...((theirRepeats || seen.todoRepeats) && { todoRepeats: theirRepeats || seen.todoRepeats }),
          ...await takeStacks(theirStacks, seen, have) };
      } else {
        const nextAt = { ...myAt };
        for (const name of Object.keys(changed)) {
          if (STAMPED_SET.has(name) && writeTimes[name]) nextAt[name] = writeTimes[name];
        }
        const nextTheirsAt = readSetAt(look);
        const extraPart = Object.keys(extra).length ? { extra } : {};
        seen = { space: credential, version: answer.version, lookKeys: LOOK_KEY_COUNT, list, look: { theirs: validLook, mine: { ...seen.look?.mine, ...changed }, at: nextAt, theirsAt: nextTheirsAt, ...extraPart }, notes, todos: todo, ...(repeats && { todoRepeats: repeats }), stacks: stacksIndex, stacksBase: sentStacks(stacks, heldStacks, seen.stacksBase) };
        if (!merged) await chrome.storage.local.set({ syncSeen: seen });
        if (answer.missing?.length) await want(answer.missing);
      }
    }
    await chrome.storage.local.set({ syncError: '' });
  } catch (err) {
    await chrome.storage.local.set({ syncError: err.message });
  }
  return merged ? seen : null;
}

// How much of the room sync has this browser's list, look and notes take: with a sync code, what the site keeps for a
// code (tabdial/web/api/sync.js MAX_PAYLOAD and MAX_PICTURES; worked out here from what would be sent, so close to,
// not exactly, what the site holds), else what the browser's own sync allows an extension. Settings shows it.
const SITE_TEXT = 200_000;
const SITE_PICTURES = 9_000_000;
const sealedLength = (chars) => Math.ceil((chars + 28) * 4 / 3); // AES-GCM's iv and tag, in base64
export async function usage(state) {
  const code = await syncCode();
  if (!code) return { browser: await chrome.storage.sync.getBytesInUse(null), most: chrome.storage.sync.QUOTA_BYTES || 102_400 };
  const { key } = await keysOf(code);
  const list = await siteList(state, key);
  const { index: notes, bodies } = await siteNotes(state, key);
  const { stacks, index: stacksIndex } = await siteStacks(key);
  const have = await picturesOf(ownGroups(state.groups), key, state.notes, stacks);
  const pictures = named(list, notes, bodies, stacksIndex).reduce((sum, id) => sum + (have.has(id) ? sealedLength(JSON.stringify(have.get(id)).length) : 0), 0);
  const text = sealedLength(new TextEncoder().encode(JSON.stringify({ v: 1, list, look: lookOf(state.settings), notes, ...todos.forSite(todos.synced(state.todos), state.todos), stacks: stacksIndex })).length);
  return { text, textMost: SITE_TEXT, pictures, picturesMost: SITE_PICTURES };
}

// ---------- pictures ----------
// With a sync code, a dial's thumbnail and its site's icon go with it (the icon is put in by a browser that has it:
// newtab.js keepIcons). Not in the list, which would grow past what the site takes: each picture is kept by the site on
// its own, encrypted with the list's key, under an id that is a hash of the picture and that key. So a picture is sent
// once however many dials show it, and the site can tell neither what it shows nor whose icon it is. The list names
// the ids (siteList). A browser sends the pictures the site says it lacks (sendPictures) and fetches the ones it
// lacks itself (fetchPictures); a list is never held back for its pictures. A team's groups take their pictures to
// its members the same way, with the team's key (team.js), which is what the exports here are for.
export const isPicture = (ref) => /^[\w-]{22}$/.test(ref || ''); // a picture's id
const MAX_PICTURE = 300_000; // characters once encrypted: what the site takes
export const MAX_DATA = 200_000; // characters of a picture that fits that. A larger one stays in this browser, unnamed.
const BATCH = 40; // pictures in one request, as the site allows
const MAX_SENT = 900_000; // characters of pictures in one request

const ids = new Map(); // key → picture → id
async function pictureId(key, data) {
  if (!ids.has(key)) ids.set(key, new Map());
  const known = ids.get(key);
  if (!known.has(data)) known.set(data, new Uint8Array(await crypto.subtle.digest('SHA-256', bytes(`${key}\n${data}`))).subarray(0, 16).toBase64(B64));
  return known.get(data);
}

// What the site is told of a dial's thumbnail and of its icon: each the id of a picture, or nothing. A thumbnail that
// is a link is that link. A picture the dial was given by name and this browser hasn't fetched yet (pic, ico) goes on
// being named.
export async function refs(d, key) {
  const ref = (data, named) => (!data ? named || '' : !data.startsWith('data:') ? data : data.length > MAX_DATA ? '' : pictureId(key, data));
  return [await ref(d.image, d.pic), await ref(d.icon?.startsWith('data:') && d.icon, d.ico)];
}

// The notes as the site keeps them (notes.js forSite): an index in the list, each body and picture kept on its own as
// a dial's picture is, under its id; one too big for that is left out (a picture) or stays in the index (a body).
const siteId = (key) => (data) => (data.length > MAX_DATA ? '' : pictureId(key, data));
const siteNotes = (state, key) => forSite(state.notes, siteId(key), siteId(key));

// The task cards (stacks-sync.js) as the site keeps them: an index in the encrypted payload and each card's body on its
// own, as a note's is. `syncStacksPending` names the bodies of cards the site has and this browser hasn't fetched yet
// (fetchPictures): a write goes on naming them, so it never takes them away.
const stacksPending = async () => (await chrome.storage.local.get('syncStacksPending')).syncStacksPending || [];
async function siteStacks(key, pending) {
  const { stacks } = await loadStacks();
  pending ??= await stacksPending();
  return { stacks, pending, ...await forSiteStacks(stacks, pending, siteId(key)) };
}

// What to remember of the cards after a write: the cards as sent, except those whose newer version is still to be
// fetched (`pending`), which keep the version the two last met with, the one that newer version is a change of.
const sentStacks = (stacks, pending, base) => {
  const held = new Set(pending.map((p) => p.id));
  return [...stacks.filter((s) => !held.has(s.id)), ...(base || []).filter((s) => held.has(s.id))];
};

// Take in the task cards a payload names (`rows`; none from 1.1: then nothing changes, and the next write sends this
// browser's), merged into this browser's against `seen.stacksBase`, the cards as the two last met. A card whose body
// isn't here yet is left as it is and named in `syncStacksPending`, for fetchPictures. Returns what to remember of them.
async function takeStacks(rows, seen, have) {
  const index = readSyncedStacks(rows);
  if (!index) return seen?.stacksBase ? { stacksBase: seen.stacksBase } : {};
  const { resolved, pending } = resolveSyncedStacks(index, have);
  const held = new Set(pending.map((p) => p.id));
  const base = seen?.stacksBase ?? null;
  const { stacks: mine } = await loadStacks();
  if (!sameStackList(mine, mergeHeld(mine, resolved, base, held))) await saveStacks((draft) => mergeHeld(draft, resolved, base, held));
  await chrome.storage.local.set({ syncStacksPending: pending });
  return { stacks: index, stacksBase: [...resolved, ...(base || []).filter((s) => held.has(s.id))] };
}

// Cards whose bodies fetchPictures brought (`bodies`: id → body) merged in the same way; returns whether any card changed.
async function takeFetchedStacks(credential, pending, bodies) {
  const { resolved } = resolveSyncedStacks(pending.filter((p) => bodies.has(p.body)).map((p) => [p.id, p.at, p.body]), bodies);
  const ids = new Set(resolved.map((s) => s.id));
  const seenNow = async () => viaSite((await chrome.storage.local.get('syncSeen')).syncSeen, credential);
  const base = (await seenNow())?.stacksBase ?? null;
  const merge = (mine) => mergeHeld(mine, resolved, base, new Set(mine.filter((s) => !ids.has(s.id)).map((s) => s.id)));
  const { stacks: mine } = await loadStacks();
  const changed = !sameStackList(mine, merge(mine));
  if (changed) await saveStacks(merge);
  const seen = await seenNow(); // read again: a save may have stored a record meanwhile
  await chrome.storage.local.set({ syncStacksPending: pending.filter((p) => !bodies.has(p.body)),
    ...(seen && { syncSeen: { ...seen, stacksBase: [...(seen.stacksBase || []).filter((s) => !ids.has(s.id)), ...resolved] } }) });
  return changed;
}

// Take in the notes a payload holds (none from 0.4: then nothing changes), the pictures `have` has put back; returns
// what to remember of them.
function takeNotes(state, theirs, seen, have) {
  const notes = readSynced(theirs);
  if (!notes) return seen;
  state.notes = mergeNotes(state.notes, local(notes, have), revsOf(seen));
  return notes;
}

// The same for the to-dos.
function takeTodos(state, theirs, seen, theirRepeats, seenRepeats) {
  const rows = todos.readSynced(theirs);
  if (!rows) return seen;
  state.todos = todos.mergeTodos(state.todos, rows, seen, theirRepeats, seenRepeats);
  return rows;
}

// The list as the site keeps it: as listJson, and after each dial's title its thumbnail and then its icon (refs), left
// off at the end where there is none.
async function siteList(state, key) {
  const item = async (d) => {
    if (d.dials) return [d.id, d.name, await Promise.all(d.dials.map(item))];
    const row = [d.id, d.url, d.title, ...await refs(d, key)];
    while (row.length > 3 && !row.at(-1)) row.pop();
    return row;
  };
  return JSON.stringify(await Promise.all(ownGroups(state.groups).map(async (g) => [g.id, g.name, await Promise.all(g.dials.map(item))])));
}

// The ids of the pictures a list names, and the bodies and pictures of its notes (index, and the bodies this browser has),
// and the bodies of its task cards (their index).
const named = (list, notes, bodies = new Map(), stacksIndex = []) => [...new Set(JSON.parse(list).flatMap(([, , ds]) => ds.flatMap((d) => (Array.isArray(d[2]) ? d[2] : [d])))
  .flatMap((d) => d.slice(3)).concat(namedBy(notes, bodies), namedByStacks(stacksIndex)).filter(isPicture))];

// The pictures this browser has in these groups, and the bodies and pictures of these notes and task cards, by id.
export async function picturesOf(groups, key, notes = [], stacks = []) {
  const have = await havePictures(notes, key);
  for (const [id, text] of notes.length ? (await forSite(notes, siteId(key), siteId(key))).bodies : []) have.set(id, text);
  for (const [id, text] of stacks.length ? (await forSiteStacks(stacks, [], siteId(key))).bodies : []) have.set(id, text);
  for (const d of groups.flatMap(dialsOf)) {
    for (const data of [d.image, d.icon]) if (data?.startsWith('data:')) have.set(await pictureId(key, data), data);
  }
  return have;
}

// A dial as the site has it gets the pictures it names from those this browser has. A thumbnail named by anything but
// an id is a link, taken as it is; an icon is only ever a picture. What isn't here yet stays named.
export function withPictures(d, have) {
  for (const [name, field] of [['pic', 'image'], ['ico', 'icon']]) {
    const ref = d[name];
    if (!ref) continue;
    if (have.has(ref)) d[field] = have.get(ref);
    else if (isPicture(ref)) continue;
    else if (name === 'pic') d[field] = ref;
    delete d[name];
  }
}

const want = async (missing) => chrome.storage.local.set({ syncWanted: [...new Set([...(await chrome.storage.local.get('syncWanted')).syncWanted || [], ...missing])] });

// Send the pictures the site said it lacks (`syncWanted`, from a write's answer). Not in the queue of saves (store.js):
// many pictures take a while. What couldn't go stays wanted, for the next save or new tab. `full`: the list's pictures
// have reached what the site keeps for it, and the rest stay in this browser: `syncFull` says so, for Settings and the
// notes drawer, until a put fits again.
// Every write is told again what the site lacks, so once it is full the pictures wait (`syncFullWait`: { space, until,
// held, texts }) instead of going up with each save to be refused: for FULL_WAIT, or until this browser has fewer
// characters of pictures (`held`) than when last looked at, as one deleted, sent or not, may have made room. The bodies
// of notes and task cards, small enough to fit where a picture doesn't, go meanwhile, until one is refused too (`texts`).
const FULL_WAIT = 6 * 3600_000;
const isText = (data) => !data.startsWith('data:');
let sendingPictures = null;
export function sendPictures(state) {
  return sendingPictures ??= (async () => {
    const { syncWanted = [], syncFullWait } = await chrome.storage.local.get(['syncWanted', 'syncFullWait']);
    const code = syncWanted.length && syncOn(state) && await syncCode();
    if (!code || !(await siteAllowed())) return;
    const { credential, key } = await keysOf(code);
    const have = await picturesOf(ownGroups(state.groups), key, state.notes, (await loadStacks()).stacks);
    const held = [...have.values()].reduce((sum, data) => (isText(data) || data.length > MAX_DATA ? sum : sum + data.length), 0);
    const left = syncFullWait?.space === credential ? syncFullWait.until - Date.now() : 0;
    const wait = left > 0 && left <= FULL_WAIT && held >= syncFullWait.held ? { ...syncFullWait, held } : null;
    if (wait && held > syncFullWait.held) await chrome.storage.local.set({ syncFullWait: wait });
    const waiting = wait ? syncWanted.filter((id) => have.has(id) && (wait.texts || !isText(have.get(id)))) : [];
    await sendBatches(key, have, syncWanted.filter((id) => !waiting.includes(id)),
      async (pictures) => {
        const answer = await ask('put', { credential, pictures }, SITE);
        if (answer.full) await chrome.storage.local.set({ syncFull: true, syncFullWait: wait ? { ...wait, texts: true } : { space: credential, until: Date.now() + FULL_WAIT, held, texts: false } });
        else if (!wait) {
          await chrome.storage.local.set({ syncFull: false });
          await chrome.storage.local.remove('syncFullWait');
        }
        return answer;
      }, (rest) => chrome.storage.local.set({ syncWanted: [...waiting, ...rest] }));
  })().finally(() => { sendingPictures = null; });
}

// Those of `wanted` that `have` has, encrypted and sent a request at a time: `put` sends one and answers as the site
// did, `left` is told what is still wanted after each.
export async function sendBatches(key, have, wanted, put, left) {
  for (wanted = wanted.filter((id) => have.has(id)); ;) {
    const pictures = {};
    const taken = [];
    for (let size = 0; taken.length < wanted.length && Object.keys(pictures).length < BATCH;) {
      const id = wanted[taken.length];
      const sealed = await seal(key, have.get(id));
      if (sealed.length <= MAX_PICTURE && size && size + sealed.length > MAX_SENT) break;
      taken.push(id);
      if (sealed.length > MAX_PICTURE) continue;
      pictures[id] = sealed;
      size += sealed.length;
    }
    const { full } = Object.keys(pictures).length ? await put(pictures) : {};
    wanted = full ? [] : wanted.slice(taken.length);
    await left(wanted);
    if (!wanted.length) return;
  }
}

// Fetch the pictures the list names that this browser doesn't have (withPictures left them named). Returns whether
// any came: the caller stores the state. One the site doesn't have yet (the browser that named it is still sending
// it) is asked for again with the next new tab, and from its second miss on less and less often (picmiss.js), unless the
// user asked (`always`).
// A note's body and pictures come the same way: the body first, then the pictures it names. So do the bodies of the task
// cards the list named and this browser lacked (`syncStacksPending`), which are merged into its own; that counts as
// something coming only if a card changed.
export async function fetchPictures(state, fetched = null, always = false) {
  const waiting = () => ownGroups(state.groups).flatMap(dialsOf).filter((d) => d.pic || d.ico);
  const pending = await stacksPending();
  const code = (waiting().length || namedIn(state.notes).length || pending.length) && syncOn(state) && await syncCode();
  if (!code || !(await siteAllowed())) return false;
  const { credential, key } = await keysOf(code);
  const stacks = { wanted: pending.map((p) => p.body), have: new Map() };
  const { syncSeen } = await chrome.storage.local.get('syncSeen');
  const misses = await pictureMisses(OWN_MISSES, { space: credential, version: viaSite(syncSeen, credential)?.version, always, current: async () => await syncCode() === code });
  let got = false;
  try {
    while (await fetchInto(waiting(), key, (asked) => ask('get', { credential, ids: asked }, SITE), state.notes, stacks, fetched, misses)) got = true;
  } finally {
    await misses.keep().catch(() => {});
  }
  return (stacks.have.size && await takeFetchedStacks(credential, pending, stacks.have)) || got;
}

// `get` asks the site for some of the pictures these dials (and notes) name; one that isn't what its id says is left out.
// `stacks` ({ wanted: ids of task card bodies, have: Map filled with those that came }) asks for those bodies too.
// When `fetched` (Map) is given, every verified entry is recorded in it so store.js can patch the freshest stored state.
// With `misses` (picmiss.js pictureMisses), the ids it says to skip aren't asked for, and it is told which came and which
// the site has none of: only an answer with nothing in it says so. One that can't be read is no miss, as it may stand
// for others that didn't fit the answer.
export async function fetchInto(waiting, key, get, notes = [], stacks = { wanted: [], have: new Map() }, fetched = null, misses = null) {
  let got = false;
  const bodies = new Set(stacks.wanted.filter((id) => !stacks.have.has(id)));
  for (let asking = [...new Set(waiting.flatMap((d) => [d.pic, d.ico]).concat(namedIn(notes), [...bodies]).filter((id) => isPicture(id) && !misses?.skip(id)))]; asking.length;) {
    const { pictures } = await get(asking.slice(0, BATCH));
    if (!Object.keys(pictures).length) misses?.missed(asking.slice(0, BATCH));
    const have = new Map();
    for (const [id, sealed] of Object.entries(pictures)) {
      const data = await unseal(key, sealed).catch(() => null);
      if (typeof data === 'string' && await pictureId(key, data) === id) have.set(id, data);
    }
    misses?.came([...have.keys()]);
    if (!have.size) asking = asking.slice(BATCH); // the site has none of these yet
    else {
      if (fetched) for (const [id, data] of have) if (!bodies.has(id)) fetched.set(id, data);
      const images = new Map([...have].filter(([, data]) => data.startsWith('data:image/'))); // a note's body is text
      waiting.forEach((d) => withPictures(d, images));
      fill(notes, have);
      for (const id of bodies) if (have.has(id)) stacks.have.set(id, have.get(id));
      if ([...have.keys()].some((id) => !bodies.has(id))) got = true; // a card's body has nothing more to fetch
      asking = asking.filter((id) => !have.has(id)); // those left may only not have fitted the answer: asked again
    }
  }
  return got;
}
