import { hostOf, locked, normalizeUrl, readAgain, urlKey } from './merge.js';
import { packFor } from './sitepack.js';

export const MAX_STACKS = 40;
export const MAX_STACK_TABS = 60;
export const MB_PER_TAB = 48;
export const ARCHIVE_AFTER_MS = 7 * 864e5;
export const EXPIRE_AFTER_MS = 30 * 864e5;

const isObject = (value) => value && typeof value === 'object' && !Array.isArray(value);
const validId = (id) => typeof id === 'string' && id.length <= 64;
const onlyKeys = (value, keys) => Object.keys(value).every((key) => keys.includes(key));
const asArray = (value) => (Array.isArray(value) ? value : []);

export const webUrl = (raw) => {
  if (typeof raw !== 'string') return '';
  const url = normalizeUrl(raw);
  if (!url) return '';
  try {
    return ['http:', 'https:'].includes(new URL(url).protocol) ? url : '';
  } catch {
    return '';
  }
};
export const isWebUrl = (raw) => Boolean(webUrl(raw));

export const fileUrl = (raw) => {
  if (typeof raw !== 'string') return '';
  const url = normalizeUrl(raw);
  if (!url) return '';
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'file:' && parsed.pathname && parsed.pathname !== '/' ? url : '';
  } catch {
    return '';
  }
};
export const isFileUrl = (raw) => Boolean(fileUrl(raw));
export const stackUrl = (raw) => webUrl(raw) || fileUrl(raw);

const urlFor = (raw, allowFile = false) => (allowFile === true ? stackUrl(raw) : webUrl(raw));
const tabUrlOf = (tab, allowFile = false, pending = false) => urlFor(tab?.url, allowFile)
  || (pending ? urlFor(tab?.pendingUrl, allowFile) : '');
const reclaimableTabUrl = (tab, allowFile = false) => tabUrlOf(tab, allowFile, true);

const keyOf = (raw) => urlKey(stackUrl(raw) || raw);

// A private window's tabs are never saved, sent, counted or closed in bulk. Extension pages read the open tabs through these.
export const normalTabs = (tabs) => asArray(tabs).filter((tab) => tab?.incognito !== true);
export const queryNormalTabs = async (query) => normalTabs(await chrome.tabs.query(query));

export function isCapturableTab(tab, currentTabId, { allowFile = false } = {}) {
  return Boolean(isObject(tab) && tabUrlOf(tab, allowFile)
    && tab.incognito !== true
    && tab.pinned !== true
    && tab.audible !== true
    && (currentTabId === undefined || currentTabId === null || tab.id !== currentTabId));
}

export const isReclaimableTab = (tab, currentTabId, { allowFile = false } = {}) => Boolean(isObject(tab) && reclaimableTabUrl(tab, allowFile)
  && tab.incognito !== true
  && tab.pinned !== true
  && tab.audible !== true
  && (currentTabId === undefined || currentTabId === null || tab.id !== currentTabId));

export const estimateSavedMb = (count) => Math.max(0, Math.round(Number(count || 0) * MB_PER_TAB));

export function capturableTabIds(tabs, currentTabId, { allowFile = false } = {}) {
  const ids = [];
  const seen = new Set();
  for (const tab of asArray(tabs)) {
    if (!isCapturableTab(tab, currentTabId, { allowFile }) || tab.id === undefined || tab.id === null || seen.has(tab.id)) continue;
    seen.add(tab.id);
    ids.push(tab.id);
  }
  return ids;
}

// Local-file labels never expose the absolute path: only the decoded file name and its nearest folder.
export function fileDisplayInfo(raw) {
  const url = fileUrl(raw);
  if (!url) return null;
  let pathname = '';
  try {
    pathname = new URL(url).pathname;
  } catch {
    return null;
  }
  const decodeSegment = (seg) => {
    try {
      return decodeURIComponent(seg);
    } catch {
      return seg;
    }
  };
  const parts = pathname.split('/').filter(Boolean).map(decodeSegment).filter(Boolean);
  if (!parts.length) return null;
  const fileName = parts.at(-1) || '';
  const folder = parts.length > 1 ? parts.at(-2) || '' : '';
  if (!fileName) return null;
  return {
    fileName,
    folder,
    subtitle: folder ? `${folder}/${fileName}` : fileName,
  };
}

export function tabDisplayHost(raw, localLabel = 'Local file') {
  if (webUrl(raw)) return hostOf(raw);
  const info = fileDisplayInfo(raw);
  if (info) {
    const label = String(localLabel || '').trim() || 'Local file';
    return info.folder ? `${label} · ${info.folder}` : label;
  }
  return hostOf(raw);
}

const browserNewTabKey = (raw) => {
  try {
    const url = new URL(raw);
    if (url.search || url.hash) return '';
    const protocol = url.protocol.toLowerCase();
    if (protocol === 'about:') return `${protocol}${url.pathname.toLowerCase().replace(/\/+$/, '')}`;
    let path = url.pathname.toLowerCase();
    path = path === '/' ? '' : path.replace(/\/+$/, '');
    return `${protocol}//${url.host.toLowerCase()}${path}`;
  } catch {
    return '';
  }
};
const BROWSER_NEW_TAB_KEYS = new Set([
  'chrome://newtab',
  'edge://newtab',
  'brave://newtab',
  'vivaldi://newtab',
  'opera://startpage',
  'about:newtab',
  'about:home',
]);

export function isOwnBlankNewTabUrl(raw, ownNewTabUrl = '') {
  if (typeof raw !== 'string' || !raw.trim() || !ownNewTabUrl) return false;
  try {
    const target = new URL(raw);
    const own = new URL(ownNewTabUrl);
    return target.protocol === own.protocol && target.host === own.host && target.pathname === own.pathname && target.search === '' && target.hash === '';
  } catch {
    return false;
  }
}

export function isBlankNewTabUrl(raw, ownNewTabUrl = '') {
  if (typeof raw !== 'string' || !raw.trim()) return false;
  if (BROWSER_NEW_TAB_KEYS.has(browserNewTabKey(raw))) return true;
  return isOwnBlankNewTabUrl(raw, ownNewTabUrl);
}

export function isBlankNewTab(tab, ownNewTabUrl = '') {
  if (!isObject(tab) || tab.pinned === true || tab.audible === true) return false;
  const pending = typeof tab.pendingUrl === 'string' && tab.pendingUrl ? tab.pendingUrl : '';
  if (pending && !isBlankNewTabUrl(pending, ownNewTabUrl)) return false;
  const target = tab.url || tab.pendingUrl || '';
  return isBlankNewTabUrl(target, ownNewTabUrl);
}

export function reclaimableNewTabs(tabs, currentTabId, ownNewTabUrl = '') {
  const out = [];
  const seen = new Set();
  for (const tab of normalTabs(tabs)) {
    if (!Number.isInteger(tab?.id) || tab.id === currentTabId || seen.has(tab.id) || !isBlankNewTab(tab, ownNewTabUrl)) continue;
    seen.add(tab.id);
    out.push(tab);
  }
  return out;
}

export function skippedFileTabs(tabs, currentTabId, { allowFile = false } = {}) {
  if (allowFile === true) return [];
  return normalTabs(tabs).filter((tab) => isObject(tab)
    && tab.pinned !== true
    && tab.audible !== true
    && tab.id !== currentTabId
    && Boolean(fileUrl(tab.url) || fileUrl(tab.pendingUrl)));
}

// Chromium exposes the file-URL switch through chrome.extension; Firefox has no equivalent switch for extensions.
export function detectFileSchemeAccess({
  runtime = globalThis.chrome?.runtime,
  extension = globalThis.chrome?.extension,
  userAgent = globalThis.navigator?.userAgent || '',
  timeoutMs = 1500,
} = {}) {
  if (typeof runtime?.getBrowserInfo === 'function' || /Firefox\//i.test(userAgent)) {
    return Promise.resolve({ allowed: false, isFirefox: true });
  }
  if (typeof extension?.isAllowedFileSchemeAccess !== 'function') {
    return Promise.resolve({ allowed: false, isFirefox: false });
  }
  return new Promise((resolve) => {
    let settled = false;
    let timer = 0;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ allowed: value === true, isFirefox: false });
    };
    timer = setTimeout(() => finish(false), Math.max(0, Number(timeoutMs) || 1500));
    try {
      const returned = extension.isAllowedFileSchemeAccess((allowed) => finish(allowed));
      if (returned && typeof returned.then === 'function') returned.then(finish, () => finish(false));
      else if (typeof returned === 'boolean') finish(returned);
    } catch {
      finish(false);
    }
  });
}

const ENGLISH_STOPWORDS = new Set([
  'about', 'after', 'again', 'all', 'also', 'and', 'any', 'are', 'because', 'been', 'before', 'being', 'between',
  'but', 'can', 'could', 'did', 'does', 'doing', 'done', 'for', 'from', 'had', 'has', 'have', 'having', 'here', 'how',
  'into', 'its', 'itself', 'just', 'like', 'more', 'most', 'not', 'now', 'off', 'once', 'only', 'other', 'our', 'out',
  'over', 'own', 'same', 'should', 'some', 'such', 'than', 'that', 'the', 'their', 'them', 'then', 'there', 'these',
  'they', 'this', 'those', 'through', 'too', 'under', 'until', 'very', 'was', 'were', 'what', 'when', 'where', 'which',
  'while', 'who', 'why', 'will', 'with', 'without', 'would', 'you', 'your', 'www', 'com', 'html', 'amp',
]);
const SITE_SUFFIXES = new Set([
  'youtube', 'github', 'gitlab', 'googlesearch', 'google', 'stackoverflow', 'stackexchange', 'mdnwebdocs', 'mdn',
  'wikipedia', 'reddit', 'twitter', 'x', 'facebook', 'instagram', 'linkedin', 'notion', 'figma', 'medium', 'npm',
  'npmjs', 'chatgpt', 'openai', 'devcommunity', 'devto', 'substack', 'bilibili', '哔哩哔哩', '知乎', '小红书', '微博',
  '掘金', '简书', 'csdn', '百度', 'baidu', '维基百科',
]);
export const CJK_PART = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu;
export const CJK_STOP = /为什么|什么|如何|怎么|怎样|[的了吗和在与是及或就把被从向对个为]/g;

const suffixKey = (text) => text.toLowerCase().replace(/[\s._-]+/g, '');

export function stripSiteSuffix(title) {
  let out = String(title || '').replace(/\s+/g, ' ').trim();
  for (let n = 0; n < 3; n++) {
    const match = out.match(/^(.*?)(?:\s+[-–—·]\s*|\s*\|\s*)([^-|–—·]{1,60})$/);
    if (!match || !SITE_SUFFIXES.has(suffixKey(match[2]))) break;
    out = match[1].trim();
  }
  return out;
}

export function titleTokens(title) {
  const cleaned = stripSiteSuffix(title);
  const tokens = new Set();
  for (const match of cleaned.toLowerCase().matchAll(/[a-z0-9]+/g)) {
    const word = match[0];
    if (word.length >= 3 && !ENGLISH_STOPWORDS.has(word)) tokens.add(word);
  }
  for (const match of cleaned.matchAll(CJK_PART)) {
    const fragment = match[0].replace(CJK_STOP, '');
    for (let i = 0; i < fragment.length - 1; i++) tokens.add(fragment.slice(i, i + 2));
  }
  return tokens;
}

export function similarity(a, b) {
  if (!a.size || !b.size) return null;
  let shared = 0;
  for (const token of a) if (b.has(token)) shared++;
  const union = a.size + b.size - shared;
  return { shared, jaccard: shared / union };
}

const cleanStackName = (name, max = 60) => String(name || '').replace(/\s+/g, ' ').trim().slice(0, max).trim();
const CJK_TOKEN = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+$/u;
const mergeCjkBigrams = (tokens, titles = []) => {
  const parts = [];
  for (const token of tokens) {
    const last = parts.at(-1);
    const joined = last && CJK_TOKEN.test(last) && CJK_TOKEN.test(token) && last.endsWith(token[0])
      ? last + token.slice(1)
      : '';
    if (joined && titles.some((title) => title.includes(joined))) parts[parts.length - 1] += token.slice(1);
    else parts.push(token);
  }
  const seenCjk = [];
  const cleaned = [];
  for (let part of parts) {
    if (CJK_TOKEN.test(part)) {
      // If a later bigram run starts with the trailing character of an earlier CJK phrase (e.g. 文档 ... 档删除信息),
      // drop that stray lead character only when the original titles prove the two pieces are one continuous phrase.
      if (part.length >= 3 && seenCjk.some((prev) => prev.endsWith(part[0])
        && titles.some((title) => title.includes(prev + part.slice(1))))) part = part.slice(1);
      if (part.length < 2 || seenCjk.some((prev) => prev.includes(part))) continue;
      seenCjk.push(part);
    }
    cleaned.push(part);
  }
  return cleaned;
};

export function sharedTitleName(entries) {
  const titles = entries.map((entry) => stripSiteSuffix(entry.title));
  const counts = new Map();
  const positions = new Map();
  entries.forEach((entry, tabIndex) => {
    let position = 0;
    for (const token of entry.tokens) {
      counts.set(token, (counts.get(token) || 0) + 1);
      if (!positions.has(token)) positions.set(token, tabIndex * 1000 + position);
      position++;
    }
  });
  const shared = [...counts.entries()].filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1] || positions.get(a[0]) - positions.get(b[0]))
    .map(([token]) => token);
  let out = '';
  let added = 0;
  const merged = mergeCjkBigrams(shared, titles);
  for (const token of merged) {
    if (added >= 4) break;
    const next = out ? `${out} ${token}` : token;
    if (next.length > 36) break;
    out = next;
    added++;
  }
  return out || merged[0]?.slice(0, 36) || shared[0]?.slice(0, 36) || '';
}

const RESERVED_PROJECT_OWNERS = new Set([
  'settings', 'orgs', 'organizations', 'topics', 'explore', 'marketplace', 'features', 'pricing', 'enterprise',
  'login', 'signup', 'notifications', 'pulls', 'issues', 'sponsors', 'about', 'security', 'solutions', 'users',
  'search', 'dashboard', 'help', 'admin', '-',
]);

export function projectOf(url) {
  try {
    const parsed = new URL(url);
    const host = hostOf(url).toLowerCase();
    if (host !== 'github.com' && host !== 'gitlab.com') return null;
    const [owner, repo] = parsed.pathname.split('/').filter(Boolean);
    if (!owner || !repo || RESERVED_PROJECT_OWNERS.has(owner.toLowerCase())) return null;
    const site = host === 'github.com' ? 'github' : 'gitlab';
    return { key: `${site}:${owner}/${repo}`.toLowerCase(), name: `${owner}/${repo}` };
  } catch {
    return null;
  }
}

const MULTI_PART_PUBLIC_SUFFIXES = [
  'co.uk', 'org.uk', 'ac.uk', 'com.cn', 'net.cn', 'org.cn', 'gov.cn', 'edu.cn', 'com.tw', 'org.tw', 'com.hk',
  'co.jp', 'ne.jp', 'or.jp', 'com.au', 'com.br', 'co.kr', 'co.in', 'co.nz', 'com.sg', 'com.mx',
];
const MULTI_TENANT_HOSTS = new Set([
  'github.io', 'gitlab.io', 'pages.dev', 'workers.dev', 'vercel.app', 'netlify.app', 'web.app', 'firebaseapp.com',
  'herokuapp.com', 'onrender.com', 'fly.dev', 'blogspot.com', 'wordpress.com', 'notion.site', 'substack.com', 'medium.com',
  'appspot.com', 'cloudfront.net', 'amazonaws.com',
]);
const IPV4_HOST = /^\d{1,3}(?:\.\d{1,3}){3}$/;

export function rootDomainOf(host) {
  let text = String(host || '').trim().toLowerCase().replace(/\.+$/, '');
  if (!text) return '';
  if (text === 'localhost' || text.endsWith('.localhost') || IPV4_HOST.test(text) || text.includes(':')) return text;
  if (MULTI_TENANT_HOSTS.has(text) || [...MULTI_TENANT_HOSTS].some((suffix) => text.endsWith(`.${suffix}`))) return text;
  const labels = text.split('.').filter(Boolean);
  if (labels.length <= 2) return text;
  const suffix = MULTI_PART_PUBLIC_SUFFIXES.find((part) => text === part || text.endsWith(`.${part}`));
  if (suffix) {
    if (text === suffix) return text;
    const prefix = text.slice(0, -(suffix.length + 1));
    const registrable = prefix.split('.').filter(Boolean).at(-1);
    return registrable ? `${registrable}.${suffix}` : text;
  }
  return labels.slice(-2).join('.');
}

const AI_CATEGORY_HOSTS = new Set([
  'chatgpt.com', 'chat.openai.com', 'claude.ai', 'deepseek.com', 'chat.deepseek.com', 'gemini.google.com',
  'perplexity.ai', 'poe.com', 'grok.com', 'huggingface.co', 'kimi.moonshot.cn', 'kimi.com', 'doubao.com',
  'tongyi.aliyun.com', 'yuanbao.tencent.com', 'aistudio.google.com', 'openai.com', 'platform.openai.com',
  'console.anthropic.com', 'anthropic.com', 'openrouter.ai', 'x.ai', 'copilot.microsoft.com', 'mistral.ai',
  'chat.mistral.ai', 'notebooklm.google.com', 'manus.im', 'v0.dev', 'bolt.new', 'lovable.dev', 'cursor.com', 'coze.com',
  'coze.cn', 'qwen.ai', 'chat.qwen.ai', 'wenxin.baidu.com', 'yiyan.baidu.com', 'chatglm.cn', 'zhipuai.cn', 'chat.z.ai',
]);
const SEARCH_ENGINE_HOSTS = new Set([
  'bing.com', 'cn.bing.com', 'baidu.com', 'duckduckgo.com', 'search.yahoo.com', 'search.yahoo.co.jp', 'search.brave.com',
  'kagi.com', 'yandex.com', 'yandex.ru', 'ya.ru', 'sogou.com', 'so.com', 'ecosia.org', 'startpage.com',
]);
// google.com, google.de, google.co.jp, google.com.hk; never a product subdomain such as docs.google.com.
const GOOGLE_SEARCH_HOST = /^google\.(?:com|[a-z]{2}|com?\.[a-z]{2})$/;
const PACK_CATEGORY_KEYS = {
  work: 'catWork',
  dev: 'catDev',
  video: 'catVideo',
  social: 'catSocial',
  news: 'catNews',
  shopping: 'catShopping',
  finance: 'catFinance',
  reading: 'catReading',
};

// A general search engine's own pages. What was searched for says nothing about a kind of site.
export function isSearchEngineUrl(url) {
  const host = hostOf(url).toLowerCase();
  return SEARCH_ENGINE_HOSTS.has(host) || GOOGLE_SEARCH_HOST.test(host);
}

export function localCategoryOf(url) {
  const host = hostOf(url).toLowerCase();
  if (AI_CATEGORY_HOSTS.has(host)) return 'catAI';
  if (isSearchEngineUrl(url)) return '';
  const site = packFor(url);
  return PACK_CATEGORY_KEYS[site?.category] || '';
}

function makeId(uid) {
  const value = typeof uid === 'function' ? uid() : uid;
  if (typeof value === 'string' && value && value.length <= 64) return value;
  if (Number.isFinite(value)) return String(value);
  return Math.random().toString(36).slice(2, 10);
}

export function clusterTabs(tabs, { currentTabId, tabGroups = {}, inboxLabel = 'Quick stash', localFileLabel = 'Local file', categoryLabel, uid, now = Date.now(), allowFile = false } = {}) {
  const entries = [];
  const seen = new Set();
  for (const tab of asArray(tabs)) {
    if (!isCapturableTab(tab, currentTabId, { allowFile })) continue;
    const url = tabUrlOf(tab, allowFile);
    const key = urlKey(url);
    if (seen.has(key)) continue;
    seen.add(key);
    const title = typeof tab.title === 'string' ? tab.title : '';
    entries.push({
      tab, url, key, title,
      tokens: titleTokens(title),
      order: entries.length,
    });
  }
  if (!entries.length) return [];

  const clusters = [];
  const assigned = new Set();
  const sortTabs = (list) => [...list].sort((a, b) => a.order - b.order);
  const addCluster = (kind, key, members, name = '') => {
    const cluster = { kind, key, tabs: sortTabs(members), name };
    cluster.firstOrder = cluster.tabs[0]?.order ?? 0;
    for (const entry of cluster.tabs) assigned.add(entry);
    clusters.push(cluster);
    return cluster;
  };
  const addToCluster = (cluster, entry) => {
    cluster.tabs.push(entry);
    cluster.tabs = sortTabs(cluster.tabs);
    cluster.firstOrder = cluster.tabs[0]?.order ?? cluster.firstOrder;
    cluster.tokenSet = null;
    assigned.add(entry);
  };
  const unassigned = () => entries.filter((entry) => !assigned.has(entry));

  const nativeGroups = new Map();
  for (const entry of entries) {
    const groupId = entry.tab.groupId;
    if (!Number.isInteger(groupId) || groupId < 0) continue;
    if (!nativeGroups.has(groupId)) nativeGroups.set(groupId, []);
    nativeGroups.get(groupId).push(entry);
  }
  for (const [groupId, members] of nativeGroups) {
    const title = (tabGroups || {})[groupId]?.title;
    addCluster('group', `group:${groupId}`, members, typeof title === 'string' ? cleanStackName(title) : '');
  }

  const parent = new Map();
  const find = (id) => {
    if (!parent.has(id)) parent.set(id, id);
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root);
    let at = id;
    while (parent.get(at) !== at) {
      const next = parent.get(at);
      parent.set(at, root);
      at = next;
    }
    return root;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(rb, ra);
  };
  const lineageRest = unassigned();
  for (const entry of lineageRest) {
    const { id, openerTabId } = entry.tab;
    if (!Number.isInteger(id)) continue;
    find(id);
    if (Number.isInteger(openerTabId) && openerTabId !== id && openerTabId !== currentTabId) union(id, openerTabId);
  }
  const components = new Map();
  for (const entry of lineageRest) {
    const { id } = entry.tab;
    if (!Number.isInteger(id)) continue;
    const root = find(id);
    if (!components.has(root)) components.set(root, []);
    components.get(root).push(entry);
  }
  for (const [root, members] of components) {
    if (members.length >= 2) addCluster('lineage', `opener:${root}`, members);
  }

  const projects = new Map();
  const hosts = new Map();
  for (const entry of unassigned()) {
    const project = projectOf(entry.url);
    if (project) {
      if (!projects.has(project.key)) projects.set(project.key, { name: project.name, members: [] });
      projects.get(project.key).members.push(entry);
      continue;
    }
    if (isFileUrl(entry.url)) continue;
    const host = hostOf(entry.url);
    if (!host) continue;
    if (!hosts.has(host)) hosts.set(host, []);
    hosts.get(host).push(entry);
  }
  for (const [key, project] of projects) addCluster('project', key, project.members, project.name);
  for (const [host, members] of hosts) {
    if (members.length >= 2) addCluster('host', `host:${host}`, members);
  }

  const domains = new Map();
  for (const entry of unassigned()) {
    if (isFileUrl(entry.url)) continue;
    const root = rootDomainOf(hostOf(entry.url));
    if (!root) continue;
    if (!domains.has(root)) domains.set(root, []);
    domains.get(root).push(entry);
  }
  for (const [root, members] of domains) {
    if (members.length < 2) continue;
    const cluster = addCluster('domain', `domain:${root}`, members);
    cluster.domain = root;
  }

  const tokenSetOf = (cluster) => {
    if (cluster.tokenSet) return cluster.tokenSet;
    const tokens = new Set();
    for (const entry of cluster.tabs) for (const token of entry.tokens) tokens.add(token);
    cluster.tokenSet = tokens;
    return tokens;
  };
  for (const entry of unassigned()) {
    const tokens = entry.tokens;
    let best = null;
    let bestScore = null;
    for (const cluster of clusters) {
      if (cluster.kind === 'group') continue;
      const score = similarity(tokens, tokenSetOf(cluster));
      if (!score || (score.shared < 2 && score.jaccard < 0.34)) continue;
      const better = !bestScore || score.jaccard > bestScore.jaccard + 1e-9
        || (Math.abs(score.jaccard - bestScore.jaccard) <= 1e-9 && score.shared > bestScore.shared);
      if (better) {
        best = cluster;
        bestScore = score;
      }
    }
    if (best) addToCluster(best, entry);
    else addCluster('keyword', `title:${entry.order}`, [entry]);
  }

  const leftovers = [];
  for (let i = clusters.length; i--;) {
    const cluster = clusters[i];
    if (cluster.kind === 'inbox' || cluster.kind === 'group' || cluster.tabs.length !== 1 || cluster.tabs.some((entry) => isFileUrl(entry.url))) continue;
    for (const entry of cluster.tabs) assigned.delete(entry);
    leftovers.push(...cluster.tabs);
    clusters.splice(i, 1);
  }

  const categories = new Map();
  const orphans = [];
  for (const entry of leftovers) {
    const category = localCategoryOf(entry.url);
    if (!category) {
      orphans.push(entry);
      continue;
    }
    if (!categories.has(category)) categories.set(category, []);
    categories.get(category).push(entry);
  }
  for (const [category, members] of categories) {
    if (members.length >= 2) addCluster('category', `category:${category}`, members, categoryLabel?.(category) || category);
    else orphans.push(...members);
  }
  if (orphans.length) {
    const label = cleanStackName(inboxLabel) || 'Quick stash';
    addCluster('inbox', 'inbox', orphans, label);
  }

  const ordered = [...clusters].sort((a, b) => {
    const ai = a.kind === 'inbox' ? 1 : 0;
    const bi = b.kind === 'inbox' ? 1 : 0;
    return ai - bi || a.firstOrder - b.firstOrder;
  });
  const usedIds = new Set();
  const nextId = () => {
    const base = makeId(uid);
    let id = base;
    for (let n = 2; usedIds.has(id); n++) {
      const suffix = `-${n}`;
      id = `${base.slice(0, 64 - suffix.length)}${suffix}`;
    }
    usedIds.add(id);
    return id;
  };
  const automaticName = (cluster) => {
    if (cluster.name) return cleanStackName(cluster.name);
    const projectsOfTabs = cluster.tabs.map((entry) => projectOf(entry.url));
    const projectKeys = new Set(projectsOfTabs.map((project) => project?.key));
    if (projectsOfTabs.every(Boolean) && projectKeys.size === 1) return cleanStackName(projectsOfTabs[0].name);
    const shared = sharedTitleName(cluster.tabs);
    if (shared) return cleanStackName(shared, 42);
    if (cluster.kind === 'domain' && cluster.domain) return cleanStackName(cluster.domain);
    const firstUrl = cluster.tabs[0]?.url || '';
    if (isFileUrl(firstUrl) || !hostOf(firstUrl)) return cleanStackName(fileDisplayInfo(firstUrl)?.fileName || localFileLabel) || 'Stack';
    return cleanStackName(hostOf(firstUrl)) || 'Stack';
  };
  const chunkName = (base, index, count) => {
    if (count === 1 || index === 0) return base;
    const suffix = ` ${index + 1}`;
    const room = Math.max(1, 60 - suffix.length);
    return cleanStackName(`${base.slice(0, room).trimEnd()}${suffix}`) || base;
  };
  return ordered.flatMap((cluster) => {
    const chunks = [];
    for (let at = 0; at < cluster.tabs.length; at += MAX_STACK_TABS) chunks.push(cluster.tabs.slice(at, at + MAX_STACK_TABS));
    const baseName = automaticName(cluster);
    return chunks.map((entriesChunk, index) => ({
      id: nextId(),
      name: chunkName(baseName, index, chunks.length),
      at: now,
      tabs: entriesChunk.map((entry) => ({ url: entry.url, title: entry.title.slice(0, 200) })),
      note: '',
      todos: [],
      brief: null,
      pinned: false,
    }));
  });
}

const validTab = (tab) => isObject(tab) && onlyKeys(tab, ['url', 'title'])
  && !!stackUrl(tab.url) && typeof tab.title === 'string' && tab.title.length <= 200;
const validTodo = (todo) => isObject(todo) && onlyKeys(todo, ['id', 'text', 'done'])
  && validId(todo.id) && typeof todo.text === 'string' && todo.text.length <= 200 && typeof todo.done === 'boolean';
const validBriefSource = (source) => isObject(source) && onlyKeys(source, ['index', 'url', 'title', 'partial'])
  && Number.isInteger(source.index) && source.index >= 0 && source.index <= MAX_STACK_TABS && !!webUrl(source.url)
  && typeof source.title === 'string' && source.title.length <= 200 && typeof source.partial === 'boolean';
const validBrief = (brief) => isObject(brief) && onlyKeys(brief, ['text', 'at', 'sources'])
  && typeof brief.text === 'string' && brief.text.length <= 12000 && Number.isFinite(brief.at)
  && Array.isArray(brief.sources) && brief.sources.length <= MAX_STACK_TABS && brief.sources.every(validBriefSource);

export const isArchivedStack = (stack) => Boolean(isObject(stack) && Number.isFinite(stack.archivedAt));
export const lastActiveOf = (stack) => (isObject(stack) && Number.isFinite(stack.lastActiveAt) ? stack.lastActiveAt : (Number.isFinite(stack?.at) ? stack.at : 0));
const hasStackMemory = (stack) => Boolean((typeof stack?.note === 'string' && stack.note.trim().length > 0) || stack?.brief);
const hasStackUserWork = (stack) => hasStackMemory(stack) || (Array.isArray(stack?.todos) && stack.todos.length > 0);
const hasOpenTodos = (stack) => Array.isArray(stack?.todos) && stack.todos.some((todo) => todo && todo.done !== true);

export function validStack(stack) {
  return Boolean(isObject(stack) && onlyKeys(stack, ['id', 'name', 'at', 'lastActiveAt', 'archivedAt', 'tabs', 'note', 'todos', 'brief', 'pinned'])
    && validId(stack.id)
    && typeof stack.name === 'string' && stack.name.length >= 1 && stack.name.length <= 60
    && Number.isFinite(stack.at)
    && (stack.lastActiveAt === undefined || Number.isFinite(stack.lastActiveAt))
    && (stack.archivedAt === undefined || stack.archivedAt === null || Number.isFinite(stack.archivedAt))
    && Array.isArray(stack.tabs) && stack.tabs.length >= 1 && stack.tabs.length <= MAX_STACK_TABS && stack.tabs.every(validTab)
    && typeof stack.note === 'string' && stack.note.length <= 4000
    && Array.isArray(stack.todos) && stack.todos.length <= 30 && stack.todos.every(validTodo)
    && (stack.brief === null || validBrief(stack.brief))
    && typeof stack.pinned === 'boolean');
}

export function validStacks(list) {
  return Array.isArray(list) && list.length <= MAX_STACKS && list.every(validStack);
}

const cleanTab = (tab) => {
  if (!isObject(tab)) return null;
  const url = stackUrl(tab.url);
  if (!url) return null;
  return { url, title: typeof tab.title === 'string' ? tab.title.slice(0, 200) : '' };
};
const cleanTodo = (todo) => {
  if (!isObject(todo) || !validId(todo.id) || typeof todo.text !== 'string') return null;
  return { id: todo.id, text: todo.text.slice(0, 200), done: todo.done === true };
};
const cleanBrief = (brief) => {
  if (brief === null || brief === undefined) return null;
  if (!isObject(brief) || typeof brief.text !== 'string' || !Number.isFinite(brief.at) || !Array.isArray(brief.sources)) return null;
  const sources = brief.sources.slice(0, MAX_STACK_TABS).flatMap((source) => {
    if (!isObject(source) || !Number.isInteger(source.index) || source.index < 0 || source.index > MAX_STACK_TABS) return [];
    const url = webUrl(source.url);
    if (!url) return [];
    return [{
      index: source.index,
      url,
      title: typeof source.title === 'string' ? source.title.slice(0, 200) : '',
      partial: source.partial === true,
    }];
  });
  return { text: brief.text.slice(0, 12000), at: brief.at, sources };
};

export function sanitizeStack(stack) {
  if (!isObject(stack) || !validId(stack.id) || typeof stack.name !== 'string' || !Number.isFinite(stack.at) || !Array.isArray(stack.tabs)) return null;
  const name = cleanStackName(stack.name);
  const tabs = stack.tabs.map(cleanTab).filter(Boolean).slice(0, MAX_STACK_TABS);
  if (!name || !tabs.length) return null;
  const pinned = stack.pinned === true;
  const archivedAt = !pinned && Number.isFinite(stack.archivedAt) ? stack.archivedAt : null;
  const out = {
    id: stack.id,
    name,
    at: stack.at,
    tabs,
    note: typeof stack.note === 'string' ? stack.note.slice(0, 4000) : '',
    todos: (Array.isArray(stack.todos) ? stack.todos : []).map(cleanTodo).filter(Boolean).slice(0, 30),
    brief: cleanBrief(stack.brief),
    pinned,
  };
  if (Number.isFinite(stack.lastActiveAt) && stack.lastActiveAt !== stack.at) out.lastActiveAt = stack.lastActiveAt;
  if (archivedAt !== null) out.archivedAt = archivedAt;
  return out;
}

// Keep pinned active cards first, then active cards carrying user work, ordinary active cards,
// archived cards carrying notes/briefs, and plain archived cards last.
const capStacks = (stacks) => {
  if (stacks.length <= MAX_STACKS) return stacks;
  const chosen = new Set();
  const take = (predicate) => {
    stacks.forEach((stack, index) => {
      if (chosen.size < MAX_STACKS && !chosen.has(index) && predicate(stack)) chosen.add(index);
    });
  };
  take((stack) => stack.pinned === true && !isArchivedStack(stack));
  take((stack) => !isArchivedStack(stack) && hasStackUserWork(stack));
  take((stack) => !isArchivedStack(stack));
  take((stack) => isArchivedStack(stack) && hasStackMemory(stack));
  take(() => true);
  return stacks.filter((stack, index) => chosen.has(index));
};

export function sanitizeStacks(list) {
  return capStacks(asArray(list).map(sanitizeStack).filter(Boolean));
}

export function upsertStacks(existing, incoming) {
  const fresh = (Array.isArray(incoming) ? incoming : [incoming]).filter(Boolean);
  const freshIds = new Set(fresh.map((stack) => stack.id));
  const kept = asArray(existing).filter((stack) => !freshIds.has(stack.id));
  return capStacks([...fresh, ...kept]);
}

export function updateStack(list, id, patch = {}) {
  const changes = isObject(patch) ? patch : {};
  return asArray(list).map((stack) => {
    if (stack.id !== id) return stack;
    const next = { ...stack };
    if (Object.hasOwn(changes, 'name') && typeof changes.name === 'string' && cleanStackName(changes.name)) next.name = cleanStackName(changes.name);
    if (Object.hasOwn(changes, 'note') && typeof changes.note === 'string') next.note = changes.note.slice(0, 4000);
    if (Object.hasOwn(changes, 'todos') && Array.isArray(changes.todos)) next.todos = changes.todos.map(cleanTodo).filter(Boolean).slice(0, 30);
    if (Object.hasOwn(changes, 'brief')) {
      const brief = cleanBrief(changes.brief);
      if (changes.brief === null || brief) next.brief = brief;
    }
    if (Object.hasOwn(changes, 'pinned') && typeof changes.pinned === 'boolean') {
      next.pinned = changes.pinned;
      if (next.pinned) delete next.archivedAt;
    }
    if (Object.hasOwn(changes, 'lastActiveAt') && Number.isFinite(changes.lastActiveAt)) {
      if (changes.lastActiveAt === next.at) delete next.lastActiveAt;
      else next.lastActiveAt = changes.lastActiveAt;
    }
    if (Object.hasOwn(changes, 'archivedAt')) {
      if (Number.isFinite(changes.archivedAt)) {
        next.archivedAt = changes.archivedAt;
        next.pinned = false;
      } else {
        delete next.archivedAt;
      }
    }
    return next;
  });
}

export function archiveStack(list, id, now = Date.now()) {
  const stamp = Number.isFinite(now) ? now : Date.now();
  return updateStack(list, id, { archivedAt: stamp, pinned: false });
}

export function restoreStack(list, id, now = Date.now()) {
  const stamp = Number.isFinite(now) ? now : Date.now();
  return updateStack(list, id, { archivedAt: null, lastActiveAt: stamp });
}

export function touchStack(list, id, now = Date.now()) {
  const stamp = Number.isFinite(now) ? now : Date.now();
  return asArray(list).map((stack) => {
    if (stack.id !== id) return stack;
    const next = { ...stack };
    if (stamp !== next.at) next.lastActiveAt = stamp;
    else delete next.lastActiveAt;
    delete next.archivedAt;
    return next;
  });
}

export function clearArchivedStacks(list) {
  return asArray(list).filter((stack) => !isArchivedStack(stack));
}

// Quietly move idle, unprotected task cards off the active desk into searchable archive after 7 days,
// and prune plain archived cards after 30 days (cards with notes or AI briefs stay in archive unless the cap trims them).
export function applyStackLifecycle(list, { now = Date.now(), openStackIds = new Set() } = {}) {
  const stamp = Number.isFinite(now) ? now : Date.now();
  const openSet = openStackIds instanceof Set ? openStackIds : new Set(asArray(openStackIds));
  let archivedCount = 0;
  let expiredCount = 0;
  const next = [];
  for (const stack of asArray(list)) {
    if (!isObject(stack)) continue;
    if (isArchivedStack(stack)) {
      const idleArchive = stamp - stack.archivedAt >= EXPIRE_AFTER_MS;
      if (idleArchive && !hasStackMemory(stack)) {
        expiredCount++;
        continue;
      }
      next.push(stack);
      continue;
    }
    const protectedCard = stack.pinned === true || openSet.has(stack.id) || hasOpenTodos(stack);
    if (!protectedCard && stamp - lastActiveOf(stack) >= ARCHIVE_AFTER_MS) {
      const archived = { ...stack, archivedAt: stamp };
      archivedCount++;
      next.push(archived);
      continue;
    }
    next.push(stack);
  }
  const capped = capStacks(next);
  const changed = archivedCount > 0 || expiredCount > 0 || capped.length !== next.length;
  return { stacks: capped, changed, archivedCount, expiredCount };
}

export function removeStack(list, id) {
  return asArray(list).filter((stack) => stack.id !== id);
}

export function removeTabFromStack(list, stackId, url) {
  const key = keyOf(url);
  return asArray(list).flatMap((stack) => {
    if (stack.id !== stackId || !Array.isArray(stack.tabs)) return [stack];
    const tabs = stack.tabs.filter((tab) => keyOf(tab.url) !== key);
    if (tabs.length === stack.tabs.length) return [stack];
    return tabs.length ? [{ ...stack, tabs }] : [];
  });
}

export function addTodoToStack(list, stackId, text, uid) {
  const cleanText = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!cleanText) return asArray(list);
  return asArray(list).map((stack) => {
    if (stack.id !== stackId || !Array.isArray(stack.todos) || stack.todos.length >= 30) return stack;
    const todo = { id: makeId(uid), text: cleanText, done: false };
    return { ...stack, todos: [todo, ...stack.todos] };
  });
}

export function toggleStackTodo(list, stackId, todoId) {
  return asArray(list).map((stack) => {
    if (stack.id !== stackId || !Array.isArray(stack.todos)) return stack;
    return {
      ...stack,
      todos: stack.todos.map((todo) => (todo.id === todoId ? { ...todo, done: !todo.done } : todo)),
    };
  });
}

export function matchOpenTabs(stacks, openTabs) {
  const openByUrl = new Map();
  for (const tab of asArray(openTabs)) {
    const url = stackUrl(tab?.url) || stackUrl(tab?.pendingUrl);
    if (!url) continue;
    const key = urlKey(url);
    const entry = {
      id: tab.id,
      windowId: tab.windowId,
      url,
      title: typeof tab.title === 'string' ? tab.title : '',
      active: tab.active === true,
      discarded: tab.discarded === true,
      status: typeof tab.status === 'string' ? tab.status : '',
    };
    const existing = openByUrl.get(key);
    const better = !existing
      || (entry.active && !existing.active)
      || (entry.active === existing.active && !entry.discarded && existing.discarded)
      || (entry.active === existing.active && entry.discarded === existing.discarded && entry.status === 'complete' && existing.status !== 'complete');
    if (better) openByUrl.set(key, entry);
  }
  const stackStatus = new Map();
  for (const stack of asArray(stacks)) {
    const openTabIds = [];
    const counted = new Set();
    for (const tab of asArray(stack.tabs)) {
      const open = openByUrl.get(keyOf(tab.url));
      if (!open || counted.has(open.id)) continue;
      counted.add(open.id);
      openTabIds.push(open.id);
    }
    const totalCount = asArray(stack.tabs).length;
    stackStatus.set(stack.id, {
      openCount: openTabIds.length,
      totalCount,
      openTabIds,
      allOpen: totalCount > 0 && openTabIds.length === totalCount,
    });
  }
  return { openByUrl, stackStatus };
}


// ---------- tabdialStacks storage ----------
// Task cards are large enough, and change often enough, that they live outside the main `tabdial` key. Every reader
// and writer goes through these helpers so migration, validation and multi-page reconciliation stay in one place.
export const STACKS_KEY = 'tabdialStacks';

const cloneData = (value) => (value === undefined ? value : JSON.parse(JSON.stringify(value)));
const stackRev = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const memories = new WeakMap();
const memory = () => {
  const area = chrome.storage.local;
  if (!memories.has(area)) memories.set(area, { knownIds: new Set(), knownStacks: [], initialized: false, ownRevs: [], queue: Promise.resolve() });
  return memories.get(area);
};
const rememberOwnRev = (rev) => {
  const mem = memory();
  mem.ownRevs.push(rev);
  if (mem.ownRevs.length > 40) mem.ownRevs.splice(0, mem.ownRevs.length - 40);
};
const rememberRecord = (record) => {
  const mem = memory();
  mem.knownIds = new Set(record.stacks.map((stack) => stack.id));
  mem.knownStacks = cloneData(record.stacks);
  mem.initialized = true;
};

// Whether a storage change is one this page has just written (the write event can arrive before the write promise resolves).
export function ownStacksRev(rev) {
  return typeof rev === 'string' && memory().ownRevs.includes(rev);
}

// This page's current sanitized task cards, cloned so callers can never mutate the storage cache itself.
export function cachedStacks() {
  return cloneData(memory().knownStacks);
}

export function stacksInitialized() {
  return memory().initialized;
}

const recordOf = (value) => {
  if (!isObject(value) || typeof value.rev !== 'string' || !Array.isArray(value.stacks)) return null;
  return { rev: value.rev, stacks: sanitizeStacks(value.stacks) };
};

async function readStacksRecord() {
  const got = await chrome.storage.local.get(STACKS_KEY);
  return recordOf(got[STACKS_KEY]) || { rev: '', stacks: [] };
}

async function writeStacksRecord(list) {
  const record = { rev: stackRev(), stacks: sanitizeStacks(list) };
  rememberOwnRev(record.rev); // before the write: its change event may beat the promise back
  await chrome.storage.local.set({ [STACKS_KEY]: record });
  rememberRecord(record);
  return cloneData(record);
}

// Merge this page's desired list with the newest stored list. Ids this page never knew belong to stacks added by
// another open new-tab page: they survive this save unless this page's own list also has that id. Ids it did know are
// exactly what this page made of them, so its edits and deletions win.
export function reconcileStacks(knownIds, storedStacks, nextStacks) {
  const known = knownIds instanceof Set ? knownIds : new Set(asArray(knownIds));
  const next = sanitizeStacks(nextStacks);
  const nextIds = new Set(next.map((stack) => stack.id));
  const additions = sanitizeStacks(storedStacks).filter((stack) => !known.has(stack.id) && !nextIds.has(stack.id));
  return capStacks([...next, ...additions]);
}

// Load the independent stacks record, migrating the legacy field that early 1.0 builds kept in settings. The migration is
// the one deliberate exception to the main-key write rule: it removes only the obsolete field and keeps every other
// byte of the newest main record as it is.
export function loadStacks() {
  return queueStacks(async () => {
    const got = await chrome.storage.local.get([STACKS_KEY, 'tabdial']);
    let record = recordOf(got[STACKS_KEY]);
    if (!record) {
      const legacy = sanitizeStacks(got.tabdial?.settings?.stacks || []);
      record = legacy.length ? await writeStacksRecord(legacy) : { rev: '', stacks: [] };
      if (got.tabdial?.settings && Object.hasOwn(got.tabdial.settings, 'stacks')) {
        await locked('tabdial-write', async () => { // store.js writes the same record
          const fresh = (await readAgain(() => chrome.storage.local.get('tabdial'))).tabdial;
          if (fresh?.settings && Object.hasOwn(fresh.settings, 'stacks')) {
            const copy = cloneData(fresh);
            delete copy.settings.stacks;
            await chrome.storage.local.set({ tabdial: copy });
          }
        });
      }
    }
    rememberRecord(record);
    return cloneData(record);
  });
}

function queueStacks(work) {
  const mem = memory();
  const done = mem.queue.then(work);
  mem.queue = done.catch(() => {});
  return done;
}
export async function whenStacksSaved() {
  const mem = memory();
  for (let p; p !== mem.queue;) { p = mem.queue; await p; }
}

// Serialize one page's stack writes, then reconcile them with additions another page may have committed meanwhile.
// `mutator` may mutate the array it receives or return a replacement array; either way the result is sanitized.
export function saveStacks(mutator) {
  return queueStacks(async () => {
    const before = await readStacksRecord();
    const mem = memory();
    const knownIds = mem.initialized ? mem.knownIds : new Set(before.stacks.map((stack) => stack.id));
    const draft = cloneData(before.stacks);
    const returned = await mutator(draft);
    let next = reconcileStacks(knownIds, before.stacks, Array.isArray(returned) ? returned : draft);
    const freshest = await readStacksRecord();
    if (freshest.rev !== before.rev) next = reconcileStacks(knownIds, freshest.stacks, next);
    return writeStacksRecord(next);
  });
}

export function reclaimableStackTabs(stack, openTabs, currentTabId, { allowFile = false } = {}) {
  if (isArchivedStack(stack)) return [];
  const wanted = new Set(asArray(stack?.tabs).map((tab) => keyOf(tab.url)).filter(Boolean));
  if (!wanted.size) return [];
  return asArray(openTabs).filter((tab) => isReclaimableTab(tab, currentTabId, { allowFile }) && wanted.has(keyOf(reclaimableTabUrl(tab, allowFile))));
}

export function reclaimableTrackedTabs(tabs, currentTabId, existingStacks, { allowFile = false } = {}) {
  const tracked = new Set(asArray(existingStacks)
    .filter((stack) => !isArchivedStack(stack))
    .flatMap((stack) => asArray(stack.tabs).map((tab) => keyOf(tab.url)).filter(Boolean)));
  if (!tracked.size) return [];
  return asArray(tabs).filter((tab) => isReclaimableTab(tab, currentTabId, { allowFile }) && tracked.has(keyOf(reclaimableTabUrl(tab, allowFile))));
}

// Capturable open tabs whose canonical URL is not already part of an active task card. Duplicate open copies count
// once: organizing them could only produce one page entry.
export function untrackedCapturableTabs(tabs, currentTabId, existingStacks, { allowFile = false } = {}) {
  const tracked = new Set(asArray(existingStacks)
    .filter((stack) => !isArchivedStack(stack))
    .flatMap((stack) => asArray(stack.tabs).map((tab) => keyOf(tab.url))));
  const seen = new Set();
  return asArray(tabs).filter((tab) => {
    if (!isCapturableTab(tab, currentTabId, { allowFile })) return false;
    const key = keyOf(tab.url);
    if (!key || tracked.has(key) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function reclaimableWindowTabs(tabs, currentTabId, existingStacks, { allowFile = false } = {}) {
  return {
    untracked: untrackedCapturableTabs(tabs, currentTabId, existingStacks, { allowFile }),
    tracked: reclaimableTrackedTabs(tabs, currentTabId, existingStacks, { allowFile }),
    all: asArray(tabs).filter((tab) => isCapturableTab(tab, currentTabId, { allowFile })),
  };
}

const sameStackName = (a, b) => cleanStackName(a).toLowerCase() === cleanStackName(b).toLowerCase();
const stackProjectKey = (stack) => {
  const tabs = asArray(stack?.tabs);
  if (!tabs.length) return '';
  const projects = tabs.map((tab) => projectOf(tab.url)?.key || '');
  return projects[0] && projects.every((key) => key === projects[0]) ? projects[0] : '';
};
const stackTitleTokens = (stack) => {
  const tokens = new Set();
  for (const tab of asArray(stack?.tabs)) {
    for (const token of titleTokens(tab.title)) tokens.add(token);
  }
  return tokens;
};

// Fold freshly clustered tabs into active unpinned cards when there is a strong task signal: exact same name, same
// GitHub/GitLab repository, or clear title-token overlap (never blind same-domain merging, which would mash unrelated
// docs on multi-tenant SaaS hosts). Existing notes, to-dos, briefs, pins and ids are never rewritten here.
export function mergeIncomingClusters(existingStacks, incomingClusters, { now = Date.now() } = {}) {
  const existing = sanitizeStacks(existingStacks);
  const added = [];
  const usedIds = new Set(existing.map((stack) => stack.id));
  const claimId = (preferred) => {
    const base = validId(preferred) ? preferred : 'stack';
    let id = base;
    for (let n = 2; usedIds.has(id); n++) {
      const suffix = `-${n}`;
      id = `${base.slice(0, 64 - suffix.length)}${suffix}`;
    }
    usedIds.add(id);
    return id;
  };
  const addCard = (card) => {
    const next = { ...card, id: claimId(card.id) };
    added.push(next);
    return next;
  };
  const candidates = () => [...added, ...existing].filter((stack) => stack.pinned !== true && !isArchivedStack(stack));
  const findTarget = (cluster) => {
    const pool = candidates();
    const byName = pool.find((stack) => sameStackName(stack.name, cluster.name));
    if (byName) return byName;
    const incomingProject = stackProjectKey(cluster);
    if (incomingProject) {
      const byProject = pool.find((stack) => stackProjectKey(stack) === incomingProject);
      if (byProject) return byProject;
    }
    const incomingTokens = stackTitleTokens(cluster);
    if (incomingTokens.size < 2) return null;
    let best = null;
    let bestScore = null;
    for (const stack of pool) {
      const score = similarity(incomingTokens, stackTitleTokens(stack));
      if (!score || score.shared < 2 || score.jaccard < 0.34) continue;
      if (!bestScore || score.jaccard > bestScore.jaccard + 1e-9
        || (Math.abs(score.jaccard - bestScore.jaccard) <= 1e-9 && score.shared > bestScore.shared)) {
        best = stack;
        bestScore = score;
      }
    }
    return best;
  };
  const incoming = asArray(incomingClusters).flatMap((cluster) => {
    if (!isObject(cluster) || !Array.isArray(cluster.tabs) || cluster.tabs.length <= MAX_STACK_TABS) return [cluster];
    const baseId = validId(cluster.id) ? cluster.id : 'stack';
    const parts = [];
    for (let at = 0, part = 0; at < cluster.tabs.length; at += MAX_STACK_TABS, part++) {
      let id = baseId;
      if (part > 0) {
        const suffix = `-${part + 1}`;
        id = `${baseId.slice(0, 64 - suffix.length)}${suffix}`;
      }
      parts.push({ ...cluster, id, tabs: cluster.tabs.slice(at, at + MAX_STACK_TABS) });
    }
    return parts;
  });
  for (const cluster of sanitizeStacks(incoming)) {
    const target = findTarget(cluster);
    if (!target) {
      addCard(cluster);
      continue;
    }
    const seen = new Set(target.tabs.map((tab) => keyOf(tab.url)));
    const overflow = [];
    let adopted = false;
    for (const tab of cluster.tabs) {
      const key = keyOf(tab.url);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      if (target.tabs.length < MAX_STACK_TABS) {
        target.tabs.push(tab);
        adopted = true;
      } else {
        overflow.push(tab);
      }
    }
    if (overflow.length) {
      for (let at = 0, part = 0; at < overflow.length; at += MAX_STACK_TABS, part++) {
        const preferred = part === 0 ? cluster.id : `${cluster.id}-${part + 1}`;
        addCard({ ...cluster, id: preferred, tabs: overflow.slice(at, at + MAX_STACK_TABS) });
      }
    }
    if (adopted && Number.isFinite(now) && now !== target.at) target.lastActiveAt = now;
  }
  return capStacks([...added, ...existing]);
}

export function buildUndoSnapshot(createdIds, closedTabs, now = Date.now()) {
  return {
    createdIds: asArray(createdIds).filter((id) => validId(id)).map((id) => id.slice(0, 64)),
    closedTabs: asArray(closedTabs).flatMap((tab) => {
      if (!isObject(tab)) return [];
      const url = reclaimableTabUrl(tab, true);
      if (!url) return [];
      return [{
        url,
        title: typeof tab.title === 'string' ? tab.title.slice(0, 200) : '',
        index: Number.isInteger(tab.index) ? tab.index : -1,
        windowId: Number.isInteger(tab.windowId) ? tab.windowId : -1,
        groupId: Number.isInteger(tab.groupId) ? tab.groupId : -1,
      }];
    }),
    at: Number.isFinite(now) ? now : Date.now(),
  };
}
