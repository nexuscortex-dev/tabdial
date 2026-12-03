// The icon grid reads best in whole rows: when the last row would hold only a few tiles, use fewer columns so the
// tiles spread over the rows instead. Pure, so the choice is unit-tested without a browser.
export function balancedColumns(n, cols) {
  if (n <= cols) return cols;
  const rows = Math.ceil(n / cols);
  const last = n - (rows - 1) * cols;
  return last < Math.ceil(cols / 2) ? Math.ceil(n / rows) : cols;
}
// Icon-style dials can be bigger on a bigger screen: 1 up to a 1536-by-864 window, growing to 1.3, whichever of
// the two directions allows. Pure, so it is unit-tested without a browser.
export function screenFit(width, height) {
  return Math.min(1.3, Math.max(1, Math.min(width / 1536, height / 864)));
}
