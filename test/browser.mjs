/**
 * Launch Chromium for the browser tests, wherever it is installed.
 *
 * The pinned Playwright looks for its own browser build. Cloud sessions ship a
 * different preinstalled build at /opt/pw-browsers/chromium, so when the pinned
 * one is missing we fall back to it (or to CHROMIUM_PATH if set) instead of
 * making every session rediscover the path by hand.
 */
import { chromium } from "playwright";
import { existsSync } from "node:fs";

const FALLBACKS = [process.env.CHROMIUM_PATH, "/opt/pw-browsers/chromium"];

export function launchChromium(options = {}) {
  if (existsSync(chromium.executablePath())) return chromium.launch(options);
  const executablePath = FALLBACKS.find((path) => path && existsSync(path));
  return chromium.launch(executablePath ? { ...options, executablePath } : options);
}
