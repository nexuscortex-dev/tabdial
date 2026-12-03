// Search engines for the Search box. This module is pure logic: the browser-dependent search is in jump.js.
export const DEFAULT_ENGINE = 'default';
export const MAX_CUSTOM_ENGINES = 12;

export const BUILTIN_ENGINES = [
  { id: DEFAULT_ENGINE, name: 'Browser default' },
  { id: 'google', name: 'Google', url: 'https://www.google.com/search?q=%s', keyword: 'g' },
  { id: 'bing', name: 'Bing', url: 'https://www.bing.com/search?q=%s', keyword: 'bi' },
  { id: 'baidu', name: 'Baidu', url: 'https://www.baidu.com/s?wd=%s', keyword: 'bd' },
  { id: 'duckduckgo', name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=%s', keyword: 'ddg' },
  { id: 'yahoo_jp', name: 'Yahoo! JAPAN', url: 'https://search.yahoo.co.jp/search?p=%s', keyword: 'yj' },
  { id: 'naver', name: 'Naver', url: 'https://search.naver.com/search.naver?query=%s', keyword: 'n' },
  { id: 'yandex', name: 'Yandex', url: 'https://yandex.com/search/?text=%s', keyword: 'ya' },
  { id: 'youtube', name: 'YouTube', url: 'https://www.youtube.com/results?search_query=%s', keyword: 'yt' },
  { id: 'bilibili', name: 'Bilibili', url: 'https://search.bilibili.com/all?keyword=%s', keyword: 'bl' },
  { id: 'github', name: 'GitHub', url: 'https://github.com/search?q=%s', keyword: 'gh' },
];

const byId = new Map(BUILTIN_ENGINES.map((engine) => [engine.id, engine]));
const language = (locale) => String(locale || '').replaceAll('_', '-').toLowerCase();
const chinese = (locale) => language(locale).startsWith('zh');
const ORDERS = {
  'zh-cn': [DEFAULT_ENGINE, 'baidu', 'google', 'bing', 'bilibili', 'github', 'youtube', 'duckduckgo'],
  'zh-tw': [DEFAULT_ENGINE, 'google', 'bing', 'youtube', 'duckduckgo', 'github', 'baidu'],
  ja: [DEFAULT_ENGINE, 'google', 'yahoo_jp', 'bing', 'youtube', 'duckduckgo', 'github'],
  ko: [DEFAULT_ENGINE, 'naver', 'google', 'bing', 'youtube', 'duckduckgo', 'github'],
  ru: [DEFAULT_ENGINE, 'google', 'yandex', 'bing', 'duckduckgo', 'youtube', 'github'],
  uk: [DEFAULT_ENGINE, 'google', 'yandex', 'bing', 'duckduckgo', 'youtube', 'github'],
  other: [DEFAULT_ENGINE, 'google', 'bing', 'duckduckgo', 'youtube', 'github'],
};

const copyEngine = (engine, locale) => ({ ...engine, ...(engine.id === 'baidu' && chinese(locale) && { name: '百度' }) });

function customId() {
  return `custom-${Math.random().toString(36).slice(2, 10)}`;
}

function validUrl(url) {
  if (typeof url !== 'string') return false;
  const clean = url.trim();
  if (!clean.length || clean.length > 300 || !/^https?:\/\//i.test(clean) || !clean.includes('%s')) return false;
  try {
    return ['http:', 'https:'].includes(new URL(clean.replaceAll('%s', 'test')).protocol);
  } catch {
    return false;
  }
}

// A keyword is one short token of ASCII letters and digits. Blank means none, as before keywords existed; spaces
// typed around it are ignored and uppercase letters fold to lowercase before it is stored or matched.
function cleanKeyword(keyword) {
  if (keyword === undefined) return '';
  if (typeof keyword !== 'string') return null;
  const clean = keyword.trim().toLowerCase();
  if (!clean) return '';
  return /^[a-z0-9]{1,12}$/.test(clean) ? clean : null;
}

export function validCustomEngine(entry) {
  if (!entry || typeof entry !== 'object') return false;
  const { id, name, url, keyword } = entry;
  return typeof id === 'string' && /^custom-[a-z0-9_-]{1,32}$/.test(id)
    && typeof name === 'string' && name.trim().length >= 1 && name.trim().length <= 40
    && validUrl(url)
    && cleanKeyword(keyword) !== null;
}

/**
 * Normalize a custom search engine as Tabdial stores it.
 *
 * The optional keyword may be blank or omitted, keeping the original three-field custom engines valid. When present,
 * surrounding whitespace is trimmed, uppercase letters are lowercased, and the result must match `^[a-z0-9]{1,12}$`.
 *
 * @param {string} name the engine's display name
 * @param {string} url its search address, with `%s` where the query goes
 * @param {string} [id] its `custom-…` id; a fresh one is made when omitted
 * @param {string} [keyword] its optional quick prefix
 * @returns {{id: string, name: string, url: string, keyword?: string} | null} the normalized engine, or null if invalid
 */
export function normalizeCustomEngine(name, url, id = customId(), keyword = '') {
  if (typeof name !== 'string' || typeof url !== 'string' || typeof id !== 'string') return null;
  const clean = cleanKeyword(keyword);
  if (clean === null) return null;
  const engine = { id, name: name.trim(), url: url.trim(), ...(clean && { keyword: clean }) };
  return validCustomEngine(engine) ? engine : null;
}

function validCustomEngines(customEngines) {
  const seen = new Set();
  const out = [];
  for (const entry of customEngines || []) {
    if (!validCustomEngine(entry) || seen.has(entry.id) || out.length >= MAX_CUSTOM_ENGINES) continue;
    seen.add(entry.id);
    const keyword = cleanKeyword(entry.keyword);
    out.push({ id: entry.id, name: entry.name.trim(), url: entry.url.trim(), ...(keyword && { keyword }) });
  }
  return out;
}

// The browser's own engine is always first, as the Chrome Web Store asks. The built-in ones after it are those most
// used with the page's language; custom engines follow them.
export function enginesFor(locale, customEngines = []) {
  const lang = language(locale);
  const order = ORDERS[lang] || ORDERS[lang.split('-')[0]] || ORDERS.other;
  return [...order.map((id) => copyEngine(byId.get(id), locale)), ...validCustomEngines(customEngines)];
}

export function resolveEngine(id, locale, customEngines = []) {
  const engines = enginesFor(locale, customEngines);
  if (!id || id === DEFAULT_ENGINE) return engines[0];
  return engines.find((engine) => engine.id === id) || (byId.has(id) ? copyEngine(byId.get(id), locale) : engines[0]);
}

/**
 * Match a quick-prefix search such as `gh tabdial` to its engine.
 *
 * Only a keyword typed as the first token and followed by whitespace matches: `g` or `github` alone never do. The
 * keyword itself is case-insensitive. Everything after the whitespace that follows it is the query, with later spaces
 * and the original case kept. A custom engine's keyword wins over a built-in engine's.
 *
 * @param {string} input the text typed into the Search box
 * @param {Array<{id: string, keyword?: string}>} engines the engines offered, usually from {@link enginesFor}
 * @returns {{engine: {id: string, keyword?: string}, query: string} | null} the engine and remaining query, or null
 */
export function matchEnginePrefix(input, engines) {
  if (typeof input !== 'string' || !Array.isArray(engines)) return null;
  const match = input.match(/^(\S+)\s+([\s\S]*)$/);
  if (!match) return null;
  const token = match[1].toLowerCase();
  const customFirst = [
    ...engines.filter((engine) => engine && !byId.has(engine.id)),
    ...engines.filter((engine) => engine && byId.has(engine.id)),
  ];
  const engine = customFirst.find((item) => cleanKeyword(item.keyword) === token);
  return engine ? { engine, query: match[2] } : null;
}

/**
 * Cycle through the engines in the order given.
 *
 * Positive steps move forward and negative steps backward, wrapping at either end. When `currentId` is not in the
 * list, a positive step starts at the first engine and a negative step at the last. An empty list has no next engine.
 *
 * @param {string} currentId the id of the engine currently picked
 * @param {Array<{id: string}>} engines the engines to cycle through, usually from {@link enginesFor}
 * @param {number} [step] how far to move; use 1 for the next engine and -1 for the previous one
 * @returns {{id: string} | null} the engine at that position, or null for an empty list
 */
export function nextEngine(currentId, engines, step = 1) {
  if (!Array.isArray(engines) || !engines.length) return null;
  const move = Number.isFinite(step) ? Math.trunc(step) : 1;
  const current = engines.findIndex((engine) => engine?.id === currentId);
  if (!move) return engines[current] || engines[0];
  const base = current >= 0 ? current : (move < 0 ? 0 : -1);
  return engines[(((base + move) % engines.length) + engines.length) % engines.length];
}

export function buildSearchUrl(engine, query) {
  if (!engine || engine.id === DEFAULT_ENGINE || typeof engine.id !== 'string' || !engine.id || typeof engine.name !== 'string' || !engine.name.trim() || !validUrl(engine.url)) return null;
  return engine.url.trim().replaceAll('%s', encodeURIComponent(String(query ?? '').trim()));
}

const BADGES = {
  default: { color: '#64748b', icon: 'search' },
  google: { color: '#4285f4', text: 'G' },
  bing: { color: '#00809d', text: 'b' },
  baidu: { color: '#2932e1', text: '百' },
  duckduckgo: { color: '#de5833', text: 'D' },
  yahoo_jp: { color: '#6001d2', text: 'Y!' },
  naver: { color: '#03c75a', text: 'N' },
  yandex: { color: '#fc3f1d', text: 'Я' },
  youtube: { color: '#ff0000', icon: 'play' },
  bilibili: { color: '#00a1d6', text: 'B' },
  github: { color: '#24292f', text: 'GH', scale: 0.68 },
};

// Local badge metadata: the page draws it as inline SVG itself, so no search engine is ever asked for its favicon.
export function engineBadge(engine) {
  const known = engine && BADGES[engine.id];
  if (known) return { ...known };
  const name = String(engine?.name || '?').trim();
  let hue = 0;
  for (const c of name) hue = (hue * 31 + c.codePointAt(0)) % 360;
  return { color: `hsl(${hue} 68% 42%)`, text: (Array.from(name)[0] || '?').toUpperCase() };
}
