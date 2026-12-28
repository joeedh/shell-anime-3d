# Stop on V: would stopping a solve early help? (T3) — closed before scoring

## The question

- Each run's field is chosen on V (`rotatedViews(64, 53)`), but only among leg ends (b2, b3, r1,
  r2). A field partway through a leg is never a candidate. If V bottoms out mid-leg, stopping
  there might help T.
- No new solves are needed: `bandSolve` stores every accepted step's field as `<leg key>.c<n>`.
- This is the "stop on V" section of `smoothness-penalty.md`. There were no penalised runs, so the
  plan applied it to M16's four members (P16a–d). It was next in line after `averaging-curve.md`.

## The first version

- Candidates: every leg end, plus the iterates c5, c10 and c15 of each leg.
- Scoring: each candidate on V and on its 16 solve views. A candidate invalid on any solve view
  would be dropped, as a step a rollback threw away.
- The V pick per member, scored on T. M16v, the mean of the four picks, scored against M16.
- Adopt if M16v / M16 had its interval below 1, or the pooled ratio was ≤ 0.97.

## What the store holds (peer, read-only, checksum unchanged)

- All 13 member legs stopped on converged-E, with 0 rollbacks, no dropped views and no resumes.
- Every `c1..c<iterations>` is present, and `c<iterations>` equals `coeffs` exactly.
- The legs are short. Step counts:
  - P16a: 10, 7, 8, 3.
  - P16b: 15, 7, 4.
  - P16c: 15, 8, 3.
  - P16d: 9, 14, 3.

## Pressure test (2026-12-28)

A fresh subagent got the plan and the code, but not the stored fields.

| Claim in the first version                            | Verdict                   | Evidence                                                                                                                |
| ----------------------------------------------------- | ------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Iterates are stored as `c<n>` under today's leg keys  | Survived                  | `band.ts` stores after every accepted step; the keys are unchanged since c6b337c                                        |
| The leg ends' stored V scores can be reused           | Broke                     | They were made at c6b337c, before the outline fixes. P16d's T moved 0.23%, about the size of the effect being picked on |
| 48 new fields                                         | Broke                     | 12, given the step counts above (3 per member)                                                                          |
| Picking among about 16 candidates                     | Broke                     | 6–7 per member                                                                                                          |
| Invalid on a solve view marks a discarded iterate     | Broke (moot, and harmful) | No rollbacks. After the outline fixes it would only drop kept fields. `history[].t` is the exact detector               |
| `choose`'s rule restated                              | At risk                   | The code drops candidates invalid on 2+ V views first, then takes the common views                                      |
| The decision rule                                     | At risk                   | One member's 0.6% change can give an interval below 1. Needs a point bar AND an interval, and 2+ members changed        |
| "b3 and the restarts never help V or T" (the premise) | **Broke**                 | See below                                                                                                               |
| The cost (8.9 h)                                      | Broke                     | About 2 h, plus about 2 h to rescore the leg ends at today's code                                                       |

## Why it is closed

- **V can't rank fields about 1% apart.** In stage 2 of `view-sets.md` (S0–S3, at today's code):
  - `choose` picked the b2 end every time.
  - On T, the last end beat b2 in three of the four runs, by 0.4%, 0.9% and 1.3% (S0, S2, S3). It lost in one, by 0.8% (S1).
  - V's own gaps between leg ends were about 1% (S0: b2 6.500, b3 6.552, r1 6.539).
- **Iterates within a leg differ by less than leg ends do.** A V minimum among them would be chosen by noise, and T would measure noise.
- **The premise is wrong for these runs.** Later legs do not hurt T here; they are neutral to slightly
  helpful. The overfit seen in A16 came from solving on from M16, not from long legs.
- Any gain from stopping early is at most the size of these ~1% differences, below what a paired comparison over 128 T views resolves (about ±5%).
- So the study was not run. No fields were scored.

## What this leaves

- The two cheap levers are closed: a smoothness penalty (step 0's gate) and stopping early (here).
  A pull toward the paint was closed by `averaging-curve.md`.
- The lever still open is members that differ more (P16d's lesson in `averaging-curve.md`). That reopens view-set diversity.
- A side result: V and T disagree at the 1% level. Choosing among leg ends on V is not better than taking the last end. That matters to any future rule that selects on V.
