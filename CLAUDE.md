# The Press — rules for Claude and the agent team

An offline-first golf betting PWA. **The money math is the product**: a wrong
settlement is the worst bug this app can ship. Read `README.md` and
`docs/architecture.md` before changing anything structural.

## Hard rules

- **Edit `src/` and `data/`, never `index.html` by hand.** `index.html` is
  generated: run `npm run build` after every source change and commit both.
- Run `npm run format` on `src/` before committing (CI checks it).
- **Tests only grow.** Never delete, skip, loosen or comment out a test or an
  audit budget to get green. If a test is genuinely wrong, say why in the PR.
- **A saved round keeps settling exactly as it was paid.** Opening one
  re-computes it, so a change to strokes or money applies only to rounds
  carrying a new rule stamp (see `STROKE_RULE` in `src/js/app/08-game-setup.js`).
  Re-settling old rounds is the owner's call, never a side effect.
- A raw colour/size literal outside `:root` fails `test/ui-audit.py`. Add a
  token instead; raise a budget only with a written reason in the same commit.
- Nothing on the launch path may touch the network. Firebase is loaded lazily
  by `ensureFirebase()`; keep it that way.
- Never commit secrets, never deploy, never edit `.github/workflows/deploy-rules.yml`
  or production Firebase config. `firestore.rules` changes need rules tests.
- Many recovered functions have single-letter params; rename the ones you touch.

## Commands

| Command | When |
| --- | --- |
| `npm run build` | After any change in `src/` or `data/` |
| `npm test` | Always. Build check + money math + Wolf/Hammer + design audit. Seconds. |
| `npm ci && npm run test:flows` | Any UI or flow change. Real Chromium. |
| `npm run gate` | Every suite once, side by side (under 2 min), results in `build/gate/`. The Lead runs it before any reviewer. |
| `npm run gate:check` | Do those results still match the code? Before shipping. |
| `npm run compare` | Any change a player could see or be paid by. Same rounds on `origin/main` and here: every money or pixel difference. Under a minute; options in `test/compare.mjs`. |
| `npm run cycle` | The Lead's bookkeeping: PR states, the queue, filing items, who reviews. See `scripts/cycle.mjs`. |
| `npm run perf` | Size and launch time vs `origin/main`, with the noise. Run it alone. |
| `npm run test:offline` | Anything touching `sw.js`, launch or updates. In the gate. |
| `npm run test:rules` / `test:live` | Anything touching `firestore.rules` or `src/js/cloud/`. Needs Java. In the gate. |

In cloud sessions Chromium is preinstalled: do not run `playwright install`.
The browser tests launch through `test/browser.mjs`, which falls back to
`/opt/pw-browsers/chromium` when the pinned Playwright cannot find its own
build; use it (or that `executablePath`) in any new browser script.

## The agent team

Improvement work runs through the `/improve` skill
(`.claude/skills/improve/SKILL.md`), which coordinates the subagents in
`.claude/agents/`. The backlog is `docs/backlog.md`; the running memory is
`docs/agent-log.md`; weekly speed numbers are in `docs/perf-baseline.md`;
player-facing notes are in `CHANGELOG.md` and `docs/whats-new.md`. Agents
open pull requests; **a human merges**. Those team files travel in their own
"notebook" PR, never in the PR for a backlog item.
