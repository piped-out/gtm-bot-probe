// Loads the real-browser and crawler test sets that
// test/fetch-test-data.sh downloads into test-data/.
const fs = require("fs"), path = require("path");
module.exports = function load(dir) {
  const human = new Set(JSON.parse(fs.readFileSync(path.join(dir, "user-agents/package/dist/user-agents.json"))).map(x => x.userAgent));
  const yamlList = f => fs.readFileSync(path.join(dir, "isbot", f), "utf8").split("\n").filter(l => /^\s+- /.test(l)).map(l => l.replace(/^\s+- /, "").replace(/^['"]|['"]$/g, "").trim());
  yamlList("browsers.yml").forEach(u => human.add(u));
  const lines = f => fs.readFileSync(path.join(dir, f), "utf8").split("\n").map(l => l.trim()).filter(Boolean);
  lines("crawler-detect/devices.txt").forEach(u => human.add(u));
  const bots = new Set(yamlList("crawlers.yml"));
  for (const f of ["matomo-org.json", "monperrus.json", "myip.ms.json", "user-agents.net.json", "kikobeats.json", "stephenafamo.json", "ua-parser-js.json"]) {
    JSON.parse(fs.readFileSync(path.join(dir, "isbot", f))).forEach(u => bots.add(u));
  }
  lines("crawler-detect/crawlers.txt").forEach(u => bots.add(u));
  for (const u of human) bots.delete(u);
  return { human: [...human], bots: [...bots] };
};
