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

Their file changes (notes, baseline, new passing invariant tests, backlog
items) go into this week's PR as a separate commit. Then, if
`docs/backlog.md` has fewer than 5 `Ready` items, run **product-scout**.

## 2. Pick
**A bug that makes money wrong always goes first**, ahead of any score.
Otherwise take the highest-scored `Ready` item. Skip items marked `Needs decision`
(those wait for the owner) and items touching the same files as an open
agent PR. Mark it `In progress` in the backlog. If it is a course-data
item, use **course-curator** instead of builder in step 3.

## 3. Build
Run **builder** with the item's full text (Why / Done when / Touches).

## 4. Verify — in parallel where possible
- **money-auditor** if the change touches games, scoring, handicaps,
  strokes, settlement or payouts (anything in `src/js/app/1[0-3]-*`,
  `06-players`, `07-edit-round`, `17-handicap*`, `26/27-haymarket*`).
- **qa-tester** always.
- **speed-guardian** always (size, launch time, airplane-mode launch).
- **live-rounds-specialist** if the change touches `src/js/cloud/`,
  `firestore.rules`, live-round state, or the shape of a stored round.
- **design-reviewer** if `src/css/` or any markup changed — after QA, with
  QA's screenshot paths.

Any BLOCK / FAIL / must-fix CHANGES → send the findings back to **builder**
and verify again. **Maximum 3 rounds.** After that, revert the work, mark
the item `Blocked` with what was learned, log it, and stop.

## 5. Final review
Run **code-reviewer**. Fix and re-verify anything it raises (counts toward
the 3 rounds).

## 6. Ship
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
   Each test suite's summary line; QA, design, speed (size and launch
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
