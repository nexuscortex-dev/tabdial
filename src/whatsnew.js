export const WHATS_NEW_ID = 'living-workspace-1';

export const WHATS_NEW_BEATS = Object.freeze([0, 5.5, 10]);

export const WHATS_NEW_VIDEO_BASE = 'https://nexuscortex.dev/tabdial/whatsnew/';
export const WHATS_NEW_VIDEO_VERSION = 'v1';
export const WHATS_NEW_REMOTE_LANGS = Object.freeze(['zh', 'ru', 'ja', 'de']);

const WHATS_NEW_FALLBACK_SRC = 'whatsnew/demo-en.webm';
const WHATS_NEW_FALLBACK_POSTER = 'whatsnew/demo-en-poster.webp';

export function shouldShowWhatsNew(stored) {
  return Boolean(stored && stored.whatsNewPending === WHATS_NEW_ID && stored.whatsNewSeen !== WHATS_NEW_ID);
}

export function whatsNewVideoFor(lang) {
  const fallback = {
    fallbackSrc: WHATS_NEW_FALLBACK_SRC,
    fallbackPoster: WHATS_NEW_FALLBACK_POSTER,
  };
  const language = String(lang || '').toLowerCase();
  const remoteLang = WHATS_NEW_REMOTE_LANGS.find((item) => language.startsWith(item));
  if (!remoteLang) {
    return {
      lang: 'en',
      src: WHATS_NEW_FALLBACK_SRC,
      poster: WHATS_NEW_FALLBACK_POSTER,
      ...fallback,
      remote: false,
    };
  }
  const base = `${WHATS_NEW_VIDEO_BASE}${WHATS_NEW_VIDEO_VERSION}-${remoteLang}`;
  return {
    lang: remoteLang,
    src: `${base}.webm`,
    poster: `${base}-poster.webp`,
    ...fallback,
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
