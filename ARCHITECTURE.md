# Codebase guide: Simplesaurus

**Date:** 2026-12-01 · **Repository:** [simplesaurus/simplesaurus](https://github.com/simplesaurus/simplesaurus) · **Commit:** `d9ab91759e` · **Written for:** anyone new to the code, including its owner rebuilding their picture of it

## How to read this guide

This guide describes Simplesaurus as it is at commit `d9ab91759e`, the latest on GitHub when it was last updated (1 December 2026). Every claim about the code links, in its footnote, to the exact lines it rests on at that commit, so you can check anything you doubt.

- **Twenty minutes:** read sections 1 to 4. You'll know what the app is, the words it uses, its eight parts, and how one action moves through them.
- **The whole course:** read from top to bottom. Each part's section ends with two questions, whose answers are in section 13.
- **Looking something up:** go straight to [10. Codemap: where is…?](#10-codemap-where-is), or find your question in [11. Questions this guide answers](#11-questions-this-guide-answers).

## 1. What it does

Simplesaurus is a free word processor whose documents are plain Markdown files. You write on a page, as in a word processor, and what's saved is an ordinary `.md` file in a folder you choose, which GitHub, Obsidian or any text editor can also open[^readme-37-40]. That one idea shapes the whole codebase. Everything the app adds (citations, diagrams, suggested edits, decisions, figures) has to live inside a Markdown file and still read well in other apps.

On top of the editor it offers:

- citations and a reference list in the style you choose
- diagrams drawn in text
- suggested edits and comments
- spelling, grammar and other writing tools that run on your computer
- export to PDF, Word, HTML and Markdown
- version history, and sync to a git remote[^readme-42-63]

It also treats Claude as a co-writer. Claude Code writes in your library through the `simplesaurus` command, and has to read a source in full before it may cite it[^readme-42-63].

What it talks to:

```text
                               ┌─────┐
                               │ You │
                               └──┬──┘
                                  │
                                  ▼
                        ┌──────────────────┐
                        │ Simplesaurus app │
                        └─────────┬────────┘
     ┌────────────────┬───────────┴───────────┬────────────────┐
     │ reads,         │ citations,            │                │ shared
     │ writes,        │ archive,              │                │ folder,
     │ watches        │ source panel          │ sync           │ rooms
     ▼                ▼                       ▼                ▼
┌─────────┐      ┌─────────┐           ┌────────────┐  ┌───────────────┐
│ Library │      │ The web │           │ Git remote │  │ Shared server │
└─────────┘      └─────────┘           └────────────┘  └───────────────┘
```

Claude works through the command, which touches only the library and, for sources, the web:

```text
      ┌─────────────┐
      │ Claude Code │
      └──────┬──────┘
             │
             ▼
 ┌──────────────────────┐
 │ simplesaurus command │
 └───────────┬──────────┘
     ┌───────┴───────┐
     │ reads,        │
     │ writes        │ sources
     ▼               ▼
┌─────────┐     ┌─────────┐
│ Library │     │ The web │
└─────────┘     └─────────┘
```

Other Markdown apps read and write the same files in the library.

- **You**, in the app's window.
- **Claude Code**, which runs the `simplesaurus` command in a terminal. The command changes the same files the app has open, and the app shows the change.
- **The library**: the folder of `.md` files on your computer. It is the only place a document lives.
- **The web**: pages and papers being cited, Wikipedia's Citoid service for their details, and the Internet Archive for permanent copies.
- **A git remote**, if you set one up, to sync and back up the library.
- **A shared-documents server**, for an organisation's shared folder.
- **Other Markdown apps**, which read and change the same files.

## 2. Words you'll meet

The words the code and this guide use, before any detail. The eight parts' names are in section 3.

- **Library**: the folder of `.md` files the app shows, by default `~/Documents/Simplesaurus`[^library-1-6]. Found by `library_dir` in `src-tauri/src/library.rs`, and by `library()` in `cli/simplesaurus.ts` for the command.
- **Document id**: a document's path inside the library, such as `Simplesaurus/notes.md`. Templates are under `Templates/`[^library-1-6].
- **Claude Code**: Anthropic's coding agent, which runs in a terminal. It writes in the library with the simplesaurus command, following the skill.
- **Skill**: the instructions Claude Code loads, `skill/SKILL.md`, which the app installs into `~/.claude/skills/simplesaurus`.
- **Tauri command**: a Rust function the window calls with `invoke("name", …)`. All of them are listed in `generate_handler!` in `src-tauri/src/lib.rs`[^lib-517-518].
- **Crepe, Milkdown, ProseMirror**: the editor is ProseMirror, wrapped by the Milkdown library. Crepe is Milkdown's ready-made editor, rebuilt here from its parts in `src/crepe.ts`.
- **Hidden block**: an HTML comment such as `<!-- simplesaurus:diagram … -->` on lines of its own, kept at the end of the file. It holds what only Simplesaurus needs (`src/format/meta.ts`)[^meta-1-30].
- **Footnote marker and entry**: a citation in the file is a GitHub footnote, `[^key]` in the text and `[^key]: …` at the end. The app shows it in your citation style[^citestyle-1-2].
- **Source**: something read in order to be cited (a web page, lines of code, a commit, a private record), cached as one JSON file per source (`cli/sources.ts`).
- **Receipt**: short codes spread through a source's pages. Joined together, they prove the whole text passed through the agent's context[^sources-1-12].
- **Base**: the file text the window last knew, sent with each save so a save never writes over a change it hasn't seen.
- **Outside change**: text written to the open file by anything but this window: Claude, another editor, or sync.
- **`library-changed`**: the event the Rust side of the app sends the window when files in the library change.
- **`agent-writes`**: the list of files the command wrote since the last version, in `.simplesaurus/agent-writes`, so history can mark versions "(with an agent)"[^history-222-232].
- **History**: the library's versions, a hidden git repository at `<library>/.simplesaurus/history.git`[^history-28-33] (not `.git`)[^history-1-21].
- **Shared folder**: an organisation's folder of documents, a git repository on the server and a second history in each member's app.
- **Room**: one live shared document, with a link for each role (edit, suggest, view). Rooms are run by the **relay**, a Rust library used by the server and, for sharing on a local network, by the app[^lib-1-21].
- **Helper**: `simplesaurus-ai`, the separate program that runs the local models.
- **`RENDERER`**: the version of the diagram renderer that drew a piece of art, so an older drawing can be told apart from one edited by hand. It is written in a diagram's hidden source block, so only diagrams that keep one record it[^format-1-34-2].
- **`captionKey`**: a hash of a figure caption's words, which ties the figure's details to its caption.
- **Save queue**: `DocSaves` in `src/doc-saves.ts`, which holds what is waiting to be saved and what is being saved[^doc-saves-1-6].
- **Suggesting mode**: the editor mode in which your changes become suggested edits for someone to accept or reject.
- **Verified source**: one that has been cited once with its full receipt, after which only a quote is needed.
- **AI use line**: a paragraph at the end of a document Claude worked on, citing each Claude session that wrote or reviewed it.
- **Decision**: a question with two to four options, put to the reader in a box they choose from. In the file it is plain Markdown: a heading, a heading for each option, and a list of boxes to tick[^format-1-34].
- **Figure**: a numbered image, diagram or chart with a caption. The text refers to it with an ordinary Markdown link to the figure's id, which the app shows as "Figure 2"[^figures-1-40].
- **Yjs**: a library that keeps one document in step between several people editing it live[^collab-1-7].
- **Qwen2.5, candle, AVX2**: Qwen2.5 is the family of small language models Local AI runs, and candle the Rust library it runs them with[^maintenance-131-133]. AVX2 is a set of processor instructions the helper needs, which most computers since 2013 have[^local-ai-22-42].
- **AppImage**: a Linux app packaged as one file that can be run from anywhere.
- **`dirs`**: the Rust library the app uses to find the system's config, cache and Documents folders[^maintenance-38-39].

## 3. The big picture

Simplesaurus has eight parts. Two of them are front ends: the **Editor** for you and the **simplesaurus command** for Claude. Both use the same three parts of shared code, so a document comes out the same whichever wrote it. The **Native app** sits behind the Editor and does everything that touches the disk. **Local AI** and **Collaboration** hang off it.

```layers
┌───────────────────────────┐ ┌──────────────────────────┐
│          Editor           │ │ The simplesaurus command │
└─────────────┬─────────────┘ └─────────────┬────────────┘
         ┌────┴───────────┬─────────────────┴┐
         ▼                ▼                  ▼
┌─────────────────┐ ┌──────────┐ ┌───────────────────────┐
│ Document format │ │ Diagrams │ │ Sources and citations │
└─────────────────┘ └──────────┘ └───────────────────────┘
```

The two front ends share the code that decides what a file says, so a document comes out the same whichever wrote it. What runs what: the Editor asks the Native app for everything on disk, and the Native app syncs, shares and starts the local models.

```layers
┌────────────────────────────┐
│           Editor           │
└──────────────┬─────────────┘
               │
               ▼
┌────────────────────────────┐
│         Native app         │
└──────────────┬─────────────┘
      ┌────────┴─────┐
      ▼              ▼
┌──────────┐ ┌───────────────┐
│ Local AI │ │ Collaboration │
└──────────┘ └───────────────┘
```

When the command changes a document, it never calls the app: it writes the file, and the Native app's folder watcher notices. (The app does run the command once, to check it is installed, when you connect Claude.)[^claude-277-292]

| Part | Its job | Folder |
|---|---|---|
| **Editor** | the window: the home page, the editor, settings, panels, export | `src/` |
| **The simplesaurus command** | lets Claude and scripts make and change documents | `cli/`, `skill/` |
| **Document format** | what a file on disk looks like, and converting it to and from the editor | `src/format/`, `src/review/`, `src/decisions/`, `src/figures.ts`, `src/obsidian.ts`, `src/meta-blocks.ts` |
| **Diagrams** | text sources drawn as box-drawing art | `src/diagrams/` |
| **Sources and citations** | fetching sources, proving they were read, showing citations in a style | `cli/sources.ts`, `cli/code-source.ts`, `cli/org-source.ts`, `cli/jira.ts`, `cli/public-check.ts`, `src/citestyle.ts`, `src/references.ts`, `src/cite-dialog.ts`, `src/cite-preview.ts`, `src/source-panel.ts`, `src/claims.ts`, `src-tauri/src/source_view.rs` |
| **Native app** | the disk, the folder watcher, history, sync, the Claude connection | `src-tauri/` |
| **Local AI** | small language models that run on this computer | `ai/`, `src-tauri/src/local_ai/`, `cli/local-ai.ts`, `src/local-ai-settings.ts` |
| **Collaboration** | the organisation server, shared folders and live rooms | `server/`, `relay/`, `src-tauri/src/sync.rs`, `src-tauri/src/share.rs`, `src/collab.ts`, `src/org-live.ts` |

Two links the diagram leaves out: the Editor joins a live room directly, over a websocket, and the simplesaurus command runs the Local AI helper itself, once per command that needs it.

## 4. Follow one request

One action goes through most of the app: Claude, in a terminal, runs `simplesaurus cite <source> --into <doc> --after "…" --quote "…"` on a document you have open, and the citation appears in your window a moment later. Diagrams, Local AI and Collaboration aren't involved, except that a new version is synced afterwards.

```sequence
┌─────────────┐  ┌─────────┐    ┌─────────┐  ┌─────────┐  ┌────────────┐     ┌────────┐
│ Claude Code │  │ Command │    │ Sources │  │ Library │  │ Native app │     │ Editor │
└──────┬──────┘  └────┬────┘    └────┬────┘  └────┬────┘  └──────┬─────┘     └────┬───┘
       │     cite     │              │            │              │                │
       ├─────────────▶┤              │            │              │                │
       │              │              │            │              │                │
       │              │  check proof │            │              │                │
       │              ├─────────────▶┤            │              │                │
       │              │              │            │              │                │
       │              │      ok      │            │              │                │
       │              ├◀╌╌╌╌╌╌╌╌╌╌╌╌╌┤            │              │                │
       │              │              │            │              │                │
       │              │  write file  │            │              │                │
       │              ├──────────────┼───────────▶┤              │                │
       │              │              │            │              │                │
       │              │              │            │    watcher   │                │
       │              │              │            ├╌╌╌╌╌╌╌╌╌╌╌╌╌▶┤                │
       │              │              │            │              │                │
       │              │              │            │              │     changed    │
       │              │              │            │              ├───────────────▶┤
       │              │              │            │              │                │
       │              │              │            │              │    read_doc    │
       │              │              │            │              ├◀───────────────┤
       │              │              │            │              │                │
       │              │              │            │              │  show in style │
       │              │              ├◀───────────┼──────────────┼────────────────┤
       │              │              │            │              │                │
┌──────┴──────┐  ┌────┴────┐    ┌────┴────┐  ┌────┴────┐  ┌──────┴─────┐     ┌────┴───┐
│ Claude Code │  │ Command │    │ Sources │  │ Library │  │ Native app │     │ Editor │
└─────────────┘  └─────────┘    └─────────┘  └─────────┘  └────────────┘     └────────┘
```

1. **Claude has already read the source.** Earlier, `simplesaurus source add` fetched and cached its text, and `source read` printed it page by page, with receipt codes spread through it[^sources-149-160].
2. **The command reads its arguments** and reaches `case "cite"`. It refuses a web address in place of a source id, because the source has to be read first[^simplesaurus-1214-1248].
3. **Sources and citations checks the proof.** The receipt is checked until the source has once been cited or made into a figure, and whenever one is given[^simplesaurus-1214-1248]. The quote is checked every time: it must appear in the source, ignoring case, spacing and the style of quotation marks, and be long enough to support something: six words, or for code a whole line or 12 characters[^sources-204-229].
4. **The command finds the document** from the name given to `--into`, by path, id or title[^simplesaurus-399-411].
5. **It chooses the footnote key and entry.** An entry already citing the same address is reused. Otherwise it makes a new key and the entry's text[^simplesaurus-633-649].
6. **The command places the citation.** In `cli/core.ts`, `setEntry` adds the `[^key]: …` line, and `citeAfter` puts `[^key]` at the end of the `--after` text, before any closing punctuation[^core-355-380]. The footnote form itself is Document format's.
7. **The command saves.** `save` tidies the hidden blocks to the end, drops the hidden source of any diagram whose drawing is gone, notes the write in `agent-writes`, writes suggestions and notes back out as quotes, and calls `writeWhole`[^simplesaurus-451-484]. That replaces the file atomically, and only if it still holds what the command read[^files-25-53].
8. **The Native app notices.** Its folder watcher turns the changed path into a document id and sends the window `library-changed`[^watch-48-82].
9. **The Editor takes the change in.** It asks the Native app for the file's text (`read_doc`). The save queue compares it with what the window last saved and what it is saving now. It matches neither, so it is an outside change[^doc-saves-134-166]. `tookOutsideChange` merges it with any unsaved typing[^app-1304-1347].
10. **Only the changed blocks are replaced.** Document format turns the file into an editor document, reading suggestions and notes written as quotes back into tracked changes[^meta-147-156], and the Editor changes just the blocks that differ, outside the undo history[^app-963-977]. An "Agent" cursor shows where, and the new text is highlighted for five seconds[^agent-edits-268-283].
11. **Sources and citations shows the citation in your style.** Its `decorations` plugin reads the citation style setting and draws "(Smith, 2024)" or a number in place of the marker[^references-230-246].
12. **Later, a version is kept.** After a minute without changes[^history-351-385], the Native app commits a version marked "(with an agent)"[^history-222-234], and syncs it if a remote is set[^lib-500-511].

## 5. The parts

Each part has the same six subsections, in the same order, so you know where to look when you come back: its job, what it owns, what's inside, where to start reading, the rules it keeps, and two questions to check yourself.

### Editor

#### Its job

The Editor is everything you see and type into: the web page inside the Tauri window. It starts the window, draws the home page, builds the editor, and plugs every other feature into it. It never touches the disk. It asks the Native app to read and save through Tauri commands, and it takes in changes that Claude, another editor or sync wrote to the file. The simplesaurus command never talks to it directly: it writes the file, and the Editor hears about it from the Native app's folder watcher.

#### What it owns and what it leaves to others

It owns:

- start-up order, and loading the editor's code after the home page has shown[^main-1-4]
- building the editor and its list of plugins
- one editor at a time: opening a document and going home are queued[^app-89-113]
- saving: waiting for a pause, retrying, and checking the file hasn't changed underneath
- taking an outside change in as small edits, shown as an agent editing[^agent-edits-268-283]
- the home page, folders, trash and template gallery, the Settings window, side panels, minimap, page layout and export

It leaves to others:

- what the Markdown says: Document format
- drawing diagrams: Diagrams
- the citation window, cards and source panel: Sources and citations
- files, the folder watcher and history: Native app

#### Inside it

```tree
src/
├── main.ts: start-up, home page first
├── app.ts: opens a document, saves, outside changes
├── crepe.ts: the editor, built from Crepe's parts
├── doc-saves.ts: the save queue
├── agent-edits.ts: an outside change as small edits
├── open-in-pieces.ts: a long document, a piece per frame
├── home.ts: the home page
├── search-bar.ts: the home page's search and its settings (which documents match: library-search.ts)
├── folder-tabs.ts: folders as tabs
├── settings.ts: preferences and the Settings window
├── side-panel.ts: the panels beside a document, each on its chosen side
├── file-tree.ts: the files tree (its rows: file-tree-model.ts)
├── linked.ts: folders outside the library shown with its own (adding one: local-folder.ts)
├── library-actions.ts: moving, renaming and trashing documents and folders
├── library-menus.ts: a document's and a folder's menu, the same in the tree and on the home page
├── resizing.ts: while a panel's edge is dragged, the measuring a new width sets off waits until it is let go
├── minimap.ts: a small picture of the document
├── sea.ts: the sea theme, loaded only when it's on
├── pagination.ts: A4 and book pages
├── print.ts: HTML and PDF export
└── ui.ts: toasts, menus, dialogs
```

Most other files in `src/` are plugins for one feature each, added to the editor in `openEditorNow`.

#### Where to start reading

1. **`src/main.ts`**, the top-level script: the order things start in[^main-72-83].
2. **`openEditorNow` in `src/app.ts`**: reads the file, builds the editor and adds every plugin, in one long `.use(...)` chain[^app-762-782].
3. **`Crepe` in `src/crepe.ts`**: the editor class, and which of Milkdown's ready-made features are on[^crepe-38-53].
4. **`DocSaves` in `src/doc-saves.ts`**: how saving works[^doc-saves-1-6].
5. **`tookOutsideChange` in `src/app.ts`**: what happens when the file changes outside the app[^app-1304-1347].
6. **`renderHome` in `src/home.ts`**: the home page[^home-353-360].

#### Rules it keeps

- **Never more than one editor.** Opening a document and going home are queued, and a newer request makes an older one stop[^app-89-113].
- **Opening a file never rewrites it.** The baseline is set after loading, and file text is made only at the first edit[^app-783-830].
- **A save never writes over a change it hasn't seen.** Each save sends `base`, the text the window last knew, and an outside change is merged in first[^app-174-194][^doc-saves-246-256][^app-1315-1337].
- **The window's own saves aren't mistaken for outside changes.** A file holding what the window saved, or is saving, is ignored[^doc-saves-134-166].
- **An outside change isn't a suggestion, and Ctrl+Z doesn't undo it[^app-963-977].**
- **Nothing can be typed while a long document is still filling in**, because it would be lost[^app-847-857].

#### Check yourself

1. You type a sentence, and half a second later Claude runs `simplesaurus cite` on the same document. What happens to your sentence? [Answer](#editor-question-1)
2. Why doesn't the watcher's report of the window's own save make the document reload? [Answer](#editor-question-2)

### The simplesaurus command

#### Its job

The simplesaurus command is how Claude, or any script, makes and changes documents exactly as the app would. It is a Node.js program in `cli/`, bundled into one file that ships inside the app[^claude-29-31]. It reads and writes the same Markdown files as the Editor, but holds no editor state. Every change is a function from text to text in `cli/core.ts`, which reuses the Document format's and Diagrams' own code, so a document an agent wrote can't be told apart from one written in the app[^core-1-6]. Its changes reach your window only because the Native app is watching the folder[^simplesaurus-1-3].

#### What it owns and what it leaves to others

It owns:

- reading arguments and running each subcommand (`cli/simplesaurus.ts`)
- finding the library and config folders by the same rules as the app
- turning a name like "my-report" into a file
- the text operations: sections, outline, replace, notes and suggestions, placing citations, `check`
- writing a file safely, and only if nobody changed it meanwhile
- keeping links working when a document moves, the review list, and the AI use line
- the skill text agents follow (`skill/SKILL.md`)
- telling the app what it did: the `agent-writes` list[^simplesaurus-426-449] and the `.simplesaurus-open` request[^simplesaurus-1020-1030]

It leaves to others:

- fetching sources, receipts and quote checks: Sources and citations
- drawing diagrams: Diagrams
- reacting to the changed file in the window: Native app and Editor
- running the local models: Local AI

#### Inside it

```tree
cli/
├── simplesaurus.ts: arguments, the library, every subcommand
├── core.ts: Markdown operations, no files or network
├── files.ts: safe writes, side files, trash
├── paths.ts: config, cache and Documents folders
├── links.ts: links kept working after moves
├── review.ts: notes and suggested edits
├── ai-session.ts: which Claude model is writing
├── skills.ts: the diagram skill on or off
└── dist/simplesaurus.mjs: the bundle the app ships
skill/
├── SKILL.md: what the agent is told to do
└── diagrams/SKILL.md: diagrams in chat
```

#### Where to start reading

1. **The argument loop and `main()` in `cli/simplesaurus.ts`**: how flags are read and each subcommand is reached[^simplesaurus-282-297].
2. **`save` in `cli/simplesaurus.ts`**: the one path every edit takes to disk[^simplesaurus-451-484].
3. **The header of `cli/core.ts`, then `citeAfter`**: the pure text operations[^core-355-380].
4. **`writeWhole` in `cli/files.ts`**: how a file is replaced safely[^files-25-53].
5. **The header of `cli/paths.ts`**: why the folder rules are written out twice[^paths-1-8].

#### Rules it keeps

- **A file is replaced only if it still holds what the command read.** Otherwise nothing is written and the command says to run it again[^files-25-53]. The app's save lock is inside the app, so without this check a command could put back text from before your last few words[^maintenance-178-178].
- **Writes are atomic**: a hidden temporary file is synced to disk, then renamed over the document[^files-25-53].
- **`core.ts` touches no files and no network**, and must produce exactly what the app would[^core-1-6].
- **Its folder rules match the app's on every system.** The app uses Rust's `dirs` crate; the command has the same rules written out[^maintenance-38-39].
- **Every write is noted before it happens**, so history can mark it as an agent's[^simplesaurus-451-484]. A failure to note it never fails the write[^simplesaurus-426-449].
- **Agents change documents only through the command**, never by editing the file. The skill says so in bold[^skill-22-22].

#### Check yourself

1. You are typing in a document while Claude runs `simplesaurus cite … --into` on it, and the app saves halfway through. What happens? [Answer](#the-simplesaurus-command-question-1)
2. Why does `simplesaurus cite` refuse a web address as its first argument, and what has to happen first? [Answer](#the-simplesaurus-command-question-2)

### Document format

#### Its job

Document format decides what a file on disk looks like, and converts between that file and the Editor's document. A document is a plain GitHub-flavoured Markdown file. Where Markdown has a way to say something, the file says it that way, so other apps show it and can change it. Suggested edits and notes are quotes after their paragraph, saying in words what to change[^file-form-1-29]. Decisions are headings and a list of boxes to tick[^format-1-34]. A reference to a figure is a link to it[^figures-1-40], and an archived link points at the archived copy[^archive-1-15]. What Markdown has no place for goes in HTML comments, which other viewers don't show[^meta-1-30]: diagram sources, figure details, the AI use record. Older files are read when they are opened and written in the new form on the next save[^meta-147-156]. Its file-only modules contain no editor code, so the simplesaurus command imports them directly[^core-8-17].

#### What it owns and what it leaves to others

It owns:

- **hidden blocks**: `<!-- simplesaurus:KIND … -->` comments on lines of their own, moved to the end of the file on save
- **suggested edits and notes**: in the file, a quote after their paragraph; inside the app and the command, an inline comment form[^file-form-1-29]
- **decisions**, as plain Markdown any editor can answer[^format-1-34]
- **figure captions and details**, tied together by a hash of the caption's words, and references to figures as links[^figures-1-40]
- **archived links**: archiving a link replaces its address with the archived copy's, which names the original[^archive-1-15]
- the narrative-citation marker ("Smith (2024)" rather than "(Smith, 2024)")[^format-1-35]
- the rule for `$` maths[^maintenance-214-214]
- keeping Obsidian's wikilinks and callouts exactly as written[^obsidian-1-16]
- Markdown for each export target, and splitting a long file so it opens fast

It leaves to others:

- how a citation reads: Sources and citations
- drawing diagrams, and reading charts and drawings back into their source: Diagrams
- writing the file: Native app and the simplesaurus command
- the margin cards and Suggesting mode in the window: Editor

#### Inside it

```tree
src/
├── format/
│   ├── meta.ts: hidden blocks, front matter, what the editor reads
│   ├── archive.ts: archived copies in the links themselves
│   ├── maths.ts: the $ rule for maths
│   ├── targets.ts: Markdown for each export target
│   ├── opening.ts: a long file split to open fast
│   └── ai-use.ts: the AI use line and its sessions
├── review/
│   ├── file-form.ts: suggestions and notes as quotes in the file
│   ├── model.ts: the inline form inside the app
│   ├── plugin.ts: file to editor and back; Suggesting mode
│   └── stale.ts: a quote that couldn't be placed
├── decisions/: decisions as headings and boxes to tick
├── figures.ts: figure captions, details and links to them
├── obsidian.ts: wikilinks and callouts kept as written
└── meta-blocks.ts: hidden blocks hidden in the editor
```

#### Where to start reading

1. **The header of `src/format/meta.ts`**: the hidden-block format in one comment[^meta-1-30].
2. **`metaToEnd` in `src/format/meta.ts`**: what every save runs[^meta-90-102].
3. **`docFromFile` and `fileMarkdown` in `src/review/plugin.ts`**: the file to the editor's document, and back[^plugin-37-69].
4. **The header of `src/review/file-form.ts`**: how suggestions and notes are written in the file, and the inline form the app works on[^file-form-1-29].
5. **The header of `src/decisions/format.ts`**: a decision in the file[^format-1-34].
6. **The header of `src/figures.ts`**: how figures are stored[^figures-1-40].

#### Rules it keeps

- **Every reader and writer of hidden blocks goes through `meta.ts`**, which has no editor code.
- **Hidden blocks end up at the end of the file**, so it reads cleanly from the top[^meta-90-102].
- **Another viewer shows the text as it was, with each suggestion or note in a quote after its paragraph.** Anyone can act on one by hand[^file-form-1-29]. (One whose words hold curly quotes can't be written that way, and stays an inline comment[^file-form-1-29].)
- **A suggestion is never placed on a guess.** If its quoted words aren't in the paragraph above exactly once, it stays a quote, marked with Remove in the app and listed by `check`[^stale-1-4].
- **`captionKey` must never change**, because every file's figures depend on it[^maintenance-184-184].
- **The `$` rule for maths is written twice**, once for the parser and once for the writer, and the two must agree[^maintenance-214-214].
- **Exports to other tools strip every hidden block and review marker[^meta-113-121].**

#### Check yourself

1. A document has a suggested insertion "with Redis 7.2". What does GitHub show? [Answer](#document-format-question-1)
2. You change a figure's caption in VS Code and move the figure. What happens when the app next opens the document? [Answer](#document-format-question-2)

### Diagrams

#### Its job

Diagrams turns a few forgiving lines of text, such as `A -> B: label`, into box-drawing art that lines up in any monospace font, so a diagram reads in every Markdown viewer[^render-1-16]. How a diagram is kept on disk depends on its kind. A tree, layers, timeline or sequence diagram is its drawing alone, in a code block named after its kind (such as `tree`), read back into its source. It is kept that way only when that source draws it again exactly[^read-art-1-12]. A bar chart is its drawing, with each bar's label and value beside it. A line chart's data is a table, under it or, for a numbered figure, in an appendix[^chart-file-1-29]. Flowcharts and state diagrams, and a drawing that doesn't read back when it is made, are two pieces: the art in a code block named `text`, and its source in a hidden `diagram` block at the end of the file, tied by a hash of the art[^plugin-1-14]. The renderer, the readers and the source format have no editor code, so the simplesaurus command uses them too[^core-8-17].

#### What it owns and what it leaves to others

It owns:

- the eight kinds: flow, state, sequence, tree, layers, timeline, bar and line
- the layout algorithms and the character canvas[^canvas-1-15]. In a flowchart, a line from a box with other arrows enters its target by a column of its own[^render-250-254], and lines that cross are drawn over each other, not joined[^render-648-649].
- which kinds are kept as their drawing alone, reading drawings back into their source, and drawing charts again when their data changes[^chart-file-42-49]
- the plain-character version of the art, for exports[^ascii-1-8]
- the hidden source block's format, and `RENDERER`, the version of the renderer that drew a piece of art
- keeping art and source tied together while you edit, and the forms and window for editing a diagram[^forms-1-3]

It leaves to others:

- reading and moving hidden blocks in general: Document format
- captions and figure numbers: Document format
- `diagram --redraw` and the checks: The simplesaurus command

#### Inside it

```tree
src/diagrams/
├── render.ts: the kinds, render(), layouts, warnings
├── canvas.ts: the character grid and its junctions
├── charts.ts: bar and line charts as text
├── chart-file.ts: charts and plain diagrams in the file
├── read-art.ts: a drawing read back into its source
├── format.ts: the hidden source block, its hash and RENDERER
├── ascii.ts: box-drawing to . ' - | > for exports
├── plugin.ts: ties drawings to sources in the editor
├── dialog.ts: the diagram window, with a live preview
└── forms.ts: a form per kind that edits the source
```

#### Where to start reading

1. **`KINDS` in `src/diagrams/render.ts`**: each kind, with its help text and an example[^render-1-16].
2. **`render` in `render.ts`**: the function that draws any kind[^render-81-92].
3. **`sourceOfArt` in `read-art.ts`, and the header of `chart-file.ts`**: diagrams and charts kept as their drawing[^read-art-1-12].
4. **`src/diagrams/format.ts`**: `hash`, `RENDERER`, and reading and writing a hidden source block[^format-1-34-2].
5. **`findLinks` in `src/diagrams/plugin.ts`**: how a drawing is matched to its source[^plugin-43-70].
6. **`sync` in `plugin.ts`**: keeping them tied as you edit[^plugin-155-184].

#### Rules it keeps

- **Art lines up in any monospace font.** Widths are counted in display cells, with Chinese, Japanese and Korean characters as two[^canvas-18-38].
- **A drawing is its own source only while it reads back exactly.** One changed by hand so that it doesn't is kept as it is, but can no longer be edited as a diagram[^plugin-116-117].
- **In the editor, a hidden source is tied to its art only by the hash of the art.** The command also keeps and redraws a source whose drawing was changed outside the app but still looks like what it draws[^core-265-268]. Deleting the drawing deletes its source, in the editor and, through the command, on save and `--redraw`[^core-265-268]. A hand edit keeps the tie, because the hash is refreshed, but marks the diagram as edited by hand[^plugin-1-14].
- **`RENDERER` goes up whenever a change to `render.ts` changes the art for some source.** Otherwise every older drawing would look edited by hand[^format-1-34-2].
- **In a live shared document, only the app making a change refreshes hashes[^plugin-155-184].**
- **The plain-character version swaps one character for one character**, so no column moves[^ascii-1-8].

#### Check yourself

1. You change how flowcharts are laid out in `render.ts` and forget to raise `RENDERER`. What do people see? [Answer](#diagrams-question-1)
2. Someone fixes a typo in a drawing by hand. Does the diagram lose its source? [Answer](#diagrams-question-2)

### Sources and citations

#### Its job

Sources and citations sits between the outside world and the document. On the command's side, it fetches what a writer cites into a local cache: a web page, a DOI, lines of code, a commit, an organisation document or a private record. It makes the agent prove it read the whole text (the receipt) and that the claim rests on it (the quote)[^sources-1-12]. Then it writes an ordinary Markdown footnote. On the app's side, it turns those footnote markers into "(Smith, 2024)" or a number in your chosen style, shows a card on hover, offers a citation window, and opens a source in a side panel. The file never holds the styled text, only `[^key]`[^citestyle-1-2].

#### What it owns and what it leaves to others

It owns:

- the source cache, source ids, pages and receipts
- checking the receipt and the quote before `cite` and `figure add`
- looking up who wrote something and when: Wikipedia's Citoid service first, then the page's own details[^simplesaurus-623-631]
- code citations pinned to a commit, organisation documents pinned to a version, and private records such as Jira issues
- the check that decides whether an address may be sent to a public service[^public-check-1-4]
- the text of reference-list entries, and the in-text form of each citation style
- in the app: how citations show, the citation window, the hover card, the source panel, and the check for uncited claims

It leaves to others:

- parsing footnotes as Markdown: Document format
- finding and saving the document: The simplesaurus command
- reloading the window: Native app and Editor
- the model that judges which sentences need a source: Local AI

#### Inside it

```tree
cli/
├── sources.ts: the cache, pages, receipts, quote check
├── code-source.ts: line ranges and commits as sources
├── org-source.ts: an organisation document's version
├── jira.ts: a Jira issue's JSON as plain text
└── public-check.ts: may this address go public?
src/
├── citestyle.ts: styles, entry text, in-text forms
├── references.ts: how citations show in the editor
├── cite-dialog.ts: the citation window
├── cite-preview.ts: the card on hover
├── source-panel.ts: a source beside the document
└── claims.ts: rules for uncited claims
src-tauri/src/
└── source_view.rs: fetching for the source panel
```

#### Where to start reading

1. **The header of `cli/sources.ts`, then `receiptParts`**: what a receipt is and why it exists[^sources-149-160].
2. **`case "cite"` in `cli/simplesaurus.ts`**: the whole path of a citation[^simplesaurus-1214-1248].
3. **`ensureEntry` in `cli/simplesaurus.ts`**: how an entry and its key are chosen[^simplesaurus-633-649].
4. **`inText` in `src/citestyle.ts`**: how a style shapes a citation in the text[^citestyle-181-201].
5. **The `decorations` plugin in `src/references.ts`**: how the editor shows citations[^references-230-246].
6. **The header of `src-tauri/src/source_view.rs`**: the backend for the source panel[^source-view-1-7].

#### Rules it keeps

- **No citation without proof of reading.** The full receipt is needed the first time a source is cited, and a word-for-word quote every time[^simplesaurus-1214-1248].
- **A quote has to be long enough to support something**: at least six words of prose, or for code, a whole line or a fragment of at least 12 characters[^sources-204-229].
- **Files hold only the footnote marker**, never the styled form, so changing the citation style changes nothing in the file[^references-1-13].
- **An internal address is never fetched or sent anywhere.** A Jira issue's or private page's text is given with `--private` instead[^simplesaurus-811-817].
- **Citoid sees public pages only[^simplesaurus-623-631].**
- **Code with uncommitted changes gets no permalink**, because there is no commit to link to[^code-source-54-66].

#### Check yourself

1. An agent cites a source a second time without `--receipt`. What is checked? [Answer](#sources-and-citations-question-1)
2. You switch from APA to numbered footnotes. What changes in the `.md` file, and why? [Answer](#sources-and-citations-question-2)

### Native app

#### Its job

The Native app is the Rust side, in `src-tauri/`. The Editor never touches the disk: it calls Tauri commands, and this part reads, writes, renames, deletes and keeps versions[^lib-1-2]. It watches the library folder, so a file written by the simplesaurus command, a text editor or sync reaches the window as a `library-changed` event[^watch-1-9]. It keeps version history as a hidden git repository inside the library folder, and can sync it with a remote[^history-1-21]. It also installs the `simplesaurus` command and the skill for Claude Code, and starts background Claude sessions[^claude-1-9][^agents-1-7].

#### What it owns and what it leaves to others

It owns:

- the library folder and document ids, safe writes, templates, the trash, and renaming a file when its title changes
- keeping links working after a move (the Rust copy of `links.ts`)
- the folder watcher
- version history and sync with a git remote
- the settings file
- Connect to Claude, background agents and updates
- the list of every command the window can call

It leaves to others:

- how a document looks and is edited, and merging an outside change into the open editor: Editor
- what the Markdown says: Document format
- the shared-folder server and live rooms: Collaboration
- running models: Local AI

#### Inside it

```tree
src-tauri/
├── Cargo.toml: Rust dependencies, Tauri pinned to 2.12
├── tauri.conf.json: the window, bundles, update key
├── templates/: the built-in templates
└── src/
    ├── lib.rs: start-up, the background loop, every command
    ├── library.rs: the library folder, ids, saving, trash
    ├── search.rs: searching the text of every document
    ├── linked.rs: folders outside the library shown with its own
    ├── watch.rs: the folder watcher
    ├── history.rs: version history, beside the library
    ├── sync.rs: sync with a git remote
    ├── merge.rs: merging two versions of a document
    ├── links.rs: links kept working after moves
    ├── claude.rs: Connect to Claude
    ├── agents.rs: background Claude Code sessions
    ├── agent_here.rs: "Start agent here": a terminal in a folder running the agent
    └── updates.rs: signed updates
```

#### Where to start reading

1. **`run` in `src-tauri/src/lib.rs`**: `.setup`, which starts the watcher and the background loop, and `generate_handler!`, the list of every command the window can call[^lib-517-518].
2. **`save_doc_now` in `library.rs`**: how a save works, including the `base` check[^library-875-899].
3. **`watch` in `watch.rs`**: how outside changes reach the window[^watch-48-82].
4. **The header of `history.rs`, then `Committer`**: when versions are kept, and where[^history-351-385].
5. **The header of `sync.rs`**: what a sync does[^sync-1-19].
6. **`connect_claude` in `claude.rs`**: what Connect to Claude installs[^claude-277-292].

#### Rules it keeps

- **An id can never lead outside the library.** Ids with hidden parts or `..` are refused[^library-262-280][^library-247-271].
- **A file is never left half written.** It is written to a hidden file, then renamed over the original[^library-124-133].
- **A save never writes over a change it hasn't seen.** If the file holds neither `base` nor the new text, nothing is written and the window merges[^library-875-899].
- **A command that writes, or waits for a program, runs off the main thread.** A test fails any that doesn't, unless it is on a short allowed list[^lib-705-718].
- **Closing never waits for ever behind a sync**: at most 10 seconds[^lib-161-178].
- **A background agent may only run `simplesaurus` and read files.** Anything else is refused without asking[^agents-24-25][^agents-148-150].

#### Check yourself

1. Claude rewrites `notes.md` while you have unsaved typing in it. What stops your next save from wiping out Claude's text? [Answer](#native-app-question-1)
2. The computer runs out of file watches (Linux's inotify limit). What stops working, and what still works? [Answer](#native-app-question-2)

### Local AI

#### Its job

Local AI runs small Qwen2.5 language models on your computer for three jobs: suggesting the next few words as you type, judging how likely a sentence is to need a source, and estimating how much a source's text reads like AI writing. The models run in a separate Rust program, `simplesaurus-ai`, built with the candle library[^maintenance-131-133]. The Native app downloads the models and starts the helper when a tool is on[^mod-1-6]. The simplesaurus command runs it once per command, for `claims` and `source check-ai`[^local-ai-1-5]. Nothing you write or read is sent anywhere[^lib-1-17].

#### What it owns and what it leaves to others

It owns:

- the list of models, and where they are kept
- the helper program, and the one-request-per-line protocol it speaks
- loading models, and the prompts and scores for each job
- downloads that can be paused and resumed, and the check that the processor can run the helper

It leaves to others:

- the grey suggested words and the Tab key: Editor
- the underline and card on uncited claims: Sources and citations
- the settings themselves: Editor

#### Inside it

```tree
ai/
├── build.mjs: builds the helper for AVX2
└── src/
    ├── lib.rs: the list of models; where they live
    ├── main.rs: the helper's commands and serve loop
    ├── run.rs: loading, prediction, claims, evaluation
    └── qwen2.rs: candle's Qwen2 model, copied and extended
src-tauri/src/local_ai/
└── mod.rs: downloads; starts and asks the helper
cli/local-ai.ts: the helper, once per command
src/local-ai-settings.ts: Settings → Local AI
```

#### Where to start reading

1. **The header of `ai/src/lib.rs`, and `MODELS`**: what the tools are, and why they run in a program of their own.
2. **The header of `ai/src/main.rs`**: the messages the app and the helper exchange[^main-1-24].
3. **`complete`, `claims` and `evaluate` in `ai/src/run.rs`**: the three jobs[^run-119-130][^run-190-215][^run-298-303].
4. **`LocalAi::ask` in `src-tauri/src/local_ai/mod.rs`**: how the app starts the helper and matches answers to questions[^mod-98-126].
5. **`syncLocalAi` in `src/local-ai-settings.ts`**: keeping loaded only the models whose tools are on[^local-ai-settings-236-249].

#### Rules it keeps

- **Nothing you write or read leaves the computer.** Models are downloaded only when you ask.
- **Models live in the app's data folder, never in the library**, which is synced and kept in history[^lib-64-85].
- **The helper never starts on a processor without AVX2.** The app refuses first[^mod-98-126].
- **A download of the wrong size fails**, and the partial file is kept so it can resume[^mod-230-233].
- **The models never slow typing.** The helper runs at low priority and leaves a core free[^maintenance-131-133].

#### Check yourself

1. You turn off text prediction but leave citation prediction on. What happens to the helper program? [Answer](#local-ai-question-1)
2. Why aren't the models kept in the library folder beside the documents? [Answer](#local-ai-question-2)

### Collaboration

#### Its job

Collaboration lets people share documents, in two ways:

- **Taking turns, through git.** An organisation's shared folder is a git repository on a server. Each member's app keeps a second history for it, and syncs it about once a minute[^maintenance-144-145]. Clashes become suggested edits.
- **Live, through rooms.** When members have the same shared document open, the server opens a room in the relay library. The document is passed between the apps as a Yjs document over a websocket[^collab-1-7], and each app still saves its own file, which then syncs[^org-live-1-6].

The relay library is also how the app shares a document with people on the same local network[^lib-1-21].

#### What it owns and what it leaves to others

It owns:

- the server: members, roles and access keys, git over HTTP for each library and shared folder, live rooms, and the administrator's API
- the relay's rooms: a link per role, admission, and view-only filtering
- the sync algorithm, and treating an unreachable server as "offline" rather than an error[^maintenance-144-145]
- joining, filling and rejoining a live room, and the websocket client

It leaves to others:

- committing versions and the history repositories: Native app
- merging two texts and showing clashes: Native app and Editor
- the editor's side of a shared document: Editor
- HTTPS, which comes from a proxy in front of the server

#### Inside it

```tree
server/src/
├── main.rs: routes for members, rooms and git
├── state.rs: organisations, members, hashed keys
├── backup.rs: git over HTTP for each repository
└── admin.rs: the administrator's API
relay/src/
├── lib.rs: rooms, roles, admission
└── keep.rs: rooms kept while the host is away
src-tauri/src/
├── sync.rs: commit, fetch, merge, push
└── share.rs: sharing on the local network
src/
├── collab.ts: a shared document over a websocket
└── org-live.ts: joining a document's live room
```

#### Where to start reading

1. **"Organisations and the shared folder" in `MAINTENANCE.md`**: the design and its edge cases in one place[^maintenance-144-145].
2. **`org_live` in `server/src/main.rs`**: how a member and a document become a room[^main-180-201].
3. **The header of `relay/src/lib.rs`, and `open_members`**: what a room is[^lib-232-254].
4. **`joinOrgDocument` in `src/org-live.ts`**: how an open document joins its room[^org-live-39-51].
5. **The header of `src-tauri/src/sync.rs`**: the sync algorithm[^sync-1-19].

#### Rules it keeps

- **A member who may only view can never change the shared folder or a room.** The server refuses their pushes[^main-231-258] and the relay drops their changes[^lib-148-164].
- **The server only adds history**, never rewrites or deletes it[^readme-3-9].
- **A missing or emptied shared folder is never committed**, because that would delete every document from everyone's copy at their next sync[^history-163-176].
- **Two documents never share a room[^lib-232-254].**
- **Sync doesn't merge a live room's own earlier text** as if two people had worked apart[^sync-222-233].
- **An unreachable server is an outcome, not an error.** The changes wait, committed[^maintenance-144-145].

#### Check yourself

1. A member who may only view edits a shared document on their computer. Where do the edits go? [Answer](#collaboration-question-1)
2. Two members have the same document open live, and both apps save it. Why doesn't the minute-by-minute sync produce clashes? [Answer](#collaboration-question-2)

## 6. Data and state

Simplesaurus has no database. Everything lives in files:

| What | Where | Written by |
|---|---|---|
| Documents | the library folder, one `.md` file each | the Native app, for the Editor, and the simplesaurus command |
| What only Simplesaurus needs | hidden blocks at the end of each document | Document format |
| Settings | `config.json` in the system's config folder (`~/.config/simplesaurus` on Linux)[^settings-1-1] | the Native app |
| Sources an agent has read | one JSON file per source, in `~/.cache/simplesaurus/sources` on Linux[^sources-50-57] | Sources and citations |
| Version history | `<library>/.simplesaurus/history.git`, hidden inside the library[^history-28-33] | the Native app |
| Which files an agent wrote | `<library>/.simplesaurus/agent-writes`[^simplesaurus-426-449] | the simplesaurus command |
| Suggested edits and notes | quotes after their paragraph, in the document's text[^file-form-1-29] | Document format |
| Local models | the app's data folder, never the library[^lib-64-85] | the Native app, which downloads them for Local AI |
| Organisations, members, keys | `data/state.json` on the server[^maintenance-144-145] | Collaboration |

The one thing with a lifecycle is the open document's save cycle:

```text
     ●
     │
     ▼
 ┌───────┐
 │ Saved ├◀───────────────────────────┐
 │       ├─┐ outside change taken in  │
 │       ├◀┘                          │
 └───┬───┘                            │
     │                                │
     │ you type                       │
     ▼                                │
┌─────────┐                           │
│ Waiting ├─┐ outside change merged   │
│         ├◀┘                         │
└────┬────┘                           │
     │                                │
     │ a pause, or                    │
     │ 10 s at most                   │
     ▼                                │
┌────────┐                            │
│ Saving ├─ file written ─────────────┘
└────────┘
     ▲
     │ ▼ file changed
     │   underneath
     │ ▲ merged
     ▼
┌─────────┐
│ Merging │
└─────────┘
```

Typing waits for a pause of 0.7 seconds before saving (`PAUSE_MS` in `src/doc-saves.ts`), and never more than 10 seconds (`UNSAVED_AT_MOST_MS`)[^doc-saves-67-73]. Each save carries the text the window last knew. If the file no longer holds it, nothing is written, and the window merges what it finds with what is on screen and saves again[^library-875-899]. A change from outside while nothing is waiting to be saved is simply taken in. One that arrives while your typing is waiting is merged with it. The diagram leaves out two rarer paths: a save that fails is retried every few seconds, and a file deleted while open is handled on its own.

## 7. Things that cut across

### Plan for the worst

Every task is assumed to be slow and every input huge: 10,000 documents in a folder, 200,000 words in a document, a network that barely works. No work starts without knowing how long it will take: code finds out the size first, or takes a small step with a limit and goes on from what it finds. [PHILOSOPHY.md](PHILOSOPHY.md) has the rules.

### Safe writes, and never writing over what you haven't seen

Every writer replaces a file atomically: a hidden temporary file, then a rename[^library-124-133]. Every writer also checks the file still holds what it last read. The Editor's saves carry `base`, and the command's `writeWhole` carries `seen`[^files-25-53]. This is what lets you, Claude and sync all change the same file without losing anyone's words.

### Logic kept twice, in TypeScript and Rust

Several rules exist once in TypeScript, for the window or the command, and once in Rust, for the Native app:

- where the library and config folders are: `cli/paths.ts` writes out the rules of Rust's `dirs` crate, with a test of the TypeScript for each system. If they disagree, documents the command writes go to a library the app doesn't show[^paths-1-8]. That test checks only the TypeScript side: nothing on the Rust side runs the same cases.
- keeping links working after a move (`cli/links.ts` and `links.rs`, which share `tests/link-vectors.json`)[^links-1-6]
- which addresses may go to public services (`cli/public-check.ts` and `public_check.rs`)[^public-check-1-4]

Change one and you must change the other.

### Nothing freezes the window

Rust commands that write to disk, or wait for a program, are `async`, so they run off the main thread. A test fails any that isn't, unless it is on a short allowed list[^lib-705-718]. Writes to one file from the window go through `inOrder`, so they finish in the order they were sent[^maintenance-68-75].

### Privacy

Nothing leaves the computer unless it is public and you asked for it. Internal addresses are never fetched or sent to Citoid or the Internet Archive[^simplesaurus-811-817]. Private sources keep their text only in your cache. The local models run on your computer.

### Errors

Rust commands return a plain-English message on failure, which the window shows as a toast. Background failures, such as a sync that failed, reach the window as events[^lib-500-511]. The command prints `simplesaurus: …` to stderr and exits 1. It exits 2 when something it needs is missing, such as the app or a local model.

## 8. Why it is built this way

- **Plain Markdown, with as little hidden as possible.** Your documents stay yours, and readable and changeable in any app: suggestions are quotes[^file-form-1-29], decisions are boxes to tick[^format-1-34], and charts and most diagrams are their drawing alone[^chart-file-42-49]. What Markdown has no place for is in comments at the end, which other viewers don't show, so the raw file reads cleanly from the top[^meta-1-30].
- **Files hold only `[^key]`, never the styled citation.** The file stays portable, and the citation style can change without rewriting anything[^citestyle-1-2].
- **Proof of reading before citing.** An agent may cite only text that was really in its context. The receipt keeps honest agents honest; it is not a security boundary[^sources-1-12].
- **The command is one bundled Node.js file that ships inside the app, with Node.js itself**, because people may not have Node installed. Connect to Claude copies it to a fixed place, since an AppImage runs from a different place each time[^maintenance-38-39]. Why it is TypeScript rather than part of the Rust app: reason unknown. It does let it reuse the window's Document format and Diagrams code directly.
- **The command's text operations are pure functions reusing the app's own modules**, so a document an agent wrote can't be told apart from one written in the app[^core-1-6].
- **History lives in `.simplesaurus/history.git`, not `.git`**, so it never clashes with a library that is itself inside your own git repository[^history-1-21].
- **Sync uses the system's `git` for fetching and pushing**, so the sign-in you already have (SSH keys, `gh auth login`) just works[^sync-1-19].
- **Writing commands are `async`**, because writing to a busy disk froze the window for seconds in November 2026[^maintenance-68-75].
- **The editor is built from Crepe's parts**, because Crepe's own class loaded every feature, the maths library included, and its LaTeX feature wrote `\$` for every dollar sign[^maintenance-217-217].
- **The local models run in a program of their own**, which can be built for AVX2, several times faster, something the app itself can't require. Stopping it frees all its memory[^lib-1-17].
- **Tauri is pinned to 2.12**, because the source panel's Live view uses child webviews, which are behind Tauri's "unstable" feature[^maintenance-5-7].

## 9. Changing it safely

**Build and run.** You need Node.js 22.18 or later, Rust, and what Tauri needs on your system. Then `npm install`, and `npm run tauri dev` to run the app, rebuilding as you change it[^readme-99-119]. After changing the command, `npm run build:cli` rebuilds its bundle, and `npm run install:cli` also installs it as your `simplesaurus`.

**Test.**

- `npm test` runs the window's and the command's tests, in `tests/`.
- `cargo test` in `src-tauri/` runs the Native app's tests. They live inside each `.rs` file, not in a folder of their own. `relay/`, `server/` and `ai/` each have their own[^readme-99-119].
- `npm run perf` runs the speed checks in Chromium and WebKit. Run it after any change to the editor, the home page or the styles[^contributing-22-30].
- `npx tsc` checks the types.

**Use the tests to explore.** Each part's tests are named after it, for example `tests/doc-saves.test.ts`, `tests/diagrams.test.ts` and `tests/cli-review.test.ts`. They are the quickest way to see how a module is meant to be called.

**Conventions** (from `CONTRIBUTING.md`):

- Interface changes follow `STYLE.md`: its colours, its five kinds of button and its plain words[^contributing-22-30].
- Every change gets a test.
- A change people will notice gets a line under Unreleased in `CHANGELOG.md`, in the app's words.
- `MAINTENANCE.md` lists the pinned dependencies and the reasons behind them. Read the relevant section before updating one.

## 10. Codemap: where is…?

Each row names the symbol, so you can search for it after the code has moved, and its footnote links to the lines at this guide's commit.

| To find | Look at | Lines |
|---|---|---|
| **Editor** | | |
| what happens when the app starts | the top-level script in `src/main.ts` | [^main-72-83] |
| why the editor's code loads after the home page | header of `src/main.ts` | [^main-1-4] |
| which ready-made editor features are on | `Crepe` in `src/crepe.ts` | [^crepe-38-53] |
| where a feature is plugged into the editor | `openEditorNow` in `src/app.ts` | [^app-762-782] |
| when typing gets saved | `DocSaves` in `src/doc-saves.ts` | [^doc-saves-1-6] |
| the save call to Rust | `saves = new DocSaves` in `src/app.ts` | [^app-174-194] |
| what happens when the file changes outside the app | `tookOutsideChange` in `src/app.ts` | [^app-1304-1347] |
| the "Agent" cursor and highlight | `showAgentEdit` in `src/agent-edits.ts` | [^agent-edits-268-283] |
| the home page's list of documents | `renderHome` in `src/home.ts` | [^home-353-360] |
| why opening and going home are queued | `queued` in `src/app.ts` | [^app-89-113] |
| **The simplesaurus command** | | |
| how the app ships the command | `CLI` in `src-tauri/src/claude.rs` | [^claude-29-31] |
| how arguments are read | the argument loop in `cli/simplesaurus.ts` | [^simplesaurus-282-297] |
| how "my-report" becomes a file | `resolveDoc` in `cli/simplesaurus.ts` | [^simplesaurus-399-411] |
| the one function that writes an edited document | `save` in `cli/simplesaurus.ts` | [^simplesaurus-451-484] |
| writing safely, and "run it again" | `writeWhole` in `cli/files.ts` | [^files-25-53] |
| how the app knows an agent wrote something | `noteAgentWrite` in `cli/simplesaurus.ts` | [^simplesaurus-426-449] |
| how the command finds the library's folder | header of `cli/paths.ts` | [^paths-1-8] |
| **Document format** | | |
| the kinds of hidden block | header of `src/format/meta.ts` | [^meta-1-30] |
| what happens to hidden blocks on save | `metaToEnd` in `src/format/meta.ts` | [^meta-90-102] |
| Markdown for other tools, with nothing hidden | `cleanMarkdown` in `src/format/meta.ts` | [^meta-113-121] |
| the file to the editor's document, and back | `docFromFile`, `fileMarkdown` in `src/review/plugin.ts` | [^plugin-37-69] |
| how suggested edits and notes look in the file | header of `src/review/file-form.ts` | [^file-form-1-29] |
| how a decision is stored | header of `src/decisions/format.ts` | [^format-1-34] |
| how a figure's caption and details are tied | header of `src/figures.ts` | [^figures-1-40] |
| Obsidian's links surviving a save | header of `src/obsidian.ts` | [^obsidian-1-16] |
| how an archived link is stored | header of `src/format/archive.ts` | [^archive-1-15] |
| a suggestion that couldn't be placed | header of `src/review/stale.ts` | [^stale-1-4] |
| a diagram source whose drawing is gone | `dropOrphanSources` in `cli/core.ts` | [^core-265-268] |
| **Diagrams** | | |
| the kinds of diagram and their syntax | `KINDS` in `src/diagrams/render.ts` | [^render-1-16] |
| which function draws which kind | `render` in `src/diagrams/render.ts` | [^render-81-92] |
| how lines get the right junction character | header of `src/diagrams/canvas.ts` | [^canvas-1-15] |
| the source block, and `RENDERER` | `src/diagrams/format.ts` | [^format-1-34-2] |
| how a drawing finds its source | `findLinks` in `src/diagrams/plugin.ts` | [^plugin-43-70] |
| keeping a drawing tied to its source as you edit | `sync` in `src/diagrams/plugin.ts` | [^plugin-155-184] |
| a drawing read back into its source | `sourceOfArt` in `src/diagrams/read-art.ts` | [^read-art-1-12] |
| how charts and plain diagrams are stored | `PLAIN_KINDS` in `src/diagrams/chart-file.ts` | [^chart-file-42-49] |
| how a flowchart line enters a box | `flowchartReport` in `src/diagrams/render.ts` | [^render-250-254] |
| diagrams in plain characters, for Confluence and Jira | header of `src/diagrams/ascii.ts` | [^ascii-1-8] |
| **Sources and citations** | | |
| why citing needs a receipt | header of `cli/sources.ts` | [^sources-1-12] |
| how a receipt is made | `receiptParts` in `cli/sources.ts` | [^sources-149-160] |
| the receipt and quote checks | `checkReceipt`, `checkQuote` in `cli/sources.ts` | [^sources-204-229] |
| what `cite` does, from start to end | `case "cite"` in `cli/simplesaurus.ts` | [^simplesaurus-1214-1248] |
| where the footnote marker goes | `citeAfter` in `cli/core.ts` | [^core-355-380] |
| how an entry and its key are chosen | `ensureEntry` in `cli/simplesaurus.ts` | [^simplesaurus-633-649] |
| looking up who wrote a page, and when | `lookUp` in `cli/simplesaurus.ts` | [^simplesaurus-623-631] |
| why a Jira link is refused | `addSource` in `cli/simplesaurus.ts` | [^simplesaurus-811-817] |
| permalinks to lines of code | `permalink` in `cli/code-source.ts` | [^code-source-54-66] |
| "(Smith, 2024)" or "[1]" | `inText` in `src/citestyle.ts` | [^citestyle-181-201] |
| how citations show in the editor | `decorations` in `src/references.ts` | [^references-230-246] |
| **Native app** | | |
| every command the window can call | `generate_handler!` in `src-tauri/src/lib.rs` | [^lib-517-518] |
| when versions are kept and syncs run | the background loop in `src-tauri/src/lib.rs` | [^lib-477-488][^lib-500-511] |
| how outside changes reach the window | `watch` in `src-tauri/src/watch.rs` | [^watch-48-82] |
| where the library folder is decided | `library_dir` in `src-tauri/src/library.rs` | [^library-217-245] |
| saving a document, and the `base` check | `save_doc_now` in `src-tauri/src/library.rs` | [^library-875-899] |
| safe file writes | `write_atomic` in `src-tauri/src/library.rs` | [^library-124-133] |
| which document ids are allowed | `valid_id` in `src-tauri/src/library.rs` | [^library-262-280] |
| how history is laid out | header of `src-tauri/src/history.rs` | [^history-1-21] |
| "(with an agent)" in history | `commit_at` in `src-tauri/src/history.rs` | [^history-222-234] |
| syncing with GitHub or GitLab | header of `src-tauri/src/sync.rs` | [^sync-1-19] |
| what Connect to Claude installs | `connect_claude` in `src-tauri/src/claude.rs` | [^claude-277-292] |
| what a background agent may do | `ALLOWED` in `src-tauri/src/agents.rs` | [^agents-24-25] |
| **Local AI** | | |
| what the models are for, and why they run apart | header of `ai/src/lib.rs` | [^lib-1-17] |
| where models are saved | `models_dir` in `ai/src/lib.rs` | [^lib-64-85] |
| the messages between the app and the helper | header of `ai/src/main.rs` | [^main-1-24] |
| next-word prediction | `complete` in `ai/src/run.rs` | [^run-119-130] |
| how the app starts and asks the helper | `LocalAi::ask` in `src-tauri/src/local_ai/mod.rs` | [^mod-98-126] |
| how the command runs the helper | header of `cli/local-ai.ts` | [^local-ai-1-5] |
| **Collaboration** | | |
| how a member's app gets a live room | `org_live` in `server/src/main.rs` | [^main-180-201] |
| how view-only members are held to it | `allowed` in `relay/src/lib.rs` | [^lib-148-164] |
| rooms for members | `open_members` in `relay/src/lib.rs` | [^lib-232-254] |
| how an open document joins its room | `joinOrgDocument` in `src/org-live.ts` | [^org-live-39-51] |
| why a live document isn't merged twice | `Live` in `src-tauri/src/sync.rs` | [^sync-222-233] |
| the guard against emptying the shared folder | `commit_at` in `src-tauri/src/history.rs` | [^history-163-176] |

## 11. Questions this guide answers

The questions a newcomer asks, each linked to where it is answered.

**The whole app**

- [What is Simplesaurus for, and what does it talk to?](#1-what-it-does)
- [What is it made of, and how do I build and run it?](#9-changing-it-safely)
- [What are its parts, and how do they fit together?](#3-the-big-picture)
- [What happens, step by step, when Claude cites a source in my open document?](#4-follow-one-request)
- [Where is the code for a given feature?](#10-codemap-where-is)
- [Where does each kind of data live?](#6-data-and-state)
- [Why is it built the way it is?](#8-why-it-is-built-this-way)
- [How do I change it without breaking it?](#9-changing-it-safely)
- [Which rules are written twice, and must be changed together?](#7-things-that-cut-across)
- [How do I avoid freezing the window?](#7-things-that-cut-across)

**Each part**

- [How does the editor take in a change Claude made?](#editor)
- [How does the command avoid writing over my typing?](#the-simplesaurus-command)
- [What does a document file contain besides my text?](#document-format)
- [How does a diagram stay editable when it's only text?](#diagrams)
- [Why does Claude have to read a source before citing it?](#sources-and-citations)
- [How does a change on disk reach the window?](#native-app)
- [Does anything I write leave my computer?](#local-ai)
- [What happens when two people edit the same shared document?](#collaboration)

**Questions this codebase raises**

- [Why do `src/app.ts` and `src/style.css` change so often?](#12-not-covered-and-not-sure)
- [Why does `cli/core.ts` reuse code from `src/`?](#the-simplesaurus-command)
- [Why are there two copies of the link-fixing code?](#7-things-that-cut-across)

## 12. Not covered, and not sure

- **Older files.** Files from before 1 December 2026 keep suggestions, decisions, figure references and archived links in comments, and charts and tree, layers, timeline and sequence diagrams as a `text` block with a hidden source. The app and the command read them and write the new form on the next save[^meta-147-156]. The headers of `src/format/meta.ts` (which still lists the `archive` block) and `src/diagrams/plugin.ts` ("a diagram is two things") describe the older form.
- **Not sure:** no test or note covers what happens to an existing tree, layers, timeline or sequence diagram if `render.ts` changes how it is drawn. From the code, it would stop reading back and show as changed by hand[^plugin-116-117]. Raising `RENDERER` doesn't help, since these kinds record no renderer version.
- **The most-changed files.** `src/app.ts`, `src/style.css`, `src-tauri/src/lib.rs` and `cli/simplesaurus.ts` change most often, and `src/docs/guide.md` (the in-app user guide) most of all. That fits their jobs: each is where features are wired in. The guide doesn't explain each change. The history before commit `5e93979` was squashed, so older reasons can't be found.
- **Not covered:** export in detail (`src/print.ts`, `src/word.ts`), maths rendering, spelling and grammar (Harper), the minimap, attachments, the trash, updates in detail, the website, and the release scripts in `scripts/`.
- **Not checked:** how the window and the Native app behave on Windows and macOS, where folders and file watching differ.

## 13. Answers

#### Editor, question 1

[Back to the question](#editor). The save queue still has your unsaved text, so `tookOutsideChange` doesn't just replace the page. It merges the file's new text with what is on screen, puts the result in as one change, and saves it. Your sentence stays.

#### Editor, question 2

[Back to the question](#editor). `changedOnDisk` runs in turn with the saves, and compares the file's text with what the window last saved and what it is saving now. If it matches either, it isn't an outside change, and nothing happens.

#### The simplesaurus command, question 1

[Back to the question](#the-simplesaurus-command). `save` passes the text the command read as `seen`. `writeWhole` reads the file again just before replacing it, finds different text, and throws `Changed`. Nothing is written, and the command says to run it again, so your words are never overwritten.

#### The simplesaurus command, question 2

[Back to the question](#the-simplesaurus-command). `cite` takes the id of a source that has been read, not an address. The agent must first run `simplesaurus source add <url>`, then `source read` on every page, and cite with the receipt the first time.

#### Document format, question 1

[Back to the question](#document-format). The paragraph as it was, followed by a quote saying what to add, after which words. Suggestions are written in words after their paragraph and the text is left alone, so anyone can make the change by hand and delete the quote[^file-form-1-29].

#### Document format, question 2

[Back to the question](#document-format). The caption's hash no longer matches, and the fallback of matching by position fails too. The figure's details are kept but tied to nothing, references to it read "Figure ?", and `simplesaurus figure tie` ties them again.

#### Diagrams, question 1

[Back to the question](#diagrams). Every existing flowchart whose drawing would now come out differently is reported as edited by hand. Its art no longer matches what its source draws, and its recorded renderer version is current, so it looks like a person changed it.

#### Diagrams, question 2

[Back to the question](#diagrams). For a flowchart or state diagram, no. `sync` recomputes the drawing's hash and writes it into the source block, so the tie holds. The diagram is marked as edited by hand, and editing it in the diagram window draws it again from its source. A tree, layers, timeline or sequence diagram has no separate source. An edit that still reads back, such as a tree's names, simply changes its source. One that doesn't is kept as drawn, marked as changed by hand, and can't be edited as a diagram[^plugin-116-117].

#### Sources and citations, question 1

[Back to the question](#sources-and-citations). Only the quote. The first citation with a full receipt marked the source as verified, so the receipt isn't asked for again. The quote must still appear in the source and be long enough.

#### Sources and citations, question 2

[Back to the question](#sources-and-citations). Nothing. The file holds only `[^key]`. The editor's `decorations` plugin runs again, and for a numbered style the citation shows its number, in order of first use.

#### Native app, question 1

[Back to the question](#native-app). The window sends `base`, the text it last saw. `save_doc_now` finds the file holds neither `base` nor the new text, so it writes nothing and says so. The window then merges the two and saves the result.

#### Native app, question 2

[Back to the question](#native-app). The folder watcher can't start, so outside changes don't show and the home page doesn't follow the folder. The app reports why. Versions are still kept, because each save tells the history to expect a commit.

#### Local AI, question 1

[Back to the question](#local-ai). The app tells the helper to unload the text-prediction model. The citation-prediction model is still loaded, so the helper keeps running. It exits only when the last model is unloaded and nothing else is being answered.

#### Local AI, question 2

[Back to the question](#local-ai). The library is synced and kept in version history, so model files of hundreds of megabytes would bloat every backup and sync.

#### Collaboration, question 1

[Back to the question](#collaboration). Nowhere beyond their computer: they stay in their own copy of the file. Their app opens the document read-only, their sync only fetches, and the server would refuse a push anyway.

#### Collaboration, question 2

[Back to the question](#collaboration). Each app remembers every text it saved for the live document in this session. When the server's text is one of those, it is an earlier state of the same room, and sync leaves the file alone.

*AI use:* Claude (Anthropic) drafted text in this document[^ai-ef7cefa5].

[^readme-37-40]: simplesaurus (2026). *README.md*, lines 37–40. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/README.md#L37-L40>

[^readme-42-63]: simplesaurus (2026). *README.md*, lines 42–63. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/README.md#L42-L63>

[^library-1-6]: simplesaurus (2026). *src-tauri/src/library.rs*, lines 1–6 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src-tauri/src/library.rs#L1-L6>

[^lib-517-518]: simplesaurus (2026). *src-tauri/src/lib.rs*, lines 517–518 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src-tauri/src/lib.rs#L517-L518>

[^meta-1-30]: simplesaurus (2026). *src/format/meta.ts*, lines 1–30 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/format/meta.ts#L1-L30>

[^citestyle-1-2]: simplesaurus (2026). *src/citestyle.ts*, lines 1–2 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/citestyle.ts#L1-L2>

[^sources-1-12]: simplesaurus (2026). *cli/sources.ts*, lines 1–12 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/cli/sources.ts#L1-L12>

[^history-222-232]: simplesaurus (2026). *src-tauri/src/history.rs*, lines 222–232 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src-tauri/src/history.rs#L222-L232>

[^history-28-33]: simplesaurus (2026). *src-tauri/src/history.rs*, lines 28–33 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src-tauri/src/history.rs#L28-L33>

[^history-1-21]: simplesaurus (2026). *src-tauri/src/history.rs*, lines 1–21 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src-tauri/src/history.rs#L1-L21>

[^lib-1-21]: simplesaurus (2026). *relay/src/lib.rs*, lines 1–21 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/relay/src/lib.rs#L1-L21>

[^format-1-34-2]: simplesaurus (2026). *src/diagrams/format.ts*, lines 1–34 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/diagrams/format.ts#L1-L34>

[^doc-saves-1-6]: simplesaurus (2026). *src/doc-saves.ts*, lines 1–6 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/doc-saves.ts#L1-L6>

[^format-1-34]: simplesaurus (2026). *src/decisions/format.ts*, lines 1–37 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/decisions/format.ts#L1-L37>

[^figures-1-40]: simplesaurus (2026). *src/figures.ts*, lines 1–40 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/figures.ts#L1-L40>

[^collab-1-7]: simplesaurus (2026). *src/collab.ts*, lines 1–7 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/collab.ts#L1-L7>

[^maintenance-131-133]: simplesaurus (2026). *MAINTENANCE.md*, lines 131–133. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/MAINTENANCE.md#L131-L133>

[^local-ai-22-42]: simplesaurus (2026). *cli/local-ai.ts*, lines 22–42 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/cli/local-ai.ts#L22-L42>

[^maintenance-38-39]: simplesaurus (2026). *MAINTENANCE.md*, lines 38–39. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/MAINTENANCE.md#L38-L39>

[^claude-277-292]: simplesaurus (2026). *src-tauri/src/claude.rs*, lines 277–292 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src-tauri/src/claude.rs#L277-L292>

[^sources-149-160]: simplesaurus (2026). *cli/sources.ts*, lines 149–160 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/cli/sources.ts#L149-L160>

[^simplesaurus-1214-1248]: simplesaurus (2026). *cli/simplesaurus.ts*, lines 1232–1266 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/cli/simplesaurus.ts#L1232-L1266>

[^sources-204-229]: simplesaurus (2026). *cli/sources.ts*, lines 204–229 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/cli/sources.ts#L204-L229>

[^simplesaurus-399-411]: simplesaurus (2026). *cli/simplesaurus.ts*, lines 401–413 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/cli/simplesaurus.ts#L401-L413>

[^simplesaurus-633-649]: simplesaurus (2026). *cli/simplesaurus.ts*, lines 649–665 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/cli/simplesaurus.ts#L649-L665>

[^core-355-380]: simplesaurus (2026). *cli/core.ts*, lines 385–410 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/cli/core.ts#L385-L410>

[^simplesaurus-451-484]: simplesaurus (2026). *cli/simplesaurus.ts*, lines 459–490 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/cli/simplesaurus.ts#L459-L490>

[^files-25-53]: simplesaurus (2026). *cli/files.ts*, lines 25–53 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/cli/files.ts#L25-L53>

[^watch-48-82]: simplesaurus (2026). *src-tauri/src/watch.rs*, lines 48–82 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src-tauri/src/watch.rs#L48-L82>

[^doc-saves-134-166]: simplesaurus (2026). *src/doc-saves.ts*, lines 134–166 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/doc-saves.ts#L134-L166>

[^app-1304-1347]: simplesaurus (2026). *src/app.ts*, lines 1305–1348 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/app.ts#L1305-L1348>

[^meta-147-156]: simplesaurus (2026). *src/format/meta.ts*, lines 147–156 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/format/meta.ts#L147-L156>

[^app-963-977]: simplesaurus (2026). *src/app.ts*, lines 964–978 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/app.ts#L964-L978>

[^agent-edits-268-283]: simplesaurus (2026). *src/agent-edits.ts*, lines 268–283 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/agent-edits.ts#L268-L283>

[^references-230-246]: simplesaurus (2026). *src/references.ts*, lines 231–247 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/references.ts#L231-L247>

[^history-351-385]: simplesaurus (2026). *src-tauri/src/history.rs*, lines 351–385 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src-tauri/src/history.rs#L351-L385>

[^history-222-234]: simplesaurus (2026). *src-tauri/src/history.rs*, lines 222–234 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src-tauri/src/history.rs#L222-L234>

[^lib-500-511]: simplesaurus (2026). *src-tauri/src/lib.rs*, lines 500–511 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src-tauri/src/lib.rs#L500-L511>

[^main-1-4]: simplesaurus (2026). *src/main.ts*, lines 1–4 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/main.ts#L1-L4>

[^app-89-113]: simplesaurus (2026). *src/app.ts*, lines 90–114 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/app.ts#L90-L114>

[^main-72-83]: simplesaurus (2026). *src/main.ts*, lines 72–83 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/main.ts#L72-L83>

[^app-762-782]: simplesaurus (2026). *src/app.ts*, lines 763–783 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/app.ts#L763-L783>

[^crepe-38-53]: simplesaurus (2026). *src/crepe.ts*, lines 38–53 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/crepe.ts#L38-L53>

[^home-353-360]: simplesaurus (2026). *src/home.ts*, lines 353–360 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/home.ts#L353-L360>

[^app-783-830]: simplesaurus (2026). *src/app.ts*, lines 784–831 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/app.ts#L784-L831>

[^app-174-194]: simplesaurus (2026). *src/app.ts*, lines 175–195 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/app.ts#L175-L195>

[^doc-saves-246-256]: simplesaurus (2026). *src/doc-saves.ts*, lines 246–256 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/doc-saves.ts#L246-L256>

[^app-1315-1337]: simplesaurus (2026). *src/app.ts*, lines 1316–1338 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/app.ts#L1316-L1338>

[^app-847-857]: simplesaurus (2026). *src/app.ts*, lines 848–858 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/app.ts#L848-L858>

[^claude-29-31]: simplesaurus (2026). *src-tauri/src/claude.rs*, lines 29–31 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src-tauri/src/claude.rs#L29-L31>

[^core-1-6]: simplesaurus (2026). *cli/core.ts*, lines 1–6 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/cli/core.ts#L1-L6>

[^simplesaurus-1-3]: simplesaurus (2026). *cli/simplesaurus.ts*, lines 1–3 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/cli/simplesaurus.ts#L1-L3>

[^simplesaurus-426-449]: simplesaurus (2026). *cli/simplesaurus.ts*, lines 428–451 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/cli/simplesaurus.ts#L428-L451>

[^simplesaurus-1020-1030]: simplesaurus (2026). *cli/simplesaurus.ts*, lines 1036–1046 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/cli/simplesaurus.ts#L1036-L1046>

[^simplesaurus-282-297]: simplesaurus (2026). *cli/simplesaurus.ts*, lines 284–299 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/cli/simplesaurus.ts#L284-L299>

[^paths-1-8]: simplesaurus (2026). *cli/paths.ts*, lines 1–8 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/cli/paths.ts#L1-L8>

[^maintenance-178-178]: simplesaurus (2026). *MAINTENANCE.md*, line 178. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/MAINTENANCE.md#L178>

[^skill-22-22]: simplesaurus (2026). *skill/SKILL.md*, line 22. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/skill/SKILL.md#L22>

[^file-form-1-29]: simplesaurus (2026). *src/review/file-form.ts*, lines 1–29 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/review/file-form.ts#L1-L29>

[^archive-1-15]: simplesaurus (2026). *src/format/archive.ts*, lines 1–15 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/format/archive.ts#L1-L15>

[^core-8-17]: simplesaurus (2026). *cli/core.ts*, lines 8–20 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/cli/core.ts#L8-L20>

[^format-1-35]: simplesaurus (2026). *src/review/format.ts*, lines 1–38 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/review/format.ts#L1-L38>

[^maintenance-214-214]: simplesaurus (2026). *MAINTENANCE.md*, line 214. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/MAINTENANCE.md#L214>

[^obsidian-1-16]: simplesaurus (2026). *src/obsidian.ts*, lines 1–16 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/obsidian.ts#L1-L16>

[^meta-90-102]: simplesaurus (2026). *src/format/meta.ts*, lines 93–105 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/format/meta.ts#L93-L105>

[^plugin-37-69]: simplesaurus (2026). *src/review/plugin.ts*, lines 38–71 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/review/plugin.ts#L38-L71>

[^stale-1-4]: simplesaurus (2026). *src/review/stale.ts*, lines 1–4 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/review/stale.ts#L1-L4>

[^maintenance-184-184]: simplesaurus (2026). *MAINTENANCE.md*, line 184. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/MAINTENANCE.md#L184>

[^meta-113-121]: simplesaurus (2026). *src/format/meta.ts*, lines 116–124 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/format/meta.ts#L116-L124>

[^render-1-16]: simplesaurus (2026). *src/diagrams/render.ts*, lines 1–16 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/diagrams/render.ts#L1-L16>

[^read-art-1-12]: simplesaurus (2026). *src/diagrams/read-art.ts*, lines 1–12 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/diagrams/read-art.ts#L1-L12>

[^chart-file-1-29]: simplesaurus (2026). *src/diagrams/chart-file.ts*, lines 1–29 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/diagrams/chart-file.ts#L1-L29>

[^plugin-1-14]: simplesaurus (2026). *src/diagrams/plugin.ts*, lines 1–14 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/diagrams/plugin.ts#L1-L14>

[^canvas-1-15]: simplesaurus (2026). *src/diagrams/canvas.ts*, lines 1–15 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/diagrams/canvas.ts#L1-L15>

[^render-250-254]: simplesaurus (2026). *src/diagrams/render.ts*, lines 250–254 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/diagrams/render.ts#L250-L254>

[^render-648-649]: simplesaurus (2026). *src/diagrams/render.ts*, lines 648–649 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/diagrams/render.ts#L648-L649>

[^chart-file-42-49]: simplesaurus (2026). *src/diagrams/chart-file.ts*, lines 42–49 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/diagrams/chart-file.ts#L42-L49>

[^ascii-1-8]: simplesaurus (2026). *src/diagrams/ascii.ts*, lines 1–8 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/diagrams/ascii.ts#L1-L8>

[^forms-1-3]: simplesaurus (2026). *src/diagrams/forms.ts*, lines 1–3 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/diagrams/forms.ts#L1-L3>

[^render-81-92]: simplesaurus (2026). *src/diagrams/render.ts*, lines 81–92 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/diagrams/render.ts#L81-L92>

[^plugin-43-70]: simplesaurus (2026). *src/diagrams/plugin.ts*, lines 48–77 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/diagrams/plugin.ts#L48-L77>

[^plugin-155-184]: simplesaurus (2026). *src/diagrams/plugin.ts*, lines 249–302 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/diagrams/plugin.ts#L249-L302>

[^canvas-18-38]: simplesaurus (2026). *src/diagrams/canvas.ts*, lines 18–38 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/diagrams/canvas.ts#L18-L38>

[^plugin-116-117]: simplesaurus (2026). *src/diagrams/plugin.ts*, lines 116–117 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/diagrams/plugin.ts#L116-L117>

[^core-265-268]: simplesaurus (2026). *cli/core.ts*, lines 265–268 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/cli/core.ts#L265-L268>

[^simplesaurus-623-631]: simplesaurus (2026). *cli/simplesaurus.ts*, lines 639–647 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/cli/simplesaurus.ts#L639-L647>

[^public-check-1-4]: simplesaurus (2026). *cli/public-check.ts*, lines 1–4 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/cli/public-check.ts#L1-L4>

[^citestyle-181-201]: simplesaurus (2026). *src/citestyle.ts*, lines 183–203 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/citestyle.ts#L183-L203>

[^source-view-1-7]: simplesaurus (2026). *src-tauri/src/source_view.rs*, lines 1–7 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src-tauri/src/source_view.rs#L1-L7>

[^references-1-13]: simplesaurus (2026). *src/references.ts*, lines 1–13 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/references.ts#L1-L13>

[^simplesaurus-811-817]: simplesaurus (2026). *cli/simplesaurus.ts*, lines 827–833 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/cli/simplesaurus.ts#L827-L833>

[^code-source-54-66]: simplesaurus (2026). *cli/code-source.ts*, lines 54–66 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/cli/code-source.ts#L54-L66>

[^lib-1-2]: simplesaurus (2026). *src-tauri/src/lib.rs*, lines 1–2 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src-tauri/src/lib.rs#L1-L2>

[^watch-1-9]: simplesaurus (2026). *src-tauri/src/watch.rs*, lines 1–9 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src-tauri/src/watch.rs#L1-L9>

[^claude-1-9]: simplesaurus (2026). *src-tauri/src/claude.rs*, lines 1–9 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src-tauri/src/claude.rs#L1-L9>

[^agents-1-7]: simplesaurus (2026). *src-tauri/src/agents.rs*, lines 1–7 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src-tauri/src/agents.rs#L1-L7>

[^library-875-899]: simplesaurus (2026). *src-tauri/src/library.rs*, lines 875–899 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src-tauri/src/library.rs#L875-L899>

[^sync-1-19]: simplesaurus (2026). *src-tauri/src/sync.rs*, lines 1–19 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src-tauri/src/sync.rs#L1-L19>

[^library-262-280]: simplesaurus (2026). *src-tauri/src/library.rs*, lines 262–280 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src-tauri/src/library.rs#L262-L280>

[^library-247-271]: simplesaurus (2026). *src-tauri/src/library.rs*, lines 247–271 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src-tauri/src/library.rs#L247-L271>

[^library-124-133]: simplesaurus (2026). *src-tauri/src/library.rs*, lines 124–133 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src-tauri/src/library.rs#L124-L133>

[^lib-705-718]: simplesaurus (2026). *src-tauri/src/lib.rs*, lines 705–718 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src-tauri/src/lib.rs#L705-L718>

[^lib-161-178]: simplesaurus (2026). *src-tauri/src/lib.rs*, lines 161–178 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src-tauri/src/lib.rs#L161-L178>

[^agents-24-25]: simplesaurus (2026). *src-tauri/src/agents.rs*, lines 24–25 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src-tauri/src/agents.rs#L24-L25>

[^agents-148-150]: simplesaurus (2026). *src-tauri/src/agents.rs*, lines 148–150 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src-tauri/src/agents.rs#L148-L150>

[^mod-1-6]: simplesaurus (2026). *src-tauri/src/local_ai/mod.rs*, lines 1–6 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src-tauri/src/local_ai/mod.rs#L1-L6>

[^local-ai-1-5]: simplesaurus (2026). *cli/local-ai.ts*, lines 1–5 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/cli/local-ai.ts#L1-L5>

[^lib-1-17]: simplesaurus (2026). *ai/src/lib.rs*, lines 1–17 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/ai/src/lib.rs#L1-L17>

[^main-1-24]: simplesaurus (2026). *ai/src/main.rs*, lines 1–24 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/ai/src/main.rs#L1-L24>

[^run-119-130]: simplesaurus (2026). *ai/src/run.rs*, lines 119–130 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/ai/src/run.rs#L119-L130>

[^run-190-215]: simplesaurus (2026). *ai/src/run.rs*, lines 190–215 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/ai/src/run.rs#L190-L215>

[^run-298-303]: simplesaurus (2026). *ai/src/run.rs*, lines 298–303 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/ai/src/run.rs#L298-L303>

[^mod-98-126]: simplesaurus (2026). *src-tauri/src/local_ai/mod.rs*, lines 98–126 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src-tauri/src/local_ai/mod.rs#L98-L126>

[^local-ai-settings-236-249]: simplesaurus (2026). *src/local-ai-settings.ts*, lines 236–249 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/local-ai-settings.ts#L236-L249>

[^lib-64-85]: simplesaurus (2026). *ai/src/lib.rs*, lines 64–85 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/ai/src/lib.rs#L64-L85>

[^mod-230-233]: simplesaurus (2026). *src-tauri/src/local_ai/mod.rs*, lines 230–233 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src-tauri/src/local_ai/mod.rs#L230-L233>

[^maintenance-144-145]: simplesaurus (2026). *MAINTENANCE.md*, lines 144–145. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/MAINTENANCE.md#L144-L145>

[^org-live-1-6]: simplesaurus (2026). *src/org-live.ts*, lines 1–6 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/org-live.ts#L1-L6>

[^main-180-201]: simplesaurus (2026). *server/src/main.rs*, lines 180–201 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/server/src/main.rs#L180-L201>

[^lib-232-254]: simplesaurus (2026). *relay/src/lib.rs*, lines 232–254 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/relay/src/lib.rs#L232-L254>

[^org-live-39-51]: simplesaurus (2026). *src/org-live.ts*, lines 39–51 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/org-live.ts#L39-L51>

[^main-231-258]: simplesaurus (2026). *server/src/main.rs*, lines 231–258 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/server/src/main.rs#L231-L258>

[^lib-148-164]: simplesaurus (2026). *relay/src/lib.rs*, lines 148–164 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/relay/src/lib.rs#L148-L164>

[^readme-3-9]: simplesaurus (2026). *server/README.md*, lines 3–9. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/server/README.md#L3-L9>

[^history-163-176]: simplesaurus (2026). *src-tauri/src/history.rs*, lines 163–176 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src-tauri/src/history.rs#L163-L176>

[^sync-222-233]: simplesaurus (2026). *src-tauri/src/sync.rs*, lines 222–233 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src-tauri/src/sync.rs#L222-L233>

[^settings-1-1]: simplesaurus (2026). *src/settings.ts*, line 1 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/settings.ts#L1>

[^sources-50-57]: simplesaurus (2026). *cli/sources.ts*, lines 50–57 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/cli/sources.ts#L50-L57>

[^doc-saves-67-73]: simplesaurus (2026). *src/doc-saves.ts*, lines 67–73 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src/doc-saves.ts#L67-L73>

[^links-1-6]: simplesaurus (2026). *cli/links.ts*, lines 1–6 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/cli/links.ts#L1-L6>

[^maintenance-68-75]: simplesaurus (2026). *MAINTENANCE.md*, lines 68–75. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/MAINTENANCE.md#L68-L75>

[^maintenance-217-217]: simplesaurus (2026). *MAINTENANCE.md*, line 217. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/MAINTENANCE.md#L217>

[^maintenance-5-7]: simplesaurus (2026). *MAINTENANCE.md*, lines 5–7. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/MAINTENANCE.md#L5-L7>

[^readme-99-119]: simplesaurus (2026). *README.md*, lines 99–119. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/README.md#L99-L119>

[^contributing-22-30]: simplesaurus (2026). *CONTRIBUTING.md*, lines 22–30. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/CONTRIBUTING.md#L22-L30>

[^lib-477-488]: simplesaurus (2026). *src-tauri/src/lib.rs*, lines 477–488 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src-tauri/src/lib.rs#L477-L488>

[^library-217-245]: simplesaurus (2026). *src-tauri/src/library.rs*, lines 217–245 [Source code]. github.com/simplesaurus/simplesaurus, commit `d9ab91759e`. <https://github.com/simplesaurus/simplesaurus/blob/d9ab91759e5ed8e739298f722d1e84f89541596c/src-tauri/src/library.rs#L217-L245>

[^ai-ef7cefa5]: Anthropic (2026). *Claude Opus 5.5* [Large language model]. Claude Code session ef7cefa5. Not public: open it again with `claude --resume ef7cefa5-232b-433f-ab45-b9f855a286f1`.
