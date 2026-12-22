# Why some view sets solve better than others (T3)

## Question

- The six T3 runs of the views study (`width-field-views-t3.md`) score 4.998–6.289 on the 128 T views: P16a 6.289, P16b 5.994, P16c 5.905, P64a 5.870, P16d 5.389, P64b 4.998.
- The four P16 sets differ only by a rotation of the same 16-point pattern, yet span 17%. Why?
- Three readings, not exclusive:
  - **H1, corners:** the gap is mostly the corner part of E on a few T views. A run that removes (or never creates) corners on those views wins.
  - **H2, coverage:** a run lowers E most on T views near its own solve views. A set that happens to lie near T3's hard views wins.
  - **H3, path:** the score depends on where the solve goes (lost trials, stalls, which corners are removed early), not on the set. Then a small change to the same set or start moves the score as much as changing the set.

## Stage 1: analysis of stored scores (no solves)

- Reads the T3 store (`out/width-field/views-t3`) only; writes to its own WF_OUT. Per-view scores (`ViewParts`: tv, smooth, corner, corners, close) of the paint and every chosen field on T are cached there under `scoreViews`' keys, so this should not rebuild outlines. Anything missing is scored and reported.
- Runs on the other machine (the store is there).

### 1a. Smooth against corner part (H1)

- Per run: mean E on T, split into mean smooth part and mean corner part, and the mean number of corners per view.
- For each pair of runs, the share of the gap in mean E that comes from the corner part.
- **H1 holds** if the corner part carries at least 70% of the gap between the best and the worst run (P64b, P16a), and of the gap between the best and worst P16 run (P16d, P16a).

### 1b. How concentrated the gap is

- Per pair (best and worst, as in 1a): per-view differences sorted by size; how many views carry half of the gap, and how many carry 90%.
- For those views: corners in each field, and whether they are near a corner birth (`close` > 0).

### 1c. Coverage (H2)

- For each run and T view: gain over the paint (paint E − run E) and the angle to the nearest of the run's solve views (antipodal directions count as the same view).
- Per run: Spearman correlation between gain and angle; mean gain on T views within 10° of a solve view against those beyond 20°.
- **H2 holds** if the correlation is negative in all six runs and the near/far gain ratio is above 1.5 in at least four.
- Also per T view: is its E across the six runs explained by the distance to the nearest solve view? (A view far from every P16a view but near P16d's, scoring much better in P16d.)

### 1d. The path

- From each run's log: per-leg gain, steps, lost trials, stop reason, and whether the chosen field is the last end.
- Does the score follow the number of lost trials or an early stall? (P64a lost 15 and stalled after b2; P64b lost 4.)

### Output

- One table per section, in the log and in this file.
- Figures for the user (SVG+PNG): per-view E of each run on a hemisphere map with its solve views marked; the cumulative gap curve of 1b; the gain-against-angle scatter of 1c, one panel per run.

## Stage 2: the same set, small changes (solves, other machine, about 3 h each)

- Only if stage 1 leaves H3 open, i.e. neither H1 with H2 nor a clear path effect explains the spread.
- Three P16a runs at the current code (14a497e or later): as it is; its views rotated by 2° about a fixed random axis; and from the paint plus a small perturbation (each coefficient times 1 + 1e-3·noise, fixed seed).
- **H3 holds** if those three span at least half of the P16 runs' spread (17%). Then the set matters less than the path, and restarting from an averaged field (the next item) is the main lever.
- The first of the three also shows what the outline fixes do to a P16 run, next to the P64a rerun.

## Not in scope

- No change to the solver or the outline code. No new view sets beyond stage 2's three runs.
