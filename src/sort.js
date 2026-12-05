// Sort: which of the user's other groups each dial of a group fits, asked of nexuscortex.dev
// (tabdial/web/api/sort.js), which asks Jev. With only one group of their own, the suggestions are new groups named
// for sixteen broad kinds of sites instead. Only hostnames, titles and group or category names leave the browser, and
// only when the user clicks Continue or Free preview; why at all: docs/adr/0001-sort-sends-sites-to-jev.md. Team
// groups are never sorted or sorted into, so their addresses never leave the browser this way
// (docs/adr/0002-team-groups-stored-encrypted.md).
import { dialsOf, hostOf, ownGroups } from './merge.js';
import { askSort } from './pay.js';
import { t } from './i18n.js';

const EXAMPLES = 5; // hostnames per other group, to tell Jev what a group like "Home" holds
const PREVIEW_DIALS = 30;
const PREVIEW_GROUPS = 20; // the site answers a preview with more groups to sort into with an error (tabdial/web/api/sort.js)
export const MAX_SORT_DIALS = 500;
const PRESET_KEYS = ['catWork', 'catDev', 'catVideo', 'catSocial', 'catNews', 'catShopping', 'catFinance', 'catReading', 'catAI', 'catDesign', 'catMusic', 'catGames', 'catLearning', 'catTools', 'catTravel', 'catLife'];
const PRESET_ALIASES = {
  catWork: ['work'],
  catDev: ['dev', 'development'],
  catVideo: ['video'],
  catSocial: ['social'],
  catNews: ['news'],
  catShopping: ['shopping'],
  catFinance: ['finance'],
  catReading: ['reading'],
  catAI: ['ai'],
  catDesign: ['design'],
  catMusic: ['music'],
  catGames: ['games'],
  catLearning: ['learning'],
  catTools: ['tools'],
  catTravel: ['travel'],
  catLife: ['life', 'lifestyle'],
};
// Representative hostnames per preset category so Jev separates developer consoles, tools, AI and consumer entertainment.
const PRESET_EXAMPLES = {
  catWork: ['slack.com', 'mail.google.com', 'notion.so', 'docs.google.com', 'zoom.us'],
  catDev: ['github.com', 'stackoverflow.com', 'developer.mozilla.org', 'vercel.com', 'console.cloud.google.com'],
  catVideo: ['youtube.com', 'netflix.com', 'bilibili.com', 'vimeo.com', 'twitch.tv'],
  catSocial: ['x.com', 'reddit.com', 'instagram.com', 'linkedin.com', 'discord.com'],
  catNews: ['bbc.com', 'reuters.com', 'nytimes.com', 'theguardian.com', 'news.ycombinator.com'],
  catShopping: ['amazon.com', 'ebay.com', 'taobao.com', 'etsy.com', 'walmart.com'],
  catFinance: ['stripe.com', 'paypal.com', 'chase.com', 'finance.yahoo.com', 'wise.com'],
  catReading: ['wikipedia.org', 'medium.com', 'substack.com', 'goodreads.com', 'arxiv.org'],
  catAI: ['chatgpt.com', 'claude.ai', 'deepseek.com', 'perplexity.ai', 'huggingface.co'],
  catDesign: ['figma.com', 'dribbble.com', 'behance.net', 'canva.com', 'unsplash.com'],
  catMusic: ['spotify.com', 'music.apple.com', 'soundcloud.com', 'bandcamp.com', 'music.youtube.com'],
  catGames: ['store.steampowered.com', 'ign.com', 'roblox.com', 'nintendo.com', 'epicgames.com'],
  catLearning: ['coursera.org', 'khanacademy.org', 'duolingo.com', 'udemy.com', 'edx.org'],
  catTools: ['translate.google.com', 'drive.google.com', 'dropbox.com', 'cloudflare.com', '1password.com'],
  catTravel: ['maps.google.com', 'booking.com', 'airbnb.com', 'tripadvisor.com', 'expedia.com'],
  catLife: ['allrecipes.com', 'weather.com', 'ikea.com', 'pinterest.com', 'strava.com'],
};
// Public developer consoles hosted under consumer-facing hostnames whose page titles often omit the product name.
// Matches fixed public path prefixes only; no user ids, app ids or query parameters ever leave the browser.
const PUBLIC_SUBAPPS = [
  ['play.google.com', /^\/console(?:\/|$)/i, 'Google Play Console'],
  ['chrome.google.com', /^\/(?:u\/\d+\/)?webstore\/devconsole(?:\/|$)/i, 'Chrome Web Store Developer Dashboard'],
  ['addons.mozilla.org', /^\/(?:[^/]+\/)?developers(?:\/|$)/i, 'Firefox Add-on Developer Hub'],
];
export const presetCategories = () => PRESET_KEYS.map((key) => t(key));

// The representative hostnames of the preset category a group name means, in the interface language or under its
// English alias. Custom group names return null: their own sites stay the examples.
export function canonicalExamplesFor(name) {
  const wanted = String(name || '').trim().toLowerCase();
  if (!wanted) return null;
  for (const key of PRESET_KEYS) {
    if (t(key).trim().toLowerCase() === wanted || PRESET_ALIASES[key].includes(wanted)) return PRESET_EXAMPLES[key];
  }
  return null;
}

// One dial of each group, then a second of each, and so on: a preview shows every group, not only the first ones.
export function roundRobinSample(lists, limit) {
  const out = [];
  for (let index = 0; out.length < limit; index++) {
    let any = false;
    for (const list of lists) {
      if (index >= list.length) continue;
      any = true;
      out.push(list[index]);
      if (out.length >= limit) break;
    }
    if (!any) break;
  }
  return out;
}

function sortDialPayload(dial) {
  const host = hostOf(dial.url);
  let title = dial.title || '';
  try {
    const { pathname } = new URL(dial.url);
    const hit = PUBLIC_SUBAPPS.find(([h, pattern]) => host === h && pattern.test(pathname));
    if (hit && !title.toLowerCase().includes(hit[2].toLowerCase())) {
      title = title ? `${hit[2]} — ${title}` : hit[2];
    }
  } catch { /* non-URL stays as hostname + title */ }
  return { host, title };
}

// The dials Sort looks at unless folders are included: not the ones in folders, which stay where the user put them
// and never leave the browser.
export const loose = (group) => group.dials.filter((d) => !d.dials);

// The folders shown at a group's top level. Folder sorting can put loose dials into these or make new ones beside them.
export const topFolders = (group) => group.dials.filter((d) => d.dials);

// Every dial Sort can look at: only the loose ones by default, the ones in folders too when asked.
export const sortableDials = (group, includeFolders = false) => (includeFolders ? dialsOf(group) : loose(group));

// The path of folders a dial sits in, '' for a loose dial and null when the group does not hold it. Nested folders
// read "A / B". The group's own name is no part of it: every dial here is in that group.
export function folderOf(group, dialId) {
  const walk = (items, path) => {
    for (const item of items || []) {
      if (!item.dials) {
        if (item.id === dialId) return path.join(' / ');
        continue;
      }
      const found = walk(item.dials, [...path, item.name]);
      if (found !== null) return found;
    }
    return null;
  };
  return walk(group?.dials, []);
}

// The same paths for every dial of a group in one walk, keyed by the dial object itself.
const folderPaths = (group) => {
  const paths = new Map();
  const walk = (items, path) => {
    for (const item of items || []) {
      if (item.dials) walk(item.dials, [...path, item.name]);
      else paths.set(item, path.join(' / '));
    }
  };
  walk(group?.dials, []);
  return paths;
};

const entriesOfGroup = (group, includeFolders) => {
  const folders = folderPaths(group);
  return sortableDials(group, includeFolders).map((dial) => ({ dial, fromGroup: group, fromFolder: folders.get(dial) ?? '' }));
};

// Every dial all-groups Sort may look at, in group order. Team groups are strictly excluded through ownGroups().
export const allSortableDials = (state, includeFolders = false) => ownGroups(state.groups).flatMap((group) => entriesOfGroup(group, includeFolders));

// Returns [{ dial, to, fromFolder }] for the dials of groupId that fit another group (or a suggested category)
// better; fromFolder is the folder path the dial comes from, '' for a loose one. Changes nothing. With `preview`,
// only the first 30 dials and the first 20 targets go, as the site's free preview allows. `includeFolders` looks
// inside folders too when sorting into groups, and `allowNew` adds fitting new category suggestions after the existing
// targets. With `target: 'folders'`, only the loose dials of the group are organized into its top-level folders.
export async function suggestMoves(state, groupId, { preview = false, categories = [], includeFolders = false, allowNew = false, target = 'groups', scope = 'current', regroupMode = 'existing' } = {}) {
  const own = ownGroups(state.groups);
  const group = own.find((g) => g.id === groupId);
  const presets = categories.length
    ? categories.map((name) => ({ name, examples: [] }))
    : PRESET_KEYS.map((key) => ({ name: t(key), examples: PRESET_EXAMPLES[key] || [] }));

  if (scope === 'all') {
    const perGroup = own.map((g) => entriesOfGroup(g, includeFolders));
    const entries = preview ? roundRobinSample(perGroup, PREVIEW_DIALS) : perGroup.flat().slice(0, MAX_SORT_DIALS);
    if (!entries.length) return [];

    let targets;
    if (regroupMode === 'fresh') {
      targets = presets.slice(0, preview ? PREVIEW_GROUPS : undefined).map((preset) => {
        const wanted = String(preset.name).trim().toLowerCase();
        const existing = own.find((g) => g.name.trim().toLowerCase() === wanted);
        return existing
          ? { ...existing, create: false, examples: preset.examples }
          : { id: null, name: preset.name, create: true, examples: preset.examples };
      });
    } else {
      const defaultName = t('defaultGroup').trim().toLowerCase();
      const named = own.some((g) => g.name.trim().toLowerCase() !== defaultName);
      targets = named ? own.filter((g) => g.name.trim().toLowerCase() !== defaultName) : [...own];
      if (allowNew) {
        const existing = new Set(own.map((g) => g.name.toLowerCase()));
        for (const { name, examples } of presets) {
          if (existing.has(String(name).toLowerCase())) continue;
          targets.push({ id: null, name, create: true, examples });
        }
      }
      targets = targets.slice(0, preview ? PREVIEW_GROUPS : undefined);
    }
    if (!targets.length) return [];

    const request = {
      groups: targets.map((g) => ({
        name: g.name,
        examples: g.examples ?? canonicalExamplesFor(g.name) ?? loose(g).slice(0, EXAMPLES).map((d) => hostOf(d.url)),
        ...(g.create === true && { create: true }),
      })),
      dials: entries.map((entry) => sortDialPayload(entry.dial)),
      ...(preview && { preview: true }),
    };
    const { moves } = await askSort(request);
    return moves.map((m) => {
      const entry = entries[m.dial];
      const to = targets[m.group];
      return {
        dial: entry?.dial,
        to: to?.create ? { id: null, name: to.name, create: true } : to,
        fromGroup: entry?.fromGroup,
        fromFolder: entry?.fromFolder ?? '',
      };
    }).filter((m) => m.dial && m.to && (m.to.create || m.to.id !== m.fromGroup.id));
  }

  if (target === 'folders') {
    const dials = loose(group).slice(0, preview ? PREVIEW_DIALS : undefined);
    const existingFolders = topFolders(group).slice(0, preview ? PREVIEW_GROUPS : undefined);
    let targets;
    if (!existingFolders.length) {
      targets = presets.map(({ name, examples }) => ({ id: null, name, create: true, kind: 'folder', examples })).slice(0, preview ? PREVIEW_GROUPS : undefined);
    } else {
      targets = existingFolders.map((folder) => ({ ...folder, kind: 'folder' }));
      if (allowNew) {
        const existing = new Set(existingFolders.map((folder) => folder.name.toLowerCase()));
        const fresh = [];
        for (const { name, examples } of presets) {
          if (existing.has(String(name).toLowerCase())) continue;
          fresh.push({ id: null, name, create: true, kind: 'folder', examples });
        }
        const room = preview ? Math.max(0, PREVIEW_GROUPS - targets.length) : fresh.length;
        targets.push(...fresh.slice(0, room));
      }
    }
    const request = {
      target: 'folders',
      groups: targets.map((folder) => ({
        name: folder.name,
        examples: folder.create ? (folder.examples || []) : loose(folder).slice(0, EXAMPLES).map((d) => hostOf(d.url)),
        ...(folder.create === true && { create: true }),
      })),
      dials: dials.map(sortDialPayload),
      ...(preview && { preview: true }),
    };
    const { moves } = await askSort(request);
    return moves.map((m) => {
      const to = targets[m.group];
      return { dial: dials[m.dial], to: to?.create ? { id: null, name: to.name, create: true, kind: 'folder' } : to, fromFolder: '' };
    }).filter((m) => m.dial && m.to);
  }

  const others = own.filter((g) => g.id !== groupId).slice(0, preview ? PREVIEW_GROUPS : undefined);
  const dials = sortableDials(group, includeFolders).slice(0, preview ? PREVIEW_DIALS : undefined);
  const making = !others.length;
  let targets;
  if (making) {
    targets = presets.map(({ name, examples }) => ({ id: null, name, create: true, examples }));
  } else {
    targets = [...others];
    if (allowNew) {
      const existing = new Set(own.map((g) => g.name.toLowerCase()));
      const fresh = [];
      for (const { name, examples } of presets) {
        if (existing.has(String(name).toLowerCase())) continue;
        fresh.push({ id: null, name, create: true, examples });
      }
      const room = preview ? Math.max(0, PREVIEW_GROUPS - targets.length) : fresh.length;
      targets.push(...fresh.slice(0, room));
    }
  }
  const defaultName = t('defaultGroup').trim().toLowerCase();
  const currentName = group.name.trim();
  const withCurrent = !making && currentName && currentName.toLowerCase() !== defaultName;
  const request = {
    groups: targets.map((g) => ({
      name: g.name,
      examples: g.create ? (g.examples || []) : loose(g).slice(0, EXAMPLES).map((d) => hostOf(d.url)),
      ...(g.create === true && { create: true }),
    })),
    dials: dials.map(sortDialPayload),
    ...(withCurrent && { current: { name: group.name } }),
    ...(preview && { preview: true }),
  };
  const { moves } = await askSort(request);
  const folders = folderPaths(group);
  return moves.map((m) => {
    const dial = dials[m.dial];
    const to = targets[m.group];
    return { dial, to: to?.create ? { id: null, name: to.name, create: true } : to, fromFolder: dial ? (folders.get(dial) ?? '') : '' };
  }).filter((m) => m.dial && m.to);
}
