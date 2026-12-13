---
name: improve
description: Run one improvement cycle on The Press as the team lead - pick the top backlog item, have the subagents build, audit, test and review it, then open a pull request for the owner to merge. Use when asked to "improve the app", "run a cycle", or by the weekly scheduled task.
---

# The Press — improvement cycle (Lead playbook)

You are the **Lead**. You coordinate; the subagents in `.claude/agents/` do
the work. You ship **one focused pull request per cycle**, and the owner
merges it. You never merge, approve, force-push, or push to `main`.

## 0. Get your bearings
1. `git fetch origin main` and read `CLAUDE.md`, `docs/backlog.md`, and the
   last ~5 entries of `docs/agent-log.md`.
2. List open agent PRs:
   `gh api "repos/ndipasquale10/thepress/pulls?state=open&per_page=100"` and
   keep those whose title starts with `[agents]`.
   - If any has failing CI or unanswered review comments, **fix that PR
     this cycle instead of starting new work** (check out its branch, have
     the builder address it, re-run QA, push to that same branch).
   - If **3 or more** agent PRs are open and waiting on the owner, don't
     start new work: refill the backlog (step 1) and log "waiting on review".
3. Create your work branch from `origin/main`. If your session instructions
   name a development branch, use that; otherwise `agents/B-###-short-slug`.

## 1. Weekly health checks — run these three in parallel
- **release-notes-writer**: notes for PRs merged since last week
  (`CHANGELOG.md`, `docs/whats-new.md`).
- **bug-hunter**: a long randomized hunt; files any bug it finds.
- **speed-guardian**: records this week's size/launch/offline baseline in
  `docs/perf-baseline.md` and files anything worth fixing.

**Only you write backlog items.** Tell each of the three to return the
backlog items it wants filed (full text, without an ID) instead of editing
`docs/backlog.md`: when parallel agents each picked the "next free" ID they
collided. You assign the IDs in order and write the items yourself. The
same goes for follow-ups any later agent reports.

Their other file changes (notes, baseline, new passing invariant tests) and
the items you filed go into this week's PR as a separate commit. Then, if
`docs/backlog.md` has fewer than 5 `Ready` items, run **product-scout**
(alone, so it may edit the backlog directly; tell it the next free ID).

## 2. Pick
**A bug that makes money wrong always goes first**, ahead of any score.
Otherwise take the highest-scored `Ready` item. Skip items marked `Needs decision`
(those wait for the owner) and items touching the same files as an open
agent PR. Mark it `In progress` in the backlog. If it is a course-data
item, use **course-curator** instead of builder in step 3.

## 3. Build
Run **builder** with the item's full text (Why / Done when / Touches).

## 4. Gate — run every suite once, before any reviewer
Run `npm run gate` yourself (about 4 minutes). It runs build, format check,
`npm test` and `test:flows`, plus `test:rules` and `test:live` when the
change touches `src/js/cloud/` or `firestore.rules`, and writes each suite's
log to `build/gate/` with one line per suite in `build/gate/summary.txt`.
- **Fails** → send the failing logs straight back to **builder** and gate
  again. Start no reviewer on a change that doesn't pass: their work would
  be wasted. Counts toward the 3 rounds.
- **Passes** → go to step 5 and give every reviewer the path
  `build/gate/summary.txt`. They read those results and **do not re-run
  those suites**; they spend their time on the checks only they do.

Gate again after every builder fix, before the reviewers look again.

## 5. Verify — in parallel where possible
- **money-auditor** if the change touches games, scoring, handicaps,
  strokes, settlement or payouts (anything in `src/js/app/1[0-3]-*`,
  `06-players`, `07-edit-round`, `17-handicap*`, `26/27-haymarket*`).
- **qa-tester** always.
- **speed-guardian** always (size, launch time, airplane-mode launch).
- **live-rounds-specialist** if the change touches `src/js/cloud/`,
  `firestore.rules`, live-round state, or the shape of a stored round.
- **design-reviewer** if `src/css/` or any markup changed — after QA, with
  QA's screenshot paths.

Any BLOCK / FAIL / must-fix CHANGES → send the findings back to **builder**,
gate again, and verify again. **Maximum 3 rounds.** After that, revert the work, mark
the item `Blocked` with what was learned, log it, and stop.

## 6. Final review
Run **code-reviewer** with the gate summary. Fix and re-verify anything it raises (counts toward
the 3 rounds).

## 7. Ship
1. Set the item to `Shipped (PR #…)` in `docs/backlog.md` after the PR exists
   (amend in a follow-up commit on the same branch), and append an entry to
   `docs/agent-log.md`:
   date · item · outcome · what reviewers caught · follow-ups found (also
   add those to the backlog as new items) · one lesson for next time.
2. Commit with a clear message describing the user-visible change; include
   `index.html` and any tests. Push with `git push -u origin <branch>`.
3. Open the PR with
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
   Before/after of each changed screen, or a description if they couldn't
   be attached.

   ## How it was checked
   The lines of `build/gate/summary.txt` from the last gate; QA, design, speed (size and launch
   before → after), live-rounds and code review verdicts; tests added.
   Say plainly if a suite couldn't run.

   ## This week's health check
   One line each: bugs the bug hunter found (or "none in N rounds"),
   speed baseline vs last week, release notes written.

   ## Risks
   What could go wrong for existing users (saved rounds, live rounds) and
   how to roll back.
   ```

   Keep it short: no file-by-file walkthrough unless asked. End the body
   with the Claude Code attribution line.
4. Subscribe to the PR's activity and fix CI failures that appear.

## Ground rules
- One item, one PR. Never bundle.
- Tests only grow. Never skip, loosen or delete a test or audit budget.
- Never touch deploy workflows, secrets, or production Firebase config.
- When unsure whether something is the owner's call, mark it
  `Needs decision`, write the question in the backlog, and pick the next item.
- Be honest in the PR: if a suite couldn't run (e.g. no Java), say so.
