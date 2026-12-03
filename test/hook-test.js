// Checks the tag works without Tag Manager: loaded with a plain <script src>,
// it sends its result as a "botprobe" event on window, the same values reach
// the dataLayer, and __botProbe.latest() returns them for late listeners.
// Usage: npm run test:hook [-- --no-sandbox]
const fs = require("fs"), path = require("path"), http = require("http");
const assert = require("assert");
const puppeteer = require("puppeteer");

const TAG = fs.readFileSync(path.join(__dirname, "..", "dist", "bot-probe.min.js"), "utf8");
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>hook</title>
<script>window.seen = []; addEventListener("botprobe", function (e) { seen.push(e.detail); });</script>
<script src="/bot-probe.min.js" async></script>
</head><body><h1>No Tag Manager here</h1></body></html>`;

(async () => {
  const server = http.createServer((req, res) => {
    if (req.url === "/bot-probe.min.js") { res.setHeader("content-type", "text/javascript"); return res.end(TAG); }
    res.setHeader("content-type", "text/html");
    res.end(PAGE);
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const browser = await puppeteer.launch({ args: process.argv.includes("--no-sandbox") ? ["--no-sandbox"] : [] });
  try {
    const page = await browser.newPage();
    await page.goto("http://127.0.0.1:" + server.address().port + "/", { waitUntil: "load" });
    await page.waitForFunction(() => window.seen.length > 0, { timeout: 10000 });

    const got = await page.evaluate(() => {
      const first = window.seen[0];
      const pushed = window.dataLayer.filter(d => d.event === "bot_probe");
      first.bot_probe_verdict = "changed by a listener";
      return { first: Object.assign({}, window.seen[0]), pushed, latest: window.__botProbe.latest(), count: window.seen.length };
    });

    const keys = ["bot_probe_id", "bot_probe_verdict", "bot_probe_gpu_bucket", "bot_probe_declared_bot",
      "bot_probe_fingerprint_flags", "bot_probe_behaviour_flags"];
    assert.deepStrictEqual(Object.keys(got.latest).sort(), keys.slice().sort(), "latest() has the six result fields");
    assert.strictEqual(got.pushed.length, got.count, "one dataLayer event per window event");
    const lastPushed = Object.assign({}, got.pushed[got.pushed.length - 1]);
    delete lastPushed.event;
    assert.deepStrictEqual(got.latest, lastPushed, "latest() matches the last dataLayer event");
    assert.notStrictEqual(got.latest.bot_probe_verdict, "changed by a listener", "a listener can't change what others see");
    console.log("ok: verdict " + got.latest.bot_probe_verdict + " reached the window event, the dataLayer and latest()");
  } finally {
    await browser.close();
    server.close();
  }
})().catch(e => { console.error(e.message); process.exit(1); });
