// Small pure decisions of the new tab page that need no browser: how the open tabs are grouped by window, what a closed
// window row says, where Enter in the Search box goes, which title an address already has locally, and which single-site
// access a one-click fetch may give back. newtab.js does the drawing and the calls; this keeps the rules testable.
import { sameUrl, hostOf } from './merge.js';
import { shortTitle } from './store.js';
import { resolveByokConfig } from './brief.js';

// The open tabs by window: the current window first (the page's own), then the others by window id. Each group is
// `{ windowId, current, number, tabs }`; the current window is number 1 and the others count from 2. `keep` filters the
// tabs (the drawer's search); numbers come from all the windows, so a label doesn't change while the user types.
// Without a known current window the first one stands for it.
export function groupTabsByWindow(tabs, currentId, keep = () => true) {
  const byWindow = new Map();
  for (const tab of Array.isArray(tabs) ? tabs : []) {
    if (!byWindow.has(tab.windowId)) byWindow.set(tab.windowId, []);
    byWindow.get(tab.windowId).push(tab);
  }
  const ids = [...byWindow.keys()].sort((a, b) => a - b);
  const current = byWindow.has(currentId) ? currentId : ids[0];
  const order = [...ids.filter((id) => id === current), ...ids.filter((id) => id !== current)];
  return order.map((windowId, i) => ({ windowId, current: windowId === current, number: i + 1, tabs: byWindow.get(windowId).filter(keep) }))
    .filter((group) => group.tabs.length);
}

// The sections the drawer draws for those groups: one plain "Open tabs" section when every shown tab is in the current
// window, else the current window and then each other one by its number. `key` is the message, `number` its $1.
export function openTabSections(groups) {
  if (groups.length === 1 && groups[0].current) return [{ key: 'tabsOpen', tabs: groups[0].tabs }];
  return groups.map((group) => (group.current ? { key: 'tabsCurrentWindow', tabs: group.tabs }
    : { key: 'tabsOtherWindow', number: group.number, tabs: group.tabs }));
}

// One window's tabs as the tab strip shows them: `{ tab }` for a loose tab, `{ group, tabs }` for a native tab group, at
// the place of its first tab. A group there is no information about (no permission, just removed) leaves its tabs loose.
export function tabGroupSegments(tabs, groups = []) {
  const known = new Map(groups.map((group) => [group.id, group]));
  const made = new Map();
  const segments = [];
  for (const tab of tabs) {
    const group = known.get(tab.groupId);
    if (!group) segments.push({ tab });
    else if (made.has(group.id)) made.get(group.id).tabs.push(tab);
    else {
      made.set(group.id, { group, tabs: [tab] });
      segments.push(made.get(group.id));
    }
  }
  return segments;
}

// Recently closed tabs and windows, without what was closed in a private window.
export const publicSessions = (sessions) => sessions.filter((session) => ![session?.tab, session?.window, ...(session?.window?.tabs || [])].some((x) => x?.incognito === true));

// A recently closed window (`session.window`) as a row: how many tabs, the first two sites and the id to restore it by,
// or null when it isn't one or none of its tabs match the search.
export function closedWindowRow(session, keep = () => true) {
  const win = session?.window;
  const tabs = Array.isArray(win?.tabs) ? win.tabs : [];
  if (typeof win?.sessionId !== 'string' || !win.sessionId || !tabs.length || !tabs.some(keep)) return null;
  return { count: tabs.length, sites: tabs.slice(0, 2).map((tab) => tab.title || hostOf(tab.url) || tab.url || ''), sessionId: win.sessionId, first: tabs[0] };
}

// What Enter does in the Search box when no result is picked with the arrow keys. In the workspace view a page of a task
// card comes first; then a dial; then the other local match under the box (an open tab, a task card's page…); else the web.
export function enterPlan({ workspaceView = false, stackTarget = null, dial = null, extra = null } = {}) {
  if (workspaceView && stackTarget) return 'stack';
  if (dial) return 'dial';
  if (extra) return 'extra';
  return 'web';
}

// A title the user's own data already has for this address, without asking any site: task cards first, then open tabs,
// bookmarks and history (only what the page was allowed to read is passed in). '' if none.
export function localTitleFor(url, { stacks = [], tabs = [], bookmarks = [], history = [] } = {}) {
  const same = (item) => item && typeof item.url === 'string' && item.title && sameUrl(item.url, url);
  for (const stack of stacks) {
    const page = (stack.tabs || []).find(same);
    if (page) return shortTitle(page.title);
  }
  const found = [tabs, bookmarks, history].map((list) => list.find(same)).find(Boolean);
  return found ? shortTitle(found.title) : '';
}

// `https://example.com/*` for an http(s) address, else ''.
export function originPatternOf(url) {
  try {
    const { origin, protocol } = new URL(url);
    return ['http:', 'https:'].includes(protocol) ? `${origin}/*` : '';
  } catch {
    return '';
  }
}

// The origins other features keep access to: the WebDAV server, the endpoint of the user's own AI key, and the active search-suggestion origin.
export function protectedOrigins({ webdav = null, byok = null, suggest = '' } = {}) {
  const origins = [];
  if (webdav?.originPattern) origins.push(webdav.originPattern);
  const resolved = resolveByokConfig(byok);
  const byokOrigin = resolved ? originPatternOf(resolved.baseUrl) : '';
  if (byokOrigin) origins.push(byokOrigin);
  if (typeof suggest === 'string' && suggest) origins.push(suggest);
  return origins;
}

// Whether a single site's access, got for one fetch, may be given back: only when this fetch got it (it wasn't there
// before), nothing else needs it, and the access isn't just part of the all-sites one held by a running batch job.
export function mayReleaseOrigin({ pattern, hadBefore, granted, protectedList = [], allUrlsHeld = false }) {
  return Boolean(pattern) && granted === true && !hadBefore && !allUrlsHeld && !protectedList.includes(pattern);
}

// Calls `end` when a drag may be over. dragend says so, but a source taken off the page may get none (Firefox): so does a
// drop anywhere, once its handlers have run, the pointer moving with no button held, which no drag allows, and the next
// press, for a drag by touch.
export function whenDragEnds(end) {
  document.addEventListener('drop', () => setTimeout(end), true);
  document.addEventListener('pointermove', (e) => { if (!e.buttons) end(); });
  document.addEventListener('pointerdown', end, true);
}

// Waiting for a gesture to ask for something the browser allows only inside one. begin() ends the wait there was and
// returns whether this decision is still the latest: one that is still looking when the next begins must not wait too.
// on(target, ask): `ask(event)` returns true once it has dealt with the gesture, and the wait is over.
export function gestureWait() {
  let turn = 0;
  let stop = () => {};
  const disarm = () => { turn++; stop(); stop = () => {}; };
  return {
    disarm,
    begin() { disarm(); const mine = turn; return () => mine === turn; },
    on(target, ask) {
      const handler = (e) => { if (ask(e)) disarm(); };
      for (const type of ['pointerdown', 'keydown']) target.addEventListener(type, handler, { capture: true });
      stop = () => { for (const type of ['pointerdown', 'keydown']) target.removeEventListener(type, handler, { capture: true }); };
    },
  };
}

// Whether a kept WebDAV refusal may be forgotten because the browser now holds the origin itself — not merely
// through `<all_urls>` (a batch run) or the brief's kept all-sites access.
export function webDavOriginRestored({ has = false, refused = '', originPattern = '', allUrlsHeld = false, briefKeepHeld = false } = {}) {
  return Boolean(originPattern) && has === true && refused === originPattern && !allUrlsHeld && !briefKeepHeld;
}
