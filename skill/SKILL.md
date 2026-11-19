---
name: simplesaurus
description: Simplesaurus is the user's Markdown document app; this skill makes documents, reports, notes and diagrams in it, which the user sees in the app's window as they are written. Use it whenever written work is meant for the user to read rather than for the codebase (a report, spike write-up, plan, summary, notes), when the user says Simplesaurus, when they want a box-drawing diagram (flowchart, sequence, tree, layers, timeline) in a document, when sources need citing in a document, and when they ask for feedback, notes or suggested edits on one of their Simplesaurus documents.
---

# Simplesaurus

Simplesaurus documents are plain `.md` files in a library folder; the app watches that folder, so anything written there appears in the user's window straight away. The `simplesaurus` command does everything the app does. `simplesaurus help` and `simplesaurus diagram --help` are the source of truth for commands and diagram syntax: read both before your first use in a session.

If `simplesaurus` is not on the PATH: `cd ~/repos/folio && npm run install:cli`.

## Writing a document

Work in this order; each step has a test for done.

1. **Plan.** If you're writing in an existing document, run `simplesaurus attachments <id>`: an assignment brief or rubric attached to it sets the task, word limit, structure and referencing style, so read it in full with `--read` and plan to it. Decide the headings and which claims will need a source. `simplesaurus templates` lists each template with what it is for and what it is not for; if one fits, start from it: `simplesaurus new --title "…" --template <name>`, else `simplesaurus new --title "…"`. Documents can live in folders (`simplesaurus folders`); add `--folder <folder>` when the user keeps related documents together. Keep the id it prints. *Done when* the document exists and you know every section you will write.
2. **Read sources, in full.** For each source: `simplesaurus source add <url|doi|file>`, then `simplesaurus source read <id>` and every further `--page` it names. Collect the `⟦receipt part …⟧` codes as they appear (several per page, spread through the text); together, in order, joined by `-`, they are the source's receipt. *Done when* you hold the full receipt for every source you will cite. A source that won't load (a PDF, a page that needs a browser) cannot be cited: say so in the text instead.

   **Check web sources for AI writing.** Before relying on a web source you don't already trust (a blog, a vendor page, an unknown site), run `simplesaurus source check-ai <id>`: a model on this computer estimates how much of its text reads like AI-generated writing (up to a minute; it needs 150 words or more). If it says some or much of it reads like AI, it is a warning sign, not proof: prefer a primary or better-known source for the same claim, and tell the user which source was flagged. If it exits 2, the model isn't downloaded: carry on without it and tell the user it can be downloaded in Settings → Local AI.

   **Code is a source too.** A file in a git repository is added as a line range pinned to the current commit, with a permalink to those exact lines on the repository's host: `simplesaurus source add path/to/file.py --lines 120-164 --author "<organisation>"` (the author defaults to the repository's owner on its host). Add one tight range per part of the code you discuss, rather than whole files, so each citation points at the lines that support it (several at once: `--lines 1-8,231-240`, then `simplesaurus source read <id> <id> …`); a docstring or comment block is often the best evidence for a design claim. Uncommitted changes are flagged in the entry and get no permalink, so cite committed code where you can. Files outside git (your own benchmark or test output, a crate in `~/.cargo/registry`) are added the same way and pinned by a hash of their contents, so measurements you made are cited like any other evidence.
3. **Draft section by section.** `simplesaurus section <id> "Heading" --write` replaces one section from stdin; `simplesaurus outline <id>` shows the shape and word counts. A new section: `simplesaurus section <id> "Heading" --create --after "Previous heading"`. A template is a skeleton. The italic paragraph under each heading says what to write there: follow it, then replace it with the section's content (it's ordinary text, so leaving it in would publish it; `check` reports any left). Rename placeholder headings like `## <First point>` to real ones; delete a section whose guide starts "Optional" when it doesn't apply, guide and all; set the metadata line (`**Date:**`, `**Status:**`, `<name>` fields) to true values or delete fields that don't apply. Something only the user can supply (a name, a date, a decision) gets `[NEEDS INPUT: what is needed]` in place of a guess: at most three per document, and tell the user about each. Rewriting a section that already has citations: keep its `[^key]` markers in the new text. To change a few words anywhere, `simplesaurus replace <id> --old "…" --new "…"` keeps markers and metadata intact. *Done when* every section says what it should.
4. **Diagrams.** `simplesaurus diagram <kind>` with the source on stdin prints a block (the art in a ```` ```text ```` fence plus a hidden source comment); put it where it belongs with `--into <id> --section "Heading"` (or include the whole block in the section's text). On save the source comment moves to the end of the file, where the app finds it by its fingerprint: that is expected. A `warning:` on stderr means part of the drawing was lost: restructure the source until there is none.
   **Figures.** A web source's images appear in its text as `⟦image N: alt · url⟧`. When a chart or diagram from a source makes a point better than words, add it: `simplesaurus figure add <source-id> --image N --caption "what it shows" --into <id> --section "Heading"` (`--adapted` if you describe only part of it). Refer to it in the text as `[[fig:<id>]]`, which becomes "Figure N". Only public images can be figures (the file links to the Internet Archive's copy).
   **Internal evidence.** Jira issues, Confluence pages and other internal records are cited with their text, which never leaves the machine: save a Jira issue's JSON as returned (or the text) to a file, then `simplesaurus source add <link> --private --file <file>`; retyping the text risks drifting from the original (a plain `source add` of an internal link is refused). A commit is `simplesaurus source add <repo> --commit <sha>`.
5. **Cite.** For each claim that rests on a source: `simplesaurus cite <source-id> --into <id> --after "the claim's exact text" --quote "a passage copied word for word from the source that supports it"`, adding `--receipt <receipt>` the first time you cite that source. The marker goes at the end of the `--after` text, before any closing punctuation; inline code may be part of it. The quote is your evidence: if you can't find a passage that supports a claim, the claim is ungrounded, so reword or drop it. *Done when* every factual claim that isn't common knowledge carries a citation.
   **Pages.** For a document meant to be printed or exported as PDF, set its layout (`simplesaurus layout <id> a4`, or `a4-landscape`, `a4-book`), open it, then `simplesaurus pages <id>` lists where each page starts and which pages end early. Fix awkward breaks in the text: a page left mostly empty before a big table or diagram, or a section that starts on the last lines of a page.
6. **Check and show.** `simplesaurus check <id>` lists what keeps the document from being finished, including sentences that look like claims with no citation (numbers, “studies show”, superlatives, history). Those are rules, so some are wrong: cite each real claim (step 5), and record one that isn't a claim with `simplesaurus not-claim <id> "text from it"`. The rules miss claims that read like ordinary sentences, so once `check` is clean, get a second opinion with `simplesaurus claims <id>`: a model on this computer reads each uncited sentence the rules didn't flag and lists those it thinks need a source. Treat its list like the rules': cite the real claims, `not-claim` the rest. If it exits 2, the model isn't downloaded: skip it. Step 5's judgement still decides what needs a source. *Done when* `check` and `claims` print `OK`, `simplesaurus read <id>` reads well from top to bottom, and `simplesaurus open <id>` says it's on screen (if it says the app isn't running, tell the user where the document is).

For a short note with no sources, steps 1, 3 and 6 are enough: `simplesaurus write <id>` can replace the whole body in one go.

## Giving feedback on the user's document

When asked to review, comment or suggest, leave the user's text in their hands: annotate rather than rewrite, so they accept or reject each change in the app.

- `simplesaurus note <doc> --on "exact text" --text "…"` for a comment.
- `simplesaurus suggest <doc> --replace "old" --with "new"`, `--delete "text"`, or `--after "text" --insert "new"` for a suggested edit. Only the words that differ are marked.

`--on`, `--replace`, `--delete`, `--after` take text copied exactly from `simplesaurus read` output (prose, not code or comments); the first occurrence is used, so pick a phrase that is unique.

## Conventions

Simplesaurus files must read well in any Markdown viewer, so they stay plain GFM:

- **Emoji as Unicode characters** (🔥), never `:fire:` shortcodes.
- **Citations come from `simplesaurus cite`**: GFM footnotes (`[^key]` with a `[^key]: …` entry). The app numbers them and renders the user's citation style, so in-text forms like "(Smith, 2024)" never appear in the file.
- **Diagrams come from `simplesaurus diagram`.** Hand-drawn art has no source, so the user can't edit it in the app.
- **Hidden comments are the app's metadata** (`<!--note: …-->`, `<!--add: …-->`, `<!-- simplesaurus:diagram …-->`, `<!-- simplesaurus:archive …-->`): keep them byte for byte, and add new ones only through the commands.
- **The first `# Heading` is the title** and names the file; `write` and `section` print the id, which changes when the title does.

## Gotchas

- Receipts prove a source's whole text passed through your context; they mean nothing if collected any other way. Read the pages.
- `simplesaurus archive <url> --into <id>` publishes a copy of the page on web.archive.org, permanently. It refuses links that aren't public; when it refuses, leave the link unarchived. A share link (Google Docs, Dropbox, OneDrive and the like) needs `--confirm-public`: pass it only when the user has said, in this conversation, that that page may be made public.
- `source add` sends public URLs to Wikipedia's Citoid service for citation details; for an internal or sensitive URL add `--no-citoid`.
- `simplesaurus export <id>` gives clean Markdown (no metadata, in-text citations) for pasting elsewhere; the document is unchanged.
