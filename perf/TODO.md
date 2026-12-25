# Speed: what to do next

The work planned for the `performance` branch, most useful first. Tick an
item when it is merged; add what was measured before and after.

Where the list came from: the freeze log and launch log of one laptop
(9–11 December 2026, 1000 freeze lines, 48 launches; a library of 204
documents, 5.2 MB), and the code. That laptop was short of memory and
swapping, so its times are high: only causes that would hold on any
computer are listed, and each item says how to measure it properly.

## 0. First: an answer at once, in a long document

What makes the app feel slow is waiting after a key, a click or a press
while a long document is open. So the measure is one thing done, to the
frame that answers it: `node perf/profile.mjs --only=responses` (add
`--engine=webkit` for the times alone in WebKit). In the 60,000-word
document, 11 December 2026, one run each on a busy laptop:

| What was done | Chromium before | Chromium now | WebKit now |
|---|---|---|---|
| A letter typed (the first; the next) | 125, 17 ms | 84, 16 ms | 62, 39 ms |
| Backspace | 38 | 29 | 81 |
| Enter | 40 | 88 | 78 |
| Undo | 33 | 45 | 71 |
| A click in another paragraph | 15 | 13 | 33 |
| A double click | 113 | 46 | 193 |
| Ctrl+B | 168 | 21 | 31 |
| One turn of the wheel | 1 | 1 | 19 |
| Page Down | 144 | 51 | 63 |
| Ctrl+A | 1586 | 1838 | 273 |
| Ctrl+End | 51 | 51 | 104 |
| Ctrl+F | 29 | 49 | 45 |
| A letter in find | 957 | 84 | 210 |
| Escape (find closed) | 494 | 39 | 61 |
| Settings pressed | 15 | 20 | 58 |

About 100 ms is where a wait is noticed. (Times under that move by tens
of ms from run to run here: Ctrl+B and Page Down weren't changed.)

- [x] **A letter in find marked every match in the document**, tens of
      thousands for one letter, and the editor rebuilt the page of every
      block with one, drawn or not. Now only the matches in drawn blocks
      are marked (`matchesToMark` in `src/find-replace.ts`), and the
      rest as they are scrolled to.
- [x] **Diagrams drawn again at every key**: a block holding its source
      under its drawing was drawn afresh, to see whether it had been
      edited by hand, at each change to the document (`chartLinks` in
      `src/diagrams/plugin.ts`; about 4 ms a key). Now remembered by
      block, as the other kinds were.
- [x] **Ctrl+A: 1.8 s in Chromium (Windows), 0.3 s in WebKit.** Done on
      branch `select-all-popup` (not this one): Ctrl+A opens a menu, Copy
      everything and Delete everything, in 22 to 36 ms in Chromium and
      23 ms in WebKit (`src/whole-document.ts`, with a budgeted check in
      `npm run perf`). Ctrl+A a second time still selects everything, at
      the old speed.
- [ ] **A letter in find, WebKit: 210 ms.** Find what is left
      (`findAll` over the whole document at each letter is one part).
- [ ] **A double click, WebKit: 193 ms.**
- [x] **Headings scanned at every key** (item 5).
- [ ] **`plan` in `src/culling.ts` at a scroll** (item 5).
- [ ] These as speed checks with budgets in `npm run perf`, so they hold.
- [ ] The same in a document of your own with tables, footnotes and
      diagrams (`--doc=FILE`). The first try typed nothing: the click
      didn't land in the text. Find why, then measure.

### At 100,000 words

Documents of this length are ordinary for some people, so measure at it
(`--doc=FILE` with `longDoc(7)` from `perf/lib.mjs`). Done on 22 December
2026, each timed beside the old code on a busy laptop:

| For each | Before | Now |
|---|---|---|
| letter in find (`findAll`) | 61 ms | 9 ms |
| pause in typing: words to suggest | 107 ms | 0.2 ms |
| pause in typing: the word count | 31 ms | 0.4 ms |

The command's `append` went from 32 s to 2.4 s, `check` from 23 s to 1.3 s
(`tests/long-documents.test.ts` holds them to growing with the length).

- [ ] The file's text made for saving at each pause (`changed` in
      `src/app.ts`: `fileMarkdown`, then `metaToEnd`) still goes through
      the whole document.
- [ ] Opening: 22 s busy in Chromium with the profiler on. Mostly
      ProseMirror making the page.

## 0.5 Memory

- [ ] Measure first: what the window's process, the backend and the
      local models hold with nothing open, with a long document open, and
      after closing it. Seen on 11 December with the app idle: window
      128 MB, backend 49 MB resident, on a computer that was swapping, so
      the true figures are higher. `npm run perf` has one memory check
      (what is kept after five documents); nothing measures the total.
- [ ] Then: what holds it. To look at first: the grammar checker (20 MB
      of WebAssembly, before its own memory), the whole library's text
      held for word completion, every document's text read for the home
      page (item 1), screens made ahead.

## 1. Keep an index of the library in memory

- [x] What is worked out from each document (its card, its words) is kept
      in the backend until its file changes, by time and size
      (`src-tauri/src/file_cache.rs`; search keeps its text the same way).
      No watcher is needed: each file is looked at, not read.
- [x] `list_docs` answers from it.
- [x] `library_words` answers from it (counts kept per document, added up
      when asked).
- [x] A check that a file that hasn't changed isn't read again.
- [ ] Kept over a restart, so that the first listing after launch reads
      nothing either.

**Before:** `summary_of` (`src-tauri/src/library.rs`) reads every document in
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

## 5. What the profiler found (11 December 2026)

`node perf/profile.mjs` runs the speed checks' scenes in Chromium with its
profiler on and puts each sample down to the source file it came from.
One run, on a busy laptop: read the shares, not the milliseconds.

| Scene | Busy | Browser itself | Libraries tied to the page | The app's own files | Pure text work |
|---|---|---|---|---|---|
| Launch, 40 documents | 268 ms | 67% | 3% | 7% | 23% |
| Open, 15,000 words | 2057 ms | 29% | 51% | 12% | 8% |
| Open, 60,000 words | 8024 ms | 40% | 37% | 15% | 8% |
| Typing, 15,000 words | 1803 ms | 57% | 23% | 16% | 4% |
| Typing, 60,000 words | 2485 ms | 44% | 26% | 30% | 0% |
| Scrolling, 15,000 words | 2372 ms | 74% | 10% | 13% | 4% |
| Scrolling, 60,000 words | 2743 ms | 79% | 2% | 19% | 0% |

"Browser itself": layout, styles, drawing, garbage. "Tied to the page":
ProseMirror, Milkdown, CodeMirror, Vue, DOMPurify. "Pure text work":
micromark and mdast (Markdown read and written) and Harper (grammar,
which is Rust already, as WebAssembly).

**Moving code to Rust is not worth it.** What Rust could take is the pure
text work: at most 8% of a scene with a document open. The rest needs the
page. And a call to the backend carries the document there and back as
text, which for a long document costs about what it would save. The one
place it is a quarter of the time is launch, where it is 61 ms (below).

What is worth doing is in the app's own files, in TypeScript:

- [ ] **Scrolling: `plan` in `src/culling.ts` (line 375).** 433 ms of the
      533 ms the app's own code took scrolling 60,000 words, and 198 ms of
      310 in 15,000. It reads the page's layout (`offsetParent`,
      `getBoundingClientRect`) and writes rules in turn, so some of the
      browser's 79% is its doing too. The likeliest cause of the freezes
      in item 3: write the scrolling check first, then this.
- [x] **Typing: diagrams were drawn again at every key.** Done: item 0.
- [x] **Typing: headings scanned at every key.** Done: the numbers and
      names are worked out again only when a heading has changed (0.75 ms
      a key to 0.13 with 300 headings, 22 December 2026). It was `scan` in
      `src/headings-plugin.ts` and `src/headings.ts` (line 106): 161 ms in
      the same run, about 2 ms a key, and it grows with the document. Skip
      it when the change is inside a block that isn't a heading.
- [ ] **Opening: `src/word-count.ts` (line 75)** takes 44 ms in one go
      opening 15,000 words; `src/a11y/names.ts` (line 81) 62 ms opening
      60,000. Do them in pieces, or after the document can be typed in.
- [ ] **Launch: the home page reads each card's Markdown** for its
      thumbnail (micromark, 61 ms of 268 for 40 cards). Keep the drawn
      thumbnail with the index of item 1, by the file's modified time, or
      draw only the cards on screen.

The largest single cost is not ours to move: ProseMirror making the page
for a document as it opens (`prosemirror-view`, 503 ms of 2057 at 15,000
words), with DOMPurify (82 ms) and Floating UI (90 ms) beside it. Worth
asking what calls DOMPurify and Floating UI so often while a document
opens.

## Measuring

- `node perf/profile.mjs` for where the window's time goes, by file.
- `npm run perf` on a rested computer, before and after each item
  (`perf/README.md`, "Things learnt about measuring").
- The freeze log and launch log (`MAINTENANCE.md`, "Speed") for what the
  checks stand in for and can't time: the disk and the backend.
