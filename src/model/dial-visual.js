// Pure JS image header parsing, legacy thumbnail classification, and dial visual resolution (Layer 0, zero deps).
// Supports JPEG, PNG (colorType + tRNS), WebP (VP8X / VP8L / VP8 + ALPH), and SVG data URLs or bytes.

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64_LUT = new Int16Array(128).fill(-1);
for (let i = 0; i < B64_CHARS.length; i++) B64_LUT[B64_CHARS.charCodeAt(i)] = i;

const PNG_SIG = [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
const JPEG_SOF_MARKERS = new Set([0xC0, 0xC1, 0xC2, 0xC3, 0xC5, 0xC6, 0xC7, 0xC9, 0xCA, 0xCB, 0xCD, 0xCE, 0xCF]);
const SVG_UNIT_TO_PX = { '': 1, px: 1, pt: 96 / 72, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, q: 96 / 101.6 };
const CUSTOM_ASPECT_MAX = 1.35;
const FIT_PARAM_RE = /^tabdial-fit=(contain|cover)$/i;
const PREFIX_LIMITS = [3072, 16384, 65536];
const utf8 = new TextDecoder('utf-8', { fatal: false });

const u16be = (b, i) => (b[i] << 8) | b[i + 1];
const u16le = (b, i) => b[i] | (b[i + 1] << 8);
const u24le = (b, i) => b[i] | (b[i + 1] << 8) | (b[i + 2] << 16);
const u32be = (b, i) => ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3];
const u32le = (b, i) => b[i] + (b[i + 1] << 8) + (b[i + 2] << 16) + ((b[i + 3] << 24) >>> 0);
const fourCC = (b, i) => String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3]);

const headerObj = (format, width, height, opaque) => ({
  format,
  width,
  height,
  opaque: Boolean(opaque),
  hasAlpha: !opaque,
  aspect: width > 0 && height > 0 ? width / height : 0,
});

function decodeBase64Prefix(b64, maxBytes) {
  const clean = b64.slice(0, Math.min(b64.length, Math.ceil(maxBytes / 3) * 4 + 32)).replace(/\s+/g, '');
  const aligned = Math.min(clean.length - (clean.length % 4), Math.ceil(maxBytes / 3) * 4);
  if (aligned <= 0) return new Uint8Array(0);
  const pad = aligned === clean.length && clean.endsWith('==') ? 2 : aligned === clean.length && clean.endsWith('=') ? 1 : 0;
  const out = new Uint8Array((aligned >> 2) * 3 - pad);
  let j = 0;
  for (let i = 0; i < aligned; i += 4) {
    const c0 = clean.charCodeAt(i);
    const c1 = clean.charCodeAt(i + 1);
    const c2 = clean.charCodeAt(i + 2);
    const c3 = clean.charCodeAt(i + 3);
    const v0 = c0 < 128 ? B64_LUT[c0] : -1;
    const v1 = c1 < 128 ? B64_LUT[c1] : -1;
    const v2 = c2 === 61 && i + 4 === clean.length ? 0 : (c2 < 128 ? B64_LUT[c2] : -1);
    const v3 = c3 === 61 && i + 4 === clean.length ? 0 : (c3 < 128 ? B64_LUT[c3] : -1);
    if (v0 < 0 || v1 < 0 || v2 < 0 || v3 < 0) return new Uint8Array(0);
    out[j++] = (v0 << 2) | (v1 >> 4);
    if (c2 !== 61) out[j++] = ((v1 & 15) << 4) | (v2 >> 2);
    if (c3 !== 61) out[j++] = ((v2 & 3) << 6) | v3;
  }
  return out;
}

// ---------- Format Parsers ----------

function parseJpegHeader(bytes) {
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
      return { done: true, header: width > 0 && height > 0 ? headerObj('jpeg', width, height, true) : null };
    }
    i += len;
  }
  return { done: false, header: null };
}

function parsePngHeader(bytes) {
  if (bytes.length < 8) return { done: false, header: null };
  for (let i = 0; i < 8; i++) if (bytes[i] !== PNG_SIG[i]) return { done: true, header: null };
  let i = 8;
  let width = 0;
  let height = 0;
  let colorType = -1;
  while (i + 8 <= bytes.length) {
    const len = u32be(bytes, i);
    const type = fourCC(bytes, i + 4);
    const dataAt = i + 8;
    if (type === 'IHDR') {
      if (len < 13) return { done: true, header: null };
      if (dataAt + 13 > bytes.length) return { done: false, header: null };
      width = u32be(bytes, dataAt);
      height = u32be(bytes, dataAt + 4);
      colorType = bytes[dataAt + 9];
      if (!(width > 0 && height > 0)) return { done: true, header: null };
      if (colorType === 4 || colorType === 6) return { done: true, header: headerObj('png', width, height, false) };
      if (colorType !== 0 && colorType !== 2 && colorType !== 3) return { done: true, header: null };
    } else if (type === 'tRNS') {
      return { done: true, header: width > 0 ? headerObj('png', width, height, false) : null };
    } else if (type === 'IDAT' || type === 'IEND') {
      return { done: true, header: width > 0 ? headerObj('png', width, height, true) : null };
    }
    const next = dataAt + len + 4;
    if (next <= i) return { done: true, header: null };
    i = next;
  }
  return { done: false, header: null };
}

function parseWebpHeader(bytes) {
  if (bytes.length < 12) return { done: false, header: null };
  if (fourCC(bytes, 0) !== 'RIFF' || fourCC(bytes, 8) !== 'WEBP') return { done: true, header: null };
  let i = 12;
  let vp8x = null;
  let hasAlpha = false;
  while (i + 8 <= bytes.length) {
    const type = fourCC(bytes, i);
    const len = u32le(bytes, i + 4);
    const dataAt = i + 8;
    if (dataAt + Math.min(len, 10) > bytes.length) return { done: false, header: vp8x };
    if (type === 'VP8X') {
      if (len < 10) return { done: true, header: null };
      if (dataAt + 10 > bytes.length) return { done: false, header: null };
      hasAlpha = (bytes[dataAt] & 0x10) !== 0;
      const width = u24le(bytes, dataAt + 4) + 1;
      const height = u24le(bytes, dataAt + 7) + 1;
      vp8x = headerObj('webp', width, height, !hasAlpha);
      if (hasAlpha) return { done: true, header: vp8x };
    } else if (type === 'ALPH') {
      hasAlpha = true;
      if (vp8x) return { done: true, header: headerObj('webp', vp8x.width, vp8x.height, false) };
    } else if (type === 'VP8L') {
      if (len < 5) return { done: true, header: vp8x };
      if (dataAt + 5 > bytes.length) return { done: false, header: vp8x };
      if (bytes[dataAt] !== 0x2F) return { done: true, header: vp8x };
      const bits = u32le(bytes, dataAt + 1);
      const width = (bits & 0x3FFF) + 1;
      const height = ((bits >>> 14) & 0x3FFF) + 1;
      return { done: true, header: headerObj('webp', width, height, false) }; // lossless WebP defaults to transparent
    } else if (type === 'VP8 ') {
      if (vp8x) return { done: true, header: hasAlpha ? headerObj('webp', vp8x.width, vp8x.height, false) : vp8x };
      if (len < 10) return { done: true, header: null };
      if (dataAt + 10 > bytes.length) return { done: false, header: null };
      if ((bytes[dataAt] & 1) !== 0 || bytes[dataAt + 3] !== 0x9D || bytes[dataAt + 4] !== 0x01 || bytes[dataAt + 5] !== 0x2A) {
        return { done: true, header: null };
      }
      const width = u16le(bytes, dataAt + 6) & 0x3FFF;
      const height = u16le(bytes, dataAt + 8) & 0x3FFF;
      return { done: true, header: width > 0 && height > 0 ? headerObj('webp', width, height, !hasAlpha) : null };
    }
    const next = dataAt + len + (len & 1);
    if (next <= i) return { done: true, header: vp8x };
    i = next;
  }
  return { done: false, header: vp8x };
}

function parseSvgLengthPx(val) {
  if (typeof val !== 'string') return 0;
  const m = /^\s*(\d*\.?\d+(?:e[+-]?\d+)?)\s*([a-z%]*)\s*$/i.exec(val);
  if (!m) return 0;
  const unit = m[2].toLowerCase();
  if (!(unit in SVG_UNIT_TO_PX)) return 0;
  const px = Number(m[1]) * SVG_UNIT_TO_PX[unit];
  return Number.isFinite(px) && px > 0 ? px : 0;
}

function parseSvgAttr(tag, name) {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>/]+))`, 'i');
  const m = re.exec(tag);
  return m ? (m[1] ?? m[2] ?? m[3] ?? '') : '';
}

function parseSvgHeader(svgText) {
  const match = /<svg\b[^>]*>/i.exec(svgText);
  if (!match) return null;
  const tag = match[0];
  let width = parseSvgLengthPx(parseSvgAttr(tag, 'width'));
  let height = parseSvgLengthPx(parseSvgAttr(tag, 'height'));
  const vbRaw = parseSvgAttr(tag, 'viewBox');
  if (vbRaw) {
    const parts = vbRaw.trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4 && parts.every(Number.isFinite) && parts[2] > 0 && parts[3] > 0) {
      if (width > 0 && !(height > 0)) height = (width * parts[3]) / parts[2];
      else if (height > 0 && !(width > 0)) width = (height * parts[2]) / parts[3];
      else if (!(width > 0 && height > 0)) {
        width = parts[2];
        height = parts[3];
      }
    }
  }
  return headerObj('svg', width, height, false);
}

function parseHeaderFromBytes(bytes) {
  if (bytes.length >= 2 && bytes[0] === 0xFF && bytes[1] === 0xD8) return parseJpegHeader(bytes).header;
  if (bytes.length >= 8 && PNG_SIG.every((v, i) => bytes[i] === v)) return parsePngHeader(bytes).header;
  if (bytes.length >= 12 && fourCC(bytes, 0) === 'RIFF' && fourCC(bytes, 8) === 'WEBP') return parseWebpHeader(bytes).header;
  const sample = utf8.decode(bytes.subarray(0, Math.min(bytes.length, 16384)));
  return /^\uFEFF?\s*(?:<\?xml|<!--|<svg\b)/i.test(sample) ? parseSvgHeader(sample) : null;
}

export function readImageHeader(dataUrlOrBytes) {
  if (dataUrlOrBytes instanceof Uint8Array || ArrayBuffer.isView(dataUrlOrBytes)) {
    const bytes = dataUrlOrBytes instanceof Uint8Array
      ? dataUrlOrBytes
      : new Uint8Array(dataUrlOrBytes.buffer, dataUrlOrBytes.byteOffset, dataUrlOrBytes.byteLength);
    return parseHeaderFromBytes(bytes);
  }
  if (dataUrlOrBytes instanceof ArrayBuffer) return parseHeaderFromBytes(new Uint8Array(dataUrlOrBytes));
  if (typeof dataUrlOrBytes !== 'string' || !dataUrlOrBytes) return null;

  const svgMatch = /^data:image\/svg\+xml(?:;[^,]*)?,/i.exec(dataUrlOrBytes);
  if (svgMatch) {
    const meta = svgMatch[0].slice(5, -1);
    const isB64 = /;\s*base64\s*$/i.test(meta);
    const body = dataUrlOrBytes.slice(svgMatch[0].length);
    if (isB64) {
      const bytes = decodeBase64Prefix(body, 16384);
      return bytes.length ? parseSvgHeader(utf8.decode(bytes)) : null;
    }
    try {
      return parseSvgHeader(decodeURIComponent(body.slice(0, 16384)));
    } catch {
      return parseSvgHeader(body.slice(0, 16384));
    }
  }

  const m = /^data:image\/(jpe?g|png|webp)(?:;[^,]*)?;base64,/i.exec(dataUrlOrBytes);
  if (!m) return null;
  const fmt = m[1].toLowerCase();
  const parser = fmt === 'png' ? parsePngHeader : fmt === 'webp' ? parseWebpHeader : parseJpegHeader;
  const b64 = dataUrlOrBytes.slice(m[0].length);
  for (const limit of PREFIX_LIMITS) {
    const bytes = decodeBase64Prefix(b64, limit);
    if (!bytes.length) return null;
    const result = parser(bytes);
    if (result.done) return result.header;
    if (bytes.length < Math.floor(Math.min(b64.length, Math.ceil(limit / 3) * 4) / 4) * 3) {
      return result.header;
    }
  }
  return null;
}

// ---------- Fit Marker & Legacy Classification ----------

export function readFitMarker(image) {
  if (typeof image !== 'string' || !image) return '';
  let found = '';
  if (/^data:/i.test(image)) {
    const comma = image.indexOf(',');
    if (comma < 0) return '';
    for (const part of image.slice(5, comma).split(';').slice(1)) {
      const m = FIT_PARAM_RE.exec(part.trim());
      if (m) found = m[1].toLowerCase();
    }
    return found;
  }
  if (/^https?:\/\//i.test(image)) {
    const hash = image.indexOf('#');
    if (hash < 0) return '';
    for (const part of image.slice(hash + 1).split('&')) {
      const m = FIT_PARAM_RE.exec(part.trim());
      if (m) found = m[1].toLowerCase();
    }
  }
  return found;
}

export function classifyLegacyThumb(dataUrl, shape = null) {
  if (typeof dataUrl !== 'string' || !dataUrl) return '';
  if (/^data:image\/webp(?:[;,]|$)/i.test(dataUrl)) return 'custom';
  if (/^data:image\/svg\+xml(?:[;,]|$)/i.test(dataUrl)) return 'custom';
  if (readFitMarker(dataUrl)) return 'custom';
  if (shape && (shape.isSvg || shape.transparent || shape.hasAlpha || shape.opaque === false || shape.kind === 'logo')) {
    return 'custom';
  }

  const header = readImageHeader(dataUrl);
  if (header) {
    if (header.format === 'svg' || header.format === 'webp' || header.hasAlpha || !header.opaque) return 'custom';
    if (header.width > 0 && header.height > 0 && header.width / header.height <= CUSTOM_ASPECT_MAX) return 'custom';
    return header.format === 'jpeg' && header.opaque ? 'capture' : 'custom';
  }

  if (shape?.width > 0 && shape?.height > 0) {
    if (shape.width / shape.height <= CUSTOM_ASPECT_MAX) return 'custom';
    if (/^data:image\/jpe?g(?:[;,]|$)/i.test(dataUrl) && shape.opaque === true) return 'capture';
  }
  return 'custom';
}

// ---------- Visual Resolution & Overwrite Gate ----------

function badgeLabel(dial) {
  const title = String(dial?.title || '').trim();
  if (title) return Array.from(title)[0].toUpperCase();
  try {
    const host = new URL(dial?.url || '').hostname.replace(/^www\./, '');
    if (host) return Array.from(host)[0].toUpperCase();
  } catch {}
  return '?';
}

export function resolveDialVisual(dial, { dialStyle = 'card', thumbUrl = '', siteIconUrl = '', faviconUrl = '' } = {}) {
  const thumb = dial?.thumb || null;
  if (thumb?.source === 'custom' && thumbUrl) {
    return { kind: 'thumb', src: thumbUrl, source: 'custom', fit: thumb.fit || '' };
  }
  if (dialStyle === 'icon') {
    if (siteIconUrl) return { kind: 'icon', src: siteIconUrl, source: 'siteIcon', fit: 'contain' };
    if (faviconUrl) return { kind: 'favicon', src: faviconUrl, source: 'favicon', fit: 'contain' };
    return { kind: 'badge', src: '', source: 'badge', fit: '', label: badgeLabel(dial) };
  }
  if (thumbUrl) {
    return { kind: 'thumb', src: thumbUrl, source: thumb?.source || 'capture', fit: thumb?.fit || '' };
  }
  if (siteIconUrl) return { kind: 'icon', src: siteIconUrl, source: 'siteIcon', fit: 'contain' };
  if (faviconUrl) return { kind: 'favicon', src: faviconUrl, source: 'favicon', fit: 'contain' };
  return { kind: 'badge', src: '', source: 'badge', fit: '', label: badgeLabel(dial) };
}

export function canOverwriteThumb(existingThumb, { source, forbidOverwriteCustom } = {}) {
  void source;
  if (existingThumb?.source === 'custom' && forbidOverwriteCustom !== false) return false;
  return true;
}
