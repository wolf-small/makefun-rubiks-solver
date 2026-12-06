// Rubik's Cube solver v4 — Kociemba two-phase, fresh implementation.
// Node 22, standard library only. Deterministic: search budgeted by node count, never by clock.
// Reads /input/<id>/cube.txt (54-letter Kociemba facelet string), writes /output/<id>/solution.txt.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';
// Corner order URF UFL ULB UBR DFR DLF DBL DRB; edge order UR UF UL UB DR DF DL DB FR FL BL BR.
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];
// Six basic quarter turns (U R F D L B) as cubie permutations + orientation deltas.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];
// Move number m = face*3 + power (0 quarter, 1 half, 2 counter-quarter).
const MOVE_CUBIE = [];
for (let face = 0; face < 6; face++) {
  let cur = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
  for (let p = 0; p < 3; p++) { cur = applyBasic(cur, BASIC[face]); MOVE_CUBIE.push(cur); }
}
function applyBasic(c, m) {
  const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
  for (let i = 0; i < 8; i++) { const f = m.cp[i]; cp[i] = c.cp[f]; co[i] = (c.co[f] + m.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { const f = m.ep[i]; ep[i] = c.ep[f]; eo[i] = (c.eo[f] + m.eo[i]) % 2; }
  return { cp, co, ep, eo };
}
function solvedCubie() {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}
function cloneCubie(c) { return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() }; }
function applyMove(c, m) { return applyBasic(c, MOVE_CUBIE[m]); }
function applyMoves(c, moves) { let r = cloneCubie(c); for (const m of moves) r = applyMove(r, m); return r; }
function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}
function inverseCubie(c) {
  const r = solvedCubie();
  for (let i = 0; i < 8; i++) { r.cp[c.cp[i]] = i; r.co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { r.ep[c.ep[i]] = i; r.eo[c.ep[i]] = c.eo[i]; }
  return r;
}
function cubieToFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}
function faceletsToCubie(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = solvedCubie();
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const a = s[CORNER_FACELET[i][ori]], b = s[CORNER_FACELET[i][(ori + 1) % 3]], d = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === a && cc[1] === b && cc[2] === d);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j); c.cp[i] = j; c.co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]], b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j); c.ep[i] = j; c.eo[i] = o;
  }
  if (cubieToFacelets(c) !== s) return null;
  return c;
}
// ---- coordinates ----
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800, 479001600];
const Cnk = (n, k) => (k < 0 || n < k ? 0 : FACT[n] / (FACT[k] * FACT[n - k]));
function twistCoord(co) { let v = 0, p = 1; for (let i = 0; i < 7; i++) { v += co[i] * p; p *= 3; } return v; }
function twistDecode(v) { const co = new Array(8); let s = 0; for (let i = 0; i < 7; i++) { co[i] = v % 3; s += co[i]; v = (v / 3) | 0; } co[7] = (3 - (s % 3)) % 3; return co; }
function flipCoord(eo) { let v = 0, p = 1; for (let i = 0; i < 11; i++) { v += eo[i] * p; p *= 2; } return v; }
function flipDecode(v) { const eo = new Array(12); let s = 0; for (let i = 0; i < 11; i++) { eo[i] = v % 2; s += eo[i]; v = (v / 2) | 0; } eo[11] = s % 2; return eo; }
function sliceCoord(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  return 494 - (Cnk(pos[0], 1) + Cnk(pos[1], 2) + Cnk(pos[2], 3) + Cnk(pos[3], 4));
}
function sliceDecode(v) {
  let rank = 494 - v;
  const pos = [0, 0, 0, 0];
  for (let k = 4; k >= 1; k--) { let p = k - 1; while (Cnk(p + 1, k) <= rank) p++; pos[k - 1] = p; rank -= Cnk(p, k); }
  const ep = new Array(12);
  let si = 8, ui = 0;
  const inSlice = new Set(pos);
  for (let i = 0; i < 12; i++) ep[i] = inSlice.has(i) ? si++ : ui++;
  return ep;
}
function permCoord(p) {
  const n = p.length;
  let v = 0;
  for (let i = 0; i < n; i++) { let cnt = 0; for (let j = i + 1; j < n; j++) if (p[j] < p[i]) cnt++; v += cnt * FACT[n - 1 - i]; }
  return v;
}
function permDecode(v, n, base) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(base + i);
  const p = new Array(n);
  for (let i = 0; i < n; i++) { const f = FACT[n - 1 - i]; const k = (v / f) | 0; v -= k * f; p[i] = avail.splice(k, 1)[0]; }
  return p;
}
const cornerPermCoord = (cp) => permCoord(cp);
const edgePermCoord = (ep) => permCoord(ep.slice(0, 8));
const slicePermCoord = (ep) => permCoord(ep.slice(8, 12).map((x) => x - 8));
// ---- move + pruning tables (built once at startup) ----
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];
const OPP = [3, 4, 5, 0, 1, 2];
let twistMove, flipMove, sliceMove, cpermMove, epermMove, spermMove;
let pruneTS, pruneFS, pruneCS, pruneES;
function buildTables() {
  twistMove = new Uint16Array(2187 * 18);
  for (let v = 0; v < 2187; v++) {
    const base = solvedCubie(); base.co = twistDecode(v);
    for (let m = 0; m < 18; m++) twistMove[v * 18 + m] = twistCoord(applyMove(base, m).co);
  }
  flipMove = new Uint16Array(2048 * 18);
  for (let v = 0; v < 2048; v++) {
    const base = solvedCubie(); base.eo = flipDecode(v);
    for (let m = 0; m < 18; m++) flipMove[v * 18 + m] = flipCoord(applyMove(base, m).eo);
  }
  sliceMove = new Uint16Array(495 * 18);
  for (let v = 0; v < 495; v++) {
    const base = solvedCubie(); base.ep = sliceDecode(v);
    for (let m = 0; m < 18; m++) sliceMove[v * 18 + m] = sliceCoord(applyMove(base, m).ep);
  }
  cpermMove = new Uint16Array(40320 * 10);
  for (let v = 0; v < 40320; v++) {
    const base = solvedCubie(); base.cp = permDecode(v, 8, 0);
    for (let k = 0; k < 10; k++) cpermMove[v * 10 + k] = cornerPermCoord(applyMove(base, P2_MOVES[k]).cp);
  }
  epermMove = new Uint16Array(40320 * 10);
  for (let v = 0; v < 40320; v++) {
    const base = solvedCubie(); base.ep = permDecode(v, 8, 0).concat([8, 9, 10, 11]);
    for (let k = 0; k < 10; k++) epermMove[v * 10 + k] = edgePermCoord(applyMove(base, P2_MOVES[k]).ep);
  }
  spermMove = new Uint16Array(24 * 10);
  for (let v = 0; v < 24; v++) {
    const base = solvedCubie(); base.ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(permDecode(v, 4, 8));
    for (let k = 0; k < 10; k++) spermMove[v * 10 + k] = slicePermCoord(applyMove(base, P2_MOVES[k]).ep);
  }
  pruneTS = bfsPrune(2187, 495, twistMove, sliceMove, 18);
  pruneFS = bfsPrune(2048, 495, flipMove, sliceMove, 18);
  pruneCS = bfsPrune(40320, 24, cpermMove, spermMove, 10);
  pruneES = bfsPrune(40320, 24, epermMove, spermMove, 10);
  buildBall2();
}
// Phase-2 bidirectional ball: BFS from the solved state over phase-2 coordinates.
// Packed parent: from*256 + via*8 + dist, where via is the first move from the state toward solved.
const BALL2_DEPTH = 5;
let ball2 = null;
const ballPack = (from, via, dist) => from * 256 + via * 8 + dist;
const ballDist = (p) => p % 8;
const ballVia = (p) => Math.floor(p / 8) % 32;
const ballFrom = (p) => Math.floor(p / 256);
function buildBall2() {
  ball2 = new Map();
  ball2.set(0, 0);
  let frontier = [0];
  for (let d = 1; d <= BALL2_DEPTH; d++) {
    const next = [];
    for (const key of frontier) {
      const sp = key % 24, tmp = (key / 24) | 0, ep = tmp % 40320, cp = (tmp / 40320) | 0;
      for (let k = 0; k < 10; k++) {
        const ncp = cpermMove[cp * 10 + k], nep = epermMove[ep * 10 + k], nsp = spermMove[sp * 10 + k];
        const nk = (ncp * 40320 + nep) * 24 + nsp;
        if (!ball2.has(nk)) { const m = P2_MOVES[k]; ball2.set(nk, ballPack(key, ((m / 3) | 0) * 3 + (m % 3 === 1 ? 1 : 2 - (m % 3)), d)); next.push(nk); }
      }
    }
    frontier = next;
  }
}
function ballPath(ball, key) {
  const moves = [];
  let cur = key;
  while (cur !== 0) {
    const p = ball.get(cur);
    moves.push(ballVia(p));
    cur = ballFrom(p);
  }
  return moves;
}
function bfsPrune(na, nb, moveA, moveB, nmoves) {
  const dist = new Uint8Array(na * nb).fill(255);
  const q = new Int32Array(na * nb);
  let qh = 0, qt = 0;
  dist[0] = 0; q[qt++] = 0;
  while (qh < qt) {
    const cur = q[qh++];
    const a = (cur / nb) | 0, b = cur % nb, d = dist[cur] + 1;
    for (let m = 0; m < nmoves; m++) {
      const nxt = moveA[a * nmoves + m] * nb + moveB[b * nmoves + m];
      if (dist[nxt] === 255) { dist[nxt] = d; q[qt++] = nxt; }
    }
  }
  return dist;
}
const h1Of = (tw, fl, sl) => Math.max(pruneTS[tw * 495 + sl], pruneFS[fl * 495 + sl]);
const h2Of = (cp, ep, sp) => Math.max(pruneCS[cp * 24 + sp], pruneES[ep * 24 + sp]);
// ---- search ----
const BUDGET_OUT = { tag: 'budget' };
function charge(budget) { if (--budget.left < 0) throw BUDGET_OUT; }
function moveAllowed(face, prevFace, prevPrevFace) {
  if (face === prevFace) return false;
  if (prevFace >= 0 && face === OPP[prevFace] && face < prevFace) return false;
  if (prevPrevFace === face && prevFace === OPP[face]) return false;
  return true;
}
const ALLOWED1 = [];
const ALLOWED2 = [];
for (let pf = -1; pf < 6; pf++) {
  ALLOWED1.push([]); ALLOWED2.push([]);
  for (let ppf = -1; ppf < 6; ppf++) {
    const l1 = [], l2 = [];
    for (let m = 0; m < 18; m++) if (moveAllowed((m / 3) | 0, pf, ppf)) l1.push(m);
    for (let k = 0; k < 10; k++) if (moveAllowed((P2_MOVES[k] / 3) | 0, pf, ppf)) l2.push(k);
    ALLOWED1[pf + 1].push(l1); ALLOWED2[pf + 1].push(l2);
  }
}
const invMoveNum = (m) => ((m / 3) | 0) * 3 + (m % 3 === 1 ? 1 : 2 - (m % 3));
const p2Cache = new Map(); // key -> {len, moves} optimal, or {lb} proven lower bound
function solvePhase2(cp0, ep0, sp0, maxLen, budget) {
  if (cp0 === 0 && ep0 === 0 && sp0 === 0) return [];
  const key = (cp0 * 40320 + ep0) * 24 + sp0;
  const hit = p2Cache.get(key);
  if (hit && hit.moves && hit.moves.length <= maxLen) return hit.moves.slice();
  if (hit && hit.lb !== undefined && hit.lb > maxLen) return null;
  if (h2Of(cp0, ep0, sp0) > maxLen) return null;
  const path = new Int8Array(32);
  const cM = new Int8Array(32 * 10), cH = new Int8Array(32 * 10);
  const cCp = new Int32Array(32 * 10), cEp = new Int32Array(32 * 10), cSp = new Int8Array(32 * 10);
  let foundPath = null;
  const dfs = (cp, ep, sp, left, prevFace, prevPrevFace, depth) => {
    charge(budget);
    const bk = (cp * 40320 + ep) * 24 + sp;
    const bp = ball2.get(bk);
    if (bp !== undefined) {
      if (ballDist(bp) <= left) { foundPath = Array.from(path.slice(0, depth)).concat(ballPath(ball2, bk)); return true; }
      return false;
    }
    if (left === 0) return false;
    if (Math.max(h2Of(cp, ep, sp), BALL2_DEPTH + 1) > left) return false;
    const base = depth * 10;
    let n = 0;
    const allowed2 = ALLOWED2[prevFace + 1][prevPrevFace + 1];
    for (let ai = 0; ai < allowed2.length; ai++) {
      const k = allowed2[ai];
      const m = P2_MOVES[k];
      const ncp = cpermMove[cp * 10 + k], nep = epermMove[ep * 10 + k], nsp = spermMove[sp * 10 + k];
      const h = Math.max(pruneCS[ncp * 24 + nsp], pruneES[nep * 24 + nsp]);
      if (h > left - 1) continue;
      let j = base + n;
      while (j > base && (cH[j - 1] > h || (cH[j - 1] === h && cM[j - 1] > m))) {
        cM[j] = cM[j - 1]; cH[j] = cH[j - 1]; cCp[j] = cCp[j - 1]; cEp[j] = cEp[j - 1]; cSp[j] = cSp[j - 1]; j--;
      }
      cM[j] = m; cH[j] = h; cCp[j] = ncp; cEp[j] = nep; cSp[j] = nsp; n++;
    }
    for (let i = 0; i < n; i++) {
      const m = cM[base + i];
      path[depth] = m;
      if (dfs(cCp[base + i], cEp[base + i], cSp[base + i], left - 1, (m / 3) | 0, prevFace, depth + 1)) return true;
    }
    return false;
  };
  let start = h2Of(cp0, ep0, sp0);
  if (hit && hit.lb !== undefined) start = Math.max(start, hit.lb);
  for (let limit = start; limit <= maxLen; limit++) {
    foundPath = null;
    if (dfs(cp0, ep0, sp0, limit, -1, -1, 0)) {
      if (p2Cache.size < 400000) p2Cache.set(key, { moves: foundPath.slice(), lb: foundPath.length });
      return foundPath;
    }
    if (p2Cache.size < 400000) p2Cache.set(key, { moves: hit ? hit.moves : undefined, lb: limit + 1 });
  }
  return null;
}
function solveTwoPhase(cubie, budget, bestLen) {
  const tw0 = twistCoord(cubie.co), fl0 = flipCoord(cubie.eo), sl0 = sliceCoord(cubie.ep);
  let best = null;
  let bound = bestLen; // only solutions strictly shorter than bound count
  const h1 = h1Of(tw0, fl0, sl0);
  const p1path = new Int8Array(16);
  let endpoints = [];
  let collectCap = 0;
  const dfs1 = (tw, fl, sl, left, prevFace, prevPrevFace, depth) => {
    charge(budget);
    if (endpoints.length >= collectCap) return;
    if (left === 0) {
      if (tw === 0 && fl === 0 && sl === 0) {
        const pth = Array.from(p1path.slice(0, depth));
        const mid = applyMoves(cubie, pth);
        const cp = cornerPermCoord(mid.cp), ep = edgePermCoord(mid.ep), sp = slicePermCoord(mid.ep);
        endpoints.push({ path: pth, cp, ep, sp, h2: h2Of(cp, ep, sp) });
      }
      return;
    }
    if (tw === 0 && fl === 0 && sl === 0) return;
    const allowed = ALLOWED1[prevFace + 1][prevPrevFace + 1];
    for (let ai = 0; ai < allowed.length; ai++) {
      const m = allowed[ai];
      const ntw = twistMove[tw * 18 + m], nfl = flipMove[fl * 18 + m], nsl = sliceMove[sl * 18 + m];
      const h = Math.max(pruneTS[ntw * 495 + nsl], pruneFS[nfl * 495 + nsl]);
      if (h > left - 1) continue;
      p1path[depth] = m;
      dfs1(ntw, nfl, nsl, left - 1, (m / 3) | 0, prevFace, depth + 1);
      if (endpoints.length >= collectCap) return;
    }
  };
  const collect = (d1, cap) => {
    endpoints = [];
    collectCap = cap;
    if (d1 === 0) {
      if (tw0 === 0 && fl0 === 0 && sl0 === 0) {
        const cp = cornerPermCoord(cubie.cp), ep = edgePermCoord(cubie.ep), sp = slicePermCoord(cubie.ep);
        endpoints.push({ path: [], cp, ep, sp, h2: h2Of(cp, ep, sp) });
      }
      return;
    }
    dfs1(tw0, fl0, sl0, d1, -1, -1, 0);
  };
  const tryEndpoints = (d1, sorted) => {
    const list = sorted ? endpoints.slice().sort((a, b) => a.h2 - b.h2) : endpoints;
    for (const e of list) {
      if (d1 + e.h2 > bound) { if (sorted) break; else continue; }
      const p2 = solvePhase2(e.cp, e.ep, e.sp, bound - d1, budget);
      if (p2 !== null) {
        const total = simplify(e.path.concat(p2));
        if (total.length < bound) { bound = total.length; best = total; }
      }
    }
  };
  try {
    // dive: first complete solution, to set a tight bound early
    for (let d1 = h1; d1 <= 12 && d1 < bound && !best; d1++) {
      collect(d1, 1);
      if (endpoints.length) tryEndpoints(d1, false);
    }
    // improve: enumerate phase-1 endpoints by depth, best phase-2 heuristic first
    for (let d1 = h1; d1 <= 12 && d1 < bound; d1++) {
      collect(d1, 60000);
      tryEndpoints(d1, true);
      if (bound <= d1 + 1) break;
    }
  } catch (e) { if (e !== BUDGET_OUT) throw e; }
  return best;
}
function simplify(moves) {
  let cur = moves.slice();
  let changed = true;
  while (changed) {
    changed = false;
    const out = [];
    for (const m of cur) {
      const face = (m / 3) | 0, pow = m % 3;
      if (out.length && ((out[out.length - 1] / 3) | 0) === face) {
        const prev = out.pop();
        const tot = ((prev % 3) + 1 + pow + 1) % 4;
        if (tot !== 0) out.push(face * 3 + tot - 1);
        changed = true;
      } else out.push(m);
    }
    cur = out;
  }
  return cur;
}
const invertMove = (m) => ((m / 3) | 0) * 3 + (m % 3 === 1 ? 1 : 2 - (m % 3));
// ---- whole-cube rotation axes (facelet geometry) ----
const FACE_NORMAL = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
function faceletGeom() {
  const pos = [], nor = [];
  for (let f = 0; f < 6; f++) for (let n = 0; n < 9; n++) {
    const r = (n / 3) | 0, c = n % 3;
    let p;
    if (f === 0) p = [c - 1, 1, r - 1];
    else if (f === 1) p = [1, 1 - r, 1 - c];
    else if (f === 2) p = [c - 1, 1 - r, 1];
    else if (f === 3) p = [c - 1, -1, 1 - r];
    else if (f === 4) p = [-1, 1 - r, c - 1];
    else p = [1 - c, 1 - r, -1];
    pos.push(p); nor.push(FACE_NORMAL[f]);
  }
  return { pos, nor };
}
const GEOM = faceletGeom();
const GEOM_INDEX = new Map(GEOM.pos.map((p, i) => [p.join(',') + '|' + GEOM.nor[i].join(','), i]));
const faceOfNormal = (n) => FACE_NORMAL.findIndex((f) => f[0] === n[0] && f[1] === n[1] && f[2] === n[2]);
function makeAxis(rot, rotInv, flipPower) {
  const perm = new Array(54); // sRot[perm[i]] = s[i]
  for (let i = 0; i < 54; i++) {
    const p2 = rot(GEOM.pos[i]), n2 = rot(GEOM.nor[i]);
    perm[i] = GEOM_INDEX.get(p2.join(',') + '|' + n2.join(','));
  }
  const rename = {};
  for (let f = 0; f < 6; f++) rename[FACES[f]] = FACES[faceOfNormal(rot(FACE_NORMAL[f]))];
  const moveBack = [];
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    const pow = m % 3;
    moveBack.push(faceOfNormal(rotInv(FACE_NORMAL[face])) * 3 + (flipPower ? (pow === 1 ? 1 : 2 - pow) : pow));
  }
  return { perm, rename, moveBack };
}
const AXES = [
  makeAxis((v) => v.slice(), (v) => v.slice(), false),
  makeAxis((v) => [v[0], -v[2], v[1]], (v) => [v[0], v[2], -v[1]], false),
  makeAxis((v) => [-v[1], v[0], v[2]], (v) => [v[1], -v[0], v[2]], false),
];
const MIRROR = makeAxis((v) => [-v[0], v[1], v[2]], (v) => [-v[0], v[1], v[2]], true);
function transformFacelets(s, axis) {
  const rot = new Array(54);
  for (let i = 0; i < 54; i++) rot[axis.perm[i]] = s[i];
  return rot.map((ch) => axis.rename[ch]).join('');
}
function solveCube(cubie, budgetNodes, incumbent, useInverse, useMirror) {
  if (isSolved(cubie)) return [];
  let best = incumbent ? incumbent.slice() : null;
  let bestLen = best ? best.length : 31;
  const s0 = cubieToFacelets(cubie);
  const variants = [];
  for (let a = 0; a < 3; a++) {
    for (const mir of useMirror ? [false, true] : [false]) {
      const s1 = mir ? transformFacelets(s0, MIRROR) : s0;
      const cA = faceletsToCubie(transformFacelets(s1, AXES[a]));
      if (!cA) continue;
      variants.push({ cubie: cA, axis: a, mir, inv: false, h: h1Of(twistCoord(cA.co), flipCoord(cA.eo), sliceCoord(cA.ep)) });
      if (useInverse) {
        const cI = inverseCubie(cA);
        variants.push({ cubie: cI, axis: a, mir, inv: true, h: h1Of(twistCoord(cI.co), flipCoord(cI.eo), sliceCoord(cI.ep)) });
      }
    }
  }
  variants.sort((x, y) => x.h - y.h || x.axis - y.axis || (x.mir ? 1 : 0) - (y.mir ? 1 : 0) || (x.inv ? 1 : 0) - (y.inv ? 1 : 0));
  let pool = budgetNodes;
  for (let vi = 0; vi < variants.length; vi++) {
    if (vi > 0 && pool <= 0) break;
    const v = variants[vi];
    const cap = vi === variants.length - 1 ? pool : Math.max(300000, Math.floor(pool / 2));
    const budget = { left: cap };
    const sol = solveTwoPhase(v.cubie, budget, bestLen);
    pool -= Math.max(0, cap - budget.left);
    if (pool <= 0) {
      // still need to process sol below before breaking; handled by loop end check
    }
    if (!sol) continue;
    let moves = sol.map((m) => AXES[v.axis].moveBack[m]);
    if (v.mir) moves = moves.map((m) => MIRROR.moveBack[m]);
    if (v.inv) moves = moves.slice().reverse().map(invertMove);
    moves = simplify(moves);
    if (moves.length < bestLen && isSolved(applyMoves(cubie, moves))) { best = moves; bestLen = moves.length; }
  }
  return best;
}
const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
// ---- main ----
const PASS1_NODES = 600000;
const PASS2_NODES = 14000000;
function main() {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  buildTables();
  const ids = readdirSync(I).sort();
  const cubes = new Map();
  const answers = new Map();
  for (const id of ids) {
    const text = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const cubie = faceletsToCubie(text);
    cubes.set(id, cubie);
    const ans = cubie ? solveCube(cubie, PASS1_NODES, null, true, false) : null;
    answers.set(id, ans);
  }
  const order = ids.slice().sort((a, b) => {
    const la = answers.get(a) ? answers.get(a).length : 99;
    const lb = answers.get(b) ? answers.get(b).length : 99;
    return lb - la || (a < b ? -1 : 1);
  });
  for (const id of order) {
    const cur = answers.get(id);
    if (!cubes.get(id)) continue;
    if (cur && cur.length <= 15) continue;
    const p2nodes = !cur ? PASS2_NODES : cur.length >= 20 ? 14000000 : cur.length === 19 ? 16000000 : 800000;
    const better = solveCube(cubes.get(id), p2nodes, cur, true, false);
    if (better) answers.set(id, better);
  }
  for (const id of ids) {
    const moves = answers.get(id);
    mkdirSync(join(O, id), { recursive: true });
    const text = moves ? moves.map(moveName).join(' ') : '';
    writeFileSync(join(O, id, 'solution.txt'), text ? text + '\n' : '\n', { mode: 0o644 });
  }
}
main();
