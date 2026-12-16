# Agent log

The agent team's memory. The Lead appends one entry per cycle (newest at the
bottom) and reads the last few before starting the next. Format:

```
## YYYY-MM-DD · B-### title
- Outcome: shipped PR #… / blocked / waiting on review
- Reviewers caught: …
- Follow-ups added: B-…
- Lesson: one thing to do differently next time
```

---

## 2026-12-01 · Team set up
- Outcome: agents, `/improve` playbook, backlog and this log created.
- Lesson: grep `src/` before trusting a doc's "not shipped": several items
  in the design docs had already shipped.

## 2026-12-01 · B-011 Wolf half-dollar split
- Outcome: shipped PR #135. First weekly health check run
  alongside: release notes, speed baseline, new randomized invariant test
  (~100k rounds hunted, 5 money bugs filed: B-009..B-013).
- Reviewers caught: the bug hunter's suggested rule would have broken the
  intended whole-dollar 2v3 split; the Lead narrowed it to "whole dollars only
  when the stake is whole". Auditor confirmed whole-dollar stakes are
  byte-identical over 24k rounds and found more fractional cases the old code
  paid oddly (+1/+1/+1/0). Code review flagged the invariant test's random
  default seed as a CI flake risk: now fixed seed, SEED=random opt-in.
- Follow-ups added: B-014 offline after one launch, B-015 dead CSS, B-016
  flow test broken by #133 tee names (test:flows crashes on main), B-017
  sub-cent stakes, B-018 Wolf Feed text, B-019 Wolf display slips, B-051
  (needs decision) whole-dollar splits leaving a winner $0.
- Lesson: health-check agents running in parallel both picked "next free"
  backlog ids and collided (two B-009/B-010s). Next time give each agent a
  reserved id range up front. Also: B-016 should go next so test:flows runs
  to the end again.

## 2026-12-09 · B-016 Flow test broken by renamed Arrowhead tees
- Outcome: shipped PR #137 (the owner asked for it straight after #136).
- Fix: the test picks Arrowhead's second tee by position and reads its name, rating and
  slope from the data, so renaming tees can't break it again. test:flows: 434 passed, 0 failed,
  run to the end (before: crashed after 401).
- Reviewers caught: nothing; code review confirmed the check is the same or stricter.
- Lesson: in cloud sessions the pinned Playwright needs
  `executablePath: '/opt/pw-browsers/chromium'`. Run a sed'd temp copy and delete it afterwards.

## 2026-12-13 · Team made cheaper to run (owner request)
- Outcome: playbook changed; weekly schedule paused by the owner.
- Changes: (1) a test gate, `npm run gate`, runs every suite once after each
  build round; reviewers read `build/gate/` instead of each re-running the
  suites. (2) A failing gate goes straight back to the builder before any
  reviewer starts. (3) Only the Lead writes backlog items, so parallel agents
  can't collide on IDs. (4) The browser tests find the cloud Chromium on
  their own (`test/browser.mjs`).
- Lesson: when several agents need the same facts, produce them once and
  hand them the file.

## 2026-12-16 · B-009 Strokes past two a hole
- Outcome: PR opened (see backlog). Weekly health check ran alongside: release
  notes (#135 only, matching open PR #136's wording), speed baseline (app
  byte-identical to 12-09; launch numbers swing 30–40% across sessions on the
  same code), bug hunt (~300k rounds, 6 new invariants, 4 new bugs: B-031..B-034).
- Reviewers caught: (1) money auditor — the first build re-settled saved rounds
  with handicaps over 36, breaking the "a saved round settles as paid" rule
  above `STROKE_RULE`. Fixed by stamping rule 4 on new rounds and keeping the
  capped table for older ones (proved byte-identical to main over 58M lookups).
  (2) QA — the "●●●●● 5 strokes" badge covered the "−" button, so the score
  couldn't be lowered. Fixed with a one-dot-and-count form. (3) QA again — the
  width fix grew ordinary 1–2 stroke pick-up rows; scoped to 3+ rows. (4) Auditor —
  a test leaked side bets into later tests. (5) Code review — single-letter names
  in touched lines.
- Follow-ups added: B-031..B-038, B-052 (needs decision: Vegas with a net ≤ 0).
- Lesson: any change to how strokes or money are computed must go behind a
  new `strokeRule` stamp from the start — say so in the builder's brief. And
  ask QA to compare ordinary rounds pixel-for-pixel against main on every UI
  round, not just the scenario being fixed.
