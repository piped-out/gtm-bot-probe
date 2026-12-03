// Runs the probe's self-declared-bot check against real browser and crawler
// user agents. Fails if any real browser is matched.
// Run test/fetch-test-data.sh once first, then: npm test
const fs = require("fs"), path = require("path");
const src = fs.readFileSync(path.join(__dirname, "..", "src", "bot-probe.js"), "utf8");
const body = src.slice(src.indexOf("  var DECLARED_NAMES ="), src.indexOf("  function collectAutomationTraces"));
const declaredBot = new Function(body + "\nreturn declaredBot;")();
const { human, bots } = require("./corpus.js")(path.join(__dirname, "..", "test-data"));
const cases = require("./cases.js");
let failed = 0;
// CrawlerDetect files these test tools under devices because they are not
// crawlers. They are automation, so matching them is right.
const NOT_HUMAN = [/ GTmetrix$/, /SlimerJS\//, /jsdom_render/];
const falseHits = human.filter(u => declaredBot(u) && !NOT_HUMAN.some(r => r.test(u)));
console.log("real browsers: " + human.length + ", wrongly matched: " + falseHits.length);
falseHits.slice(0, 20).forEach(u => console.log("  WRONG " + declaredBot(u) + " <- " + u));
failed += falseHits.length;
const caught = bots.filter(u => declaredBot(u)).length;
const nameRe = n => new RegExp("(?:^|[^a-z0-9])" + n.replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&") + "(?![a-z0-9])", "i");
const names = new Function(body + "\nreturn DECLARED_NAMES;")();
const unseen = names.filter(n => !bots.some(u => nameRe(n).test(u)) && !Object.values(cases.bots).some(u => nameRe(n).test(u)));
console.log("names: " + names.length + ", not found in any crawler sample: " + (unseen.join(", ") || "none"));
console.log("crawler list: " + bots.length + ", caught: " + caught + " (" + (100 * caught / bots.length).toFixed(1) + "%)");
for (const [k, u] of Object.entries(cases.human)) { const r = declaredBot(u); if (r) { failed++; console.log("  WRONG " + k + " -> " + r); } }
for (const [k, u] of Object.entries(cases.bots)) { const r = declaredBot(u); console.log((r ? "  ok    " : "  MISS  ") + k.padEnd(32) + (r || "")); }
console.log(failed ? "FAILED: " + failed + " real browsers matched" : "PASS: no real browser matched");
process.exit(failed ? 1 : 0);
