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
