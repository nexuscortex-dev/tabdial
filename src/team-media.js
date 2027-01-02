// Team media helpers (Layer 1): picture hashing, batching, fetching, and MIME-preserving Blob round-trips.
// Strictly isolated from sync.js / store.js / repo.js / team.js so team.js can detach from legacy sync.js.
// Byte-for-byte compatible with Tabdial 1.4.3 team picture protocol (AES-GCM 12B IV, no AAD, unpadded base64url).
import {
  base64UrlToBytes,
  blobToDataUrl,
  bytesToBase64Url,
  dataUrlToBlob,
  openLegacyPayload,
  sha256Bytes,
} from './model/crypto.js';
export { forgetMisses, pictureMisses, teamMisses } from './picmiss.js';

export const MAX_DATA = 200_000; // characters of a data URL that fit MAX_PICTURE once encrypted
export const LOCAL_CHANGED = Symbol('local-changed');

const MAX_PICTURE = 300_000; // characters once encrypted: server per-picture limit
const BATCH = 40; // pictures per request
const MAX_SENT = 900_000; // characters of encrypted pictures per request
const IV_BYTES = 12;
const RAW_MIME = Symbol('team-raw-mime');
const enc = new TextEncoder();

const dialsOf = (group) => (group?.dials || []).flatMap((d) => (d.dials ? dialsOf(d) : [d]));

export const isPicture = (ref) => /^[\w-]{22}$/.test(ref || '');

// Cache key → (data URL → 22-char base64url SHA-256 prefix), matching legacy sync.js pictureId().
const idCache = new Map();
export async function pictureId(key, data) {
  let known = idCache.get(key);
  if (!known) {
    known = new Map();
    idCache.set(key, known);
  }
  let id = known.get(data);
  if (id === undefined) {
    id = bytesToBase64Url((await sha256Bytes(`${key}\n${data}`)).subarray(0, 16));
    known.set(data, id);
  }
  return id;
}

// Team picture refs for a dial: [pic, ico]. Non-data image URLs stay as links; pending refs are preserved.
export async function refs(d, key) {
  const ref = (data, named) => (!data ? named || '' : !data.startsWith('data:') ? data : data.length > MAX_DATA ? '' : pictureId(key, data));
  return [await ref(d.image, d.pic), await ref(d.icon?.startsWith('data:') && d.icon, d.ico)];
}

// Map of pictureId → data URL for all data-URL images and icons inside the given team groups.
export async function picturesOf(groups, key) {
  const have = new Map();
  for (const d of (groups || []).flatMap(dialsOf)) {
    for (const data of [d.image, d.icon]) {
      if (data?.startsWith('data:')) have.set(await pictureId(key, data), data);
    }
  }
  return have;
}

// Resolve `pic` / `ico` refs on a dial from `have`. Unfetched 22-char ids stay named; non-id `pic` is a URL.
export function withPictures(d, have) {
  for (const [name, field] of [['pic', 'image'], ['ico', 'icon']]) {
    const ref = d[name];
    if (!ref) continue;
    if (have.has(ref)) d[field] = have.get(ref);
    else if (isPicture(ref)) continue;
    else if (name === 'pic') d[field] = ref;
    delete d[name];
  }
}

export const invertPictures = (have) => new Map([...(have || [])].map(([id, data]) => [data, id]));

// Preserve oversized (> MAX_DATA) local data URLs across merges when the incoming dial omits them.
export function keepOversized(next, prevGroups) {
  const oldById = new Map((prevGroups || []).flatMap(dialsOf).map((d) => [d.id, d]));
  for (const d of (next || []).flatMap(dialsOf)) {
    const old = oldById.get(d.id);
    if (!old) continue;
    if (!d.image && !d.pic && old.image?.startsWith('data:') && old.image.length > MAX_DATA) d.image = old.image;
    if (!d.icon && !d.ico && old.icon?.startsWith('data:') && old.icon.length > MAX_DATA) d.icon = old.icon;
  }
}

// Synchronously compute a dial's media ref from `idsByData` (data → id).
// Optional `localChanged` lets callers using merge.js pass its LOCAL_CHANGED symbol without importing merge.js here.
export function localMediaRef(d, name, field, idsByData, maxData = MAX_DATA, localChanged = LOCAL_CHANGED) {
  const data = field === 'icon' ? (d.icon?.startsWith('data:') ? d.icon : '') : (d.image || '');
  if (!data) return d[name] || '';
  if (!data.startsWith('data:')) return data;
  if (data.length > maxData) return '';
  return idsByData.get(data) || localChanged;
}

// Extract the exact MIME header (preserving case and parameters like `;charset=UTF-8` or `; charset=utf-8`).
function exactMimeOfDataUrl(dataUrl) {
  if (typeof dataUrl !== 'string' || !/^data:/i.test(dataUrl)) throw new TypeError('Invalid data URL');
  const comma = dataUrl.indexOf(',');
  if (comma < 0) throw new TypeError('Malformed data URL');
  const header = dataUrl.slice(5, comma);
  const parts = header ? header.split(';') : [];
  if (parts.length > 0 && parts.at(-1).trim().toLowerCase() === 'base64') parts.pop();
  return parts.join(';') || 'text/plain;charset=US-ASCII';
}

// Convert a data URL to a Blob while remembering the exact MIME header on a non-enumerable symbol.
// Callers persisting across IndexedDB should store the MIME string separately and pass it to blobToTeamDataUrl().
export function teamDataUrlToBlob(dataUrl) {
  const mime = exactMimeOfDataUrl(dataUrl);
  const blob = dataUrlToBlob(dataUrl);
  Object.defineProperty(blob, RAW_MIME, { value: mime });
  return blob;
}

// Convert a Blob back to a data URL preserving exact MIME parameters so pictureId() stays identical across 1.4.3/1.5.0.
export async function blobToTeamDataUrl(blob, mime) {
  const type = mime ?? blob?.[RAW_MIME] ?? (blob.type || 'application/octet-stream');
  return blobToDataUrl(blob, type);
}

// Encrypt a JSON value with a 1.4.3-compatible team key (AES-GCM, 12B random IV, no AAD, unpadded base64url).
async function sealTeamValue(key, value) {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const rawKey = await crypto.subtle.importKey('raw', base64UrlToBytes(key), 'AES-GCM', false, ['encrypt']);
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, rawKey, enc.encode(JSON.stringify(value)));
  const out = new Uint8Array(IV_BYTES + cipher.byteLength);
  out.set(iv, 0);
  out.set(new Uint8Array(cipher), IV_BYTES);
  return bytesToBase64Url(out);
}

// Encrypt and upload wanted team pictures in batches bounded by BATCH and MAX_SENT.
export async function sendBatches(key, have, wanted, put, left) {
  for (wanted = wanted.filter((id) => have.has(id)); ;) {
    const pictures = {};
    const taken = [];
    for (let size = 0; taken.length < wanted.length && Object.keys(pictures).length < BATCH;) {
      const id = wanted[taken.length];
      const sealed = await sealTeamValue(key, have.get(id));
      if (sealed.length <= MAX_PICTURE && size && size + sealed.length > MAX_SENT) break;
      taken.push(id);
      if (sealed.length > MAX_PICTURE) continue;
      pictures[id] = sealed;
      size += sealed.length;
    }
    const { full } = Object.keys(pictures).length ? await put(pictures) : {};
    wanted = full ? [] : wanted.slice(taken.length);
    await left(wanted);
    if (!wanted.length) return;
  }
}

// Fetch missing team pictures named by `waiting`, decrypt and verify SHA-256 pictureId(), and honor `misses` backoff.
// Signature matches legacy sync.js fetchInto() (`_notes` and `_stacks` are ignored in team scope).
export async function fetchInto(waiting, key, get, _notes = [], _stacks = undefined, fetched = null, misses = null) {
  let got = false;
  for (let asking = [...new Set(waiting.flatMap((d) => [d.pic, d.ico]).filter((id) => isPicture(id) && !misses?.skip(id)))]; asking.length;) {
    const batch = asking.slice(0, BATCH);
    const { pictures = {} } = await get(batch);
    if (!Object.keys(pictures).length) misses?.missed(batch);
    const have = new Map();
    for (const [id, sealed] of Object.entries(pictures)) {
      const data = await openLegacyPayload(key, sealed).catch(() => null);
      if (typeof data === 'string' && await pictureId(key, data) === id) have.set(id, data);
    }
    misses?.came([...have.keys()]);
    if (!have.size) asking = asking.slice(BATCH);
    else {
      if (fetched) for (const [id, data] of have) fetched.set(id, data);
      const images = new Map([...have].filter(([, data]) => data.startsWith('data:image/')));
      waiting.forEach((d) => withPictures(d, images));
      got = true;
      asking = asking.filter((id) => !have.has(id));
    }
  }
  return got;
}
