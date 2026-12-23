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
