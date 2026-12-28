---
name: improve
description: Run one improvement cycle on The Press as the team lead - pick the top backlog item, have the subagents build, audit, test and review it, then open a pull request for the owner to merge. Use when asked to "improve the app", "run a cycle", or by the weekly scheduled task.
---

# The Press — improvement cycle (Lead playbook)

You are the **Lead**. You coordinate; the subagents in `.claude/agents/` do
the work. You ship **one focused item per cycle**, plus a few small fixes when
there is room, and the owner merges. You never merge, approve, force-push, or push to `main`.

## Three kinds of pull request
- **The item PR**: one backlog item. Only `src/`, `index.html`, `data/` and
  the item's tests.
- **The small-fix PR**: up to three extra-small items that can't change money,
  titled `[agents] Small fixes: <the fixes, in a few words>`. Built after the
  item PR is open (step 8). There is **one at a time**: while it is open, don't
  start another.
- **The notebook PR**: the team's own files, on an `agents/notebook-…` branch,
  titled `[agents] Notebook: health check and backlog`. It holds
  `docs/backlog.md`, `docs/agent-log.md`, `docs/perf-baseline.md`,
  `CHANGELOG.md`, `docs/whats-new.md`, the bug hunter's
  `test/invariants.test.js` additions, and lessons added to agent files.
  If your prompt asks for "one PR", that is the item PR; the others are extra.
  There is **one at a time**: if it is still open, push to it instead of
  opening another.

Never put a notebook file in an item PR or a small-fix PR. When both travelled together, every
open item PR conflicted with the next one on those files alone, and the bugs
filed in an unmerged PR were invisible to the next cycle. (One exception: an
item that deliberately changes a rule `test/invariants.test.js` checks
updates that check itself, with the reason in the PR.)

## How the cycle runs
```
0 bearings ─┬─ health check, in the background ───────────────┬─ 7 ship the notebook PR
            └─ 2 pick → 3 build → 4 gate → 5 all reviewers ───┴─ 6 fix or finish → 7 ship the item PR → 8 small fixes
                                                                 then the speed baseline, on a quiet machine, last
```
The item never waits for the health check, and the health check never changes
this week's item: what the hunt finds goes in the queue. If your prompt lists
the health check first, this order is what it means.

**Keep your own context small.** You are the longest-lived agent, and every
step re-reads everything you have read so far; that was a third of a cycle's
cost. So:
- Start every subagent in the background, everything that can run together in
  **one message**, and end your turn: you are woken when one finishes. Never
  poll or sleep.
- Every brief ends with: "Write your full report to
  `build/reports/<agent>-<round>.md`. Reply with the verdict, the must-fix
  findings and the report's path, in under 200 words." Pass paths between
  agents, not text. Open a report only to settle something.
- Don't read the whole backlog or log, a full diff, or a passing suite's
  output. `npm run cycle` gives you what you need from them.

## 0. Get your bearings
1. Read `CLAUDE.md`, then run `npm run cycle`. It checks this session can
   push, makes or updates the notebook worktree (`../notebook`; a new notebook
   branch if no notebook PR is open), sets backlog statuses from what GitHub
   says, and prints the open agent PRs, the queue, the small-fix candidates
   and the last three log entries. If it says the session can't push, tell
   the owner and stop.
2. Act on the open PRs it lists (a repair can be to either kind; only item
   PRs count towards the 2):
   - One with a **merge conflict**, failing CI or unanswered review
     comments: **fix that PR this cycle instead of starting new work**. For a
     conflict: `git merge origin/main` on its branch, never rebase; keep both
     sides of docs and tests, then look for duplicate function names (the
     last one silently wins); never hand-merge `index.html`, run
     `npm run build`. Then gate, re-verify, push to that same branch.
   - **2 or more** waiting on the owner: don't start new work. Run the
     health check and log "waiting on review". Name the waiting PRs, oldest
     and money fixes first, at the top of your summary to the owner.
   - Either way, an **Owner's pick** is still built this cycle (after any
     repair above).

## 1. Start the health check, then move on
Start both now, in the background, and go straight to step 2:
- **release-notes-writer**: notes for PRs merged since last week
  (`CHANGELOG.md`, `docs/whats-new.md`).
- **bug-hunter**: tell it the areas read in the last three log entries, so it
  picks others.

They work in the notebook worktree and never touch this checkout. It has no
`node_modules`: browser scripts and `npm run perf` run from the main checkout.

**Only you file backlog items** (parallel agents picking the "next free" ID
collided). Agents write the items they want filed to
`build/reports/<agent>-items.md`, each headed `### B-NEW · <title> — score <n>`.
When one finishes, read that file and drop any item that duplicates an open
one or whose reproduction isn't complete in its own text. Then
`npm run cycle -- file <path>` gives the IDs and files them.

## 2. Pick
**An item marked "Owner's pick" goes before everything**, money bugs included,
and is built even when step 0 says to start no new work. Only the owner sets
that mark; never add it yourself. Next, **a bug that makes money wrong goes
first**, ahead of any score. Otherwise take the highest-scored `Ready` item. Skip items marked `Needs decision`
(those wait for the owner) and items touching the same functions as an open
agent PR. `npm run cycle -- item B-###` prints one in full; read only the one
or two you are choosing between. Mark it:
`npm run cycle -- status B-### "In progress"`. If it is a course-data
item, use **course-curator** instead of builder in step 3.

Before building, **confirm the item is still true on `origin/main`**: run its
reproduction or grep for the missing feature. Items go stale.

Create the work branch from `origin/main`. If your session instructions name a
development branch, use that; otherwise `agents/B-###-short-slug`.

If fewer than 5 items are `Ready`, run **product-scout** in the background too.
It returns an items file like the others.

## 3. Build
Subagents start knowing nothing. Brief **builder** with:
- the item's full text (Why / Done when / Touches) and its reproduction,
  including what you saw when you ran it;
- the functions involved, as `file:line`, and what must **not** change;
- for money or strokes: how saved rounds stay as paid (see `CLAUDE.md`);
- any lesson in the agent log about the same area.

The builder compares its work with main (`npm run compare`) before handing it
over. Its reply must account for every difference; if one isn't what the item
asked for, send it back now. That costs a minute here and a whole round later.

## 4. Gate: run every suite once, before any reviewer
Run `npm run gate` yourself (about a minute, suites side by side; run it in
the background and don't edit code meanwhile). It runs the build, format
check, `npm test`, `test:flows`, `test:offline`, `test:rules` and `test:live`,
and writes each suite's log to `build/gate/` with one line per suite in
`build/gate/summary.txt`.
- **Fails** → send the failing log's path straight back to **builder** and
  gate again. Start no reviewer on a change that doesn't pass: their work
  would be wasted. Counts toward the 3 rounds.
- **Passes** → commit on the work branch, so each round has a hash to compare
  with. If `index.html` changed, make the reviewers' pictures: `npm run compare -- --game <the game the item is
  about>`. Then step 5.

Gate and commit again after every builder fix, before the reviewers look again.

## 5. Verify: every reviewer at once
`npm run cycle -- reviewers` lists who the change needs, from its paths. Add
anyone whose area it reaches another way; when in doubt about money, include
**money-auditor**. Leave out only **design-reviewer**, and only when compare
shows no pixel difference and the item has no screen of its own that compare
doesn't visit.

Start them **all in one message**, code-reviewer included. Brief each with the
item's text, the commit hash, the base (`origin/main`), the changed files,
`build/gate/summary.txt` and `build/compare/report.txt`. They read those and
**do not re-run them**. Don't give them the builder's reasoning or your own
opinion of the change: they are there to disagree.

When they are done, run `npm run perf` yourself if `index.html` changed. It
needs a quiet machine, so let the bug hunt finish first. If it reports over
budget and **speed-guardian** isn't already on the change, call it.

## 6. Fix, or finish
**Wait for every verdict**, then send **all** the BLOCK / FAIL / must-fix
CHANGES findings to **builder** in one go. Gate, commit, and call back only the
reviewers who objected plus any whose area the fix touched. Tell them to
review `git diff <the hash they saw>` and their own findings, not the whole
change again. If the code changed after code-reviewer approved, it is always
one of them. If two reviewers contradict each other, settle it with a test, not
a vote. **Maximum 3 rounds.** After that, revert the work, mark the item
`Blocked` with what was learned, log it, and stop.

Reviewers add tests after the gate, so finish with `npm run gate:check`. If it
says STALE, gate once more: what ships is what passed.

## 7. Ship
1. Commit with a clear message describing the user-visible change; include
   `index.html` and any tests. Push with `git push -u origin <branch>`.
2. Open the item PR in the format below **as soon as it is ready**, whether
   or not the health check is done.
3. Finish the notebook, after step 8. When the bug hunt is back and nothing else is
   running, call **speed-guardian** for this week's baseline (if the app
   hasn't changed since the last entry, add that line yourself instead). Then
   `npm run cycle -- status B-### "In review (PR #…)"` (it is `Shipped` only
   once merged) and append an entry to `docs/agent-log.md`, under 25 lines:
   date · item · outcome · what reviewers caught · areas the bug hunter read ·
   follow-ups filed · one lesson for next time · **Cost**: minutes from start
   to item PR, minutes the small fixes added, rounds, and each subagent's minutes and tokens (they are in the
   notice you get when it finishes). If one agent took much longer than in the
   last entries, say why. Commit, push, open or update the notebook PR.
4. **Make the lesson stick.** If it is a rule every future cycle needs, or
   the log already says something like it, write it into the agent file,
   this playbook or `CLAUDE.md` in the notebook PR. Edit the rule that
   failed instead of adding another beside it.
5. Open the PRs with
   `gh api repos/ndipasquale10/thepress/pulls -f title="[agents] <title>" -f head=<branch> -f base=main -f body=...`.
   The owner reads this to decide whether to merge, so write it for a
   golfer, not an engineer. Use exactly these sections, in this order:

   ```
   ## Summary
   One or two plain sentences: what a player can now do, or what now works
   better, and why it matters on the course. (Backlog: B-###)

   ## What changes in the app
   - **Functionality:** each behaviour change as a bullet — before → after.
     Say "None" if there is none.
   - **UI:** each visible change as a bullet — which screen, what it looks
     like now, and what it replaced. Say "None" if there is none.
   - **Money math:** whether any settlement/scoring result can change, and
     the money auditor's verdict. Say "Unchanged" if it can't.

   ## Try it
   Numbered taps to see the change yourself (e.g. Home → Settle → tap the
   check next to a payment).

   ## Screenshots
   Say what the before/after pictures show. GitHub can't take uploads from
   here, so send the image files to the owner in the session (SendUserFile)
   and say so here.

   ## How it was checked
   The lines of `build/gate/summary.txt` from the last gate; QA, design, speed (size and launch
   before → after), live-rounds and code review verdicts; tests added.
   Say plainly if a suite couldn't run.

   ## Risks
   What could go wrong for existing users (saved rounds, live rounds) and
   how to roll back.
   ```

   The notebook PR body is shorter: bugs found (or "none in N rounds"), speed
   vs last week, notes written, new questions for the owner, and "No app
   changes. Safe to merge first."

   Keep it short: no file-by-file walkthrough unless asked. End the body
   with the Claude Code attribution line.
6. Subscribe to the item PR's activity and fix CI failures that appear. Check
   the notebook PR's CI once instead: each wake-up re-reads this whole
   conversation.

## 8. Small fixes
The queue grows faster than one item a week clears it, and much of it is tiny.
Once the item PR is open, go back for up to **three** of them. Skip this step
if a small-fix PR is still open, if 2 or more item PRs are waiting (this
week's included), or if this week's item ended up `Blocked`.

1. **Pick** from the `SMALL-FIX CANDIDATES` in `npm run cycle`, highest score
   first, whatever the queue says about bugs going first. An item qualifies
   only if **all** of these hold:
   - size XS, `Ready`, and still true on `origin/main`;
   - it can't change what anyone is paid, the strokes they get, live rounds,
     `firestore.rules`, or what a saved round stores or shows as paid. Anything
     that could, however small, is an item of its own;
   - it touches no function that the item PR or another small fix here touches.
   Fewer than three is fine. If none qualify, stop here.
2. **Build** on a new branch from `origin/main`, `agents/small-fixes-<date>`,
   never on top of the item branch. Mark each item `In progress`, then brief one
   **builder** with all of them. Each fix gets its own test, put beside related
   tests and not at the end of the file, where the item PR's tests are likely
   to be.
3. **Gate and review** as in steps 4 and 5, with the reviewers
   `npm run cycle -- reviewers` lists. If compare shows **any** money
   difference, the fix that caused it doesn't belong here: take it out.
4. **One round only.** If a reviewer objects to a fix, have the builder take
   that fix out, set the item back to `Ready` with what was learned, gate once
   more and get code-reviewer's approval of what is left. Never spend a second
   round on a small fix.
5. **Ship** it like the item PR (step 7), with one bullet per fix under "What
   changes in the app", its B-### and its own "Try it" line. Money math must
   read "Unchanged". Set each item to `In review (PR #…)` with the same number.

## Ground rules
- One item, one PR. Never bundle, except the small fixes in step 8.
- Tests only grow. Never skip, loosen or delete a test or audit budget.
- Never touch deploy workflows, secrets, or production Firebase config.
- When unsure whether something is the owner's call, mark it
  `Needs decision`, write the question in the backlog, and pick the next item.
- Be honest in the PR: if a suite couldn't run (e.g. no Java), say so.
