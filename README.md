[![make.fun · rubiks-cube-solver-01-run-20261129](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)

# Rubik's Cube solver — from-scratch two-phase (Kociemba) solver

Entry for the make.fun competition
[“Build the best Rubik's Cube solver, 29 November 2026”](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129)
($175 in USDC).

A single self-contained `main.ts` (Node 22, no dependencies, nothing installed)
that solves all 10 cubes of a set in one run, within the 60-second wall budget.
It reads `/input/<id>/cube.txt` (or `$MAKEFUN_INPUT_DIR`) and writes
`/output/<id>/solution.txt` (or `$MAKEFUN_OUTPUT_DIR`).

## How it works

From-scratch implementation of Herbert Kociemba's two-phase algorithm:

- **Cubie model** — corners (`cp`/`co`) and edges (`ep`/`eo`), with the six face
  turns and the Kociemba facelet net as defined in the competition kit.
- **Coordinates** — corner orientation (2,187), edge orientation (2,048),
  UD-slice position (495), corner permutation (40,320), non-slice edge
  permutation (40,320), slice-edge permutation (24).
- **Pruning tables** — all built at startup by breadth-first search from the
  move tables, including the pair tables (flip,slice), (twist,slice),
  (corner-perm,slice-perm) and (edge-perm,slice-perm).
- **Search** — nested IDA*: phase 1 (all 18 moves) drives the cube into the
  subgroup where every cubie is oriented and the slice edges sit in the slice;
  phase 2 (U/D quarter turns, R/L/F/B half turns) finishes the permutation.
  Phase-1 goals are enumerated in a deterministic per-depth shuffled move
  order so the early goals spread across the tree instead of sharing prefixes.
- **Deterministic** — the search is budgeted by fixed node counts, never by the
  wall clock; no randomness, no clock reads. Two runs write byte-identical
  outputs. Solutions are simplified (same-face turns merged) and verified by
  replay before being written; a hard cube falls back to a longer cap rather
  than going unsolved.

## Results (kit practice set)

| | score (of 1,000,000) | mean moves |
| --- | --- | --- |
| This solver | **662,198** | 19.6 |
| House baseline (two-phase 1.0.0) | 564,967 | 21.8 |

Per cube: 16, 20, 20, 21, 19, 20, 20, 19, 20, 20 moves (pars 14–16).
Practice run takes ~7 s on one CPU, far inside the 60 s wall budget.

## Run locally

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

## Licence

MIT.
