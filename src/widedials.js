// Pure helpers for enlarging dials (settings.wideDials). Zero DOM, unit-tested in Node.
export const MAX_WIDE_DIALS = 24;
const MAX_ID_LEN = 64;

export function validWideDials(value) {
  return Array.isArray(value)
    && value.length <= MAX_WIDE_DIALS
    && value.every((id) => typeof id === 'string' && id.length > 0 && id.length <= MAX_ID_LEN);
}

export function wideDialSet(wideDials) {
  if (!Array.isArray(wideDials)) return new Set();
  const out = new Set();
  for (const id of wideDials) {
    if (typeof id === 'string' && id.length > 0 && id.length <= MAX_ID_LEN && out.size < MAX_WIDE_DIALS) out.add(id);
  }
  return out;
}

export function cleanWideDials(wideDials, existingIds) {
  const known = existingIds instanceof Set ? existingIds : new Set(existingIds);
  const out = [];
  const seen = new Set();
  for (const id of Array.isArray(wideDials) ? wideDials : []) {
    if (typeof id !== 'string' || !id || id.length > MAX_ID_LEN) continue;
    if (seen.has(id) || !known.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= MAX_WIDE_DIALS) break;
  }
  return out;
}

export function toggleWideDial(wideDials, id, existingIds) {
  const cleaned = cleanWideDials(wideDials, existingIds);
  if (cleaned.includes(id)) {
    return { next: cleaned.filter((x) => x !== id), changed: true, widened: false, limitReached: false };
  }
  if (cleaned.length >= MAX_WIDE_DIALS) {
    return { next: cleaned, changed: false, widened: false, limitReached: true };
  }
  return { next: [...cleaned, id], changed: true, widened: true, limitReached: false };
}

export function isWideAllowed({ inFolder = false, fixed = false, onBoard = false } = {}) {
  return !inFolder && !fixed && !onBoard;
}
