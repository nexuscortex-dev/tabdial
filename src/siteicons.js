// Site icons: the browser's favicon cache in Chrome and Edge, or each site's own /favicon.ico in Firefox.
// `findIcon` also remembers when an address borrows the icon of its www./non-www. twin: sites often redirect there,
// and the browser keeps the icon under the address it landed on. Both caches are only shortcuts; losing them costs nothing.
export function faviconSource(pageUrl, size = 64, browserIcons = true) {
  if (!browserIcons) {
    try {
      const { protocol, origin } = new URL(pageUrl);
      return /^https?:$/.test(protocol) ? `${origin}/favicon.ico` : '';
    } catch {
      return '';
    }
  }
  const u = new URL(chrome.runtime.getURL('/_favicon/'));
  u.searchParams.set('pageUrl', pageUrl);
  u.searchParams.set('size', String(size));
  return u.toString();
}

// A deterministic hue for a host, for the soft color badge a dial gets when no icon color can be read (Firefox can
// refuse cross-origin pixel reads). The leading www. makes no difference; an invalid address gets a quiet blue.
export function hostHue(url) {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '');
    if (!host) return 210;
    let hash = 2166136261; // FNV-1a: stable across browsers, and no network or storage is involved
    for (let i = 0; i < host.length; i++) {
      hash ^= host.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0) % 360;
  } catch {
    return 210;
  }
}

// HSL h 58% 48% as integers: colorful enough to tell hosts apart, soft enough to sit behind a monogram.
export function hostTint(url) {
  const h = hostHue(url);
  const s = 0.58;
  const l = 0.48;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const [r, g, b] = h < 60 ? [c, x, 0]
    : h < 120 ? [x, c, 0]
      : h < 180 ? [0, c, x]
        : h < 240 ? [0, x, c]
          : h < 300 ? [x, 0, c]
            : [c, 0, x];
  const m = l - c / 2;
  return [r, g, b].map((v) => Math.round((v + m) * 255));
}

export async function pixels(src, edge = 64) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const ctx = new OffscreenCanvas(edge, edge).getContext('2d', { willReadFrequently: true });
  // Don't let canvas interpolation invent detail a small source doesn't have; large sources still get smooth downscaling.
  ctx.imageSmoothingEnabled = img.naturalWidth >= edge && img.naturalHeight >= edge;
  ctx.drawImage(img, 0, 0, edge, edge);
  return { data: ctx.getImageData(0, 0, edge, edge).data, width: img.naturalWidth, height: img.naturalHeight };
}

// Naturally smaller pictures are classified by `naturalWidth`/`naturalHeight` where they are read. Chromium 153's
// `_favicon/?size=64` doesn't hand back the site's original bitmap, though: a site whose cached icon is only 16 or
// 32 pixels still decodes with `naturalWidth` 64, enlarged by nearest-neighbor pixel replication (measured with the
// store-shots profile). For those already-64 canvases this is the fallback estimate. Shrinking to a candidate size
// and enlarging nearest-neighbor back means, for an integer enlargement, comparing each pixel with the average of
// its block. A solid picture gives no evidence either way and is kept sharp treatment (64) rather than mistaken for
// a small logo.
export function sourceSize(data, edge) {
  if (!Number.isInteger(edge) || edge < 16 || !data || data.length !== edge * edge * 4) return 64;
  let solid = true;
  for (let i = 4; i < data.length && solid; i += 4) {
    for (let c = 0; c < 4; c++) if (data[i + c] !== data[c]) solid = false;
  }
  if (solid) return 64;
  for (const small of [16, 32]) {
    if (edge % small) continue;
    const block = edge / small;
    let difference = 0;
    let compared = 0;
    for (let by = 0; by < edge; by += block) {
      for (let bx = 0; bx < edge; bx += block) {
        const sum = [0, 0, 0, 0];
        for (let y = by; y < by + block; y++) {
          for (let x = bx; x < bx + block; x++) {
            const i = (y * edge + x) * 4;
            for (let c = 0; c < 4; c++) sum[c] += data[i + c];
          }
        }
        const pixelsInBlock = block * block;
        for (let y = by; y < by + block; y++) {
          for (let x = bx; x < bx + block; x++) {
            const i = (y * edge + x) * 4;
            for (let c = 0; c < 4; c++) {
              difference += Math.abs(data[i + c] - sum[c] / pixelsInBlock);
              compared++;
            }
          }
        }
      }
    }
    if (difference / compared <= 2) return small;
  }
  return 64;
}

// The most common strong color among the icon's opaque pixels (colors bucketed coarsely), or null if it has none.
export function mainColor(data) {
  const buckets = new Map();
  for (let i = 0; i < data.length; i += 4) {
    const [r, g, b, a] = data.subarray(i, i + 4);
    if (a < 160 || Math.max(r, g, b) - Math.min(r, g, b) < 60) continue;
    const key = (r >> 5) << 6 | (g >> 5) << 3 | b >> 5;
    const sum = buckets.get(key) || [0, 0, 0, 0];
    buckets.set(key, [sum[0] + r, sum[1] + g, sum[2] + b, sum[3] + 1]);
  }
  const top = [...buckets.values()].sort((x, y) => y[3] - x[3])[0];
  const enough = Math.max(6, Math.round(data.length / 4 / 170)); // 6 pixels of a 32×32 picture, the same share of a larger one
  return top?.[3] >= enough ? top.slice(0, 3).map((v) => Math.round(v / top[3])) : null;
}

// What kind of picture the icon is, for the plate under it (newtab.js iconCover): [r, g, b] when the icon paints its
// own square, 'mono' for one flat tone on transparent — a black or white glyph the page draws in the theme's ink —
// 'bright' for a colored glyph light enough to read on a dark plate, and '' when there's too little to tell, which
// keeps the light plate it has always had.
export function iconLook(data, edge = 64) {
  if (!data || data.length !== edge * edge * 4) return '';
  let count = 0;
  let minX = edge, minY = edge, maxX = -1, maxY = -1;
  for (let y = 0; y < edge; y++) {
    for (let x = 0; x < edge; x++) {
      if (data[(y * edge + x) * 4 + 3] >= 128) {
        count++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (count < 12) return '';
  const w = maxX - minX + 1, h = maxY - minY + 1;
  // A filled plate is any solid silhouette — a square or a badge like a disc — painted one flat color with something
  // on it. Every row and column through the middle half of the box is opaque end to end, holes (a mark's cutout, a
  // ring) don't count; the fill's color is sampled a few pixels in from each side, where an outline posing as a fill
  // or a rounded corner would give it away. And a plain silhouette is a glyph, not a plate: it takes the tests below.
  if (w >= 0.6 * edge && h >= 0.6 * edge) {
    let span = 0, holes = 0;
    const samples = [];
    // One row or column of the box's middle half: opaque from its first to its last painted pixel (every unpainted
    // pixel between them is a hole), sampled a few pixels in from each end.
    const scan = (outer, from, to, at) => {
      let first = -1, last = -1;
      for (let inner = from; inner <= to; inner++) {
        if (data[at(outer, inner) * 4 + 3] >= 128) { if (first < 0) first = inner; last = inner; }
      }
      if (first < 0) { span += to - from + 1; holes += to - from + 1; return; }
      span += last - first + 1;
      for (let inner = first; inner <= last; inner++) if (data[at(outer, inner) * 4 + 3] < 128) holes++;
      for (const inner of [first + 2, first + 4, last - 2, last - 4]) samples.push(at(outer, inner));
    };
    for (let y = minY + Math.round(h * 0.25); y < minY + Math.round(h * 0.75); y++) scan(y, minX, maxX, (row, x) => row * edge + x);
    for (let x = minX + Math.round(w * 0.25); x < minX + Math.round(w * 0.75); x++) scan(x, minY, maxY, (col, y) => y * edge + col);
    const solid = samples.filter((i) => data[i * 4 + 3] >= 240);
    if (holes / span <= 0.03 && samples.length && solid.length / samples.length >= 0.9) {
      // The fill's color is the solid samples' median a channel at a time: a few samples landing on the drawn mark
      // can't pull it off the flat color the way an average would.
      const median = [0, 1, 2].map((c) => {
        const vals = solid.map((i) => data[i * 4 + c]).sort((a, b) => a - b);
        return vals[Math.floor(vals.length / 2)];
      });
      const same = solid.filter((i) => [0, 1, 2].every((c) => Math.abs(data[i * 4 + c] - median[c]) <= 16));
      if (same.length / samples.length >= 0.9) {
        // Something is drawn on the fill: enough opaque pixels are a different color.
        let marked = 0;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i + 3] >= 128 && [0, 1, 2].some((c) => Math.abs(data[i + c] - median[c]) > 40)) marked++;
        }
        if (marked / count >= 0.04) return median;
      }
    }
  }
  // A glyph on transparent is nearly all one tone (nothing colorful), all dark or all light; a colored glyph that is
  // light enough overall can sit on a dark plate. The rest could be anything: say nothing.
  let unsat = 0, dark = 0, light = 0, lumaSum = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const [r, g, b] = [data[i], data[i + 1], data[i + 2]];
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    lumaSum += luma;
    if (Math.max(r, g, b) - Math.min(r, g, b) <= 40) unsat++;
    if (luma <= 90) dark++;
    if (luma >= 190) light++;
  }
  if (unsat / count >= 0.97 && (dark / count >= 0.97 || light / count >= 0.97)) return 'mono';
  return lumaSum / count >= 96 ? 'bright' : '';
}

// Whether the picture is painted right up to its canvas's four sides — a photo or a gradient, not a glyph on
// transparent: of the pixels one in from each side's middle 60%, nearly all are opaque.
export function bleeds(data, edge = 64) {
  if (!data || data.length !== edge * edge * 4) return false;
  let total = 0, opaque = 0;
  const at = (x, y) => data[(y * edge + x) * 4 + 3];
  for (let i = Math.floor(edge * 0.2); i <= Math.ceil(edge * 0.8) - 1; i++) {
    total += 4;
    if (at(i, 1) >= 240) opaque++;
    if (at(i, edge - 2) >= 240) opaque++;
    if (at(1, i) >= 240) opaque++;
    if (at(edge - 2, i) >= 240) opaque++;
  }
  return opaque / total >= 0.95;
}

// ---------- custom dial image classification ----------
export const IMAGE_ASPECT_MIN = 0.8;
export const IMAGE_ASPECT_MAX = 1.25;
export const LIGHT_LOGO_LUMA = 180;

// True when a picture has visible pixels and most of its outer border or corners are transparent (a cut-out logo,
// badge or wordmark, whatever its aspect ratio).
export function transparentFrame(data, width, height) {
  if (!data || !Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || data.length !== width * height * 4) return false;
  let visible = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] >= 128) visible++;
  if (!visible) return false;
  const alphaAt = (x, y) => data[(y * width + x) * 4 + 3];
  let edgeTotal = 0, edgeClear = 0;
  for (let x = 0; x < width; x++) {
    edgeTotal++;
    if (alphaAt(x, 0) < 128) edgeClear++;
    if (height > 1) {
      edgeTotal++;
      if (alphaAt(x, height - 1) < 128) edgeClear++;
    }
  }
  for (let y = 1; y < height - 1; y++) {
    edgeTotal++;
    if (alphaAt(0, y) < 128) edgeClear++;
    if (width > 1) {
      edgeTotal++;
      if (alphaAt(width - 1, y) < 128) edgeClear++;
    }
  }
  const cw = Math.max(1, Math.round(width * 0.12));
  const ch = Math.max(1, Math.round(height * 0.12));
  let cornerTotal = 0, cornerClear = 0;
  for (const x0 of width > cw ? [0, width - cw] : [0]) {
    for (const y0 of height > ch ? [0, height - ch] : [0]) {
      for (let y = y0; y < y0 + ch; y++) {
        for (let x = x0; x < x0 + cw; x++) {
          cornerTotal++;
          if (alphaAt(x, y) < 128) cornerClear++;
        }
      }
    }
  }
  return (edgeTotal > 0 && edgeClear / edgeTotal >= 0.5) || (cornerTotal > 0 && cornerClear / cornerTotal >= 0.6);
}

// True when a picture contains visible pixels alongside meaningful transparency (at least 1% transparent pixels).
export function hasTransparency(data) {
  if (!data || data.length < 4 || data.length % 4 !== 0) return false;
  const total = data.length / 4;
  let visible = 0, clear = 0;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] >= 128) visible++;
    if (data[i] < 220) clear++;
  }
  return visible > 0 && clear / total >= 0.01;
}

// Alpha-weighted average BT.601 luminance of the visible pixels (0..255), or null when none are visible.
export function averageLuma(data) {
  if (!data || data.length < 4 || data.length % 4 !== 0) return null;
  let sum = 0, weight = 0;
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a < 128) continue;
    const w = a / 255;
    sum += (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]) * w;
    weight += w;
  }
  return weight > 0 ? sum / weight : null;
}

// True when a transparent logo's visible pixels are light enough to disappear on a white chip.
export function isLightLogo(data) {
  const luma = averageLuma(data);
  return luma !== null && luma >= LIGHT_LOGO_LUMA;
}

// Classifies a dial's own picture as 'logo' or 'picture':
// - data:image/svg+xml (the dialog's custom emoji/text icons) and unreadable images stay 'picture' (filled cover).
// - Roughly square pictures (0.8..1.25) or pictures with transparent borders/corners are 'logo'.
export function classifyImage({ width = 0, height = 0, data = null, dataWidth = width, dataHeight = height, isSvg = false } = {}) {
  if (isSvg) {
    return { kind: 'picture', aspect: width > 0 && height > 0 ? width / height : 1, square: false, transparent: false, light: false, rgb: null, hasPixels: false, isSvg: true };
  }
  if (!(width > 0 && height > 0)) {
    return { kind: 'picture', aspect: 0, square: false, transparent: false, light: false, rgb: null, hasPixels: false };
  }
  const aspect = width / height;
  const square = aspect >= IMAGE_ASPECT_MIN && aspect <= IMAGE_ASPECT_MAX;
  const hasPixels = Boolean(data && dataWidth > 0 && dataHeight > 0 && data.length === dataWidth * dataHeight * 4);
  const edgeClear = hasPixels ? transparentFrame(data, dataWidth, dataHeight) : false;
  const transparent = hasPixels ? (edgeClear || hasTransparency(data)) : false;
  const kind = square || edgeClear ? 'logo' : 'picture';
  const light = kind === 'logo' && transparent && hasPixels ? isLightLogo(data) : false;
  const rgb = hasPixels ? mainColor(data) : null;
  return { kind, aspect, square, transparent, light, rgb, hasPixels };
}

// ---------- JPEG / PNG header peeking (synchronous, prefix-only) ----------
const decodeBase64Prefix = (b64, maxBytes) => {
  const maxChars = Math.min(b64.length, Math.ceil(maxBytes / 3) * 4);
  const aligned = maxChars - (maxChars % 4);
  if (aligned <= 0) return new Uint8Array(0);
  try {
    const raw = atob(b64.slice(0, aligned));
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  } catch {
    return new Uint8Array(0);
  }
};

const u16be = (b, i) => (b[i] << 8) | b[i + 1];
const u32be = (b, i) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];

const JPEG_SOF_MARKERS = new Set([0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF]);

const parseJpegHeader = (bytes) => {
  if (bytes.length < 4 || bytes[0] !== 0xFF || bytes[1] !== 0xD8) return { done: true, header: null };
  let i = 2;
  while (i < bytes.length) {
    if (bytes[i] !== 0xFF) return { done: true, header: null };
    while (i < bytes.length && bytes[i] === 0xFF) i++;
    if (i >= bytes.length) return { done: false, header: null };
    const marker = bytes[i++];
    if (marker === 0xD9 || marker === 0xDA) return { done: true, header: null };
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xD0 && marker <= 0xD8)) continue;
    if (i + 2 > bytes.length) return { done: false, header: null };
    const len = u16be(bytes, i);
    if (len < 2) return { done: true, header: null };
    if (JPEG_SOF_MARKERS.has(marker)) {
      if (i + 7 > bytes.length) return { done: false, header: null };
      const height = u16be(bytes, i + 3);
      const width = u16be(bytes, i + 5);
      if (width > 0 && height > 0) {
        // JPEG has no alpha channel. EXIF 90/270 rotation swaps width and height, which preserves whether the image
        // lies inside [0.8, 1.25] because 1 / 1.25 === 0.8.
        return { done: true, header: { format: 'jpeg', width, height, opaque: true } };
      }
      return { done: true, header: null };
    }
    i += len;
  }
  return { done: false, header: null };
};

const parsePngHeader = (bytes) => {
  const sig = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
  if (bytes.length < 8) return { done: false, header: null };
  for (let i = 0; i < 8; i++) if (bytes[i] !== sig[i]) return { done: true, header: null };
  let i = 8;
  let width = 0, height = 0, colorType = -1;
  while (i + 8 <= bytes.length) {
    const len = u32be(bytes, i);
    const type = String.fromCharCode(bytes[i + 4], bytes[i + 5], bytes[i + 6], bytes[i + 7]);
    const dataAt = i + 8;
    if (type === 'IHDR') {
      if (len < 13) return { done: true, header: null };
      if (dataAt + 13 > bytes.length) return { done: false, header: null };
      width = u32be(bytes, dataAt);
      height = u32be(bytes, dataAt + 4);
      colorType = bytes[dataAt + 9];
      if (!(width > 0 && height > 0)) return { done: true, header: null };
      if (colorType === 4 || colorType === 6) {
        return { done: true, header: { format: 'png', width, height, opaque: false } };
      }
      if (colorType !== 0 && colorType !== 2 && colorType !== 3) return { done: true, header: null };
    } else if (type === 'tRNS') {
      return { done: true, header: width > 0 ? { format: 'png', width, height, opaque: false } : null };
    } else if (type === 'IDAT' || type === 'IEND') {
      return { done: true, header: width > 0 ? { format: 'png', width, height, opaque: true } : null };
    }
    const next = dataAt + len + 4;
    if (next < i) return { done: true, header: null };
    i = next;
  }
  return { done: false, header: null };
};

// Synchronously reads dimensions and guaranteed opacity from a base64 JPEG or PNG data: URL prefix (at most 64 KB
// decoded, usually only 3 KB). Returns null when the format is unsupported or the header cannot be read safely.
export function readImageHeader(src) {
  if (typeof src !== 'string') return null;
  const m = /^data:image\/(jpe?g|png)(?:;[^,]*)?;base64,/i.exec(src);
  if (!m) return null;
  const isPng = m[1].toLowerCase() === 'png';
  const b64 = src.slice(m[0].length);
  for (const limit of [3072, 16384, 65536]) {
    const bytes = decodeBase64Prefix(b64, limit);
    if (!bytes.length) return null;
    const result = isPng ? parsePngHeader(bytes) : parseJpegHeader(bytes);
    if (result.done) return result.header;
    if (bytes.length < Math.floor(Math.min(b64.length, Math.ceil(limit / 3) * 4) / 4) * 3) break;
  }
  return null;
}

// Synchronously classifies a data: JPEG/PNG screenshot as 'picture' on frame 1 when its header proves it is opaque and
// outside the square logo aspect range [0.8, 1.25]. Returns null for anything needing async pixel probing.
export function peekImageShape(src) {
  const header = readImageHeader(src);
  if (!header?.opaque || !(header.width > 0 && header.height > 0)) return null;
  const aspect = header.width / header.height;
  if (aspect >= IMAGE_ASPECT_MIN && aspect <= IMAGE_ASPECT_MAX) return null;
  return classifyImage({ width: header.width, height: header.height, data: null });
}

// ---------- Manual display mode stored inside the image string ----------
// Stored directly on the image URL so it travels with the picture across every sync, backup, team and merge path:
// - data: URLs get a media-type parameter before any trailing `;base64` (e.g. `data:image/webp;tabdial-fit=contain;base64,...`).
// - http(s) URLs get a fragment entry (`#tabdial-fit=contain` or `&tabdial-fit=contain`), never sent to servers.
// Unset (auto) leaves the original image string untouched. Only this marker name and these two values are recognized.
const IMAGE_FIT_VALUES = new Set(['contain', 'cover']);
const IMAGE_FIT_PARAM = /^tabdial-fit=(contain|cover)$/;
export const IMAGE_FIT_RESERVE = ';tabdial-fit=contain'.length;

const isDataUrl = (s) => /^data:/i.test(s);
const isHttpImageUrl = (s) => /^https?:\/\//i.test(s);

export function imageFit(image) {
  if (typeof image !== 'string' || !image) return '';
  if (isDataUrl(image)) {
    const comma = image.indexOf(',');
    if (comma < 0) return '';
    const params = image.slice(5, comma).split(';').slice(1);
    let found = '';
    for (const part of params) {
      const m = IMAGE_FIT_PARAM.exec(part);
      if (m) found = m[1];
    }
    return found;
  }
  if (isHttpImageUrl(image)) {
    const hash = image.indexOf('#');
    if (hash < 0) return '';
    const parts = image.slice(hash + 1).split('&');
    let found = '';
    for (const part of parts) {
      const m = IMAGE_FIT_PARAM.exec(part);
      if (m) found = m[1];
    }
    return found;
  }
  return '';
}

export function withImageFit(image, fit = '') {
  if (typeof image !== 'string' || !image) return '';
  const next = IMAGE_FIT_VALUES.has(fit) ? fit : '';
  if (isDataUrl(image)) {
    const comma = image.indexOf(',');
    if (comma < 0) return image;
    const scheme = image.slice(0, 5);
    const [media, ...params] = image.slice(5, comma).split(';');
    const hasMarker = params.some((p) => IMAGE_FIT_PARAM.test(p));
    if (!next && !hasMarker) return image;
    const kept = params.filter((p) => !IMAGE_FIT_PARAM.test(p));
    if (next) {
      const last = kept.at(-1);
      if (last?.trim().toLowerCase() === 'base64') kept.splice(kept.length - 1, 0, `tabdial-fit=${next}`);
      else kept.push(`tabdial-fit=${next}`);
    }
    return `${scheme}${[media, ...kept].join(';')}${image.slice(comma)}`;
  }
  if (isHttpImageUrl(image)) {
    const hash = image.indexOf('#');
    const base = hash < 0 ? image : image.slice(0, hash);
    const rawParts = hash < 0 ? [] : image.slice(hash + 1).split('&');
    const hasMarker = rawParts.some((p) => IMAGE_FIT_PARAM.test(p));
    if (!next && !hasMarker) return image;
    const kept = rawParts.filter((p) => !IMAGE_FIT_PARAM.test(p));
    if (kept.length === 1 && !kept[0]) kept.length = 0; // a bare trailing '#'
    if (next) kept.push(`tabdial-fit=${next}`);
    return kept.length ? `${base}#${kept.join('&')}` : base;
  }
  return image;
}

// ---------- SVG sizing (pure calculation + DOMParser wrapper) ----------
const SVG_UNIT_TO_PX = {
  '': 1,
  px: 1,
  pt: 96 / 72,
  pc: 16,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
  q: 96 / 101.6,
};

export function parseSvgLength(val) {
  if (typeof val !== 'string') return { px: 0, known: false, zero: false };
  const m = /^\s*([+-]?\d*\.?\d+(?:e[+-]?\d+)?)\s*([a-z%]*)\s*$/i.exec(val);
  if (!m) return { px: 0, known: false, zero: false };
  const num = Number(m[1]);
  const unit = m[2].toLowerCase();
  if (!Number.isFinite(num)) return { px: 0, known: false, zero: false };
  if (num === 0) return { px: 0, known: false, zero: true };
  if (!(unit in SVG_UNIT_TO_PX) || num < 0) return { px: 0, known: false, zero: false };
  const px = num * SVG_UNIT_TO_PX[unit];
  return px > 0 ? { px, known: true, zero: false } : { px: 0, known: false, zero: false };
}

export function parseSvgViewBox(val) {
  if (typeof val !== 'string') return null;
  const parts = val.trim().split(/[\s,]+/).map(Number);
  if (parts.length !== 4 || !parts.every(Number.isFinite) || !(parts[2] > 0 && parts[3] > 0)) return null;
  return { x: parts[0], y: parts[1], w: parts[2], h: parts[3] };
}

// Computes target width/height (and a synthesized viewBox when missing for known px/absolute dimensions) so vector
// SVGs rasterize cleanly with their longest edge at `targetEdge`. Returns nulls for fields that should stay untouched.
export function computeSvgSize({ widthAttr = null, heightAttr = null, viewBoxAttr = null } = {}, targetEdge = 640) {
  const wInfo = parseSvgLength(widthAttr);
  const hInfo = parseSvgLength(heightAttr);
  const vb = parseSvgViewBox(viewBoxAttr);
  const wUnknown = Boolean(widthAttr != null && widthAttr.trim() && !wInfo.known && !wInfo.zero);
  const hUnknown = Boolean(heightAttr != null && heightAttr.trim() && !hInfo.known && !hInfo.zero);
  const scaleToTarget = (bw, bh) => {
    const scale = targetEdge / Math.max(bw, bh);
    return {
      width: Math.max(1, Math.round(bw * scale)),
      height: Math.max(1, Math.round(bh * scale)),
    };
  };

  if (vb) {
    let bw = vb.w, bh = vb.h;
    if (wInfo.known && hInfo.known) {
      bw = wInfo.px;
      bh = hInfo.px;
    } else if (wInfo.known) {
      bw = wInfo.px;
      bh = (wInfo.px * vb.h) / vb.w;
    } else if (hInfo.known) {
      bh = hInfo.px;
      bw = (hInfo.px * vb.w) / vb.h;
    }
    const scaled = scaleToTarget(bw, bh);
    return { ...scaled, viewBox: null };
  }

  // Without viewBox, relative units (em, rem, %, etc.) cannot be converted safely: leave the SVG for the browser.
  if (wUnknown || hUnknown) return { width: null, height: null, viewBox: null };
  if (wInfo.known && hInfo.known) {
    const scaled = scaleToTarget(wInfo.px, hInfo.px);
    return { ...scaled, viewBox: `0 0 ${wInfo.px} ${hInfo.px}` };
  }
  if (wInfo.known || hInfo.known) return { width: null, height: null, viewBox: null };
  return { width: targetEdge, height: targetEdge, viewBox: null };
}

// Parses an SVG via DOMParser, scales its root dimensions to `targetEdge` (synthesizing viewBox when missing for
// known px/absolute sizes), and serializes it back. Falls back to the original text if parsing fails or DOMParser is
// unavailable.
export function ensureSvgSize(svgText, targetEdge = 640) {
  if (typeof svgText !== 'string' || typeof DOMParser !== 'function' || typeof XMLSerializer !== 'function') return svgText;
  let doc;
  try {
    doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
  } catch {
    return svgText;
  }
  if (!doc || doc.querySelector('parsererror')) return svgText;
  const root = doc.documentElement;
  if (!root || root.localName !== 'svg') return svgText;
  const plan = computeSvgSize({
    widthAttr: root.getAttribute('width'),
    heightAttr: root.getAttribute('height'),
    viewBoxAttr: root.getAttribute('viewBox'),
  }, targetEdge);
  if (plan.viewBox === null && plan.width === null && plan.height === null) return svgText;
  if (plan.viewBox !== null) root.setAttribute('viewBox', plan.viewBox);
  if (plan.width !== null) root.setAttribute('width', String(plan.width));
  if (plan.height !== null) root.setAttribute('height', String(plan.height));
  return new XMLSerializer().serializeToString(doc);
}

// Loads a dial picture and classifies it. data: images are read straight away (with header fast-path); http(s) images
// load plainly once without CORS or pixel reads, classifying by aspect ratio only.
export async function probeImage(src, maxEdge = 64) {
  if (!src) return classifyImage({ width: 0, height: 0 });
  if (/^data:image\/svg\+xml/i.test(src)) return classifyImage({ isSvg: true });
  const peeked = peekImageShape(src);
  if (peeked) return peeked;
  const img = new Image();
  img.src = src;
  try {
    await img.decode();
  } catch {
    return classifyImage({ width: 0, height: 0 });
  }
  const width = img.naturalWidth;
  const height = img.naturalHeight;
  if (!(width > 0 && height > 0)) return classifyImage({ width: 0, height: 0 });
  if (/^https?:\/\//i.test(src)) {
    return classifyImage({ width, height, data: null });
  }
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  const dw = Math.max(1, Math.round(width * scale));
  const dh = Math.max(1, Math.round(height * scale));
  let data = null;
  try {
    const canvas = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(dw, dh) : Object.assign(document.createElement('canvas'), { width: dw, height: dh });
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (ctx) {
      ctx.drawImage(img, 0, 0, dw, dh);
      data = ctx.getImageData(0, 0, dw, dh).data;
    }
  } catch {
    data = null;
  }
  return classifyImage({ width, height, data, dataWidth: dw, dataHeight: dh });
}

// The same address with the host's www. added or removed, where that can name the site it redirects to.
export function wwwVariant(pageUrl) {
  try {
    const url = new URL(pageUrl);
    if (!/^https?:$/.test(url.protocol)) return '';
    const host = url.hostname;
    const ip = /^\d+\.\d+\.\d+\.\d+$/.test(host) || host.startsWith('[');
    if (!host || ip || host === 'localhost' || host.endsWith('.localhost')) return '';
    url.hostname = host.startsWith('www.') ? host.slice(4) : `www.${host}`;
    return url.href;
  } catch {
    return '';
  }
}

const readCache = (storage, key) => {
  try { return JSON.parse(storage?.getItem(key)) || {}; } catch { return {}; }
};
const writeCache = (storage, key, value) => {
  try { storage?.setItem(key, JSON.stringify(value)); } catch {}
};

export function iconStore({ browserIcons, readPixels = pixels, storage = globalThis.localStorage, ownIcon = () => undefined } = {}) {
  const icons = readCache(storage, 'icons'); // per address: [r, g, b], [] for a black-and-white icon, nothing for none
  const iconVia = readCache(storage, 'iconVia'); // address -> the www./non-www. address whose icon it borrows
  const iconRes = readCache(storage, 'iconRes'); // address -> 16, 32, 64 or 128: about how big the icon's own bitmap is
  const iconLooks = readCache(storage, 'iconLook'); // address -> [r, g, b], 'mono', 'bright' or 'full' (iconLook); nothing stored for ''
  let blank; // the browser's stand-in globe for sites it has no icon for

  // readPixels normally returns pixels()' { data, width, height }; the tests may inject the bare pixel array.
  // A naturally small picture is small no matter what the canvas pixels suggest, and a large one — the 128-pixel
  // icon "Get sharper icons" (hires.js) keeps in a dial, or a large Firefox favicon — is large: own pictures and
  // Firefox favicons decode at their real size (unlike Chromium's favicon cache, which already hands out a 64-pixel
  // enlargement).
  const measured = (raster) => {
    const { data, width, height } = raster.data ? raster : { data: raster };
    const edge = Math.sqrt(data.length / 4);
    const side = width && height ? Math.min(width, height) : 0;
    const natural = side && side !== 64 ? (side <= 23 ? 16 : side <= 47 ? 32 : side >= 96 ? 128 : 64) : 0;
    const res = natural || sourceSize(data, edge);
    const look = iconLook(data, edge);
    // 'full': an opaque picture edge to edge that isn't one flat color — a gradient, a photo. Only a 128-pixel icon
    // can earn it; newtab.js draws it as the whole plate.
    return { rgb: mainColor(data) || [], res, look: res === 128 && !Array.isArray(look) && bleeds(data, edge) ? 'full' : look };
  };

  // The color as stored in `icons` and the measured source size, or nulls when the site has no icon (the browser has
  // none, or in Firefox, the site's /favicon.ico doesn't load). Firefox can refuse cross-origin pixel reads: the icon
  // is there, but nothing is known about it, so it keeps the full-size treatment (64).
  async function directIcon(url) {
    try {
      const own = ownIcon(url);
      if (own) return measured(await readPixels(own, 64)); // the dial carries this picture; no site or browser cache is asked
      if (!browserIcons) {
        try {
          return measured(await readPixels(faviconSource(url, 64, false), 64));
        } catch (e) {
          if (e.name === 'SecurityError') return { rgb: [], res: 64 };
          throw e;
        }
      }
      blank ??= readPixels(faviconSource('https://tabdial.invalid/', 64, true), 64);
      const [raster, none] = await Promise.all([readPixels(faviconSource(url, 64, true), 64), blank]);
      const data = raster.data || raster;
      const blankData = none.data || none;
      return data.some((v, i) => v !== blankData[i]) ? measured(raster) : { rgb: null, res: null };
    } catch {
      return { rgb: null, res: null };
    }
  }

  async function findIcon(url) {
    const own = ownIcon(url);
    let { rgb, res, look } = await directIcon(url);
    let via = '';
    if (!rgb && browserIcons && !own) {
      const other = wwwVariant(url);
      if (other) {
        const twin = await directIcon(other);
        if (twin.rgb) {
          rgb = twin.rgb;
          res = twin.res;
          look = twin.look;
          via = other;
        }
      }
    }
    if (String(rgb) !== String(icons[url] || null)) {
      if (rgb) icons[url] = rgb; else delete icons[url];
      writeCache(storage, 'icons', icons);
    }
    if ((iconVia[url] || '') !== via) {
      if (via) iconVia[url] = via; else delete iconVia[url];
      writeCache(storage, 'iconVia', iconVia);
    }
    if ((iconRes[url] || null) !== res) {
      if (res) iconRes[url] = res; else delete iconRes[url];
      writeCache(storage, 'iconRes', iconRes);
    }
    if (String(iconLooks[url] ?? null) !== String(look || null)) {
      if (look) iconLooks[url] = look; else delete iconLooks[url];
      writeCache(storage, 'iconLook', iconLooks);
    }
    return rgb;
  }

  const faviconUrl = (pageUrl, size = 64) => ownIcon(pageUrl) || faviconSource(browserIcons ? iconVia[pageUrl] || pageUrl : pageUrl, size, browserIcons);
  return { findIcon, faviconUrl, icons, iconVia, iconRes, iconLook: iconLooks };
}
