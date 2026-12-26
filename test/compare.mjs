/**
 * Play the same rounds on main and on this change, and report every
 * difference in the money or the pixels.
 *
 *   npm run compare                        every game, 390x844, clubhouse
 *   npm run compare -- --game skins        one game, plus all skins + landscape
 *   npm run compare -- --round my.json     your own round, plus skins + landscape
 *   npm run compare -- --base <git ref>    against something other than origin/main
 *   npm run compare -- --out <folder>      needed when two run at once
 *
 * A --round file is merged over the standard round's state before it is
 * scored. Give any of: gameType, holeCount, holeStart, players, scores,
 * pickedUp, bonusPoints, gameOpts, sideBets, wolfHoles, handicapMode, and
 * "hole" (0-based) for the hole on screen. With `scores` only those holes are
 * filled in; without, all of them are.
 *
 * It reports, it does not judge: a difference is right when the backlog item
 * asked for it. Exits 1 only if the change throws a page error or a round
 * can't be played. Pictures go to build/compare/: <name>-main.png and
 * <name>-change.png for every screen that differs, and all of the change's
 * screens with --game or --round.
 */
import { launchChromium } from "./browser.mjs";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { values: args } = parseArgs({
  options: { game: { type: "string" }, round: { type: "string" }, base: { type: "string", default: "origin/main" }, out: { type: "string", default: "build/compare" } },
});
const OUT = resolve(ROOT, args.out);
const GAMES = [
  "wolf", "nassau", "skins", "match", "stableford", "bingo", "dots",
  "vegas", "snake", "sixes", "banker", "haymarket", "none",
];
if (args.game && !GAMES.includes(args.game)) throw new Error(`unknown game "${args.game}", expected one of ${GAMES.join(", ")}`);

// --- the two builds -------------------------------------------------------
// A stale index.html would compare the wrong code and call it "same".
execFileSync("node", [`${ROOT}/scripts/build.js`, "--check"], { stdio: ["ignore", "ignore", "inherit"] });
rmSync(OUT, { recursive: true, force: true });
mkdirSync(`${OUT}/src`, { recursive: true });
execFileSync("git", ["archive", "-o", `${OUT}/src/base.tar`, args.base, "index.html", "scripts", "html2canvas.min.js"], { cwd: ROOT });
execFileSync("tar", ["-xf", "base.tar"], { cwd: `${OUT}/src` });
execFileSync("python3", [`${OUT}/src/scripts/build-preview.py`, "-o", `${OUT}/main.html`], { stdio: "pipe" });
execFileSync("python3", [`${ROOT}/scripts/build-preview.py`, "-o", `${OUT}/change.html`], { stdio: "pipe" });

// --- the rounds -----------------------------------------------------------
const custom = args.round ? JSON.parse(readFileSync(resolve(args.round), "utf8")) : null;
const rounds = [];
if (custom) rounds.push({ name: "round", ...custom, gameType: custom.gameType || args.game || "skins" });
else {
  for (const gameType of args.game ? [args.game] : GAMES) rounds.push({ name: gameType, gameType });
  // A back nine: labels, half strokes and segment ends all differ there.
  rounds.push({ name: `${args.game || "nassau"}-back9`, gameType: args.game || "nassau", holeCount: 9, holeStart: 9 });
}
const VIEWS = [{ tag: "", width: 390, height: 844, skin: "clubhouse" }];
if (args.game || custom) {
  for (const skin of ["clubhouse", "broadcast", "sunlight"]) {
    skin === "clubhouse" || VIEWS.push({ tag: `-${skin}`, width: 390, height: 844, skin });
    VIEWS.push({ tag: `-${skin}-landscape`, width: 844, height: 390, skin });
  }
}
const jobs = rounds.flatMap((round) => VIEWS.map((view) => ({ round, view, name: round.name + view.tag })));

/** Set up, score and settle one round; return its money and its screens. */
async function play(browser, build, { round, view }) {
  const ctx = await browser.newContext({ viewport: { width: view.width, height: view.height }, reducedMotion: "reduce" });
  await ctx.route("**://**", (r) => (new URL(r.request().url()).protocol === "file:" ? r.continue() : r.abort()));
  // Same clock and same "random" colours on both sides, or everything differs.
  await ctx.clock.setFixedTime(new Date("2026-06-06T10:00:00"));
  await ctx.addInitScript((skin) => {
    let seed = 7;
    Math.random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    localStorage.setItem("onboarded", "1");
    localStorage.setItem("skin", skin);
  }, view.skin);
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const shots = {};
  const shoot = async (screen, keepModal) => {
    await page.evaluate((keep) => {
      document.querySelectorAll(".modal").forEach((m) => m.classList.toggle("compare-keep", m.id === keep));
      document.activeElement?.blur();
    }, keepModal);
    // Dollar amounts count up, so wait until the screen has stopped moving.
    let last;
    for (let i = 0; i < 12; i++) {
      await page.waitForTimeout(250);
      shots[screen] = await page.screenshot({ animations: "disabled", caret: "hide" });
      if (last && last.equals(shots[screen])) break;
      last = shots[screen];
    }
  };
  try {
    await page.goto(`file://${OUT}/${build}.html`);
    await page.waitForTimeout(800);
    // Pop-ups and toasts open on timers and cover the screen being compared.
    // A rule hides them whenever they arrive; closing them would race.
    await page.addStyleTag({ content: ".modal:not(.compare-keep), #app-toast { display: none !important; }" });
    await page.evaluate(({ round, skin }) => {
      setSkin(skin);
      enterScreen("setup");
      // After enterScreen, which adds the demo profile's own player, and with
      // names the demo season doesn't know, so no handicap is suggested.
      const roster = round.players || [["Ann", 0], ["Big Al", 8.4], ["Cy", 15], ["Dee Dee", 24]].map(([name, hdcp]) => ({ name, hdcp }));
      state.players = roster.map((pl) => ({ color: "", venmo: "", ...pl }));
      setHoleCount(round.holeCount || 18);
      if (round.holeCount === 9) setNine(round.holeStart || 0);
      renderPlayers();
      document.getElementById("start-btn").click();
    }, { round, skin: view.skin });
    await page.waitForTimeout(200);
    await page.evaluate((game) => selectGameType(game), round.gameType);
    await page.waitForTimeout(200);
    await shoot("games");
    await page.evaluate(() => startRound());
    await page.waitForTimeout(300);
    const started = await page.evaluate((round) => {
      if (document.getElementById("scoring-screen").classList.contains("hidden")) return false;
      const n = state.players.length;
      Object.assign(state.gameOpts, round.gameOpts);
      for (const k of ["handicapMode", "pickedUp", "bonusPoints", "wolfHoles", "pars", "hdcps"]) if (round[k]) state[k] = round[k];
      for (const k in round.sideBets || {}) Object.assign(state.sideBets[k], round.sideBets[k]);
      if (round.scores) state.scores = round.scores;
      else
        for (let h = 0; h < maxHole(); h++) {
          for (let i = 0; i < n; i++) (state.scores[i] = state.scores[i] || {})[h] = state.pars[h] + [0, 1, -1, 2, 0, 1, 1][(h * 3 + i * 2) % 7];
          // One award a hole, so the games paid on dots have something to pay.
          if (!round.bonusPoints && ["bingo", "dots", "snake"].includes(state.gameType)) addBonus((h * 2) % n, h, h % 3);
        }
      if (state.gameType === "wolf" && !round.wolfHoles)
        for (let h = 0; h < maxHole(); h++) state.wolfHoles[h] = { wolf: h % n, partners: h % 5 === 4 ? [] : [(h + 1) % n] };
      if (state.gameType === "banker") state.bankerHoles = Object.assign({ 0: 0 }, state.bankerHoles);
      state.currentHole = round.hole ?? 3;
      invalidateHdcpCache();
      invalidateMoneyCache();
      renderHole();
      window.scrollTo(0, 0);
      return true;
    }, round);
    if (!started) throw new Error("the round did not start");
    await shoot("hole");
    const money = await page.evaluate(() => roundNetsToCents(calcMoney()));
    await page.evaluate(() => showScorecard());
    await shoot("scorecard", "scorecard-modal");
    await page.evaluate(() => document.getElementById("scorecard-modal").classList.add("hidden"));
    // true: finish without the "fill in the missing holes?" question.
    await page.evaluate(() => finishRound(true));
    // The chart measures itself while its window is still sliding in, so its
    // width depends on timing. Draw it again once the window is still.
    await page.waitForTimeout(500);
    await page.evaluate(() => drawMoneyFlow(document.getElementById("results-flow-chart")));
    await shoot("results", "results-modal");
    return { money, shots, errors };
  } catch (e) {
    return { money: null, shots, errors: [...errors, e.message.split("\n")[0]] };
  } finally {
    await ctx.close();
  }
}

/**
 * How many pixels differ, and where. The same build drawn twice differs by up
 * to 3/255 here and there, and by 2 whole pixels on a rounded corner, so a
 * shade of 4 or less, or 8 pixels or fewer, is no change. A comma is bigger.
 */
const diffPixels = (page, a, b) =>
  page.evaluate(async ([a, b]) => {
    const pixels = async (src) => {
      const img = new Image();
      img.src = "data:image/png;base64," + src;
      await img.decode();
      const c = Object.assign(document.createElement("canvas"), { width: img.width, height: img.height });
      const g = c.getContext("2d");
      g.drawImage(img, 0, 0);
      return g.getImageData(0, 0, c.width, c.height);
    };
    const [x, y] = [await pixels(a), await pixels(b)];
    let count = 0, top = Infinity, bottom = -1, left = Infinity, right = -1;
    for (let i = 0; i < x.data.length; i += 4) {
      if ([0, 1, 2].every((k) => Math.abs(x.data[i + k] - y.data[i + k]) <= 4)) continue;
      const px = (i / 4) % x.width, py = Math.floor(i / 4 / x.width);
      count++;
      (top = Math.min(top, py)), (bottom = Math.max(bottom, py)), (left = Math.min(left, px)), (right = Math.max(right, px));
    }
    return { count: count > 8 ? count : 0, box: `x ${left}-${right}, y ${top}-${bottom}` };
  }, [a.toString("base64"), b.toString("base64")]);

const browser = await launchChromium();
const lines = new Map();
let broken = 0, differ = 0, screens = 0;
const queue = [...jobs];
const dollars = (nets) => (nets ? `[${nets.join(", ")}]` : "no result");
async function worker() {
  const blank = await browser.newPage();
  for (let job; (job = queue.shift()); ) {
    const both = () => Promise.all([play(browser, "main", job), play(browser, "change", job)]);
    const [base, change] = await both();
    let again;
    const out = [];
    if (change.errors.length) broken++, out.push(`  ERROR on the change: ${change.errors[0]}${base.errors.length ? ` (main: ${base.errors[0]})` : ""}`);
    else if (base.errors.length) out.push(`  main throws and the change doesn't: ${base.errors[0]}`);
    if (JSON.stringify(base.money) !== JSON.stringify(change.money)) out.push(`  MONEY ${dollars(base.money)} -> ${dollars(change.money)}`);
    for (const screen of Object.keys(change.shots)) {
      screens++;
      const [a, b] = [base.shots[screen], change.shots[screen]];
      const same = a && a.equals(b);
      let diff = same || !a ? null : await diffPixels(blank, a, b);
      if (diff && diff.count) {
        // A real difference is there every time; a stray pixel is not.
        again ||= await both();
        const [a2, b2] = again.map((r) => r.shots[screen]);
        if (a2 && b2 && !(await diffPixels(blank, a2, b2)).count) diff = null;
      }
      if (args.game || custom || (diff && diff.count)) writeFileSync(`${OUT}/${job.name}-${screen}-change.png`, b);
      if (diff && diff.count) {
        writeFileSync(`${OUT}/${job.name}-${screen}-main.png`, a);
        out.push(`  PIXELS ${screen}: ${diff.count} differ (${diff.box})`);
      }
    }
    if (out.length) differ++;
    lines.set(job.name, `${out.length ? "DIFF" : "same"}  ${job.name} · ${dollars(change.money)}${out.length ? "\n" + out.join("\n") : ""}`);
  }
}
await Promise.all([worker(), worker(), worker()]);
await browser.close();

const report =
  jobs.map((job) => lines.get(job.name)).join("\n") +
  `\n\n${jobs.length} rounds, ${screens} screens vs ${args.base}: ${differ} differ${broken ? `, ${broken} BROKEN` : ""}. Pictures: ${args.out}/`;
writeFileSync(`${OUT}/report.txt`, report + "\n");
console.log(report);
process.exit(broken ? 1 : 0);
