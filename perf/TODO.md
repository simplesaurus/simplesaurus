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
- [ ] **Typing: diagrams are drawn again at keys that didn't touch them.**
      `Canvas.render` and `render` (`src/diagrams/canvas.ts`,
      `render.ts`) took 284 ms of 749 typing a sentence in a paragraph of
      the 60,000-word document: about 4 ms a key. `src/diagrams/plugin.ts`
      calls `render` to see whether a diagram was edited by hand, in
      places with nothing kept from the last time. Keep the drawing by
      kind and source. (Find which call first.)
- [ ] **Typing: headings scanned at every key.** `scan` in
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

## 6. From McMaster-Carr's website

Looked at on 11 December 2026 (its own HTML and headers; the articles
about it mostly repeat one video). What makes it fast, and what of it
applies to an app with no network:

| What they do | Here |
|---|---|
| The first response draws the page alone: 84 KB of HTML with 36 KB of styles in it, no stylesheet or script to wait for | Done: the first frame is the outline in `index.html` |
| What differs by person comes in a second request, started at once (a preload), not after the scripts | The backend could start listing the library when the process starts, not when the page asks. Saves about 0.1 s of 2.6 s here: small, and free once item 1 is done |
| The next page is fetched when the pointer is over its link (reported; not checked) | Done: a document's screen is made when the pointer rests on its card (`src/app.ts`, `ahead.ts`) |
| Scripts after the first draw | Done: `EDITOR_STEPS` |
| Images with their sizes set, in sprites, so nothing moves as they arrive | Check the home page's thumbnails and a document's images hold their place before they are drawn |
| Every file cached for a year under a versioned name; a service worker keeps the shell | No network here. The like of it is not starting cold: see below |
| Their own timing sent with every response (`mc-turn`, `mc-req`) | Done: the launch and freeze logs |

- [ ] Decide: keep the app running when its window is closed (or start
      it at sign-in), so opening it shows a window instead of starting a
      process and a web view. 1.9 s of a 2.6 s launch is before the page
      loads. A choice about the product, not only speed: it holds memory
      while closed.

## Measuring

- `node perf/profile.mjs` for where the window's time goes, by file.
- `npm run perf` on a rested computer, before and after each item
  (`perf/README.md`, "Things learnt about measuring").
- The freeze log and launch log (`MAINTENANCE.md`, "Speed") for what the
  checks stand in for and can't time: the disk and the backend.
