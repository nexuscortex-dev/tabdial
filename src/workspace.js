// Tabdial 1.0's living workspace: tab stacks, lossless capture/undo, in-place AI briefs and the bottom dock.
// Everything model- or page-shaped is built with createElement/textContent here; never innerHTML.
import { t, uiLanguage } from './i18n.js';
import { ensureDailyBackup, uid } from './store.js';
import { hostOf, urlKey, dialsOf } from './merge.js';
import { iconSourceFor } from './dialicon.js';
import {
  clusterTabs, updateStack, removeStack, removeTabFromStack,
  addTodoToStack, toggleStackTodo, matchOpenTabs, buildUndoSnapshot, estimateSavedMb,
  isCapturableTab, reclaimableStackTabs, reclaimableTrackedTabs, reclaimableWindowTabs,
  mergeIncomingClusters, loadStacks, saveStacks, cachedStacks, stacksInitialized, ownStacksRev, STACKS_KEY,
  isArchivedStack, lastActiveOf, archiveStack, restoreStack, touchStack, clearArchivedStacks,
  applyStackLifecycle,
} from './stacks.js';
import { extractPageTextInTab } from './extract.js';
import { BYOK_PRESETS, validByokConfig, resolveByokConfig, requestBrief, parseBriefBlocks, tokenizeCitations, formatSourceLocation, resolveFollowupContext } from './brief.js';
import { purchaseId, noteBriefQuota } from './pay.js';
import { AUTO_CLUSTER_KEY, CLUSTER_CONSENT_KEY, applyClusterResult, requestSmartCluster } from './cluster.js';
import { shouldShowWhatsNew } from './whatsnew.js';
import { POPUP_INTENT_KEY, POPUP_INTENT_TTL_MS } from './popup-workspace.js';

const $ = (sel) => document.querySelector(sel);
const svgIcon = (name) => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'i');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#${name}`);
  svg.append(use);
  return svg;
};
const el = (tag, className = '', text = '') => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
};
const button = (className, text = '') => el('button', className, text);

const ACTIVE_VISIBLE_LIMIT = 9;
const COMPACT_CARD_THRESHOLD = 6;
const STACK_PREVIEW_DEFAULT = 5;
const STACK_PREVIEW_COMPACT = 3;

function briefPanelEl(id) {
  for (const node of document.querySelectorAll('[data-brief-panel]')) {
    if (node.dataset.briefPanel === id) return node;
  }
  return null;
}

let hooks = null;
let preloadPromise = null;
let openTabs = [];
let openFingerprint = '';
let liveToken = 0;
let undoSnapshot = null;
let undoTimer = 0;
let archivedUndoId = '';
let archiveExpanded = false;
let activeExpanded = false;
let lifecycleSwept = false;
let manualWorkspaceEmpty = false;
let workspaceHintShown = false;
let currentTabId = null;
const expandedBriefs = new Set();
const expandedNotes = new Set();
const expandedPages = new Set();
const briefRuns = new Map();
const followHistories = new Map();
const reopeningStackIds = new Set();
const pendingNoteDrafts = new Map();
const activeScriptingHolds = new Map();
const activeOriginHolds = new Map();
const byokPermissionRequests = new Map();
const citePreviewState = {
  node: null,
  chip: null,
  showTimer: 0,
  hideTimer: 0,
  wired: false,
};

// Brief settings are cached at startup and kept current from storage events, so a generation click can decide—and
// start any permission request—without a preceding await (the browser would otherwise lose the user gesture).
let byokCached = null;
let briefConsentCached = false;
let askFirefoxCached = false;
let paidCached = false;
let packAvailableCached = false;
let classicLiveBarDismissed = false;
let tabGroupsAskedCached = false;
let whatsNewPendingCached = '';
let whatsNewSeenCached = '';
let whatsNewBlocking = false;
let pendingBriefConsent = null;
let clusterConsentCached = false;
let autoClusterCached = false;
let clusterRunning = false;
let pendingClusterConsent = null;
let queuedUndoAfterCluster = null;
let clusterCloudDataRequest = null;
let notePagehideWired = false;
let lastAiClusteredStashSig = '';
let lastAiClusteredGlobalSig = '';

const state = () => hooks.getState();
const stacks = () => cachedStacks();
// The synced preference is only a preference: without local task cards it must not hide the classic dialer behind an
// empty workspace. A click on Workspace in this page is the one deliberate empty-view exception.
const mode = () => (state().settings.homeView === 'workspace' && (stacks().length > 0 || manualWorkspaceEmpty) ? 'workspace' : 'classic');
const canTabs = () => Boolean(chrome?.tabs?.query);
const tabKey = (url) => urlKey(url);
const matches = () => matchOpenTabs(stacks(), openTabs);

const CLUSTER_CLOUD_DATA = { data_collection: ['browsingActivity', 'authenticationInfo'] };
const BYOK_CORS_HOSTS = new Set(['api.openai.com', 'api.anthropic.com', 'generativelanguage.googleapis.com', 'openrouter.ai']);

function byokOriginPattern(cfg) {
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

function requestByokOriginAccess(cfg) {
  const originPattern = byokOriginPattern(cfg);
  if (!originPattern) return Promise.resolve(true);
  const pending = byokPermissionRequests.get(originPattern);
  if (pending) return pending;
  let request;
  try {
    request = Promise.resolve(chrome.permissions.request({ origins: [originPattern] }))
      .then((granted) => granted === true, () => false);
  } catch {
    request = Promise.resolve(false);
  }
  byokPermissionRequests.set(originPattern, request);
  request.finally(() => {
    if (byokPermissionRequests.get(originPattern) === request) byokPermissionRequests.delete(originPattern);
  });
  return request;
}

async function releaseByokOrigin(cfg, replacement = null) {
  const originPattern = byokOriginPattern(cfg);
  if (!originPattern || byokOriginPattern(replacement) === originPattern) return;
  const got = await chrome.storage.local.get('webdav').catch(() => ({}));
  if (got.webdav?.originPattern === originPattern) return;
  await chrome.permissions.remove({ origins: [originPattern] }).catch(() => false);
}

function requestClusterCloudData() {
  if (!askFirefoxCached || byokCached) return null;
  if (clusterCloudDataRequest) return clusterCloudDataRequest;
  let request;
  try {
    request = Promise.resolve(chrome.permissions.request(CLUSTER_CLOUD_DATA))
      .then((granted) => granted === true, () => false);
  } catch {
    request = Promise.resolve(false);
  }
  clusterCloudDataRequest = request;
  request.finally(() => {
    if (clusterCloudDataRequest === request) clusterCloudDataRequest = null;
  });
  return request;
}

async function clusterCloudDataAllowed(byok, accessRequest = null) {
  if (byok || !askFirefoxCached) return true;
  if (accessRequest && await accessRequest.catch(() => false)) return true;
  return chrome.permissions.contains(CLUSTER_CLOUD_DATA).catch(() => false);
}

function rememberCurrentTab(current) {
  if (current && Number.isInteger(current.id)) currentTabId = current.id;
  return current;
}

async function readCurrentTab() {
  if (!chrome?.tabs?.getCurrent) return null;
  try {
    return rememberCurrentTab(await chrome.tabs.getCurrent());
  } catch {
    return null;
  }
}

async function mutateStacks(mutator, { redraw = true } = {}) {
  await ensureDailyBackup().catch(() => {});
  const record = await saveStacks(mutator);
  pruneRemovedStacks(record.stacks);
  if (redraw) renderWorkspace();
  return record;
}

function pruneRemovedStacks(list) {
  const present = new Set((Array.isArray(list) ? list : []).map((stack) => stack?.id).filter(Boolean));
  const gone = (id) => !present.has(id);
  for (const [id, run] of briefRuns) {
    if (!gone(id)) continue;
    try { run?.controller?.abort(); } catch {}
    briefRuns.delete(id);
  }
  for (const collection of [expandedBriefs, expandedNotes, expandedPages, reopeningStackIds]) {
    for (const id of [...collection]) if (gone(id)) collection.delete(id);
  }
  for (const id of [...followHistories.keys()]) if (gone(id)) followHistories.delete(id);
  for (const [id, draft] of pendingNoteDrafts) {
    if (!gone(id)) continue;
    clearTimeout(draft?.timer);
    pendingNoteDrafts.delete(id);
  }
}

function setView(next) {
  manualWorkspaceEmpty = next === 'workspace';
  if (state().settings.homeView !== next) {
    state().settings.homeView = next;
    hooks.saveAndRender();
  } else {
    hooks.renderOnly();
  }
}

function wireViewSwitch() {
  $('#view-switch')?.addEventListener('click', (e) => {
    const view = e.target.closest('button')?.dataset.view;
    if (view) setView(view);
  });
}

function applyView() {
  const current = mode();
  document.body.dataset.homeView = current;
  for (const btn of document.querySelectorAll('#view-switch button')) btn.setAttribute('aria-pressed', String(btn.dataset.view === current));
  const workspace = $('#workspace');
  if (workspace) workspace.hidden = current !== 'workspace';
  const dock = $('#workspace-dock');
  if (dock) dock.hidden = current !== 'workspace';
}


function relativeTime(at) {
  const diff = Math.max(0, Date.now() - at);
  const minute = 6e4, hour = 36e5, day = 864e5;
  const rtf = new Intl.RelativeTimeFormat(uiLanguage(), { numeric: 'auto' });
  if (diff < hour) return rtf.format(-Math.max(1, Math.round(diff / minute)), 'minute');
  if (diff < day) return rtf.format(-Math.round(diff / hour), 'hour');
  return rtf.format(-Math.round(diff / day), 'day');
}

// ---------- open-tab status: debounced queries, local DOM updates ----------
function tabsFingerprint(tabs) {
  return tabs.map((tab) => [
    tab.id, tab.url || '', tab.pendingUrl || '', tab.status || '', tab.active ? 1 : 0, tab.windowId, tab.index, tab.groupId, tab.pinned ? 1 : 0, tab.audible ? 1 : 0, tab.discarded ? 1 : 0,
  ].join(':')).join('|');
}

let openQuery = null;
let openQueryAgain = false;
async function queryOpenTabs() {
  if (!canTabs() || document.hidden) return false;
  if (openQuery) {
    openQueryAgain = true;
    return openQuery;
  }
  openQuery = (async () => {
    let tabs;
    try {
      const allowed = await chrome.permissions.contains({ permissions: ['tabs'] }).catch(() => false);
      if (!allowed || document.hidden) return false;
      tabs = await chrome.tabs.query({});
    } catch {
      return false;
    }
    try {
      const fp = tabsFingerprint(tabs);
      if (fp !== openFingerprint) {
        openFingerprint = fp;
        openTabs = tabs;
        updateOpenIndicators();
      }
    } catch {}
    return true;
  })();
  try {
    return await openQuery;
  } finally {
    openQuery = null;
    if (openQueryAgain) {
      openQueryAgain = false;
      queryOpenTabs();
    }
  }
}

let openRefreshTimer = 0;
function scheduleOpenRefresh() {
  clearTimeout(openRefreshTimer);
  openRefreshTimer = setTimeout(queryOpenTabs, 150);
}

// ---------- the live-tabs capsule and non-destructive organizing ----------
function liveBarClear() {
  const bar = $('#live-tabs-bar');
  if (bar) {
    bar.hidden = true;
    bar.replaceChildren();
  }
}

function clearDismissedClassicLiveBar() {
  if (!classicLiveBarDismissed || !hooks || mode() !== 'classic') return;
  liveToken++;
  liveBarClear();
}

const tabGroupsReady = () => Boolean(chrome.tabGroups?.update);

function rememberTabGroupsAsked() {
  tabGroupsAskedCached = true;
  chrome.storage.local.set({ tabdialTabGroupsAsked: true }).catch(() => {});
}

function requestTabGroupsOnce() {
  if (tabGroupsReady() || tabGroupsAskedCached || !chrome.permissions?.request) {
    return Promise.resolve(tabGroupsReady());
  }
  let request;
  try {
    request = Promise.resolve(chrome.permissions.request({ permissions: ['tabGroups'] }));
  } catch {
    request = Promise.resolve(false);
  }
  return request.then((granted) => granted === true, () => false).finally(rememberTabGroupsAsked);
}

function requestTabsOnly() {
  return chrome.permissions.request({ permissions: ['tabs'] }).catch(() => false);
}

function requestTabsAndOrganize() {
  // Permissions requests must start in the click handler, before the first await.
  let permission;
  if (tabGroupsAskedCached) {
    permission = requestTabsOnly();
  } else {
    try {
      permission = chrome.permissions.request({ permissions: ['tabs', 'tabGroups'] })
        .then((granted) => granted === true, () => false)
        .finally(rememberTabGroupsAsked);
    } catch {
      rememberTabGroupsAsked();
      permission = requestTabsOnly();
    }
  }
  permission.then((granted) => { if (granted) organizeOpenTabs(); });
}

const hasGroupedOpenTabs = () => openTabs.some((tab) => Number.isInteger(tab?.groupId) && tab.groupId >= 0);

function organizeWithTabGroups(options) {
  if (!hasGroupedOpenTabs()) {
    organizeOpenTabs(options);
    return;
  }
  requestTabGroupsOnce().finally(() => organizeOpenTabs(options));
}

function liveBarShell(titleText, subText = '') {
  const card = el('div', 'live-tabs-card');
  const copy = el('div', 'live-tabs-copy');
  copy.append(el('span', 'live-tabs-title', titleText));
  if (subText) copy.append(el('span', 'live-tabs-sub', subText));
  card.append(copy);
  return card;
}

function liveBarButton(className, label, onClick) {
  const action = button(className, label);
  action.type = 'button';
  action.addEventListener('click', onClick);
  return action;
}

function liveBarCard(intro, count = 0) {
  const card = liveBarShell(intro ? t('liveTabsIntro') : t('liveTabsCount', String(count)));
  const controls = el('div', 'live-tabs-actions');
  const action = liveBarButton('btn', intro ? t('liveTabsTry') : t('collapseTabs'),
    intro ? requestTabsAndOrganize : () => organizeWithTabGroups({ reclaim: false }));
  const dismiss = button('live-tabs-dismiss', '');
  dismiss.type = 'button';
  dismiss.append(svgIcon('i-close'));
  dismiss.title = t('close');
  dismiss.setAttribute('aria-label', t('close'));
  dismiss.addEventListener('click', () => {
    classicLiveBarDismissed = true;
    chrome.storage.local.set({ classicLiveBarDismissed: true }).catch(() => {});
    liveBarClear();
  });
  controls.append(action);
  if (intro) {
    const preview = liveBarButton('live-tabs-preview', t('whatsNewOpen'), () => hooks?.openShowcase?.());
    controls.append(preview);
  }
  if (mode() === 'classic') controls.append(dismiss);
  card.append(controls);
  return card;
}

const emptyGuideVisible = () => mode() === 'workspace' && stacks().length === 0;
const classicLiveBarHidden = () => mode() === 'classic' && classicLiveBarDismissed;

async function countCurrentWindowReclaimable(hasTabs) {
  if (!canTabs()) return 0;
  try {
    const current = await readCurrentTab();
    const tabs = await chrome.tabs.query({ currentWindow: true });
    const selfId = current?.id ?? currentTabId;
    if (hasTabs) return reclaimableWindowTabs(tabs, selfId, stacks()).all.length;
    return tabs.filter((tab) => tab
      && tab.pinned !== true
      && tab.audible !== true
      && tab.id !== selfId
      && (!tab.url || /^https?:/i.test(tab.url))).length;
  } catch {
    return 0;
  }
}

async function refreshEmptyGuidePill(token) {
  const pill = $('#workspace-empty-pill');
  if (!pill) return;
  const hasTabs = await chrome.permissions.contains({ permissions: ['tabs'] }).catch(() => false);
  const count = await countCurrentWindowReclaimable(hasTabs);
  if (token !== liveToken) return;
  if (count >= 1) {
    pill.replaceChildren(
      el('span', 'empty-pill-dot'),
      el('span', '', t('workspaceGuideEstimate', String(count), `~${estimateSavedMb(count)}`)),
    );
    pill.hidden = false;
  } else {
    pill.hidden = true;
    pill.replaceChildren();
  }
}

async function refreshLiveBar() {
  const token = ++liveToken;
  const bar = $('#live-tabs-bar');
  if (whatsNewBlocking || $('#whats-new-tip')?.matches(':popover-open')) return liveBarClear();
  if (emptyGuideVisible()) {
    liveBarClear();
    await refreshEmptyGuidePill(token);
    return;
  }
  if (!bar) return;
  if (classicLiveBarHidden()) return liveBarClear();
  const hasTabs = await chrome.permissions.contains({ permissions: ['tabs'] }).catch(() => false);
  if (token !== liveToken) return;
  if (classicLiveBarHidden()) return liveBarClear();
  if (!hasTabs) {
    bar.replaceChildren(liveBarCard(true));
    bar.hidden = false;
    return;
  }
  let windowTabs = { untracked: [], tracked: [], all: [] };
  try {
    const current = await readCurrentTab();
    const tabs = await chrome.tabs.query({ currentWindow: true });
    windowTabs = reclaimableWindowTabs(tabs, current?.id ?? currentTabId, stacks());
  } catch {}
  if (token !== liveToken) return;
  const { untracked, tracked, all } = windowTabs;
  if (mode() === 'classic') {
    if (classicLiveBarHidden()) return liveBarClear();
    if (untracked.length >= 2) {
      bar.replaceChildren(liveBarCard(false, untracked.length));
      bar.hidden = false;
    } else {
      liveBarClear();
    }
    return;
  }
  if (untracked.length >= 1) {
    const title = all.length > untracked.length
      ? t('workspaceLiveTabsMixed', String(all.length), String(untracked.length))
      : t('liveTabsCount', String(untracked.length));
    const card = liveBarShell(title, t('workspaceReclaimEstimate', `~${estimateSavedMb(all.length)}`));
    const actions = el('div', 'live-tabs-actions');
    actions.append(
      liveBarButton('btn', t('organizeAndReclaim'), () => organizeWithTabGroups({ reclaim: true })),
      liveBarButton('btn secondary', t('organizeOnly'), () => organizeWithTabGroups({ reclaim: false })),
    );
    card.append(actions);
    bar.replaceChildren(card);
    bar.hidden = false;
  } else if (tracked.length >= 1) {
    const card = liveBarShell(
      t('workspaceTrackedOpen', String(tracked.length)),
      t('workspaceReclaimEstimate', `~${estimateSavedMb(tracked.length)}`),
    );
    card.append(liveBarButton('btn', t('reclaimTrackedTabs', String(tracked.length)), () => reclaimTrackedTabs()));
    bar.replaceChildren(card);
    bar.hidden = false;
  } else {
    liveBarClear();
  }
}

function showWorkspaceSwitchedHint() {
  const bar = $('#stack-undo');
  if (!bar || undoSnapshot || archivedUndoId) return;
  workspaceHintShown = true;
  clearTimeout(undoTimer);
  bar.querySelector('span').textContent = t('workspaceSwitchedHint');
  bar.querySelector('button').hidden = true;
  bar.hidden = false;
  undoTimer = setTimeout(() => {
    bar.hidden = true;
    bar.querySelector('button').hidden = false;
  }, 5000);
}

async function closeTabsWithUndo(tabsToClose) {
  if (!canTabs()) return false;
  const current = await readCurrentTab();
  const candidates = [];
  const seen = new Set();
  for (const tab of Array.isArray(tabsToClose) ? tabsToClose : []) {
    if (!isCapturableTab(tab, current?.id) || !Number.isInteger(tab.id) || seen.has(tab.id)) continue;
    seen.add(tab.id);
    candidates.push(tab);
  }
  if (!candidates.length) return false;

  const detailed = (await Promise.all(candidates.map(async (tab) => {
    if (typeof chrome.tabs.get !== 'function') return tab;
    try {
      const fresh = await chrome.tabs.get(tab.id);
      return fresh && typeof fresh === 'object' ? { ...tab, ...fresh } : null;
    } catch {
      return null;
    }
  }))).filter(Boolean);
  const closeIds = [];
  const closed = [];
  const closing = new Set();
  for (const tab of detailed) {
    if (!isCapturableTab(tab, current?.id) || !Number.isInteger(tab.id) || closing.has(tab.id)) continue;
    closing.add(tab.id);
    closeIds.push(tab.id);
    closed.push(tab);
  }
  if (!closeIds.length) return false;

  const groupTitles = {};
  const groupMeta = {};
  const groupIds = [...new Set(closed.map((tab) => tab.groupId).filter((id) => Number.isInteger(id) && id >= 0))];
  await Promise.all(groupIds.map(async (id) => {
    groupTitles[id] = '';
    try {
      const group = await chrome.tabGroups?.get?.(id);
      if (!group || typeof group !== 'object') return;
      groupMeta[id] = {
        title: typeof group.title === 'string' ? group.title : '',
        color: typeof group.color === 'string' ? group.color : '',
        collapsed: group.collapsed === true,
      };
      groupTitles[id] = groupMeta[id].title;
    } catch {}
  }));
  try {
    await chrome.tabs.remove(closeIds);
  } catch {
    return false;
  }
  undoSnapshot = buildUndoSnapshot([], closed);
  undoSnapshot.groupTitles = groupTitles;
  undoSnapshot.groupMeta = groupMeta;
  showUndo(undoSnapshot);
  scheduleOpenRefresh();
  refreshLiveBar();
  return true;
}

async function reclaimTrackedTabs() {
  if (!canTabs()) return false;
  const current = await readCurrentTab();
  const tabs = await chrome.tabs.query({ currentWindow: true }).catch(() => []);
  const tracked = reclaimableTrackedTabs(tabs, current?.id ?? currentTabId, stacks());
  return closeTabsWithUndo(tracked);
}

async function organizeOpenTabs({ reclaim = false } = {}) {
  if (!canTabs()) return false;
  const wasClassic = mode() === 'classic';
  const current = await readCurrentTab();
  const tabs = await chrome.tabs.query({ currentWindow: true }).catch(() => []);
  const { untracked, all } = reclaimableWindowTabs(tabs, current?.id ?? currentTabId, stacks());
  let organized = false;
  if (untracked.length) {
    let tabGroups = {};
    try {
      const windowId = current?.windowId ?? tabs[0]?.windowId;
      if (chrome.tabGroups?.query && windowId !== undefined) {
        const groups = await chrome.tabGroups.query({ windowId });
        tabGroups = Object.fromEntries(groups.map((group) => [group.id, group]));
      }
    } catch {}
    const made = clusterTabs(untracked, { currentTabId: current?.id ?? currentTabId, tabGroups, uid, inboxLabel: t('quickStash'), categoryLabel: (key) => t(key) });
    if (made.length) {
      await mutateStacks((stored) => mergeIncomingClusters(stored, made), { redraw: false });
      manualWorkspaceEmpty = false;
      state().settings.homeView = 'workspace';
      await hooks.saveAndRender();
      organized = true;
    }
  }
  const keptKeys = new Set(stacks().flatMap((stack) => (Array.isArray(stack.tabs) ? stack.tabs : []).map((entry) => tabKey(entry.url))));
  const closeable = all.filter((tab) => keptKeys.has(tabKey(tab.url)));
  const closed = reclaim && closeable.length ? await closeTabsWithUndo(closeable) : false;
  if (organized) {
    if (wasClassic && !workspaceHintShown && !closed) showWorkspaceSwitchedHint();
    refreshLiveBar();
    scheduleOpenRefresh();
    maybeAutoCluster().catch(() => {});
  }
  return organized || closed;
}

const cloneStacks = (list) => JSON.parse(JSON.stringify(list));

function ensureClusterConsentDialog() {
  let dialog = $('#cluster-consent-dialog');
  if (dialog) return dialog;
  dialog = el('dialog', 'brief-consent cluster-consent');
  dialog.id = 'cluster-consent-dialog';
  dialog.setAttribute('closedby', 'any');
  dialog.setAttribute('aria-labelledby', 'cluster-consent-title');
  const heading = el('h2', '', t('aiClusterConsentTitle'));
  heading.id = 'cluster-consent-title';
  const body = el('p', '', t('aiClusterConsentBody'));
  const actions = el('div', 'actions');
  const cancel = button('btn secondary', t('cancel'));
  cancel.type = 'button';
  cancel.id = 'cluster-consent-cancel';
  const ok = button('btn', t('aiClusterContinue'));
  ok.type = 'button';
  ok.id = 'cluster-consent-ok';
  actions.append(cancel, ok);
  dialog.append(heading, body, actions);
  document.body.append(dialog);
  cancel.addEventListener('click', () => {
    pendingClusterConsent = null;
    if (dialog.open) dialog.close();
    renderWorkspaceTools();
  });
  ok.addEventListener('click', () => {
    const pending = pendingClusterConsent;
    const cloudDataAccess = requestClusterCloudData();
    const byokAccess = requestByokOriginAccess(byokCached);
    pendingClusterConsent = null;
    clusterConsentCached = true;
    chrome.storage.local.set({ [CLUSTER_CONSENT_KEY]: { at: Date.now() } }).catch(() => {});
    if (dialog.open) dialog.close();
    if (pending?.afterConsent) pending.afterConsent(cloudDataAccess);
    if (pending?.flow) {
      if (cloudDataAccess) pending.flow.cloudDataAccess = cloudDataAccess;
      if (byokAccess) pending.flow.byokAccess = byokAccess;
      runClusterFlow(pending.flow).catch(() => showClusterFailure());
    }
  });
  dialog.addEventListener('close', () => {
    pendingClusterConsent = null;
    renderWorkspaceTools();
  });
  return dialog;
}

function askClusterConsent(flow = null, afterConsent = null) {
  pendingClusterConsent = { flow, afterConsent };
  const dialog = ensureClusterConsentDialog();
  dialog.querySelector('h2').textContent = t('aiClusterConsentTitle');
  dialog.querySelector('p').textContent = t('aiClusterConsentBody');
  if (!dialog.open) dialog.showModal();
}

function hideUndoBarAfter(delay, clear) {
  clearTimeout(undoTimer);
  undoTimer = setTimeout(() => {
    const bar = $('#stack-undo');
    if (bar) bar.hidden = true;
    clear?.();
    restoreQueuedUndoAfterCluster();
    const btn = bar?.querySelector('button');
    if (btn) btn.hidden = false;
  }, delay);
}

function captureUndoForCluster() {
  const bar = $('#stack-undo');
  if (!bar || bar.hidden) return null;
  if (!undoSnapshot && !archivedUndoId) return null;
  if (undoSnapshot?.kind === 'ai-cluster' || undoSnapshot?.kind === 'cluster-limit') return null;
  return {
    snapshot: undoSnapshot,
    archivedId: archivedUndoId,
    text: bar.querySelector('span')?.textContent || '',
    button: bar.querySelector('button')?.textContent || t('undo'),
  };
}

function restoreQueuedUndoAfterCluster() {
  const queued = queuedUndoAfterCluster;
  queuedUndoAfterCluster = null;
  const bar = $('#stack-undo');
  if (!queued || !bar) return;
  undoSnapshot = queued.snapshot;
  archivedUndoId = queued.archivedId;
  bar.querySelector('span').textContent = queued.text;
  const btn = bar.querySelector('button');
  btn.textContent = queued.button;
  btn.hidden = false;
  bar.hidden = false;
  clearTimeout(undoTimer);
  undoTimer = setTimeout(() => {
    bar.hidden = true;
    if (undoSnapshot === queued.snapshot) undoSnapshot = null;
    if (archivedUndoId === queued.archivedId) archivedUndoId = '';
  }, 15000);
}

function showClusterFailure() {
  const bar = $('#stack-undo');
  if (!bar || undoSnapshot || archivedUndoId) return;
  clearTimeout(undoTimer);
  bar.querySelector('span').textContent = t('aiClusterFailed');
  const btn = bar.querySelector('button');
  btn.hidden = true;
  bar.hidden = false;
  hideUndoBarAfter(6000);
}

function showClusterLimit(err) {
  const bar = $('#stack-undo');
  if (!bar) return;
  clearTimeout(undoTimer);
  queuedUndoAfterCluster = captureUndoForCluster();
  archivedUndoId = '';
  undoSnapshot = { kind: 'cluster-limit', closedTabs: [] };
  bar.querySelector('span').textContent = err?.message || t('aiClusterFailed');
  const btn = bar.querySelector('button');
  btn.textContent = t('proTab');
  btn.hidden = false;
  bar.hidden = false;
  hideUndoBarAfter(15000, () => { undoSnapshot = null; });
}

function showClusterUndo(before, groupCount) {
  const bar = $('#stack-undo');
  if (!bar) return;
  clearTimeout(undoTimer);
  queuedUndoAfterCluster = captureUndoForCluster();
  archivedUndoId = '';
  undoSnapshot = { kind: 'ai-cluster', stacks: cloneStacks(before), closedTabs: [] };
  bar.querySelector('span').textContent = t('aiClusterDone', String(groupCount));
  const btn = bar.querySelector('button');
  btn.textContent = t('undo');
  btn.hidden = false;
  bar.hidden = false;
  undoTimer = setTimeout(() => {
    bar.hidden = true;
    undoSnapshot = null;
    restoreQueuedUndoAfterCluster();
  }, 15000);
}

function activeWorkspaceStacks() {
  return stacks().filter((stack) => !isArchivedStack(stack));
}

function existingClusterCardNames(excludeIds = new Set()) {
  return activeWorkspaceStacks()
    .filter((stack) => !excludeIds.has(stack.id))
    .map((stack) => stack.name)
    .slice(0, 30);
}

function sourceEntriesFor(targets) {
  const entries = [];
  const targetIds = [];
  for (const stack of targets) {
    const tabs = Array.isArray(stack.tabs) ? stack.tabs : [];
    if (!tabs.length || entries.length + tabs.length > 80) continue;
    targetIds.push(stack.id);
    for (const tab of tabs) entries.push({ url: tab.url, title: tab.title, stackId: stack.id });
  }
  return { entries, targetIds };
}

const clusterProtected = (stack) => Boolean(stack?.pinned === true
  || (typeof stack?.note === 'string' && stack.note.trim())
  || (Array.isArray(stack?.todos) && stack.todos.length)
  || stack?.brief);

const tabsSignature = (tabs) => (Array.isArray(tabs) ? tabs : [])
  .map((tab) => tabKey(tab?.url))
  .filter(Boolean)
  .sort()
  .join('\n');

const globalClusterSignature = (targets) => (Array.isArray(targets) ? targets : [])
  .map((stack) => `${String(stack?.name || '').trim().toLowerCase()}:${tabsSignature(stack?.tabs)}`)
  .sort()
  .join('|');

const deskGroupingSignature = (list) => (Array.isArray(list) ? list : [])
  .filter((stack) => !isArchivedStack(stack))
  .map((stack) => `${String(stack?.name || '').trim().toLowerCase()}:${tabsSignature(stack?.tabs)}`)
  .sort()
  .join('|');

const recordClusteredSignatures = (scope) => {
  const stash = activeWorkspaceStacks().find((stack) => stack.name === t('quickStash') && !clusterProtected(stack));
  if (scope === 'stash') {
    lastAiClusteredStashSig = stash ? tabsSignature(stash.tabs) : '';
  } else {
    lastAiClusteredGlobalSig = globalClusterSignature(ordinaryClusterTargets());
    if (stash) lastAiClusteredStashSig = tabsSignature(stash.tabs);
  }
};

function beginStashCluster(stack, { userGesture = true, cloudDataAccess = null } = {}) {
  const sourceTabs = (Array.isArray(stack?.tabs) ? stack.tabs : []).map((tab) => ({ url: tab.url, title: tab.title, stackId: stack.id }));
  if (sourceTabs.length < 3 || clusterRunning || clusterProtected(stack)) return;
  const stashSig = tabsSignature(sourceTabs);
  if (stashSig && stashSig === lastAiClusteredStashSig) return;
  const targetIds = [stack.id];
  const flow = { scope: 'stash', targetIds, sourceTabs, existingCards: existingClusterCardNames(new Set(targetIds)), cloudDataAccess, byokAccess: null };
  if (!clusterConsentCached) {
    askClusterConsent(flow);
    return;
  }
  if (userGesture) {
    flow.cloudDataAccess = requestClusterCloudData();
    flow.byokAccess = requestByokOriginAccess(byokCached);
  }
  runClusterFlow(flow).catch(() => showClusterFailure());
}

function ordinaryClusterTargets() {
  return activeWorkspaceStacks().filter((stack) => !clusterProtected(stack));
}

function beginGlobalCluster() {
  if (clusterRunning) return;
  const targets = ordinaryClusterTargets();
  const { entries, targetIds } = sourceEntriesFor(targets);
  if (entries.length < 2 || !targetIds.length) return;
  const globalSig = globalClusterSignature(targets);
  if (globalSig && globalSig === lastAiClusteredGlobalSig) return;
  const excluded = new Set(targetIds);
  const flow = {
    scope: 'global',
    targetIds,
    sourceTabs: entries,
    existingCards: existingClusterCardNames(excluded),
    cloudDataAccess: null,
    byokAccess: null,
  };
  if (!clusterConsentCached) {
    askClusterConsent(flow);
    return;
  }
  flow.cloudDataAccess = requestClusterCloudData();
  flow.byokAccess = requestByokOriginAccess(byokCached);
  runClusterFlow(flow).catch(() => showClusterFailure());
}

async function runClusterFlow(flow) {
  if (clusterRunning) return false;
  clusterRunning = true;
  renderWorkspaceTools();
  const before = cloneStacks(stacks());
  try {
    const byok = await byokConfig();
    const id = byok ? undefined : await purchaseId();
    if (byok && flow.byokAccess && !(await flow.byokAccess.catch(() => false))) {
      const err = new Error(t('aiClusterFailed'));
      err.code = 'permission_denied';
      throw err;
    }
    if (!(await clusterCloudDataAllowed(byok, flow.cloudDataAccess))) return false;
    const result = await requestSmartCluster({
      tabs: flow.sourceTabs,
      existingCards: flow.existingCards,
      lang: uiLanguage(),
      byok,
      purchaseId: id,
    });
    if (result.provider === 'cloud') {
      noteBriefQuota({
        remaining: result.remaining,
        tier: result.tier,
        period: result.period,
        limit: result.limit,
        packAvailable: result.packAvailable,
      }).catch(() => {});
    }
    if (!result.groups?.length) {
      recordClusteredSignatures(flow.scope);
      renderWorkspace();
      return true;
    }
    const now = Date.now();
    let changed = false;
    await mutateStacks((stored) => {
      const beforeSig = deskGroupingSignature(stored);
      const next = applyClusterResult({
        stacks: stored,
        targetStackIds: flow.targetIds,
        sourceTabs: flow.sourceTabs,
        groups: result.groups,
        inboxLabel: t('quickStash'),
        uid,
        now,
      });
      changed = deskGroupingSignature(next) !== beforeSig;
      return changed ? next : stored;
    }, { redraw: false });
    recordClusteredSignatures(flow.scope);
    renderWorkspace();
    if (changed) showClusterUndo(before, result.groups.length);
    return true;
  } catch (err) {
    if (err?.code === 'limit_reached') {
      noteBriefQuota({ remaining: Number.isFinite(err.remaining) ? err.remaining : 0, tier: err.tier, period: err.period, packAvailable: err.packAvailable }).catch(() => {});
      showClusterLimit(err);
    } else if (err?.name !== 'AbortError') {
      showClusterFailure();
    }
    return false;
  } finally {
    clusterRunning = false;
    renderWorkspaceTools();
  }
}

async function maybeAutoCluster(cloudDataAccess = null) {
  if (!autoClusterCached || !clusterConsentCached || clusterRunning) return;
  const stash = activeWorkspaceStacks().find((stack) => stack.name === t('quickStash') && Array.isArray(stack.tabs) && stack.tabs.length >= 3 && !clusterProtected(stack));
  if (!stash) return;
  if (tabsSignature(stash.tabs) === lastAiClusteredStashSig) return;
  if (!(await clusterCloudDataAllowed(byokCached, cloudDataAccess))) return;
  beginStashCluster(stash, { userGesture: false, cloudDataAccess });
}

function ensureWorkspaceTools() {
  const workspace = $('#workspace');
  if (!workspace) return null;
  let tools = $('#workspace-tools');
  if (!tools) {
    tools = el('div', 'workspace-tools');
    tools.id = 'workspace-tools';
  }
  if (tools.parentElement !== workspace || workspace.firstElementChild !== tools) workspace.prepend(tools);
  return tools;
}

async function setAutoCluster(enabled, { cloudDataAccess = null } = {}) {
  autoClusterCached = enabled;
  await chrome.storage.local.set({ [AUTO_CLUSTER_KEY]: enabled }).catch(() => {});
  renderWorkspaceTools();
  if (enabled) maybeAutoCluster(cloudDataAccess).catch(() => {});
}

function toggleAutoClusterSwitch() {
  if (autoClusterCached) {
    setAutoCluster(false).catch(() => {});
    return;
  }
  if (!clusterConsentCached) {
    askClusterConsent(null, (access) => setAutoCluster(true, { cloudDataAccess: access }).catch(() => {}));
    return;
  }
  const cloudDataAccess = requestClusterCloudData();
  setAutoCluster(true, { cloudDataAccess }).catch(() => {});
}

function renderWorkspaceTools() {
  const tools = ensureWorkspaceTools();
  if (!tools) return;
  const active = activeWorkspaceStacks();
  tools.hidden = active.length === 0;
  const targets = ordinaryClusterTargets();
  const canOrganize = sourceEntriesFor(targets).entries.length >= 2;
  const alreadyClustered = Boolean(lastAiClusteredGlobalSig) && globalClusterSignature(targets) === lastAiClusteredGlobalSig;
  const action = button('btn secondary', `✦ ${t('aiClusterAction')}`);
  action.type = 'button';
  action.id = 'workspace-ai-cluster';
  action.hidden = !canOrganize;
  action.disabled = clusterRunning || alreadyClustered;
  action.addEventListener('click', beginGlobalCluster);
  const auto = button('auto-cluster-switch', t('aiClusterAuto'));
  auto.type = 'button';
  auto.id = 'workspace-auto-cluster';
  auto.setAttribute('role', 'switch');
  auto.setAttribute('aria-checked', String(autoClusterCached));
  auto.disabled = clusterRunning;
  auto.append(el('span', 'auto-cluster-track', ''));
  auto.addEventListener('click', toggleAutoClusterSwitch);
  tools.replaceChildren(action, auto);
  if (clusterRunning) tools.append(el('span', 'workspace-cluster-status', t('aiClusterWorking')));
  for (const btn of document.querySelectorAll('.stack-ai-cluster')) btn.disabled = clusterRunning;
}

function showUndo(snapshot) {
  const bar = $('#stack-undo');
  if (!bar) return;
  clearTimeout(undoTimer);
  queuedUndoAfterCluster = null;
  archivedUndoId = '';
  const count = snapshot.closedTabs.length;
  bar.querySelector('span').textContent = t('sleepUndo', String(count), `~${estimateSavedMb(count)}`);
  const btn = bar.querySelector('button');
  btn.textContent = t('restoreAll');
  btn.hidden = false;
  bar.hidden = false;
  undoTimer = setTimeout(() => { bar.hidden = true; undoSnapshot = null; }, 15000);
}

function showArchiveUndo(stack) {
  const bar = $('#stack-undo');
  if (!bar) return;
  clearTimeout(undoTimer);
  queuedUndoAfterCluster = null;
  undoSnapshot = null;
  archivedUndoId = stack.id;
  bar.querySelector('span').textContent = t('stackArchivedUndo', stack.name);
  const btn = bar.querySelector('button');
  btn.textContent = t('undo');
  btn.hidden = false;
  bar.hidden = false;
  undoTimer = setTimeout(() => { bar.hidden = true; archivedUndoId = ''; }, 8000);
}

async function restoreUndo() {
  if (archivedUndoId) {
    const id = archivedUndoId;
    archivedUndoId = '';
    clearTimeout(undoTimer);
    $('#stack-undo').hidden = true;
    await mutateStacks((stored) => restoreStack(stored, id));
    return;
  }
  const snapshot = undoSnapshot;
  if (!snapshot) return;
  undoSnapshot = null;
  clearTimeout(undoTimer);
  $('#stack-undo').hidden = true;
  if (snapshot.kind === 'cluster-limit') {
    hooks.openByokSettings?.();
    restoreQueuedUndoAfterCluster();
    return;
  }
  if (snapshot.kind === 'ai-cluster') {
    lastAiClusteredStashSig = '';
    lastAiClusteredGlobalSig = '';
    const restored = cloneStacks(snapshot.stacks || []);
    await mutateStacks(() => restored);
    restoreQueuedUndoAfterCluster();
    return;
  }
  const ordered = [...snapshot.closedTabs].sort((a, b) => a.index - b.index);
  const restoredGroups = new Map();
  for (const tab of ordered) {
    try {
      const options = { url: tab.url, active: false };
      if (tab.windowId >= 0) options.windowId = tab.windowId;
      if (tab.index >= 0) options.index = tab.index;
      const created = await chrome.tabs.create(options);
      if (tab.groupId >= 0 && Number.isInteger(created?.id)) {
        if (!restoredGroups.has(tab.groupId)) restoredGroups.set(tab.groupId, []);
        restoredGroups.get(tab.groupId).push(created.id);
      }
    } catch {
      try { await chrome.tabs.create({ url: tab.url, active: false }); } catch {}
    }
  }
  for (const [oldGroupId, tabIds] of restoredGroups) {
    try {
      const saved = snapshot.groupMeta?.[oldGroupId];
      const legacyTitle = snapshot.groupTitles?.[oldGroupId];
      const hasGroupMeta = Boolean(saved) || Boolean(typeof legacyTitle === 'string' && legacyTitle);
      if (tabIds.length && chrome.tabs?.group && chrome.tabGroups?.update && hasGroupMeta) {
        const groupId = await chrome.tabs.group({ tabIds });
        const restore = {};
        const title = typeof saved?.title === 'string' ? saved.title : (typeof legacyTitle === 'string' ? legacyTitle : '');
        if (title) restore.title = title;
        if (typeof saved?.color === 'string' && saved.color) restore.color = saved.color;
        if (typeof saved?.collapsed === 'boolean') restore.collapsed = saved.collapsed;
        if (Object.keys(restore).length) await chrome.tabGroups.update(groupId, restore);
      }
    } catch {}
  }
  scheduleOpenRefresh();
}

function wireUndo() {
  $('#stack-undo button')?.addEventListener('click', restoreUndo);
}

function iconImg(url, size = 32) {
  const img = document.createElement('img');
  img.alt = '';
  img.loading = 'lazy';
  img.width = img.height = size;
  try { img.src = iconSourceFor(url, { size }).src; } catch {}
  return img;
}

function touchCard(stackId, { unarchive = false } = {}) {
  const card = stacks().find((item) => item.id === stackId);
  if (!card) return;
  if (isArchivedStack(card) && !unarchive) return;
  if (!isArchivedStack(card) && Date.now() - lastActiveOf(card) < 60_000) return;
  mutateStacks((stored) => touchStack(stored, stackId), { redraw: unarchive && isArchivedStack(card) }).catch(() => {});
}

function sourceOpen(entry, stackId = '') {
  if (stackId) touchCard(stackId);
  const open = matches().openByUrl.get(tabKey(entry.url));
  if (open?.id !== undefined) {
    chrome.tabs.update(open.id, { active: true }).catch(() => {});
    if (open.windowId !== undefined) chrome.windows?.update?.(open.windowId, { focused: true })?.catch?.(() => {});
  } else {
    chrome.tabs.create({ url: entry.url, active: true }).catch(() => {});
  }
  scheduleOpenRefresh();
}

function renameStack(stack, titleEl) {
  const input = document.createElement('input');
  input.className = 'stack-rename';
  input.value = stack.name;
  input.maxLength = 60;
  titleEl.replaceWith(input);
  input.focus();
  input.select();
  let done = false;
  const finish = (commit) => {
    if (done) return;
    done = true;
    const name = input.value.trim();
    if (commit && name && name !== stack.name) {
      mutateStacks((stored) => updateStack(stored, stack.id, { name, lastActiveAt: Date.now() }));
    } else renderWorkspace();
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') finish(true);
    if (e.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
}

function pageRow(stack, entry, openMatch) {
  const row = el('li', 'stack-page');
  row.dataset.url = entry.url;
  row.tabIndex = 0;
  const open = openMatch.openByUrl.get(tabKey(entry.url));
  row.classList.toggle('is-open', Boolean(open));
  row.append(iconImg(entry.url, 22));
  const main = el('div', 'stack-page-main');
  main.append(el('span', 'stack-page-title', entry.title || hostOf(entry.url) || entry.url));
  main.append(el('span', 'stack-host', hostOf(entry.url)));
  row.append(main, el('span', 'stack-dot'));
  const remove = button('row-remove', '×');
  remove.type = 'button';
  remove.title = t('removePage');
  remove.setAttribute('aria-label', t('removePage'));
  remove.addEventListener('click', (e) => {
    e.stopPropagation();
    mutateStacks((stored) => removeTabFromStack(stored, stack.id, entry.url));
  });
  row.append(remove);
  const activate = () => sourceOpen(entry, stack.id);
  row.addEventListener('click', activate);
  row.addEventListener('keydown', (e) => { if (e.target !== row || e.key !== 'Enter') return; activate(); });
  return row;
}

function missingStackEntries(stack, openMatch, tabs = stack.tabs) {
  const openKeys = new Set(openMatch?.openByUrl ? [...openMatch.openByUrl.keys()] : []);
  return (Array.isArray(tabs) ? tabs : []).filter((entry) => !openKeys.has(tabKey(entry.url)));
}

function withReopenTabGroups(stack, openMatch, run) {
  const missing = missingStackEntries(stack, openMatch);
  if (missing.length > 1 && !tabGroupsReady()) {
    requestTabGroupsOnce().finally(() => run(matches()));
    return;
  }
  run(openMatch);
}

function sceneWithTabGroups(stack, openMatch) {
  if (reclaimableStackTabs(stack, openTabs, currentTabId).length) {
    sceneAction(stack, openMatch);
    return;
  }
  withReopenTabGroups(stack, openMatch, (freshMatch) => sceneAction(stack, freshMatch));
}

async function groupStackTabs(tabIds, stack, openMatch) {
  const ids = [...new Set((Array.isArray(tabIds) ? tabIds : [tabIds]).filter((id) => Number.isInteger(id)))];
  if (!ids.length || !chrome.tabs?.group || !chrome.tabGroups?.update) return;
  try {
    const localCreated = openTabs.find((tab) => tab.id === ids[0]);
    let windowId = Number.isInteger(localCreated?.windowId) ? localCreated.windowId : null;
    if (!Number.isInteger(windowId) && chrome.tabs.get) {
      try {
        const created = await chrome.tabs.get(ids[0]);
        windowId = Number.isInteger(created?.windowId) ? created.windowId : null;
      } catch {}
    }
    const openIds = new Set(openMatch?.stackStatus?.get(stack.id)?.openTabIds || []);
    const wantedKeys = new Set((Array.isArray(stack.tabs) ? stack.tabs : []).map((entry) => tabKey(entry.url)));
    const createdIds = new Set(ids);
    const existing = openTabs.find((tab) => {
      if (!tab || createdIds.has(tab.id)) return false;
      if (!Number.isInteger(tab.groupId) || tab.groupId < 0) return false;
      if (!Number.isInteger(windowId) || tab.windowId !== windowId) return false;
      if (openIds.has(tab.id)) return true;
      const visibleUrl = typeof tab.url === 'string' && tab.url ? tab.url : (typeof tab.pendingUrl === 'string' ? tab.pendingUrl : '');
      return Boolean(visibleUrl && wantedKeys.has(tabKey(visibleUrl)));
    });
    const existingGroupId = existing?.groupId;
    if (Number.isInteger(existingGroupId) && existingGroupId >= 0) {
      await chrome.tabs.group({ groupId: existingGroupId, tabIds: ids });
      return;
    }
    if (ids.length > 1) {
      const groupId = await chrome.tabs.group({ tabIds: ids });
      await chrome.tabGroups.update(groupId, { title: stack.name, collapsed: false });
    }
  } catch {}
}

async function reopenStackTabs(stack, openMatch, tabs = stack.tabs) {
  reopeningStackIds.add(stack.id);
  try {
    touchCard(stack.id, { unarchive: true });
    const openKeys = new Set([...openMatch.openByUrl.keys()]);
    const missing = tabs.filter((entry) => !openKeys.has(tabKey(entry.url)));
    const created = [];
    for (const entry of missing) {
      try {
        const tab = await chrome.tabs.create({ url: entry.url, active: false });
        if (tab) {
          created.push({
            ...tab,
            url: typeof tab.url === 'string' && tab.url ? tab.url : entry.url,
            pendingUrl: typeof tab.pendingUrl === 'string' ? tab.pendingUrl : '',
            status: typeof tab.status === 'string' && tab.status ? tab.status : 'loading',
          });
        }
      } catch {}
    }
    const knownIds = new Set(openTabs.map((tab) => tab.id));
    const additions = created.filter((tab) => Number.isInteger(tab?.id) && !knownIds.has(tab.id));
    if (additions.length) {
      openTabs = [...openTabs, ...additions];
      openFingerprint = tabsFingerprint(openTabs);
      updateOpenIndicators();
    }
    try {
      const ids = created.map((tab) => tab.id).filter((id) => Number.isInteger(id));
      await groupStackTabs(ids, stack, openMatch);
    } catch {}
    await refreshOpenTabsNow();
    if (created.length) {
      const createdById = new Map(created.map((tab) => [tab.id, tab]));
      let restoredKnownUrls = false;
      openTabs = openTabs.map((tab) => {
        const known = createdById.get(tab.id);
        if (!known) return tab;
        const visibleUrl = typeof tab.url === 'string' && tab.url ? tab.url : (typeof tab.pendingUrl === 'string' ? tab.pendingUrl : '');
        if (visibleUrl) return tab;
        restoredKnownUrls = true;
        return { ...tab, url: known.url || '', pendingUrl: known.pendingUrl || '' };
      });
      if (restoredKnownUrls) {
        openFingerprint = tabsFingerprint(openTabs);
        updateOpenIndicators();
      }
    }
    if (created.length) hooks?.onRatingMoment?.();
    return created;
  } finally {
    reopeningStackIds.delete(stack.id);
  }
}

const briefAbortError = () => Object.assign(new Error('The brief was stopped.'), { name: 'AbortError' });

async function waitForCreatedTabs(created, signal) {
  const ids = created.map((tab) => tab?.id).filter((id) => Number.isInteger(id));
  if (!ids.length) return;
  if (signal?.aborted) throw briefAbortError();

  const waiting = new Set(ids);
  const hydrating = new Map();
  let onUpdated = null;
  let onRemoved = null;
  let onAbort = null;
  let timeoutTimer = 0;
  const unlisten = (api, listener) => {
    if (!listener) return;
    try { api?.removeListener?.(listener); } catch {}
  };
  const cleanup = () => {
    clearTimeout(timeoutTimer);
    for (const timer of hydrating.values()) clearTimeout(timer);
    hydrating.clear();
    unlisten(chrome.tabs?.onUpdated, onUpdated);
    unlisten(chrome.tabs?.onRemoved, onRemoved);
    if (onAbort) signal?.removeEventListener?.('abort', onAbort);
  };

  const promise = new Promise((resolve, reject) => {
    let finished = false;
    const finish = (error = null) => {
      if (finished) return;
      finished = true;
      if (error) reject(error);
      else resolve();
    };
    const check = () => {
      if (!waiting.size && !hydrating.size) finish();
    };
    const completeTab = (id) => {
      if (finished || !waiting.has(id)) return;
      waiting.delete(id);
      const timer = setTimeout(() => {
        hydrating.delete(id);
        check();
      }, 350);
      hydrating.set(id, timer);
    };
    const removeTab = (id) => {
      if (waiting.delete(id)) check();
    };
    onUpdated = (tabId, changeInfo, tab) => {
      if (changeInfo?.status === 'complete' || tab?.status === 'complete') completeTab(tabId);
    };
    onRemoved = (tabId) => removeTab(tabId);
    onAbort = () => finish(briefAbortError());
    try { chrome.tabs?.onUpdated?.addListener?.(onUpdated); } catch {}
    try { chrome.tabs?.onRemoved?.addListener?.(onRemoved); } catch {}
    try { signal?.addEventListener?.('abort', onAbort, { once: true }); } catch {}
    timeoutTimer = setTimeout(() => finish(), 8000);

    for (const id of ids) {
      Promise.resolve()
        .then(() => chrome.tabs.get(id))
        .then((tab) => {
          if (!tab) removeTab(id);
          else if (tab.status === 'complete') completeTab(id);
        })
        .catch(() => removeTab(id));
    }
  });

  try {
    await promise;
  } finally {
    cleanup();
  }
}

async function refreshOpenTabsNow() {
  if (!canTabs()) return;
  try {
    const tabs = await chrome.tabs.query({});
    openTabs = tabs;
    openFingerprint = tabsFingerprint(tabs);
    updateOpenIndicators();
  } catch {}
}

async function reopenAndWaitForTabs(stack, openMatch, signal, targetUrls = []) {
  const requested = Array.isArray(targetUrls) ? targetUrls : [];
  const urls = [];
  const seen = new Set();
  for (const url of requested) {
    if (typeof url !== 'string' || !url) continue;
    const key = tabKey(url);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    urls.push(url);
  }

  const created = [];
  const reloadedIds = [];
  for (const url of urls) {
    const open = openMatch.openByUrl.get(tabKey(url));
    if (open?.id !== undefined) {
      try {
        await chrome.tabs.reload(open.id);
        reloadedIds.push(open.id);
      } catch {}
      continue;
    }
    try {
      const tab = await chrome.tabs.create({ url, active: false });
      if (tab) created.push(tab);
    } catch {}
  }
  try {
    const ids = created.map((tab) => tab.id).filter((id) => Number.isInteger(id));
    await groupStackTabs(ids, stack, openMatch);
  } catch {}
  scheduleOpenRefresh();

  const waiting = [...created, ...reloadedIds.map((id) => ({ id }))];
  if (!waiting.length) {
    await refreshOpenTabsNow();
    return [];
  }
  await waitForCreatedTabs(waiting, signal);
  await refreshOpenTabsNow();
  return created.map((tab) => tab.id).filter((id) => Number.isInteger(id));
}

async function sceneAction(stack, openMatch) {
  const reclaimable = reclaimableStackTabs(stack, openTabs, currentTabId);
  if (reclaimable.length) {
    await closeTabsWithUndo(reclaimable);
    return;
  }
  await reopenStackTabs(stack, openMatch);
}

function flushNoteDraft(stack, draft) {
  if (!draft || typeof draft.text !== 'string') return;
  clearTimeout(draft.timer);
  draft.timer = 0;
  const text = draft.text;
  mutateStacks((stored) => updateStack(stored, stack.id, { note: text, lastActiveAt: Date.now() }), { redraw: false })
    .then(() => {
      if (draft.text === text) pendingNoteDrafts.delete(stack.id);
    })
    .catch(() => {});
}

function flushPendingNoteDrafts() {
  for (const [id, draft] of pendingNoteDrafts) {
    const stack = stacks().find((item) => item.id === id);
    if (stack) flushNoteDraft(stack, draft);
  }
}

function wireNotePagehide() {
  if (notePagehideWired) return;
  notePagehideWired = true;
  window.addEventListener('pagehide', flushPendingNoteDrafts);
}

function wireNotePanel(panel, stack) {
  const area = document.createElement('textarea');
  const restored = pendingNoteDrafts.get(stack.id);
  area.value = typeof restored?.text === 'string' ? restored.text : stack.note || '';
  area.maxLength = 4000;
  area.placeholder = t('stackNotePlaceholder');
  area.setAttribute('aria-label', t('notes'));
  const draftFor = () => {
    let draft = pendingNoteDrafts.get(stack.id);
    if (!draft) {
      draft = { text: area.value, timer: 0 };
      pendingNoteDrafts.set(stack.id, draft);
    }
    return draft;
  };
  area.addEventListener('input', () => {
    const draft = draftFor();
    draft.text = area.value;
    clearTimeout(draft.timer);
    draft.timer = setTimeout(() => flushNoteDraft(stack, draft), 450);
  });
  area.addEventListener('blur', () => {
    const draft = pendingNoteDrafts.get(stack.id);
    if (typeof draft?.text === 'string') flushNoteDraft(stack, draft);
  });
  wireNotePagehide();
  panel.append(area);
  const todos = el('div', 'stack-todos');
  for (const todo of stack.todos || []) {
    const label = el('label', `stack-todo${todo.done ? ' done' : ''}`);
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = todo.done;
    box.addEventListener('change', () => {
      mutateStacks((stored) => updateStack(toggleStackTodo(stored, stack.id, todo.id), stack.id, { lastActiveAt: Date.now() }));
    });
    label.append(box, el('span', '', todo.text));
    todos.append(label);
  }
  const add = el('form', 'stack-todo-add');
  const input = document.createElement('input');
  input.placeholder = t('addTodo');
  input.maxLength = 200;
  const addBtn = button('', '+');
  addBtn.type = 'submit';
  add.append(input, addBtn);
  add.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    mutateStacks((stored) => updateStack(addTodoToStack(stored, stack.id, text, uid), stack.id, { lastActiveAt: Date.now() }));
  });
  todos.append(add);
  panel.append(todos);
}

function citePreviewIsOpen() {
  try {
    return Boolean(citePreviewState.node?.matches(':popover-open'));
  } catch {
    return false;
  }
}

function clearCitePreviewTimers() {
  clearTimeout(citePreviewState.showTimer);
  clearTimeout(citePreviewState.hideTimer);
  citePreviewState.showTimer = 0;
  citePreviewState.hideTimer = 0;
}

function clearCitePreviewHighlight() {
  for (const chip of document.querySelectorAll('.cite-chip.is-active, .cite-chip[aria-describedby="cite-preview"]')) {
    chip.classList.remove('is-active');
    chip.removeAttribute('aria-describedby');
  }
  for (const row of document.querySelectorAll('.stack-page.is-cited')) row.classList.remove('is-cited');
  citePreviewState.chip = null;
}

function hideCitePreview() {
  clearCitePreviewTimers();
  if (!citePreviewState.chip && !citePreviewIsOpen()) return;
  clearCitePreviewHighlight();
  const node = citePreviewState.node;
  if (node && citePreviewIsOpen()) {
    try { node.hidePopover(); } catch {}
  }
}

function citePreviewTriggerActive() {
  const chip = citePreviewState.chip;
  if (!chip?.isConnected) return false;
  return document.activeElement === chip || chip.matches(':hover') || Boolean(citePreviewState.node?.matches(':hover'));
}

function scheduleCitePreviewHide(delay = 140) {
  clearTimeout(citePreviewState.showTimer);
  clearTimeout(citePreviewState.hideTimer);
  citePreviewState.showTimer = 0;
  citePreviewState.hideTimer = setTimeout(() => {
    citePreviewState.hideTimer = 0;
    if (!citePreviewTriggerActive()) hideCitePreview();
  }, delay);
}

function positionCitePreview() {
  const { node, chip } = citePreviewState;
  if (!node || !chip?.isConnected || !citePreviewIsOpen()) return;
  node.style.visibility = 'hidden';
  const rect = chip.getBoundingClientRect();
  const width = node.offsetWidth;
  const height = node.offsetHeight;
  const margin = 12;
  const gap = 8;
  const maxLeft = Math.max(margin, window.innerWidth - width - margin);
  const left = Math.min(Math.max(margin, rect.left + rect.width / 2 - width / 2), maxLeft);
  const aboveTop = rect.top - gap - height;
  const belowTop = rect.bottom + gap;
  let placement = 'above';
  let top = aboveTop;
  if (aboveTop < 10) {
    const belowFits = belowTop + height <= window.innerHeight - 10;
    if (belowFits) {
      placement = 'below';
      top = belowTop;
    } else {
      const aboveRoom = rect.top - gap;
      const belowRoom = window.innerHeight - rect.bottom - gap;
      placement = aboveRoom >= belowRoom ? 'above' : 'below';
      top = placement === 'above' ? aboveTop : belowTop;
      const maxTop = Math.max(margin, window.innerHeight - height - margin);
      top = Math.min(Math.max(margin, top), maxTop);
    }
  }
  node.dataset.placement = placement;
  node.style.left = `${Math.round(left)}px`;
  node.style.top = `${Math.round(top)}px`;
  node.style.visibility = '';
}

function ensureCitePreview() {
  if (citePreviewState.node?.isConnected) return citePreviewState.node;
  const node = el('div', 'cite-preview');
  node.id = 'cite-preview';
  node.setAttribute('popover', 'manual');
  node.setAttribute('role', 'tooltip');
  citePreviewState.node = node;
  document.body.append(node);
  node.addEventListener('pointerenter', () => {
    clearTimeout(citePreviewState.hideTimer);
    citePreviewState.hideTimer = 0;
  });
  node.addEventListener('pointerleave', () => scheduleCitePreviewHide(140));
  if (!citePreviewState.wired) {
    citePreviewState.wired = true;
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || !citePreviewIsOpen()) return;
      event.preventDefault();
      hideCitePreview();
    }, true);
    window.addEventListener('scroll', () => {
      if (citePreviewIsOpen()) hideCitePreview();
    }, { capture: true, passive: true });
    window.addEventListener('resize', () => {
      if (!citePreviewIsOpen()) return;
      if (citePreviewState.chip?.isConnected) positionCitePreview();
      else hideCitePreview();
    });
  }
  return node;
}

function showCitePreview(chip, source, index) {
  clearCitePreviewTimers();
  if (!chip.isConnected) return;
  const node = ensureCitePreview();
  clearCitePreviewHighlight();
  citePreviewState.chip = chip;

  const head = el('div', 'cite-preview-head');
  head.append(iconImg(source.url, 18));
  head.append(el('span', 'cite-preview-index', `[${index}]`));
  head.append(el('span', 'cite-preview-location', formatSourceLocation(source.url) || hostOf(source.url) || source.url));
  if (matches().openByUrl.get(tabKey(source.url))) head.append(el('span', 'cite-preview-open-dot'));
  const title = el('div', 'cite-preview-title', source.title || source.url);
  node.replaceChildren(head, title);

  const alreadyOpen = citePreviewIsOpen();
  if (!alreadyOpen) {
    try {
      node.showPopover();
    } catch {
      citePreviewState.chip = null;
      return;
    }
  }
  chip.classList.add('is-active');
  chip.setAttribute('aria-describedby', 'cite-preview');
  const key = tabKey(source.url);
  const card = chip.closest('.stack-card');
  if (card) {
    for (const row of card.querySelectorAll('.stack-page')) {
      if (row.dataset.url && tabKey(row.dataset.url) === key) row.classList.add('is-cited');
    }
  }
  positionCitePreview();
}

function scheduleCitePreviewShow(chip, source, index, delay) {
  clearTimeout(citePreviewState.showTimer);
  clearTimeout(citePreviewState.hideTimer);
  citePreviewState.hideTimer = 0;
  if (delay <= 0) {
    showCitePreview(chip, source, index);
    return;
  }
  citePreviewState.showTimer = setTimeout(() => {
    citePreviewState.showTimer = 0;
    showCitePreview(chip, source, index);
  }, delay);
}

function citationButton(index, briefSources) {
  const chip = button('cite-chip', `[${index}]`);
  chip.type = 'button';
  chip.dataset.citeIndex = String(index);
  const source = briefSources?.find((item) => item.index === index) || briefSources?.[index - 1];
  const label = source ? `[${index}] ${source.title || source.url}` : `[${index}]`;
  chip.setAttribute('aria-label', label);
  if (source) {
    chip.addEventListener('pointerenter', () => scheduleCitePreviewShow(chip, source, index, citePreviewIsOpen() ? 0 : 80));
    chip.addEventListener('focus', () => scheduleCitePreviewShow(chip, source, index, 0));
    chip.addEventListener('pointerleave', () => scheduleCitePreviewHide(140));
    chip.addEventListener('blur', () => scheduleCitePreviewHide(140));
  }
  chip.addEventListener('click', (e) => {
    e.stopPropagation();
    hideCitePreview();
    if (source) sourceOpen(source);
  });
  return chip;
}

function appendInline(parent, text, briefSources, allowBold = true) {
  for (const token of tokenizeCitations(text)) {
    if (token.type === 'text') parent.append(document.createTextNode(token.value));
    else if (token.type === 'bold') {
      if (!allowBold) {
        parent.append(document.createTextNode(token.value));
        continue;
      }
      const strong = el('strong', 'brief-bold');
      appendInline(strong, token.value, briefSources, false);
      parent.append(strong);
    } else if (token.type === 'code') parent.append(el('code', 'brief-code', token.value));
    else if (token.type === 'cite') parent.append(citationButton(token.index, briefSources));
  }
}

function renderMarkdown(parent, markdown, briefSources, stack) {
  hideCitePreview();
  parent.replaceChildren();
  for (const block of parseBriefBlocks(markdown)) {
    if (block.type === 'heading') {
      parent.append(el('h3', '', block.text));
    } else if (block.type === 'paragraph') {
      const p = el('p');
      appendInline(p, block.text, briefSources);
      parent.append(p);
    } else if (block.type === 'table') {
      const wrap = el('div', 'brief-table-wrap');
      const table = el('table', 'brief-table');
      const thead = document.createElement('thead');
      const hr = document.createElement('tr');
      for (const head of block.headers) {
        const th = document.createElement('th');
        appendInline(th, head, briefSources);
        hr.append(th);
      }
      thead.append(hr);
      const tbody = document.createElement('tbody');
      for (const row of block.rows) {
        const tr = document.createElement('tr');
        for (const cell of row) {
          const td = document.createElement('td');
          appendInline(td, cell, briefSources);
          tr.append(td);
        }
        tbody.append(tr);
      }
      table.append(thead, tbody);
      wrap.append(table);
      parent.append(wrap);
    } else if (block.type === 'list') {
      const ul = document.createElement('ul');
      for (const item of block.items) {
        const li = document.createElement('li');
        if (block.isNextSteps) {
          const row = el('div', 'next-step-row');
          const already = (stack.todos || []).some((todo) => todo.text.replace(/\s+/g, ' ').trim() === item.replace(/\s+/g, ' ').trim());
          const add = button(`add-step${already ? ' added' : ''}`, already ? '✓' : '+');
          add.type = 'button';
          add.title = t('addStep');
          add.setAttribute('aria-label', t('addStep'));
          add.disabled = already;
          add.addEventListener('click', () => {
            if (add.disabled || add.classList.contains('added')) return;
            add.disabled = true;
            add.classList.add('added');
            add.textContent = '✓';
            mutateStacks((stored) => updateStack(addTodoToStack(stored, stack.id, item, uid), stack.id, { lastActiveAt: Date.now() }));
          });
          const text = el('span');
          appendInline(text, item, briefSources);
          row.append(add, text);
          li.append(row);
        } else {
          appendInline(li, item, briefSources);
        }
        ul.append(li);
      }
      parent.append(ul);
    }
  }
}

async function byokConfig() {
  const got = await chrome.storage.local.get('tabdialBriefByok').catch(() => ({}));
  byokCached = validByokConfig(got.tabdialBriefByok) ? got.tabdialBriefByok : null;
  return byokCached;
}

const BRIEF_CLOUD_DATA = { data_collection: ['browsingActivity', 'websiteContent', 'authenticationInfo'] };
const BRIEF_MAX_TABS = 15;
const briefTabsOf = (stack) => (Array.isArray(stack?.tabs) ? stack.tabs.slice(0, BRIEF_MAX_TABS) : []);

function holdBriefAccess(map, key, newlyGranted) {
  const hold = map.get(key) || { count: 0, transient: false };
  hold.count++;
  hold.transient ||= newlyGranted;
  map.set(key, hold);
}

function releaseBriefAccessHold(map, key) {
  const hold = map.get(key);
  if (!hold) return false;
  hold.count--;
  if (hold.count > 0) return false;
  map.delete(key);
  return hold.transient;
}

// Minimal host/scripting access for one brief. The returned promise object is created synchronously inside the click;
// release() gives back only what this click newly granted and deliberately keeps Firefox's data-collection consent.
function briefAccessRequest(stack, openMatch = matches(), includeCloudConsent = false, { forceScripting = false, includeTabs = false, allowTitleOnly = false } = {}) {
  if (allowTitleOnly) {
    if (!includeCloudConsent || !askFirefoxCached) return null;
    let granted;
    try {
      granted = chrome.permissions.request({ data_collection: BRIEF_CLOUD_DATA.data_collection }).catch(() => false);
    } catch {
      granted = Promise.resolve(false);
    }
    return granted.then((allowed) => ({ allowed, scripting: false, release: async () => {} }));
  }
  const entries = briefTabsOf(stack);
  const needsScripting = forceScripting || reopeningStackIds.has(stack?.id) || entries.some((entry) => {
    const open = openMatch.openByUrl.get(tabKey(entry.url));
    return Boolean(open && !open.discarded);
  });
  const origins = [...new Set(entries.flatMap((entry) => {
    try {
      const url = new URL(entry.url);
      if (url.hostname.includes(':')) return [];
      return ['http:', 'https:'].includes(url.protocol) ? [`${url.protocol}//${url.hostname}/*`] : [];
    } catch {
      return [];
    }
  }))];
  const permissions = [
    ...(needsScripting ? ['scripting'] : []),
    ...(includeTabs ? ['tabs'] : []),
  ];
  const details = {
    ...(permissions.length && { permissions }),
    ...(origins.length && { origins }),
    ...(includeCloudConsent && askFirefoxCached && { data_collection: BRIEF_CLOUD_DATA.data_collection }),
  };
  if (!Object.keys(details).length) {
    return Promise.resolve({ allowed: true, scripting: false, release: async () => {} });
  }
  const hadScripting = needsScripting ? chrome.permissions.contains({ permissions: ['scripting'] }).catch(() => true) : Promise.resolve(true);
  const hadOrigins = Promise.all(origins.map((originPattern) => chrome.permissions.contains({ origins: [originPattern] }).catch(() => true)));
  let granted;
  try {
    granted = chrome.permissions.request(details).catch(() => false);
  } catch {
    granted = Promise.resolve(false);
  }
  return Promise.all([hadScripting, hadOrigins, granted]).then(([scriptingWasThere, originsWereThere, allowed]) => {
    const scriptingHeld = allowed && needsScripting;
    if (scriptingHeld) holdBriefAccess(activeScriptingHolds, 'scripting', !scriptingWasThere);
    const heldOrigins = [];
    if (allowed) heldOrigins.push(...origins);
    heldOrigins.forEach((originPattern, index) => holdBriefAccess(activeOriginHolds, originPattern, !originsWereThere[index]));
    let released = false;
    return {
      allowed,
      scripting: scriptingHeld,
      release: async () => {
        if (released || !allowed) return;
        released = true;
        const releaseDetails = {};
        if (scriptingHeld && releaseBriefAccessHold(activeScriptingHolds, 'scripting')) releaseDetails.permissions = ['scripting'];
        const freshOrigins = heldOrigins.filter((originPattern) => releaseBriefAccessHold(activeOriginHolds, originPattern));
        if (freshOrigins.length) releaseDetails.origins = freshOrigins;
        if (Object.keys(releaseDetails).length) await chrome.permissions.remove(releaseDetails).catch(() => false);
      },
    };
  });
}

function waitBriefRetry(ms, signal) {
  if (signal?.aborted) return Promise.reject(briefAbortError());
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(briefAbortError());
    };
    const timer = setTimeout(() => {
      try { signal?.removeEventListener?.('abort', onAbort); } catch {}
      resolve();
    }, ms);
    try { signal?.addEventListener?.('abort', onAbort, { once: true }); } catch {}
    if (signal?.aborted) onAbort();
  });
}

async function extractSources(stack, scriptingAllowed, signal = null, retryHooks = {}) {
  const openMatch = matches();
  const entries = briefTabsOf(stack);
  const fetchWithoutCookies = async (url) => {
    try {
      return await chrome.runtime.sendMessage({ fetchPageText: url });
    } catch {
      return null;
    }
  };
  const readOpenSource = async (base, open) => {
    let result = null;
    if (scriptingAllowed && chrome.scripting?.executeScript) {
      try {
        [result] = await chrome.scripting.executeScript({ target: { tabId: open.id }, func: extractPageTextInTab, args: [3500] });
      } catch {}
    }
    if (result?.result?.ok) {
      return { ...base, title: result.result.title || base.title, text: result.result.text || '', partial: false };
    }
    return { ...base, reason: result?.result?.reason || 'script_failed' }; // an open page the user did not let us read joins as title-only, never through a back-door fetch
  };
  const first = await Promise.all(entries.map(async (entry, position) => {
    const base = { index: position + 1, url: entry.url, title: entry.title || hostOf(entry.url), text: '', partial: true };
    const open = openMatch.openByUrl.get(tabKey(entry.url));
    if (open?.id !== undefined && open.discarded !== true) return readOpenSource(base, open);
    if (open?.discarded === true) {
      const result = await fetchWithoutCookies(entry.url);
      if (result?.ok) return { ...base, title: result.title || base.title, text: result.text || '', partial: false };
      return { ...base, reason: 'discarded' };
    }
    const result = await fetchWithoutCookies(entry.url);
    if (result?.ok) return { ...base, title: result.title || base.title, text: result.text || '', partial: false };
    return { ...base, reason: result?.reason || 'network' };
  }));
  const overLimit = (Array.isArray(stack?.tabs) ? stack.tabs.slice(BRIEF_MAX_TABS) : []).map((entry, position) => ({
    index: BRIEF_MAX_TABS + position + 1,
    url: entry.url,
    title: entry.title || hostOf(entry.url),
    text: '',
    partial: true,
    reason: 'over_limit',
  }));

  if (scriptingAllowed) {
    const retryDelays = [600, 1200];
    const retryableTargets = () => {
      const openNow = matches().openByUrl;
      return first
        .map((source, position) => ({ source, position, open: openNow.get(tabKey(source.url)) }))
        .filter(({ source, open }) => source?.partial === true
          && ['loading', 'empty', 'cross_origin_frame'].includes(source.reason)
          && open?.id !== undefined
          && open.discarded !== true);
    };
    for (let attempt = 0; attempt < retryDelays.length; attempt++) {
      if (signal?.aborted) throw briefAbortError();
      const targets = retryableTargets();
      if (!targets.length) break;
      retryHooks.onRetryStart?.(attempt);
      try {
        await waitBriefRetry(retryDelays[attempt], signal);
        await Promise.all(targets.map(async ({ source, position }) => {
          if (signal?.aborted) throw briefAbortError();
          const open = matches().openByUrl.get(tabKey(source.url));
          if (open?.id === undefined || open.discarded === true) return;
          const base = { index: source.index, url: source.url, title: source.title, text: '', partial: true };
          first[position] = await readOpenSource(base, open);
        }));
      } finally {
        retryHooks.onRetryEnd?.(attempt);
      }
    }
  }
  return [...first, ...overLimit];
}

function reopenableEntriesOf(stack, sources, openMatch = matches()) {
  const out = [];
  const seen = new Set();
  const add = ({ index, url, title = '', reason = '', open = null }) => {
    const key = tabKey(url);
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push({ index, url, title: title || hostOf(url), reason, open });
  };
  if (Array.isArray(sources) && sources.length) {
    for (const source of sources) {
      const index = Number.isInteger(source?.index) ? source.index : -1;
      if (index < 0 || index > BRIEF_MAX_TABS || source?.partial !== true || source.reason === 'unsupported') continue;
      const open = openMatch.openByUrl.get(tabKey(source.url));
      if (!open || open.discarded === true || source.reason === 'loading') {
        add({ index, url: source.url, title: source.title, reason: source.reason || '', open });
      }
    }
    return out;
  }
  briefTabsOf(stack).forEach((entry, position) => {
    const open = openMatch.openByUrl.get(tabKey(entry.url));
    if (!open || open.discarded === true) add({ index: position + 1, url: entry.url, title: entry.title, open });
  });
  return out;
}

function shownBriefMarkdown(stack, run) {
  if (run?.question && stack.brief?.text) {
    if (!run.done || Boolean(run.text)) return `${stack.brief.text}

### ${t('briefFollowupHeading')}

${run.text || ''}`;
    return stack.brief.text;
  }
  return run?.text ?? stack.brief?.text ?? '';
}

function briefQuotaText(run) {
  if (!run) return '';
  if (run.provider === 'byok') return t('briefQuotaByok');
  if (!Number.isFinite(run.remaining)) return '';
  const remaining = String(run.remaining);
  return (run.period === 'pack' || run.tier === 'pro') ? t('briefQuotaPack', remaining) : t('briefQuotaFree', remaining);
}

const friendlyBriefFailure = (err, provider) => provider === 'byok' && err?.fromSse === true
  ? false
  : err?.fromBriefRequest === true && (!Number.isFinite(err.status) || err.status >= 500);

function renderBriefPanel(panel, stack) {
  hideCitePreview();
  panel.replaceChildren();
  const run = briefRuns.get(stack.id);
  const head = el('div', 'brief-head');
  const status = el('div', 'brief-status');
  const stream = el('div', 'brief-stream');
  const markdown = shownBriefMarkdown(stack, run);
  if (markdown) renderMarkdown(stream, markdown, run?.sources || stack.brief?.sources || [], stack);
  if (run && !run.done) status.textContent = run.statusText || t('briefGenerating');
  else if (!markdown && !run?.error) status.textContent = t('briefEmpty');
  const quota = briefQuotaText(run);
  head.append(status);
  if (quota) head.append(el('span', 'brief-quota', quota));

  const usedSources = run?.sources?.length ? run.sources : (stack.brief?.sources || []);
  const total = usedSources.length;
  const readable = usedSources.filter((source) => !source.partial).length;
  const missing = total - readable;
  const showCoverage = Boolean(markdown && !run?.error && (!run || run.done) && total > 0 && missing > 0);
  let coverage = null;
  if (showCoverage) {
    coverage = el('div', 'brief-coverage');
    coverage.append(el('span', '', t('briefPartialCoverage', String(readable), String(total), String(missing))));
    const reopenable = reopenableEntriesOf(stack, usedSources, matches());
    if (reopenable.length) {
      const reread = button('brief-coverage-action', t('briefOpenMissingAndReread'));
      reread.type = 'button';
      reread.addEventListener('click', () => beginBriefFlow(stack, true, '', {
        reopenMissing: true,
        reopenUrls: reopenable.map((entry) => entry.url),
      }));
      coverage.append(reread);
    }
  }

  let feedbackBanner = null;
  if (run?.error?.code === 'no_body') {
    const notice = el('div', 'brief-notice');
    notice.append(document.createTextNode(run.error.message || t('briefNoBodyNotice')));
    const actions = el('span', 'brief-error-actions');
    const reopenable = reopenableEntriesOf(stack, run.sources, matches());
    if (reopenable.length) {
      const openRead = button('', t('briefOpenAndRead'));
      openRead.type = 'button';
      openRead.addEventListener('click', () => beginBriefFlow(stack, run.error.regenerate, run.error.question, {
        reopenMissing: true,
        reopenUrls: reopenable.map((entry) => entry.url),
      }));
      actions.append(openRead);
    } else {
      const retry = button('', t('briefRetry'));
      retry.type = 'button';
      retry.addEventListener('click', () => beginBriefFlow(stack, run.error.regenerate, run.error.question));
      actions.append(retry);
    }
    const titleOnly = button('', t('briefTitleOnly'));
    titleOnly.type = 'button';
    titleOnly.addEventListener('click', () => beginBriefFlow(stack, run.error.regenerate, run.error.question, { allowTitleOnly: true }));
    actions.append(titleOnly);
    notice.append(actions);
    feedbackBanner = notice;
  } else if (run?.error) {
    const error = el('div', 'brief-error');
    const friendly = friendlyBriefFailure(run.error, run.provider);
    const byokSseError = !friendly && run.provider === 'byok' && run.error.fromSse === true;
    const insufficientCredits = run.error.code === 'limit_reached' && Number.isFinite(run.error.remaining) && run.error.remaining > 0;
    error.append(document.createTextNode(friendly
      ? t('briefNetworkError')
      : insufficientCredits
        ? t('briefInsufficientCredits', String(run.error.remaining), String(run.error.required || 10))
        : run.error.message || t('briefFailed')));
    if (friendly || byokSseError) {
      const actions = el('span', 'brief-error-actions');
      const byok = button('', t('briefFillByok'));
      byok.type = 'button';
      byok.addEventListener('click', () => hooks.openByokSettings());
      const retry = button('', t('briefRetry'));
      retry.type = 'button';
      retry.disabled = typeof run.retry !== 'function';
      retry.addEventListener('click', () => run.retry?.());
      actions.append(byok, retry);
      error.append(actions);
    } else if (run.error.code === 'limit_reached') {
      const proUser = run.error.tier === 'pro' || paidCached;
      const canBuyPack = typeof run.error.packAvailable === 'boolean' ? run.error.packAvailable : packAvailableCached;
      const actions = el('span', 'brief-error-actions');
      if (canBuyPack) {
        const pack = button('', t('buyBriefPack'));
        pack.type = 'button';
        pack.addEventListener('click', () => hooks.openCheckout('pack_500'));
        actions.append(pack);
      }
      if (!proUser) {
        const pro = button('', t('briefUnlockPro'));
        pro.type = 'button';
        pro.addEventListener('click', () => hooks.openCheckout(''));
        actions.append(pro);
      }
      const byok = button('', t('briefUseByok'));
      byok.type = 'button';
      byok.addEventListener('click', () => hooks.openByokSettings());
      actions.append(byok);
      error.append(actions);
    }
    feedbackBanner = error;
  }
  const followFeedback = Boolean(feedbackBanner && run?.question);
  if (feedbackBanner && !followFeedback) panel.append(feedbackBanner);
  if (status.textContent || quota) panel.append(head);
  if (coverage) panel.append(coverage);
  panel.append(stream);
  const controls = el('div', 'brief-controls');
  if (run && !run.done) {
    const stop = button('', t('briefStop'));
    stop.type = 'button';
    stop.addEventListener('click', () => run.controller.abort());
    controls.append(stop);
  } else if (markdown) {
    const copy = button('', t('briefCopy'));
    copy.type = 'button';
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(markdown); copy.textContent = t('briefCopied'); } catch {}
    });
    const again = button('', t('briefRegenerate'));
    again.type = 'button';
    again.addEventListener('click', () => beginBriefFlow(stack, true));
    controls.append(copy, again);
    const openedIds = new Set(run?.openedTabIds || []);
    const tuckable = openedIds.size
      ? openTabs.filter((tab) => openedIds.has(tab.id) && isCapturableTab(tab, currentTabId))
      : [];
    if (tuckable.length) {
      const tuck = button('', t('briefTuckOpenedTabs', String(tuckable.length)));
      tuck.type = 'button';
      tuck.addEventListener('click', async () => {
        await closeTabsWithUndo(tuckable);
        if (run) run.openedTabIds = [];
        const livePanel = briefPanelEl(stack.id);
        if (livePanel) {
          const latestStack = stacks().find((item) => item.id === stack.id) || stack;
          renderBriefPanel(livePanel, latestStack);
        }
      });
      controls.append(tuck);
    }
  }
  panel.append(controls);
  if (followFeedback) panel.append(feedbackBanner);
  const form = el('form', 'brief-follow');
  const input = document.createElement('input');
  input.placeholder = t('briefFollowPlaceholder');
  input.maxLength = 500;
  input.value = run?.draftQuestion || '';
  input.disabled = Boolean(run && !run.done);
  const send = button('', t('briefSend'));
  send.type = 'submit';
  send.disabled = input.disabled;
  form.append(input, send);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const question = input.value.trim();
    if (question) beginBriefFlow(stack, false, question);
  });
  panel.append(form);
}

const briefOptionsOf = (options = {}) => ({
  allowTitleOnly: options?.allowTitleOnly === true,
  reopenMissing: options?.reopenMissing === true,
  reopenUrls: Array.isArray(options?.reopenUrls) ? [...new Set(options.reopenUrls.filter((url) => typeof url === 'string' && url))] : [],
  reuseSources: Array.isArray(options?.reuseSources) && options.reuseSources.length ? options.reuseSources.map((source) => ({ ...source })) : null,
});

function showBriefConsent(stack, regenerate, question, options = {}, byokAccess = null) {
  const dialog = $('#brief-consent-dialog');
  if (!dialog) return;
  pendingBriefConsent = { stack, regenerate, question, options: briefOptionsOf(options), byokAccess };
  if (!dialog.open) dialog.showModal();
}

function cancelBriefConsent() {
  const cancelled = pendingBriefConsent;
  pendingBriefConsent = null;
  if (!cancelled) return;
  const id = cancelled.stack.id;
  const latest = stacks().find((item) => item.id === id);
  if (!(latest?.brief?.text) && !briefRuns.has(id)) {
    expandedBriefs.delete(id);
    renderWorkspace();
  }
}

function wireBriefConsent() {
  const dialog = $('#brief-consent-dialog');
  if (!dialog) return;
  $('#brief-consent-ok')?.addEventListener('click', () => {
    const pending = pendingBriefConsent;
    const latest = pending ? stacks().find((item) => item.id === pending.stack.id) || pending.stack : null;
    const options = pending?.options || briefOptionsOf();
    const accessRequest = latest ? briefAccessRequest(latest, matches(), !byokCached, {
      forceScripting: options.reopenMissing,
      includeTabs: options.reopenMissing,
      allowTitleOnly: options.allowTitleOnly || Boolean(options.reuseSources),
    }) : null;
    pendingBriefConsent = null;
    briefConsentCached = true;
    chrome.storage.local.set({ tabdialBriefConsent: { at: Date.now() } }).catch(() => {});
    if (dialog.open) dialog.close();
    if (pending) startBrief(latest, pending.regenerate, pending.question, accessRequest, options, pending.byokAccess);
  });
  $('#brief-consent-cancel')?.addEventListener('click', () => {
    cancelBriefConsent();
    if (dialog.open) dialog.close();
  });
  $('#brief-consent-byok')?.addEventListener('click', () => {
    cancelBriefConsent();
    if (dialog.open) dialog.close();
    hooks.openByokSettings();
  });
  dialog.addEventListener('close', cancelBriefConsent);
}

function beginBriefFlow(stack, regenerate = false, question = '', options = {}) {
  const latest = stacks().find((item) => item.id === stack.id) || stack;
  const previousRun = briefRuns.get(latest.id) || null;
  if (previousRun && !previousRun.done) return;
  const briefOptions = briefOptionsOf(options);
  if (question) {
    const followup = resolveFollowupContext({
      stack: latest,
      previousRun,
      question,
      options: briefOptions,
      urlKeyOf: tabKey,
    });
    briefOptions.allowTitleOnly = followup.allowTitleOnly;
    if (!briefOptions.reuseSources && followup.reuseSources) briefOptions.reuseSources = followup.reuseSources;
  }
  if (briefOptions.reopenMissing && !briefOptions.reopenUrls.length) {
    const currentSources = previousRun?.sources || latest.brief?.sources;
    briefOptions.reopenUrls = reopenableEntriesOf(latest, currentSources, matches()).map((entry) => entry.url);
  }
  // This request is the first browser-API step of the click path; beginBriefFlow itself is never awaited before it.
  const byokAccess = requestByokOriginAccess(byokCached);
  if (!byokCached && !briefConsentCached) {
    expandedBriefs.add(latest.id);
    renderWorkspace();
    showBriefConsent(latest, regenerate, question, briefOptions, byokAccess);
    return;
  }
  const accessRequest = briefAccessRequest(latest, matches(), !byokCached, {
    forceScripting: briefOptions.reopenMissing,
    includeTabs: briefOptions.reopenMissing,
    allowTitleOnly: briefOptions.allowTitleOnly || Boolean(briefOptions.reuseSources),
  });
  startBrief(latest, regenerate, question, accessRequest, briefOptions, byokAccess);
}

async function startBrief(stack, regenerate = false, question = '', accessRequest = null, options = {}, byokAccess = null) {
  if (briefRuns.get(stack.id) && !briefRuns.get(stack.id).done) return;
  const briefOptions = briefOptionsOf(options);
  const controller = new AbortController();
  const run = { text: '', done: false, controller, sources: [], titleOnly: briefOptions.allowTitleOnly, question, draftQuestion: question, error: null, provider: '', remaining: null, tier: null, period: null, statusText: '', openedTabIds: [] };
  run.retry = () => beginBriefFlow(stack, regenerate, question, briefOptions);
  briefRuns.set(stack.id, run);
  const panel = briefPanelEl(stack.id);
  if (panel) renderBriefPanel(panel, stack);
  let access = null;
  let accessReleased = false;
  const releaseAccess = async () => {
    if (accessReleased) return;
    accessReleased = true;
    await access?.release?.().catch(() => {});
  };
  try {
    access = accessRequest ? await accessRequest.catch(() => null) : null;
    if (accessRequest && access?.allowed === false) {
      const err = new Error(t('briefFailed'));
      err.code = 'permission_denied';
      throw err;
    }
    if (byokAccess && !(await byokAccess.catch(() => false))) {
      const err = new Error(t('briefFailed'));
      err.code = 'permission_denied';
      throw err;
    }
    let openTabsRefreshed = false;
    if (briefOptions.reopenMissing && !briefOptions.allowTitleOnly) {
      run.statusText = t('briefOpeningTabs');
      const openingPanel = briefPanelEl(stack.id);
      if (openingPanel) renderBriefPanel(openingPanel, stack);
      try {
        run.openedTabIds = await reopenAndWaitForTabs(stack, matches(), controller.signal, briefOptions.reopenUrls);
        openTabsRefreshed = true;
      } finally {
        run.statusText = '';
        const openedPanel = briefPanelEl(stack.id);
        if (openedPanel) renderBriefPanel(openedPanel, stack);
      }
    }
    const skipExtraction = briefOptions.allowTitleOnly || Boolean(briefOptions.reuseSources);
    if (!skipExtraction) {
      if (!openTabsRefreshed) await refreshOpenTabsNow();
      const openNow = matches().openByUrl;
      const loadingTargets = briefTabsOf(stack).flatMap((entry) => {
        const open = openNow.get(tabKey(entry.url));
        return open?.id !== undefined && open.discarded !== true && open.status === 'loading' ? [open] : [];
      });
      if (loadingTargets.length) {
        run.statusText = t('briefWaitingTabs');
        const waitingPanel = briefPanelEl(stack.id);
        if (waitingPanel) renderBriefPanel(waitingPanel, stack);
        try {
          await waitForCreatedTabs(loadingTargets, controller.signal);
          await refreshOpenTabsNow();
        } finally {
          run.statusText = '';
          const loadedPanel = briefPanelEl(stack.id);
          if (loadedPanel) renderBriefPanel(loadedPanel, stack);
        }
      }
    }
    const renderRetryStatus = (waiting) => {
      run.statusText = waiting ? t('briefWaitingTabs') : '';
      const retryPanel = briefPanelEl(stack.id);
      if (retryPanel) renderBriefPanel(retryPanel, stack);
    };
    let sources;
    if (briefOptions.reuseSources) {
      sources = briefOptions.reuseSources;
    } else if (briefOptions.allowTitleOnly) {
      sources = (Array.isArray(stack.tabs) ? stack.tabs : []).map((entry, position) => ({ index: position + 1, url: entry.url, title: entry.title || hostOf(entry.url), text: '', partial: true }));
    } else {
      try {
        sources = await extractSources(stack, access?.scripting === true, controller.signal, {
          onRetryStart: () => renderRetryStatus(true),
          onRetryEnd: () => renderRetryStatus(false),
        });
      } finally {
        await releaseAccess();
      }
    }
    run.sources = sources;
    const readableCount = sources.filter((source) => !source.partial && source.text.trim().length > 0).length;
    if (readableCount === 0 && !briefOptions.allowTitleOnly) {
      const closedMissing = reopenableEntriesOf(stack, sources, matches()).length > 0;
      run.done = true;
      run.error = {
        code: 'no_body',
        message: closedMissing ? t('briefNoBodyNotice') : t('briefNoBodyOpenNotice'),
        closedMissing,
        regenerate,
        question,
      };
      return;
    }
    const byok = await byokConfig();
    run.provider = byok ? 'byok' : 'cloud';
    const id = byok ? undefined : await purchaseId();
    const prior = question ? [
      ...(stack.brief?.text ? [{ role: 'assistant', content: stack.brief.text }] : []),
      ...(followHistories.get(stack.id) || []),
    ] : [];
    let result;
    try {
      result = await requestBrief({
        id,
        mode: question ? 'followup' : 'brief',
        lang: uiLanguage(),
        stackName: stack.name,
        sources,
        question,
        history: prior.slice(-6),
        byok,
        signal: controller.signal,
        onDelta: (delta, text) => {
          run.text = text;
          const livePanel = briefPanelEl(stack.id);
          const stream = livePanel?.querySelector('.brief-stream');
          if (stream) renderMarkdown(stream, shownBriefMarkdown(stack, run), sources, stack);
        },
      });
    } catch (err) {
      err.fromBriefRequest = true;
      throw err;
    }
    run.text = result.text;
    run.provider = result.provider;
    run.remaining = result.remaining;
    run.tier = result.tier;
    run.period = result.period;
    run.done = true;
    if (result.provider === 'cloud') {
      noteBriefQuota({
        remaining: result.remaining,
        tier: result.tier,
        period: result.period,
        limit: result.limit,
        packAvailable: result.packAvailable,
      }).catch(() => {});
    }
    if (question) {
      const history = followHistories.get(stack.id) || [];
      history.push({ role: 'user', content: question }, { role: 'assistant', content: result.text });
      followHistories.set(stack.id, history.slice(-6));
      run.draftQuestion = '';
    } else {
      followHistories.delete(stack.id);
      await mutateStacks((stored) => updateStack(stored, stack.id, {
        lastActiveAt: Date.now(),
        brief: { text: result.text, at: Date.now(), sources: sources.map(({ index, url, title, partial }) => ({ index, url, title, partial })) },
      }), { redraw: false });
    }
    hooks?.onRatingMoment?.();
  } catch (err) {
    run.done = true;
    if (err?.name !== 'AbortError') {
      run.error = err;
      if (err?.code === 'limit_reached') {
        noteBriefQuota({ remaining: Number.isFinite(err.remaining) ? err.remaining : 0, tier: err.tier, period: err.period, packAvailable: err.packAvailable }).catch(() => {});
      }
    }
  } finally {
    await releaseAccess();
    const livePanel = briefPanelEl(stack.id);
    if (livePanel) {
      const latestStack = stacks().find((item) => item.id === stack.id) || stack;
      renderBriefPanel(livePanel, latestStack);
    }
  }
}

function briefButtonClick(stack) {
  const id = stack.id;
  const opening = !expandedBriefs.has(id);
  if (opening) expandedBriefs.add(id);
  else expandedBriefs.delete(id);
  renderWorkspace();
  if (!opening || (stack.brief && stack.brief.text)) return;
  beginBriefFlow(stack);
}

function stackCard(stack, openMatch, query, pageLimit = STACK_PREVIEW_DEFAULT) {
  const archived = isArchivedStack(stack);
  const card = el('article', `stack-card${archived ? ' is-archived' : ''}`);
  card.dataset.stack = stack.id;
  const inner = el('div', 'stack-inner');
  const head = el('header', 'stack-head');
  const icons = el('div', 'stack-icons');
  for (const entry of stack.tabs.slice(0, 4)) icons.append(iconImg(entry.url, 31));
  if (stack.tabs.length > 4) icons.append(el('span', 'more-icon', `+${stack.tabs.length - 4}`));
  const titleWrap = el('div', 'stack-title-wrap');
  const title = button('stack-title', stack.name);
  title.type = 'button';
  title.title = t('renameHint');
  title.addEventListener('click', () => renameStack(stack, title));
  title.addEventListener('dblclick', () => renameStack(stack, title));
  const subtitle = el('div', 'stack-subtitle');
  subtitle.append(el('span', '', archived
    ? t('stackArchivedAt', relativeTime(stack.archivedAt))
    : t('stackPages', String(stack.tabs.length), relativeTime(lastActiveOf(stack)))));
  const status = openMatch.stackStatus.get(stack.id);
  const reclaimable = reclaimableStackTabs(stack, openTabs, currentTabId);
  const hasReclaimable = reclaimable.length > 0;
  const hasClosed = status ? status.openCount < status.totalCount : stack.tabs.length > 0;
  if (!archived && status?.openCount) subtitle.append(el('span', 'open-badge', t('stackOpenNow', String(status.openCount))));
  titleWrap.append(title, subtitle);
  const tools = el('div', 'stack-tools');
  if (archived) {
    const restore = button('stack-restore', t('restoreStack'));
    restore.type = 'button';
    restore.addEventListener('click', () => mutateStacks((stored) => restoreStack(stored, stack.id)));
    tools.append(restore);
  } else {
    const reopen = button('stack-reopen', '');
    reopen.type = 'button';
    reopen.append(svgIcon('i-open-in-new'));
    reopen.title = t('reopenRemaining');
    reopen.setAttribute('aria-label', reopen.title);
    reopen.hidden = !(hasReclaimable && hasClosed);
    reopen.addEventListener('click', () => withReopenTabGroups(stack, matches(), (freshMatch) => reopenStackTabs(stack, freshMatch)));
    const archive = button('stack-archive', '');
    archive.type = 'button';
    archive.append(svgIcon('i-check'));
    archive.title = t('archiveStack');
    archive.setAttribute('aria-label', archive.title);
    archive.addEventListener('click', async () => {
      await mutateStacks((stored) => archiveStack(stored, stack.id));
      showArchiveUndo(stack);
    });
    const pin = button('', '');
    pin.type = 'button';
    pin.append(svgIcon('i-pin'));
    pin.title = t(stack.pinned ? 'unpinStack' : 'pinStack');
    pin.setAttribute('aria-label', pin.title);
    pin.setAttribute('aria-pressed', String(stack.pinned));
    pin.addEventListener('click', () => mutateStacks((stored) => updateStack(stored, stack.id, { pinned: !stack.pinned, lastActiveAt: Date.now() })));
    const cluster = button('stack-ai-cluster', `✦ ${t('aiClusterStash')}`);
    cluster.type = 'button';
    const stashSig = tabsSignature(stack.tabs);
    cluster.hidden = !(stack.name === t('quickStash') && Array.isArray(stack.tabs) && stack.tabs.length >= 3 && !clusterProtected(stack) && stashSig !== lastAiClusteredStashSig);
    cluster.disabled = clusterRunning;
    cluster.addEventListener('click', () => beginStashCluster(stack));
    tools.append(cluster, reopen, archive, pin);
  }
  const del = button('', '');
  del.type = 'button';
  del.append(svgIcon('i-trash'));
  del.title = t('deleteStack');
  del.setAttribute('aria-label', del.title);
  del.addEventListener('click', () => mutateStacks((stored) => removeStack(stored, stack.id)));
  tools.append(del);
  head.append(icons, titleWrap, tools);
  inner.append(head);

  const cardMatches = !query || [stack.name, stack.note].join('\n').toLowerCase().includes(query);
  const entries = cardMatches ? stack.tabs : stack.tabs.filter((entry) => [entry.title, entry.url, hostOf(entry.url)].join('\n').toLowerCase().includes(query));
  const list = el('ul', 'stack-pages');
  const showAll = expandedPages.has(stack.id);
  const visible = showAll ? entries : entries.slice(0, pageLimit);
  for (const entry of visible) list.append(pageRow(stack, entry, openMatch));
  inner.append(list);
  if (entries.length > pageLimit) {
    const more = button('more-pages', showAll ? t('stackLess') : t('stackMore', String(entries.length - pageLimit)));
    more.type = 'button';
    more.addEventListener('click', () => {
      if (showAll) expandedPages.delete(stack.id);
      else expandedPages.add(stack.id);
      renderWorkspace();
    });
    inner.append(more);
  }

  const actions = el('div', 'stack-actions');
  const scene = button('scene-action', hasReclaimable ? t('sleepStack') : t('continueScene'));
  scene.type = 'button';
  scene.title = hasReclaimable ? t('sleepStackHint', `~${estimateSavedMb(reclaimable.length)}`) : '';
  scene.addEventListener('click', () => sceneWithTabGroups(stack, matches()));
  const brief = button('', `✦ ${t('briefAction')}`);
  brief.type = 'button';
  brief.setAttribute('aria-expanded', String(expandedBriefs.has(stack.id)));
  brief.addEventListener('click', () => briefButtonClick(stack));
  const notes = button('', t('notesAction'));
  notes.type = 'button';
  notes.setAttribute('aria-expanded', String(expandedNotes.has(stack.id)));
  notes.addEventListener('click', () => {
    if (expandedNotes.has(stack.id)) expandedNotes.delete(stack.id);
    else expandedNotes.add(stack.id);
    renderWorkspace();
  });
  actions.append(scene, brief, notes);
  inner.append(actions);

  if (expandedNotes.has(stack.id)) {
    const panel = el('div', 'stack-panel stack-note');
    wireNotePanel(panel, stack);
    inner.append(panel);
  }
  if (expandedBriefs.has(stack.id)) {
    const panel = el('div', 'stack-panel stack-brief');
    panel.dataset.briefPanel = stack.id;
    renderBriefPanel(panel, stack);
    inner.append(panel);
  }
  card.append(inner);

  if (query) card.dataset.filtered = String(!entries.length);
  return card;
}

function emptyWorkspace() {
  const box = el('div', 'workspace-empty');
  box.append(el('div', 'orb', '✦'));
  box.append(el('h2', '', t('workspaceGuideTitle')));
  box.append(el('p', '', t('workspaceGuideText')));
  const pill = el('div', 'workspace-empty-pill');
  pill.id = 'workspace-empty-pill';
  pill.hidden = true;
  box.append(pill);
  const actions = el('div', 'empty-actions');
  const primary = button('btn', t('workspaceGuideAction'));
  primary.type = 'button';
  primary.addEventListener('click', requestTabsAndOrganize);
  const preview = button('btn secondary', t('whatsNewOpen'));
  preview.type = 'button';
  preview.id = 'workspace-empty-preview';
  preview.addEventListener('click', () => hooks?.openShowcase?.());
  const classic = button('btn secondary', t('workspaceGuideClassic'));
  classic.type = 'button';
  classic.addEventListener('click', () => setView('classic'));
  actions.append(primary, preview, classic);
  box.append(actions);
  return box;
}

function allClearWorkspace() {
  const box = el('div', 'workspace-all-clear');
  box.append(el('span', 'all-clear-icon', '✓'));
  const copy = el('div', 'all-clear-copy');
  copy.append(el('strong', '', t('workspaceAllClearTitle')), el('span', '', t('workspaceAllClearText')));
  box.append(copy);
  return box;
}

function stackMatchesQuery(stack, query) {
  if (!query) return true;
  if ([stack.name, stack.note].join('\n').toLowerCase().includes(query)) return true;
  return (stack.tabs || []).some((entry) => [entry.title, entry.url, hostOf(entry.url)].join('\n').toLowerCase().includes(query));
}

function renderStacks() {
  hideCitePreview();
  const box = $('#workspace-stacks');
  const archiveBox = $('#workspace-archive');
  const moreBox = $('#workspace-more');
  if (!box) return;
  const query = ($('#search')?.value || '').trim().toLowerCase();
  const searching = Boolean(query);
  const openMatch = matches();
  const all = stacks();
  const active = all.filter((stack) => !isArchivedStack(stack))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || lastActiveOf(b) - lastActiveOf(a));
  const archived = all.filter((stack) => isArchivedStack(stack))
    .sort((a, b) => (b.archivedAt || 0) - (a.archivedAt || 0));

  if (!searching && active.length <= ACTIVE_VISIBLE_LIMIT) activeExpanded = false;
  const activePageLimit = (!searching && active.length > COMPACT_CARD_THRESHOLD) ? STACK_PREVIEW_COMPACT : STACK_PREVIEW_DEFAULT;
  const visibleActive = searching ? active : activeExpanded ? active : active.slice(0, ACTIVE_VISIBLE_LIMIT);

  if (active.length) {
    box.replaceChildren(...visibleActive.map((stack) => stackCard(stack, openMatch, query, activePageLimit)));
  } else if (archived.length && !searching) {
    box.replaceChildren(allClearWorkspace());
  } else if (!archived.length) {
    box.replaceChildren(emptyWorkspace());
  } else {
    box.replaceChildren();
  }

  if (moreBox) {
    if (searching || active.length <= ACTIVE_VISIBLE_LIMIT) {
      moreBox.hidden = true;
      moreBox.replaceChildren();
    } else {
      const toggle = button('workspace-more-btn');
      toggle.type = 'button';
      toggle.setAttribute('aria-expanded', String(activeExpanded));
      toggle.append(
        svgIcon('i-chevron-down'),
        document.createTextNode(activeExpanded ? t('stackLess') : t('workspaceShowMore', String(active.length - ACTIVE_VISIBLE_LIMIT))),
      );
      toggle.addEventListener('click', () => {
        activeExpanded = !activeExpanded;
        renderWorkspace();
      });
      moreBox.hidden = false;
      moreBox.replaceChildren(toggle);
    }
  }

  if (!archiveBox) return;
  if (!archived.length) {
    archiveBox.hidden = true;
    archiveBox.replaceChildren();
    return;
  }
  const matchingArchived = searching ? archived.filter((stack) => stackMatchesQuery(stack, query)) : archived;
  const openArchive = archiveExpanded || (searching && matchingArchived.length > 0);
  archiveBox.hidden = searching && matchingArchived.length === 0;
  const bar = el('div', 'archive-bar');
  const toggle = button('archive-toggle', '');
  toggle.type = 'button';
  toggle.setAttribute('aria-expanded', String(openArchive));
  toggle.append(svgIcon('i-chevron-down'), el('span', 'archive-label', t('archiveSummary', String(searching ? matchingArchived.length : archived.length))), el('span', 'archive-hint', t('archiveRetentionHint')));
  if (searching) {
    toggle.disabled = true;
  } else {
    toggle.addEventListener('click', () => {
      archiveExpanded = !archiveExpanded;
      renderStacks();
    });
  }
  bar.append(toggle);
  if (openArchive && !query) {
    const clear = button('archive-clear', t('archiveClearAll'));
    clear.type = 'button';
    clear.addEventListener('click', () => {
      if (!confirm(t('confirmArchiveClearAll'))) return;
      archiveExpanded = false;
      mutateStacks((stored) => clearArchivedStacks(stored));
    });
    bar.append(clear);
  }
  const nodes = [bar];
  if (openArchive) {
    const grid = el('div', 'workspace-stacks archive-grid');
    grid.replaceChildren(...matchingArchived.map((stack) => stackCard(stack, openMatch, query)));
    nodes.push(grid);
  }
  archiveBox.replaceChildren(...nodes);
}

function dockButton(entry, openMatch) {
  const btn = button('dock-item');
  btn.type = 'button';
  btn.dataset.url = entry.url;
  btn.title = entry.title || hostOf(entry.url);
  btn.setAttribute('aria-label', btn.title);
  btn.append(iconImg(entry.url, 25));
  if (openMatch.openByUrl.has(tabKey(entry.url))) btn.append(el('span', 'dock-dot'));
  btn.addEventListener('click', () => sourceOpen(entry));
  return btn;
}

function renderDock() {
  const dock = $('#workspace-dock');
  if (!dock) return;
  const personal = state().groups.find((group) => group.id === state().activeGroup && !group.team) || state().groups.find((group) => !group.team);
  const entries = personal ? dialsOf(personal).slice(0, 10) : [];
  const openMatch = matches();
  const children = entries.map((entry) => dockButton(entry, openMatch));
  if (children.length) children.push(el('span', 'dock-sep'));
  const add = button('dock-item');
  add.type = 'button';
  add.title = t('addSite');
  add.setAttribute('aria-label', add.title);
  add.append(el('span', 'dock-plus', '+'));
  add.addEventListener('click', () => hooks.openAddSite());
  const grid = button('dock-item');
  grid.type = 'button';
  grid.title = t('viewClassic');
  grid.setAttribute('aria-label', grid.title);
  grid.append(el('span', 'dock-plus', '⊞'));
  grid.addEventListener('click', () => setView('classic'));
  dock.replaceChildren(...children, add, grid);
}

function updateOpenIndicators() {
  const openMatch = matches();
  for (const card of document.querySelectorAll('.stack-card')) {
    const stack = stacks().find((item) => item.id === card.dataset.stack);
    if (!stack) continue;
    const status = openMatch.stackStatus.get(stack.id);
    const subtitle = card.querySelector('.stack-subtitle');
    subtitle?.querySelector('.open-badge')?.remove();
    if (!isArchivedStack(stack) && status?.openCount && subtitle) subtitle.append(el('span', 'open-badge', t('stackOpenNow', String(status.openCount))));
    for (const row of card.querySelectorAll('.stack-page')) {
      row.classList.toggle('is-open', Boolean(row.dataset.url && openMatch.openByUrl.has(tabKey(row.dataset.url))));
    }
    const reclaimable = reclaimableStackTabs(stack, openTabs, currentTabId);
    const hasReclaimable = reclaimable.length > 0;
    const hasClosed = status ? status.openCount < status.totalCount : stack.tabs.length > 0;
    const scene = card.querySelector('.scene-action');
    if (scene) {
      scene.textContent = hasReclaimable ? t('sleepStack') : t('continueScene');
      scene.title = hasReclaimable ? t('sleepStackHint', `~${estimateSavedMb(reclaimable.length)}`) : '';
    }
    const reopen = card.querySelector('.stack-reopen');
    if (reopen) reopen.hidden = !(hasReclaimable && hasClosed);
  }
  for (const item of document.querySelectorAll('#workspace-dock .dock-item[data-url]')) {
    const open = openMatch.openByUrl.has(tabKey(item.dataset.url));
    let dot = item.querySelector('.dock-dot');
    if (open && !dot) {
      dot = el('span', 'dock-dot');
      item.append(dot);
    } else if (!open) {
      dot?.remove();
    }
  }
  refreshLiveBar();
}

export function renderWorkspace() {
  if (!hooks) return;
  applyView();
  renderWorkspaceTools();
  renderStacks();
  renderDock();
  refreshLiveBar();
}

function presetOptions() {
  const labels = {
    openai: t('byokPreset_openai'),
    anthropic: t('byokPreset_anthropic'),
    gemini: t('byokPreset_gemini'),
    deepseek: t('byokPreset_deepseek'),
    openrouter: t('byokPreset_openrouter'),
    custom: t('byokPreset_custom'),
  };
  return Object.keys(BYOK_PRESETS).map((key) => new Option(labels[key], key));
}

const BYOK_PROTOCOLS = ['openai', 'openai_responses', 'anthropic', 'gemini'];
const protocolOptions = () => {
  const labels = {
    openai: t('byokProtocol_openai'),
    openai_responses: t('byokProtocol_openai_responses'),
    anthropic: t('byokProtocol_anthropic'),
    gemini: t('byokProtocol_gemini'),
  };
  return BYOK_PROTOCOLS.map((key) => new Option(labels[key], key));
};

async function fillByok() {
  const provider = $('#byok-provider');
  const protocol = $('#byok-protocol');
  if (!provider || !protocol) return;
  if (!provider.options.length) provider.replaceChildren(...presetOptions());
  if (!protocol.options.length) protocol.replaceChildren(...protocolOptions());
  const got = await chrome.storage.local.get('tabdialBriefByok').catch(() => ({}));
  const cfg = got.tabdialBriefByok || {};
  const configured = cfg.provider || cfg.preset;
  provider.value = configured && BYOK_PRESETS[configured] ? configured : 'openai';
  const preset = BYOK_PRESETS[provider.value];
  protocol.value = BYOK_PROTOCOLS.includes(cfg.protocol) ? cfg.protocol : preset?.protocol || 'openai';
  $('#byok-base').value = cfg.baseUrl || preset?.baseUrl || '';
  $('#byok-model').value = cfg.model || preset?.model || '';
  $('#byok-key').value = cfg.apiKey || '';
}

function wireByok() {
  const provider = $('#byok-provider');
  if (!provider) return;
  provider.addEventListener('change', () => {
    const preset = BYOK_PRESETS[provider.value];
    if (preset) {
      $('#byok-protocol').value = preset.protocol;
      $('#byok-base').value = preset.baseUrl;
      $('#byok-model').value = preset.model;
    }
  });
  $('#byok-save').addEventListener('click', async () => {
    const cfg = {
      provider: provider.value,
      protocol: $('#byok-protocol').value,
      baseUrl: $('#byok-base').value.trim(),
      model: $('#byok-model').value.trim(),
      apiKey: $('#byok-key').value.trim(),
    };
    const status = $('#byok-status');
    if (!validByokConfig(cfg)) {
      status.textContent = t('byokInvalid');
      return;
    }
    const originPattern = byokOriginPattern(cfg);
    const granted = originPattern ? requestByokOriginAccess(cfg) : Promise.resolve(true);
    const previous = byokCached;
    if (!(await granted)) {
      status.textContent = t('byokInvalid');
      return;
    }
    await chrome.storage.local.set({ tabdialBriefByok: cfg });
    byokCached = cfg;
    status.textContent = t('byokSaved');
    await releaseByokOrigin(previous, cfg);
  });
  $('#byok-clear').addEventListener('click', async () => {
    const previous = byokCached;
    await chrome.storage.local.remove('tabdialBriefByok');
    byokCached = null;
    $('#byok-key').value = '';
    $('#byok-status').textContent = t('byokCleared');
    await releaseByokOrigin(previous);
  });
  fillByok();
}

async function primeBriefCache() {
  const got = await chrome.storage.local.get(['tabdialBriefByok', 'tabdialBriefConsent', CLUSTER_CONSENT_KEY, AUTO_CLUSTER_KEY, 'paid', 'entitlement', 'classicLiveBarDismissed', 'tabdialTabGroupsAsked', 'whatsNewPending', 'whatsNewSeen']).catch(() => ({}));
  byokCached = validByokConfig(got.tabdialBriefByok) ? got.tabdialBriefByok : null;
  briefConsentCached = Boolean(got.tabdialBriefConsent);
  clusterConsentCached = Boolean(got[CLUSTER_CONSENT_KEY]);
  autoClusterCached = got[AUTO_CLUSTER_KEY] === true;
  paidCached = Boolean(got.paid);
  packAvailableCached = got.entitlement?.packAvailable === true;
  classicLiveBarDismissed = got.classicLiveBarDismissed === true;
  tabGroupsAskedCached = got.tabdialTabGroupsAsked === true;
  whatsNewPendingCached = typeof got.whatsNewPending === 'string' ? got.whatsNewPending : '';
  whatsNewSeenCached = typeof got.whatsNewSeen === 'string' ? got.whatsNewSeen : '';
  whatsNewBlocking = shouldShowWhatsNew(got);
  const all = await chrome.permissions.getAll?.().catch(() => ({}));
  askFirefoxCached = Boolean(all && 'data_collection' in all);
  clearDismissedClassicLiveBar();
}

export function preloadWorkspace() {
  if (!preloadPromise) {
    const work = Promise.all([loadStacks(), primeBriefCache()]);
    preloadPromise = work;
    work.catch(() => {
      if (preloadPromise === work) preloadPromise = null;
    });
  }
  return preloadPromise;
}

function restoreLimitedBriefRuns(entitlement) {
  const remaining = entitlement?.cloudAi?.remaining;
  if (!Number.isFinite(remaining) || remaining <= 0) return;
  for (const [id, run] of briefRuns) {
    if (run.error?.code !== 'limit_reached') continue;
    const needed = Number.isFinite(run.error.required) && run.error.required > 0 ? run.error.required : 10;
    if (remaining < needed) continue;
    run.error = null;
    run.remaining = remaining;
    run.tier = entitlement.tier;
    run.period = entitlement.cloudAi.period;
    const stack = stacks().find((item) => item.id === id);
    const panel = briefPanelEl(id);
    if (stack && panel) renderBriefPanel(panel, stack);
  }
}

function handleStorageChanges(changes, area) {
  if (area !== 'local') return;
  if (changes.tabdialBriefByok) byokCached = validByokConfig(changes.tabdialBriefByok.newValue) ? changes.tabdialBriefByok.newValue : null;
  if (changes.tabdialBriefConsent) briefConsentCached = Boolean(changes.tabdialBriefConsent.newValue);
  if (changes[CLUSTER_CONSENT_KEY]) clusterConsentCached = Boolean(changes[CLUSTER_CONSENT_KEY].newValue);
  if (changes[AUTO_CLUSTER_KEY]) {
    autoClusterCached = changes[AUTO_CLUSTER_KEY].newValue === true;
    renderWorkspaceTools();
  }
  if (changes.paid) paidCached = Boolean(changes.paid.newValue);
  if (changes.classicLiveBarDismissed) {
    classicLiveBarDismissed = changes.classicLiveBarDismissed.newValue === true;
    refreshLiveBar();
  }
  if (changes.tabdialTabGroupsAsked) tabGroupsAskedCached = changes.tabdialTabGroupsAsked.newValue === true;
  if (changes.whatsNewPending || changes.whatsNewSeen) {
    if (changes.whatsNewPending) whatsNewPendingCached = typeof changes.whatsNewPending.newValue === 'string' ? changes.whatsNewPending.newValue : '';
    if (changes.whatsNewSeen) whatsNewSeenCached = typeof changes.whatsNewSeen.newValue === 'string' ? changes.whatsNewSeen.newValue : '';
    whatsNewBlocking = shouldShowWhatsNew({ whatsNewPending: whatsNewPendingCached, whatsNewSeen: whatsNewSeenCached });
    refreshLiveBar();
  }
  if (changes.entitlement) {
    packAvailableCached = changes.entitlement.newValue?.packAvailable === true;
    restoreLimitedBriefRuns(changes.entitlement.newValue);
  }
  const change = changes[STACKS_KEY];
  if (!change || ownStacksRev(change.newValue?.rev)) return;
  loadStacks().then(() => {
    pruneRemovedStacks(cachedStacks());
    renderWorkspace();
  }).catch(() => {});
}

async function queryOpenTabsAndSweep() {
  if (await queryOpenTabs()) await runLifecycleSweep();
}

async function runLifecycleSweep() {
  if (lifecycleSwept) return;
  lifecycleSwept = true;
  const openStackIds = new Set();
  for (const [id, status] of matches().stackStatus) {
    if (status?.openCount > 0) openStackIds.add(id);
  }
  const preview = applyStackLifecycle(stacks(), { openStackIds });
  if (!preview.changed) return;
  await mutateStacks((stored) => applyStackLifecycle(stored, { openStackIds }).stacks);
}

async function takePopupIntent() {
  for (const area of [chrome.storage?.session, chrome.storage?.local]) {
    if (!area?.get) continue;
    const stored = await area.get(POPUP_INTENT_KEY).catch(() => null);
    const intent = stored?.[POPUP_INTENT_KEY];
    if (!intent) continue;
    await area.remove?.(POPUP_INTENT_KEY)?.catch?.(() => {});
    return intent;
  }
  return null;
}

async function consumePopupIntent() {
  try {
    const intent = await takePopupIntent();
    if (!intent || typeof intent !== 'object' || !(Date.now() - Number(intent.at) <= POPUP_INTENT_TTL_MS)) return;
    const action = intent.action;
    if (!['open', 'organize', 'organize_reclaim', 'brief'].includes(action)) return;
    setView('workspace');
    if (action === 'open') return;
    const hasTabs = await chrome.permissions?.contains?.({ permissions: ['tabs'] }).catch(() => false);
    if (!hasTabs) return;
    await organizeOpenTabs({ reclaim: action === 'organize_reclaim' });
    if (action !== 'brief') return;
    const stack = activeWorkspaceStacks()[0];
    if (stack?.tabs?.length) briefButtonClick(stack);
  } catch {}
}

export function initWorkspace(options) {
  hooks = options;
  clearDismissedClassicLiveBar();
  readCurrentTab();
  wireViewSwitch();
  wireUndo();
  wireByok();
  wireBriefConsent();
  chrome.storage.onChanged?.addListener?.(handleStorageChanges);
  chrome.tabs?.onCreated?.addListener?.(scheduleOpenRefresh);
  chrome.tabs?.onRemoved?.addListener?.(scheduleOpenRefresh);
  chrome.tabs?.onUpdated?.addListener?.((tabId, changeInfo) => {
    if (changeInfo && ['status', 'url', 'pinned', 'audible', 'discarded', 'groupId'].some((key) => key in changeInfo)) scheduleOpenRefresh();
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) queryOpenTabsAndSweep().catch(() => {}); });
  const stacksReady = stacksInitialized();
  const loading = preloadWorkspace();
  const initialOpenQuery = queryOpenTabs();
  loading.then(async () => {
    if (!stacksReady) hooks.renderOnly?.();
    if (await initialOpenQuery) await runLifecycleSweep();
  }).catch(() => {}).then(consumePopupIntent);
  return {
    render: renderWorkspace,
    refreshLiveBar,
    openWorkspace: () => setView('workspace'),
    countWindowTabs: async () => {
      const hasTabs = await chrome.permissions.contains({ permissions: ['tabs'] }).catch(() => false);
      const count = await countCurrentWindowReclaimable(hasTabs);
      return { count, mb: estimateSavedMb(count) };
    },
    organizeFromGesture: () => requestTabsAndOrganize(),
  };
}
