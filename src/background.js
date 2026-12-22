import { load, save, addDial, shortTitle, targetGroup, uid } from './store.js';
import { parseInvite } from './team.js';
import { parseCode } from './sync.js';
import { dialsOf, sameUrl } from './merge.js';
import { backUpIfDue, scheduleDrive } from './drive.js';
import { backUpWebDavIfDue, scheduleWebDav } from './webdav.js';
import { jumpList, matching, jump, open } from './jump.js';
import { t } from './i18n.js';
import { pending, remindAt } from './todos.js';
import { captureTab } from './thumbs.js';
import { siteIcon, siteMeta } from './hires.js';
import { checkLink } from './cleanup.js';
import { WHATS_NEW_ID } from './whatsnew.js';
import { fetchPageText } from './extract.js';
import { captureCurrentSnapshot } from './snapshots.js';
import { recordActiveDay, feedbackPageUrl } from './rating.js';
import { launchWorkspaceIntent, takeOrganizeAfterGrant } from './popup-workspace.js';

// Folders hold dials and other folders (merge.js). These four find and move one inside a group without ever leaving
// an empty folder behind, apart from the one a move is just about to fill.
const isFolder = (item) => Array.isArray(item.dials);
function folderPath(items, id, trail = []) {
  for (const item of items) {
    if (!isFolder(item)) continue;
    const path = [...trail, item];
    if (item.id === id) return path;
    const found = folderPath(item.dials, id, path);
    if (found) return found;
  }
  return null;
}
function placeOf(items, dial) {
  for (let i = 0; i < items.length; i++) if (items[i] === dial || items[i].id === dial.id) return { list: items, index: i };
  for (const item of items) {
    if (!isFolder(item)) continue;
    const found = placeOf(item.dials, dial);
    if (found) return found;
  }
}
function pruneEmptyFolders(items, keep = new Set()) {
  for (let i = items.length; i--;) {
    const item = items[i];
    if (!isFolder(item)) continue;
    pruneEmptyFolders(item.dials, keep);
    if (!item.dials.length && !keep.has(item)) items.splice(i, 1);
  }
}

const NEW_FOLDER = '+'; // the popup's "New folder" choice; '+' is nobody's id
function moveDialInGroup(group, dial, folderId, newFolderName) {
  const at = placeOf(group.dials, dial);
  if (!at) return;
  let list = group.dials;
  let keep = new Set();
  if (folderId === NEW_FOLDER) {
    const folder = { id: uid(), name: String(newFolderName || '').trim() || t('folder'), dials: [] };
    group.dials.push(folder);
    list = folder.dials;
    keep = new Set([folder]); // it is empty for the moment between taking the dial out and putting it in
  } else if (folderId) {
    const path = folderPath(group.dials, folderId) || [];
    keep = new Set(path);
    list = path.at(-1)?.dials || group.dials;
  }
  if (list === at.list) return;
  at.list.splice(at.index, 1);
  pruneEmptyFolders(group.dials, keep);
  list.push(dial);
}

// A saved add counts as an active day, and a new site is a rating moment the next new tab page picks up (rating.js).
// Never lets a storage failure get in the way of the add itself.
async function noteAddForRating(isNew) {
  try {
    const now = Date.now();
    const { activeDays } = await chrome.storage.local.get('activeDays');
    const recorded = recordActiveDay(activeDays, now);
    const patch = { ...(recorded.changed && { activeDays: recorded.activeDays }), ...(isNew && { ratingMomentPendingAt: now }) };
    if (Object.keys(patch).length) await chrome.storage.local.set(patch);
  } catch (err) {
    console.error('Rating note failed', err);
  }
}

// Toolbar button or page context menu: add the current page to the chosen group, with a screenshot of it as the
// thumbnail unless the caller turned that off. A page the group already has, in a folder too, is updated and can be
// moved instead of getting a second dial. `groupId` as the second argument is the popup's original calling form.
async function addTabOne(tab, options) {
  if (typeof options === 'string') options = { groupId: options };
  options ||= {};
  if (!tab?.url || !/^https?:/.test(tab.url)) return;
  const capture = options.capture !== false;
  const image = capture ? await captureTab(tab).catch(() => '') : '';
  const state = await load();
  const group = targetGroup(state, options.groupId ?? state.activeGroup);
  const title = typeof options.title === 'string' ? options.title.trim() : shortTitle(tab.title);
  const known = dialsOf(group).find((d) => sameUrl(d.url, tab.url));
  const hasFolder = options.folderId !== undefined;
  const isNew = !known;
  if (isNew) {
    const dial = addDial(state, group.id, { url: tab.url, title, image });
    if (hasFolder) moveDialInGroup(group, dial, options.folderId, options.newFolderName);
  } else {
    known.title = title;
    if (image) {
      known.image = image;
      delete known.pic; // the picture a synced list or a team still named for it (sync.js)
    }
    if (hasFolder) moveDialInGroup(group, known, options.folderId, options.newFolderName);
  }
  await save(state);
  await noteAddForRating(isNew);
  chrome.action.setBadgeText({ tabId: tab.id, text: '✓' }).catch(() => {});
  // Not chrome.alarms: they can't fire sooner than 30 s. If the worker stops first, the ✓ just stays on that tab.
  setTimeout(() => chrome.action.setBadgeText({ tabId: tab.id, text: '' }).catch(() => {}), 1500);
}

// One add at a time: store.js keeps one `known` set per worker, so two adds that load before either saves would
// otherwise make the second save treat the first dial as already known and overwrite it.
let adding = Promise.resolve();
function addTab(tab, options) {
  const done = adding.then(() => addTabOne(tab, options));
  adding = done.catch(() => {});
  return done;
}

// Right-click on a page or link: add it to the active group the user can change. On the toolbar icon: open the feedback
// page. The rows are made afresh whenever the service worker is told of an install or browser start; removeAll first
// keeps a restarted worker from doubling them.
function contextMenuCall(method, ...args) {
  return new Promise((resolve, reject) => {
    let finished = false;
    const finish = (fn, value) => {
      if (finished) return;
      finished = true;
      fn(value);
    };
    try {
      chrome.contextMenus[method](...args, () => {
        const error = chrome.runtime.lastError;
        if (error) finish(reject, new Error(error.message || String(error)));
        else finish(resolve);
      });
    } catch (err) {
      finish(reject, err);
    }
  });
}
async function createContextMenus() {
  if (!chrome.contextMenus) return;
  await contextMenuCall('removeAll');
  await contextMenuCall('create', {
    id: 'tabdial-add-page',
    title: t('ctxAddPage'),
    contexts: ['page'],
    documentUrlPatterns: ['http://*/*', 'https://*/*'],
  });
  await contextMenuCall('create', {
    id: 'tabdial-add-link',
    title: t('ctxAddLink'),
    contexts: ['link'],
    targetUrlPatterns: ['http://*/*', 'https://*/*'],
  });
  // Last, so a failure here leaves the two above. Chrome and Firefox both read a single & in a title as an access key.
  await contextMenuCall('create', { id: 'tabdial-feedback', title: t('feedbackIdeas').replaceAll('&', '&&'), contexts: ['action'] });
}
// Install and startup can arrive together after a browser update. Queue the recreate so two workers of this event
// pair can't interleave removeAll/create and either duplicate an id or remove rows the other just made.
let contextMenuSetup = Promise.resolve();
function setupContextMenus() {
  contextMenuSetup = contextMenuSetup.then(() => createContextMenus().catch((err) => console.error('Context menu setup failed', err)));
  return contextMenuSetup;
}
function linkTitle(url, selection) {
  const picked = String(selection || '').trim();
  if (picked) return picked;
  try {
    const link = new URL(url);
    return `${link.hostname}${link.pathname === '/' ? '' : link.pathname}`;
  } catch {
    return url.replace(/^https?:\/\//, '');
  }
}
chrome.contextMenus?.onClicked.addListener(async (info, tab) => {
  try {
    if (info.menuItemId === 'tabdial-feedback') await chrome.tabs.create({ url: feedbackPageUrl(chrome.runtime.getManifest().version, 'menu') });
    if (info.menuItemId === 'tabdial-add-page') await addTab(tab);
    if (info.menuItemId !== 'tabdial-add-link' || !/^https?:/.test(info.linkUrl || '')) return;
    await addTab({ id: tab?.id, windowId: tab?.windowId, url: info.linkUrl, title: linkTitle(info.linkUrl, info.selectionText) }, { capture: false });
  } catch (err) {
    console.error('Context menu action failed', err);
  }
});

// Remember when Tabdial arrived (existing installs count from this update) for the one-time rating prompt,
// and point uninstalls at a short, optional feedback page. Chrome keeps the uninstall URL across restarts.
// A new install opens the real new tab once; the keep-page tip waits for the first new tab the user opens.
chrome.runtime.onInstalled.addListener(async ({ reason } = {}) => {
  try {
    if (reason === 'install') await chrome.storage.local.set({ whatsNewSeen: WHATS_NEW_ID, keepConfirmState: 'pending' }); // before opening tabs so the first real new tab never races install setup
    if (reason === 'update') {
      const { whatsNewSeen, whatsNewPending } = await chrome.storage.local.get(['whatsNewSeen', 'whatsNewPending']);
      if (whatsNewSeen !== WHATS_NEW_ID && whatsNewPending !== WHATS_NEW_ID) await chrome.storage.local.set({ whatsNewPending: WHATS_NEW_ID });
    }
    const { installedAt } = await chrome.storage.local.get('installedAt');
    if (!installedAt) await chrome.storage.local.set({ installedAt: Date.now() });
    await chrome.runtime.setUninstallURL(`https://nexuscortex.dev/tabdial/bye/?v=${chrome.runtime.getManifest().version}`);
    await planReminders(); // an update drops the alarms
  } catch (err) {
    console.error('Tabdial setup failed', err);
  }
  await setupContextMenus();
  scheduleSnapshot();
  if (reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL ? chrome.runtime.getURL('newtab.html?installed=1') : 'newtab.html?installed=1' }).catch(() => {}); // fails in a Firefox where every window is private
  scheduleWebDav().catch(() => {});
});

// The daily Google Drive and WebDAV backups (drive.js, webdav.js). Each alarm only exists while its backup is connected.
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'drive') backUpIfDue().catch((err) => console.error('Drive backup failed', err));
  if (alarm.name === 'webdav') backUpWebDavIfDue().catch((err) => console.error('WebDAV backup failed', err));
  if (alarm.name.startsWith(REMIND)) remind(alarm.name).catch((err) => console.error('To-do reminder failed', err));
});
chrome.runtime.onStartup.addListener(async () => {
  await setupContextMenus();
  scheduleSnapshot();
  scheduleDrive().catch(() => {});
  scheduleWebDav().catch(() => {});
  planReminders().catch(() => {});
});

// Automatic snapshots (snapshots.js): while the user has allowed reading tabs, the open windows are written down, locally
// and without any request, a few seconds after the tabs change; a window closing is written down at once. A burst of
// changes shares the one pending write (a page that rewrites its title every second must not postpone it for ever).
// Without the permission a capture does nothing, and nothing here ever asks for it.
const SNAPSHOT_DELAY_MS = 4000;
let snapshotTimer = null;
const snapshotNow = (reason) => captureCurrentSnapshot({ reason }).catch((err) => console.error('Snapshot failed', err));
function scheduleSnapshot(reason = 'auto') {
  if (reason !== 'auto') {
    clearTimeout(snapshotTimer);
    snapshotTimer = null;
    return snapshotNow(reason);
  }
  snapshotTimer ??= setTimeout(() => {
    snapshotTimer = null;
    snapshotNow('auto');
  }, SNAPSHOT_DELAY_MS);
}
for (const name of ['onCreated', 'onRemoved', 'onMoved', 'onAttached', 'onDetached']) chrome.tabs?.[name]?.addListener(() => scheduleSnapshot());
chrome.tabs?.onUpdated?.addListener((id, change) => {
  if ('url' in change || 'title' in change || 'groupId' in change) scheduleSnapshot();
});
chrome.windows?.onRemoved?.addListener(() => scheduleSnapshot('window-closed'));

// To-do reminders (todos.js): a to-do not done with a due time has an alarm, `todo:<id>|<due>`, made again whenever
// the to-dos change, here or synced in. When it goes off, a notification says it, if the user allowed them (the new tab
// page asks: newtab.js openDue). One whose time went by while the browser was closed has none: the list shows it red.
const REMIND = 'todo:';
const storedTodos = async () => (await chrome.storage.local.get('tabdial')).tabdial?.todos || [];
async function planReminders(todos) {
  todos ??= await storedTodos();
  const want = new Map(pending(todos).filter((x) => remindAt(x.due) > Date.now()).map((x) => [`${REMIND}${x.id}|${x.due}`, remindAt(x.due)]));
  const have = (await chrome.alarms.getAll()).filter((a) => a.name.startsWith(REMIND)).map((a) => a.name);
  await Promise.all([...have.filter((name) => !want.has(name)).map((name) => chrome.alarms.clear(name)),
    ...[...want].filter(([name]) => !have.includes(name)).map(([name, when]) => chrome.alarms.create(name, { when }))]);
}
async function remind(name) {
  const [id, due] = name.slice(REMIND.length).split('|');
  const todo = (await storedTodos()).find((x) => x.id === id);
  if (!todo || todo.done || todo.due !== due || !chrome.notifications) return;
  await chrome.notifications.create(name, { type: 'basic', iconUrl: chrome.runtime.getURL('icons/128.png'), title: t('todos'), message: todo.text });
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.tabdial) planReminders(changes.tabdial.newValue?.todos || []).catch(() => {});
});
// A click opens a new tab, which is Tabdial's page with the list. The API is there only once the permission is.
chrome.notifications?.onClicked.addListener((name) => {
  if (!name.startsWith(REMIND)) return;
  chrome.notifications.clear(name);
  chrome.tabs.create({});
});

// Jump (jump.js): the address bar's suggestions for `z …`. The best match is the default one (Enter), then the next
// ones. Until the user allows the browsing history, the last row offers it, unless they once said no: picking it opens
// Settings with what was typed. Chrome shows at most 8 rows, the default one included, and reads the descriptions as
// XML; Firefox shows them as plain text.
const xml = (s) => (location.protocol === 'moz-extension:' ? s
  : s.replace(/[&<>"']/g, (c) => `&${{ '&': 'amp', '<': 'lt', '>': 'gt', '"': 'quot', "'": 'apos' }[c]};`));
const describe = ({ url, title, open, stackName }) => (location.protocol === 'moz-extension:' ? [title, url, stackName && `[${stackName}]`].filter(Boolean).join(' – ')
  : `${open ? '● ' : ''}${title ? `${xml(title)} <dim>–</dim> ` : ''}<url>${xml(url)}</url>${stackName ? ` <dim>[${xml(stackName)}]</dim>` : ''}`);
let session; // the dials and the history, read once per address bar session
let typed = ''; // picking the history row puts its own text in place of what was typed
const jumpData = () => (session ??= load().then(jumpList));

chrome.omnibox.onInputStarted.addListener(() => {
  session = null;
  chrome.omnibox.setDefaultSuggestion({ description: xml(t('jumpType')) });
});
chrome.omnibox.onInputChanged.addListener(async (text, suggest) => {
  if (text === t('jumpHistory')) return;
  typed = text;
  const { allowed, list } = await jumpData();
  const [top, ...more] = matching(list, text);
  const offer = !allowed && !(await chrome.storage.local.get('historyDeclined')).historyDeclined;
  chrome.omnibox.setDefaultSuggestion({ description: top ? describe(top) : xml(t(text.trim() ? 'jumpSearch' : 'jumpType', text)) });
  const rows = more.slice(0, offer ? 6 : 7).map((c) => ({ content: c.url, description: describe(c) }));
  if (offer) rows.push({ content: t('jumpHistory'), description: xml(t('jumpHistory')) });
  suggest(rows);
});
chrome.omnibox.onInputEntered.addListener(async (text, disposition) => {
  await chrome.storage.local.set({ jumpHintDone: true }); // no need for the new tab page's tip about Jump anymore
  if (text === t('jumpHistory')) await open(`${chrome.runtime.getURL('newtab.html')}?jump=${encodeURIComponent(typed)}`, disposition);
  else await jump((await jumpData()).list, text, disposition);
});

// Teams: the join page on nexuscortex.dev (manifest: externally_connectable; Chrome and Edge only) hands over an invite
// link. Its tab turns into the new tab page, which names the team and asks before joining. Sync between browsers: the
// same page hands over a link with a sync code, and the new tab page asks before using it.
chrome.runtime.onMessageExternal?.addListener((message, sender, respond) => {
  if (sender.origin !== 'https://nexuscortex.dev' || !sender.tab || !(parseInvite(message?.join) || parseCode(message?.join))) return;
  chrome.tabs.update(sender.tab.id, { url: `${chrome.runtime.getURL('newtab.html')}#join=${encodeURIComponent(message.join)}` });
  respond({ ok: true });
});

chrome.runtime.onMessage.addListener(({ addTab: tab, ...options }, sender, respond) => {
  if (!tab) return;
  addTab(tab, options).catch((err) => {
    console.error('Adding the page failed', err);
    chrome.action.setBadgeText({ tabId: tab.id, text: '!' }).catch(() => {});
  }).then(respond);
  return true; // the popup waits for the answer before it closes
});

// "Get sharper icons" (hires.js): the asks of a dial's site run here, not on the new tab page — a fetch a page
// makes lets Chromium preload whatever the response's Link header names, with the site's cookies; a service
// worker's fetch preloads nothing. The page rasterizes an SVG answer itself (a worker has no Image).
// AI briefs (workspace.js): fetch a public page without cookies here, where Chromium never preloads its linked
// resources with the page's cookies. The answer goes back only to this extension's own pages.
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (typeof message?.fetchPageText !== 'string' || sender?.id !== chrome.runtime.id) return;
  fetchPageText(message.fetchPageText).then(respond, () => respond({ ok: false, reason: 'network' }));
  return true;
});

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (typeof message?.siteMeta !== 'string' || sender?.id !== chrome.runtime.id) return;
  siteMeta(message.siteMeta).then(respond, () => respond({ title: '', icon: '' }));
  return true;
});

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (typeof message?.siteIcon !== 'string' || sender.id !== chrome.runtime.id) return;
  siteIcon(message.siteIcon).then((icon) => respond({ icon }), () => respond({ icon: '' }));
  return true; // the answer goes when the icon comes back (or doesn't)
});

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (typeof message?.checkLink !== 'string' || sender?.id !== chrome.runtime.id) return;
  checkLink(message.checkLink).then(respond, () => respond({ ok: false, status: 0, reason: 'network' }));
  return true;
});

// Unpacked builds only (store installs get an update_url): lets the e2e test drive the toolbar path.
if (!chrome.runtime.getManifest().update_url) globalThis.addTab = addTab;

// The popup's "organize" setup button asks for reading tabs; the browser closes the popup while its prompt is up, so the
// grant is followed here: the mark the popup left (if fresh, and not already taken by a popup that survived) organizes
// that window in the new tab page, exactly as the popup would have.
chrome.permissions?.onAdded?.addListener(async (added) => {
  if (!added?.permissions?.includes('tabs')) return;
  const mark = await takeOrganizeAfterGrant();
  if (mark) launchWorkspaceIntent('organize', { windowId: mark.windowId, allWindows: false }).catch(() => {});
});
