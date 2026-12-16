import { reclaimableWindowTabs, estimateSavedMb, isOwnBlankNewTabUrl } from './stacks.js';

// The toolbar popup's Living Workspace shortcut. The popup hands what the user chose to the new tab page through one
// short-lived storage record (workspace.js reads it and acts within the TTL); it never asks for a permission itself.
export const POPUP_INTENT_KEY = 'tabdialPopupIntent';
export const POPUP_INTENT_TTL_MS = 20_000;
export const POPUP_ACTIONS = ['organize', 'organize_reclaim', 'brief', 'open'];

// Shared multi-window scope summary for both the new-tab live bar (workspace.js) and the toolbar popup (popup.js).
// Decouples scope ("this window" vs "all windows") from action ("organize & reclaim" vs "organize only").
export function summarizeWindowScopes({
  hasTabs = false,
  windowTabs = [],
  allTabs = null,
  currentTabId = null,
  stacks = [],
  preferredScope = 'window',
  allowFile = false,
} = {}) {
  const emptyBucket = { untracked: [], tracked: [], all: [], count: 0, untrackedCount: 0, trackedCount: 0, mb: 0 };
  if (!hasTabs) {
    return {
      hasTabs: false,
      thisWindow: emptyBucket,
      allWindows: emptyBucket,
      windowCount: 0,
      hasOtherWindows: false,
      defaultScope: 'window',
      scope: 'window',
    };
  }
  const win = reclaimableWindowTabs(windowTabs, currentTabId, stacks, { allowFile });
  const every = allTabs ? reclaimableWindowTabs(allTabs, currentTabId, stacks, { allowFile }) : win;
  const toBucket = (bucket) => ({
    untracked: bucket.untracked,
    tracked: bucket.tracked,
    all: bucket.all,
    count: bucket.all.length,
    untrackedCount: bucket.untracked.length,
    trackedCount: bucket.tracked.length,
    mb: estimateSavedMb(bucket.all.length),
  });
  const thisWindow = toBucket(win);
  const allWindows = toBucket(every);
  const windowCount = allTabs ? new Set(every.all.map((tab) => tab.windowId)).size : Number(win.all.length > 0);
  const hasOtherWindows = allWindows.count > thisWindow.count || allWindows.untrackedCount > thisWindow.untrackedCount;
  const defaultScope = thisWindow.count === 0 && allWindows.count > 0 ? 'all' : 'window';
  const scope = preferredScope === 'all' && hasOtherWindows ? 'all'
    : preferredScope === 'window' && thisWindow.count > 0 ? 'window'
      : defaultScope;
  return {
    hasTabs: true,
    thisWindow,
    allWindows,
    windowCount,
    hasOtherWindows,
    defaultScope,
    scope,
  };
}

// The popup page's own tab is one of the tabs to tuck away, so no current tab is excluded; pinned, audible and
// non-web pages still are.
// `allTabs` (every window's tabs) adds the all-windows totals; without it they equal this window's.
export function summarizePopupWorkspace({ hasTabs, windowTabs, allTabs = null, stacks, preferredScope = 'window', allowFile = false } = {}) {
  const summary = summarizeWindowScopes({ hasTabs, windowTabs, allTabs, currentTabId: null, stacks, preferredScope, allowFile });
  if (!summary.hasTabs) {
    return {
      hasTabs: false,
      count: 0,
      untrackedCount: 0,
      mb: 0,
      mode: 'setup',
      allCount: 0,
      allMb: 0,
      windowCount: 0,
      hasOtherWindows: false,
      defaultScope: 'window',
      scope: 'window',
    };
  }
  return {
    hasTabs: true,
    count: summary.thisWindow.count,
    untrackedCount: summary.thisWindow.untrackedCount,
    mb: summary.thisWindow.mb,
    mode: summary.allWindows.count > 0 ? 'ready' : 'empty',
    allCount: summary.allWindows.count,
    allMb: summary.allWindows.mb,
    windowCount: summary.windowCount,
    hasOtherWindows: summary.hasOtherWindows,
    defaultScope: summary.defaultScope,
    scope: summary.scope,
  };
}

export function buildPopupIntent(action, windowId = null, now = Date.now(), { allWindows = false } = {}) {
  if (!POPUP_ACTIONS.includes(action)) throw new Error(`Unknown popup action: ${action}`);
  const intent = { action, windowId: Number.isInteger(windowId) ? windowId : null, at: now };
  return allWindows === true ? { ...intent, allWindows: true } : intent;
}

export async function writePopupIntent(intent, storage = globalThis.chrome?.storage) {
  const area = storage?.session || storage?.local;
  if (!area) return false;
  await area.set({ [POPUP_INTENT_KEY]: intent });
  return true;
}

export async function launchWorkspaceIntent(action, {
  windowId = null,
  allWindows = false,
  storage = globalThis.chrome?.storage,
  tabsApi = globalThis.chrome?.tabs,
  runtimeApi = globalThis.chrome?.runtime,
} = {}) {
  await writePopupIntent(buildPopupIntent(action, windowId, Date.now(), { allWindows }), storage);
  const url = runtimeApi?.getURL ? runtimeApi.getURL('newtab.html') : 'newtab.html';
  if (Number.isInteger(windowId) && typeof tabsApi?.query === 'function' && typeof tabsApi?.update === 'function') {
    const openTabs = await tabsApi.query({ windowId }).catch(() => []);
    const existing = (Array.isArray(openTabs) ? openTabs : [])
      .filter((tab) => Number.isInteger(tab?.id) && isOwnBlankNewTabUrl(tab.url, url) && !tab.pendingUrl)
      .sort((a, b) => (a.active ? 0 : 1) - (b.active ? 0 : 1) || (a.discarded ? 1 : 0) - (b.discarded ? 1 : 0))[0];
    if (existing) {
      try {
        await tabsApi.update(existing.id, { active: true });
        return true;
      } catch {}
    }
  }
  if (Number.isInteger(windowId)) {
    try {
      await tabsApi.create({ url, windowId });
    } catch {
      await tabsApi.create({ url });
    }
  } else {
    await tabsApi.create({ url });
  }
  return true;
}
