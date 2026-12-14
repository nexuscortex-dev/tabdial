import { tidyTitle } from './store.js';

// "Get sharper icons": the browser's favicon cache hands out 32-pixel icons, small on an 84–105 pixel plate. The
// site's own page usually names a bigger one (its apple-touch-icon, a large rel=icon, the web manifest's icons),
// so "Get sharper icons" asks the site for it once and keeps it in the dial. The page is only ever read as text —
// scanned here for <link> addresses, never parsed into a document, run or stored — and every request goes without
// cookies or a referrer. This module never touches chrome.permissions: the host access is asked for and given back
// in newtab.js, shared with batch thumbnail capture (thumbs.js HOSTS).
//
// Where each part runs: the asks happen in the service worker (background.js answers the new tab page's `siteIcon`
// message). A fetch a page makes lets Chromium preload whatever the response's `Link` header names — with the
// site's cookies, so the "no cookies" promise would not hold — while a service worker's fetch preloads nothing
// (measured on Chromium, 2026-12-02). Raster pictures are decoded and drawn there (createImageBitmap onto an
// OffscreenCanvas); an SVG, which a worker has no Image for, goes back as itself and the page rasterizes it
// (rasterIcon).

// ---------- the page's links ----------

const LINK_TAG = /<link\b([^>]*)>/gi;
const BASE_TAG = /<base\b([^>]*)>/i;
const ATTR = /([\w-]+)\s*(?:=\s*("[^"]*"|'[^']*'|[^\s"'=<>`]+))?/g;
const HTTP = /^https?:$/i;

// A tag's attributes as a name -> value map, whatever their order and quoting, names lowercased.
const attrsOf = (inner) => {
  const out = {};
  for (const m of inner.matchAll(ATTR)) out[m[1].toLowerCase()] = (m[2] || '').replace(/^["']|["']$/g, '');
  return out;
};

const absUrl = (href, base) => {
  try {
    const url = new URL(href, base);
    return HTTP.test(url.protocol) ? url.href : '';
  } catch {
    return '';
  }
};

// The smaller side of the largest WxH a `sizes` list names ("180x180 512x512"); null when it names none.
const namedSize = (sizes) => {
  let best = null;
  for (const part of String(sizes || '').split(/\s+/)) {
    const m = /^(\d+)x(\d+)$/i.exec(part);
    if (m) best = Math.max(best ?? 0, Math.min(+m[1], +m[2]));
  }
  return best;
};

// 128-pixel-and-up candidates by closeness to the plate's own size (so 144/152/180 beat 512), the under-128 ones
// biggest last, so a run that stops early still took the best it saw.
const byFit = (a, b) => (b.size >= 128) - (a.size >= 128) || (a.size >= 128 ? a.size - b.size : b.size - a.size);

// The large icons a page's <link> tags name, best first: its touch icons, then its declared-large icons, then its
// SVG ones (an SVG scales to any size, so it is tried last — a site's SVG is often the plain favicon again). The
// base href the page gives decides relative addresses, else the page's own.
export function iconLinks(html, pageUrl) {
  const baseTag = BASE_TAG.exec(html);
  const base = baseTag && attrsOf(baseTag[1]).href ? absUrl(attrsOf(baseTag[1]).href, pageUrl) || pageUrl : pageUrl;
  const out = [];
  for (const m of html.matchAll(LINK_TAG)) {
    const attrs = attrsOf(m[1]);
    const rel = (attrs.rel || '').toLowerCase().split(/\s+/).filter(Boolean);
    const url = absUrl(attrs.href, base);
    if (!url) continue;
    const svg = (attrs.type || '').toLowerCase() === 'image/svg+xml' || /\.svg$/i.test(new URL(url).pathname);
    if (rel.includes('apple-touch-icon') || rel.includes('apple-touch-icon-precomposed')) {
      out.push({ url, kind: 'touch', size: namedSize(attrs.sizes) ?? 180 });
    } else if (rel.includes('icon')) {
      const size = namedSize(attrs.sizes);
      if (svg) out.push({ url, kind: 'svg', size: Infinity });
      else if (size !== null && size >= 96) out.push({ url, kind: 'icon', size });
    }
  }
  const touch = out.filter((c) => c.kind === 'touch').sort(byFit);
  const icon = out.filter((c) => c.kind === 'icon').sort(byFit);
  const svg = out.filter((c) => c.kind === 'svg');
  return [...touch, ...icon, ...svg];
}

// The web manifest a page names, if any.
export function manifestLink(html, pageUrl) {
  const baseTag = BASE_TAG.exec(html);
  const base = baseTag && attrsOf(baseTag[1]).href ? absUrl(attrsOf(baseTag[1]).href, pageUrl) || pageUrl : pageUrl;
  for (const m of html.matchAll(LINK_TAG)) {
    const attrs = attrsOf(m[1]);
    const rel = (attrs.rel || '').toLowerCase().split(/\s+/).filter(Boolean);
    if (rel.includes('manifest')) return absUrl(attrs.href, base);
  }
  return '';
}

// The icons a parsed web manifest names, at the same sizes and in the same order as a page's own links; the "any"
// purpose (or no purpose) first, the specialised ones (maskable, monochrome) after.
export function manifestIcons(manifest, manifestUrl) {
  if (!Array.isArray(manifest?.icons)) return [];
  const general = [], rest = [];
  for (const icon of manifest.icons) {
    const url = absUrl(icon?.src, manifestUrl);
    const size = namedSize(icon?.sizes);
    if (!url || size === null || size < 96) continue;
    const cand = { url, kind: 'icon', size };
    const purpose = String(icon.purpose ?? '').toLowerCase().split(/\s+/);
    (icon.purpose == null || purpose.includes('any') ? general : rest).push(cand);
  }
  return [...general.sort(byFit), ...rest.sort(byFit)];
}

// ---------- asking the site ----------

const CAP = 400000; // only the head of the page is read, and never more of it than this

// The start of the page as text, stopping at </head> or the cap; the rest of the stream is cancelled rather than
// downloaded. A response without a stream gives its whole text (the cap still applies).
async function headText(res) {
  if (res.body?.getReader) {
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let text = '';
    try {
      while (text.length < CAP) {
        const { done, value } = await reader.read();
        if (done) break;
        text += dec.decode(value, { stream: true });
        if (/<\/head\s*>/i.test(text)) break;
      }
    } finally {
      reader.cancel().catch(() => {});
      reader.releaseLock?.();
    }
    return text.slice(0, CAP);
  }
  return (await res.text()).slice(0, CAP);
}

const abortError = (e) => e?.name === 'AbortError';

// A hostname on the user's own network or computer (URL hostnames carry IPv6's brackets). A page names its icon
// addresses anywhere, and while a run is on the extension holds access to every host — so nothing a page names may
// point inwards, except the page's own host, the one being asked anyway.
export function privateHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local')) return true;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(h);
  if (v4) {
    const a = +v4[1], b = +v4[2];
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  return h === '[::1]' || h.startsWith('[fc') || h.startsWith('[fd') || h.startsWith('[fe80');
}

const hostOf = (url) => { try { return new URL(url).hostname; } catch { return ''; } };

const META_TAG = /<meta\b((?:"[^"]*"|'[^']*'|[^>"'])*)>/gi;
const TITLE_TAG = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i;
const ENTITY = /&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi;
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

const decodeEntities = (text) => text.replace(ENTITY, (whole, body) => {
  const name = body.toLowerCase();
  if (name[0] !== '#') return NAMED[name];
  const code = name[1] === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
  return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : whole;
});

const cleanTitle = (raw) => tidyTitle(decodeEntities(raw).replace(/\s+/g, ' ').trim()).slice(0, 120);

// The page's title from its already-read <head> text: <title>, else og:title / twitter:title; '' when it names none.
// Entities decoded, whitespace folded, an unread count or "Loading…" dropped (store.js tidyTitle), 120 characters at most.
export function pageTitle(html) {
  const text = String(html || '');
  const fromTag = cleanTitle(TITLE_TAG.exec(text)?.[1] || '');
  if (fromTag) return fromTag;
  for (const m of text.matchAll(META_TAG)) {
    const attrs = attrsOf(m[1]);
    if (!/^(og:title|twitter:title)$/i.test(attrs.property || attrs.name || '')) continue;
    const title = cleanTitle(attrs.content || '');
    if (title) return title;
  }
  return '';
}

// The page's own title and large icon (a data URL), '' for each when the page or its icons can't be asked or give
// nothing usable: one request for the page serves both. Each candidate image is fetched at most once and at most five
// in all — a slow or hostile page can't make this grow. Anything unexpected counts as "nothing": the only error passed
// on is the caller's own abort.
export async function siteMeta(pageUrl, { get = fetch, draw = drawIcon, signal, timeoutMs = 8000 } = {}) {
  if (!/^https?:/i.test(pageUrl || '')) return { title: '', icon: '' };
  const watch = () => AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)].filter(Boolean));
  const opts = (accept) => ({
    credentials: 'omit',
    redirect: 'follow',
    referrerPolicy: 'no-referrer',
    ...(accept ? { headers: { accept } } : {}),
    signal: watch(),
  });
  let html = '', finalUrl = pageUrl;
  try {
    const res = await get(pageUrl, opts('text/html,*/*;q=0.8'));
    finalUrl = res?.url || pageUrl;
    if (res && /html/i.test(res.headers?.get?.('content-type') || '')) html = await headText(res); // even an error page's head may name the site's icons
  } catch (e) {
    if (abortError(e)) throw e; // the caller cancelled; a site's own refusal just means the guess below
  }
  return { title: pageTitle(html), icon: await findIcon(html, finalUrl, get, opts, draw) };
}

// The page's own large icon as a data URL, or '' (see siteMeta, which it asks).
export const siteIcon = async (pageUrl, options) => (await siteMeta(pageUrl, options)).icon;

async function findIcon(html, finalUrl, get, opts, draw) {
  const links = html ? iconLinks(html, finalUrl) : [];
  const pageHost = hostOf(finalUrl);
  const seen = new Set();
  let tried = 0;
  const tryOne = async (cand) => {
    if (tried >= 5 || seen.has(cand.url)) return '';
    const candHost = hostOf(cand.url);
    if (privateHost(candHost) && candHost !== pageHost) return ''; // a page can't aim the ask at the user's own network
    seen.add(cand.url);
    tried++;
    try {
      const res = await get(cand.url, opts(null));
      if (!res?.ok) return '';
      const blob = await res.blob();
      if (!blob || blob.size < 1 || blob.size > 2000000) return '';
      return (await draw(blob, cand.kind)) || '';
    } catch (e) {
      if (abortError(e)) throw e;
      return '';
    }
  };
  // In order: the touch and large icons the page named, its manifest's icons (the manifest is asked for only when
  // the run reaches it), the conventional /apple-touch-icon.png (the only candidate a page that couldn't be read
  // gets), then any SVG.
  for (const cand of links.filter((l) => l.kind === 'touch' || l.kind === 'icon')) {
    const found = await tryOne(cand);
    if (found) return found;
  }
  if (tried < 5 && html) {
    const man = manifestLink(html, finalUrl);
    if (man && !(privateHost(hostOf(man)) && hostOf(man) !== pageHost)) { // same rule as the icons it names
      try {
        const res = await get(man, opts('text/html,*/*;q=0.8'));
        if (res?.ok) {
          for (const cand of manifestIcons(await res.json(), man)) {
            const found = await tryOne(cand);
            if (found) return found;
          }
        }
      } catch (e) {
        if (abortError(e)) throw e;
      }
    }
  }
  const guess = { url: new URL('/apple-touch-icon.png', finalUrl).href, kind: 'touch', size: 180 };
  const found = await tryOne(guess);
  if (found) return found;
  for (const cand of links.filter((l) => l.kind === 'svg')) {
    const found = await tryOne(cand);
    if (found) return found;
  }
  return '';
}

// ---------- drawing it ----------

// The icon, decoded and redrawn contained on a 128-pixel transparent square, small enough to keep in the dial.
// This runs in the service worker: no Image or createObjectURL there, so a raster goes through createImageBitmap,
// and an SVG — which can't be drawn there at all — goes back as itself (at most 100 KB) for the page to rasterize
// (rasterIcon). '' for a picture that won't decode or a raster smaller than the cache already gives (under 96 px).
export async function drawIcon(blob, kind) {
  try {
    if (kind === 'svg') {
      if (blob.size > 100_000) return '';
      return `data:image/svg+xml;base64,${new Uint8Array(await blob.arrayBuffer()).toBase64()}`;
    }
    const bmp = await createImageBitmap(blob);
    try {
      const w = bmp.width, h = bmp.height;
      if (!w || !h || Math.min(w, h) < 96) return '';
      const canvas = new OffscreenCanvas(128, 128);
      const ctx = canvas.getContext('2d');
      const scale = Math.min(128 / w, 128 / h);
      ctx.drawImage(bmp, (128 - w * scale) / 2, (128 - h * scale) / 2, w * scale, h * scale);
      for (const quality of [0.9, 0.7]) {
        const out = await canvas.convertToBlob({ type: 'image/webp', quality });
        const url = `data:${out.type};base64,${new Uint8Array(await out.arrayBuffer()).toBase64()}`;
        if (url.length <= 80000) return url;
      }
      return ''; // a picture that won't shrink isn't worth the dial's storage
    } finally {
      bmp.close();
    }
  } catch {
    return '';
  }
}

// The new tab page's half: the worker's answer is already a 128-pixel WebP unless it is an SVG (which it couldn't
// draw — an SVG is never what a dial keeps). One is decoded with an Image — a data URL asks nothing of a site —
// and drawn contained on the same 128-pixel square. '' on any failure.
export async function rasterIcon(icon) {
  if (!/^data:image\/svg\+xml/i.test(icon || '')) return /^data:image\//i.test(icon || '') ? icon : ''; // only ever a picture goes into a dial
  try {
    const img = new Image();
    img.src = icon;
    await img.decode();
    const w = img.naturalWidth, h = img.naturalHeight;
    if (!w || !h) return '';
    const canvas = new OffscreenCanvas(128, 128);
    const ctx = canvas.getContext('2d');
    const scale = Math.min(128 / w, 128 / h);
    ctx.drawImage(img, (128 - w * scale) / 2, (128 - h * scale) / 2, w * scale, h * scale);
    for (const quality of [0.9, 0.7]) {
      const out = await canvas.convertToBlob({ type: 'image/webp', quality });
      const url = `data:${out.type};base64,${new Uint8Array(await out.arrayBuffer()).toBase64()}`;
      if (url.length <= 80000) return url;
    }
  } catch {}
  return '';
}

// ---------- the run ----------

// Ask every dial's site for its icon, a few sites at a time; dials of one address share the one answer. `icon`
// gets a site's icon for one address — the worker's siteIcon by way of newtab.js's message, in the tests a stub.
// Progress and each won icon go back through the callbacks; the caller's signal stops new work, what is under way finishes.
export async function sharpen(dials, { icon = siteIcon, onIcon, onProgress, signal, concurrency = 4, ...deps } = {}) {
  const byUrl = new Map(); // one address, one icon call
  for (const dial of dials) {
    if (!byUrl.has(dial.url)) byUrl.set(dial.url, []);
    byUrl.get(dial.url).push(dial);
  }
  const sites = [...byUrl.values()];
  let next = 0, done = 0, got = 0, cancelled = false;
  const worker = async () => {
    while (next < sites.length && !signal?.aborted) {
      const list = sites[next++];
      const found = await icon(list[0].url, { signal, ...deps });
      for (const dial of list) {
        if (found) {
          got++;
          await onIcon?.(dial, found);
        }
        done++;
        await onProgress?.({ done, total: dials.length, got, dial, icon: found });
      }
    }
  };
  try {
    await Promise.all(Array.from({ length: Math.min(concurrency, sites.length) || 1 }, worker));
  } catch (e) {
    if (!abortError(e)) throw e;
  }
  cancelled = Boolean(signal?.aborted);
  return { got, total: dials.length, cancelled };
}
