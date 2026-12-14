// Pure helpers for the Permissions Center (Settings › Permissions) and the opt-in AI Brief persistent page-access mode.
// Keeps browser permission state classification testable in Node without mocking DOM.
import { hostOf } from './merge.js';

export const CORE_TAB_PERMISSIONS = ['tabs', 'sessions', 'tabGroups'];
export const BRIEF_KEEP_ORIGINS = ['https://*/*', 'http://*/*'];
export const BRIEF_KEEP_PERMISSIONS = { permissions: ['scripting'], origins: BRIEF_KEEP_ORIGINS };

export const OPTIONAL_PERMISSION_ITEMS = [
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

// Classify live `chrome.permissions.getAll()` into the three tiers displayed in Settings › Permissions.
export function summarizeGrantedPermissions(all = {}, { webdavOrigin = '', byokOrigin = '' } = {}) {
  const perms = new Set(Array.isArray(all?.permissions) ? all.permissions : []);
  const origins = Array.isArray(all?.origins) ? all.origins : [];
  const optional = OPTIONAL_PERMISSION_ITEMS.map((item) => ({
    ...item,
    granted: item.permissions.every((p) => perms.has(p)),
  }));
  const seen = new Set();
  const sites = [];
  for (const origin of origins) {
    if (typeof origin !== 'string' || !origin || isWildcardOrigin(origin) || seen.has(origin)) continue;
    seen.add(origin);
    const role = origin === webdavOrigin ? 'webdav' : origin === byokOrigin ? 'byok' : 'site';
    const stripped = origin.replace(/\/\*$/, '/');
    const label = hostOf(stripped) || origin.replace(/\/\*$/, '');
    sites.push({ origin, label, role });
  }
  sites.sort((a, b) => a.label.localeCompare(b.label));
  return {
    coreGranted: CORE_TAB_PERMISSIONS.every((p) => perms.has(p)),
    optional,
    briefKeepAccess: hasBriefKeepAccess(all),
    sites,
  };
}
