# Why some solves create finger-gap crossings on views they never see (T3)

## Why

- Averaging is finished on T3 (`diverse-members.md`): what is left is a few percent, and no comparison can resolve it.
- The large variance is in the members themselves: P16a scores 6.29 on T and P16d 5.40, from one 16-view pattern rotated.
- That gap is corners on a few views (`view-sets.md`, 1b, at c6b337c): half of P16a − P16d comes from
  T25, T100 and T38, and 90% from 7 views.
- **What happens on those views** (the first version's pressure test; paint and stored P16a iterates, today's code):
  - The paint has 1 corner on each, a near-cusp (−172° to −176°) where the two fingers' outlines barely meet.
  - P16a has 3–6. It widened the inner sides of the fingers (w 9.3–10.9 at x 45–73, against the paint's 8). That makes two
    new finger-to-finger crossings, about 11.5 TV each: the "about 23" per view.
  - P16d has 1, per 1b; this is rechecked here at today's code.
  - Folded by the scene's mirror symmetries, the three views point the same way: about (0.2, 0.74, 0.65).
    So they are one case, not three. (Which T views belong to the family is defined in A, by the paint's corners.)
- **First hypothesis (H-near, broken; see the second pressure test below):** a solve widens the inner
  sides only if none of its solve views has the finger gap nearly closed. Broken on data already in hand:
  - P16a's own set has a family view, P16a[6], 3.9° from the family direction. It keeps 1 corner
    through the solve (and its TV falls), while T25 and T100 go to 3–4 corners.
  - The width change is not a mean widening. P16a narrows the inner sides at x 0–45 and widens them at
    x 45–80, and the new T crossings sit at x 3–56.
- **Working reading (H-x):** the solve keeps the finger contacts of its own views smooth, and the variation
  of width along the fingers makes new contacts at other positions along x on held-out views. Two
  views a few degrees apart touch at different x, so a contact is local in x as well as in direction.

## The study (scoring only, peer, one process, about 4.5 h)

### Classes and views (fixed before any result, after the third pressure test)

- Each corner is classified by the nearest part (smallest part F, `sc.parts`) at the generator of the arc ending
  there and of the one starting there:
  - **ff:** finger to finger;
  - **pf:** palm to finger;
  - **same:** both on one part.

  A part margin under 3 px is flagged.

- **Gap contact:** an ff corner turning below −155° whose contact x (the mean x of its two generators) is
  below 70. Other ff corners are tip crossings, which are common (about 50 of 128 T views at the paint)
  and are not the gap mechanism.
- **Gap-prone view:** a direction d with |d_z| / √(d_y² + d_z²) < 0.80 and |d_x| < 0.9, so the
  fingers overlap in projection. At w = 10 the gap contacts reach about 0.73 on that ratio, so 0.80
  covers the views a widened field can close (T50, T42, T112, T12, T98 and T51 have none at the paint
  but gain one at w = 10).
- Trace keys carry a version tag (`corners2`), so a classifier change never reuses stored classes.

### A. The paint

- Traced on all 128 T views and on the solve views of P16a–d and P64b (P64a's are those of P16a–d).

### B. Every field on all of T and on its own views

- Fields: the chosen fields of P16a–d, P64a and P64b, and M16 (read-only from views-t3).
- Each is traced on all 128 T views and (the runs, not M16) on all of its own solve views.
- **Gain** on a view = gap contacts of the field − those of the paint. Invalid views are logged and left out.
- Per field: the net gain over T, and the gap-prone T views that gain (with their gains). The
  non-prone views that gain are counted as a check (expected 0).
- **The protection test (H-x's first half).** Do a solve's own gap-prone views gain gap contacts less often
  than gap-prone T views?
  - Per run: own gap-prone views gaining, against T's rate, with the binomial P(own ≤ k).
  - Pooled over P16a–d.

### C. Width along the fingers

- Area samples on f1 and f2 (nearest part, F margin at least 3 px), split into inner (|y| < 34) and outer
  sides. Bands in x: 0–15, 15–30, 30–45, 45–60, 60–80.
- Per field: the mean width − 8 per band and side, and the range over the inner bands.

### D. The paths

- P16a's stored iterates (28 steps) and P16d's (26 steps) are traced on two sets of views:
  - the up to 10 gap-prone T views where P16a's or P16d's chosen field gains most;
  - the run's own gap-prone views.
- Per step: the gap contacts and their x. Also, the step at which each T view gains, and the own views' counts at that step.

### Predictions to falsify

- **Protection:** pooled over P16a–d, own gap-prone views gain gap contacts less often than gap-prone T
  views, with binomial P < 0.05.
- P16d's net gap gain over T is lower than P16a's.
- P16d's inner band range is smaller than P16a's.
- Across the six runs, net gap gain over T ranks with mean E on T: Spearman at least 0.6. This is a
  description: P64's T values are from c6b337c, and there are 6 points.
- Non-prone views gain no gap contacts in any field.

### What follows

- **Protection holds:** a solve keeps the gap closed on the views it sees and lets it close on the others.
  The next plan would make the solve see the gap continuously, either through a cheap closure measure over
  a dense band of gap-prone directions, or through more gap-prone solve views. P64b has about 27 gap-prone
  views and the best T score. Either needs the user's go.
- **Protection fails:** own views gain as often as held-out ones. Then the solve is not trading the gap away
  on unseen views; the contacts come with lowering TV even where it sees them. The lever is then
  in the objective (a contact is cheap in blurred TV next to what the widening saves), not in the view set.

## Figures (SVG+PNG)

- Over the hemisphere (equal-area): the paint's gap contacts on T, and the gap contacts gained by P16a,
  P16d and P64b, with each set's views marked.
- Inner and outer width − 8 per band, one line per field.
- Outlines with corners labelled by class on the two T views where P16a's TV exceeds P16d's most, for
  the paint, P16a, P16d and P64b.
- The x of each gap contact against step on P16a's and P16d's paths.

## Code

- `tests/width_field_corners.test.ts`, `WF_STUDY=corners`, `VIEWS_SCENE=T3`. `CA_MEMBERS` (views-t3) is read-only.
- The classifier, the gap class, the gap-prone rule and the width bands are in `tests/harness/corners.ts`.
  The unit test is `tests/width_field_corners_class.test.ts`: T25 at the paint has one gap contact (ff,
  −176°, x 20–50); T25 is gap-prone and the top view is not; a constant field has zero band widths.
- Each trace is saved in the store (field digest × direction digest × version), so a stopped run resumes.

## Cost (about 7.4 s per trace, measured)

- A: 256 traces, about 32 min.
- B: 7 × 128 + 192 own traces, about 2.2 h.
- D: 54 iterates × up to about 17 views, about 1.9 h at most.
- About 4.5 h in one process, 0.5 GB. Trial for 5 minutes first.

## Pressure test of the third version (2026-12-28)

The third version defined the family as T views where the paint has an ff corner, tested locality in x
within 10 px, and traced only the family.

| Claim                                               | Verdict         | Evidence                                                                                 |
| --------------------------------------------------- | --------------- | ---------------------------------------------------------------------------------------- |
| The family (paint ff views) is about 7 views        | Broke           | About 56: most are fingertip crossings (x 75–91); about 6 are gap near-cusps             |
| The family catches new crossings                    | Broke           | At w = 10, T50, T42, T112, T12, T98 and T51 gain gap contacts and have none at the paint |
| Locality in x (≥ 10 px from own contacts in 2 of 3) | Broke           | Passes under the null (71%): own contacts are mostly tips                                |
| NEAR_X = 10 px                                      | Broke           | Contacts move 30 px between views 2° apart, and 27 px under 2 px of width                |
| New crossings as a net ff count                     | At risk         | Tip and class changes mix in; now gap contacts only                                      |
| Corner re-pairing, keys, specs, ranks, resume       | Survived        | Mirrors `matchCorners`; the keys match the store                                         |
| Band 80–95 added after the plan fixed the bands     | Broke           | Removed                                                                                  |
| "New crossings first appear in b2"                  | Broke (trivial) | P16a's chosen field is its b2 end                                                        |
| Cost about 2 h                                      | Broke           | About 9 h as written; about 4.5 h now                                                    |

- Changed: gap contacts as their own class, a geometric gap-prone rule, every field on all of T and on its
  own views, the protection test in place of x-locality, the path views chosen from where gains occur,
  the bands as pre-registered, and the version tag.

## Pressure test of the second version (2026-12-28)

The second version had a closure margin m(d) from projected ellipsoids, the H-near hypothesis, and an intervention (N1: P16a plus a near-closure view; N0: plus a far view; N2: P16d minus its near-closure views).

| Claim                                             | Verdict  | Evidence                                                                                                   |
| ------------------------------------------------- | -------- | ---------------------------------------------------------------------------------------------------------- |
| m = 24 px on the top view                         | Survived | Exact                                                                                                      |
| m < 0 means already crossing                      | Broke    | The paint crosses at m up to +5 (T25 closes at w ≈ 6.75, not 8.7): biased by 4–5 px; ignores the blend     |
| The near-closure window 0 < m < 4                 | Broke    | Holds views that are already crossed                                                                       |
| 7 family T views by angle                         | At risk  | T51 and T58 are crotch views; T38 and T79 lie outside 8° when folded properly                              |
| P16d has near-closure views and P16a none         | Broke    | Both have 0 in the window; both contain family views (P16a[6]; P16d[5], [12])                              |
| A near-closure solve view holds the widening back | Broke    | P16a[6] stays at 1 corner while T25 and T100 go to 3–4                                                     |
| Inner widening as one mean over x 30–80           | At risk  | Narrows at 0–45 and widens at 45–80; the range was chosen after seeing P16a                                |
| N1 chosen geometrically, 5° from T and T2         | Broke    | 0% of near-closure directions are 5° from T ∪ T2 once mirrors are folded; the top picks are off the family |
| N0 controls for 17 views                          | At risk  | One draw can't give the spread of adding a view                                                            |
| N2                                                | Broke    | Undefined under the window                                                                                 |
| Effect 17%, resolvable at ±5%                     | At risk  | About 12% realistic; ±8% intervals                                                                         |
| Cost                                              | Survived | 6.8–9.0 s per view                                                                                         |

- Changed: H-near dropped for H-x (contacts local in x), the margin replaced by traced contact
  classes, the family defined by the paint's ff corners, bands fixed in advance, and no solves (an intervention would come only after this, on the user's go).

## Pressure test of the first version (2026-12-28)

The first version asked why P16d _removes_ corners. It matched them by generator points within r = 10, and used coverage of the paint's corners.

| Claim                                            | Verdict                       | Evidence                                                                                         |
| ------------------------------------------------ | ----------------------------- | ------------------------------------------------------------------------------------------------ |
| The gap is corners P16d removes                  | Broke                         | The paint has 1 corner on the key views (E 11.7–12.0); P16a 3–6 (E 33.6–35.1): P16a creates them |
| Corners carry generators at both arc ends        | Survived                      | `arcs.ts:635-657`; often one arc closes on itself (1 arc, 1 corner)                              |
| Nearest part by implicit value                   | Survived (at risk in fillets) | Clear at the gap corners (0.1–3 px against 22–36)                                                |
| Matching generator pairs within r = 10 is stable | Broke                         | ±0.5 px of width moves generators 6–18 px; 5° of view 16–35 px                                   |
| The paint's corners are what a solve "sees"      | Broke                         | The gap corners are born during the solve                                                        |
| Three key views are three cases                  | Broke                         | One direction family under the mirror symmetries; 7 T views in it                                |
| Cost 8.3 s per view                              | Roughly survived              | 4.8–12.6 s per view                                                                              |
| H-shared implies corner-coverage selection helps | Broke                         | Coverage is about 0% at r = 10, or about 100% by type, for every set                             |
| Prediction "finger meets palm"                   | Would fail                    | Every key corner is finger–finger                                                                |

- Changed: the question (creation, not removal), the hypothesis (near closure, not shared corners),
  one family instead of three views, a geometric margin in place of corner matching, and an intervention in place of coverage counts.
