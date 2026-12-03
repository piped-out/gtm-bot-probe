# Install

The tag is one self-contained script. It doesn't need Tag Manager: it
runs on any page and hands its verdict to whatever you use for analytics.

- **[With Google Tag Manager](#with-google-tag-manager):** import a
  container file, set your GA4 ID. About ten minutes.
- **[Without Tag Manager](#without-tag-manager):** add one script to your
  pages and a few lines that pass the verdict to GA4 (`gtag.js`) or any
  other analytics tool.

Don't do both on the same site. If the script is loaded twice, the second
copy does nothing.

## What the script sends out

After the page has loaded and the browser is idle, the script works out a
verdict, and sends it again each time the verdict changes. Each time, it
sends the same six values out two ways:
- a `bot_probe` event in the data layer, which is how Tag Manager picks it
  up
- a `botprobe` browser event on `window`, which is how code outside Tag
  Manager picks it up

| Value | Example | What it is |
|---|---|---|
| `bot_probe_verdict` | `likely_human` | The verdict. See [How it works](how-it-works.md) for the full list. |
| `bot_probe_declared_bot` | `GPTBot` | The bot's name, if its user agent names one. Empty otherwise. |
| `bot_probe_fingerprint_flags` | `webdriver,headless_ua` | The browser signs that counted, comma-separated. |
| `bot_probe_behaviour_flags` | `click_dead_centre` | The behaviour signs that counted, comma-separated. |
| `bot_probe_gpu_bucket` | `physical_gpu` | `physical_gpu`, `virtual_gpu` (software graphics, common in automated browsers) or `gpu_not_found`. |
| `bot_probe_id` | `mi4x2k9a1b2c` | One ID per page view, shared by all its events. |

## With Google Tag Manager

You need a web container in Tag Manager and a GA4 property.

### Option 1: import the container file (recommended)

1. Download
   [`gtm/bot-probe-gtm-import.json`](../gtm/bot-probe-gtm-import.json).
2. In Tag Manager, open **Admin**, then **Import Container**.
3. Choose the file. Under **Choose workspace** pick **Existing** and your
   workspace (or **New**). Choose **Merge**, then **Rename conflicting tags,
   triggers and variables**, and press **Add to workspace**. Merge keeps
   everything you already have; the preview should list 12 items added and
   none deleted.
4. Open **Variables**, find `C - GA4 measurement ID`, and set it to your
   own GA4 measurement ID (it starts with `G-`).
5. Preview, check it works (see below), then publish.

The import adds a folder called **Bot probe**:

| Item | Type | What it does |
|---|---|---|
| `Bot probe - script` | Custom HTML tag | Runs the probe. Fires once per page on DOM Ready. |
| `GA4 - bot_probe` | GA4 event tag | Sends a `bot_probe` event to GA4 each time the verdict changes. |
| `Bot probe - DOM ready` | Trigger | Fires the script on every page. |
| `Bot probe - bot_probe event` | Trigger | Fires the GA4 tag on the `bot_probe` data layer event. |
| `DLV - bot_probe_*` | Data layer variables (6) | Read the six values above. |
| `C - GA4 measurement ID` | Constant | Your GA4 measurement ID. |

The GA4 event tag names the measurement ID itself, so it works whether or
not you already have a Google tag in the container. Tag Manager may show a
note suggesting you add one. It isn't needed.

### Option 2: add it by hand

1. Create a **Custom HTML** tag. Paste in `<script>`, then the contents of
   [`dist/bot-probe.min.js`](../dist/bot-probe.min.js), then `</script>`.
2. Under **Advanced settings**, set **Tag firing options** to **Once per
   page**.
3. Fire it on a **DOM Ready** trigger, on all pages or the pages you want.
4. Create a **Custom Event** trigger for the event name `bot_probe`.
5. Create **Data Layer Variables** for the values you want from the table
   above.
6. Create a **Google Analytics: GA4 Event** tag named `bot_probe`, with
   those variables as event parameters, fired by the Custom Event trigger.

### Check it works

1. Open Tag Manager's **Preview** on your site.
2. Load a page. After the page finishes loading, a `bot_probe` event should
   appear in the event list. A fresh visit usually shows
   `bot_probe_verdict: clean_no_interaction`. Click or type something and a
   second event with `likely_human` should follow within a few seconds.

### Use the verdict in other tags

The verdict is in the data layer, so you can use it in other triggers. For
example, to keep a conversion pixel from firing for automated visits, add a
trigger condition `DLV - bot_probe_verdict` does not match
`^(declared_bot|agent_|headless_bot)`.

The first verdict only arrives after the page has loaded and the browser is
idle. Tags that fire earlier, like a page view tag, can't wait for it. It
suits tags that fire on a click, form submit or later event.

### Only some pages

To run it on a sample of pages, change the trigger on `Bot probe - script`
from all pages to, for example, a **Page Path** condition. The fast page
hops check needs the tag on consecutive pages, so it only works where the
tag runs on most pages.

### Consent

To fire it only after consent, open `Bot probe - script`, go to **Advanced
settings**, then **Consent settings**. Choose **Require additional consent
for tag to fire** and add `analytics_storage`. The GA4 event tag follows
your normal Google consent mode settings, like any other GA4 tag. See
[Consent](#consent-1) below for whether you need it.

### Update

Download the new `gtm/bot-probe-gtm-import.json` and import it with
**Merge** and **Overwrite conflicting tags, triggers and variables**.
Your measurement ID constant will be overwritten, so set it again
afterwards. Or paste the new `dist/bot-probe.min.js` into your existing
Custom HTML tag.

## Without Tag Manager

### 1. Add the script

Copy [`dist/bot-probe.min.js`](../dist/bot-probe.min.js) to your own site,
for example as `/js/bot-probe.min.js`, and load it on every page:

```html
<script src="/js/bot-probe.min.js" async></script>
```

It can go anywhere in the page, `<head>` included. It waits for the page
to finish loading before it does any work, so `async` or `defer` makes no
difference to when it runs.

Serve it from your own site rather than linking to the copy on GitHub.
GitHub doesn't promise to serve files for use on websites, and your own
copy only changes when you choose to update it.

Using a bundler or a framework instead? The file has no imports or
exports, so either of these works:
- import it once for its side effect, `import "./bot-probe.min.js";`, in
  code that runs on every page
- in Next.js, put the file in `public/` and add
  `<Script src="/bot-probe.min.js" strategy="afterInteractive" />` to the
  root layout

### 2. Pass the verdict on

Listen for the `botprobe` event. Its `detail` holds the six values from
the table above. For GA4 through `gtag.js`:

```html
<script>
  addEventListener("botprobe", function (e) {
    gtag("event", "bot_probe", e.detail);
  });
</script>
```

Any tool with a custom event call works the same way:

```js
addEventListener("botprobe", function (e) {
  posthog.capture("bot_probe", e.detail);          // PostHog
  // analytics.track("bot_probe", e.detail);       // Segment
  // plausible("bot_probe", { props: e.detail });  // Plausible
});
```

Add the listener in a script that runs before the page finishes loading,
such as straight after the `gtag.js` snippet. If your code may start later
than that (a widget that loads on scroll, say), read the latest result
first so you don't miss one:

```js
function sendVerdict(result) { gtag("event", "bot_probe", result); }
var latest = window.__botProbe && window.__botProbe.latest();
if (latest) sendVerdict(latest);
addEventListener("botprobe", function (e) { sendVerdict(e.detail); });
```

`latest()` returns `null` until the first verdict is ready.

The script also pushes a `bot_probe` event into `window.dataLayer`,
creating it if needed. Without Tag Manager nothing reads it, and it does
no harm.

### Check it works

1. Load a page and open the browser console.
2. After the page has finished loading, run `__botProbe.latest()`. It
   should show the six values, usually with `bot_probe_verdict:
   "clean_no_interaction"`.
3. Click or type something, wait a few seconds and run it again. It should
   now say `likely_human`.
4. For GA4, open **Admin**, then **DebugView**, with the
   [Google Analytics Debugger](https://chromewebstore.google.com/detail/jnkmfdileelhofjcijamephohjechhna)
   extension switched on, and look for the `bot_probe` event.

### Use the verdict in your own code

The same event lets your own code act on the verdict, for example to skip
an ad conversion call for automated visits:

```js
addEventListener("botprobe", function (e) {
  window.likelyAutomated = /^(declared_bot|agent_|headless_bot)/.test(e.detail.bot_probe_verdict);
});
```

As with Tag Manager, the first verdict only arrives after the page has
loaded and the browser is idle, so use it for things that happen later.

### Only some pages

Load the script only on the pages you want. The fast page hops check needs
the script on consecutive pages, so it only works where the script runs on
most pages.

### Consent

If you need consent first (see below), load the script only once the
visitor has given it. With a consent tool that calls your code on
acceptance:

```js
function loadBotProbe() {
  var s = document.createElement("script");
  s.src = "/js/bot-probe.min.js";
  s.async = true;
  document.head.appendChild(s);
}
```

The script still works when added after the page has loaded: it starts
straight away instead of waiting for the load event.

### Update

Replace your copy of `bot-probe.min.js` with the new
[`dist/bot-probe.min.js`](../dist/bot-probe.min.js). If your site tells
browsers to cache scripts for a long time, give the new copy a new name
(`bot-probe.min.v2.js`) or add a version to the URL
(`bot-probe.min.js?v=2`) so visitors pick it up.

## Both ways

### Test mode

Add `?botprobe=1` to a page URL. A test box shows the live verdict and
every flag. Open that URL with an AI agent or a browser automation tool and
watch it change.

In the browser console, `__botProbe.current()` shows the full live record,
and `__botProbe.latest()` the last result sent out.

### Report on it in GA4

The verdict is sent as an event parameter. To use it in GA4 reports:

1. In GA4, open **Admin**, then **Custom definitions**, then **Create
   custom dimension**.
2. Add an event-scoped dimension for `bot_probe_verdict`. Add
   `bot_probe_declared_bot` too if you want the bot names.
3. New data shows from then on. GA4 doesn't fill in the past.

A page view can send more than one `bot_probe` event as the verdict firms
up. Use the last one per page view, or the most suspicious one per session,
depending on the question. In BigQuery the `bot_probe_id` parameter ties
the events of one page view together.

GA4 already filters out known bots on its own list before reporting. The
visits this tag flags are the ones GA4 let through.

Read the numbers as "at least this much". The tag catches automation and
AI agents that aren't trying to hide, which is most of them. A determined
operator who studies the tag can get past it, so `likely_human` means "no
sign of automation", not proof of a person. The real share of automated
visits is at least what the tag reports, and may be higher.

### Consent

The tag reads device details: screen and window size, graphics card name,
plugin count, CPU cores, language and time zone offset. It also stores the
page view times and those device details in the browser's
`sessionStorage`, which is cleared when the tab closes. On sites with a
strict security policy it keeps one note in `localStorage` for a week (see
below).

Under UK and EU rules (PECR and the ePrivacy Directive) both reading device
details and storing data on a device can need consent. An exception exists
for things strictly needed for a service the visitor asked for, and bot and
fraud detection may or may not fit it. Decide with whoever owns your
privacy policy.

### Content Security Policy

The graphics card check runs in a background worker made from a `blob:`
URL. Sites without a Content Security Policy need nothing.

If your site's policy blocks `blob:` workers, the tag still works: it reads
the graphics card on the page instead and records
`weak:gpu_check_on_page:worker_blocked`. Two costs come with that:
- the check takes 10-20 ms of the page's time on a slow phone, in idle
  time after the page has loaded, instead of 2-4 ms
- the browser sends your policy's violation report, if you collect them,
  once a week per visitor (the tag remembers the block)

To avoid both, allow `blob:` workers:

```
worker-src 'self' blob:
```

Browsers use the first of `worker-src`, `child-src`, `script-src` and
`default-src` that your policy sets, so add `blob:` to that one, or add a
`worker-src` rule.

Without Tag Manager, your policy's `script-src` also has to allow the
script file itself. Serving it from your own site covers that with
`'self'`, which most policies already include.
