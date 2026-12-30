export const WHATS_NEW_ID = 'living-workspace-1';

export const WHATS_NEW_BEATS = Object.freeze([0, 5.5, 10]);

export const WHATS_NEW_VIDEO_BASE = 'https://nexuscortex.dev/tabdial/whatsnew/';
export const WHATS_NEW_VIDEO_VERSION = 'v2';
export const WHATS_NEW_REMOTE_LANGS = Object.freeze(['en', 'zh', 'ru', 'ja', 'de']);

const WHATS_NEW_FALLBACK_POSTER = 'whatsnew/demo-en-poster.webp';

export function shouldShowWhatsNew(stored) {
  return Boolean(stored && stored.whatsNewPending === WHATS_NEW_ID && stored.whatsNewSeen !== WHATS_NEW_ID);
}

// How often this notice has been shown, from what is stored (`whatsNewShown`: { id, count }): another notice's count isn't its own.
export const WHATS_NEW_MAX_SHOWN = 3;
export const whatsNewShownCount = (shown) => (shown?.id === WHATS_NEW_ID && Number.isInteger(shown.count) ? shown.count : 0);
export const shouldRetireWhatsNew = (shownCount = 0) => (shownCount || 0) >= WHATS_NEW_MAX_SHOWN;

// Every language's video comes from the site; only the English still is packaged, for when nothing loads.
export function whatsNewVideoFor(lang) {
  const language = String(lang || '').toLowerCase();
  const found = WHATS_NEW_REMOTE_LANGS.find((item) => language.startsWith(item)) || 'en';
  const base = `${WHATS_NEW_VIDEO_BASE}${WHATS_NEW_VIDEO_VERSION}-`;
  return {
    lang: found,
    src: `${base}${found}.webm`,
    poster: `${base}${found}-poster.webp`,
    fallbackSrc: found === 'en' ? '' : `${base}en.webm`,
    fallbackPoster: WHATS_NEW_FALLBACK_POSTER,
    remote: true,
  };
}

const clamp01 = (value) => Math.min(1, Math.max(0, value));

export function whatsNewStepAt(currentTime, duration, beats = WHATS_NEW_BEATS) {
  const starts = (Array.isArray(beats) ? beats : WHATS_NEW_BEATS)
    .map((beat) => Number(beat))
    .filter((beat) => Number.isFinite(beat) && beat >= 0)
    .slice(0, 3);
  while (starts.length < 3) starts.push((starts.at(-1) ?? -1) + 1);
  starts[0] = 0;
  if (starts[1] <= starts[0]) starts[1] = starts[0] + 1;
  if (starts[2] <= starts[1]) starts[2] = starts[1] + 1;

  const end = Number.isFinite(duration) && duration > 0 ? duration : 0;
  if (!end) return { index: 0, progress: 0 };
  const time = Math.min(end, Math.max(0, Number.isFinite(currentTime) ? currentTime : 0));
  const index = time >= starts[2] ? 2 : time >= starts[1] ? 1 : 0;
  const start = starts[index];
  const stop = index < 2 ? starts[index + 1] : end;
  const progress = stop > start ? clamp01((time - start) / (stop - start)) : 1;
  return { index, progress };
}
