import { load, shortTitle, targetGroup } from './store.js';
import { readOnly } from './team.js';
import { dialsOf, sameUrl } from './merge.js';
import { t, uiLanguage, direction } from './i18n.js';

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
  form.hidden = true;
  $('#added').textContent = t(known ? 'popupUpdated' : 'popupAdded', groupName(group));
  $('#added').hidden = false;
  setTimeout(() => window.close(), 1200);
}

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
