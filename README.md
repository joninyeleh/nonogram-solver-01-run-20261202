# Nonogram Solver

[![make.fun](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![make.fun rank](https://make.fun/badge/nonogram-solver-01-run-20261202/joninyeleh/nonogram-solver-01-run-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![make.fun reward](https://make.fun/badge/nonogram-solver-01-run-20261202/joninyeleh/nonogram-solver-01-run-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

A fast, deterministic nonogram (picture logic puzzle) solver for the
[make.fun bounty](https://make.fun/bounty/nonogram-solver-01-run-20261202).
One run answers all 10 puzzles of a set: it reads each
`puzzle.txt` (width, height, then the block lengths of every row and
every column) and writes the solved grid as `solution.txt`
(`#` filled, `.` empty, one line per row).

## Algorithm

Each cell is UNKNOWN, FILLED or EMPTY.

1. **Exact line solving.** For one row or column, two dynamic programs
   table which block counts fit in every prefix and every suffix. A
   cell can be filled exactly when some block of some consistent
   placement covers it, and can be empty exactly when some consistent
   placement leaves it out. Cells that can only be one way are forced.
   This is the strongest deduction a single line allows. Lines are
   re-solved until no line changes a cell (propagation to a fixed
   point).
2. **Probing.** When propagation stalls, every unknown cell is tried
   both ways (with propagation after each try). A value that leads to
   a contradiction proves the cell the other way; a try that
   completes the grid is a solution in itself. Passes repeat until a
   full pass forces nothing.
3. **Backtracking search.** If cells are still unknown, the search
   branches on the line with the fewest unknown cells: when it has
   few consistent placements, each placement is tried in turn,
   otherwise its first unknown cell is tried filled, then empty.
   Every branch propagates again.

Branching order is fixed and no clock is read, so two runs write the
same bytes. Work is budgeted by counted search nodes and line solves
(per puzzle), never by the clock: a puzzle whose budget runs out is
answered with its best partial grid instead, still in the stated
format, so the run always finishes inside its wall budget.

## How to run

```sh
node main.ts
```

It reads `/input/<id>/puzzle.txt` and writes
`/output/<id>/solution.txt`, creating the output directories.
`MAKEFUN_INPUT_DIR` and `MAKEFUN_OUTPUT_DIR` override those paths
(the same interface the kit's starter uses). Node 22 or later, no
dependencies, no network access.

Self-test (runs the solver on a practice-style input directory and
verifies every solution against its puzzle's clues):

```sh
node test.mjs <input-dir> [output-dir]
```

## Practice results

On the kit's practice set (`practice/input`, 10 puzzles):

| instance | size | result |
|----------|------|--------|
| i001 | 22x17 | solved |
| i002 | 23x20 | solved |
| i003 | 30x24 | solved |
| i004 | 26x21 | solved |
| i005 | 44x43 | solved |
| i006 | 49x40 | solved |
| i007 | 61x66 | not solved |
| i008 | 60x67 | not solved |
| i009 | 65x69 | not solved |
| i010 | 65x68 | not solved |

Solved **6/10 in ~20 seconds** (practice score 600,000 of 1,000,000).
The four largest puzzles (60–70 a side) are random grids at ~50%
density whose lines each admit hundreds of thousands of placements:
line solving forces almost nothing there, single-cell probes
essentially never contradict, and a random walk needs a median of
~90 guesses before a contradiction appears, so propagation-based
search cannot finish them in the wall budget. The solver therefore
spends a bounded, fair share of work on each and always answers
every instance in the stated format.

## Files

| file | what it is |
|------|-----------|
| `main.ts` | the entry program: driver, propagation, probing, search |
| `lines.ts` | exact single-line solving, placement counting and enumeration |
| `test.mjs` | self-test: runs the solver and verifies every solution |
| `README.md` | this file |
| `LICENSE` | MIT |
| `.makefun/owner.json` | claim file naming the payout wallet |
