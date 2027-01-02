import { uid, normalizeUrl, targetGroup, listBackups, restoreBackup, readMostVisited, shortTitle, tidyTitle, BEFORE_RESTORE, COPIES, FULL_COPIES } from './store.js';
import { initRepo, getState, getMeta, reloadFromDb, getBlob, getBlobDataUrl, onRepoChange, addGroup, renameGroup, deleteGroup as repoDeleteGroup, reorderGroups, addFolder, renameFolder, deleteNodes, addDial as repoAddDial, patchDial, batchPatchDialMedia, moveNodes, patchSettings, setSettingItem, removeSettingItem, upsertNote, deleteNote, upsertTodo, deleteTodo, setTeamDoc, deleteTeamDoc, applyBatch, setActiveGroup, undo as repoUndo, patchMeta, PULSE_KEY } from './repo.js';
import { createBlobUrlPool } from './db/blob-pool.js';
import { classifyLegacyThumb, resolveDialVisual } from './model/dial-visual.js';
import { parseCode, codeLink } from './model/crypto.js';
import { rankBetween, rebalanceRanks } from './model/crdt.js';
import { getSyncChannel, setSyncChannel, stopSyncCodeChannel, syncNow, SYNC_DATA, siteAllowed } from './sync/mailbox.js';
import { checkSyncCodeHint, joinSyncCode, startSyncCode, stopSyncCode } from './sync/site.js';
import { MAX_TOTAL_BYTES } from './sync/browser.js';
import { MAX_DATA } from './team-media.js';
import { parseImport, exportFullState, shrinkImportedImages, historyOn, permissionNote, infinityNotes, infinityTodos } from './import.js';
import { countDials, dialsOf, itemsIn, sameUrl, hostOf, ownGroups, urlKey } from './merge.js';
import { newNote, edit, clean, shown as readyNotes, orderedNotes, togglePin, noteToMarkdown } from './notes.js';
import { newTodo, pending, finished, posBefore, posBeforeIn, sectionOf, byDue, dayOf, SECTIONS, MAX_TEXT, REPEATS, nextDue } from './todos.js';
import { readOnly, refreshTeams, publishTeams, fetchTeamPictures, sendTeamPictures, createTeam, peekTeam, joinTeam, leaveTeam, deleteTeam, listMembers, removeMember, replaceLink, setAdmin, listCopies, restoreCopy } from './team.js';
import { isPaid, recheckPaid, hasAskedToPay, openPaymentPage, getEntitlementCached, unlockWithKey, refreshEntitlement, hasAnyPurchase } from './pay.js';
import { suggestMoves, loose, sortableDials, allSortableDials, topFolders, folderOf as folderPathOf } from './sort.js';
import { planRemove, planMoveTo, planPutInFolder, planTakeOutOfFolder, planApplySort, planPlaceBefore, planPutInto, hasAddress } from './select.js';
import { jumpList, jump, matching, bestDialMatch, searchBoxList, unifiedSearch, open as openUrl, searchWeb } from './jump.js';
import { DEFAULT_ENGINE, MAX_CUSTOM_ENGINES, buildSearchUrl, engineBadge, enginesFor, matchEnginePrefix, nextEngine, normalizeCustomEngine, resolveEngine } from './search.js';
import {
  SUGGEST_DATA, SUGGEST_DEBOUNCE_MS, SUGGEST_ENGINES, MAX_SUGGEST_OFFER_SHOWN, isSuggestSupported, suggestOrigin, allSuggestOrigins, isSuggestOrigin,
  normalizeSuggestState, isSuggestAllowed, withSuggestAllowed, withoutSuggestAllowed, withSuggestRefused,
  shouldAskOnEnginePick, shouldMendSuggest, shouldHandleSuggestGesture, shouldHandleWebDavGesture, canShowAutoOffer,
  offerEngines, shouldFetchSuggestions, createSuggestCache, fetchSuggestions, highlightMatchParts,
} from './suggest.js';
import { getDrive, connectDrive, backUpToDrive, readDriveBackup, disconnectDrive, signInNeeded, identity } from './drive.js';
import { parseWebDavUrl, getWebDav, testWebDav, connectWebDav, backupWebDavNow, readWebDavBackup, disconnectWebDav, getWebDavMode, setWebDavMode, listWebDavBackups, webDavAccessBack, webDavAccessMissing } from './sync/webdav.js';
import { t, plural, uiLanguage, direction } from './i18n.js';
import { findPlaces, WEATHER_DATA, weatherAllowed, keptForecast, refreshForecast, nowAndNext, unitOf, degrees, iconOf as weatherIcon } from './weather.js';
import { keptPhoto, refreshPhoto } from './daily.js';
import { LIVE, liveId, isMoving, posterOf, keptVideo, liveVideo, keepUpload, restoreVideo, keepLivePoster, tidyVideos } from './live.js';
import { PHOTOS, SETTINGS_PHOTOS, photoId, isRemotePhoto, photoThumbOf, photoToneOf, photoMessageKey, builtinPhoto } from './photos.js';
import { initGallery, gallerySelectionInfo } from './gallery.js';
import { missingThumbs, captureBatch, HOSTS } from './thumbs.js';
import { sharpen, rasterIcon } from './hires.js';
import { iconStore, hostHue, hostTint, classifyImage, peekImageShape, probeImage, ensureSvgSize, imageFit, withImageFit, IMAGE_FIT_RESERVE } from './siteicons.js';
import {
  rowFit,
  screenFit,
  clampTodoShare,
  scrollFadeState,
  wheelHorizontalDelta,
  dragEdgeScrollStep,
  isSearchFocusKey,
  isShortcutsHelpKey,
  groupShortcutIndex,
  groupShortcutStep,
  editorFormatCommand,
} from './layout.js';
import { brandFor, saturated } from './brandicons.js';
import { DEFAULT_CARD_OPACITY, activePreset, presetById, isMeshBackground, meshBackground, sanitizeCustomCss, effectiveLook, lookOf } from './look.js';
import { findDuplicates, findMessyTitles, planTitleRenames, checkLinks } from './cleanup.js';
import { MAX_WORKSPACES, visibleGroups, scheduledWorkspace, pruneWorkspaces } from './workspaces.js';
import { captureSession, addSession, removeSession as removeSavedSession } from './sessions.js';
import { CUSTOM_ICON_COLORS, sanitizeIconText, buildCustomIconDataUrl } from './custom-icon.js';
import { bookmarkFolderToGroup, listImportableBookmarkFolders, validBookmarkUrl } from './bookmarks-import.js';
import { pickSites } from './picksites.js';
import { catalog, starterSites } from './sitepack.js';
import { packLanguage, packEntry, iconSourceFor } from './dialicon.js';
import { WHATS_NEW_ID, WHATS_NEW_BEATS, shouldShowWhatsNew, whatsNewShownCount, shouldRetireWhatsNew, whatsNewVideoFor, whatsNewStepAt } from './whatsnew.js';
import { initWorkspace, preloadWorkspace, renderWorkspace, TAB_DRAG_MIME } from './workspace.js';
import { initWidgets } from './widgets-ui.js';
import { MAX_WIDGETS, MAX_STORED_WIDGETS, drawableWidgets } from './widgets.js';
import { MAX_WIDE_DIALS, wideDialSet, toggleWideDial, isWideAllowed } from './widedials.js';
import { loadStacks, saveStacks, upsertStacks, cachedStacks, queryNormalTabs } from './stacks.js';
import { PASSIVE_DELAY_MS, LATER_SNOOZE_DAYS, CLOSE_SNOOZE_DAYS, overrideMs, recordActiveDay, classifyPendingMoment, canPromptRating, nextSnoozeState, shouldRetireJumpTip, shouldRetireSharpTip, storeReviewUrl, feedbackPageUrl } from './rating.js';
import { loadSnapshots, restoreSnapshot } from './snapshots.js';
import { BRIEF_KEEP_PERMISSIONS, CORE_TAB_PERMISSIONS, hasCoreTabs, requestCoreTabs, summarizeGrantedPermissions } from './permissions-center.js';
import { TASK_CARDS_SWITCH_KEY } from './popup-workspace.js';
import { groupTabsByWindow, openTabSections, closedWindowRow, publicSessions, enterPlan, localTitleFor, originPatternOf, protectedOrigins, mayReleaseOrigin, whenDragEnds, gestureWait, webDavOriginRestored } from './newtab-logic.js';
import { queryTabGroups, tabGroupRows } from './tab-group-list.js';
import { browserOf, platformOf, keepButtonKey, keepTipPlacement, resolveKeepConfirm, FIRST_RUN_ORGANIZE_MIN, firstRunOrganizableTabs } from './onboarding.js';
import { PHONE_DATA, phoneLink, getPhoneView, isPhoneOn, hasPendingDeletes, enablePhoneView, rotatePhoneView, disablePhoneView, syncPhoneView } from './phone.js';
import { qrDataUrl } from './qr.js';
import { initAppsPanel, showGoogleApps, pickTargetGroup } from './apps.js';
import { initFirstDay } from './firstday.js';

const $ = (sel) => document.querySelector(sel);

// The page's own text, in the browser's language: elements name their message in data-i18n (text), data-i18n-title,
// data-i18n-aria (aria-label) or data-i18n-placeholder.
document.documentElement.lang = uiLanguage();
document.documentElement.dir = direction();
const rtl = () => document.documentElement.dir === 'rtl';
const setters = { i18n: (el, s) => { el.textContent = s; }, i18nTitle: (el, s) => { el.title = s; },
  i18nAria: (el, s) => el.setAttribute('aria-label', s), i18nPlaceholder: (el, s) => { el.placeholder = s; },
  i18nAlt: (el, s) => { el.alt = s; } };
for (const [name, set] of Object.entries(setters)) {
  const attr = `data-${name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
  for (const el of document.querySelectorAll(`[${attr}]`)) set(el, t(el.getAttribute(attr)));
}
// Links to the guides on the website, in the same language: data-web is the page's path under webBase.
for (const a of document.querySelectorAll('[data-web]')) a.href = t('webBase') + a.dataset.web;

// The Pro rows are written as "Title — description" in every language. Draw them as two lines, with the live cleanup
// count kept beside the cleanup title rather than wrapping as a stray token of the description.
for (const copy of document.querySelectorAll('.pro-feature-copy')) {
  const source = copy.hasAttribute('data-i18n') ? copy : copy.querySelector('[data-i18n]');
  const badge = copy.querySelector('#pro-cleanup-badge');
  const text = source?.textContent || copy.textContent;
  const at = text.indexOf(' — ');
  if (at < 0) continue;
  const head = document.createElement('span');
  head.className = 'pro-feature-head';
  head.append(Object.assign(document.createElement('strong'), { className: 'pro-feature-title', textContent: text.slice(0, at) }));
  if (badge) head.append(badge);
  const desc = document.createElement('span');
  desc.className = 'pro-feature-desc';
  desc.textContent = text.slice(at + 3);
  copy.replaceChildren(head, desc);
}

const [loadedState, catalogOpen] = await Promise.all([
  initRepo(),
  chrome.storage.local.get(['siteCatalogOpen', 'suggest']),
  preloadWorkspace().catch(() => {}),
]);
let state = loadedState;
let siteCatalogOpen = catalogOpen.siteCatalogOpen === true;
let suggestState = normalizeSuggestState(catalogOpen.suggest);
let lastQuotaExceeded = false;
let syncLastError = '';
let mediaRedrawTimer = 0;
const blobPool = createBlobUrlPool();
const cidUrlMap = new Map();
const cidMimeMap = new Map();
const cidPending = new Set();
let activeMediaCids = new Set();
const noteBodyCache = new Map();
const noteBodyPending = new Set();

const noteRevOf = (n) => (n?.rev || (n?.hlc ? `${n.hlc.e}:${n.hlc.p}:${n.hlc.l}:${n.hlc.a}` : String(n?.at || 0)));
const todoSigOf = (x) => `${x.id}:${x.text}:${x.done ? 1 : 0}:${x.due || ''}:${x.repeat || ''}:${x.pos || 0}`;
const dialThumbUrl = (d) => d?.image || d?.thumb?.url || (d?.thumb?.cid ? (cidUrlMap.get(d.thumb.cid) || '') : '');
const dialSiteIconUrl = (d) => d?.icon || d?.siteIcon?.url || (d?.siteIcon?.cid ? (cidUrlMap.get(d.siteIcon.cid) || '') : '');
const resolvedBgValue = (bg) => (bg && typeof bg === 'object' && bg.cid ? (cidUrlMap.get(bg.cid) || '') : (typeof bg === 'string' ? bg : ''));
const dialPatchThumb = (image, fitOverride = undefined) => {
  if (!image) return null;
  const fit = fitOverride !== undefined ? fitOverride : imageFit(image);
  const clean = withImageFit(image, '');
  if (/^data:/i.test(clean)) return { dataUrl: clean, source: 'custom', fit };
  return { url: clean, source: 'custom', fit };
};
const importedThumbOf = (image, meta = null) => {
  if (!image) return null;
  const fit = meta?.fit || imageFit(image);
  const clean = withImageFit(image, '');
  const source = meta?.thumbSource || (/^data:/i.test(clean) ? (classifyLegacyThumb(image, meta?.shape || null) || 'custom') : 'custom');
  return /^data:/i.test(clean) ? { dataUrl: clean, source, fit } : { url: clean, source, fit };
};
const scheduleMediaRedraw = () => {
  if (mediaRedrawTimer) return;
  mediaRedrawTimer = setTimeout(() => {
    mediaRedrawTimer = 0;
    redraw();
    if (notesDialog.open) hydrateNoteImages(editor);
    hydrateNoteImages($('#sticky-content'));
  }, 16);
};
function ensureCidLoaded(cid) {
  if (!cid || cidUrlMap.has(cid) || cidPending.has(cid)) return;
  cidPending.add(cid);
  getBlob(cid).then((blob) => {
    cidPending.delete(cid);
    if (!blob || !activeMediaCids.has(cid)) return;
    const url = blobPool.acquire(cid, blob);
    if (url) { cidUrlMap.set(cid, url); if (blob.type) cidMimeMap.set(cid, blob.type); scheduleMediaRedraw(); }
  }).catch(() => { cidPending.delete(cid); });
}
let retainPoolTimer = 0;
function syncMediaPool(activeGrp, extraDials = []) {
  const needed = collectMediaCids(activeGrp, extraDials);
  activeMediaCids = needed;
  for (const cid of [...cidUrlMap.keys()]) if (!needed.has(cid)) { cidUrlMap.delete(cid); cidMimeMap.delete(cid); }
  for (const cid of needed) ensureCidLoaded(cid);
  clearTimeout(retainPoolTimer);
  retainPoolTimer = setTimeout(() => { retainPoolTimer = 0; if (activeMediaCids === needed) blobPool.retainOnly(needed); }, 5000);
}
function collectMediaCids(activeGrp, extraDials = []) {
  const needed = new Set();
  for (const d of [...(activeGrp ? dialsOf(activeGrp) : []), ...extraDials]) {
    if (d?.thumb?.cid) needed.add(d.thumb.cid);
    if (d?.siteIcon?.cid) needed.add(d.siteIcon.cid);
  }
  for (const n of state.notes || []) {
    for (const c of n?.mediaCids || []) if (c) needed.add(c);
    for (const src of [n?.html, n?.bodyCid ? noteBodyCache.get(n.bodyCid) : '']) {
      if (typeof src === 'string' && src.includes('data-cid')) for (const m of src.matchAll(/\bdata-cid\s*=\s*(["'])([A-Za-z0-9_-]{32})\1/gi)) needed.add(m[2]);
    }
  }
  const bgObj = state.settings?.background;
  if (bgObj && typeof bgObj === 'object' && bgObj.cid) needed.add(bgObj.cid);
  return needed;
}
async function preloadActiveMedia() {
  const needed = collectMediaCids(activeGroup());
  activeMediaCids = needed;
  await Promise.all([...needed].map(async (cid) => {
    if (cidUrlMap.has(cid)) return;
    const blob = await getBlob(cid).catch(() => null);
    if (!blob || !activeMediaCids.has(cid)) return;
    const url = blobPool.acquire(cid, blob);
    if (url) { cidUrlMap.set(cid, url); if (blob.type) cidMimeMap.set(cid, blob.type); }
  }));
}
// On page unload the browser reclaims all object URLs automatically; revoking eagerly in pagehide causes ERR_FILE_NOT_FOUND for decoding images.

const activeWorkspaceObj = () => (Array.isArray(state.settings.workspaces) ? state.settings.workspaces : []).find((ws) => ws.id === state.settings.activeWorkspace) || null;
// A personal group made inside the active Space joins it at once; team groups never do (Spaces list personal groups only).
function includeWorkspaceSettingOp(...groupIds) {
  const workspace = activeWorkspaceObj();
  if (!workspace || !Array.isArray(workspace.groups)) return null;
  const own = new Set(ownGroups(state.groups).map((g) => g.id));
  const add = [...new Set(groupIds.filter((id) => own.has(id) || id))];
  if (!add.length) return null;
  const nextGroups = [...workspace.groups];
  for (const id of add) if (!nextGroups.includes(id)) nextGroups.push(id);
  const workspaces = (state.settings.workspaces || []).map((ws) => (ws.id === workspace.id ? { ...ws, groups: nextGroups } : ws));
  return { kind: 'setting', id: 'workspaces', value: workspaces };
}
const visibleNow = () => visibleGroups(state, state.settings.activeWorkspace);
const activeGroup = () => {
  const visible = visibleNow();
  return visible.find((g) => g.id === state.activeGroup) || visible[0] || state.groups[0];
};
const findDial = (id) => state.groups.flatMap(dialsOf).find((d) => d.id === id);
const findFolder = (id) => state.groups.flatMap(itemsIn).find((d) => d.dials && d.id === id);
const folderOf = (id) => state.groups.flatMap(itemsIn).find((d) => d.dials?.some((c) => c.id === id));
const groupOf = (id) => state.groups.find((g) => itemsIn(g).some((d) => d.id === id));
const listOf = (id) => folderOf(id)?.dials || groupOf(id)?.dials;
const locked = (group) => readOnly(state, group);
const teamName = (group) => state.teams[group.team]?.name || '';
const adminTeams = () => Object.entries(state.teams).filter(([, team]) => team.admin && !team.frozen);
const refreshState = () => { state = getState(); return state; };
const patchTeamGroups = async (teamId, mutateFn) => {
  const cur = state.teams[teamId];
  if (!cur || !cur.admin || cur.frozen) return false;
  const groups = structuredClone(state.groups.filter((g) => g.team === teamId));
  await mutateFn(groups);
  const { id: _id, kind: _k, ...info } = structuredClone(cur);
  await setTeamDoc(teamId, { ...info, groups });
  refreshState();
  publishTeams(state).catch((err) => showError(err?.message || String(err)));
  return true;
};
const switchActiveGroup = (groupId, draw = render) => {
  if (!groupId || groupId === state.activeGroup) return Promise.resolve(false);
  return setActiveGroup(groupId).then(() => { refreshState(); draw(); return true; }, () => false);
};
let renderedState = null;
let lastGridSig = '';
const gridNodeSig = (d) => (d.dials
  ? `f:${d.id}:${d.name}:${d.dials.map(gridNodeSig).join(',')}`
  : `d:${d.id}:${d.url}:${d.title}:${d.rank || ''}:${d.thumb?.cid || ''}:${d.thumb?.fit || ''}:${d.thumb?.source || ''}:${d.siteIcon?.cid || ''}:${dialThumbUrl(d)}:${dialSiteIconUrl(d)}`);
const commitOps = async (ops, { op = 'edit', draw = render, sync = true, forbidOverwriteCustom = false } = {}) => {
  if (!ops?.length) return { count: 0, rev: state.rev };
  try {
    const res = await applyBatch(ops, { op, forbidOverwriteCustom });
    refreshState();
    if (draw !== render || renderedState !== state) draw();
    if (sync) shareLook();
    return res;
  } catch (err) {
    refreshState();
    redraw();
    showError(err.name === 'TeamError' ? err.message : t('saveFailed', err.message));
    throw err;
  }
};
const commitSettings = (changes, draw = render, sync = true) => {
  const ops = [];
  for (const [id, value] of Object.entries(changes || {})) {
    if (value === undefined) ops.push({ kind: 'setting', id, deleted: true });
    else ops.push({ kind: 'setting', id, value });
  }
  return commitOps(ops, { op: 'settings', draw, sync });
};
const addDialAtomic = async (groupId, fields, { folderId = '', beforeId = '', newFolderName = t('folder'), draw = render } = {}) => {
  const group = targetGroup(state, groupId) || state.groups.find((g) => g.id === groupId && !locked(g));
  if (!group) return null;
  const id = uid();
  const url = normalizeUrl(fields.url);
  if (group.team) {
    const dial = { id, url, title: fields.title || '', image: fields.image || '', ...(fields.icon && { icon: fields.icon }) };
    await patchTeamGroups(group.team, (groups) => {
      const g = groups.find((x) => x.id === group.id);
      if (!g) return;
      if (folderId === NEW_FOLDER) g.dials.push({ id: uid(), name: newFolderName, dials: [dial] });
      else if (folderId) {
        const findF = (list) => { for (const it of list || []) { if (it.dials && it.id === folderId) return it; const f = it.dials && findF(it.dials); if (f) return f; } return null; };
        const f = findF(g.dials);
        (f ? f.dials : g.dials).push(dial);
      } else g.dials.push(dial);
    });
    draw();
    return dial;
  }
  const ops = [];
  let parent = group.id;
  if (folderId === NEW_FOLDER) {
    const fid = uid();
    parent = fid;
    ops.push({ kind: 'folder', id: fid, parent: group.id, name: newFolderName, rank: rankBetween(group.dials.at(-1)?.rank || '', ''), deleted: false });
  } else if (folderId && findFolder(folderId)) parent = folderId;
  const parentList = parent === group.id ? group.dials : (findFolder(parent)?.dials || []);
  const beforeIdx = beforeId ? parentList.findIndex((it) => it.id === beforeId) : -1;
  const rank = beforeIdx >= 0
    ? rankBetween(beforeIdx > 0 ? (parentList[beforeIdx - 1]?.rank || '') : '', parentList[beforeIdx]?.rank || '')
    : rankBetween(parentList.at(-1)?.rank || '', '');
  ops.push({
    kind: 'dial', id, parent, url, title: fields.title || '', rank,
    ...(fields.image !== undefined && { thumb: dialPatchThumb(fields.image, fields.fit) }),
    ...(fields.icon && { siteIcon: { dataUrl: fields.icon, urlKey: url } }),
    deleted: false,
  });
  await commitOps(ops, { op: 'addDial', draw, forbidOverwriteCustom: false });
  return findDial(id) || { id, url, title: fields.title || '' };
};
const addSitesAtomic = async (groupId, sites) => {
  const group = targetGroup(state, groupId);
  if (!group || !sites?.length) return 0;
  const seen = new Set(dialsOf(group).map((d) => urlKey(d.url)));
  const fresh = [];
  for (const s of sites) {
    const url = normalizeUrl(s.url);
    const k = urlKey(url);
    if (!url || seen.has(k)) continue;
    seen.add(k);
    fresh.push({ id: uid(), url, title: shortTitle(s.title) });
  }
  if (!fresh.length) return 0;
  let lastRank = group.dials.at(-1)?.rank || '';
  const ops = fresh.map((d) => {
    lastRank = rankBetween(lastRank, '');
    return { kind: 'dial', id: d.id, parent: group.id, url: d.url, title: d.title, rank: lastRank, deleted: false };
  });
  await commitOps(ops, { op: 'addSites' });
  return fresh.length;
};
const importGroupsToOps = (groups, { dropEmptyHomeId = '', targetWorkspace = true } = {}) => {
  const ops = [];
  const added = { count: 0, thumbnails: 0, groupIds: [], dialIds: [], createdGroups: [] };
  const ownByName = new Map(ownGroups(state.groups).map((g) => [g.name.toLowerCase(), g]));
  let lastGroupRank = ownGroups(state.groups).at(-1)?.rank || '';
  const pushItems = (items, parentId, existingUrls, existingList = []) => {
    let lastRank = existingList.at(-1)?.rank || '';
    for (const it of items || []) {
      if (Array.isArray(it?.dials)) {
        const fid = uid();
        lastRank = rankBetween(lastRank, '');
        ops.push({ kind: 'folder', id: fid, parent: parentId, name: it.name || t('folder'), rank: lastRank, deleted: false });
        pushItems(it.dials, fid, existingUrls, []);
        continue;
      }
      const url = normalizeUrl(it?.url);
      if (!url) continue;
      const k = urlKey(url);
      if (existingUrls.has(k)) {
        const prev = existingUrls.get(k);
        if (prev && it.image && !prev.thumb?.cid && !prev.thumb?.url && !prev.image) {
          ops.push({ kind: 'dial', id: prev.id, thumb: importedThumbOf(it.image, it) });
          added.thumbnails++;
        }
        if (prev && it.icon && !prev.siteIcon?.cid && !prev.icon) {
          ops.push({ kind: 'dial', id: prev.id, siteIcon: { dataUrl: it.icon, urlKey: url } });
        }
        continue;
      }
      const id = uid();
      lastRank = rankBetween(lastRank, '');
      const op = { kind: 'dial', id, parent: parentId, url, title: it.title || '', rank: lastRank, deleted: false };
      if (it.image) { op.thumb = importedThumbOf(it.image, it); added.thumbnails++; }
      if (it.icon) op.siteIcon = { dataUrl: it.icon, urlKey: url };
      ops.push(op);
      existingUrls.set(k, null);
      added.dialIds.push(id);
      added.count++;
    }
  };
  for (const g of groups || []) {
    if (!g?.dials?.length) continue;
    const name = String(g.name || t('defaultGroup')).trim() || t('defaultGroup');
    let target = ownByName.get(name.toLowerCase());
    let existingList = target ? target.dials : [];
    if (!target) {
      const gid = uid();
      lastGroupRank = rankBetween(lastGroupRank, '');
      ops.push({ kind: 'group', id: gid, name, rank: lastGroupRank, deleted: false });
      target = { id: gid, name, dials: [] };
      ownByName.set(name.toLowerCase(), target);
      added.createdGroups.push(gid);
    }
    added.groupIds.push(target.id);
    const existingUrls = new Map(dialsOf(target).map((d) => [urlKey(d.url), d]));
    pushItems(g.dials, target.id, existingUrls, existingList);
  }
  if (dropEmptyHomeId && added.groupIds.length && !added.groupIds.includes(dropEmptyHomeId)) {
    ops.push({ kind: 'group', id: dropEmptyHomeId, deleted: true });
  }
  if (targetWorkspace && added.createdGroups.length) {
    const wsOp = includeWorkspaceSettingOp(...added.createdGroups);
    if (wsOp) ops.push(wsOp);
  }
  return { ops, ...added };
};

// Re-project and redraw after an atomic repo write (never writes full state).
const saveAndRender = (draw = render, { sync = true } = {}) => {
  refreshState();
  draw();
  if (sync) shareLook();
  return Promise.resolve(true);
};

let lookTimer;
let phoneTimer;
let phoneRetryTimer;
const drawPulled = () => {
  refreshState();
  redraw();
  workspaceApi.refreshFromStorage().catch(() => {});
};
onRepoChange((next) => {
  if (next === state) return;
  state = next;
  redraw();
});
const MAX_PHONE_RETRY_TIMER_MS = 5 * 60_000;
function schedulePhoneRetry(retryIn) {
  if (!(retryIn > 0 && retryIn <= MAX_PHONE_RETRY_TIMER_MS)) return;
  clearTimeout(phoneRetryTimer);
  phoneRetryTimer = setTimeout(() => {
    phoneRetryTimer = 0;
    runPhoneSync();
  }, retryIn);
}
function runPhoneSync(opts) {
  clearTimeout(phoneRetryTimer);
  phoneRetryTimer = 0;
  syncPhoneView(() => state, opts).then(
    (res) => schedulePhoneRetry(res?.retryIn),
    (err) => schedulePhoneRetry(err?.retryIn),
  );
}
window.addEventListener('online', () => runPhoneSync({ online: true }));
function schedulePhoneSync() {
  clearTimeout(phoneTimer);
  clearTimeout(phoneRetryTimer);
  phoneRetryTimer = 0;
  phoneTimer = setTimeout(() => runPhoneSync(), 2500);
}
async function runSyncNow(opts = {}) {
  try {
    const res = await syncNow(opts);
    lastQuotaExceeded = Boolean(res?.quotaExceeded);
    syncLastError = res?.ok === false ? (res.error || res.code || '') : '';
    if (res?.changed) drawPulled();
    if (settingsDialog?.open) {
      showSyncStatus().catch(() => {});
      showPlus().catch(() => {});
    }
    return res;
  } catch (err) {
    syncLastError = err?.message || String(err);
    if (settingsDialog?.open) showSyncStatus().catch(() => {});
    return { ok: false, error: syncLastError };
  }
}
function shareLook(pushRemote = true) {
  clearTimeout(lookTimer);
  lookTimer = setTimeout(() => {
    if (pushRemote) runSyncNow();
    publishTeams(state).catch(() => {});
  }, 2000);
  schedulePhoneSync();
}

let errorTimer;
function showError(message, note = false) {
  const box = $('#error');
  box.textContent = message;
  box.classList.toggle('note', note); // news rather than a problem
  box.hidden = false;
  clearTimeout(errorTimer);
  errorTimer = setTimeout(() => { box.hidden = true; }, 8000);
}

// '' = default, '#rrggbb' = a color, 'mesh/<id>' = built-in mesh, 'linear-gradient(…)' = a built-in gradient,
// 'photos/….webp' = a built-in photo, 'data:…' = an uploaded image, 'daily' = the photo of the day (daily.js),
// 'live/<id>' = a moving background and 'video' = the user's own video (live.js).
const backgroundKind = (bg) => (!bg ? 'default' : bg === 'daily' ? 'daily' : bg === 'video' ? 'video' : bg.startsWith('live/') ? 'live'
  : isMeshBackground(bg) ? 'mesh' : bg.startsWith('#') ? 'color' : (bg.startsWith('data:') || bg.startsWith('blob:')) ? 'image' : bg.startsWith('photos/') ? 'photo' : 'gradient');
let movingBg = ''; // the moving background on screen, and its video's address (drawMoving)
let movingUrl = '';
let movingAsk = 0; // which drawMoving call is the latest
let movingFailed = false; // the clip couldn't be fetched: tried again when the browser is back online
let movingStop = null; // stops fetching a clip that is no longer picked
let photoBg = ''; // the built-in photo from the site on screen or on its way, and its picture's address (drawBuiltinPhoto)
let photoUrl = '';
let photoAsk = 0; // which drawBuiltinPhoto call is the latest
let photoFailed = false; // it couldn't be fetched: tried again when the browser is back online
let photoStop = null; // stops fetching a photo that is no longer picked
let progressBg = ''; // the moving background whose progress bar shows (showProgress)
let videoPoster = ''; // the still picture of the user's own video (live.js), read once the page is up
let livePoster = null; // the sharp still of the clip in use, { bg, image } (live.js), read once the page is up
let dailyPhoto = null; // the kept photo of the day (daily.js), read once the page is up
let photoAsked = false;
let forecast = null; // the kept forecast of the place in Settings (weather.js)
let weatherAsking = false;

let galleryApi = null;
// Whether the clock over a picked background needs light or dark text: a color or gradient by the average brightness
// of its colors, a built-in photo from photos.js, a moving background as its clip says (live.js),
// an uploaded photo or video taken as dark (the light text gets a shadow).
// '' = the default background, which follows the theme.
function toneOf(bg) {
  if (!bg) return '';
  if (isMeshBackground(bg)) return meshBackground(bg).tone;
  if (bg.startsWith('photos/')) return photoToneOf(bg);
  if (liveId(bg)) return LIVE[liveId(bg)].tone; // a clip as its LIVE entry says
  if (bg.startsWith('data:') || bg.startsWith('blob:') || bg === 'daily' || bg === 'video') return 'dark';
  const colors = (bg.match(/#[0-9a-f]{6}/gi) || []).map((hex) => parseInt(hex.slice(1), 16));
  const luma = colors.reduce((sum, n) => sum + .299 * (n >> 16) + .587 * (n >> 8 & 255) + .114 * (n & 255), 0) / colors.length;
  return luma < 140 ? 'dark' : 'light';
}

// Chrome and Edge lend the extension their favicon cache; Firefox lends none, so there a site's icon is its own
// /favicon.ico, asked of the site itself. A dial that came with its icon (`icon`: with a sync code or in a team group,
// a browser that has the icon puts it in, keepIcons) shows that one everywhere, and no site is asked.
const browserIcons = chrome.runtime.getManifest().permissions.includes('favicon');
let iconOf = new Map(); // the icons dials came with, by address: render() keeps it
const siteIcons = iconStore({ browserIcons, ownIcon: (url) => iconSourceFor(url, { ownIcon: (u) => iconOf.get(u), fallback: false }).src });
const cachedFaviconUrl = siteIcons.faviconUrl;
const findIcon = siteIcons.findIcon;

function faviconUrl(pageUrl, size = 64) {
  return iconSourceFor(pageUrl, { ownIcon: (url) => iconOf.get(url), faviconUrl: (url, edge) => cachedFaviconUrl(url, edge), size }).src;
}

function hueOf(text) {
  let h = 0;
  for (const c of text) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}

function icon(id) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'i');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  use.setAttribute('href', `#${id}`);
  svg.append(use);
  return svg;
}

// The browser asks whether to keep an extension's new tab page only when the user opens the first real one. The
// install tab itself stays quiet; one real tab shows this small pointer, the next retires it.
async function initKeepTip() {
  const tip = $('#keep-tip');
  if (!tip) return false;
  const isInstallTab = new URLSearchParams(location.search).get('installed') === '1';
  const browser = browserOf({
    runtimeUrl: chrome.runtime.getURL(''),
    brands: navigator.userAgentData?.brands || [],
    userAgent: navigator.userAgent,
  });
  const platform = platformOf(navigator.userAgentData?.platform, navigator.platform);
  try {
    if (firstDay.isVisible()) return false;
    const { keepConfirmState } = await chrome.storage.local.get('keepConfirmState');
    const outcome = resolveKeepConfirm({ state: keepConfirmState, isInstallTab, browser, platform });
    if (outcome.nextState) await chrome.storage.local.set({ keepConfirmState: outcome.nextState });
    if (!outcome.show) return false;
    $('#keep-tip-text').textContent = t('keepTipText', t(keepButtonKey(browser)));
    tip.dataset.place = keepTipPlacement(browser);
    $('#keep-tip-private').hidden = !outcome.showPrivateNote;
    tip.showPopover();
    return true;
  } catch {
    return false;
  }
}
$('#keep-tip').addEventListener('toggle', (e) => {
  if (e.newState !== 'closed') return;
  chrome.storage.local.set({ keepConfirmState: 'done' }).catch(() => {});
  if (tipChainDone && !firstDay.isDone() && countDials(state) > 0) queueMicrotask(() => firstDay.tryShow());
});

// A tint for a dial's surface: a strong color, or none (a neutral surface) for greys, blacks and whites, which would
// only make the tile look dirty.
function tint(el, rgb) {
  if (saturated(rgb)) el.style.setProperty('--rgb', rgb.join(' '));
  else el.classList.add('neutral');
}

// How big the icon's own bitmap is, as far as siteicons.js could measure it. Anything unknown gets the full-size
// treatment, as before: a missing cache entry is no reason to hide or shrink an icon.
function resolutionOf(url) {
  if (packEntry(url)) return 128; // a bundled logo is always the 128-pixel picture in src/sites/icons/
  const res = siteIcons.iconRes[url];
  return res === 16 || res === 32 || res === 128 ? res : 64;
}

// What kind of picture the icon is (siteicons.js iconLook): the color of the square it paints, 'mono' for a glyph the
// page draws in ink, 'bright' for one light enough for a dark plate. '' — anything else or unknown — keeps the light
// plate it has always had.
function iconLookOf(url) {
  return siteIcons.iconLook[url] || '';
}

// The dial's own picture filling the thumb, reusing an already-decoded element when available.
function coverImg(image, reusedImg = null, isSvg = false) {
  const img = reusedImg && !reusedImg.isConnected ? reusedImg : new Image();
  img.className = isSvg ? 'cover is-svg' : 'cover';
  img.alt = '';
  if (!reusedImg || reusedImg !== img) img.src = image;
  return img;
}

// A dial's own picture is classified once per image string (thumbShapes) as either 'logo' or 'picture':
// - Data JPEG/PNG screenshots outside [0.8, 1.25] are fast-pathed synchronously via peekImageShape so frame 1 draws
//   img.cover and the title favicon with no blank flash or shift.
// - Remote http(s) images load once plainly without CORS or pixel reads, classifying by aspect ratio only and reusing
//   the decoded <img> element so display is never delayed by a second request.
// - In card style (and the dialog's preview, `asIs`), a logo sits centered on a tinted .site.own chip so it is never
//   cropped; a picture (screenshot, photo, or data:image/svg+xml custom icon) fills the card as img.cover.
// - In icon style, an opaque square logo keeps img.cover, a transparent or unknown-alpha logo gets a .site.own plate,
//   and pictures/wide opaque images fall back to the site cover unless overridden by the image's tabdial-fit marker.
const thumbShapes = new Map(); // image string -> classification from siteicons.js
const thumbPending = new Map(); // image string -> in-flight probe promise resolving { shape, img }
function loadThumbShape(image) {
  if (thumbShapes.has(image)) return Promise.resolve({ shape: thumbShapes.get(image), img: null });
  const peeked = peekImageShape(image);
  if (peeked) {
    thumbShapes.set(image, peeked);
    return Promise.resolve({ shape: peeked, img: null });
  }
  let task = thumbPending.get(image);
  if (!task) {
    if (/^https?:\/\//i.test(image)) {
      const img = new Image();
      img.alt = '';
      img.src = image;
      task = img.decode().then(
        () => {
          const shape = img.naturalWidth > 0 && img.naturalHeight > 0
            ? classifyImage({ width: img.naturalWidth, height: img.naturalHeight, data: null })
            : classifyImage({ width: 0, height: 0 });
          thumbShapes.set(image, shape);
          thumbPending.delete(image);
          return { shape, img };
        },
        () => {
          const shape = classifyImage({ width: 0, height: 0 });
          thumbShapes.set(image, shape);
          thumbPending.delete(image);
          return { shape, img };
        },
      );
    } else {
      task = probeImage(image).then((shape) => {
        thumbShapes.set(image, shape);
        thumbPending.delete(image);
        return { shape, img: null };
      });
    }
    thumbPending.set(image, task);
  }
  return task;
}

function ownLogoEl(url, image, shape, title, iconStyle = false, reusedImg = null) {
  const cover = document.createElement('div');
  cover.className = 'site own';
  // Prefer the picture's own dominant color when pixels were readable; fall back to the site's icon/brand tint when
  // pixel reading was unavailable (for instance remote http(s) images or custom SVG icons).
  const rgb = shape.hasPixels ? (shape.rgb || [])
    : (icons[url]?.length ? icons[url] : url ? (brandFor(url)?.rgb || hostTint(url)) : []);
  tint(cover, rgb);
  if (shape.light) cover.classList.add('light-logo');
  if (!shape.hasPixels) {
    // Unknown transparency (http(s) image or SVG): stay on a padded light chip (never full/cover); widen wide images.
    if (!shape.square && shape.aspect > 1.25) cover.classList.add('wide');
  } else if (!iconStyle && !shape.transparent && shape.square && Math.abs(shape.aspect - 1) <= 0.08) {
    cover.classList.add('full');
  } else if (!shape.square && shape.aspect > 1.25) {
    cover.classList.add('wide');
  } else {
    cover.classList.add('large');
  }
  const img = reusedImg && !reusedImg.isConnected ? reusedImg : new Image();
  img.className = '';
  img.alt = '';
  if (!reusedImg || reusedImg !== img) img.src = image;
  cover.append(img);
  return cover;
}

function thumbContent(url, image, shape, title, iconStyle, fit = '', reusedImg = null) {
  if (fit === 'contain') return ownLogoEl(url, image, shape, title, iconStyle, reusedImg);
  if (fit === 'cover') {
    if (iconStyle) return shape.square ? coverImg(image, reusedImg) : null;
    return coverImg(image, reusedImg);
  }
  if (shape.kind === 'logo') {
    if (iconStyle) {
      if (!shape.hasPixels) return ownLogoEl(url, image, shape, title, true, reusedImg);
      if (!shape.transparent && shape.square) return coverImg(image, reusedImg);
      if (shape.transparent) return ownLogoEl(url, image, shape, title, true, reusedImg);
      return null;
    }
    return ownLogoEl(url, image, shape, title, false, reusedImg);
  }
  return iconStyle ? null : coverImg(image, reusedImg);
}

// `asIs`: the dial dialog's preview, where the picture just uploaded or pasted is always shown, using card rules.
// The optional manual display mode (`contain` | `cover`) is carried inside `image` itself (siteicons.js imageFit /
// withImageFit); shapes, pending loads and actual <img> src values all use the clean URL with that marker stripped.
function thumbEl(url, image, title = '', asIs = false, forceIconStyle = false, dialMeta = null) {
  const box = document.createElement('div');
  box.className = 'thumb';
  const iconStyle = (document.body.dataset.dialStyle === 'icon' || forceIconStyle) && !asIs;
  const thumbSrc = dialMeta ? dialThumbUrl(dialMeta) : image;
  const siteIconSrc = dialMeta ? dialSiteIconUrl(dialMeta) : '';
  const visual = (!asIs && dialMeta)
    ? resolveDialVisual(dialMeta, { dialStyle: iconStyle ? 'icon' : 'card', thumbUrl: thumbSrc, siteIconUrl: siteIconSrc, faviconUrl: url ? faviconUrl(url, 64) : '' })
    : null;
  const rawImage = visual ? (visual.kind === 'thumb' ? visual.src : '') : image;
  const override = (visual?.kind === 'thumb' && visual.fit) || (asIs && dialMeta?.thumb?.fit) || imageFit(rawImage);
  const src = override ? withImageFit(rawImage, '') : rawImage;
  const thumbCid = visual?.kind === 'thumb' ? dialMeta?.thumb?.cid : '';
  const isSvg = Boolean(src && (/^data:image\/svg\+xml/i.test(src) || /^image\/svg\+xml/i.test(cidMimeMap.get(thumbCid) || '')));
  const isCustomThumb = Boolean(visual?.kind === 'thumb' && visual.source === 'custom');
  const drawSiteCover = () => {
    if (!url) return;
    const srcOverride = visual?.kind === 'icon' ? visual.src : '';
    const cover = (rgb, res, look) => (rgb && res !== 16 ? iconCover(url, rgb, res, look, srcOverride) : letterCover(url, title, rgb, look));
    const shown = icons[url] || (packEntry(url) ? [] : null);
    const shownSrc = faviconUrl(url, 64);
    const shownRes = resolutionOf(url);
    const shownLook = iconLookOf(url);
    box.append(cover(shown, shownRes, shownLook));
    findIcon(url).then((rgb) => {
      const res = resolutionOf(url);
      const look = iconLookOf(url);
      if (!shot && (String(rgb) !== String(shown) || faviconUrl(url, 64) !== shownSrc || res !== shownRes || String(look) !== String(shownLook))) {
        box.replaceChildren(cover(rgb, res, look));
      }
    });
  };

  let shot = false; // the dial's picture is on the plate: a late cover update must not win it back
  if (!src) {
    drawSiteCover();
    return box;
  }
  if (isCustomThumb) {
    shot = true;
    const drawCustom = (shape, reusedImg = null) => {
      if (isSvg && override !== 'contain') return coverImg(src, reusedImg, true);
      return thumbContent(url, src, shape, title, iconStyle, override, reusedImg) || coverImg(src, reusedImg);
    };
    if (isSvg) {
      box.append(drawCustom({ kind: 'picture', aspect: 1, square: true, transparent: false, light: false, rgb: null, hasPixels: false, isSvg: true }));
    } else if (thumbShapes.has(src)) {
      box.append(drawCustom(thumbShapes.get(src)));
    } else if (override === 'cover') {
      box.append(coverImg(src));
    } else {
      loadThumbShape(src).then(({ shape, img }) => box.replaceChildren(drawCustom(shape, img)));
    }
    return box;
  }
  if (override === 'cover' && !iconStyle) {
    shot = true;
    box.append(coverImg(src));
    return box;
  }
  if (!iconStyle && !isCustomThumb && (visual?.source || dialMeta?.thumb?.source) === 'capture' && override !== 'contain') {
    shot = true;
    box.append(coverImg(src));
    return box;
  }
  if (isSvg) {
    shot = true;
    const svgShape = { kind: 'picture', aspect: 1, square: true, transparent: false, light: false, rgb: null, hasPixels: false, isSvg: true };
    box.append(override === 'contain' ? ownLogoEl(url, src, svgShape, title, iconStyle) : coverImg(src, null, true));
    return box;
  }
  if (!thumbShapes.has(src)) {
    const peeked = peekImageShape(src);
    if (peeked) thumbShapes.set(src, peeked);
  }
  if (thumbShapes.has(src)) {
    const el = thumbContent(url, src, thumbShapes.get(src), title, iconStyle, override);
    if (el) {
      shot = true;
      box.append(el);
    } else {
      drawSiteCover();
    }
    return box;
  }
  if (iconStyle) {
    drawSiteCover();
    loadThumbShape(src).then(({ shape, img }) => {
      const el = thumbContent(url, src, shape, title, true, override, img);
      if (el) { shot = true; box.replaceChildren(el); }
    });
  } else {
    // Card style and preview stay empty until measured so a logo never flashes full-bleed or as the site icon first.
    loadThumbShape(src).then(({ shape, img }) => {
      shot = true;
      box.replaceChildren(thumbContent(url, src, shape, title, false, override, img));
    });
  }
  return box;
}

// A site without an icon: its first letter, in its brand's color and monogram when it is a known site (brandicons.js),
// else in its small icon's own main color (`rgb`), else in a color worked out from its address. A light color gets a dark letter.
function monogram(url, title, rgb = null) {
  const host = hostOf(url);
  const brand = brandFor(url);
  const color = brand?.rgb || (rgb?.length ? rgb : null);
  const text = brand?.letter || (title || host).charAt(0).toUpperCase();
  const letter = document.createElement('span');
  letter.className = 'letter';
  if ([...text].length > 1) letter.classList.add('two');
  const light = brand ? brand.light : color && (color[0] * 299 + color[1] * 587 + color[2] * 114) / 1000 > 170;
  if (light) letter.classList.add('dark-ink');
  letter.textContent = text;
  return { brand, color, host, letter };
}
function letterCover(url, title, rgb = null, look = '') {
  const { color, host, letter } = monogram(url, title, rgb);
  const fb = document.createElement('div');
  fb.className = 'fallback';
  fb.setAttribute('aria-hidden', 'true'); // the letter is decoration; the title is read from the label
  fb.style.setProperty('--hue', hueOf(host));
  if (Array.isArray(look)) {
    // A small icon that paints its own square (an orange square with a white letter, say) sits there as a letter on
    // the square's color — no brand tint; a light square gets a dark letter.
    fb.classList.add('filled');
    fb.style.setProperty('--plate', look.join(' '));
    if ((look[0] * 299 + look[1] * 587 + look[2] * 114) / 1000 > 170) letter.classList.add('on-light');
  } else if (color) {
    fb.classList.add('branded');
    fb.style.setProperty('--brand', color.join(' '));
    tint(fb, color);
  }
  fb.append(letter);
  return fb;
}

// The site's own icon on a white plate, over a wash of its main color (from the icon's pixels, or in Firefox, where
// they can't be read, the brand's or the address's color). A 32-pixel source is shown at its own size (`small-src`).
// `look` (iconLookOf) restyles it: an icon that paints its own square gives the plate its color (`filled`), a
// one-tone glyph is drawn in ink through a mask of the icon's alpha instead of the <img> (`mono`), a light colored
// glyph is marked for the dark plate (`bright`).
function iconCover(url, rgb, res = 64, look = '', srcOverride = '') {
  const iconSrc = srcOverride || faviconUrl(url, 64);
  const cover = document.createElement('div');
  cover.className = 'site';
  if (res === 32) cover.classList.add('small-src');
  tint(cover, rgb.length ? rgb : browserIcons ? [] : brandFor(url)?.rgb || hostTint(url));
  if (Array.isArray(look)) {
    cover.classList.add('filled');
    cover.style.setProperty('--plate', look.join(' '));
  } else if (look === 'mono') {
    cover.classList.add('mono');
    if (res === 128) cover.classList.add('large'); // a kept picture that keeps its shape (a round logo) is drawn a size up
    const mask = document.createElement('span');
    mask.className = 'mask';
    const glyph = document.createElement('i');
    glyph.style.maskImage = `url("${iconSrc.replaceAll('"', '%22')}")`;
    mask.append(glyph);
    cover.append(mask);
    return cover;
  } else if (look === 'bright') cover.classList.add('bright');
  // A 128-pixel picture that paints its own square (a flat fill, or 'full' for a gradient or photo) is drawn over
  // the whole plate instead of sitting on it as the icon; one that keeps its shape is drawn a size up instead.
  if (res === 128 && (Array.isArray(look) || look === 'full')) cover.classList.add('full');
  else if (res === 128) cover.classList.add('large');
  const img = new Image();
  img.alt = '';
  img.src = iconSrc;
  cover.append(img);
  return cover;
}

// ---------- site icons ----------
// Icons come from the browser's own favicon cache (no request leaves the computer), asked for at 64 px so they stay sharp on Retina screens, or in Firefox from
// the sites (faviconSource). A cache of what was found, per address: [r, g, b] = the icon's main color, [] = a
// black-and-white icon, or one whose colors can't be read. Losing it costs nothing. When the browser knows the icon
// only under the www./non-www. address the site redirects to, `iconVia` remembers which one this address borrows.
const icons = siteIcons.icons;

// ---------- render ----------
// The settings for how the page looks, with what those the user never touched stand at.
const baseLook = () => ({ columns: 6, size: 100, radius: 16, gap: 18, text: 13, font: '', theme: '', dialStyle: 'card', bgDim: 0, bgBlur: 0, cardOpacity: DEFAULT_CARD_OPACITY, addTile: true, ...state.settings });
const look = () => {
  const base = baseLook();
  const workspace = activeWorkspaceObj();
  const groupId = activeGroup()?.id;
  if (!previewGroupLook || groupId !== previewGroupLook.groupId) return effectiveLook(base, { workspace, groupId });
  const cloned = { ...base, groupLooks: { ...(base.groupLooks || {}) } };
  const entry = {};
  if (previewGroupLook.theme) entry.theme = previewGroupLook.theme;
  if (previewGroupLook.background) entry.background = previewGroupLook.background;
  if (Object.keys(entry).length) cloned.groupLooks[groupId] = entry;
  else delete cloned.groupLooks[groupId];
  return effectiveLook(cloned, { workspace, groupId });
};

// The background the page can show: a clip or built-in photo this version doesn't have (picked with a newer one) or a
// video uploaded on another computer (named by its backup or export, or this computer's was cleared) shows the default instead.
const shownBackground = (bg) => ((bg?.startsWith('live/') && !liveId(bg)) || (bg?.startsWith('photos/') && !photoId(bg)) || (bg === 'video' && !videoPoster) ? '' : bg);

// Each hero item (clock, date, weather, Search box) can be hidden independently. When all are hidden, the hero leaves
// the room to the dials. Legacy profiles without `date` inherit its visibility from `clock`.
const dateShown = (settings = state.settings) => (typeof settings.date === 'boolean' ? settings.date : settings.clock !== false);
function updateHero() {
  const showClock = state.settings.clock !== false;
  const showDate = dateShown();
  $('#clock').hidden = !showClock;
  $('#date').hidden = !showDate;
  if (showClock) $('#clock').textContent = formatClock(new Date(), uiLanguage(), state.settings.clock24 || '');
  if (showDate) $('#date').textContent = dateFormat.format(new Date());
  const zenSearchHidden = document.body.classList.contains('zen');
  document.querySelector('.hero').hidden = !showClock && !showDate && $('#weather').hidden && ($('#search-box').hidden || zenSearchHidden);
  clearClock(); // a card that stepped aside from the clock or date goes back once there is nothing to clear
  placeInlineSettings();
}

// The dials glide to their new places instead of jumping (FLIP, Web Animations — a View Transition can't be: code
// after render() relies on the DOM being new synchronously). Never while the window is hidden, under reduced
// motion, or while Settings is open (its sliders redraw many times a second); never the first draw.
const calm = matchMedia('(prefers-reduced-motion: reduce)');
let drawn = false;
// The group the page was last drawn with: a drop goes by what is on the screen, though another tab has since shown
// another group or Space. shownGroup() is that group as it is now, if it is still there and may still be changed.
let drawnGroup = '';
const shownGroup = () => state.groups.find((g) => g.id === drawnGroup && !locked(g));

function render() {
  owed = false;
  if (countDials(state) > 0) starterSelectedKeys.clear();
  const before = drawn && !calm.matches && !document.hidden && !settingsDialog.open && $('#grid').children.length <= 150 ? places() : null;
  iconOf = new Map(state.groups.flatMap(dialsOf).map((d) => [d.url, dialSiteIconUrl(d)]).filter(([, u]) => Boolean(u)));
  const { columns, size, radius, gap, text, font, theme, layout } = look();
  const inRange = (v, min, max, fallback) => (Number.isInteger(v) && v >= min && v <= max ? v : fallback);
  const bgDim = inRange(look().bgDim, 0, 70, 0);
  const bgBlur = inRange(look().bgBlur, 0, 24, 0);
  const cardOpacity = inRange(look().cardOpacity, 40, 100, DEFAULT_CARD_OPACITY);
  const dialStyle = look().dialStyle === 'icon' ? 'icon' : 'card';
  const background = shownBackground(resolvedBgValue(look().background));
  const kind = backgroundKind(background);
  const mesh = kind === 'mesh' ? meshBackground(background) : null;
  document.documentElement.dataset.theme = theme; // '' = as the browser is
  document.body.classList.toggle('no-titles', state.settings.titles === false);
  if (dialStyle === 'icon' && layout !== 'board') document.body.dataset.dialStyle = 'icon';
  else delete document.body.dataset.dialStyle;
  // Card tiles say their titles inside the card or under it, on the page (newtab.css). Icon plates always have them
  // under, so the choice is offered only on the grid of cards.
  const cards = !document.body.dataset.dialStyle && layout !== 'board'; // the board's cards list their dials their own way
  document.body.classList.toggle('titles-below', cards && state.settings.titles !== false && state.settings.titlePlace === 'below');
  $('#title-place-field').hidden = state.settings.titles === false || !cards;
  document.body.dataset.bgKind = kind;
  if (notesDialog.open) showNotes(); // e.g. changed on another computer
  drawTodos();
  drawSticky();
  const bgLayer = $('#bg-layer');
  bgLayer.style.backgroundColor = kind === 'color' ? background : mesh ? mesh.color : 'transparent';
  const remotePhoto = kind === 'photo' && isRemotePhoto(background); // its small copy shows until the photo is here
  const photo = !remotePhoto ? background : photoBg === background && photoUrl ? photoUrl : photoThumbOf(background);
  bgLayer.style.backgroundImage = { default: 'none', color: 'none', mesh: mesh?.image || 'none', gradient: background, image: `url("${background}")`, photo: `url("${photo}")`,
    daily: dailyPhoto?.image ? `url("${dailyPhoto.image}")` : 'none', live: `url("${livePoster && livePoster.bg === background ? livePoster.image : posterOf(background)}")`, video: videoPoster ? `url("${videoPoster}")` : 'none' }[kind];
  document.body.style.backgroundColor = '';
  document.body.style.backgroundImage = '';
  const tone = kind === 'daily' && !dailyPhoto?.image ? '' : toneOf(background);
  document.body.dataset.tone = bgDim >= 30 ? 'dark' : tone;
  document.documentElement.style.setProperty('--bg-dim', `${bgDim}%`);
  document.documentElement.style.setProperty('--bg-blur', `${bgBlur}px`);
  document.documentElement.style.setProperty('--bg-scale', bgBlur ? '1.06' : '1');
  document.documentElement.style.setProperty('--card-alpha', String(cardOpacity / 100));
  document.body.classList.toggle('cards-translucent', cardOpacity < 100);
  const { backgroundColor: color, backgroundImage: image } = bgLayer.style; // for paint.js
  const painted = kind === 'live' ? { color, image: `url("${posterOf(background)}")`, tone: document.body.dataset.tone } // its sharp still is too big to copy
    : !['image', 'daily', 'video'].includes(kind) && { color, image: remotePhoto ? `url("${photoThumbOf(background)}")` : image, tone: document.body.dataset.tone }; // never a blob: address
  drawCredit(kind, background);
  drawMoving(background);
  drawBuiltinPhoto(background);
  if (kind === 'daily' && !photoAsked) freshPhoto(); // picked here or on another computer
  drawWeather();
  document.documentElement.style.setProperty('--cols', columns);
  document.documentElement.style.setProperty('--tile', `${216 * size / 100 - 18 + gap}px`); // a wider gap moves the dials apart, it doesn't shrink them
  document.documentElement.style.setProperty('--gap', `${gap}px`);
  document.documentElement.style.setProperty('--text', `${text}px`);
  document.documentElement.style.setProperty('--font', font && `"${font}"`); // '' = the usual one
  document.documentElement.style.setProperty('--radius', `${radius}px`);
  document.documentElement.style.setProperty('--ico', `${Math.round(48 * size / 100)}px`); // an icon on the board
  document.documentElement.style.setProperty('--icon-edge', `${iconEdge(size)}px`); // an icon-style dial's square plate
  let swatchMatched = false;
  for (const sw of document.querySelectorAll('.swatch[data-bg]')) {
    const matched = sw.dataset.bg === background;
    sw.setAttribute('aria-pressed', String(matched));
    if (matched) swatchMatched = true;
  }
  const currentBgName = $('#gallery-current-name');
  if (currentBgName) {
    const showName = !swatchMatched && !['color', 'image', 'video'].includes(kind);
    currentBgName.hidden = !showName;
    if (showName) currentBgName.textContent = t(gallerySelectionInfo(background).labelKey);
  }
  const curPreset = activePreset(state.settings);
  for (const btn of document.querySelectorAll('#look-presets .preset')) btn.setAttribute('aria-pressed', String(btn.dataset.preset === curPreset));
  $('.swatch.custom').classList.toggle('on', kind === 'color');
  $('.swatch.custom').style.backgroundColor = kind === 'color' ? background : '';
  $('.swatch.upload').classList.toggle('on', kind === 'image');
  $('.swatch.upload').style.backgroundImage = kind === 'image' ? `url("${background}")` : '';
  $('.swatch.upload-video').classList.toggle('on', kind === 'video');
  $('.swatch.upload-video').style.backgroundImage = kind === 'video' && videoPoster ? `url("${videoPoster}")` : '';
  $('.swatch.daily').classList.toggle('has-photo', !!dailyPhoto?.image);
  $('.swatch.daily').style.backgroundImage = dailyPhoto?.image ? `url("${dailyPhoto.image}")` : '';

  const shownGroups = visibleNow();
  const effectiveActiveId = shownGroups.some((g) => g.id === state.activeGroup) ? state.activeGroup : shownGroups[0]?.id;
  renderSpaceSelect();
  const nav = $('#groups');
  const navAt = nav.scrollLeft;
  nav.replaceChildren(...shownGroups.map((g) => {
    const b = document.createElement('button');
    if (g.team) { // the team mark
      b.append(icon('i-team'));
      b.setAttribute('aria-description', t('teamMark', teamName(g)));
    }
    b.append(g.name);
    b.dataset.group = g.id;
    b.title = g.team ? t('teamMark', teamName(g)) : t('renameHint');
    b.setAttribute('aria-current', String(g.id === effectiveActiveId));
    b.draggable = true;
    b.addEventListener('click', () => { switchActiveGroup(g.id); });
    b.addEventListener('dblclick', () => { if (!locked(g)) openGroupDialog(g); });
    b.addEventListener('contextmenu', (e) => openGroupMenu(e, g));
    b.addEventListener('dragstart', (e) => {
      dragGroupId = g.id;
      b.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', g.id);
    });
    b.addEventListener('dragend', endDrag);
    b.addEventListener('dragover', (e) => {
      if (dragGroupId) {
        if (dragGroupId === g.id) return;
        e.preventDefault();
        document.querySelectorAll('#groups .drop-before, #groups .drop-after').forEach((n) => n.classList.remove('drop-before', 'drop-after'));
        b.classList.add(groupDropBefore(b, e) ? 'drop-before' : 'drop-after');
      } else if (dragId && !locked(g)) {
        e.preventDefault();
        b.classList.add('drop-target');
      }
    });
    b.addEventListener('dragleave', () => b.classList.remove('drop-target', 'drop-before', 'drop-after'));
    b.addEventListener('drop', (e) => {
      e.preventDefault();
      b.classList.remove('drop-target', 'drop-before', 'drop-after');
      if (dragGroupId) {
        const movingGroup = dragGroupId;
        const before = groupDropBefore(b, e);
        reorderGroup(movingGroup, g.id, before);
        endDrag(); // render() may already have removed the source button, so Firefox can miss its dragend
        return;
      }
      const to = state.groups.find((x) => x.id === g.id);
      if (!to) return endDrag();
      const dragged = dragNew || listOf(dragId)?.find((d) => d.id === dragId);
      if (dragged && !dragNew && groupOf(dragId) !== to && hasAddress(to, dragged)) return showError(t('alreadyIn', to.name), true);
      if (dragNew) {
        const incoming = dragNew;
        dragNew = null;
        if (!hasAddress(to, incoming)) addDialAtomic(to.id, { url: incoming.url, title: incoming.title, image: '' });
      } else if (dragId) {
        moveDialAtomic(dragId, to.id);
      }
    });
    return b;
  }));

  const group = activeGroup();
  drawnGroup = group.id;
  syncMediaPool(group, effectiveQuery().trim() ? matching(searchBoxList(state.groups, group.id), effectiveQuery()).map((c) => c.dial) : []);
  const fixed = locked(group);
  const own = ownGroups(state.groups);
  const ownCount = own.length;
  const dialCount = dialsOf(group).length;
  const sortable = (dialCount > 0 && ((ownCount >= 2) || (ownCount === 1 && dialCount >= 5)))
    || (ownCount >= 2 && own.reduce((n, g) => n + dialsOf(g).length, 0) >= 2);
  $('#sort-group').hidden = Boolean(group.team) || !sortable; // never on team groups
  const team = state.teams[group.team];
  const searchText = effectiveQuery();
  $('#team-note').hidden = !team || Boolean(searchText.trim());
  if (team) $('#team-note').textContent = team.admin && team.frozen ? t('teamFrozen') : t(team.admin ? 'teamGroupAdmin' : 'teamGroupMember', team.name);
  // While the Search box has words in it, the grid shows the matching dials of every group instead: no dragging there.
  $('#search-box').hidden = state.settings.searchBox === false;
  syncSearchDrop();
  updateHero();
  drawSearchEngine();
  const found = searchText.trim() ? matching(searchBoxList(state.groups, group.id), searchText).map((c) => c.dial) : null;
  const dials = found || group.dials;
  checkPicking();
  const still = fixed || Boolean(picking); // nothing dragged while ticking
  // The board shows the group as it is, filtered in place while the Search box has words in it; not while ticking,
  // and not an empty group's welcome.
  const board = layout === 'board' && !picking && group.dials.length > 0;
  const wideIds = wideDialSet(state.settings.wideDials);
  const items = dials.map((d) => (d.dials ? folderTile(d, !still) : dialTile(d, !found && !still, found ? locked(groupOf(d.id)) : fixed, !board && wideIds.has(d.id))));
  $('#select').hidden = fixed || Boolean(found) || !group.dials.length;
  $('#select').setAttribute('aria-pressed', String(Boolean(picking && !picking.folder)));
  // Without the add tile (Settings), a site is added from the group's menu, the toolbar button or a page's menu.
  const showAddTile = state.settings.addTile !== false;
  $('#grid').hidden = board;
  $('#board').hidden = !board;
  $('#board').replaceChildren(...(board ? (found ? boardSearchCards(group, searchText) : boardCards(group, fixed)) : []));
  gridCount = board ? 0 : dials.length ? dials.length + (found || fixed || !showAddTile ? 0 : 1) : 0;
  gridWideCount = board ? 0 : dials.filter((d) => !d.dials && wideIds.has(d.id)).length;
  fitGrid();
  const nextGridSig = dials.length && !board ? JSON.stringify([
    group.id, Boolean(found), searchText, fixed, still, Boolean(picking), showAddTile,
    document.body.dataset.dialStyle || '', state.settings.openNewTab, state.settings.titles, state.settings.homeView,
    [...wideIds].sort(), dials.map(gridNodeSig),
  ]) : '';
  if (board) { $('#grid').replaceChildren(); lastGridSig = ''; }
  else if (!nextGridSig || nextGridSig !== lastGridSig) {
    if (found) $('#grid').replaceChildren(...items, ...(found.length ? [] : [noMatch()]));
    else if (fixed) $('#grid').replaceChildren(...items, ...(group.dials.length ? [] : [noMatch(t('teamGroupEmpty'))]));
    else $('#grid').replaceChildren(...items, ...(group.dials.length || group.team ? (showAddTile ? [addTile()] : []) : [welcome()]));
    lastGridSig = nextGridSig;
  }
  renderedState = state;
  markPicked($('#grid'), picking && !picking.folder);
  applyCustomCss();
  if (!$('#sessions-box').hidden) renderSavedSessions();
  if (folderDialog.open) renderFolder();
  showSelectBar();
  renderWorkspace();
  widgetsApi.renderRow();
  try {
    localStorage.setItem('paint', JSON.stringify({
      theme, font, bgDim, bgBlur, cardOpacity, bgKind: kind, dialStyle: document.body.dataset.dialStyle || '',
      homeView: document.body.dataset.homeView === 'workspace' && cachedStacks().length > 0 ? 'workspace' : 'classic', ...(painted && { bgLayer: painted }),
    }));
  } catch {}
  fitGrid(); // again, now the tiles are in: a scrollbar they bring or take away changes the room, and glide must see the final places
  nav.scrollLeft = navAt;
  revealGroup();
  balance();
  clearClock(); // the lift moved the clock: a card that steps aside from it is placed again
  if (before) glide(before);
  drawn = true;
  placeInlineSettings();
  appsPanel.syncVisibility();
  syncMoreBtn();
  firstDay.syncState();
  if (tipChainDone && !firstDay.isDone() && countDials(state) > 0) queueMicrotask(() => firstDay.tryShow());
}

// Where each tile and the hero were drawn, keyed the way the tiles are (the add tile is '+'; the welcome and
// no-matches cards take no part). Visual rects: a render that lands while tiles are still gliding — a save merged,
// a storage event — carries on from where they are instead of snapping.
function places() {
  const rects = new Map();
  for (const li of $('#grid').children) {
    const key = li.dataset.id || (li.classList.contains('add') ? '+' : '');
    if (key) rects.set(key, li.getBoundingClientRect());
  }
  rects.set('hero', document.querySelector('.hero').getBoundingClientRect());
  return rects;
}

// The tiles that moved glide there, the new ones fade in a beat apart, the hero glides when the lift moved it.
// translate/scale so a tile's own transform (the hover lift) is untouched; removed tiles just go. Nothing to do
// when nothing moved and nothing is new.
function glide(before) {
  const easing = 'cubic-bezier(.2, .8, .2, 1)';
  let i = 0;
  for (const li of $('#grid').children) {
    const key = li.dataset.id || (li.classList.contains('add') ? '+' : '');
    if (!key) continue;
    const was = before.get(key);
    const now = li.getBoundingClientRect();
    if (was) {
      const dx = was.left - now.left, dy = was.top - now.top;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) li.animate([{ translate: `${dx}px ${dy}px` }, { translate: '0 0' }], { duration: 300, easing });
    } else {
      li.animate([{ opacity: 0, scale: .9 }, { opacity: 1, scale: 1 }], { duration: 220, easing, delay: Math.min(i, 14) * 14, fill: 'backwards' });
      i++;
    }
  }
  const wasHero = before.get('hero');
  const dy = wasHero ? wasHero.top - document.querySelector('.hero').getBoundingClientRect().top : 0;
  if (Math.abs(dy) > 1) document.querySelector('.hero').animate([{ translate: `0 ${dy}px` }, { translate: '0 0' }], { duration: 300, easing });
}

// A short page sits a little above the middle of the window: the room under its last laid-out part lifts the whole
// page by less than half of it. The lift is remembered (paint.js) so a new tab opens with it already in place.
// While the Search box has words in it, nothing moves.
function balance() {
  const root = document.documentElement;
  if (document.body.dataset.homeView === 'workspace') {
    root.style.setProperty('--lift', '0px');
    return;
  }
  if (effectiveQuery().trim()) return;
  root.style.setProperty('--lift', '0px');
  const main = document.querySelector('main');
  const last = [...main.children].reverse().find((el) => el.id !== 'photo-credit' && getComputedStyle(el).position !== 'fixed' && el.getClientRects().length && el.getBoundingClientRect().height > 0);
  if (!last) return;
  const spare = innerHeight - (last.getBoundingClientRect().bottom + scrollY) - parseFloat(getComputedStyle(main).paddingBottom);
  const lift = Math.round(Math.min(Math.max(0, spare) * 0.4, innerHeight * 0.22));
  root.style.setProperty('--lift', `${lift}px`);
  try { localStorage.setItem('lift', lift); } catch {}
}

// As many columns as Settings asks, whatever the number of dials (layout.js rowFit): when the window is too narrow
// for them at the size Settings asks, the dials narrow, down to MIN_DIAL for a card (its title still shows a word) or
// a MIN_EDGE plate for an icon, and only then does a row hold fewer, which Settings then says (#columns-note).
// Icon-style dials have a fixed cell: their square plate plus the room its title takes (--icon-edge, then the CSS).
const MIN_DIAL = 88;
const MIN_EDGE = 36;
const MIN_CARD = 248; // the board's (below)
let gridCount = 0; // the tiles in the grid, the add tile included
let gridWideCount = 0; // enlarged dials in the current grid (each adds 1 extra slot when cols >= 2)
// An icon-style dial's square plate: 84px at 100% size, bigger with the window (layout.js screenFit). Card tiles
// and the board never use the fit.
const iconEdge = (size) => Math.round(84 * size / 100 * screenFit(innerWidth, innerHeight));
// When this window holds fewer to a row than asked (fitGrid): the dials-per-row slider's value says so beside the
// number ("12 (7 in this window)"), where it is seen while dragging, and the note under it says what to do.
let heldCols = null; // the dials a row holds when fewer than asked, else null
const columnsShown = (v) => (heldCols !== null && heldCols < Number(v) ? t('columnsHere', v, heldCols) : String(v));
function showColumnsNote(cols, columns) {
  heldCols = cols < columns ? cols : null;
  const note = $('#columns-note');
  note.hidden = heldCols === null;
  note.textContent = note.hidden ? '' : plural(cols, 'columnsFit');
  if ($('#settings-dialog').open) $('#columns-out').textContent = columnsShown($('#columns').value); // else set when it opens (syncLookControls)
}
function fitGrid() {
  const { columns, gap, size } = look();
  const root = document.documentElement;
  const grid = $('#grid');
  const fit = screenFit(innerWidth, innerHeight);
  root.style.setProperty('--fit', String(fit));
  root.style.setProperty('--text-fit', String(1 + (fit - 1) / 2)); // the titles grow half as much
  // A grid off the page (the board's, or under the Living Workspace: display: none) is 0 wide: laid out now it would
  // be 1 to a row. It keeps what it has, and is laid out when it shows (the ResizeObserver below).
  if (!grid.getClientRects().length) {
    showColumnsNote(columns, columns);
    if (!effectiveQuery().trim()) root.style.removeProperty('--search-w'); // no plates to line up with
  } 
  else {
    let cols, cell, edge;
    if (document.body.dataset.dialStyle === 'icon') {
      // The grid itself is only as wide as the columns in use, so measure the room its parent leaves, not its own width.
      const parentBox = getComputedStyle(grid.parentElement);
      const room = grid.parentElement.clientWidth - parseFloat(parentBox.paddingLeft) - parseFloat(parentBox.paddingRight);
      const row = rowFit(room, columns, iconEdge(size) + 52, MIN_EDGE + 52, gap);
      cols = row.cols;
      edge = Math.floor(row.width) - 52;
      cell = edge + 52;
      root.style.setProperty('--icon-edge', `${edge}px`); // the fit can have changed with the window
    } else {
      // Each card is as wide as the grid's room shared by --c (newtab.css), and the grid at most as wide as the
      // columns asked at their size (.wrap), so only the count is chosen here.
      cols = rowFit(grid.clientWidth, columns, 216 * size / 100 - 18, MIN_DIAL, gap).cols;
    }
    showColumnsNote(cols, columns);
    const slots = gridCount + (cols >= 2 ? gridWideCount : 0);
    grid.classList.toggle('single-col', cols <= 1);
    grid.style.setProperty('--c', cols);
    grid.style.setProperty('--n', slots ? Math.min(slots, cols) : cols);
    // The Search box lines up with the plates: its width spans whole plates from the first one's start edge to the
    // k-th one's end edge (cell − edge is the 52px of title room), the one nearest the size it would be anyway. While
    // the box has words it keeps its width: the results must not move it.
    if (!effectiveQuery().trim()) {
      root.style.removeProperty('--search-w');
      if (document.body.dataset.dialStyle === 'icon' && gridCount > 0) {
        let best = 0, near = Infinity;
        for (let k = Math.min(gridCount, cols); k >= 1; k -= 2) {
          const span = k * (cell + gap) - gap - (cell - edge);
          if (span >= 440 && span <= 800 * fit && Math.abs(span - 620 * fit) < near) { best = span; near = Math.abs(span - 620 * fit); }
        }
        if (best) root.style.setProperty('--search-w', `${Math.round(best)}px`);
      }
    }
  }
  // The board: as many columns as cards MIN_CARD wide fit. Fewer cards than that sit in one row, centered, each as wide
  // as a column would be (in columns, short cards would stack under one another and leave columns empty).
  const board = $('#board');
  if (board.hidden || !board.getClientRects().length) return;
  const cardFit = Math.max(1, Math.floor((board.clientWidth + gap) / (MIN_CARD + gap)));
  board.style.setProperty('--board-cols', cardFit);
  board.style.setProperty('--card-w', `${(board.clientWidth - (cardFit - 1) * gap) / cardFit}px`);
  board.classList.toggle('few', board.children.length <= cardFit);
}
// Shared horizontal strip UX: logical edge fades, arrow buttons, vertical-wheel-to-horizontal scrolling, and
// optional drag-near-edge auto-scrolling.
const MIN_STRIP_ARROW_WIDTH = 160;
function wireHorizontalStrip(scroller, { prevBtn, nextBtn, edgeDrag = false, isDragging, onResize } = {}) {
  const wrap = scroller?.parentElement;
  const sync = () => {
    if (!scroller) return;
    const { start, end } = scrollFadeState(scroller.scrollLeft, scroller.clientWidth, scroller.scrollWidth);
    scroller.classList.toggle('fade-start', start);
    scroller.classList.toggle('fade-end', end);
    const showArrows = scroller.clientWidth >= MIN_STRIP_ARROW_WIDTH;
    if (prevBtn) prevBtn.hidden = !showArrows || !start;
    if (nextBtn) nextBtn.hidden = !showArrows || !end;
  };
  if (!scroller) return { sync };
  const scrollByDir = (dir) => {
    const step = Math.max(120, Math.round(scroller.clientWidth * 0.65));
    const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    scroller.scrollBy({ left: dir * (rtl() ? -step : step), behavior });
  };
  prevBtn?.addEventListener('click', () => scrollByDir(-1));
  nextBtn?.addEventListener('click', () => scrollByDir(1));
  scroller.addEventListener('scroll', sync, { passive: true });
  (wrap || scroller).addEventListener('wheel', (e) => {
    if (scroller.scrollWidth <= scroller.clientWidth + 1) return;
    const delta = wheelHorizontalDelta(e, { rtl: rtl(), pageWidth: scroller.clientWidth });
    if (!delta) return;
    const before = scroller.scrollLeft;
    scroller.scrollLeft += delta;
    if (scroller.scrollLeft !== before) {
      e.preventDefault();
      e.stopPropagation();
    }
    sync();
  }, { passive: false });
  new ResizeObserver(() => (onResize ? onResize() : sync())).observe(scroller);

  if (edgeDrag && wrap) {
    let dragRaf = 0;
    let dragStep = 0;
    const stopDragScroll = () => {
      dragStep = 0;
      if (dragRaf) { cancelAnimationFrame(dragRaf); dragRaf = 0; }
    };
    const clearDragState = () => {
      stopDragScroll();
      wrap.classList.remove('is-dragging');
    };
    const tickDragScroll = () => {
      if (!dragStep || !isDragging?.()) { stopDragScroll(); return; }
      const before = scroller.scrollLeft;
      scroller.scrollLeft += dragStep;
      if (scroller.scrollLeft !== before) sync();
      dragRaf = requestAnimationFrame(tickDragScroll);
    };
    document.addEventListener('dragstart', () => wrap.classList.toggle('is-dragging', Boolean(isDragging?.())));
    wrap.addEventListener('dragover', (e) => {
      if (!isDragging?.() || scroller.scrollWidth <= scroller.clientWidth + 1) { stopDragScroll(); return; }
      const rect = scroller.getBoundingClientRect();
      dragStep = dragEdgeScrollStep(e.clientX, rect.left, rect.right);
      if (dragStep && !dragRaf) dragRaf = requestAnimationFrame(tickDragScroll);
      else if (!dragStep) stopDragScroll();
    });
    wrap.addEventListener('dragleave', (e) => { if (!wrap.contains(e.relatedTarget)) stopDragScroll(); });
    wrap.addEventListener('drop', clearDragState);
    document.addEventListener('dragend', clearDragState);
    document.addEventListener('drop', clearDragState);
  }
  return { sync };
}
// The active group in sight in a strip too narrow for all, when it changes or the strip's room does: not at every
// render, which would undo the user's own scrolling. Only the strip moves, never the page.
let revealed = '';
const groupsStrip = wireHorizontalStrip($('#groups'), {
  prevBtn: $('#groups-prev'),
  nextBtn: $('#groups-next'),
  edgeDrag: true,
  isDragging: () => Boolean(dragGroupId || dragId || dragNew),
  onResize: () => revealGroup(true),
});
function revealGroup(always = false) {
  const nav = $('#groups');
  const tab = nav.querySelector('[aria-current="true"]');
  if (tab && nav.clientWidth && (always || revealed !== tab.dataset.group)) {
    revealed = tab.dataset.group;
    const [box, at] = [nav.getBoundingClientRect(), tab.getBoundingClientRect()];
    const edgePad = nav.clientWidth >= MIN_STRIP_ARROW_WIDTH ? 34 : 28;
    const pad = Math.max(0, Math.min(edgePad, (box.width - at.width) / 2)); // clear of the fade and scroll arrow
    if (at.left < box.left + pad) nav.scrollLeft += at.left - box.left - pad;
    else if (at.right > box.right - pad) nav.scrollLeft += at.right - box.right + pad;
  }
  groupsStrip.sync();
}

// Narrow header More popover: mirrors #view-switch (when it is there), #sort-group and #select straight from the live
// controls. With nothing to put in it, the button goes too (syncMoreBtn).
const NARROW_BAR = 900; // px, as in newtab.css
const headerMoreMenu = $('#header-more-menu');
const headerMoreBtn = $('#more-btn');
function headerMoreItems() {
  const items = [];
  for (const orig of document.querySelectorAll('#view-switch:not([hidden]) button')) {
    const item = document.createElement('button');
    item.type = 'button';
    item.setAttribute('role', 'menuitemradio');
    const selected = orig.getAttribute('aria-pressed') === 'true';
    item.setAttribute('aria-checked', String(selected));
    item.textContent = orig.textContent;
    item.addEventListener('click', () => {
      headerMoreMenu.hidePopover();
      orig.click();
    });
    items.push(item);
  }
  const inWorkspace = document.body.dataset.homeView === 'workspace';
  const actions = [];
  const appsItem = appsPanel.createMoreMenuItem(() => headerMoreMenu.hidePopover());
  if (appsItem) actions.push(appsItem);
  const sortBtn = $('#sort-group');
  if (!inWorkspace && sortBtn && !sortBtn.hidden) {
    const item = document.createElement('button');
    item.type = 'button';
    item.setAttribute('role', 'menuitem');
    item.append(icon('i-sort'), document.createTextNode(sortBtn.getAttribute('aria-label') || t('sortGroup')));
    item.addEventListener('click', () => {
      headerMoreMenu.hidePopover();
      sortBtn.click();
    });
    actions.push(item);
  }
  const selectBtn = $('#select');
  if (!inWorkspace && selectBtn && !selectBtn.hidden) {
    const item = document.createElement('button');
    item.type = 'button';
    item.setAttribute('role', 'menuitemcheckbox');
    item.setAttribute('aria-checked', selectBtn.getAttribute('aria-pressed') || 'false');
    item.append(icon('i-select'), document.createTextNode(t('select')));
    item.addEventListener('click', () => {
      headerMoreMenu.hidePopover();
      selectBtn.click();
    });
    actions.push(item);
  }
  if (items.length && actions.length) items.push(document.createElement('hr'));
  return [...items, ...actions];
}
function syncMoreBtn() {
  if (!headerMoreBtn) return;
  headerMoreBtn.hidden = headerMoreItems().length === 0;
  if (headerMoreBtn.hidden && headerMoreMenu?.matches(':popover-open')) headerMoreMenu.hidePopover();
}
function positionHeaderMoreMenu() {
  if (!headerMoreMenu || !headerMoreBtn) return;
  const r = headerMoreBtn.getBoundingClientRect();
  const [w, h] = [headerMoreMenu.offsetWidth, headerMoreMenu.offsetHeight];
  const left = Math.min(Math.max(8, rtl() ? r.left : r.right - w), innerWidth - w - 8);
  const below = r.bottom + 8;
  headerMoreMenu.style.left = `${left}px`;
  headerMoreMenu.style.top = `${below + h > innerHeight - 8 ? Math.max(8, r.top - h - 8) : below}px`;
}
headerMoreMenu?.addEventListener('beforetoggle', (e) => {
  if (e.newState === 'open') headerMoreMenu.replaceChildren(...headerMoreItems());
  headerMoreBtn?.setAttribute('aria-expanded', String(e.newState === 'open'));
});
headerMoreMenu?.addEventListener('toggle', (e) => {
  headerMoreBtn?.setAttribute('aria-expanded', String(e.newState === 'open'));
  if (e.newState !== 'open') return;
  positionHeaderMoreMenu();
  menuButtons(headerMoreMenu)[0]?.focus();
});

addEventListener('resize', () => {
  if (headerMoreMenu?.matches(':popover-open')) innerWidth > NARROW_BAR ? headerMoreMenu.hidePopover() : positionHeaderMoreMenu();
  fitGrid();
  balance();
  clearClock();
  placeInlineSettings();
});
// The grid or the board coming back on the page (from the Living Workspace, say) or changing width without the window
// doing so: lay it out again. fitGrid sets nothing that changes it again: an icon grid's width follows --c, which a
// second call leaves as it is.
new ResizeObserver(() => { fitGrid(); balance(); }).observe($('#grid'));
new ResizeObserver(() => fitGrid()).observe($('#board'));

// `copy`: a dial of a group the user can't change can be copied into their own groups instead.
function dialTile(d, movable, copy, isWide = false) {
  const li = document.createElement('li');
  li.draggable = movable;
  li.dataset.id = d.id;
  if (isWide) li.classList.add('wide');
  const a = document.createElement('a');
  a.className = isWide ? 'tile wide-tile' : 'tile';
  a.href = d.url;
  if (state.settings.openNewTab === true) {
    a.target = '_blank';
    a.rel = 'noopener';
  }
  a.draggable = false;
  const titleText = tidyTitle(d.title) || hostOf(d.url);
  if (isWide) {
    const info = document.createElement('span');
    info.className = 'wide-meta';
    const heading = document.createElement('strong');
    heading.className = 'wide-title';
    heading.textContent = titleText;
    const host = document.createElement('span');
    host.className = 'wide-host';
    host.textContent = hostOf(d.url);
    info.append(heading, host);
    // Keep user icons/logos via icon-style rules (SVG, square, transparent logo, contain override); screenshots fall back to site icon.
    a.append(thumbEl(d.url, dialThumbUrl(d), d.title, false, true, d), info);
  } else {
    const meta = document.createElement('div');
    meta.className = 'meta';
    const fav = new Image();
    fav.alt = '';
    fav.onerror = () => fav.remove(); // a site without an icon in Firefox: the title stands alone
    fav.src = faviconUrl(d.url, 32);
    const label = document.createElement('span');
    label.className = 'label';
    label.textContent = titleText;
    // The site's icon beside the title only under a picture: over the site's own icon it would say the same twice.
    const hasThumb = Boolean(dialThumbUrl(d));
    meta.append(...(hasThumb ? [fav] : []), label);
    if (state.settings.titles === false) a.title = label.textContent; // with the titles hidden, a tile still has its name
    a.append(thumbEl(d.url, dialThumbUrl(d), d.title, false, false, d), meta);
  }
  const edit = document.createElement('button');
  edit.className = 'edit';
  edit.append(icon(copy ? 'i-copy' : 'i-edit'));
  edit.title = t(copy ? 'copyToMyGroup' : 'edit');
  edit.setAttribute('aria-label', t(copy ? 'copyNamed' : 'editNamed', titleText));
  edit.addEventListener('click', () => openDialDialog(d, copy));
  a.addEventListener('contextmenu', (e) => openDialMenu(e, d, copy));
  li.append(a, edit);
  if (movable) wireDrag(li);
  return li;
}

// A folder shows its first four dials in small, those of the folders in it included; clicking it opens it.
function folderTile(folder, movable) {
  const li = document.createElement('li');
  li.draggable = movable;
  li.dataset.id = folder.id;
  const button = document.createElement('button');
  button.className = 'tile folder';
  button.draggable = false;
  const four = document.createElement('div');
  four.className = 'four';
  four.append(...dialsOf(folder).slice(0, 4).map((d) => thumbEl(d.url, dialThumbUrl(d), d.title, false, false, d)));
  const meta = document.createElement('div');
  meta.className = 'meta';
  const label = document.createElement('span');
  label.className = 'label';
  label.textContent = folder.name;
  const count = document.createElement('span');
  count.className = 'count';
  count.textContent = plural(dialsOf(folder).length, 'nDials');
  meta.append(label, count);
  if (state.settings.titles === false) button.title = folder.name;
  button.append(four, meta);
  button.addEventListener('click', () => openFolder(folder.id));
  button.addEventListener('contextmenu', (e) => openFolderMenu(e, folder));
  li.append(button);
  if (movable) wireDrag(li);
  return li;
}

// ---------- board ----------
// Settings › Layout › Board: the group's folders side by side as open cards, and its dials outside folders in a card
// of their own, named after the group, with the add button. Each card shows its dials as icons or as a list
// (`settings.lists`: the ids of the folders and groups shown as a list; it follows the user with the look, sync.js). A
// folder in a folder is a line in its card that opens in place or in the folder dialog. During Selection and in an
// empty group, the page is the grid as usual. Dragging: a dial goes before the one it is dropped on, or at the
// end of the card it is dropped on (into that folder, or out of folders); a card is dragged by its name, before
// another card.
const lists = () => state.settings.lists || [];
const collapsedCards = () => state.settings.collapsedCards || [];
const boardCardIds = () => new Set(state.groups.flatMap((g) => [g.id, ...itemsIn(g).filter((d) => d.dials).map((d) => d.id)]));
function toggleCardCollapsed(id) {
  const known = boardCardIds();
  const cleanIds = collapsedCards().filter((x) => x !== id && known.has(x));
  const next = [...cleanIds, ...(collapsedCards().includes(id) ? [] : [id])];
  commitSettings({ collapsedCards: next });
}
const boardWords = (d) => `${d.url.replace(/^https?:\/\/(www\.)?/i, '')}\n${d.title || ''}`.toLowerCase();
const matchingIds = (text) => new Set(matching(state.groups.flatMap(dialsOf).map((dial) => ({ dial, words: boardWords(dial) })), text).map((c) => c.dial.id));
function matchingItems(items, ids) {
  return items.flatMap((d) => {
    if (!d.dials) return ids.has(d.id) ? [d] : [];
    const inside = matchingItems(d.dials, ids);
    return inside.length ? [{ ...d, dials: inside }] : [];
  });
}
function boardSearchCards(group, text = query) {
  const ids = matchingIds(text);
  if (!ids.size) return [noMatch(undefined, 'section')];
  const cards = [];
  const here = matchingItems(group.dials, ids);
  const looseMatches = here.filter((d) => !d.dials);
  if (looseMatches.length) cards.push(boardCard(group, looseMatches, locked(group), true, true));
  cards.push(...here.filter((d) => d.dials).map((f) => boardCard(f, f.dials, locked(group), false, true)));
  for (const other of state.groups.filter((g) => g !== group)) {
    const items = matchingItems(other.dials, ids);
    if (items.length) cards.push(boardCard(other, items, locked(other), true, true));
  }
  return cards;
}
function boardCards(group, fixed) {
  const loose = group.dials.filter((d) => !d.dials);
  return [...(loose.length || !fixed ? [boardCard(group, loose, fixed, true)] : []),
    ...group.dials.filter((d) => d.dials).map((f) => boardCard(f, f.dials, fixed))];
}
function boardCard(owner, items, fixed, ofGroup = false, partial = false) {
  const card = document.createElement('section');
  card.className = 'card';
  card.dataset.id = owner.id;
  card.setAttribute('aria-label', owner.name);
  const collapsed = !partial && collapsedCards().includes(owner.id);
  card.classList.toggle('collapsed', collapsed);
  const head = document.createElement('div');
  head.className = 'card-head';
  const fold = document.createElement('button');
  fold.type = 'button';
  fold.className = 'card-fold';
  fold.append(icon('i-chevron-down'));
  fold.title = t(collapsed ? 'expandCard' : 'collapseCard');
  fold.setAttribute('aria-label', `${fold.title}: ${owner.name}`);
  fold.setAttribute('aria-expanded', String(!collapsed));
  fold.addEventListener('click', () => toggleCardCollapsed(owner.id));
  const name = document.createElement(ofGroup ? 'h2' : 'button');
  name.className = 'card-name';
  name.textContent = owner.name;
  if (!ofGroup) {
    name.type = 'button';
    name.title = t('openFolder');
    name.addEventListener('click', () => openFolder(owner.id));
  }
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'card-add';
  add.append(icon('i-plus'));
  add.title = t('addDial');
  add.setAttribute('aria-label', add.title);
  add.addEventListener('click', () => openDialDialog(null, false, owner.id));
  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'card-more';
  more.textContent = '⋮';
  more.setAttribute('aria-label', t('cardOptions', owner.name));
  more.addEventListener('click', (e) => openCardMenu(e, owner.id, ofGroup));
  head.append(fold, name, ...(!ofGroup && !fixed ? [add] : []), more);
  const movable = !fixed && !partial;
  const list = document.createElement('ol');
  list.className = lists().includes(owner.id) ? 'card-list' : 'card-icons';
  list.hidden = collapsed;
  list.append(...items.map((d) => (d.dials ? boardFolder(d, movable, fixed) : boardDial(d, movable, fixed))));
  if (ofGroup && movable) list.append(boardAdd());
  card.append(head, list);
  if (fixed || partial) return card;
  if (!ofGroup) { // a card is moved by its name
    head.draggable = true;
    head.addEventListener('dragstart', (e) => {
      dragId = owner.id;
      card.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', dragId);
    });
    head.addEventListener('dragend', endDrag);
  }
  const takes = (e) => (dragId || dragNew) && !inDragged(owner.id) && !(isCard(dragId) ? ofGroup : e.target.closest('li'));
  card.addEventListener('dragover', (e) => {
    if (!takes(e)) return;
    e.preventDefault();
    document.querySelectorAll('.drop-before, .drop-into').forEach((n) => n.classList.remove('drop-before', 'drop-into'));
    card.classList.add(isCard(dragId) ? 'drop-before' : 'drop-into');
  });
  card.addEventListener('dragleave', (e) => { if (!card.contains(e.relatedTarget)) card.classList.remove('drop-before', 'drop-into'); });
  card.addEventListener('drop', (e) => {
    if (!takes(e)) return;
    e.preventDefault();
    e.stopPropagation();
    // the card's group or folder as it is now: the list may have been read again since the card was drawn
    const into = state.groups.find((g) => g.id === owner.id) || findFolder(owner.id);
    if (!into || !shownGroup()) return endDrag();
    if (dragNew) {
      const incoming = dragNew;
      dragNew = null;
      const targetGroupObj = state.groups.find((g) => g.id === owner.id) || groupOf(owner.id);
      if (targetGroupObj && !hasAddress(targetGroupObj, incoming)) {
        addDialAtomic(targetGroupObj.id, { url: incoming.url, title: incoming.title, image: '' }, { folderId: state.groups.some((g) => g.id === owner.id) ? '' : owner.id });
      }
      return;
    }
    if (!listOf(dragId) || inDragged(owner.id)) return endDrag();
    if (isCard(dragId)) {
      const plan = planPlaceBefore(state, dragId, owner.id);
      if (plan.moved) commitOps(plan.ops, { op: 'placeBefore' });
    } else {
      const targetGroupObj = state.groups.find((g) => g.id === owner.id) || groupOf(owner.id);
      const from = groupOf(dragId);
      if (from && targetGroupObj && !from.team && !targetGroupObj.team) {
        const list = state.groups.some((g) => g.id === owner.id) ? targetGroupObj.dials : (findFolder(owner.id)?.dials || []);
        const rank = rankBetween(list.at(-1)?.rank || '', '');
        const item = listOf(dragId)?.find((d) => d.id === dragId);
        if (item) {
          const ops = [{ kind: item.dials ? 'folder' : 'dial', id: item.id, parent: owner.id, rank }];
          commitOps(ops, { op: 'moveNode' });
        }
      } else {
        moveDialAtomic(dragId, targetGroupObj?.id || owner.id, state.groups.some((g) => g.id === owner.id) ? '' : owner.id);
      }
    }
  });
  return card;
}
// A folder of the group itself: one with a card of its own.
const isCard = (id) => Boolean(shownGroup()?.dials.some((d) => d.id === id && d.dials));

// A site's icon on the board: the browser's, else its first letter (as in thumbEl), with the same small-source rules.
function siteIcon(url, title) {
  const box = document.createElement('span');
  box.className = 'ico';
  const fill = (rgb, res) => {
    box.classList.remove('branded', 'small-src');
    box.style.removeProperty('--brand');
    if (rgb && res !== 16) {
      if (res === 32) box.classList.add('small-src');
      const img = new Image();
      img.alt = '';
      img.src = faviconUrl(url, 64);
      return box.replaceChildren(img);
    }
    const { color, host, letter } = monogram(url, title, rgb);
    box.style.setProperty('--hue', hueOf(host));
    if (color) {
      box.classList.add('branded');
      box.style.setProperty('--brand', color.join(' '));
    }
    box.replaceChildren(letter);
  };
  const shown = icons[url] || (packEntry(url) ? [] : null);
  const shownSrc = faviconUrl(url, 64);
  const shownRes = resolutionOf(url);
  fill(shown, shownRes);
  findIcon(url).then((rgb) => {
    const res = resolutionOf(url);
    if (String(rgb) !== String(shown) || faviconUrl(url, 64) !== shownSrc || res !== shownRes) fill(rgb, res);
  });
  return box;
}
function boardDial(d, movable, copy) {
  const li = document.createElement('li');
  li.dataset.id = d.id;
  li.dataset.flat = '';
  li.draggable = movable;
  const a = document.createElement('a');
  a.className = 'item';
  a.href = d.url;
  if (state.settings.openNewTab === true) {
    a.target = '_blank';
    a.rel = 'noopener';
  }
  a.draggable = false;
  const label = document.createElement('span');
  label.className = 'label';
  label.textContent = tidyTitle(d.title) || hostOf(d.url);
  a.title = label.textContent;
  a.append(siteIcon(d.url, d.title), label);
  const edit = document.createElement('button');
  edit.type = 'button';
  edit.className = 'edit';
  edit.append(icon(copy ? 'i-copy' : 'i-edit'));
  edit.title = t(copy ? 'copyToMyGroup' : 'edit');
  edit.setAttribute('aria-label', t(copy ? 'copyNamed' : 'editNamed', label.textContent));
  edit.addEventListener('click', () => openDialDialog(d, copy));
  a.addEventListener('contextmenu', (e) => openDialMenu(e, d, copy));
  li.append(a, edit);
  if (movable) wireDrag(li);
  return li;
}
const openBoardFolders = new Set();
function boardFolder(folder, movable, copy = false) {
  const li = document.createElement('li');
  li.dataset.id = folder.id;
  li.dataset.flat = '';
  li.draggable = movable;
  const row = document.createElement('div');
  row.className = 'sub-row';
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'item sub';
  b.draggable = false;
  b.title = `${folder.name} · ${plural(dialsOf(folder).length, 'nDials')}`;
  const open = openBoardFolders.has(folder.id);
  b.setAttribute('aria-expanded', String(open));
  // as a list, a folder sign before its name; as icons, its first four sites in small
  const ico = document.createElement('span');
  ico.className = 'ico sub';
  const mini = document.createElement('span');
  mini.className = 'mini';
  mini.append(...dialsOf(folder).slice(0, 4).map((d) => siteIcon(d.url, d.title)));
  ico.append(icon('i-folder'), mini);
  const label = document.createElement('span');
  label.className = 'label';
  label.textContent = folder.name;
  b.append(ico, label);
  b.addEventListener('click', () => {
    if (!openBoardFolders.delete(folder.id)) openBoardFolders.add(folder.id);
    render();
  });
  const dialog = document.createElement('button');
  dialog.type = 'button';
  dialog.className = 'sub-open';
  dialog.append(icon('i-folder'));
  dialog.title = t('openFolder');
  dialog.setAttribute('aria-label', `${dialog.title}: ${folder.name}`);
  dialog.addEventListener('click', () => openFolder(folder.id));
  row.addEventListener('contextmenu', (e) => openFolderMenu(e, folder));
  row.append(b, dialog);
  li.append(row);
  if (open) {
    const inside = document.createElement('ol');
    inside.className = 'sub-list';
    inside.append(...folder.dials.map((d) => (d.dials ? boardFolder(d, movable, copy) : boardDial(d, movable, copy))));
    li.append(inside);
  }
  if (movable) wireDrag(li);
  return li;
}
function boardAdd() {
  const li = document.createElement('li');
  li.className = 'add';
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'item';
  b.title = t('addSite');
  const ico = document.createElement('span');
  ico.className = 'ico ico-add';
  ico.append(icon('i-plus'));
  const label = document.createElement('span');
  label.className = 'label';
  label.textContent = t('addSite');
  b.append(ico, label);
  b.addEventListener('click', () => openDialDialog(null));
  li.append(b);
  return li;
}

// The ⋮ on a card: its dials as icons or as a list; a folder's card also opens the folder (to rename it, tick its dials).
const cardMenu = $('#card-menu');
let menuCardId = null;
function openCardMenu(e, id, ofGroup) {
  menuCardId = id;
  const asList = lists().includes(id);
  $('#card-icons').setAttribute('aria-checked', String(!asList));
  $('#card-list').setAttribute('aria-checked', String(asList));
  const folder = !ofGroup && findFolder(id);
  $('#card-open-all').hidden = !folder;
  if (folder) $('#card-open-all').textContent = t('openAll', dialsOf(folder).length);
  $('#card-open').hidden = ofGroup;
  const r = e.currentTarget.getBoundingClientRect();
  cardMenu.style.left = `${Math.min(r.left, innerWidth - 180)}px`;
  cardMenu.style.top = `${r.bottom + 4}px`;
  cardMenu.showPopover();
  cardMenu.querySelector('[aria-checked=true]')?.focus();
}
// Only ids still in some group are kept, so the setting doesn't grow with folders long gone.
function showAsList(id, on) {
  const known = new Set(state.groups.flatMap((g) => [g.id, ...itemsIn(g).filter((d) => d.dials).map((d) => d.id)]));
  const next = [...lists().filter((x) => x !== id && known.has(x)), ...(on ? [id] : [])];
  cardMenu.hidePopover();
  commitSettings({ lists: next });
}
$('#card-icons').addEventListener('click', () => showAsList(menuCardId, false));
$('#card-list').addEventListener('click', () => showAsList(menuCardId, true));
$('#card-open').addEventListener('click', () => { cardMenu.hidePopover(); openFolder(menuCardId); });
$('#card-open-all').addEventListener('click', () => {
  const folder = findFolder(menuCardId);
  cardMenu.hidePopover();
  if (folder) openAllDials(folder);
});
addEventListener('pointerdown', (e) => { if (!cardMenu.contains(e.target) && !e.target.closest('.card-more')) cardMenu.hidePopover(); });
addEventListener('keydown', (e) => { if (e.key === 'Escape') cardMenu.hidePopover(); });

// ---------- dial and folder menus ----------
// Right-click on a site or folder, in the grid, on the board or inside an open folder. These are manual popovers:
// as with the group menu, an automatic one would close on the mouseup ending a right-click on a Mac.
const dialMenu = $('#dial-menu');
const folderMenu = $('#folder-menu');
let menuEscapeKey = null;
let menuDialId = null;
let menuFolderId = null;

const menuButtons = (menu) => [...menu.querySelectorAll('button')].filter((b) => !b.hidden && b.getClientRects().length);
function closeContextMenus(except = null) {
  for (const menu of [dialMenu, folderMenu, groupMenu]) if (menu !== except) menu.hidePopover();
}
function openMenuAt(menu, e) {
  closeContextMenus(menu);
  // A modal folder makes everything outside it inert, a popover included; the same menu lives inside it while it is
  // opened from a tile in the folder, and back in the page otherwise.
  const host = folderDialog.open && e.currentTarget.closest('#folder-dialog') ? folderDialog : document.body;
  if (menu.parentElement !== host) host.append(menu);
  const r = e.currentTarget.getBoundingClientRect();
  const x = e.clientX || r.left;
  const y = e.clientY || r.bottom;
  if (!menu.matches(':popover-open')) menu.showPopover();
  const [w, h] = [menu.offsetWidth, menu.offsetHeight];
  menu.style.left = `${Math.max(8, Math.min(x, Math.max(8, innerWidth - w - 8)))}px`;
  menu.style.top = `${Math.max(8, Math.min(y, Math.max(8, innerHeight - h - 8)))}px`;
  menuButtons(menu)[0]?.focus();
}
function wireMenuKeys(menu) {
  menu.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      menuEscapeKey = e;
      menu.hidePopover();
      return;
    }
    if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return;
    const items = menuButtons(menu);
    if (!items.length) return;
    const now = items.indexOf(document.activeElement);
    const next = now < 0 ? (e.key === 'ArrowDown' ? items[0] : items[items.length - 1])
      : items[(now + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length];
    e.preventDefault();
    next.focus();
  });
}
for (const menu of [dialMenu, folderMenu, headerMoreMenu]) wireMenuKeys(menu);
// A fresh keydown is never the one that closed a menu; this runs before the menu and folder handlers below.
addEventListener('keydown', () => { menuEscapeKey = null; }, true);
addEventListener('pointerdown', (e) => {
  for (const menu of [dialMenu, folderMenu]) if (!menu.contains(e.target)) menu.hidePopover();
});
addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  let closed = false;
  for (const menu of [dialMenu, folderMenu]) {
    if (!menu.matches(':popover-open')) continue;
    menuEscapeKey = e;
    menu.hidePopover();
    closed = true;
  }
  // Even with the focus outside the menu, that Escape is for the menu alone, not for the folder under it.
  if (closed) e.preventDefault();
});

function openDialMenu(e, dial, copy) {
  e.preventDefault();
  menuDialId = dial.id;
  const group = groupOf(dial.id);
  const fixed = locked(group);
  $('#dial-edit').textContent = t(copy || fixed ? 'copyToMyGroup' : 'edit');
  const canWide = isWideAllowed({
    inFolder: folderDialog.open && Boolean(e.currentTarget.closest('#folder-dialog')),
    fixed,
    onBoard: Boolean(e.currentTarget.closest('#board')),
  });
  const wideBtn = $('#dial-wide');
  wideBtn.hidden = !canWide;
  if (canWide) wideBtn.textContent = t(wideDialSet(state.settings.wideDials).has(dial.id) ? 'restoreSize' : 'enlargeDial');
  $('#dial-delete').hidden = fixed;
  const others = state.groups.filter((g) => g !== group && !locked(g));
  const moveList = $('#dial-move-list');
  moveList.replaceChildren(...(fixed ? [] : others).map((g) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', textContent: t('moveToGroup', g.name) });
    b.addEventListener('click', () => {
      dialMenu.hidePopover();
      const item = findDial(menuDialId);
      const to = state.groups.find((x) => x.id === g.id);
      if (!item || !to) return;
      if (hasAddress(to, item)) return showError(t('alreadyIn', to.name), true);
      moveDialAtomic(item.id, to.id);
    });
    return b;
  }));
  moveList.hidden = fixed || !others.length;
  openMenuAt(dialMenu, e);
}
$('#dial-open-tab').addEventListener('click', () => {
  const dial = findDial(menuDialId);
  dialMenu.hidePopover();
  if (dial) chrome.tabs.create({ url: dial.url, active: true });
});
$('#dial-copy-url').addEventListener('click', async () => {
  const dial = findDial(menuDialId);
  dialMenu.hidePopover();
  if (!dial) return;
  try {
    await navigator.clipboard.writeText(dial.url);
    showError(t('linkCopied'), true);
  } catch (err) {
    showError(err.message);
  }
});
$('#dial-edit').addEventListener('click', () => {
  const dial = findDial(menuDialId);
  dialMenu.hidePopover();
  if (dial) openDialDialog(dial, locked(groupOf(dial.id)));
});
$('#dial-wide').addEventListener('click', () => {
  const dial = findDial(menuDialId);
  dialMenu.hidePopover();
  if (!dial) return;
  const existingIds = new Set(state.groups.flatMap(dialsOf).map((d) => d.id));
  const res = toggleWideDial(state.settings.wideDials, dial.id, existingIds);
  if (res.limitReached) {
    showError(t('wideDialLimit', MAX_WIDE_DIALS), true);
    return;
  }
  if (!res.changed) return;
  const p = res.widened ? setSettingItem('wideDials', dial.id, true) : removeSettingItem('wideDials', dial.id);
  p.then(() => saveAndRender()).catch((err) => showError(err.message));
});
$('#dial-delete').addEventListener('click', async () => {
  const dial = findDial(menuDialId);
  dialMenu.hidePopover();
  if (!dial) return;
  const res = await removeNodesAtomic([dial.id]);
  offerUndo(t('deletedNamed', tidyTitle(dial.title) || hostOf(dial.url)), res.undoId ? { undoId: res.undoId } : null);
});

// Every dial of a folder, those of the folders in it included, in background tabs. Over fifteen first asks, so a
// mistaken click doesn't open a storm of tabs.
function openAllDials(folder) {
  const dials = dialsOf(folder);
  if (!dials.length) return;
  if (dials.length > 15 && !confirm(t('confirmOpenAll', plural(dials.length, 'nDials')))) return;
  for (const d of dials) chrome.tabs.create({ url: d.url, active: false });
}

function openFolderMenu(e, folder) {
  e.preventDefault();
  menuFolderId = folder.id;
  const fixed = locked(groupOf(folder.id));
  $('#folder-open-all').textContent = t('openAll', dialsOf(folder).length);
  $('#folder-menu-rename').hidden = fixed;
  $('#folder-menu-delete').hidden = fixed;
  openMenuAt(folderMenu, e);
}
$('#folder-open-all').addEventListener('click', () => {
  const folder = findFolder(menuFolderId);
  folderMenu.hidePopover();
  if (folder) openAllDials(folder);
});
$('#folder-menu-open').addEventListener('click', () => {
  const id = menuFolderId;
  folderMenu.hidePopover();
  if (findFolder(id)) openFolder(id);
});
$('#folder-menu-rename').addEventListener('click', () => {
  const id = menuFolderId;
  folderMenu.hidePopover();
  if (!findFolder(id)) return;
  openFolder(id);
  $('#folder-name').focus();
  $('#folder-name').select();
});
$('#folder-menu-delete').addEventListener('click', async () => {
  const folder = findFolder(menuFolderId);
  folderMenu.hidePopover();
  if (!folder) return;
  const res = await removeNodesAtomic([folder.id]);
  offerUndo(t('deletedNamed', folder.name), res.undoId ? { undoId: res.undoId } : null);
});

// ---------- folder ----------
// An open folder: its dials and folders over the page, its name to change at the top. A folder in it opens in its
// place, with a way back up to the one around it. Dragging a dial or folder out of it closes it, so it can be dropped
// in the group behind.
const folderDialog = $('#folder-dialog');
// One Escape closes a menu over the folder, not the folder under it. The browser's own Escape handling doesn't know
// the keydown already closed the menu, so the folder's cancel event asks about that just-closed menu too.
folderDialog.addEventListener('cancel', (e) => {
  if (dialMenu.matches(':popover-open') || folderMenu.matches(':popover-open') || menuEscapeKey) e.preventDefault();
});
let openFolderId = null; // by id, for the same reason as editingId

function openFolder(id) {
  openFolderId = id;
  if (!folderDialog.open) folderDialog.showModal();
  renderFolder();
}
function renderFolder() {
  const folder = findFolder(openFolderId);
  if (!folder) return folderDialog.close(); // emptied or deleted, here or elsewhere
  const fixed = locked(groupOf(folder.id));
  const up = folderOf(folder.id);
  $('#folder-up').hidden = !up;
  $('#folder-up-name').textContent = up?.name || '';
  $('#folder-name').value = folder.name;
  $('#folder-name').readOnly = fixed;
  const openAll = $('#folder-dialog-open-all');
  openAll.title = t('openAll', dialsOf(folder).length);
  openAll.setAttribute('aria-label', openAll.title);
  checkPicking();
  const still = fixed || Boolean(picking);
  $('#folder-grid').replaceChildren(...folder.dials.map((d) => (d.dials ? folderTile(d, !still) : dialTile(d, !still, fixed))));
  $('#folder-select').hidden = fixed;
  $('#folder-select').setAttribute('aria-pressed', String(Boolean(picking?.folder)));
  markPicked($('#folder-grid'), picking?.folder);
  showSelectBar(); // e.g. ended by going up to the folder around this one
}
$('#folder-up').addEventListener('click', () => { const up = folderOf(openFolderId); if (up) openFolder(up.id); });
$('#folder-dialog-open-all').addEventListener('click', () => {
  const folder = findFolder(openFolderId);
  if (folder) openAllDials(folder);
});
$('#folder-name').addEventListener('change', (e) => {
  const folder = findFolder(openFolderId);
  if (!folder) return;
  const name = e.target.value.trim() || t('folder');
  const g = groupOf(folder.id);
  if (g?.team) {
    patchTeamGroups(g.team, (groups) => {
      const findF = (list) => { for (const it of list || []) { if (it.dials && it.id === folder.id) return it; const f = it.dials && findF(it.dials); if (f) return f; } return null; };
      const f = findF(groups.find((x) => x.id === g.id)?.dials);
      if (f) f.name = name;
    }).then(() => render());
  } else {
    renameFolder(folder.id, name).then(() => saveAndRender()).catch((err) => showError(err.message));
  }
});
// Over the dimmed page around the folder, the dialog itself is what's under the pointer.
folderDialog.addEventListener('dragover', (e) => {
  const r = folderDialog.getBoundingClientRect();
  const outside = e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  if (dragId && outside) folderDialog.close();
});

folderDialog.addEventListener('close', () => {
  if (picking?.folder) { picking = null; render(); }
  for (const bar of [$('#select-bar'), $('#undo-bar')]) if (folderDialog.contains(bar)) $('#error').before(bar);
});

// ---------- Selection ----------
// Ticking dials and folders of one list, a group's or an open folder's, to delete or move them at once (select.js).
// `picking` says whose list ({ group } or { folder }, by id) and holds the ids ticked; it ends with an action, Done or
// Esc, and when that list leaves the screen (another group, the folder closed or another opened, words in the Search
// box). While it lasts a click on a tile ticks it, and nothing is dragged.
let picking = null;
const NEW_ITEM = '+'; // the "New group" and "New folder" choices; '+' is nobody's id
const pickList = () => (picking?.folder ? findFolder(picking.folder)?.dials : state.groups.find((g) => g.id === picking?.group)?.dials);
const ticked = () => [...picking.ids];

function startPicking(folder) {
  picking = { ...(folder ? { folder: openFolderId } : { group: activeGroup().id }), ids: new Set(), anchor: null };
  render();
}
function endPicking() {
  picking = null;
  render();
}
// Still on screen, and only what is still in the list ticked (another tab or computer may have changed it).
function checkPicking() {
  if (!picking) return;
  const list = pickList();
  const here = picking.folder ? folderDialog.open && openFolderId === picking.folder && list && !locked(groupOf(picking.folder))
    : !folderDialog.open && picking.group === activeGroup().id && !query.trim() && list && !locked(activeGroup());
  if (!here) { picking = null; return; }
  const ids = new Set(list.map((d) => d.id));
  for (const id of picking.ids) if (!ids.has(id)) picking.ids.delete(id);
}
function markPicked(grid, on) {
  grid.classList.toggle('selecting', Boolean(on));
  for (const li of grid.querySelectorAll(':scope > li[data-id]')) {
    const tile = li.querySelector('.tile');
    li.classList.toggle('picked', Boolean(on) && picking.ids.has(li.dataset.id));
    if (on) {
      tile.setAttribute('role', 'checkbox');
      tile.setAttribute('aria-checked', String(picking.ids.has(li.dataset.id)));
    } else {
      tile.removeAttribute('role');
      tile.removeAttribute('aria-checked');
    }
  }
}
// One tick on or off; with Shift, every one from the last ticked to this one on.
function pick(id, range) {
  const ids = pickList().map((d) => d.id);
  if (range && ids.includes(picking.anchor)) {
    const [a, b] = [ids.indexOf(picking.anchor), ids.indexOf(id)].sort((x, y) => x - y);
    for (const x of ids.slice(a, b + 1)) picking.ids.add(x);
  } else {
    if (!picking.ids.delete(id)) picking.ids.add(id);
    picking.anchor = id;
  }
  markPicked(picking.folder ? $('#folder-grid') : $('#grid'), true);
  showSelectBar();
}
for (const grid of [$('#grid'), $('#folder-grid')]) {
  const mine = () => picking && (grid.id === 'folder-grid') === Boolean(picking.folder);
  grid.addEventListener('click', (e) => {
    const li = e.target.closest('li[data-id]');
    if (!mine() || li?.parentElement !== grid) return;
    e.preventDefault();
    e.stopPropagation();
    pick(li.dataset.id, e.shiftKey);
  }, true);
  // Space ticks a dial as it does a folder (a button); Enter is a click
  grid.addEventListener('keydown', (e) => {
    if (mine() && e.key === ' ' && e.target.matches('a.tile')) { e.preventDefault(); pick(e.target.closest('li').dataset.id, e.shiftKey); }
  });
}
$('#select').addEventListener('click', () => (picking ? endPicking() : startPicking(false)));
$('#folder-select').addEventListener('click', () => (picking ? endPicking() : startPicking(true)));
$('#select-done').addEventListener('click', endPicking);
// Esc and Delete, unless a dialog over the list has the keys (naming a new group) or the cursor is in a field
document.addEventListener('keydown', (e) => {
  if (!picking || document.body.classList.contains('zen') || document.querySelector('dialog[open]:not(#folder-dialog)')) return;
  if (e.key === 'Escape' && headerMoreMenu.matches(':popover-open')) return; // that Escape is the menu's
  if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); endPicking(); }
  else if ((e.key === 'Delete' || e.key === 'Backspace') && !e.target.closest('input, textarea, select, [contenteditable]')) {
    e.preventDefault();
    $('#select-delete').click();
  }
}, true);

// The bar: how many are ticked, and what to do with them. In an open folder it is the folder's, at its foot.
function showSelectBar() {
  const bar = $('#select-bar');
  bar.hidden = !picking;
  if (!picking) return;
  if (picking.folder ? !folderDialog.contains(bar) : folderDialog.contains(bar)) (picking.folder ? folderDialog.append(bar) : $('#error').before(bar));
  const list = pickList() || [];
  const n = picking.ids.size;
  $('#select-count').textContent = plural(n, 'nSelected');
  $('#select-all').textContent = t(list.length && n === list.length ? 'selectNone' : 'selectAll');
  const label = (key) => Object.assign(new Option(t(key), ''), { disabled: true, hidden: true, selected: true });
  const here = picking.folder ? groupOf(picking.folder) : activeGroup();
  $('#select-move').replaceChildren(label('moveTo'),
    ...state.groups.filter((g) => g !== here && !locked(g)).map((g) => new Option(g.team ? `${g.name} · ${teamName(g)}` : g.name, g.id)),
    new Option(t('newGroupDots'), NEW_ITEM));
  // the folders in this list, those in them named after them ("Work / Docs"), but none ticked or inside one ticked
  const folders = (items, path) => items.filter((d) => d.dials && !picking.ids.has(d.id))
    .flatMap((f) => [new Option(path + f.name, f.id), ...folders(f.dials, `${path + f.name} / `)]);
  $('#select-folder').replaceChildren(label('putInFolder'), ...folders(list, ''), new Option(t('newFolder'), NEW_ITEM));
  $('#select-out').hidden = !picking.folder;
  for (const el of bar.querySelectorAll('.act')) el.disabled = !n;
}
$('#select-all').addEventListener('click', () => {
  const ids = pickList().map((d) => d.id);
  picking.ids = new Set(ids.every((id) => picking.ids.has(id)) ? [] : ids);
  markPicked(picking.folder ? $('#folder-grid') : $('#grid'), true);
  showSelectBar();
});
$('#select-delete').addEventListener('click', async () => {
  if (!picking?.ids.size) return;
  const ids = ticked();
  picking = null;
  const res = await removeNodesAtomic(ids);
  offerUndo(t('deletedItems', plural(res.count || ids.length, 'nItems')), res.undoId ? { undoId: res.undoId } : null);
});
$('#select-move').addEventListener('change', (e) => {
  const to = e.target.value;
  e.target.value = '';
  if (!picking?.ids.size || !to) return;
  if (to === NEW_ITEM) openGroupDialog(null, ticked());
  else moveTicked(ticked(), to);
});
async function moveTicked(ids, groupId, newGroup = false, newGroupName = '') {
  const target = state.groups.find((g) => g.id === groupId);
  const name = target?.name || newGroupName;
  picking = null;
  const fromGroup = ids.length ? groupOf(ids[0]) : null;
  if (fromGroup && !fromGroup.team && (target && !target.team || newGroup)) {
    const plan = planMoveTo(state, ids, groupId, { createGroup: newGroup, name: newGroupName });
    const res = plan.ops.length ? await commitOps(plan.ops, { op: 'moveTo' }) : { undoId: '' };
    offerUndo([plan.moved.length && t('movedItems', plural(plan.moved.length, 'nItems'), name),
      plan.kept.length && t('keptItems', plural(plan.kept.length, 'nItems'), name)].filter(Boolean).join(' '), res.undoId ? { undoId: res.undoId } : null);
    return;
  }
  const moved = [];
  const kept = [];
  for (const id of ids) {
    const item = listOf(id)?.find((d) => d.id === id);
    if (!item || !target) continue;
    if (hasAddress(target, item)) kept.push(item);
    else { await moveDialAtomic(id, groupId); moved.push(item); }
  }
  offerUndo([moved.length && t('movedItems', plural(moved.length, 'nItems'), name),
    kept.length && t('keptItems', plural(kept.length, 'nItems'), name)].filter(Boolean).join(' '), null);
}
$('#select-folder').addEventListener('change', async (e) => {
  const to = e.target.value;
  e.target.value = '';
  if (!picking?.ids.size || !to) return;
  const ids = ticked();
  const fresh = to === NEW_ITEM ? { id: uid(), name: t('folder') } : null;
  const plan = planPutInFolder(state, ids, fresh ? null : to, fresh);
  if (!plan.folder || !plan.ops.length) return;
  picking = null;
  const res = await commitOps(plan.ops, { op: 'putInFolder' });
  if (fresh) {
    openFolder(plan.folder.id);
    $('#folder-name').focus();
    $('#folder-name').select();
  }
  offerUndo(t('putIntoFolder', plural(plan.count, 'nItems'), plan.folder.name), res.undoId ? { undoId: res.undoId } : null);
});
$('#select-out').addEventListener('click', async () => {
  const folder = findFolder(picking?.folder);
  if (!picking?.ids.size || !folder) return;
  const plan = planTakeOutOfFolder(state, ticked());
  picking = null;
  const res = await commitOps(plan.ops, { op: 'takeOutOfFolder' });
  offerUndo(t('tookOutOfFolder', plural(plan.count, 'nItems'), folder.name), res.undoId ? { undoId: res.undoId } : null);
});

// What was just done, with a way back for a few seconds (none when `record` is null). Over an open folder it is shown
// in it: the page behind can't be clicked then.
let undoTimer;
let undoRecord = null;
function offerUndo(message, record, ms = 8000, onCommit = null) {
  if (!message) return;
  const bar = $('#undo-bar');
  undoRecord = record;
  bar.querySelector('span').textContent = message;
  bar.querySelector('button').hidden = !record;
  const host = [folderDialog, $('#bookmark-import-dialog'), settingsDialog, drawer].find((dialog) => dialog.open);
  if (host) host.append(bar);
  else $('#error').before(bar);
  bar.hidden = false;
  clearTimeout(undoTimer);
  undoTimer = setTimeout(() => { bar.hidden = true; undoRecord = null; onCommit?.(); }, ms);
}
$('#undo-bar button').addEventListener('click', async () => {
  const record = undoRecord;
  $('#undo-bar').hidden = true;
  undoRecord = null;
  clearTimeout(undoTimer);
  if (!record) return;
  if (record.kind === 'removeWidget' && (state.settings.widgets || []).length >= MAX_WIDGETS) {
    showError(t('widgetLimit', MAX_WIDGETS), true);
    return;
  }
  if (record.undoId) {
    await repoUndo(record.undoId).catch((err) => showError(err.message));
    if (record.timer && record.widget?.id) widgetsApi.restoreTimer(record.widget.id, record.timer);
    refreshState();
    render();
    shareLook();
    return;
  }
  if (record.todoRepeat) {
    const todo = todoById(record.todoRepeat);
    if (todo) upsertTodo({ id: todo.id, due: record.prevDue }).then(() => saveAndRender()).catch((err) => showError(err.message));
  }
});

function noMatch(message = searchNoMatchText(), tag = 'li') {
  const li = document.createElement(tag);
  li.className = 'empty';
  const text = document.createElement('p');
  text.textContent = message;
  li.append(text);
  return li;
}

function addTile() {
  const add = document.createElement('li');
  add.className = 'add';
  const addBtn = document.createElement('button');
  addBtn.className = 'tile add-tile';
  const plus = document.createElement('span');
  plus.className = 'add-plus'; // not .plus: that is the settings' boxes (Unlock, Drive)
  plus.append(icon('i-plus'));
  addBtn.append(plus, t('addSite'));
  addBtn.addEventListener('click', () => openDialDialog(null));
  add.append(addBtn);
  return add;
}

function welcomePresets() {
  const wrap = document.createElement('div');
  wrap.className = 'welcome-presets';
  wrap.setAttribute('role', 'group');
  wrap.setAttribute('aria-label', t('lookPresets'));
  const label = document.createElement('span');
  label.className = 'welcome-presets-label';
  label.textContent = t('welcomeLookLabel');
  wrap.append(label);
  const current = activePreset(state.settings);
  for (const [id, key] of [['frosted', 'presetFrosted'], ['glass', 'presetGlass'], ['night', 'presetNight'], ['board', 'presetBoard']]) {
    const pill = document.createElement('button');
    pill.type = 'button';
    pill.className = 'welcome-preset';
    pill.dataset.preset = id;
    pill.setAttribute('aria-pressed', String(id === current));
    const img = new Image();
    img.className = 'welcome-preset-img';
    img.src = `presets/${id}.webp`;
    img.alt = '';
    img.width = 66;
    img.height = 40;
    img.draggable = false;
    const text = document.createElement('span');
    text.textContent = t(key);
    pill.append(img, text);
    pill.addEventListener('click', () => {
      const preset = presetById(id);
      if (!preset) return;
      const patch = { ...preset.settings, ...(state.settings.titlePlace && { titlePlace: 'inside' }) };
      commitSettings(patch).then(syncLookControls);
    });
    wrap.append(pill);
  }
  return wrap;
}

// An empty group: a welcome on first run, otherwise a word about this group.
let topSitesCardNote = ''; // the last most-visited answer shown in the empty card, kept over the save's re-renders
const starterSelectedKeys = new Set(); // kept over look-preset re-renders, emptied once the picks are added
const starterPicked = () => starterSites(packLanguage())
  .filter((site) => starterSelectedKeys.has(site.key))
  .map((site) => ({ url: site.url, title: site.name }));

function updateStarterPrimary(primary) {
  const picked = starterSelectedKeys.size;
  primary.textContent = picked ? t('addPicked', plural(picked, 'nSites')) : t('starterBrowseSites');
}

function starterGrid(primary) {
  const grid = document.createElement('div');
  grid.className = 'starter-grid';
  grid.setAttribute('role', 'group');
  grid.setAttribute('aria-label', t('popularSites'));
  for (const site of starterSites(packLanguage())) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'starter-item';
    item.dataset.key = site.key;
    item.setAttribute('aria-pressed', String(starterSelectedKeys.has(site.key)));
    const img = new Image();
    img.alt = '';
    img.width = 36;
    img.height = 36;
    img.draggable = false;
    img.src = chrome.runtime.getURL(site.icon);
    const name = document.createElement('span');
    name.className = 'starter-item-name';
    name.textContent = site.name;
    const check = document.createElement('span');
    check.className = 'starter-check';
    check.append(icon('i-check'));
    item.append(img, name, check);
    item.addEventListener('click', () => {
      if (starterSelectedKeys.has(site.key)) starterSelectedKeys.delete(site.key);
      else starterSelectedKeys.add(site.key);
      item.setAttribute('aria-pressed', String(starterSelectedKeys.has(site.key)));
      updateStarterPrimary(primary);
    });
    grid.append(item);
  }
  return grid;
}

// Shown only while tabs may be read: without the grant nothing is counted and nothing is offered in its place.
async function refreshStarterOrganize(button) {
  if (!chrome.tabs?.query) return;
  if (!await hasCoreTabs()) {
    button.hidden = true;
    return;
  }
  try {
    const current = chrome.tabs.getCurrent ? await chrome.tabs.getCurrent() : null;
    const tabs = await chrome.tabs.query({ currentWindow: true });
    const list = firstRunOrganizableTabs(tabs, current?.id);
    const show = list.length >= FIRST_RUN_ORGANIZE_MIN && cachedStacks().length === 0;
    if (show) button.textContent = t('whatsNewOrganizeNow', String(list.length));
    button.hidden = !show;
  } catch {
    button.hidden = true;
  }
}

async function starterPrimaryClick() {
  if (!starterSelectedKeys.size) {
    openDialDialog(null, false, '', { openCatalog: true });
    return;
  }
  const picked = starterPicked();
  const added = await addSitesAtomic(activeGroup().id, picked);
  if (!added) return;
  starterSelectedKeys.clear();
  render();
}

function welcome() {
  const li = document.createElement('li');
  li.className = 'empty';
  const first = !countDials(state);
  const openImportSettings = () => {
    $('#open-settings').click();
    showTab('data');
  };
  if (!first) {
    const heading = document.createElement('h2');
    heading.textContent = t('emptyGroupTitle');
    const text = document.createElement('p');
    text.textContent = t('emptyGroupText');
    const importLink = document.createElement('button');
    importLink.className = 'link-btn';
    importLink.textContent = t('importFromOther');
    importLink.addEventListener('click', openImportSettings);
    const top = document.createElement('button');
    top.className = 'btn';
    top.textContent = t('addYourMostVisited');
    top.addEventListener('click', addTopSites);
    const add = document.createElement('button');
    add.className = 'btn secondary';
    add.textContent = t('addSite');
    add.addEventListener('click', () => openDialDialog(null));
    const row = document.createElement('div');
    row.className = 'row';
    row.append(top, add);
    li.append(heading, text, row, importLink);
    if (topSitesCardNote) {
      const note = document.createElement('p');
      note.className = 'status most-visited-status';
      note.setAttribute('role', 'status');
      note.setAttribute('aria-live', 'polite');
      note.textContent = topSitesCardNote;
      li.append(note);
    }
    return li;
  }

  li.classList.add('empty-first');
  const mainCol = document.createElement('div');
  mainCol.className = 'welcome-main';
  const mainHeading = document.createElement('h2');
  mainHeading.textContent = t('welcomePickSites');
  const primary = document.createElement('button');
  primary.id = 'starter-primary';
  primary.className = 'btn';
  updateStarterPrimary(primary);
  primary.addEventListener('click', starterPrimaryClick);
  const organize = document.createElement('button');
  organize.id = 'starter-organize';
  organize.className = 'btn secondary';
  organize.hidden = true;
  organize.addEventListener('click', () => workspaceApi.organizeCurrentWindow());
  const row = document.createElement('div');
  row.className = 'row';
  row.append(primary, organize);
  mainCol.append(mainHeading, starterGrid(primary), row);
  refreshStarterOrganize(organize);

  const sideCol = document.createElement('div');
  sideCol.className = 'welcome-side';
  const sideHeading = document.createElement('h2');
  sideHeading.textContent = t('welcomeBringTitle');
  const importOther = document.createElement('button');
  importOther.type = 'button';
  importOther.className = 'btn secondary';
  importOther.textContent = t('importFromOther');
  importOther.addEventListener('click', openImportSettings);
  const browserImport = document.createElement('button');
  browserImport.type = 'button';
  browserImport.className = 'btn secondary';
  browserImport.textContent = t('bookmarksImportButton');
  browserImport.addEventListener('click', openBookmarkImport);
  const mostVisited = document.createElement('button');
  mostVisited.type = 'button';
  mostVisited.className = 'btn secondary';
  mostVisited.textContent = t('addYourMostVisited');
  mostVisited.addEventListener('click', addTopSites);
  sideCol.append(sideHeading, importOther, browserImport, mostVisited);
  if (topSitesCardNote) {
    const note = document.createElement('p');
    note.className = 'status most-visited-status';
    note.setAttribute('role', 'status');
    note.setAttribute('aria-live', 'polite');
    note.textContent = topSitesCardNote;
    sideCol.append(note);
  }

  li.append(mainCol, sideCol, welcomePresets());
  return li;
}


// ---------- in-place appearance settings ----------
// A small gear beside the clock, the weather and the Search box. It takes no room: positioned over the hero only
// while its control is pointed at or focused, and never on touch screens or in Zen mode (the CSS hides it there).
const inlineSettingTargets = { clock: '#clock', date: '#date', weather: '#weather', search: '#search-box' };
const inlineSettingControls = {
  clock: { controls: ['#clock-on', '#clock-format-field'], focus: '#clock-on' },
  date: { controls: ['#date-on'], focus: '#date-on' },
  weather: { controls: ['#weather-on', '#weather-set'], focus: '#weather-on' },
  search: { controls: ['#search-on'], focus: '#search-on' },
};
const inlineSettingButtons = [...document.querySelectorAll('.inline-settings')];

function placeInlineSettings() {
  const hero = document.querySelector('.hero');
  const heroBox = hero.getBoundingClientRect();
  for (const button of inlineSettingButtons) {
    const target = document.querySelector(inlineSettingTargets[button.dataset.inlineSettings]);
    const show = target && !target.hidden && !hero.hidden && !document.body.classList.contains('zen');
    button.hidden = !show;
    if (!show) {
      button.classList.remove('near');
      continue;
    }
    let box = target.getBoundingClientRect();
    if (target.id === 'clock' || target.id === 'date') { // the <p> is as wide as the page; its text is not
      const range = document.createRange();
      range.selectNodeContents(target);
      box = range.getBoundingClientRect();
    }
    const gap = 8;
    const width = button.offsetWidth || 28;
    const viewport = document.documentElement.clientWidth;
    const farthest = Math.max(gap, viewport - gap - width);
    const inside = (x) => Math.min(Math.max(x, gap), farthest);
    button.style.top = `${box.top - heroBox.top + box.height / 2}px`;
    if (rtl()) {
      const x = inside(box.left - gap - width);
      button.style.left = '';
      button.style.right = `${heroBox.right - x - width}px`;
    } else {
      const x = inside(box.right + gap);
      button.style.right = '';
      button.style.left = `${x - heroBox.left}px`;
    }
  }
}

for (const button of inlineSettingButtons) {
  const target = document.querySelector(inlineSettingTargets[button.dataset.inlineSettings]);
  let hideTimer = null;
  let flashTimer = null;
  const show = () => {
    clearTimeout(hideTimer);
    if (!button.hidden) button.classList.add('near');
  };
  const hide = () => {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => button.classList.remove('near'), 120);
  };
  for (const el of [target, button]) {
    el.addEventListener('pointerenter', show);
    el.addEventListener('pointerleave', hide);
    el.addEventListener('focusin', show);
    el.addEventListener('focusout', hide);
  }
  button.addEventListener('click', () => {
    const spec = inlineSettingControls[button.dataset.inlineSettings];
    $('#open-settings').click();
    showTab('look');
    const control = $(spec.focus);
    control.scrollIntoView({ block: 'center' });
    control.focus({ preventScroll: true });
    if (calm.matches) return; // reduced motion: focus only, no flash
    const flashing = [...new Set(spec.controls
      .map((sel) => $(sel))
      .filter((el) => el && !el.hidden)
      .map((el) => el.closest('label') || el)
      .filter((el) => !el.hidden))];
    clearTimeout(flashTimer);
    for (const el of flashing) {
      el.classList.remove('settings-flash');
      void el.offsetWidth; // a second click starts the flash again
      el.classList.add('settings-flash');
    }
    flashTimer = setTimeout(() => flashing.forEach((el) => el.classList.remove('settings-flash')), 1500);
  });
}

// ---------- Search box ----------
// What's typed in it; the page can't put the cursor there on opening (the browser gives it to the address bar).
let query = '';
let searchHit = -1;
const searchInput = $('#search');
const engineButton = $('#search-engine-btn');
const engineMenu = $('#search-engine-menu');
const engineDialog = $('#engine-dialog');
const engineForm = $('#engine-form');
const engineError = $('#engine-error');
const searchHits = () => {
  const dropHits = [
    ...document.querySelectorAll('#suggest-best-row a'),
    ...document.querySelectorAll('#suggest-more-dials a'),
    ...document.querySelectorAll('#search-extra a'),
    ...document.querySelectorAll('#suggest-web-row a'),
    ...document.querySelectorAll('#suggest-list a'),
  ].filter((a) => a.getClientRects().length);
  if (suggestUiActive()) return dropHits;
  return [...document.querySelectorAll('#grid a.tile, #board a.item'), ...dropHits].filter((a) => a.getClientRects().length);
};

const customEngines = () => Array.isArray(state.settings.searchEngines) ? state.settings.searchEngines : [];
const currentEngines = () => enginesFor(uiLanguage(), customEngines());
const engineList = currentEngines;
const activeSearchEngine = () => resolveEngine(state.settings.searchEngine, uiLanguage(), customEngines());
const engineDisplayName = (engine) => engine.id === DEFAULT_ENGINE ? t('searchEngineDefault') : engine.name;
const isCustomEngine = (engine) => engine.id.startsWith('custom-');
// A quick prefix (`g react`, `gh tabdial`) chooses an engine only for this text, never the setting. What follows the
// prefix is the search text everywhere: filtering the page, Enter, the round search button and the extra local results.
const prefixMatch = () => matchEnginePrefix(query, currentEngines());
const effectiveQuery = () => prefixMatch()?.query ?? query;
const effectiveEngine = () => prefixMatch()?.engine ?? activeSearchEngine();
function searchNoMatchText() {
  const engine = effectiveEngine();
  return engine.id === DEFAULT_ENGINE ? t('searchNoMatch') : t('searchNoMatchEngine', engineDisplayName(engine));
}

const SVG_NS = 'http://www.w3.org/2000/svg';
function svgPart(name, attrs = {}) {
  const el = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  return el;
}
function badgeSvg(engine) {
  const meta = engineBadge(engine);
  const svg = svgPart('svg', { viewBox: '0 0 18 18', 'aria-hidden': 'true', class: 'engine-badge-svg' });
  svg.append(svgPart('circle', { cx: 9, cy: 9, r: 8.5, fill: meta.color }));
  if (meta.icon === 'search') {
    svg.append(svgPart('circle', { cx: 8, cy: 8, r: 3.1, fill: 'none', stroke: '#fff', 'stroke-width': 1.8 }),
      svgPart('line', { x1: 10.5, y1: 10.5, x2: 13.2, y2: 13.2, stroke: '#fff', 'stroke-width': 1.8, 'stroke-linecap': 'round' }));
  } else if (meta.icon === 'play') {
    svg.append(svgPart('path', { d: 'M7 5.2v7.6l6.2-3.8z', fill: '#fff' }));
  } else {
    const text = svgPart('text', {
      x: 9, y: 9.3, 'text-anchor': 'middle', 'dominant-baseline': 'middle', fill: '#fff',
      'font-family': 'system-ui, sans-serif', 'font-size': meta.scale ? 9.5 * meta.scale : meta.text.length > 1 ? 7.8 : 9.5, 'font-weight': 700,
    });
    text.textContent = meta.text;
    svg.append(text);
  }
  return svg;
}

function drawSearchEngine() {
  const prefixed = prefixMatch();
  const engine = prefixed?.engine || activeSearchEngine();
  $('#search-engine-icon').replaceChildren(badgeSvg(engine));
  engineButton.classList.toggle('prefixed', Boolean(prefixed));
  const name = engineDisplayName(engine);
  const choose = prefixed ? `${t('searchWith', name)} · ${prefixed.engine.keyword}` : `${t('searchEngineChoose')}: ${name}`;
  engineButton.title = choose;
  engineButton.setAttribute('aria-label', choose);
  const web = $('#search-web-btn');
  web.hidden = !effectiveQuery().trim();
  web.title = t('searchWith', name);
  web.setAttribute('aria-label', web.title);
}

function engineFocusable() {
  return [...engineMenu.querySelectorAll('button')].filter((b) => !b.hidden && b.getClientRects().length);
}

function drawEngineMenu() {
  const active = activeSearchEngine();
  const rows = engineList().map((engine) => {
    const option = document.createElement('button');
    option.type = 'button';
    option.className = 'engine-option';
    option.dataset.engine = engine.id;
    option.setAttribute('role', 'menuitemradio');
    option.setAttribute('aria-checked', String(engine.id === active.id));
    const name = document.createElement('span');
    name.className = 'engine-name';
    name.textContent = engineDisplayName(engine);
    option.append(badgeSvg(engine), name);
    option.addEventListener('click', () => chooseEngine(engine.id));
    if (!isCustomEngine(engine)) return option;
    const row = document.createElement('div');
    row.className = 'engine-custom-row';
    row.setAttribute('role', 'none');
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'engine-remove';
    remove.setAttribute('role', 'menuitem');
    const removeLabel = t('searchEngineRemove', engine.name);
    remove.title = removeLabel;
    remove.setAttribute('aria-label', removeLabel);
    remove.append(icon('i-close'));
    remove.addEventListener('click', () => removeCustomEngine(engine));
    row.append(option, remove);
    return row;
  });
  const full = engineList().filter(isCustomEngine).length >= MAX_CUSTOM_ENGINES;
  const showSuggestRow = active.id === DEFAULT_ENGINE || isSuggestSupported(active.id);
  const suggestRule = document.createElement('hr');
  suggestRule.hidden = !showSuggestRow;
  const suggestRow = document.createElement('button');
  suggestRow.type = 'button';
  suggestRow.id = 'search-engine-suggest';
  suggestRow.hidden = !showSuggestRow;
  suggestRow.setAttribute('role', 'menuitemcheckbox');
  suggestRow.setAttribute('aria-checked', String(active.id !== DEFAULT_ENGINE && suggestState.on && isSuggestAllowed(suggestState, active.id)));
  const suggestLabel = document.createElement('span');
  suggestLabel.className = 'engine-name';
  suggestLabel.textContent = t('searchSuggestToggle');
  suggestRow.append(icon('i-search'), suggestLabel);
  suggestRow.addEventListener('click', () => toggleSuggestFromMenu(active));
  const rule = document.createElement('hr');
  rule.hidden = full;
  const add = document.createElement('button');
  add.type = 'button';
  add.id = 'search-engine-add';
  add.hidden = full;
  add.setAttribute('role', 'menuitem');
  const addText = document.createElement('span');
  addText.textContent = t('searchEngineAdd');
  add.append(icon('i-plus'), addText);
  add.addEventListener('click', () => {
    engineMenu.hidePopover();
    openEngineDialog();
  });
  engineMenu.replaceChildren(...rows, suggestRule, suggestRow, rule, add);
}

function positionEngineMenu() {
  const r = engineButton.getBoundingClientRect();
  const [w, h] = [engineMenu.offsetWidth, engineMenu.offsetHeight];
  const start = rtl() ? innerWidth - r.right : r.left;
  const inlineStart = Math.max(8, Math.min(start, Math.max(8, innerWidth - w - 8)));
  const below = r.bottom + 4;
  const above = r.top - 4 - h;
  let top = below + h <= innerHeight - 8 || above < 8 ? below : above;
  top = Math.max(8, Math.min(top, Math.max(8, innerHeight - h - 8)));
  engineMenu.style.setProperty('inset-inline-start', `${inlineStart}px`);
  engineMenu.style.top = `${top}px`;
}

function focusEngineChoice() {
  const current = engineMenu.querySelector(`[data-engine="${CSS.escape(activeSearchEngine().id)}"]`);
  (current || engineFocusable()[0])?.focus();
}

let enterEngineMenu = false;
function openEngineMenu(enter = false) {
  enterEngineMenu = enter;
  drawEngineMenu();
  if (!engineMenu.matches(':popover-open')) engineMenu.showPopover();
  else {
    positionEngineMenu();
    if (enter) focusEngineChoice();
  }
}
engineButton.addEventListener('click', (e) => {
  enterEngineMenu = e.detail === 0;
  drawEngineMenu();
  engineButton.focus(); // a mouse click can leave focus on the page; the arrows below still open into the menu
});
engineButton.addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowDown') return;
  e.preventDefault();
  openEngineMenu(true);
});
engineMenu.addEventListener('beforetoggle', (e) => { if (e.newState === 'open') drawEngineMenu(); });
engineMenu.addEventListener('toggle', (e) => {
  const open = e.newState === 'open';
  engineButton.setAttribute('aria-expanded', String(open));
  if (!open) return;
  positionEngineMenu();
  if (enterEngineMenu) focusEngineChoice();
  enterEngineMenu = false;
});
engineMenu.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    engineMenu.hidePopover();
    searchInput.focus();
    return;
  }
  if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
  const items = engineFocusable();
  if (!items.length) return;
  const now = items.indexOf(document.activeElement);
  const next = e.key === 'Home' ? items[0] : e.key === 'End' ? items[items.length - 1]
    : items[(now + (e.key === 'ArrowUp' ? -1 : 1) + items.length) % items.length];
  e.preventDefault();
  next.focus();
});

function chooseEngine(id) {
  const engine = resolveEngine(id, uiLanguage(), customEngines());
  const askOrigin = shouldAskOnEnginePick(suggestState, engine.id);
  const originPattern = askOrigin ? suggestOrigin(engine.id) : '';
  const asked = originPattern ? chrome.permissions.request({ origins: [originPattern], ...(askFirefox && SUGGEST_DATA) }) : null; // first: within the click
  commitSettings({ searchEngine: engine.id });
  engineMenu.hidePopover();
  searchInput.focus();
  if (asked) {
    Promise.resolve(asked).then((ok) => ok === true, () => false).then(async (ok) => {
      const next = await updateSuggestStorage((latest) => (
        ok ? withSuggestAllowed(latest, engine.id) : withSuggestRefused(latest, engine.id)
      ));
      if (!ok) {
        if (!next.on) { hideSuggest(); await releaseUnusedSuggestOrigins(); }
        else hideSuggestResults();
        return;
      }
      if (!next.on) {
        hideSuggest();
        await releaseUnusedSuggestOrigins();
        return;
      }
      scheduleSuggest(true);
    });
  } else {
    scheduleSuggest(true);
    mendSuggest().catch(() => {});
  }
}

function removeCustomEngine(engine) {
  const focusAt = engineFocusable().indexOf(document.activeElement);
  const nextEngines = customEngines().filter((item) => item.id !== engine.id);
  const patch = { searchEngines: nextEngines };
  if (state.settings.searchEngine === engine.id) patch.searchEngine = DEFAULT_ENGINE;
  commitSettings(patch);
  if (!engineMenu.matches(':popover-open')) return;
  drawEngineMenu();
  const items = engineFocusable();
  if (focusAt >= 0 && items.length) items[Math.min(focusAt, items.length - 1)].focus();
}

function openEngineDialog() {
  engineForm.reset();
  engineError.hidden = true;
  engineDialog.showModal();
  engineForm.elements.name.focus();
}

for (const input of [engineForm.elements.name, engineForm.elements.url, engineForm.elements.keyword]) input.addEventListener('input', () => { engineError.hidden = true; });
engineForm.addEventListener('submit', (e) => {
  e.preventDefault();
  let id = '';
  do { id = `custom-${uid()}`; } while (customEngines().some((engine) => engine.id === id));
  const engine = normalizeCustomEngine(engineForm.elements.name.value, engineForm.elements.url.value, id, engineForm.elements.keyword.value);
  if (!engine || engineList().filter(isCustomEngine).length >= MAX_CUSTOM_ENGINES) {
    engineError.textContent = t('searchEngineUrlInvalid');
    engineError.hidden = false;
    return;
  }
  commitSettings({ searchEngines: [...customEngines(), engine], searchEngine: engine.id });
  engineDialog.close('save');
  searchInput.focus();
});

const searchDisposition = () => (state.settings.openNewTab === true ? 'newForegroundTab' : 'currentTab');
async function searchTheWeb(disposition = searchDisposition()) {
  try {
    await searchWeb(effectiveQuery(), effectiveEngine(), disposition);
  } catch (err) {
    showError(err.message);
  }
}
$('#search-web-btn').addEventListener('click', (e) => {
  if (query.trim()) searchTheWeb(e.ctrlKey || e.metaKey ? 'newForegroundTab' : searchDisposition());
});

function clearSearchHit() {
  searchHit = -1;
  searchInput.removeAttribute('aria-activedescendant');
  for (const a of document.querySelectorAll('.search-active')) a.classList.remove('search-active');
  for (const a of document.querySelectorAll('[id^="search-hit-"]')) a.removeAttribute('id');
  syncDefaultSearchHighlight();
}
function moveSearchHit(step) {
  const hits = searchHits();
  if (!query.trim() || !hits.length) { clearSearchHit(); return false; }
  const prev = searchHit;
  clearSearchHit();
  searchHit = prev < 0 ? (step > 0 ? 0 : hits.length - 1) : (prev + step + hits.length) % hits.length;
  hits.forEach((a, i) => { a.id = `search-hit-${i}`; });
  const hit = hits[searchHit];
  hit.classList.add('search-active');
  hit.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  searchInput.setAttribute('aria-activedescendant', hit.id);
  syncDefaultSearchHighlight();
  return true;
}
function topSearchPlan(q = effectiveQuery()) {
  const list = searchBoxList(state.groups, activeGroup().id);
  const workspaceView = document.body.dataset.homeView === 'workspace';
  const stackTarget = workspaceView ? workspaceApi.topSearchTarget(q) : null;
  const dial = bestDialMatch(list, q);
  const extra = extraFor === q.trim() ? extraResults[0] || null : null;
  const plan = enterPlan({ workspaceView, stackTarget, dial, extra });
  return { plan, stackTarget, dial, extra, list };
}
// Extra local matches under the box: open tabs, bookmarks and history the user has already allowed the page to read.
// Dials stay in the grid; this list is only the other kinds unifiedSearch finds (jump.js). Reading the sources waits a
// beat after the last key, so typing doesn't ask for the whole bookmark tree on every letter.
const searchDrop = $('#search-drop');
const suggestBestRow = $('#suggest-best-row');
const suggestMoreDials = $('#suggest-more-dials');
const extraBox = $('#search-extra');
const suggestWebRow = $('#suggest-web-row');
const suggestSep = $('#suggest-sep');
const suggestList = $('#suggest-list');
const suggestOffer = $('#suggest-offer');
const suggestFoot = $('#suggest-foot');
const suggestCache = createSuggestCache(40);
let extraResults = [];
let extraFor = ''; // the words extraResults were found for
let extraTimer = null;
let extraAsk = 0;
let suggestTimer = null;
let suggestAbort = null;
let suggestAsk = 0;
let suggestComposing = false;
let suggestOfferForced = false;
let offerCountedThisLoad = false;
async function updateSuggestStorage(updater) {
  const got = await chrome.storage.local.get('suggest').catch(() => ({}));
  const latest = normalizeSuggestState(got?.suggest);
  const next = normalizeSuggestState(updater(latest));
  suggestState = next;
  await chrome.storage.local.set({ suggest: next }).catch(() => {});
  return next;
}
function suggestUiActive() {
  return Boolean(state.settings.searchBox !== false)
    && (!suggestOffer.hidden || !suggestWebRow.hidden || !suggestList.hidden || !suggestFoot.hidden);
}
function syncDefaultSearchHighlight() {
  for (const el of document.querySelectorAll('.search-default-active')) el.classList.remove('search-default-active');
  if (searchHit >= 0 || !suggestUiActive()) return;
  const text = effectiveQuery().trim();
  if (!text) return;
  const { plan } = topSearchPlan(text);
  const target = plan === 'dial' || plan === 'stack' ? suggestBestRow.querySelector('a')
    : plan === 'extra' ? extraBox.querySelector('a[data-extra-index="0"]')
      : suggestWebRow.querySelector('a');
  target?.classList.add('search-default-active');
}
function appendHighlightedText(container, text, queryText) {
  for (const part of highlightMatchParts(text, queryText)) {
    if (part.match) {
      const strong = document.createElement('strong');
      strong.textContent = part.text;
      container.append(strong);
    } else {
      container.append(part.text);
    }
  }
}
function renderSuggestBestRow() {
  const text = effectiveQuery().trim();
  if (!text || !suggestUiActive()) {
    suggestBestRow.hidden = true;
    suggestBestRow.replaceChildren();
    suggestMoreDials.hidden = true;
    suggestMoreDials.replaceChildren();
    syncDefaultSearchHighlight();
    return;
  }
  const { plan, stackTarget, dial, list } = topSearchPlan(text);
  // When plan is 'extra', extraResults[0] is already the first row of #search-extra right below; avoid duplicating it.
  if (plan !== 'dial' && plan !== 'stack') {
    suggestBestRow.hidden = true;
    suggestBestRow.replaceChildren();
    suggestMoreDials.hidden = true;
    suggestMoreDials.replaceChildren();
    syncDefaultSearchHighlight();
    return;
  }
  const prevBestActive = suggestBestRow.querySelector('a.search-active')?.href || '';
  const prevMoreActive = suggestMoreDials.querySelector('a.search-active')?.href || '';
  const makeDialRow = (entry, isBest) => {
    const d = entry.dial || entry;
    const title = tidyTitle(d.title) || hostOf(d.url) || d.url;
    const a = document.createElement('a');
    a.href = d.url;
    if (isBest) a.dataset.suggestBest = 'dial';
    else a.dataset.suggestDial = '1';
    const label = document.createElement('span');
    label.className = 'suggest-row-text';
    appendHighlightedText(label, title, text);
    a.append(tabIcon(d.url, d.title), label);
    if (isBest) {
      const hint = document.createElement('span');
      hint.className = 'suggest-best-hint';
      hint.textContent = t('searchSuggestYourSite');
      a.append(hint);
    }
    a.addEventListener('click', (e) => {
      e.preventDefault();
      openUrl(d.url, e.ctrlKey || e.metaKey ? 'newForegroundTab' : searchDisposition());
    });
    return a;
  };
  let bestUrl = '';
  if (plan === 'dial') {
    bestUrl = (dial.dial || dial).url;
    suggestBestRow.replaceChildren(makeDialRow(dial, true));
  } else {
    const a = document.createElement('a');
    const label = document.createElement('span');
    label.className = 'suggest-row-text';
    const hint = document.createElement('span');
    hint.className = 'suggest-best-hint';
    const title = stackTarget.title || hostOf(stackTarget.url) || stackTarget.url;
    a.href = stackTarget.url;
    a.dataset.suggestBest = 'stack';
    appendHighlightedText(label, title, text);
    hint.textContent = t('searchSourceStack');
    a.append(tabIcon(stackTarget.url, stackTarget.title), label, hint);
    a.addEventListener('click', (e) => {
      e.preventDefault();
      workspaceApi.topSearchTarget(text, { open: true });
    });
    suggestBestRow.replaceChildren(a);
  }
  suggestBestRow.hidden = false;
  // Show up to 3 other matching dials right below the best match so arrow keys can still reach them.
  const more = matching(list, text).filter((entry) => (entry.dial || entry).url !== bestUrl).slice(0, 3);
  if (more.length) {
    suggestMoreDials.replaceChildren(...more.map((entry) => {
      const li = document.createElement('li');
      li.append(makeDialRow(entry, false));
      return li;
    }));
    suggestMoreDials.hidden = false;
  } else {
    suggestMoreDials.hidden = true;
    suggestMoreDials.replaceChildren();
  }
  if (searchHit >= 0) {
    if (prevBestActive && suggestBestRow.querySelector('a')?.href === prevBestActive) suggestBestRow.querySelector('a').classList.add('search-active');
    else if (prevMoreActive) {
      const match = [...suggestMoreDials.querySelectorAll('a')].find((el) => el.href === prevMoreActive);
      match?.classList.add('search-active');
    }
  }
  syncDefaultSearchHighlight();
}
function syncSearchDrop() {
  const boxHidden = state.settings.searchBox === false;
  const anyVisible = !boxHidden && [suggestBestRow, suggestMoreDials, extraBox, suggestWebRow, suggestList, suggestOffer, suggestFoot].some((el) => !el.hidden);
  searchDrop.hidden = !anyVisible;
}
function hideSearchExtra() {
  clearTimeout(extraTimer);
  extraTimer = null;
  extraAsk += 1;
  extraResults = [];
  extraFor = '';
  extraBox.hidden = true;
  extraBox.replaceChildren();
  renderSuggestBestRow();
  syncSearchDrop();
}
function cancelSuggestFetch() {
  clearTimeout(suggestTimer);
  suggestTimer = null;
  suggestAsk += 1;
  if (suggestAbort) {
    suggestAbort.abort();
    suggestAbort = null;
  }
}
function hideSuggestOffer() {
  suggestOffer.hidden = true;
  suggestOffer.replaceChildren();
  renderSuggestBestRow();
  syncSearchDrop();
}
function hideSuggestResults() {
  cancelSuggestFetch();
  suggestWebRow.hidden = true;
  suggestWebRow.replaceChildren();
  suggestSep.hidden = true;
  suggestList.hidden = true;
  suggestList.replaceChildren();
  suggestFoot.hidden = true;
  suggestFoot.replaceChildren();
  renderSuggestBestRow();
  syncSearchDrop();
}
function hideSuggest() {
  suggestOfferForced = false;
  hideSuggestOffer();
  hideSuggestResults();
}
function activeSuggestOrigin() {
  const id = activeSearchEngine().id;
  return suggestState.on && isSuggestAllowed(suggestState, id) ? suggestOrigin(id) : '';
}
// Give back the access of the engines no longer asked for suggestions: all of them once suggestions are off, and in
// Firefox the consent to send search terms, which nothing else uses.
async function releaseUnusedSuggestOrigins() {
  const [webdav, got, allUrlsHeld] = await Promise.all([
    getWebDav().catch(() => null),
    chrome.storage.local.get(['tabdialBriefByok', 'suggest']).catch(() => ({})),
    chrome.permissions.contains({ origins: HOSTS }).catch(() => false),
  ]);
  const suggest = normalizeSuggestState(got.suggest);
  const protectedList = [...protectedOrigins({ webdav, byok: got.tabdialBriefByok }), ...(suggest.on ? suggest.allowed.map(suggestOrigin) : [])];
  for (const originPattern of allSuggestOrigins()) {
    if (!mayReleaseOrigin({ pattern: originPattern, hadBefore: false, granted: true, protectedList, allUrlsHeld })) continue;
    await chrome.permissions.remove({ origins: [originPattern] }).catch(() => false);
  }
  if (askFirefox && !(suggest.on && suggest.allowed.length)) await chrome.permissions.remove(SUGGEST_DATA).catch(() => false);
}
async function turnOffSuggestions() {
  suggestMend.disarm();
  suggestCache.clear();
  hideSuggest();
  await updateSuggestStorage((latest) => ({ on: false, asked: true, allowed: [], refused: latest.refused, offerShown: latest.offerShown }));
  await releaseUnusedSuggestOrigins();
  if (settingsDialog.open) renderPermissionsCenter();
  searchInput.focus();
}
function toggleSuggestFromMenu(active) {
  if (active.id === DEFAULT_ENGINE) {
    engineMenu.hidePopover();
    suggestOfferForced = true;
    renderSuggestOffer(true);
    syncSearchDrop();
    searchInput.focus();
    return;
  }
  if (suggestState.on && isSuggestAllowed(suggestState, active.id)) {
    engineMenu.hidePopover();
    void turnOffSuggestions();
    return;
  }
  const originPattern = suggestOrigin(active.id);
  const asked = chrome.permissions.request({ origins: [originPattern], ...(askFirefox && SUGGEST_DATA) }); // first: within the click
  engineMenu.hidePopover();
  searchInput.focus();
  Promise.resolve(asked).then((ok) => ok === true, () => false).then(async (ok) => {
    suggestOfferForced = false;
    const next = await updateSuggestStorage((latest) => (
      ok ? { ...withSuggestAllowed(latest, active.id), on: true, asked: true }
        : { ...withSuggestRefused(latest, active.id), asked: true }
    ));
    if (ok) {
      hideSuggestOffer();
      scheduleSuggest(true);
    } else if (!next.on) {
      hideSuggest();
      await releaseUnusedSuggestOrigins();
    }
    if (settingsDialog.open) renderPermissionsCenter();
  });
}
function renderSuggestOffer(forced = suggestOfferForced) {
  if (!forced && !offerCountedThisLoad && canShowAutoOffer(suggestState)) {
    offerCountedThisLoad = true;
    void updateSuggestStorage((latest) => ({
      ...latest,
      offerShown: Math.min(MAX_SUGGEST_OFFER_SHOWN, latest.offerShown + 1),
    }));
  }
  const choices = offerEngines(uiLanguage(), activeSearchEngine().id);
  const title = document.createElement('p');
  title.className = 'suggest-offer-title';
  title.textContent = t('searchSuggestAskTitle');
  const desc = document.createElement('p');
  desc.className = 'suggest-offer-desc';
  desc.textContent = t('searchSuggestAskDesc');
  const actions = document.createElement('div');
  actions.className = 'suggest-offer-actions';
  for (const engine of choices) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'suggest-engine-btn';
    btn.dataset.suggestOffer = engine.id;
    const label = document.createElement('span');
    label.textContent = engineDisplayName(engine);
    btn.append(badgeSvg(engine), label);
    btn.addEventListener('click', () => {
      const originPattern = suggestOrigin(engine.id);
      const asked = chrome.permissions.request({ origins: [originPattern], ...(askFirefox && SUGGEST_DATA) }); // first: within the click
      Promise.resolve(asked).then((ok) => ok === true, () => false).then(async (ok) => {
        suggestOfferForced = false;
        const next = await updateSuggestStorage((latest) => (
          ok ? { ...withSuggestAllowed(latest, engine.id), on: true, asked: true }
            : { ...withSuggestRefused(latest, engine.id), asked: true }
        ));
        if (ok) {
          commitSettings({ searchEngine: engine.id });
          if (settingsDialog.open) renderPermissionsCenter();
        } else if (!next.on) {
          await releaseUnusedSuggestOrigins();
        }
        hideSuggestOffer();
        searchInput.focus();
        if (ok) scheduleSuggest(true);
      });
    });
    actions.append(btn);
  }
  const dismiss = document.createElement('button');
  dismiss.type = 'button';
  dismiss.className = 'suggest-dismiss';
  dismiss.textContent = t('searchSuggestAskNo');
  dismiss.addEventListener('click', async () => {
    suggestOfferForced = false;
    hideSuggestOffer();
    await updateSuggestStorage((latest) => ({ ...latest, on: false, asked: true, allowed: [] }));
    await releaseUnusedSuggestOrigins();
    searchInput.focus();
  });
  actions.append(dismiss);
  suggestOffer.replaceChildren(title, desc, actions);
  suggestOffer.hidden = false;
  renderSuggestBestRow();
  syncSearchDrop();
}
function renderSuggestWebRow(engine, text) {
  const a = document.createElement('a');
  a.href = buildSearchUrl(engine, text) || '#';
  a.dataset.suggestWeb = '1';
  a.dataset.suggestEngine = engine.id;
  const iconWrap = document.createElement('span');
  iconWrap.className = 'suggest-row-icon';
  iconWrap.append(icon('i-search'));
  const span = document.createElement('span');
  span.className = 'suggest-row-text';
  const [before = '', after = ''] = t('searchSuggestWith', engineDisplayName(engine), '\0').split('\0');
  const strong = document.createElement('strong');
  strong.textContent = text;
  span.append(before, strong, after);
  a.append(iconWrap, span);
  a.addEventListener('click', (e) => {
    e.preventDefault();
    searchWeb(text, engine, e.ctrlKey || e.metaKey ? 'newForegroundTab' : searchDisposition());
  });
  suggestWebRow.replaceChildren(a);
  suggestWebRow.hidden = false;
  renderSuggestBestRow();
  syncSearchDrop();
}
function renderSuggestFoot(engine) {
  const text = document.createElement('span');
  text.className = 'suggest-foot-text';
  text.textContent = t('searchSuggestFrom', engineDisplayName(engine));
  const off = document.createElement('button');
  off.type = 'button';
  off.className = 'suggest-off-btn';
  off.textContent = t('searchSuggestOff');
  off.addEventListener('click', () => { void turnOffSuggestions(); });
  suggestFoot.replaceChildren(text, off);
  suggestFoot.hidden = false;
  syncSearchDrop();
}
function renderSuggestItems(items, text, engine) {
  if (!items.length) {
    suggestSep.hidden = true;
    suggestList.hidden = true;
    suggestList.replaceChildren();
    syncSearchDrop();
    return;
  }
  const lower = text.toLowerCase();
  const rows = items.map((suggestion) => {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.href = buildSearchUrl(engine, suggestion) || '#';
    a.dataset.suggestQuery = suggestion;
    a.dataset.suggestEngine = engine.id;
    const iconWrap = document.createElement('span');
    iconWrap.className = 'suggest-row-icon';
    iconWrap.append(icon('i-search'));
    const span = document.createElement('span');
    span.className = 'suggest-row-text';
    if (suggestion.toLowerCase().startsWith(lower)) {
      const rest = document.createElement('strong');
      rest.textContent = suggestion.slice(text.length);
      span.append(suggestion.slice(0, text.length), rest);
    } else {
      span.textContent = suggestion;
    }
    a.append(iconWrap, span);
    a.addEventListener('click', (e) => {
      e.preventDefault();
      searchWeb(suggestion, engine, e.ctrlKey || e.metaKey ? 'newForegroundTab' : searchDisposition());
    });
    li.append(a);
    return li;
  });
  suggestSep.hidden = false;
  suggestList.replaceChildren(...rows);
  suggestList.hidden = false;
  syncSearchDrop();
}
async function hasSuggestAccess(engineId) {
  if (!isSuggestAllowed(suggestState, engineId)) return false;
  const originPattern = suggestOrigin(engineId);
  if (!originPattern) return false;
  try {
    return await chrome.permissions.contains({ origins: [originPattern], ...(askFirefox && SUGGEST_DATA) }) === true;
  } catch {
    return false;
  }
}
async function fillSuggest(engine, text, ask) {
  if (!(await hasSuggestAccess(engine.id))) {
    if (ask === suggestAsk) hideSuggestResults();
    return;
  }
  if (ask !== suggestAsk || suggestComposing || !suggestState.on) return;
  if (effectiveQuery().trim() !== text || effectiveEngine().id !== engine.id) return;
  if (!shouldFetchSuggestions(text)) {
    renderSuggestItems([], text, engine);
    return;
  }
  const cached = suggestCache.get(engine.id, text);
  if (cached !== undefined) {
    renderSuggestItems(cached, text, engine);
    return;
  }
  const controller = new AbortController();
  suggestAbort = controller;
  const items = await fetchSuggestions(engine.id, text, { signal: controller.signal });
  if (suggestAbort === controller) suggestAbort = null;
  if (ask !== suggestAsk || suggestComposing || !suggestState.on) return;
  if (effectiveQuery().trim() !== text || effectiveEngine().id !== engine.id) return;
  if (items === null) return;
  suggestCache.set(engine.id, text, items);
  renderSuggestItems(items, text, engine);
}
function scheduleSuggest(immediate = false) {
  cancelSuggestFetch();
  const text = effectiveQuery().trim();
  const engine = effectiveEngine();
  if (suggestOfferForced) {
    hideSuggestResults();
    renderSuggestOffer(true);
    return;
  }
  if (!suggestState.on) {
    hideSuggestResults();
    const firstRun = countDials(state) === 0 && cachedStacks().length === 0;
    if (canShowAutoOffer(suggestState) && !suggestComposing && !firstRun && text.length >= 2) renderSuggestOffer(false);
    else hideSuggestOffer();
    return;
  }
  hideSuggestOffer();
  if (!text || suggestComposing || !isSuggestSupported(engine.id) || !isSuggestAllowed(suggestState, engine.id)) {
    hideSuggestResults();
    return;
  }
  const ask = ++suggestAsk;
  // Update the "用X搜索" row, footer, and best match immediately (no debounce) while clearing stale suggestion rows.
  renderSuggestWebRow(engine, text);
  renderSuggestFoot(engine);
  renderSuggestItems([], text, engine);
  renderSuggestBestRow();
  if (immediate || suggestCache.get(engine.id, text) !== undefined) {
    void fillSuggest(engine, text, ask);
  } else {
    suggestTimer = setTimeout(() => { suggestTimer = null; void fillSuggest(engine, text, ask); }, SUGGEST_DEBOUNCE_MS);
  }
}
function bookmarkRows(nodes, path = []) {
  return (nodes || []).flatMap((node) => {
    if (node.url) return [{ url: node.url, title: node.title || '', folder: path.join(' / ') }];
    return bookmarkRows(node.children || [], [...path, node.title || ''].filter(Boolean));
  });
}
function extraItem(result, index) {
  const li = document.createElement('li');
  const a = document.createElement('a');
  a.href = result.url;
  a.dataset.extraIndex = index;
  a.dataset.kind = result.kind;
  const label = document.createElement('span');
  label.className = 'tab-label';
  const title = document.createElement('span');
  title.textContent = result.title || hostOf(result.url) || result.url;
  const host = document.createElement('small');
  host.textContent = result.kind === 'stack' && result.stackName ? `${result.stackName} · ${hostOf(result.url)}` : hostOf(result.url) || result.url;
  label.append(title, host);
  const source = document.createElement('span');
  source.className = 'source';
  source.textContent = result.kind === 'stack' ? t('searchSourceStack') : t({ tab: 'tabs', bookmark: 'bookmarks', history: 'history' }[result.kind] || result.kind);
  a.append(tabIcon(result.url, result.title), label, source);
  a.addEventListener('click', (e) => {
    e.preventDefault();
    openSearchExtra(result);
  });
  li.append(a);
  return li;
}
async function openSearchExtra(result) {
  if (!result) return;
  try {
    if (result.tabId !== undefined) { // an open tab, or a task card's page that is open already
      await chrome.tabs.update(result.tabId, { active: true });
      await chrome.windows?.update?.(result.windowId, { focused: true });
      return;
    }
    await openUrl(result.url, searchDisposition());
  } catch (err) {
    showError(err.message);
  }
}
async function fillSearchExtra(text, ask) {
  try {
    const allowed = async (permission) => chrome.permissions.contains({ permissions: [permission] }).catch(() => false);
    const [tabsOn, bookmarksOn, historyOn] = await Promise.all([hasCoreTabs(), allowed('bookmarks'), allowed('history')]);
    const stacks = cachedStacks(); // task cards are kept on this computer: they need no permission
    if (!tabsOn && !bookmarksOn && !historyOn && !stacks.length) {
      if (ask === extraAsk) hideSearchExtra();
      return;
    }
    const [tabs, tree, history] = await Promise.all([
      tabsOn ? queryNormalTabs({}).catch(() => []) : [],
      bookmarksOn ? chrome.bookmarks.getTree().catch(() => []) : [],
      historyOn ? chrome.history.search({ text: '', startTime: 0, maxResults: 1500 }).catch(() => []) : [],
    ]);
    const bookmarks = bookmarkRows(tree);
    // Dials rank first inside unifiedSearch. Give it room for every source entry, so many matching dials cannot
    // consume the whole result window before the non-dial rows are filtered out; the dials still deduplicate by URL.
    const room = state.groups.flatMap(dialsOf).length + stacks.reduce((n, stack) => n + (stack.tabs?.length || 0), 0) + tabs.length + bookmarks.length + history.length + 1;
    const results = unifiedSearch({
      groups: state.groups, activeGroupId: activeGroup().id, tabs, bookmarks, history, stacks,
      query: text, limit: room,
    }).filter((result) => result.kind !== 'dial').slice(0, 8);
    if (ask !== extraAsk || effectiveQuery().trim() !== text) return;
    extraResults = results;
    extraFor = text;
    extraBox.replaceChildren(...results.map(extraItem));
    extraBox.hidden = !results.length;
    if (!results.length) extraResults = [];
    renderSuggestBestRow();
    syncSearchDrop();
  } catch {
    if (ask === extraAsk) hideSearchExtra();
  }
}
function scheduleSearchExtra() {
  clearTimeout(extraTimer);
  const text = effectiveQuery().trim();
  if (!text) return hideSearchExtra();
  extraTimer = setTimeout(() => fillSearchExtra(text, ++extraAsk), 180);
}

searchInput.addEventListener('compositionstart', () => {
  suggestComposing = true;
  cancelSuggestFetch();
  suggestSep.hidden = true;
  suggestList.hidden = true;
  suggestList.replaceChildren();
  syncSearchDrop();
});
searchInput.addEventListener('compositionend', (e) => {
  suggestComposing = false;
  query = e.target.value;
  scheduleSuggest();
});
searchInput.addEventListener('input', (e) => {
  query = e.target.value;
  clearSearchHit();
  render();
  scheduleSearchExtra();
  if (e.isComposing || suggestComposing) return;
  scheduleSuggest();
});
searchInput.addEventListener('keydown', (e) => {
  if (e.key === 'Tab' && e.target.value !== '' && !engineMenu.matches(':popover-open')) {
    const next = nextEngine(activeSearchEngine().id, currentEngines(), e.shiftKey ? -1 : 1);
    if (!next) return;
    e.preventDefault();
    commitSettings({ searchEngine: next.id });
    scheduleSuggest(true);
  } else if (e.altKey && e.key === 'ArrowDown') {
    e.preventDefault();
    openEngineMenu(true);
  } else if (e.key === 'Enter' && e.shiftKey) {
    e.preventDefault();
    searchTheWeb();
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if (moveSearchHit(e.key === 'ArrowDown' ? 1 : -1)) e.preventDefault();
  } else if (e.key === 'Escape') {
    e.preventDefault();
    e.target.value = query = '';
    clearSearchHit();
    hideSearchExtra();
    hideSuggest();
    render();
    e.target.blur();
  }
});

function setZen(on) {
  const returnFocus = !on && document.activeElement === $('#zen-exit');
  document.body.classList.toggle('zen', on);
  $('#toggle-zen').setAttribute('aria-pressed', String(on));
  $('#zen-exit').hidden = !on;
  updateHero();
  widgetsApi.renderRow();
  balance(); // the grid is gone or back: the clock settles lower, or returns
  placeInlineSettings();
  if (returnFocus) $('#toggle-zen').focus();
}
$('#toggle-zen').addEventListener('click', () => setZen(true));
$('#zen-exit').addEventListener('click', () => {
  setZen(false);
  $('#toggle-zen').focus();
});
document.addEventListener('keydown', (e) => {
  if (e.isComposing || e.key === 'Process') return;
  if (isSearchFocusKey(e) && !e.ctrlKey && !e.metaKey && !e.altKey && !e.defaultPrevented) {
    if (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable]')) return;
    if (document.querySelector('dialog[open]')) return;
    const box = $('#search-box');
    if (box.hidden || !box.getClientRects().length) return;
    e.preventDefault();
    searchInput.focus();
    searchInput.select();
    return;
  }
  // Alt+N / Alt+T / Alt+B open Notes, To-do and the drawer; by key code, as Option+letter types another character on a Mac.
  // A bare letter never does, or typing an address (notion.so) would open a panel.
  if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.defaultPrevented) {
    const inField = e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable]');
    const inOverlay = Boolean(document.querySelector('dialog[open], .menu:popover-open'));
    if (!inField && !inOverlay && !document.body.classList.contains('zen') && ['KeyN', 'KeyT', 'KeyB'].includes(e.code)) {
      e.preventDefault();
      $(e.code === 'KeyN' ? '#open-notes' : e.code === 'KeyT' ? '#open-todo' : '#open-drawer').click();
      return;
    }
  }
  // The page's plain-key shortcuts: never while typing, with a modifier, over a dialog or in an open menu.
  if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
  if (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable]')) return;
  if (document.querySelector('dialog[open], .menu:popover-open')) return;
  const zen = document.body.classList.contains('zen');
  if (zen && e.key === 'Escape') {
    e.preventDefault();
    setZen(false);
    return;
  }
  if (!zen && isShortcutsHelpKey(e)) {
    e.preventDefault();
    $('#shortcuts-dialog').showModal();
    return;
  }
  if (zen || document.body.dataset.homeView === 'workspace') return;
  const switchGroup = (group) => {
    if (!group || group.id === activeGroup().id) return;
    switchActiveGroup(group.id);
  };
  const switchable = visibleNow();
  const groupIdx = groupShortcutIndex(e);
  if (groupIdx >= 0) {
    const group = switchable[groupIdx];
    if (!group) return;
    e.preventDefault();
    switchGroup(group);
  } else {
    const step = groupShortcutStep(e);
    if (!step || switchable.length < 2) return;
    const i = switchable.indexOf(activeGroup());
    const next = switchable[(i + step + switchable.length) % switchable.length];
    e.preventDefault();
    switchGroup(next);
  }
});
$('#search-box').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const hit = document.querySelector('.search-active');
    if (hit?.dataset.suggestBest === 'stack') workspaceApi.topSearchTarget(effectiveQuery(), { open: true });
    else if (hit?.dataset.suggestBest === 'dial' || hit?.dataset.suggestDial) await openUrl(hit.href, searchDisposition());
    else if (hit?.dataset.suggestWeb) await searchWeb(effectiveQuery(), resolveEngine(hit.dataset.suggestEngine, uiLanguage(), customEngines()), searchDisposition());
    else if (hit?.dataset.suggestQuery) await searchWeb(hit.dataset.suggestQuery, resolveEngine(hit.dataset.suggestEngine, uiLanguage(), customEngines()), searchDisposition());
    else if (hit?.dataset.extraIndex !== undefined) await openSearchExtra(extraResults[Number(hit.dataset.extraIndex)]);
    else if (hit) await openUrl(hit.href, searchDisposition());
    else {
      // Nothing picked with the arrow keys: a page of a task card (on the live desk), a dial, another local match, else the web.
      const q = effectiveQuery();
      const { plan } = topSearchPlan(q);
      if (plan === 'stack') workspaceApi.topSearchTarget(q, { open: true });
      else if (plan === 'extra') await openSearchExtra(extraResults[0]);
      else await jump(searchBoxList(state.groups, activeGroup().id), q, searchDisposition(), effectiveEngine());
    }
  } catch (err) {
    showError(err.message);
  }
});

// The keyboard shortcut panel, also linked at the foot of Settings for people who never press `?`.
$('#open-shortcuts').addEventListener('click', () => $('#shortcuts-dialog').showModal());

// Optional mouse-wheel group switching. A scrollable widget keeps its wheel events; the page itself only gives them up
// at the edge the gesture is already pointing past, so vertical scrolling never becomes a trap.
let wheelGroupAt = 0;
const scrollableBox = (el) => {
  if (!(el instanceof Element) || el === document.body || el === document.documentElement) return false;
  const style = getComputedStyle(el);
  return /(auto|scroll)/.test(style.overflowY) && el.scrollHeight > el.clientHeight + 1;
};
addEventListener('wheel', (e) => {
  if (e.defaultPrevented) return;
  if (document.body.dataset.homeView === 'workspace') return;
  if (state.settings.wheelGroups !== true || visibleNow().length < 2) return;
  if (!e.deltaY || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return; // never intercept pinch/Ctrl-wheel zoom or browser shortcuts
  if (query.trim() || document.body.classList.contains('zen')) return;
  if (document.querySelector('dialog[open], .menu:popover-open')) return;
  if (e.target instanceof Element) {
    if (e.target.closest('input, textarea, select, [contenteditable], .menu, dialog, #search-drop, #todo, #sticky, #groups, .group-bar, .site-catalog-tabs, .brief-table-wrap')) return;
    for (let el = e.target; el && el !== document.body; el = el.parentElement) if (scrollableBox(el)) return;
  }
  const root = document.scrollingElement;
  if (root && root.scrollHeight > innerHeight + 1) {
    const downRoom = root.scrollTop + innerHeight < root.scrollHeight - 1;
    const upRoom = root.scrollTop > 1;
    if ((e.deltaY > 0 && downRoom) || (e.deltaY < 0 && upRoom)) return;
  }
  const now = Date.now();
  if (now - wheelGroupAt < 240) return;
  wheelGroupAt = now;
  e.preventDefault();
  const switchable = visibleNow();
  const i = switchable.indexOf(activeGroup());
  const next = switchable[(i + (e.deltaY > 0 ? 1 : -1) + switchable.length) % switchable.length];
  if (next) switchActiveGroup(next.id);
}, { passive: false });

// ---------- clock ----------
const timeFormat = new Intl.DateTimeFormat(uiLanguage(), { hour: 'numeric', minute: '2-digit' });
const dateFormat = new Intl.DateTimeFormat(uiLanguage(), { weekday: 'long', month: 'long', day: 'numeric' });
const clockFormats = new Map();
function formatClock(now, locale, mode) {
  if (mode === '24' || mode === '12') {
    const key = `${locale}|${mode}`;
    if (!clockFormats.has(key)) {
      clockFormats.set(key, new Intl.DateTimeFormat(locale, mode === '24'
        ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }
        : { hour: 'numeric', minute: '2-digit', hourCycle: 'h12' }));
    }
    return clockFormats.get(key).format(now);
  }
  // AM/PM left out in the locale's own format: at this size the hour alone reads fine.
  return timeFormat.formatToParts(now).filter((p) => p.type !== 'dayPeriod').map((p) => p.value).join('').trim();
}
let clockTimer;
function tick() {
  clearTimeout(clockTimer); // a settings change can ask for a refresh before the minute is up: still one timer only
  const now = new Date();
  $('#clock').textContent = formatClock(now, uiLanguage(), state.settings.clock24 || '');
  $('#date').textContent = dateFormat.format(now);
  clearClock(); // the to-do card steps aside from the time as it is now
  if (draggedTodo) owed = true; // not under the pointer: drawn when the drag ends
  else drawTodos(); // a to-do due moves on to today, or gone by, when its day or time comes
  if (now.getMinutes() % 15 === 0) freshWeather(); // the hour moves on; a forecast older than an hour is asked again
  else drawWeather();
  clockTimer = setTimeout(tick, 60e3 - (now % 60e3));
}

// ---------- weather and the photo of the day ----------
// Both are off until picked in Settings, and both are fetched after the page is drawn (weather.js, daily.js).
function drawWeather() {
  const box = $('#weather');
  const at = state.settings.weatherOn && state.settings.weatherAt;
  const here = forecast && at && forecast.at.lat === at.lat && forecast.at.lon === at.lon;
  if (at && !here && !weatherAsking) { // turned on, or another place, maybe on another computer
    weatherAsking = true;
    freshWeather().finally(() => { weatherAsking = false; });
  }
  const shown = here && nowAndNext(forecast.points);
  box.hidden = !shown;
  if (!shown) return updateHero();
  const unit = unitOf(state.settings.tempUnit);
  const icon = weatherIcon(shown.sym);
  box.querySelector('img').hidden = !icon;
  if (icon) box.querySelector('img').src = icon;
  box.querySelector('.w-temp').textContent = degrees(shown.temp, unit);
  box.querySelector('.w-range').textContent = `${degrees(shown.max, unit)} / ${degrees(shown.min, unit)}`;
  box.querySelector('.w-place').textContent = at.name;
  box.href = `https://www.yr.no/en/forecast/daily-table/${at.lat},${at.lon}`;
  box.title = t('weatherBy');
  updateHero();
}
async function freshWeather() {
  const at = state.settings.weatherOn && state.settings.weatherAt;
  if (!at) return drawWeather();
  forecast = await keptForecast(at);
  drawWeather();
  if (await refreshForecast(at)) {
    forecast = await keptForecast(at);
    drawWeather();
  }
}

// Who made the photo of the day or the moving background, and its license, as the licenses ask.
function drawCredit(kind, bg) {
  const clip = kind === 'live' && LIVE[liveId(bg)];
  const p = clip ? { ...clip, title: t(`bgLive${liveId(bg)[0].toUpperCase()}${liveId(bg).slice(1)}`), image: true } : kind === 'daily' ? dailyPhoto : null;
  $('#photo-credit').hidden = !p?.image;
  if ($('#photo-credit').hidden) return;
  const link = $('#photo-link');
  link.textContent = [p.title, p.artist && t('photoBy', p.artist)].filter(Boolean).join(' · ') || 'Wikimedia Commons';
  link.href = p.page || 'https://commons.wikimedia.org/wiki/Commons:Picture_of_the_day';
  link.title = link.textContent;
  const lic = $('#photo-license');
  lic.textContent = p.license || 'Wikimedia Commons';
  lic.href = p.licenseUrl || link.href;
}
// The bar along the top of the page and along the bottom of the swatch while a moving background comes: p from 0 to 1,
// -1 while it can't say how far (an uploaded video being read), null when it is here or failed.
function showProgress(bg, p) {
  progressBg = p == null ? '' : bg;
  const bar = $('#bg-progress');
  bar.hidden = p == null;
  bar.classList.toggle('working', p === -1);
  bar.style.setProperty('--p', p > 0 ? p : 0);
  if (p >= 0) bar.setAttribute('aria-valuenow', Math.round(p * 100));
  else bar.removeAttribute('aria-valuenow');
  for (const sw of document.querySelectorAll('.swatch.live, .swatch.upload-video')) {
    const on = p != null && (sw.dataset.bg ?? 'video') === bg;
    sw.classList.toggle('loading', on);
    sw.classList.toggle('working', on && p === -1);
    sw.style.setProperty('--p', on && p > 0 ? p : 0);
  }
  galleryApi?.refreshStatus();
}

// The moving background: the video behind the page, from IndexedDB, playing only while the page is seen. A clip not
// kept yet is fetched first, with a progress bar; once a clip is here, its sharp still is made if it hasn't one.
function playOrPause() {
  const v = $('#bg-video');
  if (!v.hidden && movingUrl && !document.hidden) v.play().catch(() => {});
  else v.pause();
}
async function drawMoving(bg) {
  if (bg === movingBg) return;
  movingBg = bg;
  movingFailed = false;
  const ask = ++movingAsk;
  movingStop?.abort();
  movingStop = new AbortController();
  const { signal } = movingStop;
  if (progressBg !== bg) showProgress('', null); // not an uploaded video's, which stays until it shows
  const v = $('#bg-video');
  if (movingUrl) URL.revokeObjectURL(movingUrl);
  movingUrl = '';
  v.hidden = true;
  v.removeAttribute('src');
  v.load();
  if (!isMoving(bg)) return;
  try {
    const blob = bg === 'video' ? await keptVideo('video')
      : await liveVideo(bg, { signal, progress: (p) => ask === movingAsk && showProgress(bg, p) });
    if (ask !== movingAsk) return; // changed meanwhile
    if (!blob) { // this computer's own video is gone: the default, not a dark page without it (shownBackground)
      showProgress('', null);
      videoPoster = '';
      chrome.storage.local.remove('videoPoster');
      redraw();
      return;
    }
    movingUrl = URL.createObjectURL(blob);
    const shown = () => ask === movingAsk && progressBg && showProgress('', null);
    v.addEventListener('loadeddata', shown, { once: true });
    v.addEventListener('error', shown, { once: true });
    v.src = movingUrl;
    v.hidden = false;
    playOrPause();
    if (bg !== 'video') {
      tidyVideos(bg);
      if (livePoster?.bg !== bg) {
        keepLivePoster(bg, blob).then((image) => {
          livePoster = { bg, image };
          if (ask === movingAsk) redraw();
        }, () => {}); // the small still stays
      }
    }
  } catch {
    if (ask !== movingAsk) return;
    showProgress('', null);
    movingFailed = true;
    galleryApi?.refreshStatus();
    showError(t('liveFailed'));
  }
}
addEventListener('online', () => {
  if (movingFailed) { movingBg = ''; redraw(); }
  if (photoFailed) {
    photoBg = '';
    photoFailed = false;
    drawBuiltinPhoto(shownBackground(look().background));
  }
  galleryApi?.refreshStatus();
});
document.addEventListener('visibilitychange', playOrPause);

// A built-in photo that isn't packaged (photos.js): from IndexedDB, or fetched first, then put in place of its small
// copy without drawing the page again. Offline the small copy stays.
async function drawBuiltinPhoto(bg) {
  const remote = isRemotePhoto(bg);
  if (remote && bg === photoBg) { galleryApi?.refreshStatus(); return; }
  const ask = ++photoAsk;
  photoStop?.abort();
  const prevPhotoUrl = photoUrl;
  photoBg = remote ? bg : '';
  photoUrl = '';
  photoFailed = false;
  if (!remote) {
    if (prevPhotoUrl) setTimeout(() => URL.revokeObjectURL(prevPhotoUrl), 1000);
    galleryApi?.refreshStatus();
    return;
  }
  galleryApi?.refreshStatus();
  photoStop = new AbortController();
  try {
    const blob = await builtinPhoto(bg, { signal: photoStop.signal });
    if (ask !== photoAsk) { if (prevPhotoUrl) URL.revokeObjectURL(prevPhotoUrl); return; } // changed meanwhile
    photoUrl = URL.createObjectURL(blob);
    $('#bg-layer').style.backgroundImage = `url("${photoUrl}")`;
    if (prevPhotoUrl) setTimeout(() => URL.revokeObjectURL(prevPhotoUrl), 1000);
    galleryApi?.refreshStatus();
  } catch {
    if (ask === photoAsk) {
      photoFailed = true;
      galleryApi?.refreshStatus();
    }
  }
}

async function freshPhoto() {
  photoAsked = true;
  dailyPhoto = await keptPhoto();
  redraw();
  if (state.settings.background === 'daily' && await refreshPhoto()) {
    dailyPhoto = await keptPhoto();
    redraw();
  }
}

// ---------- drag and drop ----------
// A dial or a folder is dragged by its tile, in a group or in an open folder. Dropped on the left edge of a tile it
// goes before it; on the rest of the tile, it goes into the folder there, or a dial makes a folder with the dial
// there. A folder dropped on a dial only ever goes before it, and never goes into itself or a folder inside it.
let dragId = null;
let draggedTodo = null;
// What comes from elsewhere is drawn once nothing is being dragged: a redraw takes the dragged tile, tab or to-do, and
// the places to drop it, off the page under the pointer. The user's own changes are drawn at once (saveAndRender).
let owed = false;
const dragging = () => Boolean(dragId || dragNew || dragGroupId || draggedTodo);
function redraw() {
  if (dragging()) owed = true;
  else render();
}
// A group tab is dragged to reorder the groups. It deliberately has its own state: `dragId` always means a dial or a
// folder, and dropping one of those on a group tab must keep moving it into that group exactly as before.
let dragGroupId = null;
function groupDropBefore(button, e) {
  const r = button.getBoundingClientRect();
  const startHalf = rtl() ? e.clientX > r.left + r.width / 2 : e.clientX < r.left + r.width / 2;
  return startHalf;
}
function reorderGroup(id, targetId, before) {
  if (!id || !targetId || id === targetId) return;
  const ids = state.groups.map((g) => g.id);
  const from = ids.indexOf(id);
  if (from < 0) return;
  ids.splice(from, 1);
  const to = ids.indexOf(targetId);
  if (to < 0) return;
  ids.splice(to + (before ? 0 : 1), 0, id);
  const ownIds = ids.filter((gid) => !state.groups.find((g) => g.id === gid)?.team);
  reorderGroups(ownIds).then(() => saveAndRender()).catch((err) => showError(err.message));
}
async function removeNodesAtomic(ids) {
  const ownIds = [];
  const byTeam = new Map();
  for (const id of ids || []) {
    const g = groupOf(id);
    if (!g || locked(g)) continue;
    if (g.team) {
      if (!byTeam.has(g.team)) byTeam.set(g.team, new Set());
      byTeam.get(g.team).add(id);
    } else ownIds.push(id);
  }
  let undoId = '';
  let count = 0;
  if (ownIds.length) {
    const plan = planRemove(state, ownIds);
    const res = plan.ops.length ? await commitOps(plan.ops, { op: 'deleteNodes' }) : {};
    undoId = res.undoId || '';
    count += plan.count;
  }
  for (const [teamId, dropSet] of byTeam) {
    const strip = (items) => (items || []).filter((it) => !dropSet.has(it.id)).map((it) => (it.dials ? { ...it, dials: strip(it.dials) } : it)).filter((it) => !it.dials || it.dials.length > 0);
    await patchTeamGroups(teamId, (groups) => {
      for (const g of groups) g.dials = strip(g.dials);
    });
    count += dropSet.size;
  }
  if (byTeam.size) render();
  return { undoId, count };
}
async function moveDialAtomic(id, groupId, folderId = '', { toEnd = false } = {}) {
  const from = groupOf(id);
  const to = state.groups.find((g) => g.id === groupId);
  if (!from || !to || locked(from) || locked(to)) return false;
  const item = listOf(id)?.find((d) => d.id === id);
  if (!item) return false;
  const targetParent = folderId && findFolder(folderId) ? folderId : to.id;
  if (!from.team && !to.team) {
    const targetList = targetParent === to.id ? to.dials : (findFolder(targetParent)?.dials || []);
    const oldFolder = folderOf(id);
    if (targetParent === to.id && from.id === to.id && !oldFolder && (!toEnd || to.dials.at(-1)?.id === id)) return false;
    const ops = targetParent === to.id && from.id !== to.id
      ? planMoveTo(state, [id], to.id).ops
      : [{ kind: item.dials ? 'folder' : 'dial', id, parent: targetParent, rank: rankBetween(targetList.at(-1)?.rank || '', '') }];
    if (oldFolder && targetParent !== oldFolder.id && from.id === to.id) {
      let cur = oldFolder;
      let removedId = id;
      while (cur && cur.id !== targetParent && cur.dials.every((d) => d.id === removedId)) {
        ops.push({ kind: 'folder', id: cur.id, deleted: true });
        removedId = cur.id;
        cur = folderOf(cur.id);
      }
    }
    if (!ops.length) return false;
    if (toEnd && state.activeGroup !== to.id) setActiveGroup(to.id).catch(() => {});
    await commitOps(ops, { op: 'moveDial' });
    return true;
  }
  const cleanRefs = (n) => (n.dials ? { ...n, dials: n.dials.map(cleanRefs) } : (({ pic, ico, ...r }) => r)(n));
  const rawCopy = structuredClone(item);
  const movedItem = from.team !== to.team ? cleanRefs(rawCopy) : rawCopy;
  if (from.team === to.team) {
    await patchTeamGroups(from.team, (groups) => {
      const strip = (arr) => {
        const i = arr.findIndex((x) => x.id === id);
        if (i >= 0) return arr.splice(i, 1)[0];
        for (const x of arr) if (x.dials) { const got = strip(x.dials); if (got) return got; }
        return null;
      };
      for (const g of groups) strip(g.dials);
      const tgt = groups.find((g) => g.id === to.id);
      if (tgt) tgt.dials.push(movedItem);
    });
    render();
    return true;
  }
  if (!from.team && to.team) {
    const thumbData = item.thumb?.cid ? await getBlobDataUrl(item.thumb.cid) : (item.thumb?.url || '');
    const iconData = item.siteIcon?.cid ? await getBlobDataUrl(item.siteIcon.cid) : (item.siteIcon?.url || '');
    const teamItem = item.dials ? movedItem : { id: item.id, url: item.url, title: item.title, image: thumbData, ...(iconData && { icon: iconData }) };
    await patchTeamGroups(to.team, (groups) => {
      const tgt = groups.find((g) => g.id === to.id);
      if (tgt) tgt.dials.push(teamItem);
    });
    const delPlan = planRemove(state, [id]);
    if (delPlan.ops.length) await commitOps(delPlan.ops, { op: 'moveToTeam' });
    return true;
  }
  if (from.team && !to.team) {
    const ops = [];
    const pushTeamToPersonal = (n, parentId, rank) => {
      if (n.dials) {
        ops.push({ kind: 'folder', id: n.id, parent: parentId, name: n.name || t('folder'), rank, deleted: false });
        let r = '';
        for (const c of n.dials) { r = rankBetween(r, ''); pushTeamToPersonal(c, n.id, r); }
      } else {
        ops.push({ kind: 'dial', id: n.id, parent: parentId, url: n.url, title: n.title || '', rank, ...(n.image && { thumb: importedThumbOf(n.image) }), ...(n.icon && { siteIcon: { dataUrl: n.icon, urlKey: n.url } }), deleted: false });
      }
    };
    const tgtList = targetParent === to.id ? to.dials : (findFolder(targetParent)?.dials || []);
    pushTeamToPersonal(movedItem, targetParent, rankBetween(tgtList.at(-1)?.rank || '', ''));
    await commitOps(ops, { op: 'moveFromTeam' });
    await patchTeamGroups(from.team, (groups) => {
      const strip = (arr) => arr.filter((x) => x.id !== id).map((x) => (x.dials ? { ...x, dials: strip(x.dials) } : x)).filter((x) => !x.dials || x.dials.length > 0);
      for (const g of groups) g.dials = strip(g.dials);
    });
    render();
    return true;
  }
  return false;
}
// A page dragged from the drawer (bookmarks and history) is a new dial that is in no list until it is dropped: adopt()
// then puts it at the end of the group it lands in, or, if that group has the address already, drags that dial instead,
// and the drop goes on as for any dial. True if a dial was added.
let dragNew = null;
function adopt(groupId = drawnGroup) {
  if (!dragNew) return false;
  const group = targetGroup(state, groupId);
  const same = dialsOf(group).find((d) => sameUrl(d.url, dragNew.url));
  if (same) dragId = same.id;
  else group.dials.push(dragNew);
  dragNew = null;
  return !same;
}
// The drag is over: its marks go, and what waited for it is drawn.
function endDrag() {
  dragId = dragNew = dragGroupId = draggedTodo = null;
  document.querySelectorAll('.dragging, .drop-before, .drop-after, .drop-into').forEach((n) => n.classList.remove('dragging', 'drop-before', 'drop-after', 'drop-into'));
  for (const x of todoCard.querySelectorAll('[data-drop]')) delete x.dataset.drop;
  if (owed) render();
}
whenDragEnds(() => { if (dragging()) endDrag(); });

const dropsInto = (li, e) => {
  const r = li.getBoundingClientRect();
  if ('flat' in li.dataset && !findFolder(li.dataset.id)) return false; // a dial on the board only ever goes before it
  const fromStart = rtl() ? r.right - e.clientX : e.clientX - r.left; // the first 30% of a tile, from where its line starts, is 'before'
  const edge = li.classList.contains('wide') ? Math.min(r.width * .3, 64) : r.width * .3;
  return Boolean(dragNew || findDial(dragId) || findFolder(li.dataset.id)) && fromStart > edge;
};
// Whether `id` is the folder being dragged or inside it: what it can't be dropped on.
const inDragged = (id) => { const f = findFolder(dragId); return Boolean(f) && (id === f.id || itemsIn(f).some((d) => d.id === id)); };
// Takes a dial or a folder out of the list it is in.
function take(id) {
  const list = listOf(id);
  return list.splice(list.findIndex((d) => d.id === id), 1)[0];
}

function wireDrag(li) {
  li.addEventListener('dragstart', (e) => {
    dragId = li.dataset.id;
    li.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', dragId);
  });
  li.addEventListener('dragend', endDrag);
  // a card dragged on the board goes before a card, never among a card's dials (boardCard)
  const card = () => 'flat' in li.dataset && isCard(dragId);
  li.addEventListener('dragover', (e) => {
    if (!dragId || inDragged(li.dataset.id) || card()) return;
    e.preventDefault();
    document.querySelectorAll('.drop-before, .drop-into').forEach((n) => n.classList.remove('drop-before', 'drop-into'));
    li.classList.add(dropsInto(li, e) ? 'drop-into' : 'drop-before');
  });
  li.addEventListener('drop', (e) => {
    if (card()) return;
    e.preventDefault();
    if (!shownGroup() || !listOf(li.dataset.id)) return endDrag();
    if (dragNew) {
      const incoming = dragNew;
      dragNew = null;
      const tgtG = groupOf(li.dataset.id);
      if (!tgtG || locked(tgtG)) return;
      const same = dialsOf(tgtG).find((d) => sameUrl(d.url, incoming.url));
      if (!same) {
        addDialAtomic(tgtG.id, { url: incoming.url, title: incoming.title, image: '' }, { folderId: folderOf(li.dataset.id)?.id || '', beforeId: li.dataset.id });
        return;
      }
      dragId = same.id;
    }
    const plan = dropsInto(li, e)
      ? planPutInto(state, dragId, li.dataset.id, { id: uid(), name: t('folder') })
      : planPlaceBefore(state, dragId, li.dataset.id);
    if (plan.moved) commitOps(plan.ops, { op: 'reorderNode' });
  });
}
// Dropping on the "+" tile moves the dial or folder to the end; a dial from a folder leaves it.
$('#grid').addEventListener('dragover', (e) => { if (dragId && e.target.closest('.add')) e.preventDefault(); });
$('#grid').addEventListener('drop', (e) => {
  if (!dragId || !e.target.closest('.add')) return;
  e.preventDefault();
  const group = shownGroup();
  if (!group) return endDrag();
  if (dragNew) {
    const incoming = dragNew;
    dragNew = null;
    if (!hasAddress(group, incoming)) addDialAtomic(group.id, { url: incoming.url, title: incoming.title, image: '' });
    return;
  }
  if (listOf(dragId)) moveDialAtomic(dragId, group.id, '', { toEnd: true });
});

// Cancel is a plain button, not a submit one: Enter in a field submits with the form's first submit button, Save.
for (const b of document.querySelectorAll('[data-close]')) b.addEventListener('click', () => b.closest('dialog').close());

// ---------- dial dialog ----------
const dialDialog = $('#dial-dialog');
const dialForm = $('#dial-form');
let editingId = null; // by id, not object: the state is reloaded when another tab or computer changes it
let initialDialImage = ''; // original dial.image as opened, preserved byte-for-byte when image and fit are unchanged
let initialHasPic = false; // whether the dial opened with a picture still being fetched (dial.pic) and no image yet
let imageCleared = false; // whether the user clicked "Remove image" during this opening
let imageTouched = false; // whether the user changed image, fit, or cleared it during this opening
let pendingImage = '';
let pendingFit = ''; // manual override ('contain' | 'cover'), or '' for auto
let previewToken = 0;
let pendingIcon = ''; // the site's own icon (128-pixel picture): the dial's kept one, or one just fetched for pendingIconFor
let pendingIconFor = '';
let dialOpenings = 0; // which opening of the dialog an answer that comes late belongs to
let titleHint = { url: '', title: '' }; // a title this computer already has for the address, used when the field is left empty
let customIconColor = CUSTOM_ICON_COLORS[0];
let customIconComposing = false;

const customColorButtons = CUSTOM_ICON_COLORS.map((color) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.dataset.color = color;
  b.style.setProperty('--swatch-color', color);
  b.setAttribute('aria-label', color);
  b.setAttribute('aria-pressed', String(color === customIconColor));
  return b;
});
$('#custom-icon-colors').replaceChildren(...customColorButtons);
function markCustomColor() {
  for (const b of customColorButtons) b.setAttribute('aria-pressed', String(b.dataset.color === customIconColor));
}
function makeCustomIcon() {
  customIconColor = customColorButtons.find((b) => b.getAttribute('aria-pressed') === 'true')?.dataset.color || CUSTOM_ICON_COLORS[0];
  pendingImage = buildCustomIconDataUrl({ text: $('#custom-icon-text').value, color: customIconColor });
  pendingFit = '';
  imageCleared = false;
  imageTouched = true;
  dialForm.imageUrl.value = '';
  refreshPreview();
}
for (const b of customColorButtons) {
  b.addEventListener('click', () => {
    customIconColor = b.dataset.color;
    markCustomColor();
    makeCustomIcon();
  });
}
$('#custom-icon-text').addEventListener('compositionstart', () => { customIconComposing = true; });
$('#custom-icon-text').addEventListener('compositionend', () => { customIconComposing = false; $('#custom-icon-text').dispatchEvent(new Event('input')); });
$('#custom-icon-text').addEventListener('input', (e) => {
  if (customIconComposing) return;
  const clean = sanitizeIconText(e.target.value);
  if (e.target.value !== clean) e.target.value = clean;
  makeCustomIcon();
});
$('#custom-icon-apply').addEventListener('click', makeCustomIcon);

const fitGroup = $('#dial-fit');
const fitButtons = [...fitGroup.querySelectorAll('button[data-fit]')];
const markFitButtons = (active) => {
  for (const b of fitButtons) b.setAttribute('aria-pressed', String(b.dataset.fit === active));
};
for (const b of fitButtons) {
  b.addEventListener('click', () => {
    if (!pendingImage) return;
    const next = b.dataset.fit;
    if (next !== 'contain' && next !== 'cover') return;
    pendingFit = next;
    imageTouched = true;
    refreshPreview();
  });
}

function refreshPreview() {
  const token = ++previewToken;
  const url = normalizeUrl(dialForm.url.value);
  const fetched = pendingIcon && pendingIconFor === url ? pendingIcon : '';
  const shown = pendingImage ? withImageFit(pendingImage, pendingFit) : fetched;
  const previewThumb = pendingImage ? (editingId && pendingImage === withImageFit(initialDialImage, '') ? findDial(editingId)?.thumb : null) : null;
  const previewMeta = pendingImage && (previewThumb || pendingFit)
    ? { thumb: { ...(previewThumb || {}), ...(pendingFit ? { fit: pendingFit } : null) } }
    : null;
  $('#dial-preview').replaceWith(Object.assign(thumbEl(url, shown, dialForm.title.value.trim(), true, false, previewMeta), { id: 'dial-preview' }));
  $('#dial-preview').classList.add('preview');
  $('#clear-image').hidden = !(pendingImage || (initialHasPic && !imageCleared));
  fitGroup.hidden = !pendingImage;
  if (!pendingImage) {
    markFitButtons('');
    return;
  }
  if (pendingFit === 'contain' || pendingFit === 'cover') {
    markFitButtons(pendingFit);
    return;
  }
  if (/^data:image\/svg\+xml/i.test(pendingImage)) {
    markFitButtons('cover');
    return;
  }
  if (!thumbShapes.has(pendingImage)) {
    const peeked = peekImageShape(pendingImage);
    if (peeked) thumbShapes.set(pendingImage, peeked);
  }
  if (thumbShapes.has(pendingImage)) {
    markFitButtons(thumbShapes.get(pendingImage).kind === 'logo' ? 'contain' : 'cover');
    return;
  }
  markFitButtons(''); // auto classification still pending: highlight neither button
  const target = pendingImage;
  loadThumbShape(target).then(({ shape }) => {
    if (token !== previewToken || pendingImage !== target || pendingFit) return;
    markFitButtons(shape.kind === 'logo' ? 'contain' : 'cover');
  });
}

// `copy`: a dial of a team group the user can't change, copied as a new dial into one of their own groups.
function openDialDialog(dial, copy = false, folderId = '', options = {}) {
  editingId = copy ? null : dial?.id ?? null;
  initialDialImage = copy ? '' : (dial?.image || dialThumbUrl(dial) || '');
  initialHasPic = !copy && !initialDialImage && Boolean(dial?.pic);
  imageCleared = false;
  imageTouched = false;
  pendingFit = copy ? '' : (dial?.thumb?.fit || imageFit(initialDialImage));
  pendingImage = pendingFit ? withImageFit(initialDialImage, '') : initialDialImage;
  pendingIcon = copy ? '' : (dial?.icon || dialSiteIconUrl(dial) || '');
  pendingIconFor = copy ? '' : dial?.url || '';
  dialOpenings++;
  titleHint = { url: '', title: '' };
  $('#dial-fetch-status').hidden = true;
  const isNew = !dial && !copy;
  const modeSwitch = $('#add-mode-switch');
  const pickerPanel = $('#widget-picker-panel');
  dialDialog.classList.toggle('has-mode-switch', isNew);
  modeSwitch.hidden = !isNew;
  setAddMode(isNew && options.addTab === 'widget' ? 'widget' : 'site', isNew);
  if (!isNew) {
    pickerPanel.hidden = true;
    dialForm.hidden = false;
    $('#dial-heading').textContent = t(copy ? 'copyToMyGroup' : 'editDial');
  } else {
    $('#dial-heading').textContent = t('addDialogTitle');
  }
  $('#delete-dial').hidden = !editingId;
  $('#dial-from-drawer').hidden = Boolean(dial || copy);
  const catalogBox = $('#site-catalog');
  catalogBox.hidden = Boolean(dial || copy);
  const wantCatalogOpen = !(dial || copy) && (siteCatalogOpen || options.openCatalog === true);
  if (catalogBox.open !== wantCatalogOpen) catalogIgnoreToggle = true;
  catalogBox.open = wantCatalogOpen;
  $('#dial-more').open = Boolean(dial || copy || folderId); // a plain "add a dial" starts short
  dialForm.reset();
  dialForm.url.value = dial?.url || '';
  dialForm.title.value = dial?.title || '';
  // Only groups the user can change; a team group says whose it is (an own group may have the same name).
  dialForm.group.replaceChildren(...state.groups.filter((g) => !locked(g)).map((g) => new Option(g.team ? `${g.name} · ${teamName(g)}` : g.name, g.id)));
  const presetFolder = folderId && findFolder(folderId);
  dialForm.group.value = editingId ? groupOf(dial.id).id : presetFolder ? groupOf(presetFolder.id).id : targetGroup(state, copy ? null : activeGroup().id).id;
  listFolders(editingId ? folderOf(dial.id)?.id : presetFolder?.id);
  checkUrl();
  if (catalogBox.open) {
    buildSiteCatalog();
    refreshCatalogAdded();
  }
  refreshPreview();
  dialDialog.returnValue = '';
  dialDialog.showModal();
  if (catalogBox.open) catalogTabsStrip.sync();
  if (!isNew || options.addTab !== 'widget') dialForm.url.focus();
}

// The folder field: none, one of the chosen group's folders (one in another named after it: "Work / Docs"), or a new
// one. '+' can't be a folder's id.
const NEW_FOLDER = '+';
function listFolders(selected) {
  const group = state.groups.find((g) => g.id === dialForm.group.value);
  const options = (list, path) => list.filter((d) => d.dials).flatMap((f) => [new Option(path + f.name, f.id), ...options(f.dials, `${path + f.name} / `)]);
  dialForm.folder.replaceChildren(new Option(t('noFolder'), ''), ...options(group?.dials || [], ''), new Option(t('newFolder'), NEW_FOLDER));
  dialForm.folder.value = selected || '';
}

// The bundled-site catalogue inside the add dialog. Its expansion is a local preference; the tabs and cells are
// built once per page, while the added checks follow the group currently chosen in the dialog.
const catalogDetails = $('#site-catalog');
const catalogTabs = $('#site-catalog-tabs');
const catalogTabsStrip = wireHorizontalStrip(catalogTabs, {
  prevBtn: $('#catalog-tabs-prev'),
  nextBtn: $('#catalog-tabs-next'),
});
const catalogPanel = $('#site-catalog-panel');
const catalogGrid = $('#site-catalog-grid');
let catalogReady = false;
let catalogGroups = [];
let catalogCategory = '';
const catalogCells = new Map(); // site key -> its button in the grid

function buildSiteCatalog() {
  if (catalogReady) return;
  catalogReady = true;
  catalogGroups = catalog(packLanguage());
  catalogTabs.replaceChildren(...catalogGroups.map(({ category }) => {
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.id = `site-catalog-tab-${category}`;
    tab.dataset.category = category;
    tab.setAttribute('role', 'tab');
    tab.textContent = t(`cat${category[0].toUpperCase()}${category.slice(1)}`);
    tab.addEventListener('click', () => selectCatalogCategory(category));
    return tab;
  }));
  catalogTabs.addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key) || !catalogGroups.length) return;
    e.preventDefault();
    const categories = catalogGroups.map((group) => group.category);
    const step = (e.key === 'ArrowRight' ? 1 : -1) * (rtl() ? -1 : 1);
    const next = (categories.indexOf(catalogCategory) + step + categories.length) % categories.length;
    selectCatalogCategory(categories[next], true);
  });
  selectCatalogCategory(catalogGroups[0]?.category || '');
  catalogTabsStrip.sync();
}

function selectCatalogCategory(category, focus = false) {
  if (!category) return;
  catalogCategory = category;
  let activeTab = null;
  for (const tab of catalogTabs.children) {
    const active = tab.dataset.category === category;
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
    if (active) activeTab = tab;
  }
  if (activeTab) {
    catalogPanel.setAttribute('aria-labelledby', activeTab.id);
    activeTab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    if (focus) activeTab.focus();
  }
  catalogTabsStrip.sync();
  drawCatalogSites();
}

function drawCatalogSites() {
  const group = catalogGroups.find((item) => item.category === catalogCategory);
  catalogCells.clear();
  catalogGrid.replaceChildren(...(group?.sites || []).map((site) => {
    const cell = document.createElement('button');
    cell.type = 'button';
    cell.className = 'catalog-site';
    cell.dataset.url = site.url;
    const img = new Image();
    img.alt = '';
    img.width = 30;
    img.height = 30;
    img.draggable = false;
    img.src = iconSourceFor(site.url, { browserIcons }).src;
    const name = document.createElement('span');
    name.className = 'catalog-site-name';
    name.textContent = site.name;
    const check = document.createElement('span');
    check.className = 'catalog-check';
    check.append(icon('i-check'));
    cell.append(img, name, check);
    cell.addEventListener('click', () => addCatalogSite(site, cell));
    catalogCells.set(site.key, cell);
    return cell;
  }));
  refreshCatalogAdded();
}

function refreshCatalogAdded() {
  if (!catalogReady) return;
  const group = state.groups.find((g) => g.id === dialForm.group.value);
  const inside = group ? dialsOf(group) : [];
  for (const cell of catalogCells.values()) {
    const added = inside.some((dial) => sameUrl(dial.url, cell.dataset.url));
    cell.classList.toggle('added', added);
    cell.disabled = added;
  }
}

let catalogIgnoreToggle = false;
catalogDetails.addEventListener('toggle', () => {
  if (catalogDetails.hidden) return;
  if (catalogIgnoreToggle) {
    catalogIgnoreToggle = false;
    if (catalogDetails.open) {
      buildSiteCatalog();
      refreshCatalogAdded();
      catalogTabsStrip.sync();
    }
    return;
  }
  siteCatalogOpen = catalogDetails.open;
  chrome.storage.local.set({ siteCatalogOpen });
  if (catalogDetails.open) {
    buildSiteCatalog();
    refreshCatalogAdded();
    catalogTabsStrip.sync();
  }
});

// A catalogue site goes into the group and folder the dialog currently names. With "new folder" chosen the first
// click makes that folder and chooses it, so the next clicks gather there too instead of making one folder each.
function placeCatalogDial(dial, groupId) {
  const folder = findFolder(dialForm.folder.value);
  if (dialForm.folder.value === NEW_FOLDER) {
    const group = targetGroup(state, groupId);
    take(dial.id);
    const fresh = { id: uid(), name: t('folder'), dials: [dial] };
    group.dials.push(fresh);
    listFolders(fresh.id);
  } else if (folder && folderOf(dial.id) !== folder) {
    folder.dials.push(take(dial.id));
  }
}

async function afterNewDial(dial) {
  const rated = await queueMomentRating();
  if (!rated && !packEntry(dial.url)) showSharpTip({ minWorth: 1, dials: [dial], browserOnly: true });
}

async function addCatalogSite(site, cell) {
  if (cell.disabled) return;
  const groupId = dialForm.group.value;
  const group = targetGroup(state, groupId);
  if (!group) return;
  if (dialsOf(group).some((dial) => sameUrl(dial.url, site.url))) {
    refreshCatalogAdded();
    return;
  }
  cell.disabled = true; // a second click while the first save is still open must not add it twice
  cell.classList.add('added');
  const folderId = dialForm.folder.value;
  const dial = await addDialAtomic(groupId, { url: site.url, title: site.name, image: '' }, { folderId });
  if (folderId === NEW_FOLDER && dial) {
    const madeFolder = folderOf(dial.id);
    if (madeFolder) listFolders(madeFolder.id);
  }
  refreshCatalogAdded();
  if (dial) afterNewDial(dial);
}

// An address that isn't one, or that the chosen group already has, stops Save; the browser shows why at the field.
function checkUrl() {
  const url = normalizeUrl(dialForm.url.value);
  const group = state.groups.find((g) => g.id === dialForm.group.value);
  dialForm.url.setCustomValidity(dialForm.url.value.trim() && !url ? t('invalidUrl')
    : url && group && dialsOf(group).some((d) => d.id !== editingId && sameUrl(d.url, url)) ? t('alreadyIn', group.name)
    : '');
  const outside = /^https?:/i.test(url) && !packEntry(url); // a site the bundled pack doesn't know
  $('#dial-fetch-meta').hidden = !outside;
  if (!outside || titleHint.url !== url) titleHint = { url: '', title: '' };
  dialForm.title.placeholder = (url && packEntry(url)?.name) || titleHint.title || t('optional');
  if (outside && !titleHint.url && !dialForm.title.value.trim()) hintTitle(url);
}
// A title this computer already has for a new address — a task card's page, then (only where they are already allowed)
// the open tabs, bookmarks and history — shown as the field's hint and used if it is left empty. Never asks for anything.
let hintTimer = null;
function hintTitle(url) {
  clearTimeout(hintTimer);
  hintTimer = setTimeout(async () => {
    const opening = dialOpenings;
    const allowed = (permission) => chrome.permissions.contains({ permissions: [permission] }).catch(() => false);
    const [tabsOn, bookmarksOn, historyOn] = await Promise.all([hasCoreTabs(), allowed('bookmarks'), allowed('history')]);
    const [tabs, tree, history] = await Promise.all([
      tabsOn ? queryNormalTabs({}).catch(() => []) : [],
      bookmarksOn ? chrome.bookmarks.getTree().catch(() => []) : [],
      historyOn ? chrome.history.search({ text: hostOf(url), startTime: 0, maxResults: 200 }).catch(() => []) : [],
    ]);
    const title = localTitleFor(url, { stacks: cachedStacks(), tabs, bookmarks: bookmarkRows(tree), history });
    if (opening !== dialOpenings || !title || normalizeUrl(dialForm.url.value) !== url) return;
    titleHint = { url, title };
    if (!packEntry(url)) dialForm.title.placeholder = title;
  }, 250);
}
dialForm.url.addEventListener('input', () => { $('#dial-fetch-status').hidden = true; checkUrl(); });
dialForm.group.addEventListener('change', () => { listFolders(); checkUrl(); refreshCatalogAdded(); });
dialForm.url.addEventListener('change', refreshPreview);
dialForm.title.addEventListener('change', refreshPreview);
dialForm.imageFile.addEventListener('change', async () => {
  const file = dialForm.imageFile.files[0];
  if (!file) return;
  try {
    pendingImage = await readDialImage(file, 640, MAX_DATA - IMAGE_FIT_RESERVE);
    pendingFit = '';
    imageCleared = false;
    imageTouched = true;
    refreshPreview();
  } catch {
    showError(t('imageUnreadable'));
  }
});
dialForm.imageUrl.addEventListener('change', () => { pendingImage = withImageFit(dialForm.imageUrl.value.trim(), ''); pendingFit = ''; imageCleared = false; imageTouched = true; refreshPreview(); });
$('#dial-from-drawer').addEventListener('click', () => { dialDialog.close(); $('#open-drawer').click(); });
$('#clear-image').addEventListener('click', () => { pendingImage = ''; pendingFit = ''; imageCleared = true; imageTouched = true; dialForm.imageUrl.value = ''; refreshPreview(); });

// "Fetch title & icon": the background script reads the one site's page (hires.js siteMeta), with access to that site
// alone, asked for inside the click and given back after, unless something else keeps it (WebDAV's server, the AI key's
// endpoint) or the whole-web access of a running batch job covers it.
$('#dial-fetch-meta').addEventListener('click', async (e) => {
  const button = e.currentTarget;
  const url = normalizeUrl(dialForm.url.value);
  const originPattern = originPatternOf(url);
  if (!originPattern || packEntry(url) || button.disabled) return;
  const opening = dialOpenings;
  const hadBefore = chrome.permissions.contains({ origins: [originPattern] }).catch(() => true); // asked before the request below
  const granted = chrome.permissions.request({ origins: [originPattern] }).catch(() => false); // first: it needs this click
  const status = $('#dial-fetch-status');
  button.disabled = true;
  button.textContent = t('fetchSiteMetaBusy');
  status.hidden = true;
  let ok = false;
  try {
    ok = await granted;
    const { title = '', icon = '' } = ok ? await chrome.runtime.sendMessage({ siteMeta: url }) || {} : {};
    const raster = icon ? await rasterIcon(icon) : '';
    if (opening !== dialOpenings || !dialDialog.open || normalizeUrl(dialForm.url.value) !== url) return; // closed or changed meanwhile
    if (title && !dialForm.title.value.trim()) dialForm.title.value = shortTitle(title);
    if (raster) {
      pendingIcon = raster;
      pendingIconFor = url;
    }
    if (title || raster) refreshPreview();
    status.textContent = !ok ? t('sharpIconsNoPermission') : t(title || raster ? 'fetchSiteMetaDone' : 'fetchSiteMetaNone');
    status.hidden = false;
  } catch (err) {
    showError(err.message);
  } finally {
    button.disabled = false;
    button.textContent = t('fetchSiteMeta');
    const [had, webdav, got, allUrlsHeld] = await Promise.all([hadBefore, getWebDav().catch(() => null), chrome.storage.local.get('tabdialBriefByok').catch(() => ({})),
      chrome.permissions.contains({ origins: HOSTS }).catch(() => false)]);
    if (mayReleaseOrigin({ pattern: originPattern, hadBefore: had, granted: ok, protectedList: protectedOrigins({ webdav, byok: got.tabdialBriefByok, suggest: activeSuggestOrigin() }), allUrlsHeld })) {
      await chrome.permissions.remove({ origins: [originPattern] }).catch(() => {});
    }
  }
});

dialDialog.addEventListener('close', async () => {
  if (dialDialog.returnValue !== 'save') {
    if (pendingSharp) { // the save never landed: give back whatever the request got
      pendingSharp.then(() => chrome.permissions.remove({ origins: HOSTS })).then(() => mendAccess()).catch(() => {});
      pendingSharp = null;
    }
    return;
  }
  const url = normalizeUrl(dialForm.url.value);
  if (!url) return;
  const initialClean = withImageFit(initialDialImage, '');
  const initialFit = editingId ? (findDial(editingId)?.thumb?.fit || imageFit(initialDialImage)) : imageFit(initialDialImage);
  const nextImage = pendingImage
    ? (pendingImage === initialClean && pendingFit === initialFit ? initialDialImage : withImageFit(pendingImage, pendingFit))
    : '';
  const title = dialForm.title.value.trim() || packEntry(url)?.name || (titleHint.url === url && titleHint.title) || '';
  const groupId = dialForm.group.value;
  const folderVal = dialForm.folder.value;
  const adding = !editingId;
  const existing = editingId && findDial(editingId);
  const existingGroup = existing && groupOf(existing.id);
  const targetGroupObj = state.groups.find((g) => g.id === groupId);
  const fetchedIcon = pendingIcon && pendingIconFor === url ? pendingIcon : '';
  let savedDial = null;

  if (existing && existingGroup && !existingGroup.team && targetGroupObj && !targetGroupObj.team) {
    const patch = { kind: 'dial', id: existing.id, url, title };
    if (imageCleared) patch.thumb = null;
    else if (imageTouched) {
      patch.thumb = (pendingImage === initialClean && existing.thumb?.cid)
        ? { ...existing.thumb, source: existing.thumb.source || 'custom', fit: pendingFit }
        : dialPatchThumb(nextImage, pendingFit);
    }
    if (url !== existing.url) patch.siteIcon = fetchedIcon ? { dataUrl: fetchedIcon, urlKey: url } : null;
    else if (fetchedIcon && fetchedIcon !== dialSiteIconUrl(existing)) patch.siteIcon = { dataUrl: fetchedIcon, urlKey: url };
    const ops = [patch];
    const oldFolder = folderOf(existing.id);
    if (folderVal === NEW_FOLDER) {
      const fid = uid();
      const parent = existingGroup.id === targetGroupObj.id ? (oldFolder?.id || targetGroupObj.id) : targetGroupObj.id;
      const parentList = parent === targetGroupObj.id ? targetGroupObj.dials : (findFolder(parent)?.dials || []);
      ops.push({ kind: 'folder', id: fid, parent, name: t('folder'), rank: existing.rank || rankBetween(parentList.at(-1)?.rank || '', ''), deleted: false });
      patch.parent = fid;
    } else if (!folderVal && (oldFolder || existingGroup.id !== targetGroupObj.id)) {
      patch.parent = targetGroupObj.id;
      patch.rank = rankBetween(targetGroupObj.dials.at(-1)?.rank || '', '');
    } else if (folderVal && oldFolder?.id !== folderVal) {
      patch.parent = folderVal;
      patch.rank = rankBetween((findFolder(folderVal)?.dials || []).at(-1)?.rank || '', '');
    }
    if (patch.parent && oldFolder && patch.parent !== oldFolder.id) {
      let cur = oldFolder;
      let removedId = existing.id;
      while (cur && cur.id !== patch.parent && cur.dials.every((d) => d.id === removedId)) {
        ops.push({ kind: 'folder', id: cur.id, deleted: true });
        removedId = cur.id;
        cur = folderOf(cur.id);
      }
    }
    await commitOps(ops, { op: 'editDial', forbidOverwriteCustom: false });
    savedDial = findDial(existing.id) || existing;
  } else if (existing && existingGroup?.team && targetGroupObj?.team === existingGroup.team) {
    await patchTeamGroups(existingGroup.team, (groups) => {
      const findD = (list) => { for (const it of list || []) { if (!it.dials && it.id === existing.id) return it; const d = it.dials && findD(it.dials); if (d) return d; } return null; };
      for (const g of groups) {
        const d = findD(g.dials);
        if (d) {
          d.url = url;
          d.title = title;
          if (imageCleared) { d.image = ''; delete d.pic; }
          else if (imageTouched) { d.image = nextImage; delete d.pic; }
          if (url !== existing.url) { delete d.icon; delete d.ico; }
          if (fetchedIcon && fetchedIcon !== d.icon) { d.icon = fetchedIcon; delete d.ico; }
        }
      }
    });
    render();
    savedDial = findDial(existing.id) || existing;
  } else if (existing) {
    await removeNodesAtomic([existing.id]);
    savedDial = await addDialAtomic(groupId, { url, title, image: imageCleared ? '' : nextImage, fit: pendingFit, icon: fetchedIcon }, { folderId: folderVal });
  } else {
    savedDial = await addDialAtomic(groupId, { url, title, image: imageCleared ? '' : nextImage, fit: pendingFit, icon: fetchedIcon }, { folderId: folderVal });
  }
  if (adding && savedDial) afterNewDial(savedDial);
  if (pendingSharp && savedDial) {
    const granted = pendingSharp;
    pendingSharp = null;
    startSharp([savedDial], granted, () => {});
  }
});

$('#delete-dial').addEventListener('click', async () => {
  const dial = findDial(editingId);
  dialDialog.close('deleted');
  if (!dial) return;
  const res = await removeNodesAtomic([dial.id]);
  offerUndo(t('deletedNamed', tidyTitle(dial.title) || hostOf(dial.url)), res.undoId ? { undoId: res.undoId } : null);
});

// ---------- group dialog ----------
const groupDialog = $('#group-dialog');
const groupForm = $('#group-form');
let editingGroupId = null; // by id, for the same reason as editingId
let movingIds = null; // a new group for the ticked dials and folders (Selection), which go into it when it is made

function openGroupDialog(group, moving = null, { expandLook = false } = {}) {
  editingGroupId = group?.id ?? null;
  movingIds = moving;
  $('#group-heading').textContent = t(group ? (expandLook ? 'groupLookTitle' : 'renameGroup') : 'newGroup');
  $('#delete-group').hidden = !group || !deletable(group);
  groupForm.name.value = group?.name || '';
  // A new group can be a team group of a team the user is an admin of: by default the one being viewed.
  $('#group-team').hidden = Boolean(group) || !adminTeams().length;
  groupForm.team.replaceChildren(new Option(t('onlyMe'), ''), ...adminTeams().map(([id, team]) => new Option(team.name, id)));
  groupForm.team.value = !group && !locked(activeGroup()) && activeGroup().team || '';
  setupGroupLook(group);
  $('#group-look-section').open = Boolean(expandLook && group && !group.team);
  groupDialog.returnValue = '';
  groupDialog.showModal();
}
$('#add-group').addEventListener('click', () => openGroupDialog(null));
groupDialog.addEventListener('close', async () => {
  const moving = movingIds;
  movingIds = null;
  const hadPreview = Boolean(previewGroupLook);
  previewGroupLook = null;
  if (groupDialog.returnValue !== 'save') {
    if (hadPreview) render(); // the unsaved preview leaves with the dialog
    return;
  }
  const name = groupForm.name.value.trim();
  if (!name) return;
  if (editingGroupId) {
    const group = state.groups.find((g) => g.id === editingGroupId);
    if (group) {
      if (group.team) {
        await patchTeamGroups(group.team, (groups) => {
          const g = groups.find((x) => x.id === group.id);
          if (g) g.name = name;
        });
        render();
      } else {
        await renameGroup(group.id, name);
        await saveGroupLook(group);
        await saveAndRender();
      }
    }
    return;
  }
  const gid = uid();
  const teamId = groupForm.team.value;
  if (teamId) {
    await patchTeamGroups(teamId, (groups) => { groups.push({ id: gid, name, dials: [] }); });
    if (activeWorkspaceObj()) await patchSettings({ activeWorkspace: '' });
    await setActiveGroup(gid);
    refreshState();
    render();
    if (moving) moveTicked(moving, gid, false, name);
    return;
  }
  if (moving) {
    await moveTicked(moving, gid, true, name);
    const wsOp = includeWorkspaceSettingOp(gid);
    if (wsOp) await commitOps([wsOp], { op: 'workspace' });
    return;
  }
  await addGroup({ id: gid, name });
  const wsOp = includeWorkspaceSettingOp(gid);
  if (wsOp) await applyBatch([wsOp], { op: 'workspace' });
  await setActiveGroup(gid);
  refreshState();
  render();
  shareLook();
});
// Always asks first, and keeps the user's last own group. A team group goes for everyone in the team. False when the
// user says no.
const deletable = (group) => !locked(group) && (Boolean(group.team) || ownGroups(state.groups).length > 1);
function deleteGroup(id) {
  const group = state.groups.find((g) => g.id === id);
  if (!group || !deletable(group)) return true;
  const n = dialsOf(group).length;
  const question = group.team ? t('confirmDeleteTeamGroup', group.name, teamName(group))
    : n ? t('confirmDeleteGroup', group.name, plural(n, 'nDials')) : t('confirmDeleteEmptyGroup', group.name);
  if (!confirm(question)) return false;
  if (group.team) {
    patchTeamGroups(group.team, (groups) => {
      const i = groups.findIndex((g) => g.id === group.id);
      if (i >= 0) groups.splice(i, 1);
    }).then(() => render());
    return true;
  }
  const settingOps = [];
  if (Array.isArray(state.settings.workspaces)) {
    const keepIds = state.groups.filter((g) => g.id !== group.id).map((g) => g.id);
    settingOps.push({ kind: 'setting', id: 'workspaces', value: pruneWorkspaces(state.settings.workspaces, keepIds) });
  }
  if (state.settings.groupLooks?.[group.id]) {
    const nextLooks = { ...state.settings.groupLooks };
    delete nextLooks[group.id];
    settingOps.push({ kind: 'setting', id: 'groupLooks', value: nextLooks });
  }
  repoDeleteGroup(group.id).then(() => (settingOps.length ? applyBatch(settingOps, { op: 'deleteGroupCleanup' }) : null)).then(() => saveAndRender()).catch((err) => showError(err.message));
  return true;
}
$('#delete-group').addEventListener('click', () => { if (deleteGroup(editingGroupId)) groupDialog.close('deleted'); });

// Right-click on a group tab (or the keyboard's menu key): rename, delete or move it, or start a team group from it in
// a team the user is an admin of. A team group the user can't change can still be moved among their groups.
const groupMenu = $('#group-menu');
let menuGroupId = null;
function openGroupMenu(e, group) {
  e.preventDefault();
  closeContextMenus(groupMenu);
  menuGroupId = group.id;
  const shown = visibleNow();
  const vi = shown.findIndex((item) => item.id === group.id);
  const all = dialsOf(group);
  $('#menu-add-dial').hidden = locked(group);
  $('#menu-open-all').hidden = !all.length;
  $('#menu-open-all').textContent = t('openAll', all.length);
  $('#menu-rename').hidden = locked(group);
  $('#menu-delete').hidden = !deletable(group);
  $('#menu-left').hidden = vi <= 0;
  $('#menu-right').hidden = vi < 0 || vi === shown.length - 1;
  $('#menu-thumbs').hidden = Boolean(group.team) || locked(group);
  $('#menu-group-look').hidden = Boolean(group.team);
  $('#menu-cleanup').hidden = Boolean(group.team);
  $('#menu-teams').replaceChildren(...(group.team ? [] : adminTeams()).map(([id, team]) => {
    const b = Object.assign(document.createElement('button'), { type: 'button', textContent: t('copyToTeam', team.name) });
    b.addEventListener('click', () => { groupMenu.hidePopover(); copyToTeam(group, id); });
    return b;
  }));
  const r = e.currentTarget.getBoundingClientRect();
  groupMenu.style.left = `${e.clientX || r.left}px`;
  groupMenu.style.top = `${e.clientY || r.bottom}px`;
  groupMenu.showPopover();
  groupMenu.querySelector('button:not([hidden])')?.focus();
}
function moveGroup(id, by) {
  const shown = visibleNow();
  const vi = shown.findIndex((g) => g.id === id);
  const neighbor = vi >= 0 ? shown[vi + by] : null;
  if (!neighbor) return;
  const ownIds = ownGroups(state.groups).map((g) => g.id);
  const i = ownIds.indexOf(id);
  const ni = ownIds.indexOf(neighbor.id);
  if (i < 0 || ni < 0) return;
  const [moving] = ownIds.splice(i, 1);
  ownIds.splice(ownIds.indexOf(neighbor.id) + (by > 0 ? 1 : 0), 0, moving);
  reorderGroups(ownIds).then(() => saveAndRender()).catch((err) => showError(err.message));
}
$('#menu-add-dial').addEventListener('click', () => {
  const group = state.groups.find((g) => g.id === menuGroupId);
  groupMenu.hidePopover();
  if (!group || locked(group)) return;
  if (state.activeGroup !== group.id) switchActiveGroup(group.id);
  openDialDialog(null);
});
$('#menu-open-all').addEventListener('click', () => {
  const group = state.groups.find((g) => g.id === menuGroupId);
  groupMenu.hidePopover();
  if (group) openAllDials(group);
});
$('#menu-left').addEventListener('click', () => { groupMenu.hidePopover(); moveGroup(menuGroupId, -1); });
$('#menu-right').addEventListener('click', () => { groupMenu.hidePopover(); moveGroup(menuGroupId, 1); });
// A new team group with a copy of the group's dials, published to the team when saved.
async function copyToTeam(group, team) {
  const copyNode = async (d) => {
    if (d.dials) return { id: uid(), name: d.name, dials: await Promise.all(d.dials.map(copyNode)) };
    const image = d.image || (d.thumb?.cid ? await getBlobDataUrl(d.thumb.cid) : (d.thumb?.url || ''));
    const icon = d.icon || (d.siteIcon?.cid ? await getBlobDataUrl(d.siteIcon.cid) : (d.siteIcon?.url || ''));
    return { id: uid(), url: d.url, title: d.title || '', image, ...(icon && { icon }) };
  };
  const copy = { id: uid(), name: group.name, team, dials: await Promise.all((group.dials || []).map(copyNode)) };
  await patchTeamGroups(team, (groups) => { groups.push(copy); });
  if (activeWorkspaceObj()) await patchSettings({ activeWorkspace: '' });
  await setActiveGroup(copy.id);
  refreshState();
  render();
}
$('#menu-rename').addEventListener('click', () => {
  groupMenu.hidePopover();
  const group = state.groups.find((g) => g.id === menuGroupId);
  if (group) openGroupDialog(group);
});
$('#menu-group-look').addEventListener('click', () => {
  groupMenu.hidePopover();
  const group = state.groups.find((g) => g.id === menuGroupId);
  if (group && !group.team) openGroupDialog(group, null, { expandLook: true });
});
$('#menu-cleanup').addEventListener('click', () => {
  groupMenu.hidePopover();
  $('#open-cleanup').click();
});
$('#menu-delete').addEventListener('click', () => { groupMenu.hidePopover(); deleteGroup(menuGroupId); });
// Dismissed by hand: as an "auto" popover, the mouseup ending a right-click on a Mac would close it at once
addEventListener('pointerdown', (e) => { if (!groupMenu.contains(e.target)) groupMenu.hidePopover(); });
addEventListener('keydown', (e) => { if (e.key === 'Escape') groupMenu.hidePopover(); });

// ---------- bookmarks and history ----------
// A drawer down the left side with the browser's bookmarks and the pages visited this week, to open, or to add as dials
// to the group on screen with their + or by dragging them onto the dials (the drawer closes as a page leaves it), and
// a search box over both. Each list is read only once its optional permission is allowed, which is asked here the first
// time and kept until "Stop reading". The history is the one Jump reads (Settings), so allowing it here turns that on
// too, and stopping it here stops Jump's as well.
const drawer = $('#drawer');
const LISTS = {
  bookmarks: { permissions: ['bookmarks'], allow: 'bookmarksAllow', off: 'bookmarksOff' },
  history: { permissions: ['history'], allow: 'historyAllow', off: 'historyOff' },
  extensions: { permissions: ['management'], allow: 'extensionsAllow', off: 'extensionsOff' },
  tabs: { permissions: CORE_TAB_PERMISSIONS, allow: 'tabsAllow', off: 'tabsOff' }, // asked and given back as one (requestCoreTabs)
};
const drawerTab = () => drawer.querySelector('[name=drawer-tab]:checked').value;

$('#open-drawer').addEventListener('click', () => { drawer.showModal(); showDrawer(); });
$('#drawer-tabs').addEventListener('change', showDrawer);
$('#drawer-search').addEventListener('input', showDrawer);
drawer.addEventListener('dragover', (e) => {
  const r = drawer.getBoundingClientRect(); // out past its inner edge, onto the page
  if (dragNew && (rtl() ? e.clientX < r.left : e.clientX > r.right)) drawer.close();
});

// The words in the drawer's search box; the Extensions tab hides the box, so what was typed on another tab doesn't
// filter it.
const searchedFor = (tab) => (tab === 'extensions' ? '' : $('#drawer-search').value.trim());
let drawerSeq = 0;
async function showDrawer() {
  const seq = ++drawerSeq;
  const tab = drawerTab();
  const query = searchedFor(tab);
  const list = LISTS[tab];
  const allowed = tab === 'tabs' ? await hasCoreTabs() : await chrome.permissions.contains({ permissions: list.permissions }).catch(() => false);
  $('#drawer-allow').hidden = allowed;
  const search = $('#drawer-search');
  search.hidden = !allowed || tab === 'extensions'; // a short list
  search.placeholder = t(tab === 'tabs' ? 'drawerSearchTabs' : 'drawerSearch');
  search.setAttribute('aria-label', search.placeholder);
  $('#drawer-allow-text').textContent = t(list.allow);
  $('#drawer-tabs-session-hint').hidden = tab !== 'tabs';
  $('#drawer-off').hidden = !allowed;
  $('#drawer-off').textContent = t(list.off);
  $('#sessions-box').hidden = !(tab === 'tabs' && allowed);
  if (!$('#sessions-box').hidden) renderSavedSessions();
  const items = !allowed ? [] : tab === 'bookmarks' ? await bookmarkList(query)
    : tab === 'history' ? await historyItems(query)
    : tab === 'extensions' ? await extensionItems(query)
    : await tabItems(query);
  if (seq !== drawerSeq || tab !== drawerTab() || query !== searchedFor(tab)) return; // changed meanwhile
  const firefoxNote = allowed && tab === 'extensions' && firefox
    ? [Object.assign(document.createElement('li'), { className: 'firefox-note', textContent: t('extensionsFirefoxNote') })] : [];
  $('#drawer-list').replaceChildren(...firefoxNote, ...items, ...(allowed && !items.length ? [Object.assign(document.createElement('li'), { className: 'none', textContent: t('drawerEmpty') })] : []));
}

$('#drawer-allow-button').addEventListener('click', async () => {
  const tab = drawerTab();
  const asked = tab === 'tabs' ? requestCoreTabs() : chrome.permissions.request({ permissions: LISTS[tab].permissions }).catch(() => false); // first: it needs this click
  if (!await asked) return;
  showDrawer();
  renderPermissionsCenter();
});
$('#drawer-off').addEventListener('click', async () => {
  const tab = drawerTab();
  await chrome.permissions.remove({ permissions: LISTS[tab].permissions }).catch(() => false);
  renderPermissionsCenter();
  if (tab === 'history') await chrome.storage.local.set({ historyDeclined: true }); // as Jump's checkbox does
  showDrawer();
});

// The tree, or with words searched the bookmarks that have them (the browser's own search: titles and addresses).
// Separators and Firefox's smart folders (place:) are left out, as is anything a dial couldn't open.
const shown = (node) => (node.url ? normalizeUrl(node.url) && !node.url.startsWith('place:') : node.type !== 'separator');
async function bookmarkList(query) {
  if (query) return (await chrome.bookmarks.search(query)).filter((node) => node.url && shown(node)).map((node) => pageItem(node.url, node.title));
  return bookmarkItems((await chrome.bookmarks.getTree())[0].children, true);
}

// A folder's contents are drawn when it is first opened; the bookmarks bar (Chrome, Edge) or toolbar (Firefox) is open
// from the start.
function bookmarkItems(nodes, top = false) {
  return nodes.filter(shown).map((node) => {
    if (node.url) return pageItem(node.url, node.title);
    const li = document.createElement('li');
    const folder = document.createElement('details');
    const summary = document.createElement('summary');
    summary.append(icon('i-folder'), node.title);
    if ((node.children || []).some((child) => child.url || child.children?.length)) {
      const importOne = document.createElement('button');
      importOne.type = 'button';
      importOne.className = 'icon-btn folder-import';
      importOne.title = t('bookmarksImportAsGroup');
      importOne.setAttribute('aria-label', `${importOne.title}: ${node.title}`);
      importOne.append(icon('i-download'));
      importOne.addEventListener('click', (e) => {
        e.preventDefault(); // the click is for the import alone, not for opening or closing the folder
        e.stopPropagation();
        importBookmarkFolder(node);
      });
      summary.append(importOne);
    }
    const inside = document.createElement('ul');
    const fill = () => { if (folder.open && !inside.childElementCount) inside.append(...bookmarkItems(node.children || [])); };
    folder.addEventListener('toggle', fill);
    folder.open = top && (node.folderType === 'bookmarks-bar' || node.id === '1' || node.id === 'toolbar_____');
    fill();
    folder.append(summary, inside);
    li.append(folder);
    return li;
  });
}

// The last week's pages, or with words searched the pages of any time that have them, newest first, under the day they
// were visited on; new tabs (this page) left out.
async function historyItems(query) {
  const pages = await chrome.history.search({ text: query, startTime: query ? 0 : Date.now() - 7 * 864e5, maxResults: 300 });
  const items = [];
  let day = '';
  for (const page of pages.filter((p) => normalizeUrl(p.url) && !p.url.startsWith(location.origin)).sort((a, b) => b.lastVisitTime - a.lastVisitTime)) {
    const date = dateFormat.format(page.lastVisitTime);
    if (date !== day) items.push(Object.assign(document.createElement('li'), { className: 'day', textContent: day = date }));
    items.push(pageItem(page.url, page.title));
  }
  return items;
}

// The browser's other extensions and themes (the optional `management` permission, asked here the first time and kept
// until "Stop reading"): switch one on or off, open its options, or remove it (the browser asks to confirm). Nothing
// of this list is stored or sent. Firefox lets an extension switch only themes, so there the switch is left out for
// the rest.
const firefox = navigator.userAgent.includes('Firefox/');
async function extensionItems(query) {
  const words = query.toLowerCase();
  const all = (await chrome.management.getAll())
    .filter((x) => x.id !== chrome.runtime.id && ['extension', 'theme'].includes(x.type) && (!words || x.name.toLowerCase().includes(words)))
    .sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.name.localeCompare(b.name));
  return all.map(extensionItem);
}
function extensionItem(x) {
  const li = document.createElement('li');
  li.className = 'ext' + (x.enabled ? '' : ' off');
  const pic = (x.icons || []).sort((a, b) => a.size - b.size).find((i) => i.size >= 32) || x.icons?.at(-1);
  const img = Object.assign(new Image(), { alt: '', loading: 'lazy', width: 20, height: 20 });
  if (pic) img.src = pic.url;
  img.onerror = () => img.replaceWith(Object.assign(document.createElement('span'), { className: 'ext-letter', textContent: x.name.slice(0, 1).toUpperCase() }));
  const name = document.createElement('span');
  name.className = 'ext-name';
  name.textContent = x.name;
  name.title = `${x.name} ${x.version}${x.type === 'theme' ? ` · ${t('extensionTheme')}` : ''}`;
  li.append(img, name);
  if (x.optionsUrl && x.enabled) {
    const options = document.createElement('button');
    options.type = 'button';
    options.className = 'icon-btn';
    options.title = t('extensionOptions');
    options.setAttribute('aria-label', `${options.title}: ${x.name}`);
    options.append(icon('i-settings'));
    options.addEventListener('click', () => chrome.tabs.create({ url: x.optionsUrl }));
    li.append(options);
  }
  if (x.mayDisable !== false && (!firefox || x.type === 'theme')) {
    const sw = document.createElement('input');
    sw.type = 'checkbox';
    sw.className = 'switch';
    sw.checked = x.enabled;
    sw.title = t(x.enabled ? 'extensionOn' : 'extensionOff');
    sw.setAttribute('aria-label', `${t('extensionSwitch')}: ${x.name}`);
    sw.addEventListener('change', async () => {
      try {
        await chrome.management.setEnabled(x.id, sw.checked);
      } catch (err) {
        showError(err.message);
      }
      showDrawer();
    });
    li.append(sw);
  }
  if (x.mayDisable !== false && chrome.management.uninstall) { // Firefox has no uninstall for other add-ons
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'icon-btn';
    remove.title = t('extensionRemove');
    remove.setAttribute('aria-label', `${remove.title}: ${x.name}`);
    remove.append(icon('i-trash'));
    remove.addEventListener('click', async () => {
      try {
        await chrome.management.uninstall(x.id, { showConfirmDialog: true });
      } catch {} // the user said no
      showDrawer();
    });
    li.append(remove);
  }
  return li;
}


// ---------- open and recently closed tabs ----------
// The Tabs tab is a session tool: switch to a tab, close one, add one as a dial, or keep the window's web pages as
// a new group. Internal pages can be switched to but never become dials or part of a saved session group.
const tabIcon = (url, title) => {
  if (browserIcons) return Object.assign(new Image(), { alt: '', loading: 'lazy', src: faviconUrl(url, 32) });
  const badge = document.createElement('span');
  badge.className = 'host-badge';
  badge.style.setProperty('--hue', hostHue(url));
  badge.textContent = (title || hostOf(url) || '?').charAt(0).toUpperCase();
  badge.setAttribute('aria-hidden', 'true');
  return badge;
};
// A page dragged from the drawer: a new dial for the grid, and for the task cards on the live desk the page itself.
const startPageDrag = (e, url, title) => {
  dragId = (dragNew = { id: uid(), url: normalizeUrl(url), title: shortTitle(title), image: '' }).id;
  e.dataTransfer?.setData(TAB_DRAG_MIME, JSON.stringify({ url: normalizeUrl(url), title: shortTitle(title) || title || '' }));
};
const addPageButton = (li, url, title) => {
  li.draggable = true;
  const group = targetGroup(state, activeGroup().id);
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'icon-btn';
  const label = title || hostOf(url);
  const mark = (done) => {
    add.replaceChildren(icon(done ? 'i-check' : 'i-plus'));
    add.disabled = done;
    add.title = t(done ? 'alreadyIn' : 'addTo', group.name);
    add.setAttribute('aria-label', `${add.title}: ${label}`);
  };
  mark(dialsOf(group).some((d) => sameUrl(d.url, url)));
  add.addEventListener('click', () => {
    addDialAtomic(group.id, { url, title: shortTitle(title) }).then(() => mark(true));
  });
  li.addEventListener('dragstart', (e) => startPageDrag(e, url, title));
  li.addEventListener('dragend', endDrag);
  return add;
};

function tabItem(tab) {
  const li = document.createElement('li');
  li.className = 'page browser-tab';
  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'page-open';
  open.title = tab.url || '';
  const label = document.createElement('span');
  label.className = 'tab-label';
  const title = document.createElement('span');
  title.textContent = tab.title || hostOf(tab.url) || tab.url || t('tabsUntitled');
  const host = document.createElement('small');
  host.textContent = hostOf(tab.url) || tab.url || '';
  label.append(title, host);
  open.append(tabIcon(tab.url || '', tab.title), label);
  open.addEventListener('click', async () => {
    try {
      await chrome.tabs.update(tab.id, { active: true });
      await chrome.windows?.update?.(tab.windowId, { focused: true });
      drawer.close();
    } catch (err) {
      showError(err.message);
      showDrawer();
    }
  });
  li.append(open);
  if (validBookmarkUrl(tab.url)) li.append(addPageButton(li, tab.url, tab.title));
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'icon-btn';
  close.title = t('tabsClose');
  close.setAttribute('aria-label', `${close.title}: ${title.textContent}`);
  close.append(icon('i-close'));
  close.addEventListener('click', async () => {
    close.disabled = true;
    try {
      await chrome.tabs.remove(tab.id);
    } catch {}
    showDrawer();
  });
  li.append(close);
  return li;
}

function sessionItem(session) {
  const tab = session.tab;
  const li = document.createElement('li');
  li.className = 'page browser-tab session-tab';
  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'page-open';
  open.title = tab.url || '';
  const label = document.createElement('span');
  label.className = 'tab-label';
  const title = document.createElement('span');
  title.textContent = tab.title || hostOf(tab.url) || tab.url || t('tabsUntitled');
  const host = document.createElement('small');
  host.textContent = hostOf(tab.url) || tab.url || '';
  label.append(title, host);
  open.append(tabIcon(tab.url || '', tab.title), label);
  open.addEventListener('click', async () => {
    try {
      await chrome.sessions.restore(tab.sessionId);
      drawer.close();
    } catch (err) {
      showError(err.message);
    }
  });
  li.append(open);
  if (validBookmarkUrl(tab.url)) li.append(addPageButton(li, tab.url, tab.title));
  return li;
}

function closedWindowItem(row) {
  const li = document.createElement('li');
  li.className = 'page browser-tab session-tab closed-window';
  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'page-open';
  const label = document.createElement('span');
  label.className = 'tab-label';
  const title = document.createElement('span');
  title.textContent = t('tabsClosedWindow', String(row.count));
  const sites = document.createElement('small');
  sites.textContent = row.sites.join(' · ');
  label.append(title, sites);
  open.append(tabIcon(row.first.url || '', row.first.title), label);
  open.addEventListener('click', async () => {
    try {
      await chrome.sessions.restore(row.sessionId);
      drawer.close();
    } catch (err) {
      showError(err.message);
    }
  });
  li.append(open);
  return li;
}

// The automatic snapshots (snapshots.js) kept on this computer, folded away under the tabs: each can bring its windows back.
function snapshotsBox(snapshots) {
  const li = document.createElement('li');
  const box = document.createElement('details');
  box.className = 'snapshots-box';
  const summary = document.createElement('summary');
  summary.append(Object.assign(document.createElement('span'), { textContent: t('snapshotsTitle') }),
    Object.assign(document.createElement('span'), { className: 'session-count', textContent: new Intl.NumberFormat(uiLanguage()).format(snapshots.length) }));
  const list = document.createElement('ul');
  list.className = 'snapshot-list';
  list.append(...snapshots.map((snap) => {
    const row = document.createElement('li');
    row.className = 'saved-session';
    const hosts = [...new Set(snap.windows.flatMap((win) => win.tabs.map((tab) => hostOf(tab.url))))].slice(0, 3).join(', ');
    const text = document.createElement('span');
    text.append(Object.assign(document.createElement('b'), { textContent: when(snap.at) }),
      Object.assign(document.createElement('small'), { textContent: [t('snapshotsMeta', String(snap.windows.length), String(snap.tabCount)), hosts].filter(Boolean).join(' · ') }));
    const restore = Object.assign(document.createElement('button'), { type: 'button', className: 'btn secondary', textContent: t('snapshotsRestore') });
    restore.addEventListener('click', async () => {
      restore.disabled = true;
      try {
        const res = await restoreSnapshot(snap);
        drawer.close();
        showError(t('snapshotsRestored', String(res.tabs)), true);
      } catch (err) {
        restore.disabled = false;
        showError(err.message);
      }
    });
    row.append(text, restore);
    return row;
  }));
  box.append(summary, Object.assign(document.createElement('p'), { className: 'hint', textContent: t('snapshotsHint') }), list);
  li.append(box);
  return li;
}

async function saveWindowTabs() {
  let tabs = [];
  try {
    tabs = await queryNormalTabs({ currentWindow: true });
  } catch (err) {
    showError(err.message);
    return;
  }
  const sites = [];
  for (const tab of tabs) {
    if (!validBookmarkUrl(tab.url)) continue;
    const url = normalizeUrl(tab.url);
    if (!url || sites.some((site) => sameUrl(site.url, url))) continue;
    sites.push({ id: uid(), url, title: shortTitle(tab.title), image: '' });
  }
  if (!sites.length) return showError(t('tabsSessionEmpty'), true);
  const base = t('tabsSessionName', new Date().toLocaleDateString('sv'));
  const names = new Set(state.groups.map((g) => g.name.toLowerCase()));
  let name = base;
  for (let n = 2; names.has(name.toLowerCase()); n++) name = `${base} ${n}`;
  const gid = uid();
  const ranks = rebalanceRanks(sites.length);
  const ops = [
    { kind: 'group', id: gid, name, rank: rankBetween(ownGroups(state.groups).at(-1)?.rank || '', ''), deleted: false },
    ...sites.map((s, i) => ({ kind: 'dial', id: uid(), parent: gid, url: s.url, title: s.title, rank: ranks[i], deleted: false })),
  ];
  const wsOp = includeWorkspaceSettingOp(gid);
  if (wsOp) ops.push(wsOp);
  await commitOps(ops, { op: 'saveWindowTabs', draw: redraw });
  await setActiveGroup(gid);
  refreshState();
  redraw();
  drawer.close();
  showError(t('tabsSessionSaved', plural(sites.length, 'nDials'), name), true);
}

const sectionHeading = ({ key, number }) => (key === 'tabsCurrentWindow' ? t('tabsCurrentWindow') : key === 'tabsOtherWindow' ? t('tabsOtherWindow', String(number)) : t('tabsOpen'));

// A window's heading in the Tabs tab with its in-place tab grouping and tuck-to-cards actions.
function windowHeading(section, windowId) {
  const li = Object.assign(document.createElement('li'), { className: 'day drawer-section-head' });
  const actions = Object.assign(document.createElement('span'), { className: 'drawer-win-actions' });
  const groupBtn = Object.assign(document.createElement('button'), { type: 'button', className: 'drawer-win-group', textContent: t('groupWindowShort') });
  groupBtn.addEventListener('click', async () => {
    groupBtn.disabled = true;
    try {
      drawer.close();
      await workspaceApi?.groupWindow?.(windowId);
    } finally {
      groupBtn.disabled = false;
    }
  });
  const organize = Object.assign(document.createElement('button'), { type: 'button', className: 'drawer-win-organize', textContent: t('organizeThisWindow') });
  organize.addEventListener('click', () => {
    drawer.close();
    workspaceApi?.organizeWindow?.(windowId);
  });
  actions.append(groupBtn, organize);
  li.append(Object.assign(document.createElement('span'), { textContent: sectionHeading(section) }), actions);
  return li;
}

async function tabItems(query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const match = (title = '', url = '') => !words.length || words.every((word) => title.toLowerCase().includes(word) || url.toLowerCase().includes(word));
  const items = [];
  const actions = document.createElement('li');
  actions.className = 'tab-actions';
  const save = document.createElement('button');
  save.type = 'button';
  save.className = 'btn secondary';
  save.textContent = t('tabsSaveWindow');
  save.addEventListener('click', saveWindowTabs);
  actions.append(save);
  items.push(actions);

  const currentWindowId = () => Promise.resolve().then(() => chrome.windows.getCurrent()).then((win) => win?.id)
    .catch(() => chrome.tabs.query({ currentWindow: true }).then((tabs) => tabs[0]?.windowId, () => undefined));
  let openTabs = [], currentId, tabGroups = [];
  try {
    [openTabs, currentId, tabGroups] = await Promise.all([queryNormalTabs({}), currentWindowId(), queryTabGroups()]);
  } catch {}
  const groups = groupTabsByWindow(openTabs, currentId, (tab) => match(tab.title, tab.url));
  for (const [i, section] of openTabSections(groups).entries()) {
    items.push(windowHeading(section, groups[i].windowId));
    items.push(...tabGroupRows(section.tabs, tabGroups, tabItem, words.length > 0));
  }

  if (chrome.sessions?.getRecentlyClosed) {
    let sessions = [];
    try {
      sessions = publicSessions(await chrome.sessions.getRecentlyClosed({ maxResults: 15 }));
    } catch {}
    const closed = sessions.flatMap((session) => {
      if (session.tab) return match(session.tab.title, session.tab.url) ? [sessionItem(session)] : [];
      const row = closedWindowRow(session, (tab) => match(tab.title, tab.url));
      return row ? [closedWindowItem(row)] : [];
    });
    if (closed.length) {
      items.push(Object.assign(document.createElement('li'), { className: 'day', textContent: t('tabsRecentlyClosed') }));
      items.push(...closed);
    }
  }

  const snapshots = (await loadSnapshots().catch(() => [])).filter((snap) => snap.windows.some((win) => win.tabs.some((tab) => match(tab.title, tab.url))));
  if (snapshots.length) items.push(snapshotsBox(snapshots));
  return items;
}

// A page in the drawer: its link, and a button that adds it to the group on screen (or to the user's first own group,
// on a team group they can't change), or says it is there already.
function pageItem(url, title) {
  const li = document.createElement('li');
  li.className = 'page';
  const a = document.createElement('a');
  a.href = url;
  a.title = url;
  if (browserIcons) {
    const fav = Object.assign(new Image(), { alt: '', loading: 'lazy', src: faviconUrl(url, 32) });
    a.append(fav);
  } else { // Firefox would ask each site for its icon: there a soft colored initial stands for it, without a request
    const badge = document.createElement('span');
    badge.className = 'host-badge';
    badge.style.setProperty('--hue', hostHue(url));
    badge.textContent = (title || hostOf(url)).charAt(0).toUpperCase();
    badge.setAttribute('aria-hidden', 'true');
    a.append(badge);
  }
  const label = document.createElement('span');
  label.textContent = title || hostOf(url);
  a.append(label);
  const group = targetGroup(state, activeGroup().id);
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'icon-btn';
  const mark = (done) => {
    add.replaceChildren(icon(done ? 'i-check' : 'i-plus'));
    add.disabled = done;
    add.title = t(done ? 'alreadyIn' : 'addTo', group.name);
    add.setAttribute('aria-label', `${add.title}: ${label.textContent}`);
  };
  mark(dialsOf(group).some((d) => sameUrl(d.url, url)));
  add.addEventListener('click', () => {
    addDialAtomic(group.id, { url, title: shortTitle(title) }).then(() => mark(true));
  });
  li.addEventListener('dragstart', (e) => startPageDrag(e, url, title));
  li.addEventListener('dragend', endDrag);
  li.append(a, add);
  return li;
}

// ---------- notes ----------
// The user's notes (notes.js), in a drawer down the right side: the list, newest first, then the note picked, written
// in place under a toolbar. A note is stored half a second after the last change and when the drawer closes; one left
// empty goes when another is picked or the drawer closes. What is pasted is cleaned first (clean), and pictures are made
// small enough to sync (MAX_DATA). A link opens with Ctrl or ⌘ held, a checklist item ticks by its box.
// ponytail: a change made in the last half second before the tab closes may not be kept.
const notesDialog = $('#notes');
const editor = $('#note-editor');
editor.dataset.placeholder = t('notePlaceholder');
document.execCommand('defaultParagraphSeparator', false, 'p');
let noteId = null; // the note in the editor
let shownRev = null; // and which version of it
let shownBaseSeen = null; // branch/hlc snapshot the editor actually displayed
let shownBodyReady = false;
let noteTimer = null;
let draftNote = null; // unsaved new blank note before user types
const noteBaseSeenOf = (note) => (note && typeof note.actor === 'string' && note.hlc ? { [note.actor]: note.hlc } : null);
const NOTE_CID_IMG_RE = /<img\b[^>]*>/gi;
const NOTE_DATA_CID_RE = /\bdata-cid\s*=\s*(["'])([A-Za-z0-9_-]{32})\1/i;
const renderNoteHtml = (raw) => {
  const cleaned = clean(raw || '');
  if (!cleaned.includes('data-cid')) return cleaned;
  return cleaned.replace(NOTE_CID_IMG_RE, (tag) => {
    const m = NOTE_DATA_CID_RE.exec(tag);
    if (!m) return tag;
    const cid = m[2];
    activeMediaCids.add(cid);
    const url = cidUrlMap.get(cid);
    if (!url) { ensureCidLoaded(cid); return tag; }
    return tag.replace(/\s*\bsrc\s*=\s*(["'])[^"']*\1/gi, '').replace(/^<img\b/i, `<img src="${url}"`);
  });
};
const hydrateNoteImages = (root) => {
  if (!root?.querySelectorAll) return;
  for (const img of root.querySelectorAll('img[data-cid]')) {
    const cid = img.getAttribute('data-cid') || '';
    if (!/^[A-Za-z0-9_-]{32}$/.test(cid)) continue;
    activeMediaCids.add(cid);
    const url = cidUrlMap.get(cid);
    if (url) { if (img.getAttribute('src') !== url) img.setAttribute('src', url); }
    else ensureCidLoaded(cid);
  }
};
const serializeNoteHtml = (raw) => {
  const cleaned = clean(raw || '');
  const cids = new Set();
  const html = cleaned.replace(NOTE_CID_IMG_RE, (tag) => {
    const m = NOTE_DATA_CID_RE.exec(tag);
    if (!m) return tag;
    cids.add(m[2]);
    return tag.replace(/\s*\bsrc\s*=\s*(["'])blob:[^"']*\1/gi, '');
  });
  return { html, mediaCids: [...cids].sort() };
};
const noteHtmlOf = (n) => {
  if (!n) return '';
  if (n.html) return n.html;
  if (n.bodyCid && noteBodyCache.has(n.bodyCid)) return noteBodyCache.get(n.bodyCid);
  if (n.bodyCid && !noteBodyPending.has(n.bodyCid)) {
    noteBodyPending.add(n.bodyCid);
    getBlob(n.bodyCid).then(async (blob) => {
      noteBodyPending.delete(n.bodyCid);
      if (!blob) return;
      const text = await blob.text();
      noteBodyCache.set(n.bodyCid, text);
      if (text.includes('data-cid')) for (const m of text.matchAll(/\bdata-cid\s*=\s*(["'])([A-Za-z0-9_-]{32})\1/gi)) { activeMediaCids.add(m[2]); ensureCidLoaded(m[2]); }
      if (notesDialog.open) showNotes();
      drawSticky();
    }).catch(() => { noteBodyPending.delete(n.bodyCid); });
  }
  return '';
};
const currentNote = () => (draftNote && draftNote.id === noteId ? draftNote : readyNotes(state.notes).find((n) => n.id === noteId));
const notesInOrder = () => orderedNotes(readyNotes(state.notes), state.settings.pinnedNotes);
const textOf = (html) => new DOMParser().parseFromString(clean(html).replace(/<\/(p|h\d|li|blockquote|pre|td|th)>|<br>/g, '\n'), 'text/html').body.textContent;
const noteBlank = (html) => !textOf(html).trim() && !/<(img|table|hr)\b/.test(html);
const noteTitle = (note) => textOf(noteHtmlOf(note)).split('\n').map((line) => line.trim()).filter(Boolean)[0] || t('newNote');
const markEmpty = () => editor.toggleAttribute('data-empty', noteBlank(editor.innerHTML));

// What the user should know about their notes not syncing: the room is full, or sync failed.
async function warnNotes() {
  const ch = await getSyncChannel();
  const text = ch === 'off' ? '' : syncLastError || (lastQuotaExceeded && ch === 'browser' ? t('syncQuotaExceeded') : '');
  $('#notes-warning').textContent = text;
  $('#notes-warning').hidden = !text;
}

function showNotes() {
  warnNotes();
  if (!currentNote()) pickNote(notesInOrder()[0]?.id, false);
  const pinned = new Set(state.settings.pinnedNotes || []);
  const needle = $('#note-search').value.trim().toLowerCase();
  const listed = notesInOrder().filter((note) => !needle || textOf(noteHtmlOf(note)).toLowerCase().includes(needle));
  const rows = listed.map((note) => {
    const [title, second = ''] = textOf(noteHtmlOf(note)).split('\n').map((line) => line.trim()).filter(Boolean);
    const li = document.createElement('li');
    if (note.id === noteId) li.setAttribute('aria-current', 'true');
    const titleEl = document.createElement('span');
    titleEl.className = 'title';
    if (pinned.has(note.id)) titleEl.append(icon('i-pin'));
    titleEl.append(Object.assign(document.createElement('span'), { textContent: title || t('newNote') }));
    if (note.conflict || note.id.startsWith('cf_')) {
      titleEl.append(Object.assign(document.createElement('span'), { className: 'note-conflict-badge', textContent: t('noteConflictBadge') }));
    }
    li.append(titleEl,
      Object.assign(document.createElement('span'), { className: 'more', textContent: [when(note.at), second].filter(Boolean).join(' · ') }));
    li.addEventListener('click', () => { pickNote(note.id); editor.focus(); });
    return li;
  });
  if (needle && !rows.length) rows.push(Object.assign(document.createElement('li'), { className: 'none', textContent: t('notesNoMatch') }));
  $('#note-list').replaceChildren(...rows);
  const note = currentNote();
  const isPinned = note && pinned.has(note.id);
  const pin = $('#note-pin');
  pin.disabled = !note || Boolean(draftNote && note.id === draftNote.id);
  pin.setAttribute('aria-pressed', String(Boolean(isPinned)));
  pin.title = t(isPinned ? 'unpinNote' : 'pinNote');
  pin.setAttribute('aria-label', pin.title);
  const exportButton = $('#note-export');
  exportButton.disabled = !note;
  const stickyButton = $('#note-sticky');
  const isSticky = note && state.settings.stickyNote === note.id;
  stickyButton.disabled = !note || Boolean(draftNote && note.id === draftNote.id);
  stickyButton.setAttribute('aria-pressed', String(Boolean(isSticky)));
  stickyButton.title = t(isSticky ? 'unpinSticky' : 'stickyNote');
  stickyButton.setAttribute('aria-label', stickyButton.title);
  const nRev = note ? noteRevOf(note) : null;
  const raw = note ? noteHtmlOf(note) : '';
  const bodyReady = Boolean(raw) || !note?.bodyCid;
  if (note && (nRev !== shownRev || (bodyReady && !shownBodyReady)) && document.activeElement !== editor) { // changed elsewhere or body arrived
    editor.innerHTML = renderNoteHtml(raw) || '<p><br></p>';
    shownRev = nRev;
    shownBaseSeen = noteBaseSeenOf(note);
    shownBodyReady = bodyReady;
    markEmpty();
  } else if (note && bodyReady && !shownBodyReady && noteBlank(editor.innerHTML)) {
    editor.innerHTML = renderNoteHtml(raw) || '<p><br></p>';
    shownBaseSeen = noteBaseSeenOf(note);
    shownBodyReady = true;
    markEmpty();
  } else {
    hydrateNoteImages(editor);
  }
}

// Put a note in the editor (none: a new draft note), storing the one that was there; empty persisted notes go on close.
function pickNote(id, draw = true) {
  keepNote();
  if (!id) {
    draftNote = newNote();
    noteId = draftNote.id;
    shownRev = noteRevOf(draftNote);
    shownBaseSeen = null;
  } else {
    const found = readyNotes(state.notes).find((n) => n.id === id);
    if (!found) {
      draftNote = newNote();
      noteId = draftNote.id;
      shownRev = noteRevOf(draftNote);
      shownBaseSeen = null;
    } else {
      draftNote = null;
      noteId = found.id;
      shownRev = noteRevOf(found);
      shownBaseSeen = noteBaseSeenOf(found);
    }
  }
  const active = currentNote();
  const raw = noteHtmlOf(active);
  shownBodyReady = Boolean(raw) || !active?.bodyCid;
  editor.innerHTML = renderNoteHtml(raw) || '<p><br></p>';
  markEmpty();
  if (draw) showNotes();
}

function dropEmpty(keep) {
  const emptyIds = state.notes.filter((n) => n.id !== keep && !n.bodyCid && typeof n.html === 'string' && noteBlank(n.html)).map((n) => n.id);
  if (!emptyIds.length) return;
  const ops = emptyIds.map((id) => ({ kind: 'note', id, deleted: true }));
  if (state.settings.stickyNote && emptyIds.includes(state.settings.stickyNote)) ops.push({ kind: 'setting', id: 'stickyNote', value: '' });
  commitOps(ops, { op: 'dropEmptyNotes' });
}

// Store what the editor has, if it changed.
function keepNote() {
  if (!noteTimer) return;
  clearTimeout(noteTimer);
  noteTimer = null;
  const note = currentNote();
  const { html, mediaCids } = serializeNoteHtml(editor.innerHTML);
  if (!note) return;
  if (draftNote && note.id === draftNote.id) {
    if (noteBlank(html)) return;
    const savedId = draftNote.id;
    draftNote = null;
    const bodyBlob = html.length > 4096 ? new Blob([html], { type: 'text/html;charset=utf-8' }) : null;
    upsertNote({ id: savedId, html: bodyBlob ? '' : html, bodyBlob, mediaCids }).then(() => {
      refreshState();
      const created = state.notes.find((n) => n.id === savedId);
      if (created) { noteId = created.id; shownRev = noteRevOf(created); shownBaseSeen = noteBaseSeenOf(created); }
      $('#note-status').textContent = t('noteSaved');
      if (notesDialog.open) showNotes();
      shareLook();
    }).catch((err) => showError(err.message));
    return;
  }
  if (html === serializeNoteHtml(noteHtmlOf(note)).html) return;
  const targetId = note.id;
  const baseSeen = shownBaseSeen;
  const bodyBlob = html.length > 4096 ? new Blob([html], { type: 'text/html;charset=utf-8' }) : null;
  upsertNote({ id: targetId, html: bodyBlob ? '' : html, bodyBlob, mediaCids, baseSeen }).then(() => {
    refreshState();
    const updated = state.notes.find((n) => n.id === targetId);
    if (updated) { noteId = updated.id; shownRev = noteRevOf(updated); shownBaseSeen = noteBaseSeenOf(updated); }
    $('#note-status').textContent = t('noteSaved');
    drawSticky();
    shareLook();
  }).catch((err) => showError(err.message));
}
const changed = () => {
  markEmpty();
  $('#note-status').textContent = '';
  clearTimeout(noteTimer);
  noteTimer = setTimeout(keepNote, 250);
};

$('#open-notes').addEventListener('click', () => {
  notesDialog.showModal();
  pickNote(currentNote()?.id || notesInOrder()[0]?.id);
  editor.focus();
});
$('#note-new').addEventListener('click', () => { pickNote(null); editor.focus(); });
$('#note-search').addEventListener('input', showNotes);
$('#note-pin').addEventListener('click', () => {
  const note = currentNote();
  if (!note || (draftNote && note.id === draftNote.id)) return;
  const pinned = new Set(state.settings.pinnedNotes || []);
  const p = pinned.has(note.id) ? removeSettingItem('pinnedNotes', note.id) : setSettingItem('pinnedNotes', note.id, true);
  p.then(() => saveAndRender()).catch((err) => showError(err.message));
});
$('#note-sticky').addEventListener('click', () => {
  keepNote();
  const note = currentNote();
  if (!note || (draftNote && note.id === draftNote.id)) return;
  commitSettings({ stickyNote: state.settings.stickyNote === note.id ? '' : note.id });
});
$('#note-export').addEventListener('click', () => {
  keepNote();
  const note = currentNote();
  if (!note) return;
  const markdown = noteToMarkdown(clean(noteHtmlOf(note)));
  const first = noteTitle(note).replace(/[\\/:*?"<>|\x00-\x1f]/g, '').trim().slice(0, 60);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }));
  a.download = `${first || 'tabdial-note'}.md`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
$('#note-delete').addEventListener('click', () => {
  const note = currentNote();
  if (!note) return;
  const isDraft = Boolean(draftNote && note.id === draftNote.id);
  if (!noteBlank(noteHtmlOf(note)) && !confirm(t('confirmDeleteNote'))) return;
  clearTimeout(noteTimer);
  noteTimer = null;
  if (isDraft) {
    draftNote = null;
    pickNote(notesInOrder()[0]?.id);
    return;
  }
  const ops = [{ kind: 'note', id: note.id, deleted: true }];
  if (state.settings.stickyNote === note.id) ops.push({ kind: 'setting', id: 'stickyNote', value: '' });
  if ((state.settings.pinnedNotes || []).includes(note.id)) ops.push({ kind: 'setting_item', setKey: 'pinnedNotes', itemId: note.id, deleted: true });
  commitOps(ops, { op: 'deleteNote' }).then(() => pickNote(notesInOrder()[0]?.id));
});
notesDialog.addEventListener('close', () => { keepNote(); dropEmpty(); firstDay.syncState(); });
addEventListener('pagehide', () => { keepNote(); flushTodoEdit(); });
let lastVisibleSyncAt = 0;
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    keepNote();
    flushTodoEdit();
    return;
  }
  reloadFromDb().then(() => {
    refreshState();
    redraw();
  }).catch(() => {});
  const now = Date.now();
  if (now - lastVisibleSyncAt >= 60_000) {
    lastVisibleSyncAt = now;
    runSyncNow();
  }
});


// The selection in the editor, kept for the toolbar's color and picture pickers, which take the focus.
let noteRange = null;
document.addEventListener('selectionchange', () => {
  const sel = getSelection();
  if (!sel.rangeCount || !editor.contains(sel.anchorNode)) return;
  noteRange = sel.getRangeAt(0).cloneRange();
  $('#table-tools').hidden = !at()?.closest('td, th');
  for (const b of $('#note-tools').querySelectorAll('[data-cmd]')) b.setAttribute('aria-pressed', String(document.queryCommandState(b.dataset.cmd)));
});
const at = () => { const node = getSelection().anchorNode; return node?.nodeType === Node.TEXT_NODE ? node.parentElement : node; };
function format(command, value) {
  editor.focus();
  if (noteRange && !editor.contains(getSelection().anchorNode)) {
    getSelection().removeAllRanges();
    getSelection().addRange(noteRange);
  }
  document.execCommand('styleWithCSS', false, command === 'foreColor' || command === 'hiliteColor'); // a color is a style; bold is <b>
  document.execCommand(command, false, value);
  changed();
}

$('#note-tools').addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault(); }); // the editor keeps its selection
$('#note-tools').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b?.dataset.cmd) format(b.dataset.cmd);
  else if (b?.dataset.block) format('formatBlock', document.queryCommandValue('formatBlock').toLowerCase() === b.dataset.block ? 'p' : b.dataset.block);
  else if (b?.dataset.table) tableEdit(b.dataset.table);
});
$('#note-color').addEventListener('change', (e) => format('foreColor', e.target.value));
$('#note-highlight').addEventListener('change', (e) => format('hiliteColor', e.target.value));
$('#note-checklist').addEventListener('click', checklist);
function checklist() {
  const list = at()?.closest('ul, ol');
  if (list?.matches('ul[data-checklist]')) return format('insertUnorderedList'); // off
  if (list?.tagName !== 'UL') format('insertUnorderedList');
  at()?.closest('ul')?.setAttribute('data-checklist', '');
  changed();
}
$('#note-link').addEventListener('click', () => {
  const range = noteRange;
  let url = prompt(t('linkAddress'), 'https://')?.trim();
  if (!url || url === 'https://') return;
  if (!/^(https?:|mailto:)/i.test(url)) url = `https://${url}`;
  noteRange = range;
  if (range && !range.collapsed) format('createLink', url);
  else format('insertHTML', clean(`<a href="${url.replace(/"/g, '%22')}">${url.replace(/</g, '&lt;')}</a>&nbsp;`));
});
$('#note-table').addEventListener('click', () => {
  const row = `<tr>${'<td><br></td>'.repeat(3)}</tr>`;
  format('insertHTML', `<table><tbody>${row.repeat(3)}</tbody></table><p><br></p>`);
});
function tableEdit(what) {
  const cell = at()?.closest('td, th');
  if (!cell) return;
  const table = cell.closest('table');
  const i = cell.cellIndex;
  const emptyCell = (tag = 'td') => Object.assign(document.createElement(tag), { innerHTML: '<br>' });
  if (what === 'row') {
    const tr = document.createElement('tr');
    tr.append(...Array.from(cell.parentElement.cells, () => emptyCell()));
    cell.parentElement.after(tr);
  } else if (what === 'column') for (const tr of table.rows) (tr.cells[i] ? tr.cells[i].after(emptyCell(tr.cells[i].tagName)) : tr.append(emptyCell()));
  else if (what === '-row') (table.rows.length > 1 ? cell.parentElement.remove() : table.remove());
  else if (cell.parentElement.cells.length > 1) for (const tr of table.rows) tr.cells[i]?.remove();
  else table.remove();
  changed();
}

$('#note-image').addEventListener('change', (e) => { insertPictures([...e.target.files]); e.target.value = ''; });
editor.addEventListener('paste', (e) => {
  const files = [...e.clipboardData.files];
  const html = e.clipboardData.getData('text/html');
  if (!files.length && !html) return; // plain text: as the browser pastes it
  e.preventDefault();
  if (files.length) insertPictures(files);
  else format('insertHTML', clean(html));
});
editor.addEventListener('drop', (e) => {
  const files = [...e.dataTransfer.files];
  if (!files.length) return;
  e.preventDefault();
  insertPictures(files);
});
// Small enough for sync to carry (sync.js MAX_DATA): a photo is made smaller until it is.
async function insertPictures(files) {
  for (const file of files.filter((f) => /^image\/(png|jpeg|gif|webp)$/.test(f.type))) {
    let data = await readAsDataUrl(file, 1200, 140_000);
    for (const side of [900, 600, 400]) if (data.length > MAX_DATA) data = await readAsDataUrl(file, side);
    format('insertHTML', `<img src="${data}">`);
  }
}

editor.addEventListener('input', (e) => {
  if (e.inputType === 'insertText' && e.data === ' ') shortcut();
  if (e.inputType === 'insertParagraph') at()?.closest('li')?.removeAttribute('data-done'); // a new item isn't done yet
  changed();
});
// Markdown at the start of a line: "- " or "* " a list, "1. " a numbered one, "[] " a checklist, "# " and "## "
// headings, "> " a quote.
const SHORTCUTS = { '-': 'insertUnorderedList', '*': 'insertUnorderedList', '1.': 'insertOrderedList', '[]': checklist, '#': 'h1', '##': 'h2', '>': 'blockquote' };
function shortcut() {
  const node = getSelection().anchorNode;
  const offset = getSelection().anchorOffset;
  if (node?.nodeType !== Node.TEXT_NODE || node.previousSibling) return;
  const mark = node.textContent.slice(0, offset).replace(/[\s ]$/, '');
  const does = Object.hasOwn(SHORTCUTS, mark) && SHORTCUTS[mark];
  if (!does || (typeof does === 'string' && does.startsWith('insert') && at().closest('li'))) return;
  getSelection().setBaseAndExtent(node, 0, node, offset);
  document.execCommand('delete'); // the mark, as typed
  if (typeof does === 'function') does();
  else if (does.startsWith('insert')) format(does);
  else format('formatBlock', does);
}
// Bold, italic, underline from the keyboard: Chrome does these itself, Firefox doesn't (on a Mac its ⌘B opens the bookmarks sidebar)
editor.addEventListener('keydown', (e) => {
  const command = editorFormatCommand(e);
  if (!command) return;
  e.preventDefault();
  format(command);
});
editor.addEventListener('click', (e) => {
  const item = e.target.closest('ul[data-checklist] > li');
  const r = item?.getBoundingClientRect();
  if (item && e.target === item && (rtl() ? r.right - e.clientX : e.clientX - r.left) < 24) {
    item.toggleAttribute('data-done');
    if (item.hasAttribute('data-done')) item.setAttribute('data-done', 'true');
    changed();
  }
  const link = e.target.closest('a[href]');
  if (link && (e.metaKey || e.ctrlKey)) open(link.href, '_blank', 'noopener');
});

// ---------- the note pinned to the page ----------
// A compact read-only card with the note chosen in the drawer. Its id (`stickyNote`) and position (`stickyAt`) follow
// the user with the look; if the note is gone or its body has not arrived, the card simply stays out of the way.
const stickyCard = $('#sticky');
const stickyNote = () => state.settings.stickyNote && readyNotes(state.notes).find((n) => n.id === state.settings.stickyNote);
const placeSticky = (x, y) => { stickyCard.style.setProperty('--x', x); stickyCard.style.setProperty('--y', y); };
function drawSticky() {
  const note = stickyNote();
  stickyCard.hidden = !note;
  if (!note) return;
  if (!stickyCard.classList.contains('moving')) placeSticky(...(state.settings.stickyAt || [0, 0.58]));
  const nRev = noteRevOf(note);
  const raw = noteHtmlOf(note);
  const stickySig = `${nRev}:${raw ? 1 : 0}`;
  if (stickyCard.dataset.rev === stickySig) { hydrateNoteImages($('#sticky-content')); return; }
  stickyCard.dataset.rev = stickySig;
  $('#sticky-heading').textContent = noteTitle(note);
  $('#sticky-content').innerHTML = renderNoteHtml(raw);
}
$('#sticky-edit').addEventListener('click', () => {
  const note = stickyNote();
  if (!note) return;
  notesDialog.showModal();
  pickNote(note.id);
  editor.focus();
});
$('#sticky-close').addEventListener('click', () => {
  commitSettings({ stickyNote: '' });
});
$('.sticky-bar').addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || e.target.closest('button')) return;
  e.preventDefault();
  const bar = e.currentTarget;
  const { left, top, width, height } = stickyCard.getBoundingClientRect();
  const [dx, dy] = [e.clientX - left, e.clientY - top];
  const share = (n, room) => Math.round(Math.min(1, Math.max(0, n / room || 0)) * 1000) / 1000;
  let spot = null;
  const move = (ev) => {
    placeSticky(...(spot = [share(ev.clientX - dx, innerWidth - width), share(ev.clientY - dy, innerHeight - height)]));
  };
  stickyCard.classList.add('moving');
  bar.setPointerCapture(e.pointerId);
  bar.addEventListener('pointermove', move);
  bar.addEventListener('lostpointercapture', () => {
    bar.removeEventListener('pointermove', move);
    stickyCard.classList.remove('moving');
    if (!spot) return;
    commitSettings({ stickyAt: spot });
  }, { once: true });
});

// ---------- to-dos ----------
// The to-dos (todos.js), in a card on the page that the header's button shows and hides. The user drags it by its bar
// anywhere: its place, x and y from 0 to 1 (`todoAt`), is across the room the window leaves around the card, so the
// card stays whole in any window and keeps to an edge it was put against. Whether it shows and where follow the user
// with the look (sync.js). A to-do is written in the field at the top (Enter adds it, first in the list), ticked by
// its box, changed in place (Enter or leaving it keeps the change; emptied, it goes) and dragged by its grip to another
// place in the list. One with a due date (its calendar button, or the one in the field for the next one) goes in a part
// of the list by when: gone by, today, tomorrow, later, soonest first; those with none follow in the user's order, and
// only they are dragged. Those done fold away under the list, the one done last first.
// ponytail: a to-do being changed when the tab closes keeps its old text.
const todoCard = $('#todo');
const todoById = (id) => state.todos.find((x) => x.id === id);
const placeTodo = (x, y) => { todoCard.style.setProperty('--x', x); todoCard.style.setProperty('--y', y); };
const editingTodo = () => document.activeElement?.matches('.todo-list .text');
// What the list on screen shows; it is drawn again only when that changes, so a click on it isn't lost to a redraw.
const todosNow = () => `${dayOf(new Date())} ${state.todos.map((x) => todoSigOf(x) + sectionOf(x.due)).join()}`;
let todosDrawn = '';

function drawTodos() {
  const on = state.settings.todoOn === true;
  todoCard.hidden = !on;
  $('#open-todo').setAttribute('aria-pressed', String(on));
  if (!on) return;
  if (!todoCard.classList.contains('moving')) placeTodo(...(state.settings.todoAt || [1, 0.15])); // at first: right, under the header
  clearClock();
  if (editingTodo() || todosNow() === todosDrawn) return; // while one is changed: drawn again once the change is kept
  todosDrawn = todosNow();
  const done = finished(state.todos);
  const list = pending(state.todos);
  const parts = SECTIONS.map((part) => [part, list.filter((x) => sectionOf(x.due) === part).sort(byDue)]).filter(([, xs]) => xs.length);
  $('#todo-dated').replaceChildren(...parts.map(([part, xs]) => {
    const box = Object.assign(document.createElement('section'), { className: 'todo-part' });
    box.dataset.part = part;
    const ul = Object.assign(document.createElement('ul'), { className: 'todo-list' });
    ul.append(...xs.map((x) => todoItem(x, part)));
    box.append(Object.assign(document.createElement('h3'), { className: 'todo-head', textContent: partName(part) }), ul);
    return box;
  }));
  const undated = list.filter((x) => !x.due);
  $('#todo-undated').hidden = !parts.length || !undated.length;
  $('#todo-list').replaceChildren(...undated.map((x) => todoItem(x)));
  $('#todo-done').hidden = !done.length;
  $('#todo-done summary').textContent = t('doneTodos', done.length);
  $('#todo-done-list').replaceChildren(...done.map(todoItem));
}

// In a narrow window the card can come over the clock and date: then it steps aside, if the window has the room.
function clearClock() {
  todoCard.style.removeProperty('--dx');
  if (todoCard.hidden || todoCard.classList.contains('moving')) return;
  const words = ['#clock', '#date']
    .map((id) => $(id))
    .filter((el) => el && !el.hidden)
    .map((el) => { const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect(); })
    .filter((r) => r.width > 0 && r.height > 0);
  if (!words.length) return;
  const text = {
    left: Math.min(...words.map((r) => r.left)),
    right: Math.max(...words.map((r) => r.right)),
    top: Math.min(...words.map((r) => r.top)),
    bottom: Math.max(...words.map((r) => r.bottom)),
  };
  const card = todoCard.getBoundingClientRect();
  if (card.bottom <= text.top || card.top >= text.bottom || card.right <= text.left || card.left >= text.right) return;
  const right = card.left + card.width / 2 > innerWidth / 2;
  const dx = right ? text.right + 12 - card.left : text.left - 12 - card.right;
  const pad = parseFloat(getComputedStyle(todoCard).getPropertyValue('--todo-pad')) || 8;
  if (right ? card.right + dx <= innerWidth - pad : card.left + dx >= pad) todoCard.style.setProperty('--dx', `${dx}px`);
}

// A due date as the list shows it: today, tomorrow or yesterday by name, else the day; then the time, if there is one.
// In the part for today or tomorrow, the day goes without saying.
const relativeDay = new Intl.RelativeTimeFormat(uiLanguage(), { numeric: 'auto' });
const dayName = (days) => relativeDay.format(days, 'day').replace(/^./, (c) => c.toUpperCase());
const partName = (part) => ({ over: t('todoOverdue'), today: dayName(0), tomorrow: dayName(1), later: t('todoLater') })[part];
function dueLabel(due, part) {
  const now = new Date();
  const at = new Date(due.includes('T') ? due : `${due}T00:00`);
  const days = (Date.UTC(at.getFullYear(), at.getMonth(), at.getDate()) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 864e5;
  const day = ['today', 'tomorrow'].includes(part) ? '' : Math.abs(days) <= 1 ? dayName(days)
    : at.toLocaleDateString(uiLanguage(), { month: 'short', day: 'numeric', ...(at.getFullYear() !== now.getFullYear() && { year: 'numeric' }) });
  const time = due.includes('T') ? at.toLocaleTimeString(uiLanguage(), { hour: 'numeric', minute: '2-digit' }) : '';
  return [day, time].filter(Boolean).join(' ');
}
function showDue(button, due, part, repeat = '') {
  repeat = cleanRepeat(repeat);
  const label = due ? dueLabel(due, part) : '';
  button.querySelector('span').textContent = label;
  const rep = repeat ? ` · ${repeatName(repeat)}` : '';
  button.setAttribute('aria-label', (due ? `${t('dueDate')}: ${dueLabel(due)}` : t('dueDate')) + rep);
  button.title = button.getAttribute('aria-label');
  if (repeat) button.dataset.repeat = repeat;
  else delete button.dataset.repeat;
}

const repeatName = (r) => ({ daily: t('repeatDaily'), weekly: t('repeatWeekly'), monthly: t('repeatMonthly') })[r] || '';
const cleanRepeat = (r) => (REPEATS.includes(r) ? r : '');

// What is typed in a to-do is kept as it is typed: input waits a moment, blur or the tab going away keeps it at once.
let todoEditTimer = null;
let editingText = null;
let editingOriginal = null; // what the to-do said when the writing started: Escape puts it back, whatever was kept meanwhile
function commitTodoEdit(text, final = false) {
  clearTimeout(todoEditTimer);
  todoEditTimer = null;
  const li = text.closest('li[data-id]');
  const todo = li && todoById(li.dataset.id);
  if (!todo) return;
  const now = text.textContent.replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
  if (now === todo.text) return;
  if (!now && !final) return; // empty in the middle of writing keeps the to-do; empty at the end removes it
  if (now) {
    li.querySelector('input[type=checkbox]')?.setAttribute('aria-label', now);
    upsertTodo({ id: todo.id, text: now, at: Date.now() }).then(() => saveAndRender()).catch((err) => showError(err.message));
  } else {
    deleteTodo(todo.id).then(() => saveAndRender()).catch((err) => showError(err.message));
  }
}
function flushTodoEdit() {
  if (editingText?.isConnected) commitTodoEdit(editingText);
}

function todoItem({ id, text: words, done, due: when, repeat }, part) {
  const li = document.createElement('li');
  li.dataset.id = id;
  const box = Object.assign(document.createElement('input'), { type: 'checkbox', checked: done });
  box.setAttribute('aria-label', words);
  box.addEventListener('change', () => {
    const todo = todoById(id);
    if (!todo) return;
    if (!todo.done && cleanRepeat(todo.repeat) && todo.due) {
      const prevDue = todo.due;
      const rolled = nextDue(todo.due, cleanRepeat(todo.repeat), new Date());
      if (rolled) {
        upsertTodo({ id, done: false, due: rolled, at: Date.now() }).then((res) => {
          saveAndRender();
          offerUndo(t('todoRepeated', dueLabel(rolled)), res?.undoId ? { undoId: res.undoId } : { todoRepeat: id, prevDue });
        }).catch((err) => showError(err.message));
        return;
      }
    }
    upsertTodo({ id, done: !todo.done, at: Date.now() }).then(() => saveAndRender()).catch((err) => showError(err.message));
  });
  const text = Object.assign(document.createElement('span'), { className: 'text', textContent: words, spellcheck: false });
  text.contentEditable = 'plaintext-only';
  text.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); text.blur(); }
    if (e.key === 'Escape') { text.textContent = editingOriginal ?? todoById(id)?.text ?? words; text.blur(); }
  });
  text.addEventListener('focus', () => { editingText = text; editingOriginal = todoById(id)?.text ?? words; });
  text.addEventListener('input', () => {
    editingText = text;
    clearTimeout(todoEditTimer);
    todoEditTimer = setTimeout(() => commitTodoEdit(text), 300);
  });
  text.addEventListener('blur', () => {
    commitTodoEdit(text, true);
    if (editingText === text) editingText = editingOriginal = null;
  });
  const remove = Object.assign(document.createElement('button'), { type: 'button', className: 'icon-btn', title: t('deleteTodo') });
  remove.setAttribute('aria-label', t('deleteTodo'));
  remove.append(icon('i-close'));
  remove.addEventListener('click', () => {
    deleteTodo(id).then(() => saveAndRender()).catch((err) => showError(err.message));
  });
  if (done) { li.append(box, text, remove); return li; }
  const grip = icon('i-grip');
  grip.classList.add('grip');
  grip.addEventListener('pointerdown', () => { li.draggable = true; }); // by its grip only: the text is for writing in
  li.addEventListener('dragstart', (e) => {
    draggedTodo = id;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', words);
    li.classList.add('dragging');
  });
  li.addEventListener('dragend', () => {
    li.draggable = false;
    endDrag();
  });
  const due = Object.assign(document.createElement('button'), { type: 'button', className: 'icon-btn due' });
  due.append(icon('i-calendar'), document.createElement('span'));
  due.addEventListener('click', () => openDue(due, id));
  showDue(due, when || '', part, repeat);
  li.append(grip, box, text, due, remove);
  return li;
}

// Where a dragged to-do would go: before the item under the pointer, or after it past its middle. Only among the
// items of the same due time ('' for those without one): the due times keep their order (todos.js byDue).
const todoScroll = $('.todo-scroll');
const sameDue = (a, b) => (a?.due || '') === (b?.due || '');
function dropSpot(e) {
  const over = e.target.closest?.('.todo-scroll .todo-list > li');
  if (!over) return { over: null, after: false };
  const after = e.clientY > over.getBoundingClientRect().top + over.offsetHeight / 2;
  return { over, after };
}
todoScroll.addEventListener('dragover', (e) => {
  const moving = draggedTodo && todoById(draggedTodo);
  if (!moving) return;
  const { over, after } = dropSpot(e);
  const target = over && todoById(over.dataset.id);
  const ok = target && target !== moving && !target.done && sameDue(target, moving);
  for (const x of todoScroll.querySelectorAll('[data-drop]')) delete x.dataset.drop;
  if (!ok) return;
  e.preventDefault();
  over.dataset.drop = after ? 'after' : 'before';
});
todoScroll.addEventListener('drop', (e) => {
  const moving = draggedTodo && todoById(draggedTodo);
  if (!moving) return;
  const { over, after } = dropSpot(e);
  const target = over && todoById(over.dataset.id);
  if (!target || target === moving || target.done || !sameDue(target, moving)) return;
  e.preventDefault();
  const rest = pending(state.todos).filter((x) => x !== moving && sameDue(x, moving));
  const before = after ? rest[rest.indexOf(target) + 1] : target;
  const pos = posBeforeIn(rest, before);
  if (pos === moving.pos) return;
  upsertTodo({ id: moving.id, pos, ...(before?.id ? { posBefore: before.id } : { posBefore: '' }), at: Date.now() }).then(() => saveAndRender()).catch((err) => showError(err.message));
});

// A to-do's due date, in a menu by its calendar button: today, tomorrow, next Monday, a day picked, a time. The one in
// the field sets it for the to-do written next. With a time, the background worker reminds the user then
// (background.js) in a notification: that permission is asked for by "Add time", and kept.
const dueMenu = $('#due-menu');
let dueFor = null; // the to-do's id, or null for the one written next
let queuedDue = '';
let nextRepeat = '';
const dueNow = () => (dueFor ? todoById(dueFor)?.due || '' : queuedDue);
const repeatNow = () => cleanRepeat(dueFor ? todoById(dueFor)?.repeat || '' : nextRepeat);
function setDue(due, repeat = repeatNow()) {
  repeat = cleanRepeat(repeat);
  if (!due) repeat = ''; // repeating only ever goes with a due time
  if (!dueFor) {
    queuedDue = due;
    nextRepeat = repeat;
    showDue($('#todo-new-due'), due, undefined, repeat);
    return;
  }
  const todo = todoById(dueFor);
  if (!todo || (due === (todo.due || '') && repeat === cleanRepeat(todo.repeat))) return;
  upsertTodo({ id: todo.id, due, repeat, at: Date.now() }).then(() => saveAndRender()).catch((err) => showError(err.message));
}
function openDue(button, id = null) {
  dueFor = id;
  const [day, time = ''] = dueNow().split('T');
  const now = new Date();
  const toMonday = (8 - now.getDay()) % 7 || 7;
  for (const b of dueMenu.querySelectorAll('[data-days]')) {
    const days = b.dataset.days === 'week' ? toMonday : Number(b.dataset.days);
    b.dataset.day = dayOf(now, days);
    if (b.dataset.days !== 'week') b.querySelector('span').textContent = dayName(days);
    b.querySelector('small').textContent = new Date(`${b.dataset.day}T00:00`).toLocaleDateString(uiLanguage(), days < 2 ? { weekday: 'short' } : { month: 'short', day: 'numeric' });
  }
  $('#due-day').value = day;
  $('#due-time').value = time;
  $('#due-repeat').value = repeatNow();
  $('#due-time-row').hidden = $('#due-hint').hidden = !time;
  $('#due-add-time').hidden = Boolean(time);
  $('#due-remove').hidden = !day;
  dueMenu.showPopover();
  // under the button, its right edge with the button's, kept inside the window
  const r = button.getBoundingClientRect();
  const [w, h] = [dueMenu.offsetWidth, dueMenu.offsetHeight];
  dueMenu.style.left = `${Math.max(8, Math.min(r.right - w, innerWidth - w - 8))}px`;
  dueMenu.style.top = `${r.bottom + 4 + h > innerHeight - 8 ? Math.max(8, r.top - 4 - h) : r.bottom + 4}px`;
  dueMenu.querySelector('button').focus();
}
const withTime = (day) => [day, dueNow().split('T')[1]].filter(Boolean).join('T');
for (const b of dueMenu.querySelectorAll('[data-days]')) {
  b.addEventListener('click', () => { setDue(withTime(b.dataset.day)); dueMenu.hidePopover(); });
}
// Typing a day fires change at each part of it: the menu stays until the user leaves it.
$('#due-day').addEventListener('change', (e) => { if (e.target.value) setDue(withTime(e.target.value)); });
$('#due-add-time').addEventListener('click', () => {
  chrome.permissions.request({ permissions: ['notifications'] }).catch(() => {}); // first: within the click
  $('#due-add-time').hidden = true;
  $('#due-time-row').hidden = $('#due-hint').hidden = false;
  $('#due-time').focus();
});
$('#due-time').addEventListener('change', (e) => {
  const day = dueNow().split('T')[0] || dayOf(new Date());
  setDue(e.target.value ? `${day}T${e.target.value}` : day);
  $('#due-day').value = day;
  $('#due-remove').hidden = false;
});
$('#due-repeat').addEventListener('change', (e) => {
  const repeat = cleanRepeat(e.target.value);
  let due = dueNow();
  if (repeat && !due) { // repeating needs a day: today until the user picks another
    due = dayOf(new Date());
    $('#due-day').value = due;
    $('#due-remove').hidden = false;
  }
  setDue(due, repeat);
});
$('#due-remove').addEventListener('click', () => { setDue(''); dueMenu.hidePopover(); });
$('#todo-new-due').addEventListener('click', (e) => openDue(e.currentTarget));
showDue($('#todo-new-due'), '');

$('#open-todo').addEventListener('click', () => {
  const nextOn = state.settings.todoOn !== true;
  commitSettings({ todoOn: nextOn });
  if (nextOn) $('#todo-new').focus();
});
$('#todo-close').addEventListener('click', () => {
  commitSettings({ todoOn: false });
});
// Escape in the card closes it like its close button; in a to-do being changed it only undoes the change (todoItem).
todoCard.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.isComposing || e.target.matches('.todo-list .text')) return;
  e.preventDefault();
  $('#todo-close').click();
  $('#open-todo').focus();
});
$('#todo-add').addEventListener('submit', (e) => {
  e.preventDefault();
  const words = $('#todo-new').value.replace(/\s+/g, ' ').trim();
  if (!words) return;
  const firstPending = pending(state.todos)[0];
  const todo = { ...newTodo(words, posBefore(state.todos, firstPending)), ...(firstPending?.id && { posBefore: firstPending.id }), due: queuedDue, repeat: nextRepeat };
  $('#todo-new').value = '';
  nextRepeat = '';
  showDue($('#todo-new-due'), queuedDue = '');
  commitOps([{ kind: 'todo', ...todo, deleted: false }], { op: 'upsertTodo' });
});
$('#todo-clear').addEventListener('click', () => {
  if (!confirm(t('confirmClearDone'))) return;
  const ops = state.todos.filter((x) => x.done).map((x) => ({ kind: 'todo', id: x.id, deleted: true }));
  commitOps(ops, { op: 'clearDoneTodos' });
});

// The card's bar moves it.
$('.todo-bar').addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || e.target.closest('button')) return;
  e.preventDefault();
  const bar = e.currentTarget;
  const { left, top, width, height } = todoCard.getBoundingClientRect();
  const [dx, dy] = [e.clientX - left, e.clientY - top];
  const pad = parseFloat(getComputedStyle(todoCard).getPropertyValue('--todo-pad')) || 0;
  let spot = null;
  const move = (ev) => {
    todoCard.style.removeProperty('--dx'); // stepped aside from the clock (clearClock): where it is held is where it goes
    placeTodo(...(spot = [clampTodoShare(ev.clientX - dx, innerWidth, width, pad), clampTodoShare(ev.clientY - dy, innerHeight, height, pad)]));
  };
  todoCard.classList.add('moving');
  bar.setPointerCapture(e.pointerId);
  bar.addEventListener('pointermove', move);
  bar.addEventListener('lostpointercapture', () => { // let go, or the browser took the pointer
    bar.removeEventListener('pointermove', move);
    todoCard.classList.remove('moving');
    if (!spot) return;
    commitSettings({ todoAt: spot });
  }, { once: true });
});

// ---------- sort ----------
// Its button says, before it is clicked, that Sort's full one-click use needs the unlock; a free user can still try
// the limited preview. Team groups never reach it (render).
const labelSort = async () => $('#sort-group').setAttribute('aria-label', (await isPaid()) ? t('sortGroup') : `${t('sortGroup')} · ${t('unlockFor')}`);
labelSort();
// Suggests a better place for each dial of the group on screen, or re-groups the dials of every personal group. The
// user can change every suggested target before the checked suggestions are applied together.
const sortDialog = $('#sort-dialog');
let sortingGroup = null;
let sortingScope = 'current';
let sortTargetChoices = new Map();
let sortCreatedNames = new Map();
let sortReviewPreview = false;
// Firefox asks before an extension sends browsing activity (manifest: data_collection_permissions.optional); Chrome
// and Edge have no such permission, and there the Continue or Free preview click is the consent. Kept once granted.
let askFirefox = false;
chrome.permissions.getAll().then((p) => { askFirefox = 'data_collection' in p; });

function sortStep(text, action = '') {
  $('#sort-text').textContent = text;
  $('#sort-go').dataset.action = action;
  $('#sort-go').hidden = !action;
  if (action) $('#sort-go').textContent = t(action);
  $('#sort-cancel').textContent = t(action ? 'cancel' : 'close');
}
const singleOwnGroup = () => ownGroups(state.groups).length === 1;
function sortAboutText(group, includeFolders = false) {
  return [t('sortAbout', plural(sortableDials(group, includeFolders).length, 'nDials'), group.name), singleOwnGroup() && t('sortSingleNote')].filter(Boolean).join(' ');
}
let sortPaid = false;
const sortScope = () => document.querySelector('input[name="sort-scope"]:checked')?.value || 'current';
const sortTarget = () => document.querySelector('input[name="sort-target"]:checked')?.value || 'groups';
const sortAllMode = () => document.querySelector('input[name="sort-all-mode"]:checked')?.value || 'existing';
const sortRows = () => [$('#sort-scope-row'), $('#sort-target-row'), $('#sort-all-mode-row'), $('#sort-include-folders-row'), $('#sort-allow-new-row')];
const sortOptionValues = () => {
  const scope = sortScope();
  return {
    scope,
    regroupMode: sortAllMode(),
    target: scope === 'all' ? 'groups' : sortTarget(),
    includeFolders: !$('#sort-include-folders-row').hidden && $('#sort-include-folders').checked,
    allowNew: !$('#sort-allow-new-row').hidden && $('#sort-allow-new').checked,
  };
};
const sortCount = (group, target, includeFolders, scope = sortScope()) => (scope === 'all'
  ? allSortableDials(state, includeFolders).length
  : (target === 'folders' ? loose(group).length : sortableDials(group, includeFolders).length));
function sortConsentText(group) {
  const { scope, target, includeFolders } = sortOptionValues();
  const count = sortCount(group, target, includeFolders, scope);
  if (scope === 'all') {
    const about = t('sortAboutAll', plural(count, 'nDials'));
    return sortPaid
      ? [about, count > 500 && t('sortLimitNote')].filter(Boolean).join(' ')
      : [about, t('sortPreviewAllowance'), count > 30 && t('sortPreviewNote')].filter(Boolean).join(' ');
  }
  const about = target === 'folders' ? t('sortAboutFolders', plural(count, 'nDials'), group.name) : sortAboutText(group, includeFolders);
  return sortPaid ? about : [about, t('sortPreviewAllowance'), count > 30 && t('sortPreviewNote')].filter(Boolean).join(' ');
}
function updateSortConsent(group) {
  const { scope, target, includeFolders } = sortOptionValues();
  const count = sortCount(group, target, includeFolders, scope);
  $('#sort-text').textContent = sortConsentText(group);
  $('#sort-go').disabled = count === 0;
}
function updateSortOptions(group) {
  const scope = sortScope();
  sortingScope = scope;
  const target = sortTarget();
  const own = ownGroups(state.groups);
  const ownCount = own.length;
  const folderCount = topFolders(group).length;
  $('#sort-scope-row').hidden = ownCount < 2;
  $('#sort-scope-current-label').textContent = t('sortScopeCurrent', group.name);
  $('#sort-heading').textContent = scope === 'all' ? t('sortHeadingAll') : t('sortHeading', group.name);
  $('#sort-target-row').hidden = scope !== 'current' || loose(group).length === 0;
  $('#sort-all-mode-row').hidden = scope !== 'all';
  $('#sort-groups-label').textContent = t(ownCount === 1 ? 'sortMakeGroups' : 'sortIntoGroups');
  $('#sort-include-folders-row').hidden = scope === 'all'
    ? !own.some((g) => topFolders(g).length > 0)
    : target !== 'groups' || !folderCount;
  const allowRow = $('#sort-allow-new-row');
  allowRow.hidden = scope === 'all'
    ? sortAllMode() !== 'existing'
    : target === 'groups' ? ownCount < 2 : folderCount === 0;
  $('#sort-allow-new-label').textContent = t(scope === 'current' && target === 'folders' ? 'sortAllowNewFolders' : 'sortAllowNew');
  $('#sort-options').hidden = !sortRows().some((row) => !row.hidden);
  updateSortConsent(group);
}
const autoIncludeFolders = (scope) => {
  const own = ownGroups(state.groups);
  const looseCount = own.reduce((n, g) => n + loose(g).length, 0);
  const inFolders = own.some((g) => dialsOf(g).length > loose(g).length);
  if (scope === 'all' && looseCount === 0 && inFolders) $('#sort-include-folders').checked = true;
};
function prepareSortOptions(group) {
  const own = ownGroups(state.groups);
  const ownCount = own.length;
  const noLoose = loose(group).length === 0;
  const all = ownCount >= 2 && dialsOf(group).length === 0;
  $('#sort-scope-all').checked = all;
  $('#sort-scope-current').checked = !all;
  $('#sort-all-mode-existing').checked = true;
  const intoFolders = !noLoose && (look().layout === 'board' || ownCount === 1);
  $('#sort-target-folders').checked = intoFolders;
  $('#sort-target-groups').checked = !intoFolders;
  $('#sort-include-folders').checked = all ? false : noLoose; // in one group: everything there is sits in a folder
  autoIncludeFolders(all ? 'all' : 'current');
  $('#sort-allow-new').checked = false;
  updateSortOptions(group);
}
const showSortOptions = (on) => { $('#sort-options').hidden = !on || !sortRows().some((row) => !row.hidden); };
for (const input of document.querySelectorAll('input[name="sort-scope"], input[name="sort-target"], input[name="sort-all-mode"], #sort-include-folders, #sort-allow-new')) {
  input.addEventListener('change', () => {
    if (input.name === 'sort-scope') autoIncludeFolders(sortScope());
    const group = state.groups.find((g) => g.id === sortingGroup);
    if (group) updateSortOptions(group);
  });
}

const targetKey = (name) => String(name || '').trim().toLowerCase();
const singularTargetKind = (targetKind) => (targetKind === 'folders' || targetKind === 'folder' ? 'folder' : 'group');
const choiceValue = (target, kind) => (target.create ? `new:${targetKey(target.name)}` : `${kind}:${target.id}`);
// Every target the user may pick for a row: the legal existing targets of the chosen mode, then each new group or
// folder Jev used in these suggestions once (names that differ only in case are the same target).
function sortChoicesFor(group, targetKind, moves) {
  const kind = singularTargetKind(targetKind);
  const existingTargets = kind === 'folder'
    ? topFolders(group)
    : ownGroups(state.groups).filter((target) => sortingScope === 'all' || (target !== group && !locked(target)));
  const existing = existingTargets.map((target) => ({ kind, id: target.id, name: target.name, create: false, value: `${kind}:${target.id}` }));
  const created = [];
  for (const move of moves) {
    if (!move.to?.create) continue;
    const key = targetKey(move.to.name);
    if (!key || created.some((choice) => choice.key === key)) continue;
    created.push({ kind, id: null, name: move.to.name, create: true, key, value: `new:${key}` });
  }
  return { created, all: [...existing, ...created] };
}
const createdSortName = (choice) => sortCreatedNames.get(choice.key) || choice.name;

function createSortBucket(choice, readOnly) {
  const bucket = document.createElement('li');
  bucket.className = 'sort-bucket';
  bucket.dataset.bucketKey = choice.value;
  const head = document.createElement('div');
  head.className = 'sort-bucket-head';
  const toggle = Object.assign(document.createElement('input'), { type: 'checkbox', checked: true, disabled: readOnly });
  toggle.className = 'sort-bucket-toggle';
  toggle.setAttribute('aria-label', choice.name);
  head.append(toggle);
  if (choice.create && !readOnly) {
    const input = Object.assign(document.createElement('input'), { type: 'text', maxLength: 60, value: createdSortName(choice) });
    input.className = 'sort-bucket-rename';
    input.dataset.createKey = choice.key;
    input.setAttribute('aria-label', `${t('sortRenameNew')}: ${choice.name}`);
    input.title = t('sortRenameNew');
    input.addEventListener('input', () => {
      const current = input.value.trim() || choice.name;
      sortCreatedNames.set(choice.key, current);
      for (const option of document.querySelectorAll(`#sort-moves option[data-create-key="${CSS.escape(choice.key)}"]`)) {
        option.textContent = t('sortNewBadge', current);
      }
      updateSortRemoveEmpty();
    });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) e.preventDefault(); });
    head.append(input);
  } else {
    const name = document.createElement('span');
    name.className = 'sort-bucket-name';
    name.textContent = choice.create ? t('sortNewBadge', choice.name) : choice.name;
    name.title = name.textContent;
    head.append(name);
  }
  const count = document.createElement('span');
  count.className = 'sort-bucket-count';
  head.append(count);
  const list = document.createElement('ul');
  list.className = 'sort-bucket-list';
  bucket.append(head, list);
  return bucket;
}

function ensureSortBucket(choice, readOnly = false) {
  const found = $(`#sort-moves > .sort-bucket[data-bucket-key="${CSS.escape(choice.value)}"]`);
  if (found) return found;
  const bucket = createSortBucket(choice, readOnly);
  $('#sort-moves').append(bucket);
  return bucket;
}

function moveRow({ dial, to, fromGroup, fromFolder }, readOnlyRow, targetKind, choice) {
  const kind = singularTargetKind(targetKind);
  const title = dial.title || hostOf(dial.url);
  const box = Object.assign(document.createElement('input'), { type: 'checkbox', checked: true, disabled: readOnlyRow });
  box.className = 'sort-row-box';
  box.dataset.dial = dial.id;
  const name = document.createElement('span');
  name.className = 'sort-dial-name';
  name.textContent = title;
  name.title = title;
  const label = document.createElement('label');
  label.className = 'check';
  label.append(box, name);
  const li = document.createElement('li');
  li.className = 'sort-move-row';
  li.dataset.dial = dial.id;
  li.dataset.fromGroup = fromGroup?.id || sortingGroup;
  li.append(label);
  const origin = sortingScope === 'all' && fromGroup
    ? t('sortFromGroup', fromFolder ? `${fromGroup.name} / ${fromFolder}` : fromGroup.name)
    : fromFolder;
  if (origin) li.append(Object.assign(document.createElement('small'), { className: 'from-folder', textContent: origin, title: origin }));
  if (readOnlyRow) {
    const target = document.createElement('b');
    target.className = 'sort-target-readonly';
    target.textContent = `→ ${to.name}`;
    li.append(target);
  } else {
    const select = document.createElement('select');
    select.className = 'sort-target-select';
    select.setAttribute('aria-label', t('sortTargetFor', title));
    const sourceId = fromGroup?.id || sortingGroup;
    for (const targetChoice of sortTargetChoices.values()) {
      if (sortingScope === 'all' && kind === 'group' && !targetChoice.create && targetChoice.id === sourceId) continue;
      const option = new Option(targetChoice.create ? t('sortNewBadge', createdSortName(targetChoice)) : targetChoice.name, targetChoice.value);
      if (targetChoice.create) option.dataset.createKey = targetChoice.key;
      select.append(option);
    }
    const suggested = choice?.value || choiceValue(to, kind);
    select.value = sortTargetChoices.has(suggested) && [...select.options].some((option) => option.value === suggested) ? suggested : select.options[0]?.value;
    li.append(select);
  }
  return li;
}

function moveRowToBucket(row, choice) {
  const oldBucket = row.closest('.sort-bucket');
  const bucket = ensureSortBucket(choice, false);
  bucket.querySelector('.sort-bucket-list').append(row);
  if (oldBucket && oldBucket !== bucket && !oldBucket.querySelector('.sort-move-row')) oldBucket.remove();
}

const sortBoxes = () => [...$('#sort-moves').querySelectorAll('.sort-row-box')];
function updateSortBuckets() {
  for (const bucket of $('#sort-moves').querySelectorAll('.sort-bucket')) {
    const boxes = [...bucket.querySelectorAll('.sort-row-box')];
    const checked = boxes.filter((box) => box.checked).length;
    const toggle = bucket.querySelector('.sort-bucket-toggle');
    toggle.checked = boxes.length > 0 && checked === boxes.length;
    toggle.indeterminate = checked > 0 && checked < boxes.length;
    bucket.querySelector('.sort-bucket-count').textContent = plural(checked, 'nDials');
  }
}
function updateSortSelection() {
  const boxes = sortBoxes();
  const checked = boxes.filter((box) => box.checked).length;
  const total = boxes.length;
  const toggle = $('#sort-toggle-all');
  toggle.checked = total > 0 && checked === total;
  toggle.indeterminate = checked > 0 && checked < total;
  $('#sort-selected-count').textContent = t('sortSelectAll', checked, total);
  if ($('#sort-go').dataset.action === 'sortApply') $('#sort-go').disabled = checked === 0;
}

function rowTargetChoice(row) {
  const select = row.querySelector('.sort-target-select');
  const choice = select && sortTargetChoices.get(select.value);
  if (!choice) return null;
  if (!choice.create) return choice;
  const input = $(`#sort-moves .sort-bucket-rename[data-create-key="${CSS.escape(choice.key)}"]`);
  const name = input?.value.trim() || createdSortName(choice);
  const existing = ownGroups(state.groups).find((g) => targetKey(g.name) === targetKey(name));
  return existing ? { ...choice, create: false, id: existing.id, name: existing.name } : { ...choice, name };
}

// Which existing personal groups the checked rows would leave empty. Incoming rows count too: a group whose dials all
// move out but which receives others is not empty. New target groups count toward the one personal group that remains.
function updateSortRemoveEmpty() {
  const row = $('#sort-remove-empty-row');
  const rows = [...$('#sort-moves').querySelectorAll('.sort-move-row')];
  if (sortingScope !== 'all' || sortReviewPreview || !rows.length) {
    row.hidden = true;
    return;
  }
  const own = ownGroups(state.groups);
  const initial = new Map(own.map((g) => [g.id, dialsOf(g).length]));
  const counts = new Map(initial);
  const outgoing = new Set();
  const created = new Set();
  for (const item of rows) {
    if (!item.querySelector('.sort-row-box')?.checked) continue;
    const source = item.dataset.fromGroup;
    if (counts.has(source)) {
      counts.set(source, counts.get(source) - 1);
      outgoing.add(source);
    }
    const target = rowTargetChoice(item);
    if (!target) continue;
    if (target.create) created.add(targetKey(target.name));
    else if (counts.has(target.id)) counts.set(target.id, counts.get(target.id) + 1);
  }
  const emptied = own.filter((g) => initial.get(g.id) > 0 && counts.get(g.id) === 0 && outgoing.has(g.id));
  const remaining = own.length - emptied.length + created.size;
  if (!emptied.length || remaining < 1) {
    row.hidden = true;
    return;
  }
  $('#sort-remove-empty-label').textContent = t('sortRemoveEmpty', plural(emptied.length, 'nGroups'), emptied.map((g) => g.name).join(', '));
  row.hidden = false;
}

function updateSortReviewState() {
  updateSortBuckets();
  updateSortSelection();
  updateSortRemoveEmpty();
}

$('#sort-toggle-all').addEventListener('change', (e) => {
  for (const box of sortBoxes()) box.checked = e.target.checked;
  updateSortReviewState();
});
$('#sort-moves').addEventListener('change', (e) => {
  if (e.target.matches('.sort-bucket-toggle')) {
    const bucket = e.target.closest('.sort-bucket');
    for (const box of bucket.querySelectorAll('.sort-row-box')) box.checked = e.target.checked;
    updateSortReviewState();
    return;
  }
  if (e.target.matches('.sort-row-box')) {
    updateSortReviewState();
    return;
  }
  if (e.target.matches('.sort-target-select')) {
    const row = e.target.closest('.sort-move-row');
    const choice = sortTargetChoices.get(e.target.value);
    if (row && choice) moveRowToBucket(row, choice);
    updateSortReviewState();
  }
});

function showSortReview(moves, preview, targetKind) {
  const group = state.groups.find((g) => g.id === sortingGroup);
  const kind = singularTargetKind(targetKind);
  sortReviewPreview = preview;
  $('#sort-remove-empty').checked = false;
  $('#sort-remove-empty-row').hidden = true;
  $('#sort-review-bar').hidden = !moves.length;
  $('#sort-toggle-all').disabled = preview;
  if (!moves.length) {
    $('#sort-moves').replaceChildren();
    sortTargetChoices = new Map();
    sortCreatedNames = new Map();
    updateSortSelection();
    return;
  }
  const { created, all } = sortChoicesFor(group, kind, moves);
  sortTargetChoices = new Map(all.map((choice) => [choice.value, choice]));
  sortCreatedNames = new Map(created.map((choice) => [choice.key, choice.name]));
  const list = $('#sort-moves');
  list.replaceChildren();
  const buckets = new Map();
  for (const move of moves) {
    const key = choiceValue(move.to, kind);
    const choice = sortTargetChoices.get(key);
    if (!choice) continue;
    if (!buckets.has(key)) {
      const bucket = createSortBucket(choice, preview);
      buckets.set(key, bucket);
      list.append(bucket);
    }
    buckets.get(key).querySelector('.sort-bucket-list').append(moveRow(move, preview, kind, choice));
  }
  updateSortReviewState();
}

async function applySortMoves() {
  const entries = [];
  for (const row of $('#sort-moves').querySelectorAll('.sort-move-row')) {
    const box = row.querySelector('.sort-row-box');
    const select = row.querySelector('.sort-target-select');
    if (!box?.checked || !select) continue;
    const choice = sortTargetChoices.get(select.value);
    if (!choice) continue;
    if (choice.create) {
      const input = $(`#sort-moves .sort-bucket-rename[data-create-key="${CSS.escape(choice.key)}"]`);
      entries.push({ dialId: box.dataset.dial, kind: choice.kind, targetId: null, create: true, name: input?.value.trim() || createdSortName(choice) });
    } else {
      entries.push({ dialId: box.dataset.dial, kind: choice.kind, targetId: choice.id });
    }
  }
  const removeEmptyGroups = sortingScope === 'all' && !$('#sort-remove-empty-row').hidden && $('#sort-remove-empty').checked;
  const plan = planApplySort(state, sortingScope === 'all' ? null : sortingGroup, entries, uid, { removeEmptyGroups });
  const wsOp = plan.createdGroups.length ? includeWorkspaceSettingOp(...plan.createdGroups.map((g) => g.id)) : null;
  if (wsOp) plan.ops.push(wsOp);
  sortDialog.close();
  if (plan.movedCount > 0) {
    const wasActiveId = state.activeGroup;
    const res = await commitOps(plan.ops, { op: 'applySort' });
    if (plan.createdGroups.length && activeWorkspaceObj()) await setActiveGroup(plan.createdGroups[0].id);
    else if (!state.groups.some((g) => g.id === wasActiveId)) await setActiveGroup(plan.createdGroups[0]?.id || ownGroups(state.groups)[0]?.id || '');
    refreshState();
    render();
    offerUndo(plan.skippedCount > 0
      ? t('sortAppliedSkipped', plural(plan.movedCount, 'nDials'), plural(plan.skippedCount, 'nDials'))
      : t('sortApplied', plural(plan.movedCount, 'nDials')), res.undoId ? { undoId: res.undoId } : null, sortingScope === 'all' ? 15000 : 8000, () => queueMomentRating());
  } else if (plan.skippedCount > 0) {
    offerUndo(t('sortAllSkipped', plural(plan.skippedCount, 'nDials')), null);
  }
}

$('#sort-group').addEventListener('click', async () => {
  const group = activeGroup();
  sortingGroup = group.id;
  $('#sort-heading').textContent = t('sortHeading', group.name);
  $('#sort-moves').replaceChildren();
  $('#sort-review-bar').hidden = true;
  $('#sort-remove-empty').checked = false;
  $('#sort-remove-empty-row').hidden = true;
  sortReviewPreview = false;
  sortPaid = await isPaid();
  // A free user gets the same consent text first; the preview then shows real suggestions but can't apply them.
  sortStep('', sortPaid ? 'sortContinue' : 'sortPreview');
  prepareSortOptions(group);
  sortDialog.showModal();
});

$('#sort-go').addEventListener('click', async (e) => {
  const button = e.currentTarget;
  if (button.dataset.action === 'unlockFor') {
    sortDialog.close();
    $('#open-settings').click();
    showTab('unlock');
    return;
  }
  if (button.dataset.action === 'sortApply') {
    applySortMoves();
    return;
  }
  const preview = button.dataset.action === 'sortPreview';
  // The preview also makes the random purchase id the site counts previews by (pay.js), which Firefox's consent counts
  // as authentication info, as the unlock does. A paid user gave that consent when unlocking.
  const consent = { data_collection: preview ? ['browsingActivity', 'authenticationInfo'] : ['browsingActivity'] };
  const allowed = askFirefox ? chrome.permissions.request(consent) : true; // first: within the click
  if (!(await allowed)) return;
  button.disabled = true;
  const options = sortOptionValues();
  sortingScope = options.scope;
  showSortOptions(false);
  $('#sort-review-bar').hidden = true;
  $('#sort-remove-empty').checked = false;
  $('#sort-remove-empty-row').hidden = true;
  $('#sort-moves').replaceChildren();
  sortStep(t('sortWaiting'));
  let moves;
  let error;
  try {
    moves = await suggestMoves(state, sortingGroup, { preview, ...options });
  } catch (err) {
    error = err;
  }
  button.disabled = false;
  if (error) {
    if (preview && error.status === 403) sortStep(t('sortPreviewUsed'), 'unlockFor');
    else {
      sortStep(t('sortFailed'), preview ? 'sortPreview' : 'sortContinue');
      showSortOptions(true);
    }
    return;
  }
  const single = singleOwnGroup();
  const nothing = options.scope === 'all' ? 'sortNothing' : options.target === 'folders' ? 'sortNothingFolders' : single ? 'sortNothingCategories' : 'sortNothing';
  const review = options.scope === 'all' ? 'sortReview' : options.target === 'folders' ? 'sortReviewFolders' : single ? 'sortReviewCategories' : 'sortReview';
  if (preview) sortStep(t(moves.length ? 'sortPreviewReview' : nothing), 'unlockFor');
  else sortStep(t(moves.length ? review : nothing), moves.length ? 'sortApply' : '');
  showSortReview(moves, preview, options.target);
});

// ---------- settings ----------
const settingsDialog = $('#settings-dialog');
// The sliders of the Appearance tab: each is the setting of its name, shown beside it the way given here.
const sliders = {
  columns: ['columns', columnsShown], size: ['size', (v) => `${v}%`], gap: ['gap', String], radius: ['radius', String], text: ['text', String],
  bgDim: ['bg-dim', (v) => `${v}%`], bgBlur: ['bg-blur', (v) => `${v} px`], cardOpacity: ['card-opacity', (v) => `${v}%`],
};
// Kept in this browser, not with the look. With task cards here the switcher is there anyway, which the note says.
function syncCardsSwitch() {
  $('#cards-switch-on').checked = workspaceApi.cardsSwitchWanted();
  $('#cards-switch-note').hidden = cachedStacks().length === 0;
}
function syncLookControls() {
  for (const [name, [id, shown]] of Object.entries(sliders)) {
    $(`#${id}`).value = baseLook()[name];
    $(`#${id}-out`).textContent = shown(baseLook()[name]);
  }
  $('#titles-on').checked = state.settings.titles !== false;
  $('#title-place').value = state.settings.titlePlace === 'below' ? 'below' : 'inside';
  $('#add-tile-on').checked = state.settings.addTile !== false;
  $('#theme').value = state.settings.theme || '';
  $('#layout').value = state.settings.layout || 'grid';
  $('#dial-style').value = baseLook().dialStyle === 'icon' ? 'icon' : 'card';
  $('#font').value = baseLook().font;
  $('#bg-color').value = backgroundKind(state.settings.background) === 'color' ? state.settings.background : '#f1f3f6';
  const curPreset = activePreset(state.settings);
  for (const btn of document.querySelectorAll('#look-presets .preset')) btn.setAttribute('aria-pressed', String(btn.dataset.preset === curPreset));
}
$('#open-settings').addEventListener('click', () => {
  syncLookControls();
  $('#import-status').textContent = '';
  $('#search-on').checked = state.settings.searchBox !== false;
  $('#wheel-groups-on').checked = state.settings.wheelGroups === true;
  $('#newtab-on').checked = state.settings.openNewTab === true;
  $('#google-apps-on').checked = showGoogleApps(state.settings.googleApps, uiLanguage());
  syncCardsSwitch();
  $('#clock-on').checked = state.settings.clock !== false;
  $('#date-on').checked = dateShown();
  $('#clock-format').value = state.settings.clock24 || '';
  $('#clock-format-field').hidden = state.settings.clock === false;
  showWeatherSettings();
  $('#backup-status').textContent = '';
  if (!thumbsBusy) $('#thumbs-status').textContent = '';
  if (!sharpAbort) $('#sharp-status').textContent = '';
  $('#unlock-status').textContent = '';
  $('#custom-css-input').value = state.settings.customCss || '';
  $('#custom-css-status').textContent = '';
  $('#custom-css-unlock').hidden = unlocked;
  $('#import-sort-cta').hidden = true;
  $('#spaces-section').open = workspaces().length > 0;
  showSpaces();
  showSyncStatus();
  showCode();
  showPhoneView();
  showBackups();
  showPlus();
  refreshPaid();
  $('#team-status').textContent = '';
  $('#team-list').replaceChildren();
  $('#teams-section').open = Object.keys(state.teams).length > 0; // only here: a redraw (showTeams) leaves it as the user has it
  showTeams();
  $('#byok-details').open = workspaceApi.hasByok();
  chrome.permissions.contains({ permissions: ['history'] }).then((on) => { $('#jump-history').checked = on; });
  refreshProDiscovery();
  renderPermissionsCenter();
  showTab('look');
  settingsDialog.showModal();
});

function showTab(name) {
  const teams = name === 'teams'; // no tab of its own: a section at the end of Sync
  if (teams) name = 'sync';
  if (name !== 'look') clearCustomCssPreview();
  $(`#settings-tabs [value="${name}"]`).checked = true;
  for (const section of settingsDialog.querySelectorAll('.section')) section.hidden = section.dataset.tab !== name;
  if (name === 'permissions') renderPermissionsCenter();
  if (teams) {
    $('#teams-section').open = true;
    $('#teams-section').scrollIntoView({ block: 'start' });
    $('#teams-section > summary').focus({ preventScroll: true });
  }
}
$('#settings-tabs').addEventListener('change', (e) => showTab(e.target.value));
$('#open-brief-permissions').addEventListener('click', () => showTab('permissions'));

// Settings › Permissions: what the browser says is granted right now (`chrome.permissions.getAll()`), never a copy kept
// by the page. Each switch asks or gives back straight from its click, before any await.
const permEl = (tag, className, text) => Object.assign(document.createElement(tag), { className, ...(text === undefined ? {} : { textContent: text }) });
const permSwitch = (checked, label) => {
  const button = permEl('button', 'perm-switch');
  button.type = 'button';
  button.setAttribute('role', 'switch');
  button.setAttribute('aria-checked', String(checked));
  if (label) button.setAttribute('aria-label', label);
  const track = permEl('span', 'perm-switch-track');
  track.setAttribute('aria-hidden', 'true');
  button.append(track);
  return button;
};
async function renderPermissionsCenter() {
  const [all, webdav, got] = await Promise.all([
    chrome.permissions.getAll().catch(() => ({ permissions: [] })),
    getWebDav().catch(() => null),
    chrome.storage.local.get('tabdialBriefByok').catch(() => ({})),
  ]);
  const summary = summarizeGrantedPermissions(all, {
    webdavOrigin: webdav?.originPattern || '',
    byokOrigin: protectedOrigins({ byok: got.tabdialBriefByok })[0] || '',
    suggestOrigins: allSuggestOrigins(),
  });
  $('#perm-optional-list').replaceChildren(...summary.optional.map((item) => {
    const row = permEl('div', 'perm-row');
    const copy = permEl('div', 'perm-copy');
    copy.append(permEl('strong', '', t(item.titleKey)), permEl('p', 'hint', t(item.descKey)));
    const toggle = permSwitch(item.granted, t(item.titleKey));
    toggle.addEventListener('click', () => {
      const asked = item.granted ? chrome.permissions.remove({ permissions: item.permissions }).catch(() => false)
        : item.id === 'tabs' ? requestCoreTabs() // tabs, sessions and tabGroups in one prompt
          : chrome.permissions.request({ permissions: item.permissions }).catch(() => false); // first: it needs this click
      asked.then(async () => {
        if (item.id === 'history') {
          const on = await chrome.permissions.contains({ permissions: item.permissions }).catch(() => false);
          $('#jump-history').checked = on;
          if (!on) await chrome.storage.local.set({ historyDeclined: true });
        }
        renderPermissionsCenter();
        if (drawer.open) showDrawer();
      });
    });
    row.append(copy, toggle);
    return row;
  }));
  $('#perm-brief-keep').setAttribute('aria-checked', String(summary.briefKeepAccess));
  const list = $('#perm-sites-list');
  list.hidden = !summary.sites.length;
  $('#perm-sites-empty').hidden = summary.sites.length > 0;
  list.replaceChildren(...summary.sites.map((site) => {
    const li = document.createElement('li');
    const host = permEl('span', 'perm-site-host', site.label);
    if (site.role !== 'site') host.append(permEl('span', 'perm-role-tag', t(site.role === 'webdav' ? 'webdavBackup' : site.role === 'byok' ? 'byokTitle' : 'searchSuggestions')));
    const revoke = Object.assign(permEl('button', 'btn secondary perm-revoke', t('permRevoke')), { type: 'button' });
    revoke.addEventListener('click', () => {
      const originPattern = site.origin;
      if (site.role === 'suggest' && isSuggestOrigin(originPattern)) {
        if (suggestState.on && originPattern === suggestOrigin(activeSearchEngine().id)) {
          void turnOffSuggestions();
          return;
        }
        const revokedEngine = Object.keys(SUGGEST_ENGINES).find((id) => suggestOrigin(id) === originPattern);
        if (revokedEngine) {
          void updateSuggestStorage((latest) => withoutSuggestAllowed(latest, revokedEngine));
        }
      }
      chrome.permissions.remove({ origins: [originPattern] }).catch(() => false).then(async (removed) => {
        if (site.role === 'webdav' && removed) await webDavAccessMissing(originPattern);
        renderPermissionsCenter();
        if (settingsDialog.open) showPlus();
      });
    });
    li.append(host, revoke);
    return li;
  }));
}
$('#perm-brief-keep').addEventListener('click', (e) => {
  const on = e.currentTarget.getAttribute('aria-checked') === 'true';
  if (on) chrome.permissions.remove(BRIEF_KEEP_PERMISSIONS).catch(() => false).then(() => { mendAccess(); renderPermissionsCenter(); });
  else chrome.permissions.request(BRIEF_KEEP_PERMISSIONS).catch(() => false).then(() => renderPermissionsCenter());
});
// A grant given or taken back anywhere (this page, another new tab, the popup, the browser's own page): this page follows
// without a reload. The desk, its capsule and the starter button follow through workspace.js's own listener.
for (const event of ['onAdded', 'onRemoved']) {
  chrome.permissions?.[event]?.addListener(() => {
    if (event === 'onAdded') { mendAccess(); drawWeather(); } // what was waited for may be back
    if (settingsDialog.open) { renderPermissionsCenter(); showWeatherAsk(); }
    if (drawer.open) showDrawer();
  });
}

async function syncUiState() {
  const [meta, channel, codeAllowed, syncObj] = await Promise.all([
    getMeta(),
    getSyncChannel(),
    siteAllowed(),
    chrome.storage.sync.get('syncCode').catch(() => ({})),
  ]);
  const pending = meta.pendingSyncChannel || '';
  const effective = pending || channel;
  const code = meta.siteCode || '';
  const syncCodeFromBrowser = syncObj?.syncCode || '';
  return { meta, channel, pending, effective, code, syncCodeFromBrowser, codeAllowed };
}
async function showSyncStatus({ keepStatus = false } = {}) {
  const { meta, channel, effective, code, codeAllowed } = await syncUiState();
  for (const radio of document.querySelectorAll('input[name="sync-channel"]')) {
    radio.checked = radio.value === effective;
  }
  $('#sync-browser-hint').hidden = effective !== 'browser';
  $('#sync-quota-warning').hidden = !(effective === 'browser' && lastQuotaExceeded);
  $('#sync-code-removed-hint').hidden = !(effective === 'sync_code' && Boolean(meta.syncCodeRemovedHint));
  const webdavPanel = $('#sync-webdav-panel');
  webdavPanel.hidden = effective !== 'webdav';
  if (effective === 'webdav') {
    const [dav, davMode] = await Promise.all([getWebDav(), getWebDavMode()]);
    $('#sync-webdav-status').textContent = !dav ? t('webdavIntro')
      : dav.error ? t('driveFailed', dav.displayUrl, dav.error)
      : davMode === 'sync' ? t('webdavSyncReady', dav.displayUrl)
      : t('driveDaily', dav.displayUrl);
    $('#sync-webdav-now').hidden = !dav || davMode !== 'sync';
    $('#sync-webdav-backup-mode').hidden = !dav;
    $('#sync-webdav-disconnect').hidden = !dav;
  }
  const { syncError, syncFull } = await chrome.storage.local.get(['syncError', 'syncFull']);
  const errLine = syncLastError || syncError || '';
  if (!keepStatus) {
    $('#sync-status').textContent = pendingSyncPrompt && !$('#code-off').hidden
      ? pendingSyncPrompt
      : effective !== 'off'
        ? [errLine, effective === 'sync_code' && code && codeAllowed && syncFull && t('picturesFull')].filter(Boolean).join('\n')
        : '';
  }
  $('#sync-usage').textContent = '';
  if (effective === 'browser' && channel === 'browser') {
    const bytes = await chrome.storage.sync.getBytesInUse?.(null).catch(() => null);
    if (Number.isFinite(bytes)) {
      const size = (b) => new Intl.NumberFormat(uiLanguage(), { style: 'unit', unit: b >= 1e6 ? 'megabyte' : 'kilobyte', maximumFractionDigits: 1 })
        .format(b >= 1e6 ? b / 1e6 : Math.max(0.1, b / 1e3));
      $('#sync-usage').textContent = t('syncUsageBrowser', size(bytes), size(MAX_TOTAL_BYTES));
    }
  }
}
async function selectSyncChannel(next, { keepStatus = false } = {}) {
  if (!keepStatus) pendingSyncPrompt = '';
  lastQuotaExceeded = false;
  syncLastError = '';
  if (next === 'webdav') {
    const dav = await getWebDav();
    if (dav) {
      await setWebDavMode('sync');
      await setSyncChannel('webdav');
      await runSyncNow();
    } else {
      await setSyncChannel('webdav');
    }
  } else {
    await setSyncChannel(next);
    if (next === 'browser') await runSyncNow();
  }
  await showCode();
  await showSyncStatus({ keepStatus });
  if (settingsDialog.open) await showPlus();
}
for (const radio of document.querySelectorAll('input[name="sync-channel"]')) {
  radio.addEventListener('change', async (e) => {
    if (!e.target.checked) return;
    try {
      await selectSyncChannel(e.target.value);
    } catch (err) {
      syncLastError = err.message;
      await showSyncStatus();
    }
  });
}
$('#sync-switch-code').addEventListener('click', () => selectSyncChannel('sync_code').catch((err) => { syncLastError = err.message; showSyncStatus(); }));
$('#sync-switch-webdav').addEventListener('click', () => selectSyncChannel('webdav').catch((err) => { syncLastError = err.message; showSyncStatus(); }));
$('#sync-webdav-open').addEventListener('click', () => {
  showTab('backups');
  requestAnimationFrame(() => $('#webdav-url')?.focus());
});
$('#sync-webdav-now').addEventListener('click', (e) => codeRun(e.currentTarget, async () => {
  const res = await runSyncNow({ forcePush: true });
  if (res?.ok === false) throw new Error(res.error || res.code || '');
  return t(res?.changed ? 'webdavSyncChanged' : 'webdavSyncDone');
}, true));
$('#sync-webdav-backup-mode').addEventListener('click', (e) => codeRun(e.currentTarget, async () => {
  await setWebDavMode('backup');
  await setSyncChannel('off');
  await showSyncStatus();
  await showPlus();
  return t('webdavModeSaved');
}));
$('#sync-webdav-disconnect').addEventListener('click', (e) => codeRun(e.currentTarget, async () => {
  if (!confirm(t('confirmWebDavDisconnect'))) return '';
  await disconnectWebDav();
  await setSyncChannel('off');
  $('#webdav-pass').value = '';
  resetWebDavCopies();
  await showSyncStatus();
  await showPlus();
  return t('webdavDisconnected');
}));

// Sync between browsers (sync/site.js): a sync code made here, or entered from another browser, sends the dial list
// through nexuscortex.dev, encrypted with the code. Shown when sync_code is selected (or pending): without a code, how
// to get or enter one; with one, the code, the link that holds it, and the two ways to stop.
async function showCode() {
  const { effective, code, syncCodeFromBrowser, codeAllowed } = await syncUiState();
  const inCode = effective === 'sync_code';
  const on = inCode && Boolean(code) && codeAllowed;
  $('#code-off').hidden = !inCode || on;
  $('#code-on').hidden = !inCode || !on;
  $('#code-shown').value = on ? code : '';
  if (inCode && !on && (code || syncCodeFromBrowser) && !$('#code-input').value) $('#code-input').value = code || syncCodeFromBrowser;
}
async function codeRun(button, work, firefoxAsks = false) {
  pendingSyncPrompt = '';
  const allowed = firefoxAsks && askFirefox ? chrome.permissions.request(SYNC_DATA) : true; // first: within the click
  button.disabled = true;
  $('#sync-status').textContent = '';
  let msg = '';
  try {
    if (await allowed) msg = await work() || '';
  } catch (err) {
    msg = err.message;
  } finally {
    button.disabled = false;
    await showCode();
    await showSyncStatus();
    if (msg) $('#sync-status').textContent = msg;
  }
}
$('#code-new').addEventListener('click', (e) => codeRun(e.currentTarget, async () => {
  const res = await startSyncCode();
  if (!res?.ok) throw new Error(res?.error || res?.code || '');
  lastQuotaExceeded = false;
  syncLastError = '';
  keepIcons();
  queueMomentRating();
  return t('syncCodeOn');
}, true));
async function syncWith(code) {
  const res = await joinSyncCode(code);
  if (!res?.ok) throw new Error(res?.error || res?.code || '');
  lastQuotaExceeded = false;
  syncLastError = '';
  refreshState();
  redraw();
  keepIcons();
  queueMomentRating();
  return t('syncCodeOn');
}
// With a sync code, the icons this browser has for the user's dials go with them, so a browser that has none shows
// them: Firefox lends extensions no icons, and a new Chrome hasn't been to the sites yet. An admin's browser does
// the same for the team's dials (team.js), whose members may never have opened those sites.
const dataUrl = async (blob) => `data:${blob.type};base64,${new Uint8Array(await blob.arrayBuffer()).toBase64()}`;
async function keepIcons() {
  if (!browserIcons) return;
  const meta = await getMeta();
  const hasCode = Boolean(meta.siteCode);
  const personalBatch = [];
  const teamIcons = new Map();
  for (const g of state.groups) {
    const allowed = g.team ? !locked(g) : hasCode;
    if (!allowed) continue;
    for (const d of dialsOf(g)) {
      try {
        if (packEntry(d.url) || d.siteIcon?.cid || d.icon?.startsWith('data:image/') || d.ico || !(await findIcon(d.url))) continue;
        const iconUrl = await dataUrl(new Blob([await (await fetch(faviconUrl(d.url, 32))).blob()], { type: 'image/png' }));
        if (g.team) {
          if (!teamIcons.has(g.team)) teamIcons.set(g.team, new Map());
          teamIcons.get(g.team).set(d.id, iconUrl);
        } else {
          personalBatch.push({ id: d.id, siteIcon: { dataUrl: iconUrl, urlKey: d.url } });
        }
      } catch {} // that icon another time
    }
  }
  if (personalBatch.length) await batchPatchDialMedia(personalBatch, { forbidOverwriteCustom: true }).then(() => { refreshState(); redraw(); }, redraw);
  for (const [teamId, iconMap] of teamIcons) {
    await patchTeamGroups(teamId, (groups) => {
      const walk = (list) => {
        for (const it of list || []) {
          if (it.dials) walk(it.dials);
          else if (iconMap.has(it.id)) it.icon = iconMap.get(it.id);
        }
      };
      for (const g of groups) walk(g.dials);
    }).then(redraw, redraw);
  }
}

// The pictures the team dials name (team.js) come once the dials are drawn, and are stored when they have come. Those
// an admin's earlier save couldn't send go now.
async function teamPictures() {
  sendTeamPictures(state).catch(() => {});
  if (await fetchTeamPictures(state).catch(() => false)) drawPulled();
}
$('#code-use').addEventListener('click', (e) => codeRun(e.currentTarget, async () => {
  const done = await syncWith($('#code-input').value);
  $('#code-input').value = '';
  return done;
}, true));
for (const [id, text] of [['#code-copy', (code) => code], ['#code-link', codeLink]]) {
  $(id).addEventListener('click', (e) => codeRun(e.currentTarget, async () => {
    await navigator.clipboard.writeText(text($('#code-shown').value));
    return t('syncCopied');
  }));
}
for (const [id, everywhere] of [['#code-stop', false], ['#code-stop-all', true]]) {
  $(id).addEventListener('click', (e) => codeRun(e.currentTarget, async () => {
    if (everywhere && !confirm(t('confirmSyncStopAll'))) return '';
    const res = await stopSyncCodeChannel({ everywhere, fallbackChannel: 'off' });
    if (!res?.ok) throw new Error(res?.error || res?.code || '');
    return t('syncStopped');
  }));
}

// View-only phone link (phone.js, qr.js): independent of browser/code sync.
let phoneQrSecret = '';
let phoneBusy = false;
async function showPhoneView(keepStatus = false) {
  const view = await getPhoneView();
  const on = isPhoneOn(view);
  $('#phone-on').setAttribute('aria-checked', String(on));
  $('#phone-body').hidden = !on;
  const meta = $('#phone-meta');
  if (meta) {
    if (on && view.error) {
      meta.textContent = view.at ? `${t('phoneLastSyncFailed')} ${t('phoneLastUpdated', when(view.at))}` : t('phoneLastSyncFailed');
      meta.hidden = false;
    } else if (on && view.at) {
      meta.textContent = t('phoneLastUpdated', when(view.at));
      meta.hidden = false;
    } else {
      meta.textContent = '';
      meta.hidden = true;
    }
  }
  if (on && view.secret !== phoneQrSecret) {
    phoneQrSecret = view.secret;
    $('#phone-qr').src = qrDataUrl(phoneLink(view.secret));
  } else if (!on && phoneQrSecret) {
    phoneQrSecret = '';
    $('#phone-qr').removeAttribute('src');
  }
  if (!keepStatus && !phoneBusy) $('#phone-status').textContent = !on && hasPendingDeletes(view) ? t('phoneOffPending') : '';
}
async function phoneRun(button, work, firefoxAsks = false) {
  const allowed = firefoxAsks && askFirefox ? chrome.permissions.request(PHONE_DATA) : true; // first: within the click
  phoneBusy = true;
  button.disabled = true;
  $('#phone-status').textContent = '';
  try {
    if (await allowed) $('#phone-status').textContent = await work() || '';
  } catch (err) {
    $('#phone-status').textContent = err.message || t('phoneFailed');
  } finally {
    phoneBusy = false;
    button.disabled = false;
    await showPhoneView(true);
  }
}
$('#phone-on').addEventListener('click', (e) => {
  const turningOn = e.currentTarget.getAttribute('aria-checked') !== 'true';
  phoneRun(e.currentTarget, async () => {
    if (turningOn) {
      await enablePhoneView(state);
      requestAnimationFrame(() => $('#phone-section')?.scrollIntoView({ block: 'end' }));
      return '';
    }
    const { deleted } = await disablePhoneView();
    return deleted ? t('phoneOff') : t('phoneOffPending');
  }, turningOn);
});
$('#phone-copy').addEventListener('click', (e) => phoneRun(e.currentTarget, async () => {
  const view = await getPhoneView();
  if (!isPhoneOn(view)) return '';
  await navigator.clipboard.writeText(phoneLink(view.secret));
  return t('phoneLinkCopied');
}));
$('#phone-rotate').addEventListener('click', (e) => phoneRun(e.currentTarget, async () => {
  const { oldDeleted } = await rotatePhoneView(state);
  return oldDeleted ? t('phoneRotated') : t('phoneRotatedPending');
}, true));
// The join page on nexuscortex.dev handed over a link with a sync code (background.js). Anyone can send such a link,
// and using their code would give them this browser's dials and let them change them: so the link only fills the code
// in, in Settings, next to what it means, and nothing is sent until the user presses "Use this code" there. A browser
// that already syncs with a code is shown that one.
let pendingSyncPrompt = '';
settingsDialog.addEventListener('close', () => { pendingSyncPrompt = ''; });
async function offerToSync(link) {
  pendingSyncPrompt = t('confirmSyncCode');
  $('#open-settings').click();
  showTab('sync');
  $('#code-input').value = parseCode(link);
  $('#sync-status').textContent = pendingSyncPrompt;
  await selectSyncChannel('sync_code', { keepStatus: true });
  if ($('#code-off').hidden) { pendingSyncPrompt = ''; return; }
  $('#code-input').value = parseCode(link);
  $('#sync-status').textContent = pendingSyncPrompt;
}

// Jump (jump.js) looks in the browsing history only once it's allowed here. The address bar's "Also look in browsing
// history" opens Settings with what was typed (?jump=…), and allowing it goes straight on to the best match. Saying
// no, or turning it off later, stops the address bar from offering it again.
const jumpQuery = new URLSearchParams(location.search).get('jump');
$('#jump-history').addEventListener('click', async (e) => {
  const box = e.currentTarget;
  const asked = chrome.permissions[box.checked ? 'request' : 'remove']({ permissions: ['history'] }); // first: it needs this click
  box.checked = box.checked && await asked;
  if (!box.checked) await chrome.storage.local.set({ historyDeclined: true });
  else if (jumpQuery) await jump((await jumpList(state)).list, jumpQuery);
});

async function showBackups() {
  const list = $('#backups');
  const backups = await listBackups();
  if (!backups.length) {
    const none = document.createElement('li');
    none.className = 'none';
    none.textContent = t('noCopies');
    list.replaceChildren(none);
    return;
  }
  list.replaceChildren(...backups.map(({ day, dials, groups }) => {
    const li = document.createElement('li');
    const before = day === BEFORE_RESTORE;
    const label = before ? t('beforeRestore')
      : new Date(`${day}T00:00`).toLocaleDateString(uiLanguage(), { weekday: 'short', month: 'short', day: 'numeric' });
    // the copy's own wording for the button, the question and the outcome
    const says = (copy, beforeRestore) => (before ? t(beforeRestore) : t(copy, label));
    const text = document.createElement('span');
    const b = document.createElement('b');
    b.textContent = label;
    text.append(b, t('dialsInGroups', plural(dials, 'nDials'), plural(groups, 'nGroups')));
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn secondary';
    button.textContent = t('restore');
    button.setAttribute('aria-label', says('restoreCopy', 'restoreBefore'));
    button.addEventListener('click', async () => {
      if (!confirm(says('confirmRestoreCopy', 'confirmRestoreBefore'))) return;
      try {
        await restoreBackup(day);
      } catch (err) {
        backupStatus(err.message);
        return;
      }
      refreshState();
      redraw();
      shareLook();
      queueMomentRating();
      showBackups();
      backupStatus(says('restoredCopy', 'restoredBefore'));
    });
    li.append(text, button);
    return li;
  }));
}

// ---------- Google Drive backup, paid unlock ----------
// The Pro tab is the offer and feature launcher for a free user, and the confirmation and launcher once unlocked.
const when = (time) => new Date(time).toLocaleString(uiLanguage(), { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
// A server may answer with a Last-Modified its own way; if it doesn't parse, show it as it came rather than "Invalid Date".
const formatFoundTime = (value) => (Number.isNaN(new Date(value).getTime()) ? value : when(value));
const backupStatus = (text) => { $('#backup-status').textContent = text; };
const unlockStatus = (text) => { $('#unlock-status').textContent = text; };
let unlocked = false; // as isPaid last answered, for click handlers that can't wait to ask
function setUnlocked(paid) {
  unlocked = Boolean(paid);
  document.body.dataset.unlocked = unlocked ? 'true' : 'false';
  $('#unlock-box').hidden = unlocked;
  $('#pro-unlocked-box').hidden = !unlocked;
}
setUnlocked(false);

let lastEntitlementRemaining = null;
let hasPurchaseCached = false;
function rememberEntitlement(entitlement) {
  const remaining = entitlement?.cloudAi?.remaining;
  lastEntitlementRemaining = Number.isFinite(remaining) ? remaining : null;
  hasPurchaseCached = hasAnyPurchase(entitlement);
}

async function renderProEntitlement() {
  const entitlement = await getEntitlementCached().catch(() => null);
  if (!entitlement) return;
  rememberEntitlement(entitlement);
  const cloud = entitlement.cloudAi;
  const quota = $('#pro-quota');
  const showQuota = Boolean(cloud && Number.isFinite(cloud.remaining) && Number.isFinite(cloud.limit));
  const showPack = Boolean(entitlement.packAvailable && (!unlocked || (cloud && Number.isFinite(cloud.remaining) && cloud.remaining <= 200)));
  quota.hidden = !showQuota;
  quota.textContent = showQuota ? t('proCloudQuota', String(cloud.remaining), String(cloud.limit)) : '';
  $('#pro-pack-box').hidden = !showPack;
  $('#pro-entitlement').hidden = !showQuota && !showPack;
}
let webdavState = null; // cached so a click can synchronously re-request a revoked origin permission
isPaid().then((paid) => { setUnlocked(paid); applyCustomCss(); applyScheduledSpace(); refreshProDiscovery(); });
getEntitlementCached().then(rememberEntitlement).catch(() => {});

let webdavCopiesUrl = '';
async function showPlus() {
  const [drive, webdav, webdavMode] = await Promise.all([getDrive(), getWebDav(), getWebDavMode()]);
  webdavState = webdav;
  setUnlocked(await isPaid());
  await renderProEntitlement();
  $('#settings-tabs [value="unlock"]').parentElement.hidden = false;
  $('#unlock-box').hidden = unlocked;
  $('#pro-unlocked-box').hidden = !unlocked;
  refreshProDiscovery();
  const hint = t('backupsHint'); // Chinese and Japanese sentences follow on without a space
  $('#backups-hint').textContent = `${hint}${hint.endsWith('。') ? '' : ' '}${t('backupsKept', COPIES, FULL_COPIES)}`;
  const reconnect = drive?.error === signInNeeded();
  $('#drive-connect').hidden = Boolean(drive) && !reconnect;
  $('#drive-connect').textContent = t(reconnect ? 'driveReconnect' : 'driveConnect');
  for (const id of ['#drive-now', '#drive-restore', '#drive-disconnect']) $(id).hidden = !drive;
  $('#drive-status').textContent = !drive ? t('driveIntro')
    : drive.found ? t('driveFound', when(drive.found))
    : drive.error ? t('driveFailed', drive.account, drive.error)
    : drive.lastAt ? t('driveDailyLast', drive.account, when(drive.lastAt))
    : t('driveDaily', drive.account);
  $('#webdav-form').hidden = Boolean(webdav);
  $('#webdav-actions').hidden = !webdav;
  $('#webdav-mode').value = webdavMode;
  $('#webdav-now').hidden = !webdav || webdavMode === 'sync';
  $('#webdav-restore').hidden = !webdav || webdavMode === 'sync';
  $('#webdav-sync-now').hidden = !webdav || webdavMode !== 'sync';
  $('#webdav-history').hidden = !webdav || webdavMode === 'sync';
  const nextCopiesUrl = webdav && webdavMode !== 'sync' ? webdav.displayUrl : '';
  if (nextCopiesUrl !== webdavCopiesUrl) {
    webdavCopiesUrl = nextCopiesUrl;
    resetWebDavCopies();
  }
  $('#webdav-status').textContent = !webdav ? t('webdavIntro')
    : webdavMode === 'sync'
      ? webdav.error ? t('driveFailed', webdav.displayUrl, webdav.error) : t('webdavSyncReady', webdav.displayUrl)
    : webdav.found ? t('webdavFound', formatFoundTime(webdav.found))
    : webdav.error ? t('driveFailed', webdav.displayUrl, webdav.error)
    : webdav.lastAt ? t('driveDailyLast', webdav.displayUrl, when(webdav.lastAt))
    : t('driveDaily', webdav.displayUrl);
  $('#webdav-sync-status').textContent = !webdav || webdavMode !== 'sync' ? ''
    : webdav.lastSyncAt ? t('webdavSyncLast', when(webdav.lastSyncAt)) : t('webdavSyncNever');
}

// The dated copies of backup mode, listed only when their details are open: a directory listing can mean a server ask.
async function showWebDavCopies() {
  const list = $('#webdav-copy-list');
  const history = $('#webdav-history');
  if (history.hidden) return;
  const shownFor = webdavState?.displayUrl || '';
  try {
    const names = await listWebDavBackups();
    if (!history.open || history.hidden || (webdavState?.displayUrl || '') !== shownFor) return;
    if (!names.length) {
      list.replaceChildren(Object.assign(document.createElement('li'), { className: 'none', textContent: t('webdavNoBackups') }));
      return;
    }
    list.replaceChildren(...names.map((name) => {
      const li = document.createElement('li');
      const text = document.createElement('span');
      text.append(Object.assign(document.createElement('b'), { textContent: name.replace(/^Tabdial-|\.json$/g, '') }));
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'btn secondary';
      button.textContent = t('restore');
      button.setAttribute('aria-label', `${button.textContent}: ${name}`);
      button.addEventListener('click', (e) => {
        const originPattern = webdavState?.error === t('webdavPermissionMissing') ? webdavState.originPattern : '';
        const granted = originPattern ? chrome.permissions.request({ origins: [originPattern] }) : true; // first: it needs this click
        run(e.currentTarget, async () => {
          if (!(await granted)) return;
          if (!confirm(t('confirmWebDavRestore'))) return;
          const backup = await readWebDavBackup(name);
          const { added, thumbnails } = await applyBackupText(backup);
          await backupWebDavNow(); // the backup now holds this computer's dials too, and daily backups go on from here
          if ($('#webdav-history').open) showWebDavCopies();
          backupStatus([t('webdavRestored', plural(added, 'nDials'), plural(thumbnails, 'nThumbnails')), await permissionNote(backup)].filter(Boolean).join('\n'));
        });
      });
      li.append(text, button);
      return li;
    }));
  } catch (err) {
    list.replaceChildren(Object.assign(document.createElement('li'), { className: 'none', textContent: err.message }));
  }
}
$('#webdav-history').addEventListener('toggle', () => { if ($('#webdav-history').open) showWebDavCopies(); });

// Back from the payment page, ask again. Only users who opened it have a purchase id to ask about. Stripe's notice can
// take a minute to arrive, so for a while after opening the page, Settings also asks every 10 seconds.
let paymentOpenedAt = 0;
let pendingCheckout = null;
let refreshingPaid = false;
let paidRefreshedAt = 0;
const pendingCheckoutActive = () => Boolean(pendingCheckout) && Date.now() - paymentOpenedAt < 15 * 60e3;
async function refreshPaid() {
  if (refreshingPaid) return;
  refreshingPaid = true;
  try {
    const asked = await hasAskedToPay();
    if (asked && (pendingCheckoutActive() || (settingsDialog.open && !(await isPaid()))) && Date.now() - paidRefreshedAt >= 1500) {
      paidRefreshedAt = Date.now();
      const beforePaid = pendingCheckout?.beforePaid ?? unlocked;
      const beforeRemaining = pendingCheckout ? pendingCheckout.beforeRemaining : lastEntitlementRemaining;
      const after = await refreshEntitlement().catch(() => null);
      if (after) {
        if (!beforePaid && after.paid) {
          unlockStatus(t('unlocked'));
          pendingCheckout = null;
        } else if (after.cloudAi?.period === 'pack' && Number.isFinite(after.cloudAi.remaining)
          && (beforeRemaining === null ? after.cloudAi.remaining > 0 : after.cloudAi.remaining > beforeRemaining)) {
          unlockStatus(t('briefPackRestored', String(after.cloudAi.remaining)));
          pendingCheckout = null;
        }
      }
    }
    if (settingsDialog.open) await showPlus();
  } finally {
    refreshingPaid = false;
  }
}
window.addEventListener('focus', () => { refreshPaid(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshPaid(); });
setInterval(() => { if (!document.hidden && Date.now() - paymentOpenedAt < 15 * 60e3 && (pendingCheckout || settingsDialog.open)) refreshPaid(); }, 10_000);

// For buttons that talk to a server: no double clicks, and the outcome goes to the status line of the button's tab.
async function run(button, work, status = backupStatus) {
  button.disabled = true;
  try {
    await work();
  } catch (err) {
    status(err.message);
  } finally {
    button.disabled = false;
    showPlus();
  }
}
// Unlocking sends nexuscortex.dev the purchase id, a license key or a Google ID token: Firefox asks first, like Sort.
const SIGN_IN = { data_collection: ['authenticationInfo'] };
async function startCheckout(plan, allowed = askFirefox ? chrome.permissions.request(SIGN_IN) : true) {
  if (!(await allowed)) return;
  paymentOpenedAt = Date.now();
  paidRefreshedAt = 0;
  pendingCheckout = {
    plan: plan === 'pack_500' ? 'pack_500' : 'pro',
    beforePaid: unlocked,
    beforeRemaining: lastEntitlementRemaining,
  };
  await openPaymentPage(plan);
}
function openCheckout(plan, buttonEl = null) {
  const allowed = askFirefox ? chrome.permissions.request(SIGN_IN) : true; // first: within the click
  const checkout = () => startCheckout(plan, allowed);
  if (buttonEl) return run(buttonEl, checkout, unlockStatus);
  return checkout();
}
const showClaimedEntitlement = (entitlement) => {
  if (entitlement?.paid) unlockStatus(t('unlocked'));
  else if (hasAnyPurchase(entitlement)) unlockStatus(t('briefPackRestored', String(entitlement.cloudAi?.remaining ?? 0)));
};
$('#unlock').addEventListener('click', (e) => openCheckout('', e.currentTarget));
$('#buy-brief-pack').addEventListener('click', (e) => openCheckout('pack_500', e.currentTarget));
$('#license-unlock').addEventListener('click', (e) => {
  const allowed = askFirefox ? chrome.permissions.request(SIGN_IN) : true; // first: within the click
  run(e.currentTarget, async () => {
    if (!(await allowed)) return;
    const entitlement = await unlockWithKey($('#license-key').value);
    $('#license-key').value = '';
    showClaimedEntitlement(entitlement);
  }, unlockStatus);
});
// "Sign in with Google" under "I already paid": the account that paid unlocks this browser and connects Drive.
$('#account-signin').addEventListener('click', (e) => {
  const granted = chrome.permissions.request({ permissions: identity(), ...(askFirefox && SIGN_IN) }); // first: it needs this click
  run(e.currentTarget, async () => {
    if (!(await granted)) return;
    const entitlement = await connectDrive(true);
    showClaimedEntitlement(entitlement);
  }, unlockStatus);
});
// Connecting Drive is between the browser and Google; only a browser with the unlock also tells nexuscortex.dev the
// account (drive.js), which Firefox asks about first.
$('#drive-connect').addEventListener('click', (e) => {
  const granted = chrome.permissions.request({ permissions: identity(), ...(askFirefox && (unlocked || hasPurchaseCached) && SIGN_IN) }); // first: it needs this click
  run(e.currentTarget, async () => {
    if (!(await granted)) return;
    await connectDrive();
    backupStatus(t('driveConnected'));
    queueMomentRating();
  });
});
$('#drive-now').addEventListener('click', (e) => run(e.currentTarget, async () => {
  await backUpToDrive(true);
  backupStatus(t('driveBackedUp'));
}));

function notesAndTodosToOps(text) {
  let notes, todos;
  try { ({ notes, todos } = JSON.parse(text)); } catch { return { ops: [], notesAdded: 0, todosAdded: 0 }; }
  const ops = [];
  const existingNoteIds = new Set(state.notes.map((n) => n.id));
  const existingTodoIds = new Set(state.todos.map((x) => x.id));
  let notesAdded = 0;
  let todosAdded = 0;
  for (const n of Array.isArray(notes) ? notes : []) {
    if (typeof n?.id !== 'string' || typeof n.html !== 'string' || !Number.isFinite(n.at)) continue;
    const html = n.html;
    const op = { kind: 'note', id: n.id, inlineHtml: html.length > 4096 ? '' : html, at: n.at, deleted: Boolean(n.deleted) };
    if (html.length > 4096) op.bodyBlob = new Blob([html], { type: 'text/html;charset=utf-8' });
    ops.push(op);
    if (!existingNoteIds.has(n.id) && !n.deleted && !noteBlank(html)) notesAdded++;
  }
  for (const x of Array.isArray(todos) ? todos : []) {
    if (typeof x?.id !== 'string' || typeof x.text !== 'string') continue;
    ops.push({
      kind: 'todo', id: x.id, text: x.text, done: Boolean(x.done), due: x.due || '', repeat: x.repeat || '',
      pos: Number.isFinite(x.pos) ? x.pos : posBefore(state.todos),
      ...(x.posBefore !== undefined && { posBefore: x.posBefore }),
      at: Number.isFinite(x.at) ? x.at : Date.now(), deleted: Boolean(x.deleted),
    });
    if (!existingTodoIds.has(x.id) && !x.deleted) todosAdded++;
  }
  return { ops, notesAdded, todosAdded };
}
// A backup file in Tabdial's export format, wherever it was read from: merge its dials and thumbnails, take its
// background, layout, notes and to-dos, and say how much came in. Drive and WebDAV restores share this so they can't drift.
async function applyBackupText(text) {
  const groups = parseImport(text);
  await shrinkImportedImages(groups, shrinkDataImage, MAX_DATA);
  const { ops, count: added, thumbnails } = importGroupsToOps(groups, { targetWorkspace: false });
  const parsed = JSON.parse(text);
  const { settings, stacks: backupStacks } = parsed || {};
  const lookPatch = lookOf(settings || {});
  if (typeof settings?.background === 'string') {
    const bg = settings.background;
    if (bg.startsWith('data:')) {
      const mime = bg.match(/^data:([^;,]+)/)?.[1] || 'image/jpeg';
      ops.push({ kind: 'setting', id: 'background', value: { dataUrl: bg, mime } });
    } else {
      ops.push({ kind: 'setting', id: 'background', value: bg });
    }
  }
  for (const [k, v] of Object.entries(lookPatch)) {
    if (k === 'background' && typeof settings?.background === 'string') continue;
    ops.push({ kind: 'setting', id: k, value: v });
  }
  const nt = notesAndTodosToOps(text);
  ops.push(...nt.ops);
  await commitOps(ops, { op: 'restoreBackupText', draw: redraw });
  if (Array.isArray(backupStacks)) await saveStacks((existing) => upsertStacks(existing, backupStacks));
  return { added, thumbnails };
}

$('#drive-restore').addEventListener('click', (e) => run(e.currentTarget, async () => {
  if (!confirm(t('confirmDriveRestore'))) return;
  const text = await readDriveBackup();
  const { added, thumbnails } = await applyBackupText(text);
  await backUpToDrive(true); // the backup now holds this computer's dials too, and daily backups go on from here
  backupStatus([t('driveRestored', plural(added, 'nDials'), plural(thumbnails, 'nThumbnails')), await permissionNote(text)].filter(Boolean).join('\n'));
}));
$('#drive-disconnect').addEventListener('click', (e) => run(e.currentTarget, async () => {
  if (!confirm(t('confirmDriveDisconnect'))) return;
  await disconnectDrive();
  backupStatus(t('driveDisconnected'));
}));

// WebDAV: the browser permission is for the exact origin of the server address alone, and must be asked for within
// this click, before any await. The address is checked first so a typo doesn't open a permission prompt.
$('#webdav-test').addEventListener('click', (e) => {
  const url = $('#webdav-url').value;
  const parsed = parseWebDavUrl(url);
  if (!parsed) {
    backupStatus(t('webdavUrlInvalid'));
    return;
  }
  const granted = chrome.permissions.request({ origins: [parsed.originPattern], ...(askFirefox && SYNC_DATA) }); // first: it needs this click
  const username = $('#webdav-user').value;
  const password = $('#webdav-pass').value;
  run(e.currentTarget, async () => {
    if (!(await granted)) return;
    const res = await testWebDav({ url, username, password });
    if (res?.ok === false) { backupStatus(res.error || res.code || ''); return; }
    backupStatus(t('webdavTestOk'));
  });
});
$('#webdav-connect').addEventListener('click', (e) => {
  const url = $('#webdav-url').value;
  const parsed = parseWebDavUrl(url);
  if (!parsed) {
    backupStatus(t('webdavUrlInvalid'));
    return;
  }
  const granted = chrome.permissions.request({ origins: [parsed.originPattern], ...(askFirefox && SYNC_DATA) }); // first: it needs this click
  const username = $('#webdav-user').value;
  const password = $('#webdav-pass').value;
  run(e.currentTarget, async () => {
    if (!(await granted)) return;
    const meta = await getMeta();
    const wantsSync = meta.pendingSyncChannel === 'webdav';
    const conn = await connectWebDav({ url, username, password, mode: wantsSync ? 'sync' : 'backup' });
    if (conn?.ok === false) { backupStatus(conn.error || conn.code || ''); return; }
    if (wantsSync) {
      const ch = await setSyncChannel('webdav');
      if (ch?.ok === false) { backupStatus(ch.error || ch.code || ''); return; }
    }
    $('#webdav-pass').value = '';
    resetWebDavCopies();
    backupStatus(t('webdavConnected'));
    if (settingsDialog.open) await showSyncStatus();
    if (wantsSync) await runSyncNow();
    queueMomentRating();
  });
});
$('#webdav-now').addEventListener('click', (e) => {
  const originPattern = webdavState?.error === t('webdavPermissionMissing') ? webdavState.originPattern : '';
  const access = { ...(originPattern && { origins: [originPattern] }), ...(askFirefox && SYNC_DATA) };
  const granted = Object.keys(access).length ? chrome.permissions.request(access) : true; // first: it needs this click
  run(e.currentTarget, async () => {
    if (!(await granted)) return;
    if (originPattern) await webDavAccessBack();
    const res = await backupWebDavNow();
    if (res?.ok === false) { backupStatus(res.error || res.code || ''); return; }
    backupStatus(t('webdavBackedUp'));
    if ($('#webdav-history').open) showWebDavCopies();
  });
});

function resetWebDavCopies() {
  $('#webdav-history').open = false;
  $('#webdav-copy-list').replaceChildren();
}
$('#webdav-mode').addEventListener('change', (e) => run(e.currentTarget, async () => {
  const nextMode = await setWebDavMode(e.target.value);
  if (nextMode === 'sync') await setSyncChannel('webdav');
  else if ((await getSyncChannel()) === 'webdav') await setSyncChannel('off');
  resetWebDavCopies();
  if (settingsDialog.open) await showSyncStatus();
  backupStatus(t('webdavModeSaved'));
}));

// Giving the host access back (HOSTS, after a batch capture or an icon fetch) also takes away single-site origins the
// user allowed (their WebDAV server, or a search engine's suggestions): removing <all_urls> removes every origin it
// covers (measured in Brave 158, 2026-12-03). Each is asked back at a gesture where it can't be in the way of another
// prompt (suggest.js): WebDAV's on the page itself or a tile, a suggestion's in the search box. What is asked is decided
// at that gesture, from what holds then: another tab may have turned it off or had the answer. A refusal is kept
// (`webdavRefused`, `suggest.refused`), so no page asks again by itself.
const suggestMend = gestureWait();
const webdavMend = gestureWait();
async function mendSuggest() {
  const current = suggestMend.begin();
  const id = activeSearchEngine().id;
  const wanted = () => shouldMendSuggest({ state: suggestState, activeId: activeSearchEngine().id, pendingId: id });
  if (!wanted()) return;
  const originPattern = suggestOrigin(id);
  const access = { origins: [originPattern], ...(askFirefox && SUGGEST_DATA) };
  if (await chrome.permissions.contains(access).catch(() => true) || !current()) return;
  suggestMend.on($('#search-box'), (e) => {
    if (!wanted()) { queueMicrotask(() => mendSuggest().catch(() => {})); return true; } // another engine by now: decide anew
    if (!shouldHandleSuggestGesture(e)) return false;
    chrome.permissions.request(access).then(async (ok) => { // first: inside the gesture
      if (ok) {
        const latest = normalizeSuggestState((await chrome.storage.local.get('suggest')).suggest);
        if (!latest.on || !isSuggestAllowed(latest, id)) await releaseUnusedSuggestOrigins(); // turned off while the browser asked
        else if (effectiveQuery().trim()) scheduleSuggest(true);
      } else {
        await updateSuggestStorage((latest) => withSuggestRefused(latest, id));
        hideSuggestResults();
      }
      if (settingsDialog.open) renderPermissionsCenter();
    }).catch(() => {});
    return true;
  });
}
async function mendWebDav() {
  const current = webdavMend.begin();
  const [webdav, { webdavRefused }] = await Promise.all([getWebDav(), chrome.storage.local.get('webdavRefused')]);
  const originPattern = webdav?.originPattern;
  if (!originPattern) return;
  const [has, allUrlsHeld, briefKeepHeld] = await Promise.all([
    chrome.permissions.contains({ origins: [originPattern] }).catch(() => true),
    chrome.permissions.contains({ origins: HOSTS }).catch(() => false),
    chrome.permissions.contains(BRIEF_KEEP_PERMISSIONS).catch(() => false),
  ]);
  if (!current()) return;
  if (webDavOriginRestored({ has, refused: webdavRefused, originPattern, allUrlsHeld, briefKeepHeld })) await webDavAccessBack(); // allowed again on the browser's own page
  if (has || webdavRefused === originPattern) return;
  webdavMend.on(window, (e) => { // a change of `webdav` or `webdavRefused` anywhere ends this wait (storage.onChanged)
    if (!shouldHandleWebDavGesture(e)) return false;
    chrome.permissions.request({ origins: [originPattern] }).then(async (ok) => { // first: inside the gesture
      if (ok) { await webDavAccessBack(); runSyncNow(); }
      else await webDavAccessMissing(originPattern);
      if (settingsDialog.open) { showPlus(); renderPermissionsCenter(); }
    }).catch(() => {});
    return true;
  });
}
function mendAccess() {
  mendSuggest().catch(() => {});
  mendWebDav().catch(() => {});
}
$('#webdav-sync-now').addEventListener('click', (e) => {
  const originPattern = webdavState?.error === t('webdavPermissionMissing') ? webdavState.originPattern : '';
  const access = { ...(originPattern && { origins: [originPattern] }), ...(askFirefox && SYNC_DATA) };
  const granted = Object.keys(access).length ? chrome.permissions.request(access) : true; // first: it needs this click
  run(e.currentTarget, async () => {
    if (!(await granted)) return;
    if (originPattern) await webDavAccessBack();
    backupStatus('');
    const result = await runSyncNow({ forcePush: true });
    if (result?.ok === false) { backupStatus(result.error || result.code || ''); await showPlus(); return; }
    if (result?.skipped) { await showPlus(); return; }
    backupStatus(t(result?.changed ? 'webdavSyncChanged' : 'webdavSyncDone'));
  });
});

$('#webdav-restore').addEventListener('click', (e) => {
  const originPattern = webdavState?.error === t('webdavPermissionMissing') ? webdavState.originPattern : '';
  const access = { ...(originPattern && { origins: [originPattern] }), ...(askFirefox && SYNC_DATA) };
  const granted = Object.keys(access).length ? chrome.permissions.request(access) : true; // first: it needs this click
  run(e.currentTarget, async () => {
    if (!(await granted)) return;
    if (!confirm(t('confirmWebDavRestore'))) return;
    const text = await readWebDavBackup();
    if (typeof text !== 'string') { if (text?.ok === false) backupStatus(text.error || text.code || ''); return; }
    const { added, thumbnails } = await applyBackupText(text);
    const bk = await backupWebDavNow(); // the backup now holds this computer's dials too, and daily backups go on from here
    if (bk?.ok === false) { backupStatus(bk.error || bk.code || ''); return; }
    if ($('#webdav-history').open) showWebDavCopies();
    backupStatus([t('webdavRestored', plural(added, 'nDials'), plural(thumbnails, 'nThumbnails')), await permissionNote(text)].filter(Boolean).join('\n'));
  });
});
$('#webdav-disconnect').addEventListener('click', (e) => run(e.currentTarget, async () => {
  if (!confirm(t('confirmWebDavDisconnect'))) return;
  await disconnectWebDav();
  if ((await getSyncChannel()) === 'webdav' || (await getMeta()).pendingSyncChannel === 'webdav') await setSyncChannel('off');
  $('#webdav-pass').value = '';
  resetWebDavCopies();
  if (settingsDialog.open) await showSyncStatus();
  backupStatus(t('webdavDisconnected'));
}));

// ---------- teams ----------
// Settings lists the user's teams. Admins get the invite link, the members and the team's daily copies; anyone can
// leave. Creating a team comes with the unlock; joining (by pasting an invite link here, or from the join page) is free.
const teamStatus = (text) => { $('#team-status').textContent = text; };
const smallButton = (key, onClick, kind = 'secondary') => {
  const b = Object.assign(document.createElement('button'), { type: 'button', className: `btn ${kind}`, textContent: t(key) });
  b.addEventListener('click', () => teamRun(b, onClick));
  return b;
};
const hintEl = (text) => Object.assign(document.createElement('p'), { className: 'hint', textContent: text });
const dayLabel = (day) => new Date(`${day}T00:00`).toLocaleDateString(uiLanguage(), { weekday: 'short', month: 'short', day: 'numeric' });

// For buttons that talk to the site: no double clicks, and what went wrong goes to the status line. An answer that the
// user is no longer in a team has taken it off this computer: store that.
async function teamRun(button, work) {
  button.disabled = true;
  try {
    await work();
  } catch (err) {
    teamStatus(err.message);
    if (err.code === 'not-member') { refreshState(); redraw(); showTeams(); }
  } finally {
    button.disabled = false;
  }
}

async function showTeams() {
  const paid = await isPaid();
  $('#team-new-hint').textContent = t(paid ? 'createTeamHint' : 'teamNeedsUnlock');
  const list = $('#team-list');
  // Reuse each team's panel when its id and admin role are unchanged, so open content and in-flight requests stay live.
  const prev = new Map([...list.children].map((li) => [li.dataset.team, { admin: li.dataset.admin, panel: li.querySelector(':scope > .teams') }]));
  const focused = document.activeElement;
  let keepFocus = null;
  const items = Object.entries(state.teams).map(([id, team]) => {
    const admin = team.admin ? '1' : '0';
    const li = document.createElement('li');
    li.className = 'plus';
    li.dataset.team = id;
    li.dataset.admin = admin;
    const head = document.createElement('p');
    head.append(Object.assign(document.createElement('b'), { textContent: team.name }),
      ` · ${t(team.admin ? 'teamAdmin' : 'teamMember')} · ${plural(state.groups.filter((g) => g.team === id).length, 'nTeamGroups')}`);
    const kept = prev.get(id);
    const panel = kept && kept.admin === admin && kept.panel ? kept.panel : Object.assign(document.createElement('div'), { className: 'teams' });
    if (panel === kept?.panel && focused && panel.contains(focused)) keepFocus = focused;
    const row = document.createElement('div');
    row.className = 'row';
    if (team.admin) row.append(smallButton('membersAndLink', () => showMembers(id, panel)), smallButton('dailyCopies', () => showCopies(id, panel)));
    row.append(smallButton('leaveTeam', async () => {
      if (!confirm(t('confirmLeaveTeam', team.name))) return;
      await leaveTeam(state, id);
      refreshState();
      redraw();
      showTeams();
      teamStatus(t('leftTeam', team.name));
    }));
    if (team.admin) row.append(smallButton('deleteTeam', async () => {
      if (!confirm(t('confirmDeleteTeam', team.name))) return;
      await deleteTeam(state, id);
      refreshState();
      redraw();
      showTeams();
      teamStatus(t('deletedTeam', team.name));
    }, 'danger'));
    li.append(head, ...(team.admin && team.frozen ? [hintEl(t('teamFrozen'))] : []), row, panel);
    return li;
  });
  list.replaceChildren(...items);
  if (keepFocus?.isConnected && document.activeElement !== keepFocus && typeof keepFocus.focus === 'function') keepFocus.focus({ preventScroll: true });
}

// The invite link (copy, replace) and the members with the names they gave: make admin or member, remove.
async function showMembers(id, panel) {
  const { link, members } = await listMembers(state, id);
  const field = Object.assign(document.createElement('input'), { type: 'text', readOnly: true, value: link });
  field.setAttribute('aria-label', t('inviteLink'));
  const linkRow = document.createElement('div');
  linkRow.className = 'row';
  linkRow.append(field, smallButton('copyInviteLink', async () => {
    field.select();
    await navigator.clipboard.writeText(field.value);
    teamStatus(t('inviteLinkCopied'));
  }), smallButton('replaceLink', async () => {
    if (!confirm(t('confirmReplaceLink'))) return;
    field.value = await replaceLink(state, id);
    teamStatus(t('linkReplaced'));
  }));
  const list = document.createElement('ul');
  list.className = 'backups';
  list.append(...members.map((m) => {
    const li = document.createElement('li');
    const text = document.createElement('span');
    text.append(Object.assign(document.createElement('b'), { textContent: m.name }),
      [t('memberJoined', when(m.joined)), m.admin && t('teamAdmin'), m.you && t('you')].filter(Boolean).join(' · '));
    li.append(text, smallButton(m.admin ? 'makeMember' : 'makeAdmin', async () => {
      await setAdmin(state, id, m.id, !m.admin);
      if (m.you) { // no longer an admin here
        const { id: _id, kind: _k, ...info } = structuredClone(state.teams[id] || {});
        await setTeamDoc(id, { ...info, admin: false, groups: structuredClone(state.groups.filter((g) => g.team === id)) });
        refreshState();
        redraw();
        return showTeams();
      }
      await showMembers(id, panel);
    }));
    if (!m.you) li.append(smallButton('removeMember', async () => {
      if (!confirm(t('confirmRemoveMember', m.name))) return;
      await removeMember(state, id, m.id); // the new link shows in the list drawn again
      await showMembers(id, panel);
      teamStatus(t('memberRemoved', m.name));
    }, 'danger'));
    return li;
  }));
  panel.replaceChildren(linkRow, list);
}

// The site keeps the team groups as they were before each day's first change, for 30 days.
async function showCopies(id, panel) {
  const days = await listCopies(state, id);
  const list = document.createElement('ul');
  list.className = 'backups';
  list.append(...days.map((day) => {
    const li = document.createElement('li');
    li.append(Object.assign(document.createElement('span'), { textContent: dayLabel(day) }), smallButton('restore', async () => {
      if (!confirm(t('confirmRestoreTeamCopy', dayLabel(day), state.teams[id].name))) return;
      await restoreCopy(state, id, day);
      refreshState();
      redraw();
      publishTeams(state).catch(() => {});
      teamPictures();
      teamStatus(t('teamCopyRestored', dayLabel(day)));
    }));
    return li;
  }));
  if (!days.length) list.append(Object.assign(document.createElement('li'), { className: 'none', textContent: t('noTeamCopies') }));
  panel.replaceChildren(hintEl(t('teamCopiesHint')), list);
}

// A team sends nexuscortex.dev the member's name, the credential that makes this browser a member and, from an admin,
// the team's groups and their dials' pictures (a thumbnail can be a picture of a page), all but the credential
// encrypted with the key in the invite link: Firefox asks first, like Sort.
const TEAM_DATA = { data_collection: ['personallyIdentifyingInfo', 'authenticationInfo', 'bookmarksInfo', 'websiteContent'] };
$('#team-create').addEventListener('click', (e) => {
  const allowed = askFirefox ? chrome.permissions.request(TEAM_DATA) : true; // first: within the click
  teamRun(e.currentTarget, async () => {
    if (!(await allowed)) return;
    if (!(await isPaid())) {
      showTab('unlock');
      unlockStatus(t('teamNeedsUnlock'));
      return;
    }
    const [name, me] = [$('#team-name').value.trim(), $('#team-me').value.trim()];
    if (!name || !me) return (name ? $('#team-me') : $('#team-name')).focus();
    const group = await createTeam(state, name, me);
    refreshState();
    await setActiveGroup(group.id);
    refreshState();
    redraw();
    $('#team-name').value = '';
    await showTeams();
    teamStatus(t('teamCreated', name));
    $(`#team-list > li[data-team="${CSS.escape(group.team)}"]`)?.querySelector('.btn')?.click(); // the invite link, to share
  });
});

// Joining: the team is named before the user says yes and gives the name the team will know them by.
const joinDialog = $('#join-dialog');
const joinForm = $('#join-form');
let invite = null;
async function askToJoin(link) {
  invite = await peekTeam(link);
  if (invite.joined) throw new Error(t('alreadyInTeam', invite.name));
  $('#join-heading').textContent = t('joinHeading', invite.name);
  joinDialog.returnValue = '';
  joinDialog.showModal();
}
$('#invite-join').addEventListener('click', (e) => {
  const allowed = askFirefox ? chrome.permissions.request(TEAM_DATA) : true; // first: within the click
  teamRun(e.currentTarget, async () => {
    if (!(await allowed)) return;
    await askToJoin($('#invite-link').value);
    $('#invite-link').value = '';
  });
});
joinDialog.addEventListener('close', async () => {
  const name = joinForm.name.value.trim();
  if (joinDialog.returnValue !== 'join' || !name) return;
  try {
    await joinTeam(state, invite, name);
    refreshState();
    redraw();
    teamPictures();
    showError(t('joinedTeam', invite.name), true);
    if (settingsDialog.open) showTeams();
  } catch (err) {
    showError(err.message);
  }
});

let topSitesBusy = false;
async function addTopSites(e) {
  if (topSitesBusy) return;
  topSitesBusy = true;
  const reading = readMostVisited(); // first: it asks for a permission within this click
  const inCard = Boolean(e?.currentTarget?.closest('#grid .empty'));
  const show = (text) => {
    const card = inCard && $('#grid .empty');
    if (!card) {
      $('#import-status').textContent = text;
      return;
    }
    let note = card.querySelector('.most-visited-status');
    if (!note) {
      note = document.createElement('p');
      note.className = 'status most-visited-status';
      note.setAttribute('role', 'status');
      note.setAttribute('aria-live', 'polite');
      (card.querySelector('.welcome-side') || card).append(note);
    }
    note.textContent = text;
    topSitesCardNote = text;
  };
  try {
    const sites = await reading;
    if (sites === null) return show(t('mostVisitedDenied'));
    if (!sites.length) return show(t('mostVisitedNone'));
    const group = targetGroup(state, activeGroup().id);
    const existing = group ? dialsOf(group) : [];
    const fresh = sites.filter((site) => !existing.some((dial) => sameUrl(dial.url, site.url)));
    if (!fresh.length) return show(t('mostVisitedAlreadyHere'));
    const dialog = $('#pick-dialog');
    dialog.replaceChildren();
    dialog.showModal();
    const closed = new Promise((resolve) => dialog.addEventListener('close', () => resolve(null), { once: true }));
    const picking = pickSites(dialog, fresh, {
      iconFor: (url) => iconSourceFor(url, { ownIcon: (u) => iconOf.get(u), faviconUrl: (u, edge) => cachedFaviconUrl(u, edge), size: 20 }).src,
    });
    const picked = await Promise.race([picking, closed]);
    if (dialog.open) dialog.close();
    dialog.replaceChildren();
    if (picked === null) return;
    const added = await addSitesAtomic(activeGroup().id, picked);
    const target = targetGroup(state, activeGroup().id);
    const message = added ? t('addedSites', plural(added, 'nSites'))
      : dialsOf(target).length ? t('mostVisitedAlreadyHere')
      : t('mostVisitedNone');
    if (added) {
      topSitesCardNote = '';
      redraw();
    }
    show(message);
    if (added) showSharpTip(); // sites that just arrived in bulk may still have small icons
  } catch (err) {
    showError(t('mostVisitedFailed', err.message));
  } finally {
    topSitesBusy = false;
  }
}

$('#settings-dialog .add-top-sites').addEventListener('click', addTopSites);
for (const [name, [id, shown]] of Object.entries(sliders)) {
  $(`#${id}`).addEventListener('input', (e) => {
    $(`#${id}-out`).textContent = shown(e.target.value);
    commitSettings({ [name]: Number(e.target.value) });
  });
}
$('#titles-on').addEventListener('change', (e) => { commitSettings({ titles: e.target.checked }); });
$('#title-place').addEventListener('change', (e) => { commitSettings({ titlePlace: e.target.value }); });
$('#add-tile-on').addEventListener('change', (e) => { commitSettings({ addTile: e.target.checked }); });
$('#theme').addEventListener('change', (e) => { commitSettings({ theme: e.target.value }); });
$('#layout').addEventListener('change', (e) => { commitSettings({ layout: e.target.value }); });
$('#dial-style').addEventListener('change', (e) => { commitSettings({ dialStyle: e.target.value }); });
for (const btn of document.querySelectorAll('#look-presets .preset')) {
  btn.addEventListener('click', () => {
    const preset = presetById(btn.dataset.preset);
    if (!preset) return;
    commitSettings(preset.settings).then(syncLookControls);
  });
}
$('#font').addEventListener('input', (e) => { commitSettings({ font: e.target.value.trim().replace(/["\\]/g, '') }); });
// The fonts on this computer, to pick from, each under the name the browser shows for it: asked of the browser when the
// field is first entered (chrome.fontSettings, which names families only and so answers at once; queryLocalFonts took
// 9 s to describe 1,615 faces). Firefox has no such list: there a font's name is typed. The list stays in the page.
$('#font').addEventListener('focus', async () => {
  try {
    $('#fonts').replaceChildren(...(await chrome.fontSettings.getFontList()).map((f) => new Option(f.displayName, f.fontId)));
  } catch {}
}, { once: true });
$('#search-on').addEventListener('change', (e) => {
  $('#search').value = query = '';
  hideSearchExtra();
  hideSuggest();
  commitSettings({ searchBox: e.target.checked });
});
$('#wheel-groups-on').addEventListener('change', (e) => { commitSettings({ wheelGroups: e.target.checked }); });
$('#newtab-on').addEventListener('change', (e) => { commitSettings({ openNewTab: e.target.checked }); });
$('#cards-switch-on').addEventListener('change', (e) => { chrome.storage.local.set({ [TASK_CARDS_SWITCH_KEY]: e.target.checked }).catch(() => {}); });
$('#google-apps-on').addEventListener('change', (e) => { commitSettings({ googleApps: e.target.checked }); });
$('#clock-on').addEventListener('change', (e) => {
  $('#clock-format-field').hidden = !e.target.checked;
  const patch = { clock: e.target.checked, ...(typeof state.settings.date !== 'boolean' && { date: dateShown() }) };
  commitSettings(patch).then(tick);
});
$('#date-on').addEventListener('change', (e) => {
  commitSettings({ date: e.target.checked }).then(tick);
});
$('#clock-format').addEventListener('change', (e) => {
  commitSettings({ clock24: e.target.value }).then(tick);
});
function showWeatherSettings() {
  const at = state.settings.weatherAt;
  $('#weather-on').checked = !!state.settings.weatherOn;
  $('#weather-set').hidden = !state.settings.weatherOn;
  $('#place-now').textContent = at ? t('placeNow', [at.name, at.where].filter(Boolean).join(', ')) : t('placeNone');
  $('#temp-unit').value = state.settings.tempUnit || '';
  showWeatherAsk();
}
// Turned on on another computer, it is on here too, but this Firefox may not have been asked, or it was turned off here
// before: without its consent no forecast comes, so the question is put here.
async function showWeatherAsk() {
  const allowed = await weatherAllowed();
  $('#weather-ask').hidden = allowed;
  $('#weather-hint').hidden = !allowed;
}
$('#weather-allow').addEventListener('click', async () => {
  if (!(await chrome.permissions.request(WEATHER_DATA).catch(() => false))) return; // first: within the click
  await showWeatherAsk();
  drawWeather(); // asks for the forecast, unless onAdded above has
  if (!state.settings.weatherAt) $('#place').focus();
});
function turnOffWeather() {
  commitSettings({ weatherOn: false }, redraw).then(showWeatherSettings);
  if (askFirefox) chrome.permissions.remove(WEATHER_DATA).catch(() => {}); // nothing else sends the place
}
$('#weather-on').addEventListener('change', async (e) => {
  if (!e.target.checked) return turnOffWeather();
  const allowed = askFirefox ? chrome.permissions.request(WEATHER_DATA) : true; // first: within the click
  if (!(await allowed)) {
    e.target.checked = false;
    return;
  }
  await commitSettings({ weatherOn: true }, redraw); // render asks for the forecast (drawWeather)
  showWeatherSettings();
  if (!state.settings.weatherAt) $('#place').focus();
});
$('#temp-unit').addEventListener('change', (e) => {
  commitSettings({ tempUnit: e.target.value || '' });
});
async function lookUpPlace() {
  const query = $('#place').value.trim();
  if (query.length < 2) return;
  // Firefox: granted with the checkbox already (then this asks nothing), unless the setting came from another browser.
  const allowed = askFirefox ? chrome.permissions.request(WEATHER_DATA) : true; // first: within the click
  if (!(await allowed)) return;
  $('#place-status').textContent = t('placeSearching');
  $('#places').replaceChildren();
  try {
    const found = await findPlaces(query, uiLanguage());
    $('#place-status').textContent = found.length ? '' : t('placeNotFound');
    $('#places').replaceChildren(...found.map((p) => {
      const b = document.createElement('button');
      b.type = 'button';
      const small = document.createElement('small');
      small.textContent = p.where;
      b.append(p.name, ' ', small);
      b.addEventListener('click', () => {
        $('#places').replaceChildren();
        $('#place').value = '';
        commitSettings({ weatherAt: { name: p.name, where: p.where, lat: p.lat, lon: p.lon } }).then(showWeatherSettings);
      });
      return b;
    }));
  } catch {
    $('#place-status').textContent = t('placeFailed');
  }
}
$('#place-find').addEventListener('click', lookUpPlace);
$('#place').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  e.preventDefault(); // not the settings form's own Enter
  lookUpPlace();
});
function applyBackground(bg) {
  if (isRemotePhoto(bg) && bg === photoBg && photoFailed) {
    photoBg = '';
    photoFailed = false;
  }
  commitSettings({ background: bg }).then(() => { if (bg === 'daily') freshPhoto(); });
}
const photoSwatches = $('#bg-photo-swatches');
if (photoSwatches) {
  photoSwatches.replaceChildren(...SETTINGS_PHOTOS.map((photo) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'swatch';
    btn.dataset.bg = `photos/${photo.id}.webp`;
    btn.dataset.tone = photo.tone;
    const label = t(photoMessageKey(photo.id));
    btn.title = label;
    btn.setAttribute('aria-label', label);
    return btn;
  }));
}
for (const sw of document.querySelectorAll('.swatch[data-bg]')) {
  const bg = sw.dataset.bg;
  const kind = backgroundKind(bg);
  if (kind === 'live') sw.style.backgroundImage = `url("${posterOf(bg)}")`;
  else if (kind === 'mesh') {
    const mesh = meshBackground(bg);
    sw.style.backgroundColor = mesh.color;
    sw.style.backgroundImage = mesh.image;
  } else if (bg !== 'daily') sw.style.backgroundImage = kind === 'photo' ? `url("${photoThumbOf(bg)}")` : bg; // a photo's small copy
  sw.addEventListener('click', () => applyBackground(sw.dataset.bg));
}
async function uploadBackgroundImage(file) {
  // No larger than the screen can show, and kept as the file it is when it fits: compressing it again only costs sharpness.
  const url = await readAsDataUrl(file, Math.max(2560, Math.max(screen.width, screen.height) * devicePixelRatio), 3e6);
  const mime = url.match(/^data:([^;,]+)/)?.[1] || file.type || 'image/jpeg';
  await commitSettings({ background: { dataUrl: url, mime } }, redraw);
  return url;
}
async function uploadBackgroundVideo(file) {
  showProgress('video', -1); // until it shows (drawMoving)
  try {
    videoPoster = await keepUpload(file);
    movingBg = ''; // a new video under the same name
    await commitSettings({ background: 'video' }, redraw);
  } catch (err) {
    showProgress('', null);
    throw err;
  }
}
$('#bg-video-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    await uploadBackgroundVideo(file);
  } catch (err) {
    showError(t(err.message === 'size' ? 'videoTooBig' : 'videoUnreadable'));
  }
});
$('#bg-color').addEventListener('input', (e) => { commitSettings({ background: e.target.value }); });
$('#bg-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    await uploadBackgroundImage(file);
  } catch {
    showError(t('imageUnreadable'));
  }
});
galleryApi = initGallery($('#gallery-dialog'), {
  t,
  getCurrent: () => state.settings.background || '',
  getShown: () => {
    const g = activeGroup();
    const groupBg = g ? state.settings.groupLooks?.[g.id]?.background : '';
    const activeGroupBg = previewGroupLook && g?.id === previewGroupLook.groupId ? previewGroupLook.background : groupBg;
    const wsBg = activeWorkspaceObj()?.background;
    const source = activeGroupBg ? 'group' : wsBg ? 'space' : '';
    return { background: shownBackground(look().background), source };
  },
  getVideoPoster: () => videoPoster,
  getPhotoState: () => ({ bg: photoBg, loaded: Boolean(photoUrl), failed: photoFailed, loading: Boolean(photoBg && !photoUrl && !photoFailed) }),
  getMovingState: () => ({ bg: movingBg, failed: movingFailed, loading: Boolean(progressBg) }),
  apply: applyBackground,
  uploadImage: uploadBackgroundImage,
  uploadVideo: uploadBackgroundVideo,
  getVideoBlob: () => keptVideo('video'),
  restoreVideo: async (blob, poster) => {
    await restoreVideo(blob, poster);
    videoPoster = poster;
    movingBg = '';
  },
  onOpen: () => settingsDialog.classList.add('gallery-aside'),
  onClose: (triggerEl) => {
    settingsDialog.classList.remove('gallery-aside');
    triggerEl?.focus?.();
  },
  onError: (err, kind) => {
    showError(t(kind === 'upload-video' ? (err.message === 'size' ? 'videoTooBig' : 'videoUnreadable') : 'imageUnreadable'));
  },
});
$('#gallery-open').addEventListener('click', (e) => { galleryApi.open(e.currentTarget); });


// ---------- browser bookmark import ----------
// A whole bookmark folder becomes a group (bookmarks-import.js), merged into what is here already.
async function mergeBookmarkGroups(groups) {
  const { ops, count: added, groupIds } = importGroupsToOps(groups, { targetWorkspace: true });
  if (!added) {
    const none = t('nothingToImport');
    if (settingsDialog.open) $('#import-status').textContent = none;
    else showError(none, true);
    return 0;
  }
  const res = await commitOps(ops, { op: 'importBookmarks', draw: redraw });
  if (groupIds.length) await switchActiveGroup(groupIds[0], redraw);
  const message = t('bookmarksImportDone', plural(added, 'nDials'));
  offerUndo(message, { undoId: res?.undoId });
  if (settingsDialog.open) $('#import-status').textContent = message;
  updateImportSortCta(added);
  showSharpTip(); // sites that just arrived in bulk may still have small icons
  return added;
}

async function importBookmarkFolder(node) {
  const group = bookmarkFolderToGroup(node, t('bookmarks'));
  if (!group) return showError(t('bookmarksImportEmpty'), true);
  await mergeBookmarkGroups([group]);
}

let bookmarkFolderChoices = [];
async function openBookmarkImport() {
  const granted = chrome.permissions.request({ permissions: ['bookmarks'] }); // first: it needs this click
  if (!(await granted)) {
    const denied = t('bookmarksImportDenied');
    if (settingsDialog.open) $('#import-status').textContent = denied;
    else showError(denied, true);
    return;
  }
  try {
    bookmarkFolderChoices = listImportableBookmarkFolders(await chrome.bookmarks.getTree());
  } catch (err) {
    showError(err.message);
    return;
  }
  const list = $('#bookmark-import-list');
  list.replaceChildren(...bookmarkFolderChoices.map((folder) => {
    const label = document.createElement('label');
    label.className = 'check bookmark-folder-choice';
    label.style.paddingInlineStart = `${8 + folder.depth * 20}px`;
    const box = Object.assign(document.createElement('input'), { type: 'checkbox', checked: folder.default });
    box.dataset.id = folder.id;
    const name = document.createElement('span');
    name.textContent = folder.title || t('bookmarks');
    const count = document.createElement('small');
    count.textContent = plural(folder.count, 'nSites');
    label.append(box, name, count);
    return label;
  }));
  const empty = !bookmarkFolderChoices.length;
  $('#bookmark-import-empty').hidden = !empty;
  $('#bookmark-import-go').disabled = empty;
  $('#bookmark-import-dialog').showModal();
}
$('#import-bookmarks').addEventListener('click', openBookmarkImport);
$('#bookmark-import-go').addEventListener('click', async () => {
  const checked = new Set([...$('#bookmark-import-list').querySelectorAll('input:checked')].map((box) => box.dataset.id));
  const chosen = bookmarkFolderChoices.filter((folder) => checked.has(folder.id));
  const topPicked = new Set(chosen.filter((folder) => folder.depth === 0).map((folder) => folder.id));
  // A folder inside a picked top folder is in that import already; importing it again as its own group would copy it twice.
  const effective = chosen.filter((folder) => folder.depth === 0 || !topPicked.has(folder.parentId));
  const groups = effective.map((folder) => bookmarkFolderToGroup(folder.node, t('bookmarks'))).filter(Boolean);
  $('#bookmark-import-dialog').close();
  if (groups.length) await mergeBookmarkGroups(groups);
});

// ---------- Pro: spaces, library cleanup, saved sessions and looks ----------
function openUnlockFeature(message) {
  if (!settingsDialog.open) $('#open-settings').click();
  showTab('unlock');
  unlockStatus(message);
}

// The Pro tab and the update dialog are launchers, not dead-end ads: free users get the same tour with live previews
// where the feature allows one, paid users land in the feature itself.
const countCleanupIssues = () => findDuplicates(state).reduce((n, entry) => n + entry.duplicates.length, 0) + findMessyTitles(state, uiLanguage()).length;
const proActionText = (action) => {
  if (unlocked || action === 'sessions' || action === 'teams') return t('proActionOpen');
  if (action === 'cleanup') return t('proActionScan');
  if (action === 'look') return t('proActionPreview');
  return t('proActionTry');
};
function refreshProDiscovery() {
  const n = countCleanupIssues();
  for (const badge of [$('#cleanup-found-badge'), $('#pro-cleanup-badge')]) {
    badge.hidden = n === 0;
    badge.textContent = n ? t('cleanupFoundCount', n) : '';
  }
  for (const button of document.querySelectorAll('[data-pro-action]')) {
    if (['sort', 'cleanup', 'spaces', 'sessions', 'look', 'teams'].includes(button.dataset.proAction)) {
      button.textContent = proActionText(button.dataset.proAction);
    }
  }
}
const closeIfOpen = (dialog) => { if (dialog?.open) dialog.close(); };
function allGroupsSortable(own = ownGroups(state.groups)) {
  return own.length >= 2 && own.reduce((n, group) => n + dialsOf(group).length, 0) >= 2;
}
function groupCanSort(group, ownCount = ownGroups(state.groups).length) {
  const count = group ? dialsOf(group).length : 0;
  const current = count > 0 && (ownCount >= 2 || (ownCount === 1 && count >= 5));
  return Boolean(group && !group.team && (current || allGroupsSortable()));
}
async function runProAction(action) {
  const whatsNewDialog = $('#whats-new-dialog');
  if (action === 'sort') {
    closeIfOpen(whatsNewDialog);
    closeIfOpen(settingsDialog);
    if (!activeGroupSortable()) {
      const own = ownGroups(state.groups);
      const target = own.find((group) => groupCanSort(group, own.length));
      if (target) {
        await switchActiveGroup(target.id, render);
      } else {
        if (!settingsDialog.open) $('#open-settings').click();
        showTab('data');
        return;
      }
    }
    $('#sort-group').click();
    return;
  }
  if (action === 'cleanup') {
    closeIfOpen(whatsNewDialog);
    closeIfOpen(settingsDialog);
    $('#open-cleanup').click();
    return;
  }
  if (action === 'spaces') {
    closeIfOpen(whatsNewDialog);
    if (!settingsDialog.open) $('#open-settings').click();
    showTab('look');
    $('#spaces-section').open = true;
    if (workspaces().length >= MAX_WORKSPACES) $('#spaces-section').focus();
    else openSpaceDialog();
    return;
  }
  if (action === 'sessions') {
    closeIfOpen(whatsNewDialog);
    closeIfOpen(settingsDialog);
    if (!drawer.open) $('#open-drawer').click();
    drawer.querySelector('[name=drawer-tab][value=tabs]').checked = true;
    showDrawer();
    return;
  }
  if (action === 'look') {
    closeIfOpen(whatsNewDialog);
    const current = activeGroup();
    const group = current && !current.team ? current : state.groups.find((item) => !item.team);
    if (group) {
      closeIfOpen(settingsDialog);
      openGroupDialog(group, null, { expandLook: true });
    } else {
      if (!settingsDialog.open) $('#open-settings').click();
      showTab('look');
      $('#custom-css-section').open = true;
      $('#custom-css-input').focus();
    }
    return;
  }
  if (action === 'teams') {
    closeIfOpen(whatsNewDialog);
    if (!settingsDialog.open) $('#open-settings').click();
    showTab('teams');
    return;
  }
  if (action === 'whatsnew') {
    closeIfOpen(settingsDialog);
    await openWhatsNewShowcase();
    return;
  }
  if (action === 'workspace') {
    closeIfOpen(whatsNewDialog);
    closeIfOpen(settingsDialog);
    workspaceApi?.openWorkspace?.();
    return;
  }
  if (action === 'byok') {
    closeIfOpen(whatsNewDialog);
    openByokSettings();
  }
}
for (const button of document.querySelectorAll('[data-pro-action]')) {
  button.addEventListener('click', () => runProAction(button.dataset.proAction));
}
const workspaces = () => (Array.isArray(state.settings.workspaces) ? state.settings.workspaces : []);
const spaceDay = () => new Date().toLocaleDateString('sv');
function manualSpaceToday() {
  try {
    const mark = JSON.parse(sessionStorage.getItem('spaceManual') || 'null');
    return mark?.day === spaceDay() ? mark : null;
  } catch { return null; }
}
function rememberManualSpace(id) {
  try { sessionStorage.setItem('spaceManual', JSON.stringify({ day: spaceDay(), id })); } catch {}
}
function renderSpaceSelect() {
  const select = $('#space-select');
  const list = workspaces();
  select.hidden = !list.length;
  if (!list.length) { select.replaceChildren(); return; }
  select.replaceChildren(new Option(t('spaceAll'), ''), ...list.map((ws) => new Option(ws.name, ws.id)));
  select.value = list.some((ws) => ws.id === state.settings.activeWorkspace) ? state.settings.activeWorkspace : '';
}
$('#space-select').addEventListener('change', async (e) => {
  rememberManualSpace(e.target.value);
  await commitSettings({ activeWorkspace: e.target.value });
  const visible = visibleNow();
  if (!visible.some((g) => g.id === state.activeGroup) && visible[0]) await switchActiveGroup(visible[0].id, render);
});
function applyScheduledSpace() {
  if (!unlocked || !workspaces().length || manualSpaceToday()) return;
  const hit = scheduledWorkspace(workspaces(), new Date());
  if (!hit || hit.id === state.settings.activeWorkspace) return;
  commitSettings({ activeWorkspace: hit.id }, redraw).then(() => {
    const visible = visibleNow();
    if (!visible.some((g) => g.id === state.activeGroup) && visible[0]) switchActiveGroup(visible[0].id, redraw);
  }).catch(() => {});
}
const backgroundChoices = (select) => {
  const choices = [];
  const nonPhotos = [...document.querySelectorAll('.swatch[data-bg]')]
    .map((sw) => [sw.dataset.bg, sw.getAttribute('data-i18n-title')])
    .filter(([v, k]) => v && k && !v.startsWith('photos/'));
  let photosAdded = false;
  const addPhotos = () => {
    if (photosAdded) return;
    photosAdded = true;
    for (const p of PHOTOS) choices.push([`photos/${p.id}.webp`, photoMessageKey(p.id)]);
  };
  for (const [v, k] of nonPhotos) {
    if (v.startsWith('live/')) addPhotos();
    choices.push([v, k]);
  }
  addPhotos();
  select.replaceChildren(new Option(t('groupLookInherit'), ''), ...choices.map(([v, k]) => new Option(t(k), v)));
};
async function proUnlocked(message) {
  setUnlocked(await isPaid());
  if (!unlocked) openUnlockFeature(message);
  return unlocked;
}
function showSpaces() {
  const list = workspaces();
  $('#space-list').replaceChildren(...list.map((ws) => {
    const li = document.createElement('li');
    const text = document.createElement('span');
    const name = Object.assign(document.createElement('span'), { className: 'space-name', textContent: ws.name });
    const meta = Object.assign(document.createElement('small'), {
      className: 'space-meta',
      textContent: [plural(ws.groups.length, 'nGroups'), ws.schedule && `${ws.schedule.start}–${ws.schedule.end}`].filter(Boolean).join(' · '),
    });
    text.append(name, meta);
    const edit = Object.assign(document.createElement('button'), { type: 'button', className: 'btn secondary', textContent: t('edit') });
    edit.addEventListener('click', () => openSpaceDialog(ws));
    const del = Object.assign(document.createElement('button'), { type: 'button', className: 'btn danger', textContent: t('spaceDelete') });
    del.addEventListener('click', () => deleteWorkspace(ws.id));
    li.append(text, edit, del);
    return li;
  }));
  $('#space-new').disabled = list.length >= MAX_WORKSPACES;
}
function deleteWorkspace(id) {
  const nextWorkspaces = workspaces().filter((ws) => ws.id !== id);
  const changes = { workspaces: nextWorkspaces };
  if (state.settings.activeWorkspace === id) changes.activeWorkspace = '';
  commitSettings(changes).then(() => {
    showSpaces();
    if (settingsDialog.open) $('#space-new').focus(); // the button pressed is gone
  });
}
const spaceDialog = $('#space-dialog');
let editingSpaceId = null;
function drawSpaceDays(selected = []) {
  const picked = new Set(selected);
  const weekday = new Intl.DateTimeFormat(uiLanguage(), { weekday: 'short' });
  $('#space-days').replaceChildren(...Array.from({ length: 7 }, (_, day) => {
    const label = document.createElement('label');
    label.className = 'day-check';
    const box = Object.assign(document.createElement('input'), { type: 'checkbox', value: String(day), checked: picked.has(day) });
    const text = Object.assign(document.createElement('span'), { textContent: weekday.format(new Date(2024, 0, 7 + day)) });
    label.append(box, text);
    return label;
  }));
}
async function openSpaceDialog(workspace = null) {
  setUnlocked(await isPaid());
  if (!unlocked && !workspace && workspaces().length >= 1) {
    openUnlockFeature(t('spaceNeedsUnlock'));
    return;
  }
  editingSpaceId = workspace?.id || null;
  $('#space-name').value = workspace?.name || '';
  const chosen = new Set(workspace?.groups || (activeGroup() && !activeGroup().team ? [activeGroup().id] : []));
  $('#space-groups').replaceChildren(...ownGroups(state.groups).map((group) => {
    const label = document.createElement('label');
    label.className = 'check choice-line';
    const box = Object.assign(document.createElement('input'), { type: 'checkbox', value: group.id, checked: chosen.has(group.id) });
    label.append(box, Object.assign(document.createElement('span'), { textContent: group.name }));
    return label;
  }));
  $('#space-theme').value = workspace?.theme || '';
  backgroundChoices($('#space-bg'));
  $('#space-bg').value = workspace?.background || '';
  $('#space-layout').value = workspace?.layout || '';
  $('#space-schedule').checked = Boolean(workspace?.schedule);
  $('#space-schedule-fields').hidden = !workspace?.schedule;
  $('#space-schedule-status').textContent = !unlocked && workspace?.schedule ? t('spaceScheduleNeedsUnlock') : '';
  $('#space-schedule-unlock').hidden = unlocked || !workspace?.schedule;
  drawSpaceDays(workspace?.schedule?.days || []);
  $('#space-from').value = workspace?.schedule?.start || '09:00';
  $('#space-to').value = workspace?.schedule?.end || '18:00';
  $('#space-delete').hidden = !workspace;
  spaceDialog.returnValue = '';
  spaceDialog.showModal();
}
$('#space-new').addEventListener('click', () => openSpaceDialog());
$('#space-schedule').addEventListener('change', (e) => {
  if (!unlocked) {
    e.target.checked = false;
    $('#space-schedule-fields').hidden = true;
    $('#space-schedule-status').textContent = t('spaceScheduleNeedsUnlock');
    $('#space-schedule-unlock').hidden = false;
    return;
  }
  $('#space-schedule-status').textContent = '';
  $('#space-schedule-unlock').hidden = true;
  $('#space-schedule-fields').hidden = !e.target.checked;
  if (e.target.checked && !$('#space-days input:checked')) {
    const today = [...document.querySelectorAll('#space-days input')][new Date().getDay()];
    if (today) today.checked = true;
  }
});
$('#space-schedule-unlock').addEventListener('click', () => {
  spaceDialog.close();
  openUnlockFeature(t('spaceScheduleNeedsUnlock'));
});
spaceDialog.addEventListener('close', () => {
  if (spaceDialog.returnValue !== 'save') return;
  const name = $('#space-name').value.trim();
  if (!name) return;
  const existing = workspaces().find((ws) => ws.id === editingSpaceId);
  const ws = { id: existing?.id || uid(), name, groups: [...document.querySelectorAll('#space-groups input:checked')].map((box) => box.value) };
  if ($('#space-theme').value) ws.theme = $('#space-theme').value;
  if ($('#space-bg').value) ws.background = $('#space-bg').value;
  if ($('#space-layout').value) ws.layout = $('#space-layout').value;
  if (unlocked && $('#space-schedule').checked) {
    const days = [...document.querySelectorAll('#space-days input:checked')].map((box) => Number(box.value)).sort((a, b) => a - b);
    if (days.length) ws.schedule = { days, start: $('#space-from').value || '09:00', end: $('#space-to').value || '18:00' };
  }
  const rest = workspaces().filter((item) => item.id !== ws.id);
  rest.splice(existing ? workspaces().indexOf(existing) : rest.length, 0, ws);
  commitSettings({ workspaces: rest }).then(showSpaces);
});
$('#space-delete').addEventListener('click', () => {
  if (!editingSpaceId) return;
  const id = editingSpaceId;
  spaceDialog.close();
  deleteWorkspace(id);
});

const cleanupDialog = $('#cleanup-dialog');
const cleanupTab = () => document.querySelector('[name=cleanup-tab]:checked').value;
const cleanupEntries = () => ownGroups(state.groups).flatMap((group) => dialsOf(group).map((dial) => ({ dial, groupId: group.id, groupName: group.name, folderPath: folderPathOf(group, dial.id) || '' })));
let cleanupAbort = null;
let cleanupBroken = [];
let cleanupChecked = 0;
let cleanupCancelled = false;
function cleanupRow(entry, note = '', title = '') {
  const label = document.createElement('label');
  label.className = 'check cleanup-choice';
  const box = Object.assign(document.createElement('input'), { type: 'checkbox', checked: true, disabled: !unlocked });
  box.dataset.id = entry.dial.id;
  const text = document.createElement('span');
  text.append(Object.assign(document.createElement('b'), { textContent: title || entry.dial.title || hostOf(entry.dial.url) || entry.dial.url }));
  text.append(Object.assign(document.createElement('small'), { textContent: [entry.groupName, entry.folderPath, note].filter(Boolean).join(' · ') }));
  label.append(box, text);
  return label;
}
const cleanupListRoot = () => ({ duplicates: '#cleanup-duplicates', titles: '#cleanup-titles', links: '#cleanup-links-list' })[cleanupTab()];
const cleanupBoxes = () => [...document.querySelectorAll(`${cleanupListRoot()} input[type=checkbox]`)];
const cleanupCount = (n) => new Intl.NumberFormat(uiLanguage()).format(n);
function updateCleanupTabCounts() {
  const counts = {
    duplicates: findDuplicates(state).reduce((n, entry) => n + entry.duplicates.length, 0),
    titles: findMessyTitles(state, uiLanguage()).length,
    links: cleanupBroken.length,
  };
  const keys = { duplicates: 'cleanupTabDuplicates', titles: 'cleanupTabTitles', links: 'cleanupTabLinks' };
  for (const [name, key] of Object.entries(keys)) {
    const label = document.querySelector(`[name=cleanup-tab][value=${name}]`)?.nextElementSibling;
    if (label) label.textContent = counts[name] ? `${t(key)} (${cleanupCount(counts[name])})` : t(key);
  }
}
function updateCleanupSelection() {
  const boxes = cleanupBoxes();
  const checked = boxes.filter((box) => box.checked).length;
  const total = boxes.length;
  const bar = $('#cleanup-review-bar');
  bar.hidden = total === 0;
  const toggle = $('#cleanup-toggle-all');
  toggle.disabled = !unlocked || total === 0;
  toggle.checked = total > 0 && checked === total;
  toggle.indeterminate = checked > 0 && checked < total;
  $('#cleanup-selected-count').textContent = t('sortSelectAll', checked, total);
  const apply = $('#cleanup-apply');
  apply.disabled = !apply.hidden && unlocked && total > 0 && checked === 0;
}
function updateCleanupCancel() {
  $('#cleanup-cancel').textContent = t($('#cleanup-apply').hidden ? 'close' : 'cancel');
}
function drawCleanupDuplicates() {
  const found = findDuplicates(state);
  const rows = [];
  for (const entry of found) {
    const card = document.createElement('div');
    card.className = 'cleanup-entry';
    const head = document.createElement('p');
    head.append(Object.assign(document.createElement('b'), { textContent: entry.keep.dial.title || hostOf(entry.keep.dial.url) || entry.keep.dial.url }), ` ${t('cleanupKeepIn', entry.keep.groupName)}`);
    card.append(head, ...entry.duplicates.map((copy) => cleanupRow(copy, copy.dial.url)));
    rows.push(card);
  }
  $('#cleanup-duplicates').replaceChildren(...(rows.length ? rows : [Object.assign(document.createElement('p'), { className: 'none', textContent: t('cleanupNoDuplicates') })]));
  const apply = $('#cleanup-apply');
  apply.hidden = !found.length;
  apply.textContent = t(unlocked ? 'cleanupRemoveDupes' : 'unlockFor');
}
function drawCleanupTitles() {
  const found = findMessyTitles(state, uiLanguage());
  const rows = found.map((entry) => cleanupRow(entry, entry.before, entry.after));
  $('#cleanup-titles').replaceChildren(...(rows.length ? rows : [Object.assign(document.createElement('p'), { className: 'none', textContent: t('cleanupNoMessyTitles') })]));
  const apply = $('#cleanup-apply');
  apply.hidden = !found.length;
  apply.textContent = t(unlocked ? 'cleanupApplyTitles' : 'unlockFor');
}
function drawCleanupLinks() {
  $('#cleanup-links-list').replaceChildren(...cleanupBroken.map((entry) => cleanupRow(entry, `${entry.status || entry.reason}`)));
  const apply = $('#cleanup-apply');
  apply.hidden = !cleanupBroken.length;
  apply.textContent = t(unlocked ? 'cleanupRemoveBroken' : 'unlockFor');
  if (!cleanupBroken.length && cleanupChecked && !cleanupAbort) $('#cleanup-links-status').textContent = cleanupCancelled ? t('thumbsCancelled') : t('cleanupNoBroken', plural(cleanupChecked, 'nDials'));
}
function drawCleanup() {
  const tab = cleanupTab();
  for (const name of ['duplicates', 'titles', 'links']) $(`#cleanup-${name}`).hidden = name !== tab;
  $('#cleanup-status').textContent = '';
  updateCleanupTabCounts();
  if (tab === 'duplicates') drawCleanupDuplicates();
  else if (tab === 'titles') drawCleanupTitles();
  else drawCleanupLinks();
  updateCleanupSelection();
  updateCleanupCancel();
}
$('#cleanup-toggle-all').addEventListener('change', (e) => {
  for (const box of cleanupBoxes()) box.checked = e.target.checked;
  updateCleanupSelection();
});
cleanupDialog.addEventListener('change', (e) => {
  if (e.target.matches('.cleanup-choice input')) updateCleanupSelection();
});
$('#open-cleanup').addEventListener('click', () => {
  cleanupBroken = [];
  cleanupChecked = 0;
  cleanupCancelled = false;
  $('#cleanup-links-list').replaceChildren();
  $('#cleanup-links-status').textContent = '';
  $('#cleanup-links-progress').hidden = true;
  cleanupDialog.showModal();
  drawCleanup();
});
$('#cleanup-tabs').addEventListener('change', drawCleanup);
async function finishCleanupRemoval(ids) {
  if (!ids.length) return;
  const removing = new Set(ids);
  const res = await removeNodesAtomic(ids);
  cleanupBroken = cleanupBroken.filter((entry) => !removing.has(entry.dial.id));
  refreshProDiscovery();
  updateCleanupTabCounts();
  cleanupDialog.close();
  offerUndo(t('cleanupRemoved', plural(ids.length, 'nDials')), { undoId: res?.undoId });
}
async function applyCleanup() {
  const tab = cleanupTab();
  if (!unlocked) {
    cleanupDialog.close();
    openUnlockFeature(t('proFeatureNeedsUnlock'));
    return;
  }
  if (tab === 'duplicates') {
    await finishCleanupRemoval([...document.querySelectorAll('#cleanup-duplicates input:checked')].map((box) => box.dataset.id));
  } else if (tab === 'titles') {
    const found = findMessyTitles(state, uiLanguage());
    const chosen = new Set([...document.querySelectorAll('#cleanup-titles input:checked')].map((box) => box.dataset.id));
    const edits = found.filter((entry) => chosen.has(entry.dial.id)).map((entry) => ({ dialId: entry.dial.id, title: entry.after }));
    const plan = planTitleRenames(state, edits);
    if (!plan.changedCount) return;
    const res = await commitOps(plan.ops, { op: 'renameTitles' });
    refreshProDiscovery();
    updateCleanupTabCounts();
    cleanupDialog.close();
    offerUndo(t('cleanupUpdatedTitles', plural(plan.changedCount, 'nDials')), { undoId: res?.undoId });
  } else {
    await finishCleanupRemoval([...document.querySelectorAll('#cleanup-links-list input:checked')].map((box) => box.dataset.id));
  }
}
$('#cleanup-apply').addEventListener('click', applyCleanup);
async function startCleanupLinks(granted) {
  if (!(await granted.catch(() => false))) { $('#cleanup-links-status').textContent = t('thumbsNoPermission'); return; }
  const items = cleanupEntries();
  const controller = new AbortController();
  cleanupAbort = controller;
  cleanupCancelled = false;
  cleanupBroken = [];
  cleanupChecked = 0;
  const go = $('#cleanup-links-go');
  const stop = $('#cleanup-links-stop');
  const bar = $('#cleanup-links-progress');
  go.disabled = true;
  stop.hidden = false;
  bar.hidden = false;
  bar.max = Math.max(1, items.length);
  bar.value = 0;
  $('#cleanup-links-status').textContent = t('cleanupChecking', 0, items.length);
  try {
    holdHosts();
    const result = await checkLinks(items, {
      signal: controller.signal,
      probe: async (url) => chrome.runtime.sendMessage({ checkLink: url }),
      onProgress: ({ done, total }) => {
        bar.max = Math.max(1, total);
        bar.value = done;
        bar.setAttribute('aria-valuenow', String(done));
        $('#cleanup-links-status').textContent = t('cleanupChecking', done, total);
      },
    });
    cleanupBroken = result.broken;
    cleanupChecked = result.checked;
    cleanupCancelled = result.cancelled;
    $('#cleanup-links-status').textContent = result.cancelled ? t('thumbsCancelled') : result.broken.length ? '' : t('cleanupNoBroken', plural(result.checked, 'nDials'));
    drawCleanup();
  } catch (err) {
    $('#cleanup-links-status').textContent = err.message;
  } finally {
    cleanupAbort = null;
    go.disabled = false;
    stop.hidden = true;
    await chrome.permissions.remove({ origins: HOSTS }).catch(() => {});
    await releaseHosts();
    mendAccess();
  }
}
$('#cleanup-links-go').addEventListener('click', () => {
  if (cleanupAbort) return;
  const granted = chrome.permissions.request({ origins: HOSTS }); // first: within the click, before any await
  startCleanupLinks(granted);
});
$('#cleanup-links-stop').addEventListener('click', () => cleanupAbort?.abort());
cleanupDialog.addEventListener('close', () => cleanupAbort?.abort());
function activeGroupSortable() {
  return groupCanSort(activeGroup());
}
const updateImportSortCta = (added) => { $('#import-sort-cta').hidden = !added || !activeGroupSortable(); };
$('#import-sort-cta').addEventListener('click', () => {
  $('#import-sort-cta').hidden = true;
  settingsDialog.close();
  $('#sort-group').click();
});

function renderSavedSessions() {
  const list = $('#session-list');
  const sessions = Array.isArray(state.settings.savedSessions) ? state.settings.savedSessions : [];
  if (!sessions.length) {
    list.replaceChildren(Object.assign(document.createElement('li'), { className: 'none', textContent: t('sessionEmpty') }));
    return;
  }
  const numbers = new Intl.NumberFormat(uiLanguage());
  list.replaceChildren(...sessions.map((session) => {
    const li = document.createElement('li');
    li.className = 'saved-session';
    const text = document.createElement('span');
    text.append(Object.assign(document.createElement('b'), { textContent: session.name }), Object.assign(document.createElement('small'), { className: 'session-count', textContent: numbers.format(session.tabs.length) }));
    const open = Object.assign(document.createElement('button'), { type: 'button', className: 'btn secondary', textContent: t('sessionOpen') });
    open.addEventListener('click', () => {
      if (session.tabs.length > 15 && !confirm(t('confirmOpenAll', plural(session.tabs.length, 'nDials')))) return;
      for (const tab of session.tabs) chrome.tabs.create({ url: tab.url, active: false });
      drawer.close();
    });
    const del = Object.assign(document.createElement('button'), { type: 'button', className: 'icon-btn', title: t('delete') });
    del.setAttribute('aria-label', `${t('delete')}: ${session.name}`);
    del.append(icon('i-trash'));
    del.addEventListener('click', () => {
      commitSettings({ savedSessions: removeSavedSession(state.settings.savedSessions, session.id) }).then(renderSavedSessions);
    });
    li.append(text, open, del);
    return li;
  }));
}
$('#session-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!(await proUnlocked(t('sessionNeedsUnlock')))) { drawer.close(); return; }
  let tabs = [];
  try { tabs = await chrome.tabs.query({ currentWindow: true }); } catch (err) { showError(err.message); return; }
  const typed = $('#session-name').value.trim();
  const name = (typed || new Date().toLocaleString(uiLanguage(), { dateStyle: 'medium', timeStyle: 'short' })).slice(0, 60);
  const session = captureSession(tabs, { id: uid(), name });
  if (!session) { showError(t('tabsSessionEmpty'), true); return; }
  $('#session-name').value = '';
  await commitSettings({ savedSessions: addSession(state.settings.savedSessions, session) }, redraw);
  renderSavedSessions();
});

let previewGroupLook = null; // a free user's unsaved per-group look, drawn live while the dialog is open
let previewCustomCss = null; // a free user's unsaved custom CSS, drawn live in Settings
let groupLookTouched = {};
function setupGroupLook(group) {
  const personal = Boolean(group && !group.team);
  $('#group-look-section').hidden = !personal;
  $('#group-look-status').textContent = '';
  $('#group-look-unlock').hidden = unlocked;
  groupLookTouched = {};
  if (!personal) return;
  backgroundChoices($('#group-look-bg'));
  const current = state.settings.groupLooks?.[group.id] || {};
  $('#group-look-theme').value = Object.hasOwn(current, 'theme') ? current.theme : '';
  $('#group-look-bg').value = current.background || '';
}
function groupLookGate() {
  if (unlocked) return false;
  if (editingGroupId) {
    previewGroupLook = { groupId: editingGroupId, theme: $('#group-look-theme').value, background: $('#group-look-bg').value };
    render(); // a preview only: nothing is saved while the unlock is missing
  }
  $('#group-look-status').textContent = t('previewOnlyHint');
  $('#group-look-unlock').hidden = false;
  return true;
}
for (const [id, key] of [['#group-look-theme', 'theme'], ['#group-look-bg', 'background']]) {
  $(id).addEventListener('change', () => { groupLookTouched[key] = true; groupLookGate(); });
}
$('#group-look-clear').addEventListener('click', () => {
  $('#group-look-theme').value = '';
  $('#group-look-bg').value = '';
  groupLookTouched = { theme: true, background: true };
  groupLookGate();
});
$('#group-look-unlock').addEventListener('click', () => { groupDialog.close(); openUnlockFeature(t('proFeatureNeedsUnlock')); });
function saveGroupLook(group) {
  if (!group || group.team || $('#group-look-section').hidden) return null;
  if (!unlocked) {
    if (Object.keys(groupLookTouched).length) {
      render(); // the dialog closing already dropped the live preview
      openUnlockFeature(t('previewOnlyHint'));
    }
    return null;
  }
  const entry = {};
  if ($('#group-look-theme').value) entry.theme = $('#group-look-theme').value;
  if ($('#group-look-bg').value) entry.background = $('#group-look-bg').value;
  const nextLooks = { ...(state.settings.groupLooks || {}) };
  if (Object.keys(entry).length) nextLooks[group.id] = entry;
  else delete nextLooks[group.id];
  return commitSettings({ groupLooks: nextLooks });
}

function applyCustomCss() {
  $('#custom-css').textContent = unlocked ? sanitizeCustomCss(state.settings.customCss || '') : (previewCustomCss ?? '');
}
function gateCustomCss() {
  if (unlocked) return false;
  $('#custom-css-unlock').hidden = false;
  return true;
}
let customCssSaveTimer = null;
let pendingCustomCss = null;
function flushCustomCssSave() {
  if (!customCssSaveTimer) return;
  clearTimeout(customCssSaveTimer);
  customCssSaveTimer = null;
  const value = pendingCustomCss;
  pendingCustomCss = null;
  if (value !== null) commitSettings({ customCss: value }, redraw);
}
function cancelCustomCssSave() {
  clearTimeout(customCssSaveTimer);
  customCssSaveTimer = null;
}
$('#custom-css-input').addEventListener('input', (e) => {
  if (!unlocked) {
    previewCustomCss = sanitizeCustomCss(e.target.value);
    applyCustomCss(); // live, local and unsaved: state.settings.customCss stays untouched
    $('#custom-css-status').textContent = previewCustomCss ? t('previewOnlyHint') : '';
    $('#custom-css-unlock').hidden = false;
    return;
  }
  const clean = sanitizeCustomCss(e.target.value);
  $('#custom-css').textContent = clean;
  pendingCustomCss = clean || '';
  cancelCustomCssSave();
  customCssSaveTimer = setTimeout(() => {
    customCssSaveTimer = null;
    const value = pendingCustomCss;
    pendingCustomCss = null;
    if (value !== null) commitSettings({ customCss: value }, redraw);
  }, 400);
});
$('#custom-css-input').addEventListener('change', flushCustomCssSave);
$('#custom-css-input').addEventListener('blur', flushCustomCssSave);
$('#custom-css-input').addEventListener('focus', gateCustomCss);
$('#custom-css-clear').addEventListener('click', () => {
  if (!unlocked) {
    $('#custom-css-input').value = '';
    previewCustomCss = null;
    applyCustomCss();
    $('#custom-css-status').textContent = '';
    return;
  }
  $('#custom-css-input').value = '';
  pendingCustomCss = null;
  cancelCustomCssSave();
  commitSettings({ customCss: '' });
});
function clearCustomCssPreview() {
  if (unlocked || previewCustomCss === null) return;
  previewCustomCss = null;
  $('#custom-css-input').value = state.settings.customCss || '';
  $('#custom-css-status').textContent = '';
  applyCustomCss();
}
settingsDialog.addEventListener('close', () => { flushCustomCssSave(); clearCustomCssPreview(); });
$('#custom-css-unlock').addEventListener('click', () => openUnlockFeature(t('proFeatureNeedsUnlock')));

// ---------- batch thumbnail capture ----------
// The optional host permission is requested synchronously in the click that starts a capture (MV3's user-gesture
// rule), never at install or update; thumbs.js gives it back when the batch ends. Pages are opened only in the small
// temporary window there, and nothing about them leaves the browser.
const thumbsStatus = (text) => { $('#thumbs-status').textContent = text; };
let thumbsAbort = null;
let thumbsBusy = false;
async function startThumbs(group, granted) {
  if (thumbsAbort) return;
  if (!(await granted.catch(() => false))) {
    thumbsStatus(t('thumbsNoPermission'));
    return;
  }
  const dials = group ? dialsOf(group) : ownGroups(state.groups).flatMap(dialsOf);
  if (!missingThumbs(dials).length) {
    await chrome.permissions.remove({ origins: HOSTS }).catch(() => {}); // nothing captured, so nothing may stay granted
    mendAccess();
    thumbsStatus(t('thumbsNone'));
    return;
  }
  const controller = new AbortController();
  thumbsAbort = controller;
  const button = $('#thumbs-capture');
  button.disabled = true;
  $('#thumbs-cancel').hidden = false;
  const bar = $('#thumbs-progress');
  bar.hidden = false;
  bar.value = 0;
  bar.max = missingThumbs(dials).length;
  thumbsStatus(t('thumbsProgress', 0, bar.max));
  chrome.permissions.getAll?.().then((p) => console.info('[Tabdial thumbs] permissions', p?.origins)).catch(() => {});
  let firstError = null;
  let saveChain = Promise.resolve();
  try {
    holdHosts();
    const result = await captureBatch(dials, {
      signal: controller.signal,
      onShot: (dial, image) => {
        const live = findDial(dial.id);
        const owner = live && groupOf(live.id);
        if (!live || !owner || owner.team || locked(owner)) return;
        saveChain = saveChain.then(() => batchPatchDialMedia([{ id: dial.id, thumb: { dataUrl: image, source: 'capture', fit: '' } }], { forbidOverwriteCustom: true })
          .then(() => { refreshState(); redraw(); shareLook(); }, () => {}));
      },
      onProgress: ({ done, total, error }) => {
        if (error && !firstError) firstError = error;
        bar.max = total;
        bar.value = done;
        bar.setAttribute('aria-valuenow', String(done));
        thumbsStatus(t('thumbsProgress', done, total));
      },
    });
    await saveChain;
    const done = t('thumbsDone', plural(result.captured, 'nThumbnails'));
    const base = result.cancelled ? `${t('thumbsCancelled')} ${done}` : result.failed ? `${done} ${t('thumbsFailedCount')}` : done;
    thumbsStatus(result.failed && firstError ? `${base} (${firstError})` : base);
    if (result.captured) queueMomentRating();
  } catch (err) {
    thumbsStatus(t('thumbsFailed', err.message));
  } finally {
    await releaseHosts();
    mendAccess(); // captureBatch gave HOSTS back inside itself; that may have taken WebDAV's origin
    thumbsAbort = null;
    button.disabled = false;
    $('#thumbs-cancel').hidden = true;
    bar.hidden = true;
  }
}
$('#thumbs-cancel').addEventListener('click', () => thumbsAbort?.abort());
function beginThumbs(group, openData = false) {
  if (thumbsBusy || sharpAbort) return; // one job holds the host access at a time
  thumbsBusy = true;
  const granted = chrome.permissions.request({ origins: HOSTS }); // first: within the click, before any await
  if (openData) {
    $('#open-settings').click();
    showTab('data');
  }
  startThumbs(group, granted).finally(() => { thumbsBusy = false; });
}
$('#thumbs-capture').addEventListener('click', () => beginThumbs(null));
$('#menu-thumbs').addEventListener('click', () => {
  const group = state.groups.find((g) => g.id === menuGroupId);
  groupMenu.hidePopover();
  if (!group || group.team || locked(group)) return;
  beginThumbs(group, true);
});

// ---------- sharper icons ----------
// "Get sharper icons" (hires.js): the browser's favicon cache hands out 32-pixel icons, small on an 84–105 px
// plate; a site's own page usually names a bigger one, so each dial's site is asked once and the answer is kept
// with the dial. It reuses the host access of batch capture (HOSTS), asked for in the click before any await and
// given back at the end — one browser prompt covers both jobs. The page is only read as text for its <link>
// addresses, every request goes without cookies or a referrer, and nothing goes through nexuscortex.dev. The asks
// run in the service worker (the `siteIcon` message, background.js), never here: a fetch this page made would let
// Chromium preload whatever the response's `Link` header named, with the site's cookies, while a service worker's
// preloads nothing. The worker can't draw an SVG, so one it returns is rasterized here (rasterIcon).

// local storage `hostsHeld`: when the job holding the host access last said it is alive. A page closed in the
// middle can't give the access back, so a new tab that finds the mark stale does it (the startup check below).
// `heldAt` is kept current from storage (the initial read + chrome.storage.onChanged). Two jobs started by hand in
// two tabs at once can take the access from each other; the second then fails and says so.
let heldAt = 0;
let heldTimer = null;
const hostsFresh = () => Date.now() - heldAt < 180_000; // a hidden tab's timers run once a minute, so 3 minutes
function holdHosts() {
  const mark = () => chrome.storage.local.set({ hostsHeld: Date.now() });
  mark();
  heldTimer = setInterval(mark, 10_000);
}
async function releaseHosts() {
  clearInterval(heldTimer);
  heldTimer = null;
  await chrome.storage.local.remove('hostsHeld');
}
// `heldAt` itself stays current through the storage onChanged listener further down.

// localStorage `sharpTried`, a JSON object of addresses a run already asked and got nothing from, so the one-time
// tip doesn't count them again.
const sharpTriedRead = () => { try { return JSON.parse(localStorage.getItem('sharpTried')) || {}; } catch { return {}; } };
const sharpTriedWrite = (tried) => { try { localStorage.setItem('sharpTried', JSON.stringify(tried)); } catch {} };

// The dials still worth asking: an http(s) address and no sharp picture yet — no `icon` at all, or one whose
// smaller side is under 96 pixels. A dial waiting for a named icon (`ico` without `icon`) is left alone:
// it is coming from another browser.
async function sharpTargets(dials) {
  const out = [];
  for (const dial of dials) {
    const iconUrl = dialSiteIconUrl(dial);
    if (!/^https?:/i.test(dial.url || '') || packEntry(dial.url) || (!iconUrl && !dial.siteIcon?.cid && dial.ico)) continue;
    if (!iconUrl && !dial.siteIcon?.cid) { out.push(dial); continue; }
    if (!iconUrl) continue;
    try {
      const img = new Image();
      img.src = iconUrl;
      await img.decode();
      if (Math.min(img.naturalWidth, img.naturalHeight) < 96) out.push(dial);
    } catch {} // a picture that won't decode is left as it is
  }
  return out;
}

let sharpAbort = null;
let sharpOn = false; // the user has used it once (local storage `sharpIcons`): a dial's save can then ask on its own
// `dials` are the candidates; `granted` is the promise of chrome.permissions.request, made by the caller inside the
// click, before any await; `say` gets the status text. Silent callers pass () => {}.
async function startSharp(dials, granted, say) {
  if (sharpAbort || thumbsAbort || thumbsBusy) return; // one job holds the host access at a time
  if (!(await granted.catch(() => false))) return say(t('sharpIconsNoPermission'));
  sharpOn = true;
  chrome.storage.local.set({ sharpIcons: true });
  const targets = await sharpTargets(dials);
  if (!targets.length) {
    await chrome.permissions.remove({ origins: HOSTS }).catch(() => {}); // nothing to fetch, so nothing may stay granted
    mendAccess();
    say(t('sharpIconsNone'));
    return;
  }
  const controller = new AbortController();
  sharpAbort = controller;
  holdHosts();
  const button = $('#sharp-icons');
  button.disabled = true;
  $('#sharp-cancel').hidden = false;
  const bar = $('#sharp-progress');
  bar.hidden = false;
  bar.value = 0;
  bar.max = targets.length;
  bar.setAttribute('aria-valuenow', '0');
  say(t('sharpIconsProgress', 0, targets.length));
  const tried = sharpTriedRead();
  const pendingPersonal = new Map();
  const pendingTeam = new Map();
  let saveTimer = null, savedAt = 0;
  const flushIcons = async () => {
    const personalBatch = [...pendingPersonal.values()];
    pendingPersonal.clear();
    const teamBatches = [...pendingTeam.entries()];
    pendingTeam.clear();
    if (personalBatch.length) {
      await batchPatchDialMedia(personalBatch, { forbidOverwriteCustom: true }).then(() => { refreshState(); redraw(); shareLook(); }, () => {});
    }
    for (const [teamId, iconMap] of teamBatches) {
      await patchTeamGroups(teamId, (groups) => {
        const walk = (list) => {
          for (const it of list || []) {
            if (it.dials) walk(it.dials);
            else if (iconMap.has(it.id)) { it.icon = iconMap.get(it.id); delete it.ico; }
          }
        };
        for (const g of groups) walk(g.dials);
      }).then(redraw, redraw);
    }
  };
  // Icons can arrive in a burst; at most one save a second while they do, then one awaited at the end.
  const askSave = () => {
    if (saveTimer) return;
    saveTimer = setTimeout(() => { saveTimer = null; savedAt = Date.now(); flushIcons(); }, Math.max(0, 1000 - (Date.now() - savedAt)));
  };
  try {
    const result = await sharpen(targets, {
      signal: controller.signal,
      icon: async (url) => rasterIcon((await chrome.runtime.sendMessage({ siteIcon: url }))?.icon || ''),
      onIcon: (dial, icon) => {
        const live = findDial(dial.id); // the state may have been reloaded under the run
        const owner = live && groupOf(live.id);
        if (!live || !owner || live.url !== dial.url || locked(owner)) return;
        if (owner.team) {
          if (!pendingTeam.has(owner.team)) pendingTeam.set(owner.team, new Map());
          pendingTeam.get(owner.team).set(live.id, icon);
        } else {
          pendingPersonal.set(live.id, { id: live.id, siteIcon: { dataUrl: icon, urlKey: live.url } });
        }
        askSave();
      },
      onProgress: ({ done, total, dial, icon }) => {
        bar.max = total;
        bar.value = done;
        bar.setAttribute('aria-valuenow', String(done));
        say(t('sharpIconsProgress', done, total));
        if (icon) delete tried[dial.url]; else tried[dial.url] = 1;
        sharpTriedWrite(tried);
      },
    });
    say(t('sharpIconsDone', result.got, result.total)); // after a cancel too: the numbers say what happened
  } catch (err) {
    say(err.message);
  } finally {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    if (pendingPersonal.size || pendingTeam.size) await flushIcons();
    sharpAbort = null;
    button.disabled = false;
    $('#sharp-cancel').hidden = true;
    bar.hidden = true;
    await releaseHosts();
    await chrome.permissions.remove({ origins: HOSTS }).catch(() => {});
    mendAccess();
  }
}
// Every dial the user can change is a candidate; the access is asked for first, inside the click.
$('#sharp-icons').addEventListener('click', () => {
  const granted = chrome.permissions.request({ origins: HOSTS });
  startSharp(state.groups.filter((g) => !locked(g)).flatMap(dialsOf), granted, (text) => { $('#sharp-status').textContent = text; });
});
$('#sharp-cancel').addEventListener('click', () => sharpAbort?.abort());

// Once, on a page in icon style whose shown group still has small icons to gain, a tip offers the same run.
// Closing it any way, or running it once (local storage `sharpIcons`), ends it for good, and so does its third showing
// (never answered, it would keep the rating prompt away for good). A page nobody sees neither shows nor counts it.
async function showSharpTip({ minWorth = 4, dials = null, browserOnly = false } = {}) {
  const { sharpTipDone, sharpIcons, sharpTipShownCount } = await chrome.storage.local.get(['sharpTipDone', 'sharpIcons', 'sharpTipShownCount']);
  if (sharpTipDone || sharpIcons) return false;
  if (browserOnly && !browserIcons) return false;
  if (document.body.dataset.dialStyle !== 'icon' || document.body.classList.contains('zen')) return false;
  if ($('#keep-tip')?.matches(':popover-open') || firstDay.isVisible() || document.querySelector('.tip:popover-open') || document.querySelector('dialog[open]')) return false;
  if (sharpAbort || thumbsAbort || thumbsBusy) return false;
  const group = activeGroup();
  if (!group || locked(group)) return false;
  const tried = sharpTriedRead();
  const pool = dials || dialsOf(group);
  const worth = pool.filter((d) => /^https?:/i.test(d.url || '') && !packEntry(d.url) && siteIcons.iconRes[d.url] !== 128 && !tried[d.url]);
  if (worth.length < minWorth || document.visibilityState !== 'visible') return false;
  if (shouldRetireSharpTip(sharpTipShownCount)) {
    await chrome.storage.local.set({ sharpTipDone: true });
    return false;
  }
  $('#sharp-tip').showPopover();
  await chrome.storage.local.set({ sharpTipShownCount: (sharpTipShownCount || 0) + 1 });
  return true;
}

$('#sharp-tip-go').addEventListener('click', async () => {
  const granted = chrome.permissions.request({ origins: HOSTS }); // first: within the click
  chrome.storage.local.set({ sharpTipDone: true });
  $('#sharp-tip-go').hidden = true;
  await startSharp(state.groups.filter((g) => !locked(g)).flatMap(dialsOf), granted, (text) => { $('#sharp-tip-text').textContent = text; });
  setTimeout(() => { if ($('#sharp-tip').matches(':popover-open')) $('#sharp-tip').hidePopover(); }, 4000); // a run goes on if the tip is closed
});
$('#sharp-tip').addEventListener('toggle', (e) => { if (e.newState === 'closed') chrome.storage.local.set({ sharpTipDone: true }); });

// Once the user has run it, saving a new dial or a changed address in Chrome or Edge asks for the access again,
// inside the click or Enter that saves (in Firefox the prompt would show every time, so it doesn't). The dialog's
// close handler picks the request up; a dialog closed without saving gives back whatever it got.
let pendingSharp = null;
dialForm.addEventListener('submit', (e) => {
  if (e.submitter?.value !== 'save' || !sharpOn || !browserIcons || sharpAbort || thumbsAbort || thumbsBusy || hostsFresh()) return;
  const url = normalizeUrl(dialForm.url.value);
  if (!url || packEntry(url)) return;
  if (editingId && url === findDial(editingId)?.url) return; // the same address keeps its icon
  pendingSharp = chrome.permissions.request({ origins: HOSTS });
});

$('#export').addEventListener('click', async () => {
  const stacksRecord = await loadStacks();
  const blob = new Blob([await exportFullState(state, await historyOn(), stacksRecord.stacks, { getBlobDataUrl })], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `tabdial-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
});

// An import can name a dial's icon by a link: Infinity's backup does, its icons being on Infinity's servers. Each is
// fetched once, here, and kept in the dial, small; shown from the link, it would ask that server on every new tab.
// One that doesn't come within a few seconds is left out, and the dial shows its site's own icon, as any other does.
async function fetchIcons(groups) {
  await Promise.all(groups.flatMap(dialsOf).filter((d) => /^https:/i.test(d.icon || '')).map(async (d) => {
    try {
      const picture = await createImageBitmap(await (await fetch(d.icon, { signal: AbortSignal.timeout(6000) })).blob());
      const canvas = new OffscreenCanvas(64, 64);
      canvas.getContext('2d').drawImage(picture, 0, 0, 64, 64);
      d.icon = await dataUrl(await canvas.convertToBlob());
    } catch {
      delete d.icon;
    }
  }));
}

let importing = false;
const setImportBusy = (busy) => {
  $('#import-file').disabled = busy;
  $('#import-paste').disabled = busy;
};
async function importText(text) {
  if (importing) return;
  importing = true;
  setImportBusy(true);
  const status = $('#import-status');
  try {
    const groups = parseImport(text);
    await fetchIcons(groups);
    await shrinkImportedImages(groups, shrinkDataImage, MAX_DATA);
    const only = state.groups.length === 1 ? state.groups[0] : null;
    const emptyHome = only && ownGroups(state.groups).length === 1 && !locked(only) && !dialsOf(only).length ? only : null;
    const { ops, count: added, thumbnails, groupIds } = importGroupsToOps(groups, { dropEmptyHomeId: emptyHome?.id || '', targetWorkspace: true });
    const notes = infinityNotes(text).map(clean).filter((html) => !noteBlank(html) && !state.notes.some((n) => n.html === html));
    for (const html of notes) {
      const n = newNote(html);
      const op = { kind: 'note', id: n.id, inlineHtml: html.length > 4096 ? '' : html, at: n.at, deleted: false };
      if (html.length > 4096) op.bodyBlob = new Blob([html], { type: 'text/html;charset=utf-8' });
      ops.push(op);
    }
    const existingTodoTexts = new Set(state.todos.map((x) => x.text));
    const todos = infinityTodos(text).filter((x) => !existingTodoTexts.has(x.text));
    let nextPos = posBefore(state.todos);
    for (const { text: words, done } of todos) {
      const item = newTodo(words, nextPos);
      nextPos = item.pos - 1;
      ops.push({ kind: 'todo', id: item.id, text: item.text, done: Boolean(done), due: item.due || '', repeat: item.repeat || '', pos: item.pos, at: item.at, deleted: false });
    }
    const nt = notesAndTodosToOps(text); // a Tabdial export's own
    ops.push(...nt.ops);
    try {
      const parsed = JSON.parse(text);
      if (parsed?.app === 'tabdial') {
        if (parsed.settings && typeof parsed.settings === 'object' && !Array.isArray(parsed.settings)) {
          const setKeys = new Set(['wideDials', 'widgets', 'pinnedNotes']);
          for (const [k, v] of Object.entries(parsed.settings)) {
            if (v === undefined) continue;
            if (setKeys.has(k) && Array.isArray(v)) {
              for (const x of v) {
                const itemId = x && typeof x === 'object' ? String(x.id) : String(x);
                const val = x && typeof x === 'object' ? x : true;
                ops.push({ kind: 'setting_item', setKey: k, itemId, value: val, deleted: false });
              }
            } else if (k === 'background' && typeof v === 'string' && v.startsWith('data:')) {
              ops.push({ kind: 'setting', id: k, value: { dataUrl: v } });
            } else {
              ops.push({ kind: 'setting', id: k, value: v });
            }
          }
        }
        if (Array.isArray(parsed.stacks)) await saveStacks((existing) => upsertStacks(existing, parsed.stacks));
      }
    } catch {}
    await commitOps(ops, { op: 'import', draw: redraw });
    if (groupIds.length) await switchActiveGroup(groupIds[0], redraw);
    status.textContent = added && thumbnails ? t('importedAndRestored', plural(added, 'nDials'), plural(thumbnails, 'nThumbnails'))
      : added ? t('imported', plural(added, 'nDials'))
      : thumbnails ? t('restoredThumbnails', plural(thumbnails, 'nThumbnails'))
      : t('nothingToImport');
    if (notes.length + nt.notesAdded) status.textContent += `\n${t('importedNotes', plural(notes.length + nt.notesAdded, 'nNotes'))}`;
    if (todos.length + nt.todosAdded) status.textContent += `\n${t('importedTodos', plural(todos.length + nt.todosAdded, 'nTodos'))}`;
    const permission = await permissionNote(text);
    if (permission) status.textContent += `\n${permission}`;
    updateImportSortCta(added);
    showSharpTip(); // sites that just arrived in bulk may still have small icons
  } catch (err) {
    status.textContent = err.message;
  } finally {
    importing = false;
    setImportBusy(false);
  }
}
$('#import-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file || importing) return;
  setImportBusy(true);
  try {
    await importText(await file.text());
  } finally {
    if (!importing) setImportBusy(false);
  }
});
$('#import-paste').addEventListener('click', () => {
  if (importing) return;
  const text = $('#import-text').value;
  $('#import-text').value = '';
  importText(text);
});

// Resize uploads so a photo doesn't bloat storage. A picture that is already small enough, in pixels and at most
// `keepBytes` as a file, is stored as it is (an animated one then still moves).
function readAsDataUrl(file, maxSide, keepBytes = 0) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
      if (scale === 1 && file.size <= keepBytes) {
        URL.revokeObjectURL(img.src);
        const reader = Object.assign(new FileReader(), { onload: () => resolve(reader.result), onerror: reject });
        return reader.readAsDataURL(file);
      }
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(img.src);
      resolve(canvas.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = reject;
    img.src = URL.createObjectURL(file);
  });
}

async function shrinkDataImage(image) {
  const fit = imageFit(image);
  const clean = fit ? withImageFit(image, '') : image;
  const blob = await (await fetch(clean)).blob();
  const shrunk = await readDialImage(blob, 640, MAX_DATA - IMAGE_FIT_RESERVE);
  return fit ? withImageFit(shrunk, fit) : shrunk;
}

// Dial dialog uploads keep transparency (WebP, falling back to PNG when WebP encoding is unavailable) while opaque
// pictures stay JPEG 0.85. SVGs are always rasterized (explicit dimensions added if missing). Large outputs shrink in
// steps until they fit within sync.js MAX_DATA with room left for a `;tabdial-fit=contain` marker.
async function readDialImage(file, maxSide = 640, maxLen = MAX_DATA - IMAGE_FIT_RESERVE) {
  const isSvg = file.type === 'image/svg+xml' || /\.svg$/i.test(file.name || '');
  const blob = isSvg ? new Blob([ensureSvgSize(await file.text(), maxSide)], { type: 'image/svg+xml' }) : file;
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = objectUrl;
    await img.decode();
    const natW = img.naturalWidth;
    const natH = img.naturalHeight;
    if (!(natW > 0 && natH > 0)) throw new Error('unreadable image');
    const draw = (edge) => {
      const scale = Math.min(1, edge / Math.max(natW, natH));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(natW * scale));
      canvas.height = Math.max(1, Math.round(natH * scale));
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      return { canvas, ctx };
    };
    const encode = (canvas, alpha) => {
      if (alpha) {
        const webp = canvas.toDataURL('image/webp', 0.85);
        return webp.startsWith('data:image/webp') ? webp : canvas.toDataURL('image/png');
      }
      return canvas.toDataURL('image/jpeg', 0.85);
    };
    const first = draw(maxSide);
    const data = first.ctx.getImageData(0, 0, first.canvas.width, first.canvas.height).data;
    let alpha = false;
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] < 250) { alpha = true; break; }
    }
    let out = encode(first.canvas, alpha);
    const startEdge = Math.min(maxSide, Math.max(natW, natH));
    for (const edge of [480, 360, 280, 220, 160, 128, 96, 64, 48, 32]) {
      if (out.length <= maxLen) break;
      if (edge >= startEdge) continue;
      out = encode(draw(edge).canvas, alpha);
    }
    return out;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

// Keep open tabs in sync when another tab (or the toolbar button) changes teams, sync code, or local UI flags.
// Personal data changes across tabs arrive through repo.js's PULSE_KEY listener and onRepoChange above.
chrome.storage.onChanged.addListener(async (changes, area) => {
  if (area === 'sync') {
    if (changes.teams) {
      const teamsChanged = await refreshTeams(state);
      if (teamsChanged) { refreshState(); redraw(); teamPictures(); }
      if (settingsDialog.open && teamsChanged) showTeams();
    }
    if (changes.syncCode) {
      await checkSyncCodeHint().catch(() => {});
      if (settingsDialog.open) { await showCode(); await showSyncStatus({ keepStatus: true }); }
    }
    return;
  }
  if (area === 'local' && changes.paid) {
    setUnlocked(changes.paid.newValue);
    labelSort();
    applyCustomCss();
    refreshProDiscovery();
    if (unlocked) applyScheduledSpace();
  }
  if (area === 'local' && (changes.paid || changes.entitlement)) {
    const entitlement = await getEntitlementCached().catch(() => null);
    if (entitlement) rememberEntitlement(entitlement);
  }
  if (area === 'local' && changes.keepConfirmState?.newValue === 'done' && $('#keep-tip')?.matches(':popover-open')) {
    $('#keep-tip').hidePopover();
  }
  if (area === 'local' && 'phoneView' in changes && settingsDialog.open) showPhoneView(true);
  if (area === 'local' && 'suggest' in changes) {
    const prev = normalizeSuggestState(changes.suggest.oldValue);
    const next = normalizeSuggestState(changes.suggest.newValue);
    const unchangedOrCountOnly = prev.on === next.on && prev.asked === next.asked
      && prev.allowed.join('\0') === next.allowed.join('\0')
      && prev.refused.join('\0') === next.refused.join('\0');
    suggestState = next;
    if (!unchangedOrCountOnly) {
      mendSuggest().catch(() => {});
      suggestCache.clear();
      if (!suggestState.on) hideSuggest();
      else if (effectiveQuery().trim()) scheduleSuggest(true);
      if (settingsDialog.open) renderPermissionsCenter();
      if (engineMenu.matches(':popover-open')) drawEngineMenu();
    }
  }
  if (area === 'local' && ('webdav' in changes || 'webdavRefused' in changes)) mendWebDav().catch(() => {});
  if (area === 'local' && 'hostsHeld' in changes) heldAt = changes.hostsHeld.newValue || 0;
  if (area === 'local' && (changes.paid || changes.entitlement || changes.drive || changes.webdav) && settingsDialog.open) showPlus(); // e.g. a daily backup or entitlement refresh ran
});

// ---------- one-time prompts ----------
// Two tracks (rating.js). A moment: asked after the user has just finished something (a new dial, a Sort that stayed applied,
// a batch capture, sync or a backup connection, a restore, a finished AI brief, an organized workspace), once the install
// is three days old with two active days and holds three sites or a task card; a site added from the toolbar popup or the
// context menu leaves a mark the next new tab page picks up. A quiet fallback: a new tab of an install a week old with five
// active days asks once after a short pause, and the same card then waits a day without counting as dismissed. The first step
// asks whether Tabdial works well: yes leads to the store's reviews, no to the feedback page. "Later" or closing gives another
// chance after 14 or 30 days; a second one, or answering, ends it.
let ratePending = false;
function queueMomentRating() {
  if (document.querySelector('dialog[open]')) {
    ratePending = true;
    return Promise.resolve(false);
  }
  return askForRating();
}
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.addEventListener('close', () => {
    if (tipChainDone && !firstDay.isDone() && countDials(state) > 0 && !document.querySelector('dialog[open]')) {
      queueMicrotask(() => firstDay.tryShow());
    }
    if (!ratePending || document.querySelector('dialog[open]')) return;
    ratePending = false;
    askForRating();
  });
}
const reviewUrl = storeReviewUrl({ protocol: location.protocol, updateUrl: chrome.runtime.getManifest().update_url, id: chrome.runtime.id });
// Today counts as an active day once this page is open; the rating asks wait for it so a first new tab of the day is counted.
const activeDayReady = (async () => {
  const { activeDays } = await chrome.storage.local.get('activeDays');
  const recorded = recordActiveDay(activeDays);
  if (recorded.changed) await chrome.storage.local.set({ activeDays: recorded.activeDays });
})();
function ratingBlocked(mode) {
  if (document.visibilityState !== 'visible' || document.querySelector('dialog[open]') || $('#rate').matches(':popover-open') || firstDay.isVisible()) return true;
  if ($('#keep-tip').matches(':popover-open') || $('#jump-tip').matches(':popover-open') || $('#sharp-tip').matches(':popover-open') || $('#whats-new-tip').matches(':popover-open')) return true;
  if (mode !== 'passive') return false;
  return Boolean(document.querySelector('.menu:popover-open') || document.activeElement?.matches?.('input, textarea, [contenteditable]'));
}
async function askForRating({ mode = 'moment', consumePending = false } = {}) {
  await activeDayReady.catch(() => {});
  if (ratingBlocked(mode)) return false;
  const got = await chrome.storage.local.get(['installedAt', 'activeDays', 'ratingPromptDone', 'ratingSnoozeUntil', 'ratingPromptCount', 'ratingLastShownAt', 'ratingMomentPendingAt']);
  const now = Date.now();
  if (ratingBlocked(mode) || !canPromptRating({
    mode, now, installedAt: got.installedAt, activeDays: got.activeDays, dialsCount: countDials(state), stacksCount: cachedStacks().length,
    ratingPromptDone: got.ratingPromptDone, ratingPromptCount: got.ratingPromptCount, ratingSnoozeUntil: got.ratingSnoozeUntil, ratingLastShownAt: got.ratingLastShownAt,
  })) return false;
  $('#rate-step-ask').hidden = false;
  $('#rate-step-review').hidden = true;
  $('#rate-step-feedback').hidden = true;
  $('#rate-link').href = reviewUrl;
  $('#rate-feedback-link').href = feedbackPageUrl(chrome.runtime.getManifest().version);
  $('#rate').showPopover();
  await chrome.storage.local.set({ ratingLastShownAt: now });
  if (consumePending || got.ratingMomentPendingAt) await chrome.storage.local.remove('ratingMomentPendingAt');
  return true;
}
$('#settings-rate-link').href = reviewUrl;
$('#settings-feedback-link').href = feedbackPageUrl(chrome.runtime.getManifest().version, 'settings');
// In a narrow window the link can lie where the settings button was: the second click of a double-click on that button
// must not open it.
$('#settings-feedback-link').addEventListener('click', (e) => { if (e.detail > 1) e.preventDefault(); });
$('#settings-rate-link').addEventListener('click', () => chrome.storage.local.set({ ratingPromptDone: true }));
$('#rate-yes').addEventListener('click', () => {
  $('#rate-step-ask').hidden = true;
  $('#rate-step-review').hidden = false;
});
$('#rate-no').addEventListener('click', () => {
  $('#rate-step-ask').hidden = true;
  $('#rate-step-feedback').hidden = false;
});
for (const link of [$('#rate-link'), $('#rate-feedback-link')]) {
  link.addEventListener('click', async () => {
    $('#rate').dataset.answered = '1';
    await chrome.storage.local.set({ ratingPromptDone: true });
    $('#rate').hidePopover();
  });
}
// Another chance after `days`; the second time ends it.
async function snoozeRating(days) {
  const { ratingPromptCount = 0 } = await chrome.storage.local.get('ratingPromptCount');
  await chrome.storage.local.set(nextSnoozeState(ratingPromptCount, days, Date.now()));
}
$('#rate-later').addEventListener('click', async () => {
  $('#rate').dataset.snoozing = '1';
  $('#rate').hidePopover();
  await snoozeRating(LATER_SNOOZE_DAYS);
});
$('#rate').addEventListener('toggle', async (e) => {
  if (e.newState !== 'closed') return;
  const { snoozing, answered } = $('#rate').dataset;
  delete $('#rate').dataset.snoozing;
  delete $('#rate').dataset.answered;
  if (!snoozing && !answered) await snoozeRating(CLOSE_SNOOZE_DAYS);
});

// A quiet update note appears once after an update that brought the Pro suite, ahead of the older one-time tips.
// Answering or closing it ends it, and so does its third showing on a page the user can see.
async function showWhatsNewTip() {
  const got = await chrome.storage.local.get(['whatsNewPending', 'whatsNewSeen', 'whatsNewShown']);
  if (!shouldShowWhatsNew(got)) return false;
  const { count = 0 } = await workspaceApi?.countWindowTabs?.() || {};
  if (document.querySelector('.tip:popover-open') || document.querySelector('dialog[open]') || document.visibilityState !== 'visible') return false;
  const shownCount = whatsNewShownCount(got.whatsNewShown);
  if (shouldRetireWhatsNew(shownCount)) {
    await markWhatsNewSeen();
    workspaceApi?.refreshLiveBar?.();
    return false;
  }
  const live = count >= 2;
  $('#whats-new-tip-text').textContent = live ? t('whatsNewTipLive', String(count)) : t('whatsNewTip');
  const organize = $('#whats-new-organize');
  organize.hidden = !live;
  if (live) organize.textContent = t('whatsNewOrganizeNow', String(count));
  $('#whats-new-tip').showPopover();
  workspaceApi?.refreshLiveBar?.();
  await chrome.storage.local.set({ whatsNewShown: { id: WHATS_NEW_ID, count: shownCount + 1 } });
  return true;
}
async function markWhatsNewSeen() {
  await chrome.storage.local.set({ whatsNewSeen: WHATS_NEW_ID });
  await chrome.storage.local.remove('whatsNewPending');
}
let resetWhatsNewShowcase = () => {};
let startWhatsNewShowcase = () => {};
function wireWhatsNewShowcase() {
  const dialog = $('#whats-new-dialog');
  const video = $('#wn-demo-video');
  if (!dialog || !video) return;
  const playToggle = $('#wn-play-toggle');
  const steps = [...dialog.querySelectorAll('[data-wn-step]')]
    .sort((a, b) => Number(a.dataset.wnStep) - Number(b.dataset.wnStep));

  const syncPlayToggle = () => {
    playToggle?.setAttribute('aria-pressed', String(!video.paused && !video.ended));
  };
  const syncSteps = () => {
    const current = whatsNewStepAt(video.currentTime, video.duration);
    steps.forEach((step, position) => {
      const active = position === current.index;
      const done = position < current.index;
      step.classList.toggle('is-active', active);
      step.classList.toggle('is-done', done);
      if (active) step.setAttribute('aria-current', 'step');
      else step.removeAttribute('aria-current');
      const fill = step.querySelector('.wn-step-fill');
      if (fill) fill.style.transform = `scaleX(${done ? 1 : active ? current.progress : 0})`;
    });
  };
  let asset = null;
  // A video that can't load gives way to the English one; with none to give way to (offline), the packaged still stays.
  const fallBackToLocalVideo = () => {
    if (!asset || !video.hasAttribute('src')) return;
    video.poster = asset.fallbackPoster;
    if (asset.fallbackSrc && video.dataset.fellBack !== '1') {
      video.dataset.fellBack = '1';
      video.src = asset.fallbackSrc;
      video.load();
      if (dialog.open) video.play().catch(() => {});
      return;
    }
    video.removeAttribute('src');
    video.load();
    syncPlayToggle();
    syncSteps();
  };
  video.addEventListener('error', fallBackToLocalVideo);
  const bindVideo = () => {
    if (video.dataset.bound === '1') return;
    asset = whatsNewVideoFor(uiLanguage());
    video.poster = asset.poster;
    video.src = asset.src;
    video.dataset.bound = '1';
    video.preload = 'metadata';
    if (asset.remote) {
      const posterProbe = new Image();
      posterProbe.onerror = () => { video.poster = asset.fallbackPoster; };
      posterProbe.src = asset.poster;
    }
    video.load();
  };
  const playVideo = () => {
    bindVideo();
    if (video.hasAttribute('src')) video.play().catch(() => {}); // none: play() would only say it is playing
    syncPlayToggle();
    syncSteps();
  };
  const pauseVideo = () => {
    video.pause();
    syncPlayToggle();
    syncSteps();
  };
  const toggleVideo = () => {
    if (video.paused || video.ended) playVideo();
    else pauseVideo();
  };

  playToggle?.addEventListener('click', toggleVideo);
  video.addEventListener('click', toggleVideo);
  for (const step of steps) {
    step.addEventListener('click', () => {
      const index = Number(step.dataset.wnStep);
      const beat = WHATS_NEW_BEATS[index] ?? 0;
      bindVideo();
      const end = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : beat;
      try { video.currentTime = Math.min(beat, end); } catch {}
      playVideo();
    });
  }
  for (const event of ['timeupdate', 'loadedmetadata', 'durationchange', 'seeked']) video.addEventListener(event, syncSteps);
  for (const event of ['play', 'pause', 'ended']) {
    video.addEventListener(event, () => {
      syncPlayToggle();
      syncSteps();
    });
  }
  dialog.addEventListener('close', () => {
    video.pause();
    try { video.currentTime = 0; } catch {}
    if (!video.hasAttribute('src')) { // failed offline: a replay after reconnecting tries again
      delete video.dataset.bound;
      delete video.dataset.fellBack;
    }
    syncPlayToggle();
    syncSteps();
  });

  resetWhatsNewShowcase = () => {
    video.pause();
    try { video.currentTime = 0; } catch {}
    syncPlayToggle();
    syncSteps();
  };
  startWhatsNewShowcase = () => {
    bindVideo();
    syncPlayToggle();
    syncSteps();
    if (!dialog.open || !video.hasAttribute('src')) return;
    try { video.currentTime = 0; } catch {}
    video.play().catch(() => {});
  };
  resetWhatsNewShowcase();
}
wireWhatsNewShowcase();

async function refreshWhatsNewCta() {
  const cta = $('#wn-primary-cta');
  const label = $('#wn-primary-cta-label');
  if (!cta || !label) return;
  let count = 0;
  let mb = 0;
  try {
    const live = await workspaceApi?.countWindowTabs?.();
    count = Number.isFinite(live?.count) ? live.count : 0;
    mb = Number.isFinite(live?.mb) ? live.mb : 0;
  } catch {}
  if (count >= 2) {
    cta.dataset.wnMode = 'organize';
    label.textContent = t('whatsNewActionOrganize', String(count), `~${mb}`);
  } else {
    cta.dataset.wnMode = 'workspace';
    label.textContent = t('whatsNewActionTry');
  }
}

async function openWhatsNewShowcase() {
  const paid = unlocked || await isPaid();
  $('#wn-pro-gift').hidden = !paid;
  $('#wn-sub-free').hidden = paid;
  $('#wn-stay-btn').textContent = t(document.body.dataset.homeView === 'workspace' ? 'close' : 'whatsNewDone');
  await refreshWhatsNewCta();
  resetWhatsNewShowcase();
  const dialog = $('#whats-new-dialog');
  if (!dialog.open) dialog.showModal();
  startWhatsNewShowcase();
}

$('#wn-primary-cta').addEventListener('click', (e) => {
  if (e.currentTarget.dataset.wnMode === 'organize') {
    workspaceApi?.organizeFromGesture?.();
    closeIfOpen($('#whats-new-dialog'));
    closeIfOpen(settingsDialog);
    return;
  }
  runProAction('workspace');
});

$('#whats-new-tip').addEventListener('toggle', (e) => {
  if (e.newState !== 'closed') return;
  markWhatsNewSeen().then(() => workspaceApi?.refreshLiveBar?.(), () => {});
});
$('#whats-new-open').addEventListener('click', () => {
  $('#whats-new-tip').hidePopover();
  openWhatsNewShowcase();
});
$('#whats-new-organize').addEventListener('click', () => {
  workspaceApi?.organizeFromGesture?.();
  $('#whats-new-tip').hidePopover();
  markWhatsNewSeen().then(() => workspaceApi?.refreshLiveBar?.(), () => {});
});

// Once there are dials, a tip about Jump when a new tab opens. Closing it, or using Jump, ends it, and so does its third showing
// (never closed, it would keep the rating prompt away for good).
async function showJumpTip() {
  const { jumpHintDone, jumpHintShownCount } = await chrome.storage.local.get(['jumpHintDone', 'jumpHintShownCount']);
  if (jumpHintDone || !countDials(state) || $('#keep-tip')?.matches(':popover-open') || firstDay.isVisible()) return false;
  if (shouldRetireJumpTip(jumpHintShownCount)) {
    await chrome.storage.local.set({ jumpHintDone: true });
    return false;
  }
  $('#jump-tip').showPopover();
  await chrome.storage.local.set({ jumpHintShownCount: (jumpHintShownCount || 0) + 1 });
  return true;
}

const pageOpenedAt = Date.now();
// When no tip took the new tab: a mark left by an add from the popup or context menu is asked as a moment; otherwise the quiet
// fallback waits a moment and asks only if the page is still free (askForRating checks).
async function startRatingTracks() {
  await preloadWorkspace().catch(() => {}); // a desk of task cards alone counts as sites, once its cards are read
  const { ratingMomentPendingAt } = await chrome.storage.local.get('ratingMomentPendingAt');
  const pendingKind = classifyPendingMoment(ratingMomentPendingAt, pageOpenedAt);
  if (pendingKind === 'ask') {
    await askForRating({ mode: 'moment', consumePending: true });
    return;
  }
  if (pendingKind === 'drop') chrome.storage.local.remove('ratingMomentPendingAt');
  setTimeout(() => askForRating({ mode: 'passive' }), overrideMs(window.__tabdialPassiveRatingDelayMs, PASSIVE_DELAY_MS));
}
$('#jump-tip').addEventListener('toggle', (e) => { if (e.newState === 'closed') chrome.storage.local.set({ jumpHintDone: true }); });

chrome.storage.local.get(['videoPoster', 'livePoster']).then(({ videoPoster: p, livePoster: l }) => { // for the next draw; the video itself comes in drawMoving
  videoPoster = typeof p === 'string' ? p : '';
  livePoster ??= typeof l?.bg === 'string' && typeof l.image === 'string' ? l : null; // unless one was made meanwhile
  if (isMoving(state.settings.background)) redraw();
});
function openByokSettings() {
  if (!settingsDialog.open) $('#open-settings').click();
  showTab('unlock');
  $('#byok-details').open = true; // first: a folded field can't take the focus
  $('#byok-details').scrollIntoView({ block: 'center' });
  requestAnimationFrame(() => $('#byok-key')?.focus());
}
let tipChainDone = false;
const appsPanel = initAppsPanel({
  button: $('#open-apps'),
  panel: $('#apps-panel'),
  moreBtn: headerMoreBtn,
  getState: () => state,
  getTargetGroup: () => pickTargetGroup(state, activeGroup()?.id, locked),
  getExistingUrls: (group) => dialsOf(group).map((d) => d.url),
  openNewTab: () => state.settings.openNewTab === true,
  onAddApps: async (target, apps) => {
    const ops = [];
    let targetId = target?.id || '';
    let targetName = target?.name || t('defaultGroup');
    if (!target) {
      targetId = uid();
      const lastRank = ownGroups(state.groups).at(-1)?.rank || '';
      ops.push({ kind: 'group', id: targetId, name: targetName, rank: rankBetween(lastRank, ''), deleted: false });
      const wsOp = includeWorkspaceSettingOp(targetId);
      if (wsOp) ops.push(wsOp);
    }
    const viewingOther = targetId !== activeGroup()?.id;
    let lastDialRank = target ? (target.dials.at(-1)?.rank || '') : '';
    for (const app of apps) {
      lastDialRank = rankBetween(lastDialRank, '');
      ops.push({ kind: 'dial', id: uid(), parent: targetId, url: normalizeUrl(app.url), title: app.title, rank: lastDialRank, deleted: false });
    }
    const res = await commitOps(ops, { op: 'addApps' });
    const countText = plural(apps.length, 'nSites');
    const msg = viewingOther ? t('addedSitesTo', countText, targetName) : t('addedSites', countText);
    offerUndo(msg, { undoId: res?.undoId });
  },
  onHideButton: () => {
    commitSettings({ googleApps: false });
  },
  onAfterHideFocus: () => (innerWidth <= NARROW_BAR && !headerMoreBtn.hidden ? headerMoreBtn : $('#open-todo'))?.focus(),
  t,
  plural,
  uiLanguage,
  rtl,
  isNarrow: () => innerWidth <= NARROW_BAR,
  icon,
});
const firstDay = initFirstDay({
  bar: $('#first-day'),
  placeBox: $('#first-day-place'),
  getState: () => state,
  getDialsCount: () => countDials(state),
  isBlocked: () => Boolean(!tipChainDone || document.body.dataset.homeView === 'workspace' || document.querySelector('dialog[open], .tip:popover-open, #live-tabs-bar:not([hidden])')),
  isGoogleAppsShown: () => showGoogleApps(state.settings.googleApps, uiLanguage()),
  isGoogleAppsVisibleNow: () => showGoogleApps(state.settings.googleApps, uiLanguage()),
  onToggleWeatherOff: turnOffWeather,
  onChoosePlace: (place) => {
    commitSettings({ weatherAt: place, weatherOn: true }, redraw);
  },
  findPlaces,
  askWeatherPermission: () => (askFirefox ? chrome.permissions.request(WEATHER_DATA) : true),
  onOpenBookmarksHistory: async () => {
    const asked = chrome.permissions.request({ permissions: ['bookmarks', 'history'] }).catch(() => false); // first: within the click
    if (!(await asked)) return false;
    renderPermissionsCenter();
    drawer.showModal();
    showDrawer();
    return true;
  },
  hasBookmarksAndHistory: () => chrome.permissions.contains({ permissions: ['bookmarks', 'history'] }).catch(() => false),
  onToggleTodo: () => $('#open-todo').click(),
  onOpenNotes: () => $('#open-notes').click(),
  isNotesOpen: () => Boolean(notesDialog.open),
  onToggleGoogleApps: () => {
    commitSettings({ googleApps: !showGoogleApps(state.settings.googleApps, uiLanguage()) });
  },
  onVisibilityChange: () => {},
  t,
  uiLanguage,
  icon,
});
const workspaceApi = initWorkspace({
  getState: () => state,
  saveAndRender,
  renderOnly: redraw, // never during a drag but for what comes of itself
  openAddSite: () => openDialDialog(null),
  isFirstRunEmpty: () => countDials(state) === 0 && cachedStacks().length === 0,
  onLiveTabsChanged: () => {
    const organize = $('#starter-organize');
    if (organize) refreshStarterOrganize(organize);
  },
  openCheckout: (plan) => startCheckout(plan),
  openByokSettings,
  openShowcase: () => openWhatsNewShowcase(),
  onRatingMoment: () => queueMomentRating(),
  onStacksChanged: () => shareLook(),
  onViewApplied: () => {
    syncMoreBtn();
    if (settingsDialog.open) syncCardsSwitch();
  },
});
function setAddMode(mode, isNew = true) {
  const widgetMode = isNew && mode === 'widget';
  dialDialog.classList.toggle('add-widget-mode', widgetMode);
  dialForm.hidden = widgetMode;
  $('#widget-picker-panel').hidden = !widgetMode;
  for (const btn of $('#add-mode-switch').querySelectorAll('button[data-add-mode]')) {
    btn.setAttribute('aria-selected', String(btn.dataset.addMode === (widgetMode ? 'widget' : 'site')));
  }
  if (widgetMode) widgetsApi.renderPicker();
}
for (const btn of $('#add-mode-switch').querySelectorAll('button[data-add-mode]')) {
  btn.addEventListener('click', () => setAddMode(btn.dataset.addMode, true));
}
$('#add-mode-switch').addEventListener('keydown', (e) => {
  if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
  const btns = [...$('#add-mode-switch').querySelectorAll('button[data-add-mode]')];
  const idx = btns.indexOf(document.activeElement);
  if (idx < 0) return;
  e.preventDefault();
  const next = btns[(idx + (e.key === 'ArrowRight' ? 1 : -1) * (rtl() ? -1 : 1) + btns.length) % btns.length];
  next.focus();
  setAddMode(next.dataset.addMode, true);
});
const widgetsApi = initWidgets({
  getState: () => state,
  saveAndRender,
  offerUndo,
  showError,
  uid,
  effectiveQuery,
  rtl,
  closeDialDialog: () => dialDialog.close(),
  openWeatherFromWidget: async () => {
    const allowed = askFirefox ? chrome.permissions.request(WEATHER_DATA) : true; // first: within the click
    if (!(await allowed)) return;
    dialDialog.close();
    await commitSettings({ weatherOn: true }, redraw);
    showWeatherSettings();
    if (!state.settings.weatherAt) {
      if (!settingsDialog.open) $('#open-settings').click();
      showTab('look');
      requestAnimationFrame(() => $('#place')?.focus());
    }
  },
  openTodosFromWidget: () => {
    dialDialog.close();
    commitSettings({ todoOn: true }).then(() => requestAnimationFrame(() => $('#todo-new')?.focus()));
  },
});
await Promise.all([widgetsApi.preload().catch(() => {}), preloadActiveMedia().catch(() => {})]);
render();
tick();
if (!photoAsked) freshPhoto(); // the kept photo of the day for its swatch (render asks when it is the background)
document.fonts.ready.then(() => { groupsStrip.sync(); clearClock(); placeInlineSettings(); }); // the clock's width in the font picked in Settings
// A page closed in the middle of a batch capture or icon fetch can't hand the host access back: a mark untouched
// for three minutes means nobody is holding it any more (a hidden tab's timers only run once a minute).
chrome.storage.local.get(['hostsHeld', 'sharpIcons']).then((got) => {
  heldAt = got.hostsHeld || 0;
  sharpOn = got.sharpIcons === true;
  if (heldAt && !hostsFresh()) {
    chrome.permissions.remove({ origins: HOSTS }).catch(() => {}).then(() => mendAccess()); // the give-back may have taken WebDAV's origin
    chrome.storage.local.remove('hostsHeld');
  } else {
    mendAccess(); // once at startup anyway: a tab closed in the middle, or a click that never came
  }
});
initKeepTip()
  .then((shown) => shown || showWhatsNewTip())
  .then((shown) => { tipChainDone = true; return shown || firstDay.tryShow(); })
  .then((shown) => shown || showJumpTip())
  .then((shown) => shown || showSharpTip())
  .then((shown) => shown || startRatingTracks())
  .finally(() => { tipChainDone = true; });
recheckPaid();
const teamsReady = refreshTeams(state).then((changed) => { if (changed) { refreshState(); redraw(); } }, () => {}).then(teamPictures);
// offline, or the site is down: as it last was. The icons once the team groups are the site's, not while they change.
runSyncNow().then(() => teamsReady).then(keepIcons);
if (typeof requestIdleCallback === 'function') requestIdleCallback(() => runPhoneSync(), { timeout: 4000 });
else setTimeout(() => runPhoneSync(), 1500);
// The join page on nexuscortex.dev hands an invite link, or a link with a sync code, over through the service worker
// (background.js).
if (location.hash.startsWith('#join=')) {
  const link = decodeURIComponent(location.hash.slice('#join='.length));
  history.replaceState(null, '', location.pathname + location.search);
  (parseCode(link) ? offerToSync(link) : askToJoin(link)).catch((err) => showError(err.message));
}
if (jumpQuery !== null) {
  $('#open-settings').click();
  showTab('jump');
  $('#jump-history').focus();
}
