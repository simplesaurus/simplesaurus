# Maintenance notes

Things to come back to as Simplesaurus's dependencies move on.

## Tauri is pinned to 2.12 (the "unstable" feature)

**Why it's pinned.** The source panel's **Live** view (the site itself, in a browser view laid over the panel) uses Tauri's child webviews, which sit behind Tauri's `unstable` feature. That part of Tauri's API isn't covered by its compatibility promise: a minor release (2.13, 2.14, …) may rename or change it. So `src-tauri/Cargo.toml` pins `tauri = "~2.12"`, which takes 2.12.x bug fixes but nothing newer. Pinned 18 November 2026.

**Updating, every few months or when a Tauri release has something you want:**

1. Read Tauri's release notes for anything about child webviews, multiwebview, `add_child`, `Webview::set_bounds`/`set_position`/`set_size`/`hide`/`show`, or Linux webview containers. If child webviews became stable, the `unstable` feature may no longer be needed at all: remove it.
2. In `src-tauri/Cargo.toml`, raise the pin (for example `tauri = "~2.14"`), then `cargo update -p tauri` and `cargo build`.
3. Fix what breaks. Everything that uses the unstable API is in `src-tauri/src/source_view.rs`, in the section "the live page, in the panel": `live_open`, `place`, the `linux` module, `live_bounds`, `live_hide`, `live_url`.
4. Test the Live view by hand (nothing automated covers the native view):
   - open a document with a cited web page, open the source beside it: the page appears in the panel, at the side, filling it;
   - resize the panel and the window: it follows;
   - open a menu (⋮) and Settings over it: it steps aside, and comes back in the same place, on the same page;
   - switch to Copy and Text: it hides; close the panel and the document: it goes;
   - sign in to a site in it (GitLab): signed in next time too.
5. If Live can't be made to work, nothing else depends on it: the panel falls back to Copy by itself when the view can't be created, and **Open in a Simplesaurus window** (a separate window, stable API) does the same job.

**The Linux workaround.** On Linux, Tauri (through wry) packs a child webview into the window's vertical box, under the editor, instead of where it's asked. `linux::place` in `source_view.rs` rearranges the window the first time: the editor goes into a `gtk::Overlay` with a `gtk::Fixed` layer over it, and the live view is placed on that layer. If a newer wry places child webviews correctly by itself (look for "GtkFixed" in `wry/src/webkitgtk/mod.rs`, `add_to_container`), that workaround can go.

## Updates and the release key

Installed copies update from the address built into them at release time
(RELEASING.md). The release signing key is `~/.tauri/simplesaurus-updater.key`:
back it up; without it, installed copies can never update again. Before
releasing on a new Tauri version, run the local update test in RELEASING.md:
it caught the old version's AppImage runtime staying alive after a restart
(fixed in `updates.rs`, `close_on_restart`).

## Other pins and checks

- **`yrs` (relay/)** must speak the same Yjs update format as the `yjs` npm package the app uses. After updating either (or `y-prosemirror`), run `npm test` and `cargo test` in `relay/`. Both read `tests/yjs-vectors.json`: updates the window's yjs writes for a small document, which the relay's keep test stores and gives back, and the update yrs merged them into, which `tests/yjs-vectors.test.ts` reads (its header says how to write them again when an update changes the bytes). Then run the live-editing check for organisations (`shots/org-live.mjs`, under Organisations below).
- **`playwright-core`** is pinned to an exact version in `package.json`, so the speed checks' browsers don't change between runs. Raise it on purpose, then re-run `npm run perf` and adjust budgets only for a real change.
- **Node.js shipped with the app** (`scripts/fetch-node.mjs`, pinned to 24.18.0) runs the `simplesaurus` command on computers without Node.js. `npm run fetch:node` (run before `tauri dev` and `tauri build`) downloads it once into `node-runtime/`, checked against the checksums in the script; the Linux packages install it as `/usr/lib/simplesaurus/node`. Connect to Claude copies it to `~/.local/share/simplesaurus/node` beside the command's script and points the launcher there (`claude.rs` `install_command_in`), since an AppImage runs from a different place each time; a copy without it falls back to the computer's own `node`. The command is built for Node 20 or later (`build:cli`). Raise it with the LTS line, a few times a year: change `VERSION` and the checksums (from nodejs.org's `SHASUMS256.txt` for that version), then run `cargo test --lib claude::` (it runs the command on the shipped Node with nothing else on the PATH). The script has the checksums for Linux, macOS and Windows (x64 and arm64); the macOS and Windows packages carry it as a resource (`tauri.macos.conf.json`, `tauri.windows.conf.json`).
- **`tauri-plugin-updater`** follows Tauri: when raising the Tauri pin, update it too (`cargo update -p tauri-plugin-updater`) and run the local update test in RELEASING.md.

## Speed: launch time and the speed checks

- **Speed checks:** `npm run perf` (see `perf/README.md`) times launching,
  opening a long document, typing, pressing Settings, going back while a
  document opens, and memory, in Chromium (also slowed four times, for a
  budget laptop) and in WebKit, against budgets. Run it after any change to
  the editor, its plugins, the home page or the styles; a check over budget
  fails it.
- **The launch log:** every launch adds a line to `launch.log` in the app's
  data folder (`~/.local/share/simplesaurus/` on Linux; never sent
  anywhere): milliseconds from the process starting to each step
  (`setup-done`, `page-loaded`, `first-frame`, `page-code`,
  `settings-fonts`, `home-drawn`, `editor-code`). When launching is slow on
  someone's computer, ask for that file: it says which step is slow there.
- **The freeze log:** builds made on this computer (`tauri dev`, the dash
  launcher's build; not releases, `freeze_log::enabled`) add a line to
  `freeze.log`, beside `launch.log`, for each freeze over 300 ms: the
  backend's main thread (pinged every 200 ms, with whether it was computing
  or waiting on the disk) and the window's script thread (a 100 ms timer,
  with the input and the commands at the time), plus every command slower
  than 300 ms. Commands are timed through `src/invoke-timing.ts`, which the
  `invokeTiming` plugin in `vite.config.ts` puts in place of
  `@tauri-apps/api/core` (not in tests). When someone says the window
  freezes, ask for that file.
- **Commands that write to disk are async** (`#[tauri::command(async)]`):
  a command that isn't runs on the main thread, and an `fsync` on a busy
  disk froze the window for seconds (November 2026). Make new writing
  commands async too (a test in `src-tauri/src/lib.rs`, `MAIN_THREAD`,
  lists the few that may stay on the main thread), and have the window send saves to one file through
  `inOrder` (`src/in-order.ts`), since async commands can finish in any
  order. Files the app can make again (the page map) use `write_cache`,
  which doesn't wait for the disk.
- **What we found** (November 2026): in WebKitGTK, each font the styles
  name but the computer hasn't got made the first frame slower, the more
  fonts installed the slower (a second on a laptop with many). So the
  interface and document fonts ship with the app (STYLE.md: Type).
- **The first frame** is the home page's outline in index.html (the same
  classes as home.ts, almost no text), drawn before the app's code runs.
  Tried and dropped: showing a saved copy of the home page instead. Its
  text had to be drawn before the shipped fonts were in, which made both
  the first frame and the home page later in WebKit.
- **Known cost:** for a moment after the home page shows, the editor's
  code is loaded and run in one go (about 200 ms on a fast computer, 0.8 s on
  a slow one); a press then waits for it. Splitting the editor's code (Crepe
  features loaded when first used) would shorten it.
- **Known cost:** adding each piece of a long document as it opens takes
  50–300 ms in WebKit (Crepe's components for code blocks, lists and
  tables; ProseMirror re-syncing the selection). Smaller pieces don't
  help much; a cheaper way of drawing those blocks would.

## Nothing waits for ever

A command that panics never answers the window: the promise stays pending,
and whatever is queued behind it (every later save, closing the window)
waits with it. So:

- **Saves have a time limit** (`SAVE_TIMEOUT_MS` in src/doc-saves.ts, 20 s).
  Past it the save counts as failed: red status, the usual retry, and the
  "This document isn't saved" question when leaving. A save that answers
  late can't write over a newer one: the backend checks `base`.
- **Closing the window** is bounded at every step: the saves as above;
  `history_commit` waits at most 10 s for a running sync and then skips
  (the next commit takes the change in; a commit is never cut short, since
  git can leave its lock file behind); ending sharing at most 10 s.
- **Best-effort work after a save or move** (`relink_library`) catches its
  own panics: it never fails, or hangs, what called it.
- **Panics are logged** to freeze.log (`run`'s panic hook in lib.rs), in
  every build: standard error is lost in an installed app.

New work that a person waits on gets a time limit (`inTime` in
src/doc-saves.ts) or never blocks on the network or another lock.

## The minimap (src/minimap.ts)

Off by default (`minimap` in settings.ts; Settings → General and the ⋮ menu). It is in `QUIET`, so switching it doesn't make the document check and measure itself again; `update` sends `simplesaurus:minimap` instead.

- **What it draws:** a canvas, from the document's top-level blocks (`shapesOf`, per document node) at their measured places (`nodeDOM` → `getBoundingClientRect`), scaled so the whole scroll height fits the strip (at most 0.15). Headings (with their words where they fit), text lines, code, figures (images, and code blocks of box-drawing characters), tables, quotes, maths, rules. Marks in a lane at the right edge: flagged claims while the check is on (`findFlags`), notes and suggestions (`collectItems`), find results (`findMatches`). The box over the part on screen is an element moved on scroll, not a redraw.
- **Where:** absolutely placed in `.editor-center`, right of the page and of the notes beside it, left of the root's scrollbar, below the formatting bar and above the citations corner button; 40–96 px wide, hidden when there's less room, when the root scrolls sideways (book layout) and at phone width.
- **When it redraws:** 300 ms after the last change to the document, the claims check or the find query, then in an idle callback (a timeout in WebKit, which has none); also on resizes of the root or the document, and theme changes. A long document is measured a slice at a time in idle moments; a change meanwhile starts it again. Off, the plugin view has no `update` hook (it's added and removed with the setting), so ProseMirror doesn't call it, and nothing else listens.
- **Speed check:** "typing, long document, minimap on" in `perf/checks.mjs`, with the same budgets as typing with it off.

## Known issue: a long code block ending at a page boundary

CodeMirror draws only the lines near the visible part of the window and estimates the height of the rest, so the measured height of a long code block can differ by a few tens of pixels depending on what is on screen. When such a block ends right at the foot of a page, its last line can land on the next page at one window size and not at another. Found 18 November 2026 while testing page scaling (`pagination.ts`, `code-pages.ts` `lineTops`). A fix would measure every line of a code block on pages (making CodeMirror draw them all, or measuring from its line heights only once they're all known).

## Local AI tools (ai/, and src-tauri/src/local_ai/ for downloads)

- **A program of its own:** the models run in `simplesaurus-ai` (the `ai/` crate), not in the app. The app starts it with the first request (`serve`: JSON lines on stdin/stdout, described in `ai/src/main.rs`), and it ends when the last model is unloaded, which frees its memory. The command line runs it once per command (`cli/local-ai.ts`). It runs at low priority with one core left free, so typing comes first.
- **Built for AVX2:** `ai/build.mjs` (`npm run build:ai`, run before `tauri dev` and `tauri build`, and by `npm run install:cli`) builds it with `-C target-cpu=x86-64-v3` on x86-64: candle's fast quantised routines are only compiled in for processors with AVX2. The app itself stays built for any x86-64 processor; on one without AVX2 (`simplesaurus_ai::supported`) it never starts the helper, and Settings → Local AI says why. Linux packages install the helper as `/usr/lib/simplesaurus/simplesaurus-ai` (`bundle.linux` in `tauri.conf.json`); the app also looks next to itself and, in debug builds, in `ai/target/release`; `SIMPLESAURUS_AI` names another copy. `ai/build.mjs` always builds into `ai/target`, ignoring `CARGO_TARGET_DIR`: its AVX2 flags would otherwise rebuild a shared target folder each time, and packaging looks for the helper there. `npm run install:cli` copies it into `cli/dist/` for the command line.
- **Runtime:** candle (pure Rust, no system libraries), pinned to 0.11.1. `ai/src/qwen2.rs` is vendored from candle-transformers 0.11.1, with three additions: `forward_all` (logits at every position, for Fast-DetectGPT), `truncate_kv_cache` (text prediction reuses what it read last time) and a cap on the cached attention masks. When updating candle, re-copy the file from the new version and re-apply them.
- **Dev builds:** `[profile.dev.package."*"] opt-level = 3` in `ai/Cargo.toml`. Without it, inference in a debug build is tens of times slower.
- **Models:** the URLs and byte sizes are in `MODELS` (`ai/src/lib.rs`; a size mismatch fails the download). If Hugging Face moves a file, update both.
- **Source evaluator thresholds:** score < 0 human, 0–1 some, ≥ 1 much. Calibrated on 2026-11-19 with the 1.5B model on 8 Wikipedia intros (human: −6.1 to −1.35) and 6 chatbot-style explainers on the same topics (AI: 0.62 to 3.16).
  - Re-run after changing models, in `ai/`: `CAL=~/.cache/simplesaurus-dev/aical cargo test --release calibration -- --ignored --nocapture`.
  - The 7B model has not been calibrated separately; its scores run on the same scale in the paper, but check before trusting its bands.
- **Real-model checks:** in `ai/`, `cargo test --release -- --ignored --nocapture` (needs the models downloaded; includes a check that reusing what text prediction read gives the same words); in `src-tauri/`, `downloads_pause_and_resume` (needs the network).


## Organisations and the shared folder (server/, relay/, src-tauri/, src/)

- **Server state:** `server/src/state.rs`, one `data/state.json` (organisations, members with role and admin flags, hashed keys). A server from before organisations has its `members.json` migrated on first start (kept as `members.json.migrated`).
- **The shared folder** is a git repository per organisation (`data/orgs/<id>/org.git`), served like a member's library backup (`backup.rs`); a view member's pushes are refused (and its app doesn't push). In the app it is a second history (`history::Hist::org`, `.simplesaurus/org.git`, work tree `<library>/<organisation's folder>/`), which the library's history excludes; `.simplesaurus/org` names the folder. `lib.rs` syncs it every minute and after each commit; an unreachable server is the `"offline"` outcome, not an error. The folder gone from the library, or all of several files gone at once, is never committed (`commit_at` returns an error, shown in Settings → Organisation), and the backend won't rename or delete the folder itself (`holds_org_folder` in library.rs).
- **Live editing:** `POST /api/org/live` opens a members' room (`relay` `open_members`): no host, no codes, its document in memory only, closed when the last person leaves; the first person in seeds it (`"seed": true`), after syncing the folder (`fresh` in `joinOrgRoom`; a sync slower than 3 s is left to finish later), so a room doesn't start from a copy older than the last push. Anyone let in while the room has no document is told so (`"empty": true` in `admitted`) and waits for it instead of filling it too, which doubled the text; if the filler leaves first, someone waiting who may edit is asked instead (`{"type":"seed"}`). A view member never fills it: its app shows its own copy until someone who can edit opens the document, never saves a document it can only view (`DocSaves` opened read-only), and its sync takes everyone's changes but never pushes (sync.rs `Member`; Settings says when changes made on that computer stay there). A room is named by the document's path; when a new title renames the file while it is live, each app tells the server (`followRename` in org-live.ts, `POST /api/org/live/rename`) and the room is found under the new name too until it closes (relay `alias`, refused when another document is open live under that name). A dropped or refused connection is tried again while the document stays open (`stayLive` in org-live.ts: after 2 s, 5 s, 15 s, then each minute); a rejoin merges what was typed meanwhile, from the room's text when the connection dropped (`orgLeft` in app.ts). A synced change to a document open live is merged into it, not reopened. Each app also syncs its own copy of a live document, so sync must not merge two copies of one room as if two people had worked apart (where someone kept typing between the two syncs, that clashes): the window tells the backend which document is open live (`org_live_mark`, on joining, cleared on leaving, on the room ending and when the window starts), each save of it is kept in a record in memory (`LIVE` in lib.rs, sync.rs `Live`), and sync leaves the file as it is when the remote's text is one this app had for it in that session (an earlier state of the same room). A remote text this app never had is a real change and is merged as before. Known gap: apps save 700 ms after the text stops changing, so a pause near that can be saved on one computer and not the other; then the two copies are merged as before and can still clash. Not done yet: the room doesn't record which commit it was filled from, so a joiner whose file is the synced text keeps the room's, even if older. Recording the commit alone isn't enough: a joiner whose file is a later state of the room, pushed by a member, would then merge it with the room from the fill commit and clash where someone kept typing; the joiner also has to know which commits are the room's own. App side: `src/org-live.ts`, joined from `openEditorNow`; roles map onto the guest roles (`roleFor` in app.ts). End-to-end check: `~/.cache/simplesaurus-dev/shots/org-live.mjs` against a running server (see its header).
- **Clashes:** `merge.rs` returns each clash (`Clash`: base, ours, theirs, and what it wrote); sync and `merge_text` record them in `.simplesaurus/conflicts/` (`conflicts.rs`), keyed by the document's path, and a record follows its document to a new title, folder or folder name and through the trash (`side_files_moved` in library.rs, which moves its page map too); `src/conflicts.ts` is the editor, which finds the merge's text in the document and puts the chosen text in its place (a place changed since is left alone). The merged text must survive the editor's save unchanged: `tests/conflicts.test.ts` checks it.
- **Admin:** `server/src/admin.rs` (`/api/admin/*`, scoped to the admin's rights; never titles or contents), reached through the app's `server_admin` command (paths under `/api/admin/` only) by `src/admin.ts`.
- **Not done yet:** links across networks for people without the app (the server no longer serves the web app; `viaServer()` in share.ts is false); a suggest member's pushes are trusted to be suggestions (the app enforces it, the server can't check); a removed member holding a live room's address can stay in that room until it closes.

## Citing organisation documents (src/org-cite.ts, cli/org-source.ts, history.rs `pin`)

A document in the organisation's shared folder can be a source; nothing else in the library can (people reading the citing document couldn't open it), and both the app (`org_cite_version` in lib.rs) and the command (`addOrgSource` in cli/simplesaurus.ts) refuse one. The citing document can be anywhere.

- **The version.** A source is the document at one commit of the folder's history (`.simplesaurus/org.git`): the commit that last changed it, whose author (a member's name, `shareName`) and year make the entry. Its text is the export's (`orgText`: `cleanMarkdown`, then without front matter), so hidden blocks, notes and suggestions aren't in it; pages, receipts, `--quote` and `source read` are as for any source.
- **Changes not yet committed are committed first,** then pinned; not pinned by a hash of the file, as files outside git are, because that version would exist only on this computer and no one else could ever open it. The app commits the whole folder under the `HISTORY` lock with `commit_at`, as its committer would a minute later. The command has no libgit2, so it commits with git, and only the cited file (`git commit -- <file>`), in the member's name, "Edited <title>"; libgit2 won't commit when the branch moved after it read it ("current tip is not the first parent"), so if the two meet, the app's commit fails once and is made at its next try, and neither commit is lost. Neither marks the commit as an agent's (the app reads `agent-writes` from the library's `.simplesaurus`, never the folder's).
- **The entry** (`orgCitation`, written by `entryParts` in citestyle.ts): `Lovelace, A. (2025). *Launch plan* [Organisation document]. [Acme/plan.md](../Acme/plan.md) (version 3f2a1c9)`. The link is relative to the citing document (`relativeHref`, percent-encoded as Obsidian writes it), so the command writes it at `cite` time, not when the source is added; its text is the document's path when cited and isn't updated when it moves (the link is). `(version …)` takes the place of "accessed", and `entryFields` (references.ts) reads the kind, link text and version back, so editing the entry in the citation window keeps them. Another version of the same document is another entry (`plan-2`), in the command and in the window.
- **Links:** the rewriter reaches bibliography entries like any other line (tests/link-vectors.json has a case for each document moving), with the usual rule for the shared folder: a member's private documents that cite a shared one aren't rewritten when another member moves it.
- **Privacy:** sources are kept in `~/.cache/simplesaurus/sources/` (`cacheDir` in cli/sources.ts), on this computer only: not in the library, so neither the library's history nor the shared folder carries an organisation document's text anywhere. The window keeps no text at all. The entry has only the title, the author, the path and the commit. Nothing is looked up (no Citoid) or archived: the public-link check treats a relative `.md` link as private before anything else (`isDocumentLink` / `is_document_link`, `document` in tests/public-check-vectors.json), `simplesaurus archive` refuses a source id, path or link of one, and the app's link menu archives only web links. `source check-ai` runs on this computer, so it may.
- **Not done:** no warning when the cited document has a newer version; **Open beside** has nothing to show for one (`entryUrl` takes only web links), though its link opens it in Obsidian.

## Links between documents (cli/links.ts, src-tauri/src/links.rs)

When a document's path changes (a move, its folder renamed, a new title renaming the file), links to it are rewritten so they keep finding it, in Obsidian's formats. Two copies of the rewrite, one per language: `cli/links.ts` (the command line) and `src-tauri/src/links.rs` (the app). Both run the cases in `tests/link-vectors.json` (`tests/links.test.ts`, `cargo test links`): add a case there for any change of rule, and make both pass.

What a link finds (checked against help.obsidian.md, "Internal links" and Settings → "New link format", November 2026; Obsidian doesn't document how it picks between two notes of one name, so that rule is ours):

- `[[Name]]` (no `/`): the document of that file name anywhere in the library, ignoring case; if several have it, the one in the linking document's folder; otherwise none (an ambiguous link is left as it is).
- `[[folder/Name]]`: that path from the library's folder, else the only document whose path ends so. `[[./x]]`, `[[../x]]`: relative to the linking document.
- `[text](path/Name.md)`: relative to the linking document's folder first; else, with no `/`, by file name as `[[Name]]`; else from the library's folder. Only destinations ending in `.md`; `%XX` decoded, `<…>` taken as written.

A link is rewritten only when, after the change, the same text found the same way would no longer find the document it found before (so links to documents that didn't move are left alone, except one whose name a move or new title made ambiguous: it gets the path form). Rewritten as: a bare name stays a bare name if that still finds it uniquely, else the full path from the library's folder (Obsidian's "shortest path when possible"); a path-form wikilink gets the new full path; a relative Markdown link gets the new relative path (`./` kept where it had one); a Markdown link by name gets the new name or, if that's ambiguous, a relative path. `#Heading`, `#^block`, `|alias`, `!` embeds, link text, a `"title"`, `.md` on wikilinks, `<…>` or `%20` style and characters the link had percent-encoded are all kept.

Never touched: fenced code, code spans, HTML comments (the hidden `<!-- simplesaurus:… -->` blocks, figures' details included, notes), `[[fig:…]]` figure placeholders, web and `mailto:` links, links starting `/`, images (they're carried by `carryImages` / `images::carry`), reference-style link definitions (`[x]: a.md`, not handled), and destinations with parentheses. Indented (four-space) code blocks aren't recognised as code.

Which documents: every document in the library including Templates; not `.trash` (a trashed document is restored to its old path, where its links worked). Documents in the organisation's shared folder are changed only when a moved document was or is in that folder: a private move never changes everyone's text, so a shared document's link to someone's private document can break. Other members' own documents linking into the shared folder aren't changed when someone else moves a shared document (their sync brings the move, not a rewrite).

Where it runs. Command line: `move`, `folder rename` and `save` (every command whose new title renames the file) in `cli/simplesaurus.ts`, writing with `writeWhole` and `noteAgentWrite`, listing the documents changed on stderr. App: `move_doc_in`, `rename_folder_in` and `save_doc_in` (after the save's lock is let go) in library.rs call `links::relink_library`, which stages each new text and renames it into place under `DOC_WRITES` only if the file still holds what it read, like a save, so it can't write over a window save or a sync merge. The home page's drag and drop and Move to… go through `move_doc`. A rewritten open document reaches the window as an outside change (watch.rs → `changedOnDisk`); the watcher's report is checked against the open document's id after the saves before it, so a self-link rewritten under the name a save is renaming the file to is taken in (tests/doc-saves.test.ts). Not covered: renames brought in by sync from another computer, restoring from the trash, and files renamed by other programs.

Known effect: a title is saved as it is typed, so each intermediate title renames the file and rewrites links to it. Links end up right for the final title, but a passing title that collides with another document's name can leave other links to that document in path form (still correct).

## Figures' details (src/figures.ts, src/figure-plugin.ts)

Since 24 November 2026 a figure's details (`<!-- simplesaurus:figure ID HASH … -->`) are a hidden block at the end of the file, one line a figure in the figures' order, so the body is the image (or drawing) and the caption only. `HASH` is `captionKey`: an FNV-1a hash of the caption's letters and digits, lower case, without its "Figure N." label, citations, references to figures, link targets, tags or comments. The file side (`plainCaption`) and the editor side (`plainOf` in figure-plugin.ts: text nodes, without suggested insertions or `figure_ref` text) must give the same words for the same caption; `tests/figures.test.ts` checks a caption with a credit line, links and code. Don't change `captionKey`: every file depends on it (a test pins one value).

- **The tie** (`tieFigures`, shared by both sides): old-form details take the caption above them; keyed details take the caption with their key (the k-th of a key the k-th); then a run of untied details between two tied ones (or the ends) takes the untied captions between their captions, in order, only if there are as many and each is beside its own kind of picture (a drawing, or an image whose address ends with `original=`). Anything else is tied to nothing: the details are kept (`orphans`), the caption keeps its old label, references read "Figure ?", `check` reports it, and `figure tie` fixes it. Known gap: two diagram figures swapped *and* both captions rewritten in another editor are tied the wrong way round (diagrams have no image to check and no credit to get wrong; their references swap).
- **Saving:** `figuresToEnd` runs first in `metaToEnd` and `forEditor` (and the command's `normalise`): it rewrites every details line with its caption's current key, in the figures' order (untied ones keep their slots), at the end. Old-form lines are not hidden blocks to meta.ts (its `figure` kind requires the hash), so nothing moves them before `figuresToEnd` has read which caption they follow.
- **In the editor** the details are hidden paragraphs like the other blocks. `sync` in figure-plugin.ts updates the key as a caption is typed and deletes the details when the caption paragraph is deleted, unless the same caption is still tied elsewhere (a drag is a delete and an insert); deleted details are remembered by key for the session (`deleted`) and come back when a caption with that key appears untied (cut and paste). The renumbering is in the same appended transaction: ProseMirror doesn't call a plugin's `appendTransaction` again for its own transaction.
- **Live rooms:** the details are nodes of the document, so Yjs carries them; each app updates keys for its own edits only (`isRemote`).
- **The command:** `save` drops details that were tied before a write and are tied to nothing after it when a caption went too (`dropDeletedFigures`): a figure deleted by `section --write` or `write` goes with its details; one changed elsewhere never does.
- **Pandoc/Quarto export** (`pandocFigures`, `export --pandoc`, Export → Markdown → **Pandoc or Quarto figures** setting) follows quarto.org "Cross References" (checked 24 November 2026): `![caption](image){#fig-id}`, a `::: {#fig-id}` div with the caption as its last paragraph for a drawing (Quarto has no figure form for a plain code block; `#lst-` listings are for code), `@fig-id` for references. Citations stay footnotes with the in-text citation written out: the bibliography entries are formatted text, not the structured data `[@key]` and a `.bib` or CSL file would need.
- **Markdown for a target** (`format/targets.ts`, Export → Markdown → **For**, `export --for`): each target is a set of conversions, applied to clean Markdown outside code blocks, front matter aside. What Discord renders is from its support article (25 November 2026). What Confluence shows through `sj page-create` is inferred, not tried on a page: sj converts with pulldown-cmark, and no footnote or maths handling was found in it; if a page shows footnotes or maths properly, the Confluence target can keep them. Slack is not a target: it uses its own markup (`*bold*`, `<url|text>`), and what pasted Markdown does there could not be confirmed.

## Maths (src/maths.ts, src/format/maths.ts, src/maths-render.ts)

Inline `$…$` and `$$` blocks, as Obsidian and Pandoc write them, drawn with KaTeX. Tests: `tests/maths.test.ts` (files, the dollar rule, live rooms, counts and checks), `tests/maths-editor.test.ts`, `tests/maths-export.test.ts`.

- **The dollar rule** (Pandoc's, `tex_math_dollars`): an opening `$` has a non-space right after it; a closing `$` has a non-space right before it and no digit right after it; `$$…$$` in a line has no rule about spaces; `\$` is never a delimiter, and inside maths it doesn't end it. So `$5 and $10`, `$5–$10` and `USD$20` are text. It is written twice and the two must agree: the micromark construct `mathText` in format/maths.ts (reading files, exports, thumbnails) and `mathSpans` (the editor's text, the writer, word counts, checks). A block is a line of only `$$` (or more `$`): anything after it on the line makes it a paragraph (`mathBlock`, wrapping micromark-extension-math's block construct), so `$$$ for the premium tier` can't swallow the rest of the document. An exact `$$` line with no closing line still runs to the end of its container, as a code fence does; the writer escapes a typed paragraph of only `$$` so it never becomes one.
- **In the editor, inline maths is text.** The parser turns each inline maths node back into its source (`inlineToText` in maths.ts), so `$x^2$` is five characters of a paragraph: Yjs, find, copy and paste carry it as written. Maths doesn't run across formatting: `mathSpans` reads one text node at a time. A block is a `math_block` node whose text is the TeX. A dollar sign written `\$` in the file gets the `escaped_dollar` mark (`splitEscaped`), so it is written back escaped; any other `$` is written as it is, except where formatting or code between two of them would make them maths in the file (`withEscapedDollars`, run by `fileMarkdown` before every write). The text writer (`obsidianText`) writes maths spans raw: TeX's `\`, `_`, `*`, `[` aren't Markdown escapes. There is no `$` in the writer's unsafe patterns: Crepe's LaTeX feature (remark-math) escaped every `$`, so files saved before 25 November 2026 have `\$` throughout; those are kept as they are.
- **Showing it** (`mathView`): decorations hide a span's source and put KaTeX's drawing (HTML only; screen readers get the TeX as the formula's name) before it, except while the selection touches it; a block's node view (`MathBlockView`) shows its source only then. ← and → move one place at a time in a paragraph with maths (`stepNearMaths`): left to the browser, they step over hidden source before the editor has seen the cursor arrive next to it. Arrows into a block put the cursor in it (`arrowInto`). Decorations are redone only for blocks a change or the selection touched.
- **What loads when.** Crepe's own class loads every feature, KaTeX included (its LaTeX feature was on by default, in the app chunk, and wrote `\$` for every dollar), so the editor is built from Crepe's parts in `src/crepe.ts`, with Crepe's stylesheet minus `latex.css` in main.ts. After updating Milkdown, compare `crepe.ts` with `@milkdown/crepe`'s `core/crepe.ts` and `default-config` (the code block defaults are copied there). KaTeX's code, styles and fonts (`maths-render.ts`) load when a document's file text has maths (`mayHaveMaths`, from `openEditorNow`, while the editor is made) or when the editor first finds maths (typed or pasted); fonts are files of the app, never fetched from the network. Bundle (25 November 2026): app chunk 2,226 kB → 1,904 kB, main CSS 189 kB → 141 kB; KaTeX 262 kB of code and 30 kB of styles, apart.
- **Speed: what we found** (November 2026, `perf/checks.mjs` "open a document with maths", 360 formulas and 120 blocks). A drawn formula is dozens of elements (the test document: about 57,000), so anything that restyles the whole page costs a tenth of a second or more. Three things did: (1) a sibling selector for the title's top margin (`h1:not(:not(…) ~ h1)`), with the virtual cursor's element changing on every update, restyled the whole document on every change, typing included: replaced by a class on the first block (`first-block.ts`); (2) Chromium's built-in MathML styles, switched on for good by the first MathML element, have `:nth-child` rules that make every later change of structure restyle whole subtrees (opening the guide took about twice as long with one MathML element on the page): the editor draws without MathML and names each formula by its TeX (`role="math"`, `aria-label`), and only exports carry MathML; (3) turning read-only off and taking the focus at the end of opening restyle everything: a long document's maths beyond its start is drawn after that (`drawMathsLater`/`drawMathsNow`), a part of 20 blocks a frame from the top, and each formula's drawing takes its turn within 6 ms a frame (`waiting`), showing its TeX meanwhile. Not checked: whether the Export preview of a document with maths (MathML, in its own frame) switches those styles on for the editor too, and whether WebKit has the same cost.
- **Exports:** `print.ts` draws maths with KaTeX through `mathHtml`, passed in by export.ts once `exportMaths` has loaded it, with KaTeX's styles and their WOFF2 fonts written into the page as data (about 380 kB; every font, not only those used). The preview's frame and the PDF window need nothing from outside the page. PDF pages are laid out after `document.fonts.ready` when the page has maths (`plLayout`, then `pl-paged` for the preview's zoom). Thumbnails show maths as its TeX (`mathHtml(null)`); the home page's preview (library.rs `preview_of`) leaves blocks out.
- **Counts and checks:** a formula is one word (word-count.ts); grammar (`checkable`) and the claims check blank maths out; code blocks and `math_block` are skipped as code.
- **Not handled:** formatting or a suggestion over part of a formula's source (it then reads as text, or the file gets markup inside the maths); `\(…\)` and `\[…\]`; Obsidian's `$$` inside a callout or list is handled as any other container. A live room with an app from before maths: the older app has no `math_block` or `escaped_dollar`.

## Obsidian notes (src/obsidian.ts, src/format/meta.ts)

What Obsidian writes must come back unchanged when Simplesaurus saves a note. `tests/obsidian.test.ts` opens and saves each case in an editor set up as the app's; `tests/cli-obsidian.test.ts` runs the command on a note with front matter. Run both after updating Milkdown, remark or `mdast-util-to-markdown`.

- **Wikilinks, embeds and callouts.** The Markdown writer (`mdast-util-to-markdown`'s `safe`) escapes any `[` that could start a link, which turned `[[Note]]` into `\[\[Note]]` and `> [!note]` into a plain quote. `obsidianText` in `src/obsidian.ts` replaces Milkdown's text writer (`remarkStringifyOptionsCtx` `handlers.text`, set by `obsidianStringify` in app.ts) and writes as they are: `[[…]]` and `![[…]]` on one line with no brackets inside (any `|alias`, `#heading`, `#^block`; also `[[fig:id]]`), and `[!type]` with an optional `+`/`-` at the start of a paragraph in a quote. The rest of the text is escaped as before, with the characters around each kept piece as its context; in a table cell, `|` inside a wikilink is still written `\|` (as Obsidian writes it). So a `[[…]]` typed in Simplesaurus is saved as a wikilink too. They show as plain text in the editor. If Milkdown's own text handler changes (`@milkdown/core` `remark-handlers.ts`: it keeps trailing spaces), `obsidianText` copies its rule for plain pieces: check it still matches.
- **Front matter** (a YAML block at the very top: `---`, then a `key:` or `#` comment line, up to `---` or `...`; a blank or other line after the first `---` makes it a horizontal rule, as Pandoc reads it). The editor never sees it as Markdown, which turned it into a rule and a setext heading. `forEditor` (format/meta.ts) makes it a hidden `properties` block at the end of the editor's text, byte for byte, its head the number of blank lines after it; `metaToEnd`, run on every save, puts it back at the top. It goes in through every way file text enters the editor: the document opening (`splitForOpening(forEditor(…))` in app.ts) and `docFromFile` (merges, outside changes, conflict choices, rejoins). `stripMeta`, `metaBlocks`, `setMeta` and `cleanMarkdown` leave it alone (Markdown export keeps it at the top). Titles (app.ts `titleOf`, cli/core.ts `titleOf`, library.rs `title_of`, which names the file), the home page's preview and thumbnail (`preview_of`, `head`, thumb.ts), word counts, the command's headings, sections, outline and check, and HTML and PDF export (print.ts `buildDocument`) read the text after it (`withoutFrontMatter`, Rust `without_front_matter`: keep the two rules the same). `simplesaurus write` keeps the old front matter unless the new text has its own (`keepFrontMatter`). A read-only line at the top of the page lists its keys (`metaHide` in meta-blocks.ts); there is no properties editor.
- **During a live session** the front matter is in the room: it's a hidden block of the editor's document like the others, so the room's Yjs document carries it to everyone, each app writes it back to the top when it saves, and a joiner taking the room's document gets it once. A merge (`merge_text`, sync) works on whole files, front matter included.
- **Maths** (`$…$`, `$$` blocks): drawn, and kept byte for byte; see Maths below.
- **Kept without any code:** `==highlight==`, `#tag`, `%%comment%%`, `^block-id`, Mermaid fences, footnotes, and task lists (`- [ ]`; app.ts sets the bullet to `-`).
- **Not handled:** wikilinks and embeds aren't links in the editor (no following, no completion); a wikilink split by formatting inside it (`[[a *b* c]]`) is escaped as before; front matter can't be edited in the app, and selecting the whole document and deleting it deletes the front matter too, as it does the other hidden blocks; Obsidian's `%%` comments and callouts are plain text and quotes in exports to HTML and PDF.
