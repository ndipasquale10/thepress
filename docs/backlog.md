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

### B-021 · Bug: In a live Wolf round with fixed pairs, joining phones settle without the pairings — score 12.5
- **Found by**: bug hunter, 2026-12-09, new live round-trip invariant (`checkLiveRoundTrip` in
  `test/invariants.test.js`, `SEED=2829626026`). It failed on 86 of 500 Wolf rounds, every one with
  `fixedPairs`. Fixed-pairs rounds are now skipped there with a `B-021` note.
- **Minimal round**: 4 players A–D, hdcp 0, 9 holes, par 4, `gameType: "wolf"`,
  `gameOpts: { wolfVal: 1, lone2x: false, fixedPairs: true, strokeRule: 3 }`,
  `pairings: [[0,2],[1,3]]`, `pairingsLocked: true`,
  `wolfHoles: { 0: { fixedPairs: true, wolfTeam: 0, allyTeams: [], hammers: 0 } }`, hole 1 gross `[4,5,5,5]`.
- **Expected**: the host and every joined phone or spectator show `[2, -2, 2, -2]`.
- **Actual**: the host shows `[2, -2, 2, -2]`. A phone that joins via `applyLiveDoc` shows
  `[0, 0, 0, 0]` when it has no pairings, or `[2, 2, -2, -2]` once the Wolf section fills in the
  default pairs `[[0,1],[2,3]]`. The snapshot handler never sends pairings either, so the phones
  never agree.
- **Suspected function**: `liveRoundPayload()` / `applyLiveDoc()` / `subscribeLiveUpdates()` in
  `src/js/cloud/02-live-rounds.js`. `pairings` and `pairingsLocked` are not in the payload or in
  `liveProgress()`. `pairings` is a nested array, which Firestore refuses (see B-022), so it has to
  be encoded (for example `{ "0": [0,2], "1": [1,3] }`) on the way out and decoded on the way in.
- **Done when**: a joined phone settles a fixed-pairs Wolf round exactly as the host does; the
  `B-021` skip in `checkLiveRoundTrip` is removed and the hunt passes.
- **Size**: S · impact 5, confidence 5, effort 2
- **Status**: Ready

### B-022 · Bug: Going live fails for every Vegas round and for team Nassau / team Banker (nested arrays) — score 8.0
- **Found by**: bug hunter, 2026-12-09, the live round-trip invariant's "no nested arrays in the
  payload" check. 500 of 500 Vegas rounds, 157 of 500 Nassau and 77 of 500 Banker failed on
  `SEED=2829626026`. Those three paths are allowed in `LIVE_NESTED_KNOWN` with a `B-022` note.
  Confirmed against the real SDK (firebase 10, scratch probe): `setDoc(doc, { gameOpts: { vegasTeams: [[0,1],[2,3]] } })`
  throws `Function setDoc() called with invalid data. Nested arrays are not supported`.
  `stakeAt()`'s comment in `12-games.js` already says Firestore refuses nested arrays.
- **Minimal round**: any Vegas round. Setup always writes `gameOpts.vegasTeams: [[0,1],[2,3]]`.
  The same goes for `gameOpts.nassauTeams` with `nassauTeamRoster: [[0,1],[2,3]]` and for
  `bankerTeams` with `bankerTeamRoster`.
- **Expected**: Share → a live code, and friends can join.
- **Actual**: `shareRoundLive()` retries `set(liveRoundPayload(...))` 5 times and shows "Could not
  start a live round. Try again." For a round that is already live, Edit Round's
  `syncEditedRoundLive()` update fails silently (`.catch(() => {})`), so a stake or handicap edit
  never reaches the other phones.
- **Suspected function**: `liveRoundPayload()` and `applyLiveDoc()` / `applyLiveSetup()` in
  `src/js/cloud/02-live-rounds.js`, and `syncEditedRoundLive()` in `src/js/app/07-edit-round.js`.
  Encode the team arrays as maps (or as `"0,1"` strings) on the way out and decode them on the way in.
- **Done when**: no live payload contains a nested array (the `LIVE_NESTED_KNOWN` allowance in
  `test/invariants.test.js` is removed), a joined Vegas round settles like the host's, and
  `test:live` covers a Vegas round.
- **Size**: S · impact 4, confidence 4, effort 2
- **Status**: Ready

### B-023 · Bug: Cloud backup stops for good once any saved round holds a nested array — score 8.0
- **Found by**: bug hunter, 2026-12-09, following B-022 into the account sync. Confirmed with the
  same SDK probe: `setDoc(doc, { rounds: { r1: { pairings: [[0,1],[2,3]] } } })` throws "Nested
  arrays are not supported". An empty `pairings: []` is accepted.
- **Minimal round**: a signed-in player with one saved Vegas round (`gameOpts.vegasTeams`), or a
  team Nassau / team Banker round, or a fixed-pairs Wolf round (`pairings: [[0,1],[2,3]]`, which
  `saveCurrentRound()` stores).
- **Expected**: every round is backed up to the account and shows up on the player's other devices.
- **Actual**: `syncRoundsToFirestore()` writes the whole `rounds` map in one `set(..., { merge: true })`.
  The SDK rejects the write, so no round is backed up from then on, including deletions. The
  async rejection gets past `safeFirebaseSync()`'s try/catch, so nobody is told.
- **Suspected function**: `syncRoundsToFirestore()` in `src/js/cloud/01-auth-and-sync.js` (and the
  merge on read in `syncFromFirestore()`). Encode nested arrays in the stored form for the cloud and
  decode them on read. Share the codec with B-022.
- **Done when**: a test runs every stored round shape through the cloud encoder and finds no nested
  arrays, and the round comes back from the decoder and settles to the same money.
- **Size**: S · impact 4, confidence 4, effort 2
- **Status**: Ready

### B-025 · Bug: Adding a dot to a legacy numeric bonus record drops points (3 dots + 1 = 2) — score 15.0
- **Found by**: bug hunter, 2026-12-09, reading `getBonusCount()` while writing the Dots/BBB oracle,
  then confirmed with `addBonus()` in the sandbox.
- **Minimal round**: 2 players, hdcp 0, `gameType: "dots"`, `gameOpts: { dotVal: 1, strokeRule: 3 }`,
  hole 1 gross `[4, 4]`, legacy record `bonusPoints: { 0: { 0: 3 } }` (a count, as older versions stored it).
  Then A gets one more dot on hole 1 (`addBonus(0, 0, 1)`).
- **Expected**: A has 4 dots: `[4, -4]`.
- **Actual**: before the tap `[3, -3]`, after it `[2, -2]`. `addBonus()` rewrites the count as
  `{ __legacy: 3, 1: true }` and `getBonusCount()` counts object keys, so the 3 becomes 1.
  `getBonusCountIn()` (Junk) ignores `__legacy` entirely.
- **Suspected function**: `getBonusCount()` in `src/js/app/10-scoring.js`: count `__legacy` as its
  value, not as one key. Or convert numeric records on load instead of on the first edit.
- **Confidence 3**: this only matters if saved rounds with numeric records still exist on players'
  phones. The `"number" == typeof a` branches suggest they did.
- **Done when**: editing a legacy record never changes the points it already had; regression test.
- **Size**: XS · impact 5, confidence 3, effort 1
- **Status**: Ready

### B-026 · Bug: Dots or BBB with the Snake side bet: a Greenie / Bingo hands that player the snake — score 12.5
- **Found by**: bug hunter, 2026-12-09, same code as B-020, confirmed by rendering the hole and
  tapping the button in the sandbox.
- **Minimal round**: 2 players A, B, hdcp 0, 9 holes, par 4. `gameType: "dots"`,
  `gameOpts: { dotVal: 1, strokeRule: 3 }`, `sideBets: { snake: { on: true, val: 5 } }` (setup
  allows it). On hole 1, tap **Greenie** for A. With `gameType: "bingo"`, tap **Bingo**: same result.
- **Expected**: A wins a dot and nobody 3-putted: `[1, -1]`.
- **Actual**: `[-4, 4]`. A main-game button stores keys 0..5 (Dots) / 0..2 (BBB), and the snake
  reads key 0 as a 3-putt, so A holds the snake and pays $5. The screen also has no 3-Putt button,
  because with a Dots/BBB/Snake main game `_side` is false and the side-bet buttons are never drawn.
  The same goes for a Snake main game with Junk on: Junk can never be recorded.
- **Suspected function**: `renderHole()` bonus section in `src/js/app/10-scoring.js` (the `_side` /
  `_idx` choice), together with the shared key space in `bonusPoints`. Give Dots and BBB categories
  their own keys (or offset them past the side-bet keys) and draw the active side bets' buttons next
  to the main game's. Existing Dots/BBB rounds store keys 0..5, so reading them needs a migration or
  a per-game key map.
- **Done when**: no main-game award changes a side bet; with Snake on, a 3-Putt button is offered
  in Dots/BBB; a test drives the buttons for every game × side-bet combination.
- **Size**: S · impact 5, confidence 5, effort 2
- **Status**: Ready

### B-027 · Bug: A picked-up hole stops netting double bogey once a handicap is edited — score 12.5
- **Found by**: bug hunter, 2026-12-09, extending the hunt's "picked-up hole nets double bogey"
  check to Edit Round, confirmed by driving `setPickUp()` and `saveEditRound()` in the sandbox.
- **Minimal round**: 2 players, A hdcp 10, B hdcp 0, 18 holes, par 4, stroke index = hole number.
  `gameType: "skins"`, `gameOpts: { skinVal: 1, carry: false, strokeRule: 3 }`. Hole 1: B gross 6,
  A picks up (`setPickUp(0, 0)` stores gross 7 = par + 2 + 1 stroke). Then Edit Round corrects B's
  handicap from 0 to 10 and saves.
- **Expected**: A's pick-up still nets double bogey (6), the hole is halved: `[0, 0]`.
- **Actual**: A's gross stays 7, A no longer gets a stroke (playing handicaps are off the low man,
  now both 0), net 7: `[-1, 1]`. Any edit that moves strokes does this: a handicap (anyone's, because
  of the low man), the handicap mode, or a live-round setup change through `applyLiveSetup()`.
- **Suspected function**: `pickUpGross()` / `setPickUp()` in `src/js/app/10-scoring.js` store a gross
  worked out from today's strokes. Re-derive the gross of every `pickedUp` cell after anything that
  changes playing handicaps (`saveEditRound()`, `applyLiveSetup()`), or have `netRow()` score a
  picked-up cell as par + 2 directly.
- **Done when**: a picked-up hole nets par + 2 after any handicap or mode change; the hunt's
  `checkPickUps` runs again after a random handicap edit and passes.
- **Size**: S · impact 5, confidence 5, effort 2
- **Status**: Ready

### B-028 · Awarded bonus chips look disabled (40% opacity) — score 6.0
- **Found by**: QA and design review during B-020 (2026-12-09).
- **Why**: `.bonus-btn.awarded { opacity: 0.4; cursor: default; }` (`src/css/03-app.css` ~1638)
  makes the "on" chip look greyed out and untappable, while tapping it removes the bonus. Text at
  40% opacity falls well under 4.5:1 contrast in all three skins (worst in sunlight/broadcast).
- **Done when**: an awarded chip reads as a filled "on" chip from existing tokens (e.g. `--green`
  background, `--on-solid` text, plus a check glyph so it doesn't rely on colour), `cursor: pointer`,
  optional `aria-label="Remove <category>"` when on; contrast ≥ 4.5:1 in every skin, checked by
  the UI audit or a flow test.
- **Touches**: `src/css/03-app.css`, maybe `10-scoring.js` markup
- **Size**: XS · impact 3, confidence 4, effort 2
- **Status**: Ready

### B-029 · Bonus chip hover colour sticks after a tap on phones — score 3.0
- **Found by**: design review during B-020 (2026-12-09), seen in a landscape broadcast screenshot.
- **Why**: `.bonus-btn:hover` is solid green; on touch screens the hover state can stay after a tap,
  so a chip that isn't awarded looks awarded. Also the "Handicaps set from your round history" toast
  is cut off at landscape width.
- **Done when**: `.bonus-btn:hover` is wrapped in `@media (hover: hover)`; the toast fits at 844×390.
- **Touches**: `src/css/03-app.css`
- **Size**: XS · impact 2, confidence 3, effort 2
- **Status**: Ready

### B-030 · Run the offline / launch-network / update guard in `npm` and CI — score 20.0
- **Why**: Found by the speed guardian (2026-12-09, `docs/perf-baseline.md`).
  Every flow test runs from `file://`, where the service worker never
  registers, so nothing automated checks the app's core promises: no
  other-origin request before the first screen (Firebase only via
  `ensureFirebase()`), opening with no signal, and the "New version ready"
  update prompt. A regression in `sw.js` or the launch path would only be
  caught by the weekly manual measurement. `test/offline-launch.mjs` now
  covers all three over HTTP (server stopped for airplane mode, not just
  `setOffline`); it passes today (13/0) with the one-launch offline case
  reported as a known failure for B-014.
- **Done when**: an `npm run test:offline` script runs
  `node test/offline-launch.mjs` and CI runs it alongside `test:flows`;
  when B-014 ships, `KNOWN_FAIL_SINGLE_LAUNCH` is set to `false` in the same
  PR so the one-launch case is enforced.
- **Touches**: `package.json`, the CI test workflow (not `deploy-rules.yml`)
- **Size**: XS · impact 4, confidence 5, effort 1
- **Note** (2026-12-26): `npm run test:offline` exists and runs in the gate; only the CI step is left.
- **Status**: Ready

### B-031 · Bug: Finishing a round early gives the unplayed holes to whoever gets strokes on them — score 10.0
- **Found by**: bug hunter, 2026-12-16, reading `finishRound()` during the weekly hunt, confirmed by calling `finishRound(true)` in the sandbox. The hunt can't see it: the result is zero-sum and the same in every order.
- **Minimal round**: 2 players, A hdcp 0, B hdcp 9, 18 holes, all par 4, stroke index `[1,3,5,7,9,11,13,15,17,2,4,6,8,10,12,14,16,18]`, `handicapMode: "full"`, `gameOpts: { strokeRule: 3, skinVal: 5, carry: false }`, `gameType: "skins"`. Front nine played and halved on net (A 4 everywhere; B 5 on holes 1–5, 4 on 6–9). Tap Finish → "Finish Anyway".
- **Expected**: `[0, 0]`. Nobody played holes 10–18, so nobody wins them.
- **Actual**: `[-20, 20]`. `finishRound()` writes gross par into every blank cell, which is a net birdie for B on his back-nine stroke holes. Stableford ($1/pt) `[-8, 8]`, Match per hole ($2) `[-8, 8]`, Nassau $5/$5/$5 `[-10, 10]`. Haymarket too (a made-up par scores 2 points).
- **Suspected function**: `finishRound()` in `src/js/app/13-scorecard-and-results.js`, the "fill par for every unplayed hole" loop. Fill net par (`par + strokes`) or leave unplayed holes unsettled. The dialog says "records par", which players read as "nobody wins those holes".
- **Done when**: finishing with unplayed holes moves no money on those holes in any game; a regression test covers the round above for Skins, Stableford, Match and Nassau.
- **Size**: S · impact 5, confidence 4, effort 2
- **Status**: Ready

### B-032 · Bug: Hand-typed duplicate or blank stroke indexes on an 18-hole card give the wrong number of strokes — score 10.0
- **Found by**: bug hunter, 2026-12-16, extending "strokes total the playing handicap" to hand-typed cards. A nine already handles this (`nineRanks()`); 18 holes does not.
- **Reachable**: the setup par grid's HCP inputs (`.hdcp-input` in `buildParGrid()`) write the value straight into `state.hdcps`; nothing checks duplicates, a cleared box stores 0, Start does not check. Course data is clean.
- **Minimal round**: 2 players, A hdcp 0, B hdcp 1, 18 holes, par 4, stroke index = hole number except hole 2 typed as `1`. `gameType: "match"`, `gameOpts: { strokeRule: 3, matchFormat: "perhole", holeVal: 1 }`, `handicapMode: "full"`. A 4 on every hole, B 5.
- **Expected**: `[17, -17]` (B gets 1 stroke). **Actual**: `[16, -16]` (B gets a stroke on both index-1 holes). With a blank index (0) even the scratch player gets a stroke there.
- **Suspected function**: `strokesOnHoleFor()` / `lapStrokes()` in `src/js/app/08-game-setup.js` use the raw `hdcps[hole]` on 18 holes. Rank the 18 holes 1..18 as `nineRanks()` does (ties in card order, blanks last), or reject duplicates and blanks before Start. Ranking would change saved rounds with bad indexes, so stamp it behind the stroke rule or validate at Start only.
- **Done when**: strokes on any new 18-hole card total the playing handicap whatever indexes were typed; saved rounds settle as paid; `checkNineStrokesTyped` gets an 18-hole twin and passes.
- **Size**: S · impact 5, confidence 4, effort 2
- **Status**: Ready

### B-034 · Bug: Money log books a part-scored hole's money on the first completed hole — score 5.0
- **Found by**: bug hunter, 2026-12-16, the "running total matches hole-by-hole" check on ragged cards (now skipped for ragged cards until this ships).
- **Minimal round**: 2 players, hdcp 0, 9 holes, par 4, `gameType: "stableford"`, `gameOpts: { strokeRule: 3, ptVal: 1 }`. Hole 1: A 4, B 4. Hole 2: A 3, B blank. Hole 3: A 4, B 4.
- **Expected**: hole 1 shows `[0, 0]`. **Actual**: the log (`computeHoleMoney()`) and money-flow chart show hole 1 as `[2, -2]`. Totals are right; the per-hole story is wrong.
- **Suspected function**: `computeRunningTotals()` in `src/js/app/11-money-display.js` only rolls back fully scored holes.
- **Done when**: on a ragged card each log row shows only that hole's money; the hole-by-hole check runs on ragged cards and passes.
- **Size**: S · impact 2, confidence 5, effort 2
- **Status**: Ready

### B-036 · Move the inline base64 fonts out of the shell into cached woff2 files — score 3.0
- **Why**: Found by the speed guardian (2026-12-16). 60,368 bytes of `index.html` (7%) are two base64 woff2 faces parsed as CSS on every launch. As precached files the shell drops ~60 KB.
- **Done when**: fonts served as files (`font-display` chosen to avoid a first-paint flash), precached by `sw.js` with `CACHE_NAME` bumped; airplane mode still renders both faces; nothing from another origin; design audit and flows pass; before/after in `docs/perf-baseline.md`. Best done with or after B-014.
- **Touches**: `src/css/01-fonts.css`, `scripts/build.js`, `sw.js`, new font files
- **Size**: S · impact 2, confidence 3, effort 2
- **Status**: Ready

### B-037 · Live round: a phone on an older app version strokes differently from the round — score 3.0
- **Why**: Found by the builder during B-009 (2026-12-16). Stroke rules are stamped on the round (`gameOpts.strokeRule`), but a phone running an older build doesn't know a newer rule: in a rule-4 round with a playing handicap over 36, an old phone caps strokes at 2 a hole and shows different money from the host. The same was true of earlier rule bumps.
- **Done when**: a phone that joins (or is viewing) a live round whose `strokeRule` is higher than its own `STROKE_RULE` shows "Update the app to score this round" (and offers the update) instead of settling with the wrong table; live-rounds specialist approves; flow/live test.
- **Touches**: `src/js/cloud/`, `24-update-check.js`
- **Size**: S · impact 2, confidence 3, effort 2
- **Status**: Ready

### B-038 · Stroke display polish on hole entry and the scorecard — score 4.0
- **Why**: Found by QA and the design reviewer during B-009 (2026-12-16). None of these change money.
  - On a picked-up row with **2 strokes**, the "●● 2 strokes" badge runs about 12px over the "−" button (also on main before B-009). B-009 fixed this only for 3+ strokes, to keep 1–2 stroke rows identical.
  - On a picked-up row with 3+ strokes, the "−" button sits about 17px left of the rows above, which hurts one-handed muscle memory.
  - At 320px wide the badges cover "−" on every stroke row (main), and with 3+ strokes a picked-up result is clipped at the card's right edge.
  - The scorecard's "•N" count is `--fs-3xs` (~10px), the smallest text on the card; consider `--fs-2xs`.
  - The Strokes modal's `.stroke-dot-label` dots aren't `aria-hidden`, so a screen reader reads "black circle" five times before "(5 strokes)".
  - `#stroke-summary` is hidden by CSS (`display: none`) but still rendered; if it ever shows, its groups run together on one line. Remove it or give each group its own line with "(N strokes)".
- **Done when**: every stroke row's badge clears the stepper at 320 and 390 wide with the stepper column fixed in place (e.g. a token width on `.score-result`); the dot labels are `aria-hidden`; the hidden summary is removed or fixed; flow test at 320 wide; design audit passes.
- **Touches**: `10-scoring.js`, `13-scorecard-and-results.js`, `09-start-round.js`, `src/css/07-setup-history.css`
- **Size**: S · impact 2, confidence 4, effort 2
- **Status**: Ready

---

### B-054 · Bug: "Same as last time?" ignores the old round's handicap mode after a relaunch and plays Full — score 25.0
- **Found by**: bug hunter, 2026-12-30, reading `repeatLastRound()` against `loadRound()`; reproduced in Chromium by tapping "Tee off". The hunt can't see it: its sandbox has no `#handicap-mode` select.
- **Reachable**: any repeat of a round that was not on Full (No Handicaps, 80%, 85%, 95%) when the setup select is not already on that mode, i.e. after every relaunch, since it starts on "Full".
- **Minimal round**: finished round in `golfRounds`: Al 0 / Bo 18, 18 holes, par 4, stroke index = hole number, `gameType: "match"`, `gameOpts: { strokeRule: 4, matchFormat: "perhole", holeVal: 1, matchPressVal: 1 }`, `handicapMode: "none"`, no tee. Relaunch, tap "Tee off" on the "Same as last time?" card. Al 4 and Bo 5 on every hole.
- **Expected**: mode `none`, strokes `[0, 0]`, money `[18, -18]` (what the old round paid).
- **Actual**: mode becomes `full`, strokes `[0, 18]`, money `[0, 0]`. With `"80pct"` Bo also gets 18 strokes instead of 14. The first save stores `none`, a later one stores `full`, so the saved round loses the mode too.
- **Suspected function**: `repeatLastRound()` in `src/js/app/23-repeat-and-history.js` sets `state.handicapMode` but not the `#handicap-mode` select; `getPlayingHandicaps()` (`08-game-setup.js`) reads the select first and overwrites the state. `loadRound()`, `viewFinishedRound()`, `quickStart()` and the live join all set the select. Rounds already saved keep the mode they were settled with, so no stamp is needed.
- **Done when**: a repeated round plays the old round's mode after a relaunch, for each mode; a flow test reloads the page, taps the card and checks mode and strokes.
- **Touches**: `src/js/app/23-repeat-and-history.js`, `test/flows.mjs`
- **Size**: XS · impact 5, confidence 5, effort 1
- **Status**: Ready

### B-055 · Bug: Undo in a new round brings back the previous round's scores — score 25.0
- **Found by**: bug hunter, 2026-12-30, reading what each way into a round resets: nothing ever clears `undoStack`. Reproduced in Chromium with the real Undo button.
- **Reachable**: play and finish a round, start another without relaunching. Undo is already showing on the new round's first hole.
- **Minimal round**: Round 1: Al 0 / Bo 0, 18 holes, par 4, stroke index = hole number, `gameType: "match"`, `gameOpts: { strokeRule: 4, matchFormat: "perhole", holeVal: 1, matchPressVal: 1 }`, `handicapMode: "full"`. Al 3 and Bo 5 on every hole, entered hole by hole, Finish. Close the results, go Home, tap "Tee off" on the repeat card, then tap **Undo** once before entering anything.
- **Expected**: no Undo button on a round with nothing to undo; card blank, money `[0, 0]`.
- **Actual**: Undo is visible; one tap jumps to hole 18 and fills the new round with Round 1's card (18 scores for Al, 17 for Bo), money `[17, -17]`, saved under the new round's id. The snapshot also holds Wolf, Banker, bonus, press, pick-up and pairing data.
- **By reading, not run**: `startRound()` and `loadRound()` don't clear the stack either, so a new round from setup and resuming a different round should do the same, and overwrite the resumed round's real scores.
- **Suspected function**: `undoStack` in `src/js/app/05-state-and-holes.js`. Empty it (and `_undoKey`), then call `updateUndoBtn()`, in `startRound()`, `repeatLastRound()`, `loadRound()`, `viewFinishedRound()` and the live join. Resuming the same round can also start empty.
- **Done when**: entering any round leaves Undo hidden until something is changed in it; a test covers start, repeat, resume and join.
- **Touches**: `05-state-and-holes.js`, `09-start-round.js`, `14-round-storage.js`, `23-repeat-and-history.js`, `src/js/cloud/02-live-rounds.js`
- **Size**: XS · impact 5, confidence 5, effort 1
- **Status**: Ready

### B-056 · Bug: Going Back from the results and tapping a score erases the finished round from History and season money — score 12.5
- **Found by**: bug hunter, 2026-12-30, comparing `closeFinishRound()` with what the Back button does; reproduced in Chromium with browser Back and a tap on a score stepper (and separately on Undo).
- **Reachable**: finish a round, press Back (Android button or browser) on the results screen instead of its own close button, then tap any +/− or Undo.
- **Minimal round**: Al 0 / Bo 0, 18 holes, par 4, stroke index = hole number, `gameType: "match"`, `gameOpts: { strokeRule: 4, matchFormat: "perhole", holeVal: 1, matchPressVal: 1 }`, `handicapMode: "full"`. Al 3, Bo 5 everywhere; Finish. Stored: `finished: true, money: [18, -18]`. Press Back, tap one score stepper, wait 2 seconds.
- **Expected**: the round stays finished with `[18, -18]`, or reopens as a round that can be finished again.
- **Actual**: stored round becomes `started: false, finished: false`, with no `money`. It is in neither History nor the resume card, and season totals drop by its $18.
- **Suspected function**: the `popstate` handler in `20-course-search-and-navigation.js` calls `closeModal("results-modal")`, which skips `closeFinishRound()`, so the scoring screen stays live on the finished round's id. The tap's `debouncedSave()` runs `saveCurrentRound()` (`14-round-storage.js`), which always writes `finished: !1`; `canMutateRound()` only checks for a spectator. Dismissing the results any way should run `closeFinishRound()`, and `saveCurrentRound()` should never overwrite a finished round when `state.started` is false (note `saveFinishedRound()` calls it while `started` is still true).
- **Also**: rounds already lost this way are still in `golfRounds` with a full card and `started: false, finished: false`. Whether to bring them back is the owner's call.
- **Done when**: after Back from the results, no tap can change the stored round; a flow test covers Back, then a stepper tap.
- **Size**: S · impact 5, confidence 5, effort 2
- **Status**: Ready

### B-057 · Bug: Setup shows one card and roster but starts another after opening an old round — score 12.5
- **Found by**: bug hunter, 2026-12-30, reading `SCREENS.setup.enter`, which only calls `seatMe()`; reproduced in Chromium.
- **Reachable**: open any round from History (or resume and finish one), close it, go to Games to start a new round. The page still shows what it showed before; `state` holds the old round's players, pars, stroke indexes, hole count and, after a resume, its tee.
- **Minimal round**: History holds a finished 18-hole round at "Oldtown": Al 0 / Bo 9, par 4, stroke indexes 18 down to 1, no tee, `handicapMode: "full"`. In setup choose 18 Holes and leave the standard card (indexes `7,3,15,1,9,5,17,11,13,8,4,16,2,10,6,18,12,14`), players Al 0 / Bo 9. Go Home, open Oldtown, close it, return to setup, continue, Skins $5, no carry, Start. Al 4 every hole; Bo 5 on holes 1–9, 6 on 10–18.
- **Expected**: the card on screen is played: Bo's strokes on 1,2,4,5,6,10,11,13,15, money `[65, -65]`.
- **Actual**: the screen still shows the standard indexes, the round uses Oldtown's: strokes on 10–18, money `[90, -90]`.
- **Same cause, also reproduced**: (1) Arrowhead picked in setup, then the old round viewed: Arrowhead's name and tee with the old round's pars and indexes. (2) "9 Holes" highlighted, an 18-hole round starts. (3) Four player cards on screen, two players start. (4) After resume and finish, the old round's 150-slope tee is applied with no tee shown: an 18 handicap gets 24 strokes.
  (5) View an old round, pick a course in setup, then open Settle: it shows $0 for a round stored at $7. (6) The roster's course handicap can disagree with the round that starts when the viewed players carry their own tees and no course is picked. The Haymarket quota preview has the same fault.
- **Suspected function**: `viewFinishedRound()` / `loadRound()` / `repeatLastRound()` overwrite the same `state` fields setup edits, and `closeFinishRound()` neither restores nor redraws them. Either put the setup draft back when an old round closes, or redraw roster, par grid, hole and nine toggles, tee and handicap mode from `state` when setup opens (without trampling a half-typed name, see the comment above `SCREENS.setup`).
- **Done when**: after viewing, resuming or repeating a round, everything setup shows equals what `startRound()` uses; a flow test compares the par grid, stroke indexes, hole toggle, tee and player cards with `state`.
- **Size**: S · impact 5, confidence 5, effort 2
- **Status**: Ready

### B-058 · Bug: Opening an old round within a second of a score tap can un-finish it and drop its money — score 10.0
- **Found by**: QA and code review of B-033, 2026-12-30; reproduced by QA in Chromium on main and on the B-033 branch.
- **Reachable**: rare. The score tap, the trip to History, the "Leave Round?" answer and the open all have to happen inside the 1 s autosave delay.
- **Minimal round**: any finished round in History (stored `finished: true` with `money`), and a second round in progress. Score a hole in the second round, then call `viewFinishedRound(<old id>)` 0.2 s later and accept "Leave". Wait 2 seconds.
- **Expected**: the old round stays `finished: true` with its money.
- **Actual**: the pending autosave fires with the old round in `state` and stores it as `started: false, finished: false` with no `money`. It leaves History and the season totals.
- **Live rounds too**: if the round being left is shared, the same save writes the old round's card into the live document (18 score entries), so every phone gets it. Reproduced on main by the live-rounds specialist; include them in the review.
- **Suspected function**: `viewFinishedRound()` (`13-scorecard-and-results.js`) saves the active round but never clears `_saveTimer`; `debouncedSave()` / `saveCurrentRound()` in `14-round-storage.js`. Same root as B-056: `saveCurrentRound()` should never overwrite a finished round when `state.started` is false. Build the two together.
- **Done when**: a save pending when an old round opens can't change that round; a test covers it.
- **Size**: XS · impact 2, confidence 5, effort 1
- **Status**: Ready

### B-059 · Bug: Resuming a live round from Home can delete the scores another phone entered meanwhile — score 12.5
- **Found by**: live-rounds specialist reviewing B-033, 2026-12-30; reproduced in Chromium on main with a stand-in Firestore.
- **Reachable**: any shared round where one phone leaves it (say to look at History) and comes back while another phone keeps scoring.
- **Minimal round**: phones A and B share a live round, holes 1–9 scored. B opens History. A scores hole 10; the update reaches B. B resumes the round from Home and enters any score.
- **Expected**: hole 10 stays on every phone.
- **Actual**: `loadRound()` brings back B's older local card while `_liveBase` already holds A's hole 10, so B's next save sends deletes for `scores.0.9` and `scores.1.9` and hole 10 disappears for everyone.
- **Suspected function**: `loadRound()` (`14-round-storage.js`) against `_liveBase` in `src/js/cloud/02-live-rounds.js`: resuming the round that is live should take the live document's card, or reset the base to the card just loaded. Not the same path as B-039, but build them with each other in mind.
- **Done when**: leaving and resuming a live round never deletes another phone's score; a live test covers it; live-rounds specialist approves.
- **Size**: S · impact 5, confidence 5, effort 2
- **Status**: Ready

### B-060 · Bug: A joiner's leftover tee strokes a no-tee live round differently from the host — score 10.0
- **Found by**: live-rounds specialist reviewing B-033, 2026-12-30; reproduced in Chromium on main with a stand-in Firestore.
- **Reachable**: the host's round has no tee (typed-in course, or a tee with no rating and slope), and the joiner had picked a course or tee in setup before joining.
- **Minimal round**: host: Ann 0 / Bo 20, 18 holes, par 4, stroke index = hole number, match per hole $1, full handicaps, no tee; Ann 4 and Bo 5 on every hole. The joiner has a Red tee, rating 70, slope 90, in setup, then joins.
- **Expected**: both phones give Bo 20 strokes and show the same money, $2.
- **Actual**: the joiner's phone gives Bo 16 strokes and shows $0.
- **Suspected function**: `applyLiveDoc()` in `src/js/cloud/02-live-rounds.js` never sets `state.selectedTee`, so `teeOf()` falls back to the joiner's own. Clearing it on join looks right for stroke rule 3 and later; older "course" rounds would need the tee in the live document.
- **Done when**: a joiner with any tee left in setup strokes the round exactly like the host; a live test covers it; live-rounds specialist approves.
- **Size**: S · impact 5, confidence 4, effort 2
- **Status**: Ready

### B-061 · `npm run perf` should report the baseline's size split, cache total and warm/preview launch — score 4.0
- **Status**: Ready
- `test/launch-ab.mjs` prints only `index.html` bytes and the first-run launch of the real app. The weekly baseline also needs CSS / JS / inline course DB / fonts / images, the total `sw.js` caches (and `sw.js` size), and the warm (worker-controlled) and seeded-preview launches. The split is done by hand each week, and the last two launch rows were not measured on 2026-12-30.
- Done when one command prints all of these for base and change.

## Needs decision

### B-052 · Vegas when a net score is 0 or below
- **Question for the owner**: with 3+ strokes a hole now possible (B-009), a net 0 or negative can happen (4 strokes, gross 4 on a par 3). Vegas builds the team number as 10×low + high, so a net −1 and a 5 make −5. The order stays consistent, but there is no house rule. Count a net below 1 as 1, or something else? Related to B-013 (net 10+). Found by the money auditor during B-009.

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

### B-033 · Bug: Viewing an old finished round re-strokes it without its tee, so History shows different money — score 15.0
- **Found by**: bug hunter, 2026-12-16, new invariant `checkViewFinished` in `test/invariants.test.js` (rounds that take strokes from `selectedTee` are left out of it until this ships).
- **Reachable**: rounds saved before #123 with handicap mode "Course", and any round with a `selectedTee` whose players carry no stamped `tee`. New rounds are safe.
- **Minimal round**: 2 players, A hdcp 0, B hdcp 20, 18 holes, par 4, index = hole number, `gameType: "match"`, `gameOpts: { matchFormat: "perhole", holeVal: 1 }` (no strokeRule), `handicapMode: "course"`, `selectedTee: { name: "Blue", rating: 72, slope: 140 }`. A 4 everywhere, B 5. Finish, relaunch, open from History.
- **Expected**: `[-7, 7]` as stored (B plays off 25). **Actual**: `[-2, 2]` (B plays off 20).
- **Suspected function**: `viewFinishedRound()` in `src/js/app/13-scorecard-and-results.js` restores everything except `selectedTee`; needs `state.selectedTee = t.selectedTee || null`, like `loadRound()`.
- **Done when**: opening any finished round from History shows exactly its stored money; the `selectedTee` exclusion in `checkViewFinished` is removed and the hunt passes.
- **Size**: XS · impact 3, confidence 5, effort 1
- **Tried, 2026-12-30**: the one-line fix is right for the results screen but not enough. The viewed round stays in `state` after its results close, so its tee does too, and everything that reads the tee next has to be told whose it is. Three review rounds each found another reader (Settle, the Haymarket quota preview, a live update landing), then the round limit stopped it.
- **What is left**: `_liveRoundId` can pick up the viewed round's id. (a) Tap Go Live on weak signal, open an old round, the write completes, another phone scores: Settle shows $4 instead of $1. (b) A pending save lands while the old round is open: $7 instead of $2. Display only; stored and shared rounds are untouched. The live-rounds specialist tried a fix on a scratch copy and both cases then matched main: in `shareRoundLive()` read `state.roundId` before any `await`; in `pushLiveProgress()` don't set the id while `_teeBeforeView` is set.
- **Where the work is**: commit `a7be027` on branch `agents/B-033-history-tee` (don't delete it): fix, tests, and the 2 flow checks that still fail. The branch tip reverts it. Up to `5c4883a` code review, the money audit and QA approved, and the gate passed.
- **To unblock**: the owner allows one more round on that branch, or B-057 is built so that viewing a round no longer overwrites what setup and live rounds use, which removes the cause of both.
- **Status**: Blocked

## Shipped

### B-024 · Bug: Changing the Wolf order while viewing an earlier hole erases picks already played — score 25.0
- **Found by**: bug hunter, 2026-12-09, reading `saveEditRound()` next to `stakeChangeHole()`, then
  confirmed by driving `saveEditRound()` in the sandbox.
- **Minimal round**: 4 players A–D, hdcp 0, 9 holes, par 4, `gameType: "wolf"`,
  `gameOpts: { wolfVal: 1, lone2x: true, strokeRule: 3 }`. Lone wolf on holes 1–3:
  `wolfHoles: { 0: {wolf:0,partners:[]}, 1: {wolf:1,partners:[]}, 2: {wolf:2,partners:[]} }`.
  Gross A `[4,4,4]`, B `[5,3,5]`, C `[5,5,5]`, D `[5,5,3]`. The player taps back to hole 1
  (`currentHole: 0`), opens Edit Round, swaps B and C in the Wolf order, and saves.
- **Expected**: `[6, 14, -18, -2]` before and after. Holes already played keep paying what they
  were played for. Only holes not yet played follow the new order.
- **Actual**: `[6, -2, -2, -2]`. The picks for holes 2 and 3 are deleted, so their money is gone.
  From hole 4 (`currentHole: 3`) the same edit changes nothing.
- **Suspected function**: `saveEditRound()` in `src/js/app/07-edit-round.js`:
  `for (let h = state.currentHole; h < maxHole(); h++) … delete state.wolfHoles[h]`. Start from
  `stakeChangeHole()` (the first hole not yet scored or conceded), as the stake edit does just below it.
- **Done when**: a wolf-order edit never removes a pick on a scored or conceded hole, wherever the
  player is looking; regression test for the round above.
- **Size**: XS · impact 5, confidence 5, effort 1
- **Status**: Shipped (PR #146)

### B-020 · Bug: Junk side bet without Snake records a Greenie as a 3-putt, so Greenies pay $0 — score 25.0
- **Found by**: bug hunter, 2026-12-09, reading the bonus buttons while adding the Junk oracle to
  `test/invariants.test.js`, then confirmed by rendering the hole in the sandbox and tapping the button.
  The hunt cannot see it: the money math is right for what gets stored, but the button stores the wrong key.
- **Minimal round**: 2 players A, B, hdcp 0, 9 holes, par 4. `gameType: "skins"`,
  `gameOpts: { skinVal: 1, carry: false, strokeRule: 3 }`,
  `sideBets: { junk: { on: true, val: 2 }, snake: { on: false }, skins: { on: false } }`.
  On hole 1, tap **Greenie** for A.
- **Expected**: A records a Greenie (`bonusPoints[0][0] = { 1: true }`) and the Junk bet pays `[2, -2]`.
- **Actual**: the button is `addBonus(0,0,0)`, so it stores key 0, which is "3-Putt": `{ 0: true }`.
  Junk pays `[0, 0]`. The Greenie button never lights up (it checks key 1), and every other button
  is off by one: Sandy stores Greenie, ..., Polie stores Eagle. Those still pay, because junk
  categories are all worth the same, but the card records the wrong thing. If the Snake side bet is
  turned on later, a player who won a Greenie suddenly holds the snake.
- **Suspected function**: `renderHole()` in `src/js/app/10-scoring.js`, bonus section. With side
  bets the button list is `_idx = [snake ? 0, junk ? 1..6]`, and `awarded` / `removeBonusCategory`
  use `_ci(c)`, but the add call is `addBonus(${s},${e},${c})` with the raw button position.
  It should be `addBonus(s, e, _ci(c))`. Snake and Junk together happen to line up, so only Junk alone is wrong.
- **Done when**: every side-bet button stores the category it shows, for Junk alone, Snake alone and
  both; a test renders the hole, takes each button's `data-act`, and checks the stored key.
- **Size**: XS · impact 5, confidence 5, effort 1
- **Status**: Shipped (PR #136)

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
- **Status**: Shipped (PR #139)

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
- **Status**: Shipped (PR #144)

### B-035 · Same-session A/B launch timing so the 5% rule can be enforced — score 6.0
- **Why**: Found by the speed guardian (2026-12-16). On unchanged code, interactive launch moved 620 → 350 → 478 ms over three weekly baselines. Numbers from different sessions can't tell a real slowdown from the host. A same-session alternating run (the guardian's scratch `ab.mjs`) did measure B-009 at +2.4%.
- **Done when**: a committed `test/launch-timing.mjs` (via `test/browser.mjs`, 390×844, 4× CPU) serves a base ref and the working tree from temp copies, alternates ≥5 cold loads each, prints medians, ranges and % change; an npm script (`npm run perf`); `docs/perf-baseline.md` points to it. Not a CI gate.
- **Touches**: `test/launch-timing.mjs` (new), `package.json`, `docs/perf-baseline.md`
- **Size**: S · impact 3, confidence 4, effort 2
- **Status**: Done by `npm run perf` (2026-12-26, agent team review)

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
