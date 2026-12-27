// Automatic snapshots: the open windows and tabs, kept locally as a rolling list so a crash or an accidentally closed
// window loses nothing. Only ever local — nothing here asks the network or the user for a permission: when the browser
// has not been allowed to read tabs (`tabs`, optional), a capture simply does nothing. background.js decides when to
// capture; this module builds, merges, stores and restores.
import { normalizeUrl, urlKey } from './merge.js';
import { uid } from './store.js';
import { hasCoreTabs } from './permissions-center.js';

export const SNAPSHOTS_KEY = 'tabdialSnapshots';
export const MAX_SNAPSHOTS = 12;
export const MAX_SNAPSHOT_WINDOWS = 12;
export const MAX_SNAPSHOT_TABS_PER_WINDOW = 100;
const BIG_SNAPSHOT_TABS = 4; // a snapshot this size is worth keeping against a restart's few empty tabs
const REASONS = ['auto', 'window-closed'];

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const webUrl = (raw) => {
  if (typeof raw !== 'string') return '';
  const url = normalizeUrl(raw);
  try {
    return url && ['http:', 'https:'].includes(new URL(url).protocol) ? url : '';
  } catch {
    return '';
  }
};

const cleanTab = (tab) => {
  const url = isObject(tab) ? webUrl(tab.url) : '';
  if (!url) return null;
  const out = { url, title: typeof tab.title === 'string' ? tab.title.slice(0, 200) : '', pinned: tab.pinned === true };
  if (typeof tab.groupTitle === 'string' && tab.groupTitle) out.groupTitle = tab.groupTitle.slice(0, 60);
  if (typeof tab.groupColor === 'string' && tab.groupColor) out.groupColor = tab.groupColor.slice(0, 20);
  return out;
};

const cleanWindows = (windows) => (Array.isArray(windows) ? windows : []).flatMap((win, i) => {
  const tabs = (isObject(win) && Array.isArray(win.tabs) ? win.tabs : []).map(cleanTab).filter(Boolean).slice(0, MAX_SNAPSHOT_TABS_PER_WINDOW);
  return tabs.length ? [{ windowId: Number.isFinite(win.windowId) ? win.windowId : i, tabs }] : [];
}).slice(0, MAX_SNAPSHOT_WINDOWS);

const countTabs = (windows) => windows.reduce((n, w) => n + w.tabs.length, 0);

// A stored snapshot made safe to use, or null when nothing in it is a web page.
function sanitizeSnapshot(snapshot) {
  if (!isObject(snapshot) || typeof snapshot.id !== 'string' || !snapshot.id || snapshot.id.length > 64 || !Number.isFinite(snapshot.at)) return null;
  const windows = cleanWindows(snapshot.windows);
  if (!windows.length) return null;
  return { id: snapshot.id, at: snapshot.at, reason: REASONS.includes(snapshot.reason) ? snapshot.reason : 'auto', tabCount: countTabs(windows), windows };
}

const newestFirst = (list) => [...list].sort((a, b) => b.at - a.at);

// The open tabs (`{ windowId, index, url, title, pinned, groupId }`) as a snapshot: one entry per window, tabs in tab-strip
// order, web pages only. `tabGroups` maps a native group's id to `{ title, color }`. null when no web page is open.
export function buildSnapshot(tabs, { tabGroups = {}, reason = 'auto', now = Date.now(), id } = {}) {
  const byWindow = new Map();
  for (const tab of Array.isArray(tabs) ? tabs : []) {
    if (!isObject(tab) || tab.incognito === true || !webUrl(tab.url)) continue;
    const windowId = Number.isFinite(tab.windowId) ? tab.windowId : -1;
    if (!byWindow.has(windowId)) byWindow.set(windowId, []);
    byWindow.get(windowId).push(tab);
  }
  const windows = cleanWindows([...byWindow].map(([windowId, list]) => ({
    windowId,
    tabs: list.map((tab, order) => ({ tab, order })).sort((a, b) => (a.tab.index ?? 0) - (b.tab.index ?? 0) || a.order - b.order).map(({ tab }) => {
      const group = tab.groupId >= 0 ? tabGroups?.[tab.groupId] : null;
      return { url: tab.url, title: tab.title, pinned: tab.pinned, groupTitle: group?.title, groupColor: group?.color };
    }),
  })));
  if (!windows.length) return null;
  return { id: id ?? `${now.toString(36)}-${uid()}`, at: now, reason: REASONS.includes(reason) ? reason : 'auto', tabCount: countTabs(windows), windows };
}

// What a snapshot holds, ignoring titles, the order of windows and of tabs within one, and window ids (a restart gives
// every window a new one): each window's set of addresses.
export function snapshotSignature(snapshot) {
  const windows = (Array.isArray(snapshot?.windows) ? snapshot.windows : []).map((win) => (Array.isArray(win?.tabs) ? win.tabs : [])
    .map((tab) => urlKey(normalizeUrl(tab?.url))).sort());
  return JSON.stringify(windows.map((urls) => JSON.stringify(urls)).sort());
}

// The history with `incoming` in it, newest first, at most MAX_SNAPSHOTS long. One that holds what the latest does only
// freshens its time. Snapshots are otherwise only added, never replaced, so a browser that restarts with a couple of
// tabs adds a small snapshot beside the big one from before the crash; and when the list is full, the most recent big
// snapshot (BIG_SNAPSHOT_TABS or more) stays even if it is older than every other.
export function mergeSnapshotHistory(existing, incoming) {
  const history = newestFirst((Array.isArray(existing) ? existing : []).map(sanitizeSnapshot).filter(Boolean));
  const next = sanitizeSnapshot(incoming);
  if (!next) return history.slice(0, MAX_SNAPSHOTS);
  if (history[0] && snapshotSignature(history[0]) === snapshotSignature(next)) {
    history[0] = { ...history[0], at: Math.max(history[0].at, next.at) };
    return newestFirst(history).slice(0, MAX_SNAPSHOTS);
  }
  const all = newestFirst([next, ...history.filter((snap) => snap.id !== next.id)]);
  const kept = all.slice(0, MAX_SNAPSHOTS);
  if (all.length > kept.length && !kept.some((snap) => snap.tabCount >= BIG_SNAPSHOT_TABS)) {
    const big = all.slice(MAX_SNAPSHOTS).find((snap) => snap.tabCount >= BIG_SNAPSHOT_TABS);
    if (big) kept[kept.length - 1] = big;
  }
  return kept;
}

export async function loadSnapshots() {
  const stored = (await chrome.storage.local.get(SNAPSHOTS_KEY))[SNAPSHOTS_KEY];
  return newestFirst((Array.isArray(stored) ? stored : []).map(sanitizeSnapshot).filter(Boolean)).slice(0, MAX_SNAPSHOTS);
}

// One write at a time, as two captures that load before either saves would drop one.
let writing = Promise.resolve();
const queued = (work) => {
  const done = writing.then(work);
  writing = done.catch(() => {});
  return done;
};

// Add one snapshot to the stored history; the new history.
export const saveSnapshot = (snapshot) => queued(async () => {
  const history = mergeSnapshotHistory(await loadSnapshots(), snapshot);
  await chrome.storage.local.set({ [SNAPSHOTS_KEY]: history });
  return history;
});

export const clearSnapshots = () => queued(() => chrome.storage.local.remove(SNAPSHOTS_KEY));

// Snapshot the open tabs now. Does nothing (null) unless the user has already allowed reading tabs: this never asks.
export async function captureCurrentSnapshot({ reason = 'auto', now } = {}) {
  if (!await hasCoreTabs()) return null;
  const tabs = await chrome.tabs.query({});
  let tabGroups = {};
  if (chrome.tabGroups?.query && await chrome.permissions.contains({ permissions: ['tabGroups'] }).catch(() => false)) {
    tabGroups = Object.fromEntries((await chrome.tabGroups.query({}).catch(() => [])).map((group) => [group.id, group]));
  }
  const snapshot = buildSnapshot(tabs, { tabGroups, reason, now });
  if (!snapshot) return null;
  await saveSnapshot(snapshot);
  return snapshot;
}

// Native groups need `tabGroups`; without it the tabs are restored plain.
async function regroup(created, tabs) {
  if (!chrome.tabs?.group || !chrome.tabGroups?.update) return;
  const groups = new Map();
  tabs.forEach((tab, i) => {
    if ((!tab.groupTitle && !tab.groupColor) || !Number.isInteger(created[i]?.id)) return;
    const key = JSON.stringify([tab.groupTitle || '', tab.groupColor || '']);
    if (!groups.has(key)) groups.set(key, { tab, ids: [] });
    groups.get(key).ids.push(created[i].id);
  });
  for (const { tab, ids } of groups.values()) {
    try {
      const groupId = await chrome.tabs.group({ tabIds: ids });
      await chrome.tabGroups.update(groupId, { ...(tab.groupTitle && { title: tab.groupTitle }), ...(tab.groupColor && { color: tab.groupColor }) });
    } catch {}
  }
}

// Open a snapshot again: every window in a window of its own, or, for a one-window snapshot with `openNewWindows` off,
// in the current window. Pinned tabs and native groups come back where the browser allows. `{ windows, tabs }` restored.
export async function restoreSnapshot(snapshot, { openNewWindows = true } = {}) {
  const clean = sanitizeSnapshot(snapshot);
  if (!clean) return { windows: 0, tabs: 0 };
  const here = !openNewWindows && clean.windows.length === 1;
  let windows = 0, tabCount = 0;
  for (const { tabs } of clean.windows) {
    let created;
    if (here) {
      created = [];
      for (const [i, tab] of tabs.entries()) created.push(await chrome.tabs.create({ url: tab.url, pinned: tab.pinned, active: i === 0 }));
    } else {
      const win = await chrome.windows.create({ url: tabs.map((tab) => tab.url) });
      created = win?.tabs || [];
      for (const [i, tab] of tabs.entries()) if (tab.pinned && created[i]?.id !== undefined) await chrome.tabs.update(created[i].id, { pinned: true }).catch(() => {});
    }
    await regroup(created, tabs);
    windows++;
    tabCount += tabs.length;
  }
  return { windows, tabs: tabCount };
}
