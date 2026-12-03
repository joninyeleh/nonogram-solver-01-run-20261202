// Nonogram solver: exact line solving by dynamic programming plus
// backtracking search over whole-line placements.
//
// Input:  /input/<id>/puzzle.txt  (or $MAKEFUN_INPUT_DIR)
// Output: /output/<id>/solution.txt (or $MAKEFUN_OUTPUT_DIR)
//
// A puzzle file holds "<width> <height>", then one line of block lengths
// per row, top to bottom, then one per column, left to right; an empty
// clue is written "0". A solution is one line per row of '#' (filled)
// and '.' (empty).
//
// Method
// ------
// Each cell is UNKNOWN, FILLED or EMPTY. A line (one row or column) is
// solved exactly: two dynamic programs table, for every prefix, which
// block counts fit, and for every suffix likewise; a cell can be filled
// exactly when some block of some consistent placement covers it, and
// can be empty exactly when some consistent placement leaves it out.
// Cells that can only be one way are forced. Lines are re-solved until
// no line changes any cell (propagation to a fixed point).
//
// When propagation stalls with cells still unknown, the search branches
// on the line with the fewest consistent placements: if it has few, each
// placement is tried in turn; otherwise a single cell of that line is
// tried filled, then empty. Every branch propagates again, so the search
// stays small. Branching order is fixed, so two runs write the same
// bytes. Work is budgeted by counted search nodes and line solves,
// never by the clock, so a harder set cannot make the program time out:
// a puzzle whose budget runs out is answered with its best partial grid
// instead (unknown cells written as empty, still in the stated format).
//
// Only Node's built-in modules are used; there is no network access and
// no randomness.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  EMPTY,
  FILLED,
  UNKNOWN,
  countPlacements,
  enumeratePlacements,
  solveLine,
  type Clue,
} from './lines.ts';

interface Puzzle {
  width: number;
  height: number;
  rows: Clue[];
  cols: Clue[];
}

function parsePuzzle(text: string): Puzzle {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0]!.trim().split(/\s+/).map(Number);
  const clue = (line: string | undefined): Clue => {
    const t = (line ?? '').trim();
    if (t === '' || t === '0') return [];
    return t.split(/\s+/).map(Number);
  };
  const rows: Clue[] = [];
  for (let y = 0; y < height; y++) rows.push(clue(lines[1 + y]));
  const cols: Clue[] = [];
  for (let x = 0; x < width; x++) cols.push(clue(lines[1 + height + x]));
  return { width: width!, height: height!, rows, cols };
}

// ---------------------------------------------------------------------------
// Whole-puzzle propagation + search
// ---------------------------------------------------------------------------

// Work budget for one puzzle, counted in work units, never in time:
// nodes are search branches taken, lineSolves are lines solved or
// counted. Both are reset per puzzle, so a hard puzzle cannot starve
// the rest of the set or push the run past its wall budget.
interface Budget {
  nodes: number;
  lineSolves: number;
}

// Search nodes and line solves allowed per puzzle.
const NODES_PER_PUZZLE = 20000;
const LINE_SOLVES_PER_PUZZLE = 120000;

type PropStatus = 'solved' | 'stuck' | 'contradiction' | 'budget';

class Solver {
  puzzle: Puzzle;
  grid: Int8Array;
  rowQueue: number[] = [];
  colQueue: number[] = [];
  inRowQueue: Uint8Array;
  inColQueue: Uint8Array;
  rowUnknown: Int32Array;
  colUnknown: Int32Array;
  scratch: Int8Array;

  constructor(puzzle: Puzzle, grid?: Int8Array) {
    this.puzzle = puzzle;
    this.grid = grid ?? new Int8Array(puzzle.width * puzzle.height);
    this.inRowQueue = new Uint8Array(puzzle.height);
    this.inColQueue = new Uint8Array(puzzle.width);
    this.rowUnknown = new Int32Array(puzzle.height).fill(puzzle.width);
    this.colUnknown = new Int32Array(puzzle.width).fill(puzzle.height);
    this.scratch = new Int8Array(Math.max(puzzle.width, puzzle.height));
    if (!grid) {
      for (let y = 0; y < puzzle.height; y++) this.pushRow(y);
      for (let x = 0; x < puzzle.width; x++) this.pushCol(x);
    }
  }

  clone(): Solver {
    const s = new Solver(this.puzzle, this.grid.slice());
    s.rowQueue = this.rowQueue.slice();
    s.colQueue = this.colQueue.slice();
    s.inRowQueue = this.inRowQueue.slice();
    s.inColQueue = this.inColQueue.slice();
    s.rowUnknown = this.rowUnknown.slice();
    s.colUnknown = this.colUnknown.slice();
    return s;
  }

  // Recompute the unknown counters from the grid (after a wholesale copy).
  recountUnknown(): void {
    const { width: W, height: H } = this.puzzle;
    this.rowUnknown.fill(0);
    this.colUnknown.fill(0);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (this.grid[y * W + x] === UNKNOWN) {
          this.rowUnknown[y]++;
          this.colUnknown[x]++;
        }
      }
    }
  }

  pushRow(y: number): void {
    if (!this.inRowQueue[y]) { this.inRowQueue[y] = 1; this.rowQueue.push(y); }
  }

  pushCol(x: number): void {
    if (!this.inColQueue[x]) { this.inColQueue[x] = 1; this.colQueue.push(x); }
  }

  // Set one cell and mark its lines dirty. Returns false when the cell
  // is already known to the other value (a contradiction).
  setCell(y: number, x: number, value: number): boolean {
    const at = y * this.puzzle.width + x;
    const cur = this.grid[at]!;
    if (cur === UNKNOWN) {
      this.grid[at] = value;
      this.rowUnknown[y]--;
      this.colUnknown[x]--;
      this.pushRow(y);
      this.pushCol(x);
      return true;
    }
    return cur === value;
  }

  // Apply one line's forced cells; returns false on contradiction.
  private applyLine(isRow: boolean, index: number, forced: Int8Array): boolean {
    for (let p = 0; p < forced.length; p++) {
      const v = forced[p]!;
      if (v === UNKNOWN) continue;
      const y = isRow ? index : p;
      const x = isRow ? p : index;
      if (!this.setCell(y, x, v)) return false;
    }
    return true;
  }

  private solveRow(y: number, budget: Budget): 'ok' | 'contradiction' | 'budget' {
    if (budget.lineSolves <= 0) return 'budget';
    budget.lineSolves--;
    const { width: W } = this.puzzle;
    const cells = this.scratch.subarray(0, W);
    for (let x = 0; x < W; x++) cells[x] = this.grid[y * W + x]!;
    const r = solveLine(cells, this.puzzle.rows[y]!);
    if (!r.ok) return 'contradiction';
    return this.applyLine(true, y, r.forced) ? 'ok' : 'contradiction';
  }

  private solveCol(x: number, budget: Budget): 'ok' | 'contradiction' | 'budget' {
    if (budget.lineSolves <= 0) return 'budget';
    budget.lineSolves--;
    const { width: W, height: H } = this.puzzle;
    const cells = this.scratch.subarray(0, H);
    for (let y = 0; y < H; y++) cells[y] = this.grid[y * W + x]!;
    const r = solveLine(cells, this.puzzle.cols[x]!);
    if (!r.ok) return 'contradiction';
    return this.applyLine(false, x, r.forced) ? 'ok' : 'contradiction';
  }

  // Propagate queued lines to a fixed point.
  propagate(budget: Budget): PropStatus {
    while (this.rowQueue.length > 0 || this.colQueue.length > 0) {
      while (this.rowQueue.length > 0) {
        const y = this.rowQueue.pop()!;
        this.inRowQueue[y] = 0;
        const st = this.solveRow(y, budget);
        if (st !== 'ok') return st === 'budget' ? 'budget' : 'contradiction';
      }
      while (this.colQueue.length > 0) {
        const x = this.colQueue.pop()!;
        this.inColQueue[x] = 0;
        const st = this.solveCol(x, budget);
        if (st !== 'ok') return st === 'budget' ? 'budget' : 'contradiction';
      }
    }
    for (let i = 0; i < this.grid.length; i++) {
      if (this.grid[i] === UNKNOWN) return 'stuck';
    }
    return 'solved';
  }

  // Read one line's current cells into a fresh array.
  lineCells(isRow: boolean, index: number): Int8Array {
    const { width: W, height: H } = this.puzzle;
    if (isRow) {
      const out = new Int8Array(W);
      for (let x = 0; x < W; x++) out[x] = this.grid[index * W + x]!;
      return out;
    }
    const out = new Int8Array(H);
    for (let y = 0; y < H; y++) out[y] = this.grid[y * W + index]!;
    return out;
  }

  // Apply a whole-line placement (block starts) and mark crossing lines dirty.
  applyPlacement(isRow: boolean, index: number, starts: number[], clue: Clue): void {
    const len = isRow ? this.puzzle.width : this.puzzle.height;
    const line = new Int8Array(len).fill(EMPTY);
    for (let j = 0; j < clue.length; j++) {
      const s = starts[j]!;
      for (let p = s; p < s + clue[j]!; p++) line[p] = FILLED;
    }
    for (let p = 0; p < len; p++) {
      const y = isRow ? index : p;
      const x = isRow ? p : index;
      this.setCell(y, x, line[p]!);
    }
  }
}

const PLACEMENT_CAP = 32;

interface Branch {
  isRow: boolean;
  index: number;
  clue: Clue;
  placements: number[][] | null; // null: branch on a single cell instead
  cellY: number;
  cellX: number;
}

// Pick the line with the fewest unknown cells and prepare its branches:
// when it has few consistent placements, try each one in turn, else
// branch on the line's first unknown cell. Returns null when nothing is
// left to branch on.
function chooseBranch(s: Solver, budget: Budget): Branch | null {
  const { width: W, height: H } = s.puzzle;
  let bestIsRow = true;
  let bestIndex = -1;
  let bestUnknown = Infinity;
  for (let y = 0; y < H; y++) {
    const u = s.rowUnknown[y]!;
    if (u > 0 && u < bestUnknown) { bestIsRow = true; bestIndex = y; bestUnknown = u; }
  }
  for (let x = 0; x < W; x++) {
    const u = s.colUnknown[x]!;
    if (u > 0 && u < bestUnknown) { bestIsRow = false; bestIndex = x; bestUnknown = u; }
  }
  if (bestIndex < 0) return null;
  const clue = bestIsRow ? s.puzzle.rows[bestIndex]! : s.puzzle.cols[bestIndex]!;
  const cells = s.lineCells(bestIsRow, bestIndex);
  if (budget.lineSolves <= 0) return null;
  budget.lineSolves--;
  const count = countPlacements(cells, clue, PLACEMENT_CAP + 1);
  const branch: Branch = {
    isRow: bestIsRow,
    index: bestIndex,
    clue,
    placements: null,
    cellY: -1,
    cellX: -1,
  };
  if (count > 1 && count <= PLACEMENT_CAP) {
    branch.placements = enumeratePlacements(cells, clue);
    return branch;
  }
  // One placement, none, or too many to list: branch on the line's
  // first unknown cell instead (still complete: both values are tried).
  for (let p = 0; p < cells.length; p++) {
    if (cells[p] === UNKNOWN) {
      branch.cellY = bestIsRow ? bestIndex : p;
      branch.cellX = bestIsRow ? p : bestIndex;
      return branch;
    }
  }
  return null;
}

// Probe every unknown cell both ways: a value that contradicts the
// puzzle (after propagation) proves the cell the other way. A probe
// that completes the grid is a solution in itself. Repeats until a
// full pass forces nothing. Returns 'solved' when the grid is complete,
// 'contradiction' when the state cannot be satisfied, 'budget' when the
// work budget runs out mid-pass, and 'stuck' when probing is exhausted.
function probe(s: Solver, budget: Budget): PropStatus {
  const { width: W, height: H } = s.puzzle;
  for (;;) {
    let forcedAny = false;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (s.grid[y * W + x] !== UNKNOWN) continue;
        if (budget.lineSolves <= 0) return 'budget';
        const tryFilled = s.clone();
        tryFilled.setCell(y, x, FILLED);
        const stF = tryFilled.propagate(budget);
        if (stF === 'budget') return 'budget';
        if (stF === 'solved') {
          s.grid.set(tryFilled.grid);
          s.recountUnknown();
          return 'solved';
        }
        const tryEmpty = s.clone();
        tryEmpty.setCell(y, x, EMPTY);
        const stE = tryEmpty.propagate(budget);
        if (stE === 'budget') return 'budget';
        if (stE === 'solved') {
          s.grid.set(tryEmpty.grid);
          s.recountUnknown();
          return 'solved';
        }
        if (stF === 'contradiction' && stE === 'contradiction') return 'contradiction';
        if (stF === 'contradiction') {
          s.setCell(y, x, EMPTY);
          forcedAny = true;
        } else if (stE === 'contradiction') {
          s.setCell(y, x, FILLED);
          forcedAny = true;
        } else {
          continue;
        }
        const st = s.propagate(budget);
        if (st === 'contradiction') return 'contradiction';
        if (st === 'budget') return 'budget';
        if (st === 'solved') return 'solved';
      }
    }
    if (!forcedAny) return 'stuck';
  }
}

// Depth-first search with propagation after every guess. Returns the
// solved grid, or null when this branch fails or the budget runs out.
// The outcome is recorded in stats.status.
function search(s: Solver, budget: Budget, stats: { status: string }): Int8Array | null {
  const st = s.propagate(budget);
  stats.status = st;
  if (st === 'solved') return s.grid;
  if (st !== 'stuck') return null; // contradiction or budget: give up
  if (budget.nodes <= 0) return null;
  budget.nodes--;
  const branch = chooseBranch(s, budget);
  if (!branch) return null;
  if (branch.placements) {
    for (const starts of branch.placements) {
      const child = s.clone();
      child.applyPlacement(branch.isRow, branch.index, starts, branch.clue);
      const r = search(child, budget, stats);
      if (r) return r;
      if (budget.nodes <= 0 || budget.lineSolves <= 0) return null;
    }
    return null;
  }
  for (const value of [FILLED, EMPTY]) {
    const child = s.clone();
    child.setCell(branch.cellY, branch.cellX, value);
    const r = search(child, budget, stats);
    if (r) return r;
    if (budget.nodes <= 0 || budget.lineSolves <= 0) return null;
  }
  return null;
}

// Solve one puzzle; on failure return the best partial grid found
// (unknown cells written as empty, still in the stated format).
function solvePuzzle(puzzle: Puzzle, budget: Budget, stats: { status: string; initialUnknown: number; initialStatus: string }): Int8Array {
  const s = new Solver(puzzle);
  const st0 = s.propagate(budget);
  stats.initialStatus = st0;
  let unknown = 0;
  for (let i = 0; i < s.grid.length; i++) if (s.grid[i] === UNKNOWN) unknown++;
  stats.initialUnknown = unknown;
  if (st0 === 'solved') return s.grid;
  const stP = probe(s, budget);
  stats.status = stP;
  if (stP === 'solved') return s.grid;
  if (stP !== 'stuck') return s.grid; // contradiction or budget: best effort
  const solved = search(s, budget, stats);
  return solved ?? s.grid;
}

function gridText(puzzle: Puzzle, grid: Int8Array): string {
  const { width: W, height: H } = puzzle;
  const lines: string[] = [];
  for (let y = 0; y < H; y++) {
    let row = '';
    for (let x = 0; x < W; x++) row += grid[y * W + x] === FILLED ? '#' : '.';
    lines.push(row);
  }
  return lines.join('\n') + '\n';
}

// ---------------------------------------------------------------------------
// Driver: one run answers every instance of the set.
// ---------------------------------------------------------------------------

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const budget: Budget = { nodes: 0, lineSolves: 0 };
for (const id of readdirSync(I).sort()) {
  let puzzle: Puzzle | null = null;
  try {
    puzzle = parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  } catch {
    continue; // not a puzzle directory; skip it
  }
  let grid: Int8Array;
  try {
    budget.nodes = NODES_PER_PUZZLE;
    budget.lineSolves = LINE_SOLVES_PER_PUZZLE;
    const nodesBefore = budget.nodes;
    const stats = { status: 'unknown', initialUnknown: -1, initialStatus: 'unknown' };
    const solvesBefore = budget.lineSolves;
    grid = solvePuzzle(puzzle, budget, stats);
    if (process.env.MAKEFUN_DEBUG) {
      const unknown = grid.reduce((a, v) => a + (v === UNKNOWN ? 1 : 0), 0);
      console.error(
        `${id}: status=${stats.status} init=${stats.initialStatus}/${stats.initialUnknown}unknown ` +
          `${puzzle.width}x${puzzle.height} unknown=${unknown} ` +
          `nodes=${nodesBefore - budget.nodes} lineSolves=${solvesBefore - budget.lineSolves}`,
      );
    }
  } catch {
    grid = new Int8Array(puzzle.width * puzzle.height); // all empty, valid format
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), gridText(puzzle, grid));
}
