# How it works

The tag runs in the visitor's browser and builds up a picture of the visit
in two parts:
- **browser checks**: what the browser says about itself
- **behaviour checks**: how the visitor moves, clicks, types and scrolls

From these it picks a verdict and sends it out as a `bot_probe` data layer
event (for Tag Manager) and a `botprobe` browser event (for everything
else). It sends again whenever the verdict changes.

## When things happen

1. **The tag starts** (Tag Manager fires it on DOM Ready, or the page
   loads the script). It reads a few
   cheap values at once, such as the automation flag and the user agent. It
   starts listening to mouse, keyboard, scroll and page visibility events.
2. **After the page's `load` event**, it runs the browser checks in small
   steps, each waiting until the browser is idle, so none of them gets in
   the way of the page loading or responding.
   - On the first page in a tab, it starts a background worker that reads
     the graphics card name, and reads the screen, window and other device
     details in two steps while the worker works.
   - Later pages in the same tab reuse those device details: they can't
     change mid-visit.
   - On every page, it checks for automation tool traces and whether
     something is reading the console, and looks for bot names in the user
     agent. These describe what is connected to the tab right now, and an
     AI agent can take over a tab halfway through a visit.
3. **First verdict.** When the browser checks and the worker are done, it
   works out a verdict in the next idle period and pushes the first
   `bot_probe` event.
4. **During the visit**, each mouse, key or scroll event only records a few
   numbers. At most every 2 seconds, and only if something happened, it
   re-scores the visit in idle time. If the verdict has changed, it pushes a
   new `bot_probe` event.
5. **When the tab is hidden or the page is closed**, it saves straight away.

So a visitor who lands and leaves gets exactly one event, usually
`clean_no_interaction`. A visitor who reads and clicks may get two or three
as the picture firms up. Use the last event of a page view.

## Browser checks

These count towards the verdict:

| Flag | What it means |
|---|---|
| `declared_bot:<name>` | The user agent names a known bot or tool (see below). |
| `webdriver` | `navigator.webdriver` is true, which browsers set when a script controls them. |
| `headless_ua` | The user agent contains `HeadlessChrome`. |
| `automation_globals:<names>` | Global variables that Selenium, PhantomJS, Playwright and similar tools leave behind. |
| `console_serialised` | An error logged to the console was read back straight away. Tools that drive Chrome through the DevTools Protocol do this; a closed console doesn't. |
| `software_gpu:<renderer>` | WebGL reports a software renderer (SwiftShader, llvmpipe), typical of cloud servers. |
| `outer_window_0x0` | The browser window has no size. |
| `window_equals_screen_dpr1` | The window is exactly the screen size at pixel ratio 1, typical of a headless browser's default. |
| `chrome_0_plugins` | Chrome reports no plugins. Normal Chrome reports its built-in PDF viewer. |
| `notification_mismatch` | The notification permission says "denied" while the permissions API says "prompt", a known headless Chrome trait. |
| `tampered_navigator` | Browser properties have been overwritten to hide automation. |
| `ua_platform_mismatch:<ua>/<real>` | The user agent claims one operating system and the browser reports another. |

These are recorded with a `weak:` prefix and don't count. They are common
on real machines, but useful when you look at a visit by hand:
- `window_bigger_than_screen`, which multi-monitor Macs report
- `rtt_0`, which fast connections report
- `linux_desktop`
- `not_focused_at_load`
- `no_webgl`: the browser has no WebGL at all
- `gpu_check_on_page:<reason>`: the graphics card was read on the page
  instead of in the background worker (see below)

## Behaviour checks

All of these count towards the verdict:

| Flag | What it means |
|---|---|
| `untrusted_events:<n>` | Clicks or keys created by a script, not by a person. |
| `click_without_mouse_path:<k>/<n>` | Most clicks had no mouse movement just before them. People's mice travel to a button. |
| `click_dead_centre:<k>/<n>` | A click landed on an element's exact centre. |
| `click_zero_press:<k>/<n>` | The mouse button was pressed and released faster than a finger can. |
| `text_without_keystrokes` | Text appeared in a field with no key presses (and it wasn't a paste). |
| `uniform_typing_sd:<ms>` | Gaps between key presses were too even for a person. |
| `no_mouse_moves` | Clicked or typed on a mouse-driven device without the mouse ever moving. |
| `scroll_without_input` | The page kept scrolling after loading, with no wheel, trackpad, key, touch or press behind it. |
| `mouse_straight_even:<k>/<n>` | Most mouse strokes were ruler-straight with evenly spaced steps. |
| `acted_in_background:<kinds>` | Clicked or typed while the tab was hidden or not focused. |
| `fast_page_hops:<gaps>` | Several page changes in a row in the same tab, each faster than a person reads. |
| `agent_overlay:<marker>` | An AI agent added its marker to the page, e.g. ChatGPT's `codex-agent-overlay-root` or `data-oai-browser-agent-*` attributes. |

Recorded as weak only:
- `never_visible`: the tab was never on screen
- `foreign_dom`: elements that other browser extensions added

Not moving the mouse is never a flag on its own. Phones, keyboard users and
people who land and leave all do it.

The exact limits for each check are in `src/bot-probe.js`. They are left
out of these docs on purpose, so the docs aren't a ready-made list of what
to fake.

## Verdicts

The first rule that matches wins:

| Verdict | Rule |
|---|---|
| `declared_bot` | A bot name was found in the user agent. |
| `agent_overlay_seen` | An AI agent's page marker appeared. |
| `agent_automated_browser` | Any behaviour flag, and at least one browser flag. |
| `agent_real_browser` | Any behaviour flag, and no browser flags. For example, an agent driving someone's own Chrome. |
| `headless_bot` | Two or more browser flags, no clicks or typing. |
| `bot_device_human_like_input` | Two or more browser flags, but it clicked or typed. |
| `suspect_one_device_flag` | One browser flag, no clicks or typing. |
| `probably_human_one_device_flag` | One browser flag, but it clicked or typed. |
| `likely_human` | Clicked or typed, no flags. |
| `clean_no_interaction` | No flags and nothing to judge yet. |

## Self-declared bots

`DECLARED_NAMES` in `src/bot-probe.js` lists about 130 exact names:
- search engines
- SEO and audit tools
- speed and uptime testers
- AI crawlers and hosted AI browsers
- link-preview fetchers
- web archives
- testing tools

A name only counts as a whole word, so the Slack desktop app (`Slack/4.41`)
is not mistaken for `Slackbot`. When a user agent carries more than one
name, all of them are reported: Lumar, for example, also claims to be
Googlebot, so it shows as `googlebot|lumar.io/spdr`.

Short words like "bot", "spider" or "scan" are never matched on their own,
because real devices contain them:
- CUBOT phones
- the "M bot 60" phone
- the OSCAL "Spider 8" tablet
- the CamScanner app

The broad patterns in bot libraries such as isbot do match some of these.
Run against CrawlerDetect's list of 168,595 real browser, phone, TV and app
user agents, isbot 5.2.4 matched 981 of them. `npm test` runs this list
against the same real-browser sets and fails if any of them match.

The trade-off is coverage. The list catches about 16% of the 44,500
crawler user agents in the public test lists. Most of the rest are plain
fetchers that never run JavaScript, so they would never run this tag
anyway.

A user agent with no bot name means "nothing declared", not "human". AI
agents driving a normal browser usually keep a normal user agent. Claude in
Chrome, Comet and ChatGPT's agent in your own Chrome all do. That is what
the behaviour checks are for.

## The graphics check and its fallback

The graphics card name comes from WebGL. Creating a WebGL context is slow
(see [Performance](performance.md)), so the tag does it in a background
worker. When the worker can't do it, the tag reads the card on the page
instead, in its own idle period, and records why:

| Reason | What happened | Remembered |
|---|---|---|
| `worker_blocked` | The site's Content Security Policy blocks `blob:` workers. | Yes |
| `worker_error` | The browser has no `OffscreenCanvas` in workers (older Safari). | Yes |
| `no_webgl_in_worker` | The browser has no WebGL in workers (some older Safari versions). | Yes |
| `no_worker` | The browser has no workers at all. | No need |
| `worker_timeout` | The worker didn't answer within 5 seconds. | No |

"Remembered" reasons are saved in the browser for a week, so the next pages
skip the worker and go straight to the page check, shown as
`worker_blocked_remembered` and so on. On a site with a strict security
policy, this means the browser sends the site's security report about the
blocked worker once a week per visitor, not on every page view.

Either way the visit gets the same graphics card name. Tested in Chrome
148, WebKit 27.2 (Safari's engine) and Firefox 159.

## What it stores

- `sessionStorage["po_bot_probe_device_v1"]`: the device details read on
  the tab's first page (screen, window, graphics card and so on), so later
  pages in the tab don't read them again. If the user agent changes, they
  are read afresh.
- `localStorage["po_bot_probe_gpu_v1"]`: only when the graphics worker
  failed, the reason and the time, for a week.
- `sessionStorage["po_bot_probe_session_v1"]`: the times of page views in
  this tab, for the fast page hops check. It resets after 30 minutes idle,
  like a GA4 session.

In test mode only, `localStorage["po_bot_probe_v1"]` also keeps the full
record of the last 20 test page views. Normal pages don't write it.

It sets no cookies and sends nothing over the network itself. The result
only leaves the tag as the data layer and browser events, and only your
own tags or code send it anywhere.

## Test mode

Add `?botprobe=1` to the URL of any page running the tag. A box appears
with a small task (type a code word and press submit) and the live verdict
and flags. Point an AI agent at the page, ask it to do the task, and see
what it scored. Add `&label=<name>` to tag the record, e.g.
`?botprobe=1&label=claude-chrome`.

The box contains two traps: text that is hidden from people but readable by
a script, and a link hidden from people. An agent that reports the hidden
reference number gets `read_hidden_text`. One that clicks the hidden link
gets `clicked_hidden_link`. Both exist only inside the test box, never on
normal pages.

In test mode the full record of each page view is kept in `localStorage`,
the last 20 of them. `window.__botProbe.history()` returns them.

On any page, `window.__botProbe.current()` returns the live record, and
`window.__botProbe.latest()` the last result sent out. Both are handy in
the browser console.

## What it can't see

- Anything that doesn't run JavaScript: curl, most link previews and most
  AI crawlers. ClaudeBot and PerplexityBot don't document running scripts,
  and GPTBot has only been seen running small inline ones.
- A careful agent. User agents can be changed. An agent that curves its
  mouse, varies its speed and scrolls with real wheel events looks like a
  person.
- Agents identified only by request headers. ChatGPT's cloud browser signs
  its requests with a `Signature-Agent` header, which JavaScript can't read.
  If you need that, check it on your server and pass the result to the page.
