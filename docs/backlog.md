# Backlog

Maintained by the agent team (see `.claude/skills/improve/SKILL.md`). The
owner can add, reorder or veto anything: edit this file, or mark an item
`Needs decision` with a question.

**Score** = impact × confidence ÷ effort (each 1–5). The Lead takes the
highest-scored `Ready` item each cycle.

Statuses: `Ready` · `In progress` · `Needs decision` · `Blocked` · `Shipped (PR #…)`

Seeded 2026-12-01 from the unshipped parts of `docs/design-ideas*.md`,
`docs/upgrade-redesign.md` and `docs/audit-2026-09.md`, checked against `src/`.

---

## Ready

### B-001 · Mark payments as paid — score 8.0
- **Why**: The app is called "Settle up" but has no paid state. "Nothing
  outstanding" is derived from `finished:true`, so a round nobody paid says
  it is settled (design-ideas-2 §A, upgrade-redesign §1). Confirmed: no
  `settledPayments` anywhere in `src/`.
- **Done when**: each settlement row has a tappable paid check stored on the
  round (`settledPayments: {"from-to": ts}`); the section head shows "2 of 3
  paid"; re-opening a finished round remembers it; old rounds without the
  field load fine; the empty state only says "settled" when every payment is
  marked; works in a live round (field syncs, rules permit it).
- **Touches**: `11-money-display.js`, `13-scorecard-and-results.js`,
  `15-screens.js`, `14-round-storage.js`, maybe `firestore.rules`. Money
  display (not math) + live rounds.
- **Size**: M · impact 5, confidence 4, effort 2.5
- **Status**: Ready

### B-002 · Outstanding-across-rounds band on Home — score 6.0
- **Why**: "Who still owes me?" is the number people want and can't get. The
  season table sums `r.money` whether or not anyone paid.
- **Done when**: Home shows total outstanding for "me" across finished
  rounds (owed to me / I owe), tapping it lists the unpaid payments by
  round; hidden when nothing is outstanding. Depends on B-001.
- **Touches**: `15-screens.js`, `11-money-display.js`
- **Size**: S · impact 4, confidence 3, effort 2
- **Status**: Ready (after B-001)

### B-003 · Money readable without colour — score 7.5
- **Why**: Money deltas rely on green/red; a colour-blind player can misread
  who's up (upgrade-redesign §7).
- **Done when**: every money delta (ribbon, money tab, settle, results,
  history) shows an explicit sign or ▲/▼ glyph; screen-reader text says
  "up"/"down"; design audit passes.
- **Touches**: `11-money-display.js`, CSS
- **Size**: XS · impact 3, confidence 5, effort 2
- **Status**: Ready

### B-004 · Test coverage: Bingo Bango Bongo, Trash/Dots and Stableford — score 6.7
- **Why**: These games have a handful of test references each, versus
  hundreds for Wolf/Banker. Wrong money here would go unnoticed.
- **Done when**: `test/calc.test.js` covers each game's points per hole,
  ties, 9 vs 18 holes, handicap strokes (Stableford net), and settlement
  summing to $0. Any bug found becomes its own backlog item (or is fixed in
  this PR if tiny, with the auditor's sign-off).
- **Touches**: `test/calc.test.js` (tests only unless a bug is found)
- **Size**: S · impact 4, confidence 5, effort 3
- **Status**: Ready

### B-005 · Keyboard activation keyed off roles — score 5.0
- **Why**: The Enter/Space delegate matches `[role="button"][tabindex="0"]`
  only; `role="switch"` and future roles silently lose keyboard support
  (upgrade-redesign §7).
- **Done when**: delegate handles button, switch, radio, tab, menuitem,
  checkbox; a flow test toggles a switch with the keyboard.
- **Touches**: `22-a11y.js` or the delegate in `01-icons-and-actions.js`
- **Size**: XS · impact 2, confidence 5, effort 2
- **Status**: Ready

### B-006 · Payment handle asked at the point of payment — score 4.0
- **Why**: Venmo/Cash App handles are collected from the wrong person at the
  wrong time (design-ideas-2 §A2). When the payee has no handle, the pay
  button is a dead end.
- **Done when**: a settlement row whose payee lacks a handle offers "Add
  their Venmo/Cash App" inline, saved to that player's profile for next time.
- **Touches**: `11-money-display.js`, `06-players.js`
- **Size**: S · impact 3, confidence 4, effort 3
- **Status**: Ready

### B-007 · Move round history to IndexedDB — score 2.7
- **Why**: History is one localStorage blob, parsed synchronously on launch
  and capped by the 5 MB quota (~200 rounds ≈ 400 KB today). Confirmed: no
  IndexedDB use in `src/`.
- **Done when**: one record per round in IndexedDB behind the same
  `readRounds()` interface; one-time migration from localStorage that is
  safe to interrupt; current-round buffer stays in localStorage; export,
  import, stats and live rounds unchanged; flow test covers migration.
- **Touches**: `14-round-storage.js` and its callers. High data-safety risk.
- **Size**: M · impact 4, confidence 2, effort 3
- **Status**: Ready

### B-008 · "What's new" screen in the app — score 3.3
- **Why**: Players don't know what improved. The release-notes writer
  produces `docs/whats-new.md` each week, but nothing in the app shows it.
- **Done when**: after an update, a dismissible "What's new" card on Home
  shows the latest notes (built into `index.html` at build time, no
  network); also reachable from Settings → Help; shown once per version.
- **Touches**: `scripts/build.js`, `15-screens.js`, `19-settings-and-legal.js`, `24-update-check.js`
- **Size**: S · impact 2.5, confidence 4, effort 3
- **Status**: Ready

### B-009 · App does not open offline after a single launch — score 25.0
- **Why**: Found by the speed guardian (2026-12-01, `docs/perf-baseline.md`).
  `sw.js` `install` precaches only the static assets, not the shell, and the
  first launch is not under the worker's control, so `index.html` is first
  cached on the *second* launch. A player who installs the app at home, opens
  it once, and drives to a course with no signal gets `net::ERR_FAILED`
  instead of the app. Reproduced with the HTTP server stopped: 1 launch then
  offline fails (with or without the HTTP cache); 2 launches then offline
  opens and a round starts. `context.setOffline(true)` alone does NOT catch
  this: in Playwright it does not apply to the worker's own fetches, so the
  worker quietly fetches the shell from the server and the test passes.
- **Done when**: `install` also caches the shell (both `./` and
  `./index.html`, or one normalised key the fetch handler matches for both,
  keeping the subpath-safe `SHELL_BASE` logic); `CACHE_NAME` bumped; a flow
  test launches once, stops the server (not just `setOffline`), relaunches
  in a new tab and starts a round; the update toast test still passes.
- **Touches**: `sw.js` (repo root, not `src/`), `test/flows.mjs`
- **Size**: XS · impact 5, confidence 5, effort 1
- **Status**: Ready

### B-010 · Find and remove dead CSS — score 1.3
- **Why**: CSS is 256 KB of the 880 KB shell; `src/css/03-app.css` alone is
  162 KB. Launch coverage shows 90% of CSS bytes unused on Home, and 73% still
  untouched after visiting every screen and starting six game types (coverage
  misses modals, states and media queries, so the true dead share is lower).
  Launch is already ~0.6 s interactive at 4× CPU, so this is size and
  maintainability more than speed.
- **Done when**: selectors with no matching class/id anywhere in `src/` (JS
  string-built class names included) are listed, reviewed and removed;
  `index.html` shrinks with no visual change (flow tests and design audit
  pass); before/after bytes recorded in `docs/perf-baseline.md`.
- **Touches**: `src/css/03-app.css` and friends
- **Size**: M · impact 2, confidence 2, effort 3
- **Status**: Ready

---

## Needs decision

### B-050 · New game formats
- **Question for the owner**: which (if any) to add next — e.g. Rabbit,
  Nines/5-3-1, Hollywood/Round Robin, Scotch/Umbrella? The scout can
  research rule variants for whichever you pick.

---

## Blocked

_(none yet)_

## Shipped

_(none yet)_
