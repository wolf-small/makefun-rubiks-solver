// Rubik's Cube solver v5 — Kociemba two-phase, written from scratch (Node 22, stdlib only).
//
// Design points:
// - Cubie model (cp/co/ep/eo) in Kociemba numbering; facelet string U,R,F,D,L,B.
// - Phase 1 coordinates twist/flip/slice; phase 2 coordinates cornerPerm/edgePerm/slicePerm.
//   Move tables and BFS pruning tables are generated at startup (deterministic).
// - Lazy coordinate evaluation: phase 1 search runs purely on coordinates; the cubie state is
//   only materialised at G1 endpoints to derive phase-2 coordinates.
// - Search is budgeted by a fixed node count, never by wall clock, so two executions on the
//   same input produce byte-identical output.
// - Budget allocation by expected marginal gain: a solution of <=14 moves saturates the score
//   (par >= 14), so no further nodes are spent on such a cube; remaining budget goes to the
//   cube whose next one-move improvement has the highest expected score gain over par in
//   {14,15,16}.
// - Every solution is verified by replay before it is written.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cubie model
// Corners: URF UFL ULB UBR DFR DLF DBL DRB (0..7). Edges: UR UF UL UB DR DF DL DB FR FL BL BR (0..11).
const CP_MOVE = [
  [3, 0, 1, 2, 4, 5, 6, 7], // U
  [4, 1, 2, 0, 7, 5, 6, 3], // R
  [1, 5, 2, 3, 0, 4, 6, 7], // F
  [0, 1, 2, 3, 5, 6, 7, 4], // D
  [0, 2, 6, 3, 4, 1, 5, 7], // L
  [0, 1, 3, 7, 4, 5, 2, 6], // B
];
const CO_MOVE = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const EP_MOVE = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const EO_MOVE = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

function solvedCubie() {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

function applyFace(c, face) {
  const cpm = CP_MOVE[face], com = CO_MOVE[face], epm = EP_MOVE[face], eom = EO_MOVE[face];
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let to = 0; to < 8; to++) {
    const from = cpm[to];
    cp[to] = c.cp[from];
    co[to] = (c.co[from] + com[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = epm[to];
    ep[to] = c.ep[from];
    eo[to] = (c.eo[from] + eom[to]) & 1;
  }
  c.cp = cp; c.co = co; c.ep = ep; c.eo = eo;
  return c;
}

// Move index m = face*3 + power (0 quarter, 1 half, 2 counter-quarter).
function applyMove(c, m) {
  const face = (m / 3) | 0;
  for (let k = 0; k <= m % 3; k++) applyFace(c, face);
  return c;
}

function cloneCubie(c) {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

function invertCubie(c) {
  const inv = solvedCubie();
  for (let i = 0; i < 8; i++) {
    inv.cp[c.cp[i]] = i;
    inv.co[c.cp[i]] = (3 - c.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    inv.ep[c.ep[i]] = i;
    inv.eo[c.ep[i]] = c.eo[i];
  }
  return inv;
}

function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

// ------------------------------------------------------------ facelet parsing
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

function cubieFromFacelets(s) {
  const c = solvedCubie();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

// ---------------------------------------------------------------- coordinates
const N_TWIST = 2187, N_FLIP = 2048, N_SLICE = 495, N_CPERM = 40320, N_EPERM = 40320, N_SPERM = 24;
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK.push(new Array(13).fill(0));
  for (let k = 0; k <= n; k++) CNK[n][k] = k === 0 || k === n ? 1 : CNK[n - 1][k - 1] + CNK[n - 1][k];
}

function getTwist(c) {
  let x = 0;
  for (let i = 0; i < 7; i++) x = x * 3 + c.co[i];
  return x;
}
function setTwist(c, x) {
  let sum = 0;
  for (let i = 6; i >= 0; i--) { c.co[i] = x % 3; sum += c.co[i]; x = (x / 3) | 0; }
  c.co[7] = (3 - (sum % 3)) % 3;
}
function getFlip(c) {
  let x = 0;
  for (let i = 0; i < 11; i++) x = x * 2 + c.eo[i];
  return x;
}
function setFlip(c, x) {
  let sum = 0;
  for (let i = 10; i >= 0; i--) { c.eo[i] = x & 1; sum += c.eo[i]; x >>= 1; }
  c.eo[11] = sum & 1;
}
function getSlice(c) {
  let a = 0, x = 0;
  for (let j = 11; j >= 0; j--) {
    if (c.ep[j] >= 8) { a += CNK[11 - j][x + 1]; x++; }
  }
  return a;
}
function setSlice(c, a) {
  const sliceEdges = [8, 9, 10, 11];
  const otherEdges = [0, 1, 2, 3, 4, 5, 6, 7];
  let x = 4;
  for (let j = 0; j < 12; j++) {
    if (CNK[11 - j][x] > a) {
      c.ep[j] = otherEdges.shift();
    } else {
      c.ep[j] = sliceEdges.shift();
      a -= CNK[11 - j][x];
      x--;
    }
  }
}
function permRank(p, n) {
  let x = 0;
  for (let i = 0; i < n; i++) {
    let cnt = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) cnt++;
    x += cnt * FACT[n - 1 - i];
  }
  return x;
}
function permUnrank(x, n, base) {
  const elems = [];
  for (let i = 0; i < n; i++) elems.push(base + i);
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const idx = (x / f) | 0;
    x -= idx * f;
    out[i] = elems.splice(idx, 1)[0];
  }
  return out;
}
function getCornerPerm(c) { return permRank(c.cp, 8); }
function getEdgePerm(c) { return permRank(c.ep.slice(0, 8), 8); }
function getSlicePerm(c) { return permRank(c.ep.slice(8).map((v) => v - 8), 4); }

// ------------------------------------------------------------- move tables
function buildMoveTable(size, decode, encode) {
  const table = new Int32Array(size * 18);
  const c = solvedCubie();
  for (let v = 0; v < size; v++) {
    for (let m = 0; m < 18; m++) {
      decode(c, v);
      applyMove(c, m);
      table[v * 18 + m] = encode(c);
    }
  }
  return table;
}

const twistMove = buildMoveTable(N_TWIST, (c, v) => { setTwist(c, v); }, getTwist);
const flipMove = buildMoveTable(N_FLIP, (c, v) => { setFlip(c, v); }, getFlip);
const sliceMove = buildMoveTable(N_SLICE, (c, v) => { setSlice(c, v); }, getSlice);
const cornerPermMove = buildMoveTable(N_CPERM, (c, v) => { c.cp = permUnrank(v, 8, 0); }, getCornerPerm);
const edgePermMove = buildMoveTable(N_EPERM, (c, v) => {
  const p = permUnrank(v, 8, 0);
  for (let i = 0; i < 8; i++) c.ep[i] = p[i];
}, getEdgePerm);
const slicePermMove = buildMoveTable(N_SPERM, (c, v) => {
  const p = permUnrank(v, 4, 8);
  for (let i = 0; i < 4; i++) c.ep[8 + i] = p[i];
}, getSlicePerm);

// ----------------------------------------------------------- pruning tables
function buildPrune(sizeA, sizeB, moveA, moveB, moves) {
  const size = sizeA * sizeB;
  const table = new Int8Array(size).fill(-1);
  table[0] = 0;
  let frontier = [0];
  let depth = 0;
  while (frontier.length > 0) {
    depth++;
    const next = [];
    for (const idx of frontier) {
      const a = (idx / sizeB) | 0;
      const b = idx % sizeB;
      for (const m of moves) {
        const na = moveA[a * 18 + m];
        const nb = moveB[b * 18 + m];
        const nidx = na * sizeB + nb;
        if (table[nidx] === -1) {
          table[nidx] = depth;
          next.push(nidx);
        }
      }
    }
    frontier = next;
  }
  return table;
}

const ALL_MOVES = [];
for (let m = 0; m < 18; m++) ALL_MOVES.push(m);
// Phase 2 moves: U,U2,U', D,D2,D', R2, F2, L2, B2
const PHASE2_MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];

const twistSlicePrune = buildPrune(N_TWIST, N_SLICE, twistMove, sliceMove, ALL_MOVES);
const flipSlicePrune = buildPrune(N_FLIP, N_SLICE, flipMove, sliceMove, ALL_MOVES);
const cornerSlicePrune = buildPrune(N_CPERM, N_SPERM, cornerPermMove, slicePermMove, PHASE2_MOVES);
const edgeSlicePrune = buildPrune(N_EPERM, N_SPERM, edgePermMove, slicePermMove, PHASE2_MOVES);

function phase1H(twist, flip, slice) {
  const a = twistSlicePrune[twist * N_SLICE + slice];
  const b = flipSlicePrune[flip * N_SLICE + slice];
  return a > b ? a : b;
}
function phase2H(cperm, eperm, sperm) {
  const a = cornerSlicePrune[cperm * N_SPERM + sperm];
  const b = edgeSlicePrune[eperm * N_SPERM + sperm];
  return a > b ? a : b;
}

// ------------------------------------------------------------------- search
const BUDGET_EXCEEDED = Symbol('budget');
const budget = { used: 0, limit: 0 };
function tick() {
  if (++budget.used > budget.limit) throw BUDGET_EXCEEDED;
}

const axisOf = (face) => (face < 3 ? face : face - 3);

// Phase 2 DFS. Returns true when a solution of length <= bound was stored in `path`.
function phase2DFS(cperm, eperm, sperm, depth, bound, prevFace, path) {
  tick();
  if (cperm === 0 && eperm === 0 && sperm === 0) return true;
  if (depth === bound) return false;
  // generate children with their heuristic, best first
  const kids = [];
  for (const m of PHASE2_MOVES) {
    const face = (m / 3) | 0;
    if (prevFace >= 0) {
      if (face === prevFace) continue;
      if (axisOf(face) === axisOf(prevFace) && face < prevFace) continue;
    }
    const nc = cornerPermMove[cperm * 18 + m];
    const ne = edgePermMove[eperm * 18 + m];
    const ns = slicePermMove[sperm * 18 + m];
    const h = phase2H(nc, ne, ns);
    if (depth + 1 + h > bound) continue;
    kids.push([h, m, nc, ne, ns]);
  }
  kids.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  for (const [, m, nc, ne, ns] of kids) {
    path.push(m);
    if (phase2DFS(nc, ne, ns, depth + 1, bound, (m / 3) | 0, path)) return true;
    path.pop();
  }
  return false;
}

// Phase 1 enumeration: DFS to exact depth d1, calling onEndpoint(path1) at every G1 endpoint.
// The cubie state is only materialised inside onEndpoint (lazy coordinate evaluation).
function phase1Enum(twist, flip, slice, depth, d1, prevFace, path1, onEndpoint) {
  tick();
  if (depth === d1) {
    if (twist === 0 && flip === 0 && slice === 0) onEndpoint(path1);
    return;
  }
  const kids = [];
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (prevFace >= 0) {
      if (face === prevFace) continue;
      if (axisOf(face) === axisOf(prevFace) && face < prevFace) continue;
    }
    const nt = twistMove[twist * 18 + m];
    const nf = flipMove[flip * 18 + m];
    const ns = sliceMove[slice * 18 + m];
    const h = phase1H(nt, nf, ns);
    if (depth + 1 + h > d1) continue;
    kids.push([h, m, nt, nf, ns]);
  }
  kids.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  for (const [, m, nt, nf, ns] of kids) {
    path1.push(m);
    phase1Enum(nt, nf, ns, depth + 1, d1, (m / 3) | 0, path1, onEndpoint);
    path1.pop();
  }
}

// Search for solutions of total length <= cap, improving out.best whenever a shorter one is
// found. Phase-1 endpoints are enumerated by increasing depth; phase 2 is solved optimally
// per endpoint under the incumbent cap, with per-endpoint caching of optimal solutions and
// proven lower bounds. Throws BUDGET_EXCEEDED when the node budget runs out (out.best kept).
function searchCube(cube, cap, out, cache) {
  const twist = getTwist(cube);
  const flip = getFlip(cube);
  const slice = getSlice(cube);
  const lb1 = phase1H(twist, flip, slice);
  for (let d1 = lb1; d1 <= cap; d1++) {
    if (out.best !== null && d1 >= out.best.length) break;
    phase1Enum(twist, flip, slice, 0, d1, -1, [], (path1) => {
      tick();
      const limit = (out.best === null ? cap : out.best.length - 1) - d1;
      if (limit < 0) return;
      const c2 = cloneCubie(cube);
      for (const m of path1) applyMove(c2, m);
      const cperm = getCornerPerm(c2);
      const eperm = getEdgePerm(c2);
      const sperm = getSlicePerm(c2);
      const key = (cperm * N_EPERM + eperm) * N_SPERM + sperm;
      const cached = cache.get(key);
      let startB = phase2H(cperm, eperm, sperm);
      if (cached !== undefined) {
        if (cached.sol !== null) {
          const total = d1 + cached.sol.length;
          if (out.best === null || total < out.best.length) out.best = path1.concat(cached.sol);
          return;
        }
        if (cached.proven > limit) return;
        if (cached.proven > startB) startB = cached.proven;
      }
      for (let b2 = startB; b2 <= limit; b2++) {
        const path2 = [];
        if (phase2DFS(cperm, eperm, sperm, 0, b2, -1, path2)) {
          cache.set(key, { proven: b2, sol: path2.slice() });
          const total = d1 + path2.length;
          if (out.best === null || total < out.best.length) out.best = path1.concat(path2);
          return;
        }
      }
      cache.set(key, { proven: limit + 1, sol: null });
    });
  }
}

function invertSolution(moves) {
  const out = [];
  for (let i = moves.length - 1; i >= 0; i--) {
    const m = moves[i];
    const face = (m / 3) | 0;
    const power = m % 3;
    out.push(face * 3 + (power === 1 ? 1 : 2 - power));
  }
  return out;
}

// Expected score gain of improving a solution from m moves to m-1, averaged over par in {14,15,16}
// with points(m) = 200 + 800*min(1, par/m)^2. Index by m.
const EXPECTED_GAIN = (() => {
  const pts = (m, par) => 200 + 800 * Math.min(1, par / m) ** 2;
  const table = new Array(64).fill(0);
  for (let m = 15; m < 64; m++) {
    let s = 0;
    for (const par of [14, 15, 16]) s += pts(m - 1, par) - pts(m, par);
    table[m] = s / 3;
  }
  return table;
})();

const SATURATED = 14; // <=14 moves scores the maximum for every par in [14,16]

// One improvement attempt on a cube: search for solutions of length <= cap (26 for a first
// solution, best-1 afterwards), alternating the cube and its inverse between attempts.
// `state` carries the incumbent best and the per-direction endpoint caches across slices.
function attemptSolve(state, nodeSlice) {
  budget.limit = budget.used + nodeSlice;
  const cube = state.useInverse ? state.inverse : state.cube;
  const cap = state.best === null ? 26 : state.best.length - 1;
  if (cap < 0) return;
  const out = { best: null };
  try {
    searchCube(cube, cap, out, state.useInverse ? state.cacheInv : state.cacheFwd);
  } catch (e) {
    if (e !== BUDGET_EXCEEDED) throw e;
  }
  if (out.best !== null) {
    const moves = state.useInverse ? invertSolution(out.best) : out.best;
    if (state.best === null || moves.length < state.best.length) state.best = moves;
  }
  state.useInverse = !state.useInverse;
}

function solveAll(cubes) {
  const states = cubes.map((cube) => ({
    cube,
    inverse: invertCubie(cube),
    best: null,
    useInverse: false,
    cacheFwd: new Map(),
    cacheInv: new Map(),
  }));
  // Phase A: every cube gets a first solution.
  for (const st of states) {
    if (isSolved(st.cube)) { st.best = []; continue; }
    attemptSolve(st, FIRST_SLICE);
    let guard = 0;
    while (st.best === null && guard++ < 12) attemptSolve(st, FIRST_SLICE);
  }
  // Phase B: marginal-gain allocation until the global node budget is spent.
  for (;;) {
    let pick = null;
    let pickGain = -1;
    for (const st of states) {
      if (st.best === null || st.best.length <= SATURATED) continue;
      const g = EXPECTED_GAIN[Math.min(st.best.length, 63)];
      if (g > pickGain) { pickGain = g; pick = st; }
    }
    if (pick === null) break;
    if (budget.used + IMPROVE_SLICE > TOTAL_NODE_BUDGET) break;
    attemptSolve(pick, IMPROVE_SLICE);
  }
  return states.map((st) => st.best);
}

// Node budgets (calibrated so the whole set runs well inside the 60 s wall on a slower server).
const FIRST_SLICE = 3000000;
const IMPROVE_SLICE = 2000000;
const TOTAL_NODE_BUDGET = 40000000;

// ------------------------------------------------------------------------ I/O
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

function verify(cube, moves) {
  const c = cloneCubie(cube);
  for (const m of moves) applyMove(c, m);
  return isSolved(c);
}

function main() {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  const ids = readdirSync(I).sort();
  const cubes = ids.map((id) => cubieFromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim()));
  const solutions = solveAll(cubes);
  for (let i = 0; i < ids.length; i++) {
    let moves = solutions[i];
    if (moves === null || !verify(cubes[i], moves)) moves = [];
    mkdirSync(join(O, ids[i]), { recursive: true });
    writeFileSync(join(O, ids[i], 'solution.txt'), moves.map(moveName).join(' ') + '\n');
  }
}

main();
