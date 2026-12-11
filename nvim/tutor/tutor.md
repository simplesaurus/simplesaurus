# Simplesaurus in Neovim: a tutorial

This is a practice copy. Change anything you like: it is thrown away when
you close Neovim, and `:Simplesaurus tutor` gives you a fresh one.

Each lesson is a few lines to read and one thing to do, here in this file.
It takes about ten minutes. Move down with `j` or `}` as you would in any
file: this is an ordinary Markdown buffer, with your own keys and colours.

## 1. The command

Everything is under one command, `:Simplesaurus`. It has a short name,
`:sps`, which this tutorial uses from here on.

1. Type `:sps help` and press Enter. A list of every command opens.
2. Close it with `q`.

Typing `:sps ` and pressing Tab completes the commands too.

## 2. Follow a link

A link to another document is written in double square brackets.

1. Put the cursor on the link in this line: [[Second page]]
2. Press `gf`. The document opens.
3. Press `Ctrl-o` to come back.

While you write, typing `[[` and pressing `Ctrl-x Ctrl-o` completes the
titles of your documents.

## 3. Add a comment

A comment (a note) is on some words, and is for you or for whoever reads
the document next.

The cache answers in 4 ms, which is fast enough for the search page.

1. Put the cursor on `4` in the sentence above and press `viw` to select
   the word. (Any selection will do.)
2. Type `:`, then `sps comment`, and press Enter. The command line shows
   `:'<,'>Sps comment`: the marks before it are the selection.
3. Write the comment when asked (for example `Measured where?`) and press
   Enter.

The comment is now a quote under the paragraph, the words it is about are
underlined, and the comment shows beside their line. In the Simplesaurus
app the same comment is a note in the margin.

## 4. Deal with comments and suggested edits

Someone has reviewed the next paragraph. There is one suggested edit and
one comment on it.

Redis is fast and cheap. The test handled 40k requests a second.

> **Suggested edit:** “fast and cheap” → “fast, but costs more at scale”

> **Note on “40k requests a second”:** Reads only, or writes too?

Each one has a number, shown at the end of its line with the command that
settles it.

1. Type `:sps review` to list them all with their numbers. Close the list
   with `q`.
2. Accept the suggested edit: `:sps accept N`, with its number for `N`. The
   sentence changes and the quote goes. (`:sps reject N` would keep the
   sentence as it was.)
3. Resolve the comment: `:sps resolve N`. The numbers are counted again
   after each one, so look at the line for its number now.

To suggest an edit yourself, select the words and type
`:sps suggest the new words`.

## 5. Change a diagram

A diagram is a drawing made from a few lines of text. Both are kept in one
block: the drawing first, and its source under the line `── source ──`.

```flow
 ┌───────┐
 │ Write │
 └───┬───┘
     │
     ▼
┌────────┐
│ Review │
└────┬───┘
     │
     ▼
┌─────────┐
│ Publish │
└─────────┘
── source ──
Write -> Review
Review -> Publish
```

1. Put the cursor anywhere inside the diagram and type `:sps diagram`. Two
   windows open: the source on the left, the drawing on the right.
2. Add a line to the source: `Publish -> Celebrate`. The drawing follows
   as you type.
3. Type `:w` to put the new diagram in the document, which is saved with
   it. (`q` would leave it as it was.)

## 6. Make a diagram

1. Put the cursor on the empty line under this list.
2. Type `:sps diagram` and choose a kind (try `tree`). The editor opens
   with an example.
3. Change the example if you like, then `:w`.

`:sps diagram help` says how each kind is written.

## 7. Code

Code in a block is coloured by your own Neovim, as it would be in a file
of that language.

```python
def greet(name):
    return "Hello, " + name
```

A comment can be on code as well. Select `greet` in the block and type
`:sps comment Rename this?`: the words after `comment` are the comment, so
nothing is asked.

If you have the otter.nvim plugin, code blocks also get their language
server's errors and completion.

## 8. The home page

1. Type `:sps` alone. The home page opens: the documents with comments,
   suggested edits or decisions waiting, your recent documents, and your
   folders.
2. Move to a line and press Enter to open it, or press `n` for a new
   document. The keys are listed at the top of the page.
3. Press `Ctrl-o` to come back here.

`:sps search some words` searches every document, and puts what it finds
in the quickfix list.

## 9. Any Markdown file

All of this works on any Markdown file you open in Neovim, such as a
project's README. Files in your Simplesaurus folder get a little more:
the app shows them as you write, links to them follow a new title, and
they are on the home page.

## Where to go next

- `:sps help` lists every command.
- `:help simplesaurus` is the manual, with the settings.
- `:sps open` shows the document you are in, in the Simplesaurus window.
- `:sps tutor` starts this tutorial again from a fresh copy.
