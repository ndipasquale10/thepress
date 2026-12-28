/**
 * Who has to look at a change. Used by `npm run cycle -- reviewers`, and kept
 * free of git and files so test/reviewers.test.mjs can check it: a reviewer
 * who is never called finds nothing, and nobody notices.
 */

// Files where nearly every line is about money, strokes or the round's state.
const MONEY_FILES = /^src\/js\/app\/(0[5-9]|1[0-4]|17|23|26|27)-/;
// Anywhere else, the changed line (or the function it is in) has to say so.
// No bare "handicap" or "money": the profile and demo screens are full of them.
const MONEY_WORDS =
  /calcMoney|fmtMoney|_myNet|netRow|settle|payment|payout|stroke(?!-|Style|Width)|hdcps\b|handicapMode|playingHandicap|courseHandicap|gameOpts|sideBets|\.(slope|rating|pars)\b/i;
const LIVE_WORDS = /\b(startRound|repeatLastRound|finishRound|serializeRound|liveCode|isLive\w*)\b/;

/**
 * Courses already in the app whose card changed in a way that moves strokes.
 * A new course can't change a round anyone has played, so it isn't listed.
 */
export function changedCards(before, after) {
  const key = (c) => [c.name, c.city, c.state].join("|");
  const card = ({ pars, hdcps, tees }) => JSON.stringify([pars, hdcps, tees]);
  const now = new Map(after.map((c) => [key(c), c]));
  // A renamed or removed course counts: its old key has no card any more.
  return before.filter((c) => !now.has(key(c)) || card(now.get(key(c))) !== card(c)).map((c) => c.name);
}

/**
 * @param files  changed paths
 * @param diff   `git diff -U0` of src/js: changed lines, and "@@ … @@ function" headers
 * @param cards  names from changedCards()
 * @returns [reviewer, reason][]
 */
export function whoReviews({ files, diff = "", cards = [] }) {
  const hit = (re) => files.filter((f) => re.test(f));
  const lines = diff.split("\n");
  const changed = lines.filter((l) => /^[+-](?![+-]{2} )/.test(l)).join("\n");
  const inFunctions = lines.map((l) => l.match(/^@@ .*? @@ (.*)/)?.[1]).filter(Boolean).join("\n");

  const rows = [["code-reviewer", "every change"]];
  const add = (who, found, why) => {
    if (found.length) rows.push([who, `${why}: ${found.slice(0, 4).join(", ")}${found.length > 4 ? ", …" : ""}`]);
  };

  const money = hit(MONEY_FILES);
  const word = `${changed}\n${inFunctions}`.match(MONEY_WORDS)?.[0];
  if (!money.length && word) money.push(`"${word}" in the diff`);
  if (cards.length) money.push(`course card changed (${cards.slice(0, 3).join(", ")}${cards.length > 3 ? ", …" : ""})`);
  add("money-auditor", money, "money, strokes or round state");

  add("qa-tester", hit(/^(index\.html|sw\.js|manifest\.json)$/), "the app changed");

  const live = hit(/^(src\/js\/cloud\/|firestore\.rules)/);
  if (LIVE_WORDS.test(changed)) live.push("round start/finish or live state in the diff");
  add("live-rounds-specialist", live, "live rounds or the stored round");

  const look = hit(/^src\/css\//);
  if (/<\/?[a-z]+[ >]|class(Name|List)/.test(changed)) look.push("markup in the diff");
  add("design-reviewer", look, "looks");

  add("speed-guardian", hit(/^(sw\.js|manifest\.json|src\/js\/boot\/|src\/css\/01-fonts)/), "launch, offline or updates");
  return rows;
}
