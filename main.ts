// Rubik's Cube solver: Kociemba two-phase algorithm implemented from scratch.
// Reads /input/<id>/cube.txt (54-letter facelet string, Kociemba order U,R,F,D,L,B),
// writes /output/<id>/solution.txt (space-separated half-turn-metric moves).
// Deterministic: search budgets are node counts, never wall-clock based.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const IN = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUT = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

// ---------- cubie model (conventions of the kit's cube definition) ----------
// Corners URF UFL ULB UBR DFR DLF DBL DRB; edges UR UF UL UB DR DF DL DB FR FL BL BR.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

// A cube state: cp/co (8), ep/eo (12). Move m in 0..17: face = m/3 (U R F D L B), power = m%3
// (0 quarter, 1 half, 2 counter-quarter) = apply BASIC[face] (power+1) times.
function applyMove(c, m) {
  const face = BASIC[(m / 3) | 0];
  for (let k = 0; k <= m % 3; k++) {
    const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
    for (let i = 0; i < 8; i++) { const f = face.cp[i]; cp[i] = c.cp[f]; co[i] = (c.co[f] + face.co[i]) % 3; }
    for (let i = 0; i < 12; i++) { const f = face.ep[i]; ep[i] = c.ep[f]; eo[i] = (c.eo[f] + face.eo[i]) % 2; }
    c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
  }
  return c;
}
const solvedCube = () => ({ cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] });
const cloneCube = (c) => ({ cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() });
const isSolved = (c) => c.cp.every((v, i) => v === i) && c.co.every((v) => v === 0) && c.ep.every((v, i) => v === i) && c.eo.every((v) => v === 0);

// ---------- facelet string -> cubie ----------
const FACES = 'URFDLB';
const fi = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [fi('U', 9), fi('R', 1), fi('F', 3)], [fi('U', 7), fi('F', 1), fi('L', 3)],
  [fi('U', 1), fi('L', 1), fi('B', 3)], [fi('U', 3), fi('B', 1), fi('R', 3)],
  [fi('D', 3), fi('F', 9), fi('R', 7)], [fi('D', 1), fi('L', 9), fi('F', 7)],
  [fi('D', 7), fi('B', 9), fi('L', 7)], [fi('D', 9), fi('R', 9), fi('B', 7)],
];
const EDGE_FACELET = [
  [fi('U', 6), fi('R', 2)], [fi('U', 8), fi('F', 2)], [fi('U', 4), fi('L', 2)], [fi('U', 2), fi('B', 2)],
  [fi('D', 6), fi('R', 8)], [fi('D', 2), fi('F', 8)], [fi('D', 4), fi('L', 8)], [fi('D', 8), fi('B', 8)],
  [fi('F', 6), fi('R', 4)], [fi('F', 4), fi('L', 6)], [fi('B', 6), fi('L', 4)], [fi('B', 4), fi('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function faceletsToCubie(s) {
  const c = solvedCube();
  for (let i = 0; i < 8; i++) {
    const cols = CORNER_FACELET[i].map((p) => s[p]);
    const key = cols.slice().sort().join('');
    let cub = -1;
    for (let j = 0; j < 8; j++) if (CORNER_COLOR[j].split('').sort().join('') === key) { cub = j; break; }
    c.cp[i] = cub;
    // orientation: position of the U/D colour among this corner's facelets
    c.co[i] = cols.findIndex((ch) => ch === 'U' || ch === 'D');
  }
  for (let i = 0; i < 12; i++) {
    const cols = EDGE_FACELET[i].map((p) => s[p]);
    const key = cols.slice().sort().join('');
    let cub = -1;
    for (let j = 0; j < 12; j++) if (EDGE_COLOR[j].split('').sort().join('') === key) { cub = j; break; }
    c.ep[i] = cub;
    // orientation: 0 if the cubie's primary colour (first letter of EDGE_COLOR[cub] that is U/D,
    // else F/B for slice edges) sits on the first facelet of the position
    const prim = EDGE_COLOR[cub][0];
    c.eo[i] = cols[0] === prim ? 0 : 1;
  }
  return c;
}

// ---------- coordinates ----------
function twistOf(c) { let t = 0; for (let i = 0; i < 7; i++) t = t * 3 + c.co[i]; return t; }
function flipOf(c) { let t = 0; for (let i = 0; i < 11; i++) t = t * 2 + c.eo[i]; return t; }
const Cnk = [];
for (let n = 0; n <= 12; n++) { Cnk.push(new Array(13).fill(0)); for (let k = 0; k <= n; k++) Cnk[n][k] = k === 0 || k === n ? 1 : Cnk[n - 1][k - 1] + Cnk[n - 1][k]; }
function sliceOf(c) {
  // combination index of the 4 positions holding slice edges (cubies 8..11);
  // mirrored so the solved cube (slice edges at 8..11) has index 0
  const pos = [];
  for (let i = 0; i < 12; i++) if (c.ep[i] >= 8) pos.push(11 - i);
  pos.sort((a, b) => a - b);
  return Cnk[pos[0]][1] + Cnk[pos[1]][2] + Cnk[pos[2]][3] + Cnk[pos[3]][4];
}
function permIndex(p) {
  // Lehmer code
  let idx = 0;
  for (let i = 0; i < p.length; i++) { let n = 0; for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) n++; idx = idx * (p.length - i) + n; }
  return idx;
}
function permFromIndex(idx, n) {
  const p = new Array(n), used = new Array(n).fill(false);
  const fact = [1]; for (let i = 1; i <= n; i++) fact.push(fact[i - 1] * i);
  for (let i = 0; i < n; i++) { const f = fact[n - 1 - i]; const k = (idx / f) | 0; idx -= k * f; let c = -1; for (let j = 0; j < n; j++) { if (!used[j]) { c++; if (c === k) { p[i] = j; used[j] = true; break; } } } }
  return p;
}
const cornerPermOf = (c) => permIndex(c.cp);
const udEdgePermOf = (c) => permIndex(c.ep.slice(0, 8));
const slicePermOf = (c) => permIndex(c.ep.slice(8).map((v) => v - 8));

// representatives for building move tables
function cubeFromTwist(t) { const c = solvedCube(); let sum = 0; for (let i = 6; i >= 0; i--) { c.co[i] = t % 3; sum += c.co[i]; t = (t / 3) | 0; } c.co[7] = (3 - (sum % 3)) % 3; return c; }
function cubeFromFlip(t) { const c = solvedCube(); let sum = 0; for (let i = 10; i >= 0; i--) { c.eo[i] = t % 2; sum += c.eo[i]; t = (t / 2) | 0; } c.eo[11] = sum % 2; return c; }
function cubeFromSlice(s) {
  const c = solvedCube();
  // decode mirrored combination index back to slice-edge positions
  const q = [0, 0, 0, 0];
  for (let k = 4; k >= 1; k--) { let v = k - 1; while (Cnk[v + 1][k] <= s) v++; q[k - 1] = v; s -= Cnk[v][k]; }
  const pos = q.map((v) => 11 - v);
  const sliceCubies = [8, 9, 10, 11], rest = [0, 1, 2, 3, 4, 5, 6, 7]; let a = 0, b = 0;
  for (let i = 0; i < 12; i++) c.ep[i] = pos.includes(i) ? sliceCubies[a++] : rest[b++];
  return c;
}

// ---------- move tables ----------
function buildMoveTable(size, fromCoord, toCoord, moves) {
  const table = new Int32Array(size * 18).fill(-1);
  for (let v = 0; v < size; v++) {
    const base = fromCoord(v);
    for (const m of moves) { const c = cloneCube(base); applyMove(c, m); table[v * 18 + m] = toCoord(c); }
  }
  return table;
}
const ALL_MOVES = Array.from({ length: 18 }, (_, i) => i);
const PHASE2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16]; // U U2 U' D D2 D' R2 L2 F2 B2

let twistMove, flipMove, sliceMove, cornerMove, udEdgeMove, slicePermMove;
let pruneTwistSlice, pruneFlipSlice, pruneCornerSlice, pruneEdgeSlice;

function bfsPrune(sizeA, sizeB, moveA, moveB, moves) {
  // distance table over (a,b) pairs, goal (0,0)
  const dist = new Int8Array(sizeA * sizeB).fill(-1);
  dist[0] = 0;
  let frontier = [0], depth = 0;
  while (frontier.length) {
    depth++;
    const next = [];
    for (const idx of frontier) {
      const a = (idx / sizeB) | 0, b = idx % sizeB;
      for (const m of moves) {
        const na = moveA[a * 18 + m], nb = moveB[b * 18 + m];
        if (na < 0 || nb < 0) continue;
        const nidx = na * sizeB + nb;
        if (dist[nidx] < 0) { dist[nidx] = depth; next.push(nidx); }
      }
    }
    frontier = next;
  }
  return dist;
}

function initTables() {
  twistMove = buildMoveTable(2187, cubeFromTwist, twistOf, ALL_MOVES);
  flipMove = buildMoveTable(2048, cubeFromFlip, flipOf, ALL_MOVES);
  sliceMove = buildMoveTable(495, cubeFromSlice, sliceOf, ALL_MOVES);
  cornerMove = buildMoveTable(40320, (v) => { const c = solvedCube(); c.cp = permFromIndex(v, 8); return c; }, cornerPermOf, PHASE2_MOVES);
  udEdgeMove = buildMoveTable(40320, (v) => { const c = solvedCube(); const p = permFromIndex(v, 8); for (let i = 0; i < 8; i++) c.ep[i] = p[i]; return c; }, udEdgePermOf, PHASE2_MOVES);
  slicePermMove = buildMoveTable(24, (v) => { const c = solvedCube(); const p = permFromIndex(v, 4); for (let i = 0; i < 4; i++) c.ep[8 + i] = p[i] + 8; return c; }, slicePermOf, PHASE2_MOVES);
  pruneTwistSlice = bfsPrune(2187, 495, twistMove, sliceMove, ALL_MOVES);
  pruneFlipSlice = bfsPrune(2048, 495, flipMove, sliceMove, ALL_MOVES);
  pruneCornerSlice = bfsPrune(40320, 24, cornerMove, slicePermMove, PHASE2_MOVES);
  pruneEdgeSlice = bfsPrune(40320, 24, udEdgeMove, slicePermMove, PHASE2_MOVES);
}

// ---------- search ----------
const faceOf = (m) => (m / 3) | 0;
const axisOf = (f) => (f === 0 || f === 3 ? 0 : f === 1 || f === 4 ? 1 : 2);
const orderOf = (f) => [0, 2, 4, 1, 3, 5][f]; // U<D<R<L<F<B ordering for commuting-face pruning
function moveAllowed(m, prev) {
  if (prev < 0) return true;
  const f = faceOf(m), pf = faceOf(prev);
  if (f === pf) return false;
  if (axisOf(f) === axisOf(pf) && orderOf(f) < orderOf(pf)) return false;
  return true;
}

const phase2LB = (cp, ep, sp) => Math.max(pruneCornerSlice[cp * 24 + sp], pruneEdgeSlice[ep * 24 + sp]);

// Phase 2: IDA* from a G1 cube, optimal within maxLen moves. `counter` is a shared
// {n} node counter so phase-1 and phase-2 work draw from one deterministic budget.
// Returns move list or null.
function solvePhase2(cube, counter, nodeBudget, maxLen) {
  const cp0 = cornerPermOf(cube), ep0 = udEdgePermOf(cube), sp0 = slicePermOf(cube);
  if (cp0 === 0 && ep0 === 0 && sp0 === 0) return [];
  if (phase2LB(cp0, ep0, sp0) > maxLen) return null;
  const path = [];
  function dfs(cp, ep, sp, g, bound, prev) {
    if (++counter.n > nodeBudget) return -2;
    const hv = phase2LB(cp, ep, sp);
    if (g + hv > bound) return g + hv;
    if (hv === 0) return -1;
    let minNext = Infinity;
    for (const m of PHASE2_MOVES) {
      if (!moveAllowed(m, prev)) continue;
      path.push(m);
      const r = dfs(cornerMove[cp * 18 + m], udEdgeMove[ep * 18 + m], slicePermMove[sp * 18 + m], g + 1, bound, m);
      if (r === -1) return -1;
      if (r === -2) { path.pop(); return -2; }
      if (r < minNext) minNext = r;
      path.pop();
    }
    return minNext;
  }
  let bound = phase2LB(cp0, ep0, sp0);
  while (bound <= maxLen) {
    const r = dfs(cp0, ep0, sp0, 0, bound, -1);
    if (r === -1) return path.slice();
    if (r === -2 || r === Infinity) return null;
    bound = r;
  }
  return null;
}

// Phase 1 + 2 combined (min2phase style): enumerate phase-1 solutions by increasing
// phase-1 depth, solve phase 2 optimally for each, keep the shortest total.
// Bounded by a deterministic node budget.
function solveCube(cube, nodeBudget) {
  if (isSolved(cube)) return [];
  const tw0 = twistOf(cube), fl0 = flipOf(cube), sl0 = sliceOf(cube);
  const h1 = (tw, fl, sl) => Math.max(pruneTwistSlice[tw * 495 + sl], pruneFlipSlice[fl * 495 + sl]);
  const counter = { n: 0 };
  let best = null;
  const path1 = [];

  function tryPhase2() {
    const c = cloneCube(cube);
    for (const m of path1) applyMove(c, m);
    // only search phase 2 for a strictly better total than the incumbent
    const maxLen = best === null ? 30 : best.length - path1.length - 1;
    if (maxLen < 0) return;
    if (phase2LB(cornerPermOf(c), udEdgePermOf(c), slicePermOf(c)) > maxLen) return;
    const p2 = solvePhase2(c, counter, nodeBudget, maxLen);
    if (p2 === null) return;
    const total = path1.concat(p2);
    if (best === null || total.length < best.length) best = total;
  }

  function dfs1(tw, fl, sl, g, bound, prev) {
    if (counter.n > nodeBudget) return;
    const hv = h1(tw, fl, sl);
    if (g + hv > bound) return;
    if (hv === 0) { tryPhase2(); return; }
    for (let m = 0; m < 18; m++) {
      if (!moveAllowed(m, prev)) continue;
      counter.n++;
      path1.push(m);
      dfs1(twistMove[tw * 18 + m], flipMove[fl * 18 + m], sliceMove[sl * 18 + m], g + 1, bound, m);
      path1.pop();
      if (counter.n > nodeBudget) return;
      // stop early if even a perfect phase 2 cannot beat best at this depth
      if (best !== null && bound >= best.length) return;
    }
  }

  let bound = h1(tw0, fl0, sl0);
  while (counter.n <= nodeBudget) {
    if (best !== null && bound >= best.length) break;
    dfs1(tw0, fl0, sl0, 0, bound, -1);
    bound++;
    if (bound > 14) break;
  }
  return best;
}

// Merge adjacent same-face moves; drop full turns.
function simplify(moves) {
  const out = [];
  for (const m of moves) {
    const f = faceOf(m), p = (m % 3) + 1; // quarter-turn count 1..3
    if (out.length && faceOf(out[out.length - 1]) === f) {
      const prev = out.pop();
      const np = ((prev % 3) + 1 + p) % 4;
      if (np !== 0) out.push(f * 3 + (np - 1));
    } else out.push(m);
  }
  return out;
}

const MOVE_NAMES = [];
for (const f of 'URFDLB') MOVE_NAMES.push(f, f + '2', f + "'");

// Node budget per cube: fixed work units (deterministic across runs).
const NODE_BUDGET = 12000000;

function main() {
  initTables();
  const ids = readdirSync(IN).sort();
  for (const id of ids) {
    let solution = '';
    try {
      const s = readFileSync(join(IN, id, 'cube.txt'), 'utf8').trim();
      const cube = faceletsToCubie(s);
      const moves = solveCube(cube, NODE_BUDGET);
      if (moves !== null) {
        const simple = simplify(moves);
        // verify by replay before writing
        const check = cloneCube(cube);
        for (const m of simple) applyMove(check, m);
        if (isSolved(check)) solution = simple.map((m) => MOVE_NAMES[m]).join(' ');
      }
    } catch (e) { solution = ''; }
    mkdirSync(join(OUT, id), { recursive: true });
    writeFileSync(join(OUT, id, 'solution.txt'), solution + '\n', { mode: 0o644 });
  }
}

main();
