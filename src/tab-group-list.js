// The browser's tab groups as both lists of open tabs show them (the Workspace rail and the drawer's Tabs tab): a heading
// with the group's color, name and count, and its tabs indented under it. Whether a group is folded is the browser's
// `collapsed`. A group holding its window's active tab folds here only, kept in memory: the browser would switch tabs away.
import { t } from './i18n.js';
import { tabGroupSegments } from './newtab-logic.js';
import { hasTabGroups } from './permissions-center.js';

const foldedHere = new Set();
const wanted = new Map(); // group id -> `{ open, group }` while the browser catches up with the last click

// A group folded here goes by the browser again once the browser folds or removes it, seen or not. When the active tab
// only leaves it, it stays folded here: that is what the user asked of the list.
const forgetFolded = (group) => { if (group.collapsed) foldedHere.delete(group.id); };
const forgetRemoved = (group) => foldedHere.delete(group.id);
function watchFolds() {
  for (const [event, listener] of [[chrome.tabGroups.onUpdated, forgetFolded], [chrome.tabGroups.onRemoved, forgetRemoved]]) {
    if (event && !event.hasListener(listener)) event.addListener(listener);
  }
}

// The groups of every window, or none when the browser can't or may not tell: the lists are then flat.
export async function queryTabGroups() {
  try {
    if (!await hasTabGroups()) return [];
    watchFolds(); // here, where both lists come and the permission is known to be there
    return await chrome.tabGroups.query({});
  } catch {
    return [];
  }
}

const setOpen = (head, list, open) => {
  head.setAttribute('aria-expanded', String(open));
  list.hidden = !open;
};
// Every heading for the group follows the settled state, except rows drawn for a search (which stay open to show hits).
const showAll = (id, open) => {
  for (const head of document.querySelectorAll(`.tg-head[data-group-id="${id}"]`)) {
    if (!head.dataset.searching && head.nextElementSibling) setOpen(head, head.nextElementSibling, open);
  }
};

// Brings the browser to what the last click on a group's heading asked for, however many came while it was at it.
async function settle(id, ask) {
  let open;
  while (open !== ask.open) {
    open = ask.open;
    try {
      const group = await chrome.tabGroups.get(id); // its window and fold as they are now: the list may be older
      if (open !== ask.open) continue;
      if (open) foldedHere.delete(id);
      if (group.collapsed === open) {
        if (!open) {
          const [active] = await chrome.tabs.query({ active: true, windowId: group.windowId });
          if (open !== ask.open) continue;
          if (active?.groupId === id) {
            foldedHere.add(id);
            showAll(id, open);
            continue;
          }
        }
        await chrome.tabGroups.update(id, { collapsed: !open });
        if (open !== ask.open) continue;
      }
      ask.group.collapsed = !open;
      showAll(id, open);
    } catch {
      if (open === ask.open) showAll(id, !open);
    }
  }
  wanted.delete(id);
}

// `row(tab)` draws one tab. While a search narrows the tabs (`searching`) every group shows its hits, and folding one
// leaves the browser's alone.
export function tabGroupRows(tabs, groups, row, searching = false) {
  return tabGroupSegments(tabs, groups).map((part) => (part.tab ? row(part.tab) : groupRow(part, row, searching)));
}

const make = (tag, className, textContent = '') => Object.assign(document.createElement(tag), { className, textContent });

function chevron() {
  const [svg, use] = ['svg', 'use'].map((tag) => document.createElementNS('http://www.w3.org/2000/svg', tag));
  svg.setAttribute('class', 'i');
  svg.setAttribute('aria-hidden', 'true');
  use.setAttribute('href', '#i-chevron-down');
  svg.append(use);
  return svg;
}

function groupRow({ group, tabs }, row, searching) {
  const li = make('li', 'tg');
  li.dataset.color = group.color;
  const head = make('button', 'tg-head');
  head.type = 'button';
  head.dataset.groupId = group.id;
  if (searching) head.dataset.searching = '1';
  const name = group.title || t('tabGroupUntitled');
  head.title = name;
  const label = make('span', 'tg-name', name);
  label.dir = 'auto'; // the name's own direction, so a long one is cut at its end
  head.append(chevron(), make('span', 'tg-dot'), label, make('span', 'tg-n', String(tabs.length)));
  const list = make('ul', 'tg-list');
  list.append(...tabs.map((tab) => row(tab)));
  const ask = wanted.get(group.id);
  if (ask && !searching) ask.group = group;
  setOpen(head, list, searching || (ask ? ask.open : !(group.collapsed || foldedHere.has(group.id))));
  head.addEventListener('click', () => {
    const open = list.hidden;
    setOpen(head, list, open);
    if (searching) return;
    const running = wanted.get(group.id);
    if (running) {
      running.open = open;
      return;
    }
    const asked = { open, group };
    wanted.set(group.id, asked);
    settle(group.id, asked);
  });
  li.append(head, list);
  return li;
}
