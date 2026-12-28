/**
 * Does the right reviewer get called? A change to a course's slope and one to
 * the Settle screen both used to reach the owner without the money auditor.
 */
import assert from "node:assert/strict";
import { changedCards, whoReviews } from "../scripts/reviewers.mjs";

let passed = 0;
const check = (name, change, want) => {
  const got = whoReviews({ ...change, files: ["index.html", ...change.files] }).map(([who]) => who);
  assert.deepEqual(got.sort(), ["code-reviewer", "qa-tester", ...want].sort(), name);
  passed++;
};
const SCREENS = "src/js/app/15-screens.js";

check("a game file", { files: ["src/js/app/12-games.js"] }, ["money-auditor"]);
check("an existing course's card", { files: ["data/courses.json"], cards: ["Arrowhead"] }, ["money-auditor"]);
check("only a new course", { files: ["data/courses.json"] }, []);
check("inside the Settle screen, no money word on the line", { files: [SCREENS], diff: "@@ -780 +780 @@ function renderSettle() {\n-  const a = 1;\n+  const a = 2;" }, ["money-auditor"]);
check("a money call on another screen", { files: [SCREENS], diff: "@@ -10 +10 @@ function renderHome() {\n+  x = calcMoney();" }, ["money-auditor"]);
check("the course editor's slope", { files: ["src/js/app/20-course-search-and-navigation.js"], diff: "+  tee.slope = +v;" }, ["money-auditor"]);
check("strokes sent to other phones", { files: ["src/js/cloud/02-live-rounds.js"], diff: "+  handicapMode: state.handicapMode," }, ["money-auditor", "live-rounds-specialist"]);
check("a screen change that isn't about money", { files: [SCREENS], diff: "@@ -10 +10 @@ function renderHome() {\n-  title = a;\n+  title = b;" }, []);
check("an icon's stroke is not a handicap stroke", { files: ["src/js/app/01-icons-and-actions.js"], diff: '+  <svg stroke-width="2">' }, ["design-reviewer"]);
check("styles only", { files: ["src/css/03-app.css"] }, ["design-reviewer"]);
check("the worker", { files: ["sw.js"] }, ["speed-guardian"]);
check("security rules", { files: ["firestore.rules"] }, ["live-rounds-specialist"]);

const A = { name: "A", city: "X", state: "CO", pars: [4], hdcps: [1], tees: [{ name: "Blue", rating: 72, slope: 130 }] };
const cards = (after) => changedCards([A], after);
assert.deepEqual(cards([A, { ...A, name: "New" }]), [], "adding a course changes no existing card");
assert.deepEqual(cards([{ ...A, website: "x" }]), [], "a field that isn't on the card");
assert.deepEqual(cards([{ ...A, tees: [{ ...A.tees[0], slope: 113 }] }]), ["A"], "slope");
assert.deepEqual(cards([{ ...A, pars: [5] }]), ["A"], "par");
assert.deepEqual(cards([{ ...A, hdcps: [2] }]), ["A"], "stroke index");
assert.deepEqual(cards([]), ["A"], "removed or renamed");
passed += 6;

console.log(`${passed} passed, 0 failed`);
