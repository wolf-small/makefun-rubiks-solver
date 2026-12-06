# Rubik's Cube Solver — Kociemba Two-Phase

![make.fun](https://img.shields.io/badge/make.fun-bounty-blue)
![Node](https://img.shields.io/badge/node-22-green)
![License](https://img.shields.io/badge/license-MIT-lightgrey)

A Rubik's Cube solver implementing the Kociemba two-phase algorithm from scratch in a single `main.ts` (Node 22, standard library only, no dependencies, no network).

- Cubie representation with move tables for all 18 half-turn-metric moves.
- Phase 1 coordinates (corner twist, edge flip, UD-slice) and phase 2 coordinates (corner perm, UD-edge perm, slice perm), with move and pruning tables generated at startup.
- IDA* search in the min2phase style: phase-1 solutions are enumerated by increasing depth, phase 2 is solved optimally for each under a cap set by the incumbent best total, and the shortest combined solution wins.
- Search is budgeted by node count, never by wall clock, so two runs on the same input produce byte-identical output.
- Every solution is verified by replaying it on the input cube before it is written.

Entry for the make.fun bounty: https://make.fun/bounty/rubiks-cube-solver-01-run-20261206
