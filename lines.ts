// Exact solving of a single nonogram line (one row or column) by dynamic
// programming. A line's cells are UNKNOWN (0), FILLED (1) or EMPTY (2);
// a clue is the list of block lengths for that line.
//
// solveLine: the forced cells are the intersection of all placements
//   consistent with the cells already known.
// countPlacements: how many such placements there are, capped.
// enumeratePlacements: every such placement, as the start index of each
//   block (only call when the count is known to be small).

export const UNKNOWN = 0;
export const FILLED = 1;
export const EMPTY = 2;

export type Clue = number[];

export interface LineResult {
  ok: boolean;
  forced: Int8Array; // UNKNOWN / FILLED / EMPTY per cell; valid only when ok
}

// Solve one line exactly: the forced cells are the intersection of all
// placements consistent with the cells already known.
export function solveLine(cells: Int8Array, clue: Clue): LineResult {
  const n = cells.length;
  const k = clue.length;
  const stride = k + 1;
  const emptyPrefix = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) emptyPrefix[i + 1] = emptyPrefix[i] + (cells[i] === EMPTY ? 1 : 0);

  // L[i][j]: the first j blocks fit inside the first i cells.
  const L = new Uint8Array((n + 1) * stride);
  L[0] = 1;
  for (let i = 1; i <= n; i++) {
    L[i * stride] = cells[i - 1] !== FILLED && L[(i - 1) * stride] ? 1 : 0;
    for (let j = 1; j <= k; j++) {
      let v = 0;
      if (cells[i - 1] !== FILLED && L[(i - 1) * stride + j]) {
        v = 1; // cell i-1 stays empty
      } else {
        const b = clue[j - 1]!;
        const s = i - b;
        if (s >= 0 && emptyPrefix[i] - emptyPrefix[s] === 0) {
          // Block j-1 occupies cells s..i-1; the cell before it, if any,
          // is the mandatory gap and must not be filled.
          if (s === 0 ? j - 1 === 0 : cells[s - 1] !== FILLED && L[(s - 1) * stride + j - 1]) v = 1;
        }
      }
      L[i * stride + j] = v;
    }
  }
  if (!L[n * stride + k]) return { ok: false, forced: new Int8Array(n) };

  // R[i][j]: blocks j..k-1 fit inside cells i..n-1.
  const R = new Uint8Array((n + 1) * stride);
  R[n * stride + k] = 1;
  for (let i = n - 1; i >= 0; i--) {
    R[i * stride + k] = cells[i] !== FILLED && R[(i + 1) * stride + k] ? 1 : 0;
    for (let j = k - 1; j >= 0; j--) {
      let v = 0;
      if (cells[i] !== FILLED && R[(i + 1) * stride + j]) {
        v = 1; // cell i stays empty
      } else {
        const b = clue[j]!;
        const e = i + b;
        if (e <= n && emptyPrefix[e] - emptyPrefix[i] === 0) {
          if (e === n ? j + 1 === k : cells[e] !== FILLED && R[(e + 1) * stride + j + 1]) v = 1;
        }
      }
      R[i * stride + j] = v;
    }
  }

  const forced = new Int8Array(n);
  // A cell can be empty when some split of the blocks leaves it out.
  const canEmpty = new Uint8Array(n);
  for (let p = 0; p < n; p++) {
    for (let j = 0; j <= k; j++) {
      if (L[p * stride + j] && R[(p + 1) * stride + j]) { canEmpty[p] = 1; break; }
    }
  }
  // A cell can be filled when some block of some consistent placement covers it.
  const canFill = new Uint8Array(n);
  for (let j = 0; j < k; j++) {
    const b = clue[j]!;
    for (let s = 0; s + b <= n; s++) {
      const e = s + b;
      if (emptyPrefix[e] - emptyPrefix[s] !== 0) continue;
      const before = s === 0 ? j === 0 : cells[s - 1] !== FILLED && L[(s - 1) * stride + j];
      if (!before) continue;
      const after = e === n ? j + 1 === k : cells[e] !== FILLED && R[(e + 1) * stride + j + 1];
      if (!after) continue;
      for (let p = s; p < e; p++) canFill[p] = 1;
    }
  }
  for (let p = 0; p < n; p++) {
    if (cells[p] !== UNKNOWN) { forced[p] = cells[p]; continue; }
    const f = canFill[p] === 1;
    const e = canEmpty[p] === 1;
    if (f && !e) forced[p] = FILLED;
    else if (e && !f) forced[p] = EMPTY;
    else if (!f && !e) return { ok: false, forced: new Int8Array(n) };
    else forced[p] = UNKNOWN;
  }
  return { ok: true, forced };
}

// Count the placements of one line consistent with the cells already
// known, stopping at cap (a return of cap means "cap or more").
export function countPlacements(cells: Int8Array, clue: Clue, cap: number): number {
  const n = cells.length;
  const k = clue.length;
  const stride = k + 1;
  const emptyPrefix = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) emptyPrefix[i + 1] = emptyPrefix[i] + (cells[i] === EMPTY ? 1 : 0);
  // C[i][j]: ways to place the first j blocks inside the first i cells.
  const C = new Int32Array((n + 1) * stride);
  C[0] = 1;
  for (let i = 1; i <= n; i++) {
    C[i * stride] = cells[i - 1] !== FILLED ? C[(i - 1) * stride] : 0;
    for (let j = 1; j <= k; j++) {
      let v = cells[i - 1] !== FILLED ? C[(i - 1) * stride + j] : 0;
      const b = clue[j - 1]!;
      const s = i - b;
      if (s >= 0 && emptyPrefix[i] - emptyPrefix[s] === 0) {
        if (s === 0) {
          if (j - 1 === 0) v += 1;
        } else if (cells[s - 1] !== FILLED) {
          v += C[(s - 1) * stride + j - 1];
        }
      }
      C[i * stride + j] = v > cap ? cap : v;
    }
  }
  return C[n * stride + k];
}

// List every placement of one line consistent with the cells already
// known, as the start index of each block, in deterministic order.
// Only call when the count is known to be small.
export function enumeratePlacements(cells: Int8Array, clue: Clue): number[][] {
  const n = cells.length;
  const k = clue.length;
  const out: number[][] = [];
  const starts: number[] = new Array<number>(k).fill(0);
  const filledSuffix = new Int32Array(n + 1);
  for (let i = n - 1; i >= 0; i--) filledSuffix[i] = filledSuffix[i + 1] + (cells[i] === FILLED ? 1 : 0);
  const rec = (j: number, pos: number): void => {
    if (j === k) {
      // pos can be n+1 when the last block ends exactly at the line's
      // end; there are no cells left to check then.
      if (pos >= n || filledSuffix[pos] === 0) out.push(starts.slice());
      return;
    }
    const b = clue[j]!;
    for (let s = pos; s + b <= n; s++) {
      // The gap cells [pos, s) must hold no filled cell; a filled cell
      // there blocks every later start too, so stop.
      if (filledSuffix[pos] - filledSuffix[s] !== 0) break;
      let blocked = false;
      for (let p = s; p < s + b; p++) {
        if (cells[p] === EMPTY) { blocked = true; break; }
      }
      if (blocked) continue;
      // The mandatory gap cell after the block must not be filled.
      if (s + b < n && cells[s + b] === FILLED) continue;
      starts[j] = s;
      rec(j + 1, s + b + 1);
    }
  };
  rec(0, 0);
  return out;
}
