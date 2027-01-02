// Blob URL reference-counted pool and safe local Blob GC (Layer 1).
// Strict DAG: imports only ./idb.js, ../model/crdt.js, ../model/crypto.js.
import { runEntityTx, STORES } from './idb.js';
import { collectReferencedCids } from '../model/crdt.js';
import { dataUrlToBlob, localCidOf } from '../model/crypto.js';

export const BLOB_GC_GRACE_MS = 24 * 3600_000;
export const PROTECTED_FULL_BACKUPS = 7;

const defaultCreateUrl = (blob) => (typeof URL?.createObjectURL === 'function' ? URL.createObjectURL(blob) : '');
const defaultRevokeUrl = (url) => {
  if (url && typeof URL?.revokeObjectURL === 'function') URL.revokeObjectURL(url);
};

export function createBlobUrlPool({ createObjectURL = defaultCreateUrl, revokeObjectURL = defaultRevokeUrl } = {}) {
  const entries = new Map(); // cid -> { url, refs }

  const dropEntry = (cid) => {
    const entry = entries.get(cid);
    if (!entry) return false;
    entries.delete(cid);
    revokeObjectURL(entry.url);
    return true;
  };

  return {
    acquire(cid, blob) {
      if (!cid || typeof cid !== 'string') return '';
      const existing = entries.get(cid);
      if (existing) {
        existing.refs += 1;
        return existing.url;
      }
      if (!blob) return '';
      const url = createObjectURL(blob);
      if (!url) return '';
      entries.set(cid, { url, refs: 1 });
      return url;
    },
    release(cid) {
      const entry = entries.get(cid);
      if (!entry) return false;
      entry.refs -= 1;
      if (entry.refs <= 0) return dropEntry(cid);
      return false;
    },
    retainOnly(activeCidSet) {
      const keep = activeCidSet instanceof Set ? activeCidSet : new Set(activeCidSet || []);
      let revoked = 0;
      for (const cid of [...entries.keys()]) {
        if (!keep.has(cid) && dropEntry(cid)) revoked += 1;
      }
      return revoked;
    },
    revokeAll() {
      let revoked = 0;
      for (const cid of [...entries.keys()]) {
        if (dropEntry(cid)) revoked += 1;
      }
      return revoked;
    },
    has: (cid) => entries.has(cid),
    refCount: (cid) => entries.get(cid)?.refs || 0,
    size: () => entries.size,
  };
}

export async function buildBlobRecord(input, { mime, now = Date.now() } = {}) {
  let blob;
  let bytes;
  if (typeof input === 'string' && /^data:/i.test(input)) {
    blob = dataUrlToBlob(input);
    bytes = new Uint8Array(await blob.arrayBuffer());
  } else if (typeof Blob !== 'undefined' && input instanceof Blob) {
    bytes = new Uint8Array(await input.arrayBuffer());
    blob = mime !== undefined && mime !== input.type ? new Blob([bytes], { type: mime }) : input;
  } else if (input instanceof Uint8Array || ArrayBuffer.isView(input)) {
    bytes = new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    blob = new Blob([bytes], { type: mime || 'application/octet-stream' });
  } else if (input instanceof ArrayBuffer) {
    bytes = new Uint8Array(input);
    blob = new Blob([bytes], { type: mime || 'application/octet-stream' });
  } else {
    throw new TypeError('Unsupported blob input');
  }
  const cid = await localCidOf(bytes);
  return {
    cid,
    record: {
      cid,
      blob,
      size: bytes.byteLength,
      mime: blob.type || mime || 'application/octet-stream',
      createdAt: now,
      unreferencedAt: 0,
    },
  };
}

function addCidValue(out, v) {
  if (typeof v === 'string' && v.length > 0) {
    out.add(v.startsWith('blob:') ? v.slice(5) : v);
  }
}

function collectTeamEntityCids(entities, out) {
  const walkItems = (items) => {
    for (const it of items || []) {
      if (!it || typeof it !== 'object') continue;
      if (Array.isArray(it.dials)) walkItems(it.dials);
      else {
        addCidValue(out, it.thumb?.cid ?? it.thumb?.v?.cid);
        addCidValue(out, it.siteIcon?.cid ?? it.siteIcon?.v?.cid);
      }
    }
  };
  for (const [key, ent] of Object.entries(entities || {})) {
    if (!key.startsWith('team:') || !ent || typeof ent !== 'object') continue;
    for (const g of ent.groups || []) walkItems(g?.dials);
    if (Array.isArray(ent.cids)) for (const c of ent.cids) addCidValue(out, c);
  }
}

function collectBackupRootCids(backupsMap, out) {
  const records = Object.values(backupsMap || {});
  const dailyFull = [];
  for (const rec of records) {
    if (!rec || typeof rec !== 'object') continue;
    if (rec.key === 'before-restore' || rec.day === 'before-restore') {
      if (rec.entities) for (const c of collectReferencedCids(rec.entities)) out.add(c);
      if (Array.isArray(rec.cids)) for (const c of rec.cids) addCidValue(out, c);
    } else if (!rec.slim) {
      dailyFull.push(rec);
    }
  }
  dailyFull.sort((a, b) => String(b.day || b.key || '').localeCompare(String(a.day || a.key || '')) || (b.createdAt || 0) - (a.createdAt || 0));
  for (const rec of dailyFull.slice(0, PROTECTED_FULL_BACKUPS)) {
    if (rec.entities) for (const c of collectReferencedCids(rec.entities)) out.add(c);
    if (Array.isArray(rec.cids)) for (const c of rec.cids) addCidValue(out, c);
  }
}

function collectUndoRootCids(undoStack, out) {
  if (!Array.isArray(undoStack)) return;
  for (const entry of undoStack) {
    if (!entry || typeof entry !== 'object') continue;
    if (Array.isArray(entry.cids)) for (const c of entry.cids) addCidValue(out, c);
    if (Array.isArray(entry.referencedCids)) for (const c of entry.referencedCids) addCidValue(out, c);
    for (const item of entry.entries || []) {
      const pair = {};
      if (item?.before && item?.key) pair[item.key] = item.before;
      if (Object.keys(pair).length) for (const c of collectReferencedCids(pair)) out.add(c);
      const afterPair = {};
      if (item?.after && item?.key) afterPair[item.key] = item.after;
      if (Object.keys(afterPair).length) for (const c of collectReferencedCids(afterPair)) out.add(c);
    }
  }
}

export function buildGcRootSet({ entities, backups, undoStack, teamCids = [], pendingUploadCids = [] }) {
  const roots = collectReferencedCids(entities || {});
  collectTeamEntityCids(entities, roots);
  collectBackupRootCids(backups, roots);
  collectUndoRootCids(undoStack, roots);
  for (const c of teamCids || []) addCidValue(roots, c);
  for (const c of pendingUploadCids || []) addCidValue(roots, c);
  return roots;
}

/**
 * Single-transaction local Blob GC.
 * Never deletes by createdAt: only blobs absent from the complete root set for >= 24h (`unreferencedAt`)
 * are physically removed after re-checking root membership inside the same transaction.
 */
export async function runLocalBlobGc({
  now = Date.now(),
  teamCids = [],
  pendingUploadCids = [],
  graceMs = BLOB_GC_GRACE_MS,
} = {}) {
  const { result } = await runEntityTx(
    [STORES.entities, STORES.blobs, STORES.backups, STORES.meta],
    (ctx) => {
      const roots = buildGcRootSet({
        entities: ctx.entities,
        backups: ctx.backups,
        undoStack: ctx.meta.undoStack,
        teamCids,
        pendingUploadCids,
      });
      let kept = 0;
      let marked = 0;
      let grace = 0;
      const deletedCids = [];
      for (const [cid, rec] of Object.entries(ctx.blobs)) {
        if (roots.has(cid)) {
          kept += 1;
          if (rec.unreferencedAt) {
            ctx.putBlob({ ...rec, unreferencedAt: 0 });
          }
          continue;
        }
        const unrefAt = Number.isFinite(rec.unreferencedAt) && rec.unreferencedAt > 0 ? rec.unreferencedAt : 0;
        if (!unrefAt) {
          ctx.putBlob({ ...rec, unreferencedAt: now });
          marked += 1;
        } else if (now - unrefAt >= graceMs && !roots.has(cid)) {
          ctx.deleteBlob(cid);
          deletedCids.push(cid);
        } else {
          grace += 1;
        }
      }
      return {
        kept,
        marked,
        grace,
        deleted: deletedCids.length,
        deletedCids,
        rootCount: roots.size,
      };
    },
    { allEntities: true, allBlobs: true, allBackups: true, metaKeys: ['undoStack'] },
  );
  return result;
}
