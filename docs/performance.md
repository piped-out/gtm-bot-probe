# Performance

The tag is built to cost the page as little as possible. Nothing it does
should be noticeable to a visitor, even on a slow phone.

## The numbers

Measured with `npm run perf` on 27 November 2026, on a quiet Linux desktop
(Intel i7-13700K). The browser was headless Chrome 148 with its CPU slowed
down 4 times, which is roughly a mid-range phone. There were 10 runs of two
page views each; each run started a fresh browser.

| Work | Typical | Slowest seen |
|---|---|---|
| Start-up (the tag's script running) | 6.3 ms | 7.5 ms |
| Browser check, step 1 (screen, window, device) | 2.8 ms | 3.6 ms |
| Browser check, step 2 (automation tools, bot names) | 3.7 ms | 4.2 ms |
| Browser check, step 3 (graphics card) | 10.2 ms | 11.7 ms |
| Saving the record (at most every 2 seconds) | 1.1 ms | 1.9 ms |
| Each mouse move, scroll, wheel or key event | under 0.1 ms | 0.9 ms |
| Each click | 0.1 ms | 0.9 ms |
| **All of the tag's work for one page view** | **32.5 ms** | **39.7 ms** |
| **Longest single block of work** | | **16.5 ms** |

Each page view in the test included 15 mouse strokes, 10 wheel scrolls, a
click and 13 typed characters, so the totals include a busy visitor's
events. A visitor who just reads costs less.

With the CPU slowed 6 times (a cheap phone), the typical total was 49 ms
and the longest single block was 42 ms.

Browsers count any block of work of 50 ms or more as a "long task", the
kind that can make a page feel sluggish. The tag stays under that even on
the slowest setting.

The tag file is 18 KB, or 7 KB compressed, about the size of a small
image.

## Why it's cheap

- **Nothing heavy before the page loads.** At start-up the tag reads a
  handful of values and attaches its listeners. The browser checks wait for
  the page's `load` event.
- **Heavy work in small pieces, in idle time.** The three browser checks
  each run in their own `requestIdleCallback`, so the browser fits them
  between other work. On Safari, which lacks it, they fall back to a
  1 ms `setTimeout`.
- **Event handlers only record numbers.** A mouse move stores a time and a
  position. A click reads the element's position at the moment the button
  goes down, when the browser already knows the layout, so it never forces
  the page to recalculate it.
- **No timers running in the background.** The tag scores the visit when
  something has happened, at most every 2 seconds, and only in idle time.
  On a page where nothing happens, it does nothing.
- **The graphics check cleans up after itself.** It uses a 1-pixel WebGL
  canvas in low-power mode and releases it straight away.
- **Bounded memory.** Everything recorded has a cap: 300 mouse points, 50
  clicks, 200 keys. The page observers that watch for AI agent markers
  switch off after 30 unexpected changes.
- **Small storage writes.** Only a short record of each page view is
  saved, and only the last 20 are kept.

## The graphics card check on real machines

These numbers come from headless Chrome, which draws graphics in software.
On a real computer the graphics check (step 3) usually costs about the
same. It can cost up to about 50 ms on the first page after the browser
starts, while the graphics driver warms up (measured in desktop Chrome on a
Mac, with the CPU slowed 4 times). It still runs in idle time after the
page has loaded, so it doesn't delay anything the visitor sees.

## Measure it yourself

```sh
npm install
npm run build
npm run perf                      # headless, CPU slowed 4x, 5 runs
npm run perf -- --runs 10 --slowdown 6
npm run perf -- --headed          # a visible browser with real graphics
npm run perf -- --no-sandbox      # Linux machines that block Chrome's sandbox
```

The test serves a plain article page with the built tag inline. It times
every callback the tag runs: start-up, idle-time checks, saves and event
handlers. Then it acts like a reader: mouse strokes, wheel scrolls, a click
and typing. Add `--sequence` to see each page view's callbacks in order.

Run it on a quiet machine. Other heavy work on the same computer makes
every number jump, sometimes tenfold.
