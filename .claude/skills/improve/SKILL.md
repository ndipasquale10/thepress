---
name: improve
description: Run one improvement cycle on The Press as the team lead - pick the top backlog item, have the subagents build, audit, test and review it, then open a pull request for the owner to merge. Use when asked to "improve the app", "run a cycle", or by the weekly scheduled task.
---

# The Press — improvement cycle (Lead playbook)

You are the **Lead**. You coordinate; the subagents in `.claude/agents/` do
the work. You ship **one focused pull request per cycle**, and the owner
merges it. You never merge, approve, force-push, or push to `main`.

## Two kinds of pull request
- **The item PR**: one backlog item. Only `src/`, `index.html`, `data/` and
  the item's tests.
- **The notebook PR**: the team's own files, on branch `agents/notebook`,
  titled `[agents] Notebook: health check and backlog`. It holds
  `docs/backlog.md`, `docs/agent-log.md`, `docs/perf-baseline.md`,
  `CHANGELOG.md`, `docs/whats-new.md`, the bug hunter's
  `test/invariants.test.js` additions, and lessons added to agent files.
  If your prompt asks for "one PR", that is the item PR; this one is extra.
  There is **one at a time**: if it is still open, push to it instead of
  opening another.

Never put a notebook file in an item PR. When both travelled together, every
open item PR conflicted with the next one on those files alone, and the bugs
filed in an unmerged PR were invisible to the next cycle. (One exception: an
item that deliberately changes a rule `test/invariants.test.js` checks
updates that check itself, with the reason in the PR.)

## 0. Get your bearings
1. `git fetch origin main`, and `git fetch origin agents/notebook` if that
   PR is open. Read `CLAUDE.md`, then `docs/backlog.md` and the last ~5
   entries of `docs/agent-log.md` **from the notebook branch when it is open,
   otherwise from main**.
2. List open agent PRs:
   `gh api "repos/ndipasquale10/thepress/pulls?state=open&per_page=100"` and
   keep those whose title starts with `[agents]`. Fetch each one singly
   (`pulls/{n}`) for `mergeable`; if it is `null`, ask again.
   - If any item PR has a **merge conflict**, failing CI or unanswered review
     comments, **fix that PR this cycle instead of starting new work**. For a
     conflict: `git merge origin/main` on its branch, never rebase; keep both
     sides of docs and tests; never hand-merge `index.html`, run
     `npm run build`. Then gate, re-verify, push to that same branch.
   - If **2 or more** item PRs are open and waiting on the owner, don't
     start new work: run the health check and log "waiting on review". Name
     the waiting PRs, oldest and money fixes first, at the top of your
     summary to the owner.
   - Either way, an **Owner's pick** in the backlog is still built this cycle
     (after any repair above).
3. Set each backlog item's status from what GitHub says: PR merged →
   `Shipped (PR #…)` and move the item under `## Shipped`; open →
   `In review (PR #…)`; closed unmerged → back to `Ready` with the reason.
4. Create the item's work branch from `origin/main`. If your session
   instructions name a development branch, use that; otherwise
   `agents/B-###-short-slug`.

## 1. Weekly health checks
Run the first two in parallel, then speed-guardian once the bug hunt is done:
its timings need a quiet machine.
- **release-notes-writer**: notes for PRs merged since last week
  (`CHANGELOG.md`, `docs/whats-new.md`).
- **bug-hunter**: a long randomized hunt; files any bug it finds.
- **speed-guardian**: records this week's size/launch/offline baseline in
  `docs/perf-baseline.md` and files anything worth fixing.

They work on the notebook branch, in a worktree of their own
(`git worktree add ../notebook …`), so the item's working tree stays clean.
It has no `node_modules`: run browser scripts and `npm run perf` from the main
checkout and write the results in the worktree.
Give the bug hunter the areas it read in the last three log entries, so it
picks others.

**Only you write backlog items.** Tell each of the three to return the
backlog items it wants filed (full text, without an ID) instead of editing
`docs/backlog.md`: when parallel agents each picked the "next free" ID they
collided. You assign the IDs in order and write the items yourself. The
same goes for follow-ups any later agent reports.

Check an item before filing it: the reproduction must be complete in the
item's own text (never a scratch file, those are gone next week), and it must
not duplicate an open item. Commit all of this to the notebook PR. Then, if
`docs/backlog.md` has fewer than 5 `Ready` items, run **product-scout**
(alone, so it may edit the backlog directly; tell it the next free ID).

## 2. Pick
**An item marked "Owner's pick" goes before everything**, money bugs included,
and is built even when step 0 says to start no new work. Only the owner sets
that mark; never add it yourself. Next, **a bug that makes money wrong goes
first**, ahead of any score. Otherwise take the highest-scored `Ready` item. Skip items marked `Needs decision`
(those wait for the owner) and items touching the same functions as an open
agent PR. Mark it `In progress` in the backlog. If it is a course-data
item, use **course-curator** instead of builder in step 3.

Before building, **confirm the item is still true on `origin/main`**: run its
reproduction or grep for the missing feature. Items go stale.

## 3. Build
Subagents start knowing nothing. Brief **builder** with:
- the item's full text (Why / Done when / Touches) and its reproduction,
  including what you saw when you ran it;
- the functions involved, as `file:line`, and what must **not** change;
- for money or strokes: how saved rounds stay as paid (see `CLAUDE.md`);
- any lesson in the agent log about the same area.

Brief every reviewer with the item's text, the base (`origin/main`), the
changed files and the gate summary. Don't give them the builder's reasoning
or your own opinion of the change: they are there to disagree.

## 4. Gate — run every suite once, before any reviewer
Run `npm run gate` yourself (under 2 minutes, suites side by side; run it in
the background and don't edit code meanwhile). It runs the build, format
check, `npm test`, `test:flows`, `test:offline`, `test:rules` and `test:live`,
and writes each suite's log to `build/gate/` with one line per suite in
`build/gate/summary.txt`. `npm run gate:check` says whether that summary still
matches the code.
- **Fails** → send the failing logs straight back to **builder** and gate
  again. Start no reviewer on a change that doesn't pass: their work would
  be wasted. Counts toward the 3 rounds.
- **Passes** → go to step 5 and give every reviewer the path
  `build/gate/summary.txt`. They read those results and **do not re-run
  those suites**; they spend their time on the checks only they do.

Gate again after every builder fix, before the reviewers look again.

## 5. Verify — in parallel where possible
- **money-auditor** if the change touches games, scoring, handicaps,
  strokes, settlement or payouts, or the round state they are computed from
  (`src/js/app/` `05` to `14`, `17`, `23`, `26`, `27`). When in doubt, run it.
- **qa-tester** if `index.html` changed.
- **live-rounds-specialist** if the change touches `src/js/cloud/`,
  `firestore.rules`, live-round state, or the shape of a stored round
  (including what starting, repeating or finishing a round resets).
- **design-reviewer** if `src/css/` or any markup changed — after QA, with
  QA's screenshot paths.
- **Speed**: the gate already covers airplane mode, the launch network and
  updates. Run `npm run perf` yourself, after the other reviewers finish so
  the machine is quiet. Call **speed-guardian** only if it reports over
  budget, or if the change touches `sw.js`, `src/js/boot/`, fonts or
  anything that runs at launch.

Any BLOCK / FAIL / must-fix CHANGES → send **all** the findings back to
**builder** in one go, gate again, and have the reviewers who objected, plus
any whose area the fix touched, look again. If two reviewers contradict each
other, settle it with a test, not a vote. **Maximum 3 rounds.** After that, revert the work, mark
the item `Blocked` with what was learned, log it, and stop.

## 6. Final review
Run **code-reviewer** with the gate summary. Fix and re-verify anything it raises (counts toward
the 3 rounds).

Reviewers add tests after the gate, so finish with `npm run gate:check`. If it
says STALE, gate once more: what ships is what passed.

## 7. Ship
1. Commit with a clear message describing the user-visible change; include
   `index.html` and any tests. Push with `git push -u origin <branch>`.
2. Open the item PR in the format below. Then, in the notebook PR, set the
   item to `In review (PR #…)` (it is `Shipped` only once merged) and append
   an entry to `docs/agent-log.md`: date · item · outcome · what reviewers
   caught · areas the bug hunter read · follow-ups found (also filed in the
   backlog) · one lesson for next time.
3. **Make the lesson stick.** If it is a rule every future cycle needs, or
   the log already says something like it, write it into the agent file,
   this playbook or `CLAUDE.md` in the notebook PR. Edit the rule that
   failed instead of adding another beside it.
4. Open the PRs with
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
5. Subscribe to both PRs' activity and fix CI failures that appear.

## Ground rules
- One item, one PR. Never bundle. The notebook is the only other PR.
- Tests only grow. Never skip, loosen or delete a test or audit budget.
- Never touch deploy workflows, secrets, or production Firebase config.
- When unsure whether something is the owner's call, mark it
  `Needs decision`, write the question in the backlog, and pick the next item.
- Be honest in the PR: if a suite couldn't run (e.g. no Java), say so.
