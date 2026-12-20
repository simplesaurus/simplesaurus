# Simplesaurus for Neovim

Write Simplesaurus documents in Neovim. Documents are Markdown files in the
library folder, and the app watches that folder, so what you save in Neovim
shows in the Simplesaurus window straight away, and what the app saves shows
in Neovim.

It works on any Markdown file, not only the library's: open a `README.md`
anywhere and the same commands draw its diagrams, export it, list its
outline and add notes, on the file where it is. Only what belongs to the
library (moving between its folders, the trash, sharing, sync and showing
the document in the app's window) needs the file to be in it.

The plugin is a thin layer over the `simplesaurus` command. It never reads
or changes a document's Simplesaurus parts itself, so it can't disagree with
the app about them.

## What it does

- **Learn it in ten minutes:** `:Simplesaurus tutor` opens a practice copy
  of a tutorial, as Neovim's own `:Tutor` does. Each lesson is done in the
  file itself: follow a link, add a comment, accept a suggested edit,
  change a diagram. The copy is thrown away afterwards.
- **Start from the home page:** `:Simplesaurus` alone (or `:sps`) shows the
  library in one buffer: the documents with open notes, suggestions or
  decisions ("Waiting on you"), the recent documents, and the folders.
  Enter opens the line the cursor is on; a folder opens as the same page
  narrowed to it, `-` goes back up, and `n` there makes the new document in
  that folder. `o` lists the Markdown files opened from outside the
  library. It is an ordinary buffer, so `/` and your own keys work on it.
- **Find documents:** `:Simplesaurus docs` picks one by title;
  `:Simplesaurus search <words>` puts every matching line in the quickfix list.
- **Make and move them:** `:Simplesaurus new <title>`, `:Simplesaurus template`,
  `:Simplesaurus move`, `:Simplesaurus delete`. Links to a moved document keep
  working.
- **See it in the app:** `:Simplesaurus open` shows the current document in
  the Simplesaurus window, as a live preview beside Neovim.
- **Diagrams:** `:Simplesaurus diagram` opens the diagram editor, two
  windows over the document: the diagram's source to type in on the left,
  and its drawing on the right, drawn again as you type. With the cursor in
  a diagram it changes that one; anywhere else it asks for a kind, as the
  app does: with telescope.nvim, the kinds beside a preview of each, its
  example drawn (or take one: `:Simplesaurus diagram flow`) and puts the new diagram at the
  cursor's line. `:w` saves it into the document and `q` cancels.
  Or select a diagram's source lines and run
  `:'<,'>Simplesaurus diagram flow` to draw them in place.
  `:Simplesaurus! redraw` draws every diagram in the document again, and
  `:Simplesaurus diagram help` shows how every kind is written.
  A diagram wider than its window isn't wrapped while the cursor is in it
  (Neovim wraps a whole window or none of it, so the window stops wrapping
  there and wraps again when the cursor leaves).
- **Code blocks:** code in a fenced block is coloured as a file of that
  language is in your Neovim, with your own syntax files and colours. The
  plugin highlights nothing itself: it adds the languages your document
  uses to `g:markdown_fenced_languages`, which Markdown's own syntax reads.
  With tree-sitter highlighting Markdown, its injections do this already
  and the plugin leaves it alone.
- **Errors and completion in code blocks:** if you have
  [otter.nvim](https://github.com/jmbuhr/otter.nvim), the plugin switches
  it on for a document's code blocks, so a `python` or `typescript` block
  gets its language server's errors, completion and documentation. Rust
  blocks are left out (`code_lsp_skip`): rust-analyzer says nothing about
  code outside a Cargo project.
- **Links:** `gf` follows `[[Name]]` and `[text](other.md)` links, to the
  heading if the link names one. After `[[`, Ctrl-X Ctrl-O completes
  document names.
- **Export:** `:Simplesaurus export` shows clean Markdown, without
  Simplesaurus's own parts. Add what it is for (`confluence`, `slack`,
  `discord`, `obsidian`, `pandoc`) and a file name to write it there;
  a name ending `.docx` makes a Word file. `:Simplesaurus! export slack`
  copies it to the clipboard, ready to paste.
- **Sources and references:** `:Simplesaurus sources` lists the sources the
  document cites (Enter opens one), and `:Simplesaurus source add <address>`
  fetches a new one. `gf` on a citation (`[^key]`) opens its source in a
  window beside the document (`]]` and `[[` turn its pages), or goes to its
  entry in the references if the source isn't on this computer. After `[^`,
  Ctrl-X Ctrl-O completes the keys of the document's references.
  `:'<,'>Simplesaurus cite` cites a source for the selected claim (below).
- **Share and sync:** `:Simplesaurus share` opens the document's Share
  window in the app, and `:Simplesaurus sync now` syncs the library.
- **Suggesting mode:** `:Simplesaurus suggesting` turns it on, as the
  app's Suggesting mode: edit as you always do, and each edit becomes a
  suggested edit when you finish it (leave insert mode, or a change in
  normal mode such as `dw`), the text staying as it was. A word changed is
  a suggested replacement, words taken out (bullet points too) a suggested
  deletion. A new line, or a change to a line's `#`, list marker or `>`,
  can't be a suggestion: it is put back and you are told. The same command
  turns it off. `b:simplesaurus_suggesting` is true while it is on, for a
  status line.
- **Review:** select text and run `:'<,'>Simplesaurus comment` (or `note`;
  it asks for the words, or take them after the command) or
  `:'<,'>Simplesaurus suggest <new text>`; they show as margin cards in the
  app. `:Simplesaurus review` lists them, and `accept <n>`, `reject <n>` and
  `resolve <n>` settle them. In the file a note or suggestion is a quote
  under its paragraph; the plugin colours that line as a note or a
  suggestion, ends it with its number and the command that settles it, and
  marks the words it is about in the paragraph (underlined for a note,
  struck through for words to go, the new words shown beside them). The
  line those words are on ends with the note or suggestion itself, so you
  read it next to what it is about. `:Simplesaurus decide <id> <option>` chooses a
  decision's option.
- **Settings of a document:** `:Simplesaurus sync [on|off]` (whether it goes
  to the library's remote), `layout`, `headings [number|plain]` and
  `contents`.
- **Folders:** `:Simplesaurus folder new|rename|move`.
- **Reports:** `:Simplesaurus check`, `outline`, `refs`, `figures` and
  `decisions` show what the command prints, in a window of their own
  (`q` closes it).
- **Hidden blocks are folded:** the `<!-- simplesaurus:… -->` blocks the app
  keeps at the end of a document are folded, so they aren't changed by
  accident.

`:Simplesaurus help` lists the subcommands, and `:help simplesaurus` has
the details. `:Sps` is short for `:Simplesaurus` and can be typed in small letters
(`:sps docs`, `:'<,'>sps cite`).

## Install

You need Neovim 0.10 or newer and the `simplesaurus` command (in the app:
Settings → Agents → Connect). `:checkhealth simplesaurus` says whether both
are in place.

Install `simplesaurus/simplesaurus.nvim` with your plugin manager:

```lua
-- lazy.nvim
{ "simplesaurus/simplesaurus.nvim" }
```

```vim
" vim-plug
Plug 'simplesaurus/simplesaurus.nvim'
```

Or with no plugin manager, as a Neovim package:

```sh
git clone https://github.com/simplesaurus/simplesaurus.nvim \
  ~/.local/share/nvim/site/pack/simplesaurus/start/simplesaurus.nvim
```

Then start Neovim and type `:Simplesaurus tutor` (or `:sps tutor`): a
ten-minute tutorial you do in a practice copy.

Each Simplesaurus release brings the plugin that goes with it, so update the
two together: a command the plugin has and your Simplesaurus doesn't yet
says so when you use it.

The plugin is written in the `nvim/` folder of the
[Simplesaurus repository](https://github.com/simplesaurus/simplesaurus), and
`simplesaurus/simplesaurus.nvim` is a copy of that folder made at each
release. Problems and changes go to the Simplesaurus repository. To run the
plugin from a clone of it, give your plugin manager the folder
(lazy.nvim: `{ dir = "~/simplesaurus/nvim" }`).

### With render-markdown.nvim

If you use [render-markdown.nvim](https://github.com/MeanderingProgrammer/render-markdown.nvim),
which draws headings, lists, quotes and code blocks in the buffer, it can
draw Simplesaurus's parts with them. Add the plugin's handler and footnote
text to its setup:

```lua
require("render-markdown").setup({
  custom_handlers = { markdown = require("simplesaurus.render").handler },
  link = { footnote = { body = require("simplesaurus.render").footnote } },
})
```

Then:

- notes and suggested edits are drawn by render-markdown, with an icon at
  each quote, and their numbers and the words beside their lines are hidden
  on the line the cursor is on, as render-markdown hides its own marks;
- a diagram's block is named for its kind, and the source under its
  `── source ──` line is dimmed below the drawing;
- a citation shows as its number in the references (`[^redis-docs]` as ¹),
  not its key.

`:RenderMarkdown toggle` turns all of it off and on. Without the handler,
the plugin draws notes and suggestions itself, as before.

## Settings

No setup call is needed. To change a default:

```lua
require("simplesaurus").setup({
  cmd = { "simplesaurus" }, -- the command, as a list
  fold_hidden = true,       -- fold the app's hidden blocks
  mappings = true,          -- gf and link completion in Markdown files
  unwrap_diagrams = true,   -- no wrapping while the cursor is in a wide diagram
  highlight_code = true,    -- colour code blocks with your own syntax files
  code_lsp = true,          -- language servers in code blocks, through otter.nvim if installed
  code_lsp_skip = { "rust" }, -- languages otter isn't asked to serve
  render_review = true,     -- mark notes, suggestions and the words they are about
  alias = "Sps",            -- a short name for :Simplesaurus; false for none
})
```

## Working with the app open

- Neovim's save reaches the app's window at once. The app merges it with
  anything you have typed there and not yet saved.
- The app's save reaches Neovim when you return to it, as long as the
  buffer has no unsaved changes. If both have changed, Neovim asks which to
  keep, as it does for any file.
- Typing in both at the same moment isn't merged key by key.

## Sharing and syncing

These are the app's to do, so the plugin asks the running app:

- `:Simplesaurus share` shows the document in the app with its Share
  window open. You choose there who may view, suggest or edit, and
  sharing starts when you press Share. Other people then edit it in the
  app or their browser; what they change reaches Neovim as the app saves.
- `:Simplesaurus sync now` syncs the library with its remote (and each
  folder with a sync location of its own), and says what it did.

Both say so when the app isn't running, or is a version from before it
could be asked.

## Citing a source

1. Fetch it once: `:Simplesaurus source add <address, DOI or file>`.
2. Select the claim in your document and run `:'<,'>Simplesaurus cite`
   (pick the source), or `:'<,'>Simplesaurus cite <source id>`.
3. The source opens beside the document. Read it (`]]` turns the page),
   select the passage that supports the claim, and press Enter.

The citation goes after the claim and the entry into the references, as
the app writes them. A source can't be cited until every page of it has
been opened: the command asks for that the first time a source is cited.
With `!` (`:'<,'>Simplesaurus! cite`) the citation reads as part of the
sentence.

## What stays in the app

Version history, the page view, organisations' live documents, and the
windows for editing a figure or a citation's details.
`:Simplesaurus open` shows the document there.

## Tests

`npm test` runs `tests/nvim-plugin.test.ts`, which starts a headless Neovim
on a temporary library and runs the checks in `nvim/tests/spec.lua`. It is
skipped where Neovim isn't installed.
