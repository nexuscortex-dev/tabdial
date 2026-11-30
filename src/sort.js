// Sort: which of the user's other groups each dial of a group fits, asked of nexuscortex.dev
// (tabdial/web/api/sort.js), which asks Jev. With only one group of their own, the suggestions are new groups named
// for eight broad kinds of sites instead. Only hostnames, titles and group or category names leave the browser, and
// only when the user clicks Continue or Free preview; why at all: docs/adr/0001-sort-sends-sites-to-jev.md. Team
// groups are never sorted or sorted into, so their addresses never leave the browser this way
// (docs/adr/0002-team-groups-stored-encrypted.md).
import { hostOf, ownGroups } from './merge.js';
import { askSort } from './pay.js';
import { t } from './i18n.js';

const EXAMPLES = 5; // hostnames per other group, to tell Jev what a group like "Home" holds
const PREVIEW_DIALS = 30;
const PREVIEW_GROUPS = 20; // the site answers a preview with more groups to sort into with an error (tabdial/web/api/sort.js)
const PRESET_KEYS = ['catWork', 'catDev', 'catVideo', 'catSocial', 'catNews', 'catShopping', 'catFinance', 'catReading'];
export const presetCategories = () => PRESET_KEYS.map((key) => t(key));

// The dials Sort looks at: not the ones in folders, which stay where the user put them and never leave the browser.
export const loose = (group) => group.dials.filter((d) => !d.dials);

// Returns [{ dial, to }] for the loose dials of groupId that fit another group (or, with only one group, a suggested
// category) better. Changes nothing. With `preview`, only the first 30 loose dials and the first 20 other groups go, as
// the site's free preview allows.
export async function suggestMoves(state, groupId, { preview = false, categories = [] } = {}) {
  const others = ownGroups(state.groups).filter((g) => g.id !== groupId).slice(0, preview ? PREVIEW_GROUPS : undefined);
  const dials = loose(ownGroups(state.groups).find((g) => g.id === groupId)).slice(0, preview ? PREVIEW_DIALS : undefined);
  const making = !others.length;
  const targets = making ? (categories.length ? categories : presetCategories()).map((name) => ({ id: null, name, create: true })) : others;
  const request = {
    groups: targets.map((g) => ({ name: g.name, examples: making ? [] : loose(g).slice(0, EXAMPLES).map((d) => hostOf(d.url)) })),
    dials: dials.map((d) => ({ host: hostOf(d.url), title: d.title })),
    ...(preview && { preview: true }),
  };
  const { moves } = await askSort(request);
  return moves.map((m) => ({ dial: dials[m.dial], to: targets[m.group] })).filter((m) => m.dial && m.to);
}
