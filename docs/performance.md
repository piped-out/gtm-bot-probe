# Performance

The tag is built to cost the page as little as possible. Nothing it does
should be noticeable to a visitor, even on a slow phone.

## The numbers

Measured with `npm run perf` on 3 December 2026, on a Linux desktop (Intel
i7-13700K). The browser was headless Chrome 148 with its CPU slowed down 6
times, roughly a cheap phone. Each run started a fresh browser and loaded
two pages in the same tab: the tab's first page, which reads the device
details, and a later page, which reuses them. 18 runs.

| Work | 1st page in a tab | Later pages | Slowest seen |
|---|---|---|---|
| Start-up (the tag's script running) | 8.2 ms | 5.4 ms | 11.0 ms |
| Reading the tab's saved device details | 2.2 ms | 1.8 ms | 3.4 ms |
| Starting the graphics check worker | 4.8 ms | skipped | 5.8 ms |
| Screen and window | 2.5 ms | skipped | 3.0 ms |
| Other browser details | 2.3 ms | skipped | 3.2 ms |
| Noting the page view | 0.9 ms | 0.9 ms | 2.1 ms |
| Automation tool traces | 3.8 ms | 2.3 ms | 4.8 ms |
| Console check and bot names | 3.0 ms | 2.5 ms | 4.8 ms |
| First score and data layer push | 4.6 ms | 3.0 ms | 8.2 ms |
| Each later save (at most every 2 seconds) | 1.3 ms | 1.4 ms | 3.3 ms |
| Each mouse move, scroll, wheel or key event | under 0.1 ms | under 0.1 ms | 1.6 ms |
| **All of the tag's work for the page view, apart from mouse moves** | **45.0 ms** | **27.6 ms** | |
| **Longest single block of work** | | | **11.0 ms** |

Mouse moves add about 2 to 7 ms per page view on top. They are left out of
the totals because they swing most with whatever else the computer is
doing; their handler is the same in every version.

At 4x (roughly a mid-range phone) the totals including mouse moves were
27.7 ms for the tab's first page and 18.5 ms for later pages, with a
longest block of 5.5 ms.

The total is not one block. It is a few hundred small pieces spread over
the whole visit (about ten seconds in the test). What can make a page feel
slow is a single block: browsers count any block of 50 ms or more as a
"long task". The tag's longest block was 11 ms, its start-up; everything
after the page loads runs in pieces of 8 ms or less, even on a cheap phone.

Each page view in the test included 15 mouse strokes, 10 wheel scrolls, a
click and 13 typed characters, so the totals include a busy visitor's
events. A visitor who just reads costs less.

The tag file is 20 KB, or 8 KB compressed, about the size of a small
image.

### Earlier versions

Before 3 December 2026 every page read all the device details again and
saved a 20-visit history. Measured alternately with the current version in
the same runs, it took 43.3 ms on the first page and 34.2 ms on later
pages (apart from mouse moves). Later pages are now about 20% cheaper; the
tab's first page costs about the same, slightly more for writing the
device details to the tab.

Before 27 November 2026, the version then had a longest block of 29 ms
at 6x and a total of 48 ms per page view. Most of the difference is the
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
- **Device details once per tab.** The screen, window and graphics card
  can't change mid-visit, so later pages in a tab reuse them and skip the
  worker. Only the checks for what is connected to the tab right now run
  on every page.
- **Small storage writes.** Normal pages keep no visit history; that is
  only kept in test mode.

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
