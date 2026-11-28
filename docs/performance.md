# Performance

The tag is built to cost the page as little as possible. Nothing it does
should be noticeable to a visitor, even on a slow phone.

## The numbers

Measured with `npm run perf` on 27 November 2026, on a quiet Linux desktop
(Intel i7-13700K). The browser was headless Chrome 148 with its CPU slowed
down 4 times (roughly a mid-range phone) and 6 times (a cheap phone). There
were 10 runs of two page views each; each run started a fresh browser.

| Work | 4x typical | 4x slowest | 6x typical | 6x slowest |
|---|---|---|---|---|
| Start-up (the tag's script running) | 4.7 ms | 5.0 ms | 6.9 ms | 8.3 ms |
| Starting the graphics check worker | 1.9 ms | 21.7 ms (once) | 3.0 ms | 3.9 ms |
| Browser check, step 1 (screen, window, device) | 3.2 ms | 5.4 ms | 5.1 ms | 8.4 ms |
| Browser check, step 2 (automation tools) | 2.2 ms | 2.5 ms | 3.0 ms | 3.5 ms |
| Browser check, step 3 (console, bot names) | 1.9 ms | 2.6 ms | 2.3 ms | 2.8 ms |
| First score and data layer push | 4.0 ms | 4.8 ms | 5.8 ms | 7.7 ms |
| Each later save (at most every 2 seconds) | 1.0 ms | 1.7 ms | 1.4 ms | 2.5 ms |
| Each mouse move, scroll, wheel or key event | under 0.1 ms | 1.1 ms | under 0.1 ms | 1.4 ms |
| Each click | 0.1 ms | 0.9 ms | 0.1 ms | 1.4 ms |
| **All of the tag's work for one page view** | **27.8 ms** | **48.4 ms** | **38.0 ms** | **43.4 ms** |
| **Longest single block of work** | | **21.7 ms** | | **8.4 ms** |

The total is not one block. It is a few hundred small pieces spread over
the whole visit (about ten seconds in the test). What can make a page feel
slow is a single block: browsers count any block of 50 ms or more as a
"long task". The tag's longest block is usually under 8 ms, even on a cheap
phone. Starting the graphics worker once took 21.7 ms, in one page view out
of 60; two repeat runs at 4x stayed under 7.5 ms.

Each page view in the test included 15 mouse strokes, 10 wheel scrolls, a
click and 13 typed characters, so the totals include a busy visitor's
events. A visitor who just reads costs less. The test's own timing adds a
little to each of the 227 mouse moves, so the mouse figures are on the high
side.

The tag file is 19 KB, or 7 KB compressed, about the size of a small
image.

### Before the November 2026 changes

The earlier version, measured the same way at 6x, had a longest block of
29 ms and a total of 48 ms per page view. Most of the difference is the
graphics check, which used to create its WebGL context on the page's own
thread: 11 to 16 ms in one unbreakable call in headless Chrome, and up to
about 50 ms in desktop Chrome on a Mac on the first page after the browser
started.

Earlier versions of this page also reported a 42 ms longest block at 6x.
That was the test's mistake: straight after any script that runs for a
while, Chrome draws the page for the first time, and the test counted that
drawing as the tag's start-up. A plain 15 ms wait in place of the tag
showed the same jump. The test now times start-up inside the tag's own
script.

## Why it's cheap

- **Nothing heavy before the page loads.** At start-up the tag reads a
  handful of values and attaches its listeners. Even its storage write
  waits. The browser checks wait for the page's `load` event.
- **The graphics check runs off the page's thread.** Reading the graphics
  card name means creating a WebGL context, one call that can't be split
  up. The tag does it in a background worker on a 1-pixel
  `OffscreenCanvas`, so the page only pays a few milliseconds to start the
  worker.
- **Everything else in small pieces, in idle time.** The other browser
  checks and the first score each run in their own `requestIdleCallback`,
  so the browser fits them between other work. On Safari, which lacks it,
  they use a 1 ms `setTimeout` instead.
- **Event handlers only record numbers.** A mouse move stores a time and a
  position. A click reads the element's position at the moment the button
  goes down, when the browser already knows the layout, so it never forces
  the page to recalculate it.
- **No timers running in the background.** The tag scores the visit when
  something has happened, at most every 2 seconds, and only in idle time.
  On a page where nothing happens, it does nothing.
- **The graphics check cleans up after itself.** It asks for a low-power
  context, and the worker closes as soon as it has answered.
- **Bounded memory.** Everything recorded has a cap: 300 mouse points, 50
  clicks, 200 keys. The page observers that watch for AI agent markers
  switch off after 30 unexpected changes.
- **Small storage writes.** Only a short record of each page view is
  saved, and only the last 20 are kept.

## The graphics card check on real machines

The worker answers the same way in headless Chrome (SwiftShader) and in
desktop Chrome on a Mac (Apple M2 Max). On a real machine the WebGL call
inside the worker can still take up to about 50 ms on the first page after
the browser starts, while the graphics driver warms up, but the page
doesn't wait for it.

## When the worker can't be used

Sites whose Content Security Policy blocks `blob:` workers, and older
Safari, can't run the check in the worker. The tag then reads the graphics
card on the page in its own idle period, the way earlier versions did (see
[How it works](how-it-works.md#the-graphics-check-and-its-fallback)).
Measured with `npm run perf -- --csp`, which blocks the worker:

| Worker blocked | 4x | 6x |
|---|---|---|
| Longest single block (the on-page graphics check) | 20.2 ms | 17.7 ms |
| All of the tag's work for one page view, typical | 35.9 ms | 52.7 ms |

The total is still spread over the whole visit; only the longest block
counts towards a long task.

That block runs after the page has loaded, in idle time, so it doesn't
delay anything the visitor sees, and it stays under the 50 ms long-task
line. On a real desktop's first page after the browser starts it can reach
about 50 ms, while the graphics driver warms up.

## Measure it yourself

```sh
npm install
npm run build
npm run perf                      # headless, CPU slowed 4x, 5 runs
npm run perf -- --runs 10 --slowdown 6
npm run perf -- --headed          # a visible browser with real graphics
npm run perf -- --no-sandbox      # Linux machines that block Chrome's sandbox
npm run perf -- --csp             # block the worker, to time the fallback
```

The test serves a plain article page with the built tag inline. It times
every callback the tag runs: start-up, idle-time checks, saves and event
handlers. Then it acts like a reader: mouse strokes, wheel scrolls, a click
and typing. Add `--sequence` to see each page view's callbacks in order.

Run it on a quiet machine. Other heavy work on the same computer makes
every number jump, sometimes tenfold.
