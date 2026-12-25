# Writing a Simplesaurus add-on

An add-on is a program that adds to Simplesaurus. It runs as a program of
its own, started by Simplesaurus with Node.js, and the two talk over its
standard input and output. Simplesaurus can do these things with it:

- **Blocks:** draw a kind of block of its own, a chart say. The file keeps
  it as one code block in the add-on's language (```` ```gantt ````): the
  add-on's text drawing, a `── source ──` line, then the source, so the
  file shows the chart and what it is made from in any editor or on
  GitHub. In Simplesaurus the add-on draws it (its SVG), with Edit. Each kind is in the Diagram
  window under the add-on's name, with a live preview, and in the `/` menu.
- **Commands:** run a command, from the `/` menu, the document's ⋮ menu or
  the command line, that reads and changes the open document. From a menu
  it gets no arguments (only the command line passes them), so a step that
  needs input from a person belongs in the panel, as a form.
- **A panel:** a page of its own beside the document, under **Tools**
  (below).
- **A skill for agents:** tell agents what the add-on's blocks are and how
  to run its commands (`simplesaurus addon <add-on> skill`).

`gantt/` here is a whole example: copy it and change it.

## Where add-ons go

Each add-on is a folder named by its id, in the add-ons folder beside
Simplesaurus's settings. Settings → Add-ons shows where that is on your
computer, for example:

- Linux: `~/.config/simplesaurus/addons/gantt/`
- macOS: `~/Library/Application Support/simplesaurus/addons/gantt/`
- Windows: `%APPDATA%\simplesaurus\addons\gantt\`

Add-ons are never in the library: the library syncs, and a folder a
colleague pushed must not be able to start a program on your computer.

An add-on runs only once it is turned on in **Settings → Add-ons**, which
says what it may do in Simplesaurus.

## Installing

In **Settings → Add-ons**:

- **Installed** has each add-on's switch and a way to its page, and an
  **Update** button when the add-on list has a newer version.
- **Find add-ons** lists the add-ons on the add-on list that you don't have.
  Install downloads it, checks it is the exact file the list
  gives (by its SHA-256), says what it adds and may do, and turns it on.
- **Install from a file…** installs a package you have (a `.zip`), and
  **Install from a folder…** an add-on's folder (one you are writing, say),
  copied in. A development build of Simplesaurus also offers the examples in
  its source.

Each installed add-on has its own page in Settings, under Add-ons: its
switch, what it adds and may do, where its files are, **Remove** (its
blocks stay in your documents as text; the files it kept go), and, if it has
a skill, **Skill for your agents**. That installs its skill beside the
Simplesaurus skill, in Claude Code's skills folder and each connected
agent's, as `simplesaurus-addon-<id>/SKILL.md`: your skill.md, with a header
saying what the add-on is and the commands that run it. It is kept up to
date when the add-on is updated, and taken out when it is removed.

A package is a `.zip` of the add-on's folder: `addon.json` at its top, or
inside one folder at its top. It may hold no links, no file outside its
folder, at most 5,000 files and 100 MB unpacked; one that does is refused
before anything is written. An update replaces the whole folder and keeps
the add-on's data folder.

## Publishing an add-on

1. Keep it in a GitHub repository of your own, and bundle it so it needs
   nothing installed (`esbuild main.mjs --bundle --platform=node
   --format=esm --outfile=dist/main.mjs`, with `"main": "dist/main.mjs"`).
2. Zip the folder Simplesaurus needs (addon.json, the bundle, skill.md)
   and attach the zip to a GitHub release.
3. Add it to the add-on list, `index.json` in
   [simplesaurus/addons](https://github.com/simplesaurus/addons), by a
   pull request:

   ```json
   { "id": "gantt", "name": "Gantt charts", "version": "1.0.0",
     "description": "Plans as bars along time.", "author": "Your name",
     "source": "https://github.com/you/simplesaurus-gantt",
     "package": "https://github.com/you/simplesaurus-gantt/releases/download/v1.0.0/gantt-1.0.0.zip",
     "sha256": "<sha256sum of the zip>" }
   ```

   The pull request is looked at before it is merged: the source, and that
   the zip is built from it. An update is a new release and a pull request
   changing `version`, `package` and `sha256`; a release's file changed
   later is refused, as its SHA-256 no longer matches.

## The sandbox

Every add-on runs in Node.js's permission model. It can:

- read its own folder (its program and files);
- read and write its data folder (`ctx.storage`, also given to `init`),
  beside the add-ons, kept when the add-on is updated;
- reach the network, if its addon.json asks for `network` and the person
  hasn't kept it offline in its Settings page. An add-on for API 1 was
  always allowed the network, so it is taken to ask.

It can't read or write anywhere else, start other programs, start threads,
or load native code: those fail with `ERR_ACCESS_DENIED`. Its environment
has none of yours (no tokens or keys from your shell), and its home and
temporary folders are in its data folder. An add-on whose folders hold a
link (which could reach outside them) isn't started.

So keep what an add-on needs in its own folder, bundled (one `.mjs` made
with esbuild, say), and download or keep anything else in its data folder.
To run a program, list it in addon.json (see Programs).

Without the network, a connection fails with `ERR_ACCESS_DENIED`: to the
internet, and to this computer's own services (`localhost`). That needs
Node.js 25 or newer, which Simplesaurus ships. With an older one, the app
doesn't start an add-on that may not connect, and the command starts it
with a warning that it can reach the network.

Two limits to know: with the network, an add-on can also reach this
computer's services and your local network; and Node.js's permission model is a
strong safety measure rather than a guarantee against an add-on written to
attack it. A second sandbox, the operating system's own, is planned.

## Programs

From add-on API 3, an add-on can have Simplesaurus start programs for it:
a script or binary in its own folder, or a command the computer has (one
in its system folders, such as `git`, never one in a home folder). Each is
listed in addon.json, with why it is needed, and the person sees the list
before the add-on is installed or turned on, and again when an update adds
one:

```json
"programs": [
  { "id": "tool", "file": "bin/tool", "why": "Checks the document", "access": ["document-folder"] },
  { "id": "git", "command": "git", "why": "Reads the document's history" }
]
```

A program runs in a sandbox of its own, stricter than the add-on's:

- it reads the computer's own folders (its programs and libraries), and
  the add-on's folder and data folder (`ctx.storage`, read-only, so the
  add-on can hand it files there), and **no one's home folder**, nor any
  other folder at the top of the disk that isn't the system's (a second
  drive at `/data`, say);
- it writes only a home of its own (`HOME`, with its temporary folder, kept
  apart from the add-on's data folder, so the add-on never follows a link a
  program made there), and, with `"access": ["document-folder"]`, the open
  document's folder;
- it reaches the network only if the add-on may (`network`, and not kept
  offline);
- its environment has none of the person's: no tokens, no `PATH` of
  theirs, no session to talk to (no keyring, no desktop).

On Linux the sandbox is bubblewrap, which must be installed (`sudo apt
install bubblewrap`); on a Mac it is `sandbox-exec`. Windows has none yet,
so there an add-on's programs aren't started, and `start` fails saying so.

A script is run with the interpreter its `#!` line names (`#!/bin/sh`),
so it needn't be marked runnable. A script can download what it needs into
its home on first use, as long as the add-on may reach the network.

In the program, `ctx.start` runs one and passes its output as it comes,
and `ctx.exec` runs one to its end (both also exported by sdk.mjs, for use
outside a request):

```js
const r = await ctx.exec("tool", ["check", "--json"], { cwd: "document-folder" });
// r.code, r.stdout, r.stderr; r.document is the document's file name in cwd

const p = await ctx.start("tool", ["watch"], { onOutput: (data, stream) => ctx.post({ data }) });
await p.write("more input\n"); // its standard input
await p.kill();                 // or wait: const { code } = await p.done
```

`cwd` is `"home"` (its own home, the default) or `"document-folder"`
(the open document's, which needs that access). At most 8 programs of one
add-on run at once, and they all stop when the add-on does.


## Cloud locations (API 4)

An add-on can be what a folder syncs through. Each entry in
`contributes.locations` is offered under **+ Cloud** on the home page, with a
form made from its `fields` (an `https://` address in a field's `help` is a
link there). It needs the permission `location:sync`.

```json
"permissions": ["network", "location:sync"],
"contributes": {
  "locations": [{
    "id": "wiki", "title": "Our wiki", "hint": "Pages in a space", "format": "standard",
    "fields": [
      { "id": "site", "label": "Site", "placeholder": "wiki.example.org" },
      { "id": "token", "label": "API token", "secret": true }
    ]
  }]
}
```

```js
addon({
  locations: {
    wiki: {
      // The form, filled in. Throw an Error with what is wrong to say it there.
      connect: async ({ fields, secrets }) => ({ title: "Our wiki: Team", config: { site: fields.site }, folder: "Team" }),
      // What changed there since the last pull that was kept (all of it, the first time).
      pull: async ({ id, config, secrets, storage }) => ({ files: [{ path: "Plan.md", text: "# Plan\n" }] }),
      // Simplesaurus has it: note where you are up to.
      kept: async ({ id, storage }) => {},
      // Documents that changed here. `text: null` was deleted; `from` is its old path.
      push: async ({ id, config, secrets, changes, confirmed }) => ({ taken: [{ path: "Plan.md", shown: "# Plan\n" }] }),
      removed: async ({ id, storage }) => {},
    },
  },
});
```

- `pull` is also given `progress(done, total)`. Call it as documents are
  fetched: a folder with none yet says how far it has come.
- Simplesaurus does the merging. Give each document as it is there now, and
  never try to merge it yourself.
- **Only list in `taken` what was really saved there.** Anything else is
  offered again at the next sync. `shown` is the document as `pull` would now
  give it, so that reading it back is no change.
- Before something that can't be undone, send nothing of that document and
  answer `ask: { title, lines, ok }`. The person is asked when they press
  **Sync now**, and `push` comes again with `confirmed: true`.
- `messages: [{ path, text }]` are shown under the location in Settings →
  History & sync: what was left alone, and why.
- `secrets` come from the computer's keychain with each request. Don't write
  them to `storage`, in `config` or in the log.
- `"publish": true` beside `format` makes what is edited here a draft. The
  open document says **Draft** and has an **Update** button (**Publish** for
  one that isn't there yet), and `push` is given that document when it is
  pressed. A sync gives it only documents that were moved without an edit, or
  deleted. `push` then also gets `publish: true`: refuse without it, since a
  Simplesaurus from before this gives every edit.
- `format` is what documents are written for before you get them, as in the
  Export window: `standard`, `confluence`, `obsidian`, ….
- Documents with suggested edits or notes in them aren't given to you until
  they are resolved.

## addon.json

```json
{
  "id": "gantt",
  "name": "Gantt charts",
  "version": "0.1.0",
  "api": 3,
  "main": "main.mjs",
  "description": "Plans as bars along time, written as one line a task.",
  "permissions": ["document:read", "document:edit", "notify"],
  "contributes": {
    "blocks": [{ "language": "gantt", "title": "Gantt chart", "example": "Design: 2027-01-04 -> 2027-01-15" }],
    "commands": [{ "id": "sort", "title": "Sort tasks by start", "description": "What agents are told it does." }],
    "panel": { "title": "Plan", "page": "panel.html" },
    "skill": "skill.md"
  },
  "programs": []
}
```

- `id` is lower-case letters, digits and dashes, and is the folder's name.
- `api` is the protocol's version the add-on was written for. This
  Simplesaurus has version 3, and won't start an add-on that needs a later
  one. Version 2 made the network a permission: an add-on for version 1 is
  taken to ask for it. Version 3 added `programs`.
- `main`, `skill` and `panel.page` are paths inside the folder; the panel
  page is an `.html` file.
- `permissions` are what the add-on may ask Simplesaurus for:
  `document:read`, `document:edit` and `notify`, and of the sandbox:
  `network` (see The sandbox). A request without its permission is
  refused.
- `programs` are the programs it may start (see Programs): each has an
  `id`, a `file` in the folder or a `command`, `why`, and optionally
  `access: ["document-folder"]`.
- A block's `language` can't be one Simplesaurus draws itself (`text`,
  `diff`, `bar`, `progress`…), nor one another add-on already draws.

## The panel

`contributes.panel` gives the add-on a page of its own beside the
document: the **Tools** button at the document's bottom right opens it, with
a tab for each add-on that has one, and **Show together** to have them one
under another. A page is kept while the panel is open, hidden when another's
is turned to, and it can be narrow and as little as 230 pixels tall, so let it scroll.
The page is one HTML file, with its
scripts and styles inline. It runs in a sandboxed frame, with a policy of
its own: it can't load other files, reach the network, see Simplesaurus's
window or storage, or send a form anywhere. It can only ask its add-on's
program, which has the network and the add-on's permissions:

```js
// In panel.html
const answer = await simplesaurus.ask({ do: "add", name: "Review" });
simplesaurus.onPost((data) => showProgress(data));

// In main.mjs
addon({
  panel: async (data, ctx) => {
    ctx.post({ busy: "Adding…" });
    /* ctx.read, ctx.updateBlocks… as in a command */
    return { tasks };
  },
});
```

Data goes through as JSON; a request has 5 minutes. The page's policy
allows no WebAssembly: run it in the program, where it works. The page gets
Simplesaurus's colours as CSS variables (`--text`, `--muted`, `--bg`,
`--surface`, `--border`, `--accent`, `--on-accent` for words on an accent
fill, `--hover`, `--danger`, `--warning`, `--suggest` for "good", `--font`) and
`data-theme="light"` or `"dark"` on its `<html>`. The Gantt example's
`panel.html` lists the tasks and adds one from a form.

## Citations

Markdown with sources goes in with `ctx.insert`, which makes its citations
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
      version: "release 2026_04",  // in place of the date it was accessed
    },
  },
  // Where: section: "The target" (the end of that heading's section), or
  // after: "text in a paragraph" (after that paragraph), or at: an offset.
  // None: the end of the text, above the references.
});
```

The markers (`[^uniprot]`) are the add-on's own names. Each is renamed to
the key of an entry that already cites the same address, or to a new free
key, and `ctx.insert` gives `{ version, keys }`. A marker with no source, a
source not cited, or a footnote definition in the Markdown is refused. Cite
the record used (the entry's page, the article's DOI), not an API address.

### Diagrams and figures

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
  `sequence`, `tree`, `layers`, `timeline`, `events`, `bar`, `line`,
  `progress`, `box` (`simplesaurus diagram --help` has each one's source).
- With a `caption`, the diagram is a numbered figure ("*Figure 2.* How a step
  runs."). `[[fig:name]]` in the text refers to it, and `[[fig:<id>]]` to a
  figure already in the document (its id is in `document/read`'s text, in
  its `simplesaurus:figure` line). Each becomes "Figure N", a link, kept
  numbered as figures are added and moved.
- Images as figures aren't offered: a figure's image must be the Internet
  Archive's copy of a public one (`simplesaurus figure add`).

## The program

Copy `sdk.mjs` into your folder. It speaks the protocol for you:

```js
import { addon } from "./sdk.mjs";

addon({
  blocks: {
    gantt: ({ source, theme }) => ({ svg: "<svg …>", text: "…" }), // or { error: "Line 2 …" }
  },
  commands: {
    sort: async (ctx) => {
      // Each gantt block's source: return a new one to draw it again.
      const n = await ctx.updateBlocks("gantt", (source) => sortLines(source));
      return { message: `Sorted ${n}.` };
    },
  },
});
```

- **A block** gets its source and the theme (`light` or `dark`). It answers
  with `svg` to show on screen and `text`, the drawing kept in the file
  (and shown on the command line), or with `error` to say what is wrong.
  Make `text` stand on its own: it is what people see without Simplesaurus.
  The SVG is shown as an image, so scripts in it don't run.
- **Your blocks in a command:** `ctx.blocks(language)` gives their sources;
  `ctx.updateBlocks(language, (source, i) => newSource)` changes them and
  draws each again (a block written as source only is drawn as it is
  changed). Use these rather than editing the blocks as text, so the
  drawing and the source agree.
  `ctx.read` and `ctx.edit` are for the rest of the document.
- **A command** gets `ctx.args` (the words after it on the command line)
  and `ctx.document` (the document's name, or null). `ctx.edit` takes edits
  as offsets into the text as read (UTF-16, as JavaScript strings count),
  against the `version` read. If the document changed since then, the edit
  is refused: read it again and redo it. In the app an add-on's edit shows
  as an agent's does: highlighted, and kept in version history (Ctrl+Z
  undoes only the person's own typing).
- Don't print to standard output: the protocol uses it. `console.log` is
  sent to standard error, the add-on's log.

## Trying it

```sh
simplesaurus addons                                  # is it found, and working?
echo "A: 2027-01-04 -> 2027-01-08" | simplesaurus addon gantt render gantt
echo "A: 2027-01-04 -> 2027-01-08" | simplesaurus addon gantt render gantt --markdown
simplesaurus addon gantt draw --doc "My plan"        # draw blocks written as source only
simplesaurus addon gantt source --doc "My plan" 1    # the first chart's source (set: a new one)
simplesaurus addon gantt sort --doc "My plan"
simplesaurus addon gantt skill
```

## The protocol

JSON-RPC 2.0, one message a line. `src/addons/protocol.ts` has every
message, with its version. In version 1:

| Asked by | Method | Gives | Answer |
|---|---|---|---|
| Simplesaurus | `initialize` | `api`, `app`, `theme`, `storage` | `{ sdk }`: the add-on library's version (sdk.mjs), so an older copy is warned of |
| Simplesaurus | `block/render` | `language`, `source`, `theme` | `svg`, `text` or `error` |
| Simplesaurus | `command/run` | `command`, `args`, `document` | `message` |
| Simplesaurus | `panel/message` | `data`, `document` | whatever the add-on answers |
| Simplesaurus | `shutdown` | | `{}` |
| The add-on | `document/read` | | `name`, `text`, `version` |
| The add-on | `document/edit` | `version`, `edits` | `version` |
| The add-on | `document/insert` | `version`, `markdown`, `sources`, `diagrams`, `at` or `section` or `after` | `version`, `keys`, `figures`, `warnings` |
| The add-on | `notify` | `message` | `{}` |
| The add-on | `panel/post` (a notification) | `data` | |
| The add-on | `process/start` (API 3) | `program`, `args`, `cwd` | `handle`, `cwd`, `document` |
| The add-on | `process/write`, `process/close`, `process/kill` | `handle` (and `data`) | `{}` |
| Simplesaurus | `process/output` (a notification) | `handle`, `stream`, `data` | |
| Simplesaurus | `process/exit` (a notification) | `handle`, `code`, `error` | |

A request has 10 seconds to be answered, and a command 5 minutes. An
add-on that stops is started again when next needed; one that stops three
times in a minute stays stopped until Simplesaurus is opened again.

## Coming next

What add-ons can't do yet, in the order it is planned: export targets, underlines and
hover cards, numbered things of their own, citation sources, secrets, and events (a document opened, saved or synced).
