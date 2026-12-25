---
name: simplesaurus-addons
description: Writes, packages and debugs Simplesaurus add-ons, the plugins that add new code-block kinds (charts, diagrams drawn from a source), commands that change the open document, and a page of their own in the Tools panel beside the document. Use it when the user wants Simplesaurus to do something new through an add-on, wants an existing tool or program turned into one, or an add-on doesn't install, start or draw. Not for writing documents (the simplesaurus skill does that).
---

# Simplesaurus add-ons

An add-on is a folder with an `addon.json` and a Node.js program. Simplesaurus starts the program when the add-on is turned on and talks to it over standard input and output. It can add:

- **blocks**: a code-block language (```` ```gantt ````) that it draws, as a picture in the app and as text in the file;
- **commands**: actions in the document's ⋮ menu and on the command line (`simplesaurus addon <id> <command> --doc <doc> …`);
- **a panel**: an HTML page of its own, shown beside the document under **Tools**, for forms, lists and results;
- **a skill**: a Markdown file that the add-on's Settings page installs for agents beside the Simplesaurus skills.

Every part is optional: an add-on that is only a panel, with no blocks or commands, is fine.

**Where each shows:**

- Blocks are in the Diagram window and the `/` menu.
- Commands are in the `/` menu, the ⋮ menu and on the command line. **From a menu a command gets no arguments**; only the command line passes them.
- So a step that needs input from a person belongs in the panel, as a form. Give agents a command for the same step, taking its fields as arguments.

## Start from the example

The Gantt example, with `addon.json`, `main.mjs`, `sdk.mjs`, `gantt.mjs`, `panel.html` and `skill.md`, shows every part. If it is installed, its folder is `gantt` in the add-ons folder: `~/.config/simplesaurus/addons` on Linux, `~/Library/Application Support/simplesaurus/addons` on a Mac, `%APPDATA%\simplesaurus\addons` on Windows. `simplesaurus addons` lists what is installed there.

`sdk.mjs` is the add-on library: copy it from the example unchanged. Its header lists everything it offers. When Simplesaurus is updated, copy it again: an older copy drops options it doesn't know without an error, and Simplesaurus warns (`its copy of the add-on library … is older`) when it starts one. Otherwise, write the files below.

## addon.json

```json
{
  "id": "plan",
  "name": "Plans",
  "version": "0.1.0",
  "api": 3,
  "main": "main.mjs",
  "description": "One sentence: what it adds.",
  "permissions": ["document:read", "document:edit", "notify"],
  "contributes": {
    "blocks": [{ "language": "plan", "title": "Plan", "example": "Design: 2027-01-04 -> 2027-01-15" }],
    "commands": [{ "id": "sort", "title": "Sort tasks", "description": "What it does, for agents." }],
    "panel": { "title": "Plan", "page": "panel.html" },
    "skill": "skill.md"
  }
}
```

Rules, checked when it is installed:

- **ids, languages and command ids**: lower-case letters, digits and dashes, starting with a letter. The folder's name is the id.
- **Paths** (`main`, `skill`, `panel.page`) are inside the folder: no `..`, not absolute. The panel page is an `.html` file.
- **Permissions**: `document:read`, `document:edit`, `notify`, `network` and `location:sync` (for cloud locations). Ask only for what it uses; they are shown to the person before it is turned on.
- **`api`**: 3. From 2, the add-on reaches the network only if it lists `network` (one written for API 1 is taken to ask for it); 3 adds `programs` (see What it can do on the computer); 4 adds `locations` (see Cloud locations).
- **Reserved languages**: `text`, `diff`, `math`, `latex`, `tex`, `markdown`, `md`, and Simplesaurus's own diagram kinds (`bar`, `line`, `progress`, `flow`, `state`, `sequence`, `tree`, `layers`, `timeline`).

## The program (main.mjs)

```js
import { addon } from "./sdk.mjs";

addon({
  blocks: {
    // Draw a block: an SVG for the screen, `text` for the file, or `error`.
    plan: ({ source, theme }) => ({ svg: "<svg …>", text: "box-drawing or plain text" }),
  },
  commands: {
    sort: async (ctx) => {
      const n = await ctx.updateBlocks("plan", (source) => sortLines(source));
      return { message: n ? "Sorted." : "Nothing to sort." };
    },
  },
  // What its panel page asks (see below). `ctx` is a command's, without args.
  panel: async (data, ctx) => {
    ctx.post({ busy: "Working…" }); // to the page, while it works
    return { done: true };          // the page's answer
  },
});
```

**`ctx` in a command or the panel:**

- `ctx.args`: the words after the command (on the command line; empty from the menu). The command line refuses options a command doesn't take (only `--doc`); a word starting with `--` goes after a lone `--`.
- `ctx.document`: the open document's name, or null.
- `ctx.read()` gives `{ name, text, version }`.
- `ctx.edit(version, [{ from, to, insert }])`: offsets in UTF-16 code units. An edit against an old version is refused; read again and redo it.
- `ctx.replace(read, text)`: the whole text, as one edit.
- `ctx.insert(markdown, { sources, diagrams, at | section | after })`: Markdown put in with proper citations, diagrams and figures (see Citations, and Diagrams and figures).
- `ctx.blocks(language)` and `ctx.updateBlocks(language, (source, i) => newSource)`: the document's blocks of yours. Use these, not text edits, so the drawing and its source agree.
- `ctx.notify(message)`, `ctx.storage` (its own folder), and `ctx.post(data)` (to its panel page).

**Never print to standard output**: it carries the protocol. `console.log` is sent to standard error, which is the add-on's log.

## Citations

Anything an add-on puts in from a source (a database record, an article, a web page) is cited properly, never as a bare link. Markdown with sources goes in with `ctx.insert`, which makes its citations
proper ones: each becomes an entry in the document's reference list,
written as Simplesaurus writes them, and shows in the Citations panel and
in exports in the document's style.

```js
await ctx.insert("P68871 is haemoglobin beta[^uniprot].", {
  sources: {
    uniprot: {
      url: "https://www.uniprot.org/uniprotkb/P68871/entry", // or doi: "10.…"
      title: "HBB: Hemoglobin subunit beta",
      authors: [],                 // people's names, if it has authors
      container: "UniProtKB",      // the database, journal or site
      publisher: "UniProt Consortium",
      date: "2026",                // when it was published, if known
      version: "2026_04",          // in place of the date it was accessed
    },
  },
  // Where: section: "The target" (the end of that heading's section, inside
  // it; nth: 2 for the second of two headings the same), or after: "text in
  // a paragraph" (after that paragraph), or at: an offset. None: the end of
  // the text, above the references. Placed in a section, the Markdown's
  // headings are moved to sit one level under the section's heading, so
  // write them at any level.
});
```

The markers (`[^uniprot]`) are the add-on's own names. Each is renamed to
the key of an entry that already cites the same address, or to a new free
key, and `ctx.insert` gives `{ version, keys }`. A marker with no source, a
source not cited, or a footnote definition in the Markdown is refused. Cite
the record used (the entry's page, the article's DOI), not an API address.

## Diagrams and figures

`ctx.insert` draws Simplesaurus's own diagrams too, and numbers figures:

```js
const r = await ctx.insert(
  "The run goes as [[fig:steps]] shows.\n\n[[diagram:steps]]\n\n[[diagram:scores]]",
  {
    diagrams: {
      steps: { kind: "flow", source: "Ask -> Fetch -> Draw", caption: "How a step runs" },
      scores: { kind: "bar", source: "Helix A: 0.92\nHelix B: 0.71" },
    },
  },
);
// r.figures: { steps: "fig-how-step-runs" }; r.warnings: what a drawing left out
```

- A line `[[diagram:name]]` is replaced by `diagrams.name`, drawn as the file
  keeps it. The kinds are those of `simplesaurus diagram`: `flow`, `state`,
  `sequence`, `bar`, `line` and the rest (`simplesaurus diagram --help` has
  each one's source).
- With a `caption`, the diagram is a numbered figure ("*Figure 2.* How a step
  runs."). `[[fig:name]]` in the text refers to it, and `[[fig:<id>]]` to a
  figure already in the document (its id is in `document/read`'s text, in
  its `simplesaurus:figure` line). Each becomes "Figure N", a link, kept
  numbered as figures are added and moved.
- Images as figures aren't offered: a figure's image must be the Internet
  Archive's copy of a public one (`simplesaurus figure add`).

Use these rather than drawing box art yourself or writing "Figure 2" by hand: the drawings line up, and the numbers stay right.

## Blocks in the file

A block is kept as one code block: its text drawing, a `── source ──` line, then its source. The file shows both in any editor, with nothing hidden:

````
```plan
        2027-01-04          2027-01-15
Design  ████████████
── source ──
Design: 2027-01-04 -> 2027-01-15
```
````

A block written with no `── source ──` line is all source, not drawn yet. It is drawn when next changed, or by `simplesaurus addon <id> draw --doc <doc>`. Don't hide data in HTML comments; the person using Simplesaurus doesn't want hidden text in their documents. Put provenance and caveats in visible Markdown (a `<details>` block is fine).

## The panel page

`contributes.panel.page` is **one self-contained HTML file**, with its scripts and styles inline. It runs in a sandboxed frame:

- It can't load other files, reach the network, see the app's window or storage, or send a form anywhere. A form's `submit` event works; call `preventDefault()` and ask the add-on.
- It talks only to its own program:

```js
const answer = await simplesaurus.ask({ do: "run", fields });  // → panel(data, ctx) in main.mjs
simplesaurus.onPost((data) => showProgress(data));             // ← ctx.post(data)
```

- `ask` rejects with the program's error message. Data goes through as JSON.
- Use the app's colours as CSS variables (`--text`, `--muted`, `--bg`, `--surface`, `--border`, `--accent`, `--on-accent`, `--hover`, `--danger`, `--warning`, `--suggest`, `--font`). Words on an `--accent` fill are `var(--on-accent, #fff)`, never plain white, which can't be read in dark mode; `--suggest` is the green for "good". Give `--on-accent`, `--danger`, `--warning` and `--suggest` a fallback: Simplesaurus 0.3.3 and older don't send them. `<html data-theme>` is `light` or `dark`.
- Give inputs sensible defaults, and ask once on load to fill the page.
- The page may share the panel with other add-ons' pages (**Show together**): let it work at 300 px wide and 230 px tall, scrolling. It stays loaded, hidden, while another add-on's page is shown, until the panel closes.

A request has up to 5 minutes. For slow work (network calls), `ctx.post` progress as it goes.

## Cloud locations

With API 4 and `location:sync`, an add-on can be what a folder syncs through (a wiki, a notes service). `contributes.locations` lists each kind with the form's `fields`; the program answers `connect`, `pull`, `kept`, `push` and `removed` under `locations` in `addon()`. Simplesaurus merges both sides, and keeps secrets in the keychain. With `"publish": true` on the kind, edits stay drafts until the person presses **Publish** or **Update** on the document; leave it out where every edit should go at the next sync. `addons/README.md` in the Simplesaurus repository (Cloud locations) has the whole contract.

## What it can do on the computer

It runs under Node's permission model:

- **Allowed**: reading its own folder; reading and writing `ctx.storage`; the internet and this computer's servers, only if it asks for `network` and the person hasn't kept it offline.
- **Refused**, with `ERR_ACCESS_DENIED`: every other file, starting programs itself (`child_process`: list them under `programs` instead, below), worker threads, and connections without `network`. A folder with a symbolic link in it isn't started.

Leave out `network` when the add-on doesn't need it: the person then knows nothing they let it read can leave the computer.

An existing tool can't be shelled out to with `child_process`. There are four ways round it:

- **List it as a program** (add-on API 3, the usual way for a real tool). In addon.json, `"programs": [{ "id": "tool", "file": "bin/tool", "why": "Checks the document", "access": ["document-folder"] }]` (or `"command": "git"` for one in the computer's system folders). Simplesaurus starts it for the add-on, in a sandbox of its own: the computer's folders read-only, no one's home folder, reading `ctx.storage` (to hand it files), writing only a home of its own (its `HOME`, which the add-on can't read: pass results back on standard output or through the document's folder) and, with `document-folder` access, the open document's folder; the network only as the add-on may; none of the person's environment. Run it with `await ctx.exec("tool", args, { cwd: "document-folder" })` → `{ code, stdout, stderr, document }` (`document`: the document's file name in that folder), or `ctx.start(…, { onOutput })` for output as it comes, with `write`, `kill` and `done`. A `#!` script runs with its interpreter, and can download what it needs into its home on first run. It needs bubblewrap on Linux and isn't available on Windows yet: say so plainly when `start` fails. The person sees each program, with its `why`, before turning the add-on on.

- **Port** its logic to JavaScript.
- **Compile it to WebAssembly** and load the `.wasm` in the program, from the add-on's folder (`WebAssembly.instantiate` works there). Not in the panel page: its policy allows no WebAssembly. Python runs this way with Pyodide: ship its files and the wheels it loads in the add-on's folder (`loadPyodide({ indexURL, packageCacheDir })` both pointing there), so nothing is downloaded. Pyodide calls `process.binding("constants")`, which the sandbox refuses: before loading it, set `process.binding = (n) => n === "constants" ? { fs: fs.constants, os: os.constants } : binding(n)`.
- **Talk to it as a local server.** The tool runs on its own (for example `mytool serve --port 7341`), and the program `fetch`es `http://127.0.0.1:7341/…`. The program carries requests and results, and edits the document. A refused connection is the ordinary case (the server isn't running), not an error: answer with a plain "Start it with `mytool serve`" message, not a stack trace.

Network APIs and local servers are called from the program with `fetch`, never from the panel page, and need `network` in its permissions.

## Trying it

```
simplesaurus addons                                       # installed add-ons, what each adds
simplesaurus addon <id> render <language> < source.txt    # what a block draws (add --markdown for the file's form)
simplesaurus addon <id> <command> --doc <doc> [args…]
simplesaurus addon <id> draw --doc <doc>                  # draw blocks written as source
simplesaurus addon <id> skill                             # the skill agents get
```

There is no check of a folder without installing it. Test the program with the commands above once it is installed, or by sending it JSON-RPC lines on standard input: `initialize`, then `block/render`, `command/run` or `panel/message`.

To install it, point the person to **Settings → Add-ons → Install from a folder…** (or **Install from a file…** for a `.zip` with `addon.json` at its top or in one top folder). Installing copies the folder in and turns it on. The panel's page shows under the **Tools** button at the bottom right of a document. After changing anything in your own folder, install it again: Simplesaurus runs its copy.

## Publishing

Put the folder in a public Git repository, and attach a `.zip` of it to a release. To be offered under **Find add-ons**, it goes in the catalogue (`simplesaurus/addons` on GitHub) with its package URL and the zip's SHA-256.
