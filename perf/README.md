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
- **Opening a long document** (the guide, 11,000 words): when its text shows,
  and the longest the window couldn't answer while the rest went in.
- **Typing in a long document**, at a fast typist's pace, in the default
  layout and in A4: each key to the frame that shows it (90th percentile).
- **After launch:** the longest the window can't answer in the 4 s after
  the home page shows, while the editor's code loads (in steps: main.ts
  `EDITOR_STEPS`). A press then waits that long at most.
- **Pressing Settings** (after resting on it, as a person does): to the frame
  that shows it.
- **Back while a long document opens:** to the frame showing the home page.
- **Memory** (Chromium): what's still held after opening and closing a long
  document five times, beyond the first time.

## Budgets

In `checks.mjs` (`CHECKS`): generous enough that a computer doing a little
else doesn't fail them by chance, tight enough to catch a change that makes
something wait on the whole document again. A check over budget prints
`SLOW`. Run them on a quiet computer: other programs busy on every core
show up as time the window couldn't answer. When one fails, run it again
(`--only=`); if it fails again, look at what changed before raising its
budget, and say why in the commit that raises it. To compare two versions
on a busy computer, alternate them run by run.

## Things learnt about measuring

- Time from when the page gets an event, not from the event's `timeStamp`:
  for keys Playwright sends to Chromium, that's set earlier.
- Type at a person's pace. Keys sent back to back make Chromium hold its
  frames until they stop, which no one typing would see.
- Run Chromium as a browser (`channel: "chromium"`), not the headless shell.
- For a one-off investigation, see what the launch log says first
  (MAINTENANCE.md: Launch time).
