// Minimal QR Code encoder (ISO/IEC 18004): byte mode, error correction level M, automatic versions 1–10.
// Zero dependencies; outputs a boolean matrix or a crisp single-path SVG data URL with a 4-module quiet zone.

// Per version (1..10), Level M: [ecBytesPerBlock, group1Blocks, group1DataBytes, group2Blocks, group2DataBytes]
const VERSION_SPEC_M = [
  null,
  [10, 1, 16, 0, 0], // v1: 14 byte max
  [16, 1, 28, 0, 0], // v2: 26 byte max
  [26, 1, 44, 0, 0], // v3: 42 byte max
  [18, 2, 32, 0, 0], // v4: 62 byte max
  [24, 2, 43, 0, 0], // v5: 84 byte max
  [16, 4, 27, 0, 0], // v6: 106 byte max
  [18, 4, 31, 0, 0], // v7: 122 byte max
  [22, 2, 38, 2, 39], // v8: 152 byte max
  [22, 3, 36, 2, 37], // v9: 180 byte max
  [26, 4, 43, 1, 44], // v10: 213 byte max
];

const ALIGNMENT = [
  null,
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

// GF(256) with primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11d)
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = x;
  EXP[i + 255] = x;
  LOG[x] = i;
  x <<= 1;
  if (x & 0x100) x ^= 0x11d;
}
const gfMul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

function rsGenerator(degree) {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const root = EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data, ecLen) {
  const gen = rsGenerator(ecLen);
  const rem = new Uint8Array(ecLen);
  for (const byte of data) {
    const factor = byte ^ rem[0];
    rem.copyWithin(0, 1);
    rem[ecLen - 1] = 0;
    if (factor) {
      for (let j = 0; j < ecLen; j++) rem[j] ^= gfMul(gen[j + 1], factor);
    }
  }
  return rem;
}

function pushBits(out, val, len) {
  for (let i = len - 1; i >= 0; i--) out.push((val >>> i) & 1);
}

function chooseVersion(byteLen) {
  for (let v = 1; v < VERSION_SPEC_M.length; v++) {
    const [, g1b, g1d, g2b, g2d] = VERSION_SPEC_M[v];
    const totalData = g1b * g1d + g2b * g2d;
    const countBits = v <= 9 ? 8 : 16;
    const maxBytes = Math.floor((totalData * 8 - 4 - countBits) / 8);
    if (byteLen <= maxBytes) return v;
  }
  throw new RangeError(`QR input too long (${byteLen} bytes; max 213 at Level M v10)`);
}

function buildCodewords(bytes, version) {
  const [ecLen, g1b, g1d, g2b, g2d] = VERSION_SPEC_M[version];
  const totalData = g1b * g1d + g2b * g2d;
  const bits = [];
  pushBits(bits, 0b0100, 4); // byte mode
  pushBits(bits, bytes.length, version <= 9 ? 8 : 16);
  for (const b of bytes) pushBits(bits, b, 8);
  const capacity = totalData * 8;
  pushBits(bits, 0, Math.min(4, capacity - bits.length)); // terminator
  while (bits.length % 8) bits.push(0);
  const data = new Uint8Array(totalData);
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let b = 0; b < 8; b++) byte = (byte << 1) | bits[i + b];
    data[i / 8] = byte;
  }
  const pads = [0xec, 0x11];
  for (let i = bits.length / 8, p = 0; i < totalData; i++, p ^= 1) data[i] = pads[p];

  const dataBlocks = [];
  const ecBlocks = [];
  let offset = 0;
  for (let i = 0; i < g1b; i++) {
    const blk = data.subarray(offset, offset + g1d);
    dataBlocks.push(blk);
    ecBlocks.push(rsRemainder(blk, ecLen));
    offset += g1d;
  }
  for (let i = 0; i < g2b; i++) {
    const blk = data.subarray(offset, offset + g2d);
    dataBlocks.push(blk);
    ecBlocks.push(rsRemainder(blk, ecLen));
    offset += g2d;
  }

  const out = [];
  const maxDataLen = Math.max(g1d, g2d);
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of dataBlocks) if (i < blk.length) out.push(blk[i]);
  }
  for (let i = 0; i < ecLen; i++) {
    for (const blk of ecBlocks) out.push(blk[i]);
  }
  return out;
}

const maskBit = (mask, r, c) => {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return false;
  }
};

function bchFormat(ecBits, mask) {
  const data = (ecBits << 3) | mask;
  let rem = data << 10;
  for (let i = 14; i >= 10; i--) {
    if ((rem >>> i) & 1) rem ^= 0x537 << (i - 10);
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function bchVersion(version) {
  let rem = version << 12;
  for (let i = 17; i >= 12; i--) {
    if ((rem >>> i) & 1) rem ^= 0x1f25 << (i - 12);
  }
  return (version << 12) | rem;
}

function createTemplate(version) {
  const size = 17 + version * 4;
  const grid = Array.from({ length: size }, () => new Uint8Array(size));
  const reserved = Array.from({ length: size }, () => new Uint8Array(size));
  const set = (r, c, dark) => {
    grid[r][c] = dark ? 1 : 0;
    reserved[r][c] = 1;
  };
  const finder = (top, left) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const rr = top + r;
        const cc = left + c;
        if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue;
        const onOuter = r === 0 || r === 6 || c === 0 || c === 6;
        const inCore = r >= 2 && r <= 4 && c >= 2 && c <= 4;
        const inside = r >= 0 && r <= 6 && c >= 0 && c <= 6;
        set(rr, cc, inside && (onOuter || inCore));
      }
    }
  };
  finder(0, 0);
  finder(0, size - 7);
  finder(size - 7, 0);

  for (let i = 8; i < size - 8; i++) {
    if (!reserved[6][i]) set(6, i, i % 2 === 0);
    if (!reserved[i][6]) set(i, 6, i % 2 === 0);
  }

  const pos = ALIGNMENT[version];
  for (const r of pos) {
    for (const c of pos) {
      // Skip only the three finder corners; alignment patterns centered on timing lines (v7+) must still be drawn.
      if ((r <= 8 && c <= 8) || (r <= 8 && c >= size - 8) || (r >= size - 8 && c <= 8)) continue;
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          set(r + dr, c + dc, dist === 2 || dist === 0);
        }
      }
    }
  }

  // Reserve format info cells and dark module
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      reserved[8][i] = 1;
      reserved[i][8] = 1;
    }
  }
  for (let i = 0; i < 8; i++) reserved[8][size - 1 - i] = 1;
  for (let i = 0; i < 7; i++) reserved[size - 1 - i][8] = 1;
  set(size - 8, 8, true);

  if (version >= 7) {
    const vInfo = bchVersion(version);
    for (let i = 0; i < 18; i++) {
      const bit = Boolean((vInfo >>> i) & 1);
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      set(a, b, bit);
      set(b, a, bit);
    }
  }

  return { size, grid, reserved };
}

function drawFormat(grid, size, mask) {
  const fmt = bchFormat(0b00, mask); // EC level M = 00
  const bit = (i) => (fmt >>> i) & 1;
  // Top-left copy
  for (let i = 0; i <= 5; i++) grid[8][i] = bit(14 - i);
  grid[8][7] = bit(8);
  grid[8][8] = bit(7);
  grid[7][8] = bit(6);
  for (let i = 0; i <= 5; i++) grid[5 - i][8] = bit(5 - i);
  // Split copy (bottom-left vertical, top-right horizontal)
  for (let i = 0; i <= 6; i++) grid[size - 1 - i][8] = bit(14 - i);
  for (let i = 0; i <= 7; i++) grid[8][size - 8 + i] = bit(7 - i);
}

function penaltyOf(grid, size) {
  let score = 0;
  // Rule 1: runs of 5+ identical modules in rows and columns
  const checkRuns = (get) => {
    for (let a = 0; a < size; a++) {
      let run = 1;
      for (let b = 1; b < size; b++) {
        if (get(a, b) === get(a, b - 1)) run++;
        else {
          if (run >= 5) score += 3 + (run - 5);
          run = 1;
        }
      }
      if (run >= 5) score += 3 + (run - 5);
    }
  };
  checkRuns((r, c) => grid[r][c]);
  checkRuns((c, r) => grid[r][c]);

  // Rule 2: 2x2 blocks
  for (let r = 0; r < size - 1; r++) {
    for (let c = 0; c < size - 1; c++) {
      const v = grid[r][c];
      if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) score += 3;
    }
  }

  // Rule 3: finder-like 1:1:3:1:1 patterns with 4 light modules on either side
  const matchPattern = (line) => {
    for (let i = 0; i <= size - 11; i++) {
      const a = line[i] === 1 && line[i + 1] === 0 && line[i + 2] === 1 && line[i + 3] === 1 && line[i + 4] === 1
        && line[i + 5] === 0 && line[i + 6] === 1 && line[i + 7] === 0 && line[i + 8] === 0 && line[i + 9] === 0 && line[i + 10] === 0;
      const b = line[i] === 0 && line[i + 1] === 0 && line[i + 2] === 0 && line[i + 3] === 0 && line[i + 4] === 1
        && line[i + 5] === 0 && line[i + 6] === 1 && line[i + 7] === 1 && line[i + 8] === 1 && line[i + 9] === 0 && line[i + 10] === 1;
      if (a || b) score += 40;
    }
  };
  for (let r = 0; r < size; r++) matchPattern(grid[r]);
  const col = new Uint8Array(size);
  for (let c = 0; c < size; c++) {
    for (let r = 0; r < size; r++) col[r] = grid[r][c];
    matchPattern(col);
  }

  // Rule 4: dark module balance
  let dark = 0;
  for (let r = 0; r < size; r++) for (let c = 0; c < size; c++) dark += grid[r][c];
  const pct = (dark * 100) / (size * size);
  const prev5 = Math.abs(Math.floor(pct / 5) * 5 - 50) / 5;
  const next5 = Math.abs(Math.ceil(pct / 5) * 5 - 50) / 5;
  score += Math.min(prev5, next5) * 10;
  return score;
}

/**
 * Encode UTF-8 text into a Level M QR code matrix using byte mode.
 * @returns {{ version: number, size: number, modules: Uint8Array[] }}
 */
export function encodeQr(text) {
  const bytes = new TextEncoder().encode(String(text));
  const version = chooseVersion(bytes.length);
  const codewords = buildCodewords(bytes, version);
  const { size, grid: base, reserved } = createTemplate(version);

  // Place data bits in upward/downward 2-column zigzags from bottom-right
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;
  for (let col = size - 1; col > 0; col -= 2) {
    if (col === 6) col--; // skip vertical timing pattern
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (reserved[r][c]) continue;
        const bit = bitIdx < totalBits ? (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1 : 0;
        base[r][c] = bit;
        bitIdx++;
      }
    }
    upward = !upward;
  }

  let best = null;
  let bestScore = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    const grid = base.map((row) => new Uint8Array(row));
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (!reserved[r][c] && maskBit(mask, r, c)) grid[r][c] ^= 1;
      }
    }
    drawFormat(grid, size, mask);
    const score = penaltyOf(grid, size);
    if (score < bestScore) {
      bestScore = score;
      best = grid;
    }
  }
  return { version, size, modules: best };
}

export function qrSvg(text, { margin = 4, dark = '#111827', light = '#ffffff' } = {}) {
  const { size, modules } = encodeQr(text);
  const total = size + margin * 2;
  const parts = [];
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (modules[r][c]) parts.push(`M${c + margin},${r + margin}h1v1h-1z`);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" fill="${light}"/><path d="${parts.join('')}" fill="${dark}"/></svg>`;
}

export const qrDataUrl = (text, opts) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSvg(text, opts))}`;
