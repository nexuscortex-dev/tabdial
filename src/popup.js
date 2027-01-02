import { readOnly, shortTitle, targetGroup } from './store.js';
import { initRepo, getState } from './repo.js';
import { dialsOf, sameUrl } from './merge.js';
import { t, uiLanguage, direction, plural } from './i18n.js';
import { loadStacks, detectFileSchemeAccess, normalTabs } from './stacks.js';
import { resolveByokConfig } from './brief.js';
import { summarizePopupWorkspace, launchWorkspaceIntent, markOrganizeAfterGrant, takeOrganizeAfterGrant } from './popup-workspace.js';
import { hasCoreTabs, hasTabGroups, requestCoreTabs } from './permissions-center.js';
import { aiLimitText } from './pay.js';
import { AI_GROUP_SENT_KEY, AUTO_TAB_GROUPS_KEY, MAX_AI_GROUP_WINDOWS, TAB_GROUP_UNDO_TTL_MS, aiGroupWindowIds, aiStopKey } from './tab-groups.js';

// Toolbar button: a small form for the page's title, group, folder and thumbnail. The service worker does the adding
// (background.js), then this popup says so for a moment before closing. On a page a dial can't point to, it says so
// instead of closing silently. Everything the form needs is read first, so it is drawn at once and in place; the Living
// Workspace card, which has more to ask the browser, comes in under it (initWorkspaceCard).
const [[tab], state, { popupCapture }] = await Promise.all([
  chrome.tabs.query({ active: true, currentWindow: true }),
  initRepo().then(() => getState()),
  chrome.storage.local.get('popupCapture').catch(() => ({})),
]);
const canAdd = /^https?:/.test(tab?.url);
const incognito = tab?.incognito === true;
document.documentElement.lang = uiLanguage();
document.documentElement.dir = direction();
document.documentElement.dataset.theme = state.settings.theme || ''; // light or dark as picked in Settings
const groups = state.groups.filter((g) => !readOnly(state, g));
const $ = (sel) => document.querySelector(sel);
const NEW_FOLDER = '+'; // the "New folder" choice; '+' is nobody's id
const form = $('#add-form');
const titleInput = $('#title-input');
const groupSelect = $('#group-select');
const folderSelect = $('#folder-select');
const newFolderRow = $('#new-folder-row');
const newFolderName = $('#new-folder-name');
const capture = $('#capture');
const already = $('#already');
const saveButton = $('#save');

document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !e.isComposing && e.keyCode !== 229) window.close(); });

const kidsOf = (item) => item?.dials || item?.children || [];
const isFolder = (item) => Array.isArray(item?.dials) || Array.isArray(item?.children) || item?.kind === 'folder';
const allDialsIn = (items) => kidsOf({ dials: items }).flatMap((d) => (isFolder(d) ? allDialsIn(kidsOf(d)) : [d]));
const teamName = (group) => state.teams[group.team]?.name || '';
const groupName = (group) => (group.team ? `${group.name} · ${teamName(group)}` : group.name);
const selectedGroup = () => groups.find((g) => g.id === groupSelect.value);
const duplicateIn = (group) => group && (group.dials ? dialsOf(group) : allDialsIn(kidsOf(group))).find((d) => sameUrl(d.url, tab.url));

function parentFolderOf(group, dial) {
  const walk = (items, parent) => {
    for (const item of items) {
      if (item.id === dial.id) return { folder: parent };
      if (isFolder(item)) {
        const found = walk(kidsOf(item), item);
        if (found) return found;
      }
    }
    return null;
  };
  return walk(kidsOf(group), null)?.folder || null;
}

function refreshDuplicate() {
  const known = duplicateIn(selectedGroup());
  already.textContent = known ? t('popupAlreadyInGroup') : '';
  already.hidden = !known;
  saveButton.textContent = t(known ? 'popupUpdate' : 'popupAdd');
  return known;
}

function folderOptions(items, path) {
  return (items || []).filter(isFolder).flatMap((folder) => [
    new Option(path + folder.name, folder.id),
    ...folderOptions(kidsOf(folder), `${path + folder.name} / `),
  ]);
}

function showNewFolderName(focus = false) {
  const make = folderSelect.value === NEW_FOLDER;
  newFolderRow.hidden = !make;
  if (make && focus) newFolderName.focus();
}

function listFolders() {
  const group = selectedGroup();
  folderSelect.replaceChildren(
    new Option(t('noFolder'), ''),
    ...folderOptions(kidsOf(group), ''),
    new Option(t('newFolder'), NEW_FOLDER),
  );
  const known = duplicateIn(group);
  const parent = known && parentFolderOf(group, known);
  folderSelect.value = parent?.id || '';
  newFolderName.value = '';
  showNewFolderName();
  refreshDuplicate();
}

async function saveTab() {
  const group = selectedGroup();
  if (!group) return;
  const known = duplicateIn(group);
  form.inert = true; // one click, one save
  saveButton.disabled = true;
  try {
    await chrome.runtime.sendMessage({
      addTab: tab,
      groupId: group.id,
      folderId: folderSelect.value,
      newFolderName: newFolderName.value,
      title: titleInput.value,
      capture: capture.checked,
    });
  } catch {
    window.close();
    return;
  }
  done = true;
  $('#title').hidden = true;
  wsCard.hidden = true;
  wsDivider.hidden = true;
  wsOpen.hidden = true;
  form.hidden = true;
  $('#added').textContent = t(known ? 'popupUpdated' : 'popupAdded', groupName(group));
  $('#added').hidden = false;
  setTimeout(() => window.close(), 1200);
}

// The Living Workspace shortcut at the bottom. It never blocks the form above (which needs only activeTab): any failure
// leaves the card out. Without the tabs grant it counts nothing and shows only its setup button, which asks for reading
// tabs (one prompt for tabs, sessions and tabGroups, started inside the click) and then organizes this window. The link to
// the task cards is there whatever the card shows, so they can be reached while the header has no switcher (workspace.js).
const wsCard = $('#ws-card');
const wsDivider = $('#ws-divider');
const wsOpen = $('#ws-open');
const wsButtons = () => [...wsCard.querySelectorAll('button'), wsOpen];
let done = false; // the page was added: the popup only says so now, and nothing late may draw over it
const show = (sel, on = true) => { $(sel).hidden = !on; };

async function initWorkspaceCard() {
  const fileAccessProbe = detectFileSchemeAccess().catch(() => ({ allowed: false, isFirefox: false }));
  const hasTabs = Boolean(chrome.tabs?.query) && await hasCoreTabs();
  let hasGroupsPerm = hasTabs && await hasTabGroups();
  const [allTabs, { stacks }, stored, tabGroups] = hasTabs
    ? await Promise.all([
      chrome.tabs.query({}).catch(() => []),
      loadStacks().catch(() => ({ stacks: [] })),
      chrome.storage.local.get([AUTO_TAB_GROUPS_KEY, 'tabdialBriefByok']).catch(() => ({})),
      Promise.resolve().then(() => chrome.tabGroups.query({})).catch(() => []),
    ])
    : [[], { stacks: [] }, {}, []];
  const fileAccess = await fileAccessProbe;
  const windowTabs = !hasTabs ? [] : Number.isInteger(tab?.windowId)
    ? allTabs.filter((item) => item.windowId === tab.windowId)
    : await chrome.tabs.query({ currentWindow: true }).catch(() => []);
  const summary = summarizePopupWorkspace({ hasTabs, windowTabs, allTabs, stacks, allowFile: fileAccess.allowed === true });
  const { count, mb, allCount, allMb, windowCount, hasOtherWindows } = summary;
  // Inside a private window nothing is saved or sent, so only grouping by hand is offered (its tabs aren't counted).
  const mode = incognito && hasTabs ? 'ready' : summary.mode;
  const showScope = mode === 'ready' && hasOtherWindows && !incognito;
  let activeScope = incognito ? 'window' : summary.defaultScope;
  let autoGroupOn = stored?.[AUTO_TAB_GROUPS_KEY] === true;
  // AI grouping of all windows costs a cloud credit per window it sends; none with the user's own key.
  const countCredits = async (tabs, groups) => {
    if (resolveByokConfig(stored?.tabdialBriefByok)) return 0;
    const sent = (await chrome.storage.session?.get?.(AI_GROUP_SENT_KEY).catch(() => ({})))?.[AI_GROUP_SENT_KEY];
    return Math.min(MAX_AI_GROUP_WINDOWS,
      aiGroupWindowIds(normalTabs(tabs), { existingGroups: Object.fromEntries(groups.map((group) => [group.id, group])), sent }).length);
  };
  let aiCredits = hasTabs ? await countCredits(allTabs, tabGroups) : 0;
  // Grouping and undo change what is loose.
  const recount = async () => {
    aiCredits = await countCredits(await chrome.tabs.query({}).catch(() => []), await Promise.resolve().then(() => chrome.tabGroups.query({})).catch(() => []));
  };
  let undoTimer = 0;
  let noticeTimer = 0;
  let liveUndo = null; // the undo on offer, until it lapses
  let bannerGen = 0;
  let autoSwitchBusy = false;
  const allMeta = t('popupAllWindowsMeta', String(allCount), String(windowCount));
  const stopBannerTimers = () => {
    clearInterval(undoTimer);
    clearTimeout(noticeTimer);
    undoTimer = 0;
    noticeTimer = 0;
  };
  window.addEventListener('pagehide', stopBannerTimers);
  const renderUndoBanner = (record) => {
    bannerGen++;
    stopBannerTimers();
    const banner = $('#ws-undo-banner');
    const text = $('#ws-undo-text');
    const undoBtn = $('#ws-undo-btn');
    const groupBtn = $('#ws-group-tabs');
    liveUndo = record;
    if (!record) {
      banner.hidden = true;
      if (mode === 'ready' && groupBtn) groupBtn.textContent = t('groupOpenTabsAction');
      return;
    }
    const tick = () => {
      const left = Math.max(0, Math.ceil((record.at + TAB_GROUP_UNDO_TTL_MS - Date.now()) / 1000));
      if (left <= 0) {
        liveUndo = null;
        stopBannerTimers();
        banner.hidden = true;
        if (mode === 'ready' && groupBtn) groupBtn.textContent = t('groupOpenTabsAction');
        return;
      }
      text.textContent = plural(record.groupCount || 1, 'tabGroupsDoneShort');
      undoBtn.textContent = t('tabGroupsUndoShort', String(left));
      undoBtn.hidden = false;
      banner.hidden = false;
      if (mode === 'ready' && groupBtn) groupBtn.textContent = t('regroupOpenTabsAction');
    };
    tick();
    undoTimer = setInterval(tick, 500);
  };
  const showNoticeBanner = (message, ms = 3000) => {
    bannerGen++;
    stopBannerTimers();
    const banner = $('#ws-undo-banner');
    $('#ws-undo-text').textContent = message;
    $('#ws-undo-btn').hidden = true;
    banner.hidden = false;
    if (mode === 'ready') $('#ws-group-tabs').textContent = t('groupOpenTabsAction');
    noticeTimer = setTimeout(() => { banner.hidden = true; }, ms);
  };
  const renderScope = () => {
    const all = activeScope === 'all';
    $('#ws-scope-window').setAttribute('aria-pressed', String(!all));
    $('#ws-scope-all').setAttribute('aria-pressed', String(all));
    $('#ws-scope-window').disabled = count === 0;
    $('#ws-badge').textContent = all ? t('popupWorkspaceMeta', String(allCount), `~${allMb}`) : t('popupWorkspaceMeta', String(count), `~${mb}`);
    if (all) $('#ws-badge').title = allMeta;
    else $('#ws-badge').removeAttribute('title');
    showNote(all && aiCredits ? plural(aiCredits, 'aiGroupCredits') : '');
  };
  const showNote = (message) => {
    $('#ws-note').textContent = message;
    show('#ws-note', Boolean(message));
  };
  $('#ws-title').textContent = t('popupWorkspaceTitle');
  if (mode === 'ready') {
    $('#ws-group-tabs').textContent = t('groupOpenTabsAction');
    $('#ws-group-ai').textContent = `✦ ${t('aiGroupTabsShort')}`;
    $('#ws-organize-reclaim').textContent = t('popupTuckCards');
    $('#ws-brief').textContent = `✦ ${t('popupAiBrief')}`;
    if (showScope) {
      $('#ws-scope').setAttribute('aria-label', t('organizeScopeLabel'));
      $('#ws-scope-window').textContent = t('scopeThisWindow', String(count));
      $('#ws-scope-all').textContent = t('organizeAllWindows', String(allCount));
      $('#ws-scope-all').title = allMeta;
      for (const [sel, scope] of [['#ws-scope-window', 'window'], ['#ws-scope-all', 'all']]) {
        $(sel).addEventListener('click', () => { activeScope = scope; renderScope(); });
      }
    }
    renderScope();
  } else {
    $('#ws-sub').textContent = t('popupWorkspaceHint');
    $('#ws-setup').textContent = t('workspaceGuideAction');
  }
  const windowId = Number.isInteger(tab?.windowId) ? tab.windowId : null;
  if (hasTabs) {
    $('#ws-auto-label').textContent = t('autoGroupNewTabs');
    $('#ws-auto-sub').textContent = t('autoGroupNewTabsSub');
    $('#ws-auto-switch').setAttribute('aria-checked', String(autoGroupOn));
    $('#ws-auto-switch').addEventListener('click', async () => {
      if (autoSwitchBusy) return;
      autoSwitchBusy = true;
      $('#ws-auto-switch').disabled = true;
      try {
        const next = !autoGroupOn;
        if (next && !hasGroupsPerm) {
          const asked = requestCoreTabs(); // synchronous inside click
          markOrganizeAfterGrant(windowId, Date.now(), chrome.storage, { action: 'enable_auto_tab_groups' });
          const granted = await asked.catch(() => false);
          if (!granted) {
            await takeOrganizeAfterGrant();
            return;
          }
          hasGroupsPerm = await hasTabGroups();
          if (!hasGroupsPerm) {
            await takeOrganizeAfterGrant();
            return;
          }
          const reclaimed = await takeOrganizeAfterGrant();
          if (reclaimed !== null) {
            autoGroupOn = true;
            await chrome.storage.local.set({ [AUTO_TAB_GROUPS_KEY]: true }).catch(() => {});
          } else {
            const latest = await chrome.storage.local.get(AUTO_TAB_GROUPS_KEY).catch(() => ({}));
            autoGroupOn = latest?.[AUTO_TAB_GROUPS_KEY] === true;
          }
          $('#ws-auto-switch').setAttribute('aria-checked', String(autoGroupOn));
          return;
        }
        autoGroupOn = next;
        $('#ws-auto-switch').setAttribute('aria-checked', String(autoGroupOn));
        await chrome.storage.local.set({ [AUTO_TAB_GROUPS_KEY]: autoGroupOn }).catch(() => {});
      } finally {
        autoSwitchBusy = false;
        $('#ws-auto-switch').disabled = false;
      }
    });
    const initGen = bannerGen;
    chrome.runtime.sendMessage({ readTabGroupUndo: true, incognito }).then((reply) => {
      if (bannerGen === initGen && reply?.undo) renderUndoBanner(reply.undo);
    }).catch(() => {});
  }
  show('#ws-badge', mode === 'ready' && !incognito);
  show('#ws-sub', mode === 'empty');
  show('#ws-undo-banner', false);
  show('#ws-group-row', mode === 'ready');
  show('#ws-group-ai', !incognito);
  show('#ws-organize-reclaim', mode === 'ready' && !incognito);
  show('#ws-sub-actions', mode === 'ready' && !incognito);
  show('#ws-auto-row', hasTabs);
  show('#ws-scope', showScope);
  show('#ws-setup', mode === 'setup');
  wsCard.setAttribute('data-mode', mode);
  const setActionButtonsDisabled = (disabled) => {
    for (const button of wsButtons()) {
      if (button.id === 'ws-auto-switch' || button.id === 'ws-undo-btn') continue;
      button.disabled = disabled;
    }
    if (!disabled && mode === 'ready') renderScope();
  };
  const runGroupAction = async (groupMode) => {
    if (!hasGroupsPerm) {
      const grantAction = groupMode === 'ai' ? 'ai_group_tabs' : 'group_tabs';
      const asked = requestCoreTabs(); // first: synchronous inside click before any await
      markOrganizeAfterGrant(windowId, Date.now(), chrome.storage, { action: grantAction, allWindows: activeScope === 'all' });
      setActionButtonsDisabled(true);
      const granted = await asked.catch(() => false);
      if (!granted) {
        await takeOrganizeAfterGrant();
        setActionButtonsDisabled(false);
        return;
      }
      hasGroupsPerm = await hasTabGroups();
      if (!hasGroupsPerm) {
        await takeOrganizeAfterGrant();
        setActionButtonsDisabled(false);
        return;
      }
      const reclaimed = await takeOrganizeAfterGrant();
      if (reclaimed === null) {
        // Background permissions.onAdded already claimed the mark and ran the action; just refresh undo status.
        setActionButtonsDisabled(false);
        const gen = bannerGen;
        chrome.runtime.sendMessage({ readTabGroupUndo: true, incognito }).then((reply) => {
          if (bannerGen === gen && reply?.undo) renderUndoBanner(reply.undo);
        }).catch(() => {});
        return;
      }
    }
    setActionButtonsDisabled(true);
    let res = null;
    try {
      res = await chrome.runtime.sendMessage({
        groupOpenTabs: {
          windowId, // with all windows it only says which one goes first
          allWindows: activeScope === 'all',
          mode: groupMode,
        },
      });
    } catch {}
    // Only a missing consent goes on in the new tab page, which asks for it. Out of credits stays here: that page would
    // just send the same AI request again.
    if (groupMode === 'ai' && res?.code === 'needs_consent' && !res.partialApplied) {
      try {
        await launchWorkspaceIntent('ai_group_tabs', { windowId, allWindows: activeScope === 'all' });
        window.close();
        return;
      } catch {
        setActionButtonsDisabled(false);
        return;
      }
    }
    await recount();
    setActionButtonsDisabled(false);
    if (groupMode === 'ai') showNote(res?.ok && res.leftWindows ? plural(res.leftWindows, res.ownKey ? 'aiGroupWindowsLeftOwnKey' : 'aiGroupWindowsLeft') : '');
    const outOfCredits = res?.code === 'limit_reached' || res?.code === 'free_pool_exhausted';
    const stop = aiStopKey(res);
    const why = groupMode === 'ai' && res?.code !== 'tabs_busy' ? 'aiClusterFailed' : 'tabGroupsFailed';
    const failure = stop ? plural(res.leftWindows, stop) : (outOfCredits && aiLimitText(res)) || t(why);
    if (res?.changed && (res.ok || res.partialApplied)) { // some windows may be done even when a later one failed
      if (res.undoAt) renderUndoBanner({ at: res.undoAt, groupCount: res.groupCount, tabCount: res.tabCount });
      else {
        renderUndoBanner(null);
        showNoticeBanner(plural(res.groupCount, 'tabGroupsDoneShort'), 6000);
      }
      if (!res.ok) showNote(failure);
    } else if (res?.ok) say(t('tabGroupsNoChange'));
    else say(failure, outOfCredits ? 8000 : undefined); // out of credits is a sentence or two: time to read it
  };
  // A message never takes the place of an undo still on offer: it goes under the buttons then.
  const say = (message, ms) => {
    if (!liveUndo) return showNoticeBanner(message, ms);
    renderUndoBanner(liveUndo);
    showNote(message);
  };
  $('#ws-group-tabs').addEventListener('click', () => { runGroupAction('local'); });
  $('#ws-group-ai').addEventListener('click', () => { runGroupAction('ai'); });
  $('#ws-undo-btn').addEventListener('click', async () => {
    const undoBtn = $('#ws-undo-btn');
    undoBtn.disabled = true;
    const res = await chrome.runtime.sendMessage({ undoTabGroups: true, incognito }).catch(() => null);
    undoBtn.disabled = false;
    await recount();
    if (mode === 'ready') renderScope();
    renderUndoBanner(null);
    if (!res?.restored) showNoticeBanner(t('tabGroupsUndoFailed'), 6000);
  });
  const wire = (sel, action) => $(sel).addEventListener('click', async () => {
    const buttons = wsButtons();
    for (const button of buttons) button.disabled = true; // one click, one launch
    try {
      await launchWorkspaceIntent(action, { windowId, allWindows: activeScope === 'all' });
    } catch {
      for (const button of buttons) button.disabled = false;
      if (mode === 'ready') renderScope();
      return;
    }
    window.close();
  });
  wire('#ws-organize-reclaim', 'organize_reclaim');
  wire('#ws-brief', 'brief');
  $('#ws-setup').addEventListener('click', () => {
    const asked = requestCoreTabs(); // first: within the click, before any await
    markOrganizeAfterGrant(windowId); // the prompt usually closes this popup: the background then organizes on the grant
    const buttons = wsButtons();
    for (const button of buttons) button.disabled = true;
    // The background alone organizes (on permissions.onAdded), so a popup that survives the prompt never does it twice.
    asked.then((granted) => {
      if (granted) return window.close();
      takeOrganizeAfterGrant(); // refused: drop the mark, so a later grant from elsewhere organizes nothing
      for (const button of buttons) button.disabled = false; // stay, ask nothing more on its own
    }).catch(() => {});
  });
  wsCard.hidden = done;
}

async function openTaskCards() {
  const buttons = wsButtons();
  for (const button of buttons) button.disabled = true; // one click, one launch
  try {
    await launchWorkspaceIntent('open', { windowId: Number.isInteger(tab?.windowId) ? tab.windowId : null });
  } catch {
    for (const button of buttons) button.disabled = false;
    return;
  }
  window.close();
}

document.documentElement.dataset.primary = canAdd ? 'add' : 'workspace';
if (!canAdd) {
  $('#cant-add').textContent = t('popupCantAdd');
  $('#cant-add').hidden = false;
  $('#open-tabdial').textContent = t('popupOpenTabdial');
  $('#open-tabdial').addEventListener('click', async () => {
    await chrome.tabs.create({});
    window.close();
  });
} else {
  $('#title').textContent = t('actionTitle');
  $('#title').hidden = false;
  $('#title-label').textContent = t('title');
  $('#group-label').textContent = t('group');
  $('#folder-label').textContent = t('folder');
  $('#new-folder-label').textContent = t('popupFolderName');
  $('#capture-label').textContent = t('popupCapture');
  titleInput.value = shortTitle(tab.title);
  groupSelect.replaceChildren(...groups.map((group) => new Option(groupName(group), group.id)));
  const preferred = targetGroup(state, state.activeGroup);
  groupSelect.value = groups.some((g) => g.id === preferred?.id) ? preferred.id : groups[0]?.id;
  capture.checked = popupCapture !== false;
  capture.addEventListener('change', () => chrome.storage.local.set({ popupCapture: capture.checked }).catch(() => {}));
  groupSelect.addEventListener('change', listFolders);
  folderSelect.addEventListener('change', () => showNewFolderName(true));
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    saveTab();
  });
  for (const input of [titleInput, newFolderName]) {
    input.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      if (e.isComposing || e.keyCode === 229) return; // an IME's Enter confirms its letters, it doesn't save
      form.requestSubmit();
    });
  }
  form.hidden = false;
  listFolders();
  titleInput.focus();
  titleInput.select();
}

wsOpen.textContent = t('popupOpenTaskCards');
wsOpen.addEventListener('click', openTaskCards);
initWorkspaceCard().catch(() => { wsCard.hidden = true; }).finally(() => {
  wsOpen.hidden = done || incognito;
  $('#open-tabdial').hidden = canAdd; // the two links come in together, so neither moves the other
  wsDivider.hidden = done || !canAdd || (wsCard.hidden && wsOpen.hidden); // no orphan line when nothing sits below the form
});
