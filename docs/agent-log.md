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

## 2026-12-23 · B-012 Nassau auto-press on 2 holes down
- Outcome: shipped PR #140, with the weekly health check as a separate commit.
  Picked ahead of B-014 because a money bug goes first. B-013 and B-010 each
  need a rules call, so this was the top money bug that could be built
  without the owner. It shares `12-games.js` with open PR #139, but in a
  different part of the file (Nassau ~324 vs strokesData ~1294).
- Health check: bug hunter ran ~300k rounds with no new failures and added
  7 invariants; reading the code turned up B-039 (live link carried into the
  next round), B-040 (Haymarket tie for 1st), B-041 (stale pick-ups) and
  B-042. Speed is flat vs Dec 1. Release notes cover #135.
- Reviewers caught: nothing must-fix. The builder had to move one old
  fixture that only pressed under the bug (inputs only, same asserts); the
  auditor and the code reviewer both confirmed this is not a loosening. The
  auditor's 35k-round reference calculator matched the new code with zero
  mismatches and added 8 edge-case tests.
- Follow-ups added: B-039..B-046, B-053 (needs decision: Nassau options).
- Lesson: with backlog IDs reserved by the Lead, parallel health checks
  caused no clashes this time. Check open PR branches' backlogs for used IDs
  (B-020..B-038, B-050..B-052 were only on branches). Also: when an existing
  test's fixture depended on the bug, change inputs not asserts and say so
  in the PR.

## 2026-12-26 · Agent team review (owner request)
- Outcome: agent files, playbook and gate changed; no app change.
- Found: #136 and #139 (both money fixes) conflict with main only in the
  notebook files and `test/invariants.test.js`, and the bugs filed on their
  branches (B-020..B-038) never reached main's backlog. "Shipped" was being
  written before the owner merged. #139's lesson about stamping money changes
  sat on its unmerged branch, and #140 then re-settled saved Nassau rounds.
- Changes: (1) notebook files get their own single rolling PR. (2) Conflicted
  PRs are repaired before new work; stop at 2 open item PRs. (3) Saved rounds
  settling as paid is a hard rule in `CLAUDE.md`, checked by builder, auditor
  and code reviewer. (4) Failing test first; the auditor works from the item
  before the diff. (5) The bug hunter spends half its effort reading.
  (6) The gate runs suites side by side and splits the flow test in three
  (209 s → 69 s), always includes offline, rules and live, and `gate:check`
  spots stale results. (7) `npm run perf` replaces a
  hand-written launch harness (covers B-035 on #139's branch).
- Lesson: a lesson left only in this log is not learned. Put it in the file of
  the agent that needs it.
- Owner's answers: weekly cycle stays on, Tuesday nights (the Dec 13 "paused"
  note is out of date). B-014 goes next. Old Nassau rounds re-settled by #140
  are left as they are: don't file or fix that.
