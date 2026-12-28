// Helpers for the Permissions Center (Settings › Permissions), the one shared request for reading tabs, and the opt-in AI
// Brief persistent page-access mode. Keeps browser permission state classification testable in Node without mocking DOM.
import { hostOf } from './merge.js';

export const CORE_TAB_PERMISSIONS = ['tabs', 'sessions', 'tabGroups'];
export const BRIEF_KEEP_ORIGINS = ['https://*/*', 'http://*/*'];
export const BRIEF_KEEP_PERMISSIONS = { permissions: ['scripting'], origins: BRIEF_KEEP_ORIGINS };

// Reading tabs (open tabs, recently closed ones and native tab groups) is optional and always asked as one: a single browser
// prompt, started from a click, the first time any tab feature is used. Only the background never asks.
export function requestCoreTabs() {
  let asked;
  try {
    asked = chrome.permissions.request({ permissions: CORE_TAB_PERMISSIONS }); // first: callers run this inside the click
  } catch {
    try {
      asked = chrome.permissions.request({ permissions: ['tabs'] }); // a browser without the Sessions or Tab Groups API
    } catch {
      asked = false;
    }
  }
  return Promise.resolve(asked).then((granted) => granted === true, () => false);
}

// The same prompt plus one site's access (the user's own AI server), for a click that needs both: a browser shows one
// permission prompt per click and refuses a second request, so the two are asked together or not at all.
export function requestCoreTabsWithOrigin(originPattern) {
  if (!originPattern) return requestCoreTabs();
  let asked;
  try {
    asked = chrome.permissions.request({ permissions: CORE_TAB_PERMISSIONS, origins: [originPattern] });
  } catch {
    asked = false;
  }
  return Promise.resolve(asked).then((granted) => granted === true, () => false);
}

// Whether tabs may be read now. `tabs` alone decides: without it the Tabs API still answers, but with no addresses or titles.
export async function hasCoreTabs() {
  try {
    return await chrome.permissions.contains({ permissions: ['tabs'] }) === true;
  } catch {
    return false;
  }
}

// Whether native browser tab grouping can run right now: both APIs must exist and `tabs` + `tabGroups` must be granted.
export async function hasTabGroups(chromeApi = globalThis.chrome) {
  if (typeof chromeApi?.tabs?.group !== 'function' || typeof chromeApi?.tabGroups?.update !== 'function') return false;
  try {
    return await chromeApi?.permissions?.contains?.({ permissions: ['tabs', 'tabGroups'] }) === true;
  } catch {
    return false;
  }
}

export const OPTIONAL_PERMISSION_ITEMS = [
  { id: 'tabs', permissions: CORE_TAB_PERMISSIONS, titleKey: 'permCoreTabsTitle', descKey: 'permCoreTabsDesc' },
  { id: 'bookmarks', permissions: ['bookmarks'], titleKey: 'bookmarks', descKey: 'permBookmarksDesc' },
  { id: 'history', permissions: ['history'], titleKey: 'history', descKey: 'permHistoryDesc' },
  { id: 'management', permissions: ['management'], titleKey: 'extensions', descKey: 'permManagementDesc' },
  { id: 'notifications', permissions: ['notifications'], titleKey: 'permNotificationsTitle', descKey: 'permNotificationsDesc' },
];

const WILDCARD_ORIGINS = new Set(['<all_urls>', 'https://*/*', 'http://*/*', '*://*/*']);
export const isWildcardOrigin = (origin) => typeof origin === 'string' && WILDCARD_ORIGINS.has(origin);

export function hasBriefKeepAccess(all = {}) {
  const perms = new Set(Array.isArray(all?.permissions) ? all.permissions : []);
  const origins = new Set(Array.isArray(all?.origins) ? all.origins : []);
  return perms.has('scripting') && origins.has('https://*/*') && origins.has('http://*/*');
}

// Classify live `chrome.permissions.getAll()` into the optional features and website access shown in Settings › Permissions.
export function summarizeGrantedPermissions(all = {}, { webdavOrigin = '', byokOrigin = '', suggestOrigins = [] } = {}) {
  const perms = new Set(Array.isArray(all?.permissions) ? all.permissions : []);
  const origins = Array.isArray(all?.origins) ? all.origins : [];
  const suggestSet = new Set(Array.isArray(suggestOrigins) ? suggestOrigins : []);
  const optional = OPTIONAL_PERMISSION_ITEMS.map((item) => ({
    ...item,
    granted: item.id === 'tabs' ? perms.has('tabs') : item.permissions.every((p) => perms.has(p)), // tabs decides, as hasCoreTabs
  }));
  const seen = new Set();
  const sites = [];
  for (const origin of origins) {
    if (typeof origin !== 'string' || !origin || isWildcardOrigin(origin) || seen.has(origin)) continue;
    seen.add(origin);
    const role = origin === webdavOrigin ? 'webdav' : origin === byokOrigin ? 'byok' : suggestSet.has(origin) ? 'suggest' : 'site';
    const stripped = origin.replace(/\/\*$/, '/');
    const label = hostOf(stripped) || origin.replace(/\/\*$/, '');
    sites.push({ origin, label, role });
  }
  sites.sort((a, b) => a.label.localeCompare(b.label));
  return {
    optional,
    briefKeepAccess: hasBriefKeepAccess(all),
    sites,
  };
}
