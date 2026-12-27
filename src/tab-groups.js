// Pure planner, AI deduplication/fan-out adapter, browser executor, and 15-second lossless undo for in-place native
// browser tab groups. Never requests permissions; callers verify capability through permissions-center.js first.
import { hostOf, urlKey } from './merge.js';
import { packFor } from './sitepack.js';
import {
  CJK_PART,
  CJK_STOP,
  fileDisplayInfo,
  isBlankNewTab,
  isFileUrl,
  isSearchEngineUrl,
  localCategoryOf,
  projectOf,
  rootDomainOf,
  sharedTitleName,
  similarity,
  stackUrl,
  stripSiteSuffix,
  titleTokens,
  webUrl,
} from './stacks.js';

export const TAB_GROUP_COLORS = ['blue', 'purple', 'cyan', 'orange', 'green', 'pink', 'yellow', 'red'];
export const TAB_GROUP_UNDO_KEY = 'tabdialTabGroupUndo';
export const TAB_GROUP_UNDO_TTL_MS = 15_000;
export const AUTO_TAB_GROUPS_KEY = 'tabdialAutoTabGroups';
export const AI_GROUP_SENT_KEY = 'tabdialAiGroupSent'; // session: window id -> the addresses the AI has seen and left loose
// Kinds of site narrow enough to group different sites by. catWork is left out: it would lump mail, documents and
// calendars that have nothing to do with each other.
export const TAB_GROUP_AUTO_CATEGORIES = new Set([
  'catAI', 'catVideo', 'catShopping', 'catDev', 'catFinance', 'catNews', 'catSocial', 'catReading',
]);

const VALID_COLORS = new Set(['grey', ...TAB_GROUP_COLORS]);
const MAX_AI_TABS = 80;
const MAX_AI_EXISTING_CARDS = 30;
const MAX_GROUP_TITLE = 40;
const MAX_AUTO_TITLE = 32;
const GROUP_TRIES = 4;
const AI_GROUP_TRIES = 21; // the AI's answer was paid for: wait out a drag of five seconds
const GROUP_RETRY_MS = 250;

// An address as the record of what the AI has seen holds it: a move to another #place is the same page.
export const aiSentKey = (url) => urlKey(url).split('#')[0];
const isObject = (value) => value && typeof value === 'object' && !Array.isArray(value);
const asArray = (value) => (Array.isArray(value) ? value : []);
const validId = (id) => Number.isInteger(id) && id >= 0;
const cleanTitle = (raw, max = MAX_GROUP_TITLE) => String(raw || '').replace(/\s+/g, ' ').trim().slice(0, max).trim();
const titleKey = (raw) => cleanTitle(raw).toLowerCase();
const groupableUrl = (tab, allowFile = false) => (allowFile === true ? stackUrl(tab?.url) : webUrl(tab?.url));
const tabIndexOf = (tab, fallback = 0) => (Number.isInteger(tab?.index) && tab.index >= 0 ? tab.index : fallback);
const undoStorageOf = (storage) => storage?.session ?? storage?.local ?? null;
const normalizeColor = (color) => (VALID_COLORS.has(color) ? color : 'grey');

export function isGroupableTab(tab, { ownNewTabUrl = '', allowFile = false } = {}) {
  if (!isObject(tab) || !validId(tab.id) || !validId(tab.windowId)) return false;
  if (tab.pinned === true) return false;
  if (isBlankNewTab(tab, ownNewTabUrl)) return false;
  return Boolean(groupableUrl(tab, allowFile));
}

export function pickGroupColor(name, usedColors = new Set()) {
  const text = String(name || '').trim().toLowerCase();
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const start = (hash >>> 0) % TAB_GROUP_COLORS.length;
  const used = usedColors instanceof Set ? usedColors : null;
  let chosen = TAB_GROUP_COLORS[start];
  if (used) {
    for (let i = 0; i < TAB_GROUP_COLORS.length; i++) {
      const candidate = TAB_GROUP_COLORS[(start + i) % TAB_GROUP_COLORS.length];
      if (!used.has(candidate)) {
        chosen = candidate;
        break;
      }
    }
    used.add(chosen);
  }
  return chosen;
}

// Words that name a kind of page, not what it is about.
const GENERIC_WORDS = new Set([
  'detail', 'details', 'home', 'homepage', 'index', 'dashboard', 'console', 'overview', 'portal', 'login', 'signin',
  'signup', 'list', 'view', 'page', 'pages', 'inbox', 'search', 'settings', 'admin', 'app', 'web', 'new', 'untitled',
]);
const GENERIC_CJK = [
  '详情', '首页', '主页', '页面', '仪表板', '仪表盘', '控制台', '工作台', '概览', '总览', '列表', '登录', '登入', '注册', '设置',
  '收件箱', '搜索', '结果', '视图',
];
const GENERIC_CJK_PATTERN = new RegExp(GENERIC_CJK.join('|'), 'g');
// The two-character pieces of those words that are not words themselves. 工作, 控制, 表盘, 仪表 and 收件 are, so they stay.
const GENERIC_CJK_FRAGMENTS = new Set(['件箱', '制台', '作台', '表板']);

// A run of CJK text that says nothing beyond generic words, or is a fragment of one: 详情, 我的首页, 件箱.
const isGenericCjk = (run) => GENERIC_CJK_FRAGMENTS.has(run)
  || run.replace(GENERIC_CJK_PATTERN, '').replace(CJK_STOP, '').length < 2;
const isGenericWord = (word) => /^\d+$/.test(word) || GENERIC_WORDS.has(word);
const isGenericPart = (part) => isGenericWord(part) || (part.match(CJK_PART)?.[0] === part && isGenericCjk(part));

// For comparing titles, generic words are cut even out of longer phrases (订单详情 -> 订单).
const meaningfulTokens = (title) => new Set(
  [...titleTokens(stripSiteSuffix(title).replace(GENERIC_CJK_PATTERN, ' '))].filter((token) => !isGenericPart(token)),
);
// For naming, a longer phrase stays whole, so 订单详情 is not cut to 订单详. titleTokens also joins the characters on
// both sides of a dropped stop word (我的工作 -> 我工); such a pair is not in the title, so it can't be part of a name.
const namingTokens = (title) => {
  const text = stripSiteSuffix(title).replace(CJK_PART, (run) => (isGenericCjk(run) ? ' ' : run));
  const lower = text.toLowerCase();
  return new Set([...titleTokens(text)].filter((token) => !isGenericWord(token) && lower.includes(token)));
};

// The words these tabs' titles share, or ''. A page opened twice counts once, so its own words don't name the group,
// unless it is the only page there.
function meaningfulSharedTitle(entries) {
  const byKey = new Map();
  for (const entry of entries) {
    if (!byKey.get(entry.key)?.title) byKey.set(entry.key, entry); // a copy still loading may have no title yet
  }
  const pages = byKey.size >= 2 ? [...byKey.values()] : entries;
  const shared = sharedTitleName(pages.map(({ title }) => ({ title, tokens: namingTokens(title) })));
  return cleanTitle(shared.split(' ').filter((part) => part && !isGenericPart(part)).join(' '), MAX_AUTO_TITLE);
}

// Subdomains that are still the brand's main product: mail.zoho.com is Zoho, but docs.python.org is not just Python.
const BRAND_SUBDOMAIN = /^(?:m|mobile|app|web|mail|ar|de|en|es|fr|id|it|ja|ko|nl|pl|pt|ru|sv|th|tr|uk|vi|zh)\.(?=.+\.)/;

// The brand's name where it fits the host, else the host itself. The site pack also files hosts under a sibling brand
// (openai.com under ChatGPT) and unrelated subdomains under the parent one (news.google.com under Google).
function hostFallbackName(host, url) {
  const site = packFor(url);
  if (site) {
    const brandHost = hostOf(site.url).toLowerCase();
    const bare = host.replace(BRAND_SUBDOMAIN, '');
    const sameBrandElsewhere = rootDomainOf(bare) === bare && rootDomainOf(brandHost) === brandHost
      && bare.split('.')[0] === brandHost.split('.')[0]; // amazon.co.uk, google.de
    if (host === brandHost || bare === brandHost || sameBrandElsewhere) return cleanTitle(site.name, MAX_AUTO_TITLE);
  }
  return cleanTitle(host, MAX_AUTO_TITLE);
}

function makeEntry(tab, order, allowFile) {
  const url = groupableUrl(tab, allowFile);
  const title = typeof tab.title === 'string' ? tab.title : '';
  const file = isFileUrl(url);
  const project = file ? null : projectOf(url);
  const host = file ? '' : hostOf(url).toLowerCase();
  // A search page shares its root domain with unrelated products (google.com and docs.google.com).
  const search = isSearchEngineUrl(url);
  const root = host && !search ? rootDomainOf(host) : '';
  const siteCategory = file ? '' : localCategoryOf(url);
  const category = TAB_GROUP_AUTO_CATEGORIES.has(siteCategory) ? siteCategory : '';
  return {
    tab,
    id: tab.id,
    windowId: tab.windowId,
    groupId: validId(tab.groupId) ? tab.groupId : -1,
    active: tab.active === true,
    order,
    url,
    key: urlKey(url),
    title,
    tokens: meaningfulTokens(title),
    allTokens: titleTokens(title),
    file,
    project,
    host,
    search,
    root,
    category,
  };
}

const isSearchHost = (host) => isSearchEngineUrl(`https://${host}/`);

// Whether these hosts are a search engine's own group: its pages, and no other product of its root domain.
function isSearchGroup(searchHost, hosts) {
  const root = rootDomainOf(searchHost);
  return hosts.includes(searchHost) && !hosts.some((host) => rootDomainOf(host) === root && !isSearchHost(host));
}

// A search engine's bare host is an ambiguous group name: "google.com" is also what Docs + Drive get. Under it, search
// pages only join the engine's own group, and other products only join a group that isn't one.
const nameFitsGroup = (entry, key, hosts) => !isSearchHost(key) || isSearchGroup(key, hosts) === entry.search;

// The names a group for this host may carry, best first: the host, or the brand an earlier run named it after.
function hostGroupNames(entry) {
  if (!entry.host) return [];
  const names = [entry.host, hostFallbackName(entry.host, entry.url)];
  return entry.search ? names.reverse() : names;
}

function categoryNameOf(catKey, categoryLabel) {
  if (!catKey) return '';
  const label = typeof categoryLabel === 'function' ? categoryLabel(catKey) : '';
  return cleanTitle(label || catKey, MAX_AUTO_TITLE);
}

// Which existing group takes a loose tab, for both local planners; the strongest match wins. `groups` holds
// { key, members, existingTabIds } from left to right: the groupable tabs and all tabs a group had before this grouping.
function pickExistingGroup(entry, groups, categoryLabel) {
  const { project, host, root, category } = entry;
  const hostsOf = (group) => group.members.map((m) => m.host);
  const named = (names) => {
    for (const name of names) {
      const key = name.toLowerCase();
      const hit = groups.find((g) => g.key === key && nameFitsGroup(entry, key, hostsOf(g)));
      if (hit) return hit;
    }
    return null;
  };
  // Among several, a named group before an unnamed one.
  const holding = (test) => groups.find((g) => g.key && test(g)) || groups.find(test);
  const atLeastHalf = (part, group) => part.length > 0 && part.length * 2 >= group.existingTabIds.length;
  // A page of another repository is not a page of the same site or domain here.
  const sameProject = (m) => m.project?.key === project?.key;

  if (project) {
    const hit = named([project.name]) || holding((g) => g.members.some((m) => m.project?.key === project.key));
    if (hit) return hit;
  }
  if (host) {
    const hit = named(hostGroupNames(entry));
    if (hit) return hit;
    let best = null;
    let most = 0;
    for (const group of groups) {
      if (entry.search && !isSearchGroup(host, hostsOf(group))) continue;
      const same = group.members.filter((m) => m.host === host && sameProject(m));
      if (!atLeastHalf(same, group)) continue;
      if (same.length > most || (same.length === most && !best.key && group.key)) {
        best = group;
        most = same.length;
      }
    }
    if (best) return best;
  }
  if (root) {
    // One subdomain alone does not make a group a root domain's.
    const hit = named([root]) || holding((g) => {
      const kin = g.members.filter((m) => m.root === root && sameProject(m));
      return new Set(kin.map((m) => m.host)).size >= 2 && atLeastHalf(kin, g);
    });
    if (hit) return hit;
  }
  return category ? named([categoryNameOf(category, categoryLabel), category]) : null;
}

function collectExistingGroups(tabs, existingGroups, preserveNamedGroups, { ownNewTabUrl = '', allowFile = false } = {}) {
  const usedColors = new Set();
  const preserved = new Map();
  const existingByName = new Map();
  const metaMap = isObject(existingGroups) ? existingGroups : {};
  if (!preserveNamedGroups) return { usedColors, preserved, existingByName };

  for (const tab of tabs) {
    if (!validId(tab?.groupId)) continue;
    const meta = metaMap[tab.groupId];
    const name = cleanTitle(meta?.title);
    if (!name) continue;
    if (!preserved.has(tab.groupId)) {
      const color = normalizeColor(meta?.color);
      usedColors.add(color);
      const record = {
        id: tab.groupId,
        name,
        key: name.toLowerCase(),
        color,
        collapsed: meta?.collapsed === true,
        existingTabIds: [],
        members: [],
        addedEntries: [],
        hasActiveTab: false,
        firstOrder: Infinity,
      };
      preserved.set(tab.groupId, record);
      const key = name.toLowerCase();
      if (!existingByName.has(key)) existingByName.set(key, record);
    }
    const record = preserved.get(tab.groupId);
    if (validId(tab.id)) record.existingTabIds.push(tab.id);
    if (isGroupableTab(tab, { ownNewTabUrl, allowFile })) record.members.push(makeEntry(tab, tabIndexOf(tab, 0), allowFile));
    if (tab.active === true) record.hasActiveTab = true;
    const idx = tabIndexOf(tab, Infinity);
    if (idx < record.firstOrder) record.firstOrder = idx;
  }
  return { usedColors, preserved, existingByName };
}

function clusterDisplayName(cluster, localFileLabel) {
  if (cluster.name) return cleanTitle(cluster.name, MAX_GROUP_TITLE);
  const first = cluster.members[0];
  if (cluster.kind === 'host') {
    // A tab of another site that joined by title may come first, and its URL would look up the wrong brand.
    const own = cluster.members.find((entry) => entry.host === cluster.host) || first;
    return meaningfulSharedTitle(cluster.members) || hostFallbackName(cluster.host, own.url);
  }
  if (cluster.kind === 'domain') return cleanTitle(cluster.domain || first?.root, MAX_AUTO_TITLE);
  if (cluster.kind === 'title') {
    const shared = meaningfulSharedTitle(cluster.members);
    if (shared) return shared;
    if (first?.file) return cleanTitle(fileDisplayInfo(first.url)?.fileName || localFileLabel, MAX_AUTO_TITLE) || localFileLabel;
    return cleanTitle(first?.host || localFileLabel, MAX_AUTO_TITLE) || localFileLabel;
  }
  return cleanTitle(first?.host || localFileLabel, MAX_AUTO_TITLE) || localFileLabel;
}

function tokenSetsOf(cluster) {
  const tokens = new Set();
  const allTokens = new Set();
  for (const entry of cluster.members) {
    for (const token of entry.tokens) tokens.add(token);
    for (const token of entry.allTokens) allTokens.add(token);
  }
  return { tokens, allTokens };
}

// Only meaningful words count as shared, but they are weighed against the whole titles: "Acme Dashboard" and
// "Acme Settings" must not become a perfect match once their generic words are gone.
function sameClusterScore(a, b) {
  const shared = similarity(a.tokens, b.tokens)?.shared || 0;
  if (!shared) return null;
  const all = similarity(a.allTokens, b.allTokens);
  const jaccard = shared / (a.allTokens.size + b.allTokens.size - all.shared);
  return shared < 2 && jaccard < 0.34 ? null : { shared, jaccard };
}

export function planWindowTabGroups(windowTabs, {
  existingGroups = {},
  ownNewTabUrl = '',
  allowFile = false,
  categoryLabel,
  localFileLabel = 'Local file',
  preserveNamedGroups = true,
} = {}) {
  const rawTabs = asArray(windowTabs).filter((tab) => isObject(tab) && validId(tab.windowId));
  const windowId = rawTabs.length ? rawTabs[0].windowId : null;
  const scopedTabs = windowId === null ? [] : rawTabs.filter((tab) => tab.windowId === windowId);
  const ordered = scopedTabs
    .map((tab, i) => ({ tab, order: tabIndexOf(tab, i) }))
    .sort((a, b) => a.order - b.order);

  const { usedColors, preserved } = collectExistingGroups(
    ordered.map((x) => x.tab),
    existingGroups,
    preserveNamedGroups,
    { ownNewTabUrl, allowFile },
  );
  // The first existing group of that name these entries may join; a window can hold two groups of one name.
  const existingFor = (key, entries) => [...preserved.values()].find((group) => (
    group.key === key && entries.every((entry) => nameFitsGroup(entry, key, group.members.map((m) => m.host)))
  ));

  const pool = [];
  for (const { tab, order } of ordered) {
    if (!isGroupableTab(tab, { ownNewTabUrl, allowFile })) continue;
    if (preserveNamedGroups && validId(tab.groupId) && preserved.has(tab.groupId)) continue;
    pool.push(makeEntry(tab, order, allowFile));
  }

  const assigned = new Set();
  const assignToExisting = (entry, existing) => {
    existing.addedEntries.push(entry);
    if (entry.active) existing.hasActiveTab = true;
    if (entry.order < existing.firstOrder) existing.firstOrder = entry.order;
    assigned.add(entry);
  };

  // 1) Direct match into an existing named group in the same window (even for a single loose tab).
  const namedGroups = [...preserved.values()];
  for (const entry of pool) {
    const hit = pickExistingGroup(entry, namedGroups, categoryLabel);
    if (hit) assignToExisting(entry, hit);
  }

  const clusters = [];
  const addCluster = (kind, members, extra = {}) => {
    const sorted = [...members].sort((a, b) => a.order - b.order);
    const cluster = { kind, members: sorted, firstOrder: sorted[0]?.order ?? 0, ...extra };
    for (const entry of sorted) assigned.add(entry);
    clusters.push(cluster);
    return cluster;
  };
  const remaining = () => pool.filter((entry) => !assigned.has(entry));

  // 2) Same GitHub / GitLab repository (>= 2 tabs).
  const byProject = new Map();
  for (const entry of remaining()) {
    if (!entry.project) continue;
    if (!byProject.has(entry.project.key)) byProject.set(entry.project.key, { name: entry.project.name, members: [] });
    byProject.get(entry.project.key).members.push(entry);
  }
  for (const group of byProject.values()) {
    if (group.members.length >= 2) addCluster('project', group.members, { name: group.name });
  }

  // 3) Same exact host (>= 2 tabs).
  const byHost = new Map();
  for (const entry of remaining()) {
    if (!entry.host) continue;
    if (!byHost.has(entry.host)) byHost.set(entry.host, []);
    byHost.get(entry.host).push(entry);
  }
  for (const [host, members] of byHost) {
    if (members.length >= 2) addCluster('host', members, { host });
  }

  // 4) Same registrable root domain (>= 2 tabs).
  const byDomain = new Map();
  for (const entry of remaining()) {
    if (!entry.root) continue;
    if (!byDomain.has(entry.root)) byDomain.set(entry.root, []);
    byDomain.get(entry.root).push(entry);
  }
  for (const [domain, members] of byDomain) {
    if (members.length >= 2) addCluster('domain', members, { domain });
  }

  // 5a) Join unassigned tabs to an existing candidate cluster by title similarity.
  for (const entry of remaining()) {
    if (!entry.tokens.size) continue;
    let best = null;
    let bestScore = null;
    for (const cluster of clusters) {
      const score = sameClusterScore(entry, tokenSetsOf(cluster));
      if (!score) continue;
      const better = !bestScore
        || score.jaccard > bestScore.jaccard + 1e-9
        || (Math.abs(score.jaccard - bestScore.jaccard) <= 1e-9 && score.shared > bestScore.shared);
      if (better) {
        best = cluster;
        bestScore = score;
      }
    }
    if (best) {
      best.members.push(entry);
      best.members.sort((a, b) => a.order - b.order);
      if (entry.order < best.firstOrder) best.firstOrder = entry.order;
      assigned.add(entry);
    }
  }

  // 5b) Form pairwise title-similarity clusters (>= 2 tabs) among still-unassigned entries.
  const restForTitle = remaining();
  const parent = restForTitle.map((_, i) => i);
  const find = (i) => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]];
      i = parent[i];
    }
    return i;
  };
  for (let i = 0; i < restForTitle.length; i++) {
    for (let j = i + 1; j < restForTitle.length; j++) {
      const samePage = restForTitle[i].key === restForTitle[j].key; // a local file opened twice
      if (!samePage && !sameClusterScore(restForTitle[i], restForTitle[j])) continue;
      const ri = find(i);
      const rj = find(j);
      if (ri !== rj) parent[rj] = ri;
    }
  }
  const titleComponents = new Map();
  for (let i = 0; i < restForTitle.length; i++) {
    const root = find(i);
    if (!titleComponents.has(root)) titleComponents.set(root, []);
    titleComponents.get(root).push(restForTitle[i]);
  }
  for (const members of titleComponents.values()) {
    if (members.length >= 2) addCluster('title', members);
  }

  // 6) Local site category (>= 2 tabs). Single leftover tabs stay ungrouped.
  const byCategory = new Map();
  for (const entry of remaining()) {
    if (!entry.category) continue;
    if (!byCategory.has(entry.category)) byCategory.set(entry.category, []);
    byCategory.get(entry.category).push(entry);
  }
  for (const [catKey, members] of byCategory) {
    if (members.length >= 2) addCluster('category', members, { name: categoryNameOf(catKey, categoryLabel) });
  }

  // Fold any newly named cluster that collides with an existing preserved group name or another new cluster name,
  // except a search engine's pages with other products of its domain: those stay two groups.
  const finalNew = [];
  const newByName = new Map();
  for (const cluster of clusters) {
    const name = clusterDisplayName(cluster, localFileLabel);
    const key = name.toLowerCase();
    const existing = existingFor(key, cluster.members);
    if (existing) {
      for (const entry of cluster.members) assignToExisting(entry, existing);
      continue;
    }
    const merged = newByName.get(key);
    const mergedHosts = merged?.members.map((entry) => entry.host);
    if (merged && cluster.members.every((entry) => nameFitsGroup(entry, key, mergedHosts))) {
      merged.members.push(...cluster.members);
      merged.members.sort((a, b) => a.order - b.order);
      if (cluster.firstOrder < merged.firstOrder) merged.firstOrder = cluster.firstOrder;
      continue;
    }
    const item = { ...cluster, name, members: [...cluster.members] };
    newByName.set(key, item);
    finalNew.push(item);
  }

  const output = [];
  let changedTabCount = 0;

  for (const existing of preserved.values()) {
    if (!existing.addedEntries.length) continue;
    existing.addedEntries.sort((a, b) => a.order - b.order);
    const tabIds = existing.addedEntries.map((entry) => entry.id);
    changedTabCount += existing.addedEntries.filter((entry) => entry.groupId !== existing.id).length;
    output.push({
      firstOrder: existing.firstOrder,
      group: {
        name: existing.name,
        color: existing.color,
        existingGroupId: existing.id,
        tabIds,
        hasActiveTab: existing.hasActiveTab,
        collapsed: existing.hasActiveTab ? false : existing.collapsed,
      },
    });
  }

  finalNew.sort((a, b) => a.firstOrder - b.firstOrder);
  for (const cluster of finalNew) {
    if (cluster.members.length < 2) continue;
    const hasActiveTab = cluster.members.some((entry) => entry.active);
    changedTabCount += cluster.members.length;
    output.push({
      firstOrder: cluster.firstOrder,
      group: {
        name: cluster.name,
        color: pickGroupColor(cluster.name, usedColors),
        existingGroupId: null,
        tabIds: cluster.members.map((entry) => entry.id),
        hasActiveTab,
        collapsed: false,
      },
    });
  }

  output.sort((a, b) => a.firstOrder - b.firstOrder);
  const groups = output.map((item) => item.group);
  const ungroupedTabIds = remaining().map((entry) => entry.id);
  return {
    windowId,
    groups,
    ungroupedTabIds,
    changedTabCount,
    groupCount: groups.length,
  };
}

export function planTabGroupsByWindow(tabs, options = {}) {
  const { existingGroupsByWindow, ...rest } = options;
  const buckets = new Map();
  for (const tab of asArray(tabs)) {
    if (!isObject(tab) || !validId(tab.windowId)) continue;
    const winId = tab.windowId;
    if (!buckets.has(winId)) buckets.set(winId, []);
    buckets.get(winId).push(tab);
  }
  const plans = [];
  let totalGroupedTabs = 0;
  let totalGroups = 0;
  for (const [winId, windowTabs] of buckets) {
    const existingGroups = existingGroupsByWindow?.[winId] ?? rest.existingGroups ?? {};
    const plan = planWindowTabGroups(windowTabs, { ...rest, existingGroups });
    plans.push(plan);
    totalGroupedTabs += plan.changedTabCount;
    totalGroups += plan.groupCount;
  }
  return {
    plans,
    totalGroupedTabs,
    totalGroups,
    changed: totalGroupedTabs > 0,
  };
}

export function prepareAiTabGroupInputs(windowTabs, {
  existingGroups = {},
  ownNewTabUrl = '',
  allowFile = false,
  includeNamedGroups = false,
  limit = MAX_AI_TABS,
  answered = [], // addresses the AI has seen and left loose: past `limit` tabs, the others go first
} = {}) {
  const rawTabs = asArray(windowTabs).filter((tab) => isObject(tab) && validId(tab.windowId));
  const windowId = rawTabs.length ? rawTabs[0].windowId : null;
  const scopedTabs = windowId === null ? [] : rawTabs.filter((tab) => tab.windowId === windowId);
  const ordered = scopedTabs
    .map((tab, i) => ({ tab, order: tabIndexOf(tab, i) }))
    .sort((a, b) => a.order - b.order);

  const metaMap = isObject(existingGroups) ? existingGroups : {};
  const existingCards = [];
  const seenCards = new Set();
  const namedGroupIds = new Set();
  for (const { tab } of ordered) {
    if (!validId(tab.groupId)) continue;
    const title = cleanTitle(metaMap[tab.groupId]?.title);
    if (!title) continue;
    namedGroupIds.add(tab.groupId);
    const key = title.toLowerCase();
    if (!seenCards.has(key) && existingCards.length < MAX_AI_EXISTING_CARDS) {
      seenCards.add(key);
      existingCards.push(title);
    }
  }

  const byUrl = new Map();
  const uniqueTabs = [];
  for (const { tab } of ordered) {
    if (!isGroupableTab(tab, { ownNewTabUrl, allowFile })) continue;
    if (!includeNamedGroups && validId(tab.groupId) && namedGroupIds.has(tab.groupId)) continue;
    const url = groupableUrl(tab, allowFile);
    const key = urlKey(url);
    if (byUrl.has(key)) {
      byUrl.get(key).tabIds.push(tab.id);
      continue;
    }
    const item = { url, title: cleanTitle(tab.title, 200), tabIds: [tab.id] };
    byUrl.set(key, item);
    uniqueTabs.push(item);
  }
  const done = new Set(answered);
  const isDone = (item) => done.has(aiSentKey(item.url));
  const chosen = new Set([...uniqueTabs].sort((a, b) => isDone(a) - isDone(b)).slice(0, limit));
  return { windowId, uniqueTabs: uniqueTabs.filter((item) => chosen.has(item)), existingCards };
}

export const MAX_AI_GROUP_WINDOWS = 8; // per run, own key or not: free cloud AI takes eight requests a minute

// Why AI grouping stopped short, when the user can act on it: the plural message that says so with how many windows
// are left. '' leaves it to the usual failure: out of credits with nothing done yet, and the day's free pool being
// full, are said in the page's own words (pay.js aiLimitText).
export function aiStopKey(res) {
  if (res?.code === 'rate_limited') return 'aiGroupLeftRate';
  return res?.partialApplied && res.code === 'limit_reached' ? 'aiGroupLeftCredits' : '';
}

// The windows AI grouping would send a request for (two or more different loose tabs, not all of them left loose by the
// AI already: `sent`, window id -> addresses), the current one first. A tab closed or retitled is nothing new.
export function aiGroupWindowIds(tabs, { existingGroups = {}, currentWindowId = null, ownNewTabUrl = '', sent = {} } = {}) {
  const ids = [...new Set(asArray(tabs).map((tab) => tab?.windowId).filter(validId))];
  return ids.filter((id) => {
    const own = tabs.filter((tab) => tab?.windowId === id);
    const loose = prepareAiTabGroupInputs(own, { existingGroups, ownNewTabUrl, limit: Infinity }).uniqueTabs;
    const done = new Set(sent[id]);
    return loose.length >= 2 && loose.some((tab) => !done.has(aiSentKey(tab.url)));
  })
    .sort((a, b) => (b === currentWindowId) - (a === currentWindowId));
}

export function planWindowAiTabGroups(windowTabs, aiGroups, {
  existingGroups = {},
  ownNewTabUrl = '',
  allowFile = false,
  includeNamedGroups = false,
  answered = [],
} = {}) {
  const { windowId, uniqueTabs } = prepareAiTabGroupInputs(windowTabs, {
    existingGroups,
    ownNewTabUrl,
    allowFile,
    includeNamedGroups,
    answered, // the same pick as was sent: the answer counts in that list
  });
  const scopedTabs = windowId === null
    ? []
    : asArray(windowTabs).filter((tab) => isObject(tab) && tab.windowId === windowId);
  const ordered = scopedTabs
    .map((tab, i) => ({ tab, order: tabIndexOf(tab, i) }))
    .sort((a, b) => a.order - b.order);
  const entryById = new Map();
  for (const { tab, order } of ordered) {
    if (isGroupableTab(tab, { ownNewTabUrl, allowFile })) entryById.set(tab.id, { tab, order });
  }

  const preserveNamed = !includeNamedGroups;
  const { usedColors, preserved, existingByName } = collectExistingGroups(
    ordered.map((x) => x.tab),
    existingGroups,
    preserveNamed,
  );

  const usedTabIds = new Set();
  const candidatesByName = new Map();
  for (const rawGroup of asArray(aiGroups)) {
    const name = cleanTitle(rawGroup?.name, MAX_GROUP_TITLE);
    if (!name || !Array.isArray(rawGroup?.items)) continue;
    const expanded = [];
    const seenLocal = new Set();
    for (const rawIndex of rawGroup.items) {
      if (!Number.isInteger(rawIndex) || rawIndex < 1 || rawIndex > uniqueTabs.length) continue;
      for (const tabId of uniqueTabs[rawIndex - 1].tabIds) {
        if (usedTabIds.has(tabId) || seenLocal.has(tabId) || !entryById.has(tabId)) continue;
        seenLocal.add(tabId);
        expanded.push(tabId);
      }
    }
    if (!expanded.length) continue;

    const key = name.toLowerCase();
    const existing = preserveNamed ? existingByName.get(key) : null;
    if (existing) {
      for (const tabId of expanded) {
        const info = entryById.get(tabId);
        existing.addedEntries.push({ id: tabId, order: info.order, active: info.tab.active === true, groupId: validId(info.tab.groupId) ? info.tab.groupId : -1 });
        if (info.tab.active === true) existing.hasActiveTab = true;
        if (info.order < existing.firstOrder) existing.firstOrder = info.order;
        usedTabIds.add(tabId);
      }
      continue;
    }

    if (!candidatesByName.has(key)) candidatesByName.set(key, { name, tabIds: [] });
    const bucket = candidatesByName.get(key);
    for (const tabId of expanded) {
      bucket.tabIds.push(tabId);
      usedTabIds.add(tabId);
    }
  }

  const output = [];
  let changedTabCount = 0;

  for (const existing of preserved.values()) {
    if (!existing.addedEntries.length) continue;
    existing.addedEntries.sort((a, b) => a.order - b.order);
    changedTabCount += existing.addedEntries.filter((entry) => entry.groupId !== existing.id).length;
    output.push({
      firstOrder: existing.firstOrder,
      group: {
        name: existing.name,
        color: existing.color,
        existingGroupId: existing.id,
        tabIds: existing.addedEntries.map((entry) => entry.id),
        hasActiveTab: existing.hasActiveTab,
        collapsed: existing.hasActiveTab ? false : existing.collapsed,
      },
    });
  }

  const placedIds = new Set();
  for (const candidate of candidatesByName.values()) {
    if (candidate.tabIds.length < 2) continue;
    const members = candidate.tabIds
      .map((id) => ({ id, ...entryById.get(id) }))
      .sort((a, b) => a.order - b.order);
    const hasActiveTab = members.some((m) => m.tab.active === true);
    for (const m of members) placedIds.add(m.id);
    changedTabCount += members.length;
    output.push({
      firstOrder: members[0].order,
      group: {
        name: candidate.name,
        color: pickGroupColor(candidate.name, usedColors),
        existingGroupId: null,
        tabIds: members.map((m) => m.id),
        hasActiveTab,
        collapsed: false,
      },
    });
  }
  for (const existing of preserved.values()) {
    for (const id of existing.existingTabIds) placedIds.add(id);
    for (const entry of existing.addedEntries) placedIds.add(entry.id);
  }

  output.sort((a, b) => a.firstOrder - b.firstOrder);
  const groups = output.map((item) => item.group);
  const ungroupedTabIds = ordered
    .map((x) => x.tab)
    .filter((tab) => entryById.has(tab.id) && !placedIds.has(tab.id))
    .map((tab) => tab.id);

  return {
    windowId,
    groups,
    ungroupedTabIds,
    changedTabCount,
    groupCount: groups.length,
  };
}

export function buildWindowUndoSnapshot(windowTabs, existingGroups = {}) {
  const ordered = asArray(windowTabs)
    .filter((tab) => isObject(tab) && validId(tab.id))
    .map((tab, i) => ({ tab, order: tabIndexOf(tab, i) }))
    .sort((a, b) => a.order - b.order)
    .map((x) => x.tab);
  const windowId = ordered.find((tab) => validId(tab.windowId))?.windowId ?? null;
  const metaMap = isObject(existingGroups) ? existingGroups : {};
  const orderedTabIds = [];
  const oldGroupByTabId = {};
  const oldGroups = {};
  const urlByTabId = {};
  const incognito = ordered.some((tab) => tab.incognito === true);

  for (const tab of ordered) {
    orderedTabIds.push(tab.id);
    urlByTabId[tab.id] = urlKey(tab.url);
    const gid = validId(tab.groupId) ? tab.groupId : -1;
    oldGroupByTabId[tab.id] = gid;
    if (gid >= 0 && !oldGroups[gid]) {
      const meta = metaMap[gid];
      oldGroups[gid] = {
        title: typeof meta?.title === 'string' ? meta.title : '',
        color: normalizeColor(meta?.color),
        collapsed: meta?.collapsed === true,
      };
    }
  }
  return { windowId, orderedTabIds, oldGroupByTabId, oldGroups, urlByTabId, ...(incognito && { incognito: true }) };
}

// Private-window undo records live only in memory, never in chrome.storage, and expire after 15 s, on undo, or when
// the window closes. Keyed by the storage object so isolated test storages never leak records across tests.
const privateUndos = new WeakMap();
const NO_STORAGE_KEY = {};
const privKeyOf = (storage) => (storage && typeof storage === 'object' ? storage : NO_STORAGE_KEY);

function stopPrivateUndoTimer(entry) {
  if (entry?.timer != null) {
    clearTimeout(entry.timer);
    entry.timer = null;
  }
}

function getPrivateUndo(storage) {
  return privateUndos.get(privKeyOf(storage))?.record ?? null;
}

function setPrivateUndo(record, storage = globalThis.chrome?.storage) {
  const key = privKeyOf(storage);
  stopPrivateUndoTimer(privateUndos.get(key));
  if (!record) {
    privateUndos.delete(key);
    return;
  }
  const entry = { record, timer: null };
  entry.timer = setTimeout(() => {
    if (privateUndos.get(key) === entry) privateUndos.delete(key);
  }, TAB_GROUP_UNDO_TTL_MS);
  entry.timer.unref?.();
  privateUndos.set(key, entry);
}

function readPrivateUndo(now, storage = globalThis.chrome?.storage) {
  const record = getPrivateUndo(storage);
  if (!isObject(record) || !Number.isFinite(record.at) || !Array.isArray(record.windows)) return null;
  const age = now - record.at;
  if (!(age >= 0 && age <= TAB_GROUP_UNDO_TTL_MS)) {
    setPrivateUndo(null, storage);
    return null;
  }
  return { ...record, remainingMs: TAB_GROUP_UNDO_TTL_MS - age };
}

async function readStoredUndo(now, storage) {
  const area = undoStorageOf(storage);
  if (!area?.get) return null;
  try {
    const got = await area.get(TAB_GROUP_UNDO_KEY);
    const record = got?.[TAB_GROUP_UNDO_KEY];
    if (!isObject(record) || !Number.isFinite(record.at) || !Array.isArray(record.windows)) return null;
    const age = now - record.at;
    if (!(age >= 0 && age <= TAB_GROUP_UNDO_TTL_MS)) return null; // kept: a run still going adds to its own
    return { ...record, remainingMs: TAB_GROUP_UNDO_TTL_MS - age };
  } catch {
    return null;
  }
}

export function forgetPrivateTabGroupUndo(windowId, { storage = globalThis.chrome?.storage } = {}) {
  const key = privKeyOf(storage);
  const entry = privateUndos.get(key);
  if (!entry?.record || !validId(windowId)) return false;
  const windows = asArray(entry.record.windows);
  const kept = windows.filter((win) => win.windowId !== windowId);
  if (kept.length === windows.length) return false;
  if (!kept.length) setPrivateUndo(null, storage);
  else entry.record = { ...entry.record, ...totals(kept), windows: kept };
  return true;
}

export async function readTabGroupUndo({ now = Date.now(), storage = globalThis.chrome?.storage, incognito } = {}) {
  if (incognito === true) return readPrivateUndo(now, storage);
  if (incognito === false) return readStoredUndo(now, storage);
  const priv = readPrivateUndo(now, storage);
  const norm = await readStoredUndo(now, storage);
  if (priv && norm) return priv.at >= norm.at ? priv : norm;
  return priv || norm;
}

// The 15 s start when a run ends, however long its last window took. What the offer now holds, or null without one.
export async function restartTabGroupUndo({ run, now = Date.now(), storage = globalThis.chrome?.storage } = {}) {
  const priv = getPrivateUndo(storage);
  if (run && priv && priv.run === run) {
    setPrivateUndo({ ...priv, at: now }, storage);
    return { undoAt: now, groupCount: priv.groupCount, tabCount: priv.tabCount };
  }
  const area = undoStorageOf(storage);
  try {
    const record = (await area.get(TAB_GROUP_UNDO_KEY))?.[TAB_GROUP_UNDO_KEY];
    if (record?.run !== run) return null;
    await area.set({ [TAB_GROUP_UNDO_KEY]: { ...record, at: now } });
    return { undoAt: now, groupCount: record.groupCount, tabCount: record.tabCount };
  } catch {
    return null;
  }
}

export async function clearTabGroupUndo({ storage = globalThis.chrome?.storage, incognito } = {}) {
  if (incognito !== false) setPrivateUndo(null, storage);
  if (incognito === true) return;
  const area = undoStorageOf(storage);
  if (!area?.remove) return;
  try {
    await area.remove(TAB_GROUP_UNDO_KEY);
  } catch {}
}

async function queryWindowTabs(chromeApi, windowId) {
  if (typeof chromeApi?.tabs?.query !== 'function') return null;
  try {
    const list = await chromeApi.tabs.query({ windowId });
    return Array.isArray(list) ? list : null;
  } catch {
    return null;
  }
}

async function filterLiveTabIds(chromeApi, tabIds, windowId = null) {
  if (typeof chromeApi?.tabs?.get !== 'function') return [];
  const alive = [];
  for (const id of tabIds) {
    try {
      const tab = await chromeApi.tabs.get(id);
      if (!tab || tab.pinned === true) continue;
      if (validId(windowId) && tab.windowId !== windowId) continue;
      alive.push(id);
    } catch {}
  }
  return alive;
}

// While the user is dragging a tab the browser refuses every edit: asked again a few times, each with the tabs still
// there. Resolves to the ids the edit went through with (none if fewer than `min` are left), null if it never gave in.
async function editTabs(chromeApi, tabIds, windowId, edit, { min = 1, tries = GROUP_TRIES } = {}) {
  let ids = tabIds;
  for (let attempt = 1; ids.length >= min; attempt++) {
    try {
      await edit(ids);
      return ids;
    } catch {
      if (attempt === tries) return null;
      await new Promise((resolve) => setTimeout(resolve, GROUP_RETRY_MS));
      ids = await filterLiveTabIds(chromeApi, ids, windowId);
    }
  }
  return [];
}

// `refused` when the browser never gave in.
async function executeGroupCall(chromeApi, tabIds, { existingGroupId = null, windowId = null, tries } = {}) {
  const isExisting = validId(existingGroupId);
  let gid = -1;
  const done = await editTabs(chromeApi, tabIds, windowId, async (ids) => {
    gid = await chromeApi.tabs.group(isExisting ? { groupId: existingGroupId, tabIds: ids } : { tabIds: ids, createProperties: { windowId } });
  }, { min: isExisting ? 1 : 2, tries });
  if (!done?.length) return { groupId: -1, groupedIds: [], ...(!done && { refused: true }) };
  return { groupId: validId(gid) ? gid : (isExisting ? existingGroupId : -1), groupedIds: done };
}

// What a run left a window as: each tab's group, the order, and each group's name, colour and fold. Undo and a later run
// compare with it to tell what the user has changed since. urlByTabId and incognito are used only while applying and
// never persisted in the undo record.
const undoBeforeOf = (snap) => ({
  windowId: snap.windowId,
  orderedTabIds: snap.orderedTabIds,
  oldGroupByTabId: snap.oldGroupByTabId,
  oldGroups: snap.oldGroups,
});
const undoAfterOf = (state) => (state ? { order: state.order, groupByTabId: state.groupByTabId, groups: state.groups } : null);

async function windowState(chromeApi, windowId) {
  const list = await queryWindowTabs(chromeApi, windowId);
  if (!list) return null;
  const tabs = list.filter((t) => validId(t?.id)).sort((a, b) => tabIndexOf(a) - tabIndexOf(b));
  const groups = {};
  try {
    for (const g of await chromeApi.tabGroups.query({ windowId })) groups[g.id] = { title: g.title || '', color: g.color, collapsed: g.collapsed === true };
  } catch {}
  return {
    order: tabs.map((t) => t.id),
    groupByTabId: Object.fromEntries(tabs.map((t) => [t.id, validId(t.groupId) ? t.groupId : -1])),
    urlByTabId: Object.fromEntries(tabs.map((t) => [t.id, urlKey(t.url)])),
    groups,
    incognito: tabs.some((t) => t.incognito === true),
  };
}

// What of a planned group the user has not touched since the plan's tabs were read: a tab grouped, ungrouped, closed,
// moved to another window or gone to another address since stays where it is, as does one in a group renamed since; a
// renamed group takes nothing.
function untouchedIds(group, read, state) {
  const same = (gid) => gid < 0 || state.groups[gid]?.title === (read.oldGroups[gid]?.title || '');
  if (validId(group.existingGroupId) && !same(group.existingGroupId)) return [];
  return group.tabIds.filter((id) => state.groupByTabId[id] === read.oldGroupByTabId[id] && same(read.oldGroupByTabId[id])
    && state.urlByTabId[id] === read.urlByTabId[id]);
}

// `current` with the ids of `old` put back in their old order among the places they hold now; the others stay.
function oldOrderWithin(current, old) {
  const here = new Set(current);
  const back = old.filter((id) => here.has(id));
  const moving = new Set(back);
  let next = 0;
  return current.map((id) => (moving.has(id) ? back[next++] : id));
}

// The tabs the user has dragged since `left` was the order: all those not in every longest run still in that order (of
// two neighbours swapped, which one was dragged cannot be told, so both).
function draggedSince(left, current) {
  const at = new Map(left.map((id, i) => [id, i]));
  const known = current.filter((id) => at.has(id));
  const places = known.map((id) => at.get(id));
  // For each tab, the longest run in order that ends at it.
  const runs = (list, fits) => list.reduce((out, n, i) => [...out, 1 + out.reduce((best, len, j) => (fits(list[j], n) ? Math.max(best, len) : best), 0)], []);
  const up = runs(places, (before, n) => before < n);
  const down = runs([...places].reverse(), (before, n) => before > n).reverse();
  const longest = Math.max(0, ...up);
  const onLongest = up.map((len, i) => len + down[i] - 1 === longest);
  return new Set(known.filter((id, i) => !onLongest[i] || up.some((len, j) => j !== i && onLongest[j] && len === up[i])));
}

// Is the window, as a new run finds it (`snap`), still as the last one left it? A tab opened or closed since is no change,
// loose or auto-added to a group the run left.
function asLeft(after, snap) {
  if (!after) return false;
  const known = snap.orderedTabIds.filter((id) => id in after.groupByTabId);
  const here = new Set(known);
  const left = (id) => after.groupByTabId[id] ?? (after.groups[snap.oldGroupByTabId[id]] ? snap.oldGroupByTabId[id] : -1);
  return after.order.filter((id) => here.has(id)).join() === known.join()
    && snap.orderedTabIds.every((id) => snap.oldGroupByTabId[id] === left(id))
    && Object.entries(snap.oldGroups).every(([gid, g]) => g.title === after.groups[gid]?.title && g.color === after.groups[gid]?.color); // a fold is no edit
}

// Two runs, one undo: back to before the first, with the tabs opened in between loose and a group folded or opened in
// between left that way.
const sinceFirst = (first, snap) => ({
  ...first,
  oldGroups: Object.fromEntries(Object.entries(first.oldGroups).map(([gid, group]) => {
    const fold = snap.oldGroups[gid]?.collapsed;
    return [gid, fold === undefined || fold === first.after.groups[gid]?.collapsed ? group : { ...group, collapsed: fold }];
  })),
  orderedTabIds: oldOrderWithin(snap.orderedTabIds, first.orderedTabIds),
  oldGroupByTabId: {
    ...Object.fromEntries(Object.entries(snap.oldGroupByTabId).map(([id, gid]) => [id, first.oldGroups[gid] ? gid : -1])),
    ...first.oldGroupByTabId,
  },
});

const totals = (windows) => {
  const sum = (key) => windows.reduce((n, win) => n + (win[key] || 0), 0);
  return { groupCount: sum('groupCount'), tabCount: sum('tabCount') };
};

export async function applyTabGroupPlans(plans, {
  chromeApi = globalThis.chrome,
  storage = globalThis.chrome?.storage,
  snapshotBefore = null, // each window as the plan's tabs were read (buildWindowUndoSnapshot); undo goes back to how
  now = Date.now(), //       it is when applied
  run = null, // one AI run applies window by window: its windows share one undo however long it takes
} = {}) {
  const tries = run ? AI_GROUP_TRIES : GROUP_TRIES;
  const planList = Array.isArray(plans) ? plans : asArray(plans?.plans);
  let appliedGroups = 0;
  let appliedTabs = 0;
  let failed = false;
  const changed = new Map(); // window id -> what changed there
  const privateByWindow = new Map(); // window id -> whether the window has incognito tabs
  const reads = new Map([snapshotBefore].flat().filter(isObject).map((snap) => [snap.windowId, snap]));
  const before = []; // each planned window as it is just before it changes

  for (const plan of planList) {
    if (!isObject(plan) || !validId(plan.windowId) || !Array.isArray(plan.groups) || !plan.groups.length) continue;
    const windowId = plan.windowId;
    const read = reads.get(windowId);
    const state = read && await windowState(chromeApi, windowId);
    const liveTabs = await queryWindowTabs(chromeApi, windowId);
    const isPrivate = read?.incognito === true || state?.incognito === true || Boolean(liveTabs?.some((t) => t?.incognito === true));
    privateByWindow.set(windowId, isPrivate);
    if (read) before.push(state ? { windowId, orderedTabIds: state.order, oldGroupByTabId: state.groupByTabId, oldGroups: state.groups } : undoBeforeOf(read));
    const liveById = liveTabs ? new Map(liveTabs.filter((t) => validId(t?.id)).map((t) => [t.id, t])) : null;

    for (const group of plan.groups) {
      if (!isObject(group) || !Array.isArray(group.tabIds)) continue;
      const isExisting = validId(group.existingGroupId);
      const uniqueIds = [...new Set((state ? untouchedIds(group, read, state) : group.tabIds).filter((id) => validId(id)))];
      const liveIds = liveById
        ? uniqueIds.filter((id) => {
          const live = liveById.get(id);
          return live && live.pinned !== true;
        })
        : uniqueIds;

      const { groupId, groupedIds, refused } = await executeGroupCall(chromeApi, liveIds, {
        existingGroupId: isExisting ? group.existingGroupId : null,
        windowId,
        tries: failed ? 1 : tries, // the wait has been had: the rest get one go each
      });
      failed ||= refused === true;
      if (!validId(groupId) || !groupedIds.length) continue;

      const hasActive = group.hasActiveTab === true
        || groupedIds.some((id) => liveById?.get(id)?.active === true);
      if (isExisting) {
        if (hasActive) {
          try {
            await chromeApi.tabGroups.update(groupId, { collapsed: false });
          } catch {}
        }
      } else {
        try {
          await chromeApi.tabGroups.update(groupId, {
            title: cleanTitle(group.name, MAX_GROUP_TITLE),
            color: normalizeColor(group.color),
            collapsed: hasActive ? false : group.collapsed === true,
          });
        } catch {}
      }

      const changedHere = liveById
        ? groupedIds.filter((id) => {
          const prevGid = validId(liveById.get(id)?.groupId) ? liveById.get(id).groupId : -1;
          return isExisting ? prevGid !== group.existingGroupId : true;
        }).length
        : groupedIds.length;
      if (changedHere > 0) {
        appliedGroups++;
        appliedTabs += changedHere;
        const count = changed.get(windowId) || { groups: 0, tabs: 0 };
        changed.set(windowId, { groups: count.groups + 1, tabs: count.tabs + changedHere });
      }
    }
  }

  const outcome = failed ? { ok: false, code: 'tabs_busy' } : { ok: true };
  if (appliedTabs === 0) return { ...outcome, changed: false, groupCount: 0, tabCount: 0 };

  let offer = null; // what one undo takes back, earlier runs still on offer included; none if it couldn't be saved
  const changedSnaps = before.filter((snap) => changed.has(snap.windowId));
  const privateSnaps = changedSnaps.filter((snap) => privateByWindow.get(snap.windowId));
  const normalSnaps = changedSnaps.filter((snap) => !privateByWindow.get(snap.windowId));

  const mergeSnaps = async (live, snaps, { dropClosed = false } = {}) => {
    const windows = new Map(asArray(live?.windows).map((win) => [win.windowId, win]));
    for (const snap of snaps) {
      const afterState = await windowState(chromeApi, snap.windowId);
      if (dropClosed && !afterState?.order.length) {
        windows.delete(snap.windowId);
        continue;
      }
      // An undo still on offer keeps going back to before its own run, unless the user has changed the window since.
      const kept = windows.get(snap.windowId);
      const first = kept && asLeft(kept.after, snap) ? kept : null;
      const count = changed.get(snap.windowId);
      windows.set(snap.windowId, {
        ...(first ? sinceFirst(first, snap) : snap),
        judged: undefined,
        after: undoAfterOf(afterState),
        groupCount: count.groups + (first?.groupCount || 0),
        tabCount: count.tabs + (first?.tabCount || 0),
      });
    }
    return [...windows.values()];
  };

  const hasPrivateChange = [...changed.keys()].some((winId) => privateByWindow.get(winId));
  const hasNormalChange = [...changed.keys()].some((winId) => !privateByWindow.get(winId));
  let privCounts = null;
  let normCounts = null;
  let savedAny = false;

  if (hasPrivateChange) {
    const existingPriv = getPrivateUndo(storage);
    const live = run && existingPriv?.run === run ? existingPriv : readPrivateUndo(now, storage);
    const list = await mergeSnaps(live, privateSnaps, { dropClosed: true });
    let anyAlive = list.length > 0;
    if (!privateSnaps.length) {
      anyAlive = false;
      for (const winId of changed.keys()) {
        if (!privateByWindow.get(winId)) continue;
        if ((await windowState(chromeApi, winId))?.order.length) {
          anyAlive = true;
          break;
        }
      }
    }
    if (anyAlive) {
      const counts = list.length ? totals(list) : { groupCount: appliedGroups, tabCount: appliedTabs };
      setPrivateUndo({ at: now, run, ...counts, windows: list }, storage);
      if (list.length) privCounts = counts;
      savedAny = true;
    }
  }

  if (hasNormalChange) {
    const area = undoStorageOf(storage);
    if (area?.set) {
      const stored = run ? (await area.get(TAB_GROUP_UNDO_KEY).catch(() => ({})))?.[TAB_GROUP_UNDO_KEY] : null;
      const live = run && stored?.run === run ? stored : await readStoredUndo(now, storage);
      const list = await mergeSnaps(live, normalSnaps);
      const counts = list.length ? totals(list) : { groupCount: appliedGroups, tabCount: appliedTabs };
      try {
        await area.set({ [TAB_GROUP_UNDO_KEY]: { at: now, run, ...counts, windows: list } });
        if (list.length) normCounts = counts;
        savedAny = true;
      } catch {}
    }
  }
  if (savedAny) {
    offer = (privCounts || normCounts)
      ? { groupCount: (privCounts?.groupCount || 0) + (normCounts?.groupCount || 0), tabCount: (privCounts?.tabCount || 0) + (normCounts?.tabCount || 0), undoAt: now }
      : { groupCount: appliedGroups, tabCount: appliedTabs, undoAt: now };
  }
  return { ...outcome, ...(failed && { partialApplied: true }), changed: true, groupCount: appliedGroups, tabCount: appliedTabs, ...offer };
}

export async function undoTabGroups({
  chromeApi = globalThis.chrome,
  storage = globalThis.chrome?.storage,
  now = Date.now(),
  incognito,
} = {}) {
  let source = '';
  let record = null;
  if (incognito === true) {
    record = readPrivateUndo(now, storage);
    source = 'private';
  } else if (incognito === false) {
    record = await readStoredUndo(now, storage);
    source = 'storage';
  } else {
    const priv = readPrivateUndo(now, storage);
    const norm = await readStoredUndo(now, storage);
    if (priv && (!norm || priv.at >= norm.at)) {
      record = priv;
      source = 'private';
    } else if (norm) {
      record = norm;
      source = 'storage';
    }
  }
  if (!record) return { ok: false, restored: false };

  const left = []; // windows the browser would not let it finish: kept, to be undone again
  for (const winSnap of asArray(record.windows)) {
    if (!isObject(winSnap) || !validId(winSnap.windowId)) continue;
    const rest = await undoWindow(chromeApi, winSnap);
    if (rest) left.push(rest);
  }
  if (!left.length) {
    await clearTabGroupUndo({ storage, incognito: source === 'private' });
    return { ok: true, restored: true, groupCount: record.groupCount, tabCount: record.tabCount };
  }
  const updated = { ...record, ...totals(left), at: now, windows: left };
  if (source === 'private') {
    setPrivateUndo(updated, storage);
  } else {
    try {
      await undoStorageOf(storage).set({ [TAB_GROUP_UNDO_KEY]: updated });
    } catch {}
  }
  return { ok: false, restored: false };
}

// Puts one window back. Null once done; if the browser refuses, what to keep of it for the next try.
async function undoWindow(chromeApi, winSnap) {
  const windowId = winSnap.windowId;
  const queried = await queryWindowTabs(chromeApi, windowId);
  if (!queried) return null;
  const pinnedCount = queried.filter((t) => t?.pinned === true).length;
  const nonPinned = queried
    .filter((t) => validId(t?.id) && t.pinned !== true)
    .map((t, i) => ({ tab: t, order: tabIndexOf(t, i) }))
    .sort((a, b) => a.order - b.order)
    .map((x) => x.tab);
  const liveById = new Map(nonPinned.map((t) => [t.id, t]));
  const oldGroupByTabId = isObject(winSnap.oldGroupByTabId) ? winSnap.oldGroupByTabId : {};
  const currentOrder = nonPinned.map((t) => t.id);
  const gidOf = (tab) => (validId(tab?.groupId) ? tab.groupId : -1);
  // Only what grouping changed is taken back. A tab the user has since moved into or out of a group stays, with the
  // whole group it is in now; so does a group grouping made that they have renamed or recoloured. A tab opened since is
  // no change of theirs: in a group grouping made, it leaves with that group.
  const after = winSnap.after;
  const groupsNow = (await windowState(chromeApi, windowId))?.groups || {};
  const opened = (tab) => Boolean(after) && !(tab.id in after.groupByTabId);
  const moved = new Set(nonPinned.filter((t) => after && !opened(t) && gidOf(t) !== after.groupByTabId[t.id]).map((t) => t.id));
  const theirs = new Set(nonPinned.filter((t) => moved.has(t.id)).map(gidOf).filter(validId));
  for (const [gid, made] of Object.entries(after?.groups || {})) {
    const now = groupsNow[gid];
    if (!winSnap.oldGroups?.[gid] && now && (now.title !== made.title || now.color !== made.color)) theirs.add(Number(gid));
  }
  const made = (gid) => Boolean(after?.groups[gid]) && !winSnap.oldGroups?.[gid];
  // Once an undo has been refused halfway, what is the user's stays as it was judged before anything was put back.
  const ours = new Set(winSnap.judged?.ours ?? nonPinned.filter((t) => !moved.has(t.id) && !theirs.has(gidOf(t))
    && (Object.hasOwn(oldGroupByTabId, t.id) || (opened(t) && made(gidOf(t))))).map((t) => t.id));
  // A tab the user has dragged since leaves its group like the rest, but stays where they put it.
  const dragged = draggedSince(asArray(after?.order).filter((id) => ours.has(id)), currentOrder.filter((id) => ours.has(id)));
  const movable = new Set(winSnap.judged?.movable ?? [...ours].filter((id) => !dragged.has(id)));
  // Half put back is how the window was left, so a later run still goes back to before the first.
  const refused = async () => ({ ...winSnap, after: undoAfterOf(await windowState(chromeApi, windowId)) || after, judged: { ours: [...ours], movable: [...movable] } });
  const targetOrder = oldOrderWithin(currentOrder, asArray(winSnap.orderedTabIds).filter((id) => movable.has(id)));

  const membersByOldGid = new Map();
  for (const tabId of targetOrder) {
    const oldGid = ours.has(tabId) && Number.isInteger(oldGroupByTabId[tabId]) ? oldGroupByTabId[tabId] : -1;
    if (oldGid < 0) continue;
    if (!membersByOldGid.has(oldGid)) membersByOldGid.set(oldGid, []);
    membersByOldGid.get(oldGid).push(tabId);
  }

  const membersByCurGid = new Map();
  for (const tab of nonPinned) {
    const gid = validId(tab.groupId) ? tab.groupId : -1;
    if (gid < 0 || opened(tab)) continue; // a tab opened into an old group doesn't make it a changed one
    if (!membersByCurGid.has(gid)) membersByCurGid.set(gid, new Set());
    membersByCurGid.get(gid).add(tab.id);
  }

  // Keep an existing group untouched only when its members and exact target positions are both unchanged, and the tabs
  // left of it are the same ones (in any order): otherwise step 2 carries a tab across it, shifting it or splitting it.
  const unchangedOldGids = new Set();
  const targetPosById = new Map(targetOrder.map((id, idx) => [id, idx]));
  const curPosById = new Map(currentOrder.map((id, idx) => [id, idx]));
  for (const [oldGid, memberIds] of membersByOldGid) {
    const curGids = new Set(memberIds.map((id) => (validId(liveById.get(id)?.groupId) ? liveById.get(id).groupId : -1)));
    const onlyGid = curGids.size === 1 ? [...curGids][0] : -1;
    const isolated = onlyGid === oldGid && membersByCurGid.get(onlyGid)?.size === memberIds.length;
    const samePositions = memberIds.every((id) => curPosById.get(id) === targetPosById.get(id));
    const firstPos = Math.min(...memberIds.map((id) => targetPosById.get(id)));
    const leftNow = new Set(currentOrder.slice(0, firstPos));
    const sameLeftSide = targetOrder.slice(0, firstPos).every((id) => leftNow.has(id));
    if (isolated && samePositions && sameLeftSide) unchangedOldGids.add(oldGid);
  }

  // 1) Ungroup every non-pinned tab that was ungrouped or belongs to a group whose membership/order changed.
  // Moving ungrouped tabs first avoids Chromium force-ungrouping a single tab moved away from its group mates.
  const idsToUngroup = [];
  for (const tab of nonPinned) {
    const curGid = validId(tab.groupId) ? tab.groupId : -1;
    if (curGid < 0 || !ours.has(tab.id)) continue;
    const oldGid = Number.isInteger(oldGroupByTabId[tab.id]) ? oldGroupByTabId[tab.id] : -1;
    if (oldGid < 0 || !unchangedOldGids.has(oldGid)) idsToUngroup.push(tab.id);
  }
  if (typeof chromeApi?.tabs?.ungroup === 'function' && !(await editTabs(chromeApi, idsToUngroup, windowId, (ids) => chromeApi.tabs.ungroup(ids)))) return refused();

  // 2) Restore the left-to-right order BEFORE re-creating groups. Only our own tabs move, each to just after the one
  // before it, so nothing lands inside a group of the user's.
  if (typeof chromeApi?.tabs?.move === 'function') {
    for (let i = 0; i < targetOrder.length; i++) {
      const tabId = targetOrder[i];
      if (!movable.has(tabId)) continue;
      const from = currentOrder.indexOf(tabId);
      const prev = i ? currentOrder.indexOf(targetOrder[i - 1]) : -1;
      const to = from < prev ? prev : prev + 1;
      if (from === to) continue;
      const done = await editTabs(chromeApi, [tabId], windowId, () => chromeApi.tabs.move(tabId, { index: pinnedCount + to }));
      if (!done) return refused();
      if (!done.length) continue;
      currentOrder.splice(from, 1);
      currentOrder.splice(to, 0, tabId);
    }
  }

  // 3) Rebuild each original group that was touched (its members are now contiguous), and give each its title, color and
  // collapsed state back, one by one unless the user has changed it since.
  const held = new Set(nonPinned.filter((t) => !idsToUngroup.includes(t.id)).map(gidOf)); // groups still there: rejoined
  for (const [oldGid, memberIds] of membersByOldGid) {
    let targetGid = unchangedOldGids.has(oldGid) ? oldGid : -1;
    if (targetGid < 0) {
      const done = await editTabs(chromeApi, memberIds, windowId, async (ids) => {
        targetGid = await chromeApi.tabs.group(held.has(oldGid) ? { groupId: oldGid, tabIds: ids } : { tabIds: ids, createProperties: { windowId } });
      });
      if (!done) return refused();
    }
    if (!validId(targetGid)) continue;
    const meta = winSnap.oldGroups?.[oldGid] || {};
    const [now, left] = [groupsNow[oldGid], after?.groups[oldGid]];
    const back = (key) => (now && left && now[key] !== left[key] ? now[key] : meta[key]);
    const hasActive = memberIds.some((id) => liveById.get(id)?.active === true);
    try {
      await chromeApi.tabGroups.update(targetGid, {
        title: typeof back('title') === 'string' ? back('title') : '',
        color: normalizeColor(back('color')),
        collapsed: hasActive ? false : back('collapsed') === true,
      });
    } catch {}
  }
  return null;
}

export function planAutoGroupForTab(tab, windowTabs, {
  existingGroups = {},
  ownNewTabUrl = '',
  allowFile = false,
  categoryLabel,
  excludedTabIds = new Set(), // loose tabs that must not be pulled into a new group as partners
} = {}) {
  if (!isGroupableTab(tab, { ownNewTabUrl, allowFile })) return null;
  if (validId(tab.groupId)) return null;

  const entry = makeEntry(tab, tabIndexOf(tab, 0), allowFile);
  const catName = categoryNameOf(entry.category, categoryLabel);
  const metaMap = isObject(existingGroups) ? existingGroups : {};
  const scoped = asArray(windowTabs)
    .filter((t) => isObject(t) && t.windowId === tab.windowId && t.id !== tab.id)
    .sort((a, b) => tabIndexOf(a) - tabIndexOf(b));

  // Collect existing native groups in this window and their colors + member signals.
  const usedColors = new Set();
  const groupInfo = new Map();
  for (const other of scoped) {
    if (!validId(other.groupId)) continue;
    const gid = other.groupId;
    if (!groupInfo.has(gid)) {
      const meta = metaMap[gid];
      const title = cleanTitle(meta?.title);
      if (meta?.color) usedColors.add(normalizeColor(meta.color));
      groupInfo.set(gid, { id: gid, title, key: titleKey(title), members: [], existingTabIds: [] });
    }
    groupInfo.get(gid).existingTabIds.push(other.id);
    if (isGroupableTab(other, { ownNewTabUrl, allowFile })) {
      groupInfo.get(gid).members.push(makeEntry(other, tabIndexOf(other, 0), allowFile));
    }
  }

  // 1) Try joining an existing native group.
  const hit = pickExistingGroup(entry, [...groupInfo.values()], categoryLabel);
  if (hit) return { action: 'join', groupId: hit.id, tabIds: [tab.id] };

  // 2) Otherwise check ungrouped partner tabs in the same window to form a new >= 2 group.
  const ungrouped = scoped
    .filter((other) => !validId(other.groupId) && !excludedTabIds.has(other.id) && isGroupableTab(other, { ownNewTabUrl, allowFile }))
    .map((other, i) => makeEntry(other, tabIndexOf(other, i), allowFile));

  const tryCreate = (partners, name) => {
    if (!partners.length || !name) return null;
    return {
      action: 'create',
      windowId: tab.windowId,
      tabIds: [...partners, entry].sort((a, b) => a.order - b.order).map((m) => m.id), // Firefox places them as listed
      name,
      color: pickGroupColor(name, usedColors),
      collapsed: false,
    };
  };

  if (entry.project) {
    const partners = ungrouped.filter((m) => m.project?.key === entry.project.key);
    if (partners.length) return tryCreate(partners, entry.project.name);
  }
  if (entry.host) {
    const partners = ungrouped.filter((m) => m.host === entry.host);
    if (partners.length) {
      return tryCreate(partners, meaningfulSharedTitle([...partners, entry]) || hostFallbackName(entry.host, entry.url));
    }
  }
  if (entry.root) {
    const partners = ungrouped.filter((m) => m.root === entry.root);
    if (partners.length) return tryCreate(partners, cleanTitle(entry.root, MAX_AUTO_TITLE));
  }
  if (entry.category && catName) {
    const partners = ungrouped.filter((m) => m.category === entry.category);
    if (partners.length) return tryCreate(partners, catName);
  }

  return null;
}
