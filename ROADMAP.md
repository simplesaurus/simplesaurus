# Future features

## Planned for 0.2.2

Left out of 0.2.1 (2026-12-07). Unlike the ideas below, these are meant for the next release.

1. **The editor's code loads in steps** (started: branch `split-editor`, three commits from 2026-11-20).
   - **What:** the build makes one file for each of the editor's libraries (Milkdown's core, CodeMirror, KaTeX, Crepe, Yjs, the app) and loads them one after another with a pause for presses between; the home screen's card pictures are made in a worker; a speed check times how long the window can't answer after launch.
   - **Why it waited:** it and 0.2.1's speed work both redesigned `src/thumb.ts`, `vite.config.ts` and `perf/lib.mjs`. Merging means choosing one design in each file, and it changes how the app starts, which is not a change to make just before a release.
   - **To finish:** merge onto main after 0.2.1, then `npm run perf` in Chromium and WebKit before and after. It is for slower computers: judge it by the checks, not on the laptop it was written on.
2. **A folder tab dragged onto another goes inside it** (not started; asked for 2026-12-07).
   - **What:** on the home page, drag a folder's tab onto another folder's tab to put it in that folder, with everything in it; onto All documents to bring it back to the top.
   - **Needs:** a backend command to move a folder (today `rename_folder` in `src-tauri/src/library.rs` only renames it where it is), taking its side files, kept and sync settings with it as a rename does; tabs take part in the drag that document cards already have (`src/card-drag.ts`, `src/folder-tabs.ts`).
3. **Colour schemes that come with the app** (not started; to be decided).
   - **What:** eight to ten well-known Base16 schemes in the Colour scheme list (Settings → General), so the setting works without a file. Today a scheme is added from a `.yaml` file.
   - **Needs:** the schemes' MIT notice in the licences (`src/licences.ts`). The schemes are at https://github.com/tinted-theming/schemes.
4. **VS Code themes** (not started).
   - **What:** a second reader beside Base16 in `src/theme/formats.ts`, into the same palette (`src/theme/palette.ts`).
   - **Costs:** about fifteen of some 970 colour keys to choose, each with a fallback; code colours are TextMate scopes, with no maintained converter to the editor's highlighter, so a table of our own; a theme comes inside an extension file. Themes can't be fetched from Microsoft's Marketplace by another product (its terms of use): the person supplies the file, or it comes from Open VSX.
   - **Order:** after 3. Base16 was built first because it is a published format of sixteen colours with stated jobs and hundreds of schemes under one licence.

**Built since (2026-11-19):** the local model for claims (as **Citation prediction**, a yes/no prompt to Qwen2.5 1.5B rather than a trained classifier) and local phrase prediction (**Text prediction**, Qwen2.5 0.5B), both in Settings → Local AI. Still open below: the Claude option, and a trained citation-needed classifier if the prompt proves too rough.

Ideas agreed as worth doing later, with what was decided and why. Not
scheduled.

## Smarter claim checking (AI)

**Check claims** (`src/claims.ts`, `src/claims-check.ts`) uses rules, and with **Citation prediction** on (Settings → Local AI) a local model's judgement as well: the rules find sentences with the marks of a claim (figures, "studies show", superlatives, history, research language) and no citation. It catches the obvious cases. It can't tell "our tests show" (no source needed) from "research shows" (needs one), and they miss claims that read like ordinary sentences, which the model catches only roughly. Two ways to go further, both feeding the same underline, card, **Cite…** and **Not a claim**, which stay as they are:

1. **A trained classifier, if the prompted model proves too rough.**
   - **What:** a classifier trained on sentences that need a citation and sentences that don't. There's published work and data on this, built from Wikipedia's "citation needed" tags (Redi et al., 2019, "Citation Needed: A Taxonomy and Algorithmic Assessment of Wikipedia's Verifiability"). Ship it as a small ONNX model run on this computer: in Rust (`ort` or `candle`), or in the web view (`onnxruntime-web`).
   - **Pros:** private and offline, like spelling and grammar; better than rules on claims that look ordinary.
   - **Cons:** a model download (tens to a few hundred MB); trained on encyclopedia prose, so it needs checking against reports and student essays before trusting it; rules stay for figures and dates.
   - **Size:** 2–3 weeks.
2. **Claude, on request.**
   - **What:** a **Check claims with Claude** button sends the document to Claude, which leaves notes on unsupported claims and says what kind of source would fit.
   - **Pros:** by far the best judgement: it understands context, and that a figure in a results section comes from the writer's own data.
   - **Cons:** the document leaves the computer. It runs only when pressed, never automatically, never for internal documents (Jira links, internal sources, `--private` sources), and it needs an API key or the Simplesaurus Server subscription (see the server plan in the library).
   - **Size:** about 2 days. Agents can already do this with the skill and `simplesaurus note`; the button is the one-click version.

**Order:** 2 first, as part of the subscription, because it's cheap and best; then 1 if offline users ask for better than rules.

## Phrase prediction while typing (AI)

**Word completion** (`src/word-completion.ts`) finishes words from the document, library and dictionary. Its ghost text and Tab are made to take any source, so a model can feed longer predictions later with no change to the UI:

- **A local model:** built, as **Text prediction** (Qwen2.5 0.5B through candle, Settings → Local AI).
- **A cloud model:** opt-in per library.
  - Costs: what you type leaves the computer on every pause, so it can never be on for internal documents.
