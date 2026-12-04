// The page background.js opens once, when Tabdial is installed. Before the first new tab it shows how Chrome, Edge
// and Firefox each ask whether to keep the new tab page, and offers to start with the browser's most visited sites.
// In Firefox the page also says how to let Tabdial run in private windows.
import { t, plural, uiLanguage, direction } from './i18n.js';
import { load, save, targetGroup, readMostVisited, addSites, loadSaved } from './store.js';
import { dialsOf, sameUrl } from './merge.js';
import { pickSites } from './picksites.js';
import { iconSourceFor } from './dialicon.js';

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

// Chrome's own dialog puts its default button first only on Windows. A right-to-left interface mirrors the whole picture.
export function chromeButtonOrder(platform, dir = 'ltr') {
  const order = platform === 'windows' ? ['revert', 'keep'] : ['keep', 'revert'];
  return dir === 'rtl' ? order.reverse() : order;
}

const ASK_BUTTONS = {
  chrome: ['chromeKeepBtn', 'chromeRevertBtn'],
  edge: ['edgeKeepBtn', 'edgeRevertBtn'],
  firefox: ['firefoxKeepBtn'],
};
export const askButtonKeys = (browser) => ASK_BUTTONS[browser] || ASK_BUTTONS.chrome;

export function mostVisitedOutcome(added, groupHasDials) {
  if (added === null) return { key: 'mostVisitedDenied', done: false };
  if (added > 0) return { key: 'addedSites', count: added, done: true };
  return { key: groupHasDials ? 'mostVisitedAlreadyHere' : 'mostVisitedNone', done: false };
}

if (typeof document !== 'undefined') start();

function start() {
  const dir = direction();
  document.documentElement.lang = uiLanguage();
  document.documentElement.dir = dir;
  document.title = t('installedTitle');
  for (const el of document.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);

  const browser = browserOf({
    runtimeUrl: chrome.runtime.getURL(''),
    brands: navigator.userAgentData?.brands || [],
    userAgent: navigator.userAgent,
  });
  const platform = platformOf(navigator.userAgentData?.platform, navigator.platform);

  // The shortcut isolated from the text around it (U+2068…U+2069), so a right-to-left language keeps it ⌘T, not T⌘.
  const shortcut = platform === 'macos' ? '⌘T' : 'Ctrl+T';
  document.querySelector('#installed-text').textContent = t('installedText', `\u2068${shortcut}\u2069`);

  showAsk(browser, platform, dir);
  document.querySelector('#private').hidden = browser !== 'firefox';
  document.querySelector('#open').addEventListener('click', () => chrome.tabs.create({}));
  fillMostVisited();
}

function showAsk(browser, platform, dir) {
  const ask = document.querySelector('#ask');
  const [keepKey, revertKey] = askButtonKeys(browser);
  const edgeText = document.querySelector('#ask-edge-text');
  if (browser === 'firefox') document.querySelector('#ask-text').textContent = t('askTextKeepOnly', t(keepKey));
  else {
    document.querySelector('#ask-text').textContent = t('askText', t(keepKey), t(revertKey));
    if (browser === 'edge') {
      edgeText.textContent = t('askEdgeTurnedOff', t('edgeTurnOnBtn'));
      edgeText.hidden = false;
    }
  }
  if (browser === 'chrome' && platform === 'linux') return; // Chrome doesn't ask this on Linux.

  ask.hidden = false;
  const figure = document.querySelector('#ask-figure');
  figure.toggleAttribute('hidden', browser !== 'chrome');
  if (browser !== 'chrome') return;

  const order = chromeButtonOrder(platform, dir);
  const keep = document.querySelector('#ask-keep');
  const revert = document.querySelector('#ask-revert');
  keep.style.order = order.indexOf('keep');
  revert.style.order = order.indexOf('revert');
  keep.classList.toggle('note-first', order[0] === 'keep');
}

function fillMostVisited() {
  const button = document.querySelector('#fill-button');
  const picker = document.querySelector('#fill-picker');
  const status = document.querySelector('#fill-status');
  let state = null;
  let groupId = null;
  let busy = false;
  let reloadWhenIdle = false;
  let refreshChain = Promise.resolve();

  // Refreshes one after another: a storage change while one load is still merging sync doesn't start a second one.
  function refreshState() {
    const run = refreshChain.then(() => load());
    refreshChain = run.catch(() => {});
    return run.then((loaded) => {
      state = loaded;
      groupId = loaded.activeGroup || loaded.groups[0].id;
      return loaded;
    });
  }

  const enable = () => {
    if (!busy && state && !button.classList.contains('done')) button.disabled = false;
  };
  const refreshAndEnable = () => {
    button.disabled = true; // never let a click use the state the change just made stale
    return refreshState().then(enable, (err) => {
      status.textContent = t('mostVisitedFailed', err.message);
      button.disabled = true;
    });
  };
  refreshAndEnable();

  // The install page can stay open while the user tries a first new tab. Take in what that tab (or the toolbar
  // button) changed, rather than writing this page's first empty state back over it.
  const stateChanged = () => {
    if (busy) reloadWhenIdle = true;
    else refreshAndEnable();
  };
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'sync') { // another computer's list, as newtab.js hears it
      if (Object.keys(changes).some((key) => key !== 'teams' && key !== 'purchaseId' && key !== 'syncCode')) stateChanged();
      return;
    }
    if (area !== 'local' || !changes.tabdial) return;
    const rev = changes.tabdial.newValue?.rev;
    if (rev && (rev === state?.rev || loadSaved(rev))) return; // this page's own save, or one its load made
    stateChanged();
  });

  button.addEventListener('click', () => {
    if (!state || busy) return;
    const workingState = state;
    const workingGroupId = groupId;
    const reading = readMostVisited(); // first: it asks for a permission within this click
    busy = true;
    button.disabled = true;
    button.hidden = true;
    status.textContent = '';
    finishReading(reading, workingState, workingGroupId);
  });

  async function finishReading(reading, workingState, workingGroupId) {
    let done = false;
    try {
      const sites = await reading;
      if (sites === null) {
        status.textContent = t('mostVisitedDenied');
        button.classList.remove('done');
      } else if (!sites.length) {
        status.textContent = t('mostVisitedNone');
        button.classList.remove('done');
      } else {
        const group = targetGroup(workingState, workingGroupId);
        const existing = group ? dialsOf(group) : [];
        const fresh = sites.filter((site) => !existing.some((dial) => sameUrl(dial.url, site.url)));
        if (!fresh.length) {
          const outcome = mostVisitedOutcome(0, existing.length > 0);
          status.textContent = t(outcome.key);
          done = outcome.done;
          button.classList.toggle('done', done);
        } else {
          const browserIcons = chrome.runtime.getManifest().permissions.includes('favicon');
          const picked = await pickSites(picker, fresh, { iconFor: (url) => iconSourceFor(url, { browserIcons }).src });
          if (picked !== null) {
            const added = addSites(workingState, workingGroupId, picked);
            if (added > 0) await save(workingState);
            const target = targetGroup(workingState, workingGroupId);
            const outcome = mostVisitedOutcome(added, dialsOf(target).length > 0);
            status.textContent = outcome.key === 'addedSites' ? t('addedSites', plural(outcome.count, 'nSites')) : t(outcome.key);
            done = outcome.done;
            button.classList.toggle('done', done);
          }
        }
      }
    } catch (err) {
      status.textContent = t('mostVisitedFailed', err.message);
      button.classList.remove('done');
      // Sites may already be in the failed in-memory save. Start again from storage so a retry can really add them.
      try { await refreshState(); } catch { busy = false; button.hidden = false; return; }
    }
    busy = false;
    button.hidden = false;
    if (reloadWhenIdle) {
      reloadWhenIdle = false;
      refreshAndEnable();
    } else if (!done) {
      enable();
      button.focus();
    }
  }
}
