// Self-test: run main.ts on an input directory and verify every
// solution against its puzzle's clues.
//   node test.mjs <input-dir> [output-dir]
// Prints one line per instance (OK/FAIL) and a solved/total summary
// with the total wall time. Exit code 0 only when every instance is
// solved.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const inputDir = process.argv[2] ?? process.env.MAKEFUN_INPUT_DIR;
const outputDir = process.argv[3] ?? 'out-test';
if (!inputDir) {
  console.error('usage: node test.mjs <input-dir> [output-dir]');
  process.exit(2);
}

function parsePuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].trim().split(/\s+/).map(Number);
  const clue = (line) => {
    const t = (line ?? '').trim();
    if (t === '' || t === '0') return [];
    return t.split(/\s+/).map(Number);
  };
  const rows = [];
  for (let y = 0; y < height; y++) rows.push(clue(lines[1 + y]));
  const cols = [];
  for (let x = 0; x < width; x++) cols.push(clue(lines[1 + height + x]));
  return { width, height, rows, cols };
}

function clueOf(cells) {
  const out = [];
  let run = 0;
  for (const c of cells) {
    if (c) run++;
    else if (run > 0) { out.push(run); run = 0; }
  }
  if (run > 0) out.push(run);
  return out;
}

const same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

function verify(puzzle, text) {
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  if (lines.length !== puzzle.height) return `wrong row count ${lines.length} != ${puzzle.height}`;
  const grid = [];
  for (let y = 0; y < puzzle.height; y++) {
    if (!new RegExp(`^[#.]{${puzzle.width}}$`).test(lines[y] ?? '')) return `row ${y + 1} malformed`;
    grid.push([...lines[y]].map((c) => c === '#'));
  }
  const badRows = puzzle.rows.filter((c, y) => !same(clueOf(grid[y]), c)).length;
  const badCols = puzzle.cols.filter((c, x) => !same(clueOf(grid.map((row) => row[x])), c)).length;
  if (badRows === 0 && badCols === 0) return null;
  return `${badRows} rows and ${badCols} columns break their clues`;
}

mkdirSync(outputDir, { recursive: true });
const started = Date.now();
const run = spawnSync('node', ['main.ts'], {
  cwd: new URL('.', import.meta.url).pathname,
  env: { ...process.env, MAKEFUN_INPUT_DIR: inputDir, MAKEFUN_OUTPUT_DIR: outputDir },
  encoding: 'utf8',
});
if (run.status !== 0) {
  console.error('main.ts failed:');
  console.error(run.stderr || run.stdout);
  process.exit(1);
}

let solved = 0;
let total = 0;
for (const id of readdirSync(inputDir).sort()) {
  const puzzlePath = join(inputDir, id, 'puzzle.txt');
  const solutionPath = join(outputDir, id, 'solution.txt');
  if (!existsSync(puzzlePath)) continue;
  total++;
  const puzzle = parsePuzzle(readFileSync(puzzlePath, 'utf8'));
  if (!existsSync(solutionPath)) {
    console.log(`${id}: FAIL (no solution.txt)`);
    continue;
  }
  const err = verify(puzzle, readFileSync(solutionPath, 'utf8'));
  if (err) console.log(`${id}: FAIL (${err})`);
  else { solved++; console.log(`${id}: OK (${puzzle.width}x${puzzle.height})`); }
}
const ms = Date.now() - started;
console.log(`Solved ${solved}/${total} in ${ms} ms`);
process.exit(solved === total ? 0 : 1);
