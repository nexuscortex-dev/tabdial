import { dialsOf, hostOf, ownGroups, urlKey } from './merge.js';
import { folderOf } from './sort.js';
import { packFor } from './sitepack.js';
import { locate } from './select.js';

const UNREAD_COUNT = /^(?:\(\d+\+?\)|\[\d+\+?\])\s*/;
const TITLE_SPLIT = /(?: - | \| | — | – | :: | · |｜)/;
const cleanSpace = (text) => String(text || '').replace(/\s+/g, ' ').trim();
const compact = (text) => String(text || '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

const entriesOf = (state) => ownGroups(state?.groups || []).flatMap((group) => dialsOf(group).map((dial) => ({
  dial,
  groupId: group.id,
  groupName: group.name,
  folderPath: folderOf(group, dial.id),
})));

export function findDuplicates(state) {
  const byKey = new Map();
  for (const entry of entriesOf(state)) {
    const key = urlKey(entry.dial.url);
    if (!byKey.has(key)) byKey.set(key, []);
    byKey.get(key).push(entry);
  }
  const out = [];
  for (const [key, copies] of byKey) {
    if (copies.length < 2) continue;
    const pictured = copies.findIndex(({ dial }) => dial.image || dial.icon);
    const keepAt = pictured >= 0 ? pictured : 0;
    out.push({
      url: copies[0].dial.url,
      key,
      keep: copies[keepAt],
      duplicates: copies.filter((_, index) => index !== keepAt),
    });
  }
  return out;
}

const domainTitle = (title, url) => {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
    const text = title.toLowerCase().replace(/\/+$/, '');
    return text === host || text === `www.${host}` || text === parsed.host.toLowerCase() || text === parsed.href.toLowerCase().replace(/\/+$/, '');
  } catch {
    return false;
  }
};

const packTitleWanted = (title, url) => !title || title.length > 22 || UNREAD_COUNT.test(title) || domainTitle(title, url) || TITLE_SPLIT.test(title);

const hostNames = (url) => {
  const host = hostOf(url).toLowerCase();
  if (!host || host === String(url).toLowerCase()) return new Set();
  const labels = host.split('.');
  return new Set([compact(host), ...labels.slice(0, -1).map(compact)].filter(Boolean));
};

const siteTail = (part, url) => {
  const text = compact(part);
  if (!text) return false;
  const names = hostNames(url);
  return names.has(text) || [...names].some((name) => name.length >= 4 && (text.startsWith(name) || text.endsWith(name)));
};

const pickPart = (parts, whole, url) => {
  if (parts.length < 2) return '';
  const tail = parts.at(-1);
  if (!siteTail(tail, url) && tail.length <= 22) return '';
  return parts.slice(0, -1).find((part) => part.length >= 2 && part.length <= 40 && whole.length - part.length >= 4) || '';
};

const shorten = (title) => {
  if (title.length <= 48) return title;
  const cut = title.slice(0, 40);
  const space = cut.lastIndexOf(' ');
  return (space >= 12 ? cut.slice(0, space) : cut).replace(/[\s.,;:!?—–-]+$/, '');
};

const plainTitle = (title, url) => {
  const whole = cleanSpace(title.replace(UNREAD_COUNT, ''));
  if (!whole) return whole;
  const parts = whole.split(TITLE_SPLIT).map(cleanSpace).filter(Boolean);
  const picked = pickPart(parts, whole, url);
  return cleanSpace(picked || shorten(whole));
};

export function cleanTitle(dial, lang) {
  const original = String(dial?.title ?? '');
  const before = original.trim();
  const pack = dial?.url ? packFor(dial.url, lang) : null;
  if (pack && packTitleWanted(before, dial.url)) return pack.name === before ? original : pack.name;
  const after = plainTitle(before, dial?.url || '');
  return after === before ? original : after;
}

export function findMessyTitles(state, lang) {
  return entriesOf(state).flatMap((entry) => {
    const before = String(entry.dial.title ?? '');
    const after = cleanTitle(entry.dial, lang);
    return after && after !== before ? [{ ...entry, before, after }] : [];
  });
}

const ownDial = (state, dialId) => {
  const at = state?.groups && locate(state, dialId);
  const item = at?.list[at.index];
  return at && !at.group.team && item && !item.dials ? item : null;
};

export function applyTitleRenames(state, edits) {
  const record = { kind: 'renameTitles', items: [] };
  const planned = new Set();
  for (const edit of edits || []) {
    if (!edit || planned.has(edit.dialId) || typeof edit.title !== 'string') continue;
    planned.add(edit.dialId);
    const dial = ownDial(state, edit.dialId);
    if (!dial) continue;
    const before = dial.title;
    if (before === edit.title) continue;
    dial.title = edit.title;
    record.items.push({ id: dial.id, before, after: edit.title });
  }
  return { record, changedCount: record.items.length };
}

export function undoTitleRenames(state, record) {
  if (record?.kind !== 'renameTitles' || !Array.isArray(record.items)) return false;
  let changed = false;
  for (const item of record.items) {
    const dial = ownDial(state, item?.id);
    if (!dial) continue;
    const before = item.before;
    const current = dial.title;
    if (current === before) continue;
    dial.title = before;
    changed = true;
  }
  return changed;
}

export function planTitleRenames(state, edits) {
  const items = [];
  const ops = [];
  const planned = new Set();
  for (const edit of edits || []) {
    if (!edit || planned.has(edit.dialId) || typeof edit.title !== 'string') continue;
    planned.add(edit.dialId);
    const dial = ownDial(state, edit.dialId);
    if (!dial || dial.title === edit.title) continue;
    items.push({ id: dial.id, before: dial.title, after: edit.title });
    ops.push({ kind: 'dial', id: dial.id, title: edit.title });
  }
  return { ops, items, changedCount: items.length };
}

const classify = (status) => {
  if (status >= 200 && status < 400) return { ok: true, status };
  if (status === 401 || status === 403 || status === 429) return { ok: true, status, restricted: true };
  if (status === 404 || status === 410 || status >= 500) return { ok: false, status, reason: 'http' };
  return { ok: true, status };
};

const timedOut = (error) => error?.name === 'TimeoutError' || error?.name === 'AbortError';

export async function checkLink(url, fetchImpl = fetch, timeoutMs = 8000) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: true, skipped: true };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return { ok: true, skipped: true };
  const signal = AbortSignal.timeout(timeoutMs);
  const init = (method) => ({ method, credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'follow', signal });
  try {
    let res = await fetchImpl(url, init('HEAD'));
    if (res?.status === 405 || res?.status === 501 || res?.status === 403) {
      res = await fetchImpl(url, init('GET'));
      try {
        res?.body?.cancel?.()?.catch?.(() => {});
      } catch {}
    }
    if (typeof res?.status !== 'number') return { ok: false, status: 0, reason: 'network' };
    return classify(res.status);
  } catch (error) {
    if (timedOut(error)) return { ok: false, status: 0, reason: 'timeout' };
    return { ok: false, status: 0, reason: 'network' };
  }
}

export async function checkLinks(items, { probe = checkLink, concurrency = 5, onProgress, signal } = {}) {
  const entries = (items || []).map((item, index) => ({ ...item, index }));
  const jobs = [];
  const byKey = new Map();
  for (const entry of entries) {
    const url = String(entry.dial?.url ?? '');
    const key = urlKey(url);
    if (!byKey.has(key)) {
      const job = { url, items: [] };
      byKey.set(key, job);
      jobs.push(job);
    }
    byKey.get(key).items.push(entry);
  }
  if (signal?.aborted) return { broken: [], checked: 0, cancelled: true };

  const total = jobs.length;
  const broken = [];
  let checked = 0;
  let brokenCount = 0;
  let cursor = 0;
  const limit = Math.max(1, Math.floor(Number.isFinite(concurrency) ? concurrency : 5));
  let onAbort = null;
  const cancellation = signal && new Promise((resolve) => {
    onAbort = resolve;
    signal.addEventListener('abort', resolve, { once: true });
  });

  const worker = async () => {
    while (!signal?.aborted) {
      const job = jobs[cursor];
      cursor++;
      if (!job) return;
      let result;
      try {
        const pending = probe(job.url);
        result = cancellation ? await Promise.race([pending, cancellation]) : await pending;
      } catch {
        result = { ok: false, status: 0, reason: 'network' };
      }
      if (signal?.aborted) return;
      if (!result?.ok) {
        for (const entry of job.items) {
          brokenCount++;
          broken.push({
            dial: entry.dial,
            groupId: entry.groupId,
            groupName: entry.groupName,
            folderPath: entry.folderPath,
            status: typeof result?.status === 'number' ? result.status : 0,
            reason: result?.reason || 'network',
            index: entry.index,
          });
        }
      }
      checked++;
      try {
        onProgress?.({ done: checked, total, broken: brokenCount });
      } catch {}
    }
  };

  await Promise.all(Array.from({ length: Math.min(limit, jobs.length) }, () => worker()));
  if (signal && onAbort) signal.removeEventListener('abort', onAbort);

  return {
    broken: broken.sort((a, b) => a.index - b.index).map(({ index, ...item }) => item),
    checked,
    cancelled: Boolean(signal?.aborted),
  };
}
