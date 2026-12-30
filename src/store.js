// All state lives in chrome.storage.local under one key; images are stored inline as data URLs
// (the extension has unlimitedStorage). The dial list is also mirrored to Chrome sync or, with a sync code, to
// nexuscortex.dev (sync.js). Team groups (team.js) sit among the user's own groups, but only the user's own groups are
// synced, copied daily and backed up.
import { pull, push, pullSite, pullLook, pushLook, pullNotes, pushNotes, syncCode, clearMediaRefs, sendPictures, fetchPictures, NEW_LOOK, hasResendLook, nextLookEdits, carriedLook, metBrowser, wasLeft, clearSiteSeen } from './sync.js';
import { fill, newNote } from './notes.js';
import { addMissing, countDials, dialsOf, fillImages, itemsIn, locked, normalizeUrl, ownGroups, pick, readAgain, urlKey, withTeamGroups } from './merge.js';

export { normalizeUrl };
import { publishTeams, readOnly, sendTeamPictures, fetchTeamPictures } from './team.js';
import { t } from './i18n.js';
import { loadStacks, sanitizeStacks, saveStacks } from './stacks.js';

const KEY = 'tabdial';
// What is stored under KEY is read before it is written over: one page at a time, the background among them. Never
// taken with the sending lock (sync.js) held, nor held while taking it. Without it in time the write happens all the
// same: what the user just did must reach storage.
const rewriting = (work) => locked('tabdial-write', work);

export const uid = () => Math.random().toString(36).slice(2, 10);

export function emptyState() {
  return {
    groups: [{ id: uid(), name: t('defaultGroup'), dials: [] }],
    activeGroup: null,
    teams: {},
    settings: { ...NEW_LOOK },
    notes: [],
    todos: [],
  };
}

// Ids of the dials, folders and groups each copy of the state last loaded or saved. The service worker and every open new
// tab page hold their own copy, and a page reading again holds two for a moment; these tell a save which stored dials are
// new to the copy being saved and which it deleted.
const known = new WeakMap();
const remember = (state) => known.set(state, new Set([...state.groups.flatMap((g) => [g.id, ...itemsIn(g).map((d) => d.id)]), ...state.notes.map((n) => n.id), ...state.todos.map((x) => x.id)]));

export async function load(again = 2) {
  const got = await chrome.storage.local.get(KEY);
  const state = got[KEY] || emptyState();
  state.teams ||= {};
  state.notes ||= [];
  state.todos ||= [];
  if (typeof state.settings.note === 'string') { // the one plain note of 0.5 before it was released
    const html = state.settings.note.split('\n').map((line) => `<p>${escapeHtml(line) || '<br>'}</p>`).join('');
    if (state.settings.note.trim()) state.notes.push({ ...newNote(html), id: 'note-0.5', rev: 'note-0.5' }); // the same in every tab
    delete state.settings.note;
  }
  if (!state.groups.some((g) => g.id === state.activeGroup)) state.activeGroup = state.groups[0].id;
  remember(state);
  loading.add(state);
  try {
    if (hasMediaRefs(ownGroups(state.groups)) && !(await syncCode())) {
      await queue(() => rewriting(async () => {
        const got = await readAgain(async () => ((await syncCode()) ? null : chrome.storage.local.get([KEY, 'syncSeen'])));
        if (!got) return;
        const { [KEY]: stored, syncSeen } = got;
        try {
          if (!stored || !clearMediaRefs(ownGroups(stored.groups))) return;
          const same = stored.rev === state.rev;
          const prevRev = state.rev;
          stored.rev = uid();
          if (same) {
            state.rev = stored.rev;
            savedByLoad.add(stored.rev);
          }
          try {
            await chrome.storage.local.set({ [KEY]: stored, savedRev: stored.rev });
          } catch (err) {
            if (same) {
              state.rev = prevRev;
              savedByLoad.delete(stored.rev);
            }
            throw err;
          }
          if (same) clearMediaRefs(ownGroups(state.groups));
        } finally {
          if (syncSeen?.space) await clearSiteSeen();
        }
      })).catch(() => {}); // the page opens all the same, and the next load tries again
    }
    await syncNow(state);
  } finally { loading.delete(state); }
  // Overtaken: this copy lacks what was saved meanwhile, and a save of it would bring back what gets deleted from it.
  return outdated.has(state) && again ? load(again - 1) : state;
}
// The saves a load() made (syncNow): the page that loaded holds that state already, so hearing of the save must not
// make it load again, which would never stop if every load saved. Marked when written, as the browser may tell of the
// change before load() is back.
const loading = new WeakSet();
const outdated = new WeakSet(); // loads that found a save made since they read
const savedByLoad = new Set();
export const loadSaved = (rev) => savedByLoad.has(rev);

// This page's writes. A load() takes a while and the page goes on changing meanwhile, so while this number moves what
// was read may be older than what the page shows.
let changes = 0;
let queued = null; // the read asked for that has not started: whoever asks before it does shares it
let reading = Promise.resolve();
// load() for a page that already shows a state (newtab.js, storage.onChanged). One read at a time, so that an older one
// can't answer after a newer one. News that comes during a read waits for the next one without holding this one back:
// the page must not be redrawn later than it has to be, under a drag started since.
export function reload() {
  return queued ||= reading = reading.catch(() => {}).then(async () => {
    queued = null;
    for (;;) {
      const before = changes;
      await saving; // read after a save still on its way, or its write to the browser's sync looks like news
      const state = await load();
      if (changes === before) return state;
    }
  });
}

// Take in what the other computers synced: the list, and how the page looks. Each is marked as seen in the same write
// that stores it.
export async function syncNow(state) {
  const seen = await pull(state).catch(() => null);
  const look = await pullLook(state).catch(() => null);
  const notes = await pullNotes(state).catch(() => null);
  const todos = await pullNotes(state, 'todos').catch(() => null);
  if (seen || look || notes || todos) await save(state, { ...(seen && { syncSeen: seen }), ...(look && { lookSeen: look }), ...(notes && { notesSeen: notes }), ...(todos && { todosSeen: todos }) });
}

const escapeHtml = (text) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

// A page's saves run one after another: a second one starting while the first is still publishing a team group would
// send the site the version the first started from, and be told another admin had changed the team.
// ponytail: each waits for the one before, a slow site included; have a waiting save stand for the later ones if they ever pile up.
let saving = Promise.resolve();
export async function whenSaved() {
  for (let p; p !== saving;) { p = saving; await p; }
}
function queue(work) {
  const done = saving.then(work);
  saving = done.catch(() => {});
  return done;
}
// Resolves to whether the state now holds dials or pictures from another browser or team too, for the page to draw.
// Pictures the site asked for (sync.js, team.js) go once the save is out of the queue, so that a later save doesn't
// wait for them; when a save merged changes from elsewhere, any pictures it named are fetched in the background so
// save() returns and errors show right away.
const hasWaitingMedia = (groups) => groups.flatMap(dialsOf).some((d) => d.pic || d.ico);
const hasMediaRefs = (groups) => groups.flatMap(dialsOf).some((d) => 'pic' in d || 'ico' in d);

let onFetched = null;
export const setOnFetched = (fn) => { onFetched = typeof fn === 'function' ? fn : null; };

let fetching = null;
let queuedFetch = { own: false, teams: false, state: null };
export const whenFetched = () => fetching || Promise.resolve();

function startBackgroundFetch(state, { own = false, teams = false }) {
  if (!own && !teams) return;
  queuedFetch.state = state;
  if (own) queuedFetch.own = true;
  if (teams) queuedFetch.teams = true;
  if (fetching) return;
  fetching = (async () => {
    while (queuedFetch.own || queuedFetch.teams) {
      const target = queuedFetch.state;
      const wantOwn = queuedFetch.own;
      const wantTeams = queuedFetch.teams;
      queuedFetch = { own: false, teams: false, state: target };
      const ownMap = new Map();
      const teamMaps = new Map();
      let gotAny = false;
      if (wantOwn && await fetchPictures(target, ownMap).catch(() => false)) gotAny = true;
      if (wantTeams && await fetchTeamPictures(target, teamMaps).catch(() => false)) gotAny = true;
      const saved = (ownMap.size || teamMaps.size) ? await saveFetched(target, { own: ownMap, teams: teamMaps }).catch(() => false) : false;
      if (saved || gotAny) {
        try { onFetched?.(); } catch {}
      }
    }
  })().catch(() => {}).finally(() => { fetching = null; });
}

export async function save(state, alsoStore = {}) {
  if (!loading.has(state)) changes++; // counted at once, before the queue gets to it
  const { merged, teamMerged, problem } = await queue(() => store(state, alsoStore));
  await sendPictures(state).catch(() => {});
  await sendTeamPictures(state).catch(() => {});
  if (merged || teamMerged) startBackgroundFetch(state, { own: merged, teams: teamMerged });
  if (problem) throw problem;
  return merged || teamMerged;
}

// Fetch team pictures and patch them into the freshest stored state (for newtab.js teamPictures).
export async function fetchTeamMedia(state) {
  const teamMaps = new Map();
  const got = await fetchTeamPictures(state, teamMaps).catch(() => false);
  const saved = teamMaps.size ? await saveFetched(state, { teams: teamMaps }) : false;
  return saved || got;
}

function applyFetchedMedia(target, own, teams) {
  let changed = false;
  const applyDials = (groups, images) => {
    if (!images?.size) return;
    for (const d of groups.flatMap(dialsOf)) {
      if (d.pic && !d.image && images.has(d.pic)) { d.image = images.get(d.pic); delete d.pic; changed = true; }
      if (d.ico && !d.icon && images.has(d.ico)) { d.icon = images.get(d.ico); delete d.ico; changed = true; }
    }
  };
  if (own?.size) {
    const images = new Map([...own].filter(([, data]) => typeof data === 'string' && data.startsWith('data:image/')));
    applyDials(ownGroups(target.groups || []), images);
    if (target.notes) {
      for (const n of target.notes) {
        const hadBody = typeof n.html !== 'string';
        const beforeHtml = n.html;
        fill([n], own);
        if ((hadBody && typeof n.html === 'string') || n.html !== beforeHtml) changed = true;
      }
    }
  }
  if (teams?.size) {
    for (const [id, map] of teams) {
      const images = new Map([...map].filter(([, data]) => typeof data === 'string' && data.startsWith('data:image/')));
      applyDials((target.groups || []).filter((g) => g.team === id), images);
    }
  }
  return changed;
}

// Patch only the fetched pictures/notes into the freshest stored state inside the save queue so another tab's edits
// or deletions made while fetching are never overwritten, without re-entering send()/publishTeams().
async function saveFetched(state, { own, teams }) {
  if (!own?.size && !teams?.size) return false;
  return queue(() => rewriting(async () => {
    const { [KEY]: stored } = await readAgain(() => chrome.storage.local.get(KEY));
    if (!stored) return false;
    const sameRev = stored.rev === state.rev;
    const changed = applyFetchedMedia(stored, own, teams);
    applyFetchedMedia(state, own, teams);
    if (!changed) return false;
    const prevRev = state.rev;
    stored.rev = uid();
    if (sameRev) state.rev = stored.rev;
    changes++; // a reload() that read before this has no pictures
    try {
      await chrome.storage.local.set({ [KEY]: stored, savedRev: stored.rev });
    } catch (err) {
      if (sameRev) state.rev = prevRev;
      throw err;
    }
    return true;
  }));
}

// With a sync code the list comes from nexuscortex.dev (sync.js): asked for once the page is drawn, never while it
// loads, and not in the queue of saves, which must not wait for the site. Changes that couldn't be sent earlier go
// now. Returns whether the state changed.
export async function syncSite(state, now) {
  if (!(await syncCode())) return false;
  let seen;
  try {
    seen = await pullSite(state, now);
  } catch (err) {
    if (err.code === 'stopped' || (err.code === 'none' && !(await syncCode()))) await save(state).catch(() => {});
    throw err;
  }
  let changed = Boolean(seen);
  if (seen) {
    await save(state, { syncSeen: seen });
    if (hasResendLook(seen.look, state)) sendLook(state).catch(() => {});
  }
  else {
    changed = await queue(() => send(state));
    await sendPictures(state).catch(() => {});
  }
  // The pictures the list names and this browser lacks: the dials are shown and stored without waiting for them.
  const fetched = new Map();
  if (await fetchPictures(state, fetched, Boolean(now)).catch(() => false)) {
    if (fetched.size) await saveFetched(state, { own: fetched });
    changed = true;
  }
  return changed;
}

export async function hasUnsentLook(state) {
  const code = await syncCode();
  const { lookSeen, syncSeen } = await chrome.storage.local.get(['lookSeen', 'syncSeen']);
  const rawLook = code ? null : (await chrome.storage.sync.get('look')).look;
  return hasResendLook(code ? syncSeen?.look : lookSeen, state, rawLook);
}

// How the page looks goes to the user's other computers when the page says things have been quiet (newtab.js
// shareLook), not with every save: in the queue, as a save's own sending is. With a sync code it goes to the site
// with the list, whose answer may bring another browser's dials: they are stored as in send(). Resolves to whether
// the state changed.
// The notes and the to-dos go the same way (sync.js pushNotes), after taking in what another computer wrote in the browser's sync;
// with a sync code their bodies and pictures the site asked for go once out of the queue, as a save's do.
export async function sendLook(state) {
  const { changed, merged } = await queue(async () => {
    const notes = await pullNotes(state).catch(() => null);
    const todos = await pullNotes(state, 'todos').catch(() => null);
    if (notes || todos) await write(state, { ...(notes && { notesSeen: notes }), ...(todos && { todosSeen: todos }) });
    const seen = await pushLook(state).catch(() => null);
    if (seen) await write(state, { syncSeen: seen });
    await pushNotes(state).catch(() => {});
    await pushNotes(state, 'todos').catch(() => {});
    // A list that could not go with its save (push(), rule 2) goes now: from a computer that has synced (one just
    // installed may not have the others' list yet), and not from a copy others have saved over.
    const { syncSeen } = await chrome.storage.local.get('syncSeen');
    if (syncSeen && !syncSeen.space && !(await syncCode()) && !(await overtaken(state))) await send(state);
    return { changed: Boolean(seen || notes || todos), merged: Boolean(seen) };
  });
  await sendPictures(state).catch(() => {});
  if (merged && hasWaitingMedia(ownGroups(state.groups))) startBackgroundFetch(state, { own: true });
  return changed;
}

// Each save stamps a new revision so a page can tell its own writes from changes made elsewhere. An admin's change to a
// team group is published first (the site's version replaces it if another admin saved in between); what went wrong
// there is returned for save() to throw after writing the state and fetching merged pictures.
async function store(state, alsoStore) {
  await ensureDailyBackup();
  let teamMerged = false;
  const [problem] = await publishTeams(state, () => { teamMerged = true; });
  const skipped = await rewriting(async () => {
    if (loading.has(state) && await overtaken(state)) return true; // writing this old copy would undo what was saved since
    await writeHeld(state, alsoStore);
  });
  if (skipped) {
    outdated.add(state);
    return {};
  }
  const merged = await send(state);
  return { merged, teamMerged, problem };
}

const write = (state, alsoStore) => rewriting(() => writeHeld(state, alsoStore));

// When each setting with a time was changed (sync.js nextLookEdits), for the write that stores the change. It is worked
// out from the state in the moment of that write.
async function lookEditsWith(alsoStore = {}) {
  const code = await syncCode();
  const stored = await chrome.storage.local.get(['lookEdits', 'syncSeen', 'lookSeen', 'lookCarried']);
  // The code was given up while this computer was off: what came by it is carried over now, before this write or the
  // next replaces its record. A value from there is no change made here.
  const carried = code ? {} : carriedLook(stored);
  const before = { ...stored, ...carried };
  if (alsoStore.lookSeen) Object.assign(carried, metBrowser(before.lookCarried));
  const lastSeen = ({ syncSeen, lookSeen, lookCarried }) => (code && !wasLeft({ syncSeen, lookCarried }) && syncSeen?.look) || lookSeen || lookCarried;
  const seen = lastSeen({ ...stored, ...carried, ...alsoStore });
  return (state) => {
    const next = nextLookEdits(state, seen, stored.lookEdits, lastSeen(before));
    return { ...carried, ...(next && { lookEdits: next }) };
  };
}

async function writeHeld(state, alsoStore) {
  // Held up so long that another page gave up waiting for the lock and wrote without it (merge.js): look again.
  await readAgain(async () => {
    if (await overtaken(state)) await keepAdditionsFromElsewhere(state);
  });
  state.rev = uid();
  if (loading.has(state)) savedByLoad.add(state.rev);
  else changes++; // sendLook() and syncSite() write without save()
  const edits = await lookEditsWith(alsoStore).catch(() => null); // the browser's sync may be off: this computer saves anyway
  await chrome.storage.local.set({ [KEY]: state, savedRev: state.rev, ...edits?.(state), ...alsoStore });
  remember(state);
}

// Send the list on (sync.js). If the site answered that another browser had changed it first, that browser's dials are
// in the state now: it is stored again, with the mark that their list was seen. Returns whether that happened.
async function send(state) {
  let cleared = false;
  const seen = await push(state).catch((err) => {
    if (err.code === 'stopped') cleared = true;
    return null;
  });
  if (seen) await write(state, { syncSeen: seen });
  else if (cleared) await write(state);
  return Boolean(seen);
}

// Whether someone else (the toolbar button, another tab) saved since this copy was loaded or last saved.
async function overtaken(state) {
  const { savedRev } = await chrome.storage.local.get('savedRev');
  return savedRev && savedRev !== state.rev;
}

// Someone did. Keep the dials they added;
// dials this page deleted stay deleted. A dial they added to a folder goes into that folder, wherever this page has it,
// or, if this page took the folder apart, into what held it (the folder around it, or the group). The stored data is only read when this happens. Team
// groups come from the site, not from other writers.
async function keepAdditionsFromElsewhere(state) {
  const { [KEY]: stored } = await chrome.storage.local.get(KEY);
  const mine = known.get(state);
  for (const g of ownGroups(stored?.groups || [])) {
    const here = new Set(state.groups.flatMap((x) => dialsOf(x).map((d) => d.id)));
    const added = pick(g.dials, (d) => !mine.has(d.id) && !here.has(d.id));
    if (!added.length) continue;
    let group = state.groups.find((x) => x.id === g.id && !x.team);
    if (!group && mine.has(g.id)) group = targetGroup(state); // a group this page deleted
    if (!group) state.groups.push(group = { id: g.id, name: g.name, dials: [] });
    const into = (list, items) => {
      for (const item of items) {
        const folder = item.dials && ownGroups(state.groups).flatMap(itemsIn).find((x) => x.dials && x.id === item.id);
        if (folder) into(folder.dials, item.dials);
        else if (item.dials && mine.has(item.id)) into(list, item.dials);
        else list.push(item);
      }
    };
    into(group.dials, added);
  }
  // A note or a to-do written there that this page never had (one it deleted stays deleted).
  state.notes.push(...(stored?.notes || []).filter((n) => !mine.has(n.id) && !state.notes.some((x) => x.id === n.id)));
  state.todos.push(...(stored?.todos || []).filter((n) => !mine.has(n.id) && !state.todos.some((x) => x.id === n.id)));
}

// ---------- backups ----------
// Before the first change of each day, keep a copy of the dials as they were, so a bad import, a slip or a bug can be
// undone from Settings. 90 copies are kept; restoring also keeps what it replaced, so a restore can be undone. Copies
// past the newest 7 drop their thumbnails and settings (90 full copies could take hundreds of MB); restoring one takes
// thumbnails back from dials that still have them. Team groups are left out of the copies and
// stay as they are on restore: the site keeps the team's own copies.
export const COPIES = 90;
export const FULL_COPIES = 7;
export const BEFORE_RESTORE = 'before-restore';

const dailyBackups = new WeakMap();
const dailyBackupEntry = () => {
  const area = chrome.storage.local;
  if (!dailyBackups.has(area)) dailyBackups.set(area, { day: '', inFlight: null });
  return dailyBackups.get(area);
};

export async function ensureDailyBackup() {
  const entry = dailyBackupEntry();
  const day = new Date().toLocaleDateString('sv'); // YYYY-MM-DD, local time
  if (entry.day === day) return;
  if (entry.inFlight) return entry.inFlight;
  const work = (async () => {
    try {
      const { backups = [] } = await chrome.storage.local.get('backups');
      if (backups.some((b) => b.day === day)) { // also covers a clock or time zone moving back a day
        entry.day = day;
        return;
      }
      const { [KEY]: current } = await chrome.storage.local.get(KEY); // read the full data only once a day
      const firstRun = emptyState();
      firstRun.activeGroup = firstRun.groups[0].id;
      const own = personal(current) || firstRun;
      const stacksRecord = await loadStacks().catch(() => ({ stacks: [] }));
      const cleanStacks = sanitizeStacks(stacksRecord.stacks || []);
      if (countDials(own) || cleanStacks.length) {
        await keepBackup(day, { ...own, stacks: cleanStacks }, backups);
        entry.day = day;
      }
    } finally {
      entry.inFlight = null;
    }
  })();
  entry.inFlight = work;
  return work;
}

const personal = (state) => state && { ...state, groups: ownGroups(state.groups), teams: undefined };

const noImage = (d) => (d.dials ? { ...d, dials: d.dials.map(noImage) } : { ...d, image: '' });

async function keepBackup(day, data, backups) {
  const all = [{ day, dials: countDials(data), groups: data.groups.length }, ...backups.filter((b) => b.day !== day)];
  const kept = all.slice(0, COPIES);
  const writes = { backups: kept, [`backup:${day}`]: data };
  for (const b of kept.slice(FULL_COPIES).filter((b) => !b.slim)) {
    const key = `backup:${b.day}`;
    const { [key]: copy } = await chrome.storage.local.get(key);
    if (copy) writes[key] = { groups: copy.groups.map((g) => ({ ...g, dials: g.dials.map(noImage) })), activeGroup: copy.activeGroup };
    b.slim = true;
  }
  await chrome.storage.local.set(writes);
  await chrome.storage.local.remove(all.filter((b) => !kept.includes(b)).map((b) => `backup:${b.day}`));
}

export async function listBackups() {
  return (await chrome.storage.local.get('backups')).backups || [];
}

// Put a backup's dials into state (the caller saves), keeping the current dials as "before restore".
export async function restoreBackup(state, day) {
  const key = `backup:${day}`;
  const { [key]: backup, backups = [], [KEY]: current } = await chrome.storage.local.get([key, 'backups', KEY]);
  if (!backup) throw new Error(t('copyGone'));
  const firstRun = emptyState();
  firstRun.activeGroup = firstRun.groups[0].id;
  const ownCurrent = personal(current) || firstRun;
  const stacksRecord = await loadStacks().catch(() => ({ stacks: [] }));
  const cleanStacks = sanitizeStacks(stacksRecord.stacks || []);
  if (countDials(ownCurrent) || cleanStacks.length) await keepBackup(BEFORE_RESTORE, { ...ownCurrent, stacks: cleanStacks }, backups);
  const own = ownGroups(backup.groups); // copies from before 0.3 never had team groups, but a group of their own
  fillImages(own, state.groups);
  state.groups = withTeamGroups(state.groups, own);
  state.activeGroup = backup.activeGroup;
  const restoredStacks = Array.isArray(backup.stacks) ? backup.stacks : backup.settings?.stacks;
  if (Array.isArray(restoredStacks)) await saveStacks(() => sanitizeStacks(restoredStacks));
}

// ---------- dials ----------
// "(3) Inbox" counts what is unread, and "Loading…" is what a page says before its title: neither names the site, so
// a title is taken without the count, and a loading one not at all (the tile then shows the address).
const COUNT = /^[([]\d+\+?[)\]]\s*/;
const LOADING = /^(loading|加载中|載入中|読み込み中|wird geladen|chargement|cargando|carregando|caricamento)\W*$/i;
export function tidyTitle(title) {
  const t = String(title || '').trim().replace(COUNT, '');
  return LOADING.test(t) ? '' : t;
}
// "Article name - Site name | Tagline" is too long for a tile label; keep the part before the first separator.
// Short titles fit the tile, so they stay whole.
export function shortTitle(title) {
  const t = tidyTitle(title);
  if (t.length <= 24) return t;
  return t.split(/\s[-–—|·]\s/)[0].trim() || t;
}

// Where a dial added to groupId goes: that group, or the user's first own group if it's gone or they can't change it
// (a team group of a team they aren't an admin of).
export const targetGroup = (state, groupId) => state.groups.find((g) => g.id === groupId && !readOnly(state, g)) || ownGroups(state.groups)[0];

export function addDial(state, groupId, { url, title = '', image = '' }) {
  const group = targetGroup(state, groupId);
  const dial = { id: uid(), url: normalizeUrl(url), title, image };
  group.dials.push(dial);
  return dial;
}

// Ask for the most-visited list only when the user clicks, read it once, then give the permission back.
// Call it straight from the click handler, before any await: the permission request needs the click.
// Returns the deduplicated sites, or null if the user said no.
export async function readMostVisited() {
  if (!(await chrome.permissions.request({ permissions: ['topSites'] }))) return null;
  try {
    const sites = await chrome.topSites.get();
    const seen = new Set();
    const out = [];
    for (const site of sites) {
      const url = normalizeUrl(site.url);
      if (!url || seen.has(urlKey(url))) continue;
      seen.add(urlKey(url));
      out.push({ url, title: shortTitle(site.title) });
    }
    return out;
  } finally {
    await chrome.permissions.remove({ permissions: ['topSites'] });
  }
}

// Add the sites the user picked to the group, skipping addresses already there. Returns how many were added.
export function addSites(state, groupId, sites) {
  const group = targetGroup(state, groupId);
  return addMissing(group, sites.map((s) => ({ id: uid(), url: normalizeUrl(s.url), title: shortTitle(s.title), image: '' })));
}

