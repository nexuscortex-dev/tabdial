// Slim repository facade and pure dial/title utilities (Layer 2).
// ZERO imports from ./sync/* or legacy sync.js. All persistence lives in IDB via ./repo.js.
import { ensureDailyBackup as repoEnsureDailyBackup, getState, initRepo, listBackups as repoListBackups, restoreBackup as repoRestoreBackup, whenFlushed } from './repo.js';
import { BEFORE_RESTORE_KEY, FULL_BACKUP_COPIES, MAX_BACKUP_COPIES } from './db/migrate.js';
import { addMissing, normalizeUrl, ownGroups, urlKey } from './merge.js';
import { presetById } from './look.js';
import { t } from './i18n.js';

export { normalizeUrl };
export const COPIES = MAX_BACKUP_COPIES;
export const FULL_COPIES = FULL_BACKUP_COPIES;
export const BEFORE_RESTORE = BEFORE_RESTORE_KEY;

export const uid = () => Math.random().toString(36).slice(2, 10);

export const readOnly = (state, group) => Boolean(group?.team) && (!state?.teams?.[group.team]?.admin || Boolean(state.teams[group.team].frozen));
const isReadOnlyGroup = readOnly;

export function emptyState() {
  return {
    groups: [{ id: uid(), name: t('defaultGroup'), dials: [] }],
    activeGroup: null,
    teams: {},
    settings: { ...(presetById('frosted')?.settings || {}) },
    notes: [],
    todos: [],
  };
}

// Slim async delegates onto ./repo.js (returns deep-frozen state; never writes chrome.storage.local['tabdial']).
export async function load(opts) {
  await initRepo(opts && typeof opts === 'object' ? opts : undefined);
  return getState();
}

export async function reload(opts) {
  return load(opts);
}

export const whenSaved = () => whenFlushed();

export async function listBackups() {
  return repoListBackups();
}

export async function restoreBackup(first, second) {
  if (first && typeof first === 'object' && typeof second === 'string') {
    return repoRestoreBackup(second);
  }
  return repoRestoreBackup(first, second);
}

export async function ensureDailyBackup(now) {
  return repoEnsureDailyBackup(now);
}

// ---------- dials & titles ----------
const COUNT = /^[([]\d+\+?[)\]]\s*/;
const LOADING = /^(loading|加载中|載入中|読み込み中|wird geladen|chargement|cargando|carregando|caricamento)\W*$/i;
export function tidyTitle(title) {
  const s = String(title || '').trim().replace(COUNT, '');
  return LOADING.test(s) ? '' : s;
}

export function shortTitle(title) {
  const s = tidyTitle(title);
  if (s.length <= 24) return s;
  return s.split(/\s[-–—|·]\s/)[0].trim() || s;
}

export const targetGroup = (state, groupId) => state.groups.find((g) => g.id === groupId && !isReadOnlyGroup(state, g)) || ownGroups(state.groups)[0];

// Pure in-memory helpers for mutable drafts/import tests. Callers on frozen repo state use repo.addDial().
export function addDial(state, groupId, { url, title = '', image = '' }) {
  const group = targetGroup(state, groupId);
  const dial = { id: uid(), url: normalizeUrl(url), title, image };
  group.dials.push(dial);
  return dial;
}

export function addSites(state, groupId, sites) {
  const group = targetGroup(state, groupId);
  return addMissing(group, sites.map((s) => ({ id: uid(), url: normalizeUrl(s.url), title: shortTitle(s.title), image: '' })));
}

export async function readMostVisited() {
  if (!(await chrome.permissions.request({ permissions: ['topSites'] }))) return null;
  try {
    const sites = await chrome.topSites.get();
    const seen = new Set();
    const out = [];
    for (const site of sites) {
      const url = normalizeUrl(site.url);
      if (!url || seen.has(urlKey(url))) continue;
      seen.add(urlKey(url));
      out.push({ url, title: shortTitle(site.title) });
    }
    return out;
  } finally {
    await chrome.permissions.remove({ permissions: ['topSites'] });
  }
}
