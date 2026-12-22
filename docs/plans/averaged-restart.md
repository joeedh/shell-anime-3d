# Restarting a solve from an averaged field (T3)

## Why

- On T4 (`width-field-views.md`, stage C), the mean of four 16-view runs' fields (M16) scored 0.82 of its members on T, and a mean of two 0.91–0.94. But a joint solve on the same views did better than the mean (M16 is 1.135 of P64a), and nothing was ever solved from a mean.
- So: does a solve that starts from a mean keep the averaging gain and add the joint solve's gain? Or does it fall back into the members' kind of field?

## Runs (T3, code at 7c7cb54 or later, other machine)

- **M16:** the mean of T3's four P16 chosen fields (P16a b2, P16b r1, P16c r1, P16d r1), read from the views-t3 store. It is scored on T with today's code; nothing is solved.
- **A64:** starts from M16 and solves on P64a's views (the union of P16a–d, the same views M16's members used). Compared with the P64a rerun from the paint at 14a497e (running now): same views, same code, a different start.
- **A16:** starts from M16 and solves on P16a's views. Compared with S0–S3 (`view-sets.md`, stage 2): P16a's set from the paint, with small changes, at the same code.
- Both run in their own WF_OUT under their own arm tag, so they never join another analysis.

## Legs

- The P16 chosen fields are in different bands (P16a's is a b2 end; the others are b3 ends). Their mean lies in the b3 band (it is convex) but need not lie in b2's.
- A64 and A16 therefore skip b2: a b3 leg, then restarts as in every fixed-view run (`GATE`, `MAX_RESTARTS`).
- Candidates and the choice on V are as in the study. M16 itself is a candidate as well, so a solve that makes things worse can't be chosen over its start.

## What decides

- **A16 against S0–S3.** S0–S3 measure how far one 16-view set's runs scatter when nothing important changes. A16 counts as better if its mean E on T is below all four and below their mean by more than twice their sd in log. Otherwise it is "no different" or "worse".
- **A64 against the P64a rerun:** one run each, so only a paired ratio over T views with its interval, reported as a description; the scatter of 64-view runs is not known at today's code.
- **Against M16 itself:** A16's and A64's ratio to M16 on T. Below 1 means the solve adds to the averaging gain.
- Validity: each field's invalid T views beside every number; means over the views valid in all compared fields.

## Predictions to falsify

- A64 ends below both M16 and the P64a rerun on T.
- A16 ends below M16 on T. Measured against S0–S3 it is "better".
- A solve from M16 keeps most of the averaging gain: on T, A16 is at most 1.05 of M16.

## Code

- `Spec` gets `start?: { means: string[]; src: string }` (the run names whose chosen fields are averaged, and the store to read them from) and `skipB2?: true`. `fixedRun` starts from that mean and skips b2 when asked, and adds the start as a candidate.
- Runs `A16` and `A64` in `SPECS`, arm `A`.
- Scoring M16 on T at today's code, and the comparisons: a small analysis test that reads the run summaries from the A, S and P64a-rerun stores (read only) and scores what is missing at today's code (`WF_STUDY=avg-restart`).

## Cost and order

- A16 about 3 h, A64 about 6 h, after stage 2 of `view-sets.md` (the comparisons need S0–S3 and the P64a rerun).
- If stage 1 or 2 of `view-sets.md` shows that the path, not the set, drives the spread, this item becomes the main lever and comes first among what follows.
