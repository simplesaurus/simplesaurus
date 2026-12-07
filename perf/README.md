# Speed checks

What a person waits for in Simplesaurus, timed in each engine the app runs
on, against budgets. `npm run perf` builds the app, serves the build, runs
every check and fails if any is over its budget.

    npm run perf                          # build, then everything
    npm run perf -- --no-build            # the last build
    npm run perf -- --only="Settings"     # checks whose name has this in it

First time on a computer: `npx playwright-core install chromium webkit`.

## Where they run

| Setup | Stands in for |
|---|---|
| chromium | Windows (WebView2 is Chromium) |
| chromium, cpu ×4 | a budget laptop: the processor slowed four times |
| webkit | macOS, and Linux (WebKitGTK) |

Playwright's WebKit can't be slowed, so only Chromium has a slow setup. The
backend is stood in for (`lib.mjs` appPage): the checks time the window,
not the disk.

## What's checked

- **Launch:** the home page drawn, from the page starting.
- **Opening a long document** (`long-doc.md`, a copy of the guide as it was
  on 2026-11-25, 15,000 words): when its text shows,
  the longest the window couldn't answer while the rest went in, and when
  it can be typed in (until then its status says "Opening…").
- **Opening a document with maths** (120 sections, 360 formulas in the text
  and 120 blocks): until the formulas on screen are drawn (KaTeX loads
  only for a document with maths), and the longest the window couldn't
  answer until every formula is.
- **Typing in a long document**, at a fast typist's pace, in the default
  layout, in A4 and with the minimap on: each key to the frame that shows
  it (90th percentile).
- **A document four times as long** (60,000 words: the guide four times):
  typing, the longest a key could wait when the work that follows a pause
  in typing runs, selecting by dragging the mouse, and how much more of
  the app's code runs for a key than in the long document (Chromium). A
  key should cost what it does in a short document; the budgets are where
  it stood when the checks were added, to be brought down.
- **Pressing Settings** (after resting on it, as a person does): to the frame
  that shows it.
- **Back while a long document opens:** to the frame showing the home page.
- **Memory** (Chromium): what's still held after opening and closing a long
  document five times, beyond the first time.
- **After launch:** the longest the window can't answer in the 4 s after
  the home page shows, while the editor's code loads (in steps: main.ts
  `EDITOR_STEPS`). A press then waits that long at most.

## Budgets

In `checks.mjs` (`CHECKS`): generous enough that a busy computer doesn't fail
them by chance, tight enough to catch a change that makes something wait on
the whole document again. A check over budget prints `SLOW`. When one fails,
look at what changed before raising its budget, and say why in the commit
that raises it.

The long document is a fixed copy, not the guide itself, so the checks
measure the code against the same text every time: when the guide grew 5%
the freeze opening it grew with it, which read as a slowdown. Replace the
copy only on purpose, in a commit of its own, and note the new times.

## Things learnt about measuring

- Time from when the page gets an event, not from the event's `timeStamp`:
  for keys Playwright sends to Chromium, that's set earlier.
- Type at a person's pace. Keys sent back to back make Chromium hold its
  frames until they stop, which no one typing would see.
- Run Chromium as a browser (`channel: "chromium"`), not the headless shell.
- Run them on a rested computer: before the day's builds and test runs,
  or some minutes after. Straight after heavy work every opening check
  came out two to three times slower for a while, with nothing else
  running (29 November 2026: a regression was looked for across 62
  commits and wasn't there). A sign of it: the un-slowed Chromium numbers
  come close to the four-times-slowed ones.
- For a one-off investigation, see what the launch log says first
  (MAINTENANCE.md: Launch time).
