// Teams: team groups that every member of a team sees, stored on nexuscortex.dev (tabdial/web/api/teams.js) only
// encrypted, with a key that travels in the invite link's # part and never reaches the site
// (docs/adr/0002-team-groups-stored-encrypted.md). AES-GCM, a 256-bit key, a fresh IV for every write. What is
// encrypted is { v, name, groups }, v being the version that write makes on the site: the site can't pass an older
// payload off as a newer one (opened). A team dial's thumbnail and its site's icon reach the members too ("pictures",
// at the end).
//
// Which teams the user is in follows them through sync storage (`teams`: per team id, its key and this user's
// credential); each computer fetches the team groups itself. They sit in state.groups like the user's own groups,
// marked with `team`, and state.teams[id] holds what this computer knows of the team: { name, version, admin, frozen,
// list }, `list` being the team groups as the site last had them, so an admin's save can tell what changed.
import { uid, normalizeUrl, readOnly } from './store.js';
import { dialsOf, LOCAL_CHANGED, mergeGroupLists, ownGroups, pick } from './merge.js';
import { blobToTeamDataUrl, fetchInto, invertPictures, isPicture, keepOversized, localMediaRef, MAX_DATA, picturesOf, refs, sendBatches, teamDataUrlToBlob } from './team-media.js';
import { forgetMisses, pictureMisses, teamMisses } from './picmiss.js';
import { deleteTeamDoc, getBlob, getEntities, getMeta, isRepoInitialized, setTeamDoc } from './repo.js';
import { storedPurchaseId } from './pay.js';
import { t } from './i18n.js';

const API = 'https://nexuscortex.dev/api/tabdial/team';
export const JOIN_PAGE = 'https://nexuscortex.dev/tabdial/join/';
const CHECK_EVERY = 5 * 60e3;
const B64 = { alphabet: 'base64url', omitPadding: true };

// A group only a team's admins can change, while the team isn't frozen. Every way of changing groups or dials asks this.
export { readOnly };

// ---------- encryption ----------
const random = () => crypto.getRandomValues(new Uint8Array(32)).toBase64(B64);
const aes = (key) => crypto.subtle.importKey('raw', Uint8Array.fromBase64(key, B64), 'AES-GCM', false, ['encrypt', 'decrypt']);

export async function seal(key, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await aes(key), new TextEncoder().encode(JSON.stringify(value)));
  const out = new Uint8Array(12 + data.byteLength);
  out.set(iv);
  out.set(new Uint8Array(data), 12);
  return out.toBase64(B64);
}

export async function unseal(key, sealed) {
  const bytes = Uint8Array.fromBase64(sealed, B64);
  return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12) }, await aes(key), bytes.subarray(12))));
}

// What a payload from the site holds, checked to be the version the site says it is and, where this computer has seen
// one, a later version than `after`. Sync between browsers (sync.js) reads its lists with this too.
export async function opened(key, { payload, version }, after = 0) {
  const value = await unseal(key, payload);
  if (value?.v !== version || !(version > after)) throw new TeamError(t('syncUnreadable'), 'bad');
  return value;
}

// ---------- invite links ----------
// https://nexuscortex.dev/tabdial/join/#<team id>.<join secret>.<key>: browsers never send the part after # to the site.
export const inviteLink = (team, secret, key) => `${JOIN_PAGE}#${team}.${secret}.${key}`;

export function parseInvite(text) {
  const m = String(text || '').trim().match(/(?:^|#)([\w-]{22})\.([\w-]{43})\.([\w-]{43})$/);
  return m && { team: m[1], secret: m[2], key: m[3] };
}

// ---------- the site ----------
class TeamError extends Error {
  constructor(message, code, answer = {}) {
    super(message);
    Object.assign(this, { name: 'TeamError', code, answer });
  }
}
const MESSAGES = { gone: 'teamLinkGone', 'not-member': 'teamNotMember', 'not-admin': 'teamNotAdmin', frozen: 'teamFrozen', 'last-admin': 'teamLastAdmin', 'not-paid': 'teamNeedsUnlock', 'no-copy': 'copyGone', none: 'syncCodeUnknown', stopped: 'syncStopped', 'too-long': 'syncTooLong' };

// Also how the user's own list is synced between browsers (sync.js), at `api`.
export async function ask(action, body, api = API) {
  let res;
  try {
    res = await fetch(`${api}/${action}`, { method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new TeamError(t('teamUnreachable'), 'offline');
  }
  const answer = await res.json().catch(() => ({}));
  if (!res.ok) throw new TeamError(MESSAGES[answer.code] ? t(MESSAGES[answer.code]) : answer.error || t('teamServiceError', res.status), answer.code, answer);
  return answer;
}

export const memberships = async () => (await chrome.storage.sync.get('teams')).teams || {};
async function setMembership(id, member) {
  const teams = await memberships();
  if (!member && !teams[id]) return;
  if (member) teams[id] = member; else delete teams[id];
  await chrome.storage.sync.set({ teams });
}
async function credentials(id) {
  const member = (await memberships())[id];
  if (!member) throw new TeamError(t('teamNotMember'), 'not-member');
  return member;
}

// ---------- the team in the state ----------
// Local media helpers bridged through repo.js (IDB `team:<id>`) without importing legacy sync.js.
export const roundTripTeamDataUrl = async (dataUrl, mime) => blobToTeamDataUrl(teamDataUrlToBlob(dataUrl), mime);

async function readSyncCode() {
  const meta = await getMeta().catch(() => ({}));
  if (meta?.siteCode) return meta.siteCode;
  return (await chrome.storage?.sync?.get?.('syncCode').catch(() => ({})))?.syncCode || '';
}

function withResolvedPictures(d, have) {
  for (const [name, field] of [['pic', 'image'], ['ico', 'icon']]) {
    const ref = d[name];
    if (!ref) continue;
    if (have.has(ref)) d[field] = have.get(ref);
    else if (isPicture(ref)) continue;
    else if (name === 'pic') d[field] = ref;
    delete d[name];
  }
}

async function hydrateTeamDial(d) {
  if (Array.isArray(d.dials)) return { ...d, dials: await Promise.all(d.dials.map(hydrateTeamDial)) };
  let out = d;
  if (!out.image && out.thumb?.cid) {
    const blob = await getBlob(out.thumb.cid).catch(() => null);
    if (blob) out = { ...out, image: await blobToTeamDataUrl(blob, out.thumb.mime) };
  }
  if (!out.icon && out.siteIcon?.cid) {
    const blob = await getBlob(out.siteIcon.cid).catch(() => null);
    if (blob) out = { ...out, icon: await blobToTeamDataUrl(blob, out.siteIcon.mime) };
  }
  return out;
}

const isFrozenState = (state) => !state || Object.isFrozen(state) || Object.isFrozen(state.groups) || Object.isFrozen(state.teams);
const teamDocsOverlay = new WeakMap();
const overlayFor = (state) => {
  if (!teamDocsOverlay.has(state)) teamDocsOverlay.set(state, { teams: new Map(), groups: new Map(), dropped: new Set() });
  return teamDocsOverlay.get(state);
};

const groupsOf = (state, id) => {
  if (isFrozenState(state)) {
    const ov = teamDocsOverlay.get(state);
    if (ov?.dropped.has(id)) return [];
    if (ov?.groups.has(id)) return ov.groups.get(id);
  }
  return (state?.groups || []).filter((g) => g.team === id);
};

const teamInfoOf = (state, id) => {
  if (isFrozenState(state)) {
    const ov = teamDocsOverlay.get(state);
    if (ov?.dropped.has(id)) return undefined;
    if (ov?.teams.has(id)) return ov.teams.get(id);
  }
  return state?.teams?.[id];
};

const teamIdsOf = (state) => {
  const ids = new Set(Object.keys(state?.teams || {}));
  if (isFrozenState(state)) {
    const ov = teamDocsOverlay.get(state);
    if (ov) {
      for (const id of ov.teams.keys()) ids.add(id);
      for (const id of ov.dropped) ids.delete(id);
    }
  }
  return [...ids];
};

async function readLatestTeam(state, id) {
  if (isRepoInitialized()) {
    const doc = (await getEntities().catch(() => null))?.[`team:${id}`];
    if (!doc) return { exists: false, info: null, groups: [] };
    const { kind: _k, id: _id, groups = [], ...info } = doc;
    return { exists: true, info, groups: groups.map((g) => ({ ...g, team: id })) };
  }
  const info = teamInfoOf(state, id);
  return { exists: Boolean(info), info: info ? { ...info } : null, groups: groupsOf(state, id) };
}

async function persistTeam(state, id, info, groups) {
  const { id: _id, kind: _k, ...cleanInfo } = info || {};
  const cleanGroups = (groups || []).map((g) => ({ ...g, team: id }));
  if (isFrozenState(state)) {
    const ov = overlayFor(state);
    ov.dropped.delete(id);
    ov.teams.set(id, { ...cleanInfo });
    ov.groups.set(id, cleanGroups);
  } else {
    state.teams[id] = { ...cleanInfo };
    const byId = new Map(cleanGroups.map((g) => [g.id, g]));
    state.groups = state.groups.filter((g) => g.team !== id || byId.has(g.id)).map((g) => (g.team === id ? byId.get(g.id) : g));
    for (const g of byId.values()) if (!state.groups.includes(g)) state.groups.push(g);
    if (!state.groups.some((g) => g.id === state.activeGroup)) state.activeGroup = state.groups[0]?.id;
  }
  if (isRepoInitialized()) {
    await setTeamDoc(id, { ...cleanInfo, groups: cleanGroups });
  }
}

// The team's groups as the site keeps them: a dial's thumbnail and icon are named (`pic`, `ico`: team-media.js refs), the
// pictures themselves go apart.
export async function teamGroups(state, id, key) {
  const hydrated = await Promise.all(groupsOf(state, id).map(hydrateTeamDial));
  const item = async (d) => {
    if (d.dials) return { id: d.id, name: d.name, dials: await Promise.all(d.dials.map(item)) };
    const [pic, ico] = await refs(d, key);
    return { id: d.id, url: d.url, title: d.title, ...(pic && { pic }), ...(ico && { ico }) };
  };
  return Promise.all(hydrated.map(item));
}

const named = (v) => typeof v === 'string' && v;

function listFrom(groups, orderIds) {
  const sanitize = (d) => (Array.isArray(d.dials) ? { id: String(d.id), name: String(d.name || ''), dials: d.dials.map(sanitize) }
    : { id: String(d.id), url: normalizeUrl(d.url), title: String(d.title || ''), ...(named(d.pic) && { pic: d.pic }), ...(named(d.ico) && { ico: d.ico }) });
  const byId = new Map(groups.map((g) => [String(g.id), { id: String(g.id), name: String(g.name), dials: pick(g.dials.map(sanitize), (d) => d.url) }]));
  const ordered = orderIds.map((gid) => byId.get(gid)).filter(Boolean);
  for (const [gid, g] of byId) if (!orderIds.includes(gid)) ordered.push(g);
  return JSON.stringify(ordered);
}

async function setTeamGroups(state, id, name, groups, version, listGroups, have, preserveLocal = false, prevGroupsOverride = null) {
  const prev = await Promise.all((prevGroupsOverride || groupsOf(state, id)).map(hydrateTeamDial));
  const dial = (d) => {
    const localPic = preserveLocal && d.image ? d.image : '';
    const localIcon = preserveLocal && d.icon ? d.icon : '';
    const out = {
      id: String(d.id),
      url: normalizeUrl(d.url),
      title: String(d.title || ''),
      image: localPic,
      ...(localIcon && { icon: localIcon }),
      ...(!localPic && named(d.pic) && { pic: d.pic }),
      ...(!localIcon && named(d.ico) && { ico: d.ico }),
    };
    withResolvedPictures(out, have);
    return out;
  };
  const item = (d) => (Array.isArray(d.dials) ? { id: String(d.id), name: String(d.name || ''), dials: d.dials.map(item) } : dial(d));
  const fresh = (g) => ({ id: String(g.id), name: String(g.name), team: id, dials: pick(g.dials.map(item), (d) => d.url) });
  const byId = new Map(groups.map((g) => [String(g.id), fresh(g)]));
  const next = [
    ...prev.filter((g) => byId.has(g.id)).map((g) => byId.get(g.id)),
    ...[...byId.values()].filter((g) => !prev.some((p) => p.id === g.id)),
  ];
  keepOversized(next, prev);
  // Keep team.list in this computer's group order so keeping local placement never looks like an unsent change.
  const list = listFrom(listGroups, next.map((g) => g.id));
  const nextInfo = { ...teamInfoOf(state, id), name: String(name), version, list };
  await persistTeam(state, id, nextInfo, next);
}

// Put the team as the site has it into the state. Team groups the member already has stay where they placed them,
// new ones go after all the other groups, and ones the admins deleted go. A dial shows the pictures the team names
// for it: those this computer already has are put in, the rest stay named until they are fetched (fetchTeamPictures).
export async function applyTeam(state, id, key, { name, groups }, version) {
  const hydrated = await Promise.all(groupsOf(state, id).map(hydrateTeamDial));
  const have = await picturesOf(hydrated, key);
  await setTeamGroups(state, id, name, groups, version, groups, have);
}

function sameTeamListNow(groups, list, idsByData) {
  const ref = (d, name, field) => localMediaRef(d, name, field, idsByData, MAX_DATA, LOCAL_CHANGED);
  const walk = (items) => {
    const out = [];
    for (const d of items) {
      if (d.dials) {
        const rows = walk(d.dials);
        if (!rows) return null;
        out.push({ id: d.id, name: d.name, dials: rows });
      } else {
        const pic = ref(d, 'pic', 'image');
        const ico = ref(d, 'ico', 'icon');
        if (pic === LOCAL_CHANGED || ico === LOCAL_CHANGED) return null;
        out.push({ id: d.id, url: d.url, title: d.title, ...(pic && { pic }), ...(ico && { ico }) });
      }
    }
    return out;
  };
  const out = [];
  for (const g of groups) {
    const rows = walk(g.dials);
    if (!rows) return false;
    out.push({ id: g.id, name: g.name, dials: rows });
  }
  return JSON.stringify(out) === list;
}

// Compute picture hashes before merging, then read this computer's latest team groups synchronously so edits
// (pictures, titles, additions, deletions) made while a save or check was in flight are never overwritten.
async function mergeTeam(state, id, key, latest, version, prevList = teamInfoOf(state, id)?.list) {
  const mineLatest = await readLatestTeam(state, id);
  if (!mineLatest.exists) return;
  const mineNow = await Promise.all(mineLatest.groups.map(hydrateTeamDial));
  const have = await picturesOf(mineNow, key);
  const idsByData = invertPictures(have);
  if (prevList && sameTeamListNow(mineNow, prevList, idsByData)) {
    await setTeamGroups(state, id, latest.name, latest.groups, version, latest.groups, have, false, mineNow);
    return;
  }
  const before = prevList ? JSON.parse(prevList) : [];
  const merged = mergeGroupLists(before, mineNow, latest.groups, {
    named: true,
    refOf: (d, name, field) => localMediaRef(d, name, field, idsByData, MAX_DATA, LOCAL_CHANGED),
  });
  await setTeamGroups(state, id, latest.name, merged, version, latest.groups, have, true, mineNow);
}

// Takes the team off this computer: its groups go, dials copied from it stay (without picture ids that belonged to the team).
export async function dropTeam(state, id) {
  const refsFrom = (groups) => groups.flatMap(dialsOf).flatMap((d) => [d.pic, d.ico]).filter(Boolean);
  const info = teamInfoOf(state, id);
  let teamRefs;
  try { teamRefs = new Set([...refsFrom(groupsOf(state, id)), ...refsFrom(JSON.parse(info?.list || '[]'))]); }
  catch { teamRefs = new Set(refsFrom(groupsOf(state, id))); }
  if (!isFrozenState(state)) {
    const noCode = !(await readSyncCode());
    for (const d of ownGroups(state.groups).flatMap(dialsOf)) {
      if (d.pic && (noCode || teamRefs.has(d.pic))) delete d.pic;
      if (d.ico && (noCode || teamRefs.has(d.ico))) delete d.ico;
    }
    state.groups = state.groups.filter((g) => g.team !== id);
    delete state.teams[id];
    if (!state.groups.some((g) => g.id === state.activeGroup)) state.activeGroup = state.groups[0]?.id;
  } else {
    const ov = overlayFor(state);
    ov.dropped.add(id);
    ov.teams.delete(id);
    ov.groups.delete(id);
  }
  if (isRepoInitialized()) await deleteTeamDoc(id);
  await setMembership(id, null);
  await want(id, []);
  await forgetMisses(teamMisses(id));
}

const differs = async (state, id, key) => JSON.stringify(await teamGroups(state, id, key)) !== teamInfoOf(state, id)?.list;
const pending = (state, id, key) => !readOnly(state, { team: id }) && differs(state, id, key);

// ---------- keeping up to date ----------
// Called when a new tab opens: at most every 5 minutes per computer, each team is asked whether it changed; a team
// joined on another computer (it arrives through sync) is fetched at once, and one left there goes. An admin's change
// that couldn't be sent yet is sent instead. Offline, the team groups stay as they last were. Returns whether the
// state changed; the caller saves.
export async function refreshTeams(state) {
  const mine = await memberships();
  const ids = teamIdsOf(state);
  if (!Object.keys(mine).length && !ids.length) return false;
  const known = async () => {
    const curIds = teamIdsOf(state);
    return JSON.stringify([Object.fromEntries(curIds.map((id) => [id, teamInfoOf(state, id)])), await Promise.all(curIds.map((id) => mine[id] && teamGroups(state, id, mine[id].key)))]);
  };
  const before = await known();
  for (const id of ids) if (!mine[id]) await dropTeam(state, id);
  const { teamsCheckedAt = 0 } = await chrome.storage.local.get('teamsCheckedAt');
  const due = Date.now() - teamsCheckedAt >= CHECK_EVERY;
  if (due) await chrome.storage.local.set({ teamsCheckedAt: Date.now() });
  for (const id of Object.keys(mine).filter((id) => due || !teamInfoOf(state, id))) {
    try {
      if (teamInfoOf(state, id) && await pending(state, id, mine[id].key)) await publish(state, id);
      else await check(state, id, mine[id]);
    } catch {} // offline, the site is down, or it said why (and the state shows it): as it last was
  }
  return await known() !== before;
}

async function check(state, id, { credential, key }) {
  const cur = teamInfoOf(state, id);
  const prevList = cur?.list;
  const answer = await ask('check', { team: id, credential, version: cur?.version || 0 }).catch(async (err) => {
    if (err.code === 'not-member') await dropTeam(state, id); // removed, or the team was deleted
    throw err;
  });
  const latest = await readLatestTeam(state, id);
  if (!latest.exists && cur) return;
  const baseInfo = latest.exists ? latest.info : cur;
  const baseGroups = latest.exists ? latest.groups : groupsOf(state, id);
  const team = answer.payload && answer.version > (baseInfo?.version || 0) && await opened(key, answer, baseInfo?.version || 0);
  const nextInfo = { ...baseInfo, admin: answer.admin, frozen: answer.frozen };
  await persistTeam(state, id, nextInfo, baseGroups);
  const checkState = isFrozenState(state) ? { ...state, teams: { [id]: nextInfo } } : state;
  if (team) {
    if (!readOnly(checkState, { team: id }) && (baseInfo?.list ?? prevList)) await mergeTeam(state, id, key, team, answer.version, baseInfo?.list ?? prevList);
    else await applyTeam(state, id, key, team, answer.version);
  }
  // Someone who can't change the team (any more) sees it as the site has it, whatever a page did meanwhile.
  else if (readOnly(checkState, { team: id }) && nextInfo.list && JSON.stringify(await teamGroups(checkState, id, key)) !== nextInfo.list) {
    await applyTeam(checkState, id, key, { name: nextInfo.name, groups: JSON.parse(nextInfo.list) }, nextInfo.version);
  }
}

// Sends what an admin changed in each team, based on the version it was changed from, and returns the
// problems to show. Another admin's save in between, a refund or a lost admin role puts the site's version back.
export async function publishTeams(state, onMerged) {
  const problems = [];
  const ids = teamIdsOf(state);
  const mine = ids.length ? await memberships() : {};
  for (const id of ids) {
    if (mine[id] && await pending(state, id, mine[id].key)) await publish(state, id, onMerged).catch((err) => problems.push(err));
  }
  return problems;
}

async function publish(state, id, onMerged) {
  let team = { ...teamInfoOf(state, id) };
  const { credential, key } = await credentials(id);
  let conflicts = 0;
  for (;;) {
    const groups = await teamGroups(state, id, key);
    const pictures = [...new Set(groups.flatMap(dialsOf).flatMap((d) => [d.pic, d.ico]).filter(isPicture))];
    try {
      const sentList = JSON.stringify(groups);
      const { version, missing = [] } = await ask('save', { team: id, credential, version: team.version, payload: await seal(key, { v: team.version + 1, name: team.name, groups }), pictures });
      const latest = await readLatestTeam(state, id);
      if (!latest.exists) return;
      await persistTeam(state, id, { ...latest.info, version, list: sentList }, latest.groups);
      if (missing.length) await want(id, [...(await wanted())[id] || [], ...missing]);
      return;
    } catch (err) {
      if (err.code === 'conflict') {
        const latest = await opened(key, err.answer, team.version);
        if (conflicts === 2) {
          await applyTeam(state, id, key, latest, err.answer.version);
          onMerged?.();
          throw new TeamError(t('teamConflict', team.name), err.code);
        }
        conflicts++;
        await mergeTeam(state, id, key, latest, err.answer.version);
        const curLatest = await readLatestTeam(state, id);
        if (!curLatest.exists) return;
        team = { ...curLatest.info };
        onMerged?.();
        if (!(await differs(state, id, key))) return;
        continue;
      }
      if (err.code === 'not-member') await dropTeam(state, id);
      if (err.code === 'frozen' || err.code === 'not-admin') {
        const curLatest = await readLatestTeam(state, id);
        if (!curLatest.exists) throw err;
        team = { ...curLatest.info, ...(err.code === 'frozen' ? { frozen: true } : { admin: false }) };
        await persistTeam(state, id, team, curLatest.groups);
        await applyTeam(state, id, key, { name: team.name, groups: JSON.parse(team.list) }, team.version);
      }
      throw err; // offline: the change is sent with the next save
    }
  }
}

// ---------- what Settings does ----------
// Paid: a new team with one empty team group named like it. Returns that group.
export async function createTeam(state, name, memberName) {
  const [key, joinSecret, credential] = [random(), random(), random()];
  const groups = [{ id: uid(), name, dials: [] }];
  const { team, version } = await ask('create', {
    purchase: await storedPurchaseId(), payload: await seal(key, { v: 1, name, groups }), joinSecret, credential,
    name: await seal(key, memberName), link: await seal(key, joinSecret),
  });
  await persistTeam(state, team, { admin: true, frozen: false }, []);
  await applyTeam(state, team, key, { name, groups }, version);
  await setMembership(team, { key, credential });
  return groupsOf(state, team)[0];
}

// The team behind an invite link, named, before joining it.
export async function peekTeam(link) {
  const invite = parseInvite(link);
  if (!invite) throw new TeamError(t('teamLinkInvalid'), 'bad');
  const answer = await ask('join', { team: invite.team, joinSecret: invite.secret });
  return { ...invite, name: (await opened(invite.key, answer)).name, joined: Boolean((await memberships())[invite.team]) };
}

// Free, no account: the team knows the member by the name they give.
export async function joinTeam(state, { team, secret, key }, memberName) {
  const credential = (await memberships())[team]?.credential || random();
  const answer = await ask('join', { team, joinSecret: secret, credential, name: await seal(key, memberName) });
  await persistTeam(state, team, { ...teamInfoOf(state, team), admin: answer.admin, frozen: false }, groupsOf(state, team));
  await applyTeam(state, team, key, await opened(key, answer), answer.version);
  await setMembership(team, { key, credential });
}

// A team action that finds the user is no longer in the team takes the team off this computer.
async function act(state, id, action, body = {}) {
  const { credential, key } = await credentials(id);
  try {
    return { key, answer: await ask(action, { team: id, credential, ...body }) };
  } catch (err) {
    if (err.code === 'not-member') await dropTeam(state, id);
    throw err;
  }
}

export async function leaveTeam(state, id) {
  await act(state, id, 'leave').catch((err) => { if (err.code !== 'not-member') throw err; });
  await dropTeam(state, id);
}

export async function deleteTeam(state, id) {
  await act(state, id, 'delete');
  await dropTeam(state, id);
}

// Admins: the invite link and the members, oldest first, with the names they gave.
export async function listMembers(state, id) {
  const { key, answer } = await act(state, id, 'members');
  const members = await Promise.all(answer.members.map(async (m) => ({ ...m, name: await unseal(key, m.name).catch(() => '?') })));
  return { link: inviteLink(id, await unseal(key, answer.link), key), members };
}

async function newLink(id) {
  const { key } = await credentials(id);
  const joinSecret = random();
  return { joinSecret, link: await seal(key, joinSecret), url: inviteLink(id, joinSecret, key) };
}

// Removing a member also replaces the invite link, so they can't come back with the old one. Returns the new link.
export async function removeMember(state, id, member) {
  const { joinSecret, link, url } = await newLink(id);
  await act(state, id, 'remove', { member, joinSecret, link });
  return url;
}

export async function replaceLink(state, id) {
  const { joinSecret, link, url } = await newLink(id);
  await act(state, id, 'link', { joinSecret, link });
  return url;
}

export async function setAdmin(state, id, member, admin) {
  await act(state, id, 'admin', { member, admin });
}

export const listCopies = async (state, id) => (await act(state, id, 'copies')).answer.copies;

// The copy becomes this admin's change, and the save that follows publishes it like any other: its ciphertext says
// which version it was, so the site can't make it the current one by itself. Every member then gets it on their next
// check.
export async function restoreCopy(state, id, day) {
  const cur = teamInfoOf(state, id);
  if (cur?.frozen) throw new TeamError(t('teamFrozen'), 'frozen');
  const { key, answer } = await act(state, id, 'copy', { day });
  const { version, list } = cur;
  await applyTeam(state, id, key, await unseal(key, answer.payload), version);
  await persistTeam(state, id, { ...teamInfoOf(state, id), list }, groupsOf(state, id)); // keep server list so publishTeams sends the restored copy
}

// ---------- pictures ----------
// A team dial's thumbnail and its site's icon go to the members as they go between a user's browsers with a sync code
// (sync.js, "pictures"): each kept by the site on its own, encrypted with the team's key, under an id the team's groups
// name. An admin's save is told which the site lacks (`teamWanted` in local storage, per team) and they are sent after
// it; everyone fetches the ones their dials name. So what an admin's thumbnail shows, every member sees.
const wanted = async () => (await chrome.storage.local.get('teamWanted')).teamWanted || {};
async function want(id, ids) {
  const teamWanted = await wanted();
  if (!ids.length && !teamWanted[id]) return;
  if (ids.length) teamWanted[id] = [...new Set(ids)]; else delete teamWanted[id];
  await chrome.storage.local.set({ teamWanted });
}

// After a save (store.js), not in its queue, and with a new tab (newtab.js). What couldn't go stays wanted, for the
// next of either.
let sending = null;
export function sendTeamPictures(state) {
  return sending ??= (async () => {
    for (const [id, ids] of Object.entries(await wanted())) {
      const { credential, key } = (await memberships())[id] || {};
      if (!key || readOnly(state, { team: id })) await want(id, []);
      else {
        const hydrated = await Promise.all(groupsOf(state, id).map(hydrateTeamDial));
        await sendBatches(key, await picturesOf(hydrated, key), ids, (pictures) => ask('put', { team: id, credential, pictures }), (left) => want(id, left));
      }
    }
  })().finally(() => { sending = null; });
}

// Fetch the pictures the team dials name that this computer lacks. Returns whether any came; the caller saves. One
// the site doesn't have yet (the admin's browser is still sending it) is asked for again with the next new tab,
// and from its second miss on less and less often (picmiss.js), each team on its own.
// When `fetchedMaps` (Map of teamId → Map) is given, verified entries are recorded per team for safe patching.
export async function fetchTeamPictures(state, fetchedMaps = null) {
  let got = false;
  for (const id of teamIdsOf(state)) {
    const rawGroups = groupsOf(state, id);
    const waitingSrc = rawGroups.flatMap(dialsOf).filter((d) => d.pic || d.ico);
    const { credential, key } = waitingSrc.length && (await memberships())[id] || {};
    if (!key) continue;
    const frozen = isFrozenState(state);
    const waiting = frozen ? waitingSrc.map((d) => ({ ...d })) : waitingSrc;
    const fetched = fetchedMaps || frozen ? new Map() : null;
    const misses = await pictureMisses(teamMisses(id), { version: teamInfoOf(state, id)?.version, current: async () => Boolean((await memberships())[id]) });
    const came = await fetchInto(waiting, key, (ids) => ask('get', { team: id, credential, ids }), [], undefined, fetched, misses).catch(() => false);
    await misses.keep().catch(() => {});
    if (came) {
      got = true;
      if (fetched?.size && fetchedMaps) fetchedMaps.set(id, fetched);
      if (frozen && fetched?.size) {
        const latest = await readLatestTeam(state, id);
        if (!latest.exists) continue;
        const images = new Map([...fetched].filter(([, data]) => typeof data === 'string' && data.startsWith('data:image/')));
        const patchItems = (items) => items.map((it) => {
          if (Array.isArray(it.dials)) return { ...it, dials: patchItems(it.dials) };
          const next = { ...it };
          withResolvedPictures(next, images);
          return next;
        });
        const patched = latest.groups.map((g) => ({ ...g, dials: patchItems(g.dials || []) }));
        await persistTeam(state, id, latest.info, patched);
      }
    }
  }
  return got;
}
