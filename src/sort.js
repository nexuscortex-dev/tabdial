// Sort: which of the user's other groups each dial of a group fits, asked of nexuscortex.dev
// (tabdial/web/api/sort.js), which asks Jev. With only one group of their own, the suggestions are new groups named
// for eight broad kinds of sites instead. Only hostnames, titles and group or category names leave the browser, and
// only when the user clicks Continue or Free preview; why at all: docs/adr/0001-sort-sends-sites-to-jev.md. Team
// groups are never sorted or sorted into, so their addresses never leave the browser this way
// (docs/adr/0002-team-groups-stored-encrypted.md).
import { dialsOf, hostOf, ownGroups } from './merge.js';
import { askSort } from './pay.js';
import { t } from './i18n.js';

const EXAMPLES = 5; // hostnames per other group, to tell Jev what a group like "Home" holds
const PREVIEW_DIALS = 30;
const PREVIEW_GROUPS = 20; // the site answers a preview with more groups to sort into with an error (tabdial/web/api/sort.js)
const PRESET_KEYS = ['catWork', 'catDev', 'catVideo', 'catSocial', 'catNews', 'catShopping', 'catFinance', 'catReading'];
export const presetCategories = () => PRESET_KEYS.map((key) => t(key));

// The dials Sort looks at unless folders are included: not the ones in folders, which stay where the user put them
// and never leave the browser.
export const loose = (group) => group.dials.filter((d) => !d.dials);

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

// Returns [{ dial, to, fromFolder }] for the dials of groupId that fit another group (or a suggested category)
// better; fromFolder is the folder path the dial comes from, '' for a loose one. Changes nothing. With `preview`,
// only the first 30 dials and the first 20 target groups go, as the site's free preview allows. `includeFolders`
// looks inside folders too, and `allowNew` adds fitting new category suggestions after the existing groups.
export async function suggestMoves(state, groupId, { preview = false, categories = [], includeFolders = false, allowNew = false } = {}) {
  const own = ownGroups(state.groups);
  const group = own.find((g) => g.id === groupId);
  const others = own.filter((g) => g.id !== groupId).slice(0, preview ? PREVIEW_GROUPS : undefined);
  const dials = sortableDials(group, includeFolders).slice(0, preview ? PREVIEW_DIALS : undefined);
  const names = categories.length ? categories : presetCategories();
  const making = !others.length;
  let targets;
  if (making) {
    targets = names.map((name) => ({ id: null, name, create: true }));
  } else {
    targets = [...others];
    if (allowNew) {
      const existing = new Set(own.map((g) => g.name.toLowerCase()));
      const fresh = [];
      for (const name of names) {
        if (existing.has(String(name).toLowerCase())) continue;
        fresh.push({ id: null, name, create: true });
      }
      const room = preview ? Math.max(0, PREVIEW_GROUPS - targets.length) : fresh.length;
      targets.push(...fresh.slice(0, room));
    }
  }
  const request = {
    groups: targets.map((g) => ({
      name: g.name,
      examples: g.create ? [] : loose(g).slice(0, EXAMPLES).map((d) => hostOf(d.url)),
      ...(g.create === true && { create: true }),
    })),
    dials: dials.map((d) => ({ host: hostOf(d.url), title: d.title })),
    ...(preview && { preview: true }),
  };
  const { moves } = await askSort(request);
  const folders = folderPaths(group);
  return moves.map((m) => {
    const dial = dials[m.dial];
    return { dial, to: targets[m.group], fromFolder: dial ? (folders.get(dial) ?? '') : '' };
  }).filter((m) => m.dial && m.to);
}
