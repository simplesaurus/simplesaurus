---
name: simplesaurus-diagrams
description: Draws diagrams in chat replies with the `simplesaurus diagram` command, so boxes, arrows and columns line up instead of being drawn by hand. Use it whenever an answer in the conversation would be clearer as a picture: how a request flows, the states something moves through, which service calls which and in what order, a folder or module tree, the layers of a system, a timeline, or numbers to compare as bars or lines; and without being asked when the user asks about status again, loses track of several moving parts, or would otherwise get a long table or a hand-drawn sketch. Not for diagrams inside a Simplesaurus document (the simplesaurus skill does those, with sources the app can edit).
---

# Diagrams in chat

Box-drawing art drawn by hand comes out with ragged edges and arrows that miss their boxes. `simplesaurus diagram` lays it out on a grid, so it lines up in any terminal.

## Drawing one

Pipe the source in and add `--art`, which prints the drawing alone:

```sh
printf 'Browser -> API: POST /mask\nAPI -> Worker: enqueue job\nWorker ..> API: done\nAPI ..> Browser: 202 Accepted\n' | simplesaurus diagram sequence --art
```

Put the output in your reply inside a ```` ```text ```` fence, exactly as printed: never retype or touch up the art, since one character out of place breaks a column. Say in a sentence what the diagram shows; the picture supports the explanation and doesn't replace it.

A `warning:` on stderr means part of the drawing was lost, or will read badly. Change the source until there's none.

To show two or three versions of one diagram together, add `--compare` and give each version's source after a line `--- Title`. They are drawn side by side when they fit in 80 columns; in a flowchart or state diagram, boxes only in the second version are marked new (+) and those only in the first gone (×, dashed):

```sh
printf -- '--- Before\nmain -> rebase -> test\n--- After\nmain -> test -> merge\n' | simplesaurus diagram flow --art --compare
```

## When to draw

Draw without being asked when one of these happens. Each is a moment where agents have answered in prose or a table and the user still had to ask again.

| When | Draw |
|---|---|
| The user asks the same thing again ("is it ready?", "do I need to do anything?", "how long?") | Where things are now: a `state` diagram of the steps with the current one `{here}`, `lanes` with one lane per person or system and `now:`, or a `grid` of what has passed, saying which step waits on whom. |
| The user has lost track of several moving parts (stacked merge requests, branches, sessions, repositories) | What depends on what: a `gitgraph` for branches, or a `flow` of the parts, each marked with its state (`{merged}`, `{failed: CI}`) and the next one `{here}`. |
| You are about to write a table of numbers to compare, a table of results, or a long list of times | A `bar`, `stack`, `line`, `heatmap` or `progress` chart for numbers, a `grid` for results (passed, failed, not run), `lanes` or a `timeline` for times. Keep the table only if the user needs the exact figures. |
| The user has to trust your account of what changed ("did you change anything else?", "is everything committed?") | The before and the after: `--compare` with any kind (a branch's flow before and after a rebase, a folder tree before and after a move), or `diff` for text. |
| You are explaining how something works in more than a paragraph (a pipeline, a lookup, a settings scope, where files live) | A `flow`, `layers`, `sequence` or `tree` diagram, then the explanation. |
| You catch yourself drawing boxes or arrows by hand | The same picture with this command. |

## Kinds and their source

One kind per diagram. `simplesaurus diagram --help` has an example of each.

| Kind | Source |
|---|---|
| `flow` | One arrow per line, `A -> B`; chain them, `A -> B -> C`; label the last arrow with `: text`. A status in braces after a box's name marks it, `!4401 {failed: CI}` or `Review {here}` (a double border): for what state each part is in and where things are now. |
| `state` | `A -> B: event`, one transition per line; `[*] -> A` is the start, `A -> [*]` an end, `A -> A: event` a loop. Arrows back to earlier states point up; an arrow and its reverse are one two-way line. A status in braces after a box's name marks it, `!4401 {failed: CI}` or `Review {here}` (a double border): for what state each part is in and where things are now. |
| `sequence` | `A -> B: message`, `A ..> B: reply` (dashed), `A -> A: self call`. Columns follow first mention; list `participant Name` lines first to set the order. |
| `tree` | One item per line; indent children with spaces. `--from-folder DIR` draws a real folder. |
| `layers` | One layer per line, top to bottom; split a layer into boxes side by side with a `\|` (type it without the backslash). |
| `timeline` | `when: what`, one event per line, top to bottom. |
| `events` | `when: what`, one event per line, drawn left to right; keep it to about six events so it stays under 80 columns. `now: 2.4` shows where you are (past event 2, 40% of the way to event 3): solid line done, dotted to come. |
| `bar` | `Label: value`, one bar per line; a unit after the number is shown (`Postgres: 120 ms`). |
| `line` | `x: 1, 2, 4`, then one series per line, `Name: y1, y2, y3`. |
| `heatmap` | `x: Mon, Tue, Wed` for the columns, then one row per line, `Name: v1, v2, v3`; the darker the cell, the larger the number. |
| `progress` | `Label: 60%` or `Label: 3/5 tasks`, one bar per line, each out of its own total; the value is shown under its bar. |
| `grid` | `x: 5b3540be, 2a0492d9` for the columns, then one row per line, `Unit tests: done 76, failed 2/67`; a `\|` (without the backslash) between cells when a cell has a comma. A cell starting with a status (`done`, `failed`, `waiting`, `warning`, `here`, or `-` for not run, and words like `merged`, `yes`, `no`) is drawn as ✓ ✗ ◌ ! ▶ ·, with a key underneath. For results that are words: tests by commit, findings by fix, options by property. |
| `lanes` | One lane per line, `Build: 10:05-10:50, 12:40-13:20`: spans and points (`12:24 failed`) along one time axis; a status after an item makes a point its mark and a waiting span ░, and words after that are written beside it where there is room. Times are clock times, dates or numbers. `x: 10:00-13:30` sets the range, `now: 13:28` marks where you are. For where time went, what ran at once, and gaps between events. |
| `diff` | One pair per line, `got int => got number`: drawn side by side with the words that changed underlined. For text the user sees, a renamed name, a line of config. |
| `stack` | One bar per line, `Disk: Docker 40, cargo 23, free 7 GB`: each bar split into its parts, all on one scale, the parts named underneath. `target: 0.954` draws a line where the bars should reach. For what a total is made of (disk use, time by ticket, mistakes by cause) and scores against a goal. |
| `board` | One column per line, `Coding: DM-5714 @dm-5714, none DM-5910`: cards in columns, words from ` @` on a card's second line, a status at its start marking it (`here` double, `none` dashed). For tickets by status and who has each. |
| `gitgraph` | One branch per line, `release: r1, r2, r3` then `DM-5718: from r1, a, merge r2, b, here`: commits named only to refer to them, `from X` where a branch starts, `merge X`, `...` for commits not shown, `here`, and `(words)` after the end. For "what am I rebasing?" and "is it all pushed?"; with `--compare` for before and after a rebase. |
| `scatter` | `x: what runs across`, `y: what runs up`, then one point per line, `Where unsure: 61, 0.907`: each point a letter, named in a key with its values. For trade-offs, cost against gain. |
| `drawing` | Drawn by a person in the app, one stroke per line of points. Leave these to them: don't write one, and keep its strokes as they are when changing the text around it. |
| `treemap` | `Label: value`, one part per line (a unit is kept: `Rust: 120 kloc`); one rectangle divided among the parts, each area in proportion to its value, with its value and share written in it. For the parts of a whole. |

## Making it read well

- **Keep it narrow.** A terminal wraps lines longer than its width, and a wrapped diagram is unreadable. Keep labels to a few words, use at most four or five columns in a sequence, and prefer a top-to-bottom flow to a wide one.
- **Draw only what the point needs.** Five boxes that answer the question beat fifteen that show everything.
- **Skip the diagram** when it would be one arrow or a plain list: the sentence is clearer.
- **For somewhere whose code font lacks box-drawing characters** (Confluence, Jira, some email), add `--ascii`: the same layout in `. ' - | >`.

## Turning it off or on

This skill can be switched off, and the user may ask: "stop drawing diagrams", "turn off diagrams in chat". Then run `simplesaurus skill diagrams off` and tell them what it printed. It removes this skill for new Claude Code sessions and keeps it out, so Simplesaurus doesn't put it back. In this session, stop using it from then on. They can turn it on again with `simplesaurus skill diagrams on`, or in Simplesaurus under Settings → Agents → Diagrams in chat. `simplesaurus skill diagrams` alone says whether it's on.

If `simplesaurus` isn't on the PATH, say the diagram needs the Simplesaurus command (Simplesaurus → Settings → Agents → Connect) and describe it in words instead.
