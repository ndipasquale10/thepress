#!/usr/bin/env node
'use strict';
// Zero-dependency regression check for the betting calculation bugs fixed in
// index.html. Loads the app's inline <script> blocks into a sandboxed vm
// context (stubbing just enough of document/localStorage/etc. that the app's
// top-level code doesn't throw) and exercises the pure calc functions
// directly. Run with: node test/calc.test.js
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

const scriptBlocks = [];
const scriptTagRe = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g;
let m;
while ((m = scriptTagRe.exec(html))) scriptBlocks.push(m[1]);

if (scriptBlocks.length === 0) {
  console.error('No inline <script> blocks found in index.html - aborting.');
  process.exit(1);
}

function makeElementMock() {
  const own = { style: {}, dataset: {}, classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } } };
  return new Proxy(own, {
    get(target, prop) {
      if (prop in target) return target[prop];
      if (prop === 'innerHTML' || prop === 'textContent' || prop === 'value') return '';
      return () => makeElementMock();
    },
    set(target, prop) { target[prop] = arguments[2]; return true; },
  });
}

// getElementById("handicap-mode") must return null so getPlayingHandicaps()
// falls back to state.handicapMode (matching how the real app behaves when
// the setup UI isn't present) - every other id gets a working mock element.
function makeDocumentMock() {
  const own = {
    getElementById: (id) => (id === 'handicap-mode' ? null : makeElementMock()),
    querySelector: () => null,
    querySelectorAll: () => [],
    createElement: () => makeElementMock(),
    addEventListener() {},
    removeEventListener() {},
    body: makeElementMock(),
    documentElement: makeElementMock(),
  };
  return new Proxy(own, {
    get(target, prop) {
      if (prop in target) return target[prop];
      return () => makeElementMock();
    },
  });
}

const memoryStorage = (() => {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
})();

function makeGenericMock() {
  return new Proxy(function () {}, {
    get() { return makeGenericMock(); },
    apply() { return makeGenericMock(); },
  });
}

const sandbox = {
  console,
  localStorage: memoryStorage,
  document: makeDocumentMock(),
  navigator: makeGenericMock(),
  location: makeGenericMock(),
  firebase: makeGenericMock(),
  requestAnimationFrame: () => 0,
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  alert() {},
  confirm() { return true; },
};
sandbox.window = sandbox;

const context = vm.createContext(sandbox);

scriptBlocks.forEach((code, i) => {
  try {
    vm.runInContext(code, context, { filename: `inline-script-${i}.js` });
  } catch (err) {
    // Mirrors a real browser: an error in one <script> tag doesn't stop the others.
    console.warn(`(warning) inline script block ${i} threw during load: ${err.message}`);
  }
});

const required = ['calcVegasMoney', 'calcNassauMoney', 'calcSkins', 'calcBonusMoney', 'addBonus', 'removeBonus', 'getBonusCount', 'getPlayingHandicaps', 'readGameOpts', 'computeScoringStats', 'esc', 'safeParseJSON', 'mergeByName', 'roundNetsToCents', 'sixesSetupValid', 'vegasSetupValid', 'calcBankerMoney', 'bankerForHole', 'bankerPickMissing', 'bankerScoreFactor', 'bankerPressFactor', 'pressBankerGroup', 'pressBankerUnit'];
for (const fn of required) {
  if (typeof context[fn] !== 'function') {
    console.error(`FATAL: ${fn} was not found in the loaded script context. Aborting tests.`);
    process.exit(1);
  }
}

// Kept before later tests stub renderHole out, for render-level checks (B-020).
const realRenderHole = context.renderHole;

let pass = 0;
let fail = 0;

function assertEqual(actual, expected, msg) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) {
    pass++;
    console.log(`  ok - ${msg}`);
  } else {
    fail++;
    console.log(`  FAIL - ${msg}\n    expected: ${e}\n    actual:   ${a}`);
  }
}

function freshStateLiteral(overrides) {
  const base = {
    players: [],
    scores: {},
    pars: Array(18).fill(4),
    hdcps: Array.from({ length: 18 }, (_, i) => i + 1),
    handicapMode: 'none',
    gameType: 'none',
    gameOpts: {},
    bonusPoints: {},
    wolfHoles: {},
    bankerHoles: {},
    bankerPresses: {},
    matchPresses: [],
    pairings: [],
    currentHole: 0,
    holeCount: 18,
    selectedTee: null,
  };
  return Object.assign(base, overrides);
}

function loadState(stateObj) {
  // Runs inside the same vm context so it mutates the app's own top-level
  // `state`/`undoStack` bindings (not visible as host-side properties).
  vm.runInContext(`
    Object.assign(state, ${JSON.stringify(stateObj)});
    if (typeof invalidateHdcpCache === 'function') invalidateHdcpCache();
    if (typeof invalidateMoneyCache === 'function') invalidateMoneyCache();
    if (typeof undoStack !== 'undefined') undoStack.length = 0;
  `, context);
}

function call(fnName, ...args) {
  vm.runInContext(`globalThis.__args = ${JSON.stringify(args)};`, context);
  try {
    return vm.runInContext(`${fnName}(...globalThis.__args)`, context);
  } catch (err) {
    throw new Error(`${fnName}(${args.map((a) => JSON.stringify(a)).join(', ')}) threw: ${err.message}`);
  }
}

function scoresFor(perPlayerHoles) {
  const scores = {};
  perPlayerHoles.forEach((holes, p) => {
    scores[p] = {};
    holes.forEach((v, h) => { scores[p][h] = v; });
  });
  return scores;
}

console.log('Vegas: payout is halved per player, not doubled (Bug A)');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }, { name: 'C', hdcp: 0 }, { name: 'D', hdcp: 0 }],
  holeCount: 1,
  scores: scoresFor([[4], [4], [5], [6]]),
  gameOpts: { vegasTeams: [[0, 1], [2, 3]], vegasVal: 1, vegasFlip: false },
}));
assertEqual(call('calcVegasMoney'), [6, 6, -6, -6], 'team0 (44) beats team1 (56) by 12pts @$1 -> $6/player, not $12/player');

console.log('Vegas: handicap strokes are applied, not ignored (Bug 2)');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }, { name: 'C', hdcp: 10 }, { name: 'D', hdcp: 0 }],
  holeCount: 1,
  hdcps: [1, ...Array(17).fill(18)], // hole 0 is the hardest hole (stroke index 1)
  handicapMode: 'full',
  scores: scoresFor([[5], [5], [6], [5]]), // gross: team0=55, team1=65 (team0 "wins" if strokes ignored)
  gameOpts: { vegasTeams: [[0, 1], [2, 3]], vegasVal: 1, vegasFlip: false },
}));
assertEqual(call('calcVegasMoney'), [0, 0, 0, 0], 'player C (hdcp 10) gets a stroke on the hardest hole, evening the net numbers to a tie');

console.log('Bonus: repeated taps on one category cap at 1 point, not N (Bug 3)');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }],
  scores: { 0: {}, 1: {} },
  gameType: 'bingo',
  gameOpts: { ptVal: 1 },
}));
for (let i = 0; i < 5; i++) call('addBonus', 0, 0, 0); // tap "Bingo" 5x for player 0, hole 0
assertEqual(call('getBonusCount', 0, 0), 1, 'category 0 tapped 5x still counts as 1');
call('addBonus', 0, 0, 1); // Bango
call('addBonus', 0, 0, 2); // Bongo
assertEqual(call('getBonusCount', 0, 0), 3, 'all 3 distinct categories awarded once each = 3');
assertEqual(call('calcBonusMoney'), [3, -3], 'money reflects the capped 3 points, not 5+');
call('removeBonus', 0, 0);
assertEqual(call('getBonusCount', 0, 0), 0, 'undo clears the whole row for that player/hole');

console.log('Nassau: individual mode decided by holes won, not cumulative stroke deficit (Bug 4)');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }],
  holeCount: 6,
  scores: scoresFor([
    [2, 2, 4, 4, 4, 4], // A: big wins on holes 0-1, narrow losses on 2-5
    [6, 6, 3, 3, 3, 3], // B: big losses on holes 0-1, narrow wins on 2-5 -> wins 4 of 6 holes
  ]),
  gameOpts: { front: 1, back: 0, overall: 0, press: false },
}));
assertEqual(call('calcNassauMoney'), [-1, 1], 'B wins 4 holes to 2, so B collects the front-9 bet despite A having smaller cumulative stroke deficit');

console.log('Skins: carry-over on unplayed holes is gated on gameOpts.carry (Bug 5, hygiene)');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }],
  holeCount: 3,
  scores: { 0: { 0: 4, 2: 4 }, 1: { 0: 5, 2: 4 } }, // hole 1 unplayed for both
  gameOpts: { carry: false },
}));
assertEqual(call('calcSkins'), [1, 0], 'carry off: A wins hole 0, hole 1 unplayed, hole 2 tied -> 1 skin for A');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }],
  holeCount: 3,
  scores: { 0: { 0: 4, 2: 4 }, 1: { 0: 5, 2: 4 } },
  gameOpts: { carry: true },
}));
assertEqual(call('calcSkins'), [1, 0], 'carry on: same scores still resolve deterministically (no crash, no double-count)');

console.log('Reliability: Course Handicap mode applies slope/rating, relative to the low handicapper');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 10 }, { name: 'B', hdcp: 20 }],
  pars: Array(18).fill(4), // total par 72
  handicapMode: 'course',
  selectedTee: { rating: 72.6, slope: 142 },
}));
// A: 10*(142/113)+(72.6-72) = 12.566+0.6 = 13.166 -> round 13
// B: 20*(142/113)+(72.6-72) = 25.133+0.6 = 25.733 -> round 26
// relative to the field's low value (13): A=0, B=13
assertEqual(call('getPlayingHandicaps'), [0, 13], 'Course Handicap formula computed and zeroed against the low handicapper');

loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 10 }, { name: 'B', hdcp: 20 }],
  handicapMode: 'course',
  selectedTee: null,
}));
const courseFallback = call('getPlayingHandicaps');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 10 }, { name: 'B', hdcp: 20 }],
  handicapMode: 'full',
}));
assertEqual(courseFallback, call('getPlayingHandicaps'), 'Course Handicap mode falls back to Full Handicap when no tee data is selected');

console.log('Reliability: game-option $ values clamp to a minimum of 1');
const clampDocMock = new Proxy(
  { getElementById: (id) => (id === 'opt-front' ? { value: '0' } : null) },
  { get: (target, prop) => (prop in target ? target[prop] : () => null) }
);
const originalDocument = context.document;
context.document = clampDocMock;
loadState(freshStateLiteral({ gameType: 'nassau' }));
assertEqual(call('readGameOpts').front, 1, 'a "0" front-nine bet value clamps to the $1 minimum instead of passing through as 0');
context.document = originalDocument;

console.log('Stats: cross-round scoring stats aggregate correctly (computeScoringStats)');
const fakeRounds = [
  {
    finished: true,
    players: [{ name: 'A', color: '#111' }, { name: 'B', color: '#222' }],
    pars: [4, 4, 4],
    scores: { 0: { 0: 3, 1: 4, 2: 5 }, 1: { 0: 4, 1: 4, 2: 4 } }, // A: birdie,par,bogey (even); B: par,par,par
  },
  {
    finished: true,
    players: [{ name: 'A', color: '#111' }, { name: 'B', color: '#222' }],
    pars: [4, 4, 4],
    scores: { 0: { 0: 2, 1: 4, 2: 4 }, 1: { 0: 5, 1: 5, 2: 5 } }, // A: eagle,par,par (-2); B: bogey,bogey,bogey (+3)
  },
];
const stats = call('computeScoringStats', fakeRounds);
const statsA = stats.find((s) => s.name === 'A');
const statsB = stats.find((s) => s.name === 'B');
assertEqual(statsA.rounds, 2, 'player A played 2 rounds');
assertEqual(statsA.best, null, 'a 3-hole card is neither a complete 18 nor a complete 9, so it sets no low round');
assertEqual(statsA.scoringAvgVsPar, -3, 'player A is -2 over 6 holes: -3 per 9 (nines only, so averaged per 9)');
assertEqual([statsA.eagles, statsA.birdies, statsA.pars, statsA.bogeys, statsA.doublePlus], [1, 1, 3, 1, 0], 'player A hole-type counts across both rounds');
assertEqual(statsB.best9, null, 'nor a best nine');
assertEqual(statsB.scoringAvgVsPar, 4.5, 'player B is +3 over 6 holes: +4.5 per 9');
assertEqual([statsB.eagles, statsB.birdies, statsB.pars, statsB.bogeys, statsB.doublePlus], [0, 0, 3, 3, 0], 'player B hole-type counts across both rounds');
assertEqual(stats[0].name, 'A', 'stats are sorted best (lowest avg vs par) first');
assertEqual(statsA.trend, [0, -2], 'player A trend retains each round\'s score-vs-par diff in order');
assertEqual(statsB.trend, [0, 3], 'player B trend retains each round\'s score-vs-par diff in order');

console.log('Stats: a low round is a complete 18 (or 9), averages are per 18, and net tallies use the round\'s strokes');
{
  const card = (vals) => Object.fromEntries(vals.map((v, i) => [i, v]));
  const r18 = {
    finished: true, holeCount: 18, handicapMode: 'full',
    players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 18 }],
    pars: Array(18).fill(4), hdcps: Array.from({ length: 18 }, (_, i) => i + 1),
    scores: { 0: card(Array(18).fill(4)), 1: card(Array(18).fill(5)) }, // A 72 (E), B 90 (+18)
  };
  const r9 = {
    finished: true, holeCount: 9, holeStart: 0, handicapMode: 'none',
    players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 18 }],
    pars: Array(18).fill(4), hdcps: Array.from({ length: 18 }, (_, i) => i + 1),
    scores: { 0: card(Array(9).fill(5)), 1: card(Array(9).fill(5)) }, // both 45 (+9)
  };
  const quit = { ...r18, scores: { 0: card([3, 3, 3]), 1: card([5, 5, 5]) } }; // abandoned after 3
  const st = call('computeScoringStats', [r18, r9, quit]);
  const A = st.find((x) => x.name === 'A'), B = st.find((x) => x.name === 'B');
  assertEqual(A.best, 72, 'the 9-hole 45 and the 3-hole 9 do not beat a complete 72 as the low round');
  assertEqual(A.best9, 45, 'the complete nine is kept as its own low');
  assertEqual(A.avgPer, 18, 'a player with an 18 on the books is averaged per 18');
  assertEqual(A.scoringAvgVsPar, (6 / 30) * 18, 'A: +9 -3 over 30 holes = +3.6 per 18');
  assertEqual([B.net.pars, B.net.bogeys], [21, 9], 'B\'s strokes turn the 18 bogeys and the abandoned card\'s 3 into net pars; the scratch nine stays gross');
  assertEqual(B.birdies + B.pars, 0, 'gross tallies are unchanged by strokes');
}

console.log('9-hole rounds: strokes are half the handicap, spread over the nine\'s own hardest holes');
{
  const nine = (extra) => freshStateLiteral(Object.assign({
    players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 13 }],
    handicapMode: 'full', holeCount: 9, holeStart: 0,
    hdcps: [7, 3, 15, 1, 9, 5, 17, 11, 13, 8, 4, 16, 2, 10, 6, 18, 12, 14],
    gameOpts: { strokeRule: 2 },
  }, extra));
  loadState(nine());
  assertEqual(call('getPlayingHandicaps'), [0, 7], 'a 13 vs scratch over nine gets round(6.5) = 7 strokes, not 13');
  const strokes = Array.from({ length: 9 }, (_, h) => call('getStrokesOnHole', 7, h));
  // front-nine indexes 7,3,15,1,9,5,17,11,13 rank 4,2,8,1,5,3,9,6,7 -> strokes where rank <= 7
  assertEqual(strokes, [1, 1, 0, 1, 1, 1, 0, 1, 1], 'the 7 strokes land on the nine\'s 7 lowest stroke indexes, one each');
  assertEqual(strokes.reduce((a, b) => a + b, 0), 7, 'and every stroke is used');
  loadState(nine({ players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 30 }] }));
  const two = Array.from({ length: 9 }, (_, h) => call('getStrokesOnHole', 15, h));
  assertEqual(two.reduce((a, b) => a + b, 0), 15, 'past nine strokes, the hardest holes get a second one');
  assertEqual(two[3], 2, 'the nine\'s number-one index (hole 4) is first to get two');
  loadState(nine({ hdcps: [5, 5, 5, 1, 2, 3, 4, 6, 7] }));
  assertEqual(Array.from({ length: 9 }, (_, h) => call('getStrokesOnHole', 1, h)), [0, 0, 0, 1, 0, 0, 0, 0, 0], 'hand-entered 1..9 ranks work too');
  loadState(nine({ handicapMode: 'course', selectedTee: { rating: 72.6, slope: 142 } }));
  assertEqual(call('getPlayingHandicaps'), [0, 8], 'course mode halves the course handicap (13*142/113 = 16.3 -> 8.2 -> 8)');
  loadState(nine({ gameOpts: {} }));
  assertEqual(call('getPlayingHandicaps'), [0, 13], 'a round saved before the rule keeps settling as it was paid');
  loadState(nine({ holeCount: 18 }));
  assertEqual(call('getPlayingHandicaps'), [0, 13], 'an 18-hole round is untouched by the rule');
}

console.log('By game: each bet\'s money is recorded at finish and summed across rounds');
{
  loadState(freshStateLiteral({
    players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }],
    gameType: 'match', gameOpts: { holeVal: 2 }, holeCount: 3,
    sideBets: { skins: { on: true, val: 1, carry: false }, snake: { on: false, val: 5 }, junk: { on: false, val: 2 } },
    scores: scoresFor([[3, 4, 5], [4, 4, 4]]),
  }));
  const mb = call('moneyBreakdown'), total = call('calcMoney');
  assertEqual(Object.keys(mb).sort(), ['match', 'side:skins'], 'the main game and each active side bet are kept apart');
  assertEqual([0, 1].map((i) => mb.match[i] + mb['side:skins'][i]), total, 'and the parts add back up to the round\'s money');
  const rounds = [
    { finished: true, gameType: 'match', players: [{ name: 'A' }, { name: 'B' }], money: [3, -3], moneyBy: { match: [2, -2], 'side:skins': [1, -1] } },
    { finished: true, gameType: 'wolf', players: [{ name: 'B' }, { name: 'A' }], money: [5, -5] }, // older round: no split
    { finished: true, gameType: 'none', players: [{ name: 'A' }], money: [0] },
  ];
  const g = call('gameBreakdownFor', 'A', rounds).map((x) => [x.key, x.money, x.rounds]);
  assertEqual(g, [['match', 2, 1], ['side:skins', 1, 1], ['wolf', -5, 1]], 'older rounds book their total to the main game; no-bet rounds are left out');
  vm.runInContext('state.sideBets = defaultSideBets()', context); // later tests assume no side bets
}

console.log('Course history: per course, with holes numbered as played (a back nine is 10-18)');
{
  const card = (vals) => Object.fromEntries(vals.map((v, i) => [i, v]));
  const rounds = [
    { finished: true, course: 'Pine Hill', holeCount: 9, holeStart: 9, players: [{ name: 'A' }], pars: Array(9).fill(4), scores: { 0: card([5, 4, 4, 4, 4, 4, 4, 4, 4]) }, money: [4], date: '2026-05-01' },
    { finished: true, course: 'pine hill ', holeCount: 9, holeStart: 9, players: [{ name: 'A' }], pars: Array(9).fill(4), scores: { 0: card([3, 4, 4, 4, 4, 4, 4, 4, 4]) }, money: [-1], date: '2026-05-08' },
    { finished: true, course: 'Oak', holeCount: 9, players: [{ name: 'B' }], pars: Array(9).fill(4), scores: { 0: card(Array(9).fill(4)) }, money: [0] },
  ];
  const ch = call('courseHistoryFor', 'A', rounds);
  assertEqual(ch.length, 1, 'only courses you played, with names matched loosely');
  assertEqual([ch[0].rounds, ch[0].money, ch[0].best9, ch[0].avgVsPar], [2, 3, 35, 0], 'rounds, money, low nine and average there');
  assertEqual([ch[0].holes[0].hole, ch[0].holes[0].avg, ch[0].holes.length], [10, 0, 9], 'the first hole of a back nine is hole 10, and a 5 then a 3 average to par');
}

console.log('Wolf: "Lone Wolf" button label reflects gameOpts.lone2x, not hardcoded (Bug 6)');
const hasConditionalLabel = /Lone Wolf \(\$\{\s*state\.gameOpts\.lone2x\s*\?\s*"2×"\s*:\s*"1×"\s*\}\)/.test(html);
if (hasConditionalLabel) { pass++; console.log('  ok - label is rendered conditionally on gameOpts.lone2x'); }
else { fail++; console.log('  FAIL - static "Lone Wolf (2×)" label found instead of a conditional one'); }

console.log('Wolf: normal-pick payout scales with birdie/eagle and splits across the field (calcWolfMoney)');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }, { name: 'C', hdcp: 0 }, { name: 'D', hdcp: 0 }],
  gameType: 'wolf',
  holeCount: 1,
  pars: [4, ...Array(17).fill(4)],
  scores: scoresFor([[3], [4], [5], [5]]), // wolf+partner birdie (3) beats field (5,5)
  wolfHoles: { 0: { wolf: 0, partners: [1], hammers: 0 } },
  gameOpts: { wolfVal: 1 },
}));
assertEqual(call('calcWolfMoney'), [2, 2, -2, -2], 'wolf(A)+partner(B) birdie on a balanced 2v2: each player wins/loses the point x2 (birdie)');

console.log('Wolf: Lone Wolf pays/collects double via gameOpts.lone2x (Bug 6 follow-through)');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }, { name: 'C', hdcp: 0 }, { name: 'D', hdcp: 0 }],
  gameType: 'wolf',
  holeCount: 1,
  pars: [4, ...Array(17).fill(4)],
  scores: scoresFor([[3], [5], [5], [5]]), // lone wolf (A) birdies, field all bogey
  wolfHoles: { 0: { wolf: 0, partners: [], hammers: 0 } },
  gameOpts: { wolfVal: 1, lone2x: true },
}));
assertEqual(call('calcWolfMoney'), [12, -4, -4, -4], 'lone wolf birdie at 2x collects double from each of the 3 field players');

console.log('Wolf: shuck (one player vs everyone) at 2x — collects/pays each opponent, with birdie/eagle + hammer multipliers');
// shuck win with a birdie: 2x base x2 birdie = 4x, collected from each of 3 opponents
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }, { name: 'C', hdcp: 0 }, { name: 'D', hdcp: 0 }],
  gameType: 'wolf', holeCount: 1, pars: [4, ...Array(17).fill(4)],
  scores: scoresFor([[3], [5], [5], [5]]),
  wolfHoles: { 0: { wolf: 0, partners: [], blind: false, blindPick: false, shuck: 0, hammers: 0 } },
  gameOpts: { wolfVal: 1 },
}));
assertEqual(call('calcWolfMoney'), [12, -4, -4, -4], 'shuck(A) birdie beats field: 2x*2 = collects 4 from each of 3 opponents');

// shuck loss at par: 2x, pays each opponent (even opponents who scored worse still collect - field best ball)
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }, { name: 'C', hdcp: 0 }, { name: 'D', hdcp: 0 }],
  gameType: 'wolf', holeCount: 1, pars: [4, ...Array(17).fill(4)],
  scores: scoresFor([[6], [4], [5], [5]]),
  wolfHoles: { 0: { wolf: 0, partners: [], blind: false, blindPick: false, shuck: 0, hammers: 0 } },
  gameOpts: { wolfVal: 1 },
}));
assertEqual(call('calcWolfMoney'), [-6, 2, 2, 2], 'shuck(A) loses to field best: pays 2x to each of 3 opponents');

// shuck win at par with 1 hammer: 2x base x2 hammer = 4x
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }, { name: 'C', hdcp: 0 }, { name: 'D', hdcp: 0 }],
  gameType: 'wolf', holeCount: 1, pars: [4, ...Array(17).fill(4)],
  scores: scoresFor([[4], [5], [5], [5]]),
  wolfHoles: { 0: { wolf: 0, partners: [], blind: false, blindPick: false, shuck: 0, hammers: 1 } },
  gameOpts: { wolfVal: 1 },
}));
assertEqual(call('calcWolfMoney'), [12, -4, -4, -4], 'shuck(A) par win with 1 hammer: 2x*2 = collects 4 from each');

// shuck tie: nobody moves money
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }, { name: 'C', hdcp: 0 }, { name: 'D', hdcp: 0 }],
  gameType: 'wolf', holeCount: 1, pars: [4, ...Array(17).fill(4)],
  scores: scoresFor([[4], [4], [5], [5]]),
  wolfHoles: { 0: { wolf: 0, partners: [], blind: false, blindPick: false, shuck: 0, hammers: 0 } },
  gameOpts: { wolfVal: 1 },
}));
assertEqual(call('calcWolfMoney'), [0, 0, 0, 0], 'shuck(A) ties field best: no money moves');

console.log('Match Play: "perhole" format pays the hole winner from every other player, ties push');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }],
  gameType: 'match',
  holeCount: 3,
  scores: scoresFor([[4, 5, 4], [5, 4, 4]]), // A wins hole0, B wins hole1, hole2 ties
  matchPresses: [],
  gameOpts: { matchFormat: 'perhole', holeVal: 2 },
}));
assertEqual(call('calcMatchMoney'), [0, 0], 'A wins one hole and B wins one hole at $2 each, netting to zero; tied hole pushes');

console.log('Match Play: "nassau" format pays the front/back/overall segment winner once, not per-hole');
// Eighteen holes with three scored. This used to be a three-hole round, which
// worked only because front and overall then covered the same holes -- the very
// double-charge that Overall being an eighteen-hole bet removes. The point here
// is segment-once versus per-hole, so it needs a round where both segments
// genuinely exist.
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }],
  gameType: 'match',
  holeCount: 18,
  scores: scoresFor([[4, 4, 4], [5, 5, 4]]), // A wins holes 0-1, hole 2 ties -> A takes front and overall
  gameOpts: { matchFormat: 'nassau', matchFront: 1, matchBack: 1, matchOverall: 2 },
}));
assertEqual(call('calcMatchMoney'), [3, -3], 'A wins both the front-9 bet ($1) and overall bet ($2) as the unique segment winner, not per-hole');

// --- Match Play's nassau format is the same three-segment shape as Nassau, and
// had the same defect: Back 9 was gated on maxHole() > 9 but Overall was not, so
// a nine-hole round charged Front and Overall for the identical nine holes. It
// stayed exactly zero-sum while doing it, which is why a zero-sum sweep cannot
// find this class -- the money is not invented, it is just the wrong amount. ---
console.log('Match Play (nassau format): on nine holes only the match settles');
(() => {
  const money = (H, o) => {
    const scores = { 0: {}, 1: {} };
    for (let h = 0; h < H; h++) { scores[0][h] = 4; scores[1][h] = 5; } // A wins every hole
    loadState(freshStateLiteral({ players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }],
      gameType: 'match', holeCount: H, holeStart: 0, handicapMode: 'none', scores,
      pars: Array(H).fill(4), hdcps: Array.from({ length: H }, (_, i) => i + 1),
      gameOpts: Object.assign({ matchFormat: 'nassau', holeVal: 2, matchPressVal: 2 }, o) }));
    return call('calcMatchMoney');
  };
  assertEqual(money(9, { matchFront: 5, matchBack: 5, matchOverall: 5 }), [5, -5],
    'nine holes: a $5 match pays $5, not $10 — back and overall are eighteen-hole bets');
  assertEqual(money(9, { matchFront: 0, matchBack: 0, matchOverall: 5 }), [0, 0],
    'nine holes: an overall stake on its own settles nothing');
  assertEqual(money(18, { matchFront: 5, matchBack: 5, matchOverall: 5 }), [15, -15],
    'eighteen holes is unchanged: front, back and overall each settle');
})();

console.log('Stableford: money is the pairwise zero-sum differential of net Stableford points x $/point');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }],
  gameType: 'stableford',
  holeCount: 1,
  pars: [4, ...Array(17).fill(4)],
  scores: scoresFor([[2], [5]]), // A: net -2 vs par -> 5 pts (eagle); B: net +1 -> -1 pt (bogey)
  gameOpts: { ptVal: 2 },
}));
assertEqual(call('calcStablefordMoney'), [12, -12], 'A (5 pts) vs B (-1 pt): (5-(-1))*$2 = $12 zero-sum');

console.log('Banker: the first hole has no default banker — the user must choose one, and it drives that hole from the chosen card');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }, { name: 'C', hdcp: 0 }],
  gameType: 'banker',
  holeCount: 1,
  scores: scoresFor([[4], [5], [5]]),
  gameOpts: { bankerVal: 2 },
}));
assertEqual(call('bankerForHole', 0), null, 'hole 1 has no banker until the user picks one (no silent default to the first player)');
assertEqual(call('bankerPickMissing', 0), true, 'bankerPickMissing flags hole 1 when nobody has been chosen to bank');
assertEqual(call('calcBankerMoney'), [0, 0, 0], 'with no first-hole banker chosen, the hole pays nothing');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }, { name: 'C', hdcp: 0 }],
  gameType: 'banker',
  holeCount: 1,
  scores: scoresFor([[4], [5], [5]]),
  bankerHoles: { 0: 2 }, // user chooses C to bank the first hole
  gameOpts: { bankerVal: 2 },
}));
assertEqual(call('bankerForHole', 0), 2, 'the chosen first-hole banker (C) is used');
assertEqual(call('calcBankerMoney'), [2, 0, -2], 'C banks: C(5) loses to A(4) [-2/+2] and ties B(5) [push] -> A +2, B 0, C -2');

console.log("Banker: hole 1's banker is the player who won the previous hole, not a fixed rotation");
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }, { name: 'C', hdcp: 0 }],
  gameType: 'banker',
  holeCount: 2,
  // Scores kept at par-or-worse so no birdie/eagle factor muddies the rotation check.
  // Hole 0 banker = A (chosen first): A(4) beats B(5) and C(6) -> A +2, B -1, C -1
  // Hole 0 winner is A (unique low net), so Hole 1 banker = A again:
  //   A(5) loses to B(4) -> A -1, B +1; A(5) beats C(6) -> A +1, C -1
  scores: scoresFor([[4, 5], [5, 4], [6, 6]]),
  bankerHoles: { 0: 0 }, // user picks A to bank the first hole
  gameOpts: { bankerVal: 1 },
}));
assertEqual(call('calcBankerMoney'), [2, 0, -2], 'A stays banker on hole 1 because A won hole 0; A(+2, then 0) = +2, B(-1,+1)=0, C(-1,-1)=-2');

console.log('Banker: a manual per-hole override picks the banker regardless of who won last hole');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }, { name: 'C', hdcp: 0 }],
  gameType: 'banker',
  holeCount: 2,
  scores: scoresFor([[4, 5], [5, 4], [6, 6]]),
  bankerHoles: { 0: 0, 1: 1 }, // A banks hole 0; force B as banker on hole 1 even though A won hole 0
  gameOpts: { bankerVal: 1 },
}));
// Hole 0 banker = A: A +2, B -1, C -1. Hole 1 banker = B(4): beats A(5) and C(6) -> B +2, A -1, C -1
assertEqual(call('calcBankerMoney'), [1, 1, -2], 'override makes B the hole-1 banker: A(+2-1)=+1, B(-1+2)=+1, C(-1-1)=-2');

console.log('Banker: a tie against the banker pushes (no money moves for that pairing)');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }, { name: 'C', hdcp: 0 }],
  gameType: 'banker',
  holeCount: 1,
  // Hole 0 banker = A: A(4) ties B(4) -> push; A(4) beats C(5) -> A +2, C -2
  scores: scoresFor([[4], [4], [5]]),
  bankerHoles: { 0: 0 }, // A banks hole 0
  gameOpts: { bankerVal: 2 },
}));
assertEqual(call('calcBankerMoney'), [2, 0, -2], 'banker pushes the tie with B but collects $2 from C');

console.log('Banker press: a single player pressing the banker doubles only that heads-up match on the hole');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }, { name: 'C', hdcp: 0 }],
  gameType: 'banker',
  holeCount: 1,
  scores: scoresFor([[4], [5], [6]]), // banker A beats B and C
  bankerHoles: { 0: 0 },
  bankerPresses: { 0: { group: 0, units: { 1: 1 } } }, // B presses the banker (2x on A-vs-B only)
  gameOpts: { bankerVal: 2 },
}));
assertEqual(call('calcBankerMoney'), [6, -4, -2], 'A vs B is $4 (pressed 2x), A vs C stays $2 -> A +6, B -4, C -2');

console.log('Banker press: the banker pressing the group doubles every match on the hole');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }, { name: 'C', hdcp: 0 }],
  gameType: 'banker',
  holeCount: 1,
  scores: scoresFor([[4], [5], [6]]),
  bankerHoles: { 0: 0 },
  bankerPresses: { 0: { group: 1, units: {} } }, // banker presses everyone
  gameOpts: { bankerVal: 2 },
}));
assertEqual(call('calcBankerMoney'), [8, -4, -4], 'every match doubles to $4 -> A +8, B -4, C -4');

console.log('Banker press: presses are multiplicative — a player press and the banker group press on one match = 4x');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }, { name: 'C', hdcp: 0 }],
  gameType: 'banker',
  holeCount: 1,
  scores: scoresFor([[4], [5], [6]]), // A pars (no birdie factor); A beats B and C
  bankerHoles: { 0: 0 },
  bankerPresses: { 0: { group: 1, units: { 1: 1 } } }, // banker presses all (x2) + B presses (x2) -> A-vs-B is x4
  gameOpts: { bankerVal: 2 },
}));
assertEqual(call('calcBankerMoney'), [12, -8, -4], 'A vs B is $8 (4x: two presses double twice), A vs C is $4 (2x) -> A +12, B -8, C -4');
assertEqual(call('calcBankerMoney').reduce((a, b) => a + b, 0), 0, 'presses stay zero-sum');

console.log('Banker: the worked example — $5 base, player press -> $10, banker press -> $20, then a birdie -> $40 / eagle -> $60');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }],
  gameType: 'banker',
  holeCount: 1,
  pars: [4, ...Array(17).fill(4)],
  scores: scoresFor([[5], [3]]), // banker A(5 bogey); B birdies (3) and beats the banker
  bankerHoles: { 0: 0 },
  bankerPresses: { 0: { group: 1, units: { 1: 1 } } }, // B pressed + banker pressed -> x4
  gameOpts: { bankerVal: 5 },
}));
// $5 base x 4 (two presses) x 2 (B's birdie wins) = $40, paid by the banker to B
assertEqual(call('calcBankerMoney'), [-40, 40], 'two presses (x4) and a birdie (x2) on a $5 base = $40 to the winner');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }],
  gameType: 'banker',
  holeCount: 1,
  pars: [4, ...Array(17).fill(4)],
  scores: scoresFor([[5], [2]]), // same, but B makes an eagle (2)
  bankerHoles: { 0: 0 },
  bankerPresses: { 0: { group: 1, units: { 1: 1 } } },
  gameOpts: { bankerVal: 5 },
}));
// $5 base x 4 (two presses) x 3 (eagle) = $60
assertEqual(call('calcBankerMoney'), [-60, 60], 'two presses (x4) and an eagle (x3) on a $5 base = $60 to the winner');

console.log('Banker birdie/eagle: the match winner\'s gross score multiplies the bet — birdie x2, eagle x3');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }, { name: 'C', hdcp: 0 }],
  gameType: 'banker',
  holeCount: 1,
  pars: [4, ...Array(17).fill(4)],
  scores: scoresFor([[3], [5], [6]]), // banker A makes a gross birdie (3 on a par 4) and wins both matches
  bankerHoles: { 0: 0 },
  gameOpts: { bankerVal: 2 },
}));
assertEqual(call('calcBankerMoney'), [8, -4, -4], 'A birdies: each match doubles to $4 -> A +8, B -4, C -4');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }, { name: 'C', hdcp: 0 }],
  gameType: 'banker',
  holeCount: 1,
  pars: [4, ...Array(17).fill(4)],
  scores: scoresFor([[2], [5], [6]]), // banker A makes a gross eagle (2 on a par 4)
  bankerHoles: { 0: 0 },
  gameOpts: { bankerVal: 2 },
}));
assertEqual(call('calcBankerMoney'), [12, -6, -6], 'A eagles: each match triples to $6 -> A +12, B -6, C -6');

console.log('Banker birdie: the multiplier follows the match WINNER, so an opponent who beats the banker with a birdie doubles their own win');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }, { name: 'C', hdcp: 0 }],
  gameType: 'banker',
  holeCount: 1,
  pars: [4, ...Array(17).fill(4)],
  scores: scoresFor([[5], [3], [6]]), // banker A(5). B(3) birdies and beats A; C(6) loses to A
  bankerHoles: { 0: 0 },
  gameOpts: { bankerVal: 2 },
}));
// A vs B: B wins with a birdie -> $4 to B; A vs C: A wins with a bogey (no factor) -> $2 to A
assertEqual(call('calcBankerMoney'), [-2, 4, -2], 'B birdies to beat the banker for $4; A beats C for $2 -> A -2, B +4, C -2');

console.log('Banker birdie x press: score factor and press factor multiply together');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }, { name: 'C', hdcp: 0 }],
  gameType: 'banker',
  holeCount: 1,
  pars: [4, ...Array(17).fill(4)],
  scores: scoresFor([[3], [5], [6]]), // banker A birdies (x2)
  bankerHoles: { 0: 0 },
  bankerPresses: { 0: { group: 0, units: { 1: 1 } } }, // B presses (x2 on that match)
  gameOpts: { bankerVal: 2 },
}));
// A vs B: birdie(2) x press(2) = 4x -> $8; A vs C: birdie(2) x 1 = 2x -> $4
assertEqual(call('calcBankerMoney'), [12, -8, -4], 'birdie x press multiply: A vs B is $8 (4x), A vs C is $4 (2x) -> A +12, B -8, C -4');

console.log("Banker birdie: the bet doubles when EITHER side makes it — even a gross birdie by the player who loses the match on net");
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 19 }],
  gameType: 'banker',
  holeCount: 1,
  handicapMode: 'full', // B plays off 19 -> two strokes on the index-1 hole
  pars: [4, ...Array(17).fill(4)],
  scores: scoresFor([[3], [4]]), // banker A makes a gross birdie (3) but B (gross 4, net 2) wins the hole
  bankerHoles: { 0: 0 },
  gameOpts: { bankerVal: 2 },
}));
// A's gross birdie doubles the bet even though A loses the match: B wins $2 x 2 = $4
assertEqual(call('calcBankerMoney'), [-4, 4], "the banker's gross birdie doubles the bet (x2) though B wins on net -> B +4, A -4");

console.log('Banker (2v2v2 teams): banker team plays best-ball vs each other team; the swing splits within each team');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }, { name: 'C', hdcp: 0 }, { name: 'D', hdcp: 0 }, { name: 'E', hdcp: 0 }, { name: 'F', hdcp: 0 }],
  gameType: 'banker',
  holeCount: 1,
  // Teams: [A,B]=best 4, [C,D]=best 5, [E,F]=best 6 (all par-or-worse, no score factor).
  // team0(4) beats team1(5) and team2(6) at $2/team; each side splits over its 2 members.
  scores: scoresFor([[4], [5], [5], [6], [6], [6]]),
  bankerHoles: { 0: 0 }, // team 0 (A&B) banks hole 0
  gameOpts: { bankerVal: 2, bankerTeams: true, bankerTeamRoster: [[0, 1], [2, 3], [4, 5]] },
}));
assertEqual(call('calcBankerMoney'), [2, 2, -1, -1, -1, -1], 'banker team A&B win $2 from each of the other two teams (=$4 split $2/each); each losing pair drops $1/player');

console.log('Banker: full 4-hole round settles to the exact per-player dollars, carrying the banker through a tied hole');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }, { name: 'C', hdcp: 0 }, { name: 'D', hdcp: 0 }],
  gameType: 'banker',
  holeCount: 4,
  gameOpts: { bankerVal: 2 },
  scores: scoresFor([
    [4, 5, 5, 6], // A
    [5, 4, 5, 5], // B
    [6, 6, 5, 7], // C
    [5, 7, 5, 8], // D
  ]),
  bankerHoles: { 0: 0 }, // user picks A to bank the first hole
  // Scores kept par-or-worse so no birdie/eagle factor; $2/hole per match.
  // Hole 0: banker A (chosen) beats B,C,D -> A +6, others -2 each
  // Hole 1: banker A (won hole 0). A(5) loses to B(4), beats C(6) & D(7) -> A +2, B +2, C -2, D -2
  // Hole 2: banker B (won hole 1). Everyone shoots 5 -> all push; hole is tied
  // Hole 3: banker carries to B (hole 2 tied). B(5) beats A(6), C(7) & D(8) -> A -2, B +6, C -2, D -2
  // Totals: A 6+2+0-2=6, B -2+2+0+6=6, C -2-2+0-2=-6, D -2-2+0-2=-6
}));
assertEqual(call('calcBankerMoney'), [6, 6, -6, -6], 'exact settle across 4 holes with a tied hole carrying the banker forward');
assertEqual(call('calcBankerMoney').reduce((a, b) => a + b, 0), 0, 'the 4-hole banker round is zero-sum');

console.log('Banker: money is driven by NET score — a handicap stroke pushes hole 0, and the banker (carried on the tie) wins hole 1 on net');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 1 }],
  gameType: 'banker',
  holeCount: 2,
  handicapMode: 'full', // playing hdcps [0,1]; B strokes on hole 0 (stroke index 1) only
  scores: scoresFor([[4, 4], [5, 5]]),
  bankerHoles: { 0: 0 }, // A banks hole 0
  gameOpts: { bankerVal: 2 },
  // Hole 0 (idx 1): A net 4, B net 5-1=4 -> tie, push. Banker A.
  // Hole 1 (idx 2): hole 0 tied so banker carries to A. A net 4, B net 5 (no stroke) -> A wins +2/-2
}));
assertEqual(call('calcBankerMoney'), [2, -2], 'gross would tie hole 1 too; net gives A the hole because B only gets a stroke on hole 0');

console.log('Skins: money formula pays skin-holders from the field proportional to $/skin (calcSkinsMoney)');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }, { name: 'C', hdcp: 0 }],
  holeCount: 3,
  scores: scoresFor([[3, 3, 5], [4, 4, 3], [5, 4, 5]]), // A wins skins on holes 0-1, B wins hole 2 -> skins=[2,1,0]
  gameOpts: { carry: false, skinVal: 5 },
}));
assertEqual(call('calcSkinsMoney'), [15, 0, -15], 'A (2 skins) nets $15, B (1 skin) breaks even, C (0 skins) pays $15 at $5/skin');

console.log('Security: esc() escapes HTML-significant characters, tolerates null/non-string input');
assertEqual(call('esc', '<img src=x onerror=alert(1)>'), '&lt;img src=x onerror=alert(1)&gt;', 'angle brackets are escaped so a payload cannot break out of innerHTML');
assertEqual(call('esc', `O'Brien "Ace" <script>`), 'O&#39;Brien &quot;Ace&quot; &lt;script&gt;', 'quotes and angle brackets are all escaped together');
assertEqual(call('esc', null), '', 'null coerces to an empty string instead of the literal "null"');
assertEqual(call('esc', undefined), '', 'undefined coerces to an empty string instead of the literal "undefined"');
assertEqual(call('esc', 42), '42', 'numbers are coerced to strings unchanged');

console.log('Reliability: safeParseJSON falls back gracefully instead of throwing on malformed storage');
assertEqual(call('safeParseJSON', '{"a":1}', []), { a: 1 }, 'valid JSON parses normally');
assertEqual(call('safeParseJSON', '{not json', []), [], 'malformed JSON returns the fallback instead of throwing');
assertEqual(call('safeParseJSON', null, {}), {}, 'null input (missing localStorage key) returns the fallback');

console.log('Reliability: mergeByName dedupes by case-insensitive name, first argument wins ties');
assertEqual(
  call('mergeByName', [{ name: 'Alice', hdcp: 5 }], [{ name: 'alice', hdcp: 99 }, { name: 'Bob', hdcp: 8 }]),
  [{ name: 'Alice', hdcp: 5 }, { name: 'Bob', hdcp: 8 }],
  'a case-insensitive name collision keeps the base array\'s entry, not the addition\'s'
);
assertEqual(call('mergeByName', [{ name: 'Alice' }], []), [{ name: 'Alice' }], 'an empty additions array leaves the base unchanged');
assertEqual(call('mergeByName', [], [{ name: 'Alice' }]), [{ name: 'Alice' }], 'an empty base array just adopts all additions');

console.log('Stableford: Quota variant subtracts each player\'s personal target before settling');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }],
  gameType: 'stableford',
  holeCount: 1,
  pars: [4, ...Array(17).fill(4)],
  scores: scoresFor([[2], [5]]), // A: 5 pts (eagle); B: -1 pt (bogey) -- same fixture as the non-quota test
  gameOpts: { ptVal: 2, quotaEnabled: true, quotas: [3, -2] }, // A needs 3 to break even, B needs -2
}));
// effective points: A = 5-3 = 2, B = -1-(-2) = 1 -> diff = 1, at $2/pt = $2 (vs $12 without quotas)
assertEqual(call('calcStablefordMoney'), [2, -2], 'quotas shrink the gap from $12 (no quota) to $2 once each player\'s target is subtracted');

console.log('Snake: whoever holds the snake on the chronologically-last 3-putt pays the pot');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }, { name: 'C', hdcp: 0 }],
  scores: { 0: {}, 1: {}, 2: {} },
  gameType: 'snake',
  holeCount: 6,
  gameOpts: { potVal: 10 },
}));
call('addBonus', 0, 1, 0); // A 3-putts hole 2
call('addBonus', 2, 4, 0); // C 3-putts hole 5 (later) -- C now holds the snake
assertEqual(call('calcSnakeMoney'), [10, 10, -20], 'C holds the snake (last 3-putt) and pays $10 to each of A and B');

console.log('Snake: no 3-putts at all means nobody owes anything');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }],
  scores: { 0: {}, 1: {} },
  gameType: 'snake',
  holeCount: 3,
  gameOpts: { potVal: 10 },
}));
assertEqual(call('calcSnakeMoney'), [0, 0], 'a snake-less round settles at zero for everyone');

// --- Overall is an eighteen-hole bet. On nine holes the front segment IS the
// whole round, so Front and Overall used to cover identical holes and a player
// who set three $5 bets had $10 change hands on one result, with the Back 9
// stake silently dropped. A $5 nine-hole match now pays $5. ---
console.log('Nassau: on nine holes only the match settles; Overall is eighteen-hole only');
(() => {
  const two = [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }];
  const money = (H, opts) => {
    const scores = {};
    for (let p = 0; p < 2; p++) { scores[p] = {}; for (let h = 0; h < H; h++) scores[p][h] = p === 0 ? 4 : 5; }
    loadState(freshStateLiteral({ players: two, scores, pars: Array(H).fill(4),
      hdcps: Array.from({ length: H }, (_, i) => i + 1), gameType: 'nassau', holeCount: H, holeStart: 0,
      handicapMode: 'none', gameOpts: Object.assign({ press: false, pressVal: 5, nassauTeams: false }, opts) }));
    return call('calcNassauMoney');
  };
  // A wins every hole, so each live segment pays its full stake.
  assertEqual(money(9, { front: 5, back: 5, overall: 5 }), [5, -5],
    'nine holes: a $5 match pays $5, not $10 — back and overall are eighteen-hole bets');
  assertEqual(money(9, { front: 5, back: 0, overall: 0 }), [5, -5],
    'nine holes: the match alone pays the same, so the other two stakes were dead weight');
  assertEqual(money(18, { front: 5, back: 5, overall: 5 }), [15, -15],
    'eighteen holes is unchanged: front, back and overall each settle');
  assertEqual(money(18, { front: 0, back: 0, overall: 5 }), [5, -5],
    'eighteen holes: overall still settles on its own');
  const labels = (H) => { money(H, { front: 5, back: 5, overall: 5 });
    return JSON.parse(vm.runInContext('JSON.stringify(state._nassauBets)', context)).map((b) => b.label); };
  assertEqual(labels(9), ['Match'], 'nine holes builds one segment, named Match rather than Front 9');
  assertEqual(labels(18), ['Front 9', 'Back 9', 'Overall'], 'eighteen holes still builds all three');
})();

console.log('Nassau: 2v2 team best-ball mode still settles correctly after extracting settleTeamSegment (regression)');
// Eighteen holes with only three scored: the point is that BOTH the front and
// the overall bet pay a winning team, and Overall is an eighteen-hole bet, so a
// short fixture would now exercise one segment instead of two.
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }, { name: 'C', hdcp: 0 }, { name: 'D', hdcp: 0 }],
  holeCount: 18,
  scores: scoresFor([
    [4, 5, 4], // team0 (A,B) best-ball per hole: 4, 5, 4
    [5, 5, 4],
    [5, 4, 5], // team1 (C,D) best-ball per hole: 5, 4, 5
    [5, 5, 5],
  ]),
  gameOpts: { front: 5, back: 0, overall: 3, press: false, nassauTeams: true, nassauTeamRoster: [[0, 1], [2, 3]] },
}));
assertEqual(call('calcNassauMoney'), [16, 16, -16, -16], 'team0 wins the hole-count 2-1 on both the front and overall bets ($5+$3 x2 members)');

console.log('Nassau: the 2v2 running-money detail names the whole leading team, not one member (Bug: dropped teammate)');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }, { name: 'C', hdcp: 0 }, { name: 'D', hdcp: 0 }],
  holeCount: 3,
  scores: scoresFor([
    [4, 5, 4],
    [5, 5, 4],
    [5, 4, 5],
    [5, 5, 5],
  ]),
  gameOpts: { front: 5, back: 0, overall: 3, press: false, nassauTeams: true, nassauTeamRoster: [[0, 1], [2, 3]] },
}));
call('calcNassauMoney'); // populates state._nassauBets that the detail view reads
const teamDetail = call('renderNassauDetail');
assertEqual(/A &amp; B|A & B/.test(teamDetail), true, 'team detail lists both winning-team members (A & B), not a lone player');
assertEqual(/>\s*A 1 UP\s*</.test(teamDetail), false, 'team detail no longer reports a single individual as the segment leader');

console.log('Sixes: rotating partners settle each 6-hole segment via the shared settleTeamSegment helper');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }, { name: 'C', hdcp: 0 }, { name: 'D', hdcp: 0 }],
  holeCount: 18,
  // Segment 1 (holes 0-5, pairing [A,B] vs [C,D]): A/B best-ball beats C/D every hole -> team0 wins
  // Segment 2 (holes 6-11, pairing [A,C] vs [B,D]): tie every hole -> no payout
  // Segment 3 (holes 12-17, pairing [A,D] vs [B,C]): B/C best-ball beats A/D every hole -> team1 wins
  scores: scoresFor([
    [3, 3, 3, 3, 3, 3, /*seg1 A*/ 4, 4, 4, 4, 4, 4, /*seg2 A*/ 5, 5, 5, 5, 5, 5 /*seg3 A*/],
    [3, 3, 3, 3, 3, 3, /*seg1 B*/ 5, 5, 5, 5, 5, 5, /*seg2 B*/ 3, 3, 3, 3, 3, 3 /*seg3 B*/],
    [5, 5, 5, 5, 5, 5, /*seg1 C*/ 5, 5, 5, 5, 5, 5, /*seg2 C*/ 3, 3, 3, 3, 3, 3 /*seg3 C*/],
    [5, 5, 5, 5, 5, 5, /*seg1 D*/ 4, 4, 4, 4, 4, 4, /*seg2 D*/ 5, 5, 5, 5, 5, 5 /*seg3 D*/],
  ]),
  gameOpts: { sixesVal: 10 },
}));
// seg1: [A,B] (best 3) beats [C,D] (best 5) every hole -> A,B each +10 per opponent = +20; C,D each -20
// seg2: [A,C] best=min(4,5)=4 vs [B,D] best=min(5,4)=4 -> tie every hole, no payout
// seg3: [A,D] best=min(5,5)=5 vs [B,C] best=min(3,3)=3 -> [B,C] wins, B,C each +20; A,D each -20
// totals: A = +20-20 = 0; B = +20+20 = 40; C = -20+20 = 0; D = -20-20 = -40
assertEqual(call('calcSixesMoney'), [0, 40, 0, -40], 'segment 1 goes to team A/B, segment 2 ties, segment 3 goes to team B/C');

// ===== Comprehensive money-conservation regression: every game/variant is zero-sum =====
console.log('Money conservation: every game and variant nets to zero (money is only transferred, never created/destroyed)');
const _P2 = [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }];
const _P3 = [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }, { name: 'C', hdcp: 0 }];
const _P4 = [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }, { name: 'C', hdcp: 0 }, { name: 'D', hdcp: 0 }];
function assertZeroSum(fnName, msg) {
  const r = call(fnName), s = r.reduce((x, y) => x + y, 0);
  if (Math.abs(s) < 1e-9) { pass++; console.log(`  ok - ${msg} nets to zero  [${r.join(', ')}]`); }
  else { fail++; console.log(`  FAIL - ${msg} sum=${s} not zero  [${r.join(', ')}]`); }
}

loadState(freshStateLiteral({ players: _P4, gameType: 'wolf', holeCount: 1, scores: scoresFor([[3], [4], [5], [5]]), wolfHoles: { 0: { wolf: 0, partners: [1], hammers: 0 } }, gameOpts: { wolfVal: 1 } }));
assertZeroSum('calcWolfMoney', 'Wolf (partner pick)');
loadState(freshStateLiteral({ players: _P4, gameType: 'wolf', holeCount: 1, scores: scoresFor([[3], [5], [5], [5]]), wolfHoles: { 0: { wolf: 0, partners: [], hammers: 0 } }, gameOpts: { wolfVal: 1, lone2x: true } }));
assertZeroSum('calcWolfMoney', 'Wolf (lone wolf 2x)');
loadState(freshStateLiteral({ players: _P4, gameType: 'wolf', holeCount: 1, scores: scoresFor([[3], [5], [5], [5]]), wolfHoles: { 0: { wolf: 0, partners: [], shuck: 0, hammers: 2 } }, gameOpts: { wolfVal: 1 } }));
assertZeroSum('calcWolfMoney', 'Wolf (shuck + 2 hammers)');

// --- Wolf teams: every player stakes the same point amount; there is no doubling for the
// smaller team. base = wolfVal x hammer/blind/birdie (or the Home Screen wolfTeamVal/fieldVal
// when set). Losers pay their stake; the winners split the pot in whole dollars (odd dollar
// goes to the lowest-index winners). Balanced teams => +/-point per player. ---
console.log('Wolf: balanced holes = the point; uneven holes stake the point with no smaller-team doubling (calcWolfMoney)');
const _W5 = [..._P4, { name: 'E', hdcp: 0 }];
const _W6 = [..._W5, { name: 'F', hdcp: 0 }];
const _W7 = [..._W6, { name: 'G', hdcp: 0 }];
const _W8 = [..._W7, { name: 'H', hdcp: 0 }];
function assertWolf(expected, msg) {
  const r = call('calcWolfMoney');
  const same = Array.isArray(r) && r.length === expected.length && r.every((v, i) => Math.abs(v - expected[i]) < 1e-9);
  const whole = r.every((v) => Number.isInteger(v));
  if (same && whole) { pass++; console.log(`  ok - ${msg}  [${r.join(', ')}]`); }
  else { fail++; console.log(`  FAIL - ${msg}${whole ? '' : ' (non-integer payout!)'}\n    expected: ${JSON.stringify(expected)}\n    actual:   ${JSON.stringify(r)}`); }
}
// 5-player 2v3: wolf(0)+partner(1) vs field(2,3,4).
// three (majority) lose -> each pays the base $1; the winning pair splits the $3 pot -> +2/+1.
loadState(freshStateLiteral({ players: _W5, gameType: 'wolf', holeCount: 1, scores: scoresFor([[4], [4], [5], [5], [5]]), wolfHoles: { 0: { wolf: 0, partners: [1], hammers: 0 } }, gameOpts: { wolfVal: 1 } }));
assertWolf([2, 1, -1, -1, -1], '5p 2v3: three lose -> each pays base $1; winning pair splits the $3 pot (+2/+1)');
// pair (outnumbered) lose -> each pays the point $1 (no doubling); the three split the $2 pot -> +1/+1/+0.
loadState(freshStateLiteral({ players: _W5, gameType: 'wolf', holeCount: 1, scores: scoresFor([[5], [5], [4], [4], [4]]), wolfHoles: { 0: { wolf: 0, partners: [1], hammers: 0 } }, gameOpts: { wolfVal: 1 } }));
assertWolf([-1, -1, 1, 1, 0], '5p 2v3: pair lose -> each pays the point $1 (no doubling); the three split the $2 pot');
// $5 point, pair wins: the three each pay the base $5; the pair split the $15 pot -> +8/+7.
loadState(freshStateLiteral({ players: _W5, gameType: 'wolf', holeCount: 1, scores: scoresFor([[4], [4], [5], [5], [5]]), wolfHoles: { 0: { wolf: 0, partners: [1], hammers: 0 } }, gameOpts: { wolfVal: 5 } }));
assertWolf([8, 7, -5, -5, -5], '5p 2v3 $5: three each -$5 (base); winning pair splits $15 -> +8/+7');
// $5 point, pair loses: the pair each pay the point $5 (no doubling); the three split the $10 pot -> +4/+3/+3.
loadState(freshStateLiteral({ players: _W5, gameType: 'wolf', holeCount: 1, scores: scoresFor([[5], [5], [4], [4], [4]]), wolfHoles: { 0: { wolf: 0, partners: [1], hammers: 0 } }, gameOpts: { wolfVal: 5 } }));
assertWolf([-5, -5, 4, 3, 3], '5p 2v3 $5: pair each -$5 (no doubling); the three split $10 -> +4/+3/+3');
// Blind pick (x2) scales the base: three each -$2, pair split the $6 pot -> +3/+3.
loadState(freshStateLiteral({ players: _W5, gameType: 'wolf', holeCount: 1, scores: scoresFor([[4], [4], [5], [5], [5]]), wolfHoles: { 0: { wolf: 0, partners: [1], blindPick: true, hammers: 0 } }, gameOpts: { wolfVal: 1 } }));
assertWolf([3, 3, -2, -2, -2], '5p 2v3 blind pick: base x2');
// One hammer (x2) scales the base.
loadState(freshStateLiteral({ players: _W5, gameType: 'wolf', holeCount: 1, scores: scoresFor([[4], [4], [5], [5], [5]]), wolfHoles: { 0: { wolf: 0, partners: [1], hammers: 1 } }, gameOpts: { wolfVal: 1 } }));
assertWolf([3, 3, -2, -2, -2], '5p 2v3 one hammer: base x2');
// Birdie (x2) on the winning pair.
loadState(freshStateLiteral({ players: _W5, gameType: 'wolf', holeCount: 1, scores: scoresFor([[3], [4], [5], [5], [5]]), wolfHoles: { 0: { wolf: 0, partners: [1], hammers: 0 } }, gameOpts: { wolfVal: 1 } }));
assertWolf([3, 3, -2, -2, -2], '5p 2v3 birdie win: base x2');
// 6-player balanced 3v3 -> each player wins/loses the point (no doubling).
loadState(freshStateLiteral({ players: _W6, gameType: 'wolf', holeCount: 1, scores: scoresFor([[4], [4], [4], [5], [5], [5]]), wolfHoles: { 0: { wolf: 0, partners: [1, 2], hammers: 0 } }, gameOpts: { wolfVal: 1 } }));
assertWolf([1, 1, 1, -1, -1, -1], '6p 3v3 balanced: each player wins/loses the point');
// 6-player 2v4: four each -$1 (base); pair split the $4 pot -> +2/+2 (divides evenly).
loadState(freshStateLiteral({ players: _W6, gameType: 'wolf', holeCount: 1, scores: scoresFor([[4], [4], [5], [5], [5], [5]]), wolfHoles: { 0: { wolf: 0, partners: [1], hammers: 0 } }, gameOpts: { wolfVal: 1 } }));
assertWolf([2, 2, -1, -1, -1, -1], '6p 2v4: four each -$1; pair split the $4 pot -> +2/+2');
// 7-player 3v4 and 8-player 3v5 (odd dollar to the lowest-index winners).
loadState(freshStateLiteral({ players: _W7, gameType: 'wolf', holeCount: 1, scores: scoresFor([[4], [4], [4], [5], [5], [5], [5]]), wolfHoles: { 0: { wolf: 0, partners: [1, 2], hammers: 0 } }, gameOpts: { wolfVal: 1 } }));
assertWolf([2, 1, 1, -1, -1, -1, -1], '7p 3v4: four each -$1; trio split the $4 pot -> +2/+1/+1');
assertZeroSum('calcWolfMoney', 'Wolf 7p 3v4');
loadState(freshStateLiteral({ players: _W8, gameType: 'wolf', holeCount: 1, scores: scoresFor([[4], [4], [4], [5], [5], [5], [5], [5]]), wolfHoles: { 0: { wolf: 0, partners: [1, 2], hammers: 0 } }, gameOpts: { wolfVal: 1 } }));
assertWolf([2, 2, 1, -1, -1, -1, -1, -1], '8p 3v5: five each -$1; trio split the $5 pot -> +2/+2/+1');
assertZeroSum('calcWolfMoney', 'Wolf 8p 3v5');

// --- Concede: a team can give up the hole; the other team wins at the current
// stakes (blind/lone/hammer multipliers apply, but no birdie/eagle bonus), and
// the payout is awarded even when no scores have been entered for the hole. ---
console.log('Wolf: a team can concede the hole and the other team is paid without needing scores (calcWolfMoney)');
// 4p 2v2, wolf pack concedes with NO scores entered -> field wins the point.
loadState(freshStateLiteral({ players: _P4, gameType: 'wolf', holeCount: 1, scores: {}, wolfHoles: { 0: { wolf: 0, partners: [1], hammers: 0, conceded: 'wolf' } }, gameOpts: { wolfVal: 1 } }));
assertWolf([-1, -1, 1, 1], '4p 2v2 wolf concedes (no scores): pack pays the point, field wins');
// 4p 2v2, field concedes -> wolf pack wins the point.
loadState(freshStateLiteral({ players: _P4, gameType: 'wolf', holeCount: 1, scores: {}, wolfHoles: { 0: { wolf: 0, partners: [1], hammers: 0, conceded: 'sheep' } }, gameOpts: { wolfVal: 1 } }));
assertWolf([1, 1, -1, -1], '4p 2v2 field concedes: pack wins the point');
// Hammer multiplier still applies to a conceded hole (1 hammer = 2x).
loadState(freshStateLiteral({ players: _P4, gameType: 'wolf', holeCount: 1, scores: {}, wolfHoles: { 0: { wolf: 0, partners: [1], hammers: 1, conceded: 'wolf' } }, gameOpts: { wolfVal: 1 } }));
assertWolf([-2, -2, 2, 2], '4p 2v2 wolf concedes with 1 hammer: stakes doubled');
// Lone wolf concedes (lone2x) -> lone pays each of the 3 opponents at 2x base.
loadState(freshStateLiteral({ players: _P4, gameType: 'wolf', holeCount: 1, scores: {}, wolfHoles: { 0: { wolf: 0, partners: [], hammers: 0, conceded: 'wolf' } }, gameOpts: { wolfVal: 1, lone2x: true } }));
assertWolf([-6, 2, 2, 2], 'lone wolf concedes at 2x: pays 2 to each of the 3 field players');
// Shuck concede: the shucker concedes and pays every opponent at the 2x shuck stake.
loadState(freshStateLiteral({ players: _P4, gameType: 'wolf', holeCount: 1, scores: {}, wolfHoles: { 0: { wolf: 0, partners: [], shuck: 0, hammers: 0, conceded: 'wolf' } }, gameOpts: { wolfVal: 1 } }));
assertWolf([-6, 2, 2, 2], 'shuck concede: shucker pays 2 to each of the 3 opponents');
// 5p 2v3 concede uses the point amount with no smaller-team doubling (pair concedes -> pays $1 each).
loadState(freshStateLiteral({ players: _W5, gameType: 'wolf', holeCount: 1, scores: {}, wolfHoles: { 0: { wolf: 0, partners: [1], hammers: 0, conceded: 'wolf' } }, gameOpts: { wolfVal: 1 } }));
assertWolf([-1, -1, 1, 1, 0], '5p 2v3 pair concedes: pair pays the point $1 (no doubling), the three split the pot');
assertZeroSum('calcWolfMoney', 'Wolf concede zero-sum (5p 2v3)');
// A conceded field (majority) still stakes the base $1 each while the pair splits the pot.
loadState(freshStateLiteral({ players: _W5, gameType: 'wolf', holeCount: 1, scores: {}, wolfHoles: { 0: { wolf: 0, partners: [1], hammers: 0, conceded: 'sheep' } }, gameOpts: { wolfVal: 1 } }));
assertWolf([2, 1, -1, -1, -1], '5p 2v3 field concedes: three each pay $1, winning pair splits the $3 pot');

// --- A betting hole needs somebody on both sides of it. -------------------
// With a two-player roster the wolf can take the only opponent as partner,
// which leaves the field empty. Scoring such a hole paid nobody (harmless),
// but CONCEDING it charged both players with nobody to collect -- $10 simply
// destroyed on a 2-player $5 hole. The fixed-pairs code paths already guarded
// an empty field; the ordinary ones did not.
console.log('Wolf: a hole with an empty side settles nothing (calcWolfMoney)');
(() => {
  const one = { holeCount: 1, handicapMode: 'none', pars: Array(18).fill(4),
    hdcps: Array.from({ length: 18 }, (_, i) => i + 1), gameType: 'wolf' };
  [['conceded', { wolf: 0, partners: [1], hammers: 0, conceded: 'wolf' }],
   ['conceded by field', { wolf: 0, partners: [1], hammers: 0, conceded: 'field' }],
   ['scored', { wolf: 0, partners: [1], hammers: 0 }]].forEach(([label, wh]) => {
    loadState(freshStateLiteral(Object.assign({}, one, { players: _P2,
      scores: scoresFor([[4], [5]]), wolfHoles: { 0: wh }, gameOpts: { wolfVal: 5 } })));
    const r = call('calcWolfMoney'), sum = r.reduce((a, b) => a + b, 0);
    if (Math.abs(sum) < 1e-9) { pass++; console.log(`  ok - 2p wolf+partner, ${label}: nets to zero  [${r.join(', ')}]`); }
    else { fail++; console.log(`  FAIL - 2p wolf+partner, ${label}: sum=${sum}  [${r.join(', ')}]`); }
  });
})();

// --- Vegas needs four seats. ----------------------------------------------
// The team pairing defaults to [[0,1],[2,3]]. On a shorter roster those
// missing seats made every combined number NaN, which spread to every payout
// and was persisted, and writing a[2]/a[3] grew the result past the roster.
// Setup refuses a Vegas round without exactly four players, but a stored round
// whose roster no longer matches still reaches the calculator.
console.log('Vegas: a roster that does not cover both teams settles nothing (calcVegasMoney)');
[2, 3].forEach((n) => {
  const players = Array.from({ length: n }, (_, i) => ({ name: String.fromCharCode(65 + i), hdcp: 0 }));
  loadState(freshStateLiteral({ players, gameType: 'vegas', holeCount: 1, handicapMode: 'none',
    pars: Array(18).fill(4), hdcps: Array.from({ length: 18 }, (_, i) => i + 1),
    scores: scoresFor(players.map((_, i) => [4 + i])), gameOpts: { vegasVal: 1 } }));
  const r = call('calcVegasMoney');
  const ok = r.length === n && r.every((v) => Number.isFinite(v)) && Math.abs(r.reduce((a, b) => a + b, 0)) < 1e-9;
  if (ok) { pass++; console.log(`  ok - ${n} players: finite, roster-sized, nets to zero  [${r.join(', ')}]`); }
  else { fail++; console.log(`  FAIL - ${n} players: [${r.join(', ')}] (length ${r.length}, expected ${n})`); }
});

// --- Nassau automatic presses fire once per 2-down event, not once per hole. ---
// A press starts one new bet for the rest of the segment when a player goes 2
// down. The trigger used to be level-based, so a player who merely STAYED 2
// down minted a fresh press every remaining hole, and two players down on the
// same hole pushed two identical segments that each settled. A $5 Nassau with
// $5 presses produced $375 of action against a $30 base. It stays zero-sum
// either way -- the bug is that nobody agreed to those stakes.
console.log('Nassau: an automatic press fires once per 2-down event (calcNassauMoney)');
(() => {
  const nine = { holeCount: 9, holeStart: 0, handicapMode: 'none',
    pars: Array(18).fill(4), hdcps: Array.from({ length: 18 }, (_, i) => i + 1) };
  // A pars every hole; B bogeys; C and D double. Everyone trails A by 2+.
  const cards = scoresFor([Array(9).fill(4), Array(9).fill(5), Array(9).fill(6), Array(9).fill(6)]);
  const run = (press) => {
    loadState(freshStateLiteral(Object.assign({}, nine, { players: _P4, gameType: 'nassau',
      scores: cards, gameOpts: { front: 5, back: 5, overall: 5, press, pressVal: 5 } })));
    return call('calcNassauMoney');
  };
  const off = run(false), on = run(true);
  const sum = on.reduce((a, b) => a + b, 0);
  const added = on[0] - off[0];
  // Count the press bets rather than compare dollars. The bug this guards is
  // "a press re-fires every hole you stay 2 down", which is a statement about
  // how many bets exist, so assert that directly. The old bound compared the
  // press total against the base, which quietly depended on a nine-hole round
  // charging both Front and Overall for the same nine holes -- once Overall
  // became eighteen-hole-only the base halved and the bound broke, though the
  // presses themselves never changed.
  const presses = JSON.parse(vm.runInContext('JSON.stringify(state._nassauBets)', context)).filter((b) => b.isPress);
  if (Math.abs(sum) < 1e-9) { pass++; console.log(`  ok - pressed Nassau still nets to zero  [${on.join(', ')}]`); }
  else { fail++; console.log(`  FAIL - pressed Nassau sum=${sum}  [${on.join(', ')}]`); }
  // Three players trail A, so at most three presses can ever open. The
  // avalanche opened one per player per remaining hole (~$345 of action).
  if (presses.length <= _P4.length - 1) { pass++; console.log(`  ok - ${presses.length} presses opened on a 9-hole front, one per 2-down event (was one per hole)`); }
  else { fail++; console.log(`  FAIL - ${presses.length} press bets opened, more than one per player - per-hole re-trigger is back`); }
  if (added === presses.length * off[0]) { pass++; console.log(`  ok - presses add $${added}: ${presses.length} x the $${off[0]} base match`); }
  else { fail++; console.log(`  FAIL - presses added $${added}, not ${presses.length} x the $${off[0]} base`); }
})();

// --- Fractional stakes must not invent money. The uneven split pays in whole
// dollars while the pot is whole dollars (asserted above), but the stake inputs
// take decimals -- $2.50/point is an ordinary bet. The split used to floor the
// pot to dollars and then treat the leftover DOLLARS as a COUNT of winners, so
// 2 winners over 3 losers at $2.50 paid out $8 against $7.50 collected: fifty
// cents conjured on every uneven hole, all round. A fractional pot splits in
// cents instead, and stays exactly zero-sum. ---
console.log('Wolf: uneven teams stay zero-sum on fractional stakes (no money invented)');
[
  [2.5, '2.50'], [1.5, '1.50'], [3.33, '3.33'], [0.25, '0.25'], [7.5, '7.50'],
].forEach(([val, label]) => {
  // 5 players, 2v3: three losers pay `val` each, the winning pair split the pot.
  loadState(freshStateLiteral({ players: _W5, gameType: 'wolf', holeCount: 1, scores: scoresFor([[3], [4], [5], [5], [5]]), wolfHoles: { 0: { wolf: 0, partners: [1], hammers: 0 } }, gameOpts: { wolfVal: val } }));
  const r = call('calcWolfMoney'), sum = r.reduce((x, y) => x + y, 0);
  if (Math.abs(sum) < 1e-9) { pass++; console.log(`  ok - $${label}/point 2v3 nets to zero  [${r.join(', ')}]`); }
  else { fail++; console.log(`  FAIL - $${label}/point 2v3 sum=${sum} not zero  [${r.join(', ')}]`); }
});

// --- B-011: equal teams pay every winner exactly the stake, on any stake. The
// split used to pick its unit from the POT: whole pot -> whole dollars. On a
// $1.50 2v2 the pot is $3, so the partners got +2/+1 instead of +1.50 each, and
// which partner got the extra dollar depended on seat order. The unit now comes
// from the per-player stake: a whole-dollar stake still splits in whole dollars
// (the 2v3 tests above are unchanged), a fractional stake splits in cents. ---
console.log('Wolf: equal teams pay each winner exactly the stake on fractional stakes (B-011)');
function assertWolfExact(expected, msg) {
  const r = call('calcWolfMoney');
  const same = Array.isArray(r) && r.length === expected.length && r.every((v, i) => Math.abs(v - expected[i]) < 1e-9);
  const sum = r.reduce((x, y) => x + y, 0);
  if (same && Math.abs(sum) < 1e-9) { pass++; console.log(`  ok - ${msg}  [${r.join(', ')}]`); }
  else { fail++; console.log(`  FAIL - ${msg} (sum ${sum})\n    expected: ${JSON.stringify(expected)}\n    actual:   ${JSON.stringify(r)}`); }
}
[[1.5, '1.50'], [2.5, '2.50']].forEach(([val, label]) => {
  const opts = { wolfVal: val };
  // Scored: wolf(0)+partner(1) beat the field (2,3), then the field wins.
  loadState(freshStateLiteral({ players: _P4, gameType: 'wolf', holeCount: 1, handicapMode: 'none', scores: scoresFor([[4], [5], [5], [5]]), wolfHoles: { 0: { wolf: 0, partners: [1], hammers: 0 } }, gameOpts: opts }));
  assertWolfExact([val, val, -val, -val], `$${label} 2v2 scored, wolf pack wins: each partner +$${label}`);
  loadState(freshStateLiteral({ players: _P4, gameType: 'wolf', holeCount: 1, handicapMode: 'none', scores: scoresFor([[5], [5], [4], [5]]), wolfHoles: { 0: { wolf: 0, partners: [1], hammers: 0 } }, gameOpts: opts }));
  assertWolfExact([-val, -val, val, val], `$${label} 2v2 scored, field wins: each field player +$${label}`);
  // Seats swapped: wolf(3)+partner(1) vs field(0,2). Same money per player, whatever the seats.
  loadState(freshStateLiteral({ players: _P4, gameType: 'wolf', holeCount: 1, handicapMode: 'none', scores: scoresFor([[5], [5], [5], [4]]), wolfHoles: { 0: { wolf: 3, partners: [1], hammers: 0 } }, gameOpts: opts }));
  assertWolfExact([-val, val, -val, val], `$${label} 2v2 scored, other seats: wolf pack +$${label} each`);
  loadState(freshStateLiteral({ players: _P4, gameType: 'wolf', holeCount: 1, handicapMode: 'none', scores: scoresFor([[4], [5], [5], [5]]), wolfHoles: { 0: { wolf: 3, partners: [1], hammers: 0 } }, gameOpts: opts }));
  assertWolfExact([val, -val, val, -val], `$${label} 2v2 scored, other seats: field +$${label} each`);
  // Conceded: the field concedes (wolf pack wins), then the wolf pack concedes.
  loadState(freshStateLiteral({ players: _P4, gameType: 'wolf', holeCount: 1, scores: {}, wolfHoles: { 0: { wolf: 0, partners: [1], hammers: 0, conceded: 'sheep' } }, gameOpts: opts }));
  assertWolfExact([val, val, -val, -val], `$${label} 2v2 field concedes: each partner +$${label}`);
  loadState(freshStateLiteral({ players: _P4, gameType: 'wolf', holeCount: 1, scores: {}, wolfHoles: { 0: { wolf: 0, partners: [1], hammers: 0, conceded: 'wolf' } }, gameOpts: opts }));
  assertWolfExact([-val, -val, val, val], `$${label} 2v2 wolf pack concedes: each field player +$${label}`);
});
// Bigger equal teams: 8 players 4v4 at $0.75 make a $3 pot, which used to split +1/+1/+1/0.
loadState(freshStateLiteral({ players: _W8, gameType: 'wolf', holeCount: 1, handicapMode: 'none', scores: scoresFor([[4], [5], [5], [5], [5], [5], [5], [5]]), wolfHoles: { 0: { wolf: 0, partners: [1, 2, 3], hammers: 0 } }, gameOpts: { wolfVal: 0.75 } }));
assertWolfExact([0.75, 0.75, 0.75, 0.75, -0.75, -0.75, -0.75, -0.75], '$0.75 4v4 scored: each winner +$0.75 (was +1/+1/+1/0)');
loadState(freshStateLiteral({ players: _W8, gameType: 'wolf', holeCount: 1, scores: {}, wolfHoles: { 0: { wolf: 0, partners: [1, 2, 3], hammers: 0, conceded: 'wolf' } }, gameOpts: { wolfVal: 0.75 } }));
assertWolfExact([-0.75, -0.75, -0.75, -0.75, 0.75, 0.75, 0.75, 0.75], '$0.75 4v4 wolf pack concedes: each field player +$0.75');
// A multiplier that lands the stake on whole dollars splits in whole dollars: $1.50 birdie = $3 each.
loadState(freshStateLiteral({ players: _P4, gameType: 'wolf', holeCount: 1, handicapMode: 'none', scores: scoresFor([[3], [5], [5], [5]]), wolfHoles: { 0: { wolf: 0, partners: [1], hammers: 0 } }, gameOpts: { wolfVal: 1.5 } }));
assertWolfExact([3, 3, -3, -3], '$1.50 2v2 birdie (x2): $3 each way');
// Fractional uneven teams split in cents, odd cent to the lowest-index winners.
// 5p 2v3 at $2.50, pair loses: $5 pot over three -> +1.67/+1.67/+1.66 (was +2/+2/+1).
loadState(freshStateLiteral({ players: _W5, gameType: 'wolf', holeCount: 1, handicapMode: 'none', scores: scoresFor([[5], [5], [4], [5], [5]]), wolfHoles: { 0: { wolf: 0, partners: [1], hammers: 0 } }, gameOpts: { wolfVal: 2.5 } }));
assertWolfExact([-2.5, -2.5, 1.67, 1.67, 1.66], '$2.50 5p 2v3 pair loses: $5 pot splits in cents +1.67/+1.67/+1.66');
loadState(freshStateLiteral({ players: _W5, gameType: 'wolf', holeCount: 1, scores: {}, wolfHoles: { 0: { wolf: 0, partners: [1], hammers: 0, conceded: 'wolf' } }, gameOpts: { wolfVal: 2.5 } }));
assertWolfExact([-2.5, -2.5, 1.67, 1.67, 1.66], '$2.50 5p 2v3 pair concedes: same cent split');
// Pair wins at $2.50: $7.50 pot over two -> +3.75 each (unchanged: the pot was already fractional).
loadState(freshStateLiteral({ players: _W5, gameType: 'wolf', holeCount: 1, handicapMode: 'none', scores: scoresFor([[4], [5], [5], [5], [5]]), wolfHoles: { 0: { wolf: 0, partners: [1], hammers: 0 } }, gameOpts: { wolfVal: 2.5 } }));
assertWolfExact([3.75, 3.75, -2.5, -2.5, -2.5], '$2.50 5p 2v3 pair wins: $7.50 pot -> +3.75 each');
// Configured fractional smaller-team stake: wolfTeamVal $2.50, pair loses -> $5 pot in cents.
loadState(freshStateLiteral({ players: _W5, gameType: 'wolf', holeCount: 1, handicapMode: 'none', scores: scoresFor([[5], [5], [4], [5], [5]]), wolfHoles: { 0: { wolf: 0, partners: [1], hammers: 0 } }, gameOpts: { wolfVal: 1, wolfTeamVal: 2.5, fieldVal: 2 } }));
assertWolfExact([-2.5, -2.5, 1.67, 1.67, 1.66], 'wolfTeamVal $2.50 5p 2v3 pair loses: $5 pot splits in cents');
// Audit (B-011): a fractional stake whose POT is whole used to pay some winners $1 and others $0.
// 6p 2v4, wolfTeamVal $0.50, pair loses at par: pot 2 x 0.50 = $1.00 over 4 -> +0.25 each (was +1/0/0/0).
loadState(freshStateLiteral({ players: _W6, gameType: 'wolf', holeCount: 1, handicapMode: 'none', scores: scoresFor([[5], [5], [4], [5], [5], [5]]), wolfHoles: { 0: { wolf: 0, partners: [1], hammers: 0 } }, gameOpts: { wolfVal: 2, wolfTeamVal: 0.5, fieldVal: 1 } }));
assertWolfExact([-0.5, -0.5, 0.25, 0.25, 0.25, 0.25], 'audit: wolfTeamVal $0.50 6p 2v4 pair loses: $1 pot -> +0.25 x4 (was +1/0/0/0)');
// 8p 2v6 blind pick (2x) at $0.75, pair loses at par: stake 1.50, pot $3.00 over 6 -> +0.50 each (was +1/+1/+1/0/0/0).
loadState(freshStateLiteral({ players: _W8, gameType: 'wolf', holeCount: 1, handicapMode: 'none', scores: scoresFor([[5], [5], [4], [5], [5], [5], [5], [5]]), wolfHoles: { 0: { wolf: 0, partners: [1], blindPick: true, hammers: 0 } }, gameOpts: { wolfVal: 0.75 } }));
assertWolfExact([-1.5, -1.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5], 'audit: $0.75 8p 2v6 blind pick pair loses: $3 pot -> +0.50 x6 (was +1/+1/+1/0/0/0)');
// Cent shares through settlement: three $2.50 5p holes, pair (0,1) loses each.
// Each hole -2.50,-2.50,+1.67,+1.67,+1.66 -> totals -7.50,-7.50,+5.01,+5.01,+4.98 (sum 0).
// Greedy settle: 0->2 5.01, 1->3 5.01, 0->4 2.49, 1->4 2.49.
{
  const lose = { wolf: 0, partners: [1], hammers: 0 };
  loadState(freshStateLiteral({ players: _W5, gameType: 'wolf', holeCount: 3, handicapMode: 'none', scores: scoresFor([[5, 5, 5], [5, 5, 5], [4, 4, 4], [5, 5, 5], [5, 5, 5]]), wolfHoles: { 0: lose, 1: lose, 2: lose }, gameOpts: { wolfVal: 2.5 } }));
  const nets = call('roundNetsToCents', Array.from(call('calcWolfMoney')));
  assertEqual(nets, [-7.5, -7.5, 5.01, 5.01, 4.98], 'audit: $2.50 5p three cent-split holes total to whole cents');
  assertEqual(call('computeSettlement', nets).map((p) => [p.from, p.to, p.amt]), [[0, 2, 5.01], [1, 3, 5.01], [0, 4, 2.49], [1, 4, 2.49]], 'audit: cent totals settle exactly in minimal payments');
  assertEqual([call('fmtMoney', 1.66), call('fmtMoney', -2.5), call('fmtMoney', 2)], ['+$1.66', '-$2.50', '+$2'], 'audit: cent shares display as cents');
}

// --- Uneven teams: the per-player stake for each side is configurable via
// gameOpts.wolfTeamVal (the smaller/outnumbered team) and gameOpts.fieldVal
// (the larger team), set from the two Home Screen inputs. The losing side pays
// its per-player amount (x hammer/blind/birdie multipliers); the winners split
// the pot. When the opts are absent both sides default to wolfVal (no smaller-team
// doubling), so all the tests above still hold. ---
console.log('Wolf: uneven-team payouts honor configurable wolfTeamVal (smaller) / fieldVal (larger) (calcWolfMoney)');
// 5p 2v3, wolfTeamVal=3 (pair), fieldVal=2 (the three). Pair (smaller) wins:
// the three each pay fieldVal $2 -> $6 pot, the pair split it -> +3/+3.
loadState(freshStateLiteral({ players: _W5, gameType: 'wolf', holeCount: 1, scores: scoresFor([[4], [4], [5], [5], [5]]), wolfHoles: { 0: { wolf: 0, partners: [1], hammers: 0 } }, gameOpts: { wolfVal: 1, wolfTeamVal: 3, fieldVal: 2 } }));
assertWolf([3, 3, -2, -2, -2], '5p 2v3: pair win -> the three each pay fieldVal $2; pair split the $6 pot -> +3/+3');
assertZeroSum('calcWolfMoney', 'Wolf uneven configurable (pair win)');
// Same opts, pair (smaller) loses: each pays wolfTeamVal $3 -> $6 pot, the three split it -> +2/+2/+2.
loadState(freshStateLiteral({ players: _W5, gameType: 'wolf', holeCount: 1, scores: scoresFor([[5], [5], [4], [4], [4]]), wolfHoles: { 0: { wolf: 0, partners: [1], hammers: 0 } }, gameOpts: { wolfVal: 1, wolfTeamVal: 3, fieldVal: 2 } }));
assertWolf([-3, -3, 2, 2, 2], '5p 2v3: pair lose -> each pays wolfTeamVal $3; the three split the $6 pot -> +2/+2/+2');
// Birdie (x2) scales the configured field amount: pair birdie -> the three each pay $4, pair split $12 -> +6/+6.
loadState(freshStateLiteral({ players: _W5, gameType: 'wolf', holeCount: 1, scores: scoresFor([[3], [4], [5], [5], [5]]), wolfHoles: { 0: { wolf: 0, partners: [1], hammers: 0 } }, gameOpts: { wolfVal: 1, wolfTeamVal: 3, fieldVal: 2 } }));
assertWolf([6, 6, -4, -4, -4], '5p 2v3: pair birdie -> fieldVal $2 doubled to $4 each; pair split the $12 pot -> +6/+6');
// Configurable amounts also apply to a conceded uneven hole: pair concedes -> each pays wolfTeamVal $3.
loadState(freshStateLiteral({ players: _W5, gameType: 'wolf', holeCount: 1, scores: {}, wolfHoles: { 0: { wolf: 0, partners: [1], hammers: 0, conceded: 'wolf' } }, gameOpts: { wolfVal: 1, wolfTeamVal: 3, fieldVal: 2 } }));
assertWolf([-3, -3, 2, 2, 2], '5p 2v3 pair concedes: each pays wolfTeamVal $3; the three split the $6 pot');
assertZeroSum('calcWolfMoney', 'Wolf uneven configurable concede zero-sum');

// --- The two uneven-team dollar fields (opt-wolf-team-val / opt-wolf-field-val) are
// only shown, and only read into gameOpts, when the roster is odd and >= 5 players
// (5 or 7) so Wolf teams are necessarily uneven. wolfTeamsUneven() drives both the
// Home Screen field visibility (syncWolfUnevenOpts) and the readGameOpts gate. For
// even rosters the fields are absent from gameOpts, so calcWolfMoney falls back to the
// default where both sides stake wolfVal (no smaller-team doubling). ---
console.log('Wolf: uneven-team dollar fields are gated on odd rosters of 5+ (wolfTeamsUneven / readGameOpts)');
[[_P4, false, '4'], [_W5, true, '5'], [_W6, false, '6'], [_W7, true, '7'], [_W8, false, '8']].forEach(([roster, expected, n]) => {
  loadState(freshStateLiteral({ players: roster, gameType: 'wolf' }));
  assertEqual(call('wolfTeamsUneven'), expected, `${n} players -> wolfTeamsUneven() === ${expected}`);
});
// readGameOpts: odd roster (5) reads the two fields (defaults from blank mocked inputs: 2 / 1);
// even roster (4) leaves them undefined so the calc uses the classic default.
loadState(freshStateLiteral({ players: _W5, gameType: 'wolf' }));
const _goOdd = call('readGameOpts');
assertEqual([_goOdd.wolfTeamVal, _goOdd.fieldVal], [2, 1], '5 players: readGameOpts sets wolfTeamVal/fieldVal');
loadState(freshStateLiteral({ players: _P4, gameType: 'wolf' }));
const _goEven = call('readGameOpts');
assertEqual([_goEven.wolfTeamVal ?? null, _goEven.fieldVal ?? null], [null, null], '4 players: readGameOpts leaves wolfTeamVal/fieldVal unset (both sides default to wolfVal)');

// Per-hole money attribution must reflect a concede. computeHoleMoney diffs money
// with vs. without a hole's scores; since concede money is awarded independently of
// scores, the baseline must also drop the concede flag or the hole shows $0 (Bug:
// "money doesn't get awarded to the winning team" in the per-hole log / result popup).
console.log('Wolf concede: computeHoleMoney attributes the concede award to the hole (not $0)');
loadState(freshStateLiteral({ players: _P4, gameType: 'wolf', holeCount: 1, scores: { 0: [], 1: [], 2: [], 3: [] }, wolfHoles: { 0: { wolf: 0, partners: [1], hammers: 0, conceded: 'sheep' } }, gameOpts: { wolfVal: 5 } }));
const _chm = call('computeHoleMoney');
const _chmDeltas = Array.isArray(_chm) && _chm.length === 1 && _chm[0] ? _chm[0].deltas : _chm;
assertEqual(_chmDeltas, [5, 5, -5, -5], 'computeHoleMoney: field concedes -> conceded hole shows wolf pack +$5 each (not $0)');

// --- Deselecting a Wolf partner returns to "no pick", not silent Lone Wolf ---
console.log('Wolf: deselecting the last partner reopens the picker (partners:undefined), not Lone Wolf (partners:[])');
// toggleWolfPartner ends by calling renderHole() (DOM-heavy) and gates on canMutateRound()
// (which is `!isSpectator`); stub the render and ensure we're not in spectator mode.
vm.runInContext('renderHole=function(){};isSpectator=false;', context);
function wolfPartners0() { return JSON.parse(vm.runInContext('JSON.stringify(state.wolfHoles[0]&&state.wolfHoles[0].partners===undefined?"__undef__":state.wolfHoles[0].partners)', context)); }
loadState(freshStateLiteral({ players: _P4, gameType: 'wolf', holeCount: 1, wolfHoles: {}, gameOpts: { wolfVal: 1 } }));
call('toggleWolfPartner', 0, 1);
assertEqual(wolfPartners0(), [1], 'selecting player 1 as partner sets partners:[1]');
call('toggleWolfPartner', 0, 1); // deselect the same player
assertEqual(wolfPartners0(), '__undef__', 'deselecting the only partner resets partners to undefined (picker stays), not []');
assertEqual(call('wolfPickMissing', 0), true, 'after deselect the hole is flagged as needing a pick');
// 6-player: deselecting one of two partners keeps the other
loadState(freshStateLiteral({ players: _W6, gameType: 'wolf', holeCount: 1, wolfHoles: {}, gameOpts: { wolfVal: 1 } }));
call('toggleWolfPartner', 0, 1);
call('toggleWolfPartner', 0, 2);
assertEqual(wolfPartners0(), [1, 2], '6p: two partners selected');
call('toggleWolfPartner', 0, 1); // deselect one
assertEqual(wolfPartners0(), [2], '6p: deselecting one of two partners keeps the other, not undefined');

loadState(freshStateLiteral({ players: _P2, gameType: 'nassau', holeCount: 6, scores: scoresFor([[4, 4, 5, 4, 5, 4], [5, 5, 4, 5, 4, 5]]), gameOpts: { front: 5, back: 0, overall: 3, press: false } }));
assertZeroSum('calcNassauMoney', 'Nassau (individual)');
loadState(freshStateLiteral({ players: _P4, gameType: 'nassau', holeCount: 3, scores: scoresFor([[4, 5, 4], [5, 5, 4], [5, 4, 5], [5, 5, 5]]), gameOpts: { front: 5, back: 0, overall: 3, press: false, nassauTeams: true, nassauTeamRoster: [[0, 1], [2, 3]] } }));
assertZeroSum('calcNassauMoney', 'Nassau (2v2 team)');

loadState(freshStateLiteral({ players: _P3, gameType: 'skins', holeCount: 3, scores: scoresFor([[3, 3, 5], [4, 4, 3], [5, 4, 5]]), gameOpts: { carry: false, skinVal: 5 } }));
assertZeroSum('calcSkinsMoney', 'Skins (no carry)');
loadState(freshStateLiteral({ players: _P3, gameType: 'skins', holeCount: 3, scores: scoresFor([[4, 3, 4], [4, 4, 4], [4, 4, 4]]), gameOpts: { carry: true, skinVal: 5 } }));
assertZeroSum('calcSkinsMoney', 'Skins (carryover)');
assertEqual(call('calcSkinsMoney').map((v) => Math.round(v * 100) / 100), [20, -10, -10], 'Skins carry: A sweeps holes 0-1 for 2 skins ($20); the hole-2 all-3 tie carry splits evenly (money-neutral, at cent precision) so B/C still each pay $10');

// Unresolved carry that ends on a *subset* tie is split among just those tied leaders.
loadState(freshStateLiteral({ players: _P3, gameType: 'skins', holeCount: 2, scores: scoresFor([[4, 3], [4, 3], [4, 5]]), gameOpts: { carry: true, skinVal: 5 } }));
assertZeroSum('calcSkinsMoney', 'Skins (unresolved carry, subset tie)');
assertEqual(call('calcSkins'), [1, 1, 0], 'hole 0 ties (carry), hole 1 A&B tie for low -> the 2-skin carry pot splits between A and B, C never contended');
assertEqual(call('calcSkinsMoney'), [5, 5, -10], 'A and B each net $5 from the split carry; C pays $10');

loadState(freshStateLiteral({ players: _P2, gameType: 'match', holeCount: 3, scores: scoresFor([[4, 5, 4], [5, 4, 4]]), gameOpts: { matchFormat: 'perhole', holeVal: 2 } }));
assertZeroSum('calcMatchMoney', 'Match (per-hole)');
loadState(freshStateLiteral({ players: _P2, gameType: 'match', holeCount: 3, scores: scoresFor([[4, 4, 4], [5, 5, 4]]), gameOpts: { matchFormat: 'nassau', matchFront: 1, matchBack: 1, matchOverall: 2 } }));
assertZeroSum('calcMatchMoney', 'Match (nassau format)');

loadState(freshStateLiteral({ players: _P2, gameType: 'stableford', holeCount: 1, pars: [4, ...Array(17).fill(4)], scores: scoresFor([[2], [5]]), gameOpts: { ptVal: 2 } }));
assertZeroSum('calcStablefordMoney', 'Stableford');
loadState(freshStateLiteral({ players: _P2, gameType: 'stableford', holeCount: 1, pars: [4, ...Array(17).fill(4)], scores: scoresFor([[2], [5]]), gameOpts: { ptVal: 2, quotaEnabled: true, quotas: [3, -2] } }));
assertZeroSum('calcStablefordMoney', 'Stableford (quota)');

loadState(freshStateLiteral({ players: _P4, gameType: 'vegas', holeCount: 1, scores: scoresFor([[4], [4], [5], [6]]), gameOpts: { vegasTeams: [[0, 1], [2, 3]], vegasVal: 1, vegasFlip: false } }));
assertZeroSum('calcVegasMoney', 'Vegas');

loadState(freshStateLiteral({ players: _P3, gameType: 'bingo', scores: { 0: {}, 1: {}, 2: {} }, gameOpts: { ptVal: 1 } }));
call('addBonus', 0, 0, 0); call('addBonus', 0, 0, 1); call('addBonus', 0, 0, 2); call('addBonus', 1, 1, 0); // A=3 pts, B=1 pt, C=0
assertZeroSum('calcBonusMoney', 'Bingo-Bango-Bongo (unequal points)');
assertEqual(call('calcBonusMoney'), [5, -1, -4], 'bingo pairwise: A(3) collects the point-diff from B(1) and C(0) at $1/pt');
loadState(freshStateLiteral({ players: _P4, gameType: 'dots', scores: { 0: {}, 1: {}, 2: {}, 3: {} }, gameOpts: { dotVal: 2 } }));
call('addBonus', 0, 0, 0); call('addBonus', 0, 0, 1); call('addBonus', 2, 1, 0);
assertZeroSum('calcBonusMoney', 'Dots (multi-category)');

loadState(freshStateLiteral({ players: _P3, gameType: 'snake', scores: { 0: {}, 1: {}, 2: {} }, holeCount: 6, gameOpts: { potVal: 10 } }));
call('addBonus', 0, 1, 0); call('addBonus', 2, 4, 0);
assertZeroSum('calcSnakeMoney', 'Snake');

loadState(freshStateLiteral({ players: _P4, gameType: 'sixes', holeCount: 18, scores: scoresFor([
  [3, 3, 3, 3, 3, 3, 4, 4, 4, 4, 4, 4, 5, 5, 5, 5, 5, 5],
  [3, 3, 3, 3, 3, 3, 5, 5, 5, 5, 5, 5, 3, 3, 3, 3, 3, 3],
  [5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 3, 3, 3, 3, 3, 3],
  [5, 5, 5, 5, 5, 5, 4, 4, 4, 4, 4, 4, 5, 5, 5, 5, 5, 5],
]), gameOpts: { sixesVal: 10 } }));
assertZeroSum('calcSixesMoney', 'Sixes (rotating partners)');

// ===== Setup guards: games with a fixed team size must reject wrong player counts =====
console.log('Setup guards: Sixes and Vegas require exactly 4 players (no silently-$0 rounds)');
loadState(freshStateLiteral({ players: _P3, gameType: 'sixes' }));
assertEqual(call('sixesSetupValid'), false, 'Sixes with 3 players is rejected at setup');
const _P5 = [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }, { name: 'C', hdcp: 0 }, { name: 'D', hdcp: 0 }, { name: 'E', hdcp: 0 }];
loadState(freshStateLiteral({ players: _P5, gameType: 'sixes' }));
assertEqual(call('sixesSetupValid'), false, 'Sixes with 5 players is rejected at setup');
loadState(freshStateLiteral({ players: _P4, gameType: 'sixes' }));
assertEqual(call('sixesSetupValid'), true, 'Sixes with exactly 4 players is allowed');
loadState(freshStateLiteral({ players: _P2, gameType: 'nassau' }));
assertEqual(call('sixesSetupValid'), true, 'sixesSetupValid is a no-op when the game is not Sixes');
loadState(freshStateLiteral({ players: _P3, gameType: 'vegas' }));
assertEqual(call('vegasSetupValid'), false, 'Vegas with 3 players is rejected at setup');
loadState(freshStateLiteral({ players: _P5, gameType: 'vegas' }));
assertEqual(call('vegasSetupValid'), false, 'Vegas with 5 players is rejected (the 5th would be silently dropped from the teams)');

// ===== Cent-accurate settlement: rounded nets stay whole cents and total exactly zero =====
console.log('Settlement: roundNetsToCents rounds to whole cents while preserving an exact $0 total');
const rcThirds = call('roundNetsToCents', [10 / 3, 10 / 3, 10 / 3, -10]);
assertEqual(rcThirds, [3.34, 3.33, 3.33, -10], 'a $10 pot split three ways rounds to cents that still total exactly $0');
assertEqual(Math.abs(rcThirds.reduce((x, y) => x + y, 0)) < 1e-9, true, 'the rounded thirds sum to exactly zero');
const rcHalves = call('roundNetsToCents', [5.5, 5.5, -5.5, -5.5]);
assertEqual(rcHalves, [5.5, 5.5, -5.5, -5.5], 'values already on a cent boundary are returned unchanged');
const rcMessy = call('roundNetsToCents', [1 / 3, 1 / 3, 1 / 3, 2 / 3, -5 / 3]);
assertEqual(rcMessy.every((v) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-9), true, 'every returned value is a whole number of cents');
assertEqual(Math.abs(rcMessy.reduce((x, y) => x + y, 0)) < 1e-9, true, 'a messy fractional vector still reconciles to exactly zero');
assertEqual(call('roundNetsToCents', []), [], 'an empty net vector is handled without throwing');

// ===== Nassau auto-press generation + payout (previously untested path) =====
console.log('Nassau: an auto-press is generated when a player falls 2 down, then pays out on the pressed holes');
const nassauPressOpts = { front: 5, back: 0, overall: 0, pressVal: 5 };
// The fixture used to be [6,3,3] v [4,4,4]: losing ONE hole by two strokes,
// which only pressed because of the stroke-count trigger (see the next block).
// A now loses two holes outright, so the press opens on a real 2-down.
loadState(freshStateLiteral({
  players: _P2, gameType: 'nassau', holeCount: 5,
  scores: scoresFor([[5, 5, 3, 3, 3], [4, 4, 4, 4, 4]]), // A loses holes 0 & 1 (2 down -> press), then wins 2, 3 & 4
  gameOpts: Object.assign({ press: true }, nassauPressOpts),
}));
assertEqual(call('calcNassauMoney'), [10, -10], 'A wins the $5 front bet (3 holes to 2) plus the $5 auto-press on holes 3-5 = $10');
loadState(freshStateLiteral({
  players: _P2, gameType: 'nassau', holeCount: 5,
  scores: scoresFor([[5, 5, 3, 3, 3], [4, 4, 4, 4, 4]]),
  gameOpts: Object.assign({ press: false }, nassauPressOpts),
}));
assertEqual(call('calcNassauMoney'), [5, -5], 'with presses off, the identical round pays only the $5 front bet');

// --- A press opens on being 2 HOLES down, not 2 strokes behind. The trigger
// summed strokes behind the best score each hole, so winning one hole by two
// opened a press while the match was 1 up, and a 1-stroke win plus a 3-stroke
// loss read as "2 down" in a match that was all square. Settlement already
// counted holes (Bug 4); the trigger and the detail text now count the same. ---
console.log('Nassau: an auto-press opens on 2 holes down, not a 2-stroke deficit');
(() => {
  const nassau9 = (players, cards, opts) => {
    loadState(freshStateLiteral({ players, gameType: 'nassau', holeCount: 9, holeStart: 0, handicapMode: 'none',
      pars: Array(18).fill(4), hdcps: Array.from({ length: 18 }, (_, i) => i + 1), scores: scoresFor(cards),
      gameOpts: Object.assign({ front: 5, back: 5, overall: 5, press: true, pressVal: 5, strokeRule: 3 }, opts) }));
    return call('calcNassauMoney');
  };
  const presses = () => JSON.parse(vm.runInContext('JSON.stringify(state._nassauBets)', context))
    .filter((b) => b.isPress).map((b) => b.label);
  const status = () => (call('renderNassauDetail').match(/detail-status">([^<]*)</g) || [])
    .map((m) => m.replace(/^detail-status">|<$/g, ''));

  // The backlog round: A wins hole 1 by two strokes, B wins hole 5 by one.
  assertEqual(nassau9(_P2, [[3, 4, 4, 4, 5, 4, 4, 4, 4], [5, 4, 4, 4, 4, 4, 4, 4, 4]]), [0, 0],
    'a 2-stroke hole win is 1 up, not 2: no press opens and the halved match pays nothing (was [-5, 5])');
  assertEqual(presses(), [], 'no "F Press H2" bet is created after a single 2-stroke hole');
  assertEqual(status(), ['All Square'], 'the detail reads All Square on holes, not "2 UP" on strokes');

  // The reverse: A wins hole 1 by one stroke, loses hole 2 by three.
  assertEqual(nassau9(_P2, [[3, 7, 4, 4, 4, 4, 4, 4, 4], [4, 4, 4, 4, 4, 4, 4, 4, 4]]), [0, 0],
    '1-stroke win + 3-stroke loss is all square on holes: no press, nothing changes hands');
  assertEqual(presses(), [], 'the 3-stroke-behind player is not "2 down" and does not press');
  assertEqual(status(), ['All Square'], 'the detail does not call a level match "2 UP"');

  // A real 2-down: B wins holes 1 and 2 by one stroke each, A wins 4-6.
  assertEqual(nassau9(_P2, [[5, 5, 4, 3, 3, 3, 4, 4, 4], [4, 4, 4, 4, 4, 4, 4, 4, 4]]), [10, -10],
    'two holes down presses from hole 3; A wins the match 3-2 and the press 3-0 = $10');
  assertEqual(presses(), ['F Press H3'], 'exactly one press, opened the hole after A went 2 down');
  assertEqual(status(), ['A 1 UP', 'A 3 UP'], 'detail counts holes won outright: match 3-2, press 3-0');

  // Individual 3-ball: "down" is measured against the leader's outright wins.
  // C wins 1 and 2 outright; A and B are each 2 down together -> one press.
  // Holes 3-9 are three-way halves apart from B winning hole 3 outright.
  nassau9([{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }, { name: 'C', hdcp: 0 }],
    [[5, 5, 5, 4, 4, 4, 4, 4, 4], [5, 5, 3, 4, 4, 4, 4, 4, 4], [4, 4, 5, 4, 4, 4, 4, 4, 4]]);
  assertEqual(presses(), ['F Press H3'], 'two players 2 down on the same hole open one deduped press');

  // 2v2 best ball: the side counts as one. A&B's best ball wins holes 1 and 2,
  // so C&D are 2 down and press once; C&D then win holes 3 and 4.
  const team = { nassauTeams: true, nassauTeamRoster: [[0, 1], [2, 3]] };
  const t1 = nassau9(_P4, [[3, 3, 4, 4, 4, 4, 4, 4, 4], [6, 6, 4, 4, 4, 4, 4, 4, 4],
    [4, 4, 3, 3, 4, 4, 4, 4, 4], [4, 4, 4, 4, 4, 4, 4, 4, 4]], team);
  assertEqual(presses(), ['F Press H3'], '2v2: the side 2 holes down on best ball presses once (not once per member)');
  assertEqual(t1, [-10, -10, 10, 10], '2v2: match 2-2 halves; C&D win the $5 press 2-0 (each member $5 from each opponent)');
  assertEqual(status(), ['All Square', 'C & D 2 UP'], '2v2 detail: match level, press to C & D');
  // B's 6s are 2 strokes behind A twice and 4 behind C/D, but B's SIDE wins
  // those holes: a team member is never "down" on holes his partner won.
  nassau9(_P4, [[3, 4, 4, 4, 4, 4, 4, 4, 4], [9, 4, 4, 4, 4, 4, 4, 4, 4],
    [4, 4, 4, 4, 4, 4, 4, 4, 4], [4, 4, 4, 4, 4, 4, 4, 4, 4]], team);
  assertEqual(presses(), [], '2v2: a teammate\'s blow-up on a hole his side won opens no press');

  // Edge trigger survives the switch to holes: 2 down, back to 1 down, then 2
  // down again opens a second press. B wins H1, H2 (press H3); A wins H3 (1
  // down); B wins H4 (2 down again -> press H5); H5-H9 halved.
  // Match B 3-1 = B +$5; press H3 A 1-1 halved; press H5 all halved -> [-5, 5].
  assertEqual(nassau9(_P2, [[5, 5, 3, 5, 4, 4, 4, 4, 4], [4, 4, 4, 4, 4, 4, 4, 4, 4]]), [-5, 5],
    're-falling 2 down: match pays B $5, both presses halve');
  assertEqual(presses(), ['F Press H3', 'F Press H5'], 're-falling to 2 down after recovering to 1 down opens a second press');
  // Staying 2 down (halving every hole after) mints no further presses.
  assertEqual(nassau9(_P2, [[5, 5, 4, 4, 4, 4, 4, 4, 4], [4, 4, 4, 4, 4, 4, 4, 4, 4]]), [-5, 5],
    'stays 2 down: B wins the match 2-0, the press H3-H9 halves');
  assertEqual(presses(), ['F Press H3'], 'staying 2 down opens exactly one press');
  // Going 2 down on the nine's last hole leaves no holes to press.
  assertEqual(nassau9(_P2, [[4, 4, 4, 4, 4, 4, 4, 5, 5], [4, 4, 4, 4, 4, 4, 4, 4, 4]]), [-5, 5],
    '2 down only on hole 9: B wins the match, nothing else');
  assertEqual(presses(), [], 'no press opens when 2 down arrives on the last hole of the nine');
})();

// 18 holes: a back-nine press counts only scored holes, and pays the press
// stake in play at its last hole. Front all halved. Back: B wins H10, H11 is
// unscored for B (skipped), B wins H12 -> A 2 down -> "B Press H13"; A then
// wins H13-H15. Back A 3-2 (+5), overall A 3-2 (+5), press H13-H18 A 3-0 at
// pressVal 10 (the $2 history ends at hole index 10, before the press ends)
// -> A +20.
console.log('Nassau: back-nine press over an unscored hole, stake from the press\'s last hole');
(() => {
  const back = [5, 4, 5, 3, 3, 3, 4, 4, 4];
  const sc = scoresFor([[...Array(9).fill(4), ...back], Array(18).fill(4)]);
  delete sc[1][10];
  loadState(freshStateLiteral({ players: _P2, gameType: 'nassau', holeCount: 18, holeStart: 0, scores: sc,
    gameOpts: { front: 5, back: 5, overall: 5, press: true, pressVal: 10, strokeRule: 3,
      stakeHist: { pressVal: [{ until: 10, val: 2 }] } } }));
  assertEqual(call('calcNassauMoney'), [20, -20], 'back $5 + overall $5 + $10 press on the back = A +$20');
  assertEqual(JSON.parse(vm.runInContext('JSON.stringify(state._nassauBets.filter((b) => b.isPress).map((b) => [b.label, b.start, b.end, b.val]))', context)),
    [['B Press H13', 12, 17, 10]], 'one back press from H13 to H18 at the $10 stake');
})();

// ===== Spectator mode: mutation guards make watching strictly read-only =====
console.log('Spectator: mutation guards block scoring changes while watching');
assertEqual(call('canMutateRound'), true, 'canMutateRound defaults to true (not spectating)');
loadState(freshStateLiteral({ players: _P2, gameType: 'bingo', scores: { 0: {}, 1: {} }, gameOpts: { ptVal: 1 } }));
vm.runInContext('isSpectator=true', context);
assertEqual(call('canMutateRound'), false, 'canMutateRound flips false while spectating');
call('addBonus', 0, 0, 0);
assertEqual(call('getBonusCount', 0, 0), 0, 'addBonus is a no-op for spectators');
vm.runInContext('isSpectator=false', context);
call('addBonus', 0, 0, 0);
assertEqual(call('getBonusCount', 0, 0), 1, 'addBonus works again once no longer spectating');
assertEqual(typeof context.appConfirm === 'function' && typeof context.appPrompt === 'function', true, 'themed appConfirm/appPrompt dialog helpers are defined');
assertEqual(typeof context.startSpectator === 'function' && typeof context.exitSpectator === 'function', true, 'spectator entry/exit functions are defined');

// ===== Wolf pick guard: unpicked wolf holes are detectable =====
console.log('Wolf: wolfPickMissing flags holes where the wolf never made a decision');
loadState(freshStateLiteral({ players: _P4, gameType: 'wolf', holeCount: 3, wolfHoles: { 0: { wolf: 0, partners: [1], hammers: 0 }, 1: { wolf: 1, hammers: 0 } } }));
assertEqual(call('wolfPickMissing', 0), false, 'a hole with a partner pick is not flagged');
assertEqual(call('wolfPickMissing', 1), true, 'a hole where only a hammer/entry exists but partners is undefined is flagged');
assertEqual(call('wolfPickMissing', 2), true, 'a hole with no wolfHoles entry at all is flagged');
loadState(freshStateLiteral({ players: _P4, gameType: 'wolf', holeCount: 1, wolfHoles: { 0: { wolf: 0, partners: [], hammers: 0 } } }));
assertEqual(call('wolfPickMissing', 0), false, 'lone wolf (partners: []) counts as a made decision');
loadState(freshStateLiteral({ players: _P2, gameType: 'skins', holeCount: 1 }));
assertEqual(call('wolfPickMissing', 0), false, 'non-wolf games are never flagged');

// ===== Bonus tap-off: removeBonusCategory un-awards a single category =====
console.log('Bonus: removeBonusCategory removes one category without touching the rest');
loadState(freshStateLiteral({ players: _P2, gameType: 'bingo', scores: { 0: {}, 1: {} }, gameOpts: { ptVal: 1 } }));
call('addBonus', 0, 0, 0);
call('addBonus', 0, 0, 1);
assertEqual(call('getBonusCount', 0, 0), 2, 'two categories awarded');
call('removeBonusCategory', 0, 0, 1);
assertEqual(call('getBonusCount', 0, 0), 1, 'removing category 1 leaves category 0 intact');
assertEqual(call('isBonusAwarded', 0, 0, 0), true, 'category 0 still awarded');
assertEqual(call('isBonusAwarded', 0, 0, 1), false, 'category 1 no longer awarded');
call('removeBonusCategory', 0, 0, 1);
assertEqual(call('getBonusCount', 0, 0), 1, 'removing an unawarded category is a no-op');

// --- computeRunningTotals: cumulative per-player money after each completed hole ---
console.log('computeRunningTotals: cumulative money per hole (feeds the money-flow chart)');
loadState(freshStateLiteral({
  players: _P4,
  gameType: 'skins',
  holeCount: 3,
  scores: { 0: [3, 4, 4], 1: [4, 4, 3], 2: [4, 4, 4], 3: [4, 4, 4] },
  gameOpts: { skinVal: 1, skinsCarry: true },
}));
const _rt = call('computeRunningTotals');
assertEqual(_rt.map((r) => r.h), [0, 1, 2], 'one row per completed hole, in order');
assertEqual(_rt[_rt.length - 1].totals, call('calcMoney'), 'last row totals equal calcMoney() net');
const _sum = _rt[_rt.length - 1].totals.reduce((a, b) => a + b, 0);
assertEqual(Math.abs(_sum) < 0.005, true, 'running totals stay zero-sum');

// Segment-settled games (team Nassau) must still end exactly at calcMoney():
// running totals are exact prefixes, not summed per-hole diffs.
loadState(freshStateLiteral({ players: _P4, gameType: 'nassau', holeCount: 3, scores: scoresFor([[4, 5, 4], [5, 5, 4], [5, 4, 5], [5, 5, 5]]), gameOpts: { front: 5, back: 0, overall: 3, press: false, nassauTeams: true, nassauTeamRoster: [[0, 1], [2, 3]] } }));
const _rtN = call('computeRunningTotals');
assertEqual(_rtN[_rtN.length - 1].totals, call('calcMoney').map((v) => +v.toFixed(2)), 'team Nassau: final running totals equal calcMoney()');
assertEqual(JSON.parse(vm.runInContext('JSON.stringify(state.scores)', context))[0][2], 4, 'scores restored after running-total computation');

// --- computeHoleMoney: segment-settled Nassau must attribute money hole-by-hole ---
// The leave-one-out holeDelta returns 0 for every hole of a segment bet (removing
// one hole rarely flips the segment winner), so the Hole-by-Hole Money table read
// all zeros while real money moved. Team Nassau must show the swing, keep teammates
// moving together, stay zero-sum per hole, and total to calcMoney().
console.log('computeHoleMoney: 2v2 team Nassau attributes money hole-by-hole (not all zeros)');
loadState(freshStateLiteral({
  players: _P4,
  gameType: 'nassau',
  holeCount: 6,
  scores: scoresFor([[4, 5, 4, 4, 5, 4], [5, 4, 5, 5, 4, 5], [4, 6, 4, 4, 6, 4], [6, 5, 6, 6, 5, 6]]),
  gameOpts: { front: 5, back: 0, overall: 3, press: false, nassauTeams: true, nassauTeamRoster: [[0, 2], [1, 3]] },
}));
const _final = call('calcNassauMoney');
const _hm = call('computeHoleMoney');
const _colTot = [0, 0, 0, 0];
_hm.forEach(({ deltas }) => deltas.forEach((v, i) => { _colTot[i] += v; }));
assertEqual(_hm.some(({ deltas }) => deltas.some((v) => Math.abs(v) > 0.005)), true, 'at least one hole shows money moving (table is not all zeros)');
assertEqual(_hm.every(({ deltas }) => Math.abs(deltas[0] - deltas[2]) < 1e-9 && Math.abs(deltas[1] - deltas[3]) < 1e-9), true, 'teammates (0&2, 1&3) move together on every hole');
assertEqual(_hm.every(({ deltas }) => Math.abs(deltas.reduce((a, b) => a + b, 0)) < 1e-9), true, 'each hole is zero-sum');
assertEqual(_colTot.map((v) => +v.toFixed(2)), _final.map((v) => +v.toFixed(2)), 'hole-by-hole columns total to the final Nassau money');
// The per-hole result overlay reuses computeHoleMoney to show the swing; make sure
// the segment-aware money block renders for team Nassau without throwing.
let _shrOk = true;
try { call('showHoleResult', 5, [0, 0, 0, 0]); } catch (_e) { _shrOk = false; }
assertEqual(_shrOk, true, 'showHoleResult renders a team Nassau hole (with money-swing block) without throwing');

// computeHoleMoney must be additive for EVERY game, so the scorecard OUT/IN/TOT
// columns reconcile with the running-money banner. These previously failed:
// Sixes settles per 6-hole segment (all-zero holeDelta), and Skins carry-overs
// make a leave-one-out diff non-additive.
function holeMoneyColumnsMatchCalc(label) {
  call('calcMoney'); // warm/settle
  const final = call('calcMoney').map((v) => +v.toFixed(2));
  const rows = call('computeHoleMoney');
  const cols = final.map(() => 0);
  let zeroSum = true;
  rows.forEach(({ deltas }) => {
    deltas.forEach((v, i) => { cols[i] += v; });
    if (Math.abs(deltas.reduce((a, b) => a + b, 0)) > 1e-9) zeroSum = false;
  });
  assertEqual(zeroSum, true, `${label}: every hole is zero-sum`);
  assertEqual(cols.map((v) => +v.toFixed(2)), final, `${label}: hole-by-hole columns total to calcMoney()`);
}

console.log('computeHoleMoney: Sixes attributes segment money hole-by-hole (was all zeros)');
loadState(freshStateLiteral({
  players: _P4,
  gameType: 'sixes',
  holeCount: 18,
  scores: scoresFor([Array(18).fill(4), Array(18).fill(5), Array(18).fill(4), Array(18).fill(6)]),
  gameOpts: { sixesVal: 5 },
}));
holeMoneyColumnsMatchCalc('Sixes');

console.log('computeHoleMoney: Skins carry-over stays additive across holes');
loadState(freshStateLiteral({
  players: _P4,
  gameType: 'skins',
  holeCount: 9,
  scores: scoresFor([[3, 4, 4, 4, 4, 4, 4, 4, 4], [4, 3, 4, 4, 4, 4, 4, 4, 4], [4, 4, 4, 4, 4, 4, 4, 4, 4], [4, 4, 4, 4, 4, 4, 4, 4, 3]]),
  gameOpts: { skinVal: 2, carry: true },
}));
holeMoneyColumnsMatchCalc('Skins (carry)');

// --- computeSettlement: minimal set of payments that clears every net ---
console.log('computeSettlement: greedy min-cash-flow settlement');
const _st1 = call('computeSettlement', [48, 9, -21, -36]);
assertEqual(_st1.length <= 3, true, 'four players settle in at most 3 payments');
const _net1 = [0, 0, 0, 0];
_st1.forEach((t) => { _net1[t.from] -= t.amt; _net1[t.to] += t.amt; });
assertEqual(_net1.map((v) => Math.round(v)), [48, 9, -21, -36], 'payments reproduce the original nets');
assertEqual(_st1.every((t) => t.amt > 0), true, 'every payment is a positive amount');
assertEqual(call('computeSettlement', [0, 0, 0, 0]), [], 'all square -> no payments');

// --- Side bets: layer on top of the main game without disturbing it ---
console.log('Side bets: layer additively on the main game');
const _offBets = { skins: { on: false, val: 2, carry: true }, snake: { on: false, val: 5 }, junk: { on: false, val: 2 } };
// Wolf alone, no side bets -> the baseline every existing round must keep returning.
const _wolfState = {
  players: _P4, gameType: 'wolf', holeCount: 1,
  scores: { 0: [4], 1: [5], 2: [5], 3: [5] },
  wolfHoles: { 0: { wolf: 0, partners: [1] } },
  gameOpts: { wolfVal: 2 }, sideBets: _offBets,
};
loadState(freshStateLiteral(_wolfState));
const _wolfBase = call('calcMoney');
assertEqual(Math.abs(_wolfBase.reduce((a, b) => a + b, 0)) < 0.005, true, 'wolf baseline is zero-sum');

// Same round with a $2 skins side bet: player 0 wins the hole outright.
loadState(freshStateLiteral(Object.assign({}, _wolfState, {
  sideBets: { skins: { on: true, val: 2, carry: true }, snake: { on: false, val: 5 }, junk: { on: false, val: 2 } },
})));
const _wolfPlusSkins = call('calcMoney');
const _skinsOnly = call('calcSkinsMoney', { skinVal: 2, carry: true });
assertEqual(_wolfPlusSkins, _wolfBase.map((v, i) => v + _skinsOnly[i]), 'wolf + skins side bet == wolf money + skins money');
assertEqual(Math.abs(_wolfPlusSkins.reduce((a, b) => a + b, 0)) < 0.005, true, 'combined money stays zero-sum');

// A side bet the main game already settles must not be counted twice.
loadState(freshStateLiteral({
  players: _P4, gameType: 'skins', holeCount: 1,
  scores: { 0: [3], 1: [4], 2: [4], 3: [4] },
  gameOpts: { skinVal: 2, carry: true },
  sideBets: { skins: { on: true, val: 2, carry: true }, snake: { on: false, val: 5 }, junk: { on: false, val: 2 } },
}));
assertEqual(call('sideBetActive', 'skins'), false, 'skins side bet is suppressed when skins is the main game');
const _skinsMain = call('calcMoney');
loadState(freshStateLiteral({
  players: _P4, gameType: 'skins', holeCount: 1,
  scores: { 0: [3], 1: [4], 2: [4], 3: [4] },
  gameOpts: { skinVal: 2, carry: true }, sideBets: _offBets,
}));
assertEqual(_skinsMain, call('calcMoney'), 'main-game skins is unchanged by a duplicate skins side bet');

// Junk counts only its own categories, so Snake's 3-putt (index 0) never leaks in.
loadState(freshStateLiteral({
  players: _P4, gameType: 'wolf', holeCount: 1,
  scores: { 0: [4], 1: [4], 2: [4], 3: [4] },
  wolfHoles: { 0: { wolf: 0, partners: [1] } }, gameOpts: { wolfVal: 0 },
  bonusPoints: { 0: { 0: { 0: true, 1: true } }, 1: {}, 2: {}, 3: {} },
  sideBets: { skins: { on: false, val: 2, carry: true }, snake: { on: false, val: 5 }, junk: { on: true, val: 2 } },
}));
const _junk = call('calcMoney');
assertEqual(_junk[0], 6, 'player 0 collects only the Greenie (index 1), not the 3-putt (index 0): 3 opponents x $2');
assertEqual(Math.abs(_junk.reduce((a, b) => a + b, 0)) < 0.005, true, 'junk side bet is zero-sum');

// Rounds saved before side bets existed carry no sideBets key at all.
loadState(freshStateLiteral(Object.assign({}, _wolfState, { sideBets: undefined })));
assertEqual(call('calcMoney'), _wolfBase, 'a round with no sideBets key returns the legacy money');

// --- computeHandicapIndex: best-N-of-20 differentials x0.96 ---
console.log('computeHandicapIndex: derives an index from finished rounds');
function hcpRound(name, over, holes, when) {
  const pars = Array(holes).fill(4);
  const scores = {}; scores[0] = {};
  // spread `over` strokes across the holes so gross - par === over
  for (let h = 0; h < holes; h++) scores[0][h] = 4 + (h < over ? 1 : 0);
  return { finished: true, finishedDate: when, date: when, pars, scores, players: [{ name }] };
}
assertEqual(call('computeHandicapIndex', 'Nobody', []).index, null, 'no rounds -> null index');

// Five 18-hole rounds at +10 over par: every differential is 10, so index = 10 * 0.96.
const _hcpRounds = [1, 2, 3, 4, 5].map((d) => hcpRound('Pat', 10, 18, `2026-0${d}-01T12:00:00Z`));
const _h5 = call('computeHandicapIndex', 'Pat', _hcpRounds);
assertEqual(_h5.index, 9.6, 'five rounds at +10 -> index 9.6');
assertEqual(_h5.rounds, 5, 'counts the rounds that had scores');
assertEqual(_h5.series.length, 3, 'series starts once 3 rounds exist (5 rounds -> 3 points) for the trend sparkline');

// A single blow-up round must not drag the index up: best-of takes the good ones.
const _hcpMixed = _hcpRounds.concat([hcpRound('Pat', 30, 18, '2026-06-01T12:00:00Z')]);
const _h6 = call('computeHandicapIndex', 'Pat', _hcpMixed);
assertEqual(_h6.index <= 9.6, true, 'one blow-up round does not raise the index above the good ones');

// A 9-hole round is normalized to 18 before it becomes a differential.
const _h9 = call('computeHandicapIndex', 'Pat', [1, 2, 3].map((d) => hcpRound('Pat', 5, 9, `2026-0${d}-01T12:00:00Z`)));
assertEqual(_h9.index, 9.6, 'a 9-hole round at +5 scales to an 18-hole differential of 10');

// One round is not a handicap - an index needs a minimum of 3.
assertEqual(call('computeHandicapIndex', 'Pat', [hcpRound('Pat', 10, 18, '2026-01-01T12:00:00Z')]).index, null, 'a single round does not produce an index');
assertEqual(call('computeHandicapIndex', 'Pat', _hcpRounds.slice(0, 2)).index, null, 'two rounds do not produce an index');

// Rounds the player did not play in are ignored entirely.
assertEqual(call('computeHandicapIndex', 'Pat', [hcpRound('Sam', 10, 18, '2026-01-01T12:00:00Z')]).index, null, 'other players\' rounds are ignored');

// --- The write-behind round buffer ---
// saveCurrentRound() writes only the active round, on its own key, so its cost
// does not grow with the history. readRounds() folds that buffer back into the
// one blob everything else reads, which is what keeps every other caller --
// history, export, sync, the resume card -- unaware that any of this happens.
console.log('Round storage: the hot path writes a buffer, reads fold it back');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }],
  holeCount: 1,
  scores: scoresFor([[4], [5]]),
}));
vm.runInContext('localStorage.clear(); state.roundId = "rid1"; state.started = true;', context);
// Some history already on the device.
vm.runInContext('localStorage.setItem("golfRounds", JSON.stringify({old1:{id:"old1",finished:true}}));', context);
call('saveCurrentRound');
assertEqual(
  vm.runInContext('!!localStorage.getItem("golfRoundActive")', context), true,
  'the active round lands in its own key',
);
assertEqual(
  vm.runInContext('Object.keys(JSON.parse(localStorage.getItem("golfRounds"))).join()', context), 'old1',
  'and the history blob is not rewritten for it',
);
// Any read folds it in and clears the buffer.
assertEqual(call('getAllRounds').length, 2, 'a read sees the buffered round alongside the history');
assertEqual(
  vm.runInContext('Object.keys(JSON.parse(localStorage.getItem("golfRounds"))).sort().join()', context), 'old1,rid1',
  'the fold writes it into the blob',
);
assertEqual(
  vm.runInContext('localStorage.getItem("golfRoundActive")', context), null,
  'and clears the buffer once it has landed',
);
assertEqual(call('getAllRounds').length, 2, 'folding twice does not duplicate the round');

console.log('Round storage: a full quota must not lose the buffered round');
vm.runInContext('localStorage.clear(); state.roundId = "rid2"; state.started = true;', context);
call('saveCurrentRound');
// Stand in for a device that has run out of room: the merged write fails.
vm.runInContext(`
  globalThis.__realSet = localStorage.setItem;
  localStorage.setItem = (k, v) => { if (k === "golfRounds") throw new Error("QuotaExceededError"); return globalThis.__realSet(k, v); };
`, context);
call('flushActiveRound');
assertEqual(
  vm.runInContext('!!localStorage.getItem("golfRoundActive")', context), true,
  'the buffer survives a failed fold -- it is the only copy of that round',
);
vm.runInContext('localStorage.setItem = globalThis.__realSet;', context);
call('flushActiveRound');
assertEqual(
  vm.runInContext('!!JSON.parse(localStorage.getItem("golfRounds")).rid2', context), true,
  'and folds in once there is room again',
);

console.log('Round storage: an unreadable buffer is dropped, not retried forever');
vm.runInContext('localStorage.clear(); localStorage.setItem("golfRoundActive", "{not json");', context);
call('flushActiveRound');
assertEqual(
  vm.runInContext('localStorage.getItem("golfRoundActive")', context), null,
  'a corrupt buffer is cleared rather than parsed on every read',
);

// --- Viewing a finished round: its own tee, whatever this phone had in state ---
// History re-computes a round when it is opened. Rounds from before each player
// carried a tee take their strokes from the round's selectedTee (B-033).
console.log('History: a finished round is viewed off the tee it was played from (B-033)');
{
  const read = (expr) => JSON.parse(vm.runInContext(`JSON.stringify(${expr})`, context));
  const blue = { name: 'Blue', rating: 72, slope: 140 };
  const red = { name: 'Red', rating: 70, slope: 90 };
  const card = (over) => freshStateLiteral(Object.assign({
    id: 'v1', course: 'Old', finished: true, started: false,
    players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 20 }],
    handicapMode: 'course', gameType: 'match', gameOpts: { matchFormat: 'perhole', holeVal: 1 },
    selectedTee: blue, scores: scoresFor([Array(18).fill(4), Array(18).fill(5)]),
  }, over));
  // Everything after the money (drawing the results) is not under test.
  vm.runInContext('globalThis.__realFinish = finishRound; finishRound = () => {}; globalThis.__realEnter = enterScreen; enterScreen = () => {};', context);
  const view = (saved, teeInState) => {
    vm.runInContext('_teeBeforeView = undefined', context); // loadState stands in for a launch
    loadState(freshStateLiteral({ selectedTee: teeInState, started: false, roundId: saved.id }));
    vm.runInContext(`localStorage.clear(); localStorage.setItem("golfRounds", ${JSON.stringify(JSON.stringify({ [saved.id]: saved }))});`, context);
    const before = read('localStorage.getItem("golfRounds")');
    call('viewFinishedRound', saved.id);
    const shown = [read('getPlayingHandicaps()'), read('roundNetsToCents(calcMoney())')];
    assertEqual(read('localStorage.getItem("golfRounds")'), before, '  the saved round is not rewritten');
    return shown;
  };
  const withTee = card(), noTee = card({ selectedTee: null });
  const rule3 = card({ handicapMode: 'full', gameOpts: { matchFormat: 'perhole', holeVal: 1, strokeRule: 3 } });
  const unsaved = card(); delete unsaved.selectedTee;
  for (const [from, tee] of [['a fresh launch', null], ["another round's tee in state", red]]) {
    assertEqual(view(withTee, tee), [[0, 25], [-7, 7]], `from ${from}: B plays off 25 and it shows [-7, 7] as paid`);
    assertEqual(view(rule3, tee), [[0, 25], [-7, 7]], `from ${from}: a rule-3 round with no player tees shows [-7, 7] as paid`);
    assertEqual(view(noTee, tee), [[0, 20], [-2, 2]], `from ${from}: a round saved with no tee plays off 20 and shows [-2, 2]`);
    assertEqual(view(unsaved, tee), [[0, 20], [-2, 2]], `from ${from}: a round saved before tees were stored does too`);
  }

  // Looking at an old round does not choose the next round's tees: that one
  // starts on the tee that was being set up, or none.
  const started = (setup) => {
    Object.assign(sandbox, { scrollTo() {}, history: makeGenericMock() });
    if (setup) vm.runInContext(setup, context);
    vm.runInContext('state.handicapMode = "full"', context);
    const roster = read('state.players.map((p) => (/title="Course handicap from the (\\w+) tees/.exec(rosterCourseHcpHTML(p)) || [])[1] || null)');
    call('startRound');
    delete sandbox.scrollTo; delete sandbox.history;
    vm.runInContext('clearTimeout(_saveTimer); state.started = false; state.sideBets = defaultSideBets(); window._selectedCourse = null; _teeIdx = null;', context);
    return { tee: read('state.selectedTee ? state.selectedTee.name : null'), stamped: read('state.players.map((p) => p.tee ? p.tee.name : null)'), strokes: read('getPlayingHandicaps()'), roster };
  };
  const on = (name, strokes) => ({ tee: name, stamped: [name, name], strokes, roster: [name, name] });
  for (const close of ['closeFinishRound()', 'closeModal("results-modal")'])
    for (const tee of [null, red]) {
      view(withTee, tee);
      vm.runInContext(`localStorage.setItem("golfRounds", ${JSON.stringify(JSON.stringify({ v1: withTee, v2: card({ id: 'v2', selectedTee: { name: 'Gold', rating: 73, slope: 130 } }) }))}); state.roundId = "v2"`, context);
      call('viewFinishedRound', 'v2'); // a second look keeps the first tee
      vm.runInContext(close, context);
      assertEqual(started(), tee ? on('Red', [0, 16]) : on(null, [0, 20]), `${close}: after two old rounds, setup shows and the next round starts on ${tee ? 'Red, as before' : 'no tee, as before'}`);
    }

  // A start that setup refuses, then goes through, still lands on that tee.
  for (const tee of [null, red]) {
    view(withTee, tee);
    vm.runInContext('closeFinishRound(); state.players[1].name = "A"; startRound();', context);
    assertEqual(read('state.started'), false, 'two players sharing a name do not tee off');
    vm.runInContext('state.players[1].name = "B"; state.gameType = "sixes"; startRound();', context);
    assertEqual(read('state.started'), false, 'nor do two players in Sixes');
    assertEqual(started('state.gameType = "match";'), tee ? on('Red', [0, 16]) : on(null, [0, 20]), `once fixed, the round starts on ${tee ? 'Red' : 'no tee'}`);
  }

  // A tee picked or cleared in setup after looking wins over the one before.
  const course = { name: 'New', city: 'X', state: 'Y', pars: Array(18).fill(4), hdcps: freshStateLiteral({}).hdcps, tees: [{ name: 'White', rating: 72, slope: 113 }, { name: 'Black', rating: 72, slope: 150 }] };
  const pick = `window._courseResults = [${JSON.stringify(course)}]; selectCourse(0);`;
  for (const [what, setup, want] of [
    ['a course is picked', pick, on('White', [0, 20])],
    ['another of its tees is tapped', pick + 'selectTee(1);', on('Black', [0, 27])],
    ['the course is cleared', 'clearCourse();', on(null, [0, 20])],
    ['a tee is typed in', 'window._manualTees = [{ name: "Typed", rating: 72, slope: 150 }]; playTee(0);', on('Typed', [0, 27])],
    ['the only tee typed in is removed', 'window._manualTees = [{ name: "Typed", rating: 72, slope: 150 }]; _teeIdx = 0; removeTee(0);', on(null, [0, 20])],
  ]) {
    view(withTee, red);
    vm.runInContext('closeFinishRound();', context);
    assertEqual(started(setup), want, `after looking, ${what} in setup: setup and the new round agree on it`);
  }
  // Haymarket setup lists each quota so the group can check it before teeing off.
  // Quota = 39 minus the course handicap: B is 20 with no tee, 16 on Red
  // (20 x 90/113), 27 on Black (20 x 150/113).
  for (const [what, tee, setup, want] of [
    ['nothing picked, no tee before', null, '', [39, 19]],
    ['nothing picked, Red before', red, '', [41, 25]],
    ['a course and tee picked', red, pick + 'selectTee(1);', [39, 12]],
    ['the course cleared', red, 'clearCourse();', [39, 19]],
  ]) {
    view(withTee, tee);
    vm.runInContext('closeFinishRound();' + setup, context);
    vm.runInContext(`state.gameType = "haymarket"; globalThis.__getEl = document.getElementById; globalThis.__quotaBox = { innerHTML: "" };
      document.getElementById = (id) => (id === "hm-quotas" ? __quotaBox : __getEl(id));
      renderHaymarketQuotas(); document.getElementById = __getEl;`, context);
    const preview = [...read('__quotaBox.innerHTML').matchAll(/(-?\d+) pts/g)].map((x) => +x[1]);
    started();
    assertEqual([preview, read('haymarketQuotas(state)')], [want, want], `Haymarket after looking at an old round, ${what}: the quotas in setup are the ones played`);
  }
  // Tapping between tees of a course picked before looking.
  view(withTee, null);
  vm.runInContext('_teeBeforeView = undefined; state.selectedTee = null;' + pick, context);
  call('viewFinishedRound', 'v1');
  assertEqual(started('selectTee(1);'), on('Black', [0, 27]), 'a tee tapped after looking, on a course picked before, is the one played');

  // Any other round taking over drops the remembered tee.
  view(withTee, red);
  vm.runInContext('loadRound("v1")', context);
  assertEqual(read('[state.selectedTee.name, _teeBeforeView === undefined]'), ['Blue', true], 'resuming a round uses its own tee, and forgets the one before looking');
  view(withTee, red);
  call('repeatLastRound');
  vm.runInContext('clearTimeout(_saveTimer); state.started = false;', context);
  assertEqual(read('[state.selectedTee.name, state.players[1].tee.name, _teeBeforeView === undefined]'), ['Blue', 'Blue', true], 'so does repeating one');
  for (const tee of [null, red]) {
    view(withTee, tee);
    vm.runInContext(`applyLiveDoc({ id: 'ABCDEF', data: () => (${JSON.stringify(noTee)}) }, 'ABCDEF'); invalidateMoneyCache();`, context);
    assertEqual(read('[state.selectedTee, _teeBeforeView === undefined]'), [tee, true], `a live round joined after looking is not stroked off the viewed tee (${tee ? 'Red' : 'none'} before)`);
  }
  // A phone in a live round looks at an old one, and another phone scores: the
  // snapshot puts the live card and roster in state, so Settle draws the live
  // round. It must stroke it as every other phone does, not off the viewed tee.
  {
    const liveCard = card({ id: 'ABCDEF', course: 'Live', handicapMode: 'full', selectedTee: null, gameOpts: { matchFormat: 'perhole', holeVal: 1, strokeRule: 4 } });
    vm.runInContext(`globalThis.__db = db; globalThis.__draw = [renderHole, refreshWatchScreen]; renderHole = refreshWatchScreen = () => {};
      db = { collection: () => ({ doc: () => ({ onSnapshot: (f) => ((globalThis.__fire = f), () => {}) }) }) };`, context);
    const liveSnap = `{ id: 'ABCDEF', exists: true, data: () => (${JSON.stringify(liveCard)}) }`;
    view(withTee, null);
    vm.runInContext(`applyLiveDoc(${liveSnap}, 'ABCDEF'); subscribeLiveUpdates('ABCDEF'); invalidateMoneyCache();`, context);
    const want = read('[state.course, getPlayingHandicaps(), roundNetsToCents(calcMoney())]');
    assertEqual(want, ['Live', [0, 20], [-2, 2]], 'a live round played with no tee: B plays off 20');
    call('viewFinishedRound', 'v1');
    vm.runInContext(`__fire(${liveSnap}); closeFinishRound();`, context);
    assertEqual(read('[state.course, getPlayingHandicaps(), roundNetsToCents(calcMoney())]'), want, 'a live update arriving while an old round is viewed: the live round keeps its own strokes and money');
    // Looking back at the live round itself, finished, with Red now picked for
    // the next one: another phone's ping leaves it on the tee it was paid on.
    const own = card({ id: 'round_ABCDEF', course: 'Live', handicapMode: 'full', selectedTee: null, gameOpts: liveCard.gameOpts });
    for (const how of ['joined', 'hosted']) {
      if (how === 'hosted') Object.assign(own, { id: 'mine' });
      view(own, red);
      vm.runInContext(`db.collection = () => ({ doc: () => ({ update: () => Promise.resolve(), onSnapshot: (f) => ((globalThis.__fire = f), () => {}) }) });
        firebase.firestore.FieldPath = class {}; applyLiveDoc(${liveSnap}, 'ABCDEF');`, context);
      if (how === 'hosted') vm.runInContext('state.roundId = "mine"; _liveBase = null; pushLiveProgress();', context);
      vm.runInContext(`subscribeLiveUpdates('ABCDEF'); state.selectedTee = ${JSON.stringify(red)};`, context);
      call('viewFinishedRound', own.id);
      vm.runInContext(`__fire(${liveSnap}); closeFinishRound(); __fire(${liveSnap});`, context);
      assertEqual(read('[getPlayingHandicaps(), roundNetsToCents(calcMoney()), setupTee().name]'), [[0, 20], [-2, 2], 'Red'], `a live round this phone ${how}, viewed once finished: updates leave it on its own tee, and Red stays for the next`);
    }
    vm.runInContext('_liveBase = _liveRoundId = null; liveUnsubscribe = null; db = globalThis.__db; [renderHole, refreshWatchScreen] = globalThis.__draw;', context);
  }
  vm.runInContext('state.liveId = state.liveCode = state.liveOwner = null;', context);

  // Settle, its payment buttons and the round recap read the round left in state
  // once the results are closed. They show the money it was paid, or nothing.
  // Drawing the results runs computeRunningTotals(), which empties the money cache.
  for (const close of ['closeFinishRound()', 'closeModal("results-modal")'])
    for (const [saved, tee, paid] of [[withTee, null, [-7, 7]], [withTee, red, [-7, 7]], [noTee, red, [-2, 2]]]) {
      view(saved, tee);
      vm.runInContext(`computeRunningTotals(); ${close};`, context);
      assertEqual(read('roundHasScores() ? roundNetsToCents(calcMoney()) : null') || paid, paid, `${close}: Settle does not show other money for the round just viewed (tee in setup: ${tee ? 'Red' : 'none'})`);
    }
  // A round opened to play afterwards keeps its own tee when its results close.
  vm.runInContext('state.selectedTee = { name: "White", rating: 71, slope: 120 }; closeFinishRound();', context);
  assertEqual(read('state.selectedTee.name'), 'White', 'closing the results of a round just played leaves its tee alone');
  vm.runInContext('finishRound = globalThis.__realFinish; enterScreen = globalThis.__realEnter; localStorage.clear(); state.selectedTee = null; state.roundId = null;', context);
}

// --- Picking up: a real thing that happens, scored by a real rule ---
// Before this there was no way to say "I put it in my pocket", so people typed
// a number they made up and the money engine settled on it. A pick-up now
// records the USGA maximum -- net double bogey -- which is a rule both players
// in the bet already accept.
console.log('Pick up: records net double bogey, not an invented number');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }],
  holeCount: 1,
  pars: [4, ...Array(17).fill(4)],
  scores: scoresFor([[4], [4]]),
  gameType: 'skins',
  gameOpts: { skinVal: 5, carry: false },
}));
// Scratch player on a par 4: no strokes, so the max is a plain double bogey.
assertEqual(call('pickUpGross', 0, 0), 6, 'scratch player picking up on a par 4 is scored 6');
call('setPickUp', 0, 0);
assertEqual(vm.runInContext('state.scores[0][0]', context), 6, 'the gross written is the maximum');
assertEqual(call('isPickedUp', 0, 0), true, 'and the hole is flagged as a pick-up');
assertEqual(call('getNetScore', 0, 0), 6, 'net is par + 2 -- net double bogey');
// A pick-up loses the hole, so B takes the skin.
assertEqual(call('calcSkinsMoney'), [-5, 5], 'picking up loses the hole rather than halving it');

console.log('Pick up: strokes received raise the maximum, so net stays par + 2');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 18 }, { name: 'B', hdcp: 0 }],
  holeCount: 1,
  pars: [4, ...Array(17).fill(4)],
  hdcps: [1, ...Array(17).fill(18)],
  handicapMode: 'full',
  scores: scoresFor([[4], [4]]),
}));
assertEqual(call('pickUpGross', 0, 0), 7, 'a stroke on this hole raises the maximum to 7');
call('setPickUp', 0, 0);
assertEqual(call('getNetScore', 0, 0), 6, 'but the NET is still par + 2, which is the point');

console.log('Pick up: entering a real score clears the flag');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }],
  holeCount: 1,
  scores: scoresFor([[4], [4]]),
}));
call('setPickUp', 0, 0);
assertEqual(call('isPickedUp', 0, 0), true, 'flagged after picking up');
call('setQuickScore', 0, 0, 5);
assertEqual(call('isPickedUp', 0, 0), false, 'holing out afterwards clears the pick-up');
assertEqual(vm.runInContext('state.scores[0][0]', context), 5, 'and keeps the real score');
call('setPickUp', 0, 0);
call('adjScore', 0, 0, 1);
assertEqual(call('isPickedUp', 0, 0), false, 'the stepper clears it too');

console.log('Pick up: survives a round-trip through undo');
loadState(freshStateLiteral({
  players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }],
  holeCount: 1,
  scores: scoresFor([[4], [4]]),
}));
call('setPickUp', 0, 0);
call('doUndo');
assertEqual(call('isPickedUp', 0, 0), false, 'undo takes the pick-up back');
assertEqual(vm.runInContext('state.scores[0][0]', context), 4, 'and restores the score under it');

// --- Player colour: one identity, re-stepped per skin ---
console.log('playerColor: stable identity across skins, legacy hex migrates to a slot');
const _pal = JSON.parse(vm.runInContext('JSON.stringify(PLAYER_PALETTES)', context));
assertEqual(_pal.clubhouse.length, 8, 'clubhouse palette has 8 slots');
assertEqual(_pal.broadcast.length, 8, 'broadcast palette has 8 slots');
assertEqual(_pal.sunlight.length, 8, 'sunlight palette has 8 slots');
assertEqual(new Set(_pal.clubhouse).size, 8, 'clubhouse slots are all distinct');
assertEqual(new Set(_pal.broadcast).size, 8, 'broadcast slots are all distinct');
assertEqual(new Set(_pal.sunlight).size, 8, 'sunlight slots are all distinct');

// Every skin must step every slot, or a player vanishes into the background on
// whichever skin forgot them.
assertEqual(
  JSON.parse(vm.runInContext('JSON.stringify(SKINS)', context)).filter((k) => !_pal[k]).length,
  0,
  'every skin in SKINS has a player palette',
);
assertEqual(call('playerColor', { colorIdx: 5 }, 'sunlight'), _pal.sunlight[5], 'slot 5 resolves to the sunlight step');
// An unknown skin must not return undefined into a style attribute.
assertEqual(call('playerColor', { colorIdx: 3 }, 'no-such-skin'), _pal.clubhouse[3], 'an unknown skin falls back to clubhouse');

// A player carries a slot, so each skin renders its own step of the same identity.
assertEqual(call('playerColor', { colorIdx: 2 }, 'clubhouse'), _pal.clubhouse[2], 'slot 2 resolves to the clubhouse step');
assertEqual(call('playerColor', { colorIdx: 2 }, 'broadcast'), _pal.broadcast[2], 'slot 2 resolves to the broadcast step');

// Rounds saved before this change stored only a hex.
assertEqual(call('nearestColorIdx', _pal.clubhouse[5]), 5, 'an exact clubhouse hex maps back to its own slot');
assertEqual(call('nearestColorIdx', _pal.broadcast[5]), 5, 'the broadcast step of a slot maps to the same slot');
const _legacy = { color: '#3f9a6e' };
const _legacyIdx = call('colorIdxOf', _legacy);
assertEqual(_legacyIdx >= 0 && _legacyIdx < 8, true, 'a legacy hex lands on a real slot');
assertEqual(call('colorIdxOf', _legacy), _legacyIdx, 'the migrated slot is stable on re-read');
assertEqual(call('playerColor', {}, 'clubhouse'), _pal.clubhouse[0], 'a player with no colour falls back to slot 0, not an off-palette grey');


// --- Back-compat: rounds written by the pre-side-bets build ---
// A round saved by the previous production build has no `sideBets` key at all.
// loadRound() fills it via Object.assign(defaultSideBets(), saved.sideBets||{}),
// so a legacy round must settle to exactly the same money as one with every
// side bet explicitly off. If this ever diverges, upgrading the app silently
// changes what people owe each other.
console.log('Back-compat: a round saved before side bets existed still settles identically');

const _legacyRound = {
  players: _P4, gameType: 'skins', holeCount: 3,
  scores: { 0: [3, 4, 4], 1: [4, 4, 3], 2: [4, 4, 4], 3: [4, 4, 4] },
  gameOpts: { skinVal: 2, skinsCarry: true },
};

// As the old build wrote it: the key is simply absent.
loadState(freshStateLiteral(_legacyRound));
const _legacyMoney = call('calcMoney');
assertEqual(_legacyMoney.length, 4, 'a round with no sideBets key still returns money for every player');
assertEqual(Math.abs(_legacyMoney.reduce((a, b) => a + b, 0)) < 0.005, true, 'legacy round stays zero-sum');

// The same round after migration, with every side bet explicitly off.
loadState(freshStateLiteral(Object.assign({}, _legacyRound, {
  sideBets: { skins: { on: false, val: 2, carry: true }, snake: { on: false, val: 5 }, junk: { on: false, val: 2 } },
})));
assertEqual(call('calcMoney'), _legacyMoney, 'migrated round settles to the same money as the legacy one');

// defaultSideBets() is what loadRound() merges onto, so it must be all-off.
const _defaults = call('defaultSideBets');
assertEqual(Object.keys(_defaults).sort(), ['junk', 'skins', 'snake'], 'defaultSideBets covers every side bet');
assertEqual(Object.values(_defaults).every((b) => b.on === false), true, 'every side bet defaults to off, so upgrading never adds a bet nobody agreed to');

// A partially-populated sideBets object (a round saved mid-rollout) keeps its
// own values and picks up defaults for the rest.
loadState(freshStateLiteral(Object.assign({}, _legacyRound, {
  sideBets: Object.assign(call('defaultSideBets'), { skins: { on: true, val: 5, carry: false } }),
})));
const _partial = call('calcMoney');
assertEqual(_partial.length, 4, 'a partially-populated sideBets object still settles');
assertEqual(Math.abs(_partial.reduce((a, b) => a + b, 0)) < 0.005, true, 'partially-populated round stays zero-sum');


// --- wolfTeamsUneven with no roster: the regression this shipped with once ---
// The 4/5/6/7/8 cases are covered above. What was missing is the degenerate one:
// game setup used to come BEFORE the roster, so this predicate always saw an
// empty players array, returned false, and the uneven-team stake fields never
// appeared -- for any roster size. The money math was right; the inputs were
// unreachable. Any screen rendering roster-dependent options must come after
// the roster is entered.
console.log('wolfTeamsUneven: an empty roster is never uneven (options must not render before players)');

const _unevenAt = (n) => {
  loadState(freshStateLiteral({ players: Array.from({ length: n }, (_, i) => ({ name: 'P' + i, hdcp: 0 })), gameType: 'wolf' }));
  return call('wolfTeamsUneven');
};
assertEqual(_unevenAt(0), false, 'empty roster is not uneven -- so these fields cannot be configured before players exist');
assertEqual(_unevenAt(3), false, '3 players is wolf-vs-two, not an uneven team split');

// --- Round superlatives: descriptive per-round "awards" on the finish screen ---
// These read the same scores/pars/money the results already show, so they must
// never invent a standout that isn't there, must respect holeStart labelling,
// and must stay quiet when there's nothing to celebrate (one player / no scores).
console.log('roundSuperlatives: per-round awards derive only from the round already played');

const _sup = (state) => {
  loadState(freshStateLiteral(state));
  return call('roundSuperlativesHTML');
};
const _has = (html, award, name) =>
  new RegExp(award.replace(/[-/]/g, '\\$&') + '</div>[\\s\\S]*?<div class="sup-winner">[\\s\\S]*?<span class="sup-name">' + name)
    .test(html);

// Par-4 nine. Ann is low & birdie-heavy, Bo blows up on hole 5, Cy is all pars.
const _supPlayers = [{ name: 'Ann Lee', color: 0 }, { name: 'Bo Ray', color: 1 }, { name: 'Cy Fox', color: 2 }];
const _supPars = Array(9).fill(4);
const _supScores = scoresFor([
  [3, 3, 4, 3, 4, 4, 5, 4, 4], // Ann: 3 birdies, lowest gross
  [4, 4, 4, 4, 8, 4, 4, 4, 4], // Bo: +4 blow-up on hole 5
  [4, 4, 4, 4, 4, 4, 4, 4, 4], // Cy: nine straight pars
]);
const _skinsOut = _sup({ players: _supPlayers, pars: _supPars, scores: _supScores, hdcps: Array.from({ length: 9 }, (_, i) => i + 1), gameType: 'skins', currentHole: 8, holeCount: 9, holeStart: 0 });
assertEqual(/superlatives-wrap/.test(_skinsOut), true, 'a finished multiplayer round produces a superlatives card');
assertEqual(/superlatives-note/.test(_skinsOut), true, 'the card carries a short description of what the superlatives are');
assertEqual(/Medalist<\/div><div class="sup-desc">Lowest score of the day/.test(_skinsOut), true, 'each award carries a mini description of what it means');
assertEqual(/sup-game">Skins/.test(_skinsOut), true, 'the card names the game that was played');
assertEqual(_has(_skinsOut, 'Medalist', 'Ann Lee'), true, 'Medalist is the lowest gross of the day');
assertEqual(_has(_skinsOut, 'Birdie Hunter', 'Ann Lee'), true, 'Birdie Hunter is the most birdies-or-better');
assertEqual(_has(_skinsOut, 'On a Heater', 'Cy Fox'), true, 'On a Heater is the longest par-or-better run');
assertEqual(/Blow-Up of the Day<\/div>[\s\S]*?<div class="sup-winner">[\s\S]*?Bo Ray[\s\S]*?\+4 on hole 5/.test(_skinsOut), true, 'Blow-Up names the right player, amount and hole');
assertEqual(/Skin Collector/.test(_skinsOut), true, 'a skins round awards the Skin Collector');

// Game "none": no money awards, no game label, but scoring awards still stand.
const _noneOut = _sup({ players: [{ name: 'Ann', color: 0 }, { name: 'Bo', color: 1 }], pars: _supPars, scores: scoresFor([[3, 4, 4, 4, 4, 4, 4, 4, 4], [5, 4, 4, 4, 4, 4, 4, 4, 4]]), gameType: 'none', currentHole: 8, holeCount: 9, holeStart: 0 });
assertEqual(/sup-game/.test(_noneOut), false, 'a score-only round shows no game label');
assertEqual(/Biggest Swing/.test(_noneOut), false, 'a score-only round has no money-swing award');
assertEqual(/Medalist/.test(_noneOut), true, 'a score-only round still crowns a Medalist');

// holeStart offsets the hole labels (a back-nine round starts at hole 10).
const _backOut = _sup({ players: [{ name: 'A', color: 0 }, { name: 'B', color: 1 }], pars: _supPars, scores: scoresFor([[4, 4, 4, 4, 4, 4, 4, 4, 4], [4, 4, 8, 4, 4, 4, 4, 4, 4]]), gameType: 'none', currentHole: 8, holeCount: 9, holeStart: 9 });
assertEqual(/\+4 on hole 12/.test(_backOut), true, 'blow-up hole labels respect holeStart');

// Degenerate rounds stay quiet rather than rendering an empty card.
assertEqual(_sup({ players: [{ name: 'Solo', color: 0 }], pars: _supPars, scores: scoresFor([[4, 4, 4, 4, 4, 4, 4, 4, 4]]), gameType: 'none', holeCount: 9 }), '', 'a solo round produces no superlatives');
assertEqual(_sup({ players: [{ name: 'A', color: 0 }, { name: 'B', color: 1 }], pars: _supPars, scores: {}, gameType: 'none', holeCount: 9 }), '', 'a round with no scores produces no superlatives');

// --- Round sync across devices: edits and deletions both have to survive ---
{
  const merge = context.mergeRoundSets;
  const a1 = { id: 'a', course: 'Old', updatedAt: 100 };
  const a2 = { id: 'a', course: 'New', updatedAt: 200 };
  let m = merge({ a: a1 }, {}, { a: a2 }, {});
  assertEqual(m.rounds.a.course, 'New', 'an edit made on the other device wins over an older local copy');
  m = merge({ a: a2 }, {}, { a: a1 }, {});
  assertEqual(m.rounds.a.course, 'New', 'and a newer local edit is not overwritten by an older cloud copy');
  m = merge({ a: { id: 'a', course: 'Here' } }, {}, { a: { id: 'a', course: 'There' } }, {});
  assertEqual(m.rounds.a.course, 'Here', 'two copies with no edit time keep this device\'s, as before');
  m = merge({}, { a: 150 }, { a: a1 }, {});
  assertEqual('a' in m.rounds, false, 'a round deleted here does not come back from the cloud');
  m = merge({ a: a1 }, {}, {}, { a: 150 });
  assertEqual('a' in m.rounds, false, 'a round deleted on the other device is removed here');
  assertEqual(m.deleted, { a: 150 }, 'and the deletion is remembered here too');
  m = merge({ a: { id: 'a' } }, {}, {}, { a: 1 });
  assertEqual('a' in m.rounds, false, 'a deletion removes a copy saved before edit times existed');
  m = merge({ a: a2 }, {}, {}, { a: 150 });
  assertEqual(m.rounds.a && m.rounds.a.course, 'New', 'a copy edited after the deletion is kept');
  m = merge({}, { a: 100 }, {}, { a: 300 });
  assertEqual(m.deleted.a, 300, 'the later of two deletion times is kept');
  m = merge({ l: { id: 'l' } }, {}, { r: { id: 'r' } }, {});
  assertEqual(Object.keys(m.rounds).sort(), ['l', 'r'], 'rounds only one side has are kept from both');
}

// --- Live rounds: write only what changed, and never payment handles ---
{
  const diff = (b, c) => JSON.parse(JSON.stringify(context.liveDiff(b, c)));
  const base = { scores: { 0: { 0: 4 }, 1: { 0: 5 } }, wolfHoles: { 0: { wolf: 0 } }, matchPresses: [], currentHole: 0 };
  const cur = JSON.parse(JSON.stringify(base));
  cur.scores[1][1] = 3;
  assertEqual(diff(base, cur), [[['scores', '1', '1'], 3]], 'one new score is written as that one entry, not the whole card');
  const del = JSON.parse(JSON.stringify(base));
  delete del.scores[0][0];
  const d = diff(base, del);
  assertEqual(d.length === 1 && d[0][0].join('.') === 'scores.0.0' && d[0].length === 2, true, 'a cleared score is written as a removal of that entry');
  const wolf = JSON.parse(JSON.stringify(base));
  wolf.wolfHoles[0].partners = [1];
  assertEqual(diff(base, wolf), [[['wolfHoles', '0'], { wolf: 0, partners: [1] }]], 'a Wolf pick is written per hole');
  const pres = JSON.parse(JSON.stringify(base));
  pres.matchPresses = [{ start: 3 }];
  assertEqual(diff(base, pres), [[['matchPresses'], [{ start: 3 }]]], 'match presses, a list, go whole');
  assertEqual(diff(base, JSON.parse(JSON.stringify(base))), [], 'nothing changed means nothing written');

  const players = [{ name: 'Nick', hdcp: 4, venmo: 'nick-v', cashapp: '$nick', paypal: 'nickpp' }, { name: 'Pat', hdcp: 9 }];
  const stripped = JSON.parse(JSON.stringify(context.stripPayHandles(players)));
  assertEqual(stripped, [{ name: 'Nick', hdcp: 4 }, { name: 'Pat', hdcp: 9 }], 'handles are stripped from a roster before it goes live');
  assertEqual(players[0].venmo, 'nick-v', 'without touching the host\'s own roster');
  memoryStorage.setItem('golfProfiles', JSON.stringify([{ name: 'pat', venmo: 'pat-mine' }]));
  const filled = JSON.parse(JSON.stringify(context.withOwnPayHandles([{ name: 'Nick', venmo: 'attacker' }, { name: 'Pat' }])));
  assertEqual(filled[0].venmo, '', 'a handle arriving in a live round is ignored');
  assertEqual(filled[1].venmo, 'pat-mine', 'and handles come from this phone\'s own saved profiles');
  memoryStorage.removeItem('golfProfiles');
}

// --- A stake changed mid-round prices only the holes still to play ---
console.log('Stakes: a stake changed mid-round leaves the holes already played at the old stake');
{
  const sh = (o) => JSON.parse(JSON.stringify(o));
  vm.runInContext('globalThis.__o = { wolfVal: 2 };', context);
  vm.runInContext('setStakeFrom(__o, "wolfVal", 5, 3)', context);
  const at = (h) => vm.runInContext(`stakeAt(__o, "wolfVal", ${h})`, context);
  assertEqual([at(0), at(2), at(3), at(17)], [2, 2, 5, 5], 'holes before the change keep 2, the rest play at 5');
  vm.runInContext('setStakeFrom(__o, "wolfVal", 10, 6)', context);
  assertEqual([at(2), at(4), at(6)], [2, 5, 10], 'a second change keeps both earlier stakes');
  vm.runInContext('setStakeFrom(__o, "wolfVal", 7, 4)', context);
  assertEqual([at(2), at(3), at(4), at(9)], [2, 5, 7, 7], 'a change from an earlier hole (scores cleared) keeps what came before it');
  vm.runInContext('setStakeFrom(__o, "wolfVal", 3, 0)', context);
  assertEqual(sh(vm.runInContext('__o', context)), { wolfVal: 3 }, 'a change before any hole is played just changes the stake');
  vm.runInContext('globalThis.__o = { ptVal: 2 }; setStakeFrom(__o, "ptVal", 4, 5); setStakeFrom(__o, "ptVal", 2, 5);', context);
  assertEqual(sh(vm.runInContext('__o', context)), { ptVal: 2 }, 'changing it back leaves no history behind');
}
{
  // Six holes, four players, varied enough that every format moves money.
  const players = ['A', 'B', 'C', 'D'].map((name) => ({ name, hdcp: 0 }));
  const card = scoresFor([
    [3, 4, 5, 4, 3, 4],
    [4, 4, 4, 5, 4, 3],
    [5, 3, 4, 4, 5, 4],
    [4, 5, 4, 3, 4, 5],
  ]);
  const upTo = (c) => {
    const o = {};
    Object.keys(card).forEach((i) => {
      o[i] = {};
      for (let h = 0; h < c; h++) o[i][h] = card[i][h];
    });
    return o;
  };
  const wolfHoles = {};
  for (let h = 0; h < 6; h++) wolfHoles[h] = { wolf: h % 4, partners: h % 3 ? [(h + 1) % 4] : [], hammers: h === 4 ? 1 : 0 };
  const bonus = { 0: { 0: 1, 4: 2 }, 1: { 2: 1 }, 2: { 1: 1, 5: 1 }, 3: { 3: 2 } };
  const cases = [
    ['skins', 'calcSkinsMoney', 'skinVal', { carry: false }],
    ['match', 'calcMatchMoney', 'holeVal', {}],
    ['stableford', 'calcStablefordMoney', 'ptVal', {}],
    ['vegas', 'calcVegasMoney', 'vegasVal', { vegasTeams: [[0, 1], [2, 3]] }],
    ['dots', 'calcBonusMoney', 'dotVal', {}],
    ['bingo', 'calcBonusMoney', 'ptVal', {}],
    ['wolf', 'calcWolfMoney', 'wolfVal', { lone2x: true }],
  ];
  const C = 3, V0 = 2, V1 = 5;
  for (const [g, fn, key, extra] of cases) {
    const run = (scores, opts) => {
      // Dots count whether or not the hole is scored, so cut them back with the card.
      const c = Object.keys(scores[0]).length, bonusPoints = {};
      Object.keys(bonus).forEach((i) => {
        bonusPoints[i] = {};
        Object.keys(bonus[i]).forEach((h) => +h < c && (bonusPoints[i][h] = bonus[i][h]));
      });
      loadState(freshStateLiteral({ players, gameType: g, holeCount: 6, scores, wolfHoles, bonusPoints, gameOpts: Object.assign({}, extra, opts) }));
      return call(fn);
    };
    // Holes 1-3 as played at $2, plus what holes 4-6 add at $5.
    const before = run(upTo(C), { [key]: V0 });
    const at5 = run(card, { [key]: V1 });
    const first3at5 = run(upTo(C), { [key]: V1 });
    const want = before.map((v, i) => +(v + at5[i] - first3at5[i]).toFixed(2));
    const got = run(card, { [key]: V1, stakeHist: { [key]: [{ until: C, val: V0 }] } }).map((v) => +v.toFixed(2));
    assertEqual(got, want, `${g}: holes 1-3 stay at $${V0}, holes 4-6 pay $${V1}`);
    assertEqual(+got.reduce((a, b) => a + b, 0).toFixed(9), 0, `${g}: still zero-sum`);
  }

  // A carry pays each carried hole at the stake it was played for.
  loadState(freshStateLiteral({
    players, gameType: 'skins', holeCount: 3,
    scores: scoresFor([[4, 4, 3], [4, 4, 4], [5, 4, 4], [5, 5, 4]]),
    gameOpts: { skinVal: 3, carry: true, stakeHist: { skinVal: [{ until: 1, val: 1 }] } },
  }));
  assertEqual(call('calcSkinsMoney'), [21, -7, -7, -7], 'a skin carried from a $1 hole into two $3 holes is worth $7 a man');

  // A Nassau bet pays the stake in play on its last hole: a finished front
  // nine keeps its stake, the overall takes the new one.
  const frontA = Array.from({ length: 18 }, (_, h) => (h < 9 ? 3 : 4));
  loadState(freshStateLiteral({
    players: players.slice(0, 2), gameType: 'nassau', holeCount: 18,
    scores: scoresFor([frontA, Array(18).fill(4)]),
    gameOpts: { front: 10, back: 10, overall: 10, stakeHist: { front: [{ until: 9, val: 5 }], overall: [{ until: 9, val: 5 }] } },
  }));
  // The back nine is all square, so: $5 front + $10 overall.
  assertEqual(call('calcNassauMoney'), [15, -15], 'Nassau: the front pays its $5, the overall the $10 it was raised to');

  // A side bet keeps its own history the same way.
  loadState(freshStateLiteral({
    players: players.slice(0, 2), gameType: 'none', holeCount: 2,
    scores: scoresFor([[3, 3], [4, 4]]),
    sideBets: { skins: { on: true, val: 4, carry: false, stakeHist: { val: [{ until: 1, val: 1 }] } }, snake: { on: false, val: 5 }, junk: { on: false, val: 2 } },
  }));
  assertEqual(call('calcMoney'), [5, -5], 'a side-bet skin keeps its $1 on the hole already played and pays $4 after');
}

// --- Course handicap: strokes come from each player's index on their tees ---
console.log('Course handicap: index x slope/113 + (rating - par) on the round tees, then off the low man');
{
  const blue = { name: 'Blue', rating: 73.1, slope: 140, par: 72 };
  const hc = (o) => {
    loadState(freshStateLiteral(Object.assign({ handicapMode: 'full', gameOpts: { strokeRule: 3 }, holeCount: 18 }, o)));
    return call('getPlayingHandicaps');
  };
  // 15.2 x 140/113 + 1.1 = 19.93 -> 20; scratch: 0 + 1.1 -> 1. 20 - 1 = 19.
  assertEqual(hc({ players: [{ name: 'A', hdcp: 15.2, tee: blue }, { name: 'B', hdcp: 0, tee: blue }] }), [19, 0], 'a 15.2 on a 140-slope tee gets 19, not 15');
  assertEqual(hc({ players: [{ name: 'A', hdcp: 15.2 }, { name: 'B', hdcp: 0 }], selectedTee: blue }), [19, 0], 'a player with no tee of their own plays the round\'s tee');
  // 80% is taken off the rounded course handicaps: 20 -> 16, 1 -> 1.
  assertEqual(hc({ handicapMode: '80pct', players: [{ name: 'A', hdcp: 15.2, tee: blue }, { name: 'B', hdcp: 0, tee: blue }] }), [15, 0], '80% comes off the course handicap');
  // A nine plays off half: 19.93/2 -> 10, 1.1/2 -> 1.
  assertEqual(hc({ holeCount: 9, players: [{ name: 'A', hdcp: 15.2, tee: blue }, { name: 'B', hdcp: 0, tee: blue }] }), [9, 0], 'a nine plays off half the course handicap');
  // A plus index: -2 x 140/113 + 1.1 = -1.38 -> -1; 15.2 -> 20. 20 - (-1) = 21.
  assertEqual(hc({ players: [{ name: 'A', hdcp: 15.2, tee: blue }, { name: 'B', hdcp: -2, tee: blue }] }), [21, 0], 'a plus handicap gives strokes back off the course figure');
  assertEqual(hc({ players: [{ name: 'A', hdcp: 15.2 }, { name: 'B', hdcp: 0 }] }), [15, 0], 'no slope or rating: the index is the course handicap');
  assertEqual(hc({ handicapMode: 'none', players: [{ name: 'A', hdcp: 15.2, tee: blue }, { name: 'B', hdcp: 0, tee: blue }] }), [0, 0], 'scratch is still scratch');
  // The USGA's own examples (Rules of Handicapping FAQs and Rule 6.1b guidance).
  const ph = (o) => {
    loadState(freshStateLiteral(Object.assign({ gameOpts: { strokeRule: 3 }, holeCount: 18 }, o)));
    return call('courseHandicapsFor', vm.runInContext('state', context));
  };
  // 8.6 and 10.3 on a 125 slope: course 9.51 and 11.39. 85% of the unrounded
  // figures is 8.09 and 9.68 -> 8 and 10; rounding first (10, 11) gave 9 and 9.
  const t125 = { name: 'T', rating: 72, slope: 125, par: 72 };
  assertEqual(ph({ handicapMode: '85pct', players: [{ name: 'A', hdcp: 8.6, tee: t125 }, { name: 'B', hdcp: 10.3, tee: t125 }] }), [8, 10], 'the allowance is applied to the unrounded course handicap (USGA example: 8 and 10, not 9 and 9)');
  assertEqual(ph({ handicapMode: '95pct', players: [{ name: 'A', hdcp: 8.6, tee: t125 }] }), [9], '95% for stroke play: 9.51 x 0.95 = 9.04 -> 9');
  // 9 holes: 8.7 / 2 = 4.35 -> 4.4; x 121/113 + (35.3 - 36) = 4.01 -> 4.
  const nineTee = { name: 'N', rating: 70.6, slope: 121, par: 72 };
  assertEqual(ph({ holeCount: 9, handicapMode: 'full', pars: [4, 4, 4, 4, 4, 4, 4, 4, 4, ...Array(9).fill(4)], players: [{ name: 'A', hdcp: 8.7, tee: nineTee }] }), [4], 'a nine: half the index to the tenth, then the nine\'s rating and par (USGA example: 4)');
  // The nine's own par counts: the same player on a par-35 nine gets one more.
  assertEqual(ph({ holeCount: 9, handicapMode: 'full', pars: [4, 4, 3, 4, 4, 4, 4, 4, 4, ...Array(9).fill(4)], players: [{ name: 'A', hdcp: 8.7, tee: nineTee }] }), [5], 'a par-35 nine gives a stroke more than a par-36 one');
  assertEqual([call('roundHcp', 4.5), call('roundHcp', 4.49), call('roundHcp', -1.5), call('roundHcp', -1.51)], [5, 4, -1, -2], '.5 rounds up, for a plus figure too');
  // Rounds started under the old rule settle exactly as they were paid.
  assertEqual(hc({ gameOpts: { strokeRule: 2 }, players: [{ name: 'A', hdcp: 15.2, tee: blue }, { name: 'B', hdcp: 0, tee: blue }] }), [15, 0], 'an older round keeps playing off the index');
  // Strokes land on the hardest holes: 19 strokes = one on every hole, two on the 1-index.
  const strokes = vm.runInContext('Array.from({ length: 18 }, (_, h) => getStrokesOnHole(19, h))', context);
  assertEqual(strokes.filter((n) => n === 2).length, 1, '19 strokes: two on the hardest hole, one everywhere else');
  loadState(freshStateLiteral({ handicapMode: 'full', gameOpts: { strokeRule: 3 }, players: [{ name: 'A', hdcp: 15.2, tee: blue }] }));
  assertEqual(call('courseHcpLine', vm.runInContext('state', context), vm.runInContext('state.players[0]', context)), 'Index 15.2 · Course 20 (Blue)', 'the summary shows where the strokes come from');
}

console.log('Haymarket: quota 39 - course handicap, gross points; the pot is split 1st half / 2nd half, Greenies/Kennys out of 2nd');
{
  const P3 = [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 10 }, { name: 'C', hdcp: 20 }];
  assertEqual([[1, 4], [2, 4], [3, 4], [4, 4], [5, 4], [6, 4], [9, 4]].map(([g, p]) => call('haymarketHolePoints', g, p)), [8, 8, 4, 2, 1, 0, 0], 'albatross/eagle 8, birdie 4, par 2, bogey 1, double or worse 0');

  const pars18 = Array(18).fill(4);
  loadState(freshStateLiteral({
    players: P3, gameType: 'haymarket', handicapMode: 'full', pars: pars18, gameOpts: { buyIn: 10, greenieVal: 2, kennyVal: 2, strokeRule: 3 },
    scores: scoresFor([Array(18).fill(4), Array.from({ length: 18 }, (_, h) => (h < 9 ? 4 : 5)), Array(18).fill(5)]),
  }));
  assertEqual(call('haymarketQuotas', vm.runInContext('state', context)), [39, 29, 19], 'quota is 39 minus each course handicap');
  // A 36 pts (-3), B 27 (-2), C 18 (-1): C 1st, B 2nd. Pot $30: half each.
  assertEqual(call('calcHaymarketMoney'), [-10, 5, 5], '1st takes half the pot, 2nd the other half, 3rd loses the buy-in');
  assertZeroSum('calcHaymarketMoney', 'Haymarket (pot)');

  const P0 = [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }, { name: 'C', hdcp: 0 }];
  loadState(freshStateLiteral({
    players: P0, gameType: 'haymarket', handicapMode: 'full', pars: pars18, gameOpts: { buyIn: 10, strokeRule: 3 },
    scores: scoresFor([Array(18).fill(4), Array(18).fill(4), Array(18).fill(5)]),
  }));
  assertEqual(call('calcHaymarketMoney'), [-2.5, -2.5, 5], 'a tie for 1st splits 1st place\'s half; the next player is 2nd');

  // Always played off handicaps: picking scratch mode does not touch the quota.
  loadState(freshStateLiteral({ players: P3, gameType: 'haymarket', handicapMode: 'none', gameOpts: { strokeRule: 3 } }));
  assertEqual(call('haymarketQuotas', vm.runInContext('state', context)), [39, 29, 19], 'quota uses the course handicap even in scratch mode');

  // Mid-round the quota is pro-rated: after 9 holes C (-0.5) leads A (-1.5) and B (-5.5).
  loadState(freshStateLiteral({
    players: P3, gameType: 'haymarket', handicapMode: 'full', pars: pars18, gameOpts: { buyIn: 10, strokeRule: 3 },
    scores: scoresFor([Array(9).fill(4), Array(9).fill(5), Array(9).fill(5)]),
  }));
  assertEqual(call('calcHaymarketMoney'), [5, -10, 5], 'mid-round the places follow a pro-rated quota');

  // $20 each, pot $60: 1st $30, 2nd's $30 pays the Greenies/Kennys. A 8 pts (1st), C 6 (2nd), B 5.
  //  hole 1: A's Greenie -- 1st place, so nothing extra; B's $3 Kenny.
  //  hole 2: B's Greenie pick made bogey, so it carries; no Kenny, so it carries.
  //  hole 3 (last): C's $4 Greenie and B's $6 Kenny.
  // A $30; B 3 + 6 = $9; C keeps 30 - 9 = $21 (its own $4 Greenie included).
  loadState(freshStateLiteral({
    players: P0, gameType: 'haymarket', handicapMode: 'full', holeCount: 3, pars: [3, 3, 3, ...Array(15).fill(4)],
    gameOpts: { buyIn: 20, greenieVal: 2, kennyVal: 3, strokeRule: 3 },
    scores: scoresFor([[2, 3, 3], [3, 4, 3], [3, 3, 3]]),
    bonusPoints: { 0: { 0: { hmG: true } }, 1: { 0: { hmK: true }, 1: { hmG: true }, 2: { hmK: true } }, 2: { 2: { hmG: true } } },
  }));
  assertEqual(call('calcHaymarketMoney'), [10, -11, 1], '2nd place\'s half pays the Greenies/Kennys; 1st never wins more than half the pot');
  assertZeroSum('calcHaymarketMoney', 'Haymarket (Greenies/Kennys)');
  const po = call('haymarketPayout');
  assertEqual([po.pot, po.recv.reduce((x, y) => x + y, 0), Math.max(...po.recv)], [60, 60, 30], 'the payout is exactly the pot, and nobody takes more than half');
  const log = call('haymarketPar3Log');
  assertEqual(log.map((r) => [r.greeniePot, r.kennyPot]), [[2, 3], [2, 3], [4, 6]], 'each par 3 shows its value plus what carried in');
  assertEqual(log[1].greenieVoid, true, 'a Greenie pick who missed par is flagged void');

  // The last par 3 always has a winner: the pick stands without par, and takes the carry.
  // B 4 pts (1st), A 3 (2nd), C 2. Pot $30: B $15; A's $15 pays C's $4 Greenie.
  const lastP3 = (bonusPoints) => loadState(freshStateLiteral({
    players: P0, gameType: 'haymarket', handicapMode: 'full', holeCount: 2, pars: [3, 3, ...Array(16).fill(4)],
    gameOpts: { buyIn: 10, greenieVal: 2, kennyVal: 0, strokeRule: 3 },
    scores: scoresFor([[3, 4], [3, 3], [4, 4]]), bonusPoints,
  }));
  lastP3({ 2: { 1: { hmG: true } } });
  assertEqual(call('calcHaymarketMoney'), [1, 5, -6], 'on the last par 3 the picked player wins even with bogey');
  assertEqual(call('haymarketMissingFinalPick'), -1, 'a round with its last par 3 picked can finish');
  lastP3({});
  assertEqual(call('haymarketMissingFinalPick'), 1, 'finishing is held until the last par 3 has a winner');

  // A tie for 2nd splits 2nd's half after the Greenies/Kennys. Pot $40: A $20; D's $2 Greenie; B and C $9 each.
  loadState(freshStateLiteral({
    players: P0.concat([{ name: 'D', hdcp: 0 }]), gameType: 'haymarket', handicapMode: 'full', holeCount: 1, pars: [3, ...Array(17).fill(4)],
    gameOpts: { buyIn: 10, greenieVal: 2, kennyVal: 0, strokeRule: 3 },
    scores: scoresFor([[2], [3], [3], [4]]), bonusPoints: { 3: { 0: { hmG: true } } },
  }));
  assertEqual(call('calcHaymarketMoney'), [10, -1, -1, -8], 'two players tied for 2nd split what is left of 2nd\'s half');

  // Safety net: Greenies/Kennys can never pay out more than 2nd's half.
  loadState(freshStateLiteral({
    players: P0, gameType: 'haymarket', handicapMode: 'full', holeCount: 1, pars: [3, ...Array(17).fill(4)],
    gameOpts: { buyIn: 1, greenieVal: 2, kennyVal: 0, strokeRule: 3 },
    scores: scoresFor([[2], [3], [4]]), bonusPoints: { 2: { 0: { hmG: true } } },
  }));
  assertEqual(call('calcHaymarketMoney'), [0.5, -1, 0.5], 'a $2 Greenie against a $1.50 half pays $1.50 and 2nd keeps $0');

  // A par 3 nobody has finished does not carry yet.
  loadState(freshStateLiteral({
    players: P0, gameType: 'haymarket', handicapMode: 'full', holeCount: 3, pars: [3, 3, 3, ...Array(15).fill(4)],
    gameOpts: { buyIn: 0, greenieVal: 2, kennyVal: 0, strokeRule: 3 },
    scores: { 0: { 0: 3, 1: 3 }, 1: { 1: 3 }, 2: { 1: 3 } },
  }));
  assertEqual(call('haymarketPar3Log').map((r) => r.greeniePot), [2, 2, 4], 'an unfinished par 3 passes nothing on; a finished one does');

  // Picks: one winner per hole, a second tap clears, and Clear on the junk row keeps them.
  loadState(freshStateLiteral({ players: P3, gameType: 'haymarket', holeCount: 1, pars: [3, ...Array(17).fill(4)], scores: { 0: {}, 1: {}, 2: {} }, bonusPoints: { 0: {}, 1: {}, 2: {} }, gameOpts: { buyIn: 0, greenieVal: 2, kennyVal: 2 } }));
  call('setHaymarketAward', 0, 'hmG', 0);
  call('setHaymarketAward', 0, 'hmG', 1);
  assertEqual([0, 1, 2].map((i) => call('isBonusAwarded', i, 0, 'hmG')), [false, true, false], 'a new Greenie pick replaces the old one');
  call('addBonus', 1, 0, 4);
  assertEqual(call('getBonusCount', 1, 0), 1, 'Greenie/Kenny picks are not counted as junk');
  call('removeBonus', 1, 0);
  assertEqual([call('isBonusAwarded', 1, 0, 'hmG'), call('getBonusCount', 1, 0)], [true, 0], 'clearing junk leaves the Greenie in place');
  call('setHaymarketAward', 0, 'hmG', 1);
  assertEqual(call('bonusHolder', 0, 'hmG'), -1, 'tapping the holder again clears the Greenie');
}

// loadState() keeps what it isn't given: drop side bets an earlier test left on.
vm.runInContext('state.sideBets = {}', context);
console.log('Strokes: playing handicaps over 36 (18 on a nine) keep every stroke (B-009)');
{
  const idx = Array.from({ length: 18 }, (_, i) => i + 1);
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  // The minimal round from the backlog: a +5 against a 40 is 45 strokes.
  loadState(freshStateLiteral({
    players: [{ name: 'A', hdcp: -5 }, { name: 'B', hdcp: 40 }],
    handicapMode: 'full', gameType: 'match', holeCount: 18,
    gameOpts: { strokeRule: 4, matchFormat: 'perhole', holeVal: 1 },
    selectedTee: { rating: 72, slope: 113, par: 72 },
    pars: Array(18).fill(4), hdcps: idx,
    scores: scoresFor([Array(18).fill(4), [7, 7, 7, 7, ...Array(14).fill(6)]]),
  }));
  assertEqual(call('getPlayingHandicaps'), [0, 45], '+5 against a 40 on a 113 slope plays off 45');
  const st45 = idx.map((_, h) => call('getStrokesOnHole', 45, h));
  assertEqual(st45, [...Array(9).fill(3), ...Array(9).fill(2)], '45 strokes: 3 on index 1-9, 2 on index 10-18');
  assertEqual(call('calcMoney'), [-5, 5], 'B nets 4,4,4,4,3,3,3,3,3 then 4s and wins 5 holes: [-5, 5], not [4, -4]');
  assertEqual(call('pickUpGross', 1, 0), 4 + 2 + 3, 'a pickup is net double bogey off all three strokes');

  // 54 index against scratch on a 140 slope: 67 strokes.
  loadState(freshStateLiteral({
    players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 54 }],
    handicapMode: 'full', gameType: 'match', holeCount: 18,
    gameOpts: { strokeRule: 4, matchFormat: 'perhole', holeVal: 1 },
    selectedTee: { rating: 72, slope: 140, par: 72 },
    pars: Array(18).fill(4), hdcps: idx,
    scores: scoresFor([Array(18).fill(4), Array(18).fill(8)]),
  }));
  assertEqual(call('getPlayingHandicaps'), [0, 67], '54 x 140/113 = 66.9, so 67 strokes');
  const st67 = idx.map((_, h) => call('getStrokesOnHole', 67, h));
  assertEqual([sum(st67), st67], [67, [...Array(13).fill(4), ...Array(5).fill(3)]], '67 strokes: 4 on index 1-13, 3 on 14-18, all 67 on the card');
  // Gross 8 everywhere: net 4 (halve) on index 1-13, net 5 (lose) on 14-18.
  assertEqual(call('calcMoney'), [5, -5], 'with all 67 strokes B halves 13 holes and loses 5');
  const sd = call('strokesData')[1];
  assertEqual([sd.singles, sd.doubles, sd.multis.map((g) => [g.n, g.holes.length])], [[], [], [[3, 5], [4, 13]]], 'the stroke summary groups 3- and 4-stroke holes');
  const cell = call('scoreCellHTML', 8, 0, 67);
  assertEqual([/sc-dots-n/.test(cell), /<b>4<\/b>/.test(cell), /4 strokes, /.test(cell)], [true, true, true], 'the scorecard shows 4 strokes as a dot and the count');
  assertEqual(/sc-dots-n/.test(call('scoreCellHTML', 4, 0, 20)), false, 'two strokes still draw two dots');

  // A halved nine: 20 strokes over nine holes is two laps and two left over.
  const nineIdx = [7, 3, 15, 1, 9, 5, 17, 11, 13, ...Array(9).fill(0)];
  const r9 = { holeCount: 9, hdcps: nineIdx, gameOpts: { strokeRule: 4 } };
  const st20 = [...Array(9).keys()].map((h) => call('strokesOnHoleFor', r9, 20, h));
  assertEqual([sum(st20), st20], [20, [2, 3, 2, 3, 2, 2, 2, 2, 2]], 'nine-hole 20: 3 on the two hardest holes, 2 elsewhere');
  const st31 = [...Array(9).keys()].map((h) => call('strokesOnHoleFor', r9, 31, h));
  assertEqual([sum(st31), st31], [31, [4, 4, 3, 4, 3, 4, 3, 3, 3]], 'nine-hole 31: 4 on the four hardest, 3 elsewhere');

  // Every total from 0 to 80 (full card) and 0 to 45 (halved nine) lands on the card.
  const totals18 = [], totals9 = [];
  for (let hc = 0; hc <= 80; hc++) totals18.push(sum(idx.map((_, h) => call('strokesOnHoleFor', { holeCount: 18, hdcps: idx, gameOpts: { strokeRule: 4 } }, hc, h))));
  for (let hc = 0; hc <= 45; hc++) totals9.push(sum([...Array(9).keys()].map((h) => call('strokesOnHoleFor', r9, hc, h))));
  assertEqual([totals18, totals9], [[...Array(81).keys()], [...Array(46).keys()]], 'strokes total the playing handicap for every value up to 80 (45 on a nine)');

  // Up to 36 (18 on a nine) the table is exactly the old two-lap one, so no
  // existing round settles differently.
  const old18 = (hc, a) => (hc >= 18 + a ? 2 : hc >= a ? 1 : 0);
  const shuffled = [5, 12, 1, 18, 9, 3, 14, 7, 16, 2, 11, 6, 17, 4, 13, 8, 15, 10];
  const r18 = { holeCount: 18, hdcps: shuffled, gameOpts: { strokeRule: 4 } };
  const r18nine = { holeCount: 9, hdcps: shuffled, gameOpts: {} }; // a pre-rule-2 nine plays off full indexes
  const ranks9 = [3, 6, 1, 9, 5, 2, 7, 4, 8]; // rank of each hole among shuffled.slice(0, 9)
  const old9 = (hc, k) => (hc >= 9 + k ? 2 : hc >= k ? 1 : 0);
  const r9b = { holeCount: 9, hdcps: shuffled, gameOpts: { strokeRule: 4 } };
  let same = true;
  for (let hc = -10; hc <= 36; hc++)
    for (let h = 0; h < 18; h++) {
      if (call('strokesOnHoleFor', r18, hc, h) !== old18(hc, shuffled[h])) same = false;
      if (h < 9 && call('strokesOnHoleFor', r18nine, hc, h) !== old18(hc, shuffled[h])) same = false;
      if (h < 9 && hc <= 18 && call('strokesOnHoleFor', r9b, hc, h) !== old9(hc, ranks9[h])) same = false;
    }
  assertEqual(same, true, 'handicaps -10..36 (-10..18 on a halved nine) get exactly the strokes they got before');
}

console.log('Strokes past two a hole: auditor probes across formats, nines and seat order (B-009)');
{
  const idx = Array.from({ length: 18 }, (_, i) => i + 1);
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const tee = { rating: 72, slope: 113, par: 72 };
  // Stableford by hand: one hole, par 4, index 1. B plays off 45, so 3 strokes
  // there. A gross 4 = net par = 0 pts; B gross 6 = net 3 = birdie = 2 pts.
  // At $1/pt that is [-2, 2]. The capped table gave B net 4 = 0 pts = [0, 0].
  loadState(freshStateLiteral({
    players: [{ name: 'A', hdcp: -5 }, { name: 'B', hdcp: 40 }],
    handicapMode: 'full', gameType: 'stableford', holeCount: 1, selectedTee: tee,
    gameOpts: { strokeRule: 4, ptVal: 1 }, scores: scoresFor([[4], [6]]),
  }));
  assertEqual([call('getPlayingHandicaps'), call('calcStablefordMoney')], [[0, 45], [-2, 2]], 'Stableford: 45 strokes puts 3 on index 1, so gross 6 is a net birdie: [-2, 2]');

  // Skins by hand: 3 players off 0 / 20 / 45 (113 slope, rating = par).
  // Hole 1 (index 1): A 4, B 5 (2 strokes, net 3), C 6 (3 strokes, net 3) -> tie, carries.
  // Hole 2 (index 2): A 4, B 6 (net 4), C 6 (net 3) -> C wins 2 skins.
  // At $5 a skin with 3 players C collects 2 x 5 from each of A and B: [-10, -10, 20].
  loadState(freshStateLiteral({
    players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 20 }, { name: 'C', hdcp: 45 }],
    handicapMode: 'full', gameType: 'skins', holeCount: 2, selectedTee: tee,
    gameOpts: { strokeRule: 4, carry: true, skinVal: 5 },
    scores: scoresFor([[4, 4], [5, 6], [6, 6]]),
  }));
  assertEqual(call('getPlayingHandicaps'), [0, 20, 45], 'skins field plays off 0 / 20 / 45');
  const skins = call('calcSkinsMoney');
  assertEqual([skins, sum(skins)], [[-10, -10, 20], 0], 'skins: the 3-stroke hole ties and carries, C takes both skins on hole 2');

  // Halved nine on rule 3: a 54 index plays 27 x 113/113 + (36 - 36) = 27 for
  // the nine, so 3 strokes on every hole, total 27.
  loadState(freshStateLiteral({
    players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 54 }],
    handicapMode: 'full', gameType: 'match', holeCount: 9, selectedTee: tee,
    pars: Array(18).fill(4), hdcps: [7, 3, 15, 1, 9, 5, 17, 11, 13, ...Array(9).fill(0)],
    gameOpts: { strokeRule: 4, matchFormat: 'perhole', holeVal: 1 },
    scores: scoresFor([Array(9).fill(4), [7, 7, 7, 7, 8, 8, 8, 6, 6]]),
  }));
  const st27 = [...Array(9).keys()].map((h) => call('getStrokesOnHole', 27, h));
  assertEqual([call('getPlayingHandicaps'), st27], [[0, 27], Array(9).fill(3)], 'halved nine: 54 index is 27 for the nine, 3 strokes a hole');
  // Nets 4,4,4,4,5,5,5,3,3: B halves 4, loses 3, wins 2 -> A +1.
  assertEqual(call('calcMoney'), [1, -1], 'halved nine per-hole match off 3 strokes a hole: [1, -1]');

  // A legacy nine (no strokeRule) plays off full 18-hole indexes: odd indexes
  // 1..17, hc 40. It predates rule 4, so it keeps the two-a-hole table it was
  // paid off (B-009 round 2): 2 on every hole, not 3,3,2,2,2,2,2,2,2. Only a
  // pre-rule-2 nine plays off 18-hole indexes, so no rule-4 round reaches this.
  const legacy = { holeCount: 9, hdcps: [1, 3, 5, 7, 9, 11, 13, 15, 17], gameOpts: {} };
  const stL = [...Array(9).keys()].map((h) => call('strokesOnHoleFor', legacy, 40, h));
  assertEqual(stL, Array(9).fill(2), 'legacy nine off 18-hole indexes: hc 40 keeps the old 2 a hole');

  // Matches the backlog's closed form floor(hc/18) + (hc % 18 >= index) for
  // every index 1-18 and hc 0..120, and per nine floor(hc/9) + (hc % 9 >= rank).
  const r18 = { holeCount: 18, hdcps: [5, 12, 1, 18, 9, 3, 14, 7, 16, 2, 11, 6, 17, 4, 13, 8, 15, 10], gameOpts: { strokeRule: 4 } };
  const r9 = { holeCount: 9, hdcps: [5, 12, 1, 18, 9, 3, 14, 7, 16], gameOpts: { strokeRule: 4 } };
  const ranks9 = [3, 6, 1, 9, 5, 2, 7, 4, 8];
  let closed = true;
  for (let hc = 0; hc <= 120; hc++)
    for (let h = 0; h < 18; h++) {
      if (call('strokesOnHoleFor', r18, hc, h) !== Math.floor(hc / 18) + (hc % 18 >= r18.hdcps[h] ? 1 : 0)) closed = false;
      if (h < 9 && call('strokesOnHoleFor', r9, hc, h) !== Math.floor(hc / 9) + (hc % 9 >= ranks9[h] ? 1 : 0)) closed = false;
    }
  assertEqual(closed, true, 'stroke table equals floor(hc/holes) + (hc mod holes >= index) for hc 0..120');

  // Zero-sum and seat order: shuffle the seats and the money follows the players.
  const players = [{ name: 'A', hdcp: -5 }, { name: 'B', hdcp: 40 }, { name: 'C', hdcp: 22 }, { name: 'D', hdcp: 54 }];
  const cards = [
    [4, 5, 3, 4, 4, 5, 4, 3, 5, 4, 4, 5, 3, 4, 4, 5, 4, 4],
    [7, 8, 6, 7, 6, 8, 7, 5, 7, 6, 7, 8, 5, 6, 7, 8, 6, 7],
    [5, 6, 4, 6, 5, 6, 5, 4, 6, 5, 5, 6, 4, 5, 6, 6, 5, 5],
    [8, 9, 6, 8, 7, 9, 8, 6, 8, 7, 8, 9, 6, 7, 8, 9, 7, 8],
  ];
  const games = [
    ['skins', 'calcSkinsMoney', { carry: true, skinVal: 2 }],
    ['stableford', 'calcStablefordMoney', { ptVal: 1 }],
    ['nassau', 'calcNassauMoney', { front: 5, back: 5, overall: 10, press: false }],
  ];
  const perm = [2, 0, 3, 1]; // new seat s holds old player perm[s]
  for (const [gameType, fn, opts] of games) {
    const base = { handicapMode: 'full', gameType, holeCount: 18, selectedTee: tee, gameOpts: Object.assign({ strokeRule: 4 }, opts) };
    loadState(freshStateLiteral(Object.assign({}, base, { players, scores: scoresFor(cards) })));
    const hc = call('getPlayingHandicaps');
    const a = call(fn);
    loadState(freshStateLiteral(Object.assign({}, base, { players: perm.map((i) => players[i]), scores: scoresFor(perm.map((i) => cards[i])) })));
    const b = call(fn);
    assertEqual([hc, Math.abs(sum(a)) < 1e-9, perm.map((i) => a[i])], [[0, 45, 27, 59], true, b], `${gameType} with 45 and 59 strokes nets to $0 and follows the players when seats move`);
  }
  // Vegas: teams follow the same seats.
  const vbase = { handicapMode: 'full', gameType: 'vegas', holeCount: 18, selectedTee: tee };
  loadState(freshStateLiteral(Object.assign({}, vbase, { players, scores: scoresFor(cards), gameOpts: { strokeRule: 4, vegasTeams: [[0, 3], [1, 2]], vegasVal: 1, vegasFlip: true } })));
  const va = call('calcVegasMoney');
  loadState(freshStateLiteral(Object.assign({}, vbase, { players: perm.map((i) => players[i]), scores: scoresFor(perm.map((i) => cards[i])), gameOpts: { strokeRule: 4, vegasTeams: [[1, 2], [3, 0]], vegasVal: 1, vegasFlip: true } })));
  const vb = call('calcVegasMoney');
  assertEqual([Math.abs(sum(va)) < 1e-9, perm.map((i) => va[i])], [true, vb], 'Vegas with 3- and 4-stroke holes nets to $0 and follows the players');

  // Cross-round stats net the card off the same uncapped table: 45 strokes,
  // gross 6 on all 18 par 4s -> 9 holes net 3 (-1) and 9 net 4 (0) = -9 net.
  const saved = { holeCount: 18, pars: Array(18).fill(4), hdcps: idx, handicapMode: 'full', selectedTee: tee,
    gameOpts: { strokeRule: 4 }, players: [{ name: 'A', hdcp: -5 }, { name: 'B', hdcp: 40 }],
    scores: scoresFor([Array(18).fill(4), Array(18).fill(6)]) };
  const hcS = call('playingHandicapsFor', saved);
  let netDiff = 0;
  for (let h = 0; h < 18; h++) netDiff += 6 - 4 - call('strokesOnHoleFor', saved, hcS[1], h);
  assertEqual([hcS, netDiff], [[0, 45], -9], 'stats: a saved round off 45 nets 9 under, not 0 under');
}

console.log('Strokes past two a hole: saved rounds before rule 4 settle as paid (B-009)');
{
  const idx = Array.from({ length: 18 }, (_, i) => i + 1);
  const sum = (a) => a.reduce((x, y) => x + y, 0);
  const minimal = (gameOpts) => freshStateLiteral({
    players: [{ name: 'A', hdcp: -5 }, { name: 'B', hdcp: 40 }],
    handicapMode: 'full', gameType: 'match', holeCount: 18, gameOpts,
    selectedTee: { rating: 72, slope: 113, par: 72 }, pars: Array(18).fill(4), hdcps: idx,
    scores: scoresFor([Array(18).fill(4), [7, 7, 7, 7, ...Array(14).fill(6)]]),
  });
  // Rule 3: course handicaps, so B plays off 45 -- but strokes stop at two.
  loadState(minimal({ strokeRule: 3, matchFormat: 'perhole', holeVal: 1 }));
  const st3 = idx.map((_, h) => call('getStrokesOnHole', 45, h));
  assertEqual([call('getPlayingHandicaps'), st3, call('calcMoney'), call('pickUpGross', 1, 0)], [[0, 45], Array(18).fill(2), [4, -4], 8], 'a saved rule-3 round off 45 keeps 2 a hole and settles [4, -4] as paid');
  // No strokeRule: strokes off the raw index, so B plays off 45 too.
  loadState(minimal({ matchFormat: 'perhole', holeVal: 1 }));
  assertEqual([call('getPlayingHandicaps'), call('calcMoney')], [[0, 45], [4, -4]], 'a saved round with no strokeRule off 45 settles [4, -4] as paid');
  for (const rule of [undefined, 2, 3]) {
    const r = { holeCount: 18, hdcps: idx, gameOpts: rule ? { strokeRule: rule } : {} };
    const t40 = idx.map((_, h) => call('strokesOnHoleFor', r, 40, h));
    const t45 = idx.map((_, h) => call('strokesOnHoleFor', r, 45, h));
    assertEqual([sum(t40), Math.max(...t40), sum(t45), Math.max(...t45)], [36, 2, 36, 2], `strokeRule ${rule}: hc 40 and 45 keep the old capped table (36, 2 a hole)`);
  }
  const nine3 = { holeCount: 9, hdcps: [7, 3, 15, 1, 9, 5, 17, 11, 13], gameOpts: { strokeRule: 3 } };
  assertEqual([...Array(9).keys()].map((h) => call('strokesOnHoleFor', nine3, 20, h)), Array(9).fill(2), 'a saved rule-3 halved nine off 20 keeps 2 a hole');
  // The same rounds on rule 4 get every stroke.
  loadState(minimal({ strokeRule: 4, matchFormat: 'perhole', holeVal: 1 }));
  assertEqual(call('calcMoney'), [-5, 5], 'the minimal round on rule 4 settles [-5, 5]');

  // A fresh round is stamped with rule 4 at the first tee.
  loadState(freshStateLiteral({ players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 40 }], gameType: 'none', gameOpts: { strokeRule: 3 } }));
  // startRound goes on to scroll and push the hole screen; stub just those.
  Object.assign(sandbox, { scrollTo() {}, history: makeGenericMock() });
  call('startRound');
  delete sandbox.scrollTo; delete sandbox.history;
  assertEqual([vm.runInContext('STROKE_RULE', context), vm.runInContext('state.gameOpts.strokeRule', context)], [4, 4], 'startRound stamps strokeRule 4 on a new round');
  // startRound reads the side-bet toggles from the DOM mocks and switches them on; later tests assume none.
  vm.runInContext('state.sideBets = defaultSideBets()', context);
}

console.log('Strokes past two a hole, round 2: rules before 4 are byte-for-byte the origin/main table (B-009)');
{
  // origin/main's strokesOnHoleFor, copied verbatim as the oracle (nineRanks is unchanged).
  const ctxNineRanks = (hd) => call('nineRanks', hd);
  const oldTable = (r, hc, h) => {
    const hd = r.hdcps || [];
    if (9 === r.holeCount && !!r.gameOpts && r.gameOpts.strokeRule >= 2) {
      const k = ctxNineRanks(hd)[h];
      return null == k ? 0 : hc >= 9 + k ? 2 : hc >= k ? 1 : 0;
    }
    const a = hd[h];
    return hc >= 18 + a ? 2 : hc >= a ? 1 : 0;
  };
  // Cards with junk entries too: a 0, a duplicate, a 19, a missing index.
  const cards = [
    Array.from({ length: 18 }, (_, i) => i + 1),
    [5, 12, 1, 18, 9, 3, 14, 7, 16, 2, 11, 6, 17, 4, 13, 8, 15, 10],
    [0, 3, 3, 19, 9, 1, 7, null, 5, 2, 4, 6, 8, 10, 12, 14, 16, 18],
  ];
  let diffs = 0, n = 0;
  for (const hdcps of cards)
    for (const holeCount of [9, 18])
      for (const gameOpts of [undefined, {}, { strokeRule: 2 }, { strokeRule: 3 }])
        for (let hc = -10; hc <= 120; hc++)
          for (let h = 0; h < holeCount; h++) {
            const r = { holeCount, hdcps, gameOpts };
            n++;
            if (call('strokesOnHoleFor', r, hc, h) !== oldTable(r, hc, h)) diffs++;
          }
  assertEqual([n > 30000, diffs], [true, 0], 'no rule / rule 2 / rule 3 rounds get exactly the origin/main strokes for hc -10..120, 9 and 18 holes, junk indexes included');

  // A saved rule-2 halved nine (index, not course handicap): 54 vs 0 halves to
  // 27, the old table gives 2 a hole = 18, so B nets gross - 2 everywhere.
  // Gross 6 on par 4: net 4 halves all nine -> [0, 0]. On rule 4 (3 a hole) B
  // nets 3 and wins all nine -> [-9, 9].
  const nine = (rule) => freshStateLiteral({
    players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 54 }], handicapMode: 'full', gameType: 'match',
    holeCount: 9, pars: Array(18).fill(4), hdcps: [7, 3, 15, 1, 9, 5, 17, 11, 13, ...Array(9).fill(0)],
    gameOpts: { strokeRule: rule, matchFormat: 'perhole', holeVal: 1 },
    scores: scoresFor([Array(9).fill(4), Array(9).fill(6)]),
  });
  loadState(nine(2));
  assertEqual([call('getPlayingHandicaps'), call('calcMatchMoney')], [[0, 27], [0, 0]], 'saved rule-2 nine off 27 keeps 2 a hole: all halved, [0, 0] as paid');
  loadState(nine(4));
  assertEqual(call('calcMatchMoney'), [-9, 9], 'the same nine on rule 4 (3 a hole): B nets 3 and wins all nine, [-9, 9]');

  // Bumping STROKE_RULE to 4 must not move Haymarket quotas: they are worked
  // off course handicaps, which rule 3 and rule 4 compute the same way.
  const hm = (rule) => freshStateLiteral({
    players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 40 }, { name: 'C', hdcp: 54 }], handicapMode: 'full',
    gameType: 'haymarket', holeCount: 18, selectedTee: { rating: 74.1, slope: 141, par: 72 },
    gameOpts: rule ? { strokeRule: rule } : {},
  });
  const q = [undefined, 3, 4].map((rule) => (loadState(hm(rule)), call('haymarketQuotas', vm.runInContext('state', context))));
  assertEqual([q[0], q[1]], [q[2], q[2]], 'Haymarket quotas are the same for no rule, rule 3 and rule 4');
}

console.log('Strokes past two a hole: 3+ strokes draw one dot and the count on the hole screen (B-009)');
{
  assertEqual([1, 2, 3, 5].map((n) => call('strokeDots', n)), ['●', '●●', '●', '●'], 'the row badge: 1 and 2 dots as before, one dot for 3+ (its text says "N strokes")');
  assertEqual([1, 2, 3, 5].map((n) => call('strokeDots', n, true)), ['●', '●●', '●3', '●5'], 'the dots over the score: 1 and 2 as before, one dot and the count for 3+');
  loadState(freshStateLiteral({
    players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 40 }],
    handicapMode: 'full', gameType: 'skins', holeCount: 18, selectedTee: { rating: 72, slope: 113, par: 72 },
    gameOpts: { strokeRule: 4, carry: true, skinVal: 1 }, scores: scoresFor([[4], [5]]),
  }));
  assertEqual([call('maxStrokesOnHole', 40), call('maxStrokesOnHole', 36), call('maxStrokesOnHole', 0)], [3, 2, 0], 'maxStrokesOnHole finds the most strokes on any hole');
}

console.log('Haymarket points: score rows, the quota board and the scorecard all read the same gross points');
{
  const P2 = [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 10 }];
  loadState(freshStateLiteral({
    players: P2, gameType: 'haymarket', handicapMode: 'full', pars: Array(18).fill(4), gameOpts: { buyIn: 10, strokeRule: 3 },
    scores: scoresFor([[3, 4, 5, 6], [4, 4, 4, 4]]), sideBets: {},
  }));
  assertEqual([call('haymarketPointsOn', 0, 0), call('haymarketPointsOn', 0, 3), call('haymarketPointsOn', 0, 4)], [4, 0, null], 'points on a hole: birdie 4, double 0, unplayed null');
  assertEqual(/Birdie<br><span class="hm-res-pts">\+4 pts/.test(call('haymarketResultHTML', 3, 4, false)), true, 'a score row shows the gross result and the points it earns');
  assertEqual(/Picked up.*\+0 pts/.test(call('haymarketResultHTML', 7, 4, true)), true, 'a pickup earns nothing');
  assertEqual(call('haymarketHidesStrokes'), true, 'Haymarket hides handicap strokes on the score rows');
  const board = call('haymarketBoardHTML', 0);
  // A: 4+2+1+0 = 7 of 39; B: 2 x 4 = 8 of 29.
  assertEqual([/<b>7<\/b> \/ 39/.test(board), /Needs <b>32<\/b>/.test(board), /<b>8<\/b> \/ 29/.test(board), /\+4 pts on 1/.test(board)], [true, true, true, true], 'the board shows points against quota, what is still needed, and the hole on screen');
  const rows = call('haymarketScorecardRows', 9, true);
  assertEqual([/A <small>Q39/.test(rows), /−32<\/td><\/tr>/.test(rows)], [true, true], 'the scorecard lists points per hole and what is left of the quota');
  const rib = call('haymarketRibbonHTML');
  assertEqual([/7\/39 <small>pts<\/small>/.test(rib), /needs 32</.test(rib), /needs 21</.test(rib), (rib.match(/hm-rib-tag/g) || []).length], [true, true, true, 1], 'the top strip labels points vs quota, shows what each still needs, and tags one leader');
  assertEqual([call('haymarketNeedText', { pts: 30, quota: 27, played: 4 }), call('haymarketNeedText', { pts: 40, quota: 39, played: 18 }), call('haymarketNeedText', { pts: 35, quota: 39, played: 18 })], ['+3 over', 'Made it +1', 'Short 4'], 'past quota it reads "over"; at the end "Made it" or "Short"');
}

console.log('Side-bet bonus buttons: each button stores the category it shows (B-020)');
{
  // Render the real hole into a captured #score-inputs, then run each button's data-act.
  const doc = sandbox.document;
  const origGet = doc.getElementById;
  const scoreInputs = { innerHTML: '' };
  doc.getElementById = (id) => (id === 'score-inputs' ? scoreInputs : origGet(id));
  vm.runInContext('isSpectator=false;', context);
  const renderButtons = (player) => {
    realRenderHole.call(context);
    const rows = scoreInputs.innerHTML.split('class="bonus-row"').slice(1);
    const btns = [];
    const re = /<button class="bonus-btn( awarded)?" aria-pressed="\w+" data-act="([^"]+)">([^<]+)<\/button>/g;
    let mm;
    while ((mm = re.exec(rows[player]))) btns.push({ awarded: !!mm[1], act: mm[2], label: mm[3] });
    return btns;
  };
  const sideState = (snake, junk) => freshStateLiteral({
    players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }], holeCount: 9, currentHole: 0,
    pars: Array(18).fill(4), gameType: 'skins', gameOpts: { skinVal: 1, carry: false, strokeRule: 3 },
    scores: { 0: {}, 1: {} }, bonusPoints: { 0: {}, 1: {} },
    sideBets: { skins: { on: false, val: 1, carry: false }, snake: { on: snake, val: 5 }, junk: { on: junk, val: 2 } },
  });
  const cats = call('eval', 'SIDE_CATS');
  for (const [snake, junk, name] of [[false, true, 'Junk alone'], [true, false, 'Snake alone'], [true, true, 'Snake + Junk']]) {
    loadState(sideState(snake, junk));
    const labels = renderButtons(0).map((b) => b.label);
    const want = [].concat(snake ? ['3-Putt'] : [], junk ? ['Greenie', 'Sandy', 'Barkie', 'Birdie', 'Eagle', 'Polie'] : []);
    assertEqual(labels, want, `${name}: the buttons shown are ${want.join(', ')}`);
    const stored = [], lit = [], cleared = [];
    labels.forEach((label, pos) => {
      loadState(sideState(snake, junk));
      vm.runInContext(renderButtons(0)[pos].act, context);
      const rec = JSON.parse(vm.runInContext('JSON.stringify(state.bonusPoints[0][0])', context));
      stored.push(Object.keys(rec).map((k) => cats[k]).join('+'));
      const after = renderButtons(0)[pos];
      lit.push(after.awarded);
      vm.runInContext(after.act, context);
      cleared.push(vm.runInContext('Object.keys(state.bonusPoints[0][0]).length', context));
    });
    assertEqual(stored, labels, `${name}: tapping each button stores the category on its label`);
    assertEqual(lit, labels.map(() => true), `${name}: the tapped button lights up as awarded`);
    assertEqual(cleared, labels.map(() => 0), `${name}: tapping a lit button removes that same category`);
  }
  // The backlog round: Junk alone, Greenie for A on hole 1 pays A $2 from B.
  loadState(sideState(false, true));
  const greenie = renderButtons(0).find((b) => b.label === 'Greenie');
  vm.runInContext(greenie.act, context);
  assertEqual(JSON.parse(vm.runInContext('JSON.stringify(state.bonusPoints[0][0])', context)), { 1: true }, 'Junk alone: Greenie for A stores key 1 (Greenie), not key 0 (3-Putt)');
  assertEqual(JSON.parse(vm.runInContext('JSON.stringify(sideBetParts().junk)', context)), [2, -2], 'Junk alone: a Greenie pays A $2 from B');
  doc.getElementById = origGet;
  vm.runInContext('state.sideBets = defaultSideBets()', context);
}

console.log('Side-bet keys: a Greenie never counts as a 3-putt for the snake, and a 3-putt is never junk');
{
  loadState(freshStateLiteral({
    players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }], holeCount: 9, pars: Array(18).fill(4),
    gameType: 'skins', gameOpts: { skinVal: 1, carry: false, strokeRule: 3 }, scores: { 0: {}, 1: {} },
    bonusPoints: { 0: { 0: { 1: true } }, 1: { 0: { 0: true } } },
    sideBets: { skins: { on: false, val: 1, carry: false }, snake: { on: true, val: 5 }, junk: { on: true, val: 2 } },
  }));
  const parts = JSON.parse(vm.runInContext('JSON.stringify(sideBetParts())', context));
  assertEqual([parts.junk, parts.snake], [[2, -2], [5, -5]], 'A\'s Greenie pays Junk to A; B\'s 3-putt makes B hold the snake');
  vm.runInContext('state.sideBets = defaultSideBets()', context);
}

console.log('Bonus buttons, audit of B-020: main games and no side bets keep their keys; old shifted rounds settle as stored');
{
  const doc = sandbox.document;
  const origGet = doc.getElementById;
  const scoreInputs = { innerHTML: '' };
  doc.getElementById = (id) => (id === 'score-inputs' ? scoreInputs : origGet(id));
  vm.runInContext('isSpectator=false;', context);
  const buttons = (player) => {
    realRenderHole.call(context);
    const rows = scoreInputs.innerHTML.split('class="bonus-row"').slice(1);
    if (!rows.length) return null;
    const btns = [];
    const re = /<button class="bonus-btn( awarded)?" aria-pressed="\w+" data-act="([^"]+)">([^<]+)<\/button>/g;
    let mm;
    while ((mm = re.exec(rows[player]))) btns.push({ awarded: !!mm[1], act: mm[2], label: mm[3] });
    return btns;
  };
  const base = (over) => freshStateLiteral(Object.assign({
    players: [{ name: 'A', hdcp: 0 }, { name: 'B', hdcp: 0 }], holeCount: 9, currentHole: 0,
    pars: Array(18).fill(4), scores: { 0: {}, 1: {} }, bonusPoints: { 0: {}, 1: {} },
    sideBets: { skins: { on: false, val: 1, carry: false }, snake: { on: false, val: 5 }, junk: { on: false, val: 2 } },
  }, over));
  const mains = [
    ['dots', { dotVal: 1, strokeRule: 3 }, ['Greenie', 'Sandy', 'Barkie', 'Birdie', 'Eagle', 'Polie']],
    ['bingo', { ptVal: 1, strokeRule: 3 }, ['Bingo', 'Bango', 'Bongo']],
    ['snake', { potVal: 5, strokeRule: 3 }, ['3-Putt']],
  ];
  for (const [gameType, gameOpts, want] of mains) {
    const mk = () => base({ gameType, gameOpts });
    loadState(mk());
    assertEqual(buttons(0).map((b) => b.label), want, `${gameType} main game: buttons are ${want.join(', ')}`);
    const keys = [], lit = [], cleared = [];
    want.forEach((label, pos) => {
      loadState(mk());
      vm.runInContext(buttons(0)[pos].act, context);
      keys.push(Object.keys(JSON.parse(vm.runInContext('JSON.stringify(state.bonusPoints[0][0])', context))).map(Number));
      const after = buttons(0)[pos];
      lit.push(after.awarded);
      vm.runInContext(after.act, context);
      cleared.push(vm.runInContext('Object.keys(state.bonusPoints[0][0]).length', context));
    });
    assertEqual(keys, want.map((_, i) => [i]), `${gameType} main game: button n still stores key n (unchanged)`);
    assertEqual(lit, want.map(() => true), `${gameType} main game: the tapped button lights up`);
    assertEqual(cleared, want.map(() => 0), `${gameType} main game: tapping it again removes it`);
  }
  // Dots: one Greenie for A in a 2-player $1 dot game pays A $1 from B.
  loadState(base({ gameType: 'dots', gameOpts: { dotVal: 1, strokeRule: 3 } }));
  vm.runInContext(buttons(0)[0].act, context);
  assertEqual(JSON.parse(vm.runInContext('JSON.stringify(calcBonusMoney())', context)), [1, -1], 'dots: one dot for A pays [1, -1]');
  // Skins with no side bets: no bonus section at all.
  loadState(base({ gameType: 'skins', gameOpts: { skinVal: 1, carry: false, strokeRule: 3 } }));
  assertEqual(buttons(0), null, 'skins with no side bets draws no bonus buttons');
  // A Junk-alone round saved before the fix: A tapped Greenie (stored 0), B tapped Sandy (stored 1).
  // There is no migration, so it settles exactly as stored: B +$2 from A (the truth was $0 each),
  // and B's old Sandy now shows as a lit Greenie.
  const legacy = () => base({
    gameType: 'skins', gameOpts: { skinVal: 1, carry: false, strokeRule: 3 },
    bonusPoints: { 0: { 0: { 0: true } }, 1: { 0: { 1: true } } },
    sideBets: { skins: { on: false, val: 1, carry: false }, snake: { on: false, val: 5 }, junk: { on: true, val: 2 } },
  });
  loadState(legacy());
  assertEqual(JSON.parse(vm.runInContext('JSON.stringify(sideBetParts().junk)', context)), [-2, 2], 'old shifted round: junk settles from the stored keys, unchanged by the fix');
  assertEqual(buttons(1).filter((b) => b.awarded).map((b) => b.label), ['Greenie'], 'old shifted round: B\'s stored key 1 shows as Greenie');
  assertEqual(buttons(0).filter((b) => b.awarded).length, 0, 'old shifted round: A\'s stored key 0 has no button with Junk alone');
  vm.runInContext('removeBonus(0,0)', context);
  assertEqual(vm.runInContext('Object.keys(state.bonusPoints[0][0]).length', context), 0, 'Clear removes a hidden stored 3-putt key');
  // Turning Snake on later puts the snake on A, who tapped Greenie before the fix.
  const withSnake = legacy();
  withSnake.sideBets.snake.on = true;
  loadState(withSnake);
  assertEqual(JSON.parse(vm.runInContext('JSON.stringify(sideBetParts().snake)', context)), [-5, 5], 'old shifted round: turning Snake on later puts the snake on A');
  doc.getElementById = origGet;
  vm.runInContext('state.sideBets = defaultSideBets()', context);
}

// ---------------------------------------------------------------------------
// B-024: a Wolf order edit leaves the holes already played alone, wherever the
// player happens to be looking when they save it.
// ---------------------------------------------------------------------------
{
  const lone = (wolf) => ({ wolf, partners: [] });
  const round = (over) => freshStateLiteral(Object.assign({
    players: ['A', 'B', 'C', 'D'].map((name) => ({ name, hdcp: 0 })),
    pars: Array(18).fill(4), holeCount: 9, handicapMode: 'none', gameType: 'wolf', started: true,
    gameOpts: { wolfVal: 1, lone2x: true, strokeRule: 3 },
    scores: { 0: { 0: 4, 1: 4, 2: 4 }, 1: { 0: 5, 1: 3, 2: 5 }, 2: { 0: 5, 1: 5, 2: 5 }, 3: { 0: 5, 1: 5, 2: 3 } },
    wolfHoles: { 0: lone(0), 1: lone(1), 2: lone(2) }, wolfBreakouts: {}, pickedUp: {},
  }, over));
  const read = (expr) => JSON.parse(vm.runInContext(`JSON.stringify(${expr})`, context));
  const reorder = (order) => vm.runInContext(`_erWolfOrder = ${JSON.stringify(order)}; saveEditRound()`, context);
  const paid = [6, 14, -18, -2];
  for (const currentHole of [0, 1, 2, 3]) {
    loadState(round({ currentHole }));
    assertEqual(read('calcWolfMoney()'), paid, `wolf order, on hole ${currentHole + 1}: money before the edit`);
    reorder([0, 2, 1, 3]);
    assertEqual(read('state.gameOpts.wolfOrder'), [0, 2, 1, 3], `wolf order, on hole ${currentHole + 1}: the edit is saved`);
    assertEqual(read('calcWolfMoney()'), paid, `wolf order, on hole ${currentHole + 1}: played holes still pay the same`);
    assertEqual(read('[0,1,2].map(getWolfForHole)'), [0, 1, 2], `wolf order, on hole ${currentHole + 1}: played holes still name the Wolf they were played with`);
    assertEqual(read('[4,5,6].map(getWolfForHole)'), [0, 2, 1], `wolf order, on hole ${currentHole + 1}: holes to come follow the new order`);
  }
  // Correcting the pick on a played hole keeps its Wolf: B partners D on hole 2.
  loadState(round({ currentHole: 3 }));
  reorder([0, 2, 1, 3]);
  vm.runInContext('toggleWolfPartner(1, 3)', context);
  assertEqual(read('[state.wolfHoles[1].wolf, state.wolfHoles[1].partners]'), [1, [3]], 'wolf order: a corrected pick on a played hole keeps its Wolf');
  // Picks made ahead on holes nobody has played: dropped if their Wolf changed
  // (even behind the hole on screen), kept if not.
  loadState(round({ currentHole: 6, wolfHoles: { 0: lone(0), 1: lone(1), 2: lone(2), 3: lone(3), 5: lone(1) } }));
  reorder([0, 2, 1, 3]);
  assertEqual(read('Object.keys(state.wolfHoles)'), ['0', '1', '2', '3'], 'wolf order: an unplayed pick goes only if its Wolf changed');
  // A conceded hole is played, scores or not. A Breakout still outranks the order.
  loadState(round({
    currentHole: 0,
    wolfHoles: { 0: lone(0), 1: lone(1), 2: lone(2), 3: lone(3), 5: { wolf: 1, partners: [], conceded: 'sheep' }, 6: lone(0) },
    wolfBreakouts: { 6: 0, 7: 0 },
  }));
  const conceded = read('calcWolfMoney()');
  reorder([0, 2, 1, 3]);
  assertEqual(read('calcWolfMoney()'), conceded, 'wolf order: a conceded hole keeps its pick and its money');
  assertEqual(read('[getWolfForHole(6), getWolfForHole(7), !!state.wolfHoles[6]]'), [0, 0, true], 'wolf order: a Breakout and the pick made on it survive');
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
