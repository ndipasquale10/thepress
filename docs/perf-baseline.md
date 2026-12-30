# Performance baseline

Weekly speed and offline numbers, kept by the speed guardian
(`.claude/agents/`). Newest week first. A change is compared against the
latest row: it is blocked if it breaks airplane-mode launch, adds a
launch-path network request, breaks the update flow, or adds more than 10 KB
to `index.html` / 5% to launch time without a reason the feature justifies.

## How these are measured

- Build: `python3 scripts/build-preview.py`, then serve a copy of the repo
  root over HTTP (`python3 -m http.server`) so the service worker registers.
  The preview (demo season seeded, Firebase stripped) and the real
  `index.html` are both measured.
- Chromium via Playwright, 390×844 mobile viewport, **4× CPU throttling**
  (`Emulation.setCPUThrottlingRate`), localhost network (so these are CPU
  numbers, not network numbers). Requests to other origins are aborted and
  recorded.
- **First screen** = `#home-screen` visible. **Interactive** = end of the last
  long task before the first 1 s with no long task, counted from first screen.
  Median of 5 cold loads, each in a fresh browser context (no HTTP cache, no
  service worker).
- **Airplane mode**: do NOT rely on `context.setOffline(true)` alone. In
  Playwright it does not apply to fetches made by the service worker, so a
  shell that is not in the cache is quietly fetched from the server and the
  test passes when a real phone would fail. Stop the HTTP server (and set
  offline) before relaunching.
- **Update flow**: load until the worker controls the page, change the served
  `index.html`, reload, and wait for the "New version ready" toast.

## 2026-12-30 · commit fdb2ebb (origin/main)

Compared with last entry's c0abd5a. Shipped since: #139, #140, #141, #144,
#146. Run from the main checkout (47471aa, no diff against origin/main), on a
quiet 4-CPU machine, timings run alone.

### Size

| Item | Bytes | vs c0abd5a |
| --- | ---: | ---: |
| `index.html` total | 886,798 | +6,743 (+0.8%) |
| — gzipped (level 9) | 253,887 | +2,422 * |
| — CSS (`<style>`) | 257,044 | +1,393 |
| — JS (`<script>`) | 594,582 | +5,350 |
| — markup / other | 35,172 | 0 |
| Inline course DB (inside JS) | 54,050 (140 courses) | 0 |
| Inline fonts / images | 60,358 / 3,660 | 0 |
| Static assets | 244,708 | 0 |
| **Everything `sw.js` caches** | **1,131,506** | **+6,743** |
| `sw.js` itself (`CACHE_NAME` v10) | 6,728 | +1,212 |

\* Both sides measured by one script today (c0abd5a: 251,465; the 12-23 entry
recorded 251,733 with another compressor). `npm run perf` compresses at the
default level: 252,739 → 255,176.

### Launch (`npm run perf -- c0abd5a`, `LOADS=15`, 4× CPU, real `index.html`, first run)

Interactive equals first screen in both runs.

| Run | c0abd5a | fdb2ebb | Change | c0abd5a against itself (noise) |
| --- | ---: | ---: | ---: | ---: |
| 1 | 413 ms | 404 ms | −2.1% | 2.0% |
| 2 | 383 ms | 382 ms | −0.1% | 1.6% |

No launch-time change. The seeded preview and warm launch were not measured:
`npm run perf` does not cover them.

### Airplane mode, network, updates (`npm run test:offline`: 27 passed, 0 failed)

- **One launch with signal, then offline: PASS** (opens, round starts) at `/`,
  `/thepress/`, `/thepress/index.html` and with a query. B-014 is fixed (#144).
  Two launches then offline: PASS.
- A worker update that cannot download the app keeps the old offline copy: PASS.
- Launch network: PASS, no other-origin request before the first screen;
  Firebase is requested afterwards.
- Update flow: PASS ("New version ready", next reload serves the new shell).
- Upgrade from c0abd5a (worker v9) to fdb2ebb (v10), then offline (one-off
  check, 1 and 2 launches after the deploy): toast shown, only the v10 cache
  left, new shell served offline, no page errors.
- #144's install fetch of the shell: opened at `/`, the first launch gets it
  as a `304` (not a second download). Opened at `/index.html`, `/` is
  downloaded in full a second time, once per install.
- No page errors.

## 2026-12-23 · commit c0abd5a (origin/main)

Since 2026-12-01 the only shipped-code change is `src/js/app/12-games.js`
(B-011, Wolf half-dollar split, PR #135); `sw.js`, `data/`, CSS and the static
assets are byte-identical. Measured from a clean worktree of origin/main.

### Size

| Item | Bytes | vs 2026-12-01 |
| --- | ---: | ---: |
| `index.html` total | 880,055 | −207 (251,733 gzipped, +144) |
| — CSS (`<style>`) | 255,636 | 0 (inline fonts unchanged, 2 faces base64) |
| — JS (`<script>`) | 589,181 | −207 (all from `12-games.js`) |
| — markup / other | 35,238 | 0 |
| Inline course DB | 54,050 (140 courses) | 0 * |
| Inline fonts / images | ~60,360 / 3,660 | 0 |
| Static assets (`html2canvas`, logos, manifest) | 244,708 | 0 |
| **Everything `sw.js` caches** | **1,124,763** | **−207** (`sw.js` itself 5,516, unchanged, `CACHE_NAME` still `thepress-shell-v9`) |

\* Last week's 54,094 was measured with a different regex; re-measuring
a3f92be with this week's script gives 54,050, so the course DB did not change.
Build preview: 880,042 bytes (was 880,249).

### Launch (4× CPU, median of 5 cold loads, ms)

| Build | FCP | First screen | DCL | Interactive | Long tasks | Longest task |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Real `index.html` (first run, empty storage) | 204 | 377 | 354 | **377** (range 348–414) | 3 | 93 |
| Preview (demo season seeded) | 200 | 346 | 323 | **517** (range 510–781) | 4 | 88 |
| Preview, warm (worker-controlled repeat launch) | 112 | 262 | 228 | 262 | 1 | 83 |

These are lower than last week's (620 / 676 / 531) but that is the machine,
not the app: an earlier full run in the same session gave 556 / 818 / 290.
To separate the two, a3f92be and c0abd5a were loaded alternately (9 cold
loads each, same session):

| A/B, interactive median (range) | a3f92be | c0abd5a |
| --- | ---: | ---: |
| Real `index.html` | 421 (337–462) | 379 (344–513) |
| Preview | 566 (525–635) | 570 (466–662) |

No launch-time change between the two builds. Keep comparing changes with an
interleaved A/B like this, not against the absolute numbers in this file.

### Airplane mode

(HTTP server stopped and context set offline before relaunching.)

| Scenario | Opens offline | Round startable |
| --- | --- | --- |
| Launched **once** with signal, then offline | **FAIL** (`net::ERR_FAILED`), unchanged, B-014 | — |
| Launched twice with signal, then offline (real) | PASS (served by worker) | PASS (Skins, 4 players → scoring screen; "Offline" chip shown) |
| Launched twice with signal, then offline (preview) | PASS | PASS (same; no console errors) |

### Launch network

PASS, unchanged. No request goes to another origin before the first screen in
any of the 5 cold loads. The first one (`firebase-app-compat.js`,
www.gstatic.com) goes out 17–92 ms after the first screen. The preview makes
no requests to other origins at all.

### Update flow

PASS. With the worker in control, changing the served shell and reloading
shows "New version ready — tap to reload" 272 ms after the reload starts. The
next reload serves the new shell.

### Console errors

None from the app. The only errors are `Failed to load resource:
net::ERR_FAILED` for `firebase-app-compat.js`, which the harness aborts on
purpose. It loads after the first screen.

## 2026-12-16 · commit c0abd5a (origin/main)

Measured from a clean worktree of origin/main. App unchanged since 12-09
(dd7327a): the only change since then outside `docs/` and `.claude/` is
`scripts/gate.sh`. `node scripts/build.js --check`: `index.html` up to date.
The 2026-12-09 section is in open PR #136; deltas below compare against it.

### Size

Byte-identical to 12-09: same `index.html` and `sw.js`, same assets.

| Item | Bytes | vs 12-09 | Notes |
| --- | ---: | ---: | --- |
| `index.html` total | 880,055 | 0 | 251,733 gzipped (level 9) |
| — CSS (`<style>`) | 255,651 | 0 | includes 60,368 inline fonts (2 woff2 faces, base64) |
| — JS (`<script>`) | 589,232 | 0 | includes 54,049 inline course DB (`const COURSE_DB=…`, 140 courses) |
| — markup / other | 35,172 | 0 | |
| Inline images (`data:image`) | 3,660 | 0 | |
| `build/preview.html` | 880,590 | 0 | |
| `html2canvas.min.js` | 198,689 | 0 | |
| `logo.png` / `logo-192.png` / `logo-64.png` | 34,750 / 8,654 / 2,023 | 0 | |
| `manifest.json` | 592 | 0 | |
| **Everything `sw.js` caches** | **1,124,763** | **0** | shell + the 5 static assets (`sw.js` 5,516, `CACHE_NAME` v9) |

(Course DB was 54,033 on 12-09: same bytes, and this week the count runs to
the closing bracket of the literal.)

### Launch (4× CPU, median of 5 cold loads, ms)

Three full runs of 5 cold loads each. Run 1 started on a freshly booted VM
(load average 6.3) and is excluded. Runs 2 and 3 agree within ~5%; run 3 is
the headline.

| Build | FCP | First screen | DCL | Interactive | Long tasks | Longest task | Interactive range |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Real `index.html` (first run, empty storage) | 256 | 478 | 459 | **478** (run 2: 457) | 3 | 105 | 433–513 |
| Preview (demo season seeded) | 296 | 443 | 427 | **614** (run 2: 626) | 4 | 93 | 560–720 |
| Preview, warm (worker-controlled repeat launch) | 232 | 503 | 465 | 503 (run 2: 554) | 3 | 184 | 450–623 |

vs 12-09: real 350 → 478 (+37%), preview 515 → 614 (+19%), warm 471 → 503
(+7%). **The app is byte-identical**, so this is the host or harness, not a
regression: 12-01 → 12-09 moved −44% on a near-identical app too. Week-to-week
launch numbers from different sessions swing ±30–40%, so the 5% rule can only
be applied by measuring base and change **in the same session** (see the new
backlog item). The three weeks so far: real 620 / 350 / 478, preview
676 / 515 / 614.

### Airplane mode (HTTP server stopped + `setOffline(true)`)

| Scenario | Opens offline | Round startable |
| --- | --- | --- |
| Launched **once** with signal, then offline (`/`) | **FAIL** (`net::ERR_FAILED`), still B-014 | — |
| Launched twice with signal, then offline (`/` and `/index.html`) | PASS (served by worker) | PASS (Skins, 4 players, `state.started`; no page errors) |

Cache after one launch still holds only `thepress-shell-v9` with the 5
static assets, no shell key. **`setOffline(true)` alone (server left running)
passed the one-launch case this week**: the page opened even though the shell
is not cached. 12-09 saw it fail. So Playwright's offline switch catches this
on some runs and not others, which is the false pass 12-01 warned about. Keep
stopping the server; B-030's guard does.

### Launch network

PASS, 15/15 cold loads (5 real, 5 preview, 5 warm preview) plus the
`offline-launch.mjs` check. No other-origin request before the first screen.
Real `index.html`: first other-origin request (`firebase-app-compat.js`,
www.gstatic.com) 51–119 ms after the first screen (runs 2–3). Preview: none.

### Update flow

PASS. Worker in control after one reload. Changing the served shell and
reloading shows "New version ready — tap to reload" 353 / 460 / 509 ms after
the reload (3 runs, 4× CPU; 12-09 ~310 ms), and the next reload serves the new
shell.

### Console errors

None from the app (no `pageerror` in any run). The only console error is
`Failed to load resource: net::ERR_FAILED` for the Firebase SDK request the
harness aborts after the first screen.

### Guard

PR #136's `test/offline-launch.mjs`, run against this worktree
(`THEPRESS_ROOT`): 13 passed, 0 failed, one-launch offline reported as the
known B-014 failure.

## 2026-12-09 · commit dd7327a (branch agents/B-009-strokes-over-36)

Only app change since 2026-12-01: `src/js/app/12-games.js` (B-011, Wolf
half-dollar stakes). `node scripts/build.js --check`: `index.html` up to date.

### Size

| Item | Bytes | vs 12-01 | Notes |
| --- | ---: | ---: | --- |
| `index.html` total | 880,055 | −207 | 251,733 gzipped (level 9), +144 |
| — CSS (`<style>`) | 255,651 | +15 | includes 60,368 inline fonts (2 woff2 faces, base64) |
| — JS (`<script>`) | 589,232 | −156 | includes 54,033 inline course DB (140 courses) |
| — markup / other | 35,172 | −66 | includes 2,325 inline SVG |
| Inline fonts | 60,368 | +10 | Archivo, InstrumentSerif (already woff2) |
| Inline images (`data:image`) | 3,660 | 0 | |
| `build/preview.html` | 880,590 | | demo seed in, Firebase SDK list emptied |
| `html2canvas.min.js` | 198,689 | 0 | |
| `logo.png` / `logo-192.png` / `logo-64.png` | 34,750 / 8,654 / 2,023 | 0 | |
| `manifest.json` | 592 | 0 | |
| **Everything `sw.js` caches** | **1,124,763** | **−207** | shell + the 5 static assets (`sw.js` itself 5,516, `CACHE_NAME` v9) |

Byte splits here count whole `<style>`/`<script>` elements including tags;
the small deltas in fonts/CSS vs last week are counting method, not content.
(`build-preview.py` prints the preview size as characters — "880,042
bytes" — the file is 880,590 bytes.)

### Launch (4× CPU, median of 5 cold loads, ms)

Two full runs of 5 cold loads each; both shown, second run is the headline.

| Build | FCP | First screen | DCL | Interactive | Long tasks | Longest task | Interactive range |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Real `index.html` (first run, empty storage) | 256 | 350 | 338 | **350** (run 1: 338) | 2 | 75 | 313–563 |
| Preview (demo season seeded) | 228 | 348 | 337 | **515** (run 1: 538) | 2 | 62 | 478–545 |
| Preview, warm (worker-controlled repeat launch) | 284 | 471 | 451 | 471 (run 1: 409) | 2 | 126 | 383–500 |

vs 12-01: real interactive 620 → 350 (−44%), preview 676 → 515 (−24%), warm
531 → 471. The app barely changed (one games file, −207 bytes), so this is
the host/harness, not a speed-up: treat 12-01's launch row as noisy and
**use this week's numbers as the comparison point** for the 5% rule. Both
runs this week agree within ~10%.

### Airplane mode (HTTP server stopped + `setOffline(true)`)

| Scenario | Opens offline | Round startable |
| --- | --- | --- |
| Launched **once** with signal, then offline (`/` and `/index.html`) | **FAIL** (`net::ERR_FAILED`) — still B-014 | — |
| Launched twice with signal, then offline (`/` and `/index.html`) | PASS (served by worker) | PASS (Skins, 4 players → scoring screen; "Offline · scores still saving" chip shown; no page errors) |

Cache after one launch holds only the 5 static assets; the shell key (`/` or
`/index.html`) appears only after the second launch. Unchanged from 12-01.
This week `setOffline(true)` alone (server left running) also failed the
one-launch case, i.e. it did not quietly pass via the worker — keep stopping
the server anyway.

### Launch network

PASS, 10/10 cold loads (5 real, 5 preview). No other-origin request before
the first screen. Real `index.html`: first other-origin request is
`firebase-app-compat.js` (www.gstatic.com), 23–69 ms after the first screen.
Preview: none at all. Same-origin before first screen on a first launch:
the document, `sw.js`, then the worker's precache (manifest, 3 logos,
`html2canvas.min.js`).

### Update flow

PASS. Worker in control after one reload; changing the served shell and
reloading shows "New version ready — tap to reload" ~310 ms after the reload
(4× CPU; 12-01 noted ~120 ms, likely unthrottled timing), and the next
reload serves the new shell.

### Console errors

None from the app (no `pageerror`). Only `Failed to load resource:
net::ERR_FAILED` for (a) the Firebase SDK request the harness aborts after
the first screen, and (b) offline runs: the worker's background revalidate
of `/` or `/index.html` with the server stopped (caught in `sw.js`, by
design).

### New guard

`test/offline-launch.mjs` (added this week, not yet wired into `npm` / CI —
see B-030): serves a temp copy of the repo root over HTTP and checks launch
network, offline after two launches with the server stopped (both `/` and
`/index.html`, round starts), and the update toast. One-launch offline is
reported as a known failure until B-014 ships. 13 passed, 0 failed.

## 2026-12-01 · commit a3f92be (app identical to aba41c6)

### Size

| Item | Bytes | Notes |
| --- | ---: | --- |
| `index.html` total | 880,262 | 251,589 gzipped (level 9) |
| — CSS (`<style>`) | 255,636 | includes 60,358 inline fonts (2 faces, base64) |
| — JS (`<script>`) | 589,388 | includes 54,094 inline course DB (140 courses) |
| — markup / other | 35,238 | includes 3,535 inline SVG/data images |
| Inline fonts | 60,358 | Archivo, InstrumentSerif |
| Inline images | 3,660 | |
| `html2canvas.min.js` | 198,689 | precached, loaded only for "Save Image" |
| `logo.png` / `logo-192.png` / `logo-64.png` | 34,750 / 8,654 / 2,023 | |
| `manifest.json` | 592 | |
| **Everything `sw.js` caches** | **1,124,970** | shell + the 5 static assets (`sw.js` itself 5,516) |

Largest sources: `src/css/03-app.css` 162 KB, `10-scoring.js` 61 KB,
`01-fonts.css` 61 KB, `13-scorecard-and-results.js` 54 KB,
`15-screens.js` 50 KB, `12-games.js` 47 KB.

Launch coverage (preview, home screen): 68% of JS bytes and 90% of CSS bytes
unused. After visiting every screen and starting six game types, 73% of CSS
is still untouched.

### Launch (4× CPU, median of 5 cold loads, ms)

| Build | FCP | First screen | DCL | Interactive | Long tasks | Longest task |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Real `index.html` (first run, empty storage) | 252 | 559 | 603 | **620** | 2 | 111 |
| Preview (demo season seeded) | 244 | 425 | 438 | **676** | 3 | 169 |
| Preview, warm (worker-controlled repeat launch) | 224 | 506 | 517 | 531 | 2 | 189 |

Run-to-run spread is wide (real `index.html` interactive 457–1050 ms), so
treat a change under ~10% as noise unless it repeats.

### Airplane mode

| Scenario | Opens offline | Round startable |
| --- | --- | --- |
| Launched **once** with signal, then offline | **FAIL** (`net::ERR_FAILED`) | — |
| Launched twice with signal, then offline | PASS (served by worker) | PASS (Skins, 4 players → scorecard; "Offline" chip shown; no console errors) |

The first launch is not under the worker's control and `install` precaches
only the static assets, not the shell, so the shell is first cached on the
*second* launch. Backlog item filed.

### Launch network

PASS. Before the first screen the only request is the document itself. The
first other-origin request (`firebase-app-compat.js` from www.gstatic.com) is
made after the first screen is up (about 12 ms after, via
`requestIdleCallback`). Note: `<link rel="preconnect" href="https://www.gstatic.com">`
in the head still opens a DNS/TLS connection during launch; it is not a
request and harmless offline.

### Update flow

PASS. With the worker in control, changing the served shell and reloading
shows "New version ready — tap to reload" about 120 ms after the reload, and
the next reload serves the new shell.

### Console errors

None from the app. The only errors seen were `Failed to load resource:
net::ERR_FAILED` for the Firebase SDK request the harness deliberately
aborts (it happens after the first screen, by design).
