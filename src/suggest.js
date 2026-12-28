// Pure search-suggestion logic: supported engines, endpoints, defensive parsing, merging, cache, and fetch.
// The UI, permission requests, and chrome.storage.local state (`suggest`: { on, asked }) live in newtab.js.
import { enginesFor } from './search.js';

// Firefox asks before sending what the user types to a search engine (manifest: data_collection_permissions.optional).
export const SUGGEST_DATA = { data_collection: ['searchTerms'] };
export const SUGGEST_DEBOUNCE_MS = 150;
export const SUGGEST_TIMEOUT_MS = 3000;
export const MAX_SUGGESTIONS = 5;
export const MAX_SUGGEST_QUERY = 100;
export const MAX_SUGGEST_TEXT = 200;
export const MAX_SUGGEST_BODY = 64 * 1024;
export const MAX_SUGGEST_ITEMS_SCANNED = 50;
export const MAX_SUGGEST_OFFER_SHOWN = 3;

export const SUGGEST_ENGINES = Object.freeze({
  google: Object.freeze({
    originPattern: 'https://suggestqueries.google.com/*',
    buildUrl: (q) => `https://suggestqueries.google.com/complete/search?client=chrome&ie=utf-8&oe=utf-8&q=${encodeURIComponent(q)}`,
  }),
  baidu: Object.freeze({
    originPattern: 'https://suggestion.baidu.com/*',
    buildUrl: (q) => `https://suggestion.baidu.com/su?action=opensearch&ie=utf-8&oe=utf-8&wd=${encodeURIComponent(q)}`,
  }),
  duckduckgo: Object.freeze({
    originPattern: 'https://duckduckgo.com/*',
    buildUrl: (q) => `https://duckduckgo.com/ac/?type=list&q=${encodeURIComponent(q)}`,
  }),
  yandex: Object.freeze({
    originPattern: 'https://suggest.yandex.com/*',
    buildUrl: (q) => `https://suggest.yandex.com/suggest-ff.cgi?part=${encodeURIComponent(q)}`,
  }),
});

const SUGGEST_ORIGIN_SET = new Set(Object.values(SUGGEST_ENGINES).map((entry) => entry.originPattern));

export const isSuggestSupported = (engineId) => Object.hasOwn(SUGGEST_ENGINES, String(engineId ?? ''));
export const suggestOrigin = (engineId) => (isSuggestSupported(engineId) ? SUGGEST_ENGINES[engineId].originPattern : '');
export const allSuggestOrigins = () => [...SUGGEST_ORIGIN_SET];
export const isSuggestOrigin = (originPattern) => typeof originPattern === 'string' && SUGGEST_ORIGIN_SET.has(originPattern);

export function suggestUrl(engineId, query) {
  if (!isSuggestSupported(engineId) || !shouldFetchSuggestions(query)) return null;
  return SUGGEST_ENGINES[engineId].buildUrl(String(query).trim());
}

export function normalizeSuggestState(raw) {
  const allowed = Array.isArray(raw?.allowed)
    ? [...new Set(raw.allowed.filter((id) => isSuggestSupported(id)))]
    : [];
  const refused = Array.isArray(raw?.refused)
    ? [...new Set(raw.refused.filter((id) => isSuggestSupported(id) && !allowed.includes(id)))]
    : [];
  const shown = Number(raw?.offerShown);
  const offerShown = Number.isFinite(shown) ? Math.min(MAX_SUGGEST_OFFER_SHOWN, Math.max(0, Math.floor(shown))) : 0;
  return { on: raw?.on === true, asked: raw?.asked === true, allowed, refused, offerShown };
}

export const isSuggestAllowed = (state, engineId) => isSuggestSupported(engineId)
  && Array.isArray(state?.allowed) && state.allowed.includes(engineId);

export const isSuggestRefused = (state, engineId) => isSuggestSupported(engineId)
  && Array.isArray(state?.refused) && state.refused.includes(engineId);

export function withSuggestAllowed(state, engineId) {
  const base = normalizeSuggestState(state);
  if (!isSuggestSupported(engineId)) return base;
  const allowed = base.allowed.includes(engineId) ? base.allowed : [...base.allowed, engineId];
  const refused = base.refused.filter((id) => id !== engineId);
  return { ...base, allowed, refused };
}

export function withoutSuggestAllowed(state, engineId) {
  const base = normalizeSuggestState(state);
  return { ...base, allowed: base.allowed.filter((id) => id !== engineId) };
}

export function withSuggestRefused(state, engineId) {
  const base = normalizeSuggestState(state);
  if (!isSuggestSupported(engineId)) return base;
  const allowed = base.allowed.filter((id) => id !== engineId);
  const refused = base.refused.includes(engineId) ? base.refused : [...base.refused, engineId];
  return { ...base, allowed, refused };
}

export const shouldAskOnEnginePick = (state, engineId) => Boolean(state?.on)
  && isSuggestSupported(engineId)
  && !isSuggestAllowed(state, engineId)
  && !isSuggestRefused(state, engineId);

export const shouldMendSuggest = ({ state, activeId, pendingId } = {}) => Boolean(state?.on)
  && Boolean(pendingId)
  && activeId === pendingId
  && isSuggestAllowed(state, pendingId);

// Which gestures ask lost access back (newtab.js mendAccess). A key that only moves the focus, or closes or modifies
// something, or sends the search off, is none: the browser's prompt would come up out of nowhere.
const NOT_TYPING = new Set(['Tab', 'Enter', 'Escape', 'Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock']);
const passing = (e) => e.type === 'keydown' && NOT_TYPING.has(e.key);
// A suggestion engine's: in the search box, about to type; not on the box's own buttons.
export const shouldHandleSuggestGesture = (e) => !passing(e) && Boolean(e.target?.closest?.('#search-box')) && !e.target.closest('button');
// WebDAV's: on the page itself or a tile. A press on a control may ask for another permission by itself, and a click
// can show one prompt only; one in the search box may be a suggestion engine's.
export const shouldHandleWebDavGesture = (e) => !passing(e)
  && !e.target?.closest?.('button, input, textarea, select, [role="button"], [role^="menuitem"], .menu, dialog, #search-box, #search-drop');

export const canShowAutoOffer = (state) => {
  const s = normalizeSuggestState(state);
  return !s.on && !s.asked && s.offerShown < MAX_SUGGEST_OFFER_SHOWN;
};

// Up to three supported engines in the locale's order (Russian and Ukrainian include Yandex).
// If the current engine is supported, it comes first.
export function offerEngines(locale, currentEngineId = '') {
  const ordered = enginesFor(locale).filter((engine) => isSuggestSupported(engine.id));
  const current = isSuggestSupported(currentEngineId)
    ? ordered.find((engine) => engine.id === currentEngineId)
      || enginesFor(locale, []).find((engine) => engine.id === currentEngineId)
      || { id: currentEngineId, name: currentEngineId }
    : null;
  if (!current) return ordered.slice(0, 3);
  return [current, ...ordered.filter((engine) => engine.id !== current.id)].slice(0, 3);
}

const KNOWN_SCHEME_RE = /^(?:about|chrome|edge|moz-extension|chrome-extension|data|file|javascript|mailto|tel|view-source):/i;
const BARE_SCHEME_OR_DRIVE_RE = /^[a-z][a-z0-9+.-]*:$/i;
const PATH_START_RE = /^(?:\/|~[\\/]?|\.\.?[\\/]|[a-z]:[\\/])/i;
const BACKSLASH_TOKEN_RE = /\S\\\S|\\$/;
const LOCALHOST_RE = /(?:^|\s)localhost(?:[:/?#]|$)/i;
const HOST_PORT_RE = /(?:^|\s)(?:[a-z0-9-]*[a-z][a-z0-9.-]*|\d{1,3}(?:\.\d{1,3}){3}):\d{1,5}(?:[:/?#]|$)/i;
const IPV4_RE = /(?:^|\s)\d{1,3}(?:\.\d{1,3}){2,3}(?:\.?$|[:/?#])/;
const PARTIAL_PRIVATE_IP_RE = /^(?:10|127|169|172|192)\.\d{1,3}(?:[:/?#.]|$)/;
const TRAILING_DOT_NUM_IP_RE = /^\d{1,3}(?:\.\d{1,3}){0,2}\.$/;
const IPV6_BRACKET_RE = /(?:^|\s)\[[0-9a-f:]+\](?:[:/?#]|$)/i;
const IPV6_BARE_RE = /(?:^|\s)(?:[0-9a-f:]*::[0-9a-f:]*|(?:[0-9a-f]{1,4}:){3,}[0-9a-f]{0,4})(?:[:/?#]|$)/i;
const SLASH_PATH_RE = /[^\s/]+\/[^\s/]*/;
const SIMPLE_RATIO_RE = /^\d{1,4}\/\d{1,4}$/;
const SINGLE_DOT_WORD_RE = /^[\p{L}\p{N}-]+\.[\p{L}\p{N}-]+(?:[.:/?#]|$)/u;
const TRAILING_DOT_WORD_RE = /^[\p{L}-]+\.$/u;

// Do not send empty text, overly long queries, or text that looks like a full/partial URL, scheme, path, host,
// host:port, IP (full or partial), localhost, or email/user@host. When in doubt, do not send.
export function shouldFetchSuggestions(rawText) {
  if (typeof rawText !== 'string') return false;
  const q = rawText.trim();
  if (q.length < 1 || q.length > MAX_SUGGEST_QUERY) return false;
  if (q.includes('@') || q.includes('://')) return false;
  if (KNOWN_SCHEME_RE.test(q) || BARE_SCHEME_OR_DRIVE_RE.test(q) || PATH_START_RE.test(q) || BACKSLASH_TOKEN_RE.test(q)) return false;
  if (LOCALHOST_RE.test(q) || HOST_PORT_RE.test(q)) return false;
  if (IPV4_RE.test(q) || PARTIAL_PRIVATE_IP_RE.test(q) || TRAILING_DOT_NUM_IP_RE.test(q)) return false;
  if (IPV6_BRACKET_RE.test(q) || IPV6_BARE_RE.test(q)) return false;
  // Check whitespace-separated tokens for slash paths (allow simple numeric ratios like "24/7" or "1/2").
  const tokens = q.split(/\s+/);
  if (tokens.some((tok) => SLASH_PATH_RE.test(tok) && !SIMPLE_RATIO_RE.test(tok))) return false;
  // Single-token dot-joined words (e.g. example.com, example.c, node.js) or trailing-dot host starts (example.).
  if (tokens.length === 1 && (SINGLE_DOT_WORD_RE.test(q) || TRAILING_DOT_WORD_RE.test(q))) return false;
  return true;
}

const sanitizeText = (value) => {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
};

export function mergeSuggestions(query, rawItems, limit = MAX_SUGGESTIONS) {
  if (!Array.isArray(rawItems)) return [];
  const cap = Number.isFinite(limit) ? Math.max(0, Math.floor(limit)) : MAX_SUGGESTIONS;
  const seen = new Set();
  const base = sanitizeText(String(query ?? '')).toLowerCase();
  if (base) seen.add(base);
  const out = [];
  for (const item of rawItems) {
    if (out.length >= cap) break;
    const text = sanitizeText(item);
    if (!text || text.length > MAX_SUGGEST_TEXT) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
  }
  return out;
}

const GOOGLE_SKIP_TYPES = new Set(['NAVIGATION', 'CALCULATOR']);

// Parse an OpenSearch tuple `["query", ["...", ...], ...]` defensively as plain text.
// Google's 5th element carries `"google:suggesttype"`; NAVIGATION and CALCULATOR entries are skipped.
export function parseSuggestions(engineId, query, payload) {
  if (!Array.isArray(payload) || !Array.isArray(payload[1])) return [];
  const raw = payload[1].slice(0, MAX_SUGGEST_ITEMS_SCANNED);
  const meta = payload[4];
  const types = engineId === 'google' && meta && typeof meta === 'object' && Array.isArray(meta['google:suggesttype'])
    ? meta['google:suggesttype']
    : null;
  const filtered = [];
  for (let i = 0; i < raw.length; i++) {
    if (types && GOOGLE_SKIP_TYPES.has(String(types[i] ?? '').toUpperCase())) continue;
    filtered.push(raw[i]);
  }
  return mergeSuggestions(query, filtered, MAX_SUGGESTIONS);
}

// Split plain text into matched and unmatched segments so the caller can mark the typed query with <strong>.
// Matches the full trimmed query first; otherwise highlights individual whitespace-separated tokens without overlap.
export function highlightMatchParts(text, query) {
  const source = String(text ?? '');
  const q = String(query ?? '').trim();
  if (!source || !q) return source ? [{ text: source, match: false }] : [];
  const lower = source.toLowerCase();
  const full = q.toLowerCase();
  const fullAt = lower.indexOf(full);
  if (fullAt >= 0) {
    const out = [];
    if (fullAt > 0) out.push({ text: source.slice(0, fullAt), match: false });
    out.push({ text: source.slice(fullAt, fullAt + full.length), match: true });
    if (fullAt + full.length < source.length) out.push({ text: source.slice(fullAt + full.length), match: false });
    return out;
  }
  const tokens = [...new Set(full.split(/\s+/).filter(Boolean))].sort((a, b) => b.length - a.length);
  const ranges = [];
  for (const token of tokens) {
    let from = 0;
    while (from < lower.length) {
      const idx = lower.indexOf(token, from);
      if (idx < 0) break;
      const end = idx + token.length;
      if (!ranges.some(([s, e]) => idx < e && end > s)) ranges.push([idx, end]);
      from = end;
    }
  }
  if (!ranges.length) return [{ text: source, match: false }];
  ranges.sort((a, b) => a[0] - b[0]);
  const out = [];
  let cursor = 0;
  for (const [start, end] of ranges) {
    if (start > cursor) out.push({ text: source.slice(cursor, start), match: false });
    out.push({ text: source.slice(start, end), match: true });
    cursor = end;
  }
  if (cursor < source.length) out.push({ text: source.slice(cursor), match: false });
  return out;
}

export function createSuggestCache(maxEntries = 40) {
  const cap = Number.isFinite(maxEntries) ? Math.max(1, Math.floor(maxEntries)) : 40;
  const map = new Map();
  const keyOf = (engineId, query) => `${String(engineId ?? '')}\0${String(query ?? '').trim().toLowerCase()}`;
  return {
    get(engineId, query) {
      const key = keyOf(engineId, query);
      if (!map.has(key)) return undefined;
      const value = map.get(key);
      map.delete(key);
      map.set(key, value);
      return [...value];
    },
    set(engineId, query, items) {
      if (!Array.isArray(items)) return;
      const key = keyOf(engineId, query);
      map.delete(key);
      map.set(key, [...items]);
      while (map.size > cap) map.delete(map.keys().next().value);
    },
    clear() {
      map.clear();
    },
  };
}

// Fetch suggestions with no credentials, no referrer, no HTTP cache, and a 3 s timeout.
// Returns an array of plain-text suggestions, or null on abort/timeout/network/invalid answer (errors stay silent).
export async function fetchSuggestions(engineId, query, {
  fetchImpl = globalThis.fetch,
  signal,
  timeoutMs = SUGGEST_TIMEOUT_MS,
} = {}) {
  const url = suggestUrl(engineId, query);
  if (!url || typeof fetchImpl !== 'function') return null;
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) return null;
    signal.addEventListener('abort', onAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!res?.ok) return null;
    const text = await res.text();
    if (typeof text !== 'string' || !text || text.length > MAX_SUGGEST_BODY) return null;
    return parseSuggestions(engineId, query, JSON.parse(text));
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}
