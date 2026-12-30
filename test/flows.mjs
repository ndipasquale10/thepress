/**
 * Flow tests — drive the app through complete rounds in a real browser.
 *
 * These exist because of a specific bug. Wolf's uneven-team stake fields are
 * gated on `players.length >= 5 && odd`, and game setup used to run BEFORE the
 * roster was entered, so that check always saw an empty roster and the fields
 * never appeared. The money math for uneven teams was correct and well unit
 * tested; the inputs were simply unreachable.
 *
 * Nothing in the existing suite could see it. `calc.test.js` tests pure
 * functions, `ui-audit.py` reads the stylesheet, and neither walks the app. A
 * static check would not have helped either: the roster markup already came
 * before the game options in the document while the bug was live -- the break
 * was purely in which screen you reach first.
 *
 * So these tests assert on behaviour, not appearance: that a round can be set
 * up and settled, and that every control which depends on the roster is
 * actually reachable and populated by the time you need it.
 *
 *   npm run test:flows
 */
import { launchChromium } from "./browser.mjs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { existsSync } from "node:fs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PREVIEW = resolve(ROOT, "build/preview.html");
const NAMES = ["You", "Big Dave", "Tommy P", "Sanjay", "Rich", "Marco", "Nate", "Pete"];

if (!existsSync(PREVIEW)) {
  console.error(`missing ${PREVIEW}\nrun: python3 scripts/build-preview.py`);
  process.exit(1);
}

let pass = 0;
let fail = 0;
const ok = (cond, msg, detail = "") => {
  if (cond) {
    pass++;
    console.log(`  ok - ${msg}`);
  } else {
    fail++;
    console.log(`  FAIL - ${msg}${detail ? `\n    ${detail}` : ""}`);
  }
};
const section = (s) => console.log(`\n${s}`);

/**
 * Which blocks this process runs. `SHARD=2/3` runs every third block, starting
 * at the second, so the gate can split the walk over a few processes; with no
 * SHARD every block runs. Each block opens its own page, so none depends on
 * another. A new block without `if (mine())` runs in every shard: slower, but
 * never skipped.
 */
const [SHARD, SHARDS] = (process.env.SHARD || "1/1").split("/").map(Number);
if (!(SHARD >= 1 && SHARD <= SHARDS)) throw new Error(`bad SHARD "${process.env.SHARD}", expected e.g. 2/3`);
let block = 0;
const mine = () => block++ % SHARDS === SHARD - 1;

const browser = await launchChromium();

/** A fresh page with a clean profile; page errors are fatal. */
async function page(opts = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, ...opts });
  // Offline: the Firebase tags are stripped, but block anything else that tries.
  await ctx.route("**://**", (r) =>
    new URL(r.request().url()).protocol === "file:" ? r.continue() : r.abort()
  );
  const p = await ctx.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.addInitScript(() => {
    try {
      localStorage.setItem("onboarded", "1");
    } catch (e) {}
  });
  await p.goto(`file://${PREVIEW}`, { waitUntil: "load" });
  await p.waitForTimeout(1200);
  return { ctx, p, errors };
}

/**
 * Reload, and make sure the new document sees the storage this test just wrote.
 *
 * A large write can still be in flight when the next document boots: it reads
 * a snapshot without it, the preview's auto-seed finds no rounds and seeds the
 * demo season again, and the profile fixture written a moment before comes
 * back as the demo's. The seed is a 200 KB write, and the miss measured 4 in
 * 60 here and about 1 in 10 on CI. A fixed wait before the reload does not
 * close it. So: reload, check what the new document sees, and if the snapshot
 * was stale, write the fixture again and go round once more -- by then the
 * first write has landed and the seed leaves the fixture alone.
 */
async function reloadSettled(p, apply, check, tries = 4) {
  for (let i = 0; i < tries; i++) {
    await p.reload({ waitUntil: "load" });
    await p.waitForTimeout(1200);
    if (await p.evaluate(check)) return;
    await p.evaluate(apply);
  }
  throw new Error("storage never settled across a reload");
}

const screenOf = (p) =>
  p.evaluate(
    () =>
      [...document.querySelectorAll('[id$="-screen"]')]
        .filter((e) => !e.classList.contains("hidden"))
        .map((e) => e.id)[0]
  );

/** Enter a roster on the setup screen and continue to the game screen. */
const enterRoster = (p, n, extra = {}) =>
  p.evaluate((a) => {
    state.players = a.names.slice(0, a.n).map((name) => ({ name, hdcp: 8, color: "", venmo: "" }));
    enterScreen("setup");
    if (a.holes) setHoleCount(a.holes);
    if (a.holes === 9 && typeof setNine === "function") setNine(a.nine || 0);
    if (typeof renderPlayers === "function") renderPlayers();
    document.getElementById("start-btn").click();
  }, { names: NAMES, n, ...extra });

/** Fill every hole, resolving the wolf pick each hole demands. */
const scoreEveryHole = (p) =>
  p.evaluate(() => {
    const holes = maxHole();
    for (let h = 0; h < holes; h++) {
      if (state.gameType === "wolf") {
        const w = h % state.players.length;
        state.wolfHoles[h] = { wolf: w, partners: [(w + 1) % state.players.length] };
      }
      if (state.gameType === "banker" && h === 0) {
        // Banker's first hole needs an explicit pick; the rest rotate off results.
        state.bankerHoles = state.bankerHoles || {};
        state.bankerHoles[0] = 0;
      }
      for (let i = 0; i < state.players.length; i++) {
        state.scores[i] = state.scores[i] || {};
        state.scores[i][h] = 4 + ((h + i) % 3 === 0 ? 1 : 0);
      }
    }
    invalidateMoneyCache();
    const money = calcMoney();
    return {
      holes,
      holeStart: state.holeStart || 0,
      // Summed raw. Rounding each net first can manufacture a phantom
      // imbalance that is not in the app.
      rawSum: money.reduce((a, b) => a + b, 0),
      centSum: roundNetsToCents(money).reduce((a, b) => a + b, 0),
    };
  });

// --------------------------------------------------------------------------
section("Every game settles zero-sum, at every roster size it accepts");
// --------------------------------------------------------------------------
const GAMES = [
  "wolf", "nassau", "skins", "match", "stableford",
  "bingo", "dots", "vegas", "snake", "sixes", "banker", "haymarket", "none",
];
// Vegas and Sixes are 4-player formats by rule; the rest take any roster.
const EXACTLY_FOUR = new Set(["vegas", "sixes"]);

for (const game of GAMES.filter(mine)) {
  for (const n of game === "wolf" ? [4, 5, 6] : [4, 5]) {
    const { ctx, p, errors } = await page();
    await enterRoster(p, n);
    await p.waitForTimeout(200);
    await p.evaluate((g) => selectGameType(g), game);
    await p.waitForTimeout(200);
    await p.evaluate(() => startRound());
    await p.waitForTimeout(350);

    const at = await screenOf(p);
    const mustRefuse = EXACTLY_FOUR.has(game) && n !== 4;

    if (mustRefuse) {
      ok(at === "games-screen", `${game}/${n}p: refused, with the roster still editable`, `landed on ${at}`);
    } else {
      ok(at === "scoring-screen", `${game}/${n}p: round starts`, `landed on ${at}`);
      if (at === "scoring-screen") {
        const r = await scoreEveryHole(p);
        ok(Math.abs(r.rawSum) < 1e-9, `${game}/${n}p: settles exactly zero-sum`, `sum was ${r.rawSum}`);
        ok(Math.abs(r.centSum) < 1e-9, `${game}/${n}p: cent-rounded nets stay zero-sum`, `sum was ${r.centSum}`);
      }
    }
    ok(errors.length === 0, `${game}/${n}p: no page errors`, errors[0] || "");
    await ctx.close();
  }
}

// --------------------------------------------------------------------------
section("Roster-dependent controls are reachable and populated (the regression)");
// --------------------------------------------------------------------------
if (mine()) {
  const { ctx, p, errors } = await page();

  // Wolf uneven stakes: offered only when the teams cannot split evenly, and
  // reachable at the point the roster is known.
  for (const [n, expected] of [[4, false], [5, true], [6, false], [7, true], [8, false]]) {
    await enterRoster(p, n);
    await p.waitForTimeout(200);
    await p.evaluate(() => selectGameType("wolf"));
    await p.waitForTimeout(250);
    const visible = await p.evaluate(() => {
      const el = document.getElementById("wolf-uneven-opts");
      if (!el) return false;
      const screen = el.closest('[id$="-screen"]');
      // Visible means: on the screen you are actually looking at, with size.
      return (
        !screen.classList.contains("hidden") && el.getBoundingClientRect().height > 0
      );
    });
    ok(
      visible === expected,
      `wolf/${n}p: uneven stake fields ${expected ? "reachable" : "hidden"}`,
      visible ? "they were visible" : "they were not reachable on the screen the user is on"
    );
  }

  // Vegas team pickers must offer the real roster, not placeholder defaults.
  await enterRoster(p, 4);
  await p.waitForTimeout(200);
  await p.evaluate(() => selectGameType("vegas"));
  await p.waitForTimeout(250);
  const vegas = await p.evaluate(() => {
    const sels = [...document.querySelectorAll(".vegas-team-sel")];
    return {
      count: sels.length,
      options: sels.map((s) => s.options.length),
      labels: sels[0] ? [...sels[0].options].map((o) => o.textContent) : [],
      roster: state.players.map((pl) => pl.name),
    };
  });
  ok(vegas.count === 4, "vegas: four team slots", `saw ${vegas.count}`);
  ok(
    vegas.options.every((n) => n === 4),
    "vegas: every slot offers the whole roster",
    JSON.stringify(vegas.options)
  );
  ok(
    vegas.roster.every((name) => vegas.labels.includes(name)),
    "vegas: slots list the real player names, not placeholders",
    `labels ${JSON.stringify(vegas.labels)}`
  );

  // Nassau team rosters, same requirement.
  await p.evaluate(() => {
    selectGameType("nassau");
    const t = document.getElementById("opt-nassau-teams");
    if (t) {
      t.checked = true;
      t.dispatchEvent(new Event("change", { bubbles: true }));
    }
  });
  await p.waitForTimeout(250);
  const nassauMissing = await p.evaluate(() => {
    const text = document.getElementById("game-options").innerText;
    return state.players.map((pl) => pl.name).filter((n) => !text.includes(n));
  });
  ok(nassauMissing.length === 0, "nassau: team setup lists every player", JSON.stringify(nassauMissing));

  // Stableford quota renders one row per player, with a per-player default.
  await p.evaluate(() => {
    selectGameType("stableford");
    const t = document.getElementById("opt-quota-enabled");
    t.checked = true;
    t.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await p.waitForTimeout(250);
  const quota = await p.evaluate(() => {
    const rows = [...document.querySelectorAll("#quota-setup .game-opt")];
    return { rows: rows.length, players: state.players.length };
  });
  ok(quota.rows === quota.players, "stableford: one quota row per player", `${quota.rows} rows for ${quota.players} players`);

  ok(errors.length === 0, "roster-dependent controls: no page errors", errors[0] || "");
  await ctx.close();
}

// --------------------------------------------------------------------------
section("Changing the roster after configuring the game does not leave stale state");
// --------------------------------------------------------------------------
if (mine()) {
  const { ctx, p, errors } = await page();
  await enterRoster(p, 5);
  await p.waitForTimeout(200);
  await p.evaluate(() => {
    selectGameType("wolf");
    document.getElementById("opt-wolf-team-val").value = "9";
    document.getElementById("opt-wolf-field-val").value = "7";
  });
  await p.waitForTimeout(200);
  await enterRoster(p, 4); // back to setup, drop a player, continue again
  await p.waitForTimeout(300);
  const opts = await p.evaluate(() => {
    startRound();
    return JSON.stringify(state.gameOpts);
  });
  ok(
    !/wolfTeamVal|fieldVal/.test(opts),
    "uneven stakes set at 5 players do not leak into a 4-player round",
    opts
  );
  ok(errors.length === 0, "roster change: no page errors", errors[0] || "");
  await ctx.close();
}

// --------------------------------------------------------------------------
section("Leaving the roster validates it");
// --------------------------------------------------------------------------
if (mine()) {
  const cases = [
    [[], "an empty roster"],
    [[{ name: "", hdcp: 0 }], "a blank name"],
    [[{ name: "Dave", hdcp: 0 }, { name: "dave", hdcp: 0 }], "two players sharing a name"],
  ];
  for (const [roster, label] of cases) {
    const { ctx, p } = await page();
    await p.evaluate((r) => {
      enterScreen("setup");
      state.players = r;
      if (typeof renderPlayers === "function") renderPlayers();
      document.getElementById("start-btn").click();
    }, roster);
    await p.waitForTimeout(300);
    ok((await screenOf(p)) === "setup-screen", `${label} keeps you on the roster screen`);
    await ctx.close();
  }
  const { ctx, p } = await page();
  await enterRoster(p, 4);
  await p.waitForTimeout(300);
  ok((await screenOf(p)) === "games-screen", "a valid roster continues to the game screen");
  await ctx.close();
}

// --------------------------------------------------------------------------
section("Hole counts and which nine");
// --------------------------------------------------------------------------
for (const [holes, nine] of [[18, 0], [9, 0], [9, 9]].filter(mine)) {
  const { ctx, p, errors } = await page();
  await enterRoster(p, 4, { holes, nine });
  await p.waitForTimeout(200);
  await p.evaluate(() => selectGameType("skins"));
  await p.evaluate(() => startRound());
  await p.waitForTimeout(350);
  const r = await scoreEveryHole(p);
  ok(r.holes === holes, `${holes} holes, nine=${nine}: plays ${holes} holes`, `got ${r.holes}`);
  ok(r.holeStart === nine, `${holes} holes, nine=${nine}: starts at hole ${nine + 1}`, `got ${r.holeStart}`);
  ok(Math.abs(r.rawSum) < 1e-9, `${holes} holes, nine=${nine}: zero-sum`, `sum ${r.rawSum}`);
  ok(errors.length === 0, `${holes} holes, nine=${nine}: no page errors`, errors[0] || "");
  await ctx.close();
}

// --------------------------------------------------------------------------
section("A round survives the whole trip: play, finish, settle, season");
// --------------------------------------------------------------------------
if (mine()) {
  const { ctx, p, errors } = await page();
  await enterRoster(p, 4);
  await p.waitForTimeout(200);
  await p.evaluate(() => selectGameType("skins"));
  await p.evaluate(() => startRound());
  await p.waitForTimeout(350);
  await scoreEveryHole(p);

  const before = await p.evaluate(
    () => Object.values(JSON.parse(localStorage.getItem("golfRounds") || "{}")).filter((r) => r.finished).length
  );
  await p.evaluate(() => finishRound());
  await p.waitForTimeout(600);

  const finished = await p.evaluate(() => {
    const rounds = JSON.parse(localStorage.getItem("golfRounds") || "{}");
    const mine = Object.values(rounds).find((r) => r.id === state.roundId);
    return {
      saved: !!(mine && mine.finished),
      money: mine ? mine.money : null,
      count: Object.values(rounds).filter((r) => r.finished).length,
      modal: !!document.querySelector(".modal:not(.hidden)"),
    };
  });
  ok(finished.saved, "the finished round is persisted");
  ok(finished.modal, "the player is shown the result");
  ok(finished.count === before + 1, "exactly one round is added to the season", `${before} -> ${finished.count}`);
  ok(
    finished.money && Math.abs(finished.money.reduce((a, b) => a + b, 0)) < 0.005,
    "the saved money is zero-sum",
    JSON.stringify(finished.money)
  );

  await p.evaluate(() => enterScreen("settle"));
  await p.waitForTimeout(400);
  ok(
    (await p.evaluate(() => document.getElementById("settle-content").textContent.trim().length)) > 0,
    "settle renders something for a played round"
  );

  await p.evaluate(() => enterScreen("season"));
  await p.waitForTimeout(400);
  ok(
    (await p.evaluate(() => document.querySelectorAll("#history-list .round-card").length)) === finished.count,
    "the season lists every finished round"
  );
  ok(errors.length === 0, "full trip: no page errors", errors[0] || "");
  await ctx.close();
}

// --------------------------------------------------------------------------
section("Resuming and watching a live round");
// --------------------------------------------------------------------------
if (mine()) {
  const { ctx, p, errors } = await page();
  await p.evaluate(() => enterScreen("home"));
  await p.waitForTimeout(400);
  const resumed = await p.evaluate(() => {
    const card = document.querySelector('#resume-card [data-act*="loadRound"]');
    if (!card) return false;
    card.click();
    return true;
  });
  ok(resumed, "home offers a live round to resume");
  await p.waitForTimeout(600);
  ok((await screenOf(p)) === "scoring-screen", "resuming opens the scorecard");
  ok(
    (await p.evaluate(() => document.querySelectorAll(".rib-amt, .money-val").length)) > 0,
    "the resumed round shows money"
  );

  await p.evaluate(() => enterScreen("watch"));
  await p.waitForTimeout(500);
  ok(
    (await p.evaluate(() => document.querySelectorAll("#watch-content .lb-row").length)) > 0,
    "watch shows a leaderboard row per player"
  );
  ok(errors.length === 0, "resume/watch: no page errors", errors[0] || "");
  await ctx.close();
}

// --------------------------------------------------------------------------
section("A screen change starts at the top of that screen");
// --------------------------------------------------------------------------
// Scroll position used to carry across screens, so tapping a tab from halfway
// down one screen dropped you into the middle of the next. Where it happened to
// look right, that was only the browser clamping to a shorter page.
if (mine()) {
  const { ctx, p, errors } = await page();
  const toBottom = () =>
    p.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const scrollY = () => p.evaluate(() => Math.round(window.scrollY));

  for (const tab of ["games", "settle", "you", "home"]) {
    await toBottom(p);
    await p.waitForTimeout(150);
    await p.evaluate((t) => document.querySelector(`.nav-tab[data-screen="${t}"]`).click(), tab);
    await p.waitForTimeout(350);
    ok((await scrollY()) === 0, `the ${tab} tab opens at the top`, `scrollY was ${await scrollY()}`);
  }

  // Same for the in-page routes, which are separate code paths.
  await p.evaluate(() => enterScreen("home"));
  await toBottom(p);
  await p.waitForTimeout(150);
  await p.evaluate(() =>
    [...document.querySelectorAll("#home-screen .btn")]
      .find((b) => /Start a New Round/.test(b.textContent))
      ?.click()
  );
  await p.waitForTimeout(350);
  ok((await scrollY()) === 0, "starting a new round opens at the top");

  await toBottom(p);
  await p.waitForTimeout(150);
  await p.evaluate(() => document.getElementById("start-btn").click());
  await p.waitForTimeout(350);
  ok((await scrollY()) === 0, "continuing to game setup opens at the top");

  // ...but a deliberate scroll must still work.
  await p.evaluate(() => {
    const c = document.querySelector('#resume-card [data-act*="loadRound"]');
    if (c) c.click();
  });
  await p.waitForTimeout(600);
  const dots = await p.evaluate(() => document.querySelectorAll(".hole-dot").length);
  if (dots > 11) {
    await p.evaluate(() => document.querySelectorAll(".hole-dot")[11].click());
    await p.waitForTimeout(800);
    const top = await p.evaluate(() => {
      const el = document.getElementById("hole-info");
      return el ? Math.round(el.getBoundingClientRect().top) : null;
    });
    ok(Math.abs(top) < 160, "tapping a hole still scrolls its header into view", `header at ${top}px`);
  }
  ok(errors.length === 0, "screen scrolling: no page errors", errors[0] || "");
  await ctx.close();
}

// --------------------------------------------------------------------------
section("An open modal holds the page still behind it");
// --------------------------------------------------------------------------
// Without a scroll lock a thumb on the backdrop scrolls the page underneath, so
// closing the modal leaves you somewhere else entirely. Measured on where the
// content actually sits, not window.scrollY -- the lock pins the body, which
// legitimately reports scrollY 0 while the page has not moved.
if (mine()) {
  const { ctx, p, errors } = await page();
  await p.evaluate(() => enterScreen("season"));
  await p.waitForTimeout(400);
  await p.evaluate(() => window.scrollTo(0, 600));
  await p.waitForTimeout(200);

  const markY = () =>
    p.evaluate(() => {
      const el = document.querySelectorAll("#history-list .round-card")[2];
      return el ? Math.round(el.getBoundingClientRect().top) : null;
    });

  const before = await markY();
  await p.evaluate(() => document.querySelector("#history-list .round-card")?.click());
  await p.waitForTimeout(600);
  const during = await markY();
  ok(Math.abs(during - before) < 3, "opening a modal does not jump the page", `moved ${during - before}px`);

  await p.evaluate(() => {
    window.scrollBy(0, 400);
    document.documentElement.scrollTop += 400;
    document.body.scrollTop += 400;
  });
  await p.waitForTimeout(300);
  const after = await markY();
  ok(after === during, "the page cannot be scrolled behind an open modal", `moved ${after - during}px`);

  await p.evaluate(() => {
    const m = document.querySelector(".modal:not(.hidden)");
    if (m) closeModal(m.id);
  });
  await p.waitForTimeout(500);
  ok(Math.abs((await markY()) - before) < 3, "closing a modal restores your place exactly");
  ok(
    (await p.evaluate(() => getComputedStyle(document.body).position)) !== "fixed",
    "the lock releases the body when the modal closes"
  );
  ok(errors.length === 0, "modal scroll lock: no page errors", errors[0] || "");
  await ctx.close();
}

// --------------------------------------------------------------------------
section("The Wolf pick checkmark is a badge, not a blob");
// --------------------------------------------------------------------------
// The chips carry a hit-area expander on one pseudo-element and the selected
// checkmark on the other. They shared ::after once, and the expander's
// min-width/min-height and centring leaked into the badge: an 18px corner tick
// became a 44px circle floating over the chip and the heading above it. The
// static audit catches that exact selector clash; this catches any other
// property that starts leaking, and proves the tap target survived the move.
if (mine()) {
  const { ctx, p, errors } = await page();
  await enterRoster(p, 4);
  await p.evaluate(() => selectGameType("wolf"));
  await p.waitForTimeout(300);
  await p.evaluate(() => startRound());
  await p.waitForTimeout(600);
  await p.evaluate(() =>
    document.querySelectorAll(".modal:not(.hidden)").forEach((m) => m.classList.add("hidden"))
  );
  await p.waitForTimeout(200);

  const chips = await p.evaluate(() => document.querySelectorAll(".wolf-pick").length);
  ok(chips > 0, "the wolf pick chips are on the scoring screen", `found ${chips}`);

  const tap = await p.evaluate(() =>
    [...document.querySelectorAll(".wolf-pick")].map((el) => {
      const cs = getComputedStyle(el, "::before");
      return Math.round(Math.min(parseFloat(cs.width), parseFloat(cs.height)));
    })
  );
  ok(tap.length > 0 && tap.every((v) => v >= 44), "every chip keeps a 44px hit area", `got ${tap}`);

  for (const i of [0, 1, 2]) {
    await p.evaluate((k) => document.querySelectorAll(".wolf-pick")[k].click(), i);
    await p.waitForTimeout(200);
    const badges = await p.evaluate(() =>
      [...document.querySelectorAll(".wolf-pick")]
        .filter((e) => e.classList.contains("selected"))
        .map((e) => {
          const c = getComputedStyle(e, "::after");
          return { w: parseFloat(c.width), h: parseFloat(c.height), t: c.transform };
        })
    );
    ok(badges.length === 1, `pick ${i}: exactly one chip shows a checkmark`, `got ${badges.length}`);
    ok(
      badges.every((b) => b.w <= 20 && b.h <= 20),
      `pick ${i}: the checkmark stays badge-sized`,
      JSON.stringify(badges)
    );
    ok(
      badges.every((b) => b.t === "none"),
      `pick ${i}: the checkmark is not dragged off its corner`,
      JSON.stringify(badges.map((b) => b.t))
    );
  }
  ok(errors.length === 0, "wolf pick badge: no page errors", errors[0] || "");
  await ctx.close();
}

/**
 * A sparkline's canvas backing store has to match its CSS box times the device
 * pixel ratio in BOTH axes. drawSparkline used to scale width by dpr and leave
 * height alone, while scaling the drawing context by dpr in both -- so half the
 * curve was drawn past the bottom of the buffer, clipped away, and CSS stretched
 * the surviving top half to fill the box. It rendered correctly at dpr 1, which
 * is a desktop browser, and wrong at 2x and 3x, which is every phone this app is
 * actually used on. That asymmetry is why it survived: it is invisible in the
 * one place it gets looked at. Assert the invariant at the ratios real devices
 * report, not at the one the developer's monitor does.
 *
 * Checked on the season money sparkline in the home summary: the You screen's
 * handicap-trend sparkline was removed when that screen was cut back to the
 * handicap you type, and this is the only sparkline drawSparkline still draws.
 */
section("Sparklines fill their canvas at every device pixel ratio");
for (const dpr of [2, 3].filter(mine)) {
  const { ctx, p, errors } = await page({ deviceScaleFactor: dpr });
  await p.evaluate(() => showScreen("home"));
  await p.waitForTimeout(600);
  const cv = await p.evaluate(() => {
    const c = document.getElementById("ss-spark");
    if (!c) return null;
    const r = c.getBoundingClientRect();
    return { w: c.width, h: c.height, cssW: r.width, cssH: r.height };
  });
  ok(cv !== null, `${dpr}x: the season sparkline renders on the Home screen`);
  if (cv) {
    ok(
      cv.h === Math.round(cv.cssH * dpr),
      `${dpr}x: sparkline backing height covers the whole CSS box`,
      `backing ${cv.h}px for a ${cv.cssH}px box at ${dpr}x -- expected ${Math.round(cv.cssH * dpr)}, so the curve is clipped`
    );
    ok(
      cv.w === Math.round(cv.cssW * dpr),
      `${dpr}x: sparkline backing width covers the whole CSS box`,
      `backing ${cv.w}px for a ${cv.cssW}px box at ${dpr}x`
    );
  }
  ok(errors.length === 0, `${dpr}x: no page errors`, errors[0] || "");
  await ctx.close();
}

/**
 * Course names are free text, and they do not only come from the person
 * looking at the screen -- a round arrives from sync or a shared live round
 * carrying whatever course name its author typed. Two of the six places that
 * render state.course interpolated it straight into HTML while the other four
 * escaped it, so a name like `<img src=x onerror=...>` built a real element
 * and ran its handler in the viewer's page. Player names in the very same
 * results template were already escaped, which is what made it look deliberate
 * and survive.
 */
section("A hostile course name renders as text, not markup");
if (mine()) {
  const { ctx, p, errors } = await page();
  const res = await p.evaluate(async () => {
    const all = JSON.parse(localStorage.getItem("golfRounds"));
    const fid = Object.keys(all).find((k) => all[k].finished);
    all[fid].course = '<img src=x onerror="window.__XSS=1">Pebble';
    localStorage.setItem("golfRounds", JSON.stringify(all));
    await viewFinishedRound(fid);
    await new Promise((r) => setTimeout(r, 700));
    const el = document.querySelector(".results-course");
    return {
      rendered: !!el,
      elements: el ? el.querySelectorAll("*").length : -1,
      executed: !!window.__XSS,
      text: el ? el.textContent : "",
    };
  });
  ok(res.rendered, "the results header renders a course name");
  ok(res.elements === 0, "the course name creates no child elements", `built ${res.elements}`);
  ok(!res.executed, "no injected handler runs");
  ok(res.text.includes("<img"), "the raw name is shown literally as text", res.text);
  ok(errors.length === 0, "hostile course name: no page errors", errors[0] || "");
  await ctx.close();
}

/**
 * An old round takes its strokes from the tee saved on the round, so viewing it
 * puts that tee in state (B-033). It must not still be there when the next
 * round tees off, whichever way the results were closed.
 */
section("Viewing an old round uses its tee, and the next round does not");
if (mine()) {
  const { ctx, p, errors } = await page();
  await p.evaluate(() => {
    const all = JSON.parse(localStorage.getItem("golfRounds"));
    const each = (v) => Object.fromEntries(Array.from({ length: 18 }, (_, h) => [h, v]));
    all.oldtee = {
      id: "oldtee", course: "Old Tee GC", finished: true, started: false,
      date: "2099-01-01T12:00:00Z", finishedDate: "2099-01-01T16:00:00Z",
      players: [{ name: "Ann", hdcp: 0 }, { name: "Bo", hdcp: 20 }],
      pars: Array(18).fill(4), hdcps: Array.from({ length: 18 }, (_, h) => h + 1),
      holeCount: 18, gameType: "match", gameOpts: { matchFormat: "perhole", holeVal: 1 },
      handicapMode: "course", selectedTee: { name: "Blue", rating: 72, slope: 140 },
      scores: { 0: each(4), 1: each(5) }, money: [-7, 7],
    };
    localStorage.setItem("golfRounds", JSON.stringify(all));
  });
  // Settle draws the round last looked at, so it has to agree with the results
  // just closed. Nothing here may call calcMoney(): that would fill the money
  // cache while the tee is still in place and hide a wrong amount.
  for (const way of ["Done", "Back"]) {
    await p.evaluate(() => enterScreen("season"));
    await p.click(`.round-card.history[data-act*="oldtee"]`);
    await p.waitForSelector("#results-modal:not(.hidden)");
    const amounts = (sel) => p.$$eval(`${sel} .settlement-amt`, (els) => els.map((e) => e.textContent.trim()).join());
    const results = await amounts("#results-modal");
    if (way === "Done") await p.click("#results-modal .results-actions .btn.ghost");
    else await p.evaluate(() => history.back());
    await p.waitForSelector("#results-modal", { state: "hidden" });
    await p.click(`.nav-tab[data-screen="settle"]`);
    const settle = await amounts("#settle-content");
    ok(results === "$7" && (settle === "$7" || settle === ""), `${way}: Settle does not show the old round different money`, `results ${results}, Settle ${settle}`);
  }
  for (const way of ["Done", "Back"]) {
    await p.evaluate(() => enterScreen("season"));
    await p.click(`.round-card.history[data-act*="oldtee"]`);
    await p.waitForSelector("#results-modal:not(.hidden)");
    const strokes = await p.$$eval("#results-modal .results-phdcp", (els) => els.map((e) => e.textContent));
    ok(strokes.join() === "(0 strokes),(25 strokes)", `${way}: the old round shows the strokes it was paid on`, strokes.join());
    if (way === "Done") await p.click("#results-modal .results-actions .btn.ghost");
    else await p.evaluate(() => history.back());
    await p.waitForSelector("#results-modal", { state: "hidden" });
    const next = await p.evaluate(() => {
      enterScreen("setup");
      window.showStrokes = () => {};
      selectGameType("skins");
      startRound();
      const out = { started: state.started, tee: state.selectedTee, tees: state.players.map((x) => x.tee || null) };
      state.started = false;
      state.roundId = null;
      return out;
    });
    ok(next.started && !next.tee && next.tees.every((x) => !x), `${way}: the next round is not played off its tee`, JSON.stringify(next));
  }
  // Pick a course and tee after looking: the roster and the round both use it.
  const picked = await p.evaluate(async () => {
    enterScreen("season");
    await viewFinishedRound("oldtee");
    closeFinishRound();
    enterScreen("setup");
    window._courseResults = [{ name: "New GC", city: "X", state: "Y", pars: Array(18).fill(4), hdcps: Array.from({ length: 18 }, (_, h) => h + 1),
      tees: [{ name: "White", rating: 72, slope: 113 }, { name: "Black", rating: 72, slope: 150 }] }];
    selectCourse(0);
    document.querySelector('.tee-option[data-tee="1"]').click();
    const roster = [...document.querySelectorAll("#players-list .roster-ch b")].map((e) => +e.textContent);
    selectGameType("skins");
    startRound();
    const out = { roster, tees: state.players.map((x) => x.tee && x.tee.name), strokes: getPlayingHandicaps() };
    state.started = false;
    state.roundId = null;
    clearCourse();
    return out;
  });
  ok(picked.tees.every((x) => x === "Black") && picked.strokes[1] === 27 && picked.roster.join() === picked.strokes.join(),
    "a tee picked after looking is the one shown and played", JSON.stringify(picked));
  ok(errors.length === 0, "viewing an old round: no page errors", errors[0] || "");

  // A damaged round (a player's scores missing) throws before its results open,
  // so nothing is ever closed. Its tee must not reach the next round either.
  const damaged = await p.evaluate(async () => {
    const all = JSON.parse(localStorage.getItem("golfRounds"));
    all.damaged = JSON.parse(JSON.stringify(all.oldtee));
    all.damaged.id = "damaged";
    delete all.damaged.scores[1];
    localStorage.setItem("golfRounds", JSON.stringify(all));
    enterScreen("season");
    await viewFinishedRound("damaged").catch(() => {});
    enterScreen("setup");
    selectGameType("skins");
    startRound();
    // With no tee everyone plays off their own index; Ann is the low man on 0.
    return { tees: state.players.map((x) => x.tee || null), strokes: getPlayingHandicaps(), want: state.players.map((x) => roundHcp(x.hdcp)) };
  });
  ok(damaged.tees.every((x) => !x) && damaged.strokes[1] === 20 && damaged.strokes.join() === damaged.want.join(),
    "a damaged old round does not leave its tee for the next round", JSON.stringify(damaged));
  await ctx.close();
}

/**
 * A phone sharing a live round can be looking at an old one when it hears back
 * from the server or a pending save lands. The old round must not be mistaken
 * for the live one: the next live update would then settle the live round off
 * the old round's tee (B-033). Firestore is a stand-in; nothing here is online.
 */
section("Viewing an old round while this phone's live round syncs");
if (mine()) {
  for (const how of ["Go Live answered late", "a save landed late"]) {
    const { ctx, p, errors } = await page();
    const got = await p.evaluate(async (how) => {
      const each = (n, v) => Object.fromEntries(Array.from({ length: n }, (_, h) => [h, v]));
      const all = JSON.parse(localStorage.getItem("golfRounds"));
      all.oldtee = {
        id: "oldtee", course: "Old Tee GC", finished: true, started: false,
        date: "2099-01-01T12:00:00Z", finishedDate: "2099-01-01T16:00:00Z",
        players: [{ name: "Ann", hdcp: 0 }, { name: "Bo", hdcp: 20 }],
        pars: Array(18).fill(4), hdcps: Array.from({ length: 18 }, (_, h) => h + 1),
        holeCount: 18, gameType: "match", gameOpts: { matchFormat: "perhole", holeVal: 1 },
        handicapMode: "course", selectedTee: { name: "Blue", rating: 72, slope: 140 },
        scores: { 0: each(18, 4), 1: each(18, 5) }, money: [-7, 7],
      };
      localStorage.setItem("golfRounds", JSON.stringify(all));
      let update, answer;
      const doc = {
        set: () => (how === "Go Live answered late" ? new Promise((r) => (answer = r)) : Promise.resolve()),
        update: () => Promise.resolve(),
        onSnapshot: (f) => ((update = f), () => {}),
      };
      window.firebase = { firestore: { FieldValue: { delete() {}, serverTimestamp() {} }, FieldPath: class {} } };
      db = { collection: () => ({ doc: () => doc }) };
      currentUser = { uid: "me", displayName: "Me" };
      window.appConfirm = async () => true;
      Object.assign(state, {
        roundId: "mine", course: "Live GC", gameType: "match", handicapMode: "full", selectedTee: null, started: true,
        gameOpts: { matchFormat: "perhole", holeVal: 1, strokeRule: 4 },
        players: [{ name: "Ann", hdcp: 0 }, { name: "Bo", hdcp: 20 }],
        pars: Array(18).fill(4), hdcps: Array.from({ length: 18 }, (_, h) => h + 1), holeCount: 18,
        scores: { 0: each(9, 4), 1: each(9, 5) },
      });
      const live = JSON.parse(JSON.stringify(state));
      const shared = shareRoundLive();
      if (!answer) await shared;
      await viewFinishedRound("oldtee");
      answer ? (answer(), await shared) : pushLiveProgress();
      update({ exists: true, data: () => live });
      closeFinishRound();
      return [state.course, getPlayingHandicaps().join(), roundNetsToCents(calcMoney()).join()];
    }, how);
    // 20 strokes over 18 holes: Bo wins holes 1 and 2 net, ties the rest.
    ok(got.join(" ") === "Live GC 0,20 -2,2", `${how}: the live round is not settled off the old round's tee`, got.join(" "));
    ok(errors.length === 0, `${how}: no page errors`, errors[0] || "");
    await ctx.close();
  }
}

/**
 * Three ways a round can arrive malformed and be rendered anyway. The importer
 * accepts any JSON with a `rounds` object, and Firebase sync and the live share
 * code deliver rounds nobody on this device typed, so "the app wrote it" is not
 * a shape guarantee. A finished round whose money is not one finite number per
 * player still reaches seasonAgg and lands in the season table as -$NaN; a
 * round with no date renders the literal string "Invalid Date".
 */
section("Malformed rounds are refused rather than rendered");
if (mine()) {
  const { ctx, p, errors } = await page();
  const res = await p.evaluate(async () => {
    const shapes = {
      noPlayers:   { id: "m1", finished: true },
      nullPlayers: { id: "m2", finished: true, players: null, money: null },
      lenMismatch: { id: "m3", finished: true, players: [{ name: "X" }], money: [1, 2, 3] },
      nonNumeric:  { id: "m4", finished: true, players: [{ name: "Y" }], money: ["a"] },
      nanMoney:    { id: "m5", finished: true, players: [{ name: "Z" }], money: [NaN] },
    };
    const legit = {
      finishedRound: { id: "g", finished: true, players: [{ name: "A" }, { name: "B" }], money: [5, -5] },
      liveRound:     { id: "l", started: true, players: [{ name: "A" }] },
    };
    const verdicts = {};
    for (const [k, v] of Object.entries({ ...shapes, ...legit })) verdicts[k] = importableRound(v);

    // Only the survivors reach storage, exactly as the importer now does it.
    const all = JSON.parse(localStorage.getItem("golfRounds"));
    const clean = {};
    for (const [k, v] of Object.entries(shapes)) if (importableRound(v)) clean[k] = v;
    localStorage.setItem("golfRounds", JSON.stringify({ ...all, ...clean }));
    showScreen("home");
    await new Promise((r) => setTimeout(r, 600));
    const shown = document.querySelector("#home-content")?.innerText || "";
    return { verdicts, admitted: Object.keys(clean).length, nan: /NaN/.test(shown) };
  });
  for (const bad of ["noPlayers", "nullPlayers", "lenMismatch", "nonNumeric", "nanMoney"]) {
    ok(res.verdicts[bad] === false, `import refuses a round with ${bad}`);
  }
  ok(res.verdicts.finishedRound === true, "import keeps a well-formed finished round");
  ok(res.verdicts.liveRound === true, "import keeps a live round that has no money yet");
  ok(res.admitted === 0, "none of the malformed rounds reach storage", `${res.admitted} got in`);
  ok(!res.nan, "the season table renders no NaN");
  ok(errors.length === 0, "malformed rounds: no page errors", errors[0] || "");
  await ctx.close();
}

section("A round with no date does not render \"Invalid Date\"");
if (mine()) {
  const { ctx, p, errors } = await page();
  const res = await p.evaluate(async () => {
    const all = JSON.parse(localStorage.getItem("golfRounds"));
    const src = Object.values(all).find((r) => r.finished);
    const clone = JSON.parse(JSON.stringify(src));
    clone.id = "nodate";
    delete clone.date;
    delete clone.finishedDate;
    all.nodate = clone;
    localStorage.setItem("golfRounds", JSON.stringify(all));
    showScreen("season");
    await new Promise((r) => setTimeout(r, 700));
    const t = document.getElementById("history-list")?.innerText || "";
    return { invalid: /Invalid Date/.test(t), dash: t.includes("\u2014") };
  });
  ok(!res.invalid, 'no row shows the literal "Invalid Date"');
  ok(res.dash, "a dateless round falls back to an em dash");
  ok(errors.length === 0, "dateless round: no page errors", errors[0] || "");
  await ctx.close();
}

/**
 * calcNassauMoney only creates the Back 9 segment when maxHole() > 9, and
 * showHoleResult guards the same way -- so on a nine-hole round that bet is
 * deliberately discarded. The setup screen still offered the input, which meant
 * you could stake money on a segment the engine had already decided to ignore.
 */
section("A nine-hole round offers only the bet that settles");
if (mine()) {
  const { ctx, p, errors } = await page();
  const shape = (holes) =>
    p.evaluate(async (h) => {
      showScreen("setup");
      await new Promise((r) => setTimeout(r, 200));
      setHoleCount(h);
      setNine(0);
      showScreen("games");
      await new Promise((r) => setTimeout(r, 200));
      selectGameType("nassau");
      await new Promise((r) => setTimeout(r, 350));
      return {
        back: !!document.getElementById("opt-back"),
        front: !!document.getElementById("opt-front"),
        overall: !!document.getElementById("opt-overall"),
      };
    }, holes);
  const eighteen = await shape(18);
  const nine = await shape(9);
  ok(eighteen.back && eighteen.overall, "eighteen holes offers back nine and overall");
  ok(!nine.back, "nine holes does not offer a back-nine bet");
  ok(!nine.overall, "nine holes does not offer an overall bet either — Overall is an eighteen-hole bet");
  ok(nine.front, "nine holes offers the one bet that settles: the match");
  ok(errors.length === 0, "nine-hole nassau: no page errors", errors[0] || "");
  await ctx.close();
}

/**
 * The home screen used to be an index: a season total, a static ranking, two
 * buttons. It reported state and told no story -- the number had no trajectory,
 * the round you played on Saturday was invisible, and the rivalries and streaks
 * the app already computes lived on other tabs. These assertions cover the
 * story it tells now, and -- just as important -- that rebuilding it kept the
 * group table's collapse, edit mode and remove buttons working.
 */
section("The home screen tells the season's story");
if (mine()) {
  const { ctx, p, errors } = await page();
  // A season where the rival leads early, then you win the last three and pass them.
  const built = await p.evaluate(async () => {
    const me = getPrimaryPlayerName();
    const names = [me, "Rival R"];
    const rounds = {};
    [[-30, 30], [-30, 30], [-10, 10], [25, -25], [30, -30], [40, -40]].forEach((money, i) => {
      const iso = new Date(2026, 0, i + 1).toISOString();
      rounds["s" + i] = { id: "s" + i, finished: true, course: "Test GC", gameType: "skins",
        date: iso, finishedDate: iso, scores: {},
        players: names.map((n, k) => ({ name: n, color: k })), money };
    });
    localStorage.setItem("golfRounds", JSON.stringify(rounds));
    showScreen("home");
    await new Promise((r) => setTimeout(r, 700));
    const t = document.querySelector("#home-content").innerText;
    return {
      spark: !!document.getElementById("ss-spark"),
      delta: /\+\$40 last round/.test(t),
      heater: /3-round heater/.test(t),
      lastOut: document.querySelector(".lr-name")?.textContent || "",
      lastOutOpens: (document.querySelector(".lr-card")?.getAttribute("data-act") || "").includes("viewFinishedRound"),
      // The direction is an icon now, so read it off the class rather than the glyph.
      moves: [...document.querySelectorAll(".lb-move")].map((e) => (e.classList.contains("up") ? "▲" : e.classList.contains("dn") ? "▼" : "") + e.textContent.trim()),
      rivalAmt: document.querySelector(".rv-amt")?.textContent || "",
    };
  });
  ok(built.spark, "the season total carries a sparkline of the money by round");
  ok(built.delta, "the hero names what the last round did to you");
  ok(built.heater, "a winning streak surfaces as a heater chip");
  ok(built.lastOut.includes("took it"), "the last round played is on the home screen", built.lastOut);
  ok(built.lastOutOpens, "tapping it opens that round's results");
  ok(built.moves.join(",") === "▲1,▼1", "the table shows rank movement since the last round", built.moves.join(","));
  ok(/up on them/.test(built.rivalAmt), "a rival line names where you stand head to head", built.rivalAmt);

  // Rebuilding renderHome must not have cost the group table its controls.
  const kept = await p.evaluate(async () => {
    toggleGroupTable(); await new Promise((r) => setTimeout(r, 200));
    const collapsed = !document.getElementById("lb-body");
    toggleGroupTable(); await new Promise((r) => setTimeout(r, 200));
    const reopened = !!document.getElementById("lb-body");
    toggleGroupEdit(); await new Promise((r) => setTimeout(r, 200));
    const editing = !!document.querySelector(".lb-card.is-editing");
    const removable = !!document.querySelector(".lb-del[data-name]");
    const movesHidden = !document.querySelector(".lb-move");
    toggleGroupEdit(); await new Promise((r) => setTimeout(r, 200));
    return { collapsed, reopened, editing, removable, movesHidden };
  });
  ok(kept.collapsed, "the group table still collapses");
  ok(kept.reopened, "and reopens");
  ok(kept.editing && kept.removable, "edit mode still offers a remove button");
  ok(kept.movesHidden, "rank movement steps aside for the remove buttons in edit mode");
  ok(errors.length === 0, "home screen: no page errors", errors[0] || "");
  await ctx.close();
}

/**
 * The card. You set the stakes on the game screen, and until now you did that
 * with no idea who was hot, who owns you, or how this particular course has
 * treated you -- all of which the app already knew, on the You and Season tabs,
 * nowhere near the moment it matters. The interesting assertions here are the
 * quiet ones: a group with no history gets no card rather than an empty shell,
 * and a player name is data, not markup.
 */
section("The card reads the roster back before the stakes are set");
if (mine()) {
  const { ctx, p, errors } = await page();
  const open = (players, course) =>
    p.evaluate(async (a) => {
      state.players = a.players.map((n, i) => ({ name: n, color: i }));
      state.course = a.course;
      showScreen("games");
      await new Promise((r) => setTimeout(r, 450));
      const el = document.getElementById("the-card");
      return { html: el.innerHTML, text: el.innerText, imgs: el.querySelectorAll("img").length };
    }, { players, course });

  const full = await open(["You", "Big Dave", "Tommy P", "Sanjay"], "City Park G.C.");
  ok(/THE CARD|The card/i.test(full.text), "the card renders for a group with history");
  ok(/vs you/.test(full.text), "it names each player's head-to-head record against you");
  ok(/down to you|up on you|all square/.test(full.text),
    "the head-to-head money says which way it runs, rather than a bare signed number", full.text.slice(0, 120));
  ok(/R here/.test(full.text), "it shows how this course has treated each player");
  ok(/City Park/.test(full.text), "the course is named once the group has played it");
  ok(/up\b/.test(full.text) || /down\b/.test(full.text), "a run of results surfaces as a streak");

  const noCourse = await open(["You", "Big Dave"], "");
  ok(!/R here/.test(noCourse.text), "no course, no course line");

  const unplayed = await open(["You", "Big Dave"], "Never Played GC");
  ok(!/R here/.test(unplayed.text), "a course nobody has played gets no course line");

  const newcomer = await open(["You", "Brand New"], "City Park G.C.");
  ok(/first round with the group/.test(newcomer.text), "someone with no history is called out, not left blank");

  const hostile = await open(['<img src=x onerror="window.__TCX=1">Bad', "You"], "City Park G.C.");
  const ran = await p.evaluate(() => !!window.__TCX);
  ok(hostile.imgs === 0, "a hostile player name builds no elements", `built ${hostile.imgs}`);
  ok(!ran, "and runs no handler");
  ok(/<img/.test(hostile.text), "it is shown literally as text");

  // A group with nothing behind it should get no card at all -- an empty
  // bordered shell above the game picker is worse than nothing.
  const empty = await p.evaluate(async () => {
    const saved = localStorage.getItem("golfRounds");
    localStorage.setItem("golfRounds", "{}");
    state.players = [{ name: "You", color: 0 }, { name: "Someone", color: 1 }];
    state.course = "Anywhere";
    showScreen("games");
    await new Promise((r) => setTimeout(r, 450));
    const html = document.getElementById("the-card").innerHTML;
    localStorage.setItem("golfRounds", saved);
    return html;
  });
  ok(empty === "", "a group with no finished rounds gets no card at all", `got ${empty.length} chars`);
  ok(errors.length === 0, "the card: no page errors", errors[0] || "");
  await ctx.close();
}


// --------------------------------------------------------------------------
section("The scoring screen reports your round, and shows the stroke");
// --------------------------------------------------------------------------
// Driven through the DOM and pre-existing globals only: a test that calls the
// helper it is testing cannot tell you the old behaviour was wrong.
if (mine()) {
  const { ctx, p, errors } = await page();
  await enterRoster(p, 4);
  await p.waitForTimeout(200);
  // Nassau lists every player in the hole-result overlay, which is where the
  // gross/net labelling shows.
  await p.evaluate(() => { selectGameType("nassau"); startRound(); });
  await p.waitForTimeout(300);

  // The strip is "how did I do here", so it has to read the phone owner's
  // card. It was hardcoded to state.scores[0]: give player 3 a birdie and
  // player 1 a double, and the strip used to report the double.
  const dots = await p.evaluate(() => {
    localStorage.setItem("primaryPlayer", state.players[2].name);
    state.players.forEach((_, i) => { state.scores[i][0] = state.pars[0] + (i === 2 ? -1 : 2); });
    state.currentHole = 8; // the current hole is drawn active, so park it away
    renderHoleDots();
    return document.querySelector(".hole-dot").className;
  });
  ok(/dot-under/.test(dots), "the strip reports the phone owner's hole, not player 1's", dots);

  const orphan = await p.evaluate(() => {
    state.players.forEach((_, i) => { state.scores[i][1] = i === 0 ? null : state.pars[1]; });
    renderHoleDots();
    return document.querySelectorAll(".hole-dot")[1].className;
  });
  ok(/dot-par/.test(orphan), "a hole only player 1 skipped is not reported as unplayed", orphan);

  // Gross number, net label: a 4 and a stroke-adjusted 5 both printed
  // "(Birdie)", on the screen that announces the money. Hole 4 is stroke
  // index 1, so anyone getting shots is getting one here.
  const seen = await p.evaluate(async () => {
    const ph = getPlayingHandicaps();
    const strokes = state.players.map((_, i) => getStrokesOnHole(ph[i], 3));
    state.players.forEach((_, i) => { state.scores[i][3] = state.pars[3]; });
    state.currentHole = 3;
    await confirmHoleScores(3);
    await new Promise((r) => setTimeout(r, 300));
    return { strokes, rows: [...document.querySelectorAll(".hr-score")].map((e) => e.textContent.trim()) };
  });
  const stroking = seen.strokes.filter((n) => n > 0).length;
  ok(seen.rows.length === 4, "the overlay lists the whole group", seen.rows.join(" | "));
  ok(stroking > 0 && stroking < 4, "the roster has both stroking and scratch players", seen.strokes.join(","));

  const arrows = seen.rows.filter((t) => /→/.test(t));
  ok(arrows.length === stroking, "every player getting a shot shows gross and net", seen.rows.join(" | "));
  ok(
    arrows.every((t) => /^(\d+) → (\d+) \(/.test(t) && RegExp.$1 !== RegExp.$2),
    "written as gross, then the net it settles on, then the label",
    arrows.join(" | ")
  );
  ok(
    seen.rows.filter((t) => !/→/.test(t)).length === 4 - stroking,
    "players without a shot keep the single number",
    seen.rows.join(" | ")
  );

  ok(errors.length === 0, "scoring screen: no page errors", errors[0] || "");
  await ctx.close();
}

// --------------------------------------------------------------------------
section("Building a roster from the player database");
// --------------------------------------------------------------------------
// Adding four regulars used to leave a roster of eight -- four names plus the
// four "Player N" placeholders the app seeds -- and nothing stopped two of
// them wearing the same avatar colour, which is the only thing telling players
// apart in the ribbon, the scorecard and the settlement rows.
if (mine()) {
  const { ctx, p, errors } = await page();
  const NAMES10 = ["Ann", "Bo", "Cy", "Di", "Ed", "Fi", "Gus", "Hal", "Ivy", "Jo"];
  // The fixed auth banner and tab bar overlay the roster card, so a real
  // pointer click lands on them. Drive the same elements through the DOM --
  // still no calls into the helpers under test.
  const tap = (sel) =>
    p.evaluate((q) => { const el = document.querySelector(q); if (!el) return false; el.click(); return true; }, sel);
  const type = (sel, v) =>
    p.evaluate(
      ({ q, val }) => {
        const el = document.querySelector(q);
        if (!el) return false;
        el.value = val;
        el.dispatchEvent(new Event("input", { bubbles: true }));
        return true;
      },
      { q: sel, val: v }
    );
  const reset = () =>
    p.evaluate((ns) => {
      localStorage.setItem(
        "golfProfiles",
        JSON.stringify(ns.map((name, i) => ({ name, hdcp: i, colorIdx: 0 })))
      );
      enterScreen("setup");
      state.players = [];
      addPlayer(); addPlayer(); addPlayer(); addPlayer();
      renderPlayers();
    }, NAMES10);

  await reset();

  // Click the chips the way a user does. Every seeded profile carries
  // colorIdx 0, so keeping it would paint the whole roster one colour.
  for (let i = 0; i < 4; i++) {
    await tap(".saved-profile-btn");
    await p.waitForTimeout(60);
  }
  const filled = await p.evaluate(() => ({
    names: state.players.map((x) => x.name),
    colours: state.players.map((x) => colorIdxOf(x)),
  }));
  ok(filled.names.length === 4, "four taps fill the four blank slots, not append to them", filled.names.join(","));
  ok(!filled.names.some((n) => /^Player \d+$/.test(n)), "no placeholder survives", filled.names.join(","));
  ok(new Set(filled.colours).size === 4, "no two players share an avatar colour", filled.colours.join(","));

  const mixed = await p.evaluate(() => {
    addPlayer();
    return state.players.map((x) => colorIdxOf(x));
  });
  ok(new Set(mixed).size === mixed.length, "a hand-added player takes a free colour", mixed.join(","));

  // A long database must not push the roster itself off the screen.
  await reset();
  const capped = await p.evaluate(() => ({
    chips: document.querySelectorAll(".saved-profile-btn").length,
    more: !!document.querySelector(".pdb-more"),
    search: !!document.querySelector(".pdb-search"),
  }));
  ok(capped.chips <= 8, "a long database shows a capped list", `${capped.chips} chips`);
  ok(capped.more, "with a way to see the rest");
  ok(capped.search, "a long database offers a search box");

  if (capped.search) {
    await type(".pdb-search", "iv");
    await p.waitForTimeout(120);
    const hits = await p.evaluate(() =>
      [...document.querySelectorAll(".saved-profile-btn")].map((b) => b.textContent)
    );
    ok(hits.length === 1 && /Ivy/.test(hits[0]), "search narrows the database", hits.join(","));
    await type(".pdb-search", "");
    await p.waitForTimeout(120);
  }

  // One row, one tap -- this used to be two sequential modal prompts.
  await tap(".manage-profiles-btn");
  await p.waitForTimeout(120);
  const hasRow = await p.evaluate(() => !!document.querySelector(".mp-new-name"));
  ok(hasRow, "Manage offers an inline row for a new player");
  if (hasRow) {
    await type(".mp-new-name", "Wendell");
    await type(".mp-new-hdcp", "+2");
    await tap(".mp-new-go");
    await p.waitForTimeout(200);
    const added = await p.evaluate(() => ({
      saved: getSavedProfiles().find((x) => x.name === "Wendell"),
      roster: state.players.map((x) => x.name),
    }));
    ok(!!added.saved, "the inline row saves a new player to the database");
    ok(added.saved && added.saved.hdcp === -2, "a plus handicap is stored as a plus handicap", String(added.saved && added.saved.hdcp));
    ok(added.roster.includes("Wendell"), "and puts them in the round you are setting up", added.roster.join(","));
  }


  // The likeliest roster by a mile is the same names as last Saturday, so it
  // should be one tap rather than four searches.
  await reset();
  const offer = await p.evaluate(() => {
    const b = document.querySelector(".pdb-group");
    return b ? b.textContent.replace(/\s+/g, " ").trim() : null;
  });
  ok(!!offer, "a previous round is offered as a one-tap group", String(offer));
  if (offer) {
    await tap(".pdb-group");
    await p.waitForTimeout(200);
    const grouped = await p.evaluate(() => ({
      names: state.players.map((x) => x.name),
      colours: state.players.map((x) => colorIdxOf(x)),
    }));
    ok(grouped.names.length >= 2, "tapping it builds the roster", grouped.names.join(","));
    ok(
      !grouped.names.some((n) => /^Player \d+$/.test(n)) || grouped.names.length === 4,
      "and fills the blank slots rather than appending past them",
      grouped.names.join(",")
    );
    ok(
      new Set(grouped.colours).size === grouped.colours.length,
      "the group arrives in distinct colours",
      grouped.colours.join(",")
    );
    ok(
      offer.split(",").length >= 2 && grouped.names.some((n) => offer.includes(n)),
      "the names it promised are the names it added",
      `${offer} -> ${grouped.names.join(",")}`
    );
  }

  ok(errors.length === 0, "player database: no page errors", errors[0] || "");
  await ctx.close();
}

// --------------------------------------------------------------------------
section("The database cannot reopen the locked roster");
// --------------------------------------------------------------------------
// Scores and bets are keyed by player index, which is why addPlayer and
// removePlayer refuse once a round is under way. The saved-profile chips were
// not guarded, so tapping one mid-round pushed a player onto the roster and
// desynced every index behind it.
if (mine()) {
  const { ctx, p, errors } = await page();
  await p.evaluate(() => {
    localStorage.setItem("golfProfiles", JSON.stringify([{ name: "Latecomer", hdcp: 5 }]));
  });
  await enterRoster(p, 4);
  await p.waitForTimeout(200);
  await p.evaluate(() => { selectGameType("skins"); startRound(); });
  await p.waitForTimeout(300);
  const after = await p.evaluate(() => {
    const before = state.players.length;
    addProfileByIndex(0);
    return { before, after: state.players.length, started: state.started };
  });
  ok(after.started, "the round is under way");
  ok(after.after === after.before, "a profile chip refuses to grow a locked roster", `${after.before} -> ${after.after}`);
  ok(errors.length === 0, "locked roster: no page errors", errors[0] || "");
  await ctx.close();
}

// --------------------------------------------------------------------------
section("Saying who you are");
// --------------------------------------------------------------------------
// Every "your" surface -- the season card, your take, your nemesis, the
// handicap index, the hole strip -- reads one name, and nothing ever wrote
// it: it was guessed from round history with no way to correct it. Driven
// through the DOM and pre-existing globals only.
if (mine()) {
  const { ctx, p, errors } = await page();
  const clear = () => p.evaluate(() => { try { localStorage.removeItem("primaryPlayer"); } catch (e) {} });

  // A roster of blank slots is not a question anyone can answer.
  await clear();
  await p.evaluate(() => {
    enterScreen("setup");
    state.players = [];
    addPlayer(); addPlayer();
    renderPlayers();
  });
  await p.waitForTimeout(150);
  ok(
    !(await p.evaluate(() => !!document.querySelector(".whoami"))),
    "placeholder slots raise no question"
  );

  await enterRoster(p, 4);
  await p.evaluate(() => enterScreen("setup"));
  await p.waitForTimeout(200);
  const asked = await p.evaluate(() => ({
    shown: !!document.querySelector(".whoami"),
    names: [...document.querySelectorAll(".whoami-pick")].map((b) => b.dataset.name),
  }));
  ok(asked.shown, "a real roster is asked which one is you");
  ok(asked.names.length === 4, "every player in the round is offered", asked.names.join(","));

  // Guarded so the rest of the section still runs (and still reports) when the
  // prompt is missing entirely, rather than taking the suite down with it.
  const picked = await p.evaluate(() => {
    const btns = [...document.querySelectorAll(".whoami-pick")];
    if (!btns.length) return null;
    const want = btns[2].dataset.name;
    btns[2].click();
    return {
      want,
      stored: localStorage.getItem("primaryPlayer"),
      resolved: getPrimaryPlayerName(),
      stillAsking: !!document.querySelector(".whoami"),
    };
  });
  ok(!!picked, "there is something to pick");
  if (picked) {
    ok(picked.stored === picked.want, "picking writes it down", `${picked.stored} vs ${picked.want}`);
    ok(picked.resolved === picked.want, "and it is what the app reads back", picked.resolved);
    ok(!picked.stillAsking, "and the question retires once answered");
  }

  // The point of all this: it has to move the numbers.
  const downstream = await p.evaluate(async () => {
    const read = async (who) => {
      localStorage.setItem("primaryPlayer", who);
      showScreen("home");
      await new Promise((r) => setTimeout(r, 250));
      const el = document.querySelector(".ss-v");
      return el ? el.textContent.trim() : null;
    };
    const names = state.players.map((x) => x.name);
    return { a: await read(names[0]), b: await read(names[1]), names };
  });
  ok(
    downstream.a && downstream.b && downstream.a !== downstream.b,
    "the season card follows whoever you say you are",
    `${downstream.names[0]}=${downstream.a} ${downstream.names[1]}=${downstream.b}`
  );

  // Settings is where you go to change it later.
  const settings = await p.evaluate(() => {
    showSettings();
    const sel = document.getElementById("settings-me");
    return {
      exists: !!sel,
      value: sel && sel.value,
      options: sel ? [...sel.options].map((o) => o.value) : [],
    };
  });
  ok(settings.exists, "Settings offers a way to change it");
  if (settings.exists) {
    ok(
      settings.value === downstream.names[1],
      "it opens on whoever you currently are",
      `${settings.value} vs ${downstream.names[1]}`
    );
    ok(
      !settings.options.some((n) => /^Player \d+$/.test(n)),
      "blank roster slots are not offered as people you could be",
      settings.options.join(",")
    );
  }

  // The You screen used to render "Set your player" as text with no handler --
  // an instruction that could not be followed.
  const youSet = await p.evaluate(() => {
    closeModal("settings-modal");
    showScreen("you");
    const b = document.querySelector(".you-whoami");
    return { tag: b && b.tagName, text: b && b.textContent };
  });
  ok(youSet.tag === "BUTTON", "the You screen identity line is a button", String(youSet.tag));
  ok(/change/i.test(youSet.text || ""), "which offers to change it", String(youSet.text));

  await clear();
  const youUnset = await p.evaluate(() => {
    showScreen("you");
    const b = document.querySelector(".you-whoami");
    return b && b.textContent;
  });
  ok(/set who you are/i.test(youUnset || ""), "and says so plainly when nobody has said", String(youUnset));

  ok(errors.length === 0, "who you are: no page errors", errors[0] || "");
  await ctx.close();
}

section("A typed handicap says so on the row");
// --------------------------------------------------------------------------
// Reported as "when you enter handicaps it seems like the system doesn't take
// it". The value WAS taken -- it reached state and the money -- but the only
// confirmation a player gets is the "Hdcp N" chip on the roster row, and that
// chip lives outside the edit panel the field is in. adjHdcp() repaints it on
// every -/+ tap; the typed path only wrote to state, and nothing repaints the
// roster until a player is added or removed. So the row sat there reading
// "Hdcp 0" while the round quietly used 12, which is indistinguishable from
// being ignored -- and in a money app that is the part that matters.
if (mine()) {
  const { ctx, p, errors } = await page();
  await p.evaluate(() => enterScreen("setup"));
  await p.waitForTimeout(300);

  // Open a player's editor and type, exactly as a person does: the commit is
  // on `change`, so it needs a real blur rather than a direct state poke.
  const enter = async (idx, text) => {
    const open = await p.evaluate((i) => !!document.querySelectorAll(".player-card")[i]?.classList.contains("editing"), idx);
    if (!open) { await p.locator(".roster-edit").nth(idx).click(); await p.waitForTimeout(120); }
    const f = p.locator(".hdcp").nth(idx);
    await f.click();
    await f.fill(text);
    await p.keyboard.press("Tab");
    await p.waitForTimeout(150);
  };
  const row = (idx) => p.evaluate((i) => ({
    state: state.players[i].hdcp,
    chip: document.querySelectorAll(".roster-hdcp b")[i]?.textContent,
    field: document.querySelectorAll(".hdcp")[i]?.value,
  }), idx);

  await enter(0, "12");
  const plain = await row(0);
  ok(plain.state === 12, "a typed handicap reaches state", JSON.stringify(plain));
  ok(plain.chip === "12", "and the row says so rather than still reading 0", JSON.stringify(plain));

  // A plus handicap is negative inside and must not display as "-2".
  await enter(1, "+2");
  const plus = await row(1);
  ok(plus.state === -2, "a plus handicap is stored negative", JSON.stringify(plus));
  ok(plus.chip === "+2", "and shown as a plus, not a minus", JSON.stringify(plus));

  // Whatever the field could not parse, the field should stop claiming.
  await enter(2, "abc");
  const junk = await row(2);
  ok(junk.state === 0 && junk.field === "0", "unparseable input is echoed back as what it became", JSON.stringify(junk));

  // The stepper and the typed path must not disagree about the same player.
  await enter(3, "10");
  await p.locator('.player-card[data-pidx="3"] .hdcp-input-wrap button').first().click();
  await p.waitForTimeout(150);
  const stepped = await row(3);
  ok(
    stepped.state === 9 && stepped.chip === "9" && stepped.field === "9",
    "stepping after typing keeps state, chip and field in agreement",
    JSON.stringify(stepped)
  );

  // And the round actually plays off those numbers.
  const strokes = await p.evaluate(() => getPlayingHandicaps());
  ok(
    JSON.stringify(strokes) === JSON.stringify([14, 0, 2, 11]),
    "playing handicaps come off the typed values, relative to the low man",
    JSON.stringify(strokes)
  );

  ok(errors.length === 0, "typed handicaps: no page errors", errors[0] || "");
  await ctx.close();
}

section("Payment handles fold away");
// --------------------------------------------------------------------------
// Venmo, Cash App and PayPal are set once and then usually never again, but
// they sat permanently between the handicap and the bottom of the edit card --
// and the handicap is the only reason anyone opens that card on the first tee.
// Folded, the card drops from ~350px to ~200px, which is the difference
// between seeing one player and seeing three. The summary line is the part
// that has to stay honest: folding may hide the fields, never the fact that a
// handle is set.
if (mine()) {
  const { ctx, p, errors } = await page();
  await p.evaluate(() => enterScreen("setup"));
  await p.waitForTimeout(300);
  await p.locator(".roster-edit").first().click();
  await p.waitForTimeout(200);

  const card = () => p.evaluate(() => {
    const c = document.querySelector('.player-card[data-pidx="0"]');
    return {
      h: Math.round(c.getBoundingClientRect().height),
      fields: c.querySelector(".pay-fields")?.offsetParent !== null,
      summary: c.querySelector(".pay-summary")?.textContent,
      expanded: c.querySelector(".pay-toggle")?.getAttribute("aria-expanded"),
    };
  });

  const shut = await card();
  ok(shut.fields === false, "the handles start folded away", JSON.stringify(shut));
  ok(shut.expanded === "false", "and the toggle says so to a screen reader", JSON.stringify(shut));

  await p.locator(".pay-toggle").first().click();
  await p.waitForTimeout(200);
  const open = await card();
  ok(open.fields === true, "one tap opens them", JSON.stringify(open));
  ok(open.h > shut.h, "which is what costs the height", `${shut.h} -> ${open.h}`);

  // Typing has to move the summary, or folding would hide a handle that exists
  // -- the same stale-chip failure the roster handicap had.
  await p.locator(".pvenmo").first().fill("@dana");
  await p.locator(".pcashapp").first().fill("$dana");
  await p.waitForTimeout(150);
  await p.locator(".pay-toggle").first().click();
  await p.waitForTimeout(200);
  const refolded = await card();
  ok(
    refolded.summary === "Venmo \u00b7 Cash App",
    "folded, the summary names the handles that are set",
    JSON.stringify(refolded)
  );
  ok(refolded.fields === false, "and the fields are away again", JSON.stringify(refolded));

  const kept = await p.evaluate(() => ({ v: state.players[0].venmo, c: state.players[0].cashapp }));
  ok(kept.v === "@dana" && kept.c === "$dana", "folding keeps what was typed", JSON.stringify(kept));

  // renderPlayers() rebuilds the roster from scratch; the fold must survive it.
  await p.evaluate(() => renderPlayers());
  await p.waitForTimeout(200);
  const after = await card();
  ok(
    after.fields === false && after.summary === "Venmo \u00b7 Cash App",
    "and a re-render does not reopen them or lose the summary",
    JSON.stringify(after)
  );

  ok(errors.length === 0, "payment handles: no page errors", errors[0] || "");
  await ctx.close();
}

section("Your profile remembers your handicap");
// --------------------------------------------------------------------------
// A handicap could only ever be typed into a roster row, and the row dies with
// the round: startRound() was the only thing that ever wrote one down, so a
// Saturday that never got past the first tee forgot the number. The You screen
// showed the computed index instead -- read-only, and null until three rounds
// are finished -- so somebody who knows they are a 14 had nowhere to say so
// and re-typed it every week. These check the profile that now holds it: that
// it is stored, that a reload still knows it, and that it is what the next
// round's roster starts from.
if (mine()) {
  const { ctx, p, errors } = await page();
  // file:// localStorage carries over between contexts, so start from nothing.
  await p.evaluate(() => {
    ["primaryPlayer", "golfProfiles", "golfRounds"].forEach((k) => {
      try { localStorage.removeItem(k); } catch (e) {}
    });
    enterScreen("setup");
    state.players = [];
    addPlayer(); addPlayer(); addPlayer(); addPlayer();
    renderPlayers();
  });

  // Nobody has said who they are and the roster is four blank slots, so there
  // is no name to file a handicap under -- and the field says nothing rather
  // than offering to save one against "Player 1".
  const anon = await p.evaluate(() => {
    showScreen("you");
    return { field: !!document.getElementById("my-hdcp"), name: myProfileName(), hcp: myHandicap() };
  });
  ok(anon.name === "", "a blank roster slot is not somebody a handicap can belong to", anon.name);
  ok(anon.field === false, "so the You screen offers no handicap field yet");
  ok(anon.hcp === null, "and reports no handicap rather than 0", String(anon.hcp));

  // Say who you are, then say what you play off.
  const set = await p.evaluate(() => {
    setPrimaryPlayer("You");
    showScreen("you");
    const f = document.getElementById("my-hdcp");
    f.value = "12.4";
    f.dispatchEvent(new Event("change"));
    return {
      read: myHandicap(),
      stored: JSON.parse(localStorage.getItem("golfProfiles") || "[]").find((x) => x.name === "You"),
      field: document.getElementById("my-hdcp").value,
    };
  });
  ok(set.read === 12.4, "a handicap typed on the You screen is read back", String(set.read));
  ok(!!set.stored && set.stored.hdcp === 12.4, "it is stored on your profile", JSON.stringify(set.stored));
  ok(!!set.stored && set.stored.hdcpSet === true,
    "flagged as set by a person, not defaulted", JSON.stringify(set.stored));
  ok(set.field === "12.4", "and the field echoes what it parsed to", set.field);

  // Scratch and "never said" have to stay tellable apart, so clearing the
  // field is not a claim to play off 0 -- that would stroke the whole group.
  const cleared = await p.evaluate(() => {
    const f = document.getElementById("my-hdcp");
    f.value = "";
    f.dispatchEvent(new Event("change"));
    return { read: myHandicap(), field: f.value };
  });
  ok(cleared.read === 12.4, "emptying the field is not filed as scratch", String(cleared.read));
  ok(cleared.field === "12.4", "and the field is put back to what is stored", cleared.field);

  // A plus handicap is negative inside and must never be shown as "-2".
  const plus = await p.evaluate(() => {
    const f = document.getElementById("my-hdcp");
    f.value = "+2";
    f.dispatchEvent(new Event("change"));
    return { read: myHandicap(), field: f.value };
  });
  ok(plus.read === -2, "a plus handicap is stored negative", String(plus.read));
  ok(plus.field === "+2", "and shown as a plus", plus.field);

  // The stepper and the field are the same edit, on both screens that show it.
  const stepped = await p.evaluate(() => {
    setMyHandicap(9);
    stepMyHandicap(1);
    showSettings();
    return {
      read: myHandicap(),
      fields: [...document.querySelectorAll(".my-hdcp")].map((f) => f.value),
    };
  });
  ok(stepped.read === 10, "the stepper moves the stored figure", String(stepped.read));
  ok(
    stepped.fields.length === 2 && stepped.fields.every((v) => v === "10"),
    "and Settings shows the same number as the You screen",
    JSON.stringify(stepped.fields)
  );

  ok(errors.length === 0, "your handicap: no page errors", errors[0] || "");
  await ctx.close();
}

// The whole point: the next round starts from it, on a fresh launch.
if (mine()) {
  const { ctx, p, errors } = await page();
  /* The preview build re-seeds its demo season on a cold load with no rounds,
     and that seed rewrites golfProfiles wholesale. It runs on a timer after
     DOMContentLoaded, so waiting a fixed 1200ms for it is a race that a slow
     runner loses: the seed lands between this fixture and the reload, and the
     roster then comes up off demo profiles instead of these. Run the seed
     here, synchronously, before the fixture -- then the reload finds rounds
     already in place and leaves the fixture alone. */
  const applyFixture = () => {
    const rounds = () => Object.keys(JSON.parse(localStorage.getItem("golfRounds") || "{}")).length;
    if (typeof seedDemoData === "function" && !rounds()) seedDemoData();
    localStorage.setItem("primaryPlayer", "You");
    localStorage.setItem(
      "golfProfiles",
      JSON.stringify([{ name: "You", hdcp: 12.4, hdcpSet: true, colorIdx: 0, color: "" },
                      { name: "Big Dave", hdcp: 4, hdcpSet: true, colorIdx: 1, color: "" }])
    );
  };
  await p.evaluate(applyFixture);
  await reloadSettled(p, applyFixture, () =>
    Object.keys(JSON.parse(localStorage.getItem("golfRounds") || "{}")).length > 0 &&
    (localStorage.getItem("golfProfiles") || "").includes('"hdcp":12.4'));

  /* Asserted before anything reads it: every check below is about what the
     roster does with these two rows, and if they are not what came back the
     failures downstream say nothing about why. */
  const fixture = await p.evaluate(() =>
    JSON.parse(localStorage.getItem("golfProfiles") || "[]")
      .map((x) => `${x.name}:${x.hdcp}${x.hdcpSet ? "*" : ""}`).join(", ")
  );
  ok(fixture === "You:12.4*, Big Dave:4*", "the saved profiles survive a cold launch", fixture);

  const seated = await p.evaluate(() => {
    enterScreen("setup");
    return {
      names: state.players.map((x) => x.name),
      hdcps: state.players.map((x) => x.hdcp),
      touched: !!state.players[0]._hdcpTouched,
      chip: document.querySelectorAll(".roster-hdcp b")[0]?.textContent,
      count: state.players.length,
    };
  });
  ok(seated.names[0] === "You", "a new round already has you in it", JSON.stringify(seated.names));
  ok(seated.hdcps[0] === 12.4, "playing off the handicap it remembered", JSON.stringify(seated.hdcps));
  ok(seated.chip === "12.4", "and the row says so", String(seated.chip));
  ok(seated.count === 4, "without changing how many slots the round opens with", String(seated.count));
  ok(
    seated.touched === true,
    "marked as a figure a person chose, so the history-derived one cannot overwrite it"
  );

  // Typing a name the database knows is the same as tapping it in the list.
  const typed = await p.evaluate(() => {
    const f = document.querySelectorAll(".pname")[1];
    f.value = "Big Dave";
    f.dispatchEvent(new Event("input"));
    f.dispatchEvent(new Event("change"));
    return {
      hdcp: state.players[1].hdcp,
      chip: document.querySelectorAll(".roster-hdcp b")[1]?.textContent,
    };
  });
  ok(typed.hdcp === 4, "a typed name brings its saved handicap along", String(typed.hdcp));
  ok(typed.chip === "4", "and the row says so rather than still reading 0", String(typed.chip));

  // The reverse direction: a handicap typed on the first tee is the same fact,
  // so yours is filed right then rather than waiting for a round to start.
  const wrote = await p.evaluate(() => {
    const f = document.querySelectorAll(".hdcp")[0];
    f.value = "11";
    f.dispatchEvent(new Event("change"));
    return {
      profile: JSON.parse(localStorage.getItem("golfProfiles") || "[]").find((x) => x.name === "You"),
      read: myHandicap(),
    };
  });
  ok(wrote.read === 11, "editing your roster row updates your profile", String(wrote.read));
  ok(
    !!wrote.profile && wrote.profile.hdcp === 11 && wrote.profile.hdcpSet === true,
    "without waiting for the round to be started",
    JSON.stringify(wrote.profile)
  );

  // Somebody else's row is their business, not yours.
  const theirs = await p.evaluate(() => {
    const f = document.querySelectorAll(".hdcp")[1];
    f.value = "7";
    f.dispatchEvent(new Event("change"));
    return { mine: myHandicap(), dave: state.players[1].hdcp };
  });
  ok(theirs.mine === 11 && theirs.dave === 7,
    "editing another player's row leaves your own handicap alone", JSON.stringify(theirs));

  /* The You screen answers "what do I play off" once, with the figure you
     typed. It used to answer twice -- the computed index rode along in the
     identity line, in a note under the stepper, in a "use 9.6 instead" button
     and in a trend sparkline -- and the demo seed has enough finished rounds
     to produce one, so this asserts on a screen that would show it. */
  const shown = await p.evaluate(() => {
    showScreen("you");
    const el = document.getElementById("you-content");
    return {
      hint: document.querySelector(".you-id .hint")?.textContent || "",
      text: el.textContent,
      spark: !!document.getElementById("hcp-spark"),
      /* An unclosed identity card swallows everything under it, which reads as
         cards stacked on top of each other and no stats at all. */
      tiles: el.querySelectorAll(".stat-tile").length,
      swallowed: !!el.querySelector(".you-card .stat-tile, .you-card .you-hcp"),
    };
  });
  ok(/Plays off\s*11/.test(shown.hint), "the You card leads with what you play off", shown.hint);
  ok(
    !/rounds say|work out to|Matches the|instead/.test(shown.text),
    "and the figure your rounds work out to is not offered beside it",
    shown.text.slice(0, 200)
  );
  ok(!shown.spark, "nor charted as a trend");
  ok(shown.tiles > 0 && !shown.swallowed,
    "the cards below it still stand on their own",
    `${shown.tiles} tiles, swallowed=${shown.swallowed}`);

  ok(errors.length === 0, "remembered handicap: no page errors", errors[0] || "");
  await ctx.close();
}

/**
 * The first page of a round is the roster, and the phone's owner is in almost
 * every round played on it -- so it opens with you already on it. seatMe() ran
 * once at boot, which was not enough: opening a finished round, Quick Start and
 * last-group all replace the roster wholesale, so the next round you set up was
 * whatever those left behind and you had to type yourself back in.
 */
section("The roster page opens with you in it");
if (mine()) {
  const { ctx, p, errors } = await page();
  // Seed first, fixture second: see the note on the same pattern above.
  const applyFixture = () => {
    const rounds = () => Object.keys(JSON.parse(localStorage.getItem("golfRounds") || "{}")).length;
    if (typeof seedDemoData === "function" && !rounds()) seedDemoData();
    localStorage.setItem("primaryPlayer", "You");
    localStorage.setItem(
      "golfProfiles",
      JSON.stringify([{ name: "You", hdcp: 12.4, hdcpSet: true, colorIdx: 0, color: "" }])
    );
  };
  await p.evaluate(applyFixture);
  await reloadSettled(p, applyFixture, () =>
    Object.keys(JSON.parse(localStorage.getItem("golfRounds") || "{}")).length > 0 &&
    (localStorage.getItem("golfProfiles") || "").includes('"hdcp":12.4'));
  const seatFixture = await p.evaluate(() =>
    JSON.parse(localStorage.getItem("golfProfiles") || "[]")
      .map((x) => `${x.name}:${x.hdcp}${x.hdcpSet ? "*" : ""}`).join(", ")
  );
  ok(seatFixture === "You:12.4*", "your profile survives a cold launch", seatFixture);

  // A roster that arrived from somewhere else, with no blank slot left to fill
  // and no row for you in it.
  const seated = await p.evaluate(() => {
    state.players = [
      { name: "Big Dave", hdcp: 4, colorIdx: 1, color: "" },
      { name: "Tommy P", hdcp: 9, colorIdx: 2, color: "" },
      { name: "Sanjay", hdcp: 14, colorIdx: 3, color: "" },
    ];
    enterScreen("setup");
    return {
      names: state.players.map((x) => x.name),
      hdcp: state.players.find((x) => x.name === "You")?.hdcp,
      rows: [...document.querySelectorAll("#players-list .pname")].map((i) => i.value),
    };
  });
  ok(seated.names.includes("You"),
    "a roster carried over from another round still gets you added",
    JSON.stringify(seated.names));
  ok(seated.hdcp === 12.4,
    "off the handicap your profile remembers, not the 0 a blank slot starts at",
    String(seated.hdcp));
  ok(seated.rows.includes("You"), "and the row is on screen", JSON.stringify(seated.rows));
  ok(
    ["Big Dave", "Tommy P", "Sanjay"].every((n) => seated.names.includes(n)),
    "without dropping anybody who was already there",
    JSON.stringify(seated.names)
  );

  // Re-entering must not stack up copies of you, and must not touch a name
  // that is half typed -- which is why enter() seats rather than re-renders.
  const again = await p.evaluate(() => {
    const f = document.querySelectorAll("#players-list .pname")[0];
    f.value = "Big Da";
    f.dispatchEvent(new Event("input"));
    enterScreen("home");
    enterScreen("setup");
    return {
      mine: state.players.filter((x) => x.name === "You").length,
      first: state.players[0].name,
    };
  });
  ok(again.mine === 1, "only once, however many times the page is opened", String(again.mine));
  ok(again.first === "Big Da", "and a half-typed name is left alone", again.first);

  /* Scoring for a group you are not playing in is a real thing people do on
     this app, so taking your own row out has to stick. */
  const removed = await p.evaluate(() => {
    removePlayer(state.players.findIndex((x) => x.name === "You"));
    enterScreen("home");
    enterScreen("setup");
    return state.players.map((x) => x.name);
  });
  ok(!removed.includes("You"),
    "taking your own row out is not undone by reopening the page",
    JSON.stringify(removed));

  // ...but only for the round being set up. This is what closeFinishRound()
  // does to the state once a round is settled.
  const next = await p.evaluate(() => {
    state.players = [
      { name: "Big Dave", hdcp: 4, colorIdx: 1, color: "" },
      { name: "Tommy P", hdcp: 9, colorIdx: 2, color: "" },
    ];
    document.getElementById("course-name").value = "Seating Test GC";
    startRound();
    state.started = false;
    state.roundId = null;
    enterScreen("setup");
    return state.players.map((x) => x.name);
  });
  ok(next.includes("You"), "the next round you set up has you back", JSON.stringify(next));

  // Nobody is seated off a guess: that would put somebody else's name and
  // handicap on your card.
  const guess = await p.evaluate(() => {
    localStorage.removeItem("primaryPlayer");
    state.players = [{ name: "Big Dave", hdcp: 4, colorIdx: 1, color: "" }];
    enterScreen("home");
    enterScreen("setup");
    return state.players.map((x) => x.name);
  });
  ok(guess.length === 1 && guess[0] === "Big Dave",
    "and an app that has only guessed who you are seats nobody",
    JSON.stringify(guess));

  ok(errors.length === 0, "roster seating: no page errors", errors[0] || "");
  await ctx.close();
}

/**
 * The top of the Settings popup was cut off on an iPhone. The app draws under
 * the status bar, so a popup padded 16px from the edge started under the clock
 * and the Dynamic Island; and with Safari's toolbars showing, a popup capped at
 * 85vh (vh being the toolbar-hidden height there) was taller than the visible
 * area, and centring clipped its title and close button off the top with no
 * way to scroll back. Emulate both: a 59px safe area, and an overlay that ends
 * 190px short of 100vh the way the visible area does with toolbars showing.
 */
section("A popup's top clears the notch and the toolbars");
if (mine()) {
  const { ctx, p, errors } = await page({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true });
  const cdp = await ctx.newCDPSession(p);
  await cdp.send("Emulation.setSafeAreaInsetsOverride", { insets: { top: 59, bottom: 34 } });
  await p.evaluate(() => document.querySelectorAll(".modal:not(.hidden)").forEach((m) => m.classList.add("hidden")));
  for (const [toolbars, how] of [[0, "installed"], [190, "in Safari with its toolbars showing"]]) {
    if (toolbars) await p.addStyleTag({ content: `.modal{bottom:${toolbars}px !important}` });
    for (const [sel, btn] of [[".settings-toggle", "the gear"], [".dark-toggle", "the skin button"]]) {
      await p.tap(sel);
      await p.waitForTimeout(400);
      const m = await p.evaluate((toolbars) => {
        const mc = document.querySelector("#settings-modal .modal-content");
        const b = mc.getBoundingClientRect(), x = mc.querySelector(".modal-close").getBoundingClientRect();
        return { top: b.top, close: x.top, bottom: b.bottom, visible: innerHeight - toolbars,
                 safe: parseFloat(getComputedStyle(document.body).paddingTop) || 0 };
      }, toolbars);
      ok(m.top >= m.safe && m.close >= m.safe && m.bottom <= m.visible,
        `Settings from ${btn}, ${how}, opens whole and below the notch`,
        `top ${Math.round(m.top)}, close ${Math.round(m.close)}, notch ${m.safe}, bottom ${Math.round(m.bottom)} of ${m.visible}`);
      await p.evaluate(() => closeModal("settings-modal"));
      await p.waitForTimeout(300);
    }
  }
  ok(errors.length === 0, "popup placement: no page errors", errors[0] || "");
  await ctx.close();
}

// The sections below start rounds and then tap the screen at once. Starting a
// round opens the strokes sheet on a 350 ms timer, so on a slow runner it could
// land after the test had cleared the dialogs and cover the next tap (it did,
// on main, over the glove button). Those sections switch the timed sheet off
// by stubbing showStrokes before the round starts.
// --------------------------------------------------------------------------
section("Scoring: words first in the picker, glove mode, and the money said aloud");
// --------------------------------------------------------------------------
if (mine()) {
  const { ctx, p, errors } = await page();
  await enterRoster(p, 4);
  await p.waitForTimeout(200);
  await p.evaluate(() => { window.showStrokes = () => {}; selectGameType("skins"); startRound(); });
  await p.waitForTimeout(350);
  await p.evaluate(() => document.querySelectorAll(".modal:not(.hidden)").forEach((m) => m.classList.add("hidden")));
  await p.evaluate(() => quickScore(0, 0));
  await p.waitForTimeout(150);
  const pk = await p.evaluate(() => ({
    words: [...document.querySelectorAll("#quick-picker .qp-rel-btn .qp-rel-w")].map((e) => e.textContent),
    focus: document.activeElement && document.activeElement.dataset.rel,
    par: state.pars[0],
  }));
  ok(pk.words.join() === "Birdie,Par,Bogey,Double,Triple", "the picker leads with birdie to triple", pk.words.join());
  ok(pk.focus === "0", "and opens on Par", String(pk.focus));
  await p.click('#quick-picker .qp-rel-btn[data-rel="1"]');
  await p.waitForTimeout(150);
  const after = await p.evaluate(() => ({ s: state.scores[0][0], next: document.querySelector("#quick-picker .qp-label")?.textContent || "" }));
  ok(after.s === pk.par + 1, "one tap on Bogey records par + 1", `${after.s} vs par ${pk.par}`);
  ok(/Big Dave/.test(after.next), "and moves on to the next player", after.next);
  await p.keyboard.press("Escape");

  const sz = () => p.evaluate(() => document.querySelector(".score-counter .score-val").getBoundingClientRect().width);
  const before = await sz();
  await p.click("#glove-btn");
  await p.waitForTimeout(100);
  const glove = await p.evaluate(() => ({ on: document.documentElement.dataset.glove, pressed: document.getElementById("glove-btn").getAttribute("aria-pressed"), stored: localStorage.getItem("gloveMode") }));
  ok(glove.on === "on" && glove.pressed === "true" && glove.stored === "1", "glove mode switches on from the scoring screen", JSON.stringify(glove));
  ok((await sz()) > before, "and the score controls grow", `${before} -> ${await sz()}`);
  await p.click("#glove-btn");
  ok((await p.evaluate(() => document.documentElement.dataset.glove)) === undefined, "and switches off again");

  await p.evaluate(() => {
    for (let i = 0; i < state.players.length; i++) state.scores[i][0] = i === 2 ? 3 : 5;
    confirmHoleScores(0);
  });
  await p.waitForTimeout(400);
  const said = await p.evaluate(() => document.getElementById("sr-announce").textContent);
  ok(/^Hole 1 confirmed\. .*Tommy P up \$/.test(said), "confirming a hole says who moved money, in words", said);
  ok(!/\$-|-\$/.test(said), "with the direction spelled out rather than a minus sign", said);
  ok(errors.length === 0, "scoring additions: no page errors", errors[0] || "");
  await ctx.close();
}

// --------------------------------------------------------------------------
section("Landscape: the cart mount shows scores beside the money");
// --------------------------------------------------------------------------
if (mine()) {
  const { ctx, p, errors } = await page({ viewport: { width: 844, height: 390 } });
  await enterRoster(p, 4);
  await p.waitForTimeout(200);
  await p.evaluate(() => { window.showStrokes = () => {}; selectGameType("skins"); startRound(); });
  await p.waitForTimeout(350);
  await p.evaluate(() => document.querySelectorAll(".modal:not(.hidden)").forEach((m) => m.classList.add("hidden")));
  const L = await p.evaluate(() => {
    const r = (id) => document.getElementById(id).getBoundingClientRect();
    const nav = document.getElementById("nav-bar").getBoundingClientRect();
    return { inputs: r("score-inputs"), status: r("game-status"), nav, seg: getComputedStyle(document.getElementById("score-seg")).display };
  });
  ok(L.status.left >= L.inputs.right, "the money sits to the right of the scores", `${L.inputs.right} / ${L.status.left}`);
  ok(L.status.width > 0, "and is visible without the segment", String(L.status.width));
  ok(L.nav.height > L.nav.width && L.nav.left === 0, "the tab bar becomes a rail down the left", JSON.stringify(L.nav));
  ok(L.inputs.left >= L.nav.right, "which nothing sits under", `${L.nav.right} / ${L.inputs.left}`);
  ok(L.seg === "none", "the segment control is not needed", L.seg);
  ok(errors.length === 0, "landscape: no page errors", errors[0] || "");
  await ctx.close();
}

// --------------------------------------------------------------------------
section("Dialogs make the page behind them inert");
// --------------------------------------------------------------------------
if (mine()) {
  const { ctx, p, errors } = await page();
  await p.evaluate(() => document.querySelectorAll(".modal:not(.hidden)").forEach((m) => m.classList.add("hidden")));
  await p.waitForTimeout(50);
  ok(!(await p.evaluate(() => document.getElementById("app").inert)), "nothing is inert with no dialog open");
  await p.evaluate(() => showSettings());
  await p.waitForTimeout(250);
  const open = await p.evaluate(() => ({
    app: document.getElementById("app").inert,
    toast: document.getElementById("app-toast").inert,
    dialog: document.getElementById("settings-modal").inert,
  }));
  ok(open.app && !open.dialog, "Settings open: the app behind it is inert, the dialog is not", JSON.stringify(open));
  ok(!open.toast, "and a toast can still be heard", JSON.stringify(open));
  await p.evaluate(() => closeModal("settings-modal"));
  await p.waitForTimeout(350);
  ok(!(await p.evaluate(() => document.getElementById("app").inert)), "closing it gives the page back");
  const roles = await p.evaluate(() => {
    const d = document.createElement("div");
    d.setAttribute("role", "tab");
    d.tabIndex = 0;
    let n = 0;
    d.addEventListener("click", () => n++);
    document.body.appendChild(d);
    d.focus();
    d.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    d.remove();
    return n;
  });
  ok(roles === 1, "Enter activates a custom control whatever its role", String(roles));
  ok(errors.length === 0, "inert: no page errors", errors[0] || "");
  await ctx.close();
}

// --------------------------------------------------------------------------
section("Setup and history: same as last time, a course off the list, your courses, CSV");
// --------------------------------------------------------------------------
if (mine()) {
  const { ctx, p, errors } = await page();
  await p.evaluate(() => document.querySelectorAll(".modal:not(.hidden)").forEach((m) => m.classList.add("hidden")));
  await p.evaluate(() => enterScreen("home"));
  await p.waitForTimeout(200);
  const last = await p.evaluate(() => {
    const r = mostRecentRound(true);
    return r && { course: r.course, game: r.gameType, players: r.players.map((x) => x.name), card: !!document.querySelector(".repeat-card .repeat-go") };
  });
  ok(last && last.card, "Home offers the last round again", JSON.stringify(last));
  await p.evaluate(() => (window.showStrokes = () => {}));
  await p.click(".repeat-card .repeat-go");
  await p.waitForTimeout(500);
  const rep = await p.evaluate(() => ({
    screen: _currentScreen,
    course: state.course,
    game: state.gameType,
    players: state.players.map((x) => x.name),
    blank: Object.values(state.scores).every((r) => !Object.keys(r).length),
    fresh: state.roundId !== mostRecentRound(true).id,
  }));
  ok(rep.screen === "scoring", "one tap lands on the first tee", rep.screen);
  ok(rep.course === last.course && rep.game === last.game && rep.players.join() === last.players.join(),
    "with the same course, game and group", JSON.stringify(rep));
  ok(rep.blank && rep.fresh, "as a new round with a clean card", JSON.stringify(rep));
  await p.evaluate(() => enterScreen("home"));
  await p.waitForTimeout(150);
  ok(!(await p.evaluate(() => !!document.querySelector(".repeat-card"))), "and the offer steps aside while that round is open");

  // Starting a round can open the strokes sheet; with it up, the page behind is
  // inert and cannot be typed into -- which is the point -- so close it first.
  await p.evaluate(() => {
    document.querySelectorAll(".modal:not(.hidden)").forEach((m) => m.classList.add("hidden"));
    state.started = false;
    enterScreen("setup");
  });
  await p.fill("#course-search", "Zzyzx Muni");
  await p.waitForTimeout(500);
  const miss = await p.evaluate(() => document.querySelector("#course-results .course-typed")?.textContent || "");
  ok(/Zzyzx Muni/.test(miss), "a search miss offers to play the course as typed", miss);
  await p.click("#course-results .course-typed");
  const typed = await p.evaluate(() => ({ name: document.getElementById("course-name").value, par: state.pars.reduce((a, b) => a + b, 0) }));
  ok(typed.name === "Zzyzx Muni" && typed.par === 72, "which fills the name and a par 72", JSON.stringify(typed));

  const hist = await p.evaluate(() => { enterScreen("season"); return { cards: document.querySelectorAll("#course-history .ch-card").length, me: getPrimaryPlayerName(), courses: courseHistory(getPrimaryPlayerName()).length }; });
  ok(hist.cards > 0 && hist.cards === Math.min(8, hist.courses), "History lists your courses", JSON.stringify(hist));

  const csv = await p.evaluate(() => {
    const rows = roundsCSV().split("\r\n"),
      fin = getAllRounds().filter((r) => r.finished),
      want = fin.reduce((n, r) => n + r.players.length, 0);
    return { head: rows[0], rows: rows.length - 1, want, cell: csvCell('=HYPERLINK("x")'), comma: csvCell("Pebble, CA"), num: csvCell(-4) };
  });
  ok(csv.head.startsWith("Date,Course,Game,Holes,Player,Handicap,Gross,To par,Money,H1"), "the CSV has a header row", csv.head);
  ok(csv.rows === csv.want, "and one row per player per finished round", `${csv.rows} vs ${csv.want}`);
  ok(csv.cell.startsWith(`"'=`) && csv.comma === '"Pebble, CA"' && csv.num === "-4",
    "a formula is defused, a comma quoted, a negative number left alone", JSON.stringify(csv));
  ok(errors.length === 0, "setup and history: no page errors", errors[0] || "");
  await ctx.close();
}

// --------------------------------------------------------------------------
section("The scorecard prints on its own, on the light skin");
// --------------------------------------------------------------------------
if (mine()) {
  const { ctx, p, errors } = await page();
  await enterRoster(p, 4);
  await p.waitForTimeout(200);
  await p.evaluate(() => { window.showStrokes = () => {}; selectGameType("skins"); startRound(); });
  await p.waitForTimeout(350);
  await p.evaluate(() => {
    document.querySelectorAll(".modal:not(.hidden)").forEach((m) => m.classList.add("hidden"));
    document.documentElement.dataset.theme = "broadcast";
    window.print = () => {
      window.dispatchEvent(new Event("beforeprint"));
      window.__printed = { cls: document.body.classList.contains("print-scorecard"), theme: document.documentElement.dataset.theme,
        open: !document.getElementById("scorecard-modal").classList.contains("hidden") };
      window.dispatchEvent(new Event("afterprint"));
    };
    printScorecard();
  });
  const pr = await p.evaluate(() => ({ ...window.__printed, after: document.documentElement.dataset.theme, cls: document.body.classList.contains("print-scorecard") }));
  ok(pr.open && pr.cls === false, "Print opens the scorecard and cleans up after", JSON.stringify(pr));
  ok(pr.theme === "clubhouse" && pr.after === "broadcast", "printing on the light skin, then back", JSON.stringify(pr));
  await p.emulateMedia({ media: "print" });
  await p.evaluate(() => document.body.classList.add("print-scorecard"));
  const vis = await p.evaluate(() => ({
    nav: getComputedStyle(document.getElementById("nav-bar")).display,
    scoring: getComputedStyle(document.getElementById("scoring-screen")).display,
    card: getComputedStyle(document.querySelector("#scorecard-modal .modal-content")).opacity,
  }));
  ok(vis.nav === "none" && vis.scoring === "none" && vis.card === "1", "and only the card is on the page", JSON.stringify(vis));
  ok(errors.length === 0, "print: no page errors", errors[0] || "");
  await ctx.close();
}

// --------------------------------------------------------------------------
section("The scorecard marks every handicap stroke with a dot");
// --------------------------------------------------------------------------
if (mine()) {
  const { ctx, p, errors } = await page();
  await enterRoster(p, 4, { holes: 18 });
  await p.waitForTimeout(200);
  await p.evaluate(() => { window.showStrokes = () => {}; selectGameType("skins"); startRound(); });
  await p.waitForTimeout(350);
  const sc = await p.evaluate(() => {
    document.querySelectorAll(".modal:not(.hidden)").forEach((m) => m.classList.add("hidden"));
    [4, 22, 12, 0].forEach((h, i) => (state.players[i].hdcp = h));
    invalidateHdcpCache();
    state.scores[1][0] = 5;
    showScorecard();
    const hc = getPlayingHandicaps(),
      rows = [...document.querySelectorAll("#scorecard-table-wrap .scorecard-tbl")[0].tBodies[0].rows].slice(1, 5);
    return rows.map((r, i) => {
      let want = 0;
      for (let h = 0; h < maxHole(); h++) want += getStrokesOnHole(hc[i], h);
      return { hc: hc[i], dots: r.querySelectorAll(".sc-dots i").length, want,
        doubles: r.querySelectorAll(".sc-dots i:nth-child(2)").length };
    }).concat([{ legend: !!document.querySelector("#scorecard-table-wrap .sc-legend"),
      said: document.querySelector("#scorecard-table-wrap td.has-stroke .sr-only")?.textContent || "",
      cell: document.querySelectorAll("#scorecard-table-wrap .scorecard-tbl")[0].tBodies[0].rows[2].cells[1].textContent }]);
  });
  const meta = sc.pop();
  ok(sc.every((r) => r.dots === r.want), "each player's dots add up to their strokes", JSON.stringify(sc));
  ok(sc[1].doubles > 0 && sc[3].dots === 0, "a 22 gets double dots on the hardest holes, scratch gets none", JSON.stringify(sc));
  ok(meta.legend && /stroke/.test(meta.said), "with a legend, and the stroke read out to a screen reader", JSON.stringify(meta));
  ok(/^\d strokes?, 5$/.test(meta.cell.trim()), "the score still reads as the score", JSON.stringify(meta.cell));
  // Small, and never on the number: a two-digit score under two dots is the
  // tightest case, so make one and measure every dot against its digits.
  const fit = await p.evaluate(() => {
    for (let h = 0; h < maxHole(); h++) state.scores[1][h] = 11;
    invalidateMoneyCache();
    showScorecard();
    let n = 0, worst = 0, touching = 0;
    document.querySelectorAll("#scorecard-table-wrap td.has-stroke").forEach((td) => {
      const tn = [...td.childNodes].find((x) => x.nodeType === 3),
        r = document.createRange();
      r.selectNodeContents(tn);
      const t = r.getBoundingClientRect();
      td.querySelectorAll(".sc-dots i").forEach((i) => {
        const d = i.getBoundingClientRect();
        n++;
        worst = Math.max(worst, d.height / t.height);
        d.left < t.right && d.right > t.left && d.top < t.bottom && d.bottom > t.top && touching++;
      });
    });
    return { n, worst: Math.round(100 * worst) / 100, touching };
  });
  ok(fit.n > 0 && fit.worst <= 0.4, "each dot is at most 40% of a digit's height", JSON.stringify(fit));
  ok(fit.touching === 0, "and none touches the score, even two over an 11", JSON.stringify(fit));
  ok(errors.length === 0, "stroke dots: no page errors", errors[0] || "");
  await ctx.close();
}

// --------------------------------------------------------------------------
section("The shared scorecard image has the whole card in it");
// --------------------------------------------------------------------------
if (mine()) {
  const { ctx, p, errors } = await page();
  await enterRoster(p, 4, { holes: 18 });
  await p.waitForTimeout(200);
  await p.evaluate(() => { window.showStrokes = () => {}; selectGameType("skins"); startRound(); });
  await p.waitForTimeout(350);
  const shot = await p.evaluate(async () => {
    document.querySelectorAll(".modal:not(.hidden)").forEach((m) => m.classList.add("hidden"));
    for (let h = 0; h < maxHole(); h++) for (let i = 0; i < state.players.length; i++) state.scores[i][h] = state.pars[h] + (h % 3);
    invalidateMoneyCache();
    showScorecard();
    const table = document.querySelector("#scorecard-table-wrap .scorecard-tbl"),
      full = table.scrollWidth,
      shown = document.getElementById("scorecard-table-wrap").clientWidth;
    let blob = null;
    navigator.canShare = () => false;
    const make = URL.createObjectURL;
    URL.createObjectURL = (b) => ((blob = b), make.call(URL, b));
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function () {};
    shareScorecard();
    for (let i = 0; i < 150 && !blob; i++) await new Promise((r) => setTimeout(r, 100));
    HTMLAnchorElement.prototype.click = click;
    if (!blob) return { full, shown, w: 0 };
    const bmp = await createImageBitmap(blob);
    return { full, shown, w: bmp.width / 2, leftover: document.querySelectorAll("body > div[style*='max-content']").length };
  });
  ok(shot.full > shot.shown, "an 18-hole card is wider than the phone", JSON.stringify(shot));
  ok(shot.w >= shot.full, "and the shared image is as wide as the whole card", JSON.stringify(shot));
  ok(shot.leftover === 0, "with nothing left behind on the page", JSON.stringify(shot));
  ok(errors.length === 0, "shared image: no page errors", errors[0] || "");
  await ctx.close();
}

// --------------------------------------------------------------------------
section("UI pass: pick first, toasts clear Confirm, one row per nine, slim header, folded games");
// --------------------------------------------------------------------------
if (mine()) {
  const { ctx, p, errors } = await page();
  await enterRoster(p, 4);
  await p.waitForTimeout(200);
  // 6. The game list folds to the chosen game; "Change game" opens it.
  const fold = await p.evaluate(() => {
    const vis = () => [...document.querySelectorAll("#game-grid .game-card")].filter((c) => c.offsetParent).length;
    const a = vis();
    document.getElementById("game-more").click();
    const b = vis();
    selectGameType("skins");
    return { a, b, c: vis(), label: document.getElementById("game-more").textContent };
  });
  ok(fold.a === 1 && fold.c === 1, "the game list shows only the chosen game", JSON.stringify(fold));
  ok(fold.b === 13 && /Change game · 12 more/.test(fold.label), "and Change game opens all thirteen, folding again on a pick", JSON.stringify(fold));

  // 5. Full header and sign-in banner on Home only.
  const head = await p.evaluate(() => {
    const h = () => document.querySelector("#app > header").getBoundingClientRect().height,
      auth = () => !!document.getElementById("auth-bar").offsetParent;
    enterScreen("home");
    const home = { h: h(), auth: auth() };
    enterScreen("settle");
    const other = { h: h(), auth: auth() };
    const g = document.querySelector("#app > header .settings-toggle").getBoundingClientRect(),
      hb = document.querySelector("#app > header").getBoundingClientRect();
    return { home, other, gearInside: g.top >= hb.top && g.bottom <= hb.bottom };
  });
  ok(head.other.h < head.home.h - 20 && !head.other.auth, "off Home the header is slim and the sign-in banner is gone", JSON.stringify(head));
  ok(head.gearInside, "with the Settings gear whole inside it", JSON.stringify(head));

  // 1-4 on a Wolf round.
  await p.evaluate(() => { enterScreen("setup"); document.getElementById("start-btn").click(); });
  await p.waitForTimeout(200);
  await p.evaluate(() => { window.showStrokes = () => {}; selectGameType("wolf"); startRound(); });
  await p.waitForTimeout(350);
  const sc = await p.evaluate(() => {
    document.querySelectorAll(".modal:not(.hidden)").forEach((m) => m.classList.add("hidden"));
    const kids = [...document.getElementById("score-inputs").children].map((c) => c.className.split(" ")[0]);
    const tops = new Set([...document.querySelectorAll("#hole-dots .hole-dot")].map((d) => Math.round(d.getBoundingClientRect().top)));
    showToast("A message", { persistent: true });
    return { kids, rows: tops.size, holes: maxHole() };
  });
  await p.waitForTimeout(400);
  const geo = await p.evaluate(() => ({
    toast: document.getElementById("app-toast").getBoundingClientRect().bottom,
    confirm: document.getElementById("confirm-bar").getBoundingClientRect().top,
    glove: (() => { const g = document.getElementById("glove-btn"); return { inTop: !!g.closest(".round-topbar"), shown: !!g.offsetParent }; })(),
  }));
  ok(sc.kids[0] === "wolf-section" && sc.kids.indexOf("score-row") > 0, "the Wolf pick leads the card, scores after it", sc.kids.slice(0, 3).join());
  ok(sc.rows === Math.ceil(sc.holes / 9), "the hole strip is one row per nine", JSON.stringify(sc));
  ok(geo.toast <= geo.confirm, "a toast sits above Confirm, not over it", JSON.stringify(geo));
  ok(geo.glove.inTop && geo.glove.shown, "Glove is a toggle in the round's top bar", JSON.stringify(geo.glove));
  await p.evaluate(() => enterScreen("home"));
  ok(!(await p.evaluate(() => !!document.getElementById("glove-btn").offsetParent)), "and only there");
  ok(errors.length === 0, "UI pass: no page errors", errors[0] || "");
  await ctx.close();
}

// --------------------------------------------------------------------------
section("Edit Round mid-game: a new handicap strokes the round, a new stake prices what is left");
// --------------------------------------------------------------------------
// Through the Edit Round dialog itself, on a round three holes in.
if (mine()) {
  const { ctx, p, errors } = await page();
  await enterRoster(p, 4);
  await p.waitForTimeout(200);
  await p.evaluate(() => {
    window.showStrokes = () => {};
    state.players.forEach((pl) => (pl.hdcp = 0));
    selectGameType("skins");
    startRound();
  });
  await p.waitForTimeout(350);
  // Player 1 takes a skin on each of the first three holes; everyone else pars.
  const before = await p.evaluate(() => {
    document.querySelectorAll(".modal:not(.hidden)").forEach((m) => m.classList.add("hidden"));
    state.gameOpts.carry = !1;
    for (let h = 0; h < 3; h++)
      state.players.forEach((_, i) => (state.scores[i][h] = state.pars[h] - (0 === i ? 1 : 0)));
    state.currentHole = 3;
    invalidateMoneyCache();
    renderHole();
    return { money: calcMoney(), val: state.gameOpts.skinVal, hc: getPlayingHandicaps() };
  });
  const edit = (fill) =>
    p.evaluate((f) => {
      document.querySelector('[data-act="showEditRound()"]')
        ? document.querySelector('[data-act="showEditRound()"]').click()
        : showEditRound();
      const hint = document.querySelector("#edit-round-content").textContent;
      if (f.hdcp != null) document.querySelector('#edit-round-content .er-phdcp[data-idx="1"]').value = f.hdcp;
      if (f.stake != null) document.querySelector('#edit-round-content .er-stake[data-key="skinVal"]').value = f.stake;
      document.querySelector('#edit-round-modal [data-act="saveEditRound()"]')
        ? document.querySelector('#edit-round-modal [data-act="saveEditRound()"]').click()
        : saveEditRound();
      return hint;
    }, fill);

  const hint = await edit({ stake: before.val * 3 });
  ok(/applies from hole 4/.test(hint), "the dialog says a new stake starts on the next hole", hint.slice(0, 160));
  const after = await p.evaluate(() => calcMoney());
  ok(
    JSON.stringify(after) === JSON.stringify(before.money),
    "tripling the stake leaves the three skins already won at the old price",
    `before ${before.money}, after ${after}`
  );
  const later = await p.evaluate(() => {
    state.players.forEach((_, i) => (state.scores[i][3] = state.pars[3] - (0 === i ? 1 : 0)));
    invalidateMoneyCache();
    return calcMoney();
  });
  ok(
    later[0] - after[0] === before.val * 3 * 3,
    "and the next skin pays the new stake",
    `${after[0]} -> ${later[0]} at $${before.val * 3}`
  );

  // A handicap typed in mid-round strokes the whole round, on this screen.
  await edit({ hdcp: "18" });
  const strokes = await p.evaluate(() => {
    state.currentHole = 5;
    renderHole();
    const ph = getPlayingHandicaps();
    return {
      ph,
      perHole: Array.from({ length: maxHole() }, (_, h) => getStrokesOnHole(ph[1], h)),
      badge: [...document.querySelectorAll(".score-row")][1]?.querySelector(".strokes-badge")?.textContent || "",
    };
  });
  // A nine plays off half a handicap: an 18 is a stroke a hole either way.
  ok(strokes.ph[1] === strokes.perHole.length && before.hc[1] === 0, "the new handicap is in play", JSON.stringify(strokes.ph));
  ok(strokes.perHole.every((n) => n === 1), "a stroke on every hole for an 18", strokes.perHole.join(","));
  ok(/1 stroke/.test(strokes.badge), "the scoring screen shows the stroke on the hole in play", strokes.badge);
  const net = await p.evaluate(() => [getNetScore(1, 0), state.scores[1][0]]);
  ok(net[0] === net[1] - 1, "and net scores take it off", JSON.stringify(net));
  ok(errors.length === 0, "Edit Round mid-game: no page errors", errors[0] || "");
  await ctx.close();
}

// --------------------------------------------------------------------------
section("Changing the Wolf order from an earlier hole leaves the played holes alone (B-024)");
// --------------------------------------------------------------------------
if (mine()) {
  const { ctx, p, errors } = await page();
  await enterRoster(p, 4);
  await p.waitForTimeout(200);
  await p.evaluate(() => {
    window.showStrokes = () => {};
    state.players.forEach((pl) => (pl.hdcp = 0));
    selectGameType("wolf");
    startRound();
  });
  await p.waitForTimeout(350);
  const header = () => p.evaluate(() => document.querySelector(".wolf-header strong").textContent);
  // Three holes, each played by a lone Wolf in the starting order, each won by the Wolf.
  const before = await p.evaluate(() => {
    document.querySelectorAll(".modal:not(.hidden)").forEach((m) => m.classList.add("hidden"));
    for (let h = 0; h < 3; h++) {
      setWolfLone(h, false);
      state.players.forEach((_, i) => (state.scores[i][h] = state.pars[h] + (i === h ? 0 : 1)));
    }
    invalidateMoneyCache();
    goToHole(0);
    return { money: calcMoney(), names: state.players.map((pl) => pl.name) };
  });
  ok(before.money.some((m) => m !== 0), "three holes of Wolf are worth something", String(before.money));

  // Standing on hole 1, move the second Wolf down one place and save.
  await p.evaluate(() => showEditRound());
  await p.click('#er-wolf-order .er-wolf-row[data-pos="1"] [aria-label="Move later"]');
  await p.click('#edit-round-modal [data-act="saveEditRound()"]');
  await p.waitForTimeout(300);
  const after = await p.evaluate(() => ({ money: calcMoney(), order: state.gameOpts.wolfOrder }));
  ok(JSON.stringify(after.order) === "[0,2,1,3]", "the new order is saved", JSON.stringify(after.order));
  ok(JSON.stringify(after.money) === JSON.stringify(before.money), "nobody's money moves", `${before.money} -> ${after.money}`);

  await p.evaluate(() => goToHole(1));
  await p.waitForTimeout(200);
  ok((await header()) === before.names[1], "hole 2 still names the Wolf who played it", await header());
  await p.evaluate(() => goToHole(5));
  await p.waitForTimeout(200);
  ok((await header()) === before.names[2], "hole 6 follows the new order", await header());
  ok(errors.length === 0, "Wolf order edit: no page errors", errors[0] || "");
  await ctx.close();
}

// --------------------------------------------------------------------------
section("Strokes come from each player's course handicap on the group's tees");
// --------------------------------------------------------------------------
if (mine()) {
  const { ctx, p, errors } = await page();
  // Setup, the way a group does it: pick the course, then the tees everyone plays.
  const set = await p.evaluate(() => {
    window.showStrokes = () => {};
    state.players = [
      // Typed, so the round history does not suggest other figures.
      { name: "You", hdcp: 15.2, color: "", venmo: "", _hdcpTouched: true },
      { name: "Big Dave", hdcp: 4, color: "", venmo: "", _hdcpTouched: true },
    ];
    enterScreen("setup");
    setHoleCount(18);
    renderPlayers();
    searchCourses("arrowhead");
    document.querySelector("#course-results .course-item").click();
    const c = window._selectedCourse,
      first = state.selectedTee && state.selectedTee.name,
      // Not the first tee, so the tap has to change it. Picked by position, not
      // by name, so renaming a course's tees can't break this test (B-016).
      teeAt = 1;
    if (!c.tees[teeAt]) return { missing: c.tees.map((t) => t.name) };
    document.querySelectorAll(".tee-option")[teeAt].click();
    return {
      first,
      tees: c.tees.map((t) => t.name),
      par: c.pars.reduce((a, b) => a + b, 0),
      tee: c.tees[teeAt],
      chosen: state.selectedTee && state.selectedTee.name,
      pickers: document.querySelectorAll(".player-card .ptee-chip").length,
      chOnRow: document.querySelector('.player-card[data-pidx="0"] .roster-ch')?.textContent || "",
    };
  });
  if (set.missing) throw new Error("Arrowhead needs at least two tees for this test: " + set.missing);
  const teeName = set.tee.name;
  ok(set.first === set.tees[0], "picking a course sets its first tee as the round's tee", `${set.first} of ${set.tees}`);
  ok(set.chosen === teeName && teeName !== set.first, "tapping a tee makes it the group's tee", set.chosen);
  ok(set.pickers === 0, "there is no per-player tee choice: everyone plays the same tees");
  const ch = (i) => Math.round(i * (set.tee.slope / 113) + (set.tee.rating - set.par));
  const youCh = ch(15.2), daveCh = ch(4);
  ok(new RegExp("Course\\s*" + youCh).test(set.chOnRow), "the roster shows the course handicap beside the index", set.chOnRow);

  await p.evaluate(() => document.getElementById("start-btn").click());
  await p.waitForTimeout(250);
  const r = await p.evaluate(() => {
    document.getElementById("handicap-mode").value = "full";
    selectGameType("skins");
    startRound();
    document.querySelectorAll(".modal:not(.hidden)").forEach((m) => m.classList.add("hidden"));
    return {
      holes: maxHole(),
      ph: getPlayingHandicaps(),
      tees: state.players.map((pl) => pl.tee && pl.tee.name),
      summary: document.getElementById("stroke-summary").textContent.replace(/\s+/g, " "),
    };
  });
  ok(r.holes === 18, "an 18-hole round", String(r.holes));
  ok(r.tees.every((t) => t === teeName), "every player leaves the first tee on the group's tees", JSON.stringify(r.tees));
  ok(
    JSON.stringify(r.ph) === JSON.stringify([youCh - daveCh, 0]),
    "strokes are the course-handicap difference, not the index difference",
    `got ${r.ph}, course ${youCh} vs ${daveCh}, index diff ${Math.round(15.2 - 4)}`
  );
  ok(r.ph[0] !== Math.round(15.2 - 4), "which on a sloped course is more than the raw indexes give", `${r.ph[0]}`);
  const inParens = " \\(" + teeName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\)";
  ok(new RegExp("Course " + youCh + inParens).test(r.summary) && new RegExp("Course " + daveCh + inParens).test(r.summary), "the stroke summary shows each player's course handicap", r.summary.slice(0, 300));
  ok(errors.length === 0, "course handicap: no page errors", errors[0] || "");
  await ctx.close();
}

// --------------------------------------------------------------------------
section("Tees, rating and slope can be entered and corrected on the course card");
// --------------------------------------------------------------------------
if (mine()) {
  const { ctx, p, errors } = await page();
  const type = (sel, v) =>
    p.evaluate(({ sel, v }) => {
      const el = document.querySelector(sel);
      el.value = v;
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }, { sel, v });

  // A course typed in by hand had nowhere to put a rating or slope.
  await p.evaluate(() => {
    window.showStrokes = () => {};
    state.players = [
      { name: "You", hdcp: 15.2, color: "", venmo: "", _hdcpTouched: true },
      { name: "Big Dave", hdcp: 4, color: "", venmo: "", _hdcpTouched: true },
    ];
    enterScreen("setup");
    setHoleCount(18);
    clearCourse();
    document.getElementById("course-name").value = "Muni Links";
    renderPlayers();
    document.querySelector('#tee-editor [data-act="addTee()"]').click();
  });
  await type("#tee-editor .te-name", "White");
  await type("#tee-editor .te-rating", "70.4");
  await type("#tee-editor .te-slope", "200");
  const bad = await p.evaluate(() => ({
    slope: document.querySelector("#tee-editor .te-slope").value,
    tee: state.selectedTee,
  }));
  ok(bad.slope === "" && !bad.tee, "a slope past 155 is refused, and no tee is in play yet", JSON.stringify(bad));
  await type("#tee-editor .te-slope", "131");
  const typed = await p.evaluate(() => ({
    tee: state.selectedTee,
    checked: document.querySelector("#tee-editor .tee-edit-row.active .te-name")?.value,
    ch: document.querySelector('.player-card[data-pidx="0"] .roster-ch')?.textContent || "",
  }));
  // 15.2 x 131/113 + (70.4 - 72) = 16.02 -> 16
  ok(typed.tee && typed.tee.rating === 70.4 && typed.tee.slope === 131 && typed.tee.par === 72, "the typed tee is the round's tee, against the card's par", JSON.stringify(typed.tee));
  ok(typed.checked === "White", "and it is the checked row", typed.checked);
  ok(/Course\s*16/.test(typed.ch), "the roster's course handicap uses it", typed.ch);

  await p.evaluate(() => saveCourse());
  const saved = await p.evaluate(() => JSON.parse(localStorage.getItem("golfCourses") || "[]").find((c) => c.name === "Muni Links"));
  ok(saved && saved.tees.length === 1 && saved.tees[0].slope === 131 && saved.tees[0].rating === 70.4, "saving the course keeps its tees", JSON.stringify(saved && saved.tees));

  // Back next time: search, pick it, and it strokes off the saved tee.
  const back = await p.evaluate(() => {
    clearCourse();
    searchCourses("muni links");
    document.querySelector("#course-results .course-item").click();
    return { tee: state.selectedTee, rows: document.querySelectorAll("#tee-editor .tee-edit-row:not(.tee-edit-head)").length };
  });
  ok(back.tee && back.tee.slope === 131 && back.rows === 1, "a saved course comes back with its tee in play", JSON.stringify(back));

  // A listed course's numbers can be corrected without touching the built-in list.
  const listed = await p.evaluate(() => {
    clearCourse();
    searchCourses("arrowhead");
    document.querySelector("#course-results .course-item").click();
    return { first: state.selectedTee && state.selectedTee.slope, builtIn: COURSE_DB.find((c) => c.name === "Arrowhead Golf Club").tees[0].slope };
  });
  await type("#tee-editor .te-slope", "138");
  const fixed = await p.evaluate(() => ({
    slope: state.selectedTee && state.selectedTee.slope,
    stats: document.querySelector("#tee-options .tee-option.active .tee-stats")?.textContent || "",
    builtIn: COURSE_DB.find((c) => c.name === "Arrowhead Golf Club").tees[0].slope,
  }));
  ok(fixed.slope === 138, "correcting the played tee's slope changes the round's tee", JSON.stringify(fixed));
  ok(/\/138/.test(fixed.stats), "and the tee picker shows the new figure", fixed.stats);
  ok(fixed.builtIn === listed.builtIn, "the built-in course list is left alone", `${fixed.builtIn} vs ${listed.builtIn}`);

  // And the round plays off it.
  await p.evaluate(() => document.getElementById("start-btn").click());
  await p.waitForTimeout(250);
  const r = await p.evaluate(() => {
    document.getElementById("handicap-mode").value = "full";
    selectGameType("skins");
    startRound();
    return { tee: state.players[0].tee, ph: getPlayingHandicaps() };
  });
  ok(r.tee && r.tee.slope === 138, "the round starts on the corrected slope", JSON.stringify(r.tee));
  ok(errors.length === 0, "tee editor: no page errors", errors[0] || "");
  await ctx.close();
}

// --------------------------------------------------------------------------
section("Solo, no game: fairways, greens and putts on the hole and the card");
// --------------------------------------------------------------------------
if (mine()) {
  const { ctx, p, errors } = await page();
  await enterRoster(p, 1, { holes: 9 });
  await p.waitForTimeout(200);
  await p.evaluate(() => { window.showStrokes = () => {}; selectGameType("none"); startRound(); });
  await p.waitForTimeout(300);
  await p.evaluate(() => document.querySelectorAll(".modal:not(.hidden)").forEach((m) => m.classList.add("hidden")));
  const tap = (sel) => p.evaluate((s) => document.querySelector(s).click(), sel);
  const par = await p.evaluate(() => state.pars.slice(0, 2));
  ok(await p.evaluate(() => !!document.querySelector("#score-inputs .solo-stats")), "a solo round shows the stat chips on the hole");

  // Hole 1 is a par 4: hit the fairway, hit the green, two putts.
  await tap(`[data-act="setFairway(0,'hit')"]`);
  await tap(`[data-act="setGir(0,1)"]`);
  await tap(`[data-act="setPutts(0,2)"]`);
  const h1 = await p.evaluate(() => ({ s: state.holeStats[0], on: document.querySelectorAll(".solo-stats .ss-chip.on").length }));
  ok(h1.s.fw === "hit" && h1.s.gir === 1 && h1.s.putts === 2 && h1.on === 3, "tapping records them and marks the chosen chips", JSON.stringify(h1));
  await tap(`[data-act="setPutts(0,2)"]`);
  ok(await p.evaluate(() => state.holeStats[0].putts === undefined), "a second tap on the chosen value clears it");
  await tap(`[data-act="setPutts(0,2)"]`);

  // Hole 2: missed left, missed the green, three putts.
  await p.evaluate(() => { state.currentHole = 1; renderHole(); });
  const fw2 = await p.evaluate(() => !!document.querySelector(`[data-act="setFairway(1,'l')"]`));
  ok(fw2 === (par[1] > 3), "a par 3 has no fairway to record", String(par[1]));
  fw2 && (await tap(`[data-act="setFairway(1,'l')"]`));
  await tap(`[data-act="setGir(1,0)"]`);
  await tap(`[data-act="setPutts(1,3)"]`);

  await p.evaluate(() => { saveCurrentRound(); showScorecard(); });
  const card = await p.evaluate(() => ({
    rows: [...document.querySelectorAll("#scorecard-table-wrap .ss-tr td:first-child")].map((t) => t.textContent),
    tiles: [...document.querySelectorAll("#scorecard-table-wrap .ss-summary .gs-val")].map((t) => t.textContent),
    saved: JSON.parse(localStorage.getItem(ACTIVE_KEY)).holeStats,
  }));
  ok(card.rows.join() === "Fairway,Green,Putts", "the card gets Fairway, Green and Putts rows", card.rows.join());
  ok(card.tiles[0] === (fw2 ? "1/2" : "1/1") && card.tiles[1] === "1/2" && card.tiles[2] === "5", "and the totals: fairways, greens, putts", card.tiles.join(" "));
  ok(card.saved && card.saved[1] && card.saved[1].putts === 3, "the stats are saved with the round");
  await p.screenshot({ path: resolve(ROOT, "build/solo-scorecard.png") });

  await p.evaluate(() => { closeModal("scorecard-modal"); state.currentHole = 0; renderHole(); });
  await p.screenshot({ path: resolve(ROOT, "build/solo-hole.png") });
  await p.evaluate(() => doUndo());
  ok(await p.evaluate(() => state.holeStats[1].putts === undefined), "Undo takes back the last stat");

  await p.evaluate(() => finishRound(!0));
  await p.waitForTimeout(200);
  ok(await p.evaluate(() => /Your stats/.test(document.getElementById("results-content").textContent)), "the results show the round's stats");
  ok(/STATS\nFairways/.test(await p.evaluate(() => window._resultsText)), "and so does the shared text");

  // With a second player, or a game on, the chips stay out of the way.
  const group = await p.evaluate(() => {
    closeModal("results-modal");
    state.players.push({ name: "Big Dave", hdcp: 8, color: "", venmo: "" });
    state.scores[1] = {};
    renderHole();
    return !!document.querySelector("#score-inputs .solo-stats");
  });
  ok(!group, "a round with two players does not show them");
  ok(errors.length === 0, "solo stats: no page errors", errors[0] || "");
  await ctx.close();
}

section("Strokes past two a hole: the stroke badge leaves the score stepper tappable (B-009)");
{
  // A 54 index against scratch on a 155 slope plays off 74: four strokes a
  // hole, five on the two hardest. The "●●●● 4 strokes" badge used to grow
  // across the row and sit on top of the − button, so a tap meant to take a
  // shot off opened the score picker instead.
  const { ctx, p, errors } = await page();
  await p.evaluate(() => {
    enterScreen("setup");
    state.players = [
      { name: "Scratch", hdcp: 0, color: "", venmo: "" },
      { name: "Forty", hdcp: 40, color: "", venmo: "" },
      { name: "Fifty4", hdcp: 54, color: "", venmo: "" },
    ];
    setHoleCount(18);
    state.selectedTee = { name: "Tips", rating: 79.6, slope: 155, par: 72 };
    state.hdcps = [7, 11, 3, 13, 15, 1, 9, 17, 5, 4, 16, 10, 2, 8, 18, 12, 6, 14];
    renderPlayers();
    document.getElementById("start-btn").click();
  });
  await p.waitForTimeout(300);
  await p.evaluate(() => {
    selectGameType("skins");
    startRound();
  });
  // The strokes sheet opens itself a moment after the start; let it, then shut it.
  await p.waitForTimeout(700);
  await p.evaluate(() => closeModal("strokes-modal"));
  await p.waitForTimeout(300);
  const blocked = [];
  for (const hole of [0, 5]) {
    for (const pickup of [false, true]) {
      const res = await p.evaluate(
        ({ hole, pickup }) => {
          goToHole(hole);
          state.players.forEach((_, i) => (state.scores[i][hole] = state.pars[hole] + 2 * i));
          pickup && setPickUp(2, hole);
          renderHole();
          const hc = getPlayingHandicaps();
          return [...document.querySelectorAll("#score-inputs .score-row")].map((row, i) => {
            row.scrollIntoView({ block: "center" });
            const minus = row.querySelector(".score-counter button"),
              r = minus.getBoundingClientRect(),
              // Where a thumb lands: the middle of the button.
              e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            return { who: state.players[i].name, k: getStrokesOnHole(hc[i], hole), ok: e === minus || minus.contains(e) };
          });
        },
        { hole, pickup }
      );
      res.filter((r) => !r.ok).forEach((r) => blocked.push(`hole ${hole + 1}${pickup ? " picked up" : ""}: ${r.who} (${r.k} strokes)`));
    }
  }
  ok(blocked.length === 0, "with 3, 4 or 5 strokes on a hole nothing covers the − button", blocked.join("; "));
  ok(errors.length === 0, "strokes past two: no page errors", errors[0] || "");
  await ctx.close();
}

section("Strokes past two a hole: an ordinary one-stroke pick-up keeps its row height (B-009, QA)");
{
  // The everyday case, a 10 against a 20. The B-009 badge rule (a name column
  // with a stroke badge keeps min-content width) took 2.5px from the result
  // beside it, so "Picked up / max 8 -> Net 7" broke onto a third line with
  // the net score on its own, and the row grew when the player picked up.
  const { ctx, p, errors } = await page();
  await p.evaluate(() => {
    enterScreen("setup");
    state.players = [
      { name: "Ten", hdcp: 10, color: "", venmo: "" },
      { name: "Twenty", hdcp: 20, color: "", venmo: "" },
    ];
    setHoleCount(18);
    state.selectedTee = { name: "Blue", rating: 72, slope: 113, par: 72 };
    state.hdcps = [7, 11, 3, 13, 15, 1, 9, 17, 5, 4, 16, 10, 2, 8, 18, 12, 6, 14];
    renderPlayers();
    document.getElementById("start-btn").click();
  });
  await p.waitForTimeout(300);
  await p.evaluate(() => {
    selectGameType("match");
    startRound();
  });
  await p.waitForTimeout(700);
  await p.evaluate(() => closeModal("strokes-modal"));
  await p.waitForTimeout(300);
  const res = await p.evaluate(() => {
    const hole = state.hdcps.indexOf(1),
      hc = getPlayingHandicaps(),
      height = () => document.querySelectorAll("#score-inputs .score-row")[1].getBoundingClientRect().height;
    goToHole(hole);
    state.scores[0][hole] = state.pars[hole];
    state.scores[1][hole] = state.pars[hole] + 1;
    renderHole();
    const before = height();
    setPickUp(1, hole);
    renderHole();
    return { k: getStrokesOnHole(hc[1], hole), before, after: height() };
  });
  ok(
    res.k === 1 && res.after <= res.before + 1,
    "a one-stroke player who picks up keeps the same row height",
    `strokes ${res.k}, row ${res.before}px before the pick-up, ${res.after}px after`
  );
  ok(errors.length === 0, "one-stroke pick-up: no page errors", errors[0] || "");
  await ctx.close();
}

await browser.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
