import { load, shortTitle, targetGroup } from './store.js';
import { readOnly } from './team.js';
import { dialsOf, sameUrl } from './merge.js';
import { t, uiLanguage, direction } from './i18n.js';
import { loadStacks, detectFileSchemeAccess } from './stacks.js';
import { summarizePopupWorkspace, launchWorkspaceIntent, markOrganizeAfterGrant, takeOrganizeAfterGrant } from './popup-workspace.js';
import { hasCoreTabs, requestCoreTabs } from './permissions-center.js';

// Toolbar button: a small form for the page's title, group, folder and thumbnail. The service worker does the adding
// (background.js), then this popup says so for a moment before closing. On a page a dial can't point to, it says so
// instead of closing silently.
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const state = await load();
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

const isFolder = (item) => Array.isArray(item.dials);
const teamName = (group) => state.teams[group.team]?.name || '';
const groupName = (group) => (group.team ? `${group.name} · ${teamName(group)}` : group.name);
const selectedGroup = () => groups.find((g) => g.id === groupSelect.value);
const duplicateIn = (group) => group && dialsOf(group).find((d) => sameUrl(d.url, tab.url));

function parentFolderOf(group, dial) {
  const walk = (items, parent) => {
    for (const item of items) {
      if (item.id === dial.id) return { folder: parent };
      if (isFolder(item)) {
        const found = walk(item.dials, item);
        if (found) return found;
      }
    }
    return null;
  };
  return walk(group.dials, null)?.folder || null;
}

function refreshDuplicate() {
  const known = duplicateIn(selectedGroup());
  already.textContent = known ? t('popupAlreadyInGroup') : '';
  already.hidden = !known;
  saveButton.textContent = t(known ? 'popupUpdate' : 'popupAdd');
  return known;
}

function folderOptions(items, path) {
  return items.filter(isFolder).flatMap((folder) => [
    new Option(path + folder.name, folder.id),
    ...folderOptions(folder.dials, `${path + folder.name} / `),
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
    ...folderOptions(group?.dials || [], ''),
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
  $('#title').hidden = true;
  wsCard.hidden = true;
  wsDivider.hidden = true;
  form.hidden = true;
  $('#added').textContent = t(known ? 'popupUpdated' : 'popupAdded', groupName(group));
  $('#added').hidden = false;
  setTimeout(() => window.close(), 1200);
}

// The Living Workspace shortcut on top. It never blocks the form below (which needs only activeTab): any failure leaves the
// card out. Without the tabs grant it counts nothing and shows only its setup button, which asks for reading tabs (one
// prompt for tabs, sessions and tabGroups, started inside the click) and then organizes this window.
const wsCard = $('#ws-card');
const wsDivider = $('#ws-divider');
const show = (sel, on = true) => { $(sel).hidden = !on; };

async function initWorkspaceCard() {
  const fileAccessProbe = detectFileSchemeAccess().catch(() => ({ allowed: false, isFirefox: false }));
  const hasTabs = Boolean(chrome.tabs?.query) && await hasCoreTabs();
  const [allTabs, { stacks }] = hasTabs
    ? await Promise.all([chrome.tabs.query({}).catch(() => []), loadStacks().catch(() => ({ stacks: [] }))])
    : [[], { stacks: [] }];
  const fileAccess = await fileAccessProbe;
  const windowTabs = !hasTabs ? [] : Number.isInteger(tab?.windowId)
    ? allTabs.filter((item) => item.windowId === tab.windowId)
    : await chrome.tabs.query({ currentWindow: true }).catch(() => []);
  const summary = summarizePopupWorkspace({ hasTabs, windowTabs, allTabs, stacks, allowFile: fileAccess.allowed === true });
  const { mode, count, mb, allCount, allMb, windowCount, hasOtherWindows } = summary;
  const showScope = mode === 'ready' && hasOtherWindows;
  let activeScope = summary.defaultScope;
  const allMeta = t('popupAllWindowsMeta', String(allCount), String(windowCount));
  const renderScope = () => {
    const all = activeScope === 'all';
    $('#ws-scope-window').setAttribute('aria-pressed', String(!all));
    $('#ws-scope-all').setAttribute('aria-pressed', String(all));
    $('#ws-scope-window').disabled = count === 0;
    $('#ws-badge').textContent = all ? t('popupWorkspaceMeta', String(allCount), `~${allMb}`) : t('popupWorkspaceMeta', String(count), `~${mb}`);
    if (all) $('#ws-badge').title = allMeta;
    else $('#ws-badge').removeAttribute('title');
  };
  $('#ws-title').textContent = t('popupWorkspaceTitle');
  if (mode === 'ready') {
    $('#ws-organize-reclaim').textContent = t('organizeAndReclaim');
    $('#ws-organize').textContent = t('organizeOnly');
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
    $('#ws-open').textContent = t('popupOpenTaskCards');
  }
  show('#ws-badge', mode === 'ready');
  show('#ws-sub', mode !== 'ready');
  show('#ws-organize-reclaim', mode === 'ready');
  show('#ws-sub-actions', mode === 'ready');
  show('#ws-scope', showScope);
  show('#ws-setup', mode === 'setup');
  show('#ws-open', mode === 'empty');
  const windowId = Number.isInteger(tab?.windowId) ? tab.windowId : null;
  const wire = (sel, action, scoped = true) => $(sel).addEventListener('click', async () => {
    const buttons = wsCard.querySelectorAll('button');
    for (const button of buttons) button.disabled = true; // one click, one launch
    try {
      await launchWorkspaceIntent(action, { windowId, allWindows: scoped && activeScope === 'all' });
    } catch {
      for (const button of buttons) button.disabled = false;
      if (mode === 'ready') renderScope();
      return;
    }
    window.close();
  });
  wire('#ws-organize-reclaim', 'organize_reclaim');
  wire('#ws-organize', 'organize');
  wire('#ws-brief', 'brief');
  $('#ws-setup').addEventListener('click', () => {
    const asked = requestCoreTabs(); // first: within the click, before any await
    markOrganizeAfterGrant(windowId); // the prompt usually closes this popup: the background then organizes on the grant
    const buttons = wsCard.querySelectorAll('button');
    for (const button of buttons) button.disabled = true;
    // The background alone organizes (on permissions.onAdded), so a popup that survives the prompt never does it twice.
    asked.then((granted) => {
      if (granted) return window.close();
      takeOrganizeAfterGrant(); // refused: drop the mark, so a later grant from elsewhere organizes nothing
      for (const button of buttons) button.disabled = false; // stay, ask nothing more on its own
    }).catch(() => {});
  });
  wire('#ws-open', 'open', false);
  wsCard.hidden = false;
  wsDivider.hidden = false;
}

await initWorkspaceCard().catch(() => { wsCard.hidden = true; wsDivider.hidden = true; });

if (!/^https?:/.test(tab?.url)) {
  $('#cant-add').textContent = t('popupCantAdd');
  $('#cant-add').hidden = false;
  $('#open-tabdial').textContent = t('popupOpenTabdial');
  $('#open-tabdial').hidden = false;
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
  const { popupCapture } = await chrome.storage.local.get('popupCapture');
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
