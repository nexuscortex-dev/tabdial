// Once a day, everything (dials, thumbnails, settings) goes to backup files on the user's own WebDAV server
// (Jianguoyun, Nextcloud, a NAS…), so a new computer or a reinstall gets it all back in one click. The server
// address's origin is an optional permission asked for from the connect click; the credentials stay in this browser's
// local storage and never go into the list, the browser's sync or an export. In sync mode the same server instead
// holds one JSON document that the user's computers merge both ways, with the last meeting kept in `webdavSeen`.
import { exportState, historyOn } from './import.js';
import { mergeGroupLists, ownGroups, withTeamGroups } from './merge.js';
import { mergeNotes } from './notes.js';
import { lookOf, NEW_LOOK } from './sync.js';
import * as todos from './todos.js';
import { t } from './i18n.js';
import { loadStacks, MAX_STACKS, sanitizeStack, sanitizeStacks, saveStacks } from './stacks.js';
import { mergeStacks, sameStackList } from './stacks-sync.js';

const FILE_NAME = 'Tabdial backup.json';
const SYNC_FILE_NAME = 'Tabdial-sync.json';
const JSON_TYPE = { 'Content-Type': 'application/json; charset=UTF-8' };
const DAY = 864e5;
const SYNC_INTERVAL = 60e3;
const SYNC_APP = 'tabdial-webdav-sync';
const COPY_NAME = /^Tabdial-\d{4}-\d{2}-\d{2}\.json$/;
const backupRevision = (tabdial, stacksRecord) => (stacksRecord.stacks.length ? `${tabdial.rev}:${stacksRecord.rev}` : tabdial.rev);

/** The number of dated WebDAV backup copies kept, newest first. */
export const MAX_WEBDAV_COPIES = 7;

// A directory address gets the standard file name in it; an address ending in .json is the file itself. Query,
// hash and credentials in the address are rejected or left out: credentials belong in the two fields, where the
// password manager can fill them, not in a URL that status text repeats.
export function parseWebDavUrl(raw) {
  const text = String(raw ?? '').trim();
  if (!text || text.length > 500) return null;
  let u;
  try { u = new URL(text); } catch { return null; }
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) return null;
  const originPattern = `${u.origin}/*`;
  const displayUrl = `${u.origin}${u.pathname}`;
  if (/\.json$/i.test(u.pathname)) {
    const dir = u.pathname.slice(0, u.pathname.lastIndexOf('/') + 1);
    return { fileUrl: displayUrl, dirUrl: dir === '/' ? null : `${u.origin}${dir}`, originPattern, displayUrl };
  }
  const dirPath = u.pathname.endsWith('/') ? u.pathname : `${u.pathname}/`;
  const dirUrl = `${u.origin}${dirPath}`;
  return { fileUrl: `${dirUrl}${encodeURIComponent(FILE_NAME)}`, dirUrl, originPattern, displayUrl };
}

// Basic authentication is Latin-1 in the original RFC, but UTF-8 is what modern WebDAV servers expect (and what
// RFC 7617 leaves room for). btoa takes bytes as a binary string, so encode first: Chinese passwords work too.
export function basicAuth(username, password) {
  username = String(username ?? '');
  password = String(password ?? '');
  if (!username && !password) return '';
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `Basic ${btoa(binary)}`;
}

// credentials: 'omit' keeps the browser's own Basic Auth dialog out of the flow: Tabdial sends the header itself.
async function rawDavFetch(url, auth, init = {}) {
  const headers = { ...init.headers };
  if (auth) headers.Authorization = auth;
  return fetch(url, { ...init, credentials: 'omit', headers });
}

async function davFetch(url, auth, init = {}) {
  const res = await rawDavFetch(url, auth, init);
  if (res.status === 401 || res.status === 403) throw new Error(t('webdavAuthFailed'));
  return res;
}

const authFailed = () => new Error(t('webdavAuthFailed'));
const made = (status) => [200, 201, 204, 301, 405].includes(status); // 405: the collection is already there
const rootDir = (dirUrl) => !dirUrl || new URL(dirUrl).pathname === '/';

async function mkcolStatus(url, auth) {
  const res = await rawDavFetch(url, auth, { method: 'MKCOL' });
  if (res.status === 401) throw authFailed();
  return res.status;
}

// Some servers answer PUT 404 or 409 while the folder isn't there. Make it; if its parent is missing too (409), walk
// down from the first folder under the root. A folder that already exists answers 405, and a server may refuse MKCOL
// on an ancestor it already had (403): neither keeps the file's own folder from being made.
async function ensureDir(dirUrl, auth) {
  if (rootDir(dirUrl)) return;
  const direct = await mkcolStatus(dirUrl, auth);
  if (made(direct)) return;
  if (direct === 403) throw authFailed();
  if (direct !== 409) throw new Error(t('webdavAnswered', direct));
  const u = new URL(dirUrl);
  const parts = u.pathname.split('/').filter(Boolean);
  let path = '/';
  for (const [index, part] of parts.entries()) {
    path += `${part}/`;
    const status = await mkcolStatus(`${u.origin}${path}`, auth);
    if (made(status)) continue;
    if (status === 403 && index < parts.length - 1) continue;
    if (status === 403) throw authFailed();
    throw new Error(t('webdavAnswered', status));
  }
}

async function putFile(webdav, fileUrl, body, auth, headers = {}) {
  const put = () => davFetch(fileUrl, auth, { method: 'PUT', headers: { ...JSON_TYPE, ...headers }, body });
  let res = await put();
  if ((res.status === 404 || res.status === 409) && webdav.dirUrl && !rootDir(webdav.dirUrl)) {
    await ensureDir(webdav.dirUrl, auth);
    res = await put(); // once: a folder that still can't be made or written is the server's answer below
  }
  return res;
}

async function putBackup(webdav, body, auth, fileUrl = webdav.fileUrl) {
  const res = await putFile(webdav, fileUrl, body, auth);
  if (!res.ok) throw new Error(t('webdavAnswered', res.status));
}

// Whether the address already holds a backup. Small WebDAV servers don't always implement HEAD; then GET answers
// the same question, at the price of reading the file once while connecting.
async function probeBackup(fileUrl, auth) {
  const res = await davFetch(fileUrl, auth, { method: 'HEAD' });
  if (res.status === 200 || res.status === 204) return { exists: true, modified: res.headers.get('Last-Modified') || '' };
  if (res.status === 404 || res.status === 409) return { exists: false };
  if (res.status === 405 || res.status === 501) {
    const get = await davFetch(fileUrl, auth);
    if (get.status === 200) return { exists: true, modified: get.headers.get('Last-Modified') || '' };
    if (get.status === 404 || get.status === 409) return { exists: false };
    throw new Error(t('webdavAnswered', get.status));
  }
  throw new Error(t('webdavAnswered', res.status));
}

export const getWebDav = async () => (await chrome.storage.local.get('webdav')).webdav || null;
const webdavFingerprint = (webdav) => webdav && JSON.stringify([webdav.fileUrl, webdav.dirUrl, webdav.username, webdav.password, webdav.mode || 'backup']);
// A backup or sync can still be in flight when the user disconnects. Never write a partial configuration back after that.
const updateWebDav = async (changes, fingerprint) => {
  const current = await getWebDav();
  if (!current?.fileUrl || (fingerprint && webdavFingerprint(current) !== fingerprint)) return false;
  await chrome.storage.local.set({ webdav: { ...current, ...changes } });
  return true;
};

// Giving the host access back after a batch capture or an icon fetch also takes away the WebDAV origin the user
// allowed (removing <all_urls> removes every origin it covers). Once the browser has granted the origin back
// (newtab.js mendWebDav), the missing-permission error its loss left goes too — through updateWebDav, so a
// configuration a connect swapped in underneath is never touched.
export async function webDavAccessBack() {
  const webdav = await getWebDav();
  if (webdav?.error !== t('webdavPermissionMissing')) return;
  await updateWebDav({ error: '' }, webdavFingerprint(webdav));
}

/** Returns the configured WebDAV mode: `'sync'` when chosen, otherwise the backward-compatible default `'backup'`. */
export async function getWebDavMode() {
  return (await getWebDav())?.mode === 'sync' ? 'sync' : 'backup';
}

/**
 * Switches WebDAV between daily backups and automatic two-way sync.
 * Switching to sync also clears `found`, the backup-from-elsewhere marker that blocks only backup mode.
 * @param {'backup'|'sync'} mode
 */
export async function setWebDavMode(mode) {
  if (!['backup', 'sync'].includes(mode)) throw new TypeError('WebDAV mode must be backup or sync');
  if (!await getWebDav()) throw new Error(t('webdavNotConnected'));
  await updateWebDav({ mode, ...(mode === 'sync' && { found: '' }) });
}

// Connect only after the click has been granted the address's origin permission (newtab.js). A backup already there
// (from another computer or an earlier install) is not replaced until the user restores it or presses "Back up now"
// (`found` holds it until then). With none, the first upload also proves the credentials can write; if it can't, no
// half-connected entry is left behind.
export async function connectWebDav({ url, username = '', password = '' }) {
  const parsed = parseWebDavUrl(url);
  if (!parsed) throw new Error(t('webdavUrlInvalid'));
  const probe = await probeBackup(parsed.fileUrl, basicAuth(username, password));
  await chrome.storage.local.set({ webdav: {
    ...parsed, username, password, found: probe.exists ? probe.modified || new Date().toISOString() : '', lastAt: 0, error: '',
  } });
  if (probe.exists) {
    await scheduleWebDav();
    return;
  }
  try {
    await backUpToWebDav();
    await scheduleWebDav();
  } catch (err) {
    await chrome.storage.local.remove('webdav');
    throw err;
  }
}

// The configured address was a directory unless the file address is the address itself. That is what decides whether
// dated copies sit beside `Tabdial backup.json`; an explicit .json file stays a single-file backup as before.
const directoryAddress = (webdav) => Boolean(webdav?.dirUrl
  && (webdav.displayUrl ? webdav.fileUrl !== webdav.displayUrl : webdav.fileUrl.endsWith(encodeURIComponent(FILE_NAME))));
const backupDay = (date) => date.toLocaleDateString('sv'); // YYYY-MM-DD, local time
const copyName = (date) => `Tabdial-${backupDay(date)}.json`;
const validCopyName = (name) => typeof name === 'string' && COPY_NAME.test(name);
const sortedCopyNames = (names) => [...new Set(names.filter(validCopyName))].sort().reverse();
const copyUrl = (webdav, name) => `${webdav.dirUrl}${name}`;

const xmlText = (text) => text.replace(/&(amp|lt|gt|quot|apos);/g, (all, name) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[name] || all));

// The only thing rotation needs from a multistatus answer is the file names in its hrefs. Namespace prefixes vary,
// and a service worker has no XML document parser, so read the href elements as text.
function copyNamesFromPropfind(xml) {
  const names = [];
  for (const response of xml.matchAll(/<(?:[\w.-]+:)?response\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?response>/gi)) {
    const block = response[1];
    if (/<(?:[\w.-]+:)?collection\b[\s/>]/i.test(block)) continue; // never recursive-delete a folder of that name
    const match = block.match(/<(?:[\w.-]+:)?href\b[^>]*>([\s\S]*?)<\/(?:[\w.-]+:)?href>/i);
    if (!match) continue;
    const href = xmlText(match[1].trim());
    let path = href;
    try { path = new URL(href, 'https://webdav.invalid/').pathname; } catch {}
    if (path.endsWith('/')) continue;
    let leaf = path.split('/').filter(Boolean).pop() || '';
    try { leaf = decodeURIComponent(leaf); } catch {}
    if (validCopyName(leaf)) names.push(leaf);
  }
  return sortedCopyNames(names);
}

const PROPFIND_BODY = '<?xml version="1.0" encoding="utf-8"?>'
  + '<D:propfind xmlns:D="DAV:"><D:prop><D:displayname/><D:getlastmodified/><D:resourcetype/></D:prop></D:propfind>';

async function propfindCopies(dirUrl, auth) {
  const res = await rawDavFetch(dirUrl, auth, {
    method: 'PROPFIND',
    headers: { Depth: '1', 'Content-Type': 'application/xml; charset=UTF-8' },
    body: PROPFIND_BODY,
  });
  if (res.status === 401 || res.status === 403) throw authFailed();
  if (![200, 207].includes(res.status)) throw new Error(t('webdavAnswered', res.status));
  const xml = await res.text();
  if (!/<(?:[\w.-]+:)?multistatus\b/i.test(xml)) throw new Error(t('webdavAnswered', res.status));
  return copyNamesFromPropfind(xml);
}

// Delete only the dated copies past the newest MAX_WEBDAV_COPIES. Small servers that don't answer PROPFIND use this
// browser's own list of the copies it wrote; either way a listing or cleanup failure must not turn a finished backup
// into a failed one.
async function rotateCopies(webdav, auth, currentName) {
  let names;
  try {
    names = await propfindCopies(webdav.dirUrl, auth);
  } catch {
    names = sortedCopyNames([...(Array.isArray(webdav.copies) ? webdav.copies : []), currentName]);
  }
  if (!names.includes(currentName)) names = sortedCopyNames([...names, currentName]);
  const keep = names.slice(0, MAX_WEBDAV_COPIES);
  for (const name of names.slice(MAX_WEBDAV_COPIES)) {
    await rawDavFetch(copyUrl(webdav, name), auth, { method: 'DELETE' }).catch(() => {});
  }
  return keep;
}

// Replace the backup file with everything stored now. The file is small enough for one PUT until thumbnails grow it;
// WebDAV has no resumable-upload standard worth branching for here. A directory address also gets a copy named by
// the local day, and only the newest seven of those are kept.
export async function backUpToWebDav(date = new Date()) {
  const { webdav, tabdial } = await chrome.storage.local.get(['webdav', 'tabdial']);
  if (!webdav) throw new Error(t('webdavNotConnected'));
  if (!tabdial) return; // nothing saved yet
  const fingerprint = webdavFingerprint(webdav);
  try {
    if (!(await chrome.permissions.contains({ origins: [webdav.originPattern] }))) throw new Error(t('webdavPermissionMissing'));
    const stacksRecord = await loadStacks();
    const body = exportState(tabdial, await historyOn(), stacksRecord.stacks);
    const auth = basicAuth(webdav.username, webdav.password);
    await putBackup(webdav, body, auth);
    const changes = { lastAt: Date.now(), rev: backupRevision(tabdial, stacksRecord), found: '', error: '' };
    if (directoryAddress(webdav)) {
      const name = copyName(date);
      await putBackup(webdav, body, auth, copyUrl(webdav, name));
      changes.copies = await rotateCopies(webdav, auth, name);
    }
    await updateWebDav(changes, fingerprint);
  } catch (err) {
    await updateWebDav({ error: err.message }, fingerprint);
    throw err;
  }
}

// The hourly alarm: back up once a day, and only if something changed. It waits while the user has a backup from
// elsewhere to decide on, or while sign-in or the origin permission needs a click in Settings (so the failure isn't
// retried every hour).
export async function backUpWebDavIfDue() {
  const [webdav, { tabdial }] = [await getWebDav(), await chrome.storage.local.get('tabdial')];
  if (!webdav || webdav.mode === 'sync' || webdav.found || [t('webdavAuthFailed'), t('webdavPermissionMissing')].includes(webdav.error)) return;
  const stacksRecord = await loadStacks();
  if (Date.now() - webdav.lastAt < DAY || webdav.rev === (tabdial ? backupRevision(tabdial, stacksRecord) : undefined)) return;
  await backUpToWebDav();
}

/**
 * Lists the dated backup copies known for a directory address, newest first.
 * The names come from PROPFIND when the server supports it, otherwise from this browser's local rotation record.
 * An explicit .json backup address has no dated copies and returns an empty list.
 * @returns {Promise<string[]>} file names such as `Tabdial-2026-12-01.json`
 */
export async function listWebDavBackups() {
  const webdav = await getWebDav();
  if (!webdav) throw new Error(t('webdavNotConnected'));
  if (!(await chrome.permissions.contains({ origins: [webdav.originPattern] }))) throw new Error(t('webdavPermissionMissing'));
  if (!directoryAddress(webdav)) return [];
  try {
    return await propfindCopies(webdav.dirUrl, basicAuth(webdav.username, webdav.password));
  } catch (err) {
    if (err.message === t('webdavAuthFailed')) throw err;
    return sortedCopyNames(Array.isArray(webdav.copies) ? webdav.copies : []);
  }
}

/**
 * Reads the latest backup, or one dated backup copy when `fileName` is given.
 * `fileName` must be exactly `Tabdial-YYYY-MM-DD.json`; other names are rejected so one cannot leave the backup directory.
 * @param {string} [fileName]
 * @returns {Promise<string>} the backup as text in Tabdial's export format
 */
export async function readWebDavBackup(fileName) {
  const webdav = await getWebDav();
  if (!webdav) throw new Error(t('webdavNotConnected'));
  if (!(await chrome.permissions.contains({ origins: [webdav.originPattern] }))) throw new Error(t('webdavPermissionMissing'));
  let url = webdav.fileUrl;
  if (fileName !== undefined) {
    if (!validCopyName(fileName)) throw new Error(t('webdavUrlInvalid'));
    if (!directoryAddress(webdav)) throw new Error(t('noWebDavBackup'));
    url = copyUrl(webdav, fileName);
  }
  const res = await davFetch(url, basicAuth(webdav.username, webdav.password));
  if (res.status === 404) throw new Error(t('noWebDavBackup'));
  if (!res.ok) throw new Error(t('webdavAnswered', res.status));
  return res.text();
}

// ---------- two-way sync ----------
// The sync document is not the backup export: it keeps the ids and revisions that three-way merging needs. It still
// holds only the user's own data: team groups stay local to each computer, and the look is filtered by lookOf, so an
// uploaded background (or the user's own video) never leaves this computer.
const syncFileUrl = (webdav) => (directoryAddress(webdav) ? `${webdav.dirUrl}${SYNC_FILE_NAME}` : webdav.fileUrl);
const jsonClone = (value) => JSON.parse(JSON.stringify(value));
const invalidSyncData = () => new Error(t('webdavAnswered', 'invalid sync data'));
const validId = (id) => typeof id === 'string' && id.length > 0 && id.length <= 64;
const validHttpUrl = (url) => {
  if (typeof url !== 'string') return false;
  try { return ['http:', 'https:'].includes(new URL(url).protocol); } catch { return false; }
};
const validImage = (image) => image === '' || (typeof image === 'string' && (image.startsWith('data:image/') || validHttpUrl(image)));
const validIcon = (icon) => typeof icon === 'string' && icon.startsWith('data:image/');

// Groups as the sync document carries them. `strict` is for data coming back from the server: a dial address there
// must be http(s), so a hand-edited or hostile file can't make a dial run another scheme. This computer's own list is
// already constrained by the dial dialog, which also allows schemes such as mailto.
function readGroups(value, strict = true) {
  const ids = new Set();
  const unique = (id) => {
    if (ids.has(id)) throw invalidSyncData();
    ids.add(id);
  };
  const item = (d) => {
    if (!d || typeof d !== 'object' || Array.isArray(d) || !validId(d.id)) throw invalidSyncData();
    unique(d.id);
    if (Array.isArray(d.dials)) {
      if (typeof d.name !== 'string') throw invalidSyncData();
      return { id: d.id, name: d.name, dials: d.dials.map(item) };
    }
    if (typeof d.url !== 'string' || (strict && !validHttpUrl(d.url)) || typeof d.title !== 'string') throw invalidSyncData();
    if (d.image !== undefined && !validImage(d.image)) throw invalidSyncData();
    if (d.icon !== undefined && !validIcon(d.icon)) throw invalidSyncData();
    return {
      id: d.id, url: d.url, title: d.title, image: d.image || '', ...(d.icon && { icon: d.icon }),
      // pic and ico name pictures still being fetched through a sync code or team. They are meaningless to a WebDAV
      // peer, but keeping this computer's own ones through the merge lets that fetch finish instead of losing the thumbnail.
      ...(!strict && typeof d.pic === 'string' && d.pic && { pic: d.pic }),
      ...(!strict && typeof d.ico === 'string' && d.ico && { ico: d.ico }),
    };
  };
  if (!Array.isArray(value) || (strict && !value.length)) throw invalidSyncData();
  return value.map((g) => {
    if (!g || typeof g !== 'object' || Array.isArray(g) || !validId(g.id) || typeof g.name !== 'string' || !Array.isArray(g.dials)) throw invalidSyncData();
    unique(g.id);
    return { id: g.id, name: g.name, dials: g.dials.map(item) };
  });
}

const noDuplicateIds = (list) => {
  if (new Set(list.map((x) => x.id)).size !== list.length) throw invalidSyncData();
};

function readNotes(value, strict = true) {
  const ok = Array.isArray(value) && value.every((n) => n && typeof n === 'object' && !Array.isArray(n)
    && validId(n.id) && validId(n.rev) && Number.isFinite(n.at)
    && (typeof n.html === 'string' || (!strict && typeof n.body === 'string')));
  if (!ok) throw invalidSyncData();
  noDuplicateIds(value);
  return value.map((n) => ({ id: n.id, rev: n.rev, at: n.at, ...(typeof n.html === 'string' ? { html: n.html } : { body: n.body }) }));
}

function readTodos(value) {
  const ok = Array.isArray(value) && value.every((x) => x && typeof x === 'object' && !Array.isArray(x)
    && validId(x.id) && validId(x.rev) && Number.isFinite(x.at) && typeof x.text === 'string' && x.text.length <= todos.MAX_TEXT
    && typeof x.done === 'boolean' && Number.isFinite(x.pos) && (x.due === undefined || x.due === '' || todos.DUE.test(x.due))
    && (x.repeat === undefined || todos.validRepeat(x.repeat)));
  if (!ok) throw invalidSyncData();
  noDuplicateIds(value);
  return value.map((x) => ({ id: x.id, rev: x.rev, at: x.at, text: x.text, done: x.done, pos: x.pos, due: x.due || '', repeat: x.repeat || '' }));
}

// The task cards as stacks.js keeps them. Every one must be a valid card, as a dirty document must not change anything;
// null (not an empty list) is a document without them (1.1 and earlier wrote none): it says nothing about the cards.
function readStacks(value) {
  if (value === undefined) return null;
  if (!Array.isArray(value) || value.length > MAX_STACKS || !value.every((s) => sanitizeStack(s))) throw invalidSyncData();
  const stacks = sanitizeStacks(value);
  noDuplicateIds(stacks);
  return stacks;
}

function readLook(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw invalidSyncData();
  return jsonClone(lookOf(value));
}

function readSyncData(value) {
  return {
    groups: readGroups(value.groups),
    notes: readNotes(value.notes),
    todos: readTodos(value.todos),
    look: readLook(value.look),
    stacks: readStacks(value.stacks),
    etag: typeof value.etag === 'string' ? value.etag : '',
  };
}

// The baseline in chrome.storage.local. A damaged one is the same as none: the next merge then falls back to the safe union.
function readSeen(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  try { return readSyncData(value); } catch { return null; }
}

function readPayload(text) {
  let value;
  try { value = JSON.parse(text); } catch { throw invalidSyncData(); }
  if (!value || value.app !== SYNC_APP || value.version !== 1 || !Number.isFinite(value.updatedAt)
    || !value.settings || typeof value.settings !== 'object' || Array.isArray(value.settings)) throw invalidSyncData();
  const data = readSyncData({ ...value, look: value.settings });
  delete data.etag;
  return data;
}

function localData(state, stacks) {
  return {
    groups: readGroups(ownGroups(state.groups || []), false),
    notes: readNotes(state.notes || [], false),
    todos: readTodos(state.todos || []),
    look: readLook(state.settings || {}),
    stacks: sanitizeStacks(stacks),
  };
}

const payloadOf = (data, now) => ({
  app: SYNC_APP,
  version: 1,
  updatedAt: now,
  groups: data.groups,
  settings: data.look,
  notes: data.notes,
  todos: data.todos,
  stacks: data.stacks || [],
});

// The sync format accepts only http(s) dial addresses. Tabdial itself also trusts a scheme typed out in full
// (mailto:, for one): those dials stay on their computer. They still take part in the local merge, so deleting or
// moving them is remembered, but they are stripped from what is written and from the baseline of what is shared.
function syncableGroups(groups) {
  const items = (list) => list.flatMap((d) => {
    if (Array.isArray(d.dials)) {
      const dials = items(d.dials);
      return dials.length ? [{ ...d, dials }] : [];
    }
    if (!validHttpUrl(d.url)) return [];
    const { pic, ico, ...shared } = d;
    return [shared];
  });
  return groups.map((g) => ({ ...g, dials: items(g.dials) }));
}

// A note still waiting for its body through a sync code is likewise local-only until the body itself is here.
const syncableData = (data) => ({ ...data, groups: syncableGroups(data.groups), notes: data.notes.filter((n) => typeof n.html === 'string') });

// Chrome storage hands object keys back in another order. Compare values, and arrays of notes and to-dos by id:
// their order is presentation-derived, while a group or dial order is the user's own order.
const canon = (v) => (Array.isArray(v) ? v.map(canon)
  : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
const sameCanon = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));
const byId = (list) => [...list].sort((a, b) => a.id.localeCompare(b.id));
const sameData = (a, b) => sameCanon(a.groups, b.groups) && sameCanon(a.look, b.look)
  && sameCanon(byId(a.notes), byId(b.notes)) && sameCanon(byId(a.todos), byId(b.todos)) && sameStackList(a.stacks, b.stacks);

const MISSING = Symbol('missing');
const present = (obj, key) => (Object.hasOwn(obj || {}, key) ? obj[key] : MISSING);
const sameValue = (a, b) => (a === MISSING || b === MISSING ? a === b : sameCanon(a, b));

// Each look setting is merged on its own. A key only one side has comes along on first meeting; after that, a key
// unchanged on one side takes the other side's value. When both changed it, this computer wins, as the list merge does.
function mergeLook(mine, theirs, base) {
  const first = !base;
  const unconfigured = sameCanon(mine, lookOf(NEW_LOOK));
  const out = {};
  const keys = new Set([...Object.keys(mine), ...Object.keys(theirs), ...Object.keys(base || {})]);
  for (const key of keys) {
    const [m, r, b] = [present(mine, key), present(theirs, key), present(base, key)];
    let chosen;
    if (sameValue(m, r)) chosen = m;
    else if (first) chosen = m === MISSING ? r : r === MISSING ? m : unconfigured ? r : m;
    else if (sameValue(b, m)) chosen = r;
    else if (sameValue(b, r)) chosen = m;
    else chosen = m;
    if (chosen !== MISSING) out[key] = jsonClone(chosen);
  }
  return out;
}

// mergeGroupLists keeps this computer's pictures first because a browser sync list may not carry them. The WebDAV
// document does carry them, so merge image and icon as fields of their own: an unchanged side takes the other side's
// new picture, or its removal, instead of pushing its old cache back.
const mediaIndex = (groups) => {
  const out = new Map();
  const walk = (items) => {
    for (const d of items || []) Array.isArray(d.dials) ? walk(d.dials) : out.set(d.id, d);
  };
  walk((groups || []).flatMap((g) => g.dials || []));
  return out;
};
const mediaValue = (dial, field) => dial?.[field] || '';
const chooseMedia = (base, mine, theirs, id, field) => {
  const [b, m, r] = [base.get(id), mine.get(id), theirs.get(id)];
  if (!m) return mediaValue(r, field);
  if (!r) return mediaValue(m, field);
  const [mv, rv] = [mediaValue(m, field), mediaValue(r, field)];
  if (mv === rv) return mv;
  if (!b) return mv || rv;
  const bv = mediaValue(b, field);
  if (bv === mv) return rv;
  if (bv === rv) return mv;
  return mv;
};
function mergeMedia(groups, mine, theirs, base) {
  const [mb, mm, mr] = [mediaIndex(base), mediaIndex(mine), mediaIndex(theirs)];
  const walk = (items) => {
    for (const d of items) {
      if (Array.isArray(d.dials)) {
        walk(d.dials);
        continue;
      }
      if (!mm.has(d.id) || !mr.has(d.id)) continue;
      d.image = chooseMedia(mb, mm, mr, d.id, 'image');
      const icon = chooseMedia(mb, mm, mr, d.id, 'icon');
      if (icon) d.icon = icon;
      else delete d.icon;
      if (d.image) delete d.pic;
      if (d.icon) delete d.ico;
    }
  };
  walk(groups.flatMap((g) => g.dials));
  return groups;
}

// Two computers can concurrently delete the other's last remaining group. The list still may not become empty:
// deterministically bring back the first group of the last meeting, so both computers settle on the same survivor.
function ensureGroup(groups, mine, theirs, base) {
  if (groups.length || !base?.length) return groups;
  const first = base[0];
  return [jsonClone(theirs.find((g) => g.id === first.id) || mine.find((g) => g.id === first.id) || first)];
}

// Merge one remote document into the local snapshot against the last synchronized snapshot, without touching `state`.
// If that merge has to be retried after a 412, it can be run again from the same untouched local snapshot.
// While this computer has its own uploaded or video background, that local choice is not a deletion of the synced one:
// it merely isn't shown here, so merge as if this computer still had the synchronized background.
function mergeData(mine, theirs, seen, protectBackground = false) {
  const base = seen ? { groups: seen.groups, notes: seen.notes, todos: seen.todos, look: seen.look } : null;
  const noteRevs = base ? Object.fromEntries(base.notes.map((n) => [n.id, n.rev])) : null;
  const todoRows = base ? todos.synced(base.todos) : null;
  const mineLook = { ...mine.look };
  if (protectBackground && !Object.hasOwn(mineLook, 'background')) {
    if (base && Object.hasOwn(base.look, 'background')) mineLook.background = base.look.background;
    else if (Object.hasOwn(theirs.look, 'background')) mineLook.background = theirs.look.background;
  }
  const mergedGroups = mergeGroupLists(base?.groups || [], mine.groups, theirs.groups);
  return {
    groups: mergeMedia(ensureGroup(mergedGroups, mine.groups, theirs.groups, base?.groups), mine.groups, theirs.groups, base?.groups),
    notes: mergeNotes(mine.notes, theirs.notes, noteRevs),
    todos: todos.mergeTodos(jsonClone(mine.todos), todos.synced(theirs.todos), todoRows, todos.repeatsOf(theirs.todos), base ? todos.repeatsOf(base.todos) : undefined),
    look: mergeLook(mineLook, theirs.look, base?.look),
    // a document from 1.1 or earlier has no task cards: that isn't their deletion
    stacks: theirs.stacks === null ? mine.stacks : mergeStacks(mine.stacks, theirs.stacks, seen?.stacks ?? null),
  };
}

function applyData(state, data, protectBackground = false) {
  state.groups = withTeamGroups(state.groups, data.groups);
  if (!state.groups.some((g) => g.id === state.activeGroup)) state.activeGroup = state.groups[0]?.id;
  state.notes = data.notes;
  state.todos = data.todos;
  const before = lookOf(state.settings);
  const skip = (key) => protectBackground && key === 'background';
  for (const key of new Set([...Object.keys(before), ...Object.keys(data.look)])) {
    if (!skip(key) && !Object.hasOwn(data.look, key)) delete state.settings[key];
  }
  Object.assign(state.settings, Object.fromEntries(Object.entries(jsonClone(data.look)).filter(([key]) => !skip(key))));
}

const versionTag = (res) => res.headers.get('ETag') || res.headers.get('Last-Modified') || '';
const entityTag = (tag) => tag.startsWith('"') || tag.startsWith('W/"');
const readHeaders = (tag) => (!tag ? {} : entityTag(tag) ? { 'If-None-Match': tag } : { 'If-Modified-Since': tag });
const writeHeaders = (tag) => (!tag ? {} : tag.startsWith('"') ? { 'If-Match': tag } : entityTag(tag) ? {} : { 'If-Unmodified-Since': tag });

async function getSyncDocument(webdav, auth, etag) {
  const headers = readHeaders(etag);
  const res = await davFetch(syncFileUrl(webdav), auth, { headers, cache: 'no-store' });
  if (res.status === 304) return { status: 304, etag };
  if (res.status === 404 || res.status === 409) return { status: 404, etag: '' };
  if (!res.ok) throw new Error(t('webdavAnswered', res.status));
  return { status: res.status, etag: versionTag(res), data: readPayload(await res.text()) };
}

async function putSyncDocument(webdav, auth, body, etag) {
  const headers = writeHeaders(etag);
  const res = await putFile(webdav, syncFileUrl(webdav), body, auth, headers);
  if (!res.ok && res.status !== 412) throw new Error(t('webdavAnswered', res.status));
  return res;
}

/**
 * Synchronizes `state` both ways through the WebDAV sync document, using the `webdavSeen` baseline for a three-way merge.
 * On a successful merge the passed state object itself is updated; store and redraw it when the result's `changed` is true.
 * Remote errors are also remembered in `webdav.error`; neither the state nor `webdavSeen` is changed by a failed run.
 *
 * @param {object} state the Tabdial state object to merge into
 * @param {{force?: boolean, now?: number}} [options] `force` bypasses the once-a-minute sync interval; `now` is injectable for tests
 * @returns {Promise<{changed: boolean, pushed: boolean, skipped?: boolean}>}
 */
export async function syncWebDav(state, { force = false, now = Date.now() } = {}) {
  const webdav = await getWebDav();
  if (!webdav || (webdav.mode || 'backup') !== 'sync') return { changed: false, skipped: true };
  const fingerprint = webdavFingerprint(webdav);
  if (!force && now - (webdav.lastSyncAt || 0) < SYNC_INTERVAL) return { changed: false, skipped: true };
  try {
    if (!(await chrome.permissions.contains({ origins: [webdav.originPattern] }))) {
      await updateWebDav({ error: t('webdavPermissionMissing') }, fingerprint);
      return { changed: false, skipped: true };
    }
    const auth = basicAuth(webdav.username, webdav.password);
    const { webdavSeen: storedSeen } = await chrome.storage.local.get('webdavSeen');
    const seen = readSeen(storedSeen);
    const mine = localData(state, (await loadStacks()).stacks);
    const protectBackground = state.settings?.background?.startsWith('data:') || state.settings?.background === 'video';
    let answer = null;

    // A 412 means another computer wrote between this computer's read and write. Read that write and merge it once;
    // two conflicts in a row are left for the next regular sync instead of a hidden retry loop.
    for (let attempt = 0; attempt < 2 && !answer; attempt++) {
      const remote = await getSyncDocument(webdav, auth, attempt === 0 ? seen?.etag || '' : '');
      const unchangedRemote = remote.status === 304 && seen;
      const theirs = unchangedRemote ? { groups: seen.groups, notes: seen.notes, todos: seen.todos, look: seen.look, stacks: seen.stacks }
        : remote.status === 200 || remote.status === 201 || remote.status === 204 ? remote.data
          : null;
      // A 304 means the remote document is exactly the baseline, so the local snapshot is already the three-way result.
      const merged = unchangedRemote ? jsonClone(mine) : theirs ? mergeData(mine, theirs, seen, protectBackground) : jsonClone(mine);
      if (unchangedRemote && protectBackground && !Object.hasOwn(merged.look, 'background') && Object.hasOwn(seen.look, 'background')) {
        merged.look.background = seen.look.background;
      }
      const shared = syncableData(merged);
      const shouldPush = !theirs || !sameData(shared, theirs);
      let etag = remote.etag;
      let pushed = false;
      if (shouldPush) {
        const put = await putSyncDocument(webdav, auth, JSON.stringify(payloadOf(shared, now)), etag);
        if (put.status === 412) {
          if (attempt === 0) continue;
          throw new Error(t('webdavAnswered', 412));
        }
        etag = versionTag(put);
        pushed = true;
      }
      answer = { merged, shared, etag, pushed };
    }

    const current = await getWebDav();
    if (webdavFingerprint(current) !== fingerprint) return { changed: false, skipped: true };
    if (!sameStackList(mine.stacks, answer.merged.stacks)) {
      await saveStacks((stored) => (sameStackList(stored, mine.stacks) ? answer.merged.stacks : mergeStacks(stored, answer.merged.stacks, mine.stacks)));
    }
    const seenNow = { ...jsonClone(answer.shared), etag: answer.etag };
    await chrome.storage.local.set({
      webdavSeen: seenNow,
      webdav: { ...current, syncEtag: answer.etag, lastSyncAt: now, error: '' },
    });
    const asApplied = (data) => (protectBackground
      ? { ...data, look: Object.fromEntries(Object.entries(data.look).filter(([key]) => key !== 'background')) }
      : data);
    const changed = !sameData(asApplied(mine), asApplied(answer.merged));
    if (changed) applyData(state, answer.merged, protectBackground);
    return { changed, pushed: answer.pushed };
  } catch (err) {
    await updateWebDav({ error: err.message }, fingerprint);
    throw err;
  }
}

// The backup file stays on the user's server; the credentials, the sync baseline and this browser's permission for
// its origin don't.
export async function disconnectWebDav() {
  const webdav = await getWebDav();
  await chrome.storage.local.remove(['webdav', 'webdavSeen']);
  await chrome.alarms.clear('webdav');
  if (webdav) await chrome.permissions.remove({ origins: [webdav.originPattern] }).catch(() => {});
}

// Alarms may not survive a browser restart, so the service worker also calls this on startup.
export async function scheduleWebDav() {
  if (await getWebDav()) await chrome.alarms.create('webdav', { delayInMinutes: 1, periodInMinutes: 60 });
}
