// Thumbnails: a screenshot of a page, cropped to the tile's 16:10 and kept small; and batch capture of the
// thumbnails dials still lack. The batch opens one small window of its own and reuses a small pool of tabs inside it,
// so the user's tabs are never touched. The host permission it needs is optional, asked for by the click that starts
// it (newtab.js), and given back here when it ends, whatever happened.
export async function shrinkShot(dataUrl) {
  const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
  const width = 640;
  const height = Math.round(width * 10 / 16);
  const canvas = new OffscreenCanvas(width, height);
  // Crop to the top 16:10 of the page, scaled to the tile size.
  const srcH = Math.min(bitmap.height, Math.round(bitmap.width * 10 / 16));
  canvas.getContext('2d').drawImage(bitmap, 0, 0, bitmap.width, srcH, 0, 0, width, height);
  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.8 });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:image/jpeg;base64,${btoa(bin)}`;
}

// activeTab lets the toolbar button screenshot the visible tab; shrink it so storage stays small.
export async function captureTab(tab) {
  return shrinkShot(await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 80 }));
}

export const missingThumbs = (dials) => dials.filter((d) => !d.image && !d.pic && /^https?:/.test(d.url || ''));

const abortError = () => Object.assign(new Error('The batch capture was cancelled.'), { name: 'AbortError' });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sleepAbort = (ms, signal) => {
  if (ms <= 0) return Promise.resolve();
  if (signal?.aborted) return Promise.reject(abortError());
  if (!signal) return sleep(ms);
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal.addEventListener('abort', onAbort, { once: true });
  });
};
const isWebUrl = (url) => /^https?:/.test(url || '');

// Returns true when the top 16:10 viewport looks nearly uniform (e.g. a blank white screen or tiny spinner before
// an SPA or lazy-rendered tab finishes painting). Gracefully returns false under unit-test mocks without getImageData.
async function isBlankShot(dataUrl) {
  try {
    const bitmap = await createImageBitmap(await (await fetch(dataUrl)).blob());
    try {
      const w = 32;
      const h = 20;
      const canvas = new OffscreenCanvas(w, h);
      const ctx = canvas.getContext('2d');
      if (typeof ctx?.getImageData !== 'function') return false;
      const srcH = Math.min(bitmap.height, Math.round(bitmap.width * 10 / 16));
      ctx.drawImage(bitmap, 0, 0, bitmap.width, srcH, 0, 0, w, h);
      const { data } = ctx.getImageData(0, 0, w, h);
      const r0 = data[0];
      const g0 = data[1];
      const b0 = data[2];
      let diff = 0;
      for (let i = 4; i < data.length; i += 4) {
        if (Math.abs(data[i] - r0) > 10 || Math.abs(data[i + 1] - g0) > 10 || Math.abs(data[i + 2] - b0) > 10) {
          diff += 1;
        }
      }
      return diff < Math.ceil(w * h * 0.02);
    } finally {
      bitmap.close?.();
    }
  } catch {
    return false;
  }
}

// The batch opens dials in a window of its own, which activeTab never covers, and captureVisibleTab accepts no host
// permission but <all_urls> (Chromium's CanCaptureVisiblePage, Firefox's ext-tabs.js): https://*/* plus http://*/*
// fails with "Either the '<all_urls>' or 'activeTab' permission is required".
export const HOSTS = ['<all_urls>'];

// Captures the dials missingThumbs picks using a small pool of tabs inside one temporary window.
// `onShot(dial, dataUrl)` is awaited per dial (callers may chain saves asynchronously). `onProgress` hears
// { done, total, captured, failed, dial, error } after each try. Returns { captured, failed, cancelled }.
export async function captureBatch(
  dials,
  {
    onProgress,
    onShot,
    signal,
    timeoutMs = 15_000,
    settleMs = 800,
    quietMs = Math.min(600, Math.floor(timeoutMs / 4)),
    blankRetries = 2,
    blankRetryMs = 1_500,
    concurrency = 4,
    minCaptureGapMs = 550,
  } = {},
) {
  const targets = missingThumbs(dials);
  const total = targets.length;
  let captured = 0;
  let failed = 0;
  let cancelled = false;
  let win = null;
  let callerWin = null;
  const tabs = [];
  const waiters = new Map();
  const listener = (tabId, change, tabInfo) => {
    waiters.get(tabId)?.(change, tabInfo);
  };
  let listening = false;
  try {
    if (!total) return { captured, failed, cancelled };
    if (signal?.aborted) return { captured, failed, cancelled: true };

    chrome.tabs.onUpdated.addListener(listener);
    listening = true;

    const poolSize = Math.min(Math.max(1, concurrency), total);
    const usePool = poolSize > 1 && typeof chrome.tabs.create === 'function';
    callerWin = typeof chrome.windows.getCurrent === 'function'
      ? await chrome.windows.getCurrent().catch(() => null)
      : null;
    // Chromium's 'popup' windows only hold a single tab and silently route tabs.create() to another normal window;
    // use a 'normal' temporary window when pooling multiple tabs so every tab stays isolated inside win.
    // Open focused: true because on macOS a window created behind a maximized window is marked occluded by AppKit
    // and Chromium evicts its compositor surface, causing captureVisibleTab to fail with "image readback failed".
    win = await chrome.windows.create({
      url: 'about:blank',
      type: usePool ? 'normal' : 'popup',
      width: 1024,
      height: 680,
      focused: true,
    });
    tabs.push(win.tabs[0]);
    if (usePool) {
      for (let i = 1; i < poolSize; i++) {
        if (signal?.aborted) {
          cancelled = true;
          return { captured, failed, cancelled };
        }
        const extra = await chrome.tabs.create({ windowId: win.id, url: 'about:blank', active: false });
        if (extra && extra.windowId === win.id) tabs.push(extra);
      }
    }

    // Flush the initial about:blank load if the tab is still in 'loading' state, so its late 'complete'
    // event cannot race with the first real dial's load wait. Check live status first so tabs that already
    // finished during tabs.create() don't stall for 500ms waiting on an event that already fired.
    const waitBlankReady = async (tab) => {
      if (tab.status !== 'loading') return;
      let finish;
      const ready = new Promise((resolve) => { finish = resolve; });
      waiters.set(tab.id, (change, tabInfo) => {
        if (change.status === 'complete' || tabInfo?.status === 'complete') finish();
      });
      try {
        if (typeof chrome.tabs.get === 'function') {
          const live = await chrome.tabs.get(tab.id).catch(() => null);
          if (live && live.status !== 'loading') return;
        }
        await Promise.race([ready, sleepAbort(Math.min(timeoutMs, 500), signal)]);
      } finally {
        waiters.delete(tab.id);
      }
    };

    const waitTabComplete = async (tabId, maxWaitMs) => {
      if (maxWaitMs <= 0 || typeof chrome.tabs.get !== 'function') return false;
      const initial = await chrome.tabs.get(tabId).catch(() => null);
      if (!initial || initial.status !== 'loading') return false;
      let finish;
      let quietTimer = null;
      let quietToken = 0;
      let timeoutTimer = null;
      const clearTimers = () => {
        quietToken += 1;
        if (quietTimer) { clearTimeout(quietTimer); quietTimer = null; }
        if (timeoutTimer) { clearTimeout(timeoutTimer); timeoutTimer = null; }
      };
      const done = new Promise((resolve) => { finish = resolve; });
      const scheduleFinish = () => {
        if (quietTimer) clearTimeout(quietTimer);
        const token = ++quietToken;
        const check = async () => {
          quietTimer = null;
          if (token !== quietToken) return;
          const live = await chrome.tabs.get(tabId).catch(() => null);
          if (token !== quietToken || live?.status === 'loading') return;
          finish(true);
        };
        if (quietMs <= 0) check();
        else quietTimer = setTimeout(check, quietMs);
      };
      waiters.set(tabId, (change, tabInfo) => {
        if (change.status === 'loading' || tabInfo?.status === 'loading') {
          quietToken += 1;
          if (quietTimer) { clearTimeout(quietTimer); quietTimer = null; }
          return;
        }
        if (change.status === 'complete') scheduleFinish();
      });
      let onAbort;
      const aborted = signal && new Promise((_, reject) => {
        onAbort = () => reject(abortError());
        signal.addEventListener('abort', onAbort, { once: true });
      });
      const timedOut = new Promise((resolve) => {
        timeoutTimer = setTimeout(() => resolve(false), maxWaitMs);
      });
      try {
        const recheck = await chrome.tabs.get(tabId).catch(() => null);
        if (!recheck || recheck.status !== 'loading') return true;
        return await Promise.race([done, timedOut, ...(aborted ? [aborted] : [])]);
      } finally {
        clearTimers();
        signal?.removeEventListener?.('abort', onAbort);
        waiters.delete(tabId);
      }
    };

    const loadInTab = async (tabId, url, prevUrl, prevTitle) => {
      let finish;
      let committed = false;
      let reachedComplete = false;
      let lastUrl = prevUrl;
      let lastTitle = prevTitle;
      let quietTimer = null;
      let quietToken = 0;
      let timeoutTimer = null;
      const clearTimers = () => {
        quietToken += 1;
        if (quietTimer) { clearTimeout(quietTimer); quietTimer = null; }
        if (timeoutTimer) { clearTimeout(timeoutTimer); timeoutTimer = null; }
      };
      const complete = new Promise((resolve) => { finish = resolve; });
      const scheduleQuietFinish = () => {
        if (quietTimer) clearTimeout(quietTimer);
        const token = ++quietToken;
        const check = async () => {
          quietTimer = null;
          if (token !== quietToken || !reachedComplete) return;
          if (typeof chrome.tabs.get === 'function') {
            const cur = await chrome.tabs.get(tabId).catch(() => null);
            if (token !== quietToken) return;
            if (cur?.status === 'loading') {
              // Tab resumed loading (e.g. client redirect or second stage) before the quiet window ended.
              reachedComplete = false;
              return;
            }
          }
          if (token !== quietToken) return;
          finish({ loaded: true, committed: true, url: lastUrl, title: lastTitle });
        };
        if (quietMs <= 0) check();
        else quietTimer = setTimeout(check, quietMs);
      };
      waiters.set(tabId, (change, tabInfo) => {
        const u = change.url || tabInfo?.url || '';
        // Ignore about:blank, chrome-error://, and redacted empty URLs (when "tabs" permission is not granted),
        // so initial blank completions or error pages never resolve a dial before its real URL commits.
        if (!isWebUrl(u)) return;

        const urlChanged = u !== lastUrl;
        if (u !== prevUrl) {
          committed = true;
          lastUrl = u;
        } else if (change.status === 'loading') {
          committed = true;
          lastUrl = u;
        } else if (change.title && change.title !== prevTitle) {
          committed = true;
          lastTitle = change.title;
        }
        if (change.title) lastTitle = change.title;

        // If a new load or redirect starts during the quiet window, cancel and wait for the next complete.
        if (change.status === 'loading' || tabInfo?.status === 'loading' || (reachedComplete && urlChanged)) {
          reachedComplete = false;
          quietToken += 1;
          if (quietTimer) { clearTimeout(quietTimer); quietTimer = null; }
          return;
        }
        if (change.status === 'complete' && committed) {
          reachedComplete = true;
          scheduleQuietFinish();
        }
      });
      let onAbort;
      const aborted = signal && new Promise((_, reject) => {
        onAbort = () => reject(abortError());
        signal.addEventListener('abort', onAbort, { once: true });
      });
      const timeout = new Promise((resolve) => {
        timeoutTimer = setTimeout(
          () => resolve({ loaded: reachedComplete, committed, url: lastUrl, title: lastTitle }),
          timeoutMs,
        );
      });
      try {
        const waiting = Promise.race([complete, timeout, ...(aborted ? [aborted] : [])]);
        await chrome.tabs.update(tabId, { url });
        const outcome = await waiting;
        if (!outcome.loaded && !outcome.committed && typeof chrome.tabs.get === 'function') {
          const cur = await chrome.tabs.get(tabId).catch(() => null);
          if (cur && isWebUrl(cur.url) && cur.url !== prevUrl) {
            return { loaded: false, committed: true, url: cur.url, title: cur.title || lastTitle };
          }
        }
        return outcome;
      } finally {
        clearTimers();
        signal?.removeEventListener?.('abort', onAbort);
        waiters.delete(tabId);
      }
    };

    let captureTail = Promise.resolve();
    let lastCaptureAt = 0;
    const captureExclusive = async (fn) => {
      const prev = captureTail;
      let release;
      captureTail = new Promise((resolve) => { release = resolve; });
      await prev;
      try {
        return await fn();
      } finally {
        release();
      }
    };

    const grabVisible = async () => {
      if (lastCaptureAt > 0 && minCaptureGapMs > 0) {
        const gap = minCaptureGapMs - (Date.now() - lastCaptureAt);
        if (gap > 0) await sleepAbort(gap, signal);
      }
      if (signal?.aborted) throw abortError();
      let raw;
      try {
        raw = await chrome.tabs.captureVisibleTab(win.id, { format: 'jpeg', quality: 80 });
      } catch (capErr) {
        // Newly activated or occluded tabs on macOS can reject with image readback failed until the window is
        // visible and the GPU compositor commits a frame; bring win forward, wait one settle interval and retry.
        if (!/readback/i.test(capErr?.message || '')) throw capErr;
        if (typeof chrome.windows.update === 'function') {
          await chrome.windows.update(win.id, { focused: true }).catch(() => {});
        }
        await sleepAbort(Math.max(settleMs, 450), signal);
        raw = await chrome.tabs.captureVisibleTab(win.id, { format: 'jpeg', quality: 80 });
      }
      lastCaptureAt = Date.now();
      return raw;
    };

    let nextIndex = 0;
    const worker = async (tab) => {
      try {
        await waitBlankReady(tab);
      } catch (err) {
        if (err?.name === 'AbortError' || signal?.aborted) {
          cancelled = true;
          return;
        }
      }
      let prevUrl = 'about:blank';
      let prevTitle = '';
      while (true) {
        if (signal?.aborted) {
          cancelled = true;
          break;
        }
        const i = nextIndex++;
        if (i >= total) break;
        const dial = targets[i];
        let error = null;
        let dialAborted = false;
        try {
          const outcome = await loadInTab(tab.id, dial.url, prevUrl, prevTitle);
          prevUrl = outcome.url || prevUrl;
          prevTitle = outcome.title || prevTitle;
          if (!outcome.loaded && !outcome.committed) {
            error = 'Timed out loading page';
            console.warn('[Tabdial thumbs]', dial.url, error);
            failed++;
            continue;
          }
          const { raw: shot, blank, finishedAfterActivate } = await captureExclusive(async () => {
            if (signal?.aborted) throw abortError();
            if (tabs.length > 1) await chrome.tabs.update(tab.id, { active: true });
            // Wait for any redirect or visibility-triggered load that started while queued or upon activation.
            // Skip if loadInTab already exhausted timeoutMs so a hung resource doesn't stall capture twice.
            const activeWaitMs = outcome.loaded ? Math.min(timeoutMs, 5_000) : 0;
            let finished = false;
            if (activeWaitMs > 0 && await waitTabComplete(tab.id, activeWaitMs)) finished = true;
            await sleepAbort(settleMs, signal);
            if (activeWaitMs > 0 && await waitTabComplete(tab.id, activeWaitMs)) {
              finished = true;
              await sleepAbort(settleMs, signal);
            }
            let raw = await grabVisible();
            let isBlank = await isBlankShot(raw);
            for (let attempt = 0; isBlank && attempt < blankRetries; attempt++) {
              await sleepAbort(Math.max(blankRetryMs, minCaptureGapMs), signal);
              if (activeWaitMs > 0 && await waitTabComplete(tab.id, activeWaitMs)) {
                finished = true;
                await sleepAbort(settleMs, signal);
              }
              raw = await grabVisible();
              isBlank = await isBlankShot(raw);
            }
            return { raw, blank: isBlank, finishedAfterActivate: finished };
          });
          if (signal?.aborted) {
            cancelled = true;
            dialAborted = true;
            break;
          }
          if (!outcome.loaded && !finishedAfterActivate && blank) {
            error = 'Timed out loading page';
            console.warn('[Tabdial thumbs]', dial.url, error);
            failed++;
            continue;
          }
          const image = await shrinkShot(shot);
          await onShot?.(dial, image);
          captured++;
        } catch (err) {
          if (err?.name === 'AbortError' || signal?.aborted) {
            cancelled = true;
            dialAborted = true;
            break;
          }
          error = err?.message || String(err);
          console.warn('[Tabdial thumbs]', dial.url, error);
          failed++;
        } finally {
          if (!dialAborted) {
            await onProgress?.({ done: captured + failed, total, captured, failed, dial, error });
          }
        }
      }
    };

    await Promise.all(tabs.map((tab) => worker(tab)));
    return { captured, failed, cancelled };
  } finally {
    if (listening) chrome.tabs.onUpdated.removeListener?.(listener);
    if (tabs.length && typeof chrome.tabs.remove === 'function') {
      await chrome.tabs.remove(tabs.map((t) => t.id)).catch(() => {});
    }
    if (win) await chrome.windows.remove(win.id).catch(() => {});
    if (callerWin?.id && typeof chrome.windows.update === 'function') {
      await chrome.windows.update(callerWin.id, { focused: true }).catch(() => {});
    }
    await chrome.permissions.remove({ origins: HOSTS }).catch(() => {});
  }
}
