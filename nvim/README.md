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
- **Reports:** `:Simplesaurus check`, `review`, `outline`, `refs`, `figures`,
  `decisions` and `export` show what the command prints, in a window of
  their own (`q` closes it).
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
- Typing in both at the same moment isn't merged key by key. Shared
  documents (live editing with other people) only work in the app.

## Tests

`npm test` runs `tests/nvim-plugin.test.ts`, which starts a headless Neovim
on a temporary library and runs the checks in `nvim/tests/spec.lua`. It is
skipped where Neovim isn't installed.
