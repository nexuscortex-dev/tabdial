import { dialsOf, normalizeUrl } from './merge.js';

export const MAX_SESSIONS = 20;
export const MAX_SESSION_TABS = 60;

const isObject = (value) => value && typeof value === 'object' && !Array.isArray(value);
const validId = (id) => typeof id === 'string' && id.length <= 64;
const onlyKeys = (value, keys) => Object.keys(value).every((key) => keys.includes(key));

const webUrl = (raw) => {
  if (typeof raw !== 'string') return '';
  const url = normalizeUrl(raw);
  if (!url) return '';
  try {
    return ['http:', 'https:'].includes(new URL(url).protocol) ? url : '';
  } catch {
    return '';
  }
};

const validTab = (tab) => isObject(tab) && onlyKeys(tab, ['url', 'title']) && !!webUrl(tab.url) && typeof tab.title === 'string' && tab.title.length <= 200;

export function validSession(session) {
  return Boolean(isObject(session) && onlyKeys(session, ['id', 'name', 'at', 'tabs'])
    && validId(session.id)
    && typeof session.name === 'string' && session.name.length >= 1 && session.name.length <= 60
    && Number.isFinite(session.at)
    && Array.isArray(session.tabs) && session.tabs.length >= 1 && session.tabs.length <= MAX_SESSION_TABS
    && session.tabs.every(validTab));
}

export function validSessions(list) {
  return Array.isArray(list) && list.length <= MAX_SESSIONS && list.every(validSession);
}

export function captureSession(tabs, { id, name, now = Date.now() } = {}) {
  const seen = new Set();
  const captured = [];
  for (const tab of Array.isArray(tabs) ? tabs : []) {
    const url = tab?.incognito === true ? '' : webUrl(tab?.url);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const title = typeof tab?.title === 'string' ? tab.title : '';
    captured.push({ url, title: (title || new URL(url).hostname).slice(0, 200) });
    if (captured.length >= MAX_SESSION_TABS) break;
  }
  return captured.length ? { id, name, at: now, tabs: captured } : null;
}

export function addSession(list, session) {
  return [session, ...(Array.isArray(list) ? list : []).filter((item) => item.id !== session.id)].slice(0, MAX_SESSIONS);
}

export function renameSession(list, id, name) {
  return (Array.isArray(list) ? list : []).map((session) => (session.id === id ? { ...session, name } : session));
}

export function removeSession(list, id) {
  return (Array.isArray(list) ? list : []).filter((session) => session.id !== id);
}

export function urlsFromGroupOrFolder(item) {
  const seen = new Set();
  const urls = [];
  for (const dial of dialsOf(item)) {
    const url = webUrl(dial.url);
    if (!url || seen.has(url)) continue;
    seen.add(url);
    urls.push(url);
  }
  return urls;
}
