#!/usr/bin/env node
/**
 * The Lead's bookkeeping for one improvement cycle, so the Lead spends its
 * attention on judgement and never has to read the whole backlog.
 *
 *   npm run cycle                              start: notebook worktree, PR states, the queue
 *   npm run cycle -- item B-014                print one backlog item in full
 *   npm run cycle -- file <items.md>           file new items, giving each the next free ID
 *   npm run cycle -- status B-014 "In progress"
 *   npm run cycle -- reviewers                 who has to look at the current change
 *
 * All backlog reads and writes happen in the notebook worktree (../notebook, or
 * $NOTEBOOK). Nothing here commits, pushes or talks to anyone: it only edits
 * docs/backlog.md there.
 *
 * An items file holds one or more blocks that start with
 *   ### B-NEW · <title> — score <n>
 * and contain a "- **Status**:" line.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { changedCards, whoReviews } from "./reviewers.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const NOTES = resolve(process.env.NOTEBOOK || resolve(ROOT, "../notebook"));
const BACKLOG = resolve(NOTES, "docs/backlog.md");
const LOG = resolve(NOTES, "docs/agent-log.md");
const REPO = "ndipasquale10/thepress";

const git = (...args) => execFileSync("git", args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 26 }).trim();
const gh = (path) => JSON.parse(execFileSync("gh", ["api", `repos/${REPO}/${path}`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 26 }));
const stop = (message) => {
  console.error(`cycle: ${message}`);
  process.exit(1);
};
const reason = (e) => String(e.stderr || e.message).trim().split("\n").slice(0, 3).join(" ");

// --- the backlog file -----------------------------------------------------
function readBacklog() {
  if (!existsSync(BACKLOG)) stop(`no notebook at ${NOTES}: run "npm run cycle" first`);
  const text = readFileSync(BACKLOG, "utf8");
  const items = [];
  const heads = [...text.matchAll(/^(###? ).*$/gm)];
  let section = "";
  heads.forEach((head, i) => {
    if (head[1] === "## ") return (section = head[0].slice(3).trim());
    const block = text.slice(head.index, heads[i + 1]?.index ?? text.length);
    const m = head[0].match(/^### (B-\d+) · (.*?)(?: — score ([\d.]+))?\s*$/);
    if (!m) return;
    const status = block.match(/^- \*\*Status\*\*: *(.*)$/m)?.[1] || "";
    items.push({ id: m[1], title: m[2], score: Number(m[3] || 0), status, section, block });
  });
  return { text, items };
}

function find(items, id) {
  const hits = items.filter((it) => it.id === String(id).toUpperCase());
  if (hits.length !== 1) stop(`${hits.length || "no"} items called ${id}`);
  return hits[0];
}

/** Rewrite an item's status line; a shipped item moves under "## Shipped". */
function setStatus(id, status) {
  const { text, items } = readBacklog();
  const item = find(items, id);
  if (!/^- \*\*Status\*\*:/m.test(item.block)) stop(`${item.id} has no "- **Status**:" line`);
  // A function, so a "$1.50" in the text isn't read as a match group.
  const block = item.block.replace(/^- \*\*Status\*\*:.*$/m, () => `- **Status**: ${status}`);
  let next = text.replace(item.block, () => block);
  if (/^Shipped/.test(status) && item.section !== "Shipped") {
    if (!/^## Shipped$/m.test(text)) stop('the backlog has no "## Shipped" section');
    next = text.replace(item.block, () => "").replace(/^## Shipped\n+/m, () => `## Shipped\n\n${block.trimEnd()}\n\n`);
  }
  writeFileSync(BACKLOG, next);
}

const nextId = (items) => `B-${String(Math.max(0, ...items.map((it) => +it.id.slice(2))) + 1).padStart(3, "0")}`;

function fileItems(path) {
  if (!path) stop("which file? npm run cycle -- file <items.md>");
  const blocks = readFileSync(resolve(process.env.INIT_CWD || process.cwd(), path), "utf8").split(/^(?=### )/m).filter((b) => b.startsWith("### "));
  if (!blocks.length) return console.log("No items in that file.");
  // Check every block first, so a bad one doesn't leave half of them filed.
  for (const b of blocks) {
    const head = b.split("\n")[0];
    if (!/^### B-NEW · .+ — score [\d.]+\s*$/.test(head)) stop(`bad heading, want "### B-NEW · <title> — score <n>": ${head}`);
    if (!/^- \*\*Status\*\*: *\S/m.test(b)) stop(`no "- **Status**:" line in: ${head}`);
    if (/^## /m.test(b)) stop(`a "## " heading inside: ${head}`);
  }
  for (const b of blocks) {
    const { text, items } = readBacklog();
    const id = nextId(items);
    const section = /^- \*\*Status\*\*: *Needs decision/m.test(b) ? "Needs decision" : "Ready";
    const at = text.search(new RegExp(`^## ${section}$`, "m"));
    if (at < 0) stop(`the backlog has no "## ${section}" section`);
    const end = text.slice(at + 3).search(/^## /m);
    const cut = end < 0 ? text.length : at + 3 + end;
    writeFileSync(BACKLOG, `${text.slice(0, cut).trimEnd()}\n\n${b.replace("B-NEW", () => id).trimEnd()}\n\n${text.slice(cut)}`);
    console.log(`${id} filed under ${section}: ${b.split("\n")[0].slice(12)}`);
  }
}

// --- who reviews what -----------------------------------------------------
function reviewers() {
  const files = [
    ...git("diff", "--name-only", "origin/main").split("\n"),
    ...git("ls-files", "--others", "--exclude-standard").split("\n"),
  ].filter(Boolean);
  if (!files.length) return console.log("No change against origin/main.");
  const hit = (re) => files.filter((f) => re.test(f));
  const courses = "data/courses.json";
  const cards = files.includes(courses)
    ? changedCards(JSON.parse(git("show", `origin/main:${courses}`)), JSON.parse(readFileSync(resolve(ROOT, courses), "utf8")))
    : [];
  const rows = whoReviews({ files, diff: git("diff", "-U0", "origin/main", "--", "src/js"), cards });
  for (const [who, why] of rows) console.log(`${who.padEnd(23)} ${why}`);
  const notebook = hit(/^(docs\/(backlog|agent-log|perf-baseline|whats-new)\.md|CHANGELOG\.md|\.claude\/)/);
  if (notebook.length) console.log(`\nWARNING: notebook files don't belong in an item PR: ${notebook.join(", ")}`);
  console.log("\nPaths can't show everything: add a reviewer when the change could reach their area another way.");
}

// --- the start of a cycle -------------------------------------------------
function start() {
  try {
    git("fetch", "-q", "origin", "main");
  } catch (e) {
    stop(`can't fetch main: ${reason(e)}`);
  }
  // A session that can't push has nowhere to put its work: find out now.
  try {
    git("push", "--dry-run", "-q", "origin", "origin/main:refs/heads/agents/push-check");
  } catch (e) {
    stop(`this session can't push, so nothing could ship. Tell the owner and stop. ${reason(e)}`);
  }
  let open;
  try {
    open = gh("pulls?state=open&per_page=100").filter((p) => p.title.startsWith("[agents]"));
  } catch (e) {
    stop(`can't list pull requests: ${reason(e)}`);
  }
  const isNotebook = (p) => /^\[agents\] Notebook/i.test(p.title);
  const isSmall = (p) => /^\[agents\] Small fixes/i.test(p.title);
  const notebook = open.find(isNotebook);

  if (!existsSync(NOTES)) {
    if (notebook) {
      git("fetch", "-q", "origin", `+refs/heads/${notebook.head.ref}:refs/remotes/origin/${notebook.head.ref}`);
      git("worktree", "add", "-q", "-B", notebook.head.ref, NOTES, `origin/${notebook.head.ref}`);
    } else {
      // A new name each time: the last notebook's branch may still exist on
      // GitHub with merged history, and pushing over that needs force.
      git("worktree", "add", "-q", "--no-track", "-b", `agents/notebook-${new Date().toISOString().slice(0, 16).replace(":", "")}`, NOTES, "origin/main");
    }
  }
  const branch = execFileSync("git", ["branch", "--show-current"], { cwd: NOTES, encoding: "utf8" }).trim();
  console.log(`NOTEBOOK  ${NOTES} on ${branch} · ${notebook ? `PR #${notebook.number} is open: push to it` : "no open notebook PR: open one at the end"}`);

  // Statuses follow GitHub, not what the last cycle hoped for.
  for (const it of readBacklog().items) {
    const n = it.status.match(/^In review \(PR #(\d+)\)/)?.[1];
    if (!n) continue;
    try {
      const pr = gh(`pulls/${n}`);
      if (pr.merged_at) setStatus(it.id, `Shipped (PR #${n})`);
      else if (pr.state === "closed") setStatus(it.id, `Ready (PR #${n} was closed without merging: read why before building)`);
      else continue;
      console.log(`UPDATED   ${it.id} -> ${pr.merged_at ? "Shipped" : "Ready"}: PR #${n} was ${pr.merged_at ? "merged" : "closed"}`);
    } catch (e) {
      console.log(`UNKNOWN   ${it.id}: can't read PR #${n}: ${reason(e)}`);
    }
  }

  const oldestFirst = (a, b) => a.number - b.number;
  const waiting = open.filter((p) => !isNotebook(p) && !isSmall(p)).sort(oldestFirst);
  const small = open.filter(isSmall).sort(oldestFirst);
  console.log(`\nOPEN ITEM PRs: ${waiting.length || "none"}${waiting.length >= 2 ? " · 2 or more: start no new work except an Owner's pick" : ""}`);
  const show = (p) => {
    // GitHub works mergeability out on request, so the first answer is often null.
    let pr = gh(`pulls/${p.number}`);
    for (let i = 0; pr.mergeable === null && i < 5; i++) {
      execFileSync("sleep", ["2"]);
      pr = gh(`pulls/${p.number}`);
    }
    const checks = gh(`commits/${pr.head.sha}/check-runs?per_page=100`).check_runs;
    const bad = checks.filter((c) => ["failure", "timed_out", "cancelled", "action_required"].includes(c.conclusion)).map((c) => c.name);
    const running = checks.some((c) => c.status !== "completed");
    const merge = pr.mergeable === null ? "mergeability unknown" : pr.mergeable ? "merges cleanly" : "CONFLICT: repair it first";
    console.log(`  #${p.number} ${p.title}\n     ${p.head.ref} · ${merge} · CI ${bad.length ? `FAILING (${bad.join(", ")})` : running ? "running" : checks.length ? "green" : "has not run"} · ${pr.comments + pr.review_comments} comments`);
  };
  waiting.forEach(show);
  console.log(`\nSMALL-FIX PR: ${small.length ? "open, so no small fixes this week" : "none open"}`);
  small.forEach(show);

  const { items } = readBacklog();
  const ready = items.filter((it) => /^(Ready|In progress)/.test(it.status));
  const rank = (it) => (/Owner's pick/i.test(it.status) ? 2 : it.title.startsWith("Bug") ? 1 : 0);
  ready.sort((a, b) => rank(b) - rank(a) || b.score - a.score);
  console.log(`\nQUEUE · ${ready.length} ready · next free ID ${nextId(items)}\nOwner's pick first, then bugs, then the rest, each by score. A bug that makes money wrong beats one that doesn't: you judge that.`);
  for (const it of ready) console.log(`  ${it.id} ${String(it.score).padStart(4)}  ${it.title}${/^Ready$/.test(it.status) ? "" : `  [${it.status}]`}`);

  // By score alone: a small fix waits behind every bug in the queue above.
  const tiny = ready.filter((it) => /^Ready\b/.test(it.status) && /^- \*\*Size\*\*: *XS\b/m.test(it.block)).sort((a, b) => b.score - a.score);
  console.log(`\nSMALL-FIX CANDIDATES · ${tiny.length} extra small\nOnly those that can't change money, strokes, live rounds or saved rounds: read the item to judge that.`);
  for (const it of tiny) console.log(`  ${it.id} ${String(it.score).padStart(4)}  ${it.title}`);

  const entries = readFileSync(LOG, "utf8").split(/^(?=## \d{4}-)/m).slice(1);
  console.log(`\nLAST 3 LOG ENTRIES\n\n${entries.slice(-3).join("").trimEnd()}`);
}

const [command = "start", ...rest] = process.argv.slice(2);
if (command === "start") start();
else if (command === "item") console.log(find(readBacklog().items, rest[0]).block.trimEnd());
else if (command === "file") fileItems(rest[0]);
else if (command === "status") {
  if (!rest[1]) stop('what status? npm run cycle -- status B-014 "In progress"');
  setStatus(rest[0], rest.slice(1).join(" "));
  console.log(`${rest[0]}: ${rest.slice(1).join(" ")}`);
} else if (command === "reviewers") reviewers();
else stop(`unknown command "${command}"; expected item, file, status or reviewers`);
