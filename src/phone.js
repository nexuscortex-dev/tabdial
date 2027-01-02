// View-only phone link (web/api/phone.js, web/pages/phone/): lets the user scan a QR code in Settings › Sync to view
// and open their own speed dial sites on a phone, without installing an app or registering an account.
//
// Security model (kept completely separate from sync.js's read/write/delete sync code):
//   - secret: 16 random bytes (base64url), kept only in the link fragment https://nexuscortex.dev/tabdial/phone/#<secret>
//   - HKDF-SHA-256 derives a 16-byte read id (base64url) and a 256-bit AES-GCM key from secret with separate infos.
//   - token: 32 separate random bytes (base64url), kept only in chrome.storage.local `phoneView`.
//   - Every write uses a random 12-byte IV and binds a version byte (1) as AES-GCM AAD.
//   - Snapshot holds own groups/folders/http(s) dials/safe look/64 px WebP icons ONLY: never team groups, notes, to-dos,
//     task cards, browsing history, thumbnails, custom CSS, or uploaded backgrounds.
//   - `phoneView` lives only in chrome.storage.local: never synced, exported, or included in daily/Drive/WebDAV backups.

import { ownGroups } from './merge.js';
import { packEntry } from './dialicon.js';
import { isMeshBackground } from './look.js';
import { photoId } from './photos.js';
import { SYNC_DATA, siteAllowed } from './sync/site.js';
import { getBlobDataUrl } from './repo.js';
import { t } from './i18n.js';

export { SYNC_DATA as PHONE_DATA, siteAllowed };

const API = 'https://nexuscortex.dev/api/tabdial/phone';
export const PHONE_PAGE = 'https://nexuscortex.dev/tabdial/phone/';
export const PHONE_KEY = 'phoneView';
export const MAX_PAYLOAD = 900_000; // matches web/api/phone.js MAX_PAYLOAD (ASCII base64url chars)
export const MAX_PLAINTEXT = 650_000; // UTF-8 bytes; ceil((650_000 + 29) * 4 / 3) = 866_706 <= MAX_PAYLOAD
export const MAX_ICON_BUDGET = 450_000; // UTF-8 bytes
const OVERHEAD_BYTES = 1 + 12 + 16; // version byte + 12-byte IV + 16-byte GCM tag
const REFRESH_MS = 30 * 864e5; // rewrite every 30 days so active links never hit the 1-year expiry
const BACKOFF_MS = [30_000, 5 * 60_000, 30 * 60_000, 2 * 3600_000, 6 * 3600_000];
const OFFLINE_BACKOFF_MS = [30_000, 5 * 60_000]; // 30 s, then 5 min at most, whatever the count
const PENDING_GRACE_MS = 5 * 60_000; // in-flight enable/rotate entries stay untouched for 5 minutes
const CONTENT_REFUSED_MS = 864e5; // 1 day
const isContentRefused = (err) => [400, 403, 413].includes(err?.status) || err?.code === 'too-long';
const failKindOf = (err) => (isContentRefused(err) ? 'content' : err?.code === 'offline' ? 'offline' : 'retry');
const isFreshUpload = (entry, now) => typeof entry?.since === 'number' && entry.since <= now && now - entry.since < PENDING_GRACE_MS;
const MAX_TITLE = 120;
const MAX_URL = 2048;
const MAX_NAME = 80;
const ICON_SIZE = 64;
const B64 = { alphabet: 'base64url', omitPadding: true };
const AAD = new Uint8Array([1]);
const HEX_RE = /^#[0-9a-f]{6}$/i;
const GRAD_RE = /^linear-gradient\([\w\s#,]+\)$/i;
const SAFE_ICON_RE = /^data:image\/(?:webp|png);base64,[A-Za-z0-9+/]+=*$/;
const bytes = (s) => new TextEncoder().encode(s);
export const utf8ByteLength = (s) => bytes(s).length;
const sealedLength = (plainBytes) => Math.ceil(((plainBytes + OVERHEAD_BYTES) * 4) / 3);

export const phoneLink = (secret) => `${PHONE_PAGE}#${secret}`;
export const isPhoneOn = (view) => Boolean(view?.secret && view?.token);
export const hasPendingDeletes = (view) => Array.isArray(view?.pendingDelete) && view.pendingDelete.length > 0;

export class PhoneError extends Error {
  constructor(message, code, status = 0) {
    super(message);
    Object.assign(this, { name: 'PhoneError', code, status });
  }
}

export async function derivePhoneKeys(secret) {
  const raw = Uint8Array.fromBase64(secret, B64);
  if (raw.length !== 16) throw new PhoneError(t('phoneFailed'), 'bad');
  const base = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveBits', 'deriveKey']);
  const idBits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: bytes('Tabdial phone view id') }, base, 128);
  const key = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: bytes('Tabdial phone view key') },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
  return { id: new Uint8Array(idBits).toBase64(B64), key };
}

export async function sealPhone(key, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = bytes(JSON.stringify(value));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: AAD }, key, plain));
  const out = new Uint8Array(1 + 12 + cipher.length);
  out[0] = 1;
  out.set(iv, 1);
  out.set(cipher, 13);
  const encoded = out.toBase64(B64);
  if (encoded.length > MAX_PAYLOAD) throw new PhoneError(t('phoneTooLong'), 'too-long', 413);
  return encoded;
}

export async function unsealPhone(key, payload) {
  const raw = Uint8Array.fromBase64(payload, B64);
  if (raw.length < 1 + 12 + 16 || raw[0] !== 1) throw new Error('Invalid phone payload');
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: raw.subarray(1, 13), additionalData: AAD }, key, raw.subarray(13));
  return JSON.parse(new TextDecoder().decode(plain));
}

function safeHttpUrl(raw) {
  if (typeof raw !== 'string') return '';
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.href.length <= MAX_URL ? u.href : '';
  } catch {
    return '';
  }
}

export function safeLook(settings = {}) {
  const bg = typeof settings.background === 'string' ? settings.background : '';
  let background = { kind: 'default', value: '' };
  const pId = photoId(bg);
  if (pId) background = { kind: 'photo', value: pId };
  else if (isMeshBackground(bg)) background = { kind: 'mesh', value: bg };
  else if (HEX_RE.test(bg)) background = { kind: 'color', value: bg };
  else if (GRAD_RE.test(bg)) background = { kind: 'gradient', value: bg };
  const theme = settings.theme === 'light' || settings.theme === 'dark' ? settings.theme : '';
  return { background, theme };
}

const iconCache = new Map();

async function shrinkToDataUrl(blob) {
  if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas !== 'function') return '';
  const bmp = await createImageBitmap(blob);
  try {
    const canvas = new OffscreenCanvas(ICON_SIZE, ICON_SIZE);
    const ctx = canvas.getContext('2d');
    const scale = Math.min(ICON_SIZE / bmp.width, ICON_SIZE / bmp.height, 1);
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    ctx.drawImage(bmp, Math.round((ICON_SIZE - w) / 2), Math.round((ICON_SIZE - h) / 2), w, h);
    let out = await canvas.convertToBlob({ type: 'image/webp', quality: 0.82 }).catch(() => null);
    if (!out || out.type !== 'image/webp') out = await canvas.convertToBlob({ type: 'image/png' }).catch(() => null);
    if (!out || !['image/webp', 'image/png'].includes(out.type)) return '';
    const data = `data:${out.type};base64,${new Uint8Array(await out.arrayBuffer()).toBase64()}`;
    return SAFE_ICON_RE.test(data) ? data : '';
  } finally {
    bmp.close?.();
  }
}

const iconCidOf = (dial) => dial?.siteIcon?.cid || (dial?.thumb?.source === 'custom' ? dial.thumb.cid : '') || '';

async function defaultLoadIcon(dial) {
  const pack = packEntry(dial.url);
  if (pack) {
    if (iconCache.has(pack.icon)) return iconCache.get(pack.icon);
    let data = '';
    try {
      const res = await fetch(chrome.runtime.getURL(pack.icon));
      if (res.ok) data = await shrinkToDataUrl(await res.blob());
    } catch {}
    if (data) iconCache.set(pack.icon, data);
    return data;
  }
  const inline = typeof dial.icon === 'string' && dial.icon.startsWith('data:image/') ? dial.icon : '';
  const cid = !inline ? iconCidOf(dial) : '';
  const cacheKey = cid ? `cid:${cid}` : inline;
  if (!cacheKey) return '';
  if (iconCache.has(cacheKey)) return iconCache.get(cacheKey);
  const src = inline || await getBlobDataUrl(cid).catch(() => '');
  if (!src || !src.startsWith('data:image/')) return '';
  let data = '';
  try {
    const res = await fetch(src);
    if (res.ok) data = await shrinkToDataUrl(await res.blob());
  } catch {}
  if (!data && (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas !== 'function') && SAFE_ICON_RE.test(src) && src.length <= 32_768) {
    data = src;
  }
  if (data) iconCache.set(cacheKey, data);
  return data;
}

const sha256Hex = async (text) => {
  const buf = await crypto.subtle.digest('SHA-256', bytes(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
};

const fnv1a = (str) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16);
};

function defaultIconSource(dial) {
  const pack = packEntry(dial.url);
  if (pack) return `p:${pack.icon}`;
  if (typeof dial.icon === 'string' && dial.icon.startsWith('data:image/')) {
    return `d:${dial.icon.length}:${fnv1a(dial.icon)}`;
  }
  const cid = iconCidOf(dial);
  if (cid) return `c:${cid}`;
  return '';
}

/**
 * Cheap fingerprint of everything that affects the phone snapshot (look, own groups/folders/dials order, titles, URLs,
 * and icon source descriptors) without fetching, decoding, or re-encoding any icon.
 */
export async function phoneFingerprint(state, { iconSource = defaultIconSource } = {}) {
  const isFolder = (d) => Array.isArray(d?.dials) || Array.isArray(d?.children) || d?.kind === 'folder';
  const kidsOf = (d) => d?.dials || d?.children || [];
  const walk = (items) => {
    const out = [];
    for (const d of items || []) {
      if (isFolder(d)) {
        const children = walk(kidsOf(d));
        if (children.length) out.push(['f', String(d.name || '').slice(0, MAX_NAME), children]);
      } else {
        const url = safeHttpUrl(d.url);
        if (!url) continue;
        out.push(['d', String(d.title || '').slice(0, MAX_TITLE), url, iconSource(d) || '']);
      }
    }
    return out;
  };
  const groups = ownGroups(state?.groups || []).map((g) => [String(g.name || '').slice(0, MAX_NAME), walk(kidsOf(g))]);
  return sha256Hex(JSON.stringify([1, safeLook(state?.settings), groups])); // 1: the snapshot's format, raise it with `v`
}

/**
 * Build a sanitized, view-only snapshot of own groups, safe look, and deduplicated 64px icons under UTF-8 byte budget.
 * Never includes team groups, notes, to-dos, task cards, browsing history, thumbnails, custom CSS, or uploaded backgrounds.
 */
export async function buildPhoneSnapshot(state, { loadIcon = defaultLoadIcon, maxIcons = MAX_ICON_BUDGET, maxPlaintext = MAX_PLAINTEXT, now = Date.now() } = {}) {
  const icons = {};
  const keyByData = new Map();
  let iconBytes = 0;

  const rememberIcon = async (dial) => {
    const raw = await Promise.resolve(loadIcon(dial)).catch(() => '');
    if (typeof raw !== 'string' || !SAFE_ICON_RE.test(raw)) return '';
    if (keyByData.has(raw)) return keyByData.get(raw);
    const size = utf8ByteLength(raw);
    if (iconBytes + size > maxIcons) return '';
    const key = `k${keyByData.size}`;
    keyByData.set(raw, key);
    icons[key] = raw;
    iconBytes += size;
    return key;
  };

  const isFolder = (d) => Array.isArray(d?.dials) || Array.isArray(d?.children) || d?.kind === 'folder';
  const kidsOf = (d) => d?.dials || d?.children || [];
  const walk = async (items) => {
    const out = [];
    for (const d of items || []) {
      if (isFolder(d)) {
        const children = await walk(kidsOf(d));
        if (children.length) out.push({ t: 'f', name: String(d.name || '').slice(0, MAX_NAME), items: children });
      } else {
        const url = safeHttpUrl(d.url);
        if (!url) continue;
        const iconKey = await rememberIcon(d);
        const item = { t: 'd', title: String(d.title || '').slice(0, MAX_TITLE), url };
        if (iconKey) item.icon = iconKey;
        out.push(item);
      }
    }
    return out;
  };

  const groups = [];
  for (const g of ownGroups(state?.groups || [])) {
    groups.push({ name: String(g.name || '').slice(0, MAX_NAME), items: await walk(kidsOf(g)) });
  }

  const look = safeLook(state?.settings);
  const content = { v: 1, look, groups, icons };
  const snapshot = { v: 1, at: now, look, groups, icons };
  let totalBytes = utf8ByteLength(JSON.stringify(snapshot));
  if (totalBytes > maxPlaintext || sealedLength(totalBytes) > MAX_PAYLOAD) {
    // Drop icons from the end until the UTF-8 snapshot fits both maxPlaintext and MAX_PAYLOAD after base64url.
    const usedKeys = Object.keys(icons).reverse();
    const stripIcon = (items, key) => {
      for (const it of items) {
        if (it.t === 'f') stripIcon(it.items, key);
        else if (it.icon === key) delete it.icon;
      }
    };
    for (const key of usedKeys) {
      if (totalBytes <= maxPlaintext && sealedLength(totalBytes) <= MAX_PAYLOAD) break;
      delete icons[key];
      for (const g of groups) stripIcon(g.items, key);
      totalBytes = utf8ByteLength(JSON.stringify(snapshot));
    }
  }
  if (totalBytes > maxPlaintext || sealedLength(totalBytes) > MAX_PAYLOAD) {
    throw new PhoneError(t('phoneTooLong'), 'too-long', 413);
  }
  const hash = await sha256Hex(JSON.stringify(content));
  return { snapshot, hash };
}

async function askPhone(action, body, fetchImpl = fetch) {
  let res;
  try {
    res = await fetchImpl(`${API}/${action}`, {
      method: 'POST',
      headers: { 'content-type': 'text/plain' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (err) {
    // Too slow is not offline: tried again every few minutes, the whole list would go out each time.
    throw new PhoneError(t('phoneOffline'), err?.name === 'TimeoutError' ? 'timeout' : 'offline', 0);
  }
  const answer = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 503) throw new PhoneError(t('phoneUnavailable'), 'unavailable', 503);
    if (res.status === 413) throw new PhoneError(t('phoneTooLong'), 'too-long', 413);
    if (res.status === 429) throw new PhoneError(t('phoneRateLimited'), 'rate-limited', 429);
    if (res.status === 404) throw new PhoneError(answer.error || 'Not found', 'none', 404);
    throw new PhoneError(answer.error || t('phoneFailed'), answer.code || 'error', res.status);
  }
  return answer;
}

export const getPhoneView = async () => (await chrome.storage.local.get(PHONE_KEY))[PHONE_KEY] || null;
const setPhoneView = async (view) => {
  if (!view || (!isPhoneOn(view) && !hasPendingDeletes(view))) await chrome.storage.local.remove(PHONE_KEY);
  else await chrome.storage.local.set({ [PHONE_KEY]: view });
};

const newSecret = () => crypto.getRandomValues(new Uint8Array(16)).toBase64(B64);
const newToken = () => crypto.getRandomValues(new Uint8Array(32)).toBase64(B64);

async function tryDelete(entry, fetchImpl) {
  try {
    await askPhone('delete', { id: entry.id, token: entry.token }, fetchImpl);
    return { ok: true };
  } catch (err) {
    if (err.code === 'none') return { ok: true }; // already gone
    return { ok: false, error: err };
  }
}

async function flushPendingDeletes(pending = [], fetchImpl = fetch, now = Date.now()) {
  const left = [];
  for (const entry of pending) {
    if (!entry?.id || !entry?.token) continue;
    if (isFreshUpload(entry, now)) { left.push(entry); continue; }
    const res = await tryDelete(entry, fetchImpl);
    if (!res.ok && res.error?.status !== 403) left.push(entry);
  }
  return left;
}

const sameEntry = (a, b) => a?.id === b?.id && a?.token === b?.token;
const pendingWith = (list = [], entry) => (list.some((e) => sameEntry(e, entry)) ? [...list] : [...list, entry]);
const pendingWithout = (list = [], entry) => list.filter((e) => !sameEntry(e, entry));
const flushedOf = (before, left) => before.filter((e) => !left.some((l) => sameEntry(l, e)));
const definiteReject = (err) => [400, 403, 413, 429, 503].includes(err?.status);

// One at a time across tabs: an upload that reached the site after the delete would put the list back there.
const LOCK = 'tabdial-phone-sync';
const alone = (run) => (globalThis.navigator?.locks ? navigator.locks.request(LOCK, run) : run());
export const enablePhoneView = (state, opts) => alone(() => enable(state, opts));
export const rotatePhoneView = (state, opts) => alone(() => rotate(state, opts));
export const disablePhoneView = (opts) => alone(() => disable(opts));

// Take what is gone from the site off the list as it is stored now: another window, whose lock this one doesn't share,
// may have added to it meanwhile.
async function dropPending(gone) {
  const latest = await getPhoneView();
  if (!gone.length || !latest || !hasPendingDeletes(latest)) return;
  const nextPending = gone.reduce(pendingWithout, latest.pendingDelete);
  if (nextPending.length === latest.pendingDelete.length) return;
  const next = { ...latest };
  if (nextPending.length) next.pendingDelete = nextPending;
  else delete next.pendingDelete;
  await setPhoneView(Object.keys(next).length ? next : null);
}

async function clearPendingSince(entry) {
  const latest = await getPhoneView();
  if (!latest || !hasPendingDeletes(latest)) return;
  let changed = false;
  const nextPending = latest.pendingDelete.map((e) => {
    if (!sameEntry(e, entry) || !('since' in e)) return e;
    changed = true;
    const { since, ...rest } = e;
    return rest;
  });
  if (changed) await setPhoneView({ ...latest, pendingDelete: nextPending });
}

async function enable(state, opts = {}) {
  const { fetchImpl = fetch, now = Date.now(), ...snapOpts } = opts;
  const current = await getPhoneView();
  if (isPhoneOn(current)) return { secret: current.secret, link: phoneLink(current.secret), view: current }; // turned on in another tab meanwhile
  const secret = newSecret();
  const token = newToken();
  const { id, key } = await derivePhoneKeys(secret);
  const entry = { id, token, since: now };
  const fp = await phoneFingerprint(state, snapOpts);
  const { snapshot, hash } = await buildPhoneSnapshot(state, { ...snapOpts, now });
  const payload = await sealPhone(key, snapshot);
  // Record the new id/token for deletion BEFORE upload so an interrupted write whose answer is lost gets cleaned up later.
  const prePending = pendingWith(current?.pendingDelete || [], entry);
  await setPhoneView({ pendingDelete: prePending });
  let at = now;
  try {
    ({ at = now } = await askPhone('put', { id, token, payload }, fetchImpl));
  } catch (err) {
    if (definiteReject(err)) await dropPending([entry]).catch(() => {});
    else await clearPendingSince(entry).catch(() => {});
    throw err;
  }
  const restPending = pendingWithout(prePending, entry);
  const view = { secret, token, fp, hash, at, ...(restPending.length && { pendingDelete: restPending }) };
  await setPhoneView(view);
  if (restPending.length) {
    const remaining = await flushPendingDeletes(restPending, fetchImpl, now);
    if (remaining.length !== restPending.length) {
      const next = { ...view };
      if (remaining.length) next.pendingDelete = remaining;
      else delete next.pendingDelete;
      await dropPending(flushedOf(restPending, remaining));
      return { secret, link: phoneLink(secret), view: next };
    }
  }
  return { secret, link: phoneLink(secret), view };
}

async function rotate(state, opts = {}) {
  const { fetchImpl = fetch, now = Date.now(), ...snapOpts } = opts;
  const prev = await getPhoneView();
  const secret = newSecret();
  const token = newToken();
  const { id, key } = await derivePhoneKeys(secret);
  const newEntry = { id, token, since: now };
  const fp = await phoneFingerprint(state, snapOpts);
  const { snapshot, hash } = await buildPhoneSnapshot(state, { ...snapOpts, now });
  const payload = await sealPhone(key, snapshot);
  // Record the new id/token before upload while keeping the old view intact until the upload succeeds.
  const prePending = pendingWith(prev?.pendingDelete || [], newEntry);
  await setPhoneView({ ...prev, pendingDelete: prePending });
  let at = now;
  try {
    ({ at = now } = await askPhone('put', { id, token, payload }, fetchImpl));
  } catch (err) {
    if (definiteReject(err)) await dropPending([newEntry]).catch(() => {});
    else await clearPendingSince(newEntry).catch(() => {});
    throw err;
  }

  let oldEntry = null;
  let postPending = pendingWithout(prePending, newEntry);
  if (isPhoneOn(prev)) {
    const oldKeys = await derivePhoneKeys(prev.secret);
    oldEntry = { id: oldKeys.id, token: prev.token };
    postPending = pendingWith(postPending, oldEntry);
  }
  // Persist the new active view + old entry in pendingDelete BEFORE attempting to delete the old row.
  const view = { secret, token, fp, hash, at, ...(postPending.length && { pendingDelete: postPending }) };
  await setPhoneView(view);

  let oldDeleted = true;
  if (oldEntry) {
    const res = await tryDelete(oldEntry, fetchImpl);
    if (res.ok || res.error?.status === 403) postPending = pendingWithout(postPending, oldEntry);
    else oldDeleted = false;
  }
  const remaining = oldDeleted && postPending.length ? await flushPendingDeletes(postPending, fetchImpl, now) : postPending;
  const finalView = { secret, token, fp, hash, at, ...(remaining.length && { pendingDelete: remaining }) };
  await dropPending(flushedOf(view.pendingDelete || [], remaining));
  return { secret, link: phoneLink(secret), view: finalView, oldDeleted };
}

async function disable(opts = {}) {
  const { fetchImpl = fetch, now = Date.now() } = opts;
  const prev = await getPhoneView();
  let pending = [...(prev?.pendingDelete || [])];
  if (isPhoneOn(prev)) {
    const { id } = await derivePhoneKeys(prev.secret);
    pending = pendingWith(pending, { id, token: prev.token });
  }
  // Switch off locally with pendingDelete BEFORE deleting remotely so a closed page never re-uploads the old link.
  if (pending.length) await setPhoneView({ pendingDelete: pending });
  else await setPhoneView(null);
  const remaining = await flushPendingDeletes(pending, fetchImpl, now);
  await dropPending(flushedOf(pending, remaining));
  return { deleted: remaining.length === 0, pendingCount: remaining.length };
}

// How long the background sync still waits after a failed upload (0: it may try). What the site refused for what was sent
// is tried again when the list has changed, or after a day; offline waits 30 s then 5 min at most (skipped on `online`);
// 429/5xx use the full backoff ladder.
function retryWaitMs(view, fp, now, online = false) {
  if (!view?.errorAt) return 0;
  const elapsed = now - view.errorAt;
  if (elapsed < 0) return 0;
  if (view.failKind === 'content') {
    if (view.failFp && fp && fp !== view.failFp) return 0;
    return Math.max(0, CONTENT_REFUSED_MS - elapsed);
  }
  if (view.failKind === 'offline') {
    if (online) return 0;
    const fails = Math.max(1, Number(view.fails) || 1);
    const wait = OFFLINE_BACKOFF_MS[Math.min(fails - 1, OFFLINE_BACKOFF_MS.length - 1)];
    return Math.max(0, wait - elapsed);
  }
  const fails = Math.max(1, Number(view.fails) || 1);
  const wait = BACKOFF_MS[Math.min(fails - 1, BACKOFF_MS.length - 1)];
  return Math.max(0, wait - elapsed);
}

const withoutError = ({ error, errorAt, fails, failFp, failKind, ...view }) => view;

async function runSyncPhone(state, { force = false, online = false, fetchImpl = fetch, now = Date.now(), ...snapOpts } = {}) {
  const view = await getPhoneView();
  if (!view) return { synced: false };

  const pending = view.pendingDelete || [];
  const gone = pending.length ? flushedOf(pending, await flushPendingDeletes(pending, fetchImpl, now)) : [];
  await dropPending(gone);
  const flushed = gone.length > 0;
  // The view as it is stored now, changed by `change`, unless the link was turned off or changed meanwhile.
  const update = async (change) => {
    const latest = await getPhoneView();
    if (latest?.token !== view.token) return false;
    await setPhoneView(change(latest));
    return true;
  };
  // An upload with a link that is no longer the one in use may have brought it back on the site: take it off again.
  const retire = async (entry) => {
    const latest = await getPhoneView();
    await setPhoneView({ ...latest, pendingDelete: pendingWith(latest?.pendingDelete, entry) });
    const del = await tryDelete(entry, fetchImpl);
    if (del.ok || del.error?.status === 403) await dropPending([entry]);
  };

  if (!isPhoneOn(view)) return { synced: false, flushed };
  if (!(await siteAllowed())) return { synced: false, blocked: true };

  const stale = now - (view.at || 0) >= REFRESH_MS;
  const fp = await phoneFingerprint(state, snapOpts);
  if (!force) {
    const retryIn = retryWaitMs(view, fp, now, online);
    if (retryIn > 0) return { synced: false, retryIn, flushed };
    if (view.fp && fp === view.fp && !stale) {
      if (view.errorAt) await update(withoutError); // the change that couldn't be sent was taken back
      return { synced: false, flushed };
    }
  }

  let hash = '';
  let at = now;
  let sending = null;
  try {
    const { id, key } = await derivePhoneKeys(view.secret);
    const built = await buildPhoneSnapshot(state, { ...snapOpts, now });
    hash = built.hash;
    if (!force && hash === view.hash && !stale) {
      await update((latest) => ({ ...withoutError(latest), fp }));
      return { synced: false, flushed };
    }
    const payload = await sealPhone(key, built.snapshot);
    sending = { id, token: view.token };
    ({ at = now } = await askPhone('put', { ...sending, payload }, fetchImpl));
  } catch (err) {
    const failKind = failKindOf(err);
    let fails = 1;
    const current = await update((latest) => {
      fails = (latest.failKind === failKind ? Number(latest.fails) || 0 : 0) + 1;
      return { ...latest, error: err.message || t('phoneFailed'), errorAt: now, fails, failFp: fp, failKind };
    });
    if (!current && sending && !definiteReject(err)) await retire(sending); // the answer was lost, the upload perhaps not
    const ladder = failKind === 'offline' ? OFFLINE_BACKOFF_MS : BACKOFF_MS;
    err.retryIn = failKind === 'content' ? CONTENT_REFUSED_MS : ladder[Math.min(fails - 1, ladder.length - 1)];
    throw err;
  }
  if (await update((latest) => ({ ...withoutError(latest), fp, hash, at }))) return { synced: true, at };
  await retire(sending);
  return { synced: false };
}

let activeSync = null;
let queuedSync = null;

async function drainSyncQueue() {
  let last = { synced: false };
  while (queuedSync) {
    const job = queuedSync;
    queuedSync = null;
    last = await alone(() => runSyncPhone(typeof job.state === 'function' ? job.state() : job.state, job.opts));
  }
  return last;
}

// `state` may be a function: it is asked only when this tab's turn comes, so a tab that waited for another tab's upload
// sends the list as it is then, not the one it had when it began to wait.
export async function syncPhoneView(state, opts = {}) {
  queuedSync = {
    state,
    opts: queuedSync
      ? { ...opts, force: Boolean(queuedSync.opts?.force || opts.force), online: Boolean(queuedSync.opts?.online || opts.online) }
      : opts,
  };
  if (activeSync) return activeSync;
  activeSync = drainSyncQueue().finally(() => { activeSync = null; });
  return activeSync;
}
