// First-run onboarding, kept DOM-free so the state machine and tab filters can be tested directly.
import { urlKey } from './merge.js';
import { isCapturableTab } from './stacks.js';

export function browserOf({ runtimeUrl, brands = [], userAgent = '' }) {
  if (runtimeUrl.startsWith('moz-extension:')) return 'firefox';
  if (brands.some((b) => b?.brand === 'Microsoft Edge') || userAgent.includes('Edg/')) return 'edge';
  return 'chrome';
}

export function platformOf(userAgentDataPlatform, navigatorPlatform) {
  const platform = (userAgentDataPlatform || navigatorPlatform || '').toLowerCase();
  if (platform.includes('win')) return 'windows';
  if (platform.includes('mac')) return 'macos';
  if (platform.includes('chromeos') || platform.includes('chrome os') || platform.includes('cros')) return 'chromeos';
  if (platform.includes('linux')) return 'linux';
  return 'unknown';
}

const KEEP_BUTTON_KEYS = { chrome: 'chromeKeepBtn', edge: 'edgeKeepBtn', firefox: 'firefoxKeepBtn' };
export const keepButtonKey = (browser) => KEEP_BUTTON_KEYS[browser] || KEEP_BUTTON_KEYS.chrome;

export const keepTipPlacement = (browser) => (browser === 'firefox' ? 'top-center' : 'top-end');

// pending: the install tab is open and no real new tab has asked yet; shown: one real new tab showed the tip;
// done: the tip was closed, a second real new tab came, or the browser never asks (Chrome on Linux).
export function resolveKeepConfirm({ state, isInstallTab, browser, platform }) {
  if (state !== 'pending' && state !== 'shown') return { show: false, nextState: null, showPrivateNote: false };
  if (isInstallTab === true) return { show: false, nextState: null, showPrivateNote: false };
  if (state === 'shown') return { show: false, nextState: 'done', showPrivateNote: false };
  if (browser === 'chrome' && platform === 'linux') return { show: false, nextState: 'done', showPrivateNote: false };
  return { show: true, nextState: 'shown', showPrivateNote: browser === 'firefox' };
}

export function isExtensionStoreUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase();
  const path = url.pathname.toLowerCase();
  if (host === 'chromewebstore.google.com' || host === 'addons.mozilla.org') return true;
  if (host === 'chrome.google.com' && path.startsWith('/webstore')) return true;
  if (host === 'microsoftedge.microsoft.com' && path.startsWith('/addons')) return true;
  return false;
}

export const FIRST_RUN_ORGANIZE_MIN = 3;

// Capturable web tabs except the extension stores themselves, canonical-address duplicates counted once.
export function firstRunOrganizableTabs(tabs, currentTabId) {
  const seen = new Set();
  const out = [];
  for (const tab of Array.isArray(tabs) ? tabs : []) {
    if (!isCapturableTab(tab, currentTabId) || isExtensionStoreUrl(tab.url)) continue;
    const key = urlKey(tab.url);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tab);
  }
  return out;
}
