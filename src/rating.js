// The rating prompt's rules, with no page or browser in them so the new tab page, the service worker and the unit tests share them.
// Track "moment": right after something the user has just finished (a new site, a Sort, an organized workspace), once the install
// is 3 days old with 2 active days. Track "passive": a quiet fallback for a new tab opened by a long-time user (7 days, 5 active days).
export const DAY_MS = 864e5;
export const MOMENT_MIN_INSTALL_DAYS = 3;
export const MOMENT_MIN_ACTIVE_DAYS = 2;
export const PASSIVE_MIN_INSTALL_DAYS = 7;
export const PASSIVE_MIN_ACTIVE_DAYS = 5;
export const PASSIVE_DELAY_MS = 1800;
export const IMPRESSION_COOLDOWN_MS = 24 * 3600_000;
export const LATER_SNOOZE_DAYS = 14;
export const CLOSE_SNOOZE_DAYS = 30;
export const MAX_DISMISSALS = 2;
export const PENDING_MOMENT_TTL_MS = 7 * DAY_MS;
export const ACTIVE_DAYS_CAP = 30;
export const JUMP_TIP_MAX_SHOWN = 3;
export const SHARP_TIP_MAX_SHOWN = 3;

// A delay a test page may shorten with a window global; anything but a non-negative number is the real one.
export const overrideMs = (override, fallback) => (typeof override === 'number' && override >= 0 ? override : fallback);

const pad = (n) => String(n).padStart(2, '0');
export function localDayKey(now = Date.now()) {
  const d = new Date(now);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

// The days (local dates) the user opened or used Tabdial: unique, ascending, the latest 30.
export function recordActiveDay(activeDays, now = Date.now()) {
  const given = Array.isArray(activeDays) ? activeDays : [];
  const days = [...new Set(given.filter((d) => typeof d === 'string' && DAY_KEY.test(d)))].sort();
  const today = localDayKey(now);
  if (!days.includes(today)) days.push(today);
  const kept = days.sort().slice(-ACTIVE_DAYS_CAP);
  return { activeDays: kept, changed: kept.length !== given.length || kept.some((d, i) => d !== given[i]) };
}

export function hasFreshPendingMoment(pendingAt, now = Date.now()) {
  return typeof pendingAt === 'number' && pendingAt > 0 && now >= pendingAt && now - pendingAt <= PENDING_MOMENT_TTL_MS;
}

// A moment saved after this new tab page already opened belongs to the next new tab page, never interrupting this one.
export function classifyPendingMoment(pendingAt, pageOpenedAt, now = Date.now()) {
  if (pendingAt === undefined) return 'none';
  if (typeof pendingAt === 'number' && pendingAt > pageOpenedAt && pendingAt <= now + 60_000) return 'later';
  return hasFreshPendingMoment(pendingAt, now) ? 'ask' : 'drop';
}

export function canPromptRating({
  mode = 'moment', now = Date.now(), installedAt = 0, activeDays = [], dialsCount = 0, stacksCount = 0,
  ratingPromptDone = false, ratingPromptCount = 0, ratingSnoozeUntil = 0, ratingLastShownAt = 0,
} = {}) {
  if (ratingPromptDone || (ratingPromptCount || 0) >= MAX_DISMISSALS || now < (ratingSnoozeUntil || 0)) return false;
  if ((dialsCount || 0) < 3 && (stacksCount || 0) === 0) return false;
  if (!installedAt || installedAt <= 0) return false;
  const activeCount = Array.isArray(activeDays) ? new Set(activeDays.filter((d) => typeof d === 'string' && d)).size : 0;
  if (mode === 'moment') return now - installedAt >= MOMENT_MIN_INSTALL_DAYS * DAY_MS && activeCount >= MOMENT_MIN_ACTIVE_DAYS;
  if (mode === 'passive') {
    return now - installedAt >= PASSIVE_MIN_INSTALL_DAYS * DAY_MS && activeCount >= PASSIVE_MIN_ACTIVE_DAYS
      && now - (ratingLastShownAt || 0) >= IMPRESSION_COOLDOWN_MS;
  }
  return false;
}

// Another chance after `days`; the second dismissal ends it.
export function nextSnoozeState(currentCount = 0, days = CLOSE_SNOOZE_DAYS, now = Date.now()) {
  const next = (currentCount || 0) + 1;
  return { ratingSnoozeUntil: now + days * DAY_MS, ratingPromptCount: next, ...(next >= MAX_DISMISSALS && { ratingPromptDone: true }) };
}

export const shouldRetireJumpTip = (shownCount = 0) => (shownCount || 0) >= JUMP_TIP_MAX_SHOWN;
export const shouldRetireSharpTip = (shownCount = 0) => (shownCount || 0) >= SHARP_TIP_MAX_SHOWN;

// Rate on the store Tabdial came from (Edge can also install from the Chrome Web Store); the store sets update_url.
// Firefox: the listing's slug is "tabdial" on addons.mozilla.org, and the stars are on the listing: its /reviews/ page only lists.
export function storeReviewUrl({ protocol = '', updateUrl = '', id = '' } = {}) {
  if (protocol === 'moz-extension:') return 'https://addons.mozilla.org/firefox/addon/tabdial/';
  return /edge\.microsoft\.com/.test(updateUrl) ? `https://microsoftedge.microsoft.com/addons/detail/${id}`
    : `https://chromewebstore.google.com/detail/${id}/reviews`;
}

export const feedbackPageUrl = (version = '', from = '') => {
  const query = [version && `v=${encodeURIComponent(version)}`, from && `from=${encodeURIComponent(from)}`].filter(Boolean).join('&');
  return `https://nexuscortex.dev/tabdial/feedback/${query && `?${query}`}`;
};
