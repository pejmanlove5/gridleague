// Sudoku engine shared by the server and the browser (pure ES module, zero dependencies).
// Supports 4x4 (2x2 boxes), 6x6 (2x3 boxes) and 9x9 (3x3 boxes).
// Grids are plain arrays of integers (0 = empty) or strings of digits ("0" = empty).

export const KINDS = Object.freeze({
  quick: Object.freeze({ n: 4, br: 2, bc: 2, clues: 8 }),
  mini: Object.freeze({ n: 6, br: 2, bc: 3, clues: 15 }),
  classic: Object.freeze({ n: 9, br: 3, bc: 3, clues: 32 }),
});

/** Small, fast, seedable PRNG. Returns a function producing floats in [0, 1). */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

const POP = new Uint8Array(1 << 9);
for (let m = 1; m < POP.length; m++) POP[m] = POP[m >> 1] + (m & 1);

const geoCache = new Map();

/** Precomputed board geometry for a kind: row/col/box index per cell and peer lists. */
export function geometry(kind) {
  const cached = geoCache.get(kind);
  if (cached) return cached;
  const spec = KINDS[kind];
  if (!spec) throw new Error(`unknown puzzle kind: ${kind}`);
  const { n, br, bc } = spec;
  const cells = n * n;
  const boxesAcross = n / bc;
  const row = new Uint8Array(cells);
  const col = new Uint8Array(cells);
  const box = new Uint8Array(cells);
  for (let i = 0; i < cells; i++) {
    row[i] = Math.floor(i / n);
    col[i] = i % n;
    box[i] = Math.floor(row[i] / br) * boxesAcross + Math.floor(col[i] / bc);
  }
  const peers = [];
  for (let i = 0; i < cells; i++) {
    const list = [];
    for (let j = 0; j < cells; j++) {
      if (j !== i && (row[j] === row[i] || col[j] === col[i] || box[j] === box[i])) list.push(j);
    }
    peers.push(list);
  }
  const geo = Object.freeze({ kind, n, br, bc, cells, full: (1 << n) - 1, row, col, box, peers });
  geoCache.set(kind, geo);
  return geo;
}

export function parseGrid(str, kind) {
  const { n, cells } = geometry(kind);
  if (typeof str !== 'string' || str.length !== cells || !/^[0-9]+$/.test(str)) return null;
  const out = new Array(cells);
  for (let i = 0; i < cells; i++) {
    const v = str.charCodeAt(i) - 48;
    if (v > n) return null;
    out[i] = v;
  }
  return out;
}

export function formatGrid(cells) {
  return cells.join('');
}

/**
 * Count solutions (up to `limit`) of a partially filled grid.
 * Returns { count, solution } where solution is the first solution found (array) or null.
 * If `rng` is given, digits are tried in random order (used to generate random full grids).
 */
export function solve(grid, kind, { limit = 2, rng = null } = {}) {
  const geo = geometry(kind);
  const { n, cells, full, row, col, box } = geo;
  const board = Array.isArray(grid) ? grid.slice() : parseGrid(grid, kind);
  if (!board) return { count: 0, solution: null };
  const rows = new Array(n).fill(0);
  const cols = new Array(n).fill(0);
  const boxes = new Array(n).fill(0);
  for (let i = 0; i < cells; i++) {
    const v = board[i];
    if (!v) continue;
    const bit = 1 << (v - 1);
    if ((rows[row[i]] | cols[col[i]] | boxes[box[i]]) & bit) return { count: 0, solution: null };
    rows[row[i]] |= bit;
    cols[col[i]] |= bit;
    boxes[box[i]] |= bit;
  }
  let count = 0;
  let solution = null;

  function rec() {
    let best = -1;
    let bestMask = 0;
    let bestCnt = 99;
    for (let i = 0; i < cells; i++) {
      if (board[i]) continue;
      const mask = full & ~(rows[row[i]] | cols[col[i]] | boxes[box[i]]);
      const cnt = POP[mask];
      if (cnt < bestCnt) {
        best = i;
        bestMask = mask;
        bestCnt = cnt;
        if (cnt <= 1) break;
      }
    }
    if (best === -1) {
      count++;
      if (!solution) solution = board.slice();
      return count >= limit;
    }
    if (bestCnt === 0) return false;
    const digits = [];
    for (let d = 1; d <= n; d++) if (bestMask & (1 << (d - 1))) digits.push(d);
    if (rng) shuffle(digits, rng);
    const r = row[best];
    const c = col[best];
    const b = box[best];
    for (const d of digits) {
      const bit = 1 << (d - 1);
      board[best] = d;
      rows[r] |= bit;
      cols[c] |= bit;
      boxes[b] |= bit;
      const stop = rec();
      board[best] = 0;
      rows[r] &= ~bit;
      cols[c] &= ~bit;
      boxes[b] &= ~bit;
      if (stop) return true;
    }
    return false;
  }

  rec();
  return { count, solution };
}

/**
 * Generate a puzzle with a unique solution, deterministically from `seed`.
 * Returns { puzzle, solution, clues } with puzzle/solution as digit strings.
 */
export function generatePuzzle(kind, seed, { clues: targetClues } = {}) {
  const geo = geometry(kind);
  const rng = mulberry32(seed);
  const target = targetClues ?? KINDS[kind].clues;
  const { solution: full } = solve(new Array(geo.cells).fill(0), kind, { limit: 1, rng });
  const puzzle = full.slice();
  const order = shuffle([...Array(geo.cells).keys()], rng);
  let clues = geo.cells;
  for (const idx of order) {
    if (clues <= target) break;
    const keep = puzzle[idx];
    puzzle[idx] = 0;
    if (solve(puzzle, kind, { limit: 2 }).count === 1) clues--;
    else puzzle[idx] = keep;
  }
  return { puzzle: formatGrid(puzzle), solution: formatGrid(full), clues };
}

/** Indices of cells that break the "no repeated digit in a row/column/box" rule. */
export function conflicts(cells, kind) {
  const { peers } = geometry(kind);
  const bad = new Set();
  for (let i = 0; i < cells.length; i++) {
    if (!cells[i]) continue;
    for (const j of peers[i]) {
      if (cells[j] === cells[i]) {
        bad.add(i);
        bad.add(j);
      }
    }
  }
  return bad;
}

export function isSolved(cells, kind) {
  return cells.every((v) => v > 0) && conflicts(cells, kind).size === 0;
}

/** Bitmask of digits that can still be placed in cell `idx` without an immediate conflict. */
export function candidatesMask(cells, kind, idx) {
  const { peers, full } = geometry(kind);
  let used = 0;
  for (const j of peers[idx]) if (cells[j]) used |= 1 << (cells[j] - 1);
  return full & ~used;
}
