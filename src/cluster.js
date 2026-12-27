
import { hostOf, urlKey } from './merge.js';
import { resolveByokConfig, runByokMessages } from './brief.js';

export const CLUSTER_ENDPOINT = 'https://nexuscortex.dev/api/tabdial/cluster';
export const CLUSTER_CONSENT_KEY = 'tabdialClusterConsent';
// 2: the dialog also names tab-group names, which grouping the tab strip sends. An older consent still covers task cards.
export const CLUSTER_CONSENT_VERSION = 2;
export const coversTabGroups = (consent) => consent?.v >= CLUSTER_CONSENT_VERSION;
export const AUTO_CLUSTER_KEY = 'tabdialAutoCluster';

const MAX_TABS = 80;
const MAX_HOST = 120;
const MAX_TITLE = 200;
const MAX_CARD_NAME = 80;
const MAX_CARDS = 30;
const MAX_STACK_TABS = 60;

const asArray = (value) => (Array.isArray(value) ? value : []);
const clone = (value) => JSON.parse(JSON.stringify(value));
const cleanName = (value, max = 60) => String(value || '').replace(/\s+/g, ' ').trim().slice(0, max).trim();
const keyOf = (url) => urlKey(url);
const isHttpUrl = (url) => {
  try {
    return ['http:', 'https:'].includes(new URL(url).protocol);
  } catch {
    return false;
  }
};

function filterClusterTabs(tabs) {
  const filtered = [];
  for (const tab of asArray(tabs)) {
    const url = typeof tab?.url === 'string' ? tab.url : '';
    if (!isHttpUrl(url)) continue;
    const host = hostOf(url);
    if (!host) continue;
    filtered.push({ url, host, title: String(tab?.title || '') });
  }
  return filtered.map((tab, index) => ({ ...tab, index: index + 1 }));
}

export function sanitizeClusterTabs(tabs) {
  return filterClusterTabs(tabs).map(({ index, host, title }) => ({
    index,
    host: host.replace(/[\r\n\t]+/g, ' ').trim().slice(0, MAX_HOST),
    title: title.replace(/[\r\n\t]+/g, ' ').trim().slice(0, MAX_TITLE),
  }));
}

function jsonCandidate(raw) {
  let text = String(raw || '').trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text);
  if (fenced) return fenced[1].trim();
  if (text.startsWith('{') && text.endsWith('}')) return text;
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  return start >= 0 && end > start ? text.slice(start, end + 1) : text;
}

// {"groups":[]}: there is nothing to group, which is an answer like any other.
const saysNoGroups = (rawText) => {
  try {
    const { groups } = JSON.parse(jsonCandidate(rawText));
    return Array.isArray(groups) && !groups.length;
  } catch {
    return false;
  }
};

export function parseClusterResponse(rawText, validIndices) {
  let parsed;
  try {
    parsed = JSON.parse(jsonCandidate(rawText));
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !Array.isArray(parsed.groups)) return [];
  const valid = new Set(validIndices instanceof Set ? validIndices : asArray(validIndices));
  const used = new Set();
  const byName = new Map();
  for (const group of parsed.groups) {
    if (!group || typeof group !== 'object' || Array.isArray(group) || !Array.isArray(group.items)) continue;
    const name = cleanName(group.name);
    if (!name) continue;
    const items = [];
    for (const item of group.items) {
      if (!Number.isInteger(item) || item < 1 || !valid.has(item) || used.has(item)) continue;
      used.add(item);
      items.push(item);
    }
    if (!items.length) continue;
    const key = name.toLowerCase();
    if (byName.has(key)) byName.get(key).items.push(...items);
    else byName.set(key, { name, items });
  }
  return [...byName.values()];
}

function makeStackId(uid, used) {
  const raw = typeof uid === 'function' ? uid() : uid;
  const base = (typeof raw === 'string' && raw) || (Number.isFinite(raw) ? String(raw) : Math.random().toString(36).slice(2, 10));
  let id = base.slice(0, 64) || Math.random().toString(36).slice(2, 10);
  for (let n = 2; used.has(id); n++) {
    const suffix = `-${n}`;
    id = `${base.slice(0, 64 - suffix.length)}${suffix}`;
  }
  used.add(id);
  return id;
}

const sameName = (a, b) => cleanName(a).toLowerCase() === cleanName(b).toLowerCase();
const activeStack = (stack) => stack && !Number.isFinite(stack.archivedAt);

export function applyClusterResult({ stacks, targetStackIds = [], sourceTabs = [], groups = [], inboxLabel = 'Quick stash', uid, now = Date.now() } = {}) {
  const work = clone(asArray(stacks));
  const targetIds = new Set(asArray(targetStackIds));
  const sources = filterClusterTabs(sourceTabs).map(({ url, title, index }) => ({ url, title: title.slice(0, 200), index }));
  if (!sources.length) return work;

  const removeCounts = new Map();
  for (const tab of sources) {
    const key = keyOf(tab.url);
    removeCounts.set(key, (removeCounts.get(key) || 0) + 1);
  }
  let firstTargetIndex = work.findIndex((stack) => targetIds.has(stack?.id));
  if (firstTargetIndex < 0) firstTargetIndex = 0;
  for (const stack of work) {
    if (!targetIds.has(stack?.id) || !Array.isArray(stack.tabs)) continue;
    stack.tabs = stack.tabs.filter((tab) => {
      const key = keyOf(tab?.url);
      const count = removeCounts.get(key) || 0;
      if (!count) return true;
      removeCounts.set(key, count - 1);
      return false;
    });
  }

  const validIndices = sources.map((tab) => tab.index);
  const normalized = parseClusterResponse(JSON.stringify({ groups }), validIndices);
  const assigned = new Set();
  const overflow = new Set();
  const usedIds = new Set(work.map((stack) => stack?.id).filter(Boolean));
  const created = [];
  const stamp = Number.isFinite(now) ? now : Date.now();

  for (const group of normalized) {
    const tabs = group.items.map((index) => sources.find((tab) => tab.index === index)).filter(Boolean);
    if (!tabs.length) continue;
    for (const tab of tabs) assigned.add(tab.index);
    const existing = work.find((stack) => !targetIds.has(stack?.id) && activeStack(stack) && sameName(stack?.name, group.name));
    if (existing && Array.isArray(existing.tabs)) {
      const seen = new Set(existing.tabs.map((tab) => keyOf(tab.url)));
      let changed = false;
      for (const tab of tabs) {
        const key = keyOf(tab.url);
        if (seen.has(key)) continue;
        seen.add(key);
        if (existing.tabs.length < MAX_STACK_TABS) {
          existing.tabs.push({ url: tab.url, title: tab.title });
          changed = true;
        } else {
          overflow.add(tab.index);
        }
      }
      if (changed && stamp !== existing.at) existing.lastActiveAt = stamp;
      continue;
    }
    const cardTabs = [];
    const seen = new Set();
    for (const tab of tabs) {
      const key = keyOf(tab.url);
      if (seen.has(key)) continue;
      seen.add(key);
      if (cardTabs.length < MAX_STACK_TABS) cardTabs.push({ url: tab.url, title: tab.title });
      else overflow.add(tab.index);
    }
    if (!cardTabs.length) continue;
    created.push({
      id: makeStackId(uid, usedIds),
      name: group.name,
      at: stamp,
      tabs: cardTabs,
      note: '',
      todos: [],
      brief: null,
      pinned: false,
    });
  }

  const leftoverIndices = new Set([...overflow]);
  for (const tab of sources) if (!assigned.has(tab.index)) leftoverIndices.add(tab.index);
  const leftovers = sources.filter((tab) => leftoverIndices.has(tab.index))
    .sort((a, b) => a.index - b.index)
    .map((tab) => ({ url: tab.url, title: tab.title }));

  const inboxName = cleanName(inboxLabel) || 'Quick stash';
  let inbox = null;
  if (leftovers.length) {
    inbox = work.find((stack) => targetIds.has(stack?.id) && activeStack(stack) && sameName(stack?.name, inboxName))
      || work.find((stack) => !targetIds.has(stack?.id) && activeStack(stack) && sameName(stack?.name, inboxName))
      || null;
    if (inbox && Array.isArray(inbox.tabs)) {
      const seen = new Set(inbox.tabs.map((tab) => keyOf(tab.url)));
      const unplaced = [];
      for (const tab of leftovers) {
        const key = keyOf(tab.url);
        if (seen.has(key)) continue;
        if (inbox.tabs.length >= MAX_STACK_TABS) {
          unplaced.push(tab);
          continue;
        }
        seen.add(key);
        inbox.tabs.push(tab);
      }
      if (stamp !== inbox.at) inbox.lastActiveAt = stamp;
      for (let at = 0; at < unplaced.length; at += MAX_STACK_TABS) {
        created.push({
          id: makeStackId(uid, usedIds),
          name: inboxName,
          at: stamp,
          tabs: unplaced.slice(at, at + MAX_STACK_TABS),
          note: '',
          todos: [],
          brief: null,
          pinned: false,
        });
      }
    } else {
      for (let at = 0; at < leftovers.length; at += MAX_STACK_TABS) {
        const card = {
          id: makeStackId(uid, usedIds),
          name: inboxName,
          at: stamp,
          tabs: leftovers.slice(at, at + MAX_STACK_TABS),
          note: '',
          todos: [],
          brief: null,
          pinned: false,
        };
        if (!inbox) inbox = card;
        created.push(card);
      }
    }
  }

  const kept = work.filter((stack) => {
    if (!targetIds.has(stack?.id)) return true;
    if (inbox && stack === inbox) return Array.isArray(stack.tabs) && stack.tabs.length > 0;
    return Array.isArray(stack?.tabs) && stack.tabs.length > 0;
  });
  kept.splice(Math.min(firstTargetIndex, kept.length), 0, ...created);
  return kept;
}

function buildClusterSystemPrompt(lang = 'en') {
  const language = typeof lang === 'string' && lang ? lang : 'en';
  return `You are Tabdial's tab classification assistant. Group browser tabs into concise semantic task cards. Write card names in the natural language matching the user's language or locale "${language}".
Return only strict JSON in exactly this shape: {"groups":[{"name":"Task name","items":[1,2]}]}. No Markdown, comments or explanation.
Rules:
- Card names are precise and short: 2–8 characters for Chinese/Japanese/Korean, otherwise 2–5 words.
- Reuse an existing card name exactly when it is a strong semantic match.
- Group tabs about the same task or topic even when they are on different sites.
- Use each tab index at most once. Leave miscellaneous or uncertain tabs out instead of forcing a weak group.
- Do not invent facts beyond the supplied hostnames, titles and existing card names.`;
}

function buildClusterUserMessage({ tabs, existingCards = [] }) {
  const lines = [existingCards.length ? 'Existing card names:' : 'Existing card names: (none)'];
  for (const name of existingCards) lines.push(`- ${name}`);
  lines.push('Tabs:');
  for (const tab of tabs) lines.push(`[${tab.index}] Host: ${tab.host}`, `Title: ${tab.title || '(untitled)'}`);
  return lines.join('\n');
}

export function buildClusterMessages({ tabs, existingCards = [], lang = 'en' } = {}) {
  return [
    { role: 'system', content: buildClusterSystemPrompt(lang) },
    { role: 'user', content: buildClusterUserMessage({ tabs, existingCards }) },
  ];
}

async function throwClusterHttpError(res) {
  const body = await res.json().catch(() => ({}));
  const message = typeof body.error === 'string' && body.error
    ? body.error
    : typeof body.error?.message === 'string' && body.error.message
      ? body.error.message
      : `AI grouping request failed (${res.status})`;
  const err = new Error(message);
  err.status = res.status;
  const code = body.code ?? body.error?.code ?? body.error?.type;
  if (typeof code === 'string' && code) err.code = code;
  if (typeof body.tier === 'string' && body.tier) err.tier = body.tier;
  if (typeof body.period === 'string' && body.period) err.period = body.period;
  err.remaining = Number.isFinite(body.remaining) ? body.remaining : undefined;
  err.required = Number.isFinite(body.required) ? body.required : undefined;
  err.limit = Number.isFinite(body.limit) ? body.limit : undefined;
  err.packAvailable = body.packAvailable === true;
  throw err;
}

const cleanExistingCards = (cards) => asArray(cards)
  .filter((name) => typeof name === 'string')
  .map((name) => cleanName(name, MAX_CARD_NAME))
  .filter(Boolean)
  .slice(0, MAX_CARDS);

export async function requestSmartCluster({
  tabs,
  existingCards = [],
  lang = 'en',
  byok = null,
  purchaseId,
  apiBase,
  signal,
  fetchImpl = fetch,
} = {}) {
  const sanitized = sanitizeClusterTabs(tabs).slice(0, MAX_TABS);
  if (sanitized.length < 2) {
    const err = new Error('At least two classifiable tabs are required.');
    err.code = 'invalid_input';
    throw err;
  }
  const cards = cleanExistingCards(existingCards);
  const validIndices = sanitized.map((tab) => tab.index);
  const direct = resolveByokConfig(byok);
  if (direct) {
    const messages = buildClusterMessages({ tabs: sanitized, existingCards: cards, lang });
    const { text } = await runByokMessages(direct, messages, { signal, fetchImpl, maxTokens: 1600, temperature: 0.2 });
    const groups = parseClusterResponse(text, validIndices);
    if (!groups.length && !saysNoGroups(text)) throw new Error('AI grouping returned no usable groups.');
    return { groups, provider: 'byok', remaining: null, tier: null, period: null, packAvailable: null };
  }

  const endpoint = apiBase || CLUSTER_ENDPOINT;
  const init = {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
    body: JSON.stringify({ id: purchaseId, lang, tabs: sanitized, existingCards: cards }),
  };
  if (signal) init.signal = signal;
  const res = await fetchImpl(endpoint, init);
  if (!res.ok) await throwClusterHttpError(res);
  const body = await res.json().catch(() => ({}));
  const quota = {
    remaining: Number.isFinite(body.remaining) ? body.remaining : null,
    tier: typeof body.tier === 'string' ? body.tier : null,
    period: typeof body.period === 'string' ? body.period : null,
    limit: Number.isFinite(body.limit) ? body.limit : null,
    packAvailable: typeof body.packAvailable === 'boolean' ? body.packAvailable : null,
  };
  if (Array.isArray(body.groups) && body.groups.length === 0) return { groups: [], provider: 'cloud', ...quota };
  const groups = parseClusterResponse(JSON.stringify({ groups: body.groups }), validIndices);
  if (!groups.length) throw new Error('AI grouping returned no usable groups.');
  return {
    groups,
    provider: 'cloud',
    ...quota,
  };
}
