// Built-in photos, as `settings.background` = 'photos/<id>.webp'. The package has every gallery/swatch thumbnail
// (`photos/<id>-m.webp`, 480x270) and, full size, only the ones marked `bundled: true`. The others are served by
// nexuscortex.dev at /tabdial/wallpapers/<id>.webp (../web/pages/wallpapers/), fetched once, when first shown, and
// kept in this browser; nothing about the user goes with the request.
// The database is this module's own: live.js opens `tabdial-media` at version 1.
//
// To add a new photo (see docs/photos.md):
// 1. Add one row below: { id, category, tone } (id: lowercase letters and digits only; category: mountains | sea | sky | nature | fields | city; tone: light | dark).
// 2. Add two files: web/pages/wallpapers/<id>.webp (2560x1440) and extension/src/photos/<id>-m.webp (480x270).
// 3. Add one message `bg<Id>` (e.g. `alps` -> `bgAlps`) to every extension/src/_locales/*/messages.json.

export const PHOTO_BASE = 'https://nexuscortex.dev/tabdial/wallpapers/';
export const PHOTO_CATEGORIES = Object.freeze(['mountains', 'sea', 'sky', 'nature', 'fields', 'city']);

export const PHOTOS = Object.freeze([
  // First 8 rows also appear in Settings › Appearance › Background (SETTINGS_PHOTOS).
  { id: 'lake', category: 'mountains', tone: 'dark', bundled: true },
  { id: 'sea', category: 'sea', tone: 'light' },
  { id: 'fog', category: 'nature', tone: 'light' },
  { id: 'sunset', category: 'mountains', tone: 'light' },
  { id: 'forest', category: 'nature', tone: 'dark' },
  { id: 'dunes', category: 'nature', tone: 'dark' },
  { id: 'aurora', category: 'sky', tone: 'dark' },
  { id: 'stars', category: 'sky', tone: 'dark' },
  // From Wikimedia Commons, all CC0 (docs/photos.md).
  { id: 'glacier', category: 'mountains', tone: 'light' },
  { id: 'autumnlake', category: 'mountains', tone: 'dark' },
  { id: 'sakura', category: 'mountains', tone: 'dark' },
  { id: 'dawnpeaks', category: 'mountains', tone: 'dark' },
  { id: 'snowrange', category: 'mountains', tone: 'dark' },
  { id: 'canoe', category: 'mountains', tone: 'dark' },
  { id: 'ridge', category: 'mountains', tone: 'dark' },
  { id: 'turquoise', category: 'sea', tone: 'dark' },
  { id: 'shore', category: 'sea', tone: 'dark' },
  { id: 'cove', category: 'sea', tone: 'dark' },
  { id: 'calmsea', category: 'sea', tone: 'dark' },
  { id: 'dusksea', category: 'sea', tone: 'dark' },
  { id: 'cloudsea', category: 'sky', tone: 'light' },
  { id: 'pinksky', category: 'sky', tone: 'dark' },
  { id: 'streaks', category: 'sky', tone: 'dark' },
  { id: 'fujiclouds', category: 'sky', tone: 'dark' },
  { id: 'overclouds', category: 'sky', tone: 'dark' },
  { id: 'mistforest', category: 'nature', tone: 'dark' },
  { id: 'snowforest', category: 'nature', tone: 'dark' },
  { id: 'autumnaerial', category: 'nature', tone: 'dark' },
  { id: 'pinkdunes', category: 'nature', tone: 'light' },
  { id: 'starrydesert', category: 'nature', tone: 'dark' },
  { id: 'hills', category: 'fields', tone: 'light' },
  { id: 'teahills', category: 'fields', tone: 'light' },
  { id: 'lavender', category: 'fields', tone: 'dark' },
  { id: 'tulips', category: 'fields', tone: 'light' },
  { id: 'skyline', category: 'city', tone: 'dark' },
  { id: 'bluehour', category: 'city', tone: 'dark' },
  { id: 'hazecity', category: 'city', tone: 'dark' },
].map((row) => Object.freeze({ ...row })));

export const BUNDLED_PHOTOS = Object.freeze(PHOTOS.filter((p) => p.bundled).map((p) => p.id));
export const REMOTE_PHOTOS = Object.freeze(PHOTOS.filter((p) => !p.bundled).map((p) => p.id));
export const ALL_PHOTOS = Object.freeze(PHOTOS.map((p) => p.id));
export const SETTINGS_PHOTOS = Object.freeze(PHOTOS.slice(0, 8));

const PHOTO_BY_ID = new Map(PHOTOS.map((p) => [p.id, p]));

export const photoId = (bg) => {
  const id = typeof bg === 'string' ? /^photos\/([a-z0-9]+)\.webp$/.exec(bg)?.[1] : '';
  return PHOTO_BY_ID.has(id) ? id : '';
};
export const photoEntry = (bg) => PHOTO_BY_ID.get(photoId(bg)) || null;
export const photoToneOf = (bg) => photoEntry(bg)?.tone || 'dark';
export const photoMessageKey = (id) => `bg${id[0].toUpperCase()}${id.slice(1)}`;
export const isRemotePhoto = (bg) => {
  const entry = photoEntry(bg);
  return Boolean(entry && !entry.bundled);
};
export const photoThumbOf = (bg) => (photoId(bg) ? `photos/${photoId(bg)}-m.webp` : '');
export const photoRemoteUrl = (bg) => (isRemotePhoto(bg) ? `${PHOTO_BASE}${photoId(bg)}.webp` : '');

let db;
function open() {
  db ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('tabdial-photos', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('photos');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return db;
}
async function run(mode, work) {
  const tx = (await open()).transaction('photos', mode);
  const req = work(tx.objectStore('photos'));
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}
export const keptBuiltinPhoto = (bg) => run('readonly', (s) => s.get(bg)).catch(() => undefined);

// The full picture of a built-in photo that isn't packaged, fetched and kept if this browser doesn't have it yet;
// null for any other background. `signal` stops the fetch.
export async function builtinPhoto(bg, { signal, fetchImpl = fetch } = {}) {
  const url = photoRemoteUrl(bg);
  if (!url) return null;
  const kept = await keptBuiltinPhoto(bg);
  if (kept) return kept;
  const res = await fetchImpl(url, { signal: AbortSignal.any([AbortSignal.timeout(30_000), ...(signal ? [signal] : [])]) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  if (!/^image\//.test(res.headers.get('content-type') || '')) throw new Error('not a picture');
  const blob = await res.blob();
  if (!blob.size) throw new Error('empty picture');
  await run('readwrite', (s) => s.put(blob, bg)).catch(() => {}); // can't be kept (no room): still shown this time
  return blob;
}
