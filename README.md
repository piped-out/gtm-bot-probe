# gtm-bot-probe

A Google Tag Manager tag that labels each visit as a person, a bot or an AI
agent, and sends the label to GA4 so you can filter or report on it.

- **Catches what GA4 lets through:** automated browsers, AI agents driving
  a real browser, SEO and speed tools, and rendering crawlers.
- **Doesn't flag bounces:** someone who lands and leaves without touching
  anything is never counted as a bot.
- **Changes nothing on your pages:** no hidden links, no extra elements.
- **Light:** 8 KB compressed. The graphics check runs in a background
  worker, device details are read once per tab, the other checks wait
  until the page has loaded and the browser is idle, and its longest
  single step is about 11 ms even on a cheap phone, well short of the
  50 ms that counts as a long task.
- **No false bot names:** the bot-name check has been run against 169,000
  real browser, phone, TV and app user agents, and matches none of them.

## How it decides

It combines two kinds of evidence:

- **The browser:** automation flags, headless Chrome, software graphics,
  tampered browser properties, and bots that name themselves in the user
  agent (Googlebot, GTmetrix, GPTBot, Claude-Agent and about 125 more).
- **The behaviour:** clicks dead in the centre of a button or with no mouse
  path before them, perfectly even typing, ruler-straight mouse strokes,
  scrolling with no wheel or touch, acting in a hidden tab, racing between
  pages, and AI agent markers on the page.

It pushes a `bot_probe` event to the data layer with a verdict such as
`likely_human`, `clean_no_interaction`, `declared_bot`, `headless_bot` or
`agent_real_browser`, and pushes again if the verdict changes.

## Docs

- [Install](docs/install.md): import the container file, set your GA4 ID,
  check it works, report on it in GA4, consent.
- [How it works](docs/how-it-works.md): every check, every verdict, what it
  stores, test mode, and what it can't see.
- [Performance](docs/performance.md): what it costs the page, measured, and
  how to measure it yourself.

## Quick start

1. In Tag Manager, open **Admin**, then **Import Container**. Choose
   [`gtm/bot-probe-gtm-import.json`](gtm/bot-probe-gtm-import.json) and
   **Merge** it into a workspace.
2. Set the variable `C - GA4 measurement ID` to your GA4 measurement ID.
3. Preview, load a page, and look for the `bot_probe` event.

Add `?botprobe=1` to a page URL to see a test box with the live verdict,
and point an AI agent at it to see what it scores.

## Development

```sh
npm install
npm run fetch-test-data   # downloads the user agent lists into test-data/
npm test                  # fails if any real browser matches a bot name
npm run build             # writes dist/bot-probe.min.js and the import file
npm run perf              # measures the tag's cost with the CPU slowed 4x
```

Edit `src/bot-probe.js`, run `npm run build`, and commit the built files
with the source.

## Licence

MIT, see [LICENSE](LICENSE).
