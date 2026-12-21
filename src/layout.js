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
