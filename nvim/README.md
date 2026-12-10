# Simplesaurus for Neovim

Write Simplesaurus documents in Neovim. Documents are Markdown files in the
library folder, and the app watches that folder, so what you save in Neovim
shows in the Simplesaurus window straight away, and what the app saves shows
in Neovim.

The plugin is a thin layer over the `simplesaurus` command. It never reads
or changes a document's Simplesaurus parts itself, so it can't disagree with
the app about them.

## What it does

- **Find documents:** `:Simplesaurus docs` picks one by title;
  `:Simplesaurus search <words>` puts every matching line in the quickfix list.
- **Make and move them:** `:Simplesaurus new <title>`, `:Simplesaurus template`,
  `:Simplesaurus move`, `:Simplesaurus delete`. Links to a moved document keep
  working.
- **See it in the app:** `:Simplesaurus open` shows the current document in
  the Simplesaurus window, as a live preview beside Neovim.
- **Diagrams:** select a diagram's source lines and run
  `:'<,'>Simplesaurus diagram flow` to draw them in place.
  `:Simplesaurus! redraw` draws every diagram in the document again after
  you change its source. `:Simplesaurus diagram` alone shows the source
  syntax of every kind.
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
- **Review:** select text and run `:'<,'>Simplesaurus note <the note>` or
  `:'<,'>Simplesaurus suggest <new text>`; they show as margin cards in the
  app. `:Simplesaurus review` lists them, and `accept <n>`, `reject <n>` and
  `resolve <n>` settle them. `:Simplesaurus decide <id> <option>` chooses a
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

`:Simplesaurus` alone lists the subcommands, and `:help simplesaurus` has
the details.

## Install

You need Neovim 0.10 or newer and the `simplesaurus` command (in the app:
Settings → Agents → Connect). `:checkhealth simplesaurus` says whether both
are in place.

The plugin is the `nvim/` folder of the Simplesaurus repository. With a
clone of it at `~/simplesaurus`:

```lua
-- lazy.nvim
{ dir = "~/simplesaurus/nvim" }
```

```vim
" vim-plug
Plug 'simplesaurus/simplesaurus', { 'rtp': 'nvim' }
```

Or with no plugin manager, as a Neovim package:

```sh
mkdir -p ~/.local/share/nvim/site/pack/simplesaurus/start
ln -s ~/simplesaurus/nvim ~/.local/share/nvim/site/pack/simplesaurus/start/simplesaurus
```

## Settings

No setup call is needed. To change a default:

```lua
require("simplesaurus").setup({
  cmd = { "simplesaurus" }, -- the command, as a list
  fold_hidden = true,       -- fold the app's hidden blocks
  mappings = true,          -- gf and link completion in library documents
})
```

## Working with the app open

- Neovim's save reaches the app's window at once. The app merges it with
  anything you have typed there and not yet saved.
- The app's save reaches Neovim when you return to it, as long as the
  buffer has no unsaved changes. If both have changed, Neovim asks which to
  keep, as it does for any file.
- Typing in both at the same moment isn't merged key by key.

## What stays in the app

These are done by the app itself, not by the `simplesaurus` command, so the
plugin can't do them. Use `:Simplesaurus open` and do them there.

- **Sharing a document live** with other people (the Share window, links
  and codes), and organisations' live documents.
- **Syncing the library** with its remote (GitHub, a Simplesaurus Server).
  The app syncs what Neovim saved the next time it syncs;
  `:Simplesaurus sync off` keeps one document out of it.
- **Citing a source for the first time.** The command's `cite` is made for
  agents (it asks for proof the source was read), and the app's Cite window
  is the way for a person. Once a source is in the references, `[^key]`
  typed in Neovim cites it again.
- **Version history**, the page view, and editing a diagram or figure in a
  window.

## Tests

`npm test` runs `tests/nvim-plugin.test.ts`, which starts a headless Neovim
on a temporary library and runs the checks in `nvim/tests/spec.lua`. It is
skipped where Neovim isn't installed.
