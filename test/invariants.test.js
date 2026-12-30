#!/usr/bin/env node
'use strict';
// Randomized invariant hunt over every money game. Loads the app's inline
// scripts from index.html into a vm sandbox (the same way calc.test.js does),
// generates random rounds and checks properties that must hold for ANY round:
//
//   1. every settlement sums to $0 and holds no NaN/undefined/Infinity;
//   2. rounding to cents keeps it zero-sum, and the minimal payments
//      reproduce each player's net exactly, nobody paying themselves;
//   3. building the card hole by hole gives the same money as one pass, and
//      the money replay (computeRunningTotals) agrees with it at every hole;
//   4. a save -> reload round trip through the stored form changes nothing,
//      and a finished round's stored money equals what it re-settles to;
//   5. reordering the roster (with every index-bearing field remapped)
//      changes nobody's money;
//   6. when every player has the same net score on every hole, everyone
//      nets $0 in the symmetric games;
//   7. strokes per hole follow the stroke index order and total the
//      playing handicap; playing handicaps are whole, off the low man and
//      independent of roster order; a picked-up hole nets double bogey;
//   8. doubling every stake doubles everyone's money, and the per-bet
//      breakdown and the per-hole money log both add back up to the total;
//   9. swapping the teams, or the two players inside a team, changes nothing;
//      which nine a 9-hole card is labelled with changes nothing; scratch
//      mode is the same as everyone carrying one handicap; moving every
//      whole handicap up by the same amount changes nothing;
//  10. in the per-hole games, the round's money is the sum of what each hole
//      pays on its own; a carry-skins round pays out every hole's stake;
//  11. any scoring tap (score, pick-up, junk, wolf / banker / press / award
//      picks) followed by the same number of Undos restores the money;
//  12. an Edit Round stake change (from stakeChangeHole()) never reprices a
//      hole already played, in the games that settle hole by hole;
//  13. front or back nine is only a label; adding the same whole number to
//      every index changes nobody's strokes; a nine with hand-typed duplicate
//      or blank stroke indexes still totals the half handicap;
//  14. the simple games match an independent rules oracle (Stableford, Match
//      per hole, Skins without carry, individual Nassau without presses,
//      Sixes, Vegas);
//  15. ragged cards (a score missing here and there) keep 1, 2, 4, 5 and 8;
//  16. viewing a finished round from a fresh launch shows the money it was
//      settled for;
//  17. "Same as last time?" starts a clean card on the same setup: replaying
//      the old round's scores and picks on it pays the same money, and the old
//      round's pick-ups, picks, presses and stake history do not carry over.
//
// Seeded and replayable:  SEED=12345 ROUNDS=20000 node test/invariants.test.js
// (default seed is fixed; SEED=random for a fresh draw)
// Default is a quick run for `npm test`; raise ROUNDS for a long hunt.
// Domains narrowed for a filed bug say so next to the narrowing (B-###); widen
// them when that bug ships.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const scriptBlocks = [];
const scriptTagRe = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g;
let mm;
while ((mm = scriptTagRe.exec(html))) scriptBlocks.push(mm[1]);
if (!scriptBlocks.length) {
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
    set(target, prop, v) { target[prop] = v; return true; },
  });
}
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
  return new Proxy(own, { get: (t, p) => (p in t ? t[p] : () => makeElementMock()) });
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
  return new Proxy(function () {}, { get: () => makeGenericMock(), apply: () => makeGenericMock() });
}
const sandbox = {
  console: { log() {}, warn() {}, error() {}, info() {}, debug() {} },
  localStorage: memoryStorage,
  document: makeDocumentMock(),
  navigator: makeGenericMock(),
  location: makeGenericMock(),
  firebase: makeGenericMock(),
  requestAnimationFrame: () => 0,
  setTimeout: () => 0,
  clearTimeout() {},
  setInterval: () => 0,
  clearInterval() {},
  alert() {},
  confirm() { return true; },
};
sandbox.window = sandbox;
const ctx = vm.createContext(sandbox);
scriptBlocks.forEach((code, i) => {
  try {
    vm.runInContext(code, ctx, { filename: `inline-script-${i}.js` });
  } catch (err) {
    console.warn(`(warning) inline script block ${i} threw during load: ${err.message}`);
  }
});

const required = ['calcMoney', 'roundNetsToCents', 'computeSettlement', 'computeRunningTotals', 'computeHoleMoney', 'moneyBreakdown', 'netRow', 'saveCurrentRound', 'saveFinishedRound', 'readRounds', 'loadRound', 'setStakeFrom', 'getPlayingHandicaps', 'playingHandicapsFor', 'strokesOnHoleFor', 'pickUpGross', 'invalidateMoneyCache', 'invalidateHdcpCache', 'mainGameMoney', 'sideBetParts', 'haymarketPayout', 'liveRoundPayload', 'applyLiveDoc', 'pushUndo', 'doUndo', 'setPickUp', 'addBonus', 'removeBonus', 'repeatLastRound'];
for (const fn of required) {
  if (typeof ctx[fn] !== 'function') {
    console.error(`FATAL: ${fn} was not found in the loaded script context.`);
    process.exit(1);
  }
}
// The UI side of loadRound() is not under test; keep it from drawing.
vm.runInContext(`
  enterScreen = function () {};
  renderHole = function () {};
  renderStrokeSummary = function () {};
  // viewFinishedRound() ends in finishRound(true), which only draws the
  // results; record the money it would show instead.
  finishRound = function () { globalThis.__viewed = JSON.stringify(roundNetsToCents(calcMoney())); };
  globalThis.__setState = function (o) {
    for (const k of Object.keys(state)) delete state[k];
    Object.assign(state, JSON.parse(o));
    invalidateHdcpCache();
    invalidateMoneyCache();
  };
  globalThis.__getState = function () { return JSON.stringify(state); };
  globalThis.__setScores = function (s) { state.scores = JSON.parse(s); invalidateMoneyCache(); };
`, ctx);
const setState = (r) => ctx.__setState(JSON.stringify(r));
const money = () => Array.from(ctx.calcMoney(), Number);

// ---------- seeded PRNG ----------
// Fixed by default so `npm test` / CI check the same rounds every run and an
// unrelated PR can't go red on a rare draw. Long hunts: SEED=random ROUNDS=30000.
const SEED =
  process.env.SEED === "random"
    ? (Date.now() ^ (Math.random() * 2 ** 32)) >>> 0
    : process.env.SEED
      ? Number(process.env.SEED) >>> 0
      : 2829626026;
const ROUNDS = Number(process.env.ROUNDS || 2000);
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
let rnd = mulberry32(SEED);
const ri = (lo, hi) => lo + Math.floor(rnd() * (hi - lo + 1));
const pick = (a) => a[Math.floor(rnd() * a.length)];
const chance = (p) => rnd() < p;
function shuffle(a) {
  a = a.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
const clone = (o) => JSON.parse(JSON.stringify(o));

// ---------- round generator ----------
const GAMES = ['wolf', 'nassau', 'skins', 'match', 'stableford', 'vegas', 'snake', 'bingo', 'dots', 'sixes', 'banker', 'haymarket'];
const SYMMETRIC = ['wolf', 'nassau', 'skins', 'match', 'stableford', 'vegas', 'sixes', 'banker', 'haymarket'];
function playerRange(g) {
  if (g === 'vegas' || g === 'sixes') return [4, 4];
  if (g === 'wolf') return [3, 8];
  return [2, 8];
}
const stake = () => pick([1, 1, 2, 2, 5, 10, 2.5, 1.5, 3, 20]);
const sideStake = () => pick([0, 0, 1, 2, 5, 2.5]);
function genHdcp() {
  // Plus handicaps through 54, in tenths: +10 to 54 is what parseHdcp takes.
  const v = chance(0.15) ? -ri(0, 100) / 10 : chance(0.7) ? ri(0, 300) / 10 : ri(0, 540) / 10;
  return Math.round(v * 10) / 10;
}

function genRound(opts = {}) {
  const g = opts.game || pick(GAMES);
  const [lo, hi] = playerRange(g);
  const n = opts.n || ri(lo, hi);
  const holeCount = pick([9, 18]);
  const pars = Array.from({ length: 18 }, () => pick([3, 4, 4, 4, 5]));
  const hdcps = holeCount === 18 ? shuffle(Array.from({ length: 18 }, (_, i) => i + 1))
    : shuffle(Array.from({ length: 18 }, (_, i) => i + 1)).slice(0, 9).concat(Array(9).fill(0)).map((v, i) => (i < 9 ? v : i + 1));
  const players = Array.from({ length: n }, (_, i) => ({ name: 'P' + i, hdcp: genHdcp(), color: '#000' }));
  const rule = pick([undefined, 2, 3, 3, 4, 4]);
  const tee = chance(0.5) ? { name: 'T', rating: ri(650, 770) / 10, slope: ri(100, 150), par: 72 } : null;
  tee && rule >= 3 && chance(0.5) && players.forEach((p) => (p.tee = clone(tee)));
  const r = {
    id: 'r' + ri(1, 1e9), course: 'C', gameType: g, gameOpts: rule ? { strokeRule: rule } : {},
    sideBets: { skins: { on: false, val: 2, carry: true }, snake: { on: false, val: 5 }, junk: { on: false, val: 2 } },
    players, pars, hdcps, scores: {}, bonusPoints: {}, wolfHoles: {}, wolfBreakouts: {}, bankerHoles: {},
    bankerPresses: {}, confirmedHoles: {}, pickedUp: {}, holeStats: {}, pairings: [], pairingsLocked: false,
    matchPresses: [], handicapMode: pick(['full', 'full', '80pct', '85pct', '95pct', 'none', 'course']),
    selectedTee: tee, currentHole: 0, started: true, holeCount, holeStart: holeCount === 9 ? pick([0, 9]) : 0,
  };
  const o = r.gameOpts, H = holeCount;
  if (g === 'nassau') {
    Object.assign(o, { front: stake(), back: stake(), overall: stake(), press: chance(0.5), pressVal: stake() });
    if (n >= 4 && chance(0.4)) { const s = shuffle([...Array(n).keys()]); o.nassauTeams = true; o.nassauTeamRoster = [[s[0], s[1]], [s[2], s[3]]]; }
  } else if (g === 'skins') Object.assign(o, { skinVal: stake(), carry: chance(0.6) });
  else if (g === 'match') {
    Object.assign(o, { matchFormat: pick(['perhole', 'nassau']), holeVal: stake(), matchPressVal: stake(), matchFront: stake(), matchBack: stake(), matchOverall: stake() });
    for (let k = ri(0, 2); k > 0; k--) r.matchPresses.push({ start: ri(1, H - 1), by: 'P' + ri(0, n - 1) });
  } else if (g === 'stableford') {
    Object.assign(o, { ptVal: stake(), quotaEnabled: chance(0.3) });
    o.quotaEnabled && (o.quotas = players.map(() => ri(0, 36)));
  } else if (g === 'bingo') o.ptVal = stake();
  else if (g === 'dots') o.dotVal = stake();
  else if (g === 'snake') o.potVal = stake();
  else if (g === 'sixes') o.sixesVal = stake();
  else if (g === 'vegas') { const s = shuffle([0, 1, 2, 3]); Object.assign(o, { vegasVal: stake(), vegasFlip: chance(0.6), vegasTeams: [[s[0], s[1]], [s[2], s[3]]] }); }
  else if (g === 'haymarket') Object.assign(o, { buyIn: pick([1, 5, 10, 20, 25]), greenieVal: pick([0, 1, 2, 5]), kennyVal: pick([0, 1, 2, 5]) });
  else if (g === 'banker') {
    o.bankerVal = stake();
    if (n % 2 === 0 && n >= 4 && chance(0.35)) { const s = shuffle([...Array(n).keys()]); o.bankerTeams = true; o.bankerTeamRoster = Array.from({ length: n / 2 }, (_, t) => [s[2 * t], s[2 * t + 1]]); }
    const units = o.bankerTeams ? n / 2 : n;
    for (let h = 0; h < H; h++) {
      chance(h === 0 ? 0.9 : 0.25) && (r.bankerHoles[h] = ri(0, units - 1));
      if (chance(0.15)) { const u = {}; for (let k = 0; k < units; k++) chance(0.3) && (u[k] = 1); r.bankerPresses[h] = { group: chance(0.5) ? 1 : 0, units: u }; }
    }
  } else if (g === 'wolf') genWolf(r);
  // Side bets on top of the main game.
  if (chance(0.3)) r.sideBets.skins = { on: true, val: sideStake(), carry: chance(0.5) };
  if (chance(0.2)) r.sideBets.snake = { on: true, val: sideStake() };
  if (chance(0.2)) r.sideBets.junk = { on: true, val: sideStake() };
  // Bonus records: bingo/dots/junk categories 0..6, snake 3-putts on key 0.
  const bonusGame = g === 'bingo' || g === 'dots' || g === 'snake' || r.sideBets.snake.on || r.sideBets.junk.on;
  if (bonusGame) for (let p = 0; p < n; p++) for (let h = 0; h < H; h++) if (chance(0.3)) {
    const rec = {}; for (let k = 0; k <= 6; k++) chance(0.25) && (rec[k] = true);
    (r.bonusPoints[p] = r.bonusPoints[p] || {})[h] = rec;
  }
  // A snake's holder is the last 3-putt in roster order when two land on one
  // hole (B-010), so keep 3-putts to one player per hole here.
  for (let h = 0; h < H; h++) {
    let seen = false;
    for (let p = 0; p < n; p++) { const rec = r.bonusPoints[p] && r.bonusPoints[p][h]; if (rec && rec[0]) { seen ? delete rec[0] : (seen = true); } }
  }
  if (g === 'haymarket') for (let h = 0; h < H; h++) if (pars[h] === 3) for (const key of ['hmG', 'hmK']) if (chance(0.6)) {
    const p = ri(0, n - 1); ((r.bonusPoints[p] = r.bonusPoints[p] || {})[h] = r.bonusPoints[p][h] || {})[key] = true;
  }
  // Mid-round stake changes, through the app's own setter.
  if (chance(0.25)) {
    const keys = { nassau: ['front', 'back', 'overall', 'pressVal'], skins: ['skinVal'], match: ['holeVal', 'matchPressVal', 'matchFront'], stableford: ['ptVal'], bingo: ['ptVal'], dots: ['dotVal'], wolf: ['wolfVal'], vegas: ['vegasVal'], sixes: ['sixesVal'], banker: ['bankerVal'], haymarket: ['greenieVal', 'kennyVal'] }[g];
    if (keys) {
      const go = clone(o);
      for (let k = ri(1, 2); k > 0; k--) ctx.setStakeFrom(go, pick(keys), stake(), ri(1, H - 1));
      r.gameOpts = JSON.parse(JSON.stringify(go));
    }
  }
  return r;
}

function genWolf(r) {
  const n = r.players.length, H = r.holeCount, o = r.gameOpts;
  Object.assign(o, { wolfVal: stake(), lone2x: chance(0.7), blind3x: chance(0.3) });
  if (n >= 5 && n % 2 === 1 && chance(0.7)) Object.assign(o, { wolfTeamVal: stake(), fieldVal: stake() });
  const fixed = n % 2 === 0 && n >= 4 && chance(0.3);
  if (fixed) {
    const s = shuffle([...Array(n).keys()]);
    r.pairings = Array.from({ length: n / 2 }, (_, t) => [s[2 * t], s[2 * t + 1]]);
    o.fixedPairs = true;
  }
  for (let h = 0; h < H; h++) {
    if (chance(0.06)) continue; // no pick on this hole
    const hammers = chance(0.6) ? 0 : ri(1, 3);
    const conceded = chance(0.1) ? pick(['wolf', 'sheep']) : undefined;
    let rec;
    if (fixed) {
      const T = r.pairings.length, wt = ri(0, T - 1);
      const allies = shuffle([...Array(T).keys()].filter((t) => t !== wt)).slice(0, chance(0.4) ? 0 : ri(0, Math.max(0, Math.floor(T / 2) - 1)));
      rec = { fixedPairs: true, wolfTeam: wt, allyTeams: allies, hammers };
    } else {
      const w = h % n, others = [...Array(n).keys()].filter((p) => p !== w);
      const kind = ri(0, 4);
      if (kind === 0) rec = { wolf: w, partners: [], blind: false, hammers };
      else if (kind === 1) rec = { wolf: w, partners: [], blind: true, hammers };
      else if (kind === 2) rec = { wolf: w, partners: [], shuck: pick([...Array(n).keys()]), hammers };
      else {
        const maxP = Math.max(1, Math.floor((n - 1) / 2));
        rec = { wolf: w, partners: shuffle(others).slice(0, ri(1, maxP)), blindPick: kind === 4, hammers };
      }
    }
    conceded && (rec.conceded = conceded);
    r.wolfHoles[h] = rec;
    chance(0.05) && (r.wolfBreakouts[h] = ri(0, n - 1));
  }
}

// Gross scores (incl. picked-up holes), using the app's own stroke table.
function fillScores(r, { complete = true } = {}) {
  setState(r);
  const hc = ctx.getPlayingHandicaps();
  const n = r.players.length;
  r.scores = {}; r.pickedUp = {};
  const lastHole = complete ? r.holeCount : ri(0, r.holeCount);
  for (let p = 0; p < n; p++) {
    r.scores[p] = {};
    for (let h = 0; h < lastHole; h++) {
      if (chance(0.06)) {
        r.pickedUp[h + ':' + p] = 1;
        r.scores[p][h] = r.pars[h] + 2 + ctx.strokesOnHoleFor(r, hc[p], h);
      } else r.scores[p][h] = Math.max(1, r.pars[h] + (chance(0.03) ? ri(5, 8) : pick([-2, -1, -1, 0, 0, 0, 0, 1, 1, 1, 2, 2, 3, 4])));
    }
  }
  return r;
}

// ---------- checks ----------
let checks = 0;
const failures = [];
function fail(kind, r, detail) {
  failures.push({ kind, detail, round: r });
}
const close = (a, b, tol = 0.005) => Math.abs(a - b) <= tol;
const cents = (v) => Math.round(v * 100);

function checkSettlement(r, m) {
  checks++;
  const n = r.players.length;
  if (m.length !== n || m.some((v) => typeof v !== 'number' || !Number.isFinite(v))) return fail('non-finite money', r, m);
  const sum = m.reduce((a, b) => a + b, 0);
  if (!close(sum, 0)) return fail('settlement not zero-sum', r, { money: m, sum });
  const rounded = Array.from(ctx.roundNetsToCents(m.slice()), Number);
  if (rounded.reduce((a, v) => a + cents(v), 0) !== 0) return fail('cents not zero-sum', r, { money: m, rounded });
  if (rounded.some((v, i) => Math.abs(v - m[i]) > 0.01 + 1e-9)) return fail('cent rounding moved more than a cent', r, { money: m, rounded });
  const pays = Array.from(ctx.computeSettlement(rounded), (x) => ({ from: x.from, to: x.to, amt: x.amt }));
  const bal = rounded.map(() => 0);
  for (const p of pays) {
    if (p.from === p.to || !(p.amt > 0) || cents(p.amt) / 100 !== p.amt) return fail('bad payment', r, { pays });
    bal[p.from] -= cents(p.amt); bal[p.to] += cents(p.amt);
  }
  if (bal.some((b, i) => b !== cents(rounded[i]))) return fail('payments do not reproduce nets', r, { rounded, pays });
  if (pays.length > Math.max(0, n - 1)) return fail('more payments than players-1', r, { pays });
}

// Hole by hole: add each hole's scores (and its bonus records) in turn.
function checkIncremental(r, full) {
  checks++;
  const s = clone(r), H = r.holeCount, n = r.players.length;
  s.scores = {}; s.bonusPoints = {};
  for (let p = 0; p < n; p++) s.scores[p] = {};
  setState(s);
  const prefix = [];
  for (let h = 0; h < H; h++) {
    for (let p = 0; p < n; p++) {
      r.scores[p] && r.scores[p][h] != null && (s.scores[p][h] = r.scores[p][h]);
      if (r.bonusPoints[p] && r.bonusPoints[p][h] != null) (s.bonusPoints[p] = s.bonusPoints[p] || {})[h] = r.bonusPoints[p][h];
    }
    // A conceded Wolf hole pays without scores, so it is only "played" once reached.
    Object.keys(r.wolfHoles).forEach((k) => {
      if (!s.wolfHoles[k]) return;
      +k <= h ? (s.wolfHoles[k].conceded = r.wolfHoles[k].conceded) : (s.wolfHoles[k].conceded = null);
    });
    setState(s);
    const m = money();
    if (!close(m.reduce((a, b) => a + b, 0), 0)) return fail('prefix not zero-sum', r, { hole: h, money: m });
    prefix.push(m);
  }
  const last = prefix[prefix.length - 1];
  if (last.some((v, i) => !close(v, full[i]))) return fail('hole-by-hole total differs from one pass', r, { incremental: last, onePass: full });
  // The app's own replay must agree with the prefixes at every hole.
  setState(r);
  const rt = Array.from(ctx.computeRunningTotals(), (x) => ({ h: x.h, totals: Array.from(x.totals, Number) }));
  for (const { h, totals } of rt) {
    if (totals.some((v, i) => !close(v, prefix[h][i], 0.011))) return fail('running total differs from hole-by-hole', r, { hole: h, replay: totals, prefix: prefix[h] });
  }
  if (rt.length && rt[rt.length - 1].totals.some((v, i) => !close(v, full[i], 0.011))) return fail('replay final differs from one pass', r, { replay: rt[rt.length - 1].totals, full });
  const after = money();
  if (after.some((v, i) => v !== full[i])) return fail('replay left the card changed', r, { after, full });
  // The per-hole money log adds back up to the total.
  const rows = Array.from(ctx.computeHoleMoney(), (x) => Array.from(x.deltas, Number));
  const summed = full.map((_, i) => rows.reduce((a, d) => a + d[i], 0));
  if (summed.some((v, i) => !close(v, full[i], 0.011 * Math.max(1, rows.length)))) return fail('hole money log does not add up to the total', r, { summed, full });
}

// The season splits a round's money by bet; the parts must add to the total.
function checkBreakdown(r, full) {
  checks++;
  setState(r);
  const by = JSON.parse(vm.runInContext('JSON.stringify(moneyBreakdown())', ctx));
  const parts = Object.values(by);
  const summed = full.map((_, i) => parts.reduce((a, p) => a + p[i], 0));
  if (summed.some((v, i) => !close(v, full[i], 0.006 * parts.length))) fail('money breakdown does not add up to the total', r, { by, full });
}

// A picked-up hole always nets the player double bogey.
function checkPickUps(r) {
  checks++;
  setState(r);
  for (const k of Object.keys(r.pickedUp)) {
    const [h, p] = k.split(':').map(Number);
    const net = ctx.netRow(h)[p];
    if (net !== r.pars[h] + 2) return fail('picked-up hole does not net double bogey', r, { hole: h, player: p, net });
  }
}

// A worse score never earns a player more money, in the games where a
// worse score cannot open a better bet (skins carries, presses and the
// rotating banker can, legitimately). In a "most holes wins" bet among three
// or more, a worse score can hand a hole to a third player and break the
// leader's lead, so those only count heads-up or as teams.
function monotoneGame(r) {
  const g = r.gameType, o = r.gameOpts, duel = r.players.length === 2;
  if (g === 'skins') return !o.carry;
  if (g === 'nassau') return !o.press && (duel || !!o.nassauTeams);
  if (g === 'match') return o.matchFormat !== 'nassau' || duel;
  return ['stableford', 'vegas', 'sixes', 'wolf'].includes(g);
}
function checkMonotone(r, full) {
  if (!monotoneGame(r) || r.sideBets.skins.on) return;
  const s = clone(r), p = ri(0, r.players.length - 1), h = ri(0, r.holeCount - 1);
  if (s.scores[p] == null || s.scores[p][h] == null) return;
  checks++;
  s.scores[p][h] += ri(1, 3);
  delete s.pickedUp[h + ':' + p];
  setState(s);
  const m = money();
  if (m[p] > full[p] + 1e-9) fail('a worse score won more money', r, { player: p, hole: h, from: r.scores[p][h], to: s.scores[p][h], before: full[p], after: m[p] });
}

// Doubling every stake doubles everyone's money.
const STAKE_KEYS = ['front', 'back', 'overall', 'pressVal', 'skinVal', 'holeVal', 'matchPressVal', 'matchFront', 'matchBack', 'matchOverall', 'ptVal', 'dotVal', 'potVal', 'sixesVal', 'vegasVal', 'bankerVal', 'wolfVal', 'wolfTeamVal', 'fieldVal', 'buyIn', 'greenieVal', 'kennyVal'];
function checkStakeScaling(r, full) {
  if (wolfOrderSensitive(r)) return; // whole-dollar splits do not scale
  checks++;
  const s = clone(r), o = s.gameOpts;
  STAKE_KEYS.forEach((k) => typeof o[k] === 'number' && (o[k] *= 2));
  o.stakeHist && Object.values(o.stakeHist).forEach((h) => h.forEach((e) => (e.val *= 2)));
  Object.values(s.sideBets).forEach((b) => {
    typeof b.val === 'number' && (b.val *= 2);
    b.stakeHist && b.stakeHist.val && b.stakeHist.val.forEach((e) => (e.val *= 2));
  });
  setState(s);
  const m = money();
  if (m.some((v, i) => !close(v, 2 * full[i], 0.011))) fail('doubling the stakes did not double the money', r, { full, doubled: m });
}

function checkSaveReload(r, full) {
  checks++;
  setState(Object.assign(clone(r), { roundId: r.id }));
  ctx.saveCurrentRound();
  const stored = ctx.readRounds()[r.id];
  if (!stored) return fail('round not stored', r, null);
  setState({ players: [], scores: {}, gameOpts: {}, pars: [], hdcps: [] });
  ctx.loadRound(r.id);
  const m1 = money();
  if (m1.some((v, i) => !close(v, full[i]))) return fail('money changed after save/reload', r, { before: full, after: m1 });
  const rounded = Array.from(ctx.roundNetsToCents(m1.slice()), Number);
  ctx.saveFinishedRound(rounded, ctx.computeSettlement(rounded));
  const fin = ctx.readRounds()[r.id];
  ctx.loadRound(r.id);
  const m2 = Array.from(ctx.roundNetsToCents(money()), Number);
  if (!fin || !fin.finished || m2.some((v, i) => cents(v) !== cents(fin.money[i]))) return fail('finished round re-settles differently', r, { stored: fin && fin.money, resettled: m2 });
  memoryStorage.clear();
}

// Reorder the roster, remapping every field that holds a player index.
function permuteRound(r, perm) { // perm[old] = new
  const s = clone(r), n = r.players.length, P = (i) => perm[i];
  s.players = []; r.players.forEach((p, i) => (s.players[P(i)] = clone(p)));
  s.scores = {}; Object.keys(r.scores).forEach((i) => (s.scores[P(+i)] = clone(r.scores[i])));
  s.bonusPoints = {}; Object.keys(r.bonusPoints).forEach((i) => (s.bonusPoints[P(+i)] = clone(r.bonusPoints[i])));
  s.pickedUp = {}; Object.keys(r.pickedUp).forEach((k) => { const [h, p] = k.split(':'); s.pickedUp[h + ':' + P(+p)] = 1; });
  const o = s.gameOpts;
  o.nassauTeamRoster && (o.nassauTeamRoster = o.nassauTeamRoster.map((t) => t.map(P)));
  o.vegasTeams && (o.vegasTeams = o.vegasTeams.map((t) => t.map(P)));
  o.bankerTeamRoster && (o.bankerTeamRoster = o.bankerTeamRoster.map((t) => t.map(P)));
  if (o.quotas) { const q = []; r.gameOpts.quotas.forEach((v, i) => (q[P(i)] = v)); o.quotas = q; }
  s.pairings = (r.pairings || []).map((t) => t.map(P));
  Object.values(s.wolfHoles).forEach((w) => {
    null != w.wolf && (w.wolf = P(w.wolf));
    Array.isArray(w.partners) && (w.partners = w.partners.map(P));
    null != w.shuck && (w.shuck = P(w.shuck));
  });
  Object.keys(s.wolfBreakouts).forEach((h) => (s.wolfBreakouts[h] = P(s.wolfBreakouts[h])));
  if (!o.bankerTeams) {
    Object.keys(s.bankerHoles).forEach((h) => (s.bankerHoles[h] = P(s.bankerHoles[h])));
    Object.values(s.bankerPresses).forEach((pr) => { const u = {}; Object.keys(pr.units || {}).forEach((k) => (u[P(+k)] = pr.units[k])); pr.units = u; });
  }
  return s;
}
// Wolf splits an uneven losers' pot odd-unit-first by roster order, by
// design, so the field's seat order matters when team sizes differ. Equal
// teams pay every winner exactly the stake on any stake (B-011), so they are
// always checked.
function wolfOrderSensitive(r) {
  if (r.gameType !== 'wolf') return false;
  return Object.values(r.wolfHoles).some((w) => !w.fixedPairs && null == w.shuck && w.partners && w.partners.length && 1 + w.partners.length !== r.players.length - 1 - w.partners.length);
}
function checkPermutation(r, full) {
  if (wolfOrderSensitive(r)) return;
  checks++;
  const n = r.players.length;
  // Sixes pairs by seat; only seat swaps that keep its three pairings are fair.
  const perm = r.gameType === 'sixes' ? pick([[1, 0, 3, 2], [3, 2, 1, 0], [2, 3, 0, 1]]) : shuffle([...Array(n).keys()]);
  const s = permuteRound(r, perm);
  setState(s);
  const m = money();
  const bad = full.some((v, i) => !close(v, m[perm[i]]));
  if (bad) fail('roster order changed money', r, { perm, before: full, after: r.players.map((_, i) => m[perm[i]]) });
}

// Everyone shoots the same net on every hole (picked-up holes included).
function checkAllTie(game) {
  checks++;
  const r = genRound({ game });
  r.bonusPoints = {};
  r.sideBets.snake.on = false; r.sideBets.junk.on = false;
  if (game === 'wolf') Object.values(r.wolfHoles).forEach((w) => delete w.conceded);
  if (game === 'stableford') r.gameOpts.quotaEnabled = false;
  if (game === 'haymarket') { const hc = r.players[0].hdcp; r.players.forEach((p) => { p.hdcp = hc; p.tee = r.players[0].tee; }); }
  setState(r);
  const hc = ctx.getPlayingHandicaps();
  r.scores = {}; r.pickedUp = {};
  for (let h = 0; h < r.holeCount; h++) {
    const up = chance(0.08), net = Math.max(1, r.pars[h] + ri(-1, 2));
    r.players.forEach((_, p) => {
      r.scores[p] = r.scores[p] || {};
      const st = ctx.strokesOnHoleFor(r, hc[p], h);
      if (up) { r.pickedUp[h + ':' + p] = 1; r.scores[p][h] = r.pars[h] + 2 + st; } else r.scores[p][h] = net + st;
    });
  }
  setState(r);
  const m = money();
  if (m.some((v) => !close(v, 0))) fail('all-tie round moved money', r, { money: m });
}

// Strokes on each hole follow the stroke index and total the handicap.
function checkStrokes() {
  checks++;
  const H = pick([9, 18]);
  const hdcps = shuffle(Array.from({ length: 18 }, (_, i) => i + 1));
  const r = { holeCount: H, hdcps, gameOpts: { strokeRule: pick([undefined, 2, 3, 4, 4]) } };
  const halves = H === 9 && r.gameOpts.strokeRule >= 2;
  // Past the largest reachable: a +10 against a 54 on a 155 slope is about 88
  // strokes (about 44 over a nine) before the rating adjustment (B-009).
  const hc = ri(0, halves ? 55 : 110);
  const holes = [...Array(H).keys()];
  const st = holes.map((h) => ctx.strokesOnHoleFor(r, hc, h));
  const total = st.reduce((a, b) => a + b, 0);
  // Rounds before rule 4 keep the table they were paid off: two a hole at most.
  const laps = halves ? 9 : 18, capped = !(r.gameOpts.strokeRule >= 4);
  const expected = halves || H === 18 ? (capped ? Math.min(hc, 2 * laps) : hc) : null;
  if (expected != null && total !== expected) return fail('strokes do not total the handicap', { r, hc }, { st, total });
  // Harder holes (lower index among the holes played) never get fewer strokes.
  for (const a of holes) for (const b of holes) if (hdcps[a] < hdcps[b] && st[a] < st[b]) return fail('strokes out of index order', { r, hc }, { st });
  if (st.some((v) => v < 0 || v > (capped ? Math.min(2, Math.ceil(hc / laps)) : Math.ceil(hc / laps)) || !Number.isInteger(v))) return fail('bad stroke count', { r, hc }, { st });
}
function checkPlayingHandicaps(r) {
  checks++;
  const hc = Array.from(ctx.playingHandicapsFor(r), Number);
  if (hc.some((v) => !Number.isInteger(v) || v < 0) || (hc.length && Math.min(...hc) !== 0)) return fail('playing handicaps not whole, non-negative, off the low man', r, { hc });
  const perm = shuffle([...Array(r.players.length).keys()]);
  const s = permuteRound(r, perm);
  const hc2 = Array.from(ctx.playingHandicapsFor(s), Number);
  if (hc.some((v, i) => v !== hc2[perm[i]])) fail('playing handicaps depend on roster order', r, { hc, hc2, perm });
}

// ---------- per-game oracles ----------
// Stableford, BBB, Dots, Snake, no-carry Skins and the Junk side bet pay
// exactly what an independent statement of their rules says; Haymarket pays
// out its pot exactly once; a joining phone settles as the host does.
// Independent re-statements of each points game's rules, straight from the
// game descriptions, compared against the app's money. Net scores come from
// the gross card and strokesOnHoleFor(), not from the app's own net table.
function oracleNets(r) {
  setState(r);
  const hc = Array.from(ctx.getPlayingHandicaps(), Number);
  return (h) => r.players.map((_, p) => {
    const g = r.scores[p] && r.scores[p][h];
    return g == null ? null : g - ctx.strokesOnHoleFor(r, hc[p], h);
  });
}
// "Each player pays every other the difference in points" -- the shape every
// points game (Stableford, BBB, Dots, Junk) settles in.
const pairwise = (pts, val) => pts.map((a) => pts.reduce((s, b) => s + (a - b) * val, 0));
const flatStakes = (r) => !r.gameOpts.stakeHist;
function bonusKeys(r, p, h) {
  const rec = r.bonusPoints[p] && r.bonusPoints[p][h];
  return rec && typeof rec === 'object' ? Object.keys(rec).filter((k) => rec[k]) : [];
}
function checkOracle(r, full) {
  const g = r.gameType, o = r.gameOpts, n = r.players.length, H = r.holeCount;
  // Side bets settle on top of the main game; compare the main game alone.
  setState(r);
  const main = Array.from(vm.runInContext('mainGameMoney()', ctx), Number);
  let want = null;
  if (g === 'stableford' && flatStakes(r) && !o.quotaEnabled) {
    // Modified Stableford on net: albatross+ 8, eagle 5, birdie 2, par 0, bogey -1, worse -3.
    const net = oracleNets(r), pts = Array(n).fill(0);
    for (let h = 0; h < H; h++) net(h).forEach((v, p) => {
      if (v == null) return;
      const d = v - r.pars[h];
      pts[p] += d <= -3 ? 8 : d === -2 ? 5 : d === -1 ? 2 : d === 0 ? 0 : d === 1 ? -1 : -3;
    });
    want = pairwise(pts, o.ptVal);
  } else if ((g === 'bingo' || g === 'dots') && flatStakes(r)) {
    // A point per award on the card (Haymarket picks are not points).
    const pts = r.players.map((_, p) => { let c = 0; for (let h = 0; h < H; h++) c += bonusKeys(r, p, h).filter((k) => k !== 'hmG' && k !== 'hmK').length; return c; });
    want = pairwise(pts, g === 'bingo' ? o.ptVal : o.dotVal);
  } else if (g === 'snake') {
    // The last player to 3-putt holds the snake and pays everyone the pot.
    let holder = -1;
    for (let h = 0; h < H; h++) for (let p = 0; p < n; p++) bonusKeys(r, p, h).includes('0') && (holder = p);
    want = r.players.map((_, p) => (holder < 0 ? 0 : p === holder ? -(n - 1) * o.potVal : o.potVal));
  } else if (g === 'skins' && !o.carry && flatStakes(r)) {
    // No carry: a hole's outright low net takes the skin off everybody.
    const net = oracleNets(r), sk = Array(n).fill(0);
    for (let h = 0; h < H; h++) {
      const row = net(h);
      if (row.some((v) => v == null)) continue;
      const lo = Math.min(...row), w = row.filter((v) => v === lo);
      w.length === 1 && sk[row.indexOf(lo)]++;
    }
    want = pairwise(sk, o.skinVal);
  } else if (g === 'haymarket') {
    checkHaymarketPot(r, main);
  }
  if (want) {
    checks++;
    if (want.some((v, i) => !close(v, main[i]))) fail(`${g} money differs from its rules`, r, { want, got: main });
  }
  // The Junk side bet: a point per Greenie/Sandy/Barkie/Birdie/Eagle/Polie
  // (record keys 1-6); 3-putts (key 0) and Haymarket picks are not junk.
  if (r.sideBets.junk.on && g !== 'bingo' && g !== 'dots' && !r.sideBets.junk.stakeHist) {
    checks++;
    const pts = r.players.map((_, p) => { let c = 0; for (let h = 0; h < H; h++) c += bonusKeys(r, p, h).filter((k) => ['1', '2', '3', '4', '5', '6'].includes(k)).length; return c; });
    const want2 = pairwise(pts, +r.sideBets.junk.val || 0);
    const got = JSON.parse(vm.runInContext('JSON.stringify(sideBetParts())', ctx)).junk;
    if (!got || want2.some((v, i) => !close(v, got[i]))) fail('junk side bet differs from its rules', r, { want: want2, got });
  }
}
// Haymarket is a pot: every buy-in paid out exactly once, nobody loses more
// than their buy-in, first place takes half (split on a tie) and nobody
// outside first place wins more than first place's half.
function checkHaymarketPot(r, m) {
  checks++;
  const buy = +r.gameOpts.buyIn || 0, n = r.players.length;
  if (!m.some((v) => v !== 0)) return; // nothing played yet
  if (m.some((v) => v < -buy - 1e-9)) return fail('haymarket: a player lost more than the buy-in', r, { money: m, buy });
  const po = JSON.parse(vm.runInContext('JSON.stringify(haymarketPayout())', ctx));
  const recv = po.recv.reduce((a, b) => a + b, 0);
  if (!close(recv, buy * n)) return fail('haymarket: payouts do not add up to the pot', r, { recv: po.recv, pot: buy * n });
  if (po.first.some((i) => !close(m[i] + buy, buy * n / 2 / po.first.length))) return fail('haymarket: first place did not take half the pot', r, { money: m, first: po.first });
  if (m.some((v, i) => !po.first.includes(i) && v + buy > buy * n / 2 + 1e-9)) fail('haymarket: someone outside first won more than half the pot', r, { money: m });
}

// The live round: what the host publishes (liveRoundPayload) and a joining
// phone reads back (applyLiveDoc) must settle to the same money. Firestore
// refuses nested arrays, so the payload must not carry any either.
// Narrowed: Wolf fixed pairs (B-021: pairings are not in the payload) and the
// team rosters held as nested arrays in gameOpts (B-022).
const LIVE_NESTED_KNOWN = /^\.gameOpts\.(vegasTeams|nassauTeamRoster|bankerTeamRoster)\[/; // B-022
function nestedArrayPath(v, path = '') {
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) {
      if (Array.isArray(v[i])) return path + '[' + i + ']';
      const q = nestedArrayPath(v[i], path + '[' + i + ']');
      if (q) return q;
    }
  } else if (v && typeof v === 'object') {
    for (const k of Object.keys(v)) { const q = nestedArrayPath(v[k], path + '.' + k); if (q) return q; }
  }
  return null;
}
function checkLiveRoundTrip(r, full) {
  if (r.gameOpts.fixedPairs) return; // B-021
  // A live round is a round started today: rule 3, tees stamped on the roster.
  if (!(r.gameOpts.strokeRule >= 3)) return;
  checks++;
  const s = clone(r);
  s.selectedTee && s.players.forEach((p) => (p.tee = p.tee || { name: s.selectedTee.name, rating: s.selectedTee.rating, slope: s.selectedTee.slope, par: s.selectedTee.par }));
  setState(s);
  const host = money();
  const payload = vm.runInContext(`(function () {
    const was = currentUser; currentUser = { uid: 'host' };
    try { return JSON.stringify(liveRoundPayload('ABCDEF'), (k, v) => (k === 'updatedAt' ? undefined : v)); }
    finally { currentUser = was; }
  })()`, ctx);
  const doc = JSON.parse(payload);
  const nested = nestedArrayPath(doc);
  if (nested && !LIVE_NESTED_KNOWN.test(nested)) return fail('live round payload holds a nested array', r, { path: nested });
  setState({ players: [], scores: {}, gameOpts: {}, pars: [], hdcps: [], pairings: [], sideBets: {} });
  vm.runInContext(`applyLiveDoc({ id: 'ABCDEF', data: () => (${payload}) }, 'ABCDEF'); invalidateHdcpCache(); invalidateMoneyCache();`, ctx);
  const joined = money();
  if (joined.some((v, i) => !close(v, host[i]))) fail('a phone joining the live round settles differently', r, { host, joined });
}

// Undo after any run of edits puts the money back exactly.
function checkUndoEdits(r, full) {
  checks++;
  setState(r);
  vm.runInContext('undoStack.length = 0; _undoKey = null;', ctx);
  const H = r.holeCount, n = r.players.length;
  const steps = ri(1, 4);
  for (let k = 0; k < steps; k++) {
    const p = ri(0, n - 1), h = ri(0, H - 1), what = ri(0, 3);
    if (what === 0) vm.runInContext(`pushUndo(); state.scores[${p}] = state.scores[${p}] || {}; state.scores[${p}][${h}] = ${ri(1, 9)}; invalidateMoneyCache();`, ctx);
    else if (what === 1) vm.runInContext(`state.scores[${p}] && setPickUp(${p}, ${h})`, ctx);
    else if (what === 2) vm.runInContext(`addBonus(${p}, ${h}, ${ri(0, 6)})`, ctx);
    else vm.runInContext(`removeBonus(${p}, ${h})`, ctx);
  }
  for (let k = 0; k < steps; k++) vm.runInContext('doUndo()', ctx);
  const m = money();
  if (m.some((v, i) => v !== full[i])) fail('undo did not restore the money', r, { before: full, after: m });
}

// Which team is listed first, and which partner is listed first inside a
// team, is only how setup happened to be filled in.
function checkTeamOrder(r, full) {
  const o = r.gameOpts, variants = [];
  for (const k of ['vegasTeams', 'nassauTeamRoster']) {
    if (!Array.isArray(o[k])) continue;
    const a = clone(r); a.gameOpts[k] = a.gameOpts[k].slice().reverse(); variants.push([k + ' swapped', a]);
    const b = clone(r); b.gameOpts[k] = b.gameOpts[k].map((t) => t.slice().reverse()); variants.push([k + ' partners swapped', b]);
  }
  if (Array.isArray(o.bankerTeamRoster)) { // team order is the banker's index, so partners only
    const b = clone(r); b.gameOpts.bankerTeamRoster = b.gameOpts.bankerTeamRoster.map((t) => t.slice().reverse()); variants.push(['bankerTeamRoster partners swapped', b]);
  }
  if (r.pairings && r.pairings.length) {
    const b = clone(r); b.pairings = b.pairings.map((t) => t.slice().reverse()); variants.push(['pairings partners swapped', b]);
  }
  for (const [what, v] of variants) {
    checks++;
    setState(v);
    const m = money();
    if (m.some((x, i) => !close(x, full[i]))) return fail('team order changed money: ' + what, r, { full, after: m });
  }
}
// holeStart only labels the nine (the card's holes 0-8 are the nine played).
function checkNineLabel(r, full) {
  if (r.holeCount !== 9) return;
  checks++;
  const a = clone(r); a.holeStart = a.holeStart ? 0 : 9;
  setState(a);
  const m = money();
  if (m.some((x, i) => !close(x, full[i]))) fail('front/back nine label changed money', r, { full, after: m });
}
// Scratch mode gives nobody strokes: the same as everyone on one handicap.
// (Haymarket always plays off handicaps, so it ignores the mode.)
function checkScratchMode(r, full) {
  if (r.handicapMode !== 'none' || r.gameType === 'haymarket') return;
  checks++;
  const a = clone(r); a.handicapMode = 'full';
  a.players.forEach((p) => { p.hdcp = 7; p.tee = r.players[0].tee; p.tee || delete p.tee; });
  setState(a);
  const m = money();
  if (m.some((x, i) => !close(x, full[i]))) fail('scratch mode differs from everyone on one handicap', r, { full, after: m });
}
// Strokes are off the low man: lifting every whole index by 4 changes nothing
// (full allowance and no tee, where the shift carries through unrounded).
function checkHandicapShift(r) {
  if (r.handicapMode !== 'full' || r.gameType === 'haymarket') return;
  checks++;
  const a = clone(r); a.selectedTee = null; a.pickedUp = {};
  a.players.forEach((p) => { delete p.tee; p.hdcp = Math.round(p.hdcp); });
  const b = clone(a); b.players.forEach((p) => (p.hdcp += 4));
  setState(a); const m1 = money();
  setState(b); const m2 = money();
  if (m1.some((x, i) => !close(x, m2[i]))) fail('moving every handicap up by 4 changed money', r, { before: m1, after: m2 });
}
// Per-hole games: the round pays what its holes pay one at a time.
function holeAdditive(r) {
  const g = r.gameType, o = r.gameOpts, sb = r.sideBets;
  if ((sb.skins.on && sb.skins.carry) || sb.snake.on) return false;
  if (g === 'skins') return !o.carry;
  if (g === 'match') return o.matchFormat === 'perhole';
  if (g === 'stableford') return !o.quotaEnabled;
  return ['bingo', 'dots', 'vegas', 'wolf'].includes(g);
}
function checkHoleAdditive(r, full) {
  if (!holeAdditive(r)) return;
  checks++;
  const n = r.players.length, sum = full.map(() => 0);
  for (let h = 0; h < r.holeCount; h++) {
    const a = clone(r);
    a.scores = {}; a.bonusPoints = {};
    for (let p = 0; p < n; p++) {
      a.scores[p] = {};
      r.scores[p] && r.scores[p][h] != null && (a.scores[p][h] = r.scores[p][h]);
      r.bonusPoints[p] && r.bonusPoints[p][h] != null && ((a.bonusPoints[p] = {})[h] = r.bonusPoints[p][h]);
    }
    Object.keys(a.wolfHoles).forEach((k) => { +k !== h && (a.wolfHoles[k].conceded = null); });
    setState(a);
    money().forEach((v, i) => (sum[i] += v));
  }
  if (sum.some((x, i) => !close(x, full[i], 0.011))) fail('money is not the sum of each hole on its own', r, { full, sum });
}
// With carries on, every hole's skin is paid to someone by the end.
function checkSkinsPotPaid(r) {
  if (r.gameType !== 'skins' || !r.gameOpts.carry) return;
  if (Object.keys(r.scores[0] || {}).length !== r.holeCount) return;
  checks++;
  setState(r);
  const won = Array.from(ctx.calcSkins(r.gameOpts, true), Number).reduce((a, b) => a + b, 0);
  let pot = 0;
  for (let h = 0; h < r.holeCount; h++) pot += +ctx.stakeAt(r.gameOpts, 'skinVal', h) || 0;
  if (!close(won, pot)) fail('carry skins left part of the pot unpaid', r, { won, pot });
}
// Taps through the app's own handlers, then as many Undos.
function checkUndo(r, full) {
  const fns = ['adjScore', 'setPickUp', 'addBonus', 'removeBonus', 'doUndo', 'hammer', 'concedeWolf', 'setWolfBreakout', 'toggleWolfPartner', 'setWolfLone', 'setBanker', 'clearBanker', 'pressBankerGroup', 'setHaymarketAward', 'pickPressPlayer'];
  const missing = fns.filter((f) => typeof ctx[f] !== 'function');
  if (missing.length) return fail('undo check: handler missing', r, missing);
  checks++;
  setState(r);
  vm.runInContext('undoStack.length = 0', ctx);
  const n = r.players.length, g = r.gameType, p = ri(0, n - 1), h = ri(0, r.holeCount - 1);
  if (!r.scores[p]) return;
  const ops = [() => ctx.adjScore(p, h, pick([-1, 1, 2])), () => ctx.setPickUp(p, h), () => ctx.addBonus(p, h, ri(0, 6)), () => ctx.removeBonus(p, h)];
  if (g === 'wolf') ops.push(() => ctx.hammer(h, 'field'), () => ctx.concedeWolf(h, pick(['wolf', 'sheep'])), () => ctx.setWolfBreakout(h, p), () => ctx.toggleWolfPartner(h, (p + 1) % n), () => ctx.setWolfLone(h, chance(0.5)));
  if (g === 'banker') ops.push(() => ctx.setBanker(h, ri(0, (r.gameOpts.bankerTeams ? n / 2 : n) - 1)), () => ctx.clearBanker(h), () => ctx.pressBankerGroup(h));
  if (g === 'haymarket') ops.push(() => ctx.setHaymarketAward(h, pick(['hmG', 'hmK']), p));
  if (g === 'match') ops.push(() => ctx.pickPressPlayer(h, p));
  const k = ri(1, 3);
  for (let i = 0; i < k; i++) pick(ops)();
  for (let i = 0; i < k; i++) ctx.doUndo();
  ctx.invalidateMoneyCache();
  const m = money();
  if (m.some((x, i) => !close(x, full[i]))) fail('undo did not restore the money', r, { full, after: m, taps: k, player: p, hole: h });
}

for (const fn of ['viewFinishedRound', 'stakeAt', 'stakeChangeHole']) {
  if (typeof ctx[fn] !== 'function') {
    console.error(`FATAL: ${fn} was not found in the loaded script context.`);
    process.exit(1);
  }
}
// An Edit Round stake change applies from stakeChangeHole(): the holes already
// played keep paying what they were played for. Checked in the games that
// settle hole by hole (a nine, a segment or a quota settles at its end, at
// the stake in play there, by design). Only played holes keep their scores,
// bonus records and picks here, as at the moment of the edit.
const PER_HOLE_GAMES = ['skins', 'stableford', 'wolf', 'vegas', 'banker', 'bingo', 'dots'];
function checkStakeEdit(r) {
  const g = r.gameType, o = r.gameOpts;
  const perHole = PER_HOLE_GAMES.includes(g) || (g === 'match' && o.matchFormat !== 'nassau');
  if (!perHole || (g === 'stableford' && o.quotaEnabled)) return;
  checks++;
  const s = clone(r);
  setState(s);
  const from = ctx.stakeChangeHole();
  const after = (h) => +h >= from;
  Object.values(s.bonusPoints).forEach((rec) => Object.keys(rec).forEach((h) => after(h) && delete rec[h]));
  Object.values(s.scores).forEach((row) => Object.keys(row).forEach((h) => after(h) && delete row[h]));
  Object.keys(s.wolfHoles).forEach((h) => after(h) && delete s.wolfHoles[h]);
  Object.keys(s.bankerPresses).forEach((h) => after(h) && delete s.bankerPresses[h]);
  s.sideBets.snake.on = false; // one pot for the round, paid at the stake in play
  setState(s);
  const before = money();
  const go = clone(s.gameOpts);
  STAKE_KEYS.forEach((k) => typeof go[k] === 'number' && ctx.setStakeFrom(go, k, pick([1, 2, 3, 5, 7, 2.5]), from));
  s.gameOpts = JSON.parse(JSON.stringify(go));
  ['skins', 'junk'].forEach((k) => {
    const sb = clone(s.sideBets[k]);
    ctx.setStakeFrom(sb, 'val', pick([0, 1, 3, 4]), from);
    s.sideBets[k] = JSON.parse(JSON.stringify(sb));
  });
  setState(s);
  const m = money();
  if (m.some((v, i) => !close(v, before[i]))) fail('a stake edit repriced holes already played', s, { from, before, after: m });
}

// Which nine is being played (front or back) is only a label.
function checkHoleStart(r, full) {
  if (r.holeCount !== 9) return;
  checks++;
  const s = clone(r);
  s.holeStart = 9 - (r.holeStart || 0);
  setState(s);
  const m = money();
  if (m.some((v, i) => !close(v, full[i]))) fail('front/back nine label changed money', r, { full, after: m });
}

// Off the low man, adding the same whole number to every index changes no
// strokes. Full handicap, no tees, current rules (an allowance rounds each
// player's figure, and a tee's slope scales the shift, so those may move).
function checkHdcpShift(r, full) {
  if (r.selectedTee || r.players.some((p) => p.tee) || r.gameType === 'haymarket') return;
  if (!(r.gameOpts.strokeRule >= 3) || !['full', 'none'].includes(r.handicapMode)) return;
  if (r.holeCount === 9) return; // a nine halves the index first
  checks++;
  const s = clone(r), k = ri(-5, 5);
  s.players.forEach((p) => (p.hdcp = Math.round((p.hdcp + k) * 10) / 10));
  setState(s);
  const m = money();
  if (m.some((v, i) => !close(v, full[i]))) fail('shifting every index by the same amount changed money', r, { k, full, after: m });
}

// A nine ranks its own holes, so hand-typed duplicate or blank (0) stroke
// indexes still give exactly the half handicap.
function checkNineStrokesTyped() {
  checks++;
  const hdcps = Array.from({ length: 18 }, () => (chance(0.1) ? 0 : ri(1, 18)));
  const rule = pick([2, 3, 4, 4]);
  const r = { holeCount: 9, hdcps, gameOpts: { strokeRule: rule } };
  const hc = ri(0, 30);
  const st = [...Array(9).keys()].map((h) => ctx.strokesOnHoleFor(r, hc, h));
  const total = st.reduce((a, b) => a + b, 0);
  // Rounds before rule 4 keep the two-strokes-a-hole table (B-009), so a nine tops out at 18.
  const expected = rule >= 4 ? hc : Math.min(hc, 18);
  if (total !== expected) fail('typed nine indexes: strokes do not total the handicap', { hdcps, hc, rule }, { st, total });
}

// ---- rules oracle: the simple games, written out again from the rules ----
function rulesOracleNets(r) {
  setState(r);
  const hc = Array.from(ctx.getPlayingHandicaps(), Number);
  return Array.from({ length: r.holeCount }, (_, h) => r.players.map((_, p) => {
    const g = r.scores[p] && r.scores[p][h];
    return g == null ? null : g - ctx.strokesOnHoleFor(r, hc[p], h);
  }));
}
function rulesOracleMoney(r) {
  const g = r.gameType, o = r.gameOpts, n = r.players.length, H = r.holeCount, N = rulesOracleNets(r);
  const out = Array(n).fill(0);
  const at = (k, h) => ctx.stakeAt(o, k, h);
  const played = (h) => N[h].every((v) => v != null);
  const soleLow = (row) => {
    const lo = Math.min(...row), w = row.map((v, i) => (v === lo ? i : -1)).filter((i) => i >= 0);
    return w.length === 1 ? w[0] : -1;
  };
  const payAll = (w, v) => { for (let i = 0; i < n; i++) if (i !== w) { out[w] += v; out[i] -= v; } };
  if (g === 'stableford') { // net: eagle+ 8, eagle 5, birdie 2, par 0, bogey -1, worse -3
    const pts = Array(n).fill(0);
    for (let h = 0; h < H; h++) N[h].forEach((v, i) => {
      if (v == null) return;
      const d = v - r.pars[h];
      pts[i] += at('ptVal', h) * (d <= -3 ? 8 : d === -2 ? 5 : d === -1 ? 2 : d === 0 ? 0 : d === 1 ? -1 : -3);
    });
    if (o.quotaEnabled && o.quotas) pts.forEach((v, i) => (pts[i] = v - (o.quotas[i] || 0) * o.ptVal));
    const tot = pts.reduce((a, b) => a + b, 0);
    return pts.map((v) => n * v - tot);
  }
  if (g === 'match' && o.matchFormat !== 'nassau') { // each bet: the hole's sole low net collects from everyone
    const bets = [{ start: 0, key: 'holeVal' }].concat((r.matchPresses || []).map((p) => ({ start: p.start, key: 'matchPressVal' })));
    for (const b of bets) for (let h = b.start; h < H; h++) if (played(h)) { const w = soleLow(N[h]); w >= 0 && payAll(w, at(b.key, h)); }
    return out;
  }
  if (g === 'skins' && !o.carry) {
    for (let h = 0; h < H; h++) if (played(h)) { const w = soleLow(N[h]); w >= 0 && payAll(w, +at('skinVal', h) || 0); }
    return out;
  }
  if (g === 'nassau' && !o.press && !o.nassauTeams) { // most holes won takes each nine (and the 18)
    const segs = [{ s: 0, e: Math.min(8, H - 1), k: 'front' }];
    H > 9 && segs.push({ s: 9, e: H - 1, k: 'back' }, { s: 0, e: H - 1, k: 'overall' });
    for (const sg of segs) {
      const wins = Array(n).fill(0);
      for (let h = sg.s; h <= sg.e; h++) if (played(h)) { const w = soleLow(N[h]); w >= 0 && wins[w]++; }
      const top = Math.max(...wins), lead = wins.map((v, i) => (v === top && v > 0 ? i : -1)).filter((i) => i >= 0);
      lead.length === 1 && payAll(lead[0], at(sg.k, sg.e));
    }
    return out;
  }
  if (g === 'sixes') { // three segments, partners by seat: 01v23, 02v13, 03v12; best ball
    const seg = Math.floor(H / 3), pairs = [[[0, 1], [2, 3]], [[0, 2], [1, 3]], [[0, 3], [1, 2]]];
    pairs.forEach(([A, B], k) => {
      const s0 = k * seg, e0 = k === 2 ? H - 1 : s0 + seg - 1;
      let a = 0, b = 0;
      for (let h = s0; h <= e0; h++) if (played(h)) {
        const x = Math.min(...A.map((i) => N[h][i])), y = Math.min(...B.map((i) => N[h][i]));
        x < y ? a++ : y < x && b++;
      }
      const v = at('sixesVal', e0);
      if (a !== b) { const [W, L] = a > b ? [A, B] : [B, A]; W.forEach((w) => L.forEach((l) => { out[w] += v; out[l] -= v; })); }
    });
    return out;
  }
  if (g === 'vegas') { // low digit first; a net birdie flips the other side's number
    const T = o.vegasTeams;
    for (let h = 0; h < H; h++) {
      if (!played(h)) continue;
      if (N[h].some((x) => x >= 10 || x < 1)) return null; // two-digit / zero nets: B-013
      const num = (t, flip) => { const a = N[h][t[0]], b = N[h][t[1]], lo = Math.min(a, b), hi = Math.max(a, b); return flip ? 10 * hi + lo : 10 * lo + hi; };
      const bird = T.map((t) => t.some((i) => N[h][i] < r.pars[h]));
      const d = num(T[0], o.vegasFlip && bird[1]) - num(T[1], o.vegasFlip && bird[0]), v = at('vegasVal', h);
      T[0].forEach((i) => (out[i] -= (d * v) / 2));
      T[1].forEach((i) => (out[i] += (d * v) / 2));
    }
    return out;
  }
  return null;
}
function checkRulesOracle(r, full) {
  if (r.sideBets.skins.on || r.sideBets.snake.on || r.sideBets.junk.on) return;
  const want = rulesOracleMoney(r);
  if (!want) return;
  checks++;
  if (want.some((v, i) => !close(v, full[i], 0.011))) fail('money differs from the rules oracle', r, { oracle: want, app: full });
}

// Viewing a finished round (History) from a fresh launch shows the money it
// was settled for. Rounds that take strokes from the round's selectedTee
// rather than each player's stamped tee are left out: viewFinishedRound()
// does not restore selectedTee (filed by the 2026-12-16 hunt, "Bug: Viewing an
// old finished round re-strokes it without its tee"); widen when it ships.
function checkViewFinished(r, full) {
  if (r.selectedTee && (r.handicapMode === 'course' || r.players.some((p) => !p.tee))) return;
  checks++;
  setState(Object.assign(clone(r), { roundId: r.id }));
  ctx.saveCurrentRound();
  const rounded = Array.from(ctx.roundNetsToCents(full.slice()), Number);
  ctx.saveFinishedRound(rounded, ctx.computeSettlement(rounded));
  setState({ players: [], scores: {}, gameOpts: {}, pars: [], hdcps: [], selectedTee: null, roundId: r.id, started: false });
  ctx.__viewed = null;
  ctx.viewFinishedRound(r.id);
  const m = JSON.parse(ctx.__viewed || 'null');
  memoryStorage.clear();
  if (!m || m.some((v, i) => cents(v) !== cents(rounded[i]))) fail('viewing a finished round shows different money', r, { stored: rounded, viewed: m });
}

// "Same as last time?" (repeatLastRound): the new round has a clean card and
// the old round's setup, so the old scores and picks replayed on it pay what
// the old round would under today's rules. This sandbox has no #handicap-mode
// select, so it cannot see the select overriding the repeated mode (filed by
// the 2026-12-30 hunt, "Bug: Same as last time drops the handicap mode").
function checkRepeat(r) {
  checks++;
  const s = clone(r);
  // Mid-round stakes belong to the old round's holes; today's rules apply.
  delete s.gameOpts.stakeHist;
  Object.values(s.sideBets).forEach((sb) => delete sb.stakeHist);
  s.gameOpts.strokeRule = vm.runInContext('STROKE_RULE', ctx);
  // Everyone leaves the first tee on the round's tee.
  s.players.forEach((p) => (s.selectedTee ? (p.tee = clone(s.selectedTee)) : delete p.tee));
  setState(s);
  const want = money();
  setState(Object.assign(clone(r), { roundId: r.id }));
  ctx.saveCurrentRound();
  ctx.saveFinishedRound(want, []);
  ctx.repeatLastRound();
  const st = JSON.parse(ctx.__getState());
  memoryStorage.clear();
  const picks = ['wolfHoles', 'wolfBreakouts', 'bankerHoles', 'bankerPresses', 'confirmedHoles', 'pickedUp', 'holeStats', 'matchPresses'];
  const left = picks.filter((k) => Object.keys(st[k] || {}).length);
  for (const k of ['scores', 'bonusPoints']) if (Object.values(st[k]).some((row) => Object.keys(row).length)) left.push(k);
  if (st.gameOpts.stakeHist || Object.values(st.sideBets).some((sb) => sb.stakeHist)) left.push('stakeHist');
  if (!st.started || st.roundId === r.id || st.currentHole !== 0 || left.length) return fail('a repeated round does not start clean', r, { left, roundId: st.roundId });
  for (const k of [...picks, 'scores', 'bonusPoints']) st[k] = clone(r[k]);
  setState(st);
  const got = money();
  if (got.some((v, i) => !close(v, want[i]))) fail('a repeated round pays the same card differently', r, { want, got });
}

// A ragged card: a few scores missing here and there (a player who did not
// enter a hole, or left). The hole-by-hole replay is not checked on these:
// it books a part-scored hole's money on the first completed hole (filed by
// the 2026-12-16 hunt, "Bug: Money log books a part-scored hole's money on
// hole 1").
function raggedize(r) {
  const n = r.players.length;
  for (let k = ri(1, 3); k > 0; k--) {
    const p = ri(0, n - 1), h = ri(0, r.holeCount - 1);
    if (r.scores[p]) { delete r.scores[p][h]; delete r.pickedUp[h + ':' + p]; }
  }
  return r;
}
function checkRagged(r) {
  const s = raggedize(clone(r));
  setState(s);
  const m = money();
  checkSettlement(s, m);
  checkPermutation(s, m);
  checkBreakdown(s, m);
  checkPickUps(s);
  checkStakeScaling(s, m);
  checkStakeEdit(s);
  checkSaveReload(s, m);
}

// ---------- run ----------
const t0 = Date.now();
console.log(`invariants: seed=${SEED} rounds=${ROUNDS}  (replay: SEED=${SEED} ROUNDS=${ROUNDS} node test/invariants.test.js)`);
const perGame = {};
for (let k = 0; k < ROUNDS; k++) {
  const game = GAMES[k % GAMES.length];
  perGame[game] = (perGame[game] || 0) + 1;
  let r;
  try {
    r = fillScores(genRound({ game }), { complete: chance(0.8) });
    setState(r);
    const full = money();
    checkSettlement(r, full);
    checkPlayingHandicaps(r);
    if (Object.keys(r.scores[0] || {}).length === r.holeCount) checkIncremental(r, full);
    checkPermutation(r, full);
    checkBreakdown(r, full);
    checkPickUps(r);
    checkStakeScaling(r, full);
    checkMonotone(r, full);
    if (k % 3 === 0) checkSaveReload(r, full);
    checkOracle(r, full);
    if (k % 3 === 1) checkLiveRoundTrip(r, full);
    if (k % 3 === 2) checkUndoEdits(r, full);
    if (SYMMETRIC.includes(game) && k % 2 === 0) checkAllTie(game);
    checkStrokes();
    checkTeamOrder(r, full);
    checkNineLabel(r, full);
    checkScratchMode(r, full);
    checkHandicapShift(r);
    checkHoleAdditive(r, full);
    checkSkinsPotPaid(r);
    checkUndo(r, full);
    memoryStorage.clear();
    checkStakeEdit(r);
    checkHoleStart(r, full);
    checkHdcpShift(r, full);
    checkRulesOracle(r, full);
    checkNineStrokesTyped();
    if (k % 3 === 1 && Object.keys(r.scores[0] || {}).length === r.holeCount) checkViewFinished(r, full);
    if (k % 4 === 2) checkRagged(r);
    if (k % 3 === 2) checkRepeat(r);
  } catch (err) {
    fail('threw: ' + err.message, r, err.stack && err.stack.split('\n').slice(0, 4).join(' | '));
  }
  if (failures.length >= 20) break;
}
const secs = ((Date.now() - t0) / 1000).toFixed(1);
console.log(`  ${checks} checks over ${ROUNDS} rounds in ${secs}s: ${Object.entries(perGame).map(([g, c]) => g + ' ' + c).join(', ')}`);
if (failures.length) {
  const byKind = {};
  failures.forEach((f) => (byKind[f.kind] = byKind[f.kind] || f));
  for (const [kind, f] of Object.entries(byKind)) {
    console.log(`\n  FAIL - ${kind}  (${failures.filter((x) => x.kind === kind).length}x)`);
    console.log('    detail: ' + JSON.stringify(f.detail));
    console.log('    round:  ' + JSON.stringify(f.round));
  }
  console.log(`\nFAILED (seed ${SEED})`);
  process.exit(1);
}
console.log('  ok - all invariants held');
