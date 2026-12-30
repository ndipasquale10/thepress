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

## 2026-12-16 · B-009 Strokes past two a hole
- Outcome: shipped PR #139. Weekly health check ran alongside: release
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
- #136 and #139 were brought up to date with main; their backlog items, log
  entries and baselines moved here, so neither PR touches a notebook file.
  Careful when keeping both sides of a test file: two PRs had each added a
  `checkUndo`, and JavaScript silently keeps only the last one. Look for
  duplicate function names after such a merge.

## 2026-12-26 · Orchestration review (owner request)
- Outcome: playbook, agent files and two scripts changed; no app change.
- Measured from the last two cycles: B-012 took 21 minutes to its PR (about $9),
  B-009 69 minutes (about $20). The Lead re-reading its own growing context was
  about a third of B-012's cost. The bug hunt was the longest agent (15 min) and code
  review ran alone at the end. B-009's extra rounds were layout side effects
  that QA found late, with comparison scripts it wrote by hand.
- Changes: (1) the item no longer waits for the health check, and the week's
  hunt feeds the queue instead of changing the pick. (2) All reviewers start
  together, and a second look covers only what changed. (3) `npm run compare`
  plays the same rounds on main and on the change; the builder runs it before
  handing over. (4) `npm run cycle` replaces reading the whole backlog and log
  (63 KB → 8 KB) and does IDs, statuses and reviewer choice. (5) Reports go to
  `build/reports/`; replies stay under 200 words. (6) QA checks the gate with
  `--app`, because an auditor adding a test made it look stale.
- Lesson: none of this has run in a real cycle yet. Record **Cost** in each
  entry from now on, and compare it with the two numbers above.

## 2026-12-26 · B-014 App opens offline after one launch (owner request)
- Outcome: shipped PR #144, outside the weekly cycle, no subagents.
- Found on the way: a worker update whose page download failed still activated
  and deleted the only offline copy. The install now fails instead, so the old
  worker and its cache stay.
- Follow-ups added: none.
- Lesson: to test an outage, make the server answer 503. Python's file server
  answers 200 with a folder listing when `index.html` is missing, which looks
  like a working page to the worker.

## 2026-12-27 · B-024 Wolf order edit erased played picks (owner request)
- Outcome: shipped PR #146, outside the weekly cycle, no subagents.
- Found on the way: a played hole looked its Wolf up in the new order, so it
  named the wrong player and a corrected pick there paid them. `getWolfForHole()`
  now answers with the Wolf the pick was made with; use `scheduledWolfForHole()`
  for whose turn it is.
- Follow-ups added: none.
- Lesson: when a fix keeps old data that used to be deleted, check every screen
  that reads it. The Edit Round hint already promised the right behaviour.

## 2026-12-28 · Small-fix PR and reviewer picker (owner request)
- Outcome: playbook and scripts changed; no app change.
- Found: 38 items Ready and one shipped a week, 15 of them extra small. The
  picker never called the money auditor for a changed course card or the
  Settle screen.
- Changes: (1) step 8: after the item PR, up to three extra-small fixes that
  can't change money go out in one small-fix PR, with one review round.
  (2) `npm run cycle` lists the candidates. (3) The picker compares course
  cards and reads the changed lines for money terms (PR #148).
- Lesson: step 8 hasn't run in a real cycle yet. Record the minutes it adds,
  and whether any fix had to be taken out.

## 2026-12-30 · B-033 Old rounds in History show different money
- Outcome: **blocked, nothing shipped**. Three review rounds used and the
  live-rounds specialist still had one narrow fault. The work and its tests are
  at `a7be027` on `agents/B-033-history-tee`; the branch tip reverts it. No
  small fixes either (step 8 is skipped when the item is Blocked).
- Reviewers caught: (1) all three: Settle re-stroked the viewed round once its
  results closed, $2 instead of $7. (2) Code review: the Haymarket quota preview
  used the viewed tee. Auditor and live specialist: a live update landing after
  a view was stroked off the old round's tee. (3) Live specialist: the round id
  added to fix that can be the viewed round's.
- Health check: 27,000 random rounds held; reading found B-054..B-057. Speed
  flat, size +6.7 KB, and the app now opens offline after one launch.
- Areas the bug hunter read: round lifecycle, setup, mid-round edits. Not read:
  live sync, share text, Banker/Vegas panels.
- Follow-ups filed: B-054..B-061. From reading only, not filed: after a view, an
  update for another live round replaces players and scores but not game, pars
  or hole count, so Settle can mix the two until a round is reopened.
- Lesson: "XS, one line" was wrong because the viewed round shares `state` with
  setup and live. Now a rule in `builder.md`: list every reader first. B-057
  tackles the cause; B-054 and B-055 are the next small, high-scored money bugs.
- **Cost**: about 45 minutes, no item PR, small fixes 0, 3 rounds. Minutes and
  final context: builder 14 / 211k, QA 13 / 190k, money 12 / 198k, code review
  12 / 162k, live 7 / 124k, bug hunter 5 / 163k, release notes 1 / 32k, speed
  6 / 45k.
- Owner's decisions: B-033 doesn't have to be fixed. Nassau rounds saved before
  #140 may show the corrected money when reopened; that exception is accepted.
