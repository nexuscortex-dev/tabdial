// Jump: `z` and a few words in the address bar opens the dial or browsing-history page that has every word in its
// address or title, the one visited most often and most recently first, like `z` in a shell. The address bar side is
// in background.js; the browsing history is turned on and off in Settings.
import { dialsOf, urlKey } from './merge.js';
import { buildSearchUrl } from './search.js';
import { isArchivedStack, loadStacks, queryNormalTabs } from './stacks.js';
import { hasCoreTabs } from './permissions-center.js';

// zoxide's frecency: the visits, weighted by how long ago the last one was.
export function frecency(visits, lastVisit, now) {
  const age = now - lastVisit;
  return visits * (age < 36e5 ? 4 : age < 864e5 ? 2 : age < 7 * 864e5 ? 0.5 : 0.25);
}

// Every dial and history page once (a dial and a page with the same address are one), best first. A dial takes the
// visits of its page in the history; one never visited still counts, after the visited ones, in grid order. The words
// leave out the https:// and www. that every address has. Open tabs (`open`, with their `tabId` and `windowId`) and the
// pages of the desk's task cards (with their `stackName`, which the words include, active cards before archived ones)
// join when given; a page already there only gains those fields.
export function candidates(dials, pages, now = Date.now(), { tabs = [], stacks = [] } = {}) {
  const byUrl = new Map();
  for (const { url, title } of dials) if (!byUrl.has(urlKey(url))) byUrl.set(urlKey(url), { url, title, score: 0 });
  for (const p of pages) {
    const score = frecency(p.visitCount, p.lastVisitTime, now);
    const dial = byUrl.get(urlKey(p.url));
    if (dial) dial.score = score;
    else byUrl.set(urlKey(p.url), { url: p.url, title: p.title || '', score });
  }
  for (const tab of tabs) {
    if (!webUrl(tab?.url)) continue;
    const known = byUrl.get(urlKey(tab.url));
    if (!known) byUrl.set(urlKey(tab.url), { url: tab.url, title: tab.title || '', score: 0, open: true, tabId: tab.id, windowId: tab.windowId });
    else if (!known.open) Object.assign(known, { open: true, tabId: tab.id, windowId: tab.windowId });
  }
  for (const stack of orderedStacks(stacks)) {
    for (const tab of stack.tabs || []) {
      if (!webUrl(tab?.url)) continue;
      const known = byUrl.get(urlKey(tab.url));
      if (!known) byUrl.set(urlKey(tab.url), { url: tab.url, title: tab.title || '', score: 0, stackName: stack.name });
      else known.stackName ??= stack.name;
    }
  }
  return [...byUrl.values()].sort((a, b) => b.score - a.score)
    .map((c) => ({ ...c, words: searchWords(c.url, c.title, c.stackName) }));
}

// The candidates with every word of `text` in their address or title, ignoring case. No words: all of them. Like z
// trying a strict match before a loose one, those where every word starts a word come first (`g` finds Google before
// Agent); the others still match, after them, as Chinese titles have no spaces between words.
export function matching(list, text) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const starts = words.map((w) => new RegExp(`(?:^|[^\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'u'));
  const first = [], rest = [];
  for (const c of list) {
    if (words.every((w) => c.words.includes(w))) (starts.every((r) => r.test(c.words)) ? first : rest).push(c);
  }
  return first.concat(rest);
}

// The dials and the task cards' pages, plus the browsing history once the user has allowed it in Settings and the open
// tabs once they have allowed reading them (neither is ever asked for here).
export async function jumpList(state) {
  const [allowed, tabsAllowed, { stacks }] = await Promise.all([
    chrome.permissions.contains({ permissions: ['history'] }),
    hasCoreTabs(),
    loadStacks().catch(() => ({ stacks: [] })),
  ]);
  // ponytail: the newest 5000 pages only; raise it if old favorites go missing. startTime: the default is the last day.
  const pages = allowed ? await chrome.history.search({ text: '', startTime: 0, maxResults: 5000 }) : [];
  const tabs = tabsAllowed ? await queryNormalTabs({}).catch(() => []) : [];
  return { allowed, list: candidates(state.groups.flatMap(dialsOf), pages.filter((p) => /^https?:/.test(p.url)), Date.now(), { tabs, stacks }) };
}

// The Search box: the dials of every group, those of the group being viewed first, each with its `dial`. matching()
// puts the ones where every word starts a word ahead, keeping this order within each; jump() opens the first match or
// searches the web, as Jump does.
export function searchBoxList(groups, activeId) {
  const dials = [...groups.filter((g) => g.id === activeId), ...groups.filter((g) => g.id !== activeId)].flatMap(dialsOf);
  return candidates(dials, []).map((c) => ({ ...c, dial: dials.find((d) => d.url === c.url) }));
}

const webUrl = (url) => {
  if (typeof url !== 'string') return false;
  try {
    return ['http:', 'https:'].includes(new URL(url).protocol);
  } catch {
    return false;
  }
};

const orderedStacks = (stacks) => [...stacks.filter((s) => !isArchivedStack(s)), ...stacks.filter(isArchivedStack)];

function searchWords(url, title, ...extra) {
  return [url.replace(/^https?:\/\/(www\.)?/i, ''), title, ...extra.filter(Boolean)].join('\n').toLowerCase();
}

// What a task card says besides its pages: its notes, to-dos and the start of its brief.
const stackMemo = (stack) => [stack.note, ...(stack.todos || []).map((x) => x?.text), String(stack.brief?.text || '').slice(0, 1500)]
  .filter((x) => typeof x === 'string' && x).join('\n');

/**
 * One unified local-search result. `dial`, `groupId` and `groupName` are present on a dial result, `tabId` and
 * `windowId` on a tab result (or on a dial whose page is already open), `folder` on a bookmark result and `score` on a
 * history result.
 *
 * @typedef {object} UnifiedSearchResult
 * @property {'dial' | 'tab' | 'stack' | 'bookmark' | 'history'} kind where the result came from
 * @property {string} url the address to open
 * @property {string} title the title to show
 * @property {object} [dial] the dial object, for `kind: 'dial'`
 * @property {string} [groupId] the dial's group id, for `kind: 'dial'`
 * @property {string} [groupName] the dial's group name, for `kind: 'dial'`
 * @property {string} [stackId] the task card's id, for `kind: 'stack'`
 * @property {string} [stackName] the task card's name, for `kind: 'stack'`
 * @property {boolean} [archived] whether the task card is archived, for `kind: 'stack'`
 * @property {number} [tabId] the open tab's id, for `kind: 'tab'`, a task card page or a dial already open
 * @property {number} [windowId] the open tab's window id, for `kind: 'tab'` or a dial already open
 * @property {string} [folder] the bookmark's folder, for `kind: 'bookmark'`
 * @property {number} [score] the history page's frecency, for `kind: 'history'`
 */

/**
 * Search every local source the Search box can open: dials, open tabs, task card pages, bookmarks and browsing history.
 *
 * Every result has `kind`, `url` and `title`. Dial results also carry `dial`, `groupId` and `groupName`; tab results
 * `tabId` and `windowId`; task card page results `stackId`, `stackName`, `archived` (and the open tab's ids); bookmark
 * results `folder`; history results their frecency `score`. Addresses are deduplicated with `urlKey`, preferring a dial
 * over a tab, a tab over a task card page, a task card page over a bookmark and a bookmark over history. When a dial is
 * already open, its single dial result carries that tab's `tabId` and `windowId` instead of producing a second result.
 * A history page that differs from a better match only after the `#`, with the same title, is left out too, unless that
 * part is what the words matched or is a page's address in a single-page app (`#/orders`).
 *
 * Matching is the same multi-word matching as {@link matching}: every whitespace-separated word must appear in the
 * address or title, case-insensitively; results where every word starts a word come before substring matches. Within
 * either tier the order is active-group dials, other-group dials, tabs, task card pages (active cards first),
 * bookmarks, then history. A task card page also matches the words of its card's name, notes, to-dos and brief, as does
 * a dial or tab of the same address. History is ordered by frecency, the other sources keep their input order.
 *
 * @param {object} source the local sources and search text
 * @param {Array<object>} [source.groups] dial groups, each `{ id, name, dials }` (folders included)
 * @param {string} [source.activeGroupId] the group being viewed, whose dials rank first
 * @param {Array<{id: number, windowId: number, url: string, title?: string}>} [source.tabs] open tabs
 * @param {Array<object>} [source.stacks] task cards (stacks.js), active and archived
 * @param {Array<{url: string, title?: string, folder?: string}>} [source.bookmarks] bookmarks
 * @param {Array<{url: string, title?: string, visitCount: number, lastVisitTime: number}>} [source.history] history pages
 * @param {string} [source.query] the words to match; blank returns no results
 * @param {number} [source.limit] maximum number of results
 * @param {number} [source.now] the time frecency is measured from
 * @returns {UnifiedSearchResult[]} the unified matches, best first
 */
export function unifiedSearch({
  groups = [], activeGroupId = '', tabs = [], bookmarks = [], history = [], stacks = [], query = '', limit = 20, now = Date.now(),
} = {}) {
  const text = String(query ?? '');
  if (!text.trim()) return [];

  const tabByUrl = new Map();
  for (const tab of tabs || []) {
    if (!tab || !webUrl(tab.url)) continue;
    const key = urlKey(tab.url);
    if (!tabByUrl.has(key)) tabByUrl.set(key, tab);
  }

  const cards = new Map(); // address -> the words of every card that holds the page, so its dial or tab matches them too
  const cardWords = (key) => cards.get(key) || [];
  for (const stack of orderedStacks(stacks || [])) {
    const memo = stackMemo(stack);
    for (const page of stack.tabs || []) {
      if (!page || !webUrl(page.url)) continue;
      const key = urlKey(page.url);
      cards.set(key, [...cardWords(key), stack.name, memo]);
    }
  }

  const entries = [];
  const seen = new Set();
  const add = (key, entry, ...extra) => {
    if (seen.has(key)) return;
    seen.add(key);
    entries.push({ ...entry, words: searchWords(entry.url, entry.title, ...extra) });
  };
  const addDial = (group, dial) => {
    if (!dial || !webUrl(dial.url)) return;
    const key = urlKey(dial.url);
    const tab = tabByUrl.get(key);
    add(key, {
      kind: 'dial', url: dial.url, title: dial.title || '', dial, groupId: group.id, groupName: group.name || '',
      ...(tab && { tabId: tab.id, windowId: tab.windowId }),
    }, ...cardWords(key));
  };

  const allGroups = groups || [];
  const orderedGroups = [...allGroups.filter((group) => group.id === activeGroupId), ...allGroups.filter((group) => group.id !== activeGroupId)];
  for (const group of orderedGroups) for (const dial of dialsOf(group)) addDial(group, dial);

  for (const tab of tabs || []) {
    if (!tab || !webUrl(tab.url)) continue;
    add(urlKey(tab.url), { kind: 'tab', url: tab.url, title: tab.title || '', tabId: tab.id, windowId: tab.windowId }, ...cardWords(urlKey(tab.url)));
  }
  for (const stack of orderedStacks(stacks || [])) {
    for (const page of stack.tabs || []) {
      if (!page || !webUrl(page.url)) continue;
      const key = urlKey(page.url);
      const tab = tabByUrl.get(key);
      add(key, {
        kind: 'stack', url: page.url, title: page.title || '', stackId: stack.id, stackName: stack.name, archived: isArchivedStack(stack),
        ...(tab && { tabId: tab.id, windowId: tab.windowId }),
      }, ...cardWords(key));
    }
  }
  for (const bookmark of bookmarks || []) {
    if (!bookmark || !webUrl(bookmark.url)) continue;
    add(urlKey(bookmark.url), { kind: 'bookmark', url: bookmark.url, title: bookmark.title || '', folder: bookmark.folder });
  }

  const pages = (history || [])
    .filter((page) => page && webUrl(page.url))
    .map((page) => ({ page, score: frecency(page.visitCount || 0, page.lastVisitTime || 0, now) }))
    .sort((a, b) => b.score - a.score);
  for (const { page, score } of pages) {
    add(urlKey(page.url), { kind: 'history', url: page.url, title: page.title || '', score });
  }

  const cap = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : 20;
  return withoutRepeats(matching(entries, text), text).slice(0, cap).map(({ words, ...entry }) => entry);
}

// A site that adds its state after the # (a map its place) is in the history once per state, each looking the same in
// the results: the first is enough.
function withoutRepeats(found, text) {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const keyOf = (entry) => `${urlKey(entry.url).split('#')[0]}\n${entry.title}`;
  const shown = new Set(found.filter((entry) => entry.kind !== 'history').map(keyOf)); // wherever they rank
  return found.filter((entry) => {
    if (entry.kind !== 'history') return true;
    const [page, ...rest] = urlKey(entry.url).split('#');
    const state = rest.join('#');
    const key = keyOf(entry);
    const plain = searchWords(page, entry.title);
    const repeat = shown.has(key) && !/^!?\//.test(state) && words.every((w) => plain.includes(w));
    shown.add(key);
    return !repeat;
  });
}

// Search the web with the browser's default engine, or with the one the Search box has picked.
export function searchWeb(text, engine = null, disposition = 'currentTab') {
  const q = text.trim();
  if (!q) return;
  if (!engine || engine.id === 'default') return chrome.search.query({ text: q, disposition: disposition === 'currentTab' ? 'CURRENT_TAB' : 'NEW_TAB' });
  const url = buildSearchUrl(engine, q);
  if (url) return open(url, disposition);
}

// The best match for `text`: an exact address match first (as when picking an address-bar suggestion), else the top matching() entry.
export const bestDialMatch = (list, text) => list.find((c) => c.url === text) || matching(list, text)[0] || null;

// Open the best match for what was typed (or the suggestion picked, by its address) where the address bar says to:
// onInputEntered's disposition. With no match, search the web for it.
// A match already open in a tab is switched to, its window brought forward, not opened a second time (when that tab is
// gone, it is opened as usual).
export async function jump(list, text, disposition = 'currentTab', engine = null) {
  const best = bestDialMatch(list, text);
  if (!best) return searchWeb(text, engine, disposition);
  if (best.tabId !== undefined && disposition === 'currentTab') {
    const switched = await Promise.resolve().then(() => chrome.tabs.update(best.tabId, { active: true })).then(() => true, () => false);
    if (switched) return Promise.resolve().then(() => chrome.windows?.update?.(best.windowId, { focused: true })).catch(() => {});
  }
  return open(best.url, disposition);
}

export function open(url, disposition) {
  return disposition === 'currentTab' ? chrome.tabs.update({ url }) : chrome.tabs.create({ url, active: disposition === 'newForegroundTab' });
}
