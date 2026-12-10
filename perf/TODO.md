# Speed: what to do next

The work planned for the `performance` branch, most useful first. Tick an
item when it is merged; add what was measured before and after.

Where the list came from: the freeze log and launch log of one laptop
(9–11 December 2026, 1000 freeze lines, 48 launches; a library of 204
documents, 5.2 MB), and the code. That laptop was short of memory and
swapping, so its times are high: only causes that would hold on any
computer are listed, and each item says how to measure it properly.

## 1. Keep an index of the library in memory

- [ ] One index in the backend of every document (title, preview, head,
      times, word counts), keyed by path, modified time and size, kept
      up to date by the file watcher (`watch.rs`).
- [ ] `list_docs` answers from the index.
- [ ] `library_words` answers from the index (counts kept per document,
      added up when asked).
- [ ] A check that the second listing of a library reads no files.

**Now:** `summary_of` (`src-tauri/src/library.rs`) reads every document in
full on every call. The home page calls `list_docs` twice (documents and
templates); the cite dialog and document links call it again;
`library_words` reads the whole library and runs two regular expressions
over it each time a document opens (`src/word-completion.ts`). The cost
grows with the library.

**Seen:** `list_docs` slower than 300 ms 71 times (median 485 ms, longest
3.2 s); `library_words` 41 times (median 579 ms, longest 3.7 s). The two
commands most often under way when the window froze.

## 2. Launch: find where the time before the page goes

- [ ] Launch marks inside `setup` (`src-tauri/src/lib.rs`): before and
      after starting the watcher, and when the window is made.
- [ ] If the watcher is slow to start, start it on a thread of its own.
- [ ] The watcher leaves out `.simplesaurus/` (the history repository)
      and `.trash/`: it watches the library's folder recursively, and
      `problems.log` shows it using up the system's limit on watched
      folders inside `.simplesaurus/history.git`. Check first what
      relies on events from those folders (the open request file is at
      the top, so not that).

**Seen** (medians of 48 launches): process start to `setup-done` 0.9 s;
to `page-loaded` another 0.9 s; to `home-drawn` another 0.7 s; to
`editor-code` another 0.3 s. So 1.9 s of 2.6 s passes before any of the
window's code runs, and nothing yet says how much of the first 0.9 s is
ours.

**Not on the list:** splitting the editor's code. It is loaded a step at
a time already (`EDITOR_STEPS` in `src/main.ts`).

## 3. A speed check for scrolling

- [ ] `npm run perf` scrolls a long document by wheel, in Chromium and
      WebKit: the longest the window can't answer, and the 90th
      percentile from wheel to frame.
- [ ] The same in the 60,000-word document, where far blocks aren't
      drawn and are drawn again as they come near.
- [ ] Fix what it finds.

**Seen:** about 150 window freezes whose last input was the wheel in the
editor, typically around 500 ms. The log has no stack for the window's
thread, the scroll listeners found are all passive and light, and some of
it is the laptop swapping: the check is to tell the app's part from the
computer's.

## 4. Smaller

- [ ] `update` in `src/settings.ts` sends only the settings that changed
      (`save_settings` in `config.rs` already merges key by key), and
      sends nothing when none did. Now each change sends and rewrites all
      of them (15,000 characters here). Slower than 300 ms 60 times,
      median 0.8 s; async, so it doesn't freeze the window.
- [ ] See whether anything on screen waits for `ai_warm` (median 6.5 s),
      `addons_catalogue` (median 10 s) or `fetch_calendar` (median
      1.1 s). They are async; they matter only if a press waits for them.

## Measuring

- `npm run perf` on a rested computer, before and after each item
  (`perf/README.md`, "Things learnt about measuring").
- The freeze log and launch log (`MAINTENANCE.md`, "Speed") for what the
  checks stand in for and can't time: the disk and the backend.
