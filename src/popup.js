import { load, targetGroup } from './store.js';
import { readOnly } from './team.js';
import { t, uiLanguage, direction } from './i18n.js';

// Toolbar button: asks which group the current page goes to, with the active group marked and under Enter. With only
// one group to pick, it adds at once. The service worker does the adding (background.js), then this popup says so
// for a moment before closing. On a page a dial can't point to, it says so instead of closing silently.
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const state = await load();
document.documentElement.lang = uiLanguage();
document.documentElement.dir = direction();
document.documentElement.dataset.theme = state.settings.theme || ''; // light or dark as picked in Settings
const groups = state.groups.filter((g) => !readOnly(state, g));
const $ = (sel) => document.querySelector(sel);
async function add(groupId) {
  $('#groups').inert = true; // one click, one dial
  try {
    await chrome.runtime.sendMessage({ addTab: tab, groupId });
  } catch {
    window.close();
    return;
  }
  $('#title').hidden = true;
  $('#groups').hidden = true;
  $('#added').textContent = t('popupAdded', targetGroup(state, groupId).name);
  $('#added').hidden = false;
  setTimeout(() => window.close(), 1200);
}

if (!/^https?:/.test(tab?.url)) {
  $('#title').hidden = true;
  $('#groups').hidden = true;
  $('#cant-add').textContent = t('popupCantAdd');
  $('#cant-add').hidden = false;
  $('#open-tabdial').textContent = t('popupOpenTabdial');
  $('#open-tabdial').hidden = false;
  $('#open-tabdial').addEventListener('click', async () => {
    await chrome.tabs.create({});
    window.close();
  });
} else if (groups.length === 1) add(groups[0].id);
else {
  $('#title').textContent = t('actionTitle');
  const active = targetGroup(state, state.activeGroup);
  for (const group of groups) {
    const button = document.createElement('button');
    button.textContent = group.name;
    button.addEventListener('click', () => add(group.id));
    $('#groups').append(button);
    if (group !== active) continue;
    button.setAttribute('aria-current', 'true');
    button.focus();
  }
}
