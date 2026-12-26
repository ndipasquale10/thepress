/**
 * Launch speed and size of this change against main, measured side by side.
 *
 *   npm run perf                 this working tree vs origin/main
 *   npm run perf -- <git ref>    vs any other ref
 *   LOADS=15 npm run perf        more loads per side (default 9)
 *
 * Launch numbers swing 30-40% between cloud sessions on identical code, so a
 * number from last week cannot judge today's change. Here both versions load
 * alternately in one browser on one machine, and the base is also compared
 * with itself (its odd loads against its even ones): a difference no bigger
 * than that is noise, and the verdict says so.
 *
 * Definitions match docs/perf-baseline.md: 390x844, 4x CPU throttling, cold
 * loads (a new context each time), "interactive" = end of the last long task
 * before the first second without one, counted from the first screen.
 *
 * Reports only; it always exits 0 when it could measure. Run it alone, never
 * during `npm run gate`.
 */
import { launchChromium } from "./browser.mjs";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const REF = process.argv[2] || "origin/main";
const LOADS = Number(process.env.LOADS || 9);
const TYPES = { html: "text/html", js: "text/javascript", json: "application/json", png: "image/png" };

const readers = {
  base: (file) => execFileSync("git", ["show", `${REF}:${file}`], { cwd: ROOT, maxBuffer: 1e8, stdio: "pipe" }),
  change: (file) => readFileSync(resolve(ROOT, file)),
};

/** Serve one version from memory, so neither the repo nor a worktree is touched. */
async function serve(read) {
  const cache = new Map();
  const server = createServer((req, res) => {
    const file = new URL(req.url, "http://x").pathname.slice(1) || "index.html";
    try {
      if (!cache.has(file)) cache.set(file, read(file));
      res.writeHead(200, { "content-type": TYPES[file.split(".").pop()] || "application/octet-stream" });
      res.end(cache.get(file));
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return { server, origin: `http://127.0.0.1:${server.address().port}` };
}

const OBSERVE = () => {
  window.__tasks = [];
  new PerformanceObserver((list) => {
    for (const task of list.getEntries()) window.__tasks.push([task.startTime, task.startTime + task.duration]);
  }).observe({ type: "longtask", buffered: true });
  const poll = () => {
    const home = document.getElementById("home-screen");
    if (home && !home.classList.contains("hidden") && home.offsetParent !== null) window.__first = performance.now();
    else requestAnimationFrame(poll);
  };
  requestAnimationFrame(poll);
};

async function coldLoad(browser, origin) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await ctx.route("**/*", (r) => (new URL(r.request().url()).origin === origin ? r.continue() : r.abort()));
  await ctx.addInitScript(() => localStorage.setItem("onboarded", "1"));
  await ctx.addInitScript(OBSERVE);
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await page.goto(`${origin}/index.html`);
  await page.waitForFunction(() => window.__first, null, { timeout: 30000 });
  await page.waitForTimeout(2000);
  const result = await page.evaluate(() => {
    let interactive = window.__first;
    for (const [start, end] of window.__tasks.sort((a, b) => a[0] - b[0])) {
      if (start - interactive >= 1000) break;
      interactive = Math.max(interactive, end);
    }
    return { firstScreen: window.__first, interactive };
  });
  await ctx.close();
  return result;
}

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};
const percent = (from, to) => ((to - from) / from) * 100;
const signed = (n, digits = 0) => (n >= 0 ? "+" : "") + n.toFixed(digits);

const html = { base: readers.base("index.html"), change: readers.change("index.html") };
const served = { base: await serve(readers.base), change: await serve(readers.change) };
const browser = await launchChromium();
const loads = { base: [], change: [] };
try {
  await coldLoad(browser, served.base.origin); // warm the browser itself; not counted
  for (let i = 0; i < LOADS; i++) {
    // Swap who goes first, so a machine that slows down hurts both alike.
    for (const side of i % 2 ? ["change", "base"] : ["base", "change"]) {
      loads[side].push(await coldLoad(browser, served[side].origin));
    }
  }
} finally {
  await browser.close();
  served.base.server.close();
  served.change.server.close();
}

const kb = html.change.length - html.base.length;
console.log(`base = ${REF} (${execFileSync("git", ["rev-parse", "--short", REF], { cwd: ROOT }).toString().trim()}), ${LOADS} cold loads each, alternating\n`);
console.log(`index.html    ${html.base.length} -> ${html.change.length} bytes (${signed(kb)})`);
console.log(`  gzipped     ${gzipSync(html.base).length} -> ${gzipSync(html.change).length} bytes`);
let noise = 0;
for (const metric of ["firstScreen", "interactive"]) {
  const base = loads.base.map((load) => load[metric]);
  const change = loads.change.map((load) => load[metric]);
  const [odd, even] = [1, 0].map((rest) => median(base.filter((_, i) => i % 2 === rest)));
  noise = Math.abs(percent(even, odd));
  console.log(
    `${metric.padEnd(13)} ${median(base).toFixed(0)} -> ${median(change).toFixed(0)} ms ` +
      `(${signed(percent(median(base), median(change)), 1)}%; base against itself ${noise.toFixed(1)}%)`
  );
}
const slower = percent(median(loads.base.map((l) => l.interactive)), median(loads.change.map((l) => l.interactive)));
console.log(
  `\nSize:   ${kb > 10240 ? "OVER the 10 KB budget" : "within the 10 KB budget"}` +
    `\nLaunch: ${slower <= 5 ? "within the 5% budget" : slower <= noise ? "over 5% but inside this run's noise: rerun with LOADS=15" : "OVER the 5% budget and above this run's noise"}`
);
