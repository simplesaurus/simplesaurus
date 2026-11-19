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

## Other pins and checks

- **`yrs` (relay/)** must speak the same Yjs update format as the `yjs` npm package the app uses. After updating either, run `cargo test` in `relay/` (the keep tests decode real Yjs updates) and the keep-it-open check in the guide's sharing section.
- **The server's embedded web app.** `simplesaurus-server` builds `dist/` into itself: run `npm run build` before building the server, or guests get an old page.

## Known issue: a long code block ending at a page boundary

CodeMirror draws only the lines near the visible part of the window and estimates the height of the rest, so the measured height of a long code block can differ by a few tens of pixels depending on what is on screen. When such a block ends right at the foot of a page, its last line can land on the next page at one window size and not at another. Found 18 November 2026 while testing page scaling (`pagination.ts`, `code-pages.ts` `lineTops`). A fix would measure every line of a code block on pages (making CodeMirror draw them all, or measuring from its line heights only once they're all known).

## Local AI tools (ai/, and src-tauri/src/local_ai/ for downloads)

- **A program of its own:** the models run in `simplesaurus-ai` (the `ai/` crate), not in the app. The app starts it with the first request (`serve`: JSON lines on stdin/stdout, described in `ai/src/main.rs`), and it ends when the last model is unloaded, which frees its memory. The command line runs it once per command (`cli/local-ai.ts`). It runs at low priority with one core left free, so typing comes first.
- **Built for AVX2:** `ai/build.mjs` (`npm run build:ai`, run before `tauri dev` and `tauri build`, and by `npm run install:cli`) builds it with `-C target-cpu=x86-64-v3` on x86-64: candle's fast quantised routines are only compiled in for processors with AVX2. The app itself stays built for any x86-64 processor; on one without AVX2 (`simplesaurus_ai::supported`) it never starts the helper, and Settings → Local AI says why. Linux packages install the helper as `/usr/lib/simplesaurus/simplesaurus-ai` (`bundle.linux` in `tauri.conf.json`); the app also looks next to itself and, in debug builds, in `ai/target/release`.
- **Runtime:** candle (pure Rust, no system libraries), pinned to 0.11.1. `ai/src/qwen2.rs` is vendored from candle-transformers 0.11.1, with three additions: `forward_all` (logits at every position, for Fast-DetectGPT), `truncate_kv_cache` (text prediction reuses what it read last time) and a cap on the cached attention masks. When updating candle, re-copy the file from the new version and re-apply them.
- **Dev builds:** `[profile.dev.package."*"] opt-level = 3` in `ai/Cargo.toml`. Without it, inference in a debug build is tens of times slower.
- **Models:** the URLs and byte sizes are in `MODELS` (a size mismatch fails the download). If Hugging Face moves a file, update both.
- **Source evaluator thresholds:** score < 0 human, 0–1 some, ≥ 1 much. Calibrated on 2026-11-19 with the 1.5B model on 8 Wikipedia intros (human: −6.1 to −1.35) and 6 chatbot-style explainers on the same topics (AI: 0.62 to 3.16).
  - Re-run after changing models, in `ai/`: `CAL=~/.cache/simplesaurus-dev/aical cargo test --release calibration -- --ignored --nocapture`.
  - The 7B model has not been calibrated separately; its scores run on the same scale in the paper, but check before trusting its bands.
- **Real-model checks:** in `ai/`, `cargo test --release -- --ignored --nocapture` (needs the models downloaded; includes a check that reusing what text prediction read gives the same words); in `src-tauri/`, `downloads_pause_and_resume` (needs the network).

