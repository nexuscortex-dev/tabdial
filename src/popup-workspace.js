import { reclaimableWindowTabs, estimateSavedMb } from './stacks.js';

// The toolbar popup's Living Workspace shortcut. The popup hands what the user chose to the new tab page through one
// short-lived storage record (workspace.js reads it and acts within the TTL); it never asks for a permission itself.
export const POPUP_INTENT_KEY = 'tabdialPopupIntent';
export const POPUP_INTENT_TTL_MS = 20_000;
export const POPUP_ACTIONS = ['organize', 'organize_reclaim', 'brief', 'open'];

// The popup page's own tab is one of the tabs to tuck away, so no current tab is excluded; pinned, audible and
// non-web pages still are.
export function summarizePopupWorkspace({ hasTabs, windowTabs, stacks } = {}) {
  if (!hasTabs) return { hasTabs: false, count: 0, untrackedCount: 0, mb: 0, mode: 'setup' };
  const { all, untracked } = reclaimableWindowTabs(windowTabs, null, stacks);
  return { hasTabs: true, count: all.length, untrackedCount: untracked.length, mb: estimateSavedMb(all.length), mode: all.length > 0 ? 'ready' : 'empty' };
}

export function buildPopupIntent(action, windowId = null, now = Date.now()) {
  if (!POPUP_ACTIONS.includes(action)) throw new Error(`Unknown popup action: ${action}`);
  return { action, windowId: Number.isInteger(windowId) ? windowId : null, at: now };
}

export async function writePopupIntent(intent, storage = globalThis.chrome?.storage) {
  const area = storage?.session || storage?.local;
  if (!area) return false;
  await area.set({ [POPUP_INTENT_KEY]: intent });
  return true;
}

export async function launchWorkspaceIntent(action, {
  windowId = null,
  storage = globalThis.chrome?.storage,
  tabsApi = globalThis.chrome?.tabs,
  runtimeApi = globalThis.chrome?.runtime,
} = {}) {
  await writePopupIntent(buildPopupIntent(action, windowId), storage);
  const url = runtimeApi?.getURL ? runtimeApi.getURL('newtab.html') : 'newtab.html';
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
