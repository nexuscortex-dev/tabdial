// The bundled site pack: high-resolution icons and names for common websites, read without any network access.
// Domain resolution itself stays in brandicons.js so subdomains such as en.wikipedia.org and workspace subdomains
// such as acme.slack.com hit the same entry here as they do in the brand-color fallback.

import { brandKey } from './brandicons.js';
import sites from './sites/data.js';

const CATEGORIES = ['work', 'dev', 'video', 'social', 'news', 'shopping', 'finance', 'reading'];
const byKey = new Map(sites.map((site) => [site.key, site]));

export function normalizePackLocale(lang) {
  const locale = String(lang || '').trim().replaceAll('-', '_').toLowerCase();
  if (!locale) return '';
  const parts = locale.split('_');
  const [base, first = ''] = parts;
  if (base === 'zh') {
    if (first === 'hans' || (parts.length === 2 && ['cn', 'sg'].includes(first))) return 'zh_CN';
    if (first === 'hant' || (parts.length === 2 && ['tw', 'hk', 'mo'].includes(first))) return 'zh_TW';
    return 'zh';
  }
  if (base === 'pt') {
    if (parts.length === 2 && first === 'br') return 'pt_BR';
    if (parts.length === 2 && first === 'pt') return 'pt_PT';
    return 'pt';
  }
  if (['nb', 'nn', 'no'].includes(base)) return 'no';
  return base;
}

const nameOf = (site, lang) => site.names?.[lang] || site.name;
const iconOf = (site) => `sites/icons/${site.key}.webp`;

const STARTER_SITES = {
  global: ['google', 'youtube', 'github', 'reddit', 'wikipedia', 'gmail', 'amazon', 'chatgpt'],
  zh_CN: ['baidu', 'bilibili', 'zhihu', 'deepseek', 'github', 'taobao', 'douban', 'wechat'],
  zh_TW: ['google', 'youtube', 'dcard', 'shopee', 'github', 'wikipedia', 'gmail', 'chatgpt'],
  ja: ['yahoojp', 'youtube', 'x', 'amazon', 'rakuten', 'nhk', 'line', 'chatgpt'],
  ko: ['naver', 'youtube', 'kakao', 'coupang', 'github', 'google', 'wikipedia', 'chatgpt'],
  de: ['google', 'youtube', 'spiegel', 'amazon', 'github', 'wikipedia', 'gmail', 'chatgpt'],
  fr: ['google', 'youtube', 'lemonde', 'amazon', 'github', 'wikipedia', 'gmail', 'chatgpt'],
  ru: ['yandex', 'vk', 'wildberries', 'kinopoisk', 'mailru', 'telegram', 'avito', 'wikipedia'],
  pt_BR: ['google', 'youtube', 'globo', 'mercadolivre', 'github', 'wikipedia', 'gmail', 'chatgpt'],
};

// The first-run quick picks: eight common sites whose high-resolution icons are already bundled offline.
export function starterSites(lang) {
  const packLang = normalizePackLocale(lang);
  return (STARTER_SITES[packLang] || STARTER_SITES.global).flatMap((key) => {
    const site = byKey.get(key);
    return site ? [{ key: site.key, name: nameOf(site, packLang), url: site.url, icon: iconOf(site) }] : [];
  });
}

/**
 * The packed entry for a URL, or null when the site is not in the pack.
 * @param {string} url
 * @param {string} lang the interface language's _locales name, used only for an exact localized-name match
 * @returns {{key: string, name: string, url: string, category: string, icon: string} | null}
 */
export function packFor(url, lang) {
  const key = brandKey(url);
  const site = key && byKey.get(key);
  if (!site) return null;
  const packLang = normalizePackLocale(lang);
  return { key: site.key, name: nameOf(site, packLang), url: site.url, category: site.category, icon: iconOf(site) };
}

/**
 * The add-dialog catalogue in the pack's fixed category order. A site's own language area sees it before the
 * worldwide sites; sites local to other language areas are omitted. Every category is capped at twelve entries.
 */
export function catalog(lang) {
  const packLang = normalizePackLocale(lang);
  const collator = new Intl.Collator(packLang.replaceAll('_', '-') || undefined, { sensitivity: 'base' });
  const visible = sites.filter((site) => site.locales.length === 0 || site.locales.includes(packLang));
  visible.sort((a, b) => {
    const local = Number(b.locales.includes(packLang)) - Number(a.locales.includes(packLang));
    return local || collator.compare(nameOf(a, packLang), nameOf(b, packLang)) || a.key.localeCompare(b.key);
  });
  return CATEGORIES.map((category) => {
    return {
      category,
      sites: visible.filter((site) => site.category === category).slice(0, 12).map((site) => ({
        key: site.key,
        name: nameOf(site, packLang),
        url: site.url,
        icon: iconOf(site),
      })),
    };
  }).filter((group) => group.sites.length > 0);
}
