// Built-in photos, as `settings.background` = 'photos/<id>.webp'. The package has every swatch picture
// (`photos/<id>-s.webp`) and, full size, only the ones in BUNDLED_PHOTOS. The others are served by nexuscortex.dev at
// /tabdial/wallpapers/<id>.webp (../web/pages/wallpapers/), fetched once, when first shown, and kept in this browser;
// nothing about the user goes with the request. They are about 1 MB together, so none is ever dropped.
// The database is this module's own: live.js opens `tabdial-media` at version 1.

export const PHOTO_BASE = 'https://nexuscortex.dev/tabdial/wallpapers/';
export const BUNDLED_PHOTOS = Object.freeze(['lake']);
export const REMOTE_PHOTOS = Object.freeze(['sea', 'fog', 'sunset', 'forest', 'dunes', 'aurora', 'stars']);
export const ALL_PHOTOS = Object.freeze([...BUNDLED_PHOTOS, ...REMOTE_PHOTOS]);

export const photoId = (bg) => {
  const id = typeof bg === 'string' ? /^photos\/([a-z]+)\.webp$/.exec(bg)?.[1] : '';
  return ALL_PHOTOS.includes(id) ? id : '';
};
export const isRemotePhoto = (bg) => REMOTE_PHOTOS.includes(photoId(bg));
export const photoThumbOf = (bg) => (photoId(bg) ? `photos/${photoId(bg)}-s.webp` : '');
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
