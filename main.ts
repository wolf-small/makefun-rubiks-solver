// Rubik's Cube solver v3 — Kociemba two-phase, single file, Node 22, stdlib only.
// Fresh implementation for make.fun bounty rubiks-cube-solver-01-run-20261206.
// Search is budgeted by deterministic node counts (never wall clock), so repeated
// runs on the same input produce byte-identical output. Every solution is verified
// by replaying it on the input cube before being written.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
// Cubie conventions match the kit's cube model: corners URF UFL ULB UBR DFR DLF DBL DRB,
// edges UR UF UL UB DR DF DL DB FR FL BL BR. A move is face*3+power
// (power 0 = quarter CW, 1 = half, 2 = quarter CCW), faces in U R F D L B order.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

type Cubie = { cp: number[]; co: number[]; ep: number[]; eo: number[] };
const solvedCubie = (): Cubie => ({
  cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
  ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
});
function multiply(a: Cubie, m: Cubie): Cubie {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let to = 0; to < 8; to++) { const f = m.cp[to]; cp[to] = a.cp[f]; co[to] = (a.co[f] + m.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { const f = m.ep[to]; ep[to] = a.ep[f]; eo[to] = (a.eo[f] + m.eo[to]) % 2; }
  return { cp, co, ep, eo };
}
// MOVES[m]: cubie effect of move m (BASIC[face] applied power+1 times).
const MOVES: Cubie[] = [];
for (let face = 0; face < 6; face++) {
  let cur = solvedCubie();
  for (let p = 0; p < 3; p++) { cur = multiply(cur, BASIC[face]); MOVES.push(cur); }
}
function applyMoves(c: Cubie, moves: number[]): Cubie {
  let cur = c;
  for (const m of moves) cur = multiply(cur, MOVES[m]);
  return cur;
}
const isSolved = (c: Cubie): boolean =>
  c.cp.every((v, i) => v === i) && c.co.every((v) => v === 0) &&
  c.ep.every((v, i) => v === i) && c.eo.every((v) => v === 0);
function inverseCubie(c: Cubie): Cubie {
  const inv = solvedCubie();
  for (let i = 0; i < 8; i++) { inv.cp[c.cp[i]] = i; inv.co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { inv.ep[c.ep[i]] = i; inv.eo[c.ep[i]] = c.eo[i]; }
  return inv;
}
const invMove = (m: number): number => ((m / 3) | 0) * 3 + (2 - (m % 3));

// ---- facelet string -> cubie (Kociemba order U R F D L B) ----
const fidx = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [fidx('U', 9), fidx('R', 1), fidx('F', 3)], [fidx('U', 7), fidx('F', 1), fidx('L', 3)],
  [fidx('U', 1), fidx('L', 1), fidx('B', 3)], [fidx('U', 3), fidx('B', 1), fidx('R', 3)],
  [fidx('D', 3), fidx('F', 9), fidx('R', 7)], [fidx('D', 1), fidx('L', 9), fidx('F', 7)],
  [fidx('D', 7), fidx('B', 9), fidx('L', 7)], [fidx('D', 9), fidx('R', 9), fidx('B', 7)],
];
const EDGE_FACELET = [
  [fidx('U', 6), fidx('R', 2)], [fidx('U', 8), fidx('F', 2)], [fidx('U', 4), fidx('L', 2)], [fidx('U', 2), fidx('B', 2)],
  [fidx('D', 6), fidx('R', 8)], [fidx('D', 2), fidx('F', 8)], [fidx('D', 4), fidx('L', 8)], [fidx('D', 8), fidx('B', 8)],
  [fidx('F', 6), fidx('R', 4)], [fidx('F', 4), fidx('L', 6)], [fidx('B', 6), fidx('L', 4)], [fidx('B', 4), fidx('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];
function fromFacelets(s: string): Cubie | null {
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCubie();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); c.cp[i] = j; c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); c.ep[i] = j; c.eo[i] = o;
  }
  return c;
}

// ---- coordinates ----
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const BINOM: number[][] = [];
for (let n = 0; n <= 12; n++) { BINOM.push(new Array(13).fill(0)); BINOM[n][0] = 1; for (let k = 1; k <= n; k++) BINOM[n][k] = BINOM[n - 1][k - 1] + BINOM[n - 1][k]; }
const twistOf = (co: number[]): number => { let t = 0, p = 1; for (let i = 0; i < 7; i++) { t += co[i] * p; p *= 3; } return t; };
const flipOf = (eo: number[]): number => { let t = 0, p = 1; for (let i = 0; i < 11; i++) { t += eo[i] * p; p *= 2; } return t; };
function sliceOf(ep: number[]): number {
  let idx = 0, k = 0;
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) { idx += BINOM[i][k + 1]; k++; }
  return idx;
}
function permIndex(p: number[]): number {
  let idx = 0;
  for (let i = 0; i < p.length; i++) { let smaller = 0; for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) smaller++; idx += smaller * FACT[p.length - 1 - i]; }
  return idx;
}
function permFromIndex(idx: number, n: number): number[] {
  const avail = Array.from({ length: n }, (_, i) => i);
  const out: number[] = [];
  for (let i = n - 1; i >= 0; i--) { const q = Math.floor(idx / FACT[i]); idx -= q * FACT[i]; out.push(avail.splice(q, 1)[0]); }
  return out;
}
const cornerPermOf = (cp: number[]): number => permIndex(cp);
const udEdgePermOf = (ep: number[]): number => permIndex(ep.slice(0, 8));
const slicePermOf = (ep: number[]): number => permIndex(ep.slice(8, 12).map((v) => v - 8));

// ---- move tables (generated at startup) ----
const NTWIST = 2187, NFLIP = 2048, NSLICE = 495, NPERM = 40320, NSPERM = 24;
const twistMove = new Uint16Array(NTWIST * 18);
const flipMove = new Uint16Array(NFLIP * 18);
const sliceMove = new Uint16Array(NSLICE * 18);
const cornerMove = new Uint16Array(NPERM * 18);
const udEdgeMove = new Uint16Array(NPERM * 18);
const slicePermMove = new Uint16Array(NSPERM * 18);
const P2MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16]; // U U2 U' D D2 D' R2 F2 L2 B2
function buildMoveTables(): void {
  for (let t = 0; t < NTWIST; t++) {
    const co = new Array(8).fill(0); let x = t, sum = 0;
    for (let i = 0; i < 7; i++) { co[i] = x % 3; sum += co[i]; x = (x / 3) | 0; }
    co[7] = (3 - (sum % 3)) % 3;
    const base: Cubie = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co, ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: new Array(12).fill(0) };
    for (let m = 0; m < 18; m++) twistMove[t * 18 + m] = twistOf(multiply(base, MOVES[m]).co);
  }
  for (let t = 0; t < NFLIP; t++) {
    const eo = new Array(12).fill(0); let sum = 0;
    for (let i = 0; i < 11; i++) { eo[i] = (t >> i) & 1; sum += eo[i]; }
    eo[11] = sum % 2;
    const base: Cubie = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo };
    for (let m = 0; m < 18; m++) flipMove[t * 18 + m] = flipOf(multiply(base, MOVES[m]).eo);
  }
  for (let s = 0; s < NSLICE; s++) {
    // decode slice positions p0<p1<p2<p3 with index = C(p0,1)+C(p1,2)+C(p2,3)+C(p3,4)
    const pos: number[] = []; let rem = s;
    for (let k = 4; k >= 1; k--) { let p = k - 1; while (BINOM[p + 1][k] <= rem) p++; pos.unshift(p); rem -= BINOM[p][k]; }
    const ep = new Array(12).fill(-1);
    pos.forEach((p, i) => { ep[p] = 8 + i; });
    let nxt = 0; for (let i = 0; i < 12; i++) if (ep[i] < 0) ep[i] = nxt++;
    const base: Cubie = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep, eo: new Array(12).fill(0) };
    for (let m = 0; m < 18; m++) sliceMove[s * 18 + m] = sliceOf(multiply(base, MOVES[m]).ep);
  }
  for (let c = 0; c < NPERM; c++) {
    const cp = permFromIndex(c, 8);
    const base: Cubie = { cp, co: new Array(8).fill(0), ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: new Array(12).fill(0) };
    for (let m = 0; m < 18; m++) cornerMove[c * 18 + m] = cornerPermOf(multiply(base, MOVES[m]).cp);
  }
  for (let c = 0; c < NPERM; c++) {
    const ud = permFromIndex(c, 8);
    const ep = [...ud, 8, 9, 10, 11];
    const base: Cubie = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep, eo: new Array(12).fill(0) };
    for (const m of P2MOVES) udEdgeMove[c * 18 + m] = udEdgePermOf(multiply(base, MOVES[m]).ep);
  }
  for (let c = 0; c < NSPERM; c++) {
    const sp = permFromIndex(c, 4).map((v) => v + 8);
    const ep = [0, 1, 2, 3, 4, 5, 6, 7, ...sp];
    const base: Cubie = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep, eo: new Array(12).fill(0) };
    for (const m of P2MOVES) slicePermMove[c * 18 + m] = slicePermOf(multiply(base, MOVES[m]).ep);
  }
}

// ---- pruning tables (BFS at startup) ----
const twistSlicePrune = new Uint8Array(NTWIST * NSLICE).fill(255);
const flipSlicePrune = new Uint8Array(NFLIP * NSLICE).fill(255);
const cornerSlicePrune = new Uint8Array(NPERM * NSPERM).fill(255);
const udEdgeSlicePrune = new Uint8Array(NPERM * NSPERM).fill(255);
function bfsPrune(table: Uint8Array, sizeA: number, sizeB: number, moveA: Uint16Array, moveB: Uint16Array, moves: number[], startIdx = 0): void {
  const queue = new Int32Array(sizeA * sizeB);
  let head = 0, tail = 0;
  table[startIdx] = 0; queue[tail++] = startIdx;
  while (head < tail) {
    const cur = queue[head++];
    const a = (cur / sizeB) | 0, b = cur % sizeB;
    const d = table[cur] + 1;
    for (const m of moves) {
      const na = moveA[a * 18 + m], nb = moveB[b * 18 + m];
      const nidx = na * sizeB + nb;
      if (table[nidx] === 255) { table[nidx] = d; queue[tail++] = nidx; }
    }
  }
}
const ALLMOVES = Array.from({ length: 18 }, (_, i) => i);
// Slice coordinate of the solved cube (slice edges in positions 8..11): the G1 target.
const SLICE_G1 = sliceOf([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
function buildPruneTables(): void {
  bfsPrune(twistSlicePrune, NTWIST, NSLICE, twistMove, sliceMove, ALLMOVES, SLICE_G1);
  bfsPrune(flipSlicePrune, NFLIP, NSLICE, flipMove, sliceMove, ALLMOVES, SLICE_G1);
  bfsPrune(cornerSlicePrune, NPERM, NSPERM, cornerMove, slicePermMove, P2MOVES);
  bfsPrune(udEdgeSlicePrune, NPERM, NSPERM, udEdgeMove, slicePermMove, P2MOVES);
}
const h1 = (twist: number, flip: number, slice: number): number =>
  Math.max(twistSlicePrune[twist * NSLICE + slice], flipSlicePrune[flip * NSLICE + slice]);
const h2 = (cp: number, udep: number, sp: number): number =>
  Math.max(cornerSlicePrune[cp * NSPERM + sp], udEdgeSlicePrune[udep * NSPERM + sp]);

// Legal next move: never same face twice; opposite faces only in one fixed order
// (faces 0..5 = U R F D L B; same axis when face % 3 equal).
function legal(prevFace: number, face: number): boolean {
  if (prevFace < 0) return true;
  if (face === prevFace) return false;
  if (face % 3 === prevFace % 3 && face < prevFace) return false;
  return true;
}

// ---- search state (shared across one cube solve) ----
let nodes = 0;
let nodeBudget = 0;
// Phase-2 cache: key -> exact solution moves, or proven lower bound (negative encoding).
const p2Cache = new Map<number, number[] | number>();

function phase2DFS(cp: number, udep: number, sp: number, depthLeft: number, prevFace: number, path: number[]): boolean {
  if (cp === 0 && udep === 0 && sp === 0) return true;
  if (depthLeft === 0) return false;
  if (h2(cp, udep, sp) > depthLeft) return false;
  // children ordered best-first by pruning value (encoded as h*32+m, numeric sort)
  const cand: number[] = [];
  for (const m of P2MOVES) {
    const face = (m / 3) | 0;
    if (!legal(prevFace, face)) continue;
    const ncp = cornerMove[cp * 18 + m], nudep = udEdgeMove[udep * 18 + m], nsp = slicePermMove[sp * 18 + m];
    const hh = h2(ncp, nudep, nsp);
    if (hh <= depthLeft - 1) cand.push(hh * 32 + m);
  }
  cand.sort((x, y) => x - y);
  for (const key of cand) {
    const m = key % 32;
    nodes++;
    if (nodes > nodeBudget) return false;
    path.push(m);
    if (phase2DFS(cornerMove[cp * 18 + m], udEdgeMove[udep * 18 + m], slicePermMove[sp * 18 + m], depthLeft - 1, (m / 3) | 0, path)) return true;
    path.pop();
    if (nodes > nodeBudget) return false;
  }
  return false;
}
// Solve phase 2 optimally up to maxDepth; returns moves or null. Uses/updates cache.
function solvePhase2(cp: number, udep: number, sp: number, maxDepth: number): number[] | null {
  if (cp === 0 && udep === 0 && sp === 0) return [];
  const key = (cp * NPERM + udep) * NSPERM + sp;
  const hit = p2Cache.get(key);
  if (Array.isArray(hit)) return hit.length <= maxDepth ? hit : null;
  if (typeof hit === 'number' && hit > maxDepth) return null; // proven lower bound
  const lb = Math.max(h2(cp, udep, sp), typeof hit === 'number' ? hit : 0);
  for (let d = lb; d <= maxDepth; d++) {
    const path: number[] = [];
    const before = nodes;
    if (phase2DFS(cp, udep, sp, d, -1, path)) {
      p2Cache.set(key, path.slice());
      return path;
    }
    if (nodes > nodeBudget) return null; // budget exhausted: no proof, don't cache bound
    void before;
    p2Cache.set(key, d + 1); // proven: optimal > d
  }
  return null;
}

type Endpoint = { p1: number[]; cp: number; udep: number; sp: number };
// Depth-first phase-1 search over paths of exactly the given length. Paths may pass
// through G1 states and leave again — those longer phase-1 routes reach different
// phase-2 endpoints, which is where shorter totals hide. Endpoints (G1 at full depth)
// are handed to `onEndpoint` immediately (streaming) so phase 2 can tighten the
// incumbent early.
function phase1DFS(twist: number, flip: number, slice: number, depthLeft: number, prevFace: number, path: number[], cube: Cubie, onEndpoint: (ep: Endpoint) => void): void {
  if (nodes > nodeBudget) return;
  if (depthLeft === 0) {
    if (twist === 0 && flip === 0 && slice === SLICE_G1) {
      nodes++; // endpoint evaluation charged to budget
      const end = applyMoves(cube, path);
      onEndpoint({ p1: path.slice(), cp: cornerPermOf(end.cp), udep: udEdgePermOf(end.ep), sp: slicePermOf(end.ep) });
    }
    return;
  }
  if (h1(twist, flip, slice) > depthLeft) return;
  const cand: number[] = [];
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (!legal(prevFace, face)) continue;
    const nt = twistMove[twist * 18 + m], nf = flipMove[flip * 18 + m], ns = sliceMove[slice * 18 + m];
    const hh = h1(nt, nf, ns);
    if (hh <= depthLeft - 1) cand.push(hh * 32 + m);
  }
  cand.sort((x, y) => x - y);
  for (const key of cand) {
    const m = key % 32;
    nodes++;
    if (nodes > nodeBudget) return;
    path.push(m);
    phase1DFS(twistMove[twist * 18 + m], flipMove[flip * 18 + m], sliceMove[slice * 18 + m], depthLeft - 1, (m / 3) | 0, path, cube, onEndpoint);
    path.pop();
    if (nodes > nodeBudget) return;
  }
}

// Solve one cube (one direction) within the shared node budget. Returns the best
// solution found with length strictly below `cap` (Infinity = any), or null.
function solveDirection(cube: Cubie, cap: number): number[] | null {
  let best: number[] | null = null;
  const bestLen = (): number => (best ? best.length : cap);
  const twist = twistOf(cube.co), flip = flipOf(cube.eo), slice = sliceOf(cube.ep);
  const lb1 = h1(twist, flip, slice);
  const seen = new Map<number, number>(); // endpoint key -> shortest phase-1 length seen
  for (let d1 = lb1; d1 <= 12; d1++) {
    if (nodes > nodeBudget) break;
    if (d1 >= bestLen()) break;
    phase1DFS(twist, flip, slice, d1, -1, [], cube, (ep) => {
      if (nodes > nodeBudget) return;
      const key = (ep.cp * NPERM + ep.udep) * NSPERM + ep.sp;
      const prevLen = seen.get(key);
      if (prevLen !== undefined && prevLen <= ep.p1.length) return;
      seen.set(key, ep.p1.length);
      const lb2 = h2(ep.cp, ep.udep, ep.sp);
      if (ep.p1.length + lb2 >= bestLen()) return;
      const maxP2 = bestLen() - 1 - ep.p1.length;
      if (maxP2 < lb2) return;
      const sol2 = solvePhase2(ep.cp, ep.udep, ep.sp, maxP2);
      if (sol2) {
        const total = [...ep.p1, ...sol2];
        if (total.length < bestLen()) best = total;
      }
    });
    if (best && best.length <= d1 + 1) break; // further d1 cannot beat best
  }
  return best;
}

// Merge adjacent same-face moves (phase boundary) to shorten the string.
function simplify(moves: number[]): number[] {
  const out: number[] = [];
  for (const m of moves) {
    const face = (m / 3) | 0, pow = m % 3;
    if (out.length) {
      const last = out[out.length - 1];
      if (((last / 3) | 0) === face) {
        const merged = ((last % 3) + pow + 2) % 4; // quarter counts: pow+1 each
        out.pop();
        if (merged !== 0) out.push(face * 3 + (merged - 1));
        continue;
      }
    }
    out.push(m);
  }
  return out;
}

// Solve one cubie (both directions) within `budget` nodes; returns the best solution
// with length strictly below `cap`, verified by replay, or null.
function solveCube(cube: Cubie, budget: number, cap: number): number[] | null {
  nodes = 0;
  nodeBudget = budget;
  let best: number[] | null = null;
  const fwd = solveDirection(cube, cap);
  if (fwd) best = fwd;
  if (nodes <= nodeBudget) {
    const inv = inverseCubie(cube);
    const invBest = solveDirection(inv, best ? best.length : cap);
    if (invBest) {
      // Map inverse-direction solution back: reverse order, invert each move.
      const mapped = invBest.slice().reverse().map(invMove);
      if (!best || mapped.length < best.length) best = mapped;
    }
  }
  if (!best) return null;
  const simple = simplify(best);
  // Verify by replay; fall back to the unsimplified (still valid) sequence if needed.
  if (isSolved(applyMoves(cube, simple))) return simple;
  if (isSolved(applyMoves(cube, best))) return best;
  return null;
}

// ---- whole-cube rotations (axis choice for phase 1) ----
// Facelet geometry: each facelet has a 3D position and outward normal. A rotation is a
// signed permutation matrix; rotating the facelet string (with colours relabelled so
// centres stay fixed) gives the same cube seen with a different UD axis, which changes
// the two-phase optimum. Solutions map back by the inverse face relabelling.
type Vec = [number, number, number];
const FACE_NORMAL: Record<string, Vec> = { U: [0, 1, 0], D: [0, -1, 0], R: [1, 0, 0], L: [-1, 0, 0], F: [0, 0, 1], B: [0, 0, -1] };
function faceletGeom(face: string, r: number, c: number): { pos: Vec; normal: Vec } {
  const normal = FACE_NORMAL[face];
  let pos: Vec;
  switch (face) {
    case 'U': pos = [c - 1, 1, r - 1]; break;
    case 'D': pos = [c - 1, -1, 1 - r]; break;
    case 'F': pos = [c - 1, 1 - r, 1]; break;
    case 'B': pos = [1 - c, 1 - r, -1]; break;
    case 'R': pos = [1, 1 - r, 1 - c]; break;
    default: pos = [-1, 1 - r, c - 1]; break; // L
  }
  return { pos, normal };
}
type Rot = (v: Vec) => Vec;
const ROTATIONS: Rot[] = [
  (v) => v, // UD axis (identity)
  (v) => [v[0], -v[2], v[1]], // about x: new UD axis = old FB axis
  (v) => [-v[1], v[0], v[2]], // about z: new UD axis = old RL axis
];
function faceOfNormal(n: Vec): string {
  for (const f of FACES) { const fn = FACE_NORMAL[f]; if (fn[0] === n[0] && fn[1] === n[1] && fn[2] === n[2]) return f; }
  return '?';
}
// Precompute per rotation: facelet permutation + colour relabel + move face map back.
const ROT_DATA = ROTATIONS.map((rot) => {
  const perm = new Array(54).fill(0); // perm[targetIdx] = sourceIdx
  const byKey = new Map<string, number>();
  for (let fi = 0; fi < 6; fi++) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    const g = faceletGeom(FACES[fi], r, c);
    byKey.set(g.pos.join(',') + '|' + g.normal.join(','), fi * 9 + r * 3 + c);
  }
  for (let fi = 0; fi < 6; fi++) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
    const g = faceletGeom(FACES[fi], r, c);
    const target = byKey.get(rot(g.pos).join(',') + '|' + rot(g.normal).join(','))!;
    perm[target] = fi * 9 + r * 3 + c;
  }
  const relabel: Record<string, string> = {};
  const faceBack: Record<string, string> = {};
  for (const f of FACES) {
    const nf = faceOfNormal(rot(FACE_NORMAL[f]));
    relabel[f] = nf;
    faceBack[nf] = f;
  }
  return { perm, relabel, faceBack };
});
function rotateString(s: string, ri: number): string {
  const { perm, relabel } = ROT_DATA[ri];
  const out = new Array(54);
  for (let t = 0; t < 54; t++) out[t] = relabel[s[perm[t]]];
  return out.join('');
}
function mapMovesBack(moves: number[], ri: number): number[] {
  const { faceBack } = ROT_DATA[ri];
  return moves.map((m) => FACES.indexOf(faceBack[FACES[(m / 3) | 0]]) * 3 + (m % 3));
}

// ---- main ----
// Deterministic node budgets (tuned so the whole set finishes well inside 60 s).
const BUDGET_PASS1 = 1_000_000; // per cube, guarantees a valid solution
const BUDGET_PASS2 = 13_000_000; // extra per cube in pass 2, longest solutions first
const BUDGET_PASS2_TOTAL = 66_000_000; // cap on pass-2 nodes across the set

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

buildMoveTables();
buildPruneTables();

const ids = readdirSync(I).sort();
const strings = new Map<string, string>();
const cubes = new Map<string, Cubie | null>();
const solutions = new Map<string, number[] | null>();
for (const id of ids) {
  const text = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  strings.set(id, text);
  cubes.set(id, fromFacelets(text));
}
// Pass 1: modest budget, identity axis, for every cube (guarantees a valid solution).
for (const id of ids) {
  const cube = cubes.get(id);
  solutions.set(id, cube ? solveCube(cube, BUDGET_PASS1, Infinity) : null);
}
// Pass 2: spend the remaining budget on the longest current solutions first (weakest
// scores). Each cube is tried on all three phase-1 axes (rotations), each solve capped
// by the incumbent length so it can only improve; mapped-back solutions are verified
// by replay on the original cube before being accepted.
const order = ids.slice().sort((a, b) => {
  const la = solutions.get(a)?.length ?? 999, lb = solutions.get(b)?.length ?? 999;
  return lb - la || (a < b ? -1 : 1);
});
let spent2 = 0;
for (const id of order) {
  if (spent2 >= BUDGET_PASS2_TOTAL) break;
  const cube = cubes.get(id);
  const text = strings.get(id)!;
  if (!cube) continue;
  let best = solutions.get(id) ?? null;
  const perAxis = Math.min(BUDGET_PASS2, BUDGET_PASS2_TOTAL - spent2);
  for (let ri = 0; ri < ROTATIONS.length; ri++) {
    if (spent2 >= BUDGET_PASS2_TOTAL) break;
    const rotCube = ri === 0 ? cube : fromFacelets(rotateString(text, ri));
    if (!rotCube) continue;
    const sol = solveCube(rotCube, Math.max(1, Math.floor(perAxis / ROTATIONS.length)), best ? best.length : Infinity);
    spent2 += nodes;
    if (sol) {
      const mapped = ri === 0 ? sol : mapMovesBack(sol, ri);
      const simple = simplify(mapped);
      const cand = isSolved(applyMoves(cube, simple)) ? simple : (isSolved(applyMoves(cube, mapped)) ? mapped : null);
      if (cand && (!best || cand.length < best.length)) best = cand;
    }
  }
  if (best) solutions.set(id, best);
}
for (const id of ids) {
  mkdirSync(join(O, id), { recursive: true });
  const sol = solutions.get(id);
  writeFileSync(join(O, id, 'solution.txt'), sol ? sol.map(moveName).join(' ') + '\n' : '\n');
}
