// Pure helpers for a dial's own text or emoji icon: a small SVG, inline as a data URL.
export const CUSTOM_ICON_COLORS = [
  '#2563eb', '#4f46e5', '#9333ea', '#db2777', '#dc2626', '#ea580c',
  '#d97706', '#16a34a', '#0d9488', '#475569', '#1f2937', '#111827',
];
const DEFAULT_COLOR = CUSTOM_ICON_COLORS[0];

const controls = /[\u0000-\u001F\u007F-\u009F]/g;

function graphemeFallback(text) {
  const parts = Array.from(text);
  const out = [];
  for (const part of parts) {
    const last = out.at(-1) || '';
    const regional = (s) => [...s].every((c) => c >= '🇦' && c <= '🇿');
    if (!out.length) out.push(part);
    else if (part === '\u200d' || last.endsWith('\u200d') || /\p{M}|\uFE0F|[\u{1F3FB}-\u{1F3FF}]/u.test(part)
      || (regional(part) && regional(last) && [...last].length === 1)) out[out.length - 1] += part;
    else out.push(part);
  }
  return out;
}

function graphemes(text) {
  if (typeof Intl.Segmenter === 'function') {
    return [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)].map((s) => s.segment);
  }
  return graphemeFallback(text);
}

export function sanitizeIconText(text) {
  return graphemes(String(text ?? '').replace(controls, '').trim()).slice(0, 2).join('').trim();
}

const xml = (text) => text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);

function base64Utf8(text) {
  const bytes = new TextEncoder().encode(text);
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    out += alphabet[a >> 2] + alphabet[(a & 3) << 4 | (b ?? 0) >> 4]
      + (b === undefined ? '=' : alphabet[(b & 15) << 2 | (c ?? 0) >> 6])
      + (c === undefined ? '=' : alphabet[c & 63]);
  }
  return out;
}

export function buildCustomIconDataUrl({ text = '', color } = {}) {
  const clean = sanitizeIconText(text);
  const fill = /^#[0-9a-f]{6}$/i.test(color || '') ? color : DEFAULT_COLOR;
  const size = graphemes(clean).length > 1 ? 40 : 54;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128">`
    + `<rect width="128" height="128" fill="${fill}"/>`
    + `<rect width="128" height="128" fill="url(#shine)" opacity=".28"/>`
    + `<defs><linearGradient id="shine" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fff"/><stop offset=".55" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".45"/></linearGradient></defs>`
    + (clean ? `<text x="64" y="66" text-anchor="middle" dominant-baseline="central" font-family="system-ui,-apple-system,'Segoe UI',sans-serif" font-size="${size}" font-weight="700" fill="#fff">${xml(clean)}</text>` : '')
    + `</svg>`;
  return `data:image/svg+xml;base64,${base64Utf8(svg)}`;
}
