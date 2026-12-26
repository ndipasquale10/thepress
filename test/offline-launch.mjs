/**
 * Offline and launch guards -- the speed guardian's checks, as a test.
 *
 * `test/flows.mjs` drives the app from file://, where no service worker ever
 * registers, so nothing in the suite watched the three promises that only
 * exist over HTTP:
 *
 *   1. Launch network: no request to another origin before the first screen
 *      is up. Firebase must arrive later, through ensureFirebase().
 *   2. Airplane mode: after launching with signal, the app opens with the
 *      server gone and a round can be started.
 *   3. Updates: with the worker in control, a changed shell is noticed and
 *      the "New version ready" toast offers the reload.
 *
 * Airplane mode stops the HTTP server rather than relying on
 * context.setOffline(true) alone: Playwright's offline switch has not always
 * covered the worker's own fetches, and a test that quietly fetches the shell
 * from a live server passes when a real phone would fail.
 *
 * One launch with signal has to be enough (B-014), whichever address the app
 * is opened by, and an update that arrives on a bad signal must never cost a
 * phone the offline copy it already had.
 *
 *   node test/offline-launch.mjs
 *
 * Measures the real index.html served over HTTP from a temporary copy of the
 * repo root (the copy is edited for the update check, never the repo).
 */
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve, join } from "node:path";
import { mkdtempSync, mkdirSync, copyFileSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";

const ROOT = process.env.THEPRESS_ROOT || resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = 8000 + Math.floor(Math.random() * 900) + 100;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const SITE = mkdtempSync(join(tmpdir(), "thepress-offline-"));
// Also under /thepress/, the way GitHub Pages serves the real app.
mkdirSync(join(SITE, "thepress"));
for (const f of ["index.html", "sw.js", "manifest.json", "logo.png", "logo-192.png", "logo-64.png", "html2canvas.min.js"]) {
  copyFileSync(join(ROOT, f), join(SITE, f));
  copyFileSync(join(ROOT, f), join(SITE, "thepress", f));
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

// A plain file server, except that a file called "app-down" makes the app page
// (and only that) answer 503.
const SERVER = `
import http.server, os, sys
class Handler(http.server.SimpleHTTPRequestHandler):
    def send_head(self):
        page = self.path.split("?")[0]
        if os.path.exists("app-down") and page.endswith(("/", "/index.html")):
            self.send_error(503)
            return None
        return super().send_head()
http.server.ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), Handler).serve_forever()
`;
let server = null;
async function startServer() {
  server = spawn("python3", ["-c", SERVER, String(PORT)], { cwd: SITE, stdio: "ignore" });
  for (let i = 0; i < 100; i++) {
    try {
      await fetch(`${ORIGIN}/sw.js`);
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  throw new Error("HTTP server did not start");
}
async function stopServer() {
  server.kill("SIGKILL");
  server = null;
  await new Promise((r) => setTimeout(r, 300));
}

const launchOpts = process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {};
let browser;
try {
  browser = await chromium.launch(launchOpts);
} catch {
  browser = await chromium.launch({ executablePath: "/opt/pw-browsers/chromium" });
}

/** Records when #home-screen first becomes visible (performance.now()). */
const FIRST_SCREEN = () => {
  const poll = () => {
    const h = document.getElementById("home-screen");
    if (h && !h.classList.contains("hidden") && h.offsetParent !== null) {
      window.__firstScreen = performance.now();
      return;
    }
    requestAnimationFrame(poll);
  };
  requestAnimationFrame(poll);
};

/** A fresh context; other origins are aborted and recorded with a timestamp. */
async function context() {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const foreign = [];
  await ctx.route("**/*", (r) => {
    if (new URL(r.request().url()).origin !== ORIGIN) {
      foreign.push({ url: r.request().url(), t: Date.now() });
      return r.abort();
    }
    return r.continue();
  });
  await ctx.addInitScript(() => {
    try {
      localStorage.setItem("onboarded", "1");
    } catch (e) {}
  });
  await ctx.addInitScript(FIRST_SCREEN);
  const errors = [];
  ctx.on("page", (p) => p.on("pageerror", (e) => errors.push(e.message)));
  return { ctx, foreign, errors };
}

/**
 * Launch with signal `launches` times, take the server away, relaunch (at
 * `reopen`, if given), start a round. `beforeOffline` runs on the open page
 * while there is still signal.
 */
async function airplane(launches, path, { reopen = path, beforeOffline } = {}) {
  const { ctx, errors } = await context();
  const p = await ctx.newPage();
  await p.goto(ORIGIN + path);
  await p.waitForTimeout(2000);
  for (let i = 1; i < launches; i++) {
    await p.reload();
    await p.waitForTimeout(2000);
  }
  if (beforeOffline) await beforeOffline(p);
  await stopServer();
  await ctx.setOffline(true);
  const r = { opens: false, round: null, errors };
  try {
    const p2 = await ctx.newPage();
    await p2.goto(ORIGIN + reopen, { timeout: 15000 });
    await p2.waitForFunction(() => window.__firstScreen, null, { timeout: 15000 });
    r.opens = true;
    await p2.evaluate(() => {
      state.players = ["You", "Big Dave", "Tommy P", "Sanjay"].map((name) => ({ name, hdcp: 8, color: "", venmo: "" }));
      enterScreen("setup");
      if (typeof renderPlayers === "function") renderPlayers();
      document.getElementById("start-btn").click();
    });
    await p2.waitForTimeout(300);
    await p2.evaluate(() => {
      window.showStrokes = () => {};
      selectGameType("skins");
      startRound();
    });
    await p2.waitForTimeout(500);
    r.round = await p2.evaluate(() => ({ started: !!state.started, players: state.players.length }));
  } catch (e) {
    r.error = e.message.split("\n")[0];
  }
  await ctx.close();
  await startServer();
  return r;
}

await startServer();
try {
  // ------------------------------------------------------------------------
  section("Launch network: nothing leaves the origin before the first screen");
  // ------------------------------------------------------------------------
  {
    const { ctx, foreign, errors } = await context();
    const p = await ctx.newPage();
    await p.goto(`${ORIGIN}/index.html`);
    await p.waitForFunction(() => window.__firstScreen, null, { timeout: 15000 });
    const firstScreenAt = await p.evaluate(() => performance.timeOrigin + window.__firstScreen);
    await p.waitForTimeout(4000); // ensureFirebase() runs on idle (3 s timeout)
    const early = foreign.filter((f) => f.t <= firstScreenAt);
    ok(early.length === 0, "no other-origin request before the first screen", early.map((f) => f.url).join(", "));
    ok(
      foreign.some((f) => /gstatic\.com\/firebasejs/.test(f.url)),
      "Firebase is still requested later (ensureFirebase() on idle)",
      `${foreign.length} other-origin requests after the first screen`
    );
    ok(errors.length === 0, "launch: no page errors", errors[0] || "");
    await ctx.close();
  }

  // ------------------------------------------------------------------------
  section("Airplane mode: server stopped, the app opens and a round starts");
  // ------------------------------------------------------------------------
  for (const path of ["/", "/index.html"]) {
    const r = await airplane(2, path);
    ok(r.opens, `two launches then offline: ${path} opens`, r.error || "");
    ok(r.round?.started && r.round.players === 4, `two launches then offline: ${path} starts a round`, JSON.stringify(r.round));
    ok(r.errors.length === 0, `two launches then offline: ${path} no page errors`, r.errors[0] || "");
  }
  for (const [path, reopen] of [
    ["/", "/"],
    ["/thepress/", "/thepress/"],
    ["/thepress/", "/thepress/index.html"],
    ["/thepress/index.html", "/thepress/?from=link"],
  ]) {
    const r = await airplane(1, path, { reopen });
    const name = `one launch at ${path} then offline: ${reopen}`;
    ok(r.opens, `${name} opens`, r.error || "");
    ok(r.round?.started && r.round.players === 4, `${name} starts a round`, JSON.stringify(r.round));
    ok(r.errors.length === 0, `${name} no page errors`, r.errors[0] || "");
  }

  // ------------------------------------------------------------------------
  section("A worker update that can't fetch the app keeps the old offline copy");
  // ------------------------------------------------------------------------
  {
    const swFile = join(SITE, "thepress", "sw.js");
    const down = join(SITE, "app-down");
    const sw = readFileSync(swFile, "utf8");
    const next = sw.replace(/const CACHE_NAME = "[^"]+"/, 'const CACHE_NAME = "thepress-shell-test-next"');
    let state = null;
    const r = await airplane(2, "/thepress/", {
      beforeOffline: async (p) => {
        // A new worker is out, but the app itself won't download.
        writeFileSync(swFile, next);
        writeFileSync(down, "");
        state = await p.evaluate(async () => {
          const reg = await navigator.serviceWorker.ready;
          const seen = new Promise((done) => reg.addEventListener("updatefound", () => done(reg.installing)));
          reg.update().catch(() => {});
          const worker = await seen;
          for (let i = 0; i < 50 && !["activated", "redundant"].includes(worker.state); i++) await new Promise((r) => setTimeout(r, 100));
          return worker.state;
        });
      },
    });
    rmSync(down);
    writeFileSync(swFile, sw);
    ok(next !== sw && state === "redundant", "the new worker steps aside", `it is ${state}`);
    ok(r.opens && r.round?.started, "the app still opens offline and starts a round", r.error || JSON.stringify(r.round));
  }

  // ------------------------------------------------------------------------
  section("Updates: a changed shell is noticed and the reload is offered");
  // ------------------------------------------------------------------------
  {
    const { ctx, errors } = await context();
    const p = await ctx.newPage();
    await p.goto(`${ORIGIN}/index.html`);
    await p.waitForTimeout(1500);
    await p.reload();
    await p.waitForTimeout(1500);
    ok(await p.evaluate(() => !!navigator.serviceWorker.controller), "the worker controls the page after a reload");
    const html = readFileSync(join(SITE, "index.html"), "utf8");
    writeFileSync(join(SITE, "index.html"), html.replace("</body>", "<!-- offline-launch-update-marker -->\n</body>"));
    await p.reload();
    const toast = await p
      .waitForFunction(() => /New version ready/.test(document.body.innerText), null, { timeout: 10000 })
      .then(() => true, () => false);
    ok(toast, 'the reload after a deploy shows "New version ready"');
    await p.waitForTimeout(500);
    await p.reload();
    await p.waitForTimeout(800);
    ok(
      await p.evaluate(() => document.documentElement.outerHTML.includes("offline-launch-update-marker")),
      "the next reload serves the new shell"
    );
    ok(errors.length === 0, "update: no page errors", errors[0] || "");
    await ctx.close();
  }
} finally {
  await browser.close();
  if (server) server.kill("SIGKILL");
  rmSync(SITE, { recursive: true, force: true });
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail > 0 ? 1 : 0);
