// Rubik's Cube solver — Kociemba two-phase algorithm with deep deterministic search.
// Node 22, standard library only, no dependencies, no network.
//
// Reads /input/<id>/cube.txt (54-letter facelet string, Kociemba order U R F D L B)
// and writes /output/<id>/solution.txt (space-separated half-turn-metric moves).
//
// Search design (min2phase style): phase-1 solutions are enumerated by increasing
// depth with children ordered by pruning value (best first); for every phase-1
// endpoint the phase-2 subproblem is solved optimally (IDA* with corner/slice
// and UD-edge/slice pruning tables, results cached per endpoint) under a cap set
// by the incumbent best total length. Each cube is searched in both directions
// (the cube and its inverse) and the shorter solution wins. The whole search is
// budgeted by node count, never by the wall clock, so two runs on the same input
// produce byte-identical output. Every solution is verified by replaying it on
// the input cube before it is written.
//
// Cubie conventions follow the competition kit's cube model (itself ported from
// cubejs 1.3.2, MIT, Copyright (c) 2013-2017 Petri Lehtinen, (c) 2018 Ludovic
// Fernandez): corners URF UFL ULB UBR DFR DLF DBL DRB, edges UR UF UL UB DR DF DL
// DB FR FL BL BR, moves numbered face*3+power (power 0 quarter, 1 half, 2 counter).

import { chmodSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
const [URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB] = [0, 1, 2, 3, 4, 5, 6, 7];
const [UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

// The six clockwise quarter turns as cubie permutations + orientation changes.
const BASIC = [
  { cp: [UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

function identityCubie() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}

// Cube c followed by turn m (a BASIC entry): cp[to] = c.cp[m.cp[to]], orientations add.
function multiply(c, m) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let to = 0; to < 8; to++) { const from = m.cp[to]; cp[to] = c.cp[from]; co[to] = (c.co[from] + m.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { const from = m.ep[to]; ep[to] = c.ep[from]; eo[to] = (c.eo[from] + m.eo[to]) % 2; }
  return { cp, co, ep, eo };
}

const _scp = new Array(8), _sco = new Array(8), _sep = new Array(12), _seo = new Array(12);
// In-place: c = c followed by turn m (no allocation).
function multiplyInPlace(c, m) {
  for (let to = 0; to < 8; to++) { const from = m.cp[to]; _scp[to] = c.cp[from]; _sco[to] = (c.co[from] + m.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { const from = m.ep[to]; _sep[to] = c.ep[from]; _seo[to] = (c.eo[from] + m.eo[to]) % 2; }
  for (let i = 0; i < 8; i++) { c.cp[i] = _scp[i]; c.co[i] = _sco[i]; }
  for (let i = 0; i < 12; i++) { c.ep[i] = _sep[i]; c.eo[i] = _seo[i]; }
}
function applyMoveInPlace(c, mv) {
  const face = BASIC[(mv / 3) | 0];
  for (let k = 0; k <= mv % 3; k++) multiplyInPlace(c, face);
}
function cloneCubie(c) { return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() }; }
// Reused scratch cubie for phase-1 endpoint evaluation (avoids per-goal allocation).
const _goalCubie = identityCubie();

// Apply move number mv (0..17) to a cubie, returning a new cubie.
function applyMove(c, mv) {
  const face = BASIC[(mv / 3) | 0];
  let r = c;
  for (let k = 0; k <= mv % 3; k++) r = multiply(r, face);
  return r;
}

function isSolvedCubie(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

const moveName = (mv) => FACES[(mv / 3) | 0] + ['', '2', "'"][mv % 3];

// ---- Facelet string <-> cubie (Kociemba order, as in the kit) ----
const fpos = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [fpos('U', 9), fpos('R', 1), fpos('F', 3)], [fpos('U', 7), fpos('F', 1), fpos('L', 3)],
  [fpos('U', 1), fpos('L', 1), fpos('B', 3)], [fpos('U', 3), fpos('B', 1), fpos('R', 3)],
  [fpos('D', 3), fpos('F', 9), fpos('R', 7)], [fpos('D', 1), fpos('L', 9), fpos('F', 7)],
  [fpos('D', 7), fpos('B', 9), fpos('L', 7)], [fpos('D', 9), fpos('R', 9), fpos('B', 7)],
];
const EDGE_FACELET = [
  [fpos('U', 6), fpos('R', 2)], [fpos('U', 8), fpos('F', 2)], [fpos('U', 4), fpos('L', 2)], [fpos('U', 2), fpos('B', 2)],
  [fpos('D', 6), fpos('R', 8)], [fpos('D', 2), fpos('F', 8)], [fpos('D', 4), fpos('L', 8)], [fpos('D', 8), fpos('B', 8)],
  [fpos('F', 6), fpos('R', 4)], [fpos('F', 4), fpos('L', 6)], [fpos('B', 6), fpos('L', 4)], [fpos('B', 4), fpos('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = identityCubie();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

// ---- Coordinates ----
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

function permIndex(p) {
  let idx = 0;
  const n = p.length;
  for (let i = 0; i < n; i++) {
    let cnt = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) cnt++;
    idx += cnt * FACT[n - 1 - i];
  }
  return idx;
}

function permFromIndex(idx, n) {
  const elems = [];
  for (let i = 0; i < n; i++) elems.push(i);
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const k = (idx / FACT[i]) | 0;
    idx -= k * FACT[i];
    out.push(elems.splice(k, 1)[0]);
  }
  return out;
}

const twistOf = (co) => { let t = 0; for (let i = 0; i < 7; i++) t = t * 3 + co[i]; return t; };
const flipOf = (eo) => { let f = 0; for (let i = 0; i < 11; i++) f = f * 2 + eo[i]; return f; };

// Slice coordinate: which 4 of the 12 edge positions hold the slice edges (FR FL BL BR).
const SLICE_INDEX = new Int16Array(4096).fill(-1);
const SLICE_MASKS = [];
for (let mask = 0; mask < 4096; mask++) {
  let c = 0;
  for (let i = 0; i < 12; i++) if ((mask >> i) & 1) c++;
  if (c === 4) { SLICE_INDEX[mask] = SLICE_MASKS.length; SLICE_MASKS.push(mask); }
}
function sliceOf(ep) {
  let mask = 0;
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) mask |= 1 << i;
  return SLICE_INDEX[mask];
}
const SLICE_SOLVED = sliceOf([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);

const N_TWIST = 2187, N_FLIP = 2048, N_SLICE = 495, N_PERM8 = 40320, N_PERM4 = 24;

// Representative cubies, one per coordinate value (for move-table generation).
function cubieForTwist(t) {
  const c = identityCubie();
  let s = 0;
  for (let i = 6; i >= 0; i--) { c.co[i] = t % 3; s += c.co[i]; t = (t / 3) | 0; }
  c.co[7] = (3 - (s % 3)) % 3;
  return c;
}
function cubieForFlip(fl) {
  const c = identityCubie();
  let s = 0;
  for (let i = 10; i >= 0; i--) { c.eo[i] = fl % 2; s += c.eo[i]; fl = (fl / 2) | 0; }
  c.eo[11] = s % 2;
  return c;
}
function cubieForSlice(s) {
  const c = identityCubie();
  const mask = SLICE_MASKS[s];
  const sliceEdges = [8, 9, 10, 11], udEdges = [0, 1, 2, 3, 4, 5, 6, 7];
  let si = 0, ui = 0;
  for (let i = 0; i < 12; i++) c.ep[i] = ((mask >> i) & 1) ? sliceEdges[si++] : udEdges[ui++];
  return c;
}
function cubieForCornerPerm(p) { const c = identityCubie(); c.cp = permFromIndex(p, 8); return c; }
function cubieForUDEdgePerm(p) { const c = identityCubie(); const perm = permFromIndex(p, 8); for (let i = 0; i < 8; i++) c.ep[i] = perm[i]; return c; }
function cubieForSlicePerm(p) { const c = identityCubie(); const perm = permFromIndex(p, 4); for (let i = 0; i < 4; i++) c.ep[8 + i] = perm[i] + 8; return c; }

const udEdgePermOf = (ep) => permIndex(ep.slice(0, 8));
const slicePermOf = (ep) => permIndex(ep.slice(8, 12).map((x) => x - 8));

// ---- Move tables and pruning tables (generated once at startup) ----
function buildMoveTable(size, makeCubie, coordOf) {
  const table = new Uint16Array(size * 18);
  for (let coord = 0; coord < size; coord++) {
    const cubie = makeCubie(coord);
    for (let m = 0; m < 18; m++) table[coord * 18 + m] = coordOf(applyMove(cubie, m));
  }
  return table;
}

// BFS distance table over a pair of coordinates, from the solved pair.
function buildPrune(sizeA, sizeB, moveA, moveB, moves, startA, startB) {
  const prune = new Uint8Array(sizeA * sizeB).fill(255);
  const queue = new Int32Array(sizeA * sizeB);
  let head = 0, tail = 0;
  const start = startA * sizeB + startB;
  prune[start] = 0;
  queue[tail++] = start;
  while (head < tail) {
    const idx = queue[head++];
    const a = (idx / sizeB) | 0, b = idx % sizeB;
    const d = prune[idx] + 1;
    const aBase = a * 18, bBase = b * 18;
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const nidx = moveA[aBase + m] * sizeB + moveB[bBase + m];
      if (prune[nidx] === 255) { prune[nidx] = d; queue[tail++] = nidx; }
    }
  }
  return prune;
}

const ALL_MOVES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
// Phase 2 keeps U/D quarter turns and half turns of R F L B: U U2 U' R2 F2 D D2 D' L2 B2.
const PHASE2_MOVES = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];

let TWIST_MOVE, FLIP_MOVE, SLICE_MOVE, CORNER_MOVE, UDEDGE_MOVE, SLICEPERM_MOVE;
let TWIST_SLICE_PRUNE, FLIP_SLICE_PRUNE, CORNER_SLICE_PRUNE, UDEDGE_SLICE_PRUNE;

function buildTables() {
  TWIST_MOVE = buildMoveTable(N_TWIST, cubieForTwist, (c) => twistOf(c.co));
  FLIP_MOVE = buildMoveTable(N_FLIP, cubieForFlip, (c) => flipOf(c.eo));
  SLICE_MOVE = buildMoveTable(N_SLICE, cubieForSlice, (c) => sliceOf(c.ep));
  CORNER_MOVE = buildMoveTable(N_PERM8, cubieForCornerPerm, (c) => permIndex(c.cp));
  UDEDGE_MOVE = buildMoveTable(N_PERM8, cubieForUDEdgePerm, (c) => udEdgePermOf(c.ep));
  SLICEPERM_MOVE = buildMoveTable(N_PERM4, cubieForSlicePerm, (c) => slicePermOf(c.ep));
  TWIST_SLICE_PRUNE = buildPrune(N_TWIST, N_SLICE, TWIST_MOVE, SLICE_MOVE, ALL_MOVES, 0, SLICE_SOLVED);
  FLIP_SLICE_PRUNE = buildPrune(N_FLIP, N_SLICE, FLIP_MOVE, SLICE_MOVE, ALL_MOVES, 0, SLICE_SOLVED);
  CORNER_SLICE_PRUNE = buildPrune(N_PERM8, N_PERM4, CORNER_MOVE, SLICEPERM_MOVE, PHASE2_MOVES, 0, 0);
  UDEDGE_SLICE_PRUNE = buildPrune(N_PERM8, N_PERM4, UDEDGE_MOVE, SLICEPERM_MOVE, PHASE2_MOVES, 0, 0);
}

// ---- Phase 2: optimal IDA* over corner perm, UD-edge perm, slice perm ----
// Children are tried in order of increasing pruning value (best first), which
// finds solutions at a given depth limit much sooner.
const P2_M = new Int32Array(10 * 32), P2_P = new Int32Array(10 * 32);
const P2_C = new Int32Array(10 * 32), P2_U = new Int32Array(10 * 32), P2_S = new Int32Array(10 * 32);

function phase2DFS(cp, uep, sp, depth, limit, prevFace, prevAxis, path, ctx) {
  if (ctx.nodes >= ctx.limit) return false;
  ctx.nodes++;
  if (cp === 0 && uep === 0 && sp === 0) return true;
  const prune = Math.max(CORNER_SLICE_PRUNE[cp * 24 + sp], UDEDGE_SLICE_PRUNE[uep * 24 + sp]);
  if (prune > limit - depth) return false;
  if (depth === limit) return false;
  const base = depth * 10;
  let n = 0;
  for (let i = 0; i < PHASE2_MOVES.length; i++) {
    const m = PHASE2_MOVES[i];
    const face = (m / 3) | 0, axis = face % 3;
    if (face === prevFace) continue;
    if (axis === prevAxis && face < prevFace) continue;
    const nc = CORNER_MOVE[cp * 18 + m], nu = UDEDGE_MOVE[uep * 18 + m], ns = SLICEPERM_MOVE[sp * 18 + m];
    const pr = Math.max(CORNER_SLICE_PRUNE[nc * 24 + ns], UDEDGE_SLICE_PRUNE[nu * 24 + ns]);
    if (pr > limit - depth - 1) continue;
    P2_M[base + n] = m; P2_P[base + n] = pr; P2_C[base + n] = nc; P2_U[base + n] = nu; P2_S[base + n] = ns;
    n++;
  }
  for (let pv = 0; pv <= 18; pv++) {
    for (let i = 0; i < n; i++) {
      if (P2_P[base + i] !== pv) continue;
      const m = P2_M[base + i];
      const face = (m / 3) | 0, axis = face % 3;
      path.push(m);
      if (phase2DFS(P2_C[base + i], P2_U[base + i], P2_S[base + i], depth + 1, limit, face, axis, path, ctx)) return true;
      path.pop();
      if (ctx.nodes >= ctx.limit) return false;
    }
  }
  return false;
}

// Optimal phase-2 solution within maxDepth, or null. Results are cached per
// endpoint: a found solution (always optimal) or a proven lower bound.
function phase2Solve(cp, uep, sp, maxDepth, ctx) {
  const key = (cp * 40320 + uep) * 24 + sp;
  const cached = ctx.cache.get(key);
  let lb = 0;
  if (cached !== undefined) {
    if (Array.isArray(cached)) return cached.length <= maxDepth ? cached : null;
    lb = cached; // proven: no solution shorter than lb
    if (lb > maxDepth) return null;
  }
  const h = Math.max(CORNER_SLICE_PRUNE[cp * 24 + sp], UDEDGE_SLICE_PRUNE[uep * 24 + sp], lb);
  for (let limit = h; limit <= maxDepth; limit++) {
    const path = [];
    if (phase2DFS(cp, uep, sp, 0, limit, -1, -1, path, ctx)) {
      ctx.cache.set(key, path.slice());
      return path;
    }
    if (ctx.nodes >= ctx.limit) return null;
  }
  // Exhausted up to maxDepth without hitting the node budget: record the bound.
  ctx.cache.set(key, maxDepth + 1);
  return null;
}

// Scratch candidate buffers for phase-1 move ordering (one slot per depth).
const P1_M = new Int32Array(18 * 16), P1_P = new Int32Array(18 * 16);
const P1_T = new Int32Array(18 * 16), P1_F = new Int32Array(18 * 16), P1_S = new Int32Array(18 * 16);
const P1_O = new Int32Array(18 * 16);
const P1_CNT = Array.from({ length: 16 }, () => new Int32Array(13));

// ---- Phase 1: enumerate endpoints at an exact depth, hand each to phase 2 ----
// Children are tried in order of increasing pruning value (counting sort by
// prune, stable by move number), so promising endpoints are reached first and
// the incumbent best length tightens early.
function phase1DFS(twist, flip, slice, depth, maxDepth, prevFace, prevAxis, path, ctx) {
  if (ctx.nodes >= ctx.limit) return;
  ctx.nodes++;
  const prune = Math.max(TWIST_SLICE_PRUNE[twist * 495 + slice], FLIP_SLICE_PRUNE[flip * 495 + slice]);
  if (prune > maxDepth - depth) return;
  if (depth === maxDepth) {
    if (twist === 0 && flip === 0 && slice === SLICE_SOLVED) ctx.onGoal(path);
    return;
  }
  const base = depth * 18;
  let n = 0;
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0, axis = face % 3;
    if (face === prevFace) continue;
    if (axis === prevAxis && face < prevFace) continue;
    const nt = TWIST_MOVE[twist * 18 + m], ns = SLICE_MOVE[slice * 18 + m];
    let pr = TWIST_SLICE_PRUNE[nt * 495 + ns];
    if (pr > maxDepth - depth - 1) continue;
    const nf = FLIP_MOVE[flip * 18 + m];
    const fp = FLIP_SLICE_PRUNE[nf * 495 + ns];
    if (fp > pr) pr = fp;
    if (pr > maxDepth - depth - 1) continue;
    P1_M[base + n] = m; P1_P[base + n] = pr; P1_T[base + n] = nt; P1_F[base + n] = nf; P1_S[base + n] = ns;
    n++;
  }
  // Counting sort candidates by prune value (0..12) into P1_O[base..base+n).
  const cnt = P1_CNT[depth];
  cnt.fill(0);
  for (let i = 0; i < n; i++) cnt[P1_P[base + i]]++;
  let acc = 0;
  for (let pv = 0; pv <= 12; pv++) { const c = cnt[pv]; cnt[pv] = acc; acc += c; }
  for (let i = 0; i < n; i++) P1_O[base + cnt[P1_P[base + i]]++] = i;
  for (let k = 0; k < n; k++) {
    const i = P1_O[base + k];
    const m = P1_M[base + i];
    const face = (m / 3) | 0, axis = face % 3;
    path.push(m);
    phase1DFS(P1_T[base + i], P1_F[base + i], P1_S[base + i], depth + 1, maxDepth, face, axis, path, ctx);
    path.pop();
    if (ctx.nodes >= ctx.limit) return;
  }
}

// Deep two-phase solve: shortest total found within the node budget, or null.
function solveCubie(cubie, nodeLimit) {
  const ctx = { nodes: 0, limit: nodeLimit, cache: new Map(), onGoal: null };
  let best = null;
  let bestLen = 41; // sentinel above any two-phase length (<= 12 + 18)
  const t0 = twistOf(cubie.co), f0 = flipOf(cubie.eo), s0 = sliceOf(cubie.ep);
  const h1 = Math.max(TWIST_SLICE_PRUNE[t0 * 495 + s0], FLIP_SLICE_PRUNE[f0 * 495 + s0]);
  ctx.onGoal = (p1) => {
    // Endpoint evaluation is real work (cubie replay + coordinates), so it is
    // charged against the same node budget; this keeps total work bounded
    // even on cubes with very many phase-1 endpoints.
    ctx.nodes += 8;
    const c = _goalCubie;
    for (let i = 0; i < 8; i++) { c.cp[i] = cubie.cp[i]; c.co[i] = cubie.co[i]; }
    for (let i = 0; i < 12; i++) { c.ep[i] = cubie.ep[i]; c.eo[i] = cubie.eo[i]; }
    for (let i = 0; i < p1.length; i++) applyMoveInPlace(c, p1[i]);
    const cp = permIndex(c.cp), uep = udEdgePermOf(c.ep), sp = slicePermOf(c.ep);
    const h2 = Math.max(CORNER_SLICE_PRUNE[cp * 24 + sp], UDEDGE_SLICE_PRUNE[uep * 24 + sp]);
    if (p1.length + h2 >= bestLen) return;
    const p2 = phase2Solve(cp, uep, sp, bestLen - 1 - p1.length, ctx);
    if (p2 !== null) {
      const total = p1.length + p2.length;
      if (total < bestLen) { bestLen = total; best = p1.concat(p2); }
    }
  };
  for (let d1 = h1; d1 <= 12 && d1 < bestLen; d1++) {
    phase1DFS(t0, f0, s0, 0, d1, -1, -1, [], ctx);
    if (ctx.nodes >= ctx.limit) break;
  }
  return best;
}

// Fallback: first phase-1 endpoint (shortest phase 1), then optimal phase 2.
// Used only if the deep search somehow returns nothing; keeps every cube answered.
function fallbackSolve(cubie) {
  const ctx = { nodes: 0, limit: 1500000, cache: new Map(), onGoal: null };
  const t0 = twistOf(cubie.co), f0 = flipOf(cubie.eo), s0 = sliceOf(cubie.ep);
  const h1 = Math.max(TWIST_SLICE_PRUNE[t0 * 495 + s0], FLIP_SLICE_PRUNE[f0 * 495 + s0]);
  let found = null;
  // Stop the enumeration at the first endpoint: zeroing the budget unwinds the DFS.
  ctx.onGoal = (p1) => { if (found === null) { found = p1.slice(); ctx.limit = 0; } };
  for (let d1 = h1; d1 <= 12 && found === null; d1++) {
    phase1DFS(t0, f0, s0, 0, d1, -1, -1, [], ctx);
  }
  if (found === null) return null;
  const c = cloneCubie(cubie);
  for (let i = 0; i < found.length; i++) applyMoveInPlace(c, found[i]);
  const ctx2 = { nodes: 0, limit: 1500000, cache: new Map(), onGoal: null };
  const p2 = phase2Solve(permIndex(c.cp), udEdgePermOf(c.ep), slicePermOf(c.ep), 25, ctx2);
  return p2 === null ? null : found.concat(p2);
}

// The inverse cube: solving it and inverting the solution often gives a
// different (sometimes shorter) answer, so both directions are searched.
function inverseCubie(c) {
  const inv = identityCubie();
  for (let i = 0; i < 8; i++) { inv.cp[c.cp[i]] = i; inv.co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { inv.ep[c.ep[i]] = i; inv.eo[c.ep[i]] = c.eo[i]; }
  return inv;
}
const INV_POWER = [2, 1, 0];
function invertSolution(sol) {
  const out = [];
  for (let i = sol.length - 1; i >= 0; i--) { const m = sol[i]; out.push(((m / 3) | 0) * 3 + INV_POWER[m % 3]); }
  return out;
}

function solveVerified(cubie) {
  let solution = solveCubie(cubie, NODE_BUDGET);
  const invSol = solveCubie(inverseCubie(cubie), NODE_BUDGET);
  if (invSol !== null) {
    const flipped = invertSolution(invSol);
    if (solution === null || flipped.length < solution.length) solution = flipped;
  }
  if (solution === null) solution = fallbackSolve(cubie);
  if (solution !== null) {
    const c = cloneCubie(cubie);
    for (let i = 0; i < solution.length; i++) applyMoveInPlace(c, solution[i]);
    if (!isSolvedCubie(c)) solution = fallbackSolve(cubie);
  }
  return solution === null ? [] : solution;
}

// Deterministic work budget per search direction (nodes, never the clock).
// Sized so that even if every cube burns its full budget in both directions,
// the whole set stays well inside the 60 s wall on a slower grader machine.
const NODE_BUDGET = 2600000;

// ---- Main ----
const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildTables();
for (const id of readdirSync(INPUT_DIR).sort()) {
  let solution = [];
  try {
    const text = readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').trim();
    const cubie = fromFacelets(text);
    if (cubie !== null) solution = solveVerified(cubie);
  } catch {
    solution = [];
  }
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  const body = solution.map(moveName).join(' ');
  const outFile = join(OUTPUT_DIR, id, 'solution.txt');
  writeFileSync(outFile, body === '' ? '\n' : body + '\n', { mode: 0o644 });
  try { chmodSync(outFile, 0o644); } catch { /* mode is best-effort */ }
}
