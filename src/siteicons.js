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
