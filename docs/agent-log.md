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

## 2026-12-09 · B-020 Junk side bet buttons stored the wrong category
- Outcome: shipped PR #136. Health check alongside:
  release notes (week of Nov 30), speed baseline (size flat, airplane mode still
  fails after a single launch, B-014), new `test/offline-launch.mjs` guard (B-030
  to wire it into CI), bug hunt of 182k rounds with three new invariant groups
  (rule oracles, live round trip, undo) that filed 8 bugs, B-020..B-027.
- Picked B-020 over B-009 (last week's plan): it makes money wrong in a common
  setup (Junk on, Snake off: every Greenie paid $0), and the fix was one line.
- Reviewers caught: nothing that had to be fixed. The auditor pinned how rounds saved
  before the fix settle (no migration, because a stored key 0 can't be told apart from a
  real 3-putt) and the unchanged keys for the Dots/BBB/Snake main games. QA and design flagged
  the awarded chip's 40% opacity. B-026 has a different root cause (keys shared between the
  main game and side bets) and stays its own item.
- Follow-ups added: B-028 awarded chips look disabled, B-029 hover sticks on touch.
- Lesson: the reserved id ranges per health-check agent worked, with no collisions.
  test:flows still crashes at B-016 (and the pinned Playwright needs the
  /opt/pw-browsers path in cloud sessions), so B-016 should really go next,
  ahead of non-money items, so the UI suite can protect money fixes.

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
