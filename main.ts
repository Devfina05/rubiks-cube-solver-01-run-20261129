// Rubik's Cube solver — from-scratch two-phase (Kociemba) solver.
//
// One self-contained program: it reads /input/<id>/cube.txt for every instance
// and writes /output/<id>/solution.txt. No network, no clock, no randomness:
// the search is budgeted by fixed node counts, so two runs write byte-identical
// outputs. All tables are built at startup from the six face turns below.
//
// Cube model: cubie form (cp/co for 8 corners, ep/eo for 12 edges), facelet
// strings in Kociemba order U,R,F,D,L,B. The six face turns and the facelet
// net are the definitions published in the competition kit's
// generator/subject/cube.mjs; the search, coordinates and pruning tables here
// are written from scratch for this entry.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';

// The six clockwise quarter turns, as cubie permutations and orientation
// deltas. Corners URF,UFL,ULB,UBR,DFR,DLF,DBL,DRB (0..7); edges
// UR,UF,UL,UB,DR,DF,DL,DB,FR,FL,BL,BR (0..11). A move number is face*3+power
// (power 0 = quarter turn, 1 = half turn, 2 = counter-quarter).
const BASIC_CP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7],
  [4, 1, 2, 0, 7, 5, 6, 3],
  [1, 5, 2, 3, 0, 4, 6, 7],
  [0, 1, 2, 3, 5, 6, 7, 4],
  [0, 2, 6, 3, 4, 1, 5, 7],
  [0, 1, 3, 7, 4, 5, 2, 6],
];
const BASIC_CO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const BASIC_EP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11],
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0],
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11],
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11],
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11],
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7],
];
const BASIC_EO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

// Facelet indices (0-based) of each corner / edge position, Kociemba order.
const CORNER_FACELET: number[][] = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const EDGE_FACELET: number[][] = [
  [5, 10], [7, 19], [3, 37], [1, 46],
  [32, 16], [28, 25], [30, 43], [34, 52],
  [23, 12], [21, 41], [50, 39], [48, 14],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

type Cubie = { cp: number[]; co: number[]; ep: number[]; eo: number[] };

function solvedCubie(): Cubie {
  return { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
}

function cloneCubie(c: Cubie): Cubie {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

/** Apply one clockwise quarter turn of face f (0..5) to cubie state c, in place. */
function quarterTurn(c: Cubie, f: number): void {
  const pcp = BASIC_CP[f]; const pco = BASIC_CO[f];
  const pep = BASIC_EP[f]; const peo = BASIC_EO[f];
  const ocp = c.cp; const oco = c.co; const oep = c.ep; const oeo = c.eo;
  const ncp = new Array<number>(8); const nco = new Array<number>(8);
  const nep = new Array<number>(12); const neo = new Array<number>(12);
  for (let to = 0; to < 8; to++) {
    ncp[to] = ocp[pcp[to]];
    nco[to] = (oco[pcp[to]] + pco[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    nep[to] = oep[pep[to]];
    neo[to] = (oeo[pep[to]] + peo[to]) % 2;
  }
  c.cp = ncp; c.co = nco; c.ep = nep; c.eo = neo;
}

/** Apply move m (face*3+power) to cubie state c, in place. */
function applyMove(c: Cubie, m: number): void {
  const f = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) quarterTurn(c, f);
}

function isSolved(c: Cubie): boolean {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

/** Parse a 54-letter facelet string into cubie form, or null if it names no cube. */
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
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

// ---- Coordinates ----

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const Cnk: number[][] = [];
for (let n = 0; n <= 12; n++) {
  Cnk.push([]);
  for (let k = 0; k <= 12; k++) {
    if (k < 0 || k > n) Cnk[n][k] = 0;
    else if (k === 0 || k === n) Cnk[n][k] = 1;
    else Cnk[n][k] = Cnk[n - 1][k - 1] + Cnk[n - 1][k];
  }
}

/** Corner orientation index 0..2186 (base-3 of co[0..6]). */
function twistIdx(co: number[]): number {
  let v = 0;
  for (let i = 0; i < 7; i++) v = v * 3 + co[i];
  return v;
}
function twistCo(idx: number): number[] {
  const co = new Array<number>(8).fill(0);
  let sum = 0;
  for (let i = 6; i >= 0; i--) { co[i] = idx % 3; sum += co[i]; idx = (idx / 3) | 0; }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}

/** Edge orientation index 0..2047 (base-2 of eo[0..10]). */
function flipIdx(eo: number[]): number {
  let v = 0;
  for (let i = 0; i < 11; i++) v = v * 2 + eo[i];
  return v;
}
function flipEo(idx: number): number[] {
  const eo = new Array<number>(12).fill(0);
  let sum = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = idx % 2; sum += eo[i]; idx = (idx / 2) | 0; }
  eo[11] = sum % 2;
  return eo;
}

/** UD-slice index 0..494: which 4 of the 12 edge slots hold slice edges (ep>=8).
 *  Ranked by the complementary positions counted from the top, so the solved
 *  state (slice edges in slots 8..11) has index 0. */
function sliceIdx(ep: number[]): number {
  const pos: number[] = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  const q0 = 11 - pos[3]; const q1 = 11 - pos[2]; const q2 = 11 - pos[1]; const q3 = 11 - pos[0];
  return Cnk[q0][1] + Cnk[q1][2] + Cnk[q2][3] + Cnk[q3][4];
}
function slicePositions(idx: number): number[] {
  const q = new Array<number>(4);
  let rem = idx;
  for (let k = 3; k >= 0; k--) {
    let p = k;
    while (Cnk[p + 1][k + 1] <= rem) p++;
    q[k] = p;
    rem -= Cnk[p][k + 1];
  }
  return [11 - q[3], 11 - q[2], 11 - q[1], 11 - q[0]];
}

/** Factorial number system (Lehmer code) for a permutation of 0..n-1. */
function permIdx(a: number[]): number {
  const n = a.length;
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (a[j] < a[i]) smaller++;
    idx += smaller * FACT[n - 1 - i];
  }
  return idx;
}
function permFromIdx(idx: number, n: number): number[] {
  const avail: number[] = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const d = (idx / f) | 0;
    out[i] = avail.splice(d, 1)[0];
    idx %= f;
  }
  return out;
}

/** Corner permutation index 0..40319. */
function cpIdx(cp: number[]): number { return permIdx(cp); }
/** Permutation of the 8 non-slice edges (positions 0..7), 0..40319. */
function ep8Idx(ep: number[]): number { return permIdx(ep.slice(0, 8)); }
/** Permutation of the 4 slice edges (positions 8..11), 0..23. */
function slicePermIdx(ep: number[]): number {
  return permIdx([ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8]);
}

const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---- Move tables (built once from the face turns above) ----
//
// A move table maps (move, coordinate) -> new coordinate. Each entry is built
// by putting a representative cube with that coordinate value (everything else
// solved) through the move and reading the coordinate back.

function repTwist(v: number): Cubie {
  const c = solvedCubie(); c.co = twistCo(v); return c;
}
function repFlip(v: number): Cubie {
  const c = solvedCubie(); c.eo = flipEo(v); return c;
}
function repSlice(v: number): Cubie {
  const c = solvedCubie();
  const pos = slicePositions(v);
  const inSlice = new Set(pos);
  let ud = 0; let sl = 8;
  for (let i = 0; i < 12; i++) c.ep[i] = inSlice.has(i) ? sl++ : ud++;
  return c;
}
function repCp(v: number): Cubie {
  const c = solvedCubie(); c.cp = permFromIdx(v, 8); return c;
}
function repEp8(v: number): Cubie {
  const c = solvedCubie();
  const p = permFromIdx(v, 8);
  for (let i = 0; i < 8; i++) c.ep[i] = p[i];
  return c;
}
function repSlicePerm(v: number): Cubie {
  const c = solvedCubie();
  const p = permFromIdx(v, 4);
  for (let i = 0; i < 4; i++) c.ep[8 + i] = 8 + p[i];
  return c;
}

function buildMoveTable(moves: number[], size: number, rep: (v: number) => Cubie, coord: (c: Cubie) => number): Uint16Array {
  const table = new Uint16Array(moves.length * size);
  for (let mi = 0; mi < moves.length; mi++) {
    for (let v = 0; v < size; v++) {
      const c = rep(v);
      applyMove(c, moves[mi]);
      table[mi * size + v] = coord(c);
    }
  }
  return table;
}

const ALL_MOVES: number[] = [];
for (let m = 0; m < 18; m++) ALL_MOVES.push(m);
// Phase-2 moves: quarter/half turns of U and D, half turns of R, L, F, B.
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

const TW_MOVE = buildMoveTable(ALL_MOVES, 2187, repTwist, (c) => twistIdx(c.co));
const FL_MOVE = buildMoveTable(ALL_MOVES, 2048, repFlip, (c) => flipIdx(c.eo));
const SL_MOVE = buildMoveTable(ALL_MOVES, 495, repSlice, (c) => sliceIdx(c.ep));
const CP_MOVE = buildMoveTable(P2_MOVES, 40320, repCp, (c) => cpIdx(c.cp));
const EP_MOVE = buildMoveTable(P2_MOVES, 40320, repEp8, (c) => ep8Idx(c.ep));
const SP_MOVE = buildMoveTable(P2_MOVES, 24, repSlicePerm, (c) => slicePermIdx(c.ep));

// ---- Pruning tables (breadth-first distance to solved, per coordinate) ----
//
// A pruning table holds, for one coordinate (or a pair), the minimum moves to
// reach 0. Single tables are exact for that coordinate; pair tables are exact
// for the pair, hence stronger than either single table. All are admissible
// heuristics for IDA*.

function bfsPrune(size: number, moveTable: Uint16Array, nMoves: number): Int8Array {
  const depth = new Int8Array(size).fill(-1);
  const queue = new Int32Array(size);
  depth[0] = 0;
  queue[0] = 0;
  let head = 0; let tail = 1;
  while (head < tail) {
    const s = queue[head++];
    const d = depth[s] + 1;
    for (let m = 0; m < nMoves; m++) {
      const ns = moveTable[m * size + s];
      if (depth[ns] < 0) { depth[ns] = d; queue[tail++] = ns; }
    }
  }
  return depth;
}

function bfsPrunePair(sizeA: number, sizeB: number, tableA: Uint16Array, tableB: Uint16Array, nMoves: number): Int8Array {
  const size = sizeA * sizeB;
  const depth = new Int8Array(size).fill(-1);
  const queue = new Int32Array(size);
  depth[0] = 0;
  queue[0] = 0;
  let head = 0; let tail = 1;
  while (head < tail) {
    const s = queue[head++];
    const a = (s / sizeB) | 0;
    const b = s % sizeB;
    const d = depth[s] + 1;
    for (let m = 0; m < nMoves; m++) {
      const ns = tableA[m * sizeA + a] * sizeB + tableB[m * sizeB + b];
      if (depth[ns] < 0) { depth[ns] = d; queue[tail++] = ns; }
    }
  }
  return depth;
}

const TW_PRUN = bfsPrune(2187, TW_MOVE, 18);
const FL_PRUN = bfsPrune(2048, FL_MOVE, 18);
const SL_PRUN = bfsPrune(495, SL_MOVE, 18);
// Phase-1 pair tables: (flip, slice) and (twist, slice).
const FLSL_PRUN = bfsPrunePair(2048, 495, FL_MOVE, SL_MOVE, 18);
const TWSL_PRUN = bfsPrunePair(2187, 495, TW_MOVE, SL_MOVE, 18);
// Phase-2 pair tables: (corner perm, slice perm) and (edge perm, slice perm).
const CPSL_PRUN = bfsPrunePair(40320, 24, CP_MOVE, SP_MOVE, 10);
const EPSL_PRUN = bfsPrunePair(40320, 24, EP_MOVE, SP_MOVE, 10);

// ---- IDA* search ----
//
// Two nested depth-first searches, both budgeted by a fixed node count (never
// by the clock), so the output is deterministic.
//
// Phase 1 (all 18 moves) drives the cube into the subgroup G1 where every
// cubie is oriented and the UD-slice edges sit in the slice: twist = flip =
// slice = 0. Phase 2 (the 10 moves U/D quarter turns and R/L/F/B half turns,
// which preserve G1) then permutes the corners, the 8 non-slice edges and the
// 4 slice edges to solved.
//
// Move-order pruning: after a move on face f, the next move may not repeat f,
// and may not use the opposite face in the "second" order (D after U, L after
// R, B after F) — opposite-face moves commute, so every sequence has a
// canonical representative that obeys this, and skipping the other order
// loses no solution.

const NODE_BUDGET = 30000000; // fixed node budget per cube, main pass (deterministic)
const FALLBACK_BUDGET = 5000000; // extra nodes for the fallback pass, if unsolved
const MAX_GOALS = 5000; // phase-1 solutions tried per phase-1 depth
const MAX_TOTAL = 22; // never return a solution longer than this (main pass)
const FALLBACK_TOTAL = 26; // fallback cap, so a hard cube still scores
const TARGET_STOP = 19; // stop polishing a cube once this short

let nodes = 0;
let nodeLimit = NODE_BUDGET;
let totalCap = MAX_TOTAL;
let maxGoals = MAX_GOALS;
let aborted = false;
let stopAll = false;
let stopDepth = false;
let goalsTried = 0;
let bestLen = 1e9;
let bestMoves: number[] | null = null;
let initCube: Cubie = solvedCubie();
const p1Path = new Int8Array(16);
const p2Path = new Int8Array(24);
let p2Len = 0;

function oppositeAfter(prevFace: number, face: number): boolean {
  return (prevFace === 0 && face === 3) || (prevFace === 1 && face === 4) || (prevFace === 2 && face === 5);
}

function recordBest(moves: number[]): void {
  if (moves.length < bestLen) {
    bestLen = moves.length;
    bestMoves = moves.slice();
    if (bestLen <= TARGET_STOP) stopAll = true;
  }
}

/** Phase-2 IDA*: solve (cp, ep, sp) within `limit` moves. Returns true on success. */
function dfs2(cp: number, ep: number, sp: number, depth: number, limit: number, prevFace: number): boolean {
  if (aborted || stopAll) return false;
  nodes++;
  if (nodes > nodeLimit) { aborted = true; return false; }
  if (cp === 0 && ep === 0 && sp === 0) { p2Len = depth; return true; }
  if (depth >= limit) return false;
  const h = Math.max(CPSL_PRUN[cp * 24 + sp], EPSL_PRUN[ep * 24 + sp]);
  if (depth + h > limit) return false;
  for (let mi = 0; mi < 10; mi++) {
    const m = P2_MOVES[mi];
    const face = (m / 3) | 0;
    if (face === prevFace || oppositeAfter(prevFace, face)) continue;
    p2Path[depth] = m;
    if (dfs2(CP_MOVE[mi * 40320 + cp], EP_MOVE[mi * 40320 + ep], SP_MOVE[mi * 24 + sp], depth + 1, limit, face)) return true;
    if (aborted || stopAll) return false;
  }
  return false;
}

/** Called with a phase-1 solution of length d1 in p1Path[0..d1). */
function onPhase1Goal(d1: number): void {
  goalsTried++;
  if (goalsTried > maxGoals) { stopDepth = true; return; }
  const c = cloneCubie(initCube);
  for (let i = 0; i < d1; i++) applyMove(c, p1Path[i]);
  const cp = cpIdx(c.cp);
  const ep = ep8Idx(c.ep);
  const sp = slicePermIdx(c.ep);
  if (cp === 0 && ep === 0 && sp === 0) {
    recordBest(Array.from(p1Path.slice(0, d1)));
    return;
  }
  const h2 = Math.max(CPSL_PRUN[cp * 24 + sp], EPSL_PRUN[ep * 24 + sp]);
  const cap2 = Math.min(totalCap, bestLen - 1) - d1;
  if (cap2 < h2) return;
  for (let lim2 = h2; lim2 <= cap2; lim2++) {
    if (dfs2(cp, ep, sp, 0, lim2, -1)) {
      const moves: number[] = Array.from(p1Path.slice(0, d1));
      for (let i = 0; i < p2Len; i++) moves.push(p2Path[i]);
      recordBest(moves);
      return;
    }
    if (aborted || stopAll) return;
  }
}


// Deterministic per-depth move trial order (fixed-seed shuffle): the first
// phase-1 goals found in plain move order share long prefixes, so their
// phase-2 depths correlate; rotating the trial order by depth spreads the
// early goals across the tree.
const PERM1: number[][] = [];
{
  let s = 0x12345678;
  const rnd = (): number => (s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff;
  for (let d = 0; d < 13; d++) {
    const arr: number[] = [];
    for (let i = 0; i < 18; i++) arr.push(i);
    for (let i = 17; i > 0; i--) {
      const j = (rnd() * (i + 1)) | 0;
      const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    PERM1.push(arr);
  }
}

/** Phase-1 IDA*: reach twist = flip = slice = 0 within `limit` moves. */
function dfs1(tw: number, fl: number, sl: number, depth: number, limit: number, prevFace: number): void {
  if (aborted || stopAll || stopDepth) return;
  nodes++;
  if (nodes > nodeLimit) { aborted = true; return; }
  if (tw === 0 && fl === 0 && sl === 0) { onPhase1Goal(depth); return; }
  if (depth >= limit) return;
  const h = Math.max(TW_PRUN[tw], FLSL_PRUN[fl * 495 + sl], TWSL_PRUN[tw * 495 + sl]);
  if (depth + h > limit) return;
  for (let k = 0; k < 18; k++) {
    const m = PERM1[depth][k];
    const face = (m / 3) | 0;
    if (face === prevFace || oppositeAfter(prevFace, face)) continue;
    p1Path[depth] = m;
    dfs1(TW_MOVE[m * 2187 + tw], FL_MOVE[m * 2048 + fl], SL_MOVE[m * 495 + sl], depth + 1, limit, face);
    if (aborted || stopAll || stopDepth) return;
  }
}

// ---- Driver ----

/** Merge consecutive same-face turns (U U -> U2, U U' -> cancel, ...). */
function simplify(moves: number[]): number[] {
  const out: number[] = [];
  for (const m of moves) {
    const face = (m / 3) | 0;
    const amount = (m % 3) === 0 ? 1 : (m % 3) === 1 ? 2 : 3;
    if (out.length > 0 && ((out[out.length - 1] / 3) | 0) === face) {
      const prev = out[out.length - 1];
      const prevAmt = (prev % 3) === 0 ? 1 : (prev % 3) === 1 ? 2 : 3;
      const sum = (prevAmt + amount) % 4;
      out.pop();
      if (sum === 1) out.push(face * 3);
      else if (sum === 2) out.push(face * 3 + 1);
      else if (sum === 3) out.push(face * 3 + 2);
    } else {
      out.push(m);
    }
  }
  return out;
}

function runDepths(tw0: number, fl0: number, sl0: number, h1: number): void {
  for (let d1 = h1; d1 <= 12; d1++) {
    if (d1 >= bestLen) break;
    goalsTried = 0;
    stopDepth = false;
    dfs1(tw0, fl0, sl0, 0, d1, -1);
    if (aborted || stopAll) break;
  }
}

function solveCube(cube: Cubie): number[] | null {
  initCube = cube;
  nodes = 0;
  aborted = false;
  stopAll = false;
  nodeLimit = NODE_BUDGET;
  totalCap = MAX_TOTAL;
  maxGoals = MAX_GOALS;
  bestLen = 1e9;
  bestMoves = null;
  const tw0 = twistIdx(cube.co);
  const fl0 = flipIdx(cube.eo);
  const sl0 = sliceIdx(cube.ep);
  const h1 = Math.max(TW_PRUN[tw0], FLSL_PRUN[fl0 * 495 + sl0], TWSL_PRUN[tw0 * 495 + sl0]);
  runDepths(tw0, fl0, sl0, h1);
  if (bestMoves === null) {
    // Fallback: a longer solution still scores, an unsolved cube scores 0.
    nodeLimit = NODE_BUDGET + FALLBACK_BUDGET;
    totalCap = FALLBACK_TOTAL;
    maxGoals = 100;
    aborted = false;
    stopAll = false;
    runDepths(tw0, fl0, sl0, h1);
  }
  if (bestMoves === null) return null;
  const simple = simplify(bestMoves);
  const check = cloneCubie(cube);
  for (const m of simple) applyMove(check, m);
  if (isSolved(check)) return simple;
  const check2 = cloneCubie(cube);
  for (const m of bestMoves) applyMove(check2, m);
  if (isSolved(check2)) return bestMoves;
  return null;
}

// ---- Main ----

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  let text = '';
  try {
    const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
    if (cube !== null) {
      const moves = solveCube(cube);
      if (moves !== null) {
        text = moves.map(moveName).join(' ');
        console.error(`${id}: ${moves.length} moves, ${nodes} nodes${aborted ? ' (budget out)' : ''}`);
      } else {
        console.error(`${id}: NO SOLUTION`);
      }
    } else {
      console.error(`${id}: bad cube.txt`);
    }
  } catch (e) {
    console.error(`${id}: error ${e}`);
    text = '';
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), text + '\n');
}
