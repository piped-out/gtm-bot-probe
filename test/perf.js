// Measures how much main-thread time the built tag uses, with Chrome's CPU
// slowed down to phone speed. Times every callback the tag runs: its
// start-up, its idle-time checks, its saves and its event handlers.
// Usage: npm run perf [-- --headed] [-- --slowdown 4] [-- --runs 5] [-- --csp]
// Add --no-sandbox on Linux machines that block Chrome's sandbox (Ubuntu
// 23.10+); the test only loads its own local page.
const fs = require("fs"), path = require("path"), http = require("http");
const puppeteer = require("puppeteer");

const arg = (name, dflt) => { const i = process.argv.indexOf("--" + name); return i < 0 ? dflt : process.argv[i + 1]; };
const HEADED = process.argv.includes("--headed");
const NO_SANDBOX = process.argv.includes("--no-sandbox");
// A Content Security Policy that blocks blob: workers, to time the graphics
// check's on-page fallback.
const CSP = process.argv.includes("--csp");
const SLOWDOWN = Number(arg("slowdown", 4));
const RUNS = Number(arg("runs", 5));
const TAG = fs.readFileSync(path.join(__dirname, "..", "dist", "bot-probe.min.js"), "utf8");

// A plain article page, so layout and scrolling are realistic. Start-up is
// timed inside the tag's own script: after any script that runs for a while,
// Chrome draws the page for the first time, and that isn't the tag's work.
const para = "<p>" + "Analytics teams want to know which visits are people. ".repeat(12) + "</p>";
const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>perf</title></head><body>
<h1>Test article</h1>${para.repeat(40)}
<input id="q" placeholder="search"> <button id="go">Go</button>
<script>window.__t0 = performance.now();</script>
<script>${TAG};window.__startup = performance.now() - window.__t0;</script>
</body></html>`;

// Runs before the page: wraps timers, idle callbacks and listeners so each
// callback's duration is recorded. The page has no other scripts, so every
// callback is the tag's.
function instrument() {
  const log = (window.__perf = []);
  const timed = (kind, fn) => function () {
    const t = performance.now();
    try { return fn.apply(this, arguments); } finally { log.push([kind, performance.now() - t]); }
  };
  const ric = window.requestIdleCallback;
  if (ric) window.requestIdleCallback = (fn, o) => ric.call(window, timed("idle", fn), o);
  const st = window.setTimeout;
  window.setTimeout = (fn, ms) => st.call(window, typeof fn === "function" ? timed("timer", fn) : fn, ms);
  const ael = EventTarget.prototype.addEventListener;
  EventTarget.prototype.addEventListener = function (type, fn, o) {
    return ael.call(this, type, typeof fn === "function" ? timed("event:" + type, fn) : fn, o);
  };
}

async function newTab(browser) {
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 800 });
  await page.evaluateOnNewDocument(instrument);
  await page.emulateCPUThrottling(SLOWDOWN);
  return page;
}

async function visit(page, url) {
  await page.goto(url, { waitUntil: "load" });
  await new Promise(r => setTimeout(r, 1500)); // idle-time checks run after load

  // Behave like a reader: mouse strokes, wheel scrolls, a click and typing.
  for (let i = 0; i < 15; i++) await page.mouse.move(100 + 50 * i, 200 + 20 * (i % 5), { steps: 15 });
  for (let i = 0; i < 10; i++) { await page.mouse.wheel({ deltaY: 300 }); await new Promise(r => setTimeout(r, 80)); }
  await page.evaluate(() => document.getElementById("q").scrollIntoView({ block: "center" }));
  await page.click("#q");
  await page.keyboard.type("bot detection", { delay: 60 });
  await page.click("#go");
  await new Promise(r => setTimeout(r, 3000)); // let the throttled save run

  return page.evaluate(() => ({ startup: window.__startup, log: window.__perf }));
}

const stats = xs => {
  const s = [...xs].sort((a, b) => a - b);
  return { n: s.length, median: s[Math.floor(s.length / 2)], max: s[s.length - 1], total: s.reduce((a, b) => a + b, 0) };
};
const ms = x => x.toFixed(2) + " ms";

(async () => {
  const server = http.createServer((req, res) => { res.setHeader("content-type", "text/html"); if (CSP) res.setHeader("content-security-policy", "script-src 'unsafe-inline'"); res.end(PAGE); });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const url = "http://127.0.0.1:" + server.address().port + "/";

  const runs = [];
  for (let i = 0; i < RUNS; i++) {
    // A fresh browser each run, so the first-page graphics check is included.
    // The second page view is in the same tab, as when a visitor clicks
    // through, so it reuses the device details.
    const browser = await puppeteer.launch({ headless: !HEADED, args: NO_SANDBOX ? ["--no-sandbox"] : [] });
    const page = await newTab(browser);
    runs.push({ first: await visit(page, url), second: await visit(page, url + "?page=2") });
    await browser.close();
  }
  server.close();

  if (process.argv.includes("--sequence")) for (const r of runs) for (const v of [r.first, r.second]) console.log("startup=" + v.startup.toFixed(1) + " " + v.log.filter(x => x[0] !== "event:mousemove").map(x => x[0].replace("event:", "") + "=" + x[1].toFixed(1)).join(" "));
  const byKind = {};
  for (const r of runs) for (const v of [r.first, r.second]) for (const [k, d] of v.log) (byKind[k] = byKind[k] || []).push(d);
  console.log("Chrome " + (HEADED ? "headed" : "headless") + ", CPU slowed " + SLOWDOWN + "x, " + RUNS + " runs x 2 page views" + (CSP ? ", workers blocked" : "") + "\n");
  console.log("start-up (tag script runs)     median " + ms(stats(runs.flatMap(r => [r.first.startup, r.second.startup])).median) +
    ", max " + ms(stats(runs.flatMap(r => [r.first.startup, r.second.startup])).max));
  const total = v => v.startup + v.log.reduce((a, x) => a + x[1], 0);
  console.log("total, 1st page in a tab       median " + ms(stats(runs.map(r => total(r.first))).median));
  console.log("total, later pages in the tab  median " + ms(stats(runs.map(r => total(r.second))).median));
  const idleFirst = stats(runs.flatMap(r => r.first.log.filter(x => x[0] === "idle").map(x => x[1])));
  const idleSecond = stats(runs.flatMap(r => r.second.log.filter(x => x[0] === "idle").map(x => x[1])));
  console.log("idle-time work, 1st page       median " + ms(idleFirst.median) + ", max " + ms(idleFirst.max));
  console.log("idle-time work, later pages    median " + ms(idleSecond.median) + ", max " + ms(idleSecond.max));
  for (const k of Object.keys(byKind).filter(k => k !== "idle").sort()) {
    const s = stats(byKind[k]);
    console.log((k + " (" + s.n + " calls)").padEnd(31) + "median " + ms(s.median) + ", max " + ms(s.max) + ", per page view " + ms(s.total / (RUNS * 2)));
  }
  const perView = runs.flatMap(r => [r.first, r.second]).map(v => v.startup + v.log.reduce((a, x) => a + x[1], 0));
  const pv = stats(perView);
  console.log("\ntotal tag time per page view   median " + ms(pv.median) + ", max " + ms(pv.max));
  const longest = Math.max(...runs.flatMap(r => [r.first, r.second]).flatMap(v => [v.startup, ...v.log.map(x => x[1])]));
  console.log("longest single block           " + ms(longest) + "  (50 ms or more counts as a long task)");
})().catch(e => { console.error(e); process.exit(1); });
