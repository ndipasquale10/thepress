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
