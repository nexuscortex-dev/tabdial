import { normalizeUrl, shortTitle, targetGroup, uid } from './store.js';
import { parseInvite, publishTeams } from './team.js';
import { parseCode } from './model/crypto.js';
import { syncNow, setSyncChannel, getSyncChannel } from './sync/mailbox.js';
import { joinSyncCode } from './sync/site.js';
import { backupWebDavNow, getWebDav } from './sync/webdav.js';
import { initRepo, getState, getEntities, getMeta, addDial, patchDial, addFolder, moveNodes, deleteNodes, setTeamDoc, handleRepoProxyMessage, ensureDailyBackup, pruneExpiredTombstonesNow, PULSE_KEY } from './repo.js';
import { canOverwriteThumb, classifyLegacyThumb } from './model/dial-visual.js';
import { runLocalBlobGc } from './db/blob-pool.js';
import { cleanupLegacyArchiveIfExpired, writeEmergencySnapshot } from './db/migrate.js';
import { dialsOf, holdLockFor, sameUrl, urlKey } from './merge.js';
import { backUpIfDue, scheduleDrive } from './drive.js';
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
import { AI_GROUP_SENT_KEY, aiSentKey, AUTO_TAB_GROUPS_KEY, MAX_AI_GROUP_WINDOWS, aiGroupWindowIds, applyTabGroupPlans, buildWindowUndoSnapshot, forgetPrivateTabGroupUndo, planAutoGroupForTab, planTabGroupsByWindow, planWindowAiTabGroups, prepareAiTabGroupInputs, readTabGroupUndo, restartTabGroupUndo, undoTabGroups } from './tab-groups.js';
import { CLUSTER_CONSENT_KEY, coversTabGroups, requestSmartCluster } from './cluster.js';
import { resolveByokConfig } from './brief.js';
import { noteBriefQuota, purchaseId } from './pay.js';

const [NEW_FOLDER, REMIND, SNAPSHOT_DELAY_MS, AUTO_GROUP_DELAY_MS, AUTO_GROUPED_SEEN_KEY, MAX_AUTO_GROUPED_SEEN, AI_REQUEST_MS, DAY_MS] = ['+', 'todo:', 4000, 450, 'tabdialAutoGroupedSeen', 300, 28_000, 864e5];
const BYOK_CORS_HOSTS = new Set(['api.openai.com', 'api.anthropic.com', 'generativelanguage.googleapis.com', 'openrouter.ai']);
const CLUSTER_CLOUD_DATA = { data_collection: ['browsingActivity', 'authenticationInfo'] };
const isFolder = (item) => Array.isArray(item?.dials) || Array.isArray(item?.children) || item?.kind === 'folder';
const kidsOf = (item) => item?.dials || item?.children || [];
const allDialsIn = (items) => (items || []).flatMap((it) => (isFolder(it) ? allDialsIn(kidsOf(it)) : [it]));
const ownNewTabUrlOf = () => (chrome.runtime?.getURL ? chrome.runtime.getURL('newtab.html') : '');
const allowFileAccess = () => detectFileSchemeAccess().then((r) => r?.allowed === true, () => false);
const seenArea = () => chrome.storage?.session ?? null;
const loadPulse = async () => (await chrome.storage.local.get(PULSE_KEY))[PULSE_KEY] || null;
const loadState = async () => { await initRepo(); return getState(); };
const flashBadge = (tabId, text) => {
  if (!Number.isInteger(tabId)) return;
  chrome.action?.setBadgeText?.({ tabId, text })?.catch?.(() => {});
  setTimeout(() => chrome.action?.setBadgeText?.({ tabId, text: '' })?.catch?.(() => {}), 1500);
};
// ---------- folders & adding tabs ----------
function locate(items, id, trail = []) {
  for (let i = 0; i < (items || []).length; i++) {
    const it = items[i];
    if (it.id === id) return { list: items, index: i, path: isFolder(it) ? [...trail, it] : trail };
    if (isFolder(it)) { const f = locate(kidsOf(it), id, [...trail, it]); if (f) return f; }
  }
  return null;
}
function pruneEmptyFolders(items, keep = new Set()) {
  for (let i = items.length; i--;) {
    if (!isFolder(items[i])) continue;
    pruneEmptyFolders(items[i].dials, keep);
    if (!items[i].dials.length && !keep.has(items[i])) items.splice(i, 1);
  }
}
function moveDialInTeamGroup(group, dial, folderId, newFolderName) {
  const at = locate(group.dials, dial.id);
  if (!at) return;
  let [list, keep] = [group.dials, new Set()];
  if (folderId === NEW_FOLDER) {
    const f = { id: uid(), name: String(newFolderName || '').trim() || t('folder'), dials: [] };
    group.dials.push(f); list = f.dials; keep = new Set([f]);
  } else if (folderId) {
    const p = locate(group.dials, folderId)?.path || [];
    keep = new Set(p); list = p.at(-1)?.dials || group.dials;
  }
  if (list !== at.list) { at.list.splice(at.index, 1); pruneEmptyFolders(group.dials, keep); list.push(dial); }
}
async function noteAddForRating(isNew) {
  try {
    const now = Date.now();
    const rec = recordActiveDay((await chrome.storage.local.get('activeDays')).activeDays, now);
    const patch = { ...(rec.changed && { activeDays: rec.activeDays }), ...(isNew && { ratingMomentPendingAt: now }) };
    if (Object.keys(patch).length) await chrome.storage.local.set(patch);
  } catch (err) { console.error('Rating note failed', err); }
}
async function addTabToTeam(state, group, tab, options, title, image) {
  const groups = structuredClone(state.groups.filter((g) => g.team === group.team));
  const target = groups.find((g) => g.id === group.id);
  let dial = dialsOf(target).find((d) => sameUrl(d.url, tab.url));
  const isNew = !dial;
  if (isNew) { dial = { id: uid(), url: normalizeUrl(tab.url), title, image }; target.dials.push(dial); }
  else {
    dial.title = title;
    const thumb = dial.thumb?.source === 'custom' || (dial.image?.startsWith('data:') && classifyLegacyThumb(dial.image, dial.shape) === 'custom') ? { source: 'custom' } : dial.thumb;
    if (image && canOverwriteThumb(thumb, { source: 'capture', forbidOverwriteCustom: true })) { dial.image = image; delete dial.pic; }
  }
  if (options.folderId !== undefined) moveDialInTeamGroup(target, dial, options.folderId, options.newFolderName);
  const { id: _id, ...info } = structuredClone(state.teams[group.team] || {});
  await setTeamDoc(group.team, { ...info, groups });
  await publishTeams(getState()).catch(() => {});
  return isNew;
}
async function addTabOne(tab, options) {
  if (typeof options === 'string') options = { groupId: options };
  options ||= {};
  if (!tab?.url || !/^https?:/.test(tab.url)) return;
  const image = options.capture !== false ? await captureTab(tab).catch(() => '') : '';
  const state = await loadState();
  const group = targetGroup(state, options.groupId ?? state.activeGroup);
  if (!group) return;
  const title = typeof options.title === 'string' ? options.title.trim() : shortTitle(tab.title);
  let isNew = false;
  if (group.team) isNew = await addTabToTeam(state, group, tab, options, title, image);
  else {
    const items = kidsOf(group);
    const known = allDialsIn(items).find((d) => sameUrl(d.url, tab.url));
    const hasFolder = options.folderId !== undefined;
    const oldLoc = known ? locate(items, known.id) : null;
    const oldParent = oldLoc?.path.at(-1)?.id || group.id;
    let targetParent = hasFolder ? group.id : oldParent;
    if (hasFolder && options.folderId === NEW_FOLDER) targetParent = (await addFolder({ parent: group.id, name: String(options.newFolderName || '').trim() || t('folder') })).id;
    else if (hasFolder && options.folderId) targetParent = locate(items, options.folderId)?.path.at(-1)?.id || group.id;
    const thumb = image ? { dataUrl: image, source: 'capture', fit: 'cover' } : null;
    if (!known) { isNew = true; await addDial({ parent: targetParent, url: normalizeUrl(tab.url) || tab.url, title, thumb }, { forbidOverwriteCustom: true }); }
    else {
      await patchDial(known.id, { title, ...(thumb && { thumb }) }, { forbidOverwriteCustom: true });
      if (hasFolder && targetParent !== oldParent) {
        await moveNodes([known.id], targetParent);
        const keepIds = new Set(locate(items, targetParent)?.path.map((f) => f.id) || []);
        const emptyIds = [];
        for (let i = (oldLoc?.path.length || 0) - 1; i >= 0; i--) {
          const fid = oldLoc.path[i].id;
          if (keepIds.has(fid) || kidsOf(oldLoc.path[i]).some((d) => d.id !== known.id && !emptyIds.includes(d.id))) break;
          emptyIds.push(fid);
        }
        if (emptyIds.length) await deleteNodes(emptyIds);
      }
    }
  }
  await noteAddForRating(isNew); flashBadge(tab.id, '✓');
}
let adding = Promise.resolve();
const addTab = (tab, options) => { const d = adding.then(() => addTabOne(tab, options)); adding = d.catch(() => {}); return d; };
// ---------- context menus ----------
const ctxCall = (method, ...args) => new Promise((resolve, reject) => {
  let done = false; const end = (fn, v) => { if (!done) { done = true; fn(v); } };
  try { chrome.contextMenus[method](...args, () => (chrome.runtime.lastError ? end(reject, new Error(chrome.runtime.lastError.message)) : end(resolve))); } catch (err) { end(reject, err); }
});
let ctxSetup = Promise.resolve();
const setupContextMenus = () => (ctxSetup = ctxSetup.then(async () => {
  if (!chrome.contextMenus) return;
  await ctxCall('removeAll');
  await ctxCall('create', { id: 'tabdial-add-page', title: t('ctxAddPage'), contexts: ['page'], documentUrlPatterns: ['http://*/*', 'https://*/*'] });
  await ctxCall('create', { id: 'tabdial-add-link', title: t('ctxAddLink'), contexts: ['link'], targetUrlPatterns: ['http://*/*', 'https://*/*'] });
  await ctxCall('create', { id: 'tabdial-feedback', title: t('feedbackIdeas').replaceAll('&', '&&'), contexts: ['action'] });
}).catch((err) => console.error('Context menu setup failed', err)));
const linkTitle = (url, sel) => {
  if (String(sel || '').trim()) return String(sel).trim();
  try { const u = new URL(url); return `${u.hostname}${u.pathname === '/' ? '' : u.pathname}`; } catch { return url.replace(/^https?:\/\//, ''); }
};
chrome.contextMenus?.onClicked.addListener(async (info, tab) => {
  try {
    if (info.menuItemId === 'tabdial-feedback') await chrome.tabs.create({ url: feedbackPageUrl(chrome.runtime.getManifest().version, 'menu') });
    if (info.menuItemId === 'tabdial-add-page') await addTab(tab);
    if (info.menuItemId === 'tabdial-add-link' && /^https?:/.test(info.linkUrl || '')) await addTab({ id: tab?.id, windowId: tab?.windowId, url: info.linkUrl, title: linkTitle(info.linkUrl, info.selectionText) }, { capture: false });
  } catch (err) { console.error('Context menu action failed', err); }
});
// ---------- lifecycle & conditional backup alarms ----------
chrome.runtime.onConnect.addListener(holdLockFor);
async function scheduleWebDavBackupAlarm() {
  if (!chrome.alarms?.create) return;
  await Promise.all(['sync-v2', 'maintenance-daily', 'webdav-daily'].map((n) => chrome.alarms.clear?.(n))).catch(() => {});
  const cfg = await getWebDav().catch(() => null);
  if (cfg && cfg.mode !== 'sync') await chrome.alarms.create('webdav', { delayInMinutes: 60, periodInMinutes: 60 }).catch(() => {});
  else await chrome.alarms.clear?.('webdav').catch(() => {});
}
async function runWebDavIfDue() { const cfg = await getWebDav(); if (cfg && cfg.mode !== 'sync' && Date.now() - (cfg.lastAt || 0) >= DAY_MS) { await initRepo(); await backupWebDavNow(); } }
async function runDailyMaintenance() {
  await initRepo(); await ensureDailyBackup();
  const [entities, meta] = await Promise.all([getEntities(), getMeta()]);
  await writeEmergencySnapshot(entities).catch(() => {});
  const pendingUploadCids = (Array.isArray(meta?.missingBlobs) ? meta.missingBlobs : []).filter((m) => m?.dir === 'up' && m.cid).map((m) => m.cid);
  await runLocalBlobGc({ pendingUploadCids }).catch(() => {});
  await pruneExpiredTombstonesNow().catch(() => {});
  await cleanupLegacyArchiveIfExpired().catch(() => {});
}
chrome.runtime.onInstalled.addListener(async ({ reason, previousVersion } = {}) => {
  try {
    if (reason === 'install') await chrome.storage.local.set({ whatsNewSeen: WHATS_NEW_ID, keepConfirmState: 'pending', firstDayBar: 'pending', [TASK_CARDS_SWITCH_KEY]: false });
    if (reason === 'update') {
      const [maj, min] = String(previousVersion).split('.').map(Number);
      try { if ((maj < 1 || (maj === 1 && min < 3)) && await chrome.extension?.isAllowedIncognitoAccess?.()) await clearSnapshots(); } catch (err) { console.error('Dropping the old snapshots failed', err); }
      const { whatsNewSeen, whatsNewPending, [TASK_CARDS_SWITCH_KEY]: cs } = await chrome.storage.local.get(['whatsNewSeen', 'whatsNewPending', TASK_CARDS_SWITCH_KEY]);
      if (cs === undefined) await chrome.storage.local.set({ [TASK_CARDS_SWITCH_KEY]: true });
      if (whatsNewSeen !== WHATS_NEW_ID && whatsNewPending !== WHATS_NEW_ID) await chrome.storage.local.set({ whatsNewPending: WHATS_NEW_ID });
    }
    if (!(await chrome.storage.local.get('installedAt')).installedAt) await chrome.storage.local.set({ installedAt: Date.now() });
    await chrome.runtime.setUninstallURL(`https://nexuscortex.dev/tabdial/bye/?v=${chrome.runtime.getManifest().version}`);
    await planReminders(); await planWidgetTimers();
  } catch (err) { console.error('Tabdial setup failed', err); }
  await setupContextMenus(); scheduleSnapshot(); scheduleWebDavBackupAlarm().catch(() => {});
  if (reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL ? chrome.runtime.getURL('newtab.html?installed=1') : 'newtab.html?installed=1' }).catch(() => {});
});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'drive') backUpIfDue().catch((err) => console.error('Drive backup failed', err));
  if (alarm.name === 'webdav') runWebDavIfDue().catch((err) => console.error('WebDAV backup failed', err));
  if (alarm.name.startsWith(REMIND)) remind(alarm.name).catch((err) => console.error('To-do reminder failed', err));
  if (alarm.name.startsWith(WIDGET_TIMER_PREFIX)) fireWidgetTimer(alarm.name).catch((err) => console.error('Widget timer notification failed', err));
});
chrome.runtime.onStartup.addListener(async () => {
  await setupContextMenus(); scheduleSnapshot(); scheduleDrive().catch(() => {}); scheduleWebDavBackupAlarm().catch(() => {});
  runDailyMaintenance().catch(() => {});
  planReminders().catch(() => {}); planWidgetTimers().catch(() => {});
});
// ---------- snapshots & tab grouping ----------
let [snapshotTimer, groupingQueue, groupingBusyDepth, autoGroupEnabled, autoGroupLoaded, autoSeenLoaded, autoGroupLoadPromise] = [null, Promise.resolve(), 0, false, false, false, null];
const [autoGroupTimers, autoGroupedSeen, pendingForgottenAutoSeen, meanwhile] = [new Map(), new Map(), new Set(), new Map()];
const snapshotNow = (reason) => captureCurrentSnapshot({ reason }).catch((err) => console.error('Snapshot failed', err));
const scheduleSnapshot = (reason = 'auto') => (reason !== 'auto' ? (clearTimeout(snapshotTimer), snapshotTimer = null, snapshotNow(reason)) : (snapshotTimer ??= setTimeout(() => { snapshotTimer = null; snapshotNow('auto'); }, SNAPSHOT_DELAY_MS)));
const withGroupingLock = (work) => { const r = groupingQueue.then(async () => { groupingBusyDepth++; try { return await work(); } finally { if (--groupingBusyDepth === 0) catchUpAfterGrouping().catch(() => {}); } }); groupingQueue = r.catch(() => {}); return r; };
async function catchUpAfterGrouping() {
  const seen = [...meanwhile]; meanwhile.clear();
  for (const [id, left] of seen) { const tab = await chrome.tabs.get(id).catch(() => null); if (tab && !(tab.groupId >= 0)) { if (left) rememberAutoGrouped(tab); else scheduleAutoGroupForTab(id, tab); } }
}
function persistAutoSeen() {
  if (!autoSeenLoaded) return ensureAutoGroupLoaded();
  while (autoGroupedSeen.size > MAX_AUTO_GROUPED_SEEN) autoGroupedSeen.delete(autoGroupedSeen.keys().next().value);
  seenArea()?.set?.({ [AUTO_GROUPED_SEEN_KEY]: Object.fromEntries([...autoGroupedSeen].map(([id, k]) => [String(id), k])) })?.catch?.(() => {});
}
function mergeStoredAutoSeen(stored) {
  const restored = new Map(Object.entries(stored && typeof stored === 'object' ? stored : {}).filter(([k, v]) => Number.isInteger(Number(k)) && Number(k) >= 0 && typeof v === 'string' && v).map(([k, v]) => [Number(k), v]));
  let changed = autoGroupedSeen.size > 0;
  for (const id of pendingForgottenAutoSeen) changed = restored.delete(id) || changed;
  pendingForgottenAutoSeen.clear();
  for (const [id, v] of autoGroupedSeen) { restored.delete(id); restored.set(id, v); }
  autoGroupedSeen.clear(); for (const [id, v] of restored) autoGroupedSeen.set(id, v);
  autoSeenLoaded = true; if (changed) persistAutoSeen();
}
const ensureAutoGroupLoaded = () => (autoGroupLoaded && autoSeenLoaded ? Promise.resolve(autoGroupEnabled) : (autoGroupLoadPromise ??= Promise.all([
  chrome.storage.local.get(AUTO_TAB_GROUPS_KEY).catch(() => ({})),
  autoSeenLoaded ? null : Promise.resolve(seenArea()?.get?.(AUTO_GROUPED_SEEN_KEY)).then((r) => r ?? {}, () => null),
]).then(([got, seenGot]) => {
  if (!autoGroupLoaded) autoGroupEnabled = got?.[AUTO_TAB_GROUPS_KEY] === true;
  autoGroupLoaded = true; if (!autoSeenLoaded && seenGot) mergeStoredAutoSeen(seenGot[AUTO_GROUPED_SEEN_KEY]);
  return autoGroupEnabled;
}).catch(() => false).finally(() => { autoGroupLoadPromise = null; })));
const clearAutoTimer = (id) => { if (autoGroupTimers.has(id)) { clearTimeout(autoGroupTimers.get(id)); autoGroupTimers.delete(id); } };
const rememberAutoGrouped = (tab) => { if (tab?.incognito !== true && Number.isInteger(tab?.id) && typeof tab?.url === 'string' && tab.url) { pendingForgottenAutoSeen.delete(tab.id); autoGroupedSeen.delete(tab.id); autoGroupedSeen.set(tab.id, urlKey(tab.url)); persistAutoSeen(); } };
const forgetAutoGrouped = (id) => { const k = autoGroupedSeen.delete(id); if (!autoSeenLoaded) pendingForgottenAutoSeen.add(id); if (k || !autoSeenLoaded) persistAutoSeen(); };
const rememberPlans = (plans, tabsById) => { for (const p of plans || []) for (const g of p?.groups || []) for (const id of g?.tabIds || []) rememberAutoGrouped(tabsById.get(id)); };
const queryGroupsMap = async (windowId) => (typeof chrome.tabGroups?.query !== 'function' ? {} : Object.fromEntries(((await chrome.tabGroups.query({ windowId }).catch(() => [])) || []).filter((g) => Number.isInteger(g?.id) && g.id >= 0).map((g) => [g.id, g])));
const byokOrigin = (cfg) => { const r = resolveByokConfig(cfg); if (!r) return ''; try { const u = new URL(r.baseUrl); return (BYOK_CORS_HOSTS.has(u.hostname) || u.hostname.includes(':')) ? '' : `${u.origin}/*`; } catch { return ''; } };
async function checkAiGroupConsent() {
  const got = await chrome.storage.local.get(['tabdialBriefByok', CLUSTER_CONSENT_KEY]).catch(() => ({}));
  if (!coversTabGroups(got?.[CLUSTER_CONSENT_KEY])) return { ok: false, code: 'needs_consent' };
  const byok = resolveByokConfig(got.tabdialBriefByok);
  if (byok) { const originPattern = byokOrigin(got.tabdialBriefByok); return (originPattern && await chrome.permissions?.contains?.({ origins: [originPattern] }).catch(() => false) !== true) ? { ok: false, code: 'needs_consent' } : { ok: true, byok }; }
  const all = await chrome.permissions?.getAll?.().catch(() => ({}));
  return (all && 'data_collection' in all && await chrome.permissions?.contains?.(CLUSTER_CLOUD_DATA).catch(() => false) !== true) ? { ok: false, code: 'needs_consent' } : { ok: true, byok: null };
}
const aiSentRecord = async () => (await seenArea()?.get?.(AI_GROUP_SENT_KEY).catch(() => ({})))?.[AI_GROUP_SENT_KEY] || {};
async function rememberAiSent(windowId, asked, plan) {
  const [grouped, record] = [new Set(plan.groups.flatMap((g) => g.tabIds)), await aiSentRecord()];
  const left = new Set(record[windowId]);
  for (const it of asked) it.tabIds.some((id) => grouped.has(id)) ? left.delete(aiSentKey(it.url)) : left.add(aiSentKey(it.url));
  record[windowId] = [...left]; await seenArea()?.set?.({ [AI_GROUP_SENT_KEY]: record }).catch(() => {});
}
async function handleGroupOpenTabs(options = {}) {
  const [mode, allWindows, windowId] = [options?.mode === 'ai' ? 'ai' : 'local', options?.allWindows === true, Number.isInteger(options?.windowId) ? options.windowId : null];
  if (!(await hasTabGroups())) return { ok: false, code: 'missing_permission' };
  const [ownNewTabUrl, allowFile] = [ownNewTabUrlOf(), await allowFileAccess()];
  let targetTabs = allWindows ? await chrome.tabs.query({}) : (windowId !== null ? await chrome.tabs.query({ windowId }) : await chrome.tabs.query({ currentWindow: true }));
  if (mode === 'ai' || allWindows) targetTabs = normalTabs(targetTabs);
  const buckets = new Map();
  for (const tab of targetTabs || []) if (Number.isInteger(tab?.windowId) && tab.windowId >= 0) (buckets.get(tab.windowId) || buckets.set(tab.windowId, []).get(tab.windowId)).push(tab);
  if (!buckets.size) return { ok: true, changed: false, groupCount: 0, tabCount: 0 };
  const [existingGroupsByWindow, snapshotBefore, tabsById, fullWinTabsByWindow] = [{}, [], new Map(), new Map()];
  for (const [winId, tabsInWin] of buckets) {
    const [fullWinTabs, existingGroups] = [allWindows ? tabsInWin : await chrome.tabs.query({ windowId: winId }), await queryGroupsMap(winId)];
    existingGroupsByWindow[winId] = existingGroups; fullWinTabsByWindow.set(winId, fullWinTabs);
    snapshotBefore.push(buildWindowUndoSnapshot(fullWinTabs, existingGroups));
    for (const tab of fullWinTabs || []) if (Number.isInteger(tab?.id)) tabsById.set(tab.id, tab);
  }
  if (mode === 'local') {
    const planned = planTabGroupsByWindow(targetTabs, { existingGroupsByWindow, ownNewTabUrl, allowFile, categoryLabel: (k) => t(k), localFileLabel: t('localFileLabel') });
    const res = await applyTabGroupPlans(planned.plans, { snapshotBefore });
    if (res.changed) rememberPlans(planned.plans, tabsById);
    return res;
  }
  const consent = await checkAiGroupConsent();
  if (!consent.ok) return { ok: false, code: consent.code };
  const [byok, sent] = [consent.byok, await aiSentRecord()];
  const id = byok ? undefined : await purchaseId().catch(() => undefined);
  const wanted = aiGroupWindowIds([...fullWinTabsByWindow.values()].flat(), { existingGroups: Object.assign({}, ...Object.values(existingGroupsByWindow)), currentWindowId: windowId, ownNewTabUrl, sent });
  const sending = wanted.slice(0, MAX_AI_GROUP_WINDOWS);
  const left = wanted.length > sending.length ? { leftWindows: wanted.length - sending.length, ownKey: Boolean(byok) } : {};
  const [run, done] = [`${Date.now()}-${Math.random()}`, { changed: false, groupCount: 0, tabCount: 0 }];
  let failure = null;
  for (const winId of sending) {
    const winTabs = fullWinTabsByWindow.get(winId);
    const prepared = prepareAiTabGroupInputs(winTabs, { existingGroups: existingGroupsByWindow[winId] || {}, ownNewTabUrl, answered: sent[winId] });
    try {
      const result = await requestSmartCluster({ tabs: prepared.uniqueTabs, existingCards: prepared.existingCards, lang: uiLanguage(), byok, purchaseId: id, signal: AbortSignal.timeout(AI_REQUEST_MS) });
      if (result?.provider === 'cloud') noteBriefQuota({ remaining: result.remaining, tier: result.tier, period: result.period, limit: result.limit, packAvailable: result.packAvailable }).catch(() => {});
      const plan = planWindowAiTabGroups(winTabs, result?.groups || [], { existingGroups: existingGroupsByWindow[winId] || {}, ownNewTabUrl, answered: sent[winId] });
      const res = await applyTabGroupPlans([plan], { snapshotBefore, run });
      await rememberAiSent(winId, prepared.uniqueTabs, plan);
      if (res.changed) { rememberPlans([plan], tabsById); Object.assign(done, { changed: true, groupCount: done.groupCount + res.groupCount, tabCount: done.tabCount + res.tabCount }); }
      if (!res.ok) { failure = { code: res.code, leftWindows: wanted.length - sending.indexOf(winId) }; break; }
    } catch (err) {
      if (err?.code === 'limit_reached') noteBriefQuota({ remaining: Number.isFinite(err.remaining) ? err.remaining : 0, tier: err.tier, period: err.period, packAvailable: err.packAvailable }).catch(() => {});
      const busy = err?.status === 429 && !['free_pool_exhausted', 'insufficient_quota'].includes(err.code);
      failure = { code: busy ? 'rate_limited' : typeof err?.code === 'string' ? err.code : 'ai_failed', leftWindows: wanted.length - sending.indexOf(winId), message: err?.message || '', remaining: err?.remaining, tier: err?.tier, period: err?.period, packAvailable: err?.packAvailable };
      break;
    }
  }
  if (done.changed) Object.assign(done, await restartTabGroupUndo({ run }));
  return failure ? { ok: false, ...failure, ...done, ...(done.changed && { partialApplied: true }) } : { ok: true, ...done, ...left };
}
async function handleUndoTabGroups({ incognito } = {}) {
  const [record, res] = [await readTabGroupUndo({ incognito }), await undoTabGroups({ incognito })];
  if (res?.restored) for (const win of record?.windows || []) if (Number.isInteger(win?.windowId)) for (const tab of await chrome.tabs.query({ windowId: win.windowId }).catch(() => [])) rememberAutoGrouped(tab);
  return res;
}
async function autoGroupTabNow(tabId) {
  autoGroupTimers.delete(tabId);
  if (!(await ensureAutoGroupLoaded()) || !autoSeenLoaded || !(await hasTabGroups())) return;
  const fresh = await chrome.tabs.get(tabId).catch(() => null);
  if (!fresh || fresh.incognito === true || fresh.pinned === true || fresh.groupId >= 0 || fresh.status !== 'complete' || !fresh.url || autoGroupedSeen.get(tabId) === urlKey(fresh.url)) return;
  const [winTabs, existingGroups, allowFile] = [await chrome.tabs.query({ windowId: fresh.windowId }).catch(() => []), await queryGroupsMap(fresh.windowId), await allowFileAccess()];
  const excludedTabIds = new Set((winTabs || []).filter((x) => x?.url && autoGroupedSeen.get(x.id) === urlKey(x.url)).map((x) => x.id));
  const plan = planAutoGroupForTab(fresh, winTabs, { existingGroups, excludedTabIds, ownNewTabUrl: ownNewTabUrlOf(), allowFile, categoryLabel: (k) => t(k) });
  if (!plan) return;
  if (plan.action === 'join') { await chrome.tabs.group({ groupId: plan.groupId, tabIds: plan.tabIds }); if (fresh.active === true) await chrome.tabGroups.update(plan.groupId, { collapsed: false }).catch(() => {}); }
  else if (plan.action === 'create' && plan.tabIds.length >= 2) { const gid = await chrome.tabs.group({ tabIds: plan.tabIds, createProperties: { windowId: plan.windowId } }); if (Number.isInteger(gid) && gid >= 0) await chrome.tabGroups.update(gid, { title: plan.name, color: plan.color, collapsed: false }).catch(() => {}); }
  for (const id of plan.tabIds) rememberAutoGrouped(id === fresh.id ? fresh : (winTabs || []).find((x) => x.id === id));
}
const scheduleAutoGroupForTab = (tabId, tab) => {
  if (!Number.isInteger(tabId) || tabId < 0) return;
  if (groupingBusyDepth > 0) { meanwhile.set(tabId, meanwhile.get(tabId) || false); return; }
  clearAutoTimer(tabId);
  if (tab?.pinned !== true && !(tab?.groupId >= 0)) autoGroupTimers.set(tabId, setTimeout(() => { autoGroupTimers.delete(tabId); withGroupingLock(() => autoGroupTabNow(tabId)).catch(() => {}); }, AUTO_GROUP_DELAY_MS));
};
for (const name of ['onCreated', 'onRemoved', 'onMoved', 'onAttached', 'onDetached']) chrome.tabs?.[name]?.addListener(() => scheduleSnapshot());
chrome.tabs?.onRemoved?.addListener((id) => { clearAutoTimer(id); forgetAutoGrouped(id); });
chrome.tabs?.onUpdated?.addListener((id, change, tab) => {
  if ('url' in change || 'title' in change || 'groupId' in change) scheduleSnapshot();
  if (groupingBusyDepth === 0 && change.groupId === -1 && typeof tab?.url === 'string' && tab.url) { clearAutoTimer(id); rememberAutoGrouped({ ...tab, id }); return; }
  const loaded = 'status' in change || 'title' in change || 'url' in change;
  if (groupingBusyDepth > 0) { if (loaded || change.groupId === -1) meanwhile.set(id, meanwhile.get(id) || change.groupId === -1); return; }
  if (!loaded) return;
  if (tab?.pinned === true || tab?.groupId >= 0) { clearAutoTimer(id); return; }
  if (autoGroupLoaded && autoSeenLoaded) { if (autoGroupEnabled) scheduleAutoGroupForTab(id, tab); }
  else ensureAutoGroupLoaded().then((on) => { if (on) scheduleAutoGroupForTab(id, tab); }).catch(() => {});
});
chrome.windows?.onRemoved?.addListener((windowId) => { forgetPrivateTabGroupUndo(windowId); scheduleSnapshot('window-closed'); });
// ---------- reminders, widget timers & repo:pulse ----------
const storedTodos = async () => (await loadPulse())?.todos ?? (await loadState()).todos ?? [];
const storedWidgets = async () => (await loadPulse())?.widgets ?? (await loadState()).settings?.widgets ?? [];
const syncAlarms = async (prefix, want) => {
  const have = (await chrome.alarms.getAll()).filter((a) => a.name.startsWith(prefix)).map((a) => a.name);
  await Promise.all([...have.filter((n) => !want.has(n)).map((n) => chrome.alarms.clear(n)), ...[...want].filter(([n]) => !have.includes(n)).map(([n, when]) => chrome.alarms.create(n, { when }))]);
};
const planReminders = async (todos) => syncAlarms(REMIND, new Map(pending(todos ?? await storedTodos()).filter((x) => remindAt(x.due) > Date.now()).map((x) => [`${REMIND}${x.id}|${x.due}`, remindAt(x.due)])));
const remind = async (name) => {
  const [id, due] = name.slice(REMIND.length).split('|'); const todo = (await storedTodos()).find((x) => x.id === id);
  if (todo && !todo.done && todo.due === due && chrome.notifications) await chrome.notifications.create(name, { type: 'basic', iconUrl: chrome.runtime.getURL('icons/128.png'), title: t('todos'), message: todo.text });
};
const planWidgetTimers = async (map, widgets) => syncAlarms(WIDGET_TIMER_PREFIX, timerAlarmsFromMap(map ?? (await chrome.storage.local.get(WIDGET_TIMERS_KEY))[WIDGET_TIMERS_KEY], Date.now(), new Set((widgets ?? await storedWidgets()).map((w) => w?.id))));
const fireWidgetTimer = async (name) => {
  const [id, endAt] = name.slice(WIDGET_TIMER_PREFIX.length).split('|'); const [got, widgets] = [await chrome.storage.local.get(WIDGET_TIMERS_KEY), await storedWidgets()];
  if (widgets?.some((w) => w?.id === id) && got[WIDGET_TIMERS_KEY]?.[id]?.endAt === Number(endAt) && chrome.notifications) await chrome.notifications.create(name, { type: 'basic', iconUrl: chrome.runtime.getURL('icons/128.png'), title: t('widgetTimer'), message: t('widgetTimerDone') });
};
const handlePulse = (pulse) => {
  if (!pulse) return;
  planReminders(pulse.todos || []).catch(() => {});
  chrome.storage.local.get(WIDGET_TIMERS_KEY).then((got) => {
    const { next, changed } = pruneOrphanTimers(got[WIDGET_TIMERS_KEY], pulse.widgets || []);
    if (changed) chrome.storage.local.set({ [WIDGET_TIMERS_KEY]: next }).catch(() => {});
    else planWidgetTimers(got[WIDGET_TIMERS_KEY], pulse.widgets || []).catch(() => {});
  }).catch(() => {});
};
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes[PULSE_KEY]?.newValue) handlePulse(changes[PULSE_KEY].newValue);
  if (WIDGET_TIMERS_KEY in changes) planWidgetTimers(changes[WIDGET_TIMERS_KEY].newValue).catch(() => {});
  if (AUTO_TAB_GROUPS_KEY in changes) { autoGroupEnabled = changes[AUTO_TAB_GROUPS_KEY].newValue === true; autoGroupLoaded = true; if (!autoGroupEnabled) { for (const timer of autoGroupTimers.values()) clearTimeout(timer); autoGroupTimers.clear(); } }
});
chrome.notifications?.onClicked.addListener((name) => { if (name.startsWith(REMIND) || name.startsWith(WIDGET_TIMER_PREFIX)) { chrome.notifications.clear(name); chrome.tabs.create({}); } });
loadPulse().then((pulse) => { if (pulse) handlePulse(pulse); }).catch(() => {});
// ---------- omnibox `z` & messages ----------
const xml = (s) => (location.protocol === 'moz-extension:' ? s : s.replace(/[&<>"']/g, (c) => `&${{ '&': 'amp', '<': 'lt', '>': 'gt', '"': 'quot', "'": 'apos' }[c]};`));
const describe = ({ url, title, open: isOpen, stackName }) => (location.protocol === 'moz-extension:' ? [title, url, stackName && `[${stackName}]`].filter(Boolean).join(' – ') : `${isOpen ? '● ' : ''}${title ? `${xml(title)} <dim>–</dim> ` : ''}<url>${xml(url)}</url>${stackName ? ` <dim>[${xml(stackName)}]</dim>` : ''}`);
let [session, typed] = [null, ''];
const asDialTree = (items) => (items || []).map((it) => (isFolder(it) ? { ...it, dials: asDialTree(kidsOf(it)) } : it));
const jumpData = () => (session ??= loadState().then((st) => jumpList({ ...st, groups: st.groups.map((g) => (g.dials ? g : { ...g, dials: asDialTree(kidsOf(g)) })) })));
chrome.omnibox.onInputStarted.addListener(() => { session = null; chrome.omnibox.setDefaultSuggestion({ description: xml(t('jumpType')) }); });
chrome.omnibox.onInputChanged.addListener(async (text, suggest) => {
  if (text === t('jumpHistory')) return;
  typed = text; const { allowed, list } = await jumpData(); const [top, ...more] = matching(list, text);
  const offer = !allowed && !(await chrome.storage.local.get('historyDeclined')).historyDeclined; const ff = location.protocol === 'moz-extension:';
  if (!ff) chrome.omnibox.setDefaultSuggestion({ description: top ? describe(top) : xml(t(text.trim() ? 'jumpSearch' : 'jumpType', text)) });
  const rows = (ff && top ? [top, ...more] : more).slice(0, offer ? 6 : 7).map((c) => ({ content: c.url, description: describe(c) }));
  if (offer) rows.push({ content: t('jumpHistory'), description: xml(t('jumpHistory')) });
  suggest(rows);
});
chrome.omnibox.onInputEntered.addListener(async (text, disposition) => {
  await chrome.storage.local.set({ jumpHintDone: true });
  if (text === t('jumpHistory')) await open(`${chrome.runtime.getURL('newtab.html')}?jump=${encodeURIComponent(typed)}`, disposition);
  else await jump((await jumpData()).list, text, disposition);
});
chrome.runtime.onMessageExternal?.addListener((message, sender, respond) => {
  if (sender.origin !== 'https://nexuscortex.dev' || !sender.tab) return;
  const join = message?.join; const code = !parseInvite(join) ? parseCode(join) : null;
  if (!parseInvite(join) && !code) return;
  if (code && message?.apply === true) {
    initRepo().then(() => joinSyncCode(code)).then(async (res) => { if (res?.ok) await setSyncChannel('sync_code').catch(() => {}); respond(res); }, (err) => respond({ ok: false, error: err?.message || String(err) }));
    return true;
  }
  chrome.tabs.update(sender.tab.id, { url: `${chrome.runtime.getURL('newtab.html')}#join=${encodeURIComponent(join)}` }); respond({ ok: true });
});
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.type === 'repo:proxy' && sender?.id === chrome.runtime.id) { initRepo().then(() => handleRepoProxyMessage(message)).then(respond, (err) => respond({ ok: false, error: err?.message || String(err) })); return true; }
  if (message?.addTab) { const { addTab: tab, ...options } = message; addTab(tab, options).catch((err) => { console.error('Adding the page failed', err); chrome.action.setBadgeText({ tabId: tab.id, text: '!' }).catch(() => {}); }).then(respond); return true; }
});
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (sender?.id !== chrome.runtime.id) return;
  const incognito = typeof message?.incognito === 'boolean' ? message.incognito : (typeof sender?.tab?.incognito === 'boolean' ? sender.tab.incognito : undefined);
  if (message?.groupOpenTabs && typeof message.groupOpenTabs === 'object') { withGroupingLock(() => handleGroupOpenTabs(message.groupOpenTabs)).then(respond, (err) => respond({ ok: false, code: err?.code || 'failed', message: err?.message || '' })); return true; }
  if (message?.undoTabGroups === true) { withGroupingLock(() => handleUndoTabGroups({ incognito })).then(respond, () => respond({ ok: false, restored: false })); return true; }
  if (message?.readTabGroupUndo === true) { readTabGroupUndo({ incognito }).then((undo) => respond({ undo }), () => respond({ undo: null })); return true; }
});
for (const [key, fn, fallback] of [['fetchPageText', fetchPageText, { ok: false, reason: 'network' }], ['siteMeta', siteMeta, { title: '', icon: '' }], ['siteIcon', (u) => siteIcon(u).then((icon) => ({ icon })), { icon: '' }], ['checkLink', checkLink, { ok: false, status: 0, reason: 'network' }]]) {
  chrome.runtime.onMessage.addListener((message, sender, respond) => { if (typeof message?.[key] !== 'string' || sender?.id !== chrome.runtime.id) return; fn(message[key]).then(respond, () => respond(fallback)); return true; });
}
if (!chrome.runtime.getManifest().update_url) globalThis.addTab = addTab;
chrome.permissions?.onAdded?.addListener(async (added) => {
  if (!added?.permissions?.includes('tabs') && !added?.permissions?.includes('tabGroups')) return;
  const mark = await takeOrganizeAfterGrant(); if (!mark) return;
  const badge = async (text) => { const [active] = await chrome.tabs.query(Number.isInteger(mark.windowId) ? { windowId: mark.windowId, active: true } : { active: true, currentWindow: true }).catch(() => []); flashBadge(active?.id, text); };
  if (['group_tabs', 'ai_group_tabs', 'enable_auto_tab_groups'].includes(mark.action) && !(await hasTabGroups())) return;
  if (mark.action === 'group_tabs' || mark.action === 'ai_group_tabs') {
    const res = await withGroupingLock(() => handleGroupOpenTabs({ windowId: mark.windowId, allWindows: mark.allWindows === true, mode: mark.action === 'ai_group_tabs' ? 'ai' : 'local' })).catch(() => null);
    if (mark.action === 'ai_group_tabs' && res?.code === 'needs_consent' && !res.partialApplied) launchWorkspaceIntent('ai_group_tabs', { windowId: mark.windowId, allWindows: mark.allWindows === true }).catch(() => {});
    else if (res?.changed) await badge('✓'); else if (!res?.ok) await badge('!');
    return;
  }
  if (mark.action === 'enable_auto_tab_groups') { await chrome.storage.local.set({ [AUTO_TAB_GROUPS_KEY]: true }).catch(() => {}); return; }
  if (added?.permissions?.includes('tabs')) launchWorkspaceIntent(mark.action || 'organize', { windowId: mark.windowId, allWindows: mark.allWindows === true }).catch(() => {});
});
