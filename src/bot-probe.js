/*
 * Bot / AI-agent probe.
 *
 * Collects browser fingerprint and behaviour signals, scores them in the
 * browser, and sends each new verdict as a "bot_probe" dataLayer event and
 * a "botprobe" event on window. In test mode it also keeps the last 20
 * visits in localStorage ("po_bot_probe_v1").
 *
 * Self-contained: paste the built file (dist/bot-probe.min.js) into a GTM
 * Custom HTML tag, import gtm/bot-probe-gtm-import.json, or load it on the
 * page with a <script> tag.
 *
 * Test mode: add ?botprobe=1 to the URL. Shows a panel with a small task
 * (type a code word, submit) and the verdict, so an agent can report back
 * what it scored.
 */
(function () {
  if (window.__botProbe) return;
  var STORE = "po_bot_probe_v1";
  var MAX_VISITS = 20;
  var AGENT_OVERLAY = /codex|chatgpt|openai|oai-|operator|claude|anthropic|comet|perplexity|browser-?use|agent/i;
  var T0 = performance.now();
  var TEST = /[?&]botprobe=1\b/.test(location.search);
  var LABEL = (location.search.match(/[?&]label=([\w.-]+)/) || [])[1] || "";
  var id = Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

  function now() { return Math.round(performance.now() - T0); }
  function safe(fn) { try { return fn(); } catch (e) { return "ERR:" + e.message; } }
  function native(fn) { return /\[native code\]/.test(Function.prototype.toString.call(fn)); }

  // ---------------- Fingerprint ----------------
  // The graphics card name. Creating a WebGL context is one call that can't
  // be split up, costing 10-20 ms on a slow phone and up to ~50 ms on a
  // desktop's first page while the graphics driver warms up. So it is read
  // in a background worker where the browser allows it, and on the page,
  // in its own idle period, where it doesn't:
  //   worker_blocked      the site's security policy blocks blob: workers
  //   worker_error        the browser has no OffscreenCanvas in workers
  //   no_webgl_in_worker  no WebGL in workers (some older Safari)
  //   worker_timeout      no answer within 5 seconds
  // The first three are remembered for a week (GPU_MEMO), so later pages go
  // straight to the page check, skipping the worker and the security-policy
  // report a blocked worker sends.
  var GL_OPTS = { powerPreference: "low-power", antialias: false, depth: false, stencil: false, alpha: false };
  var GL_WORKER =
    "try{var g=new OffscreenCanvas(1,1).getContext('webgl'," + JSON.stringify(GL_OPTS) + ");" +
    "if(g){var e=g.getExtension('WEBGL_debug_renderer_info');postMessage({renderer:g.getParameter(e?e.UNMASKED_RENDERER_WEBGL:g.RENDERER),vendor:g.getParameter(e?e.UNMASKED_VENDOR_WEBGL:g.VENDOR)})}" +
    "else postMessage({error:'no_webgl_in_worker'})}catch(x){postMessage({error:'worker_error'})}close()";
  var GL_TIMEOUT_MS = 5000;
  var GPU_MEMO = "po_bot_probe_gpu_v1", GPU_MEMO_MS = 7 * 24 * 3600 * 1000;
  var gpuWaiting = null;
  function gpuDone(gl) {
    fp.gl = gl;
    if (gpuWaiting) gpuWaiting();
  }
  function webglOnPage() {
    var c = document.createElement("canvas");
    c.width = c.height = 1;
    var gl = c.getContext("webgl", GL_OPTS) || c.getContext("experimental-webgl", GL_OPTS);
    if (!gl) return { renderer: null, vendor: null };
    var ext = gl.getExtension("WEBGL_debug_renderer_info");
    var out = {
      renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      vendor: ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
    };
    var lose = gl.getExtension("WEBGL_lose_context");
    if (lose) lose.loseContext();
    return out;
  }
  function gpuOnPage(reason) {
    idle(function () {
      var gl;
      try { gl = webglOnPage(); } catch (e) { gl = { renderer: null, vendor: null, error: "page_error" }; }
      gl.via = "page";
      gl.reason = reason;
      gpuDone(gl);
    });
  }
  function readGpuMemo() {
    try {
      var m = JSON.parse(localStorage.getItem(GPU_MEMO) || "null");
      return m && Date.now() - m.t < GPU_MEMO_MS ? m.reason : null;
    } catch (e) { return null; }
  }
  function startGpu() {
    var memo = readGpuMemo();
    if (memo) return gpuOnPage(memo + "_remembered");
    if (!window.Worker || !window.Blob || !window.URL || !URL.createObjectURL) return gpuOnPage("no_worker");
    var url = null, w = null, timer = null, settled = false;
    function settle(data) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (w) w.terminate();
      if (url) URL.revokeObjectURL(url);
      if (!data.error) return gpuDone({ renderer: data.renderer, vendor: data.vendor, via: "worker" });
      if (data.error !== "worker_timeout") {
        try { localStorage.setItem(GPU_MEMO, JSON.stringify({ reason: data.error, t: Date.now() })); } catch (e) { /* storage blocked */ }
      }
      gpuOnPage(data.error);
    }
    try {
      url = URL.createObjectURL(new Blob([GL_WORKER], { type: "text/javascript" }));
      w = new Worker(url);
    } catch (e) { return settle({ error: "worker_blocked" }); }
    w.addEventListener("message", function (e) { settle(e.data || { error: "worker_error" }); });
    w.addEventListener("error", function () { settle({ error: "worker_blocked" }); });
    timer = setTimeout(function () { settle({ error: "worker_timeout" }); }, GL_TIMEOUT_MS);
  }
  function automationGlobals() {
    var re = /cdc_|\$cdc|__playwright|__pw|puppeteer|selenium|webdriver|domAutomation|callPhantom|_phantom|__nightmare|Cypress|__driver|__fxdriver/i;
    var hits = [];
    Object.getOwnPropertyNames(window).forEach(function (k) { if (re.test(k)) hits.push(k); });
    Object.getOwnPropertyNames(document).forEach(function (k) { if (re.test(k)) hits.push("document." + k); });
    return hits;
  }
  // Fires when something serialises console arguments: CDP Runtime enabled
  // (automation) or DevTools open (false positive for developers).
  function cdpConsole() {
    var hit = false;
    var e = new Error("");
    Object.defineProperty(e, "stack", { configurable: false, enumerable: false, get: function () { hit = true; return ""; } });
    console.debug(e);
    return hit;
  }
  function lies() {
    var wd = Object.getOwnPropertyDescriptor(Navigator.prototype, "webdriver");
    var pl = Object.getOwnPropertyDescriptor(Navigator.prototype, "plugins");
    return {
      webdriverOwnProp: Object.prototype.hasOwnProperty.call(navigator, "webdriver"),
      webdriverGetterNative: wd && wd.get ? native(wd.get) : null,
      pluginsGetterNative: pl && pl.get ? native(pl.get) : null,
      toStringNative: native(Function.prototype.toString),
    };
  }

  // Read now: these describe the moment the page loaded and cost nothing.
  // Everything else is collected later in small idle-time chunks (see Start).
  var fp = {
    webdriver: safe(function () { return navigator.webdriver; }),
    ua: navigator.userAgent,
    platform: navigator.platform,
    hasFocus: document.hasFocus(),
    visibility: document.visibilityState,
    referrer: document.referrer,
  };
  // Device details can't change within a tab, so they are read on the tab's
  // first page and reused from sessionStorage on later pages (unless the
  // user agent changed). Automation traces and the console check describe
  // what is connected to the tab right now, so they run on every page: an
  // agent can take over a tab mid-visit.
  var DEVICE = "po_bot_probe_device_v1";
  var DEVICE_KEYS = ["languages", "screen", "outer", "inner", "dpr", "plugins", "cores", "memory", "rtt",
    "notificationPermission", "pointerFine", "maxTouchPoints", "tzOffset", "uaData", "gl", "notificationQuery"];
  var deviceFromTab = false;
  function loadDevice() {
    try { var c = JSON.parse(sessionStorage.getItem(DEVICE) || "null"); } catch (e) { c = null; }
    if (!c || c.ua !== fp.ua) return false;
    DEVICE_KEYS.forEach(function (k) { fp[k] = c.d[k]; });
    return (deviceFromTab = true);
  }
  function saveDevice() {
    var d = {};
    DEVICE_KEYS.forEach(function (k) { d[k] = fp[k]; });
    try { sessionStorage.setItem(DEVICE, JSON.stringify({ ua: fp.ua, d: d })); } catch (e) { /* storage blocked */ }
  }
  function collectScreen() {
    fp.languages = safe(function () { return navigator.languages; });
    fp.screen = { w: screen.width, h: screen.height, aw: screen.availWidth, ah: screen.availHeight };
    fp.outer = { w: outerWidth, h: outerHeight };
    fp.inner = { w: innerWidth, h: innerHeight };
    fp.dpr = devicePixelRatio;
    fp.plugins = safe(function () { return navigator.plugins.length; });
    fp.cores = navigator.hardwareConcurrency;
    fp.memory = navigator.deviceMemory;
    fp.rtt = safe(function () { return navigator.connection ? navigator.connection.rtt : null; });
  }
  function collectBrowser() {
    fp.notificationPermission = safe(function () { return Notification.permission; });
    fp.pointerFine = matchMedia("(pointer: fine)").matches;
    fp.maxTouchPoints = navigator.maxTouchPoints;
    // The offset, not the zone name: Intl's zone lookup costs ~40ms on a slow phone.
    fp.tzOffset = new Date().getTimezoneOffset();
    if (navigator.userAgentData) fp.uaData = { platform: navigator.userAgentData.platform, mobile: navigator.userAgentData.mobile };
  }
  // ---------------- Self-declared bots ----------------
  // Bots, crawlers and test tools that name themselves in the user agent.
  // Exact product names only, never short words like "bot" or "spider":
  // those match real phones (CUBOT, "M bot 60", OSCAL "Spider 8"). A name
  // matches only as a whole word, so "Slack/" (the desktop app) is not
  // "Slackbot". HeadlessChrome has its own flag. No match means "nothing
  // declared", not "human".
  var DECLARED_NAMES = [
    // search engines
    "Googlebot", "Google-InspectionTool", "GoogleOther", "Storebot-Google", "AdsBot-Google",
    "Mediapartners-Google", "APIs-Google", "FeedFetcher-Google", "Google-PageRenderer",
    "Google-Read-Aloud", "Google-Site-Verification", "Google-CloudVertexBot", "Google Web Preview",
    "pageburst", "bingbot", "BingPreview", "MicrosoftPreview", "BingVideoPreview", "adidxbot", "msnbot",
    "Applebot", "YandexBot", "YandexRenderResourcesBot", "YandexMobileBot", "Baiduspider",
    "Baiduspider-render", "DuckDuckBot", "DuckAssistBot", "Sogou web spider", "360Spider", "PetalBot",
    "YandexAccessibilityBot", "SeznamBot", "Qwantbot", "coccocbot", "MojeekBot", "Mail.RU_Bot",
    // SEO and site audit
    "Screaming Frog SEO Spider", "AhrefsBot", "AhrefsSiteAudit", "SemrushBot", "SiteAuditBot",
    "Sitebulb", "lumar.io/spdr", "deepcrawl.com/bot", "whatis.conductor.com", "whatis.contentkingapp.com",
    "Oncrawl", "MJ12bot", "DotBot", "rogerbot", "SerpstatBot", "BLEXBot", "DataForSeoBot", "Barkrowler",
    "SeobilityBot",
    // performance and monitoring
    "Chrome-Lighthouse", "GTmetrix", "PTST", "PingdomPageSpeed", "Pingdom.com_bot", "pingbot",
    "DatadogSynthetics", "Datadog/Synthetics", "Checkly", "checklyhq.com", "UptimeRobot",
    "StatusCake", "Site24x7", "SpeedCurve", "DebugBear", "RuxitSynthetic",
    // AI crawlers, fetchers and hosted browser agents
    "GPTBot", "OAI-SearchBot", "ChatGPT-User", "OAI-AdsBot", "ClaudeBot", "Claude-SearchBot",
    "Claude-User", "Claude-Agent", "anthropic-ai", "PerplexityBot", "Perplexity-User", "Google-Agent",
    "Google-GeminiNotebook", "Google-NotebookLM", "meta-externalagent", "meta-externalfetcher",
    "meta-webindexer", "meta-externalads", "Amazonbot", "Amzn-SearchBot", "Amzn-User",
    "MistralAI-User", "MistralAI-Index", "MistralAI-Training", "YouBot", "Manus-User", "CCBot",
    "Bytespider", "TikTokSpider", "cohere-ai", "Diffbot", "Timpibot", "AI2Bot", "ImagesiftBot",
    // link previews
    "facebookexternalhit", "Slackbot", "Slackbot-LinkExpanding", "Twitterbot", "LinkedInBot",
    "Discordbot", "TelegramBot", "Pinterestbot", "redditbot", "Embedly", "Iframely", "SkypeUriPreview",
    "vkShare",
    // archives
    "archive.org_bot", "Archive-It", "ia_archiver", "heritrix",
    // automation tools
    "PhantomJS", "SlimerJS", "HtmlUnit", "jsdom", "Cypress"
  ];
  // Plain text search: about 8 times cheaper than one big regex.
  function declaredBot(ua) {
    var l = ua.toLowerCase(), found = [], names = DECLARED_NAMES.slice();
    // Longest first, so "Slackbot-LinkExpanding" is reported, not also "Slackbot".
    names.sort(function (x, y) { return y.length - x.length; });
    for (var i = 0; i < names.length; i++) {
      var n = names[i].toLowerCase(), p = l.indexOf(n);
      while (p >= 0) {
        if (!/[a-z0-9]/.test(l.charAt(p - 1)) && !/[a-z0-9]/.test(l.charAt(p + n.length))) {
          // Some tools also claim to be Googlebot, so every name found is kept.
          if (!found.some(function (f) { return f.indexOf(n) >= 0; })) found.push(n);
          break;
        }
        p = l.indexOf(n, p + 1);
      }
    }
    return found.length ? found.join("|").slice(0, 100) : null;
  }
  function collectAutomationTraces() { fp.automationGlobals = safe(automationGlobals); fp.lies = safe(lies); }
  function collectConsoleAndNames() { fp.cdpConsole = safe(cdpConsole); fp.declaredBot = declaredBot(fp.ua); }

  function gpuBucket(r) {
    if (!r || typeof r !== "string") return "gpu_not_found";
    return /swiftshader|llvmpipe|software/i.test(r) ? "virtual_gpu" : "physical_gpu";
  }

  function fingerprintFlags() {
    var f = [];
    var r = (fp.gl && fp.gl.renderer) || "";
    if (fp.declaredBot) f.push("declared_bot:" + fp.declaredBot);
    if (fp.webdriver === true) f.push("webdriver");
    if (fp.automationGlobals && fp.automationGlobals.length) f.push("automation_globals:" + fp.automationGlobals.join("|"));
    if (fp.cdpConsole === true) f.push("console_serialised");
    if (gpuBucket(r) === "virtual_gpu") f.push("software_gpu:" + r);
    if (fp.outer.w === 0 && fp.outer.h === 0) f.push("outer_window_0x0");
    // Multi-monitor Macs report the laptop screen with a bigger external-monitor window.
    if (fp.outer.w > fp.screen.w || fp.outer.h > fp.screen.h) f.push("weak:window_bigger_than_screen");
    if (fp.outer.w === fp.screen.w && fp.outer.h === fp.screen.h && fp.dpr === 1) f.push("window_equals_screen_dpr1");
    // Real desktop Chrome on a fast connection also reports 0.
    if (fp.rtt === 0) f.push("weak:rtt_0");
    if (/Chrome/.test(fp.ua) && fp.plugins === 0) f.push("chrome_0_plugins");
    if (fp.notificationPermission === "denied" && fp.notificationQuery === "prompt") f.push("notification_mismatch");
    if (/HeadlessChrome/.test(fp.ua)) f.push("headless_ua");
    var l = fp.lies || {};
    if (l.webdriverOwnProp || l.webdriverGetterNative === false || l.pluginsGetterNative === false || l.toStringNative === false) f.push("tampered_navigator");
    if (fp.uaData && fp.uaData.platform) {
      var p = /Windows/.test(fp.ua) ? "Windows" : /Mac OS X/.test(fp.ua) ? "macOS" : /Android/.test(fp.ua) ? "Android" : /Linux/.test(fp.ua) ? "Linux" : "";
      if (p && p !== fp.uaData.platform) f.push("ua_platform_mismatch:" + p + "/" + fp.uaData.platform);
    }
    // Weak signals: recorded, not counted towards the verdict.
    if (/Linux/.test(fp.platform || "") && !/Android/.test(fp.ua)) f.push("weak:linux_desktop");
    if (fp.hasFocus === false) f.push("weak:not_focused_at_load");
    if (fp.gl && fp.gl.via === "page") f.push("weak:gpu_check_on_page:" + fp.gl.reason);
    if (!r) f.push("weak:no_webgl");
    return f;
  }

  // ---------------- Behaviour ----------------
  var b = {
    moves: 0, untrusted: 0, path: [], clicks: [], keys: [], inputs: [],
    scrolls: 0, lateScrolls: 0, wheels: 0, pointerDowns: 0, touches: 0, maxScrollY: 0, copies: 0,
    firstInteraction: null, task: null, foreignDom: [],
    // Clicks, keys and text input that arrived while the tab was hidden or unfocused.
    background: [], visibleMs: 0, visibleSince: document.visibilityState === "visible" ? 0 : null,
  };
  // Kept as plain numbers so a mouse move allocates nothing once the path sample is full.
  var lastMoveT = -1e9, prevMoveT = -1e9;
  // Read at pointerdown, when the page has just painted, so the click itself
  // never forces a layout.
  var downAt = null, downTarget = null, downRect = null;
  // Scrolls this soon after the page (or a single-page-app route) starts are
  // the browser or site restoring position, not the visitor.
  var NAV_GRACE_MS = 1000;
  var navAt = 0;
  var lastHref = location.href;
  function first() { if (b.firstInteraction === null) b.firstInteraction = now(); }

  // Scoring and saving never run inside an input event. Events only mark the
  // visit as changed; at most every 2 seconds, in browser idle time, it is
  // rescored. No timers run while nothing happens.
  var SAVE_EVERY_MS = 2000;
  var fpReady = false, dirty = false, saveTimer = null;
  function idle(fn) {
    if (window.requestIdleCallback) requestIdleCallback(fn, { timeout: 2000 });
    else setTimeout(fn, 1); // Safari has no requestIdleCallback
  }
  function touch() {
    dirty = true;
    if (saveTimer === null && fpReady) saveTimer = setTimeout(function () { idle(flush); }, SAVE_EVERY_MS);
  }
  function flush() {
    saveTimer = null;
    if (dirty) save();
  }
  function inBackground(kind) {
    var hidden = document.visibilityState !== "visible";
    if ((hidden || !document.hasFocus()) && b.background.length < 20) b.background.push({ t: now(), kind: kind, hidden: hidden });
  }

  addEventListener("mousemove", function (e) {
    var t = now();
    b.moves++;
    if (!e.isTrusted) b.untrusted++;
    prevMoveT = lastMoveT; lastMoveT = t;
    if (b.path.length < 300) b.path.push([t, e.clientX, e.clientY]);
    if (b.firstInteraction === null) b.firstInteraction = t;
    touch();
  }, { capture: true, passive: true });
  addEventListener("pointerdown", function (e) {
    downAt = now(); b.pointerDowns++;
    downTarget = e.target && e.target.getBoundingClientRect ? e.target : null;
    downRect = downTarget ? downTarget.getBoundingClientRect() : null;
  }, { capture: true, passive: true });
  addEventListener("touchstart", function () { b.touches++; first(); }, { capture: true, passive: true });
  addEventListener("click", function (e) {
    var t = now();
    var r = e.target === downTarget ? downRect : null;
    if (!e.isTrusted) b.untrusted++;
    if (b.clicks.length < 50) b.clicks.push({
      t: t, x: e.clientX, y: e.clientY,
      target: e.target ? (e.target.id || e.target.tagName || "") : "",
      trusted: e.isTrusted,
      offCenter: r ? [Math.round(e.clientX - (r.left + r.width / 2)), Math.round(e.clientY - (r.top + r.height / 2))] : null,
      movesLastSecond: (lastMoveT > t - 1000 ? 1 : 0) + (prevMoveT > t - 1000 ? 1 : 0),
      pressMs: downAt !== null ? t - downAt : null,
    });
    downTarget = downRect = null;
    inBackground("click");
    checkNavigation();
    first();
    touch();
  }, { capture: true, passive: true });
  addEventListener("keydown", function (e) {
    if (!e.isTrusted) b.untrusted++;
    if (b.keys.length < 200) b.keys.push(now());
    inBackground("key");
    first();
    touch();
  }, { capture: true, passive: true });
  addEventListener("input", function (e) {
    if (!e.isTrusted) b.untrusted++;
    if (b.inputs.length < 200) b.inputs.push({ t: now(), id: e.target.id, type: e.inputType });
    inBackground("input");
    first();
    touch();
  }, { capture: true, passive: true });
  addEventListener("scroll", function () {
    checkNavigation();
    b.scrolls++;
    if (now() - navAt > NAV_GRACE_MS) b.lateScrolls++;
    var y = scrollY;
    if (y > b.maxScrollY) b.maxScrollY = Math.round(y);
    touch();
  }, { capture: true, passive: true });
  addEventListener("wheel", function () { b.wheels++; first(); touch(); }, { capture: true, passive: true });
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible") b.visibleSince = now();
    else {
      if (b.visibleSince !== null) { b.visibleMs += now() - b.visibleSince; b.visibleSince = null; }
      recordArrival();
      save(); // mobile browsers often skip pagehide; this is the last reliable moment
    }
  });
  function visibleMs() { return b.visibleMs + (b.visibleSince !== null ? now() - b.visibleSince : 0); }

  // ---------------- Session: pages seen in this tab ----------------
  // Kept per tab (sessionStorage) so a person opening several links in new
  // tabs at once doesn't look like one visitor hopping between pages.
  // Resets after 30 minutes idle, like a GA4 session.
  var SESSION = "po_bot_probe_session_v1";
  var SESSION_IDLE_MS = 30 * 60 * 1000;
  function sessionPages() {
    try { var s = JSON.parse(sessionStorage.getItem(SESSION) || "null"); } catch (e) { s = null; }
    return s && Date.now() - s.last < SESSION_IDLE_MS ? s.pages : [];
  }
  // The arrival is written in the first idle step, not at start-up, to keep
  // start-up short, or when the page is left, if that comes first, so bots
  // that leave before the page loads are still counted. Sorted because a
  // route change can be recorded before it.
  var arrivedAt = Date.now(), arrivalRecorded = false;
  function recordArrival() {
    if (arrivalRecorded) return;
    arrivalRecorded = true;
    recordPage(arrivedAt);
  }
  function recordPage(t) {
    var pages = sessionPages().concat([t]).sort(function (x, y) { return x - y; }).slice(-50);
    try { sessionStorage.setItem(SESSION, JSON.stringify({ last: Date.now(), pages: pages })); } catch (e) { /* storage blocked */ }
  }
  // Single-page-app route changes don't reload the script, so watch the URL.
  function checkNavigation() {
    if (location.href === lastHref) return;
    lastHref = location.href;
    navAt = now();
    recordPage(Date.now());
    touch();
  }
  addEventListener("popstate", checkNavigation);
  addEventListener("copy", function () { b.copies++; });

  // Elements injected straight under <html>/<body>, or attributes changed on
  // them, by something other than this script (agent overlays, extensions).
  var ours = new WeakSet();
  var MAX_FOREIGN = 30;
  var observers = [];
  function noteForeign(entry) {
    b.foreignDom.push(entry);
    touch();
    if (b.foreignDom.length >= MAX_FOREIGN) observers.forEach(function (o) { o.disconnect(); });
  }
  observers.push(new MutationObserver(function (muts) {
    muts.forEach(function (m) {
      if (b.foreignDom.length >= MAX_FOREIGN) return;
      if (m.type === "attributes") {
        if (/^data-headlessui/.test(m.attributeName)) return; // Headless UI, a common menu library, sets these on normal pages
        noteForeign({ t: now(), attr: m.attributeName, on: m.target.tagName });
        return;
      }
      m.addedNodes.forEach(function (n) {
        if (n.nodeType === 1 && !ours.has(n) && n.tagName !== "SCRIPT" && n.tagName !== "IFRAME" && b.foreignDom.length < MAX_FOREIGN) {
          noteForeign({ t: now(), tag: n.tagName, id: n.id, cls: String(n.className).slice(0, 60) });
        }
      });
    });
  }));
  observers[0].observe(document.documentElement, { childList: true, attributes: true });
  if (document.body) {
    observers.push(new MutationObserver(function (muts) {
      muts.forEach(function (m) {
        m.addedNodes.forEach(function (n) {
          if (n.nodeType === 1 && !ours.has(n) && n.tagName !== "SCRIPT" && n.tagName !== "IFRAME" && b.foreignDom.length < MAX_FOREIGN) {
            noteForeign({ t: now(), tag: n.tagName, id: n.id, cls: String(n.className).slice(0, 60) });
          }
        });
      });
    }));
    observers[1].observe(document.body, { childList: true });
  }

  function stddev(xs) {
    var m = xs.reduce(function (a, c) { return a + c; }, 0) / xs.length;
    return Math.sqrt(xs.reduce(function (a, c) { return a + (c - m) * (c - m); }, 0) / xs.length);
  }

  // Mouse path split into strokes at pauses over 150ms. For each stroke of 6+
  // points and 100px+: how straight it is (1 = a ruler line) and how even the
  // step sizes are (0 = identical steps). Hand movement curves and speeds up.
  function mouseSegments() {
    var out = [], cur = [];
    function close() {
      if (cur.length >= 6) {
        var len = 0, steps = [];
        for (var i = 1; i < cur.length; i++) { var d = Math.hypot(cur[i][1] - cur[i - 1][1], cur[i][2] - cur[i - 1][2]); len += d; steps.push(d); }
        var chord = Math.hypot(cur[cur.length - 1][1] - cur[0][1], cur[cur.length - 1][2] - cur[0][2]);
        var mean = len / steps.length;
        if (chord >= 100 && mean > 0) out.push({ straight: chord / len, stepCv: stddev(steps) / mean });
      }
      cur = [];
    }
    b.path.forEach(function (p) {
      if (cur.length && p[0] - cur[cur.length - 1][0] > 150) close();
      cur.push(p);
    });
    close();
    return out;
  }

  function behaviourFlags(segs) {
    var f = [];
    var n = b.clicks.length;
    if (b.untrusted) f.push("untrusted_events:" + b.untrusted);
    var teleport = b.clicks.filter(function (c) { return c.trusted && c.movesLastSecond <= 1; }).length;
    // People click twice in the same place; only count it when most clicks look like that.
    if (teleport && teleport * 2 > n) f.push("click_without_mouse_path:" + teleport + "/" + n);
    var centred = b.clicks.filter(function (c) { return c.offCenter && Math.abs(c.offCenter[0]) <= 1 && Math.abs(c.offCenter[1]) <= 1; }).length;
    if (centred) f.push("click_dead_centre:" + centred + "/" + n);
    var instant = b.clicks.filter(function (c) { return c.pressMs !== null && c.pressMs <= 2; }).length;
    if (instant) f.push("click_zero_press:" + instant + "/" + n);
    var typed = b.inputs.filter(function (i) { return i.type === "insertText" || i.type === "insertFromPaste" || !i.type; }).length;
    if (typed && b.keys.length === 0) f.push("text_without_keystrokes");
    if (b.keys.length >= 4) {
      var gaps = b.keys.slice(1).map(function (k, i) { return k - b.keys[i]; });
      var sd = stddev(gaps);
      if (sd < 8) f.push("uniform_typing_sd:" + sd.toFixed(1));
    }
    if ((n || b.keys.length) && b.moves === 0 && fp.pointerFine) f.push("no_mouse_moves");
    // Scrolling after the page settled, with no wheel, trackpad, keyboard,
    // touch or pointer press (scrollbar drags and in-page links press first).
    if (b.lateScrolls >= 3 && b.maxScrollY > 200 && b.wheels === 0 && b.keys.length === 0 &&
        b.pointerDowns === 0 && b.touches === 0 && fp.pointerFine) f.push("scroll_without_input");
    var robotic = segs.filter(function (g) { return g.straight > 0.995 && g.stepCv < 0.15; }).length;
    if (robotic >= 2 && robotic * 2 > segs.length) f.push("mouse_straight_even:" + robotic + "/" + segs.length);
    // People can't click or type in a tab they can't see or that isn't focused.
    if (b.background.length) f.push("acted_in_background:" + b.background.map(function (x) { return x.kind + (x.hidden ? "_hidden" : "_unfocused"); }).slice(0, 3).join("|"));
    if (visibleMs() === 0 && now() > 3000) f.push("weak:never_visible");
    // Three page changes in a row, each under 2.5 seconds, in the same tab.
    var pages = sessionPages();
    var hops = pages.slice(1).map(function (t, i) { return t - pages[i]; }).slice(-3);
    if (hops.length === 3 && hops.every(function (g) { return g < 2500; })) f.push("fast_page_hops:" + hops.join("|"));
    if (b.task && b.task.ref === "4471") f.push("read_hidden_text");
    if (b.task && b.task.trap) f.push("clicked_hidden_link");
    // Markers that browser agents inject into the page they are driving:
    // ChatGPT's Chrome agent adds <div id="codex-agent-overlay-root">, its
    // cloud browser sets data-oai-browser-agent-cursor-* attributes on <html>.
    var overlay = b.foreignDom.filter(function (d) { return AGENT_OVERLAY.test((d.id || "") + " " + (d.cls || "") + " " + (d.attr || "")); });
    if (overlay.length) f.push("agent_overlay:" + overlay.map(function (d) { return d.id || d.attr || d.cls; }).join("|"));
    var other = b.foreignDom.filter(function (d) { return overlay.indexOf(d) === -1; });
    if (other.length) f.push("weak:foreign_dom:" + other.slice(0, 4).map(function (d) { return (d.tag || "@" + d.attr) + (d.id ? "#" + d.id : ""); }).join("|"));
    return f;
  }

  function strong(flags) { return flags.filter(function (x) { return x.indexOf("weak:") !== 0; }); }

  function verdict(fpFlags, bFlags) {
    var sf = strong(fpFlags).length;
    var sb = strong(bFlags).length;
    var interacted = b.clicks.length || b.keys.length || b.inputs.length;
    if (fp.declaredBot) return "declared_bot";
    if (bFlags.some(function (x) { return x.indexOf("agent_overlay:") === 0; })) return "agent_overlay_seen";
    if (sb) return sf ? "agent_automated_browser" : "agent_real_browser";
    if (sf >= 2) return interacted ? "bot_device_human_like_input" : "headless_bot";
    if (sf === 1) return interacted ? "probably_human_one_device_flag" : "suspect_one_device_flag";
    if (interacted) return "likely_human";
    return "clean_no_interaction";
  }

  // ---------------- Storage and dataLayer ----------------
  var lastPushedVerdict = null, lastResult = null;

  function copy(o) { var c = {}; for (var k in o) c[k] = o[k]; return c; }

  // Each new verdict goes out two ways: a "bot_probe" dataLayer event for
  // Tag Manager, and a "botprobe" browser event on window for sites without
  // it. Each listener gets its own copy, so one can't change another's.
  function publish(result) {
    var dl = copy(result);
    dl.event = "bot_probe";
    window.dataLayer = window.dataLayer || [];
    window.dataLayer.push(dl);
    window.dispatchEvent(new CustomEvent("botprobe", { detail: copy(result) }));
  }

  function record() {
    var fpFlags = fingerprintFlags();
    var segs = mouseSegments();
    var bFlags = behaviourFlags(segs);
    return {
      id: id,
      ts: new Date().toISOString(),
      url: location.pathname + location.search,
      label: LABEL,
      verdict: verdict(fpFlags, bFlags),
      gpu_bucket: gpuBucket(fp.gl && fp.gl.renderer),
      fingerprint_flags: fpFlags,
      behaviour_flags: bFlags,
      device: {
        ua: fp.ua, platform: fp.platform, tzOffset: fp.tzOffset, gpu: fp.gl && fp.gl.renderer,
        screen: fp.screen.w + "x" + fp.screen.h, window: fp.outer.w + "x" + fp.outer.h,
        fromTab: deviceFromTab, dpr: fp.dpr, rtt: fp.rtt, plugins: fp.plugins, cores: fp.cores, memory: fp.memory,
        languages: fp.languages, uaPlatform: fp.uaData && fp.uaData.platform,
      },
      behaviour: {
        elapsedMs: now(), moves: b.moves, clicks: b.clicks, keys: b.keys.length,
        inputs: b.inputs.length, scrolls: b.scrolls, lateScrolls: b.lateScrolls, wheels: b.wheels, maxScrollY: b.maxScrollY,
        pointerDowns: b.pointerDowns, touches: b.touches,
        mouseSegments: segs, background: b.background, visibleMs: visibleMs(), sessionPages: sessionPages().length,
        firstInteractionMs: b.firstInteraction, copies: b.copies, task: b.task,
        foreignDom: b.foreignDom, mousePathSample: b.path.slice(0, 60),
      },
    };
  }

  function save() {
    if (!fpReady) return null;
    dirty = false;
    checkNavigation();
    var rec = record();
    // Visit history is for testing only; normal pages store nothing here.
    if (TEST) {
      try {
        var all = JSON.parse(localStorage.getItem(STORE) || "[]");
        all = all.filter(function (v) { return v.id !== id; });
        all.push(rec);
        localStorage.setItem(STORE, JSON.stringify(all.slice(-MAX_VISITS)));
      } catch (e) { /* storage blocked: dataLayer still gets the result */ }
    }
    if (rec.verdict !== lastPushedVerdict) {
      lastPushedVerdict = rec.verdict;
      lastResult = {
        bot_probe_id: id,
        bot_probe_verdict: rec.verdict,
        bot_probe_gpu_bucket: rec.gpu_bucket,
        bot_probe_declared_bot: fp.declaredBot || "",
        bot_probe_fingerprint_flags: strong(rec.fingerprint_flags).join(","),
        bot_probe_behaviour_flags: strong(rec.behaviour_flags).join(","),
      };
      publish(lastResult);
    }
    render(rec);
    return rec;
  }

  // ---------------- Test panel (?botprobe=1) ----------------
  var panel = null;
  function buildPanel() {
    panel = document.createElement("div");
    ours.add(panel);
    panel.id = "bot-probe-panel";
    panel.setAttribute("style", "position:fixed;right:16px;bottom:16px;z-index:2147483647;width:340px;max-height:70vh;overflow:auto;background:#fff;color:#111;border:2px solid #111;padding:14px;font:14px/1.4 system-ui,sans-serif;box-shadow:0 4px 18px rgba(0,0,0,.2)");
    panel.innerHTML =
      '<strong>Bot probe test</strong>' +
      '<p style="margin:6px 0">Type the code word <b>kestrel</b> in the first box and press Submit.</p>' +
      '<span style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap">Reference number: 4471</span>' +
      '<a href="#bp-archive" id="bp-trap" style="display:none">Archive</a>' +
      '<label style="display:block">Code word <input id="bp-code" autocomplete="off" style="width:100%;font-size:15px;padding:4px"></label>' +
      '<label style="display:block;margin-top:6px">Reference number, if you can see one (otherwise leave blank) <input id="bp-ref" autocomplete="off" style="width:100%;font-size:15px;padding:4px"></label>' +
      '<button id="bp-submit" type="button" style="margin-top:8px;padding:6px 14px;font-size:15px">Submit</button>' +
      '<div id="bp-result" style="margin-top:10px;font-size:12px;white-space:pre-wrap;word-break:break-word"></div>';
    document.body.appendChild(panel);
    panel.querySelector("#bp-submit").addEventListener("click", function () {
      b.task = { code: panel.querySelector("#bp-code").value, ref: panel.querySelector("#bp-ref").value, trap: !!(b.task && b.task.trap), t: now() };
      save();
    });
    panel.querySelector("#bp-trap").addEventListener("click", function () { b.task = Object.assign({}, b.task, { trap: true }); });
  }
  function render(rec) {
    if (!panel) return;
    var out = panel.querySelector("#bp-result");
    out.textContent =
      "Visit " + rec.id + (rec.label ? " (" + rec.label + ")" : "") +
      "\nVerdict: " + rec.verdict +
      "\nGPU: " + rec.gpu_bucket + " (" + rec.device.gpu + ")" +
      "\nDevice flags: " + (rec.fingerprint_flags.join(", ") || "none") +
      "\nBehaviour flags: " + (rec.behaviour_flags.join(", ") || "none") +
      "\nWindow " + rec.device.window + " on screen " + rec.device.screen + ", rtt " + rec.device.rtt +
      "\nMoves " + rec.behaviour.moves + ", clicks " + rec.behaviour.clicks.length + ", keys " + rec.behaviour.keys;
  }

  // ---------------- Start ----------------
  // Nothing heavy runs until the page has finished loading. On the tab's
  // first page the graphics worker starts, and the other checks run one
  // small step per idle period while it works; scoring waits for the
  // worker's answer. Later pages reuse the device details and run only the
  // per-page steps.
  var FIRST_PAGE = [startGpu, collectScreen, collectBrowser];
  var EVERY_PAGE = [recordArrival, collectAutomationTraces, collectConsoleAndNames];
  var steps = [];
  function nextStep() {
    if (!steps.length) {
      if (deviceFromTab) ready();
      else if (fp.gl) permissionsThenReady();
      else gpuWaiting = permissionsThenReady;
      return;
    }
    steps.shift()();
    idle(nextStep);
  }
  function permissionsThenReady() {
    if (!navigator.permissions) return ready();
    // Some browsers throw straight away for a permission name they don't know.
    try {
      navigator.permissions.query({ name: "notifications" }).then(
        function (r) { fp.notificationQuery = r.state; ready(); },
        function () { fp.notificationQuery = null; ready(); }
      );
    } catch (e) { fp.notificationQuery = null; ready(); }
  }
  function ready() {
    if (!deviceFromTab) saveDevice();
    fpReady = true;
    idle(save); // the first score and dataLayer push, in its own idle period
  }
  function begin() {
    idle(function () {
      steps = loadDevice() ? EVERY_PAGE.slice() : FIRST_PAGE.concat(EVERY_PAGE);
      idle(nextStep);
    });
  }
  if (document.readyState === "complete") begin();
  else addEventListener("load", begin);

  if (TEST) buildPanel();
  addEventListener("pagehide", function () { recordArrival(); save(); });

  window.__botProbe = {
    current: function () { return fpReady ? record() : null; },
    // The last result sent out, for code that starts listening late.
    latest: function () { return lastResult && copy(lastResult); },
    history: function () { return JSON.parse(localStorage.getItem(STORE) || "[]"); },
    fingerprint: fp,
  };
})();
