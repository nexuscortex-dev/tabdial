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

export async function pixels(src) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const ctx = new OffscreenCanvas(32, 32).getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, 32, 32);
  return ctx.getImageData(0, 0, 32, 32).data;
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
  return top?.[3] >= 6 ? top.slice(0, 3).map((v) => Math.round(v / top[3])) : null;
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
  let blank; // the browser's stand-in globe for sites it has no icon for

  // The color as stored in `icons`, or null when the site has no icon (the browser has none, or in Firefox,
  // the site's /favicon.ico doesn't load).
  async function directIcon(url) {
    try {
      const own = ownIcon(url);
      if (own) return mainColor(await readPixels(own)) || []; // the dial carries this picture; no site or browser cache is asked
      if (!browserIcons) {
        // another site's picture: Firefox may not let its colors be read, and then it gets the plain wash
        return await readPixels(faviconSource(url, 64, false)).then((data) => mainColor(data) || [], (e) => { if (e.name === 'SecurityError') return []; throw e; });
      }
      blank ??= readPixels(faviconSource('https://tabdial.invalid/', 32, true));
      const [data, none] = await Promise.all([readPixels(faviconSource(url, 32, true)), blank]);
      return data.some((v, i) => v !== none[i]) ? mainColor(data) || [] : null;
    } catch {
      return null;
    }
  }

  async function findIcon(url) {
    const own = ownIcon(url);
    let rgb = await directIcon(url);
    let via = '';
    if (!rgb && browserIcons && !own) {
      const other = wwwVariant(url);
      if (other && (rgb = await directIcon(other))) via = other;
    }
    if (String(rgb) !== String(icons[url] || null)) {
      if (rgb) icons[url] = rgb; else delete icons[url];
      writeCache(storage, 'icons', icons);
    }
    if ((iconVia[url] || '') !== via) {
      if (via) iconVia[url] = via; else delete iconVia[url];
      writeCache(storage, 'iconVia', iconVia);
    }
    return rgb;
  }

  const faviconUrl = (pageUrl, size = 64) => ownIcon(pageUrl) || faviconSource(browserIcons ? iconVia[pageUrl] || pageUrl : pageUrl, size, browserIcons);
  return { findIcon, faviconUrl, icons, iconVia };
}
