// Nonogram solver: exact line DP + propagation + full probing + DFS.
//
// Each line (row/column) is solved exactly by a forward/backward DP over its
// block clue: a cell is filled in every consistent placement, empty in every
// one, or unknown. Lines are propagated to a fixed point with a dirty queue.
// When propagation stalls, probing takes over: every unknown cell is tried
// both ways on a copy with propagation; a value that contradicts is ruled
// out, and the cells both trials agree on are merged in. Depth-first search
// branches on the unknown cell in the tightest row+column, probing at every
// node (for the largest puzzles probing is switched on once the unknown
// count drops into the range where it bites). All budgets are counted in
// line solves, never the clock, so two runs write identical bytes.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const U = 0, F = 1, E = 2;

// ---- exact line deduction by DP -------------------------------------------
// Scratch tables per line length, reused across calls.
const pool = new Map();
function scratch(L) {
  let s = pool.get(L);
  if (!s) {
    s = {
      f: new Uint8Array(160 * (L + 1)), g: new Uint8Array(160 * (L + 1)),
      eb: new Int32Array(L + 1), fb: new Int32Array(L + 1),
      fm: new Int32Array(L + 1), ce: new Uint8Array(L),
    };
    pool.set(L, s);
  }
  return s;
}

// Writes the deduced cells of `line` against `clue` into `out`;
// returns false when no placement fits (contradiction).
function solveLine(line, clue, out) {
  const L = line.length, k = clue.length, W = L + 1;
  const { f, g, eb, fb, fm, ce } = scratch(L);
  eb[0] = 0; fb[0] = 0;
  for (let i = 0; i < L; i++) {
    eb[i + 1] = eb[i] + (line[i] === E ? 1 : 0);
    fb[i + 1] = fb[i] + (line[i] === F ? 1 : 0);
  }
  const noE = (a, b) => eb[b] - eb[a] === 0;
  const noF = (a, b) => fb[b] - fb[a] === 0;
  // g[j*W+i]: blocks 0..j-1 fit in [0, i)
  for (let i = 0; i <= L; i++) g[i] = noF(0, i) ? 1 : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1], base = j * W, pb = (j - 1) * W;
    g[base] = 0;
    for (let i = 1; i <= L; i++) {
      let ok = g[base + i - 1] === 1 && line[i - 1] !== F;
      const s = i - len;
      if (!ok && s >= 0 && noE(s, i)) {
        ok = j === 1 ? g[s] === 1 : (s >= 1 && line[s - 1] !== F && g[pb + s - 1] === 1);
      }
      g[base + i] = ok ? 1 : 0;
    }
  }
  if (g[k * W + L] !== 1) return false;
  // f[j*W+i]: blocks j..k-1 fit in [i, L)
  const kb = k * W;
  for (let i = 0; i <= L; i++) f[kb + i] = noF(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j], base = j * W, nb = (j + 1) * W;
    f[base + L] = 0;
    for (let i = L - 1; i >= 0; i--) {
      let ok = line[i] !== F && f[base + i + 1] === 1;
      const e = i + len;
      if (!ok && e <= L && noE(i, e)) {
        ok = j === k - 1 ? f[kb + e] === 1 : (e < L && line[e] !== F && f[nb + e + 1] === 1);
      }
      f[base + i] = ok ? 1 : 0;
    }
  }
  if (f[0] !== 1) return false;
  // a cell can be empty iff some split of the blocks around it is feasible
  ce.fill(0);
  for (let c = 0; c < L; c++) {
    if (line[c] === F) continue;
    for (let j = 0; j <= k; j++) {
      if (g[j * W + c] === 1 && f[j * W + c + 1] === 1) { ce[c] = 1; break; }
    }
  }
  // a cell can be filled iff some feasible placement covers it
  fm.fill(0);
  for (let j = 0; j < k; j++) {
    const len = clue[j], pb = j * W, nb = (j + 1) * W;
    for (let s = 0; s + len <= L; s++) {
      if (!noE(s, s + len)) continue;
      const left = j === 0 ? g[s] === 1 : (s >= 1 && line[s - 1] !== F && g[pb + s - 1] === 1);
      if (!left) continue;
      const e = s + len;
      const right = j === k - 1 ? f[kb + e] === 1 : (e < L && line[e] !== F && f[nb + e + 1] === 1);
      if (!right) continue;
      fm[s]++; fm[e]--;
    }
  }
  let run = 0;
  for (let c = 0; c < L; c++) {
    run += fm[c];
    const canF = run > 0, canE = ce[c] === 1;
    if (!canF && !canE) return false;
    out[c] = canF && canE ? U : canF ? F : E;
  }
  return true;
}

// ---- one puzzle -------------------------------------------------------------
function solvePuzzle(puzzle) {
  const { width: W, height: H, rows, cols } = puzzle;
  const cells = W * H;
  const rowBuf = new Int8Array(W), rowOut = new Int8Array(W);
  const colBuf = new Int8Array(H), colOut = new Int8Array(H);
  let work = 0;
  let outOfBudget = false;
  // Budgets in line solves (deterministic, never the clock).
  const workBudget = cells <= 2600 ? 600000 : 80000;
  const nodeBudget = cells <= 2600 ? 2000 : 1500;
  const probeBelow = cells <= 2600 ? Infinity : 2600;
  let bestGrid = null, bestUnknowns = Infinity;

  function unknownsOf(grid) {
    let n = 0;
    for (let i = 0; i < grid.length; i++) if (grid[i] === U) n++;
    return n;
  }
  function noteBest(grid) {
    const n = unknownsOf(grid);
    if (n < bestUnknowns) { bestUnknowns = n; bestGrid = grid.slice(); }
  }

  function propagate(grid, dr, dc, cap = Infinity) {
    let spent = 0;
    for (;;) {
      let any = false;
      for (let y = 0; y < H; y++) {
        if (!dr[y]) continue;
        dr[y] = 0;
        let unk = 0;
        for (let x = 0; x < W; x++) { const v = grid[y * W + x]; rowBuf[x] = v; if (v === U) unk++; }
        if (unk === 0) continue;
        if (++spent > cap || ++work > workBudget) { outOfBudget = work > workBudget; return 'stuck'; }
        if (!solveLine(rowBuf, rows[y], rowOut)) return 'contradiction';
        for (let x = 0; x < W; x++) {
          if (rowOut[x] !== rowBuf[x]) { grid[y * W + x] = rowOut[x]; dc[x] = 1; any = true; }
        }
      }
      for (let x = 0; x < W; x++) {
        if (!dc[x]) continue;
        dc[x] = 0;
        let unk = 0;
        for (let y = 0; y < H; y++) { const v = grid[y * W + x]; colBuf[y] = v; if (v === U) unk++; }
        if (unk === 0) continue;
        if (++spent > cap || ++work > workBudget) { outOfBudget = work > workBudget; return 'stuck'; }
        if (!solveLine(colBuf, cols[x], colOut)) return 'contradiction';
        for (let y = 0; y < H; y++) {
          if (colOut[y] !== colBuf[y]) { grid[y * W + x] = colOut[y]; dr[y] = 1; any = true; }
        }
      }
      if (!any) break;
    }
    return unknownsOf(grid) === 0 ? 'solved' : 'stuck';
  }

  function trialGrid(grid, cell, v) {
    const g = grid.slice();
    g[cell] = v;
    const dr = new Uint8Array(H), dc = new Uint8Array(W);
    dr[(cell / W) | 0] = 1; dc[cell % W] = 1;
    const st = propagate(g, dr, dc);
    return { g, st };
  }

  function probe(grid, dr, dc) {
    let st = propagate(grid, dr, dc);
    if (st !== 'stuck' || outOfBudget) return st;
    for (;;) {
      let changed = false;
      for (let cell = 0; cell < grid.length; cell++) {
        if (grid[cell] !== U) continue;
        if (outOfBudget) return 'stuck';
        const a = trialGrid(grid, cell, F);
        if (a.st === 'solved') { grid.set(a.g); return 'solved'; }
        const b = trialGrid(grid, cell, E);
        if (b.st === 'solved') { grid.set(b.g); return 'solved'; }
        if (a.st === 'contradiction' && b.st === 'contradiction') return 'contradiction';
        if (a.st === 'contradiction') { grid.set(b.g); changed = true; continue; }
        if (b.st === 'contradiction') { grid.set(a.g); changed = true; continue; }
        let merged = false;
        for (let i = 0; i < grid.length; i++) {
          if (grid[i] === U && a.g[i] !== U && a.g[i] === b.g[i]) { grid[i] = a.g[i]; merged = true; }
        }
        if (merged) {
          changed = true;
          const st2 = propagate(grid, new Uint8Array(H).fill(1), new Uint8Array(W).fill(1));
          if (st2 !== 'stuck') return st2;
          if (outOfBudget) return 'stuck';
        }
      }
      if (!changed) return 'stuck';
    }
  }

  function verify(grid) {
    const clueOf = (get, n) => {
      const o = []; let r = 0;
      for (let i = 0; i < n; i++) { if (get(i) === F) r++; else if (r > 0) { o.push(r); r = 0; } }
      if (r > 0) o.push(r);
      return o;
    };
    const eq = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
    for (let y = 0; y < H; y++) if (!eq(clueOf((i) => grid[y * W + i], W), rows[y])) return false;
    for (let x = 0; x < W; x++) if (!eq(clueOf((i) => grid[i * W + x], H), cols[x])) return false;
    return true;
  }

  function branchCell(grid) {
    const ru = new Int32Array(H), cu = new Int32Array(W);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (grid[y * W + x] === U) { ru[y]++; cu[x]++; }
    let best = -1, bestScore = Infinity;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (grid[y * W + x] !== U) continue;
      const sc = ru[y] + cu[x];
      if (sc < bestScore) { bestScore = sc; best = y * W + x; }
    }
    return best;
  }

  let nodes = 0;
  function dfs(grid, dr, dc) {
    const useProbe = unknownsOf(grid) <= probeBelow;
    const st = useProbe ? probe(grid, dr, dc) : propagate(grid, dr, dc);
    if (st === 'contradiction') return null;
    if (st === 'solved') return verify(grid) ? grid : null;
    noteBest(grid);
    if (outOfBudget || ++nodes > nodeBudget) return null;
    const cell = branchCell(grid);
    if (cell < 0) return null;
    const y = (cell / W) | 0, x = cell % W;
    for (const v of [F, E]) {
      const g2 = grid.slice();
      g2[cell] = v;
      const ndr = new Uint8Array(H), ndc = new Uint8Array(W);
      ndr[y] = 1; ndc[x] = 1;
      const r = dfs(g2, ndr, ndc);
      if (r) return r;
      if (outOfBudget || nodes > nodeBudget) return null;
    }
    return null;
  }

  const grid = new Int8Array(cells);
  const dr = new Uint8Array(H).fill(1), dc = new Uint8Array(W).fill(1);
  const solved = dfs(grid, dr, dc);
  const out = solved ?? bestGrid ?? grid;
  const lines = [];
  for (let y = 0; y < H; y++) {
    let s = '';
    for (let x = 0; x < W; x++) s += out[y * W + x] === F ? '#' : '.';
    lines.push(s);
  }
  return lines.join('\n') + '\n';
}

// ---- driver -------------------------------------------------------------------
function readPuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(' ').map(Number));
  return { width, height, rows: lines.slice(1, 1 + height).map(clue), cols: lines.slice(1 + height, 1 + height + width).map(clue) };
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  const puzzle = readPuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), solvePuzzle(puzzle));
}
