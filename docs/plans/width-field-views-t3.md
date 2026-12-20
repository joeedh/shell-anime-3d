# Plan: P64 against P16 on T3 (solve-view study, stage D)

Follows `docs/plans/width-field-views.md` ("After stage C"). Second version, 2026-12-19, after its pressure test (at the end).

## Why

- **On T4, P64 was chosen** (user, 2026-12-18): 64 fixed solve views give 0.70 of P16's mean E on T, confirmed on T2 (0.72). Averaging separate runs was tested in stage C and dropped.
- **T4 is one shape.** Before P64 becomes the default, it is checked on T3, which differs in the ways most likely to change the answer:
  - two fingers 68 px apart on a palm (`fingersScene`, `src/widthfield/general/shapes.ts:38`); the gap between them is open to 6 px in only about 56% of views, so the outline's topology changes with the view;
  - corners carry about 90% of E (`docs/plans/width-field-metric.md`), so one corner more or less moves a view's E by about 4;
  - P = 288 coefficients at h = 60, against T4's 456; 429,648 area samples against 672,800.
- **What is known about T3 at paint 8, h = 60:**
  - the paint scores 7.53 on `hemisphereViews(16)` and 7.89 on T, valid on every view (measured in the pressure test);
  - `b3-cont` (B60) ends at 3.90 on its 16 solve views; it was scored on 97 held-out views in the coupling study (`rotatedViews(128, 7)`, angle-filtered), stored on the test machine;
  - LM at h = 30 does not leave B60, and early T3 runs lost views to topology (b = 2 dropped 7 of 16 before the outline fixes);
  - the false tail behind view 14's lost trials is fixed (1e26868).

## Question

- Does P64 beat P16 on T3's test views, by stage B's rule?

## Setup

Everything is stage B's, except the scene:

- **Scene:** T3, `fingersScene()` (spacing 68), paint 8, h = 60, σ = 0.5, λ = `LAMBDA`.
- **Route, stop test, gate, scaling by view count, the choice of each run's field on V, T and T2:** as in stage B ("Every run" and "Rules" in the main plan). `tolE` 1e-3 and the gate 0.5% at 16 views, times 16/n.
- **Store:** its own folder (`WF_OUT=out/width-field/views-t3`), with key prefix `T3-p8`. The T4 store (`out/width-field/views-study`) is not opened.
- **View sets:** the same as T4's. P64a is the union of P16a–d, so it has a paired line against them; P64b is `rotatedViews(64, 37)`.
- **Cost per view:** measured at 4.0–5.1 s on T3 against 4.7 s on T4 (same machine), so T4's run times are the estimate.

## Runs

| Order | Run  | Solve views               | Estimate |
| ----- | ---- | ------------------------- | -------- |
| 1     | P16a | `hemisphereViews(16)`     | 2–2.5 h  |
| 2     | P64a | P16a ∪ P16b ∪ P16c ∪ P16d | 5.5 h    |
| 3     | P16b | `rotatedViews(16, 61)`    | 2–2.5 h  |
| 4     | P64b | `rotatedViews(64, 37)`    | 5.5 h    |
| 5     | P16c | `rotatedViews(16, 67)`    | 2–2.5 h  |
| 6     | P16d | `rotatedViews(16, 71)`    | 2–2.5 h  |

- About 20–21 h in all, plus about 15 min to score the paint on the solve sets. All six run; there is no early stop.
- The order gives a first read of both arms after run 2 and run 4. It is logged, but no rule is applied before run 6: with df 2, T4's own first four runs pass by only 0.003, so an early look would mostly add a second chance of a wrong call.
- **If undecided after run 6,** the result goes to the user with the pooled scatter and what P64c (`rotatedViews(64, 43)`) and P64d (`rotatedViews(64, 73)`) would cost (about 5.5 h each, 31 h in all). They are in `SPECS` but run only on the user's word.
- **Power:** at a true ratio of 0.85 and run scatter of 10% (plausible with E this coarse), six runs pass about 23% of the time; at T4's 4.9% and a true 0.70, nearly always. The pooled scatter is reported so a "doesn't help" or "undecided" can be read against it.

## Rule (fixed in advance)

- **Statistic:** stage B's. Log mean E on T per run's chosen field, over views valid in every field compared; P64 against P16 as a difference of run means, with a t interval from scatter pooled over both arms (df 4).
- **Influential views:** the line is repeated without the 2 T views that contribute most to the difference between the arms' summed E. If that changes the verdict, the verdict is "undecided".
- **Validity cap:** each chosen field's invalid views on T, T2 and V are logged. If fewer than 100 T views are valid in all six fields, the verdict is "undecided, validity".
- **Verdicts and what follows:**
  - **helps** (point at most 0.95, upper end below 1) and **T2 at most 0.97**: P64 is proposed to the user as the default solve-view method.
  - **helps on T, but T2 above 0.97**: reported to the user as "helps, not confirmed"; P64 is not proposed yet.
  - **doesn't help** (point above 0.95): P64 is not made the default. The result goes to the user with T3's numbers and T4's beside them.
  - **undecided**: as under "Runs".
- **Reported beside the verdict:** last ends on T; the paired line P16a–d → P64a; each run's overfitting ratio (below).

## Predictions to falsify

- **P64 against P16 on T3 lands at 0.70–0.85.** On T4 it was 0.70.
- **The overfitting explanation.** Each run's overfitting ratio is its chosen field's (E on T ÷ E on its solve views), divided by the paint's (E on T ÷ E on the same solve views). Dividing by the paint removes how hard the solve views are: the paint's T over solve-view ratio is 1.047 on T3 (H16) and 0.96 on T4.
  - If T3's P16 runs come out above 1.5, they overfit as T4's did, and P64 should help.
  - If they come out under 1.2, T3 doesn't overfit at 16 views, and "doesn't help" is the explanation holding, not breaking.
  - T4's runs were not scored this way. Their raw ratios were 1.9–4.9 at 16 views and 1.15–1.7 at 64; with the paint's 0.96 the normalized values are about 4% higher.
- **Lost trials grow with views on T3.** With topology changing across views, each P64 trial is more likely to lose a view than a P16 trial. Lost trials and rollbacks per leg are listed for both arms; if P64's legs end on them more often than P16's, the solver limits P64 on T3, and that is reported apart from the verdict.

## Code changes

- `tests/harness/views_runs.ts`:
  - `SCENE` from `VIEWS_SCENE`: `T4` when unset, `T3`, or a thrown error for anything else. `PK` = `${SCENE}-p8`, from that literal, not from the scene's name. With `VIEWS_SCENE` unset, every T4 key is unchanged.
  - `scene()` returns `earScene()` or `fingersScene()` to match.
  - `SPECS` gains P64c and P64d.
- `tests/width_field_views_study.test.ts`:
  - builds the scene from `views_runs`; figure titles name it;
  - `analyse` adds the influential-view line, the validity cap and invalid views per field on T, T2 and V, and each fixed-view run's overfitting ratio (scoring the paint on each run's solve views);
  - new figure: for the T view with the largest gain and the one with the largest loss, as differences of E between the P16 runs' mean and the P64 runs' mean over views valid in all fields, the outlines of P16a's and P64a's chosen fields (4 files).
- `tests/width_field_views_average.test.ts` refuses to run unless the scene is T4.
- A unit test: with `VIEWS_SCENE` unset, `sumKey("P16a")` is `T4-p8-views-P16a-result` and `PK` is `T4-p8`.
- Run: `WF_STUDY=views VIEWS_SCENE=T3 VIEWS_RUNS=P16a,P64a,P16b,P64b,P16c,P16d WF_OUT=out/width-field/views-t3`.
- **Smoke test here first:** the same with `VIEWS_QUICK=1` into a scratch folder, one process. In quick mode P64a's views are P16a's first two (`cut`), so it checks that the runs and `analyse` go through, not the numbers.

## Figures

- E per step on the solve views, one per run (`fig/T3-p8-views-<run>-history`);
- mean E on T per run (`fig/T3-p8-views-runs`);
- per-view E on T over the hemisphere, solve views marked (`-hemisphere-T`);
- widths of P16a and P64a (`-widths`);
- outlines at the largest gain and loss: `-outline-gain-P16a`, `-outline-gain-P64a`, `-outline-loss-P16a`, `-outline-loss-P64a`.

## On the peer

- A 5-minute trial of P16a first: per-view cost, free RAM, the log writing line by line and the checkpoint written.
- If a run is killed for low memory, it is reported and not restarted.

## Smoke test (2026-12-19)

- P16a, P64a, P16b and P64b in quick mode went through to the analysis and all 11 figures. Its numbers mean nothing (2 views, 1 step per leg).
- With 2 test views the validity cap always applies, so the T2 confirmation line was not reached. It is stage B's code, unchanged.
- The first attempt died after 4 minutes: the worker exited without a message, just after P16a's r1 was scored. The resumed run passed that point. Cause unknown; if it happens on the peer, it is tracked down before the run goes on.

## Results (c6b337c, finished 2026-12-20)

| Run  | Chosen field                   | V (valid views) | T     | Last end on T | Time    |
| ---- | ------------------------------ | --------------- | ----- | ------------- | ------- |
| P16a | b2 (b2 10, b3 7, r1 8, r2 3)   | 6.438 (64)      | 6.289 | 6.129 (r2)    | 162 min |
| P64a | r1 (b2 9, b3 3, r1 3)          | 5.872 (64)      | 5.870 | 5.870 (r1)    | 368 min |
| P16b | r1 (b2 15, b3 7, r1 4)         | 6.321 (63)      | 5.994 | 5.994 (r1)    | 145 min |
| P64b | r1 (b2 12, b3 13, r1 12, r2 3) | 5.250 (64)      | 4.998 | 4.998 (r2)    | 575 min |
| P16c | r1 (b2 15, b3 8, r1 3)         | 6.080 (64)      | 5.905 | 5.905 (r1)    | 162 min |
| P16d | r1 (b2 9, b3 14, r1 3)         | 5.313 (63)      | 5.389 | 5.389 (r1)    | 194 min |

- **P16a improves on the paint by 20% on T** (7.885 → 6.289) and by 39% on its solve views (7.529 → 4.559).
  - Its overfitting ratio is 1.32, between the plan's two thresholds (1.2 and 1.5), so on its own it supports neither reading.
  - Its four candidates lie within 0.2% of each other on V. The chosen b2 is 2.6% worse on T than the last end.
  - No rollbacks, no views left out, 7 lost trials: 3 on view 6, 2 on view 8, 2 on view 9 (5 "refinement failed while trimming", 2 "1 arc ends without a matching start").

- **P64a is 0.933 of P16a on T,** and 0.958 of P16a's last end. One run each, so no verdict; it is above the predicted 0.70–0.85.
  - Its overfitting ratio is 1.12 (T over solve-view E 1.106; the paint's 0.991), against P16a's 1.32. So the gap does close with more views, but there was less of it to close than on T4.
  - **All of its gain came in b2** (7.959 → 5.308). b3 gained 0.03% and r1 nothing, where P16a's b3 gained 10.6% and its r1 1.4%.
  - b3 and r1 each refused 6 trials at their first step, 5 of them for lost views, before accepting a tiny step. This is what the third prediction describes. It does not show that a lower field was within reach.
  - 15 trials lost a view: view 5 in 8 of them, view 32 in 7, view 58 in 4, view 24 in 2, views 57 and 61 in 1 each (some lost several). No rollbacks, no views left out.

- **P16b scores 5.994 on T,** 0.953 of P16a. P64a is 0.979 of it, and 0.956 of the two P16 runs' geometric mean (6.140).
  - Its overfitting ratio is 1.54 (T over solve-view E 1.456; the paint's 0.945), above the plan's 1.5. P16a's was 1.32.
  - b3 gained 7.3% and r1 0.22%. One lost trial (b2, view 11, "refinement failed while trimming"). b3's end was invalid on V view 30, so V was compared over 63 views. No rollbacks, no views left out.

- **P64b scores 4.998 on T,** the best run so far and 0.851 of P64a. The two P64 runs' geometric mean is 5.416, 0.882 of the two P16 runs'.
  - It did not stall as P64a did: b3 gained 8.5% and r1 2.0% (12 steps each or more); r2 gained nothing. It lost 4 trials, all "1 arc ends without a matching start" (view 2 twice, views 22 and 53), against P64a's 15.
  - Its overfitting ratio is 1.10 (T over solve-view E 1.117; the paint's 1.015).
  - It took 9.6 h, not the 5.5 h estimated.
- **"Helps" is out of reach at six runs** (worked out after run 4, before P16c and P16d). The two P64 runs are 15% apart, so whatever P16c and P16d score, the interval's upper end stays at or above 1.004. This assumes every T view stays valid in all six fields. The verdict will be "undecided", or "doesn't help" if P16c and P16d average about 5.3 or less. Both still run, as planned.

- **P16c scores 5.905 on T,** the best of the P16 runs. The three P16 runs' geometric mean is 6.060, and the P64 runs' is 0.894 of it.
  - Its overfitting ratio is 1.06 (T over solve-view E 1.044; the paint's 0.986), below the plan's 1.2 and below both P64 runs'. The P16 runs now read 1.32, 1.54 and 1.06, so how much 16 views overfit depends on which 16.
  - b3 gained 11.6% and r1 0.01%. 6 lost trials: view 8 twice and view 14 twice with "1 arc ends without a matching start", view 14 twice with "refinement failed while trimming". No rollbacks, no views left out.
- **After run 5 the interval's upper end can't go below 1.032 at six runs,** so "helps" stays out of reach. "Doesn't help" now needs P16d at about 4.74 or less, which is below every run so far.

- **P16d scores 5.389 on T,** the best P16 run and second only to P64b. Its overfitting ratio is 1.27 (T over solve-view E 1.251; the paint's 0.989).
  - b2 gained 33.1%, b3 19.2%, r1 nothing. 5 lost trials: view 6 three times, views 9 and 1 once. b3's end was invalid on V view 18, so V was compared over 63 views. No rollbacks, no views left out.
  - The whole test took 28.8 h on the peer. No kill, no stall, no "worker exited"; lowest free RAM 3.69 GB.

### Verdict: undecided

- **Validity:** 126 of 128 T views are valid in every chosen field (P16d loses view 99, P64b view 73), above the cap of 100.
- **Chosen fields:** P64 against P16 is **0.922 [0.765, 1.113]** over 126 views, run scatter 7.8% (df 4). The point passes 0.95, but the upper end is well above 1, so the verdict is **undecided**.
  - Without the two most influential views (38, 25): 0.919 [0.778, 1.084], scatter 6.9%, still undecided.
  - Last ends: 0.932 [0.781, 1.111], undecided.
  - T2 was not scored, because the T line did not say "helps".
- **Paired P16a–d → P64a:** 0.995 [0.931, 1.070] over 127 views. P64a, the union of the four P16 sets, is no better than the four runs it was built from.
- **Per-view line, for reference only:** run means per view 0.924 [0.876, 0.972]. That interval covers scatter across views, not across runs, so the rule does not use it.
- **What more runs could do:** with P16 at four runs, a third P64 run cannot bring the upper end below 1 at any score. P64c and P64d would both need about 4.9 or less on T, below every run but P64b (4.998). They would cost about 10 h each at P64b's pace, so they are unlikely to settle the question.

### Predictions

- **0.70–0.85: broke.** The point is 0.92, and the paired line says 0.995.
- **Overfitting: neither reading holds.** The P16 runs' ratios are 1.32, 1.54, 1.06 and 1.27: one above 1.5, one under 1.2, two between. The P64 runs are 1.12 and 1.10. More views do narrow the gap between solve views and T, but on T3 that gap is small or absent for some 16-view sets, and the run-to-run scatter (7.8%) is as large as the effect.
- **Lost trials: not shown to grow with views.** P64a lost 15 trials and stalled after b2, but P64b lost 4 and did not stall. The P16 runs lost 7, 1, 6 and 5. One of two P64 runs was held back by lost views; that is not a pattern.

## Pressure test of the first version (2026-12-19)

A fresh subagent got the plan and the code. It built the T3 scene and basis, fitted the paint and scored it on all 128 T views and 16 H16 views, and an in-band wavy field on 32 views. It ran no solves.

| Claim in the first version                        | Verdict                   | Evidence                                                                                                                               |
| ------------------------------------------------- | ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| P 288 / 456, samples 429,648 / 672,800            | Survived                  | Measured                                                                                                                               |
| Paint about 7.5 on H16; B60 3.90                  | Survived                  | 7.529 measured; coupling plan                                                                                                          |
| B60 was never scored on many fresh views          | **Broke**                 | Scored on 97 held-out views in the coupling study                                                                                      |
| Corners carry about 90% of E                      | Survived                  | One corner moves a view by about 4                                                                                                     |
| A T3 view costs what a T4 view does               | Survived                  | 4.0–5.1 s against 4.7 s; 0.6 GB peak for setup and scoring                                                                             |
| No `VIEWS_SCENE` leaves T4 keys unchanged         | Survived, with conditions | Holds if PK comes from a literal and unknown values throw; score keys can't collide (they include the coefficient count)               |
| `analyse` works with only P16 and P64             | Survived                  | The P32 and pairwise blocks are skipped                                                                                                |
| The early look after run 4 is useful              | **Broke**                 | T4's first four runs pass it by 0.003; at 10% scatter a true 0.70 passes half the time; stopping early also removes the paired line    |
| The paired line, validity cap and ratios get made | At risk                   | None is in `analyse`, and the code changes didn't list them                                                                            |
| T4's overfitting thresholds carry over            | At risk                   | The paint's T over H16 ratio is 1.047 on T3 against 0.96 on T4                                                                         |
| The smoke test exercises the plan                 | **Broke**                 | Without `VIEWS_RUNS` it runs stage B's first eight (C, P32), not P64                                                                   |
| Stage C is unaffected                             | At risk                   | The average test takes PK from `views_runs` but hard-codes `earScene`; with `VIEWS_SCENE=T3` it would read T3 fields into the T4 model |
| Seeds 43 and 73 are unused                        | Survived                  | Found nowhere else                                                                                                                     |
| The outline figure can be made                    | Survived, underspecified  | One field per call, so 4 files; "largest gain" wasn't defined                                                                          |

**How the plan changed:**

- The early look is gone; all six runs go, and an undecided result goes to the user instead of adding 11 h of P64 runs automatically.
- Every verdict has an action, including "helps on T but not on T2".
- The influential-view check from the main plan's Setup is carried over.
- The overfitting ratio is normalized by the paint's.
- The code changes list everything the rule needs: the validity cap, invalid views per field, the overfitting ratios, a guarded `VIEWS_SCENE`, a refusing stage C and a key test.
- The smoke test names its runs. The outline figure is defined.
