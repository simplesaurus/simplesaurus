<p align="center">
  <a href="https://simplesaurus.app">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset=".github/brand/logo-dark.svg">
      <img src=".github/brand/logo.svg" alt="The Simplesaurus logo: a plesiosaur" width="120">
    </picture>
  </a>
</p>

<h1 align="center">Simplesaurus</h1>

<p align="center">
  A free word processor for an efficient workflow.<br>
  Your documents are plain Markdown files.
</p>

<p align="center">
  <a href="https://simplesaurus.app"><b>Website</b></a> ·
  <a href="https://simplesaurus.app/#download"><b>Download</b></a> ·
  <a href="CHANGELOG.md">What's new</a> ·
  <a href="ROADMAP.md">Roadmap</a> ·
  <a href="https://github.com/simplesaurus/simplesaurus/issues">Issues</a>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/licence-GPL--3.0--or--later-0f4c5c" alt="Licence: GPL 3.0 or later"></a>
  <img src="https://img.shields.io/badge/platform-Linux%20%7C%20macOS%20%7C%20Windows-5fb3b3" alt="Platform: Linux, macOS and Windows">
  <img src="https://img.shields.io/badge/built%20with-Tauri%20%2B%20Rust-0f4c5c" alt="Built with Tauri and Rust">
</p>

<p align="center">
  <a href="https://simplesaurus.app">
    <img src=".github/brand/screenshot.webp" alt="A document open in Simplesaurus, with a citation and a flowchart drawn in text" width="820">
  </a>
</p>

Simplesaurus combines the simplicity and portability of a Markdown file with
the convenient workflow of a Google Doc. You write on a page, as in a word
processor; what's saved is a plain `.md` file in a folder you choose, which
GitHub, Obsidian, VS Code and any text editor can open too.

## What it does

- **Citations and references.** Paste a link or a DOI and the reference is
  filled in for you. The reference list is written in the style you choose.
- **Diagrams from a line of text.** Flowcharts, sequences, trees, timelines
  and charts are drawn in text, so they stay in the file and show in every
  app.
- **Edits and suggestions.** Suggest changes and leave comments in the
  document, then accept or reject them.
- **AI agents as co-writers.** Claude Code, Kiro, Codex and other coding
  agents can write in your library with the `simplesaurus` command, and have
  to read a source in full before they may cite it: Settings → Agents.
- **Sources beside your writing.** Read a cited web page or PDF in a panel
  next to the document.
- **Writing tools that run on your computer.** Spelling and grammar, word
  completion, and Local AI that finds sentences that may need a source.
- **Export with a style.** PDF, Word, HTML and Markdown.
- **History and sync.** Every document has version history, and the library
  can sync with a git remote to back it up and keep it the same on every
  computer.
- **Everything a document needs.** Tables, task lists, maths, code blocks,
  images, figures, templates and search.

The [website](https://simplesaurus.app) has a tour with pictures and a short
film.

## Install

Simplesaurus runs on Linux (64-bit Intel and AMD), on a Mac (Apple silicon
and Intel) and on Windows (64-bit).

**Linux and macOS:**

```sh
curl -fsSL https://simplesaurus.app/install.sh | sh
```

On Debian, Ubuntu and Mint this installs the .deb and asks for your password
once. On other Linux systems it puts the AppImage in `~/Applications`, with a
menu entry. On a Mac it puts `Simplesaurus.app` in `/Applications`. The app
isn't signed with Apple yet, so macOS refuses a copy downloaded in a
browser: the script is the way to install it there.
[Read the script](scripts/install.sh) first if you'd like to.

**NixOS, or Nix on any Linux:** [`nix/package.nix`](nix/package.nix) wraps
the released AppImage as a package, with a menu entry: `nix-build nix`, or
`pkgs.callPackage ./nix/package.nix { }` in a configuration. That copy
doesn't update itself; raise the version and hash in the file. (New, and
not yet tried on NixOS.)

**Windows:** the installer is on the [website](https://simplesaurus.app/#download),
with the Linux packages. It installs for you alone, with no administrator
password. It isn't signed with Microsoft yet, so Windows warns the first
time: **More info**, then **Run anyway**.

Simplesaurus then updates itself: Settings → Updates.

## Build it from source

You need [Node.js](https://nodejs.org) 22.18 or later, [Rust](https://rustup.rs)
and [what Tauri needs on your system](https://tauri.app/start/prerequisites/).

```sh
git clone https://github.com/simplesaurus/simplesaurus.git
cd simplesaurus
npm install
npm run tauri dev      # run the app, rebuilding as you change it
npm run tauri build    # make this system's packages
```

The first run takes a while: it builds the Local AI helper and downloads the
copy of Node.js that ships with the app.

```sh
npm test                           # the window's tests
cargo test                         # the backend's, from src-tauri/ (relay/, server/ and ai/ have their own)
npm run perf                       # the speed checks (perf/README.md)
```

A copy built this way never checks for updates.

## What's where

| Folder | What it is |
|---|---|
| `src/` | The window: the editor and the interface, in TypeScript. |
| `src-tauri/` | The backend, in Rust: files, citations, history, sync, export. |
| `cli/` | The `simplesaurus` command that Claude and other agents write with. |
| `skill/` | The skills that teach Claude to use the command. |
| `ai/` | The Local AI helper, which runs small models on this computer. |
| `relay/`, `server/` | Shared documents: the rooms, and a server to host yourself. |
| `perf/`, `tests/` | The speed checks and the tests. |
| `scripts/` | Building, releasing and installing. |
| `nix/` | The Nix package (the released AppImage, wrapped). |
| `nvim/` | The Neovim plugin: documents, search, links and diagrams from Neovim ([nvim/README.md](nvim/README.md)). |

More to read: [ARCHITECTURE.md](ARCHITECTURE.md) for how the code is built
and where each piece is, [STYLE.md](STYLE.md) for how the interface looks and reads,
[MAINTENANCE.md](MAINTENANCE.md) for the dependencies that need watching,
[RELEASING.md](RELEASING.md) for publishing a version, and
[CONTRIBUTING.md](CONTRIBUTING.md) before you send a change.

## Built on open source

[Tauri](https://tauri.app), [Rust](https://www.rust-lang.org),
[Milkdown](https://milkdown.dev), [ProseMirror](https://prosemirror.net),
[CodeMirror](https://codemirror.net), [Yjs](https://yjs.dev),
[KaTeX](https://katex.org), [PDF.js](https://mozilla.github.io/pdf.js/),
[Harper](https://writewithharper.com),
[Candle](https://github.com/huggingface/candle),
[TypeScript](https://www.typescriptlang.org) and [Vite](https://vite.dev).
Settings → Help → Open-source licences lists everything Simplesaurus ships
with, and each licence.

## Licence

Simplesaurus is free software under the
[GNU General Public License](LICENSE), version 3 or later.
© 2026 Ollie Lynas.
