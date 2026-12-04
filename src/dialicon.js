// One lookup for a site's icon source: the bundled pack first, then a sharp picture the dial already carries,
// then the browser's own icon. Nothing here is stored with the dial; the pack answer is only cached in memory.
import { uiLanguage } from './i18n.js';
import { faviconSource } from './siteicons.js';
import { packFor, normalizePackLocale } from './sitepack.js';

// chrome.i18n.getUILanguage() uses BCP 47 hyphens (zh-CN); the pack names its languages as _locales does (zh_CN).
export function packLanguage(lang = uiLanguage()) {
  return normalizePackLocale(lang);
}

const entries = new Map(); // language + address -> the pack entry or null
export function packEntry(url, lang = packLanguage()) {
  const key = `${lang}\0${url}`;
  if (!entries.has(key)) entries.set(key, packFor(url, lang));
  return entries.get(key);
}

/**
 * The picture to show for a site's icon.
 * `target` is a URL or an object with one; a sharp picture can come with it (`icon`) or through `ownIcon(url)`.
 * With `fallback: false` the browser's own icon is not wanted, so only the pack and sharp pictures answer.
 * `faviconUrl` can be the caller's cache-aware browser-icon lookup; without one, siteicons.js' plain source is used.
 */
export function iconSourceFor(target, { icon = '', ownIcon, faviconUrl, size = 64, browserIcons = true, fallback = true } = {}) {
  const url = typeof target === 'string' ? target : target?.url || '';
  const pack = packEntry(url);
  if (pack) return { url, src: chrome.runtime.getURL(pack.icon), pack, own: false };
  const own = (typeof target === 'object' && target ? target.icon || '' : '') || icon || ownIcon?.(url) || '';
  if (own) return { url, src: own, pack: null, own: true };
  const src = fallback ? (faviconUrl ? faviconUrl(url, size) : faviconSource(url, size, browserIcons)) : '';
  return { url, src, pack: null, own: false };
}
