import { load, save, addDial, shortTitle, targetGroup, uid } from './store.js';
import { parseInvite } from './team.js';
import { parseCode } from './sync.js';
import { dialsOf, holdLockFor, sameUrl, urlKey } from './merge.js';
import { backUpIfDue, scheduleDrive } from './drive.js';
import { backUpWebDavIfDue, scheduleWebDav } from './webdav.js';
import { jumpList, matching, jump, open } from './jump.js';
import { t, uiLanguage } from './i18n.js';
import { pending, remindAt } from './todos.js';
import { WIDGET_TIMER_PREFIX, WIDGET_TIMERS_KEY, timerAlarmsFromMap, pruneOrphanTimers } from './widgets.js';
import { captureTab } from './thumbs.js';
import { siteIcon, siteMeta } from './hires.js';
import { checkLink } from './cleanup.js';
import { WHATS_NEW_ID } from './whatsnew.js';
import { fetchPageText } from './extract.js';
import { captureCurrentSnapshot, clearSnapshots } from './snapshots.js';
import { recordActiveDay, feedbackPageUrl } from './rating.js';
import { TASK_CARDS_SWITCH_KEY, launchWorkspaceIntent, takeOrganizeAfterGrant } from './popup-workspace.js';
import { detectFileSchemeAccess, normalTabs } from './stacks.js';
import { hasTabGroups } from './permissions-center.js';
import {
  AI_GROUP_SENT_KEY,
  aiSentKey,
  AUTO_TAB_GROUPS_KEY,
  MAX_AI_GROUP_WINDOWS,
  aiGroupWindowIds,
  applyTabGroupPlans,
  buildWindowUndoSnapshot,
  forgetPrivateTabGroupUndo,
  planAutoGroupForTab,
  planTabGroupsByWindow,
  planWindowAiTabGroups,
  prepareAiTabGroupInputs,
  readTabGroupUndo,
  restartTabGroupUndo,
  undoTabGroups,
} from './tab-groups.js';
import { CLUSTER_CONSENT_KEY, coversTabGroups, requestSmartCluster } from './cluster.js';
import { resolveByokConfig } from './brief.js';
import { noteBriefQuota, purchaseId } from './pay.js';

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

// One add at a time, so that each loads what the one before saved: two loading together would not see each other's
// dial, and could both add the same address.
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

chrome.runtime.onConnect.addListener(holdLockFor); // a private window's page borrows the shared locks (merge.js)

// Remember when Tabdial arrived (existing installs count from this update) for the one-time rating prompt,
// and point uninstalls at a short, optional feedback page. Chrome keeps the uninstall URL across restarts.
// A new install opens the real new tab once; the keep-page tip waits for the first new tab the user opens.
chrome.runtime.onInstalled.addListener(async ({ reason, previousVersion } = {}) => {
  try {
    if (reason === 'install') await chrome.storage.local.set({ whatsNewSeen: WHATS_NEW_ID, keepConfirmState: 'pending', firstDayBar: 'pending', [TASK_CARDS_SWITCH_KEY]: false }); // before opening tabs so the first real new tab never races install setup
    if (reason === 'update') {
      // Snapshots saved before 1.3.0 may hold private tabs and can't be told apart: where those were visible, start over.
      const [major, minor] = String(previousVersion).split('.').map(Number);
      try {
        if ((major < 1 || (major === 1 && minor < 3)) && await chrome.extension?.isAllowedIncognitoAccess?.()) await clearSnapshots();
      } catch (err) {
        console.error('Dropping the old snapshots failed', err); // the rest of the setup still runs
      }
      const { whatsNewSeen, whatsNewPending, [TASK_CARDS_SWITCH_KEY]: cardsSwitch } = await chrome.storage.local.get(['whatsNewSeen', 'whatsNewPending', TASK_CARDS_SWITCH_KEY]);
      // Installed before 1.4.1, when the header always had the switcher: it stays. A later install wrote false above.
      if (cardsSwitch === undefined) await chrome.storage.local.set({ [TASK_CARDS_SWITCH_KEY]: true });
      if (whatsNewSeen !== WHATS_NEW_ID && whatsNewPending !== WHATS_NEW_ID) await chrome.storage.local.set({ whatsNewPending: WHATS_NEW_ID });
    }
    const { installedAt } = await chrome.storage.local.get('installedAt');
    if (!installedAt) await chrome.storage.local.set({ installedAt: Date.now() });
    await chrome.runtime.setUninstallURL(`https://nexuscortex.dev/tabdial/bye/?v=${chrome.runtime.getManifest().version}`);
    await planReminders(); // an update drops the alarms
    await planWidgetTimers();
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
  if (alarm.name.startsWith(WIDGET_TIMER_PREFIX)) fireWidgetTimer(alarm.name).catch((err) => console.error('Widget timer notification failed', err));
});
chrome.runtime.onStartup.addListener(async () => {
  await setupContextMenus();
  scheduleSnapshot();
  scheduleDrive().catch(() => {});
  scheduleWebDav().catch(() => {});
  planReminders().catch(() => {});
  planWidgetTimers().catch(() => {});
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
// In-place native browser tab grouping (tab-groups.js) and opt-in background auto-grouping.
// Operations run serially with a re-entrancy counter so our own tab-group mutations never trigger auto-grouping loops.
const AUTO_GROUP_DELAY_MS = 450;
const AUTO_GROUPED_SEEN_KEY = 'tabdialAutoGroupedSeen';
const MAX_AUTO_GROUPED_SEEN = 300;
const AI_REQUEST_MS = 28_000; // a browser stops a worker whose request has no answer after 30 s: fail before that
const BYOK_CORS_HOSTS = new Set(['api.openai.com', 'api.anthropic.com', 'generativelanguage.googleapis.com', 'openrouter.ai']);
const CLUSTER_CLOUD_DATA = { data_collection: ['browsingActivity', 'authenticationInfo'] };
let groupingQueue = Promise.resolve();
let groupingBusyDepth = 0;
let autoGroupEnabled = false;
let autoGroupLoaded = false;
let autoSeenLoaded = false;
let autoGroupLoadPromise = null;
const autoGroupTimers = new Map();
const autoGroupedSeen = new Map();
const pendingForgottenAutoSeen = new Set(); // tabs closed before the stored record was read: dropped from it once it is
const seenStorageArea = () => chrome.storage?.session ?? null;

function withGroupingLock(work) {
  const run = groupingQueue.then(async () => {
    groupingBusyDepth++;
    try {
      return await work();
    } finally {
      if (--groupingBusyDepth === 0) catchUpAfterGrouping().catch(() => {});
    }
  });
  groupingQueue = run.catch(() => {});
  return run;
}

// Tabs that loaded, or left a group, while grouping held the lock: whether the run left them loose tells which.
const meanwhile = new Map(); // tab id -> it left a group
async function catchUpAfterGrouping() {
  const seen = [...meanwhile];
  meanwhile.clear();
  for (const [id, left] of seen) {
    const tab = await chrome.tabs.get(id).catch(() => null);
    if (!tab || tab.groupId >= 0) continue;
    if (left) rememberAutoGrouped(tab); // taken out by hand: stays out
    else scheduleAutoGroupForTab(id, tab);
  }
}

// A worker that just woke up must not write before it has read: its memory is empty and would erase what the last one
// kept. Until then changes wait in memory, and the load below merges them and writes once.
function persistAutoGroupedSeen() {
  if (!autoSeenLoaded) {
    ensureAutoGroupSettingLoaded();
    return;
  }
  const area = seenStorageArea();
  if (!area?.set) return;
  while (autoGroupedSeen.size > MAX_AUTO_GROUPED_SEEN) {
    const oldest = autoGroupedSeen.keys().next().value;
    autoGroupedSeen.delete(oldest);
  }
  const obj = {};
  for (const [id, key] of autoGroupedSeen) obj[String(id)] = key;
  area.set({ [AUTO_GROUPED_SEEN_KEY]: obj }).catch(() => {});
}

function ensureAutoGroupSettingLoaded() {
  if (autoGroupLoaded && autoSeenLoaded) return Promise.resolve(autoGroupEnabled);
  if (!autoGroupLoadPromise) {
    autoGroupLoadPromise = Promise.all([
      chrome.storage.local.get(AUTO_TAB_GROUPS_KEY).catch(() => ({})),
      // null: the read failed, so nothing is merged or written yet and the next event tries again.
      autoSeenLoaded ? null : Promise.resolve(seenStorageArea()?.get?.(AUTO_GROUPED_SEEN_KEY)).then((r) => r ?? {}, () => null),
    ])
      .then(([got, seenGot]) => {
        if (!autoGroupLoaded) autoGroupEnabled = got?.[AUTO_TAB_GROUPS_KEY] === true; // storage.onChanged may have told already
        autoGroupLoaded = true;
        if (!autoSeenLoaded && seenGot) mergeStoredAutoSeen(seenGot[AUTO_GROUPED_SEEN_KEY]);
        return autoGroupEnabled;
      })
      .catch(() => false)
      .finally(() => { autoGroupLoadPromise = null; });
  }
  return autoGroupLoadPromise;
}

function mergeStoredAutoSeen(stored) {
  const restored = new Map();
  for (const [k, v] of Object.entries(stored && typeof stored === 'object' ? stored : {})) {
    const id = Number(k);
    if (Number.isInteger(id) && id >= 0 && typeof v === 'string' && v) restored.set(id, v);
  }
  let changed = autoGroupedSeen.size > 0;
  for (const id of pendingForgottenAutoSeen) changed = restored.delete(id) || changed;
  pendingForgottenAutoSeen.clear();
  for (const [id, v] of autoGroupedSeen) {
    restored.delete(id); // set again below, as the newest
    restored.set(id, v);
  }
  autoGroupedSeen.clear();
  for (const [id, v] of restored) autoGroupedSeen.set(id, v);
  autoSeenLoaded = true;
  if (changed) persistAutoGroupedSeen();
}

function clearAutoGroupTimer(tabId) {
  const timer = autoGroupTimers.get(tabId);
  if (timer) {
    clearTimeout(timer);
    autoGroupTimers.delete(tabId);
  }
}

function rememberAutoGrouped(tab) {
  const tabId = tab?.id;
  const rawUrl = tab?.url;
  if (tab?.incognito !== true && Number.isInteger(tabId) && typeof rawUrl === 'string' && rawUrl) {
    pendingForgottenAutoSeen.delete(tabId);
    autoGroupedSeen.delete(tabId);
    autoGroupedSeen.set(tabId, urlKey(rawUrl));
    persistAutoGroupedSeen();
  }
}

function forgetAutoGrouped(tabId) {
  const known = autoGroupedSeen.delete(tabId);
  if (!autoSeenLoaded) pendingForgottenAutoSeen.add(tabId);
  if (known || !autoSeenLoaded) persistAutoGroupedSeen();
}

function rememberGroupedTabsFromPlans(plans, tabsById) {
  for (const plan of Array.isArray(plans) ? plans : []) {
    for (const group of Array.isArray(plan?.groups) ? plan.groups : []) {
      for (const tabId of Array.isArray(group?.tabIds) ? group.tabIds : []) {
        rememberAutoGrouped(tabsById.get(tabId));
      }
    }
  }
}

const ownNewTabUrlOf = () => (chrome.runtime?.getURL ? chrome.runtime.getURL('newtab.html') : '');
const allowFileAccess = () => detectFileSchemeAccess().then((r) => r?.allowed === true, () => false);

async function queryExistingGroupsMap(windowId) {
  if (typeof chrome.tabGroups?.query !== 'function') return {};
  try {
    const groups = await chrome.tabGroups.query({ windowId });
    const out = {};
    for (const group of Array.isArray(groups) ? groups : []) {
      if (Number.isInteger(group?.id) && group.id >= 0) out[group.id] = group;
    }
    return out;
  } catch {
    return {};
  }
}

function byokCustomOriginPattern(cfg) {
  const resolved = resolveByokConfig(cfg);
  if (!resolved) return '';
  let url;
  try {
    url = new URL(resolved.baseUrl);
  } catch {
    return '';
  }
  if (BYOK_CORS_HOSTS.has(url.hostname) || url.hostname.includes(':')) return '';
  return `${url.origin}/*`;
}

async function checkAiGroupConsent() {
  const got = await chrome.storage.local.get(['tabdialBriefByok', CLUSTER_CONSENT_KEY]).catch(() => ({}));
  if (!coversTabGroups(got?.[CLUSTER_CONSENT_KEY])) return { ok: false, code: 'needs_consent' };
  const byok = resolveByokConfig(got.tabdialBriefByok);
  if (byok) {
    const originPattern = byokCustomOriginPattern(got.tabdialBriefByok);
    if (originPattern) {
      const allowed = await chrome.permissions?.contains?.({ origins: [originPattern] }).catch(() => false);
      if (allowed !== true) return { ok: false, code: 'needs_consent' };
    }
    return { ok: true, byok };
  }
  if (typeof chrome.permissions?.getAll === 'function') {
    const all = await chrome.permissions.getAll().catch(() => ({}));
    if (all && 'data_collection' in all) {
      const allowed = await chrome.permissions.contains?.(CLUSTER_CLOUD_DATA).catch(() => false);
      if (allowed !== true) return { ok: false, code: 'needs_consent' };
    }
  }
  return { ok: true, byok: null };
}

const aiSentRecord = async () => (await seenStorageArea()?.get?.(AI_GROUP_SENT_KEY).catch(() => ({})))?.[AI_GROUP_SENT_KEY] || {};

// What the AI has seen and left loose: its window isn't sent again for these. What it put in a group is forgotten, so
// that one loose again (refused by the browser, undone, taken out by hand, gone elsewhere meanwhile) is asked about.
async function rememberAiSent(windowId, asked, plan) {
  const grouped = new Set(plan.groups.flatMap((group) => group.tabIds));
  const record = await aiSentRecord();
  const left = new Set(record[windowId]);
  const placed = (item) => item.tabIds.some((id) => grouped.has(id));
  for (const item of asked) if (placed(item)) left.delete(aiSentKey(item.url));
  for (const item of asked) if (!placed(item)) left.add(aiSentKey(item.url));
  record[windowId] = [...left];
  await seenStorageArea()?.set?.({ [AI_GROUP_SENT_KEY]: record }).catch(() => {});
}

async function handleGroupOpenTabs(options = {}) {
  const mode = options?.mode === 'ai' ? 'ai' : 'local';
  const allWindows = options?.allWindows === true;
  const windowId = Number.isInteger(options?.windowId) ? options.windowId : null;
  if (!(await hasTabGroups())) return { ok: false, code: 'missing_permission' };

  const ownNewTabUrl = ownNewTabUrlOf();
  const allowFile = await allowFileAccess();

  let targetTabs = [];
  if (allWindows) targetTabs = await chrome.tabs.query({});
  else if (windowId !== null) targetTabs = await chrome.tabs.query({ windowId });
  else targetTabs = await chrome.tabs.query({ currentWindow: true });
  // Private windows are only grouped by hand, from inside: never sent, never part of "all windows".
  if (mode === 'ai' || allWindows) targetTabs = normalTabs(targetTabs);

  const buckets = new Map();
  for (const tab of Array.isArray(targetTabs) ? targetTabs : []) {
    if (!Number.isInteger(tab?.windowId) || tab.windowId < 0) continue;
    if (!buckets.has(tab.windowId)) buckets.set(tab.windowId, []);
    buckets.get(tab.windowId).push(tab);
  }
  if (!buckets.size) return { ok: true, changed: false, groupCount: 0, tabCount: 0 };

  const existingGroupsByWindow = {};
  const snapshotBefore = []; // each window as read: what the user touches after this stays as they put it
  const tabsById = new Map();
  const fullWinTabsByWindow = new Map();
  for (const [winId, tabsInWin] of buckets) {
    const fullWinTabs = allWindows ? tabsInWin : await chrome.tabs.query({ windowId: winId });
    const existingGroups = await queryExistingGroupsMap(winId);
    existingGroupsByWindow[winId] = existingGroups;
    fullWinTabsByWindow.set(winId, fullWinTabs);
    snapshotBefore.push(buildWindowUndoSnapshot(fullWinTabs, existingGroups));
    for (const tab of Array.isArray(fullWinTabs) ? fullWinTabs : []) {
      if (Number.isInteger(tab?.id)) tabsById.set(tab.id, tab);
    }
  }

  if (mode === 'local') {
    const planned = planTabGroupsByWindow(targetTabs, {
      existingGroupsByWindow,
      ownNewTabUrl,
      allowFile,
      categoryLabel: (key) => t(key),
      localFileLabel: t('localFileLabel'),
    });
    const res = await applyTabGroupPlans(planned.plans, { snapshotBefore });
    if (res.changed) rememberGroupedTabsFromPlans(planned.plans, tabsById);
    return res;
  }

  const consent = await checkAiGroupConsent();
  if (!consent.ok) return { ok: false, code: consent.code };
  const byok = consent.byok;
  const id = byok ? undefined : await purchaseId().catch(() => undefined);
  const sent = await aiSentRecord();
  const wanted = aiGroupWindowIds([...fullWinTabsByWindow.values()].flat(), {
    existingGroups: Object.assign({}, ...Object.values(existingGroupsByWindow)), currentWindowId: windowId, ownNewTabUrl, sent,
  });
  const sending = wanted.slice(0, MAX_AI_GROUP_WINDOWS);
  const left = wanted.length > sending.length ? { leftWindows: wanted.length - sending.length, ownKey: Boolean(byok) } : {};
  // Each window is grouped as soon as its answer is here: a worker the browser stops midway has used what was paid for.
  const run = `${Date.now()}-${Math.random()}`;
  const done = { changed: false, groupCount: 0, tabCount: 0 };
  let failure = null;
  for (const winId of sending) {
    const winTabs = fullWinTabsByWindow.get(winId);
    const prepared = prepareAiTabGroupInputs(winTabs, {
      existingGroups: existingGroupsByWindow[winId] || {},
      ownNewTabUrl,
      answered: sent[winId],
    });
    try {
      const result = await requestSmartCluster({
        tabs: prepared.uniqueTabs,
        existingCards: prepared.existingCards,
        lang: uiLanguage(),
        byok,
        purchaseId: id,
        signal: AbortSignal.timeout(AI_REQUEST_MS),
      });
      if (result?.provider === 'cloud') {
        noteBriefQuota({
          remaining: result.remaining,
          tier: result.tier,
          period: result.period,
          limit: result.limit,
          packAvailable: result.packAvailable,
        }).catch(() => {});
      }
      const plan = planWindowAiTabGroups(winTabs, result?.groups || [], {
        existingGroups: existingGroupsByWindow[winId] || {},
        ownNewTabUrl,
        answered: sent[winId],
      });
      const res = await applyTabGroupPlans([plan], { snapshotBefore, run }); // the user may have moved on meanwhile
      await rememberAiSent(winId, prepared.uniqueTabs, plan);
      if (res.changed) {
        rememberGroupedTabsFromPlans([plan], tabsById);
        Object.assign(done, { changed: true, groupCount: done.groupCount + res.groupCount, tabCount: done.tabCount + res.tabCount });
      }
      if (!res.ok) { // the browser kept refusing: no more windows are sent, or charged, for now
        failure = { code: res.code, leftWindows: wanted.length - sending.indexOf(winId) };
        break;
      }
    } catch (err) {
      if (err?.code === 'limit_reached') { // a full free pool says nothing about the user's own balance
        noteBriefQuota({
          remaining: Number.isFinite(err.remaining) ? err.remaining : 0,
          tier: err.tier,
          period: err.period,
          packAvailable: err.packAvailable,
        }).catch(() => {});
      }
      // A 429 without a reason of its own is the per-minute limit.
      const busy = err?.status === 429 && !['free_pool_exhausted', 'insufficient_quota'].includes(err.code);
      failure = {
        code: busy ? 'rate_limited' : typeof err?.code === 'string' ? err.code : 'ai_failed', // a timeout's code is a number
        leftWindows: wanted.length - sending.indexOf(winId),
        message: err?.message || '',
        remaining: err?.remaining,
        tier: err?.tier,
        period: err?.period,
        packAvailable: err?.packAvailable,
      };
      break;
    }
  }
  if (done.changed) Object.assign(done, await restartTabGroupUndo({ run }));
  if (failure) return { ok: false, ...failure, ...done, ...(done.changed && { partialApplied: true }) };
  return { ok: true, ...done, ...left };
}

async function handleUndoTabGroups({ incognito } = {}) {
  const record = await readTabGroupUndo({ incognito });
  const res = await undoTabGroups({ incognito });
  if (res?.restored && Array.isArray(record?.windows)) {
    for (const win of record.windows) {
      if (!Number.isInteger(win?.windowId)) continue;
      const tabs = await chrome.tabs.query({ windowId: win.windowId }).catch(() => []);
      for (const tab of Array.isArray(tabs) ? tabs : []) {
        rememberAutoGrouped(tab);
      }
    }
  }
  return res;
}

async function autoGroupTabNow(tabId) {
  autoGroupTimers.delete(tabId);
  const enabled = await ensureAutoGroupSettingLoaded();
  if (!enabled || !autoSeenLoaded || !(await hasTabGroups())) return; // without the record, a tab taken out could be pulled back
  let fresh;
  try {
    fresh = await chrome.tabs.get(tabId);
  } catch {
    return;
  }
  if (!fresh || fresh.incognito === true || fresh.pinned === true || (Number.isInteger(fresh.groupId) && fresh.groupId >= 0)) return;
  if (fresh.status !== 'complete' || !fresh.url) return;
  if (autoGroupedSeen.get(tabId) === urlKey(fresh.url)) return;

  const ownNewTabUrl = ownNewTabUrlOf();
  const allowFile = await allowFileAccess();
  const winTabs = await chrome.tabs.query({ windowId: fresh.windowId }).catch(() => []);
  const existingGroups = await queryExistingGroupsMap(fresh.windowId);
  // Loose tabs the user took out of a group (or undid) on this address stay out: a new tab never pairs with them.
  const excludedTabIds = new Set((Array.isArray(winTabs) ? winTabs : [])
    .filter((x) => x?.url && autoGroupedSeen.get(x.id) === urlKey(x.url))
    .map((x) => x.id));
  const plan = planAutoGroupForTab(fresh, winTabs, {
    existingGroups,
    excludedTabIds,
    ownNewTabUrl,
    allowFile,
    categoryLabel: (k) => t(k),
  });
  if (!plan) return;
  if (plan.action === 'join') {
    await chrome.tabs.group({ groupId: plan.groupId, tabIds: plan.tabIds });
    if (fresh.active === true) await chrome.tabGroups.update(plan.groupId, { collapsed: false }).catch(() => {});
  } else if (plan.action === 'create' && plan.tabIds.length >= 2) {
    const gid = await chrome.tabs.group({ tabIds: plan.tabIds, createProperties: { windowId: plan.windowId } });
    if (Number.isInteger(gid) && gid >= 0) {
      await chrome.tabGroups.update(gid, { title: plan.name, color: plan.color, collapsed: false }).catch(() => {});
    }
  }
  for (const id of plan.tabIds) {
    rememberAutoGrouped(id === fresh.id ? fresh : (Array.isArray(winTabs) ? winTabs.find((x) => x.id === id) : null));
  }
}

function scheduleAutoGroupForTab(tabId, tab) {
  if (!Number.isInteger(tabId) || tabId < 0) return;
  if (groupingBusyDepth > 0) { // looked at once the run is over
    meanwhile.set(tabId, meanwhile.get(tabId) || false);
    return;
  }
  if (tab?.pinned === true || (Number.isInteger(tab?.groupId) && tab.groupId >= 0)) {
    clearAutoGroupTimer(tabId);
    return;
  }
  clearAutoGroupTimer(tabId);
  const timer = setTimeout(() => {
    autoGroupTimers.delete(tabId);
    withGroupingLock(() => autoGroupTabNow(tabId)).catch(() => {});
  }, AUTO_GROUP_DELAY_MS);
  autoGroupTimers.set(tabId, timer);
}

for (const name of ['onCreated', 'onRemoved', 'onMoved', 'onAttached', 'onDetached']) chrome.tabs?.[name]?.addListener(() => scheduleSnapshot());
chrome.tabs?.onRemoved?.addListener((tabId) => {
  clearAutoGroupTimer(tabId);
  forgetAutoGrouped(tabId);
});
chrome.tabs?.onUpdated?.addListener((id, change, tab) => {
  if ('url' in change || 'title' in change || 'groupId' in change) scheduleSnapshot();
  if (groupingBusyDepth === 0 && change.groupId === -1 && typeof tab?.url === 'string' && tab.url) {
    clearAutoGroupTimer(id);
    rememberAutoGrouped({ ...tab, id });
    return;
  }
  const loaded = 'status' in change || 'title' in change || 'url' in change;
  if (groupingBusyDepth > 0) {
    if (loaded || change.groupId === -1) meanwhile.set(id, meanwhile.get(id) || change.groupId === -1);
    return;
  }
  if (!loaded) return;
  if (tab?.pinned === true || (Number.isInteger(tab?.groupId) && tab.groupId >= 0)) {
    clearAutoGroupTimer(id);
    return;
  }
  if (autoGroupLoaded && autoSeenLoaded) {
    if (autoGroupEnabled) scheduleAutoGroupForTab(id, tab);
    return;
  }
  ensureAutoGroupSettingLoaded().then((enabled) => {
    if (enabled) scheduleAutoGroupForTab(id, tab);
  }).catch(() => {});
});
chrome.windows?.onRemoved?.addListener((windowId) => {
  forgetPrivateTabGroupUndo(windowId);
  scheduleSnapshot('window-closed');
});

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
async function planWidgetTimers(timersMap, widgets) {
  if (timersMap === undefined) timersMap = (await chrome.storage.local.get(WIDGET_TIMERS_KEY))[WIDGET_TIMERS_KEY];
  if (widgets === undefined) widgets = (await chrome.storage.local.get('tabdial')).tabdial?.settings?.widgets;
  const want = timerAlarmsFromMap(timersMap, Date.now(), new Set((widgets || []).map((w) => w?.id)));
  const have = (await chrome.alarms.getAll()).filter((a) => a.name.startsWith(WIDGET_TIMER_PREFIX)).map((a) => a.name);
  await Promise.all([
    ...have.filter((name) => !want.has(name)).map((name) => chrome.alarms.clear(name)),
    ...[...want].filter(([name]) => !have.includes(name)).map(([name, when]) => chrome.alarms.create(name, { when })),
  ]);
}
async function fireWidgetTimer(name) {
  const [id, endAtStr] = name.slice(WIDGET_TIMER_PREFIX.length).split('|');
  const endAt = Number(endAtStr);
  const got = await chrome.storage.local.get([WIDGET_TIMERS_KEY, 'tabdial']);
  const widgets = got.tabdial?.settings?.widgets;
  if (!widgets?.some((w) => w?.id === id)) return;
  const map = got[WIDGET_TIMERS_KEY] && typeof got[WIDGET_TIMERS_KEY] === 'object' ? got[WIDGET_TIMERS_KEY] : {};
  const rec = map[id];
  if (!rec || rec.endAt !== endAt || !chrome.notifications) return;
  await chrome.notifications.create(name, {
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icons/128.png'),
    title: t('widgetTimer'),
    message: t('widgetTimerDone'),
  });
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.tabdial) {
    planReminders(changes.tabdial.newValue?.todos || []).catch(() => {});
    // The timers of widgets that are gone go too. Only here: a page may still have the list of a moment ago.
    if (changes.tabdial.newValue) {
      const widgets = changes.tabdial.newValue.settings?.widgets || []; // none at all, as after restoring an old backup
      chrome.storage.local.get(WIDGET_TIMERS_KEY).then((got) => {
        const { next, changed } = pruneOrphanTimers(got[WIDGET_TIMERS_KEY], widgets);
        if (changed) chrome.storage.local.set({ [WIDGET_TIMERS_KEY]: next }).catch(() => {});
        else planWidgetTimers(got[WIDGET_TIMERS_KEY], widgets).catch(() => {});
      }).catch(() => {});
    }
  }
  if (area === 'local' && WIDGET_TIMERS_KEY in changes) planWidgetTimers(changes[WIDGET_TIMERS_KEY].newValue).catch(() => {});
  if (area === 'local' && AUTO_TAB_GROUPS_KEY in changes) {
    autoGroupEnabled = changes[AUTO_TAB_GROUPS_KEY].newValue === true;
    autoGroupLoaded = true;
    if (!autoGroupEnabled) {
      for (const timer of autoGroupTimers.values()) clearTimeout(timer);
      autoGroupTimers.clear();
    }
  }
});
// A click opens a new tab, which is Tabdial's page with the list. The API is there only once the permission is.
chrome.notifications?.onClicked.addListener((name) => {
  if (!name.startsWith(REMIND) && !name.startsWith(WIDGET_TIMER_PREFIX)) return;
  chrome.notifications.clear(name);
  chrome.tabs.create({});
});

// Jump (jump.js): the address bar's suggestions for `z …`. The best match is the default one (Enter), then the next
// ones. Until the user allows the browsing history, the last row offers it, unless they once said no: picking it opens
// Settings with what was typed. Chrome shows at most 8 rows, the default one included, and reads the descriptions as
// XML; Firefox shows them as plain text. Firefox also builds the default row before it tells the extension what was
// typed (UrlbarProviderOmnibox), so there the default stays the general hint and the best match is the first one under it.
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
  const firefox = location.protocol === 'moz-extension:';
  if (!firefox) chrome.omnibox.setDefaultSuggestion({ description: top ? describe(top) : xml(t(text.trim() ? 'jumpSearch' : 'jumpType', text)) });
  const rows = (firefox && top ? [top, ...more] : more).slice(0, offer ? 6 : 7).map((c) => ({ content: c.url, description: describe(c) }));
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

// Keep these tab-group listeners before siteMeta/siteIcon/checkLink so existing listener ordering stays intact.
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender?.id !== chrome.runtime.id) return;
  if (message?.groupOpenTabs && typeof message.groupOpenTabs === 'object') {
    withGroupingLock(() => handleGroupOpenTabs(message.groupOpenTabs))
      .then(respond, (err) => respond({ ok: false, code: err?.code || 'failed', message: err?.message || '' }));
    return true;
  }
  if (message?.undoTabGroups === true) {
    const incognito = typeof message.incognito === 'boolean'
      ? message.incognito
      : (typeof sender?.tab?.incognito === 'boolean' ? sender.tab.incognito : undefined);
    withGroupingLock(() => handleUndoTabGroups({ incognito }))
      .then(respond, () => respond({ ok: false, restored: false }));
    return true;
  }
  if (message?.readTabGroupUndo === true) {
    const incognito = typeof message.incognito === 'boolean'
      ? message.incognito
      : (typeof sender?.tab?.incognito === 'boolean' ? sender.tab.incognito : undefined);
    readTabGroupUndo({ incognito }).then((undo) => respond({ undo }), () => respond({ undo: null }));
    return true;
  }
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
  if (!added?.permissions?.includes('tabs') && !added?.permissions?.includes('tabGroups')) return;
  const mark = await takeOrganizeAfterGrant();
  if (!mark) return;
  const flashBadge = async (text) => {
    const query = Number.isInteger(mark.windowId) ? { windowId: mark.windowId, active: true } : { active: true, currentWindow: true };
    const [activeTab] = await chrome.tabs.query(query).catch(() => []);
    if (Number.isInteger(activeTab?.id)) {
      chrome.action?.setBadgeText?.({ tabId: activeTab.id, text })?.catch?.(() => {});
      setTimeout(() => chrome.action?.setBadgeText?.({ tabId: activeTab.id, text: '' })?.catch?.(() => {}), 1500);
    }
  };
  // Tab-group actions end here: without the grant they do nothing, never falling through to a page that organizes tabs
  // into task cards or asks for AI consent.
  if (['group_tabs', 'ai_group_tabs', 'enable_auto_tab_groups'].includes(mark.action) && !(await hasTabGroups())) return;
  if (mark.action === 'group_tabs') {
    const res = await withGroupingLock(() => handleGroupOpenTabs({
      windowId: mark.windowId,
      allWindows: mark.allWindows === true,
      mode: 'local',
    })).catch(() => null);
    if (res?.changed) await flashBadge('✓');
    else if (!res?.ok) await flashBadge('!');
    return;
  }
  if (mark.action === 'ai_group_tabs') {
    const res = await withGroupingLock(() => handleGroupOpenTabs({
      windowId: mark.windowId,
      allWindows: mark.allWindows === true,
      mode: 'ai',
    })).catch(() => null);
    if (res?.code === 'needs_consent' && !res.partialApplied) {
      launchWorkspaceIntent('ai_group_tabs', { windowId: mark.windowId, allWindows: mark.allWindows === true }).catch(() => {});
      return;
    }
    if (res?.changed) await flashBadge('✓'); // some windows may be done even when a later one failed
    else if (!res?.ok) await flashBadge('!'); // out of credits or the service is down: asking again would only repeat it
    return;
  }
  if (mark.action === 'enable_auto_tab_groups') {
    await chrome.storage.local.set({ [AUTO_TAB_GROUPS_KEY]: true }).catch(() => {});
    return;
  }
  if (!added?.permissions?.includes('tabs')) return;
  launchWorkspaceIntent(mark.action || 'organize', { windowId: mark.windowId, allWindows: mark.allWindows === true }).catch(() => {});
});
