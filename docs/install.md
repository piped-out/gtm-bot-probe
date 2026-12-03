# Install

You need a web container in Google Tag Manager and a GA4 property. It
takes about ten minutes.

## Option 1: import the container file (recommended)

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
| `DLV - bot_probe_*` | Data layer variables (6) | Read the probe's results: id, verdict, declared bot, graphics bucket, browser flags, behaviour flags. |
| `C - GA4 measurement ID` | Constant | Your GA4 measurement ID. |

The GA4 event tag names the measurement ID itself, so it works whether or
not you already have a Google tag in the container. Tag Manager may show a
note suggesting you add one. It isn't needed.

## Option 2: add it by hand

1. Create a **Custom HTML** tag. Paste in `<script>`, then the contents of
   [`dist/bot-probe.min.js`](../dist/bot-probe.min.js), then `</script>`.
2. Under **Advanced settings**, set **Tag firing options** to **Once per
   page**.
3. Fire it on a **DOM Ready** trigger, on all pages or the pages you want.
4. Create a **Custom Event** trigger for the event name `bot_probe`.
5. Create **Data Layer Variables** for the values you want:
   - `bot_probe_id`
   - `bot_probe_verdict`
   - `bot_probe_declared_bot`
   - `bot_probe_gpu_bucket`
   - `bot_probe_fingerprint_flags`
   - `bot_probe_behaviour_flags`
6. Create a **Google Analytics: GA4 Event** tag named `bot_probe`, with
   those variables as event parameters, fired by the Custom Event trigger.

## Check it works

1. Open Tag Manager's **Preview** on your site.
2. Load a page. After the page finishes loading, a `bot_probe` event should
   appear in the event list. A fresh visit usually shows
   `bot_probe_verdict: clean_no_interaction`. Click or type something and a
   second event with `likely_human` should follow within a few seconds.
3. To see the tag judge an automated visitor, add `?botprobe=1` to the page
   URL. A test box shows the live verdict and every flag. Open that URL
   with an AI agent or a browser automation tool and watch it change.

You can also open the browser console on any page and run
`__botProbe.current()` to see the full live record.

## Report on it in GA4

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

## Use the verdict in other tags

The verdict is in the data layer, so you can use it in other triggers. For
example, to keep a conversion pixel from firing for automated visits, add a
trigger condition `DLV - bot_probe_verdict` does not match
`^(declared_bot|agent_|headless_bot)`.

The first verdict only arrives after the page has loaded and the browser is
idle. Tags that fire earlier, like a page view tag, can't wait for it. It
suits tags that fire on a click, form submit or later event.

## Only some pages

To run it on a sample of pages, change the trigger on `Bot probe - script`
from all pages to, for example, a **Page Path** condition. The fast page
hops check needs the tag on consecutive pages, so it only works where the
tag runs on most pages.

## Consent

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

To fire it only after consent, open `Bot probe - script`, go to **Advanced
settings**, then **Consent settings**. Choose **Require additional consent
for tag to fire** and add `analytics_storage`.

The GA4 event tag follows your normal Google consent mode settings, like
any other GA4 tag.

## Content Security Policy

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

## Update

Download the new `gtm/bot-probe-gtm-import.json` and import it with
**Merge** and **Overwrite conflicting tags, triggers and variables**.
Your measurement ID constant will be overwritten, so set it again
afterwards. Or paste the new `dist/bot-probe.min.js` into your existing
Custom HTML tag.
