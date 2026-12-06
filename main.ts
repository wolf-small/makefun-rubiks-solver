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

function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) {
    for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  }
  for (let i = 0; i < 12; i++) {
    for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  }
  return out.join('');
}

// ------------------------------------------------------------- axis variants
// Whole-cube rotations let the two-phase search run with a different physical axis as the
// UD axis. Facelet geometry: each sticker has a cubie position and a normal in 3D; a rotation
// permutes both. Rotating the facelet string, solving, and mapping the moves back through the
// inverse face map gives a solution of the original cube (proper rotations preserve handedness,
// so move powers are unchanged).
const FACE_NORMAL = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]]; // U R F D L B
const FACELET_GEO = (() => {
  const geo = [];
  const push = (face, x, y, z) => geo.push({ face, pos: [x, y, z], nrm: FACE_NORMAL[face] });
  for (let r = 0; r < 3; r++) for (let col = 0; col < 3; col++) push(0, col - 1, 1, r - 1); // U: rows B->F, cols L->R
  for (let r = 0; r < 3; r++) for (let col = 0; col < 3; col++) push(1, 1, 1 - r, 1 - col); // R: rows U->D, cols F->B
  for (let r = 0; r < 3; r++) for (let col = 0; col < 3; col++) push(2, col - 1, 1 - r, 1); // F: rows U->D, cols L->R
  for (let r = 0; r < 3; r++) for (let col = 0; col < 3; col++) push(3, col - 1, -1, 1 - r); // D: rows F->B, cols L->R
  for (let r = 0; r < 3; r++) for (let col = 0; col < 3; col++) push(4, -1, 1 - r, col - 1); // L: rows U->D, cols B->F
  for (let r = 0; r < 3; r++) for (let col = 0; col < 3; col++) push(5, 1 - col, 1 - r, -1); // B: rows U->D, cols R->L
  return geo;
})();
const GEO_INDEX = new Map(FACELET_GEO.map((g, i) => [g.pos.join(',') + '|' + g.nrm.join(','), i]));

function buildRotation(rot) {
  const perm = new Array(54);
  for (let i = 0; i < 54; i++) {
    const g = FACELET_GEO[i];
    const p = rot(g.pos);
    const n = rot(g.nrm);
    perm[i] = GEO_INDEX.get(p.join(',') + '|' + n.join(','));
  }
  const faceFwd = new Array(6);
  for (let f = 0; f < 6; f++) {
    const n = rot(FACE_NORMAL[f]);
    faceFwd[f] = FACE_NORMAL.findIndex((v) => v[0] === n[0] && v[1] === n[1] && v[2] === n[2]);
  }
  const faceBack = new Array(6);
  for (let f = 0; f < 6; f++) faceBack[faceFwd[f]] = f;
  return { perm, faceBack };
}

// All 24 proper rotations of the cube (signed axis permutations with determinant +1).
const ROTATIONS = (() => {
  const rots = [];
  const perms = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  const permSign = (p) => {
    let inv = 0;
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) if (p[i] > p[j]) inv++;
    return inv % 2 ? -1 : 1;
  };
  for (const p of perms) {
    for (let s = 0; s < 8; s++) {
      const signs = [(s & 1) ? -1 : 1, (s & 2) ? -1 : 1, (s & 4) ? -1 : 1];
      if (permSign(p) * signs[0] * signs[1] * signs[2] !== 1) continue;
      rots.push(buildRotation((v) => [signs[0] * v[p[0]], signs[1] * v[p[1]], signs[2] * v[p[2]]]));
    }
  }
  return rots;
})();

function rotateFacelets(s, perm) {
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[perm[i]] = s[i];
  return out.join('');
}

// The cube as seen after a whole-cube rotation, expressed in the standard frame: rotate the
// stickers, then rename colors so the centers are standard again (after rotation, the center
// of face f holds color FACES[faceBack[f]]). This makes the map a true conjugation: solving
// the rotated cube and mapping moves back through faceBack solves the original.
function rotatedCubie(facelets, rot) {
  const rs = rotateFacelets(facelets, rot.perm);
  const rename = {};
  for (let f = 0; f < 6; f++) rename[FACES[rot.faceBack[f]]] = FACES[f];
  return cubieFromFacelets(rs.split('').map((ch) => rename[ch]).join(''));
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

// Rank of p[start..start+n) whose values are a permutation of base..base+n-1, without slicing.
function permRankRange(p, start, n, base) {
  let x = 0;
  for (let i = 0; i < n; i++) {
    let cnt = 0;
    const v = p[start + i] - base;
    for (let j = i + 1; j < n; j++) if (p[start + j] - base < v) cnt++;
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
function getEdgePerm(c) { return permRankRange(c.ep, 0, 8, 0); }
function getSlicePerm(c) { return permRankRange(c.ep, 8, 4, 8); }

// Allocation-free endpoint materialisation: a scratch cubie with double-buffered arrays.
const EP_A = { cp: new Array(8), co: new Array(8), ep: new Array(12), eo: new Array(12) };
const EP_B = { cp: new Array(8), co: new Array(8), ep: new Array(12), eo: new Array(12) };

function applyFaceInto(src, dst, face) {
  const cpm = CP_MOVE[face], com = CO_MOVE[face], epm = EP_MOVE[face], eom = EO_MOVE[face];
  for (let to = 0; to < 8; to++) {
    const from = cpm[to];
    dst.cp[to] = src.cp[from];
    dst.co[to] = (src.co[from] + com[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = epm[to];
    dst.ep[to] = src.ep[from];
    dst.eo[to] = (src.eo[from] + eom[to]) & 1;
  }
}

// Phase-2 coordinates of `cube` after applying `moves`, without allocating.
function endpointCoords(cube, moves) {
  let src = EP_A;
  let dst = EP_B;
  for (let i = 0; i < 8; i++) { src.cp[i] = cube.cp[i]; src.co[i] = cube.co[i]; }
  for (let i = 0; i < 12; i++) { src.ep[i] = cube.ep[i]; src.eo[i] = cube.eo[i]; }
  for (const m of moves) {
    const face = (m / 3) | 0;
    for (let k = 0; k <= m % 3; k++) {
      applyFaceInto(src, dst, face);
      const t = src; src = dst; dst = t;
    }
  }
  return [getCornerPerm(src), getEdgePerm(src), getSlicePerm(src)];
}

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
const twistFlipPrune = buildPrune(N_TWIST, N_FLIP, twistMove, flipMove, ALL_MOVES);
const cornerSlicePrune = buildPrune(N_CPERM, N_SPERM, cornerPermMove, slicePermMove, PHASE2_MOVES);
const edgeSlicePrune = buildPrune(N_EPERM, N_SPERM, edgePermMove, slicePermMove, PHASE2_MOVES);

function phase1H(twist, flip, slice) {
  const a = twistSlicePrune[twist * N_SLICE + slice];
  const b = flipSlicePrune[flip * N_SLICE + slice];
  const c = twistFlipPrune[twist * N_FLIP + flip];
  const ab = a > b ? a : b;
  return ab > c ? ab : c;
}
function phase2H(cperm, eperm, sperm) {
  const a = cornerSlicePrune[cperm * N_SPERM + sperm];
  const b = edgeSlicePrune[eperm * N_SPERM + sperm];
  return a > b ? a : b;
}

// Phase-2 ball: BFS from the solved phase-2 state to a fixed depth, giving exact distances
// (and solving paths) for every state inside the ball. Phase-2 DFS consults it at every node:
// inside the ball the exact distance prunes or completes the search immediately.
const BALL_DEPTH = 7;
const ballDist = new Map();
const ballParent = new Map(); // key -> parentKey * 32 + move (move applied to parent to reach key)
{
  ballDist.set(0, 0);
  let frontier = [0];
  for (let d = 1; d <= BALL_DEPTH; d++) {
    const next = [];
    for (const key of frontier) {
      const sperm = key % N_SPERM;
      const eperm = ((key / N_SPERM) | 0) % N_EPERM;
      const cperm = (key / (N_SPERM * N_EPERM)) | 0;
      for (const m of PHASE2_MOVES) {
        const nc = cornerPermMove[cperm * 18 + m];
        const ne = edgePermMove[eperm * 18 + m];
        const ns = slicePermMove[sperm * 18 + m];
        const nkey = (nc * N_EPERM + ne) * N_SPERM + ns;
        if (!ballDist.has(nkey)) {
          ballDist.set(nkey, d);
          ballParent.set(nkey, key * 32 + m);
          next.push(nkey);
        }
      }
    }
    frontier = next;
  }
}

const invertMove = (m) => ((m / 3) | 0) * 3 + (m % 3 === 1 ? 1 : 2 - (m % 3));

// Solving moves for a state inside the ball: walk parents to the root, invert and reverse.
function ballSolveMoves(key) {
  const rev = [];
  let k = key;
  while (k !== 0) {
    const packed = ballParent.get(k);
    rev.push(invertMove(packed % 32));
    k = Math.floor(packed / 32);
  }
  return rev;
}

// ------------------------------------------------------------------- search
const BUDGET_EXCEEDED = Symbol('budget');
let nodesUsed = 0;
let nodesLimit = 0;
function tick() {
  if (++nodesUsed > nodesLimit) throw BUDGET_EXCEEDED;
}

// Endpoint materialisation (clone + apply moves + rank coordinates) is charged to the same
// budget so wall time stays proportional to the node count.
function charge(n) {
  nodesUsed += n;
  if (nodesUsed > nodesLimit) throw BUDGET_EXCEEDED;
}

const axisOf = (face) => (face < 3 ? face : face - 3);

// Per-depth child buffers (avoid allocation in the hot loop): 5 ints per child.
const kidBuf2 = [];
const kidBuf1 = [];
const kidOrd1 = [];
const kidOrd2 = [];
const kidCnt = [];
for (let i = 0; i < 40; i++) {
  kidBuf2.push(new Int32Array(18 * 5));
  kidBuf1.push(new Int32Array(18 * 5));
  kidOrd1.push(new Int32Array(18));
  kidOrd2.push(new Int32Array(18));
  kidCnt.push(new Int32Array(16));
}

// Legal moves given the previous face (index prevFace + 1; 0 = no previous move).
const LEGAL_MOVES = [];
for (let pf = -1; pf < 6; pf++) {
  const list = [];
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (pf >= 0) {
      if (face === pf) continue;
      if (axisOf(face) === axisOf(pf) && face < pf) continue;
    }
    list.push(m);
  }
  LEGAL_MOVES.push(Int32Array.from(list));
}
const LEGAL_P2 = [];
for (let pf = -1; pf < 6; pf++) {
  const list = [];
  for (const m of PHASE2_MOVES) {
    const face = (m / 3) | 0;
    if (pf >= 0) {
      if (face === pf) continue;
      if (axisOf(face) === axisOf(pf) && face < pf) continue;
    }
    list.push(m);
  }
  LEGAL_P2.push(Int32Array.from(list));
}

// Counting-sort child indices by heuristic value (h in 0..15) into `ord`.
function kidOrder(buf, cnt, ord, counts) {
  counts.fill(0);
  for (let i = 0; i < cnt; i++) counts[buf[i * 5]]++;
  let sum = 0;
  for (let h = 0; h < 16; h++) { const c = counts[h]; counts[h] = sum; sum += c; }
  for (let i = 0; i < cnt; i++) ord[counts[buf[i * 5]]++] = i;
}

// Insert [h, m, a, b, c] into buf keeping (h, m) sorted order; returns new count.


// Phase 2 DFS. Returns true when a solution of length <= bound was stored in `path`.
function phase2DFS(cperm, eperm, sperm, depth, bound, prevFace, path) {
  tick();
  if (cperm === 0 && eperm === 0 && sperm === 0) return true;
  const key = (cperm * N_EPERM + eperm) * N_SPERM + sperm;
  const bd = ballDist.get(key);
  if (bd !== undefined) {
    if (depth + bd > bound) return false;
    for (const m of ballSolveMoves(key)) path.push(m);
    return true;
  }
  if (depth === bound) return false;
  const buf = kidBuf2[depth];
  const ord = kidOrd2[depth];
  let cnt = 0;
  const cb = cperm * 18;
  const eb = eperm * 18;
  const sb = sperm * 18;
  const lim = bound - depth - 1;
  const moves = LEGAL_P2[prevFace + 1];
  for (let mi = 0; mi < moves.length; mi++) {
    const m = moves[mi];
    const nc = cornerPermMove[cb + m];
    const ne = edgePermMove[eb + m];
    const ns = slicePermMove[sb + m];
    const ha = cornerSlicePrune[nc * N_SPERM + ns];
    if (ha > lim) continue;
    const hb = edgeSlicePrune[ne * N_SPERM + ns];
    if (hb > lim) continue;
    const h = ha > hb ? ha : hb;
    buf[cnt * 5] = h; buf[cnt * 5 + 1] = m; buf[cnt * 5 + 2] = nc; buf[cnt * 5 + 3] = ne; buf[cnt * 5 + 4] = ns;
    cnt++;
  }
  kidOrder(buf, cnt, ord, kidCnt[depth]);
  for (let k = 0; k < cnt; k++) {
    const i = ord[k];
    const m = buf[i * 5 + 1];
    path.push(m);
    if (phase2DFS(buf[i * 5 + 2], buf[i * 5 + 3], buf[i * 5 + 4], depth + 1, bound, (m / 3) | 0, path)) return true;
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
  const buf = kidBuf1[depth];
  let cnt = 0;
  const tb = twist * 18;
  const fb = flip * 18;
  const sb = slice * 18;
  const lim = d1 - depth - 1;
  const moves = LEGAL_MOVES[prevFace + 1];
  for (let mi = 0; mi < moves.length; mi++) {
    const m = moves[mi];
    const nt = twistMove[tb + m];
    const nf = flipMove[fb + m];
    const ns = sliceMove[sb + m];
    if (twistSlicePrune[nt * N_SLICE + ns] > lim) continue;
    if (flipSlicePrune[nf * N_SLICE + ns] > lim) continue;
    if (twistFlipPrune[nt * N_FLIP + nf] > lim) continue;
    buf[cnt * 5] = 0; buf[cnt * 5 + 1] = m; buf[cnt * 5 + 2] = nt; buf[cnt * 5 + 3] = nf; buf[cnt * 5 + 4] = ns;
    cnt++;
  }
  for (let i = 0; i < cnt; i++) {
    const m = buf[i * 5 + 1];
    path1.push(m);
    phase1Enum(buf[i * 5 + 2], buf[i * 5 + 3], buf[i * 5 + 4], depth + 1, d1, (m / 3) | 0, path1, onEndpoint);
    path1.pop();
  }
}

// First-solution search: iterative deepening on total length; phase 1 DFS to exact depth d1
// stopping at the first endpoint whose phase 2 admits any solution within the remaining bound.
// Cheap because the total bound stays tight. Returns a move array or null.
function phase1First(cube, twist, flip, slice, depth, d1, totalBound, prevFace, path1, out, cache) {
  tick();
  if (depth === d1) {
    if (twist !== 0 || flip !== 0 || slice !== 0) return false;
    charge(4);
    const [cperm, eperm, sperm] = endpointCoords(cube, path1);
    const remain = totalBound - d1;
    if (phase2H(cperm, eperm, sperm) > remain) return false;
    const key = (cperm * N_EPERM + eperm) * N_SPERM + sperm;
    const hit = cache.get(key);
    if (hit !== undefined) {
      if (hit.sol !== null && hit.sol.length <= remain) {
        out.moves = path1.concat(hit.sol);
        return true;
      }
      if (hit.failBound >= remain) return false;
    }
    const path2 = [];
    if (phase2DFS(cperm, eperm, sperm, 0, remain, -1, path2)) {
      cache.set(key, { sol: path2.slice(), failBound: hit ? hit.failBound : -1 });
      out.moves = path1.concat(path2);
      return true;
    }
    cache.set(key, { sol: hit ? hit.sol : null, failBound: Math.max(hit ? hit.failBound : -1, remain) });
    return false;
  }
  const buf = kidBuf1[depth];
  const ord = kidOrd1[depth];
  let cnt = 0;
  const tb = twist * 18;
  const fb = flip * 18;
  const sb = slice * 18;
  const lim = d1 - depth - 1;
  const moves = LEGAL_MOVES[prevFace + 1];
  for (let mi = 0; mi < moves.length; mi++) {
    const m = moves[mi];
    const nt = twistMove[tb + m];
    const nf = flipMove[fb + m];
    const ns = sliceMove[sb + m];
    const ha = twistSlicePrune[nt * N_SLICE + ns];
    if (ha > lim) continue;
    const hb = flipSlicePrune[nf * N_SLICE + ns];
    if (hb > lim) continue;
    const hc = twistFlipPrune[nt * N_FLIP + nf];
    if (hc > lim) continue;
    const hab = ha > hb ? ha : hb;
    const h = hab > hc ? hab : hc;
    buf[cnt * 5] = h; buf[cnt * 5 + 1] = m; buf[cnt * 5 + 2] = nt; buf[cnt * 5 + 3] = nf; buf[cnt * 5 + 4] = ns;
    cnt++;
  }
  kidOrder(buf, cnt, ord, kidCnt[depth]);
  for (let k = 0; k < cnt; k++) {
    const i = ord[k];
    const m = buf[i * 5 + 1];
    path1.push(m);
    if (phase1First(cube, buf[i * 5 + 2], buf[i * 5 + 3], buf[i * 5 + 4], depth + 1, d1, totalBound, (m / 3) | 0, path1, out, cache)) return true;
    path1.pop();
  }
  return false;
}

function firstSolveCube(cube, cache) {
  const twist = getTwist(cube);
  const flip = getFlip(cube);
  const slice = getSlice(cube);
  const lb1 = phase1H(twist, flip, slice);
  const out = { moves: null };
  // Try 19 first with a soft node cap: many cubes yield a 19 quickly, and the cap keeps a
  // hard cube from eating the whole slice before the reliable 20 search runs.
  const savedLimit = nodesLimit;
  nodesLimit = Math.min(nodesLimit, nodesUsed + 600000);
  try {
    for (let d1 = lb1; d1 <= 19; d1++) {
      if (phase1First(cube, twist, flip, slice, 0, d1, 19, -1, [], out, cache)) return out.moves;
    }
  } catch (e) {
    if (e !== BUDGET_EXCEEDED) throw e;
  } finally {
    nodesLimit = savedLimit;
  }
  for (const total of [20, 22, 24, 26, 28]) {
    for (let d1 = lb1; d1 <= total; d1++) {
      if (phase1First(cube, twist, flip, slice, 0, d1, total, -1, [], out, cache)) return out.moves;
    }
  }
  return null;
}

// Unified IDA* improvement: any solution of total length <= cap, or null.
function idaSolve(cube, cap, cache) {
  const twist = getTwist(cube);
  const flip = getFlip(cube);
  const slice = getSlice(cube);
  const lb1 = phase1H(twist, flip, slice);
  const out = { moves: null };
  for (let d1 = lb1; d1 <= cap; d1++) {
    if (phase1First(cube, twist, flip, slice, 0, d1, cap, -1, [], out, cache)) return out.moves;
  }
  return null;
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
      charge(4);
      const limit = (out.best === null ? cap : out.best.length - 1) - d1;
      if (limit < 0) return;
      const [cperm, eperm, sperm] = endpointCoords(cube, path1);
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
// solution, best-1 afterwards) in the next axis/inverse variant. `state` carries the incumbent
// best and the per-variant endpoint caches across slices.
function attemptSolve(state, nodeSlice, forceVariant, forceMode) {
  nodesLimit = nodesUsed + nodeSlice;
  const variantIdx = forceVariant !== undefined ? forceVariant : state.variantIdx % state.variants.length;
  const variant = state.variants[variantIdx];
  state.variantIdx++;
  state.attemptCount++;
  const cap = state.best === null ? 26 : state.best.length - 1;
  if (cap < 0) return;
  const out = { best: null };
  try {
    if (state.best === null) {
      const sol = firstSolveCube(variant.cube, variant.cache);
      if (sol !== null) out.best = sol;
    } else if (forceMode === 'ida' || (forceMode === undefined && state.attemptCount % 2 === 0)) {
      const sol = idaSolve(variant.cube, cap, variant.cache);
      if (sol !== null) out.best = sol;
    } else {
      searchCube(variant.cube, cap, out, variant.cacheOpt);
    }
  } catch (e) {
    if (e !== BUDGET_EXCEEDED) throw e;
  }
  if (out.best !== null) {
    let moves = variant.inverse ? invertSolution(out.best) : out.best;
    moves = moves.map((m) => variant.faceBack[(m / 3) | 0] * 3 + (m % 3));
    if ((state.best === null || moves.length < state.best.length) && verify(state.cube, moves)) {
      state.best = moves;
      state.bestVariant = variantIdx;
      state.fails = 0;
      return;
    }
  }
  state.fails++;
}

function solveAll(cubes) {
  const states = cubes.map((cube) => {
    const facelets = toFacelets(cube);
    const variants = [];
    // Order rotations round-robin across UD-axis groups (faceBack[0] = original face that
    // becomes U) so consecutive attempts use structurally different axes.
    const buckets = [[], [], [], [], [], []];
    for (const rot of ROTATIONS) buckets[rot.faceBack[0]].push(rot);
    const orderedRots = [];
    for (let k = 0; k < 4; k++) for (let g = 0; g < 6; g++) if (buckets[g][k]) orderedRots.push(buckets[g][k]);
    for (const rot of orderedRots) {
      const rc = rotatedCubie(facelets, rot);
      variants.push({ cube: rc, cache: new Map(), cacheOpt: new Map(), faceBack: rot.faceBack, inverse: false });
      variants.push({ cube: invertCubie(rc), cache: new Map(), cacheOpt: new Map(), faceBack: rot.faceBack, inverse: true });
    }
    return { cube, best: null, variants, variantIdx: 0, fails: 0, attemptCount: 0, bestVariant: 0, deepCursor: 0, deepPhase: 0 };
  });
  // Phase A: every cube gets a first solution. Per-cube node cap so one pathological cube
  // cannot starve the rest; Phase B keeps feeding unsolved cubes first if any remain.
  for (const st of states) {
    if (isSolved(st.cube)) { st.best = []; continue; }
    const startNodes = nodesUsed;
    attemptSolve(st, FIRST_SLICE);
    let guard = 0;
    while (st.best === null && guard++ < 12 && nodesUsed - startNodes < 9000000) attemptSolve(st, FIRST_SLICE);
  }
  // Phase B1 (breadth): marginal-gain allocation with shallow rotating slices. The
  // expected gain of the next one-move improvement is decayed by consecutive failed
  // attempts at the current length, so budget rotates instead of starving on one hard
  // cube. Breadth reliably brings every cube to its shallow-search best (19-20).
  for (;;) {
    let pick = null;
    let pickGain = -1;
    for (const st of states) {
      if (st.best !== null && st.best.length <= SATURATED) continue;
      const g = st.best === null ? Infinity : EXPECTED_GAIN[Math.min(st.best.length, 63)] / (1 + st.fails);
      if (g > pickGain) { pickGain = g; pick = st; }
    }
    if (pick === null) break;
    if (nodesUsed + IMPROVE_SLICE > BREADTH_CAP) break;
    attemptSolve(pick, IMPROVE_SLICE);
  }
  // Phase B2 (depth): cubes still at >= DEEP_MIN_LEN get deep 1M slices as idaSolve /
  // searchCube pairs per variant, cursor starting at variant 0. idaSolve restarts its
  // phase-1 DFS every slice, so it only completes a cap-(best-1) proof inside a slice
  // of ~1M+ nodes on a favorable variant; 300k rotating slices never gave it that
  // (verified: 90M nodes of breadth changed nothing, one 1M idaSolve slice cracked 18).
  // Picks follow marginal gain (19s before 20s), which is what gets the crackable cube
  // its variant-0 idaSolve pair inside the B2 budget.
  for (;;) {
    let pick = null;
    let pickGain = -1;
    for (const st of states) {
      if (st.best === null || st.best.length < DEEP_MIN_LEN) continue;
      if (st.deepCursor >= st.variants.length) continue;
      const g = EXPECTED_GAIN[Math.min(st.best.length, 63)] / (1 + st.fails);
      if (g > pickGain) { pickGain = g; pick = st; }
    }
    if (pick === null) break;
    if (nodesUsed + DEEP2_SLICE > TOTAL_NODE_BUDGET - DEEP_RESERVE) break;
    attemptSolve(pick, DEEP2_SLICE, pick.deepCursor, pick.deepPhase === 0 ? 'ida' : 'search');
    if (pick.deepPhase === 0) pick.deepPhase = 1;
    else { pick.deepPhase = 0; pick.deepCursor++; }
  }
  // Phase C: deep attempts for cubes still stuck at >= DEEP_MIN_LEN moves. Each gets
  // DEEP_SLICE searches on the variant that produced its incumbent (its endpoint caches
  // carry proven bounds, so the deep slice continues where shallow slices stopped),
  // worst cube first. Any reserve left over falls back to breadth allocation.
  for (;;) {
    let pick = null;
    for (const st of states) {
      if (st.best === null || st.best.length < DEEP_MIN_LEN) continue;
      if ((st.deepTries || 0) >= 2) continue;
      if (pick === null || st.best.length > pick.best.length ||
          (st.best.length === pick.best.length && st.fails < pick.fails)) pick = st;
    }
    if (pick === null) break;
    if (nodesUsed + DEEP_SLICE > TOTAL_NODE_BUDGET) break;
    pick.deepTries = (pick.deepTries || 0) + 1;
    attemptSolve(pick, DEEP_SLICE, pick.bestVariant, pick.deepTries % 2 === 1 ? 'ida' : 'search');
  }
  for (;;) {
    let pick = null;
    let pickGain = -1;
    for (const st of states) {
      if (st.best !== null && st.best.length <= SATURATED) continue;
      const g = st.best === null ? Infinity : EXPECTED_GAIN[Math.min(st.best.length, 63)] / (1 + st.fails);
      if (g > pickGain) { pickGain = g; pick = st; }
    }
    if (pick === null) break;
    if (nodesUsed + IMPROVE_SLICE > TOTAL_NODE_BUDGET) break;
    attemptSolve(pick, IMPROVE_SLICE);
  }
  return states.map((st) => st.best);
}

// Node budgets (calibrated so the whole set runs well inside the 60 s wall on a slower server).
// v5.1: 36M nodes ran ~20 s locally; 52M targets ~28 s locally (~35-41 s on a server
// 1.25-1.40x slower), still leaving a wide margin under the 60 s wall.
const FIRST_SLICE = 3000000;
const IMPROVE_SLICE = 300000;
const DEEP2_SLICE = 1000000;
const BREADTH_CAP = 30000000;
const TOTAL_NODE_BUDGET = 52000000;
// Phase C deep attempts: cubes still stuck at >= DEEP_MIN_LEN moves after Phase B get one
// deep slice on the variant that produced their incumbent, paid from this reserve.
const DEEP_SLICE = 4000000;
const DEEP_RESERVE = 8000000;
const DEEP_MIN_LEN = 19;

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
