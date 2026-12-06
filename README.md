# Rubik's Cube Solver — Kociemba Two-Phase

![make.fun](https://img.shields.io/badge/make.fun-bounty-blue)
![Node](https://img.shields.io/badge/node-22-green)
![License](https://img.shields.io/badge/license-MIT-lightgrey)

A Rubik's Cube solver implementing the Kociemba two-phase algorithm from scratch in a single `main.ts` (Node 22, standard library only, no dependencies, no network).

- Cubie representation with move tables for all 18 half-turn-metric moves.
- Phase 1 coordinates (corner twist, edge flip, UD-slice) and phase 2 coordinates (corner perm, UD-edge perm, slice perm), with move and pruning tables generated at startup.
- IDA* search in the min2phase style: phase-1 solutions are enumerated by increasing depth with children ordered by pruning value (best first), phase 2 is solved optimally for each endpoint under a cap set by the incumbent best total, and the shortest combined solution wins. Phase-2 results are cached per endpoint (optimal solutions and proven lower bounds).
- Every cube is searched in both directions (the cube and its inverse) and the shorter solution is kept.
- Search is budgeted by node count (endpoint evaluations charged against the same budget), never by wall clock, so two runs on the same input produce byte-identical output.
- Every solution is verified by replaying it on the input cube before it is written.

Entry for the make.fun bounty: https://make.fun/bounty/rubiks-cube-solver-01-run-20261206

Repository: https://github.com/wolf-small/makefun-rubiks-solver
Join make.fun with referral code `fgexgqbt`: https://make.fun/?ref=fgexgqbt
