# Backlog

Maintained by the agent team (see `.claude/skills/improve/SKILL.md`). The
owner can add, reorder or veto anything: edit this file, or mark an item
`Needs decision` with a question.

**Score** = impact × confidence ÷ effort (each 1–5). The Lead takes the
highest-scored `Ready` item each cycle.
An item marked **Owner's pick** goes before everything else; only the owner sets it.

Statuses: `Ready` · `In progress` · `Needs decision` · `Blocked` · `In review (PR #…)` · `Shipped (PR #…)`, only once merged

Seeded 2026-12-01 from the unshipped parts of `docs/design-ideas*.md`,
`docs/upgrade-redesign.md` and `docs/audit-2026-09.md`, checked against `src/`.

---

## Ready

### B-014 · App does not open offline after a single launch — score 25.0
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
  keeping the subpath-safe `SHELL_BASE` logic); `CACHE_NAME` bumped; the
  single-launch check in `test/offline-launch.mjs` is enforced (set
  `KNOWN_FAIL_SINGLE_LAUNCH = false`) and the rest of that file still passes.
- **Touches**: `sw.js` (repo root, not `src/`), `test/offline-launch.mjs`
- **Size**: XS · impact 5, confidence 5, effort 1
- **Status**: Ready · **Owner's pick** (2026-12-26: goes next, ahead of money bugs)

### B-009 · Bug: strokes stop at 2 a hole, so playing handicaps over 36 (18 over a nine) lose strokes — score 12.5
- **Found by**: invariant "strokes given total the course handicap" (`checkStrokes` in
  `test/invariants.test.js`, now limited to 0–36 / 0–18 until this ships), confirmed by a probe.
  Fails for every handicap above the cap, whatever the seed.
- **Reachable**: indexes go from +10 to 54 (`parseHdcp`). Strokes are counted from the low player, so
  a +5 against a 40 is 45 strokes, and a 54 against scratch on a 140 slope is 67.
- **Minimal round**: 2 players, hdcp `-5` (plus 5) and `40`. `handicapMode: "full"`,
  `gameOpts: { strokeRule: 3, matchFormat: "perhole", holeVal: 1 }`, `gameType: "match"`,
  `selectedTee: { rating: 72, slope: 113, par: 72 }`, 18 holes, all par 4, stroke index = hole number.
  Playing handicaps `[0, 45]`. Gross: P0 shoots 4 on every hole; P1 shoots 7 on holes 1–4 and 6 on holes 5–18.
- **Expected**: 45 strokes means 3 strokes on index 1–9 and 2 on index 10–18. P1's nets are
  4,4,4,4,3,3,3,3,3 then 4 nine times, so P1 wins 5 holes: `[-5, 5]`.
- **Actual**: `[4, -4]`. `strokesOnHoleFor(r, hc, h)` returns at most 2, so the strokes add up to
  36 for any hc ≥ 36 (and 18 on a nine for any hc ≥ 18). The 40 handicap loses holes 1–4. Picked-up
  holes (`pickUpGross`) are also scored off the capped table.
- **Suspected function**: `strokesOnHoleFor()` in `src/js/app/08-game-setup.js`
  (`hc >= 18 + a ? 2 : hc >= a ? 1 : 0`, and the `9 + k` branch for nines). It should be
  `floor(hc / 18) + (hc % 18 >= a ? 1 : 0)` (per nine: `/ 9`). The stroke summary
  (`strokesData`) and the scorecard dots only know "single" and "double" and need a "3+" case.
- **Done when**: the strokes on a card always total the playing handicap, for any value up to the
  largest one reachable; the stroke display handles 3+; the 36/18 limit in `checkStrokes` and
  `genHdcp` in `test/invariants.test.js` is removed and the hunt passes.
- **Size**: S · impact 5, confidence 5, effort 2
- **Status**: Ready

### B-013 · Bug: Vegas with a net 10+ scores it as two digits, so a 4 and a 10 beat a 5 and a 5 — score 10.0
- **Found by**: reading the code while extending the hunt to blow-up holes, then confirmed by a probe.
  The hunt's monotonicity check passes because the number still rises with the score, just far too slowly.
- **Minimal round**: 4 players, hdcp 0, `handicapMode: "none"`, 1 hole, par 5. `gameType: "vegas"`,
  `gameOpts: { vegasVal: 1, vegasFlip: false, vegasTeams: [[0,1],[2,3]] }`, gross `[4, 10, 5, 5]`.
- **Expected**: the usual rule writes a double-digit score in full, so team 1's number is 410 (some
  groups play 104) against 55. Team 1 loses by 355 points: `[-177.5, -177.5, 177.5, 177.5]`. Under
  any variant, team 1 loses.
- **Actual**: `[2.5, 2.5, -2.5, -2.5]`. `10 * min + max` = 40 + 10 = 50 beats 55. Making a 10 instead
  of a 9 costs team 1 one point (49 → 50). The birdie flip has the same problem (`10 * max + min`).
- **Suspected function**: `calcVegasMoney()` in `src/js/app/12-games.js` (the `10 * Math.min(t, a) +
  Math.max(t, a)` combine and the flip). Combine as digits instead: `low * 10^digits(high) + high`.
  Which variant to use (410 or 104) is a rules choice for the owner; the current result is wrong under
  both. `renderVegasDetail()` shows the same number.
- **Done when**: a team number with a 10+ is written in full; a regression test covers the round above.
- **Size**: S · impact 5, confidence 4, effort 2
- **Status**: Ready

### B-010 · Bug: Snake holder depends on roster order when two players 3-putt the same hole — score 8.0
- **Found by**: reading the code while writing the hunt's roster-order check, then confirmed by a probe.
  The hunt now gives each hole at most one 3-putt (`B-010` note in `genRound`) so the check can pass.
- **Minimal round**: 3 players A, B, C, hdcp 0, 1 hole, `gameType: "snake"`, `gameOpts: { potVal: 5 }`,
  gross `[5, 5, 5]`, and both A and B have a 3-putt on hole 1 (`bonusPoints[A][0] = {0: true}`, same for B).
- **Expected**: the same money for every roster order. Who holds the snake is the last of the two to
  3-putt, which the app does not record, so it has to ask or apply a stated tie rule.
- **Actual**: roster A,B,C gives `A +5, B -10, C +5`; roster B,A,C gives `B +5, A -10, C +5`. Whoever
  is listed later holds the snake, so $15 moves between A and B with seat order alone. The Snake side
  bet works the same way.
- **Suspected function**: `calcSnakeMoney()` in `src/js/app/12-games.js` (the inner player loop takes
  the highest index on the hole), and `renderSnakeDetail()`.
- **Done when**: when more than one player 3-putts the final snake hole, the app records the order
  (for example a tap timestamp on the 3-putt) or asks "who 3-putted last?", and the money no longer
  depends on roster order. Then the one-3-putt-per-hole limit in the hunt is removed.
- **Size**: S · impact 4, confidence 4, effort 2
- **Status**: Ready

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

### B-015 · Find and remove dead CSS — score 1.3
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

### B-017 · Stakes with fractions of a cent aren't exactly zero-sum — score 6.7
- **Why**: Found by the money auditor (2026-12-01). Stake inputs have
  `min="1"` but no `step`, so $1.125 or $1.333 can be typed; Wolf winners get
  cent-rounded shares while losers pay the exact stake (e.g. 2v2 at $1.333 pays
  +1.34/+1.33). `roundNetsToCents` hides it on the settle screen.
- **Done when**: stake inputs accept whole cents only (step 0.01, values
  rounded on load for old rounds), with a test.
- **Touches**: setup / game options inputs, `12-games.js` (money)
- **Size**: XS · impact 2, confidence 5, effort 1.5
- **Status**: Ready

### B-018 · Wolf Feed: raw svg text and a field concede described backwards — score 6.0
- **Why**: Found by QA (2026-12-01), also on main. Lone-wolf and concede rows
  in the Feed show `<svg …>` source as text; a "Field Concedes" hole reads
  "The pack concedes the hole" (labels swapped around
  `11-money-display.js:273`). Money is right; the story is wrong. Also
  "You takes low (par)".
- **Done when**: icons render, concede labels match who conceded, verb agrees
  with "You"; a flow test checks the Feed text for both concede directions.
- **Touches**: `11-money-display.js`
- **Size**: XS · impact 3, confidence 4, effort 2
- **Status**: Ready

### B-019 · Small Wolf display slips: "$1.5/pt" and concede counted as unscored — score 4.0
- **Why**: Found by QA (2026-12-01). The hammer label shows "$1.5/pt"
  (`10-scoring.js`); the Finish dialog says a conceded hole "hasn't been
  scored" though its money counts; the hole-strip dot is blank after a
  lone-wolf hole.
- **Done when**: money labels use the shared money formatter; conceded holes
  count as scored in the Finish check; flow test.
- **Touches**: `10-scoring.js`, `15-screens.js`
- **Size**: XS · impact 2, confidence 4, effort 2
- **Status**: Ready

### B-039 · Bug: a new round after a live round keeps the old live link, takes its stakes and handicaps, and wipes its scores — score 12.5
- **Found by**: bug hunter (2026-12-23), reading `startRound()`; reproduced with a fake Firestore that records `update()` calls and replays the snapshot echo (`scratchpad/live2.js`, `live.js` in that session). The hunt can't see it: it's cloud state, not money math.
- **Reachable**: any phone that hosted or joined a live round and then starts another round without relaunching (second round the same day, or an installed app kept in memory). Rules let any joiner write, so a joiner starting their own round can wipe the host's round mid-play.
- **Minimal round**: Round 1: Al 0 / Bo 18, 18 holes, Nassau `{front:20, back:20, overall:20}`, full handicaps, shared live (`ABC123`), finished. Round 2 from setup: Cy 0 / Di 0, Skins `{skinVal:1, carry:false}`; hole 1 Cy 4, Di 5.
- **Expected**: Round 2 is not live, nothing is written to `liveRounds/ABC123`, money `[1, -1]`.
- **Actual**: `state.liveId` is still `ABC123`; the first save sends score deletes to the old document (wiping Round 1's card on every phone watching); the still-open `onSnapshot` echo runs `applyLiveSetup()` and copies Round 1's `gameOpts`, players and course onto Round 2, which then pays `[0, 0]`. `repeatLastRound()` clears the ids but never calls `liveUnsubscribe()`; `loadRound()` doesn't clear `liveId`.
- **Suspected function**: `startRound()` (`09-start-round.js`), `repeatLastRound()` (`23-repeat-and-history.js`), `loadRound()`. One `leaveLiveRound()` (unsubscribe, null `liveId`/`liveCode`/`liveOwner`, `_liveBase = null`) called from start, repeat, resume-another, view-finished and finish.
- **Done when**: after a live round, starting, repeating or resuming any other round sends no write to the old document and takes no setup from it; a live/flow test covers host and joiner; live-rounds specialist approves.
- **Touches**: `09-start-round.js` (open PR #139 also touches it), `23-repeat-and-history.js`, `src/js/cloud/`
- **Size**: S · impact 5, confidence 5, effort 2
- **Status**: Ready

### B-040 · Bug: Haymarket tie for 1st pays the next player more than the winners — score 10.0
- **Found by**: bug hunter (2026-12-23), extending "a worse score never earns more" to Haymarket; reproduced (`scratchpad/hm.js`).
- **Minimal round**: 3 players, hdcp 0, 9 holes par 4, `gameType: "haymarket"`, `gameOpts: { buyIn: 10, greenieVal: 0, kennyVal: 0, strokeRule: 3 }`. A and B par every hole (18 pts vs quota 20), C bogeys every hole (9 pts).
- **Expected**: A and B pool the places they fill (1st and 2nd): `[5, 5, -10]`.
- **Actual**: `[-2.5, -2.5, 5]`: the leaders split 1st's half and last-place C takes all of 2nd's half. If B bogeys the 9th it flips to `[5, 5, -10]`: a worse hole earns B $7.50. With 4 players (A, B par; C bogey; D double) it's `[0, 0, 10, -10]`.
- **Suspected function**: `haymarketPlaces()` / `haymarketPayout()` in `src/js/app/26-haymarket.js`. Tied players should take every place they span; Greenies/Kennys still come out of the shared pot.
- **Note**: `test/calc.test.js` ~line 2107 asserts today's `[-2.5, -2.5, 5]`; the fix must change that expectation with the reason in the PR. The tie rule is a house rule the owner may want to confirm, but the current result is backwards money under any rule.
- **Done when**: no Haymarket player gains from a worse gross; a tie for 1st splits the whole pot (less awards to others) among the tied; the hunt's "worse score" check covers Haymarket.
- **Size**: S · impact 5, confidence 4, effort 2
- **Status**: Ready

### B-041 · Bug: a new round from setup keeps the last round's pick-ups — score 15.0
- **Found by**: bug hunter (2026-12-23), comparing what `startRound()` and `repeatLastRound()` reset; reproduced (`scratchpad/pu.js`).
- **Minimal round**: Round 1: player 2 picks up on hole 1 (`pickedUp: {"0:1": 1}`), finish. New round from setup, Haymarket `{ buyIn: 10, strokeRule: 3 }`, par 4; confirm player 2's blank on hole 1 with "Record Par".
- **Expected**: `pickedUp` is `{}`; hole 1 shows "+2 pts".
- **Actual**: `pickedUp` still `{"0:1": 1}` and is saved; the row draws as a picked-up double bogey; `haymarketPointsOn` shows 0 pts while money counts 2. Money is right today only because `netRow()` ignores the flag — B-027's suggested fixes would turn this into wrong money.
- **Suspected function**: `startRound()` in `09-start-round.js` doesn't reset `state.pickedUp`. Ship before or with B-027.
- **Done when**: every new round starts with no pick-ups; a calc test covers it.
- **Size**: XS · impact 3, confidence 5, effort 1
- **Status**: Ready

### B-042 · Match press picker says "from Hole 4" on a back-nine round — score 5.0
- **Found by**: bug hunter (2026-12-23). Display only.
- **Minimal round**: `holeCount: 9, holeStart: 9`, `gameType: "match"`, `matchFormat: "perhole"`; on hole 13 tap "Press from Hole 13".
- **Expected**: "Who is pressing? — from Hole 13". **Actual**: "— from Hole 4" (`e + 1` instead of `hLbl(e)` in `addMatchPress()`, `12-games.js`). Stored `start` is correct.
- **Done when**: the picker uses `hLbl()`; a flow or calc check on a back-nine round.
- **Size**: XS · impact 1, confidence 5, effort 1
- **Status**: Ready

### B-043 · Perf: evaluate JS the first screen doesn't need after it — score 1.2
- **Why**: speed guardian (2026-12-23): ~68% of the 589 KB inline JS is unused on Home, and a warm offline launch is mostly parse/compile. Defer scoring/results/games screens and the 54 KB course DB until after the first screen, with no network request (stay in `index.html` or precached).
- **Done when**: no new launch-path request; airplane-mode launch and offline round start still pass; cold interactive at 4× CPU ≥10% faster in an alternating test vs main; money tests unchanged.
- **Size**: L · impact 2, confidence 3, effort 5
- **Status**: Ready (below B-014 and B-036)

### B-044 · Nassau detail: escape the team joiner and bet label; reuse `nassauHoleWinner()` in settlement — score 5.0
- **Why**: builder (B-012 review). `renderNassauDetail()` joins escaped names with a raw `" & "` and inserts `e.label` unescaped (internal today, low risk); the individual settlement loop duplicates the outright-winner logic `nassauHoleWinner()` now provides.
- **Done when**: both are escaped/reused with no change to money or visible text; tests pass.
- **Touches**: `12-games.js`
- **Size**: XS · impact 1, confidence 5, effort 1
- **Status**: Ready

### B-045 · Skins money tab shows a carry pot that doesn't exist — score 7.5
- **Found by**: QA (2026-12-23, during B-012). Display only; `calcSkinsMoney` is right.
- **Steps**: 3 players, 9-hole Skins $5 with carry. Alice wins 1, Bob wins 2, hole 3 halved, Cara wins 4; confirm each, open Money.
- **Expected**: no Carry Pot line. **Actual**: "Carry Pot — 2 skins on next hole ($30)"; a false carry shows after any outright win.
- **Suspected function**: `renderSkinsDetail()` in `12-games.js` loops `e <= state.currentHole` and counts the next (unscored) hole as a carry. Stop at the last scored hole, or skip unscored holes instead of counting them.
- **Done when**: the carry line matches what `calcSkinsMoney` carries; a flow test covers the steps above.
- **Size**: XS · impact 3, confidence 5, effort 2
- **Status**: Ready

### B-046 · Hole-by-hole money table cuts names to 4 letters even with room — score 2.0
- **Found by**: QA (2026-12-23). "ALIC" for Alice with 2 players at 390 px.
- **Done when**: names show in full when they fit, truncating with an ellipsis only when needed; design audit passes.
- **Size**: XS · impact 1, confidence 4, effort 2
- **Status**: Ready

---

## Needs decision

### B-053 · Nassau options: head-to-head for 3+, overall presses, presses on presses
- **Question for the owner**: found by the money auditor during B-012 (all pre-existing behaviour). (1) With 3+ individual players a Nassau is one bet won by whoever wins most holes outright; many groups play every pair head-to-head instead — add that format? (2) Auto-presses only open on the front and back nines; the overall never presses and a press never presses itself — add either as options? (3) A round of 9 holes or fewer settles one "Match" bet at the front stake and silently ignores back/overall — show that in setup?

### B-051 · Wolf whole-dollar rounding can leave a winner with $0
- **Question for the owner**: on whole-dollar stakes with uneven teams the
  losers' pot is split in whole dollars, odd dollars to the first seats
  (by design: "golfers settle in dollars"). A $0.50 game with a hammer becomes
  a $1 stake, so 2v3 with the pair losing pays the three winners +$1/+$1/$0.
  Keep whole-dollar splits, or split in cents always (+$0.67/+$0.67/+$0.66)?
  Found by the money auditor during B-011.

### B-050 · New game formats
- **Question for the owner**: which (if any) to add next — e.g. Rabbit,
  Nines/5-3-1, Hollywood/Round Robin, Scotch/Umbrella? The scout can
  research rule variants for whichever you pick.

---

## Blocked

_(none yet)_

## Shipped

### B-011 · Bug: Wolf 2v2 on a half-dollar stake pays partners $2 and $1 instead of $1.50 each — score 25.0
- **Found by**: `test/invariants.test.js` roster-order check, `SEED=2829626026 ROUNDS=20000` (7 rounds failed; one was 4 players, `wolfVal: 1.5`, 9 holes).
- **Minimal round**: 4 players P0–P3, all hdcp 0, `handicapMode: "none"`, 1 hole, par 4.
  `gameType: "wolf"`, `gameOpts: { wolfVal: 1.5 }`,
  `wolfHoles: { 0: { wolf: 0, partners: [1], hammers: 0 } }`, gross `[4, 5, 5, 5]`.
- **Expected**: `[1.5, 1.5, -1.5, -1.5]`. Equal teams, so each winner gets exactly what each loser pays.
- **Actual**: `[2, 1, -1.5, -1.5]`. The field winning instead gives `[-1.5, -1.5, 2, 1]`. At `$2.50`
  it is `[3, 2, -2.5, -2.5]`. The total is still $0, but the partners split it unevenly, and which
  partner gets the extra dollar depends on roster order (swap the seats and the money moves).
- **Suspected function**: `calcWolfMoney()` in `src/js/app/12-games.js`, in the losers'-pot split
  (`un = Number.isInteger(P) ? 1 : 0.01` … `per = Math.floor(tot / W.length)`), both on the scored
  path and the conceded path. When the pot is whole dollars it splits in whole dollars, even though
  `P / W.length` is an exact cent amount. The whole-dollar rounding should apply only when an exact
  share would not be a whole cent (the uneven 2v3 case it was written for).
- **Done when**: equal teams on any stake pay every winner exactly the per-loser stake; the existing
  2v3 whole-dollar tests still pass; the `B-011` narrowing in `wolfOrderSensitive()` in
  `test/invariants.test.js` is removed and the hunt passes.
- **Size**: XS · impact 5, confidence 5, effort 1
- **Status**: Shipped (PR #135)

### B-012 · Bug: Nassau auto-press fires on a 2-stroke deficit, not on being 2 holes down — score 10.0
- **Found by**: reading the code while writing the hunt's press generator, then confirmed by a probe.
  The hunt cannot catch it: the result is zero-sum and the same in every order.
- **Minimal round**: 2 players, hdcp 0, `handicapMode: "none"`, 9 holes, all par 4.
  `gameType: "nassau"`, `gameOpts: { front: 5, back: 5, overall: 5, press: true, pressVal: 5, strokeRule: 3 }`.
  Gross A `[3,4,4,4,5,4,4,4,4]`, B `[5,4,4,4,4,4,4,4,4]`. A wins hole 1 by two strokes and B wins hole 5.
- **Expected**: B is never more than 1 hole down, so no press opens. The match is halved: `[0, 0]`.
- **Actual**: `[-5, 5]`. A press ("F Press H2", holes 2–9) opens after hole 1, because the trigger adds
  up *strokes* behind the best score (`n[e] += l[e] - r`). B wins the press with the hole-5 win.
  The reverse case also happens: winning a hole by 1 and losing another by 3 leaves the match all
  square but "2 down" by this count. calc.test "Bug 4" already moved settlement to holes won; the
  press trigger was never changed to match.
- **Suspected function**: `calcNassauMoney()` in `src/js/app/12-games.js`, the `e.press` block. It
  should count holes won/lost (team best ball in team mode) and fire when a player or side goes 2
  holes down. `renderNassauDetail()` shows "N UP" from the same stroke sum and needs the same change.
- **Done when**: presses open only when a side goes 2 holes down; a regression test covers the round
  above; the existing "one press per 2-down event" tests still pass.
- **Size**: S · impact 5, confidence 4, effort 2
- **Status**: Shipped (PR #140)

### B-016 · Flow test broken by the new course data — score 25.0
- **Why**: Found by QA (2026-12-01). `test/flows.mjs:2237` ("Strokes come from
  each player's course handicap on the group's tees") clicks a "Blue" tee at
  Arrowhead, but #133 renamed Arrowhead's tees (Black Bear / Arrowhead /
  Silver Fox / Columbine). `npm run test:flows` crashes there on main, so the
  last 3 flow sections never run.
- **Done when**: the test picks a tee that exists (ideally looked up from
  `data/courses.json`, not hard-coded) and checks the same handicap rule;
  the whole flow suite runs to the end.
- **Touches**: `test/flows.mjs` only
- **Size**: XS · impact 5, confidence 5, effort 1
- **Status**: Shipped (PR #137)
