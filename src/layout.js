// How many dials go to a row, and how wide each one is. Settings asks for `columns` dials up to `want` pixels wide:
// that many always, whatever the number of dials, so a dial keeps its place when another is added or deleted. When
// the room is too narrow for them at `want`, they narrow, down to `least` (or `want` when that is less), and only
// then does a row hold fewer. Pure, so the choice is unit-tested without a browser.
export function rowFit(room, columns, want, least, gap) {
  const floor = Math.min(want, least);
  const cols = Math.max(1, Math.min(columns, Math.floor((room + gap) / (floor + gap))));
  return { cols, width: Math.max(floor, Math.min(want, (room - (cols - 1) * gap) / cols)) };
}
// Icon-style dials can be bigger on a bigger screen: 1 up to a 1536-by-864 window, growing to 1.3, whichever of
// the two directions allows. Pure, so it is unit-tested without a browser.
export function screenFit(width, height) {
  return Math.min(1.3, Math.max(1, Math.min(width / 1536, height / 864)));
}
// Clamp a dragged to-do card's share (0..1) inside the viewport with `pad` pixels kept clear on each edge.
export function clampTodoShare(pos, viewport, size, pad = 0) {
  const room = viewport - size - 2 * pad;
  return Math.round(Math.min(1, Math.max(0, room > 0 ? (pos - pad) / room : 0)) * 1000) / 1000;
}
// Which ends of a horizontally scrollable strip overflow, in logical order (`start` = scrolled past the beginning,
// `end` = more hidden ahead). Uses |scrollLeft| so RTL (negative scrollLeft) matches LTR.
export function scrollFadeState(scrollLeft, clientWidth, scrollWidth) {
  if (scrollWidth <= clientWidth + 1) return { start: false, end: false };
  const pos = Math.abs(scrollLeft);
  const max = scrollWidth - clientWidth;
  return { start: pos > 1, end: pos < max - 1 };
}
// Turn a dominant vertical mouse-wheel event into a logical horizontal scroll delta (LTR: + moves toward end;
// RTL: - moves toward end, matching negative scrollLeft). Returns 0 for modifier combos or native horizontal pans.
export function wheelHorizontalDelta(e, { rtl = false, pageWidth = 160 } = {}) {
  if (!e || e.ctrlKey || e.metaKey || e.altKey) return 0;
  const dy = e.deltaY || 0;
  const dx = e.deltaX || 0;
  if (!dy || Math.abs(dy) <= Math.abs(dx)) return 0;
  const px = e.deltaMode === 1 ? dy * 16 : e.deltaMode === 2 ? dy * pageWidth : dy;
  return rtl ? -px : px;
}
// Proportional horizontal auto-scroll step while dragging near the left/right edges of a strip.
export function dragEdgeScrollStep(pointerX, boxLeft, boxRight, edge = 40, maxStep = 14) {
  const width = boxRight - boxLeft;
  if (width <= 0 || edge <= 0 || maxStep <= 0) return 0;
  const zone = Math.min(edge, width / 2);
  if (pointerX >= boxLeft && pointerX < boxLeft + zone) {
    return -Math.max(1, Math.min(maxStep, Math.round((1 - (pointerX - boxLeft) / zone) * maxStep)));
  }
  if (pointerX > boxRight - zone && pointerX <= boxRight) {
    return Math.max(1, Math.min(maxStep, Math.round((1 - (boxRight - pointerX) / zone) * maxStep)));
  }
  return 0;
}
// Physical-key shortcut matchers so non-Latin keyboard layouts still trigger page shortcuts via e.code.
export const isShortcutsHelpKey = (e) => e.key === '?' || e.key === '؟' || Boolean(e.shiftKey && e.code === 'Slash');
export function groupShortcutIndex(e) {
  if (/^[1-9]$/.test(e.key || '')) return Number(e.key) - 1;
  if (!e.shiftKey && /^Digit[1-9]$/.test(e.code || '')) return Number(e.code[5]) - 1;
  return -1;
}
export const isSearchFocusKey = (e) => !isShortcutsHelpKey(e) && groupShortcutIndex(e) < 0 && (e.key === '/' || (!e.shiftKey && e.code === 'Slash'));
export function groupShortcutStep(e) {
  if (e.key === '[') return -1;
  if (e.key === ']') return 1;
  if (!e.shiftKey && e.code === 'BracketLeft') return -1;
  if (!e.shiftKey && e.code === 'BracketRight') return 1;
  return 0;
}
const FORMAT_BY_KEY = { b: 'bold', i: 'italic', u: 'underline' };
const FORMAT_BY_CODE = { KeyB: 'bold', KeyI: 'italic', KeyU: 'underline' };
export function editorFormatCommand(e) {
  if (e.isComposing || e.key === 'Process' || e.keyCode === 229) return '';
  if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return '';
  const key = e.key?.toLowerCase() || '';
  if (FORMAT_BY_KEY[key]) return FORMAT_BY_KEY[key];
  if (/^[a-z]$/.test(key)) return ''; // keep alternative Latin layouts (Dvorak/Workman/Colemak) intact
  return FORMAT_BY_CODE[e.code] || '';
}
