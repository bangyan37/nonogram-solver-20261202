# nonogram-solver-01 entry

[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/bangyan37/nonogram-solver-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/bangyan37/nonogram-solver-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

A nonogram solver in one TypeScript file: exact line deduction by a
forward/backward dynamic program over each row's and column's block clue,
propagated to a fixed point with a dirty-line queue, then full probing —
every unknown cell tried both ways under propagation, contradictions ruled
out and the cells both trials agree on merged in — and depth-first search
branching on the unknown cell in the tightest row and column. Probing is
what cracks the puzzles the generator keeps: the ones plain line solving
cannot finish.

All budgets are counted in line solves, never the clock, so two runs of
the program write byte-identical answers. On the kit's practice set it
solves all six puzzles up to 49x40 (600,000 of 1,000,000; the house
baseline, line-guess 1.0.0, solves two for 200,000) and answers the four
60-70 puzzles in format inside the same run.

## Run

    MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts

Reads `<input>/<id>/puzzle.txt`, writes `<output>/<id>/solution.txt`.
