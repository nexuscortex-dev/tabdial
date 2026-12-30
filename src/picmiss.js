// Pictures a list names and the site doesn't have (sync.js fetchPictures, team.js fetchTeamPictures). The browser that
// named one may still be sending it, or may never (the list's allowance is used up), so one asked for in vain is asked
// for again with the next new tab, and after that less and less often. Kept in local storage, a record per source
// (`syncPicMiss:own`, `syncPicMiss:team:<team id>`): { space, version, ids: { picture id: [misses, not before] } }.
import { locked } from './merge.js';

const MINUTE = 60_000;
export const MISS_WAITS = [MINUTE, 600_000, 3_600_000, 21_600_000, 86_400_000]; // after the second miss in a row, the third, …
export const MAX_MISSES = 3000; // as many as a list can name (tabdial/web/api/sync.js MAX_IDS)
const LONGEST = MISS_WAITS.at(-1);
const LOCK = 'tabdial-pic-miss'; // held for a read and a write here only; nothing under it takes another lock

export const OWN_MISSES = 'syncPicMiss:own';
export const teamMisses = (id) => `syncPicMiss:team:${id}`;

const read = async (name) => (await chrome.storage.local.get(name))[name];
export const forgetMisses = (name) => locked(LOCK, () => chrome.storage.local.remove(name));

// One fetch's view of a source's record. `space`: whose pictures these are (a record of another sync code is not used).
// `version`: the list's; a new one may come with pictures, so no wait outlasts a minute from then. `always`: the user
// asked, so nothing waits. `current`: whether the source is still in use when the fetch ends.
// Within the fetch, `skip` says which ids not to ask for, and `missed` and `came` what the site answered; `keep`, called
// once at the end, writes that down: a fetch counts at most one miss for a picture, however often it asked.
export async function pictureMisses(name, { space = '', version = 0, always = false, current = async () => true } = {}) {
  const mine = (record) => (record?.space === space && record.ids ? record : { space, version, ids: {} });
  const before = await locked(LOCK, async () => {
    const record = mine(await read(name));
    if (record.version === version) return record;
    const soon = Date.now() + MINUTE;
    for (const entry of Object.values(record.ids)) entry[1] = Math.min(entry[1], soon);
    record.version = version;
    await chrome.storage.local.set({ [name]: record });
    return record;
  });
  const missing = new Set();
  const here = new Set();
  const waits = (id) => {
    const left = (before.ids[id]?.[1] || 0) - Date.now();
    return left > 0 && left <= LONGEST; // further off than any wait: the clock was wrong when it was written
  };
  return {
    skip: (id) => missing.has(id) || (!always && waits(id)),
    missed: (ids) => ids.forEach((id) => missing.add(id)),
    came: (ids) => ids.forEach((id) => here.add(id)),
    keep: async () => {
      if (!missing.size && ![...here].some((id) => before.ids[id])) return;
      await locked(LOCK, async () => {
        if (!(await current())) return;
        const record = mine(await read(name));
        const now = Date.now();
        for (const id of here) delete record.ids[id];
        for (const id of missing) {
          const known = before.ids[id]?.[0] || 0;
          const stored = record.ids[id];
          if (known && !stored) continue; // another page got it meanwhile
          if (stored?.[0] > known) continue; // another page has counted this miss
          record.ids[id] = [known + 1, known ? now + MISS_WAITS[Math.min(known, MISS_WAITS.length) - 1] : now];
        }
        const ids = Object.entries(record.ids);
        if (ids.length > MAX_MISSES) record.ids = Object.fromEntries(ids.sort((a, b) => b[1][1] - a[1][1]).slice(0, MAX_MISSES));
        if (Object.keys(record.ids).length) await chrome.storage.local.set({ [name]: record });
        else await chrome.storage.local.remove(name);
      });
    },
  };
}
