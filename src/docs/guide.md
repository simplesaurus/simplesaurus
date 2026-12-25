# Simplesaurus documentation

Reference for Simplesaurus: the editor, what it stores where, and all commands of the `simplesaurus` command-line tool. This document is read-only and built into the app. Open it from its card at the end of the documents list, the **Docs** button on the home page, or **F1**.

## 1. Overview

Simplesaurus is a Markdown editor with a word-processor interface. There is no source view. You edit the formatted document, and Simplesaurus saves it as CommonMark with the GitHub extensions: tables, task lists, strikethrough and footnotes.

```layers
┌───────────────────────────────────────────────┐
│ Simplesaurus app and the simplesaurus command │
└───────────────────────┬───────────────────────┘
                        │
                        ▼
┌───────────────────────────────────────────────┐
│     Library folder: plain Markdown files      │
└───────────────────────┬───────────────────────┘
                        │
                        ▼
┌───────────────────────────────────────────────┐
│      Any Markdown viewer or text editor       │
└───────────────────────────────────────────────┘
```

These rules apply throughout:

1. **A document is one `.md` file.** Its text, notes, suggestions and citations are all in it. There is no database; the hidden folders in the library (section 2.1) hold attachments, images, history and records the app can rebuild.
2. **Files read correctly anywhere.** Simplesaurus keeps its own data in HTML comments, which GitHub, VS Code, Obsidian and other Markdown viewers don't display. Notes from Obsidian open and save without changes to their front matter, links or callouts (section 20.1).
3. **The folder is the source of truth.** The app watches the library folder and shows changes made by other programs, including the `simplesaurus` command.

## 2. The library

### 2.1 Location and layout

```text
~/Simplesaurus/
├── my-report.md
├── notes.md
├── Templates/
│   └── spike-report.md
├── .trash/
└── .simplesaurus-open
```

| Path | Contents |
| --- | --- |
| `<library>/*.md`, `<library>/<folder>/*.md` | Documents, in folders up to eight deep. Hidden folders are skipped. |
| `<library>/Templates/*.md` | Templates. |
| `<library>/.trash/` | Deleted documents, templates and folders, until restored or deleted for good in the app. `.index.json` records where each came from. |
| `<library>/.simplesaurus-open` | A request from `simplesaurus open`. The app opens the named document and removes the file. |
| `<library>/.attachments/` | Attached files and the text read from each (section 6). |
| `<folder>/images/` | Images from this computer, beside the documents that use them (section 4.6). |
| `<library>/.simplesaurus/` | Version history (section 16), and the organisation's shared folder's history and clashes (section 17). |
| `<library>/.simplesaurus-pages/` | Where each document's pages start, for `simplesaurus pages`. Rebuilt whenever the document is laid out on pages. |

The library defaults to `Simplesaurus` in your Documents folder (set by `XDG_DOCUMENTS_DIR`), or `~/Simplesaurus` without one. Change it in **Settings → General**. This doesn't move any files.

### 2.2 File names

A document's file name is made from its title:

- **The title** is the first level-1 heading (`# `). Without one, it is the first non-empty line, minus any leading `#`.
- **The name** is the title in lower case, with each run of characters other than letters and digits replaced by one `-`. It is cut to 60 characters. "Spike: Redis vs. Valkey!" becomes `spike-redis-vs-valkey.md`. A title with no letters or digits gives `untitled.md`.
- **Clashes** get a number: `notes.md`, `notes-2.md`, `notes-3.md`.
- **Renaming.** A save that changes the title writes the file, then renames it to match.
- **Ids.** A document's id is its path in the library: `notes.md`, or `2026/notes.md` in a folder. A template's id is `Templates/<name>`.

### 2.3 Templates

A template is an ordinary document in `Templates/`. A document made from a template gets a copy of its text, with each `{{date}}` replaced by today's local date (`YYYY-MM-DD`). **Save as template** copies a document into `Templates/` without filling in `{{date}}`.

Simplesaurus has 33 built-in templates in four groups:

| Group | Templates |
| --- | --- |
| Study | Case study, Essay, Lab report, Lecture notes, Literature review, Reading notes, Reflection, Research proposal |
| Work | Decision record, How-to or runbook, Investigation, Meeting notes, Memo, Options shortlist, Product requirements, Project plan, Retrospective, Status report |
| Engineering | Architecture plan, Codebase guide, Explainer, Jira ticket, Merge request, Incident postmortem, Design proposal, Code review or audit, Spike report |
| Blog | Benchmark results, Bug hunt, How we built it, Lessons learned, Rewrite or migration, Tutorial |

- **Updates.** Built-in templates are added to every library. A newer version replaces a built-in you have not edited. Edited built-ins are not replaced, and removed ones are not added back. `Templates/.builtin` records which built-ins a library has received.
- **Template details.** A hidden line under a built-in's title gives its name: `<!-- simplesaurus:template name="Essay" category="Study" -->`. Documents made from the template don't get this line. A template without it is listed under **Your templates** by its title.
- **Writing guidance.** An italic paragraph under each heading says what to write in that section. The one under the title says what the template is and is not for. The template gallery shows its first sentence. Replace guidance as you write. `simplesaurus check` reports any guidance left in.
- **Optional sections.** Their guidance starts "Optional:" and says when they apply. When they don't, delete the section and its guidance.
- **Unknowns.** Where only a person knows the answer, write `[NEEDS INPUT: what is needed]` instead of guessing. `simplesaurus check` lists each one until it is replaced.

### 2.4 The home page

**Settings → General → Home page** chooses between two. **All documents** shows every document as a card, and is described first. **Desk and columns** suits a large library, and is at the end of this section.

- **Start a new document** shows Blank document, four templates and **All templates**. The four are those you used most recently, then your own, then Essay, Lecture notes, Meeting notes, Memo, Project plan and Design proposal.
- **All templates** opens a gallery with a search box, grouped into Your templates, Study, Work, Engineering and Blog. Each card shows a thumbnail of the first 1,500 characters and what the template is for. **Edit** opens the template.
- **Documents** lists every document, with this documentation's card last. The menu beside the heading sets the order, and the date on each card matches it:
  - **Last edited**: file modification time.
  - **Last opened**: when you last opened it in Simplesaurus. Documents never opened go last.
  - **Created**: file creation time, or modification time if the filesystem doesn't record creation.
- **Folders** are tabs along the top of the document list. The first row is **All files**, **New** and the library's top-level folders. Each tab shows how many documents it holds.
- **New** holds documents in no folder, which on disk are at the top of the library.
- **Choosing a folder** adds a row for its subfolders, starting with **All of** that folder, which shows everything inside it. **+** at the end of the last row makes a folder there.
- **New documents** go in the chosen folder, or in **New** if none is chosen. The choice is remembered. A card shows its folder name when you are viewing a different folder. A new document you never type in isn't kept: leave it and it is gone.
- **Moving a document:** drag its card onto a folder's tab, or use **Move to…** in its menu (**⋮** or right-click the card). **Move to…** lists New and every folder. Drop on **New** to take it out of all folders, or on **All of 2026** to put it in 2026 itself.
- **Moving a folder:** drag its tab onto another folder's tab to put it inside that folder, with everything in it; links to its documents follow. Hold it over a folder's tab to open that folder and reach the ones inside. Drop it on **All files** to bring it out to the top, or on **All of 2026** to put it in 2026 itself. A folder can't go into itself or a folder inside it, and the organisation's shared folder stays where it is. Esc while dragging puts it back.
- **While dragging**, hold the card near the top or bottom of the window to scroll. Hold it over a folder's tab for about a second to open that folder and drop into a subfolder.
- **Rename** and **Delete** a folder by right-clicking its tab, or with **⋯** on the chosen one. Deleting asks first, then moves the folder and its contents to the trash.
- **Links** to a document from other documents keep working when it moves or its folder is renamed (section 4.3).
- Folders are ordinary folders in the library, up to eight deep. Hidden ones (starting with `.`) and `Templates` aren't shown.
- **Trash.** Deleted documents, templates and folders go to the trash. Open it from the bin at the bottom left of the home page, which shows a count. Each item shows where it came from and when it was deleted.
- **Restore** puts an item back in its folder, and makes the folder again if it has gone. The item is renamed if its name is taken. **Delete for good** and **Empty trash** ask, then delete permanently.
- On disk the trash is the library's `.trash` folder. `.trash/.index.json` records where each item came from. `simplesaurus delete` also writes it.
- **Search** (press the bar at the top of the home page, or **Ctrl+F** there) looks in the titles and the whole text of every document, whatever the capitals and accents. Each result shows up to three places the words were found: press one to open the document there, with the find bar on it, or the card to open it as usual. The folder tabs count what matches in each folder, and choosing one narrows the results to it. Results are ordered by **Best match**; the menu at the top right of the list has the other orders. Link addresses, properties and hidden comments aren't searched. Files under **Other files** are searched on that tab.
- **In the search bar:** every word has to be in the document, in any order. `"words in quotes"` are found together, and `-word` leaves out documents with that word. When nothing has the words as you typed them, words spelled nearly the same are shown, and the heading says so. Enter or the down arrow goes to the first result; Escape closes the settings, then empties the bar.
- **Search settings** open at the left when you press it, in place of the desk's folders; the button at its right end shows or hides them, and is coloured while any is changed.
  - **Match:** all of the words, any of them, the exact phrase or a regular expression; in titles, text or both. **Allow typos** also finds words with a few letters wrong, missing, added or swapped: one mistake in a word of four to seven letters, two up to eleven, three in a longer one. **Match case** and **Whole words** are stricter.
  - **Folders:** press **Choose folders** to look **Only** in some folders, or **Leave out** others; each goes for the folders inside it too. The nearest choice counts: leave out `Work` and choose only `Work/Plans`, and just the plans are searched. They stay chosen between searches until you press the ✕ on one, **Clear settings**, or close Simplesaurus.
  - **Date:** when a document was last edited, created or last opened: today, in the last few hours, days, weeks, months or years, or between two dates. Leave one of the two empty for everything since, or up to, the other.
  - **Contains:** only documents with notes and suggestions, unfinished tasks, citations, images, tables, diagrams or code in them. Choose several for documents with all of them.
  - Dates and **Contains** work without any words: everything edited today, or every document with unfinished tasks.
  - **Recent** has the last six searches you used, kept on this computer, until you press **Forget**.
- The list refreshes 250 ms after the library folder changes.
- **Import…** brings files from outside the library in as documents: Markdown and text files as they are, Word files (`.docx`) turned into Markdown with their images and footnotes, or a whole folder of them, which keeps its folders. The files you chose stay where they were. With [Pandoc](https://pandoc.org/installing.html), a free program, installed on this computer, Import also reads OpenDocument (`.odt`), rich text (`.rtf`), EPUB, LaTeX, Typst, HTML, reStructuredText, Org, Jupyter notebooks and more; an imported file can't read anything else on this computer or the network. **Settings → Import & export** says whether Pandoc is found.
- **Folders outside the library.** The **+** after the folder tabs has **New folder** and **Add local folder…**, which shows any folder on this computer beside the library's own: its folders and Markdown files (`.md`) are on the home page, in the files tree and in searches, and you can start documents and folders in it. Its tab has an arrow on it. Files are edited where they are, not copied, so another app can go on syncing them, and changes it brings in show as they arrive. The folders a sync app keeps (Dropbox, OneDrive) are also under **+ Cloud**.
  - Its documents have no version history, attachments, sharing or trash here, and can't be dragged into the library or out of it. Rename, move and delete them in your file manager.
  - Hidden folders, links to other places, and folders of a program's own files (`node_modules`, `build`, `target` and the like) aren't shown. A very large folder shows its first 5,000 documents.
  - Simplesaurus puts a small hidden `.simplesaurus-location-…` file in the folder to recognise it. When the folder's drive isn't connected, its tab stays, marked **Not available**.
  - **Remove from Simplesaurus**, in the folder's menu, takes it off the home page. Its files are unchanged. Each computer has its own list of these folders.
- **Other files.** Opening a Markdown file (`.md` or `.markdown`) with Simplesaurus from the file manager, by double-clicking it or with **Open with**, opens it where it is; it isn't copied into the library. One already in the library opens as that document. Each one opened from outside is added to the top of the **Other files** tab, at the end of the first row of tabs, which appears once there is one. Saving writes to the file itself and never renames it to match its title. Other files have no version history, attachments, sharing, templates or trash, which belong to the library. Pasted images go in an `images` folder beside the file. Their cards show the file's folder. **Show in folder** opens it in the file manager, and **Remove from Other files** takes it off the list without touching the file. The list is kept on this computer only, in `other-files.json` beside the settings.

**Desk and columns:**

- **Desk** is where it starts at each launch: the four documents you opened last as pages, then the 24 before them as a list, under the day you opened them. Each shows the folder it is in.
- **Folders you use**, at the left, are the five folders whose documents you open most, however deep they are. Folders at the top of your library aren't repeated there.
- **All folders**, under them, has your library's own folders, then **Not in a folder** and, if there are any, **Other files**. Press a folder to look in it. The path to it is at the top: press a folder in the path to go back to it. A name too long for its line goes on to a second.
- **Columns.** The folder you are looking at has the most room. The folders on the way to it are columns to its left, as many as fit.
- **Minimising a column:** press **«** at its top to make it a thin strip with its name on it, and press the strip to open it again. The folders at the left and the preview (**»**) minimise too. Each stays as you left it, at the next launch as well.
- **Opening a document** takes one press, on the desk and in a folder. Rest the pointer on one, or go to it with the arrow keys, to see its start at the right. In a narrow window there is no preview.
- **Filter** finds documents and folders by name in the folder you are looking at and in every folder inside it.
- **Pressing the folder name** under a page on the desk, or in search results, goes to that folder with the document marked.
- **Back to the desk:** press **Desk** at the top left, or Esc.
- **Keyboard:** the up and down arrows, Page Up, Page Down, Home and End move in a column, the left and right arrows move between columns, and Enter does what a press does.
- **Menus and moving:** right-click a document or a folder for its menu, or use **⋮** at the top right for the folder you are looking at. The order documents are listed in is beside it. Drag a document or a folder onto a folder, or onto a folder in the path, to move it there.
- **+ New** at the top has a blank document, templates, a new folder and importing. What it makes goes in the folder you are looking at.
- Search, its settings and the trash work as above, and take the desk's place while they are showing.

### 2.5 The files tree

The tree of your documents and folders sits beside the open document, as a code editor shows a project's files. The **folder button** in a bottom corner of the document, or **Ctrl+Alt+B**, opens and closes it. It stays open as you go from one document to the next, and opens again with the next document if you left it open. Only documents show: attachments, images and other files in the library don't.

- **Click a document** to open it. The open document is highlighted, and the folders down to it open.
- **Click a folder**, or its arrow, to open or close it. **Close all folders** is at the top of the tree.
- **The workspace** is the folder the tree starts from, named at its top. Opening a document sets it to the folder the document is in, whether from the home page, your computer's file manager or a link; opening one from the tree itself keeps it. Right-click a folder and choose **Set as workspace** to see only what is in that folder and the folders inside it. Opening and closing folders never changes the workspace. Right-click the workspace's own row and choose **Widen workspace** to start the tree from the folder that holds it, or **Workspace: the whole library** to go straight back. The workspace is remembered. Which folders are open is remembered until Simplesaurus closes: it starts with every folder closed but those down to the open document.
- **Your organisation's folder** (section 17) is a folder in the library, so it appears in the tree's top level, marked as shared, when the workspace is the whole library.
- **Moving:** drag a document or a folder onto another folder, or onto the workspace's row. Dropping on a document puts it in that document's folder. Hold it over a closed folder to open it, and near the top or bottom of the tree to scroll. Escape cancels. Moving into or out of the organisation's folder asks first, as on the home page. The open document can be moved too: it is saved first, and stays open.
- **Renaming:** **Rename** in a row's menu, or **F2**. A document's name is its title, so renaming it changes its first heading, and its file name follows (section 2.2). The organisation's folder can't be renamed.
- **Right-click** (or the menu key, or Shift+F10) for the rest. A document's menu: **Open**, **Rename**, **Duplicate** (a copy beside it, titled "… (copy)"), **Move to…**, **New document here**, **Start agent here**, **Copy path**, **Show in file manager**, **Disable Cloud Sync** (or Enable), **Save as template** and **Move to trash**. A folder's: **New document**, **New folder**, the workspace choices, **Rename**, **Move to…**, **Start agent here**, **Copy path**, **Show in file manager**, **Disable Cloud Sync**, **Sync location…** and **Delete folder…**. The same menus are on the home page, from a card's ⋮ or a folder tab's, and a document's opens from its name at the top of the open document, with the tree open or not. A folder holding the open document can't be deleted. The buttons at the top make a new document or folder in the workspace.
- **Start agent here** opens a terminal in that folder (or the document's folder) with the agent chosen in Settings → Agents running in it, Claude Code or Kiro, to talk to as you would in any terminal; from a document, the agent is first told which document it is. When the agent ends the terminal stays open.
- **Keys:** with the tree focused, the up and down arrows move between rows, right opens a folder or goes into it, left closes it or goes to the folder above, Enter opens, Home and End go to the first and last row, and typing a letter goes to the next row that starts with it. Escape goes back to the text.
- **Its side:** **Settings → Editor → Side panels** puts the tree, attachments, and citations, sources and version history each on the left or the right. Panels on the same side sit side by side, the tree nearest the window's edge. Drag a panel's inner edge to resize it; its width is remembered.

## 3. Saving and outside changes

```sequence
┌────────┐               ┌─────────┐       ┌──────┐          ┌─────────┐
│ Editor │               │ Backend │       │ Disk │          │ Watcher │
└────┬───┘               └────┬────┘       └───┬──┘          └────┬────┘
     ├──┐ typing stops        │                │                  │
     ├◀─┘                     │                │                  │
     │                        │                │                  │
     │        save_doc        │                │                  │
     ├───────────────────────▶┤                │                  │
     │                        │                │                  │
     │                        │  write, rename │                  │
     │                        ├───────────────▶┤                  │
     │                        │                │                  │
     │                        │                │      changed     │
     │                        │                ├╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌▶┤
     │                        │                │                  │
     │                        │                │  library-changed │
     ├◀╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌┼╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌┼╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌┤
     │                        │                │                  │
┌────┴───┐               ┌────┴────┐       ┌───┴──┐          ┌────┴────┐
│ Editor │               │ Backend │       │ Disk │          │ Watcher │
└────────┘               └─────────┘       └──────┘          └─────────┘
```

- **Saving is automatic.** The document is saved as Markdown less than a second after you stop typing. **Ctrl+S** saves at once. Leaving or switching documents, or closing the window, saves any pending change first.
- **Before writing**, Simplesaurus moves its hidden blocks (figure details, page layout) to the end of the file, so the body stays readable in other tools.
- **Outside changes.** If the open document's file changes on disk and you have no unsaved edits, the editor reloads it at the same scroll position. It shows "Updated with changes made outside Simplesaurus". If you have unsaved edits, the outside change is merged with them: "Changes made outside Simplesaurus were merged with yours". Where both changed the same words, your text stays and the outside change shows as a suggestion, and the clashes open to resolve (section 17). Simplesaurus doesn't reload for its own saves. A save never writes over a change it hasn't seen: if the file changed after Simplesaurus last read or saved it, the change is merged in first, as above. If the file is renamed, moved or deleted outside Simplesaurus while the document is open (by an agent's new title, say), a bar says so and nothing is saved, so the document isn't made again under its old name. Find it on the home page, or press **Save it here again**.
- **Deleting** (**⋮ → Move to trash**) moves the file to `.trash/`. **Restore** in the trash puts it back (section 2.4).

## 4. Editing

### 4.1 Blocks and formatting

| To get | Type, or use |
| --- | --- |
| A block (heading, list, table, code, quote, maths, image, diagram) | **/** at the start of an empty line, or **+** beside a line |
| Heading 1–6 | `#` to `######` and a space, or the block type menu in the formatting bar |
| Bold, italic, strikethrough, inline code | **Ctrl+B**, **Ctrl+I**, the formatting bar, or `**…**`, `*…*`, `~~…~~`, `` `…` `` |
| Bullet and numbered lists | `- `, `1. ` (task lists from the formatting bar) |
| Quote | `> ` |
| Emoji | `:` and a name, such as `:rocket:`. Saved as the Unicode character |

- **Moving blocks:** drag the handle (⠿) to the left of a block.
- **→** at the end of a paragraph leaves bold, italic, strikethrough, inline code or a suggested insertion. A grey underscore after the cursor shows that the next characters will be unformatted.
- **Clicking below the last block** puts the cursor at the end of the document.
- **Selected text** is marked in yellow, one highlighter stroke per line. This adds nothing to the document.
- **Selecting with a finger**, on a Linux touchscreen: press and hold a word to select it, then drag the handle at either end. Near the top or bottom of the window, the page scrolls as you drag. Press and hold the selected text for its menu. In code blocks, use a mouse or the keyboard.
- **Highlights from other editors** (`<mark>…</mark>`) are shown and kept unchanged. Simplesaurus has no tool for adding them.
- **Code blocks** are plain text with syntax colouring; formatting doesn't apply inside them.
- **A diff** (a code block with the language `diff`) tints the lines starting with `+` green and those starting with `-` red.
- **A code block written as text.** When a line of three backticks, some lines and a closing line of three backticks are ordinary text (typed, or pasted where Markdown wasn't read), the opening backticks get a wavy underline. Click them to make the lines a code block, in the language named after the backticks. Nothing changes until you do.

### 4.2 Tables

| Key | In a table |
| --- | --- |
| Enter | Move to the cell below; in the last row, add a row |
| Tab / Shift+Tab | Next / previous cell; in the last cell, add a row |
| Ctrl+Enter | Leave the table for a new paragraph after it |

Right-click a cell to insert rows and columns, delete them, align a column, or delete the table. Drag the handles beside a row or above a column to reorder.

A table wider than the text scrolls sideways in its own box in the Page and Full width layouts, and a table of five or more columns keeps each column readable. On A4 pages nothing can scroll, so a wide table's text is made smaller to fit the page. Keep a row under about 100 characters and none of this is needed: `simplesaurus check` lists a wider table, and the `simplesaurus` command warns when an agent writes one.

### 4.3 Links

- **Images** are ordinary Markdown images. Their alt text is kept unchanged. Add images from this computer as in section 4.6, and images from a source as figures (section 8).
- **Pasting a web address** makes a link.
- **A plain-text web address** gets a dashed underline. Resting on it offers:
  - **Make link**.
  - **Use page title**: fetches the page's title as the link text.
  - **Make all N links**: links every plain-text address in the document. Shown when there is more than one.
- **Resting on a link** for 450 ms opens its menu: open, copy, **Edit** (text and address separately), remove, **Archive**. Links open in your default browser.
- **Archiving a link** replaces its address with the Internet Archive's copy, in the text and in reference entries, so it goes to the page as it was, in any editor and any export. The copy's address names the original inside it (`https://web.archive.org/web/20261116093000/https://valkey.io/docs`), so nothing else is stored. Archived links get an archive icon and are listed in an *Archived links* section at the end of the document, beside the current page; **✕** links to the current page again (section 12). Older documents kept the copies in a hidden block; they go into the links on the next save.
- **Links between documents**, written as in Obsidian (`[[Name]]`, `[[folder/Name|shown text]]`, `[[Name#Heading]]`, `![[Name]]`, or `[text](folder/Name.md)` relative to the document), keep working when a document's path changes: moving it to another folder, renaming its folder, or a new title renaming its file. Simplesaurus rewrites the links in the other documents (and the moved document's own relative links), keeping the heading, shown text and style of each. A bare `[[Name]]` stays as it is while the name is still unique, and gets the folder path when it isn't. Links in code, in hidden comments and in the trash are left alone, as are links in the organisation's shared folder unless the moved document is in it. Simplesaurus doesn't follow these links when clicked yet.
- **Pictures embedded as in Obsidian** (`![[chart.png]]`, or `![[chart.png|300]]` for a width in pixels) are drawn as the picture. The file is looked for beside the document, then by its name anywhere in the library. The text stays as written, and shows while the cursor is in it.

### 4.4 Read-only documents

This documentation is read-only, and so are documents you can only view: in the organisation's shared folder with the view role, or opened as a viewer through a share link. They show a **Viewing** badge. Editing tools are hidden and typing is ignored. This documentation is not saved or spell-checked. **⋮ → Copy as Markdown** works.

### 4.5 Word count

The count under the title ("1,234 words") updates as you type. With text selected it shows "120 of 1,234 words". Click it or press **Ctrl+Shift+C** for the breakdown:

- **Your text**: headings, paragraphs, lists, tables and captions. Each formula counts as one word, however long its TeX (section 4.7). Hidden metadata, diagram boxes and suggested deletions don't count; suggested additions do.
- **In-text citations**: the words your citation style puts in the text, such as "(IBM, 2024)" in APA. Numbered styles add no words.
- **Reference list**: the entries at the end.

By default the count includes your text and in-text citations and leaves out the reference list, as most assignments do. Switch either on or off in the breakdown. The choice applies to every document.

### 4.6 Images from this computer

- **Adding.** Paste an image (a screenshot, say), drop an image file on the document, or choose **Image from this computer** in the formatting bar or the **/** menu.
- **Where it's kept.** The image is copied into an `images` folder in the document's folder. The document links to it with a relative path, such as `![Survey results](images/survey-results-3fa9c1e2.png)`, so other Markdown apps show it too.
- **The file name** is the image's name and a code from its content. The same image added twice is kept once.
- **Types and size:** PNG, JPG, GIF, WebP, SVG, AVIF and BMP, up to 25 MB.
- **Description.** An image is described by its file name, or "Pasted image". Right-click it and choose **Describe image…** to say what it shows. Screen readers, exports and agents read the description.
- **Syncing.** The images sync and are kept in version history with the documents. In your organisation's shared folder (section 17), they reach everyone. An image whose file hasn't arrived yet shows its description in a dashed box.
- **Moving a document** to another folder takes its images along, into that folder's `images` folder. The old copy is removed unless another document in the old folder, or one in the trash, still uses it. If the new folder already has a different image with the same name, the moved one gets a new name and the link is updated. `simplesaurus move` does the same.
- An `images` folder with no documents in it isn't listed as a folder on the home page.
- **Exporting.** HTML and PDF exports contain the images. A Markdown export links to them, and says so: the images show only where the `images` folder goes with the file. **Embed images in the text** writes them into the Markdown instead, and shows how much text that adds (about a third more than the images' size).

### 4.7 Maths

Maths is written in TeX between dollar signs, as in Obsidian and Pandoc, and drawn as you write.

| To get | Type |
| --- | --- |
| Maths in a line | `$x^2 + y^2 = r^2$` |
| A block of maths, shown on its own line | `$$` and **Enter** on an empty line, then the TeX; or **/** → *Maths*, or **Σ** in the formatting bar |
| Maths displayed in a line | `$$E = mc^2$$` |
| A dollar sign that's never maths | `\$` |

- **Drawn until you edit it.** Maths shows drawn. Click it and its TeX shows for editing; it's drawn again when the cursor leaves. From the keyboard, **Backspace** just after a formula or **Delete** just before it goes into it. **Ctrl+Shift+M** goes into the formula beside the cursor, or starts a new one (around the selection, if there is one). The arrow keys step over a formula in a line as one thing, and it stays drawn while you select text across it, so the lines don't move as you go. (A block of maths is entered with the arrow keys, as before.) In a block, the drawing stays under the TeX while you type. **Enter** in a block starts a new line; **Esc** or **Ctrl+Enter** leaves it.
- **Prices aren't maths.** An opening `$` must have a character other than a space right after it, and a closing `$` a character other than a space right before it and no digit right after it (Pandoc's rule). So `It costs $5 and $10`, `$5–$10` and `USD$20` stay text, and are saved as you typed them. `$5$` is maths.
- **TeX that can't be drawn** (a missing `}`, an unknown command) shows as its TeX with a dotted red underline. Rest the pointer on it to see why.
- **In the file** it is saved exactly as written: `$…$` in the text, and a block as a `$$` line, the TeX, and a `$$` line. Obsidian, Pandoc and Quarto read the same maths. A code block marked `latex` stays a code block.
- Maths is drawn with KaTeX, which comes with Simplesaurus and is loaded only when a document has maths. Most LaTeX maths commands work; see katex.org for the list.
- **Screen readers** read a formula in the editor by its TeX; HTML and PDF exports also carry it as MathML.
- **Elsewhere:** find and replace finds maths by its TeX. Spelling, grammar and the check for uncited claims skip it. HTML and PDF exports draw it (section 14). The home page shows its TeX.

### 4.8 The minimap

The minimap is a small picture of the whole document in a strip at the right of the window, beside the scrollbar. It is on to begin with: **⋮ → Hide minimap**, or **Settings → Editor → Minimap → Show a minimap**, turns it off for every document, and **⋮ → Show minimap** brings it back.

- **What it shows:** headings in dark type (their words where there is room), text as grey lines, code as grey boxes, figures, images and diagrams as blue boxes, and tables as outlined grids. A shaded box marks the part on screen.
- **Marks** along its outer edge: sentences flagged by **Check for uncited claims** while the check is on (red), notes (yellow), suggestions (green) and find results (blue).
- **Moving:** click a point to go there, drag the box, or turn the mouse wheel over it.
- **Settings → Editor → Minimap** puts it on the left or the right of the window, makes it narrower or wider, turns the headings' words and the marks off, and can fade it out until the pointer is over it or the document scrolls.
- **When it's hidden:** in a window too narrow to fit it beside the page (and the notes beside the page), in the book layout, and on a phone.
- It is redrawn a moment after you stop typing, so it never slows typing. Screen readers skip it: it shows what the scrollbar does.

### 4.9 Numbered headings and a contents list

**⋮ → Number headings** writes a number into every heading below the title, by its level: 1, 1.1, 1.2, 2. They stay right as you add, move and delete sections. **Remove heading numbers** takes them out again.

If you type a number at the start of a heading yourself, nothing else changes: the number is underlined, and clicking it offers **Number all headings**. While headings are numbered, a number you delete by hand is written back; take them out with **Remove heading numbers**.

Nothing about this is stored. A document numbers its headings while the first heading below its title starts with 1 (`## 1 Introduction` or `## 1. Introduction`) and another heading has a number too. The numbers are part of the headings' text, so every other Markdown reader shows them.

To refer to a section, type `[^` and some of its heading's words, and choose it: the text reads **Section 2.1** in a numbered document and the heading's words in one that isn't, and follows the heading when its number changes. It is an ordinary link to the heading, as GitHub names it. Other links to a heading follow it too, in the same document and in the others in your library (`Paper.md#2-method`).

**⋮ → Insert contents list** (or **Contents list** in the `/` menu) puts a list of links to the headings before the block the cursor is in, under a heading of its own, three levels deep. It is shown in a box, because it is made from the headings and not typed: it is rebuilt as they change, and what you type in it is replaced. Press a link in the list to go to its heading. In the file it is an ordinary list of links with nothing to mark it. Simplesaurus knows a contents list by what it is: a list whose every item is a link to one of the document's headings, under a heading that reads Contents or Table of contents. Typing inside it does nothing (select the whole list to delete it). A list of links to sections anywhere else is yours, and is left alone; so is a list under Contents that links to anchors of your own. Only what the list's place can't say is kept, on a hidden line above it: a depth other than three levels (`simplesaurus contents <doc> --depth 2`), and that a list from an earlier version, not under a Contents heading, is a contents list. A link to a heading anywhere else (a reference to a section) goes there with Ctrl held, or from the address in the link's popup. A heading you type yourself that reads **Contents** or **Table of contents** is underlined while the document has no contents list: click it and choose **Add a contents list here**.

## 5. Find and replace

**Ctrl+F**, **Ctrl+H** or **Ctrl+Alt+F** opens the find bar over the document, with its replace field. **⇄** hides the replace field until you show it again. Selected text is searched for at once.

- **Results:** matches are highlighted and counted ("2 of 7"), in code blocks and diagrams' sources as well as the text. **Enter** goes to the next match, **Shift+Enter** to the previous one, and **Esc** closes the bar.
- **Options**, remembered between documents:
  - **Aa** matches case.
  - **ab** matches whole words only.
  - **.\*** searches by regular expression. The replacement can use `$1`, `$2` and `$&`.
  - **≈ Fuzzy** ignores typos, accents and spelling variants: "recieve" finds "receive", "cafe" finds "café", "anonymisation" finds "anonymization". It allows one mistake per five letters, at most three, and ignores case even with **Aa** on. Two swapped letters count as one mistake. Words shorter than four letters must match exactly.
- **Always, except with .\*:** curly and straight quotes and dashes match each other.
- **Replace** changes the current match. **Replace all** changes every match, and one **Ctrl+Z** undoes it. In Suggesting mode, replacements become suggestions.
- **Never matched or replaced:** citations and hidden metadata.

## 6. Attachments

Attach files such as an assignment brief, marking rubric or reading to a document. The **paperclip** at the bottom left of the document opens the attachments panel on the left (or on the right: **Settings → Editor → Side panels**). Its badge counts the document's attachments.

- **Adding:** **Attach a file…**, **+**, or drop files on the open panel.
- **The assignment brief** is the first file, or one named like a brief ("brief", "assignment", "task", "instructions"). The panel opens it first. **⋮ → Mark as the assignment brief** changes it.
- **What shows:**
  - **PDFs:** page by page, with text you can select and copy.
  - **Word (.docx):** with its headings, lists and tables.
  - **Images and text files:** as they are.
  - **Anything else:** **Open in its app**.
- **Switching and removing:** the list at the top of the panel switches between attachments. **⋮** renames one, opens it in its own app, or removes it from the document. A removed file stays in the library, in case another document uses it.
- **Remembered:** if you left the panel open, it opens again with the document. Drag its right edge to resize it.
- **Storage:** files up to 25 MB each are copied into the library's hidden `.attachments` folder. They sync and are kept in version history with your documents. A file attached twice is stored once.
- **Attachment list:** a hidden block at the end of the document (`<!-- simplesaurus:attachments … -->`) lists its attachments. Exports leave it out.
- **Text:** when a file is attached, its text is saved to `.attachments/<file>.txt`. Agents read it with `simplesaurus attachments <doc> --read`.
- **Sharing:** people you share with can view the document's attachments and no other files.

## 7. Citations and references

Citations are Markdown footnotes: `[^key]` in the text and a `[^key]: …` definition. Simplesaurus shows the definitions as a References list at the end of the document.

- **Citing:** type `[^`, then pick an existing source, name a new one, or paste a web address or DOI to look it up.
- **The citation window.** **Cite** in the top bar opens it. The citation goes at the cursor. Add a source in one of these ways:
  - **Link or DOI:** Simplesaurus looks up the details.
  - **Code on this computer:** choose a file and click a line. Shift-click another line for a range. If the file's git repository has a GitHub or GitLab remote, including self-hosted GitLab, the citation links to those lines at the current commit. The window warns if the lines have uncommitted changes or the commit isn't pushed. The link shows the committed version and works once the commit is pushed.
  - **Organisation** (only when the library has an organisation's shared folder, section 17): pick a document in the shared folder, or search by title or path. The citation is to the document as it is now: if it has changes not yet in the folder's version history, they are recorded first, so everyone can open that version later. The reference reads `Lovelace, A. (2025). *Launch plan* [Organisation document]. Acme/plan.md (version 3f2a1c9)`: the person who made that version, its year, the title, and a link to the document from the one citing it, which works in Obsidian too and is kept working when either document moves or is renamed (section 4.3). Nothing is looked up or sent anywhere. Documents outside the shared folder can't be cited this way, because others reading your document couldn't open them. Citing a newer version of the same document adds a second reference.
  - **By hand.**

  Every detail is an editable field. The preview shows the citation in the text, in the chosen citation style, and its line in the references.
- **Clicking a citation** in the text opens its source in the panel on the right, beside the document. A source with no link, such as a book, is shown in the references instead. Hover a citation for its card, which also has **Go to entry**.
- **The citations list.** The list icon at the bottom right of the window opens it: every source in numbered order, then the figures. It shares the right-hand side with an open source.
  - **Sources:**
    - **Click one** to open its edit window. **Cite** cites it at the cursor. **Open** shows the source in the panel, and **‹ Citations** returns to the list. **Remove** asks, then deletes the source and its citations in the text. Ctrl+Z undoes it.
    - **Marked "Not cited yet"** when nothing in the text cites it.
    - **The AI-writing result** shows next to each checked source (Settings → Local AI).
  - **Check for uncited claims** underlines sentences that look like claims but cite nothing. It is the same as ⋮ → Check for uncited claims (section 7.2). While the check is on, it reads **Stop checking claims**.
  - **Check all sources for AI** (only when Settings → Local AI → Source evaluator is on) checks each unchecked web source in turn, showing progress and results as they arrive. Press it again to stop, or to retry sources that couldn't be checked.
  - **Archive all sources** saves a public copy of every web source on the Internet Archive. Each address goes through the public-link check first (section 12.2). You then see the list and confirm once. Sources that don't look public are left out and named; archive one of those from its own link if it should be. Archiving runs one source at a time while you keep working, and pressing the button again stops it. Sources with a copy show **Archived** and its date.
  - **Its width.** Drag the list's left edge to make it wider or narrower. The width is remembered. Version history has the same edge.
  - **Figures:** **Refer** writes "Figure N" at the cursor. Click a figure to scroll to it.
  - **+ New** adds a citation at the cursor. The box at the top filters the list.
- **No duplicates.** A source appears once in the references, however often it's cited. Citing an address already listed cites the existing entry. This applies in the citation window (**Cite [^key] again**), when pasting after `[^`, and for a figure's credit. Addresses that differ only in `http`/`https`, `www.`, a trailing slash, tracking parameters (`utm_…`) or `doi.org` are the same source. Different lines of the same code file are different sources. `simplesaurus check` reports a source listed twice.
- **Citations typed by hand.** Text like "(Smith, 2024)", "(Smith & Lee 2024, p. 3)", "Smith et al. (2024)" or, in numbered styles, "[3]", gets a wavy underline when its author and year match a source in the references. Click it and choose **Link it** to make the text a citation of that source, with its style, numbering and reference entry. If two sources share an author and year, pick one. **Leave as text** hides the underline for this session.
- **Editing a citation:** **Edit** on a citation's hover card, or the pencil at the end of its reference, opens the citation window on its details. Changing the **key** renames it everywhere it's cited. An entry not written by Simplesaurus opens as text. **Edit as fields** switches to fields.
- **Lookup:** Simplesaurus first sends a web address or DOI to Wikipedia's Citoid service, which returns author, date, title and publisher. If Citoid fails or is turned off, or the link isn't public (section 12), Simplesaurus fetches the page itself. It reads the page's `citation_*` tags (used by journals and scholarly sites), Dublin Core tags, Open Graph tags and title.
- **In-text form:** the editor shows citations in the style chosen in the **Citations** panel, the **Export** window or **Settings → Citations**. All three change the same setting for all documents. The file stores only `[^key]`. A narrative citation adds `<!--cite: narrative-->` after it.

| Style | Parenthetical | Narrative |
| --- | --- | --- |
| APA 7 | (Smith & Lee, 2024) | Smith and Lee (2024) |
| Harvard | (Smith and Lee 2024) | Smith and Lee (2024) |
| Chicago author-date | (Smith and Lee 2024) | Smith and Lee (2024) |
| MLA 9 | (Smith and Lee) | Smith and Lee |
| IEEE | [1] | [1] |
| Numbered footnotes | text¹ | text¹ |

- **Same author and year:** works are distinguished as 2024a, 2024b, in order of first citation.
- **Checks:** a citation with no definition is underlined in red. A definition never cited is dimmed.
- **Hovering a citation** for 450 ms shows its reference, its links (including any archived copy) and a switch between parenthetical and narrative.

### 7.1 Reading a source beside the document

**Open beside** on a citation's card, or the panel icon shown on hover at the end of a reference, opens the source in a panel right of the document (or left: **Settings → Editor → Side panels**). Drag the panel's inner edge to resize it. The width is remembered. While the panel is open, the source's citations and its reference are highlighted.

- **Live**, the default, shows the site itself in a browser view over the panel. Scripts run, links work, and you can sign in to sites such as GitLab and Jira. Sign-ins are remembered. The view is hidden while a menu or dialog is open. It isn't a frame, so sites that refuse to be framed still show.
- **Copy** shows a copy of the page, loaded by this computer, with no scripts running. A clicked link loads in the panel, and **←** goes back. Ctrl+click opens the link in your browser. Sites you've signed in to in Live or a Simplesaurus window use that sign-in.
- **Text** shows the text saved by `simplesaurus source add`, which is what an agent read and quoted. Without saved text, it shows the page's main text.
- **Current / Archived** appears when the source has an archived copy, which shows the page as it was when cited.
- **Private sources**, added with `--private` (such as Jira issues), open on their saved text. Choose **Live** to see the site itself.
- **Open in your browser** (↗) and **Open in a Simplesaurus window** (the window button) open the current page, including one reached from a link in Live. PDFs and other files open in your browser.
- **Neither Live nor the Simplesaurus window** can use Simplesaurus's functions. On Linux, pages in them that ask for the camera, microphone, location, notifications or similar are refused without a prompt, as in Simplesaurus's own window.
- **In a shared document's browser view**, as a guest or on a phone, **Copy** shows the site itself in a frame. A site that refuses framing stays blank. Open it in a new tab. **Text** isn't offered.

### 7.2 Claims without a source

**⋮ → Check for uncited claims** underlines sentences that look like factual claims but have no citation or link:
- **Figures:** percentages, sums of money, "3 times faster", "1 in 10".
- **Attribution:** "studies show", "according to", "it is widely accepted".
- **Superlatives:** "the fastest", "the most popular".
- **History:** years a few back or more ("in 2018").
- **Research language:** "has been shown to", "is linked to".

The writer's own results ("we measured", "in our tests", "this change") aren't flagged, except when they credit someone else. A citation at the end of a paragraph covers the paragraph.

Click an underlined sentence to see why it was flagged:
- **Cite…** opens the citation window with the cursor at the end of the sentence. Once cited, the underline goes.
- **Not a claim** stops flagging that sentence. The file records this in a hidden `<!-- simplesaurus:not-claims … -->` block at the end, which exports leave out. Changing the sentence brings the flag back.

The bar at the bottom counts the sentences left. **Next** steps through them and **Done** ends the check. The check runs on this computer with fixed rules, which miss claims that read like ordinary sentences. With **Citation prediction** on (section 19), a local model also reads the sentences the rules passed, and the bar shows its progress. `simplesaurus check` lists the same sentences, and `simplesaurus not-claim` marks one.

## 8. Figures

A figure is an image from a source with a numbered caption and a credit line, in the citation style's format. In the body of the file it is two paragraphs of ordinary Markdown:

- The image: `![Request latency by cache size](https://web.archive.org/web/20261117093000id_/https://example.com/latency.png)`
- The caption and credit line: `*Figure 2.* Request latency by cache size. Adapted from *Valkey 8.0 performance*, [^valkey]<!--cite: narrative-->.`

Its details are a hidden line at the end of the file, with the other hidden blocks: `<!-- simplesaurus:figure fig-request-latency-cache 3f9a1c07 source=valkey adapted original=https://example.com/latency.png -->`. The hex number is worked out from the caption's words, and ties the details to their caption.

- **Adding:** right-click → **Add figure…**, the **Figure** button in the formatting bar, or **/** then *Figure from a source*. Paste the address of an image, or of its page and then pick an image. Right-clicking a link offers **Make figure from this link…**.
- **The image is the Internet Archive's copy**, so it can't change or disappear. It goes through the public-link check (section 12.2) and a confirmation first. If the archive doesn't have it yet, Simplesaurus archives it. Figures never use a copy on this computer, so images from non-public pages can't be figures (an image from this computer can go in as an ordinary image, section 4.6).
- **The credit line** reads "From *Title*, Author (Year)". With *Adapted* ticked (cropped, redrawn, or only part of the data) it reads "Adapted from…". The author and year are a narrative citation, so they follow the citation style and the source appears in the reference list. Publishing someone else's figure may still need the copyright holder's permission.
- **Numbers are automatic.** Figures are numbered in order. Adding, removing or moving one renumbers all captions and references.
- **Referring to a figure:** type **[^** and pick it from the list of sources and figures. The text reads "Figure 2" and is stored as a link to the figure, `[Figure 2](#id)`, so it reads the same in other editors (older documents' `Figure 2<!--fig: id-->` is written as a link on the next save). A reference to a removed figure reads "Figure ?".
- **Other viewers** show the image, the caption and the credit line, without the hidden lines and markers.
- **Editing a caption** in Simplesaurus keeps its figure. In another editor, a caption you change stays tied to its figure while it is in the same place, between the same figures and under the same image or drawing. A caption that is changed and also moved or swapped in another editor loses its figure: its number stays as it was, references to it read "Figure ?", and its details are kept at the end of the file. `simplesaurus check` says which figure lost its caption, and `simplesaurus figure tie` ties it again. Deleting a figure in Simplesaurus deletes its details; cutting and pasting it keeps them.
- **Older files** with each figure's details on the line after its caption still open as before; the next save moves the details to the end of the file.

### 8.1 Tables, equations and theorems

These are numbered the same way, each kind with its own count, from the **Numbered** group of the `/` menu:

| Thing | In the file | How |
| --- | --- | --- |
| Table | a paragraph `*Table 1.* Caption` above the table | **Table with a caption** |
| Equation | `\tag{1}` in a `$$` block | **Numbered equation** (with the cursor in an equation, it numbers that one) |
| Theorem, Lemma, Proposition, Corollary, Definition, Example, Remark | a paragraph starting `**Theorem 1.**`, or `**Theorem 1 (Name).**` | its name in the menu; **Proof** starts a proof that ends ∎ |

You can also type the label yourself, with any number: it is put in order. Each word has its own count, so a document can have Theorem 1 and Lemma 1. To refer to one, type `[^` and choose it: the text reads **Table 2** and stays right as things move. A reference to something deleted reads **Table ?**.

Like a figure, each has a hidden line at the end of the file that gives it a name for links, so the file stays plain Markdown: the caption, the `\tag` and the bold label are what other readers show. GitHub draws `\tag` numbers; a reader that doesn't draw maths shows the TeX. **Export → Markdown for Pandoc** writes them as Quarto cross-references.

## 9. Diagrams and charts

Diagrams are drawn with Unicode box-drawing characters in a fenced code block named after their kind (```` ```flow ````, ```` ```tree ````…), so they display in any Markdown viewer and in plain text. Nothing about them is hidden, and every kind is kept the same way: the drawing, a `── source ──` line, then the source it is drawn from, in the same block. The source is the diagram. In Simplesaurus the block shows as the drawing; **Edit** changes the source and draws it again. In any other editor, change the source lines and the drawing is made again when the document is next opened in Simplesaurus or written by the command; a block with only the `── source ──` line and a source is drawn the same way. A drawing changed by hand is drawn over from its source: to keep a hand-made drawing, make it plain text (**Make plain text** on the diagram's bar). Older files are written this way when opened: those from before December 2026, which kept the source in a hidden comment at the end of the file, and those written by versions up to 0.3.0, where a chart or tree was its drawing alone and a line chart's numbers were in a table.

| Kind | Source syntax |
| --- | --- |
| Flowchart (`flow`) | One arrow per line: `A -> B`. Chains: `A -> B -> C`. Label the last arrow: `A -> B: yes`. Several arrows between the same two boxes are drawn as one, with their labels joined. Where arrows from several boxes join into one, each label is on its own box's line, above the join; a box with other arrows too keeps its label by the box it points to, which has room for two. An arrow back to an earlier box is drawn too: pointing up, with its head under that box, when it goes back one row; round the right in a lane of its own, into the box's side, when it goes back further; an arrow and its exact reverse are one line with a head at each end, their labels marked ▼ and ▲. `A -> A` is a loop on the box's side. Labels longer than about 12 characters wrap onto more lines, to keep the drawing narrow. A status in braces after a box's name marks it: `!4401 {failed: CI}` draws `✗ !4401 · CI`, and `{here}` gives the box a double border; the marks used are named underneath (done ✓, failed ✗, waiting ◌, warning !, here ▶, with words like `merged` and `draft` too). |
| State machine (`state`) | One transition per line: `A -> B: event`. `[*] -> A` makes A the start state (●); `A -> [*]` makes A an end state (◉). `A -> A: event` is a loop, drawn on the state's side. An arrow back to the state just above is drawn pointing up, with its head under that state, and placed like any other arrow, so it crosses as few lines as possible; one back several rows goes round the right in a lane of its own, into the state's side, as in a flowchart. An arrow and its exact reverse are one line with a head at each end, their events marked ▼ and ▲. Labels wrap as a flowchart's do, and a line's labels sit over the box it goes into. In the form, **Start** and **End** on each state set these. A status in braces after a box's name marks it: `!4401 {failed: CI}` draws `✗ !4401 · CI`, and `{here}` gives the box a double border; the marks used are named underneath (done ✓, failed ✗, waiting ◌, warning !, here ▶, with words like `merged` and `draft` too). |
| Sequence (`sequence`) | `A -> B: message`, `A ..> B: reply` (dashed), `A -> A: self call`. Columns follow first mention. `participant Name` lines set the order. |
| Tree (`tree`) | One item per line; indent children with spaces or tabs. |
| Layers (`layers`) | One layer per line, top to bottom; `A \| B \| C` splits a layer into side-by-side boxes. Rows split into the same number of boxes, each over its own, are joined box to box; otherwise one line joins every box above to every box below. |
| Timeline (`timeline`) | `when: what`, one event per line. |
| Timeline across (`events`) | `when: what`, one event per line, drawn left to right along a line: each event's when above its marker (● and ◆ for the last), its what under it, wrapped at about 12 characters. Add `now: 2.4` to show where you are: past the 2nd event and 40% of the way to the 3rd. The line is solid up to now and dotted after (┈), and events not reached yet are hollow (○, ◇ for the last). In the form, it's the **Now** field. Wider than 80 characters gets a warning. |
| Bar chart (`bar`) | `Label: value`, one bar per line. A unit after the number is shown (`Postgres: 120 ms`), and the value is shown as written: `1,000` and `1_000` are thousands, `1,5` is one and a half, `1e6` a million. Bars with different units get a warning. Bars are to scale, in eighths of a character. The largest is 40 characters. |
| Progress (`progress`) | `Label: 60%`, `Label: 3/5` or `Label: 3 of 5`, one bar per line, each out of its own total. Words after the value are shown (`Build: 7/10 tasks`). Each bar is 20 characters, filled █ over a ░ track; something started shows at least one filled character, and only 100% is full. The value is under its bar, with the percent for a fraction (`7/10 tasks · 70%`). A number with no `%` or total, a total of zero, and values over 100% get a warning. |
| Line chart (`line`) | `x: 1, 2, 4, 8` for the x values, then one series per line: `Name: y1, y2, y3, y4`. Each series is one unbroken line with a marker on each value (● ○ ◆ ▲ ■ ✕, ◉ where two meet); the lines are light, heavy, double and dashed in turn, so they stay apart where they cross. Both are listed under the chart; the first series is drawn on top. The x values are spaced evenly in their order, whatever their values. The y axis runs from zero to a round number, or from a round number below the values when they're far from zero. |
| Heatmap (`heatmap`) | `x: 9am, 12pm, 3pm` for the columns, then one row per line: `Mon: 3, 8, 12`, a number for each column. Each number is a cell, shaded by where it falls between the smallest and the largest: ░ ▒ ▓ █, lightest to darkest, in four equal parts of that range, listed under the heatmap with where each starts. A cell with no number is `·`. Columns are as wide as the longest column label. Wider than 80 characters gets a warning. |
| Before and after (`diff`) | One pair per line: `got int => got number`. The two sides are drawn either side of →, lined up, with the words that changed underlined on each side; a pair too wide for one line is drawn one side above the other, marked − and +. Nothing before `=>` is something added, nothing after it something taken away. |
| Stacked bars (`stack`) | One bar per line: `Disk: Docker 40, cargo 23, free 7 GB`, its parts comma-separated, each a name and a number, with a unit after the last if you like. Each bar is split into its parts in proportion, every bar on one scale, each part shaded the same in every bar (█ ▓ ▒ ░ ▞) and named underneath, with its value when there is one bar. A bar of one number has no parts. `target: 0.954` draws a line ┃ where the bars should reach. |
| Board (`board`) | One column per line: `Coding: DM-5714 @dm-5714, none DM-5910`, its cards comma-separated. A card's words from ` @` on go on its second line. A status word at a card's start marks it: `here` draws it with a double border, `none` (nobody on it) dashed, and the others put their mark before its title. Columns are as wide as the widest card; wider than 80 characters in all gets a warning. |
| Git graph (`gitgraph`) | One branch per line: `release: r1, r2, r3`, then `DM-5718: from r1, a, merge r2, b, here`. Commits are named only to refer to them, and drawn as ●. `from X` first says where the branch starts; `merge X` is a merge commit bringing in X, its line along the row between the branches; `...` is a run of commits not shown (···); `here` is where you are (▶ here after the last commit, or ▶ on the commit before it); `(words)` is written after the branch's end. |
| Scatter chart (`scatter`) | `x: share of words read %` and `y: score` name the axes; then one point per line, `Where unsure: 61, 0.907`. Each point is drawn as a letter (A, B, C…) where its two numbers place it, named under the chart with its values; the axes run from the smallest value to the largest, labelled at their ends and middle. Two points in one place are drawn side by side. |
| Drawing (`drawing`) | Drawn by hand in the **Drawing** window (below), one stroke per line: `pen blue 4: 120,120 120,440`, the tool, colour and width, then its points. `name: Pump circuit` and `size: 1600 x 600` come first. In the file, its preview is made of braille characters (⠉⠒⠤), which other editors show; Simplesaurus shows the smooth ink. |
| Grid (`grid`) | `x: 5b3540be, 2a0492d9` for the columns, then one row per line: `Unit tests: done 76, failed 2/67`, a cell for each column (`\|` between cells when a cell has a comma). A cell starting with a status is drawn with its mark: done ✓, failed ✗, waiting ◌, warning !, here ▶ and `-` for not run ·, with words like `merged`, `yes` and `no` too. The marks used are named under the grid as they were written. Wider than 80 characters gets a warning. |
| Lanes (`lanes`) | One lane per line: `Build: 10:05-10:50, 12:40-13:20`, spans and points along one time axis, with ticks under the times along the top. Times are clock times, dates (`2026-12-09`) or plain numbers. A status after an item (`12:24 failed`, `11:45-12:30 waiting`) draws a point as its mark and a waiting span in ░; words after that are written beside it where the lane is empty. `x: 10:00-13:30` sets the range (otherwise it is from the times), and `now: 13:28` draws a line where you are. |
| Proportional rectangles (`treemap`) | `Label: value`, one part per line, with a unit if you like: `Rust: 120 kloc`. One rectangle is divided among the parts, each part's area in proportion to its value, largest first, with its value and its share of the whole written in it: for the parts of a whole. A part too small for its name gets a letter, named under the drawing; past twelve parts the smallest are drawn together as "Other". |

- **Creating:** **Diagram** in the top bar, or **/** then a diagram kind. Each kind has a **Form** and a **Text** editor for the same source. It opens on the form; **Text** switches to the source for that diagram.
- **Drawing by hand:** **Drawing** in the top bar then **Diagram**, or **/** then Drawing by hand, opens paper to draw on, with a pen, a highlighter and an eraser that takes off whole strokes. Give it a name: it becomes the caption of a numbered figure. The paper is dotted, for a sense of scale, and has no edges: draw as far as you like in any direction, and **Fit** shows all of it. The drawing goes in cut to what you drew, and made smaller if it is wider than the text. Choose **Handwriting** instead (from the same button or the **/** menu) to write on ruled lines as wide as the text. The page gets longer as you write, and only the lines you wrote on go in the document. Faint guides show how tall to write: the top of capitals, and a dashed line for the top of small letters. **Guides** turns them off and on (also in **Settings → Editor → Handwriting**). It has no name and isn't a figure, and **Edit** opens it to write more.
- **Equations by hand:** **Drawing** then **Equation**, or **/** then Equation by hand. Write it on the paper: when the pen rests, what it reads as appears underneath as maths, with its LaTeX beside it to put right. Once you change the LaTeX yourself, more writing doesn't replace it until you choose **Read it again**. **Insert equation** puts it in as a maths block, the same as a typed one; the handwriting isn't kept. The first time, it asks to download the model that does the reading (40 MB: ink2latex by Kazi Abu Rousan, free for non-commercial use). After that it works offline and what you write stays on your computer. **Settings → Local AI** can delete the model.
- **Importing a chart's data:** a bar chart, line chart or heatmap can take its numbers from outside. **Import a file…** reads a CSV or TSV file (as a spreadsheet saves one; a file with semicolons between cells and commas as decimal points is read too). Or paste a link and press **Import**: a Google Sheets address, or the address of a CSV file on the web. For a Google Sheets link, the tab in the link is the one read, and **Cells** takes part of it (`A1:D12`); empty, the whole tab. The sheet must be shared as *Anyone with the link* (or published to the web): Simplesaurus doesn't sign in to Google, so for a private sheet use **File → Download → Comma-separated values** there and import the file. The first row is read as headings and the first column as labels: for a line chart each other column is a series, for a heatmap each row is a row, and for a bar chart the second column is the values. What is imported fills the form, where it can be changed like any chart's data. It is a copy: the chart doesn't change when the sheet does.
- **Data from a link is cited.** A chart whose data was imported from a link says so when it is inserted: *Data from Author (Year).* after the caption of a numbered figure, or on a line of its own under a chart with no caption, with the link added to the references like any cited address (or cited again, if it is there already). Data from a file has no link to cite.
- **Tree from a folder:** **Generate from folder…** lists a folder's contents, folders first. It respects `.gitignore` and skips hidden files.
- **Hovering a diagram** shows **Edit** and **Make plain text**, which removes the source and leaves the drawing as ordinary text.
- **Edits to the drawing by hand**, in Simplesaurus or elsewhere, are kept. The diagram is labelled "edited by hand". Editing its source redraws it.
- **After an update** that changes how diagrams are drawn, existing drawings stay as they are until their source is edited or `simplesaurus diagram --redraw` is run. They are not labelled as edited by hand.
- **Warnings** appear in the editor when a source can't be drawn completely, such as an arrow to an empty name.
- **Captions:** a diagram or chart with a caption, set in its dialog or with `--caption`, becomes a numbered figure. It shares numbering with image figures. Refer to it with **[^**. It has no credit line, unless its data was imported from a link (above).
- **Trees, layers, timelines and sequence diagrams in the file** need nothing hidden either: Simplesaurus reads them back from the drawing itself, in a ```` ```tree ````, ```` ```layers ````, ```` ```timeline ````, ```` ```events ```` or ```` ```sequence ```` block. A drawing is kept this way only when what is read from it draws it again exactly; a change in another editor that keeps it a valid drawing (a renamed box, say) is simply the new diagram, and one that doesn't is kept as it is, marked *changed by hand*, without **Edit**. Flowcharts and state diagrams still keep their source hidden at the end of the file. Older documents' diagrams are written this way the next time they are saved; one drawn by an older version of Simplesaurus is drawn again first.
- **Charts in the file** are kept as every diagram is: the drawing, then `── source ──` and the source, which holds the numbers (`Postgres: 120 ms` a line for a bar chart; `x: 1, 2, 3` then a line of values for each series of a line chart or each row of a heatmap). Change a number there, in any editor, and the chart is redrawn when the document is next opened. Up to version 0.3.0 a bar chart was its drawing alone and a line chart or heatmap kept its numbers in a table (under it, or for a numbered figure in an **Appendix: Data for figures**); such a chart is given its source the next time the document is opened, and the table is removed.

## 10. Notes and suggested edits

The mode switch in the top bar selects **Editing** or **Suggesting**. In Editing, changes apply directly. In Suggesting, each insertion and deletion is recorded as a suggestion. In either mode, select text and use the note button in the top bar, or right-click for **Add note** (**Ctrl+Alt+M**), **Suggest an edit…** and **Suggest deleting**. Code blocks take notes and suggestions in the same ways.

In the file, the text stays as it was, and each suggestion or note is a short quote after the paragraph (or list, table or code block) it is about, saying in words what to change, so anyone can read and act on it in any editor:

| In the editor | In the file |
| --- | --- |
| Replaced text, struck through and green | `> **Suggested edit:** “fast and cheap” → “fast, but costs more at scale”` |
| Deleted text, red and struck through | `> **Suggested edit:** delete “and cheap”` |
| Inserted text, green | `> **Suggested edit:** after “Redis is fast” add “ in memory”` (or `before “…”` at the start of a paragraph) |
| A note on some text, highlighted | `> **Note on “40k req/s”:** Source?`, or `> **Note on “cache” (in “cache we keep”):** Which?` when the words are in the paragraph more than once |

- **Finding the words:** Simplesaurus finds the quoted words in the paragraph above and shows the change there. Quoted words are whole words, long enough to appear only once in it. If they aren't there any more, or appear more than once (the paragraph changed in another editor), the suggestion is never placed on a guess: it stays a quote, marked in red, with **Remove**, and `simplesaurus check` lists it.
- **By hand in another editor:** make the change and delete the quote to accept it; delete the quote to reject it.

- **Cards** for notes and suggestions appear beside the page, level with their text. **✓** accepts a suggestion and **✕** rejects it. A note's card has **✓** to resolve it, and buttons to edit or delete it. **⋮ → Accept all / Reject all** acts on all suggestions.
- **Narrow windows and book layout:** when there's no room beside the page, the cards move into a panel that slides out from a tab on the right edge.
- **In other viewers** the text shows as it was before the suggestions, each followed by its quotes.
- **Older documents** have suggestions inside the text as HTML comments (`<!--add: …-->`, `<!--del-->…<!--/del-->`, `<!--note: …-->…<!--/note-->`). They open as before and are written as quotes on the next save. A suggestion whose words hold curly quotes “like these” stays in that form.

## 11. Spelling and grammar

Checking uses Harper, an open-source checker compiled to WebAssembly and run in a background worker. No text leaves your computer.

- **Red underline:** correctness (spelling, grammar, punctuation, agreement, capitalisation, word order).
- **Blue underline:** clarity and style (repetition, wordiness, word choice).
- **Resting on an underline** for 450 ms opens a card with the explanation, up to four fixes and **Ignore** (for this session). Spelling cards also offer **Add to dictionary**, which takes any word-like term, including identifiers such as `utf8` or `jsonb`.
- **Right-clicking an underline** puts the same choices at the top of the menu: up to three fixes, **Add to dictionary** and **Ignore**.
- **Settings → Writing → Dictionary** lists the words you've added. Remove one with ✕. Type words to add them, several at once, separated by spaces.
- **Word packs** (Settings → Writing, under Dictionary) teach the checker a field's words: Physics, Chemistry, Biology, Bioinformatics, Medicine, Mathematics, Software engineering, and Data science and machine learning. Switch on the ones you write about. A pack is more than a list:
  - Plurals, verb endings and both -ise and -ize spellings come with each word (boson, bosons; refactor, refactored).
  - Chemistry, Biology and Medicine build words from their parts, so enzymes, compounds and conditions no list could hold are known too: phosphofructokinase, deoxyribonucleotide, 2-methylpropan-1-ol, cholecystectomy, gastroenteritis.
  - Medicine also has a list of about 77,000 medical terms, drug names among them (from the open-source List of English Medical Terms; see Settings → Help → Open-source licences). These are checked but not offered by word completion.
  - Biology and Medicine know species names, written in full (Saccharomyces cerevisiae, Streptococcus pneumoniae) or short (E. coli).
  - Software engineering lets identifiers through: camelCase, snake_case, and lower-case names with digits (utf8, sha256, k8s).
  - A word with a usual capital is still marked when written in lower case (Lagrangian, Postgres).
  - Word completion suggests the words of the packs that are on.
- **Not checked:** code blocks, inline code, diagrams, reference definitions, web addresses, text suggested for deletion.
- **Names** aren't marked as misspelt: words with capitals inside them (DataMasque, PostgreSQL), all-capital acronyms, words with digits or underscores, capitalised words in mid-sentence (Informix), and a capitalised word at the start of a sentence that the document uses as a name elsewhere. Lower-case words are always checked. Use **Add to dictionary** for anything else.
- **Settings → Writing** turns checking off and chooses British, American, Australian or Canadian English. With checking off, the system spell checker is used.

- **Word completion.** While you type, the rest of a likely word shows in grey after the cursor. **Tab** takes it and **Esc** hides it. Suggestions come from this document first, then your library and dictionary, in the case you typed. Completion runs on this computer, and the grey text is not in the document until you take it.
- **When completion shows:** after three letters, for words of five letters or more. It doesn't show in code or links, or after pasting. It's off on touch screens, whose keyboards have their own. Turn it off in **Settings → Writing**.

## 12. The Internet Archive and other online services

### 12.1 What leaves your computer

| Feature | Sends | To |
| --- | --- | --- |
| Archive (link menu, `simplesaurus archive`) | The link's address. The archive then fetches and publishes the page | web.archive.org |
| Citation lookup, Use page title | The link's address, only if it passes the public-link check | Wikipedia's Citoid service |
| Citation lookup without Citoid | A normal request for the page | The page's own server |
| Citing an internal address (Jira, Confluence, private network) | Nothing: the entry is made from the address alone | — |
| Citing a document in the organisation's shared folder | Nothing: its text stays on this computer, and its link can't be archived | — |
| Spelling and grammar, diagrams, saving, code citations | Nothing | — |
| The Live source view (section 7.1) | A normal visit to the cited page, as in a browser | The page's own server |
| The Copy and Text source views, and Check for AI writing on a source with no saved text | A normal request for the cited page, with any sign-in made in Simplesaurus's own windows. Never for a private source | The page's own server |
| Showing a document that has images from the web (in the editor and in Export) | A normal request for each image, each time it is shown | The image's own server |
| Figures (section 8) | A request for each figure's image; choosing a figure from a page fetches that page's images | web.archive.org; the page's own server when choosing |
| Report a problem (Settings → Help) | Nothing by itself: it opens your mail program with the report (version, system, recent errors) for you to read and send | The address in the report, if you send it |
| Update checks (section 18; off in copies built without an update address) | A request for the list of releases, once a day | The update server the release was built with |
| Local AI model downloads (section 19) | Requests for the model files, when you download one | Hugging Face |
| Syncing (section 16.2) and the organisation's shared folder (section 17) | Your library's history, or the shared folder's | The remote or server you set up |

### 12.2 The public-link check

A copy saved to the Internet Archive is public and effectively permanent. Simplesaurus checks the link from this computer before sending anything, so the check sends nothing to a third party. The backend repeats the check before archiving, so the dialog can't be bypassed.

```flow
         ┌─────────────────┐
         │ Archive clicked │
         └────────┬────────┘
                  │
                  ▼
          ┌───────────────┐
          │ Address check │
          └───────┬───────┘
                  │
                  ▼
            ┌───────────┐
            │ DNS check │
            └─────┬─────┘
                  │
                  ▼
         ┌─────────────────┐
         │ Anonymous fetch │
         └────────┬────────┘
                  │
                  ▼
           ┌─────────────┐
           │ Share link? │
           └──────┬──────┘
           ┌──────┴─────┐
           │ yes        │
           ▼            │
┌────────────────────┐  │
│ Extra confirmation │  │
└──────────┬─────────┘  │
           │            │
           ├────────────┘
           │ no
           ▼
┌────────────────────┐
│ Show exact address │
└──────────┬─────────┘
           │
           ▼
┌─────────────────────┐
│ Send to the archive │
└─────────────────────┘
── source ──
Archive clicked -> Address check -> DNS check -> Anonymous fetch -> Share link?
Share link? -> Extra confirmation: yes
Share link? -> Show exact address: no
Extra confirmation -> Show exact address -> Send to the archive
```

| Check | Blocks |
| --- | --- |
| Address | Non-web schemes; a username or password in the address; parameters such as `token`, `key`, `signature`, `sig`, `session`, `code` and AWS, Google Cloud and Azure signed-link parameters; `localhost`, single-word hosts, and `.local`, `.internal`, `.corp`, `.lan` and similar domains; private IP addresses |
| Workspace apps | Jira and Confluence (`atlassian.net`), Slack, Notion, Linear, Trello, Asana, monday.com, ClickUp, Airtable, Coda, Zendesk, ServiceNow, Salesforce, HubSpot, Teams, Outlook, Gmail, Google Calendar, the AWS, Azure and Google Cloud consoles, Datadog, Sentry, Grafana Cloud |
| DNS | A host that doesn't resolve, or resolves to any private address: 10/8, 172.16/12, 192.168/16, 100.64/10 (carrier-grade NAT and Tailscale), loopback, link-local, IPv6 unique-local and link-local |
| Anonymous fetch | Runs without cookies and follows up to five redirects, re-checking each. Blocks on a 401, 403 or 407 response, any other error status, a redirect to a sign-in page (Okta, Microsoft, Google, Atlassian, Auth0, OneLogin, Duo, Ping, JumpCloud, or paths such as `/login` and `/sso`), or a `noarchive`, `noindex` or `none` robots instruction |

Two results are not blocked but need an extra confirmation: a page containing a password field, and a share link (Google Docs and Drive, Dropbox, OneDrive, SharePoint, Box, published Notion pages, GitHub gists, HackMD, Loom, WeTransfer, Pastebin, Figma, Miro). Every link that passes shows its exact address before it is sent.

The check can't be certain. A page that is public only on your office or VPN network passes the anonymous fetch. The archive then can't reach the page, but it does receive the address.
## 13. Page layout

The layout button in the top bar sets the document's layout. The file stores it as `<!-- simplesaurus:layout NAME -->` at the end. A document that stores no layout has your default layout, which is Page unless you change it in **Settings → Editor → Pages → Default page layout**. Choosing your default layout for a document stores nothing, so it follows the default. The page shown while a document loads has the default layout's shape.

| Layout | `NAME` | Display |
| --- | --- | --- |
| Page | `page` | One continuous sheet |
| Full width | `full` | No sheet; text fills the window |
| A4 portrait | `a4` | 210 × 297 mm pages, 25 mm margins, page numbers |
| A4 landscape | `a4-landscape` | 297 × 210 mm pages |
| A4 book | `a4-book` | A4 portrait pages in side-by-side pairs, scrolling down. Needs a wide window. |

**Page breaks** are calculated from the rendered height of each block. A heading stays on the same page as the block after it. A table breaks between rows (its header row stays with the row after it), a list between items, and a code block or diagram between lines; other blocks move to the next page whole. Text size (**Settings → Editor → Text**: Small, Default, Large, Larger) applies to every document and changes where pages break.

- If the window is narrower than the page, or than two pages in book layout, the pages are scaled down to fit. Page breaks stay where they are at full size.
- **Wide diagrams** shrink to the text width in every layout. On pages, wide code shrinks too, because it can't be split sideways. Elsewhere, code scrolls sideways.
- **Exports** are never wider than the text: in PDF and HTML, a wide diagram shrinks to fit, wide code shrinks a little and then wraps, and a long link or word breaks onto the next line.

## 14. Exporting

**Export** in the top bar, **⋮ → Export…** or **Ctrl+Shift+E** opens the Export window; **Ctrl+P** opens it on PDF. It has three panels: **Format** on the left, **Settings** for that format in the middle, and a **Preview** on the right. The format's own settings come first in Settings, above Citations, Suggestions and Page breaks. The preview shows the file's text for Markdown, with long lines wrapped, or the page for HTML, PDF and Word (Word lays out its own pages). Your last choices are remembered. Images from this computer are in HTML and PDF exports, and linked or embedded in Markdown (section 4.6).

| Format | What you get |
| --- | --- |
| Markdown | Clean Markdown for other tools (below). **Copy**, or **Save as…** a `.md` file. |
| Simplesaurus Markdown | The file as Simplesaurus saves it, with notes, suggestions and diagram sources. |
| HTML | A standalone web page in one file, with styles, made from the clean Markdown. It keeps the style's opening: a title block or coloured banner, with the details line under it. |
| PDF | The pages as previewed. On Linux, **Download PDF** saves them to a file you choose, at the document's paper size. On other systems it opens the print dialog. **Print…** opens the print dialog, for a printer or its Save as PDF. |
| Word | A `.docx` to edit in Word, Google Docs or Pages: headings, lists, tables, images, citations as footnotes, diagrams in Courier New, and maths as Word equations you can edit (a formula with something Word's equations can't be made from here, such as a matrix, is shown as its TeX). **Paper** sets the page size; **Style** and **Text** set its font, size, line spacing and margins. Maths goes in as its TeX. `simplesaurus export <doc> --format docx --out <file>` makes the same file. |
| Other formats | Where [Pandoc](https://pandoc.org/installing.html) is installed: EPUB, OpenDocument, rich text, LaTeX, Typst, reStructuredText, Org, AsciiDoc or MediaWiki, chosen under **File type**. Citations are in your citation style. EPUB, OpenDocument and rich text files hold the images from this computer; the others link to them. Front matter is left out. |

Markdown settings (at the top of Settings when Markdown is chosen). **For** says where the Markdown is going and sets the tick boxes it needs; you can change any of them after, and **For** then says *Your own settings*. Only the tick boxes that would change this document are shown.

| For | Sets |
| --- | --- |
| Standard Markdown | Nothing: GitHub, GitLab, VS Code and most Markdown tools read it all. |
| Obsidian | Nothing: Obsidian reads footnotes, maths, tables, front matter, wikilinks and callouts. |
| Confluence | Diagrams in plain characters, References as a list, Maths as code, Images as links, Leave out the properties. For `sj page-create`, or pasting. |
| Slack | References as a list, Tick boxes as ☐ and ☑, Maths as code, Images as links, Leave out the properties. For pasting into a message: Slack formats pasted Markdown, and a table becomes a real table. Typing it doesn't; paste it. |
| Discord | Those, and Tables as lists, Headings to level 3 and Tick boxes as ☐ and ☑: a Discord message shows none of those. The size above the preview says when it's more than one message (2,000 characters). |
| Pandoc or Quarto | Citations as [@key], and Pandoc or Quarto figures. |

- **Tables as lists:** each row is a list item: with two columns, `**first**: second`; with more, each cell after the first is named by its column.
- **References as a list:** the footnotes become a **References** list at the end. With numbered footnotes, a citation is `[1]` and the list is numbered in order of first citing; in an author-date style the in-text citation stays, the marker goes, and the list is alphabetical.
- **Maths as code:** `$…$` becomes inline code, TeX and all, and a `$$` block a `latex` code block.
- **Images as links:** an image on the Internet becomes a link to it; one from this computer becomes `[Image: its description]`.
- **Headings to level 3:** level 4 to 6 headings become bold lines, and horizontal lines are left out.
- **Headings underlined:** level 1 and 2 headings are written as a line of text with a row of `=` or `-` under it, the older way of writing a heading, in place of `#` and `##`. Deeper headings have no such form and stay as they are.
- **Tick boxes as ☐ and ☑:** a task list's `[ ]` and `[x]`.
- **Leave out the properties:** the front matter at the top.
- **Citations as [@key]** (when the document cites sources): each citation is written `[@key]`, or `@key` where the author is part of the sentence, in place of a footnote, so Pandoc, Quarto or LaTeX writes the citations and the reference list in any style. **Sources** says where the sources go: in a `.bib` file (BibTeX) saved beside the Markdown and named in its front matter, or in the file itself. Copy always puts them in the text. A `.bib` file of your own is never replaced. Your own notes stay footnotes. A source found by its address or DOI has its full names, volume, issue and pages; what you change in its entry is used in their place.
- **Pandoc or Quarto figures** (when the document has figures): figures in Quarto's cross-reference form: each image figure is `![caption](image){#fig-id}`, a diagram figure is a `::: {#fig-id}` block holding the drawing with its caption last, and a reference to a figure is `@fig-id`. Quarto numbers them and writes "Figure N" for each reference. Pandoc on its own makes the figures and captions but reads `@fig-id` as a citation. Citations are the same footnotes either way.
- **Diagrams in plain characters** (when the document has a diagram): draws diagrams and trees with `. ' - | >` instead of lines and arrows. Turn it on for Confluence, and other sites whose code font lacks the line characters: there they come from another font of a different width, so a line with many of them ends short and the columns after it don't line up. Each character is swapped for one, so the layout stays the same.
- **Embed images in the text** (when the document has images from this computer): section 4.6.

Other settings (not for Simplesaurus Markdown, which has none):

- **Citations:** the in-text citation style, written before each footnote marker. Changing it updates the preview and the style for all documents.
- **Suggestions:** *as before the suggestions* keeps deletions and drops insertions; *with all suggestions applied* applies them. The document is not changed.
- **Style** (HTML, PDF and Word): the look, chosen when you export, so every document exported in a style looks the same. A Word file takes the style's font (the nearest one Word has: Georgia for Book, Times New Roman for Like LaTeX, Aptos for Like Word, Arial for the others), size, line spacing and margins; its covers, colours and running heads are for HTML and PDF.
  - *Simplesaurus*: a modern technical document, like AWS whitepapers. Sans-serif type, tinted table heads, the title at the top of each page, and the section and page number at the foot.
  - *School*: a school assignment. Arial 12 pt, 1.5 line spacing, 1 inch margins, the title at the top of each page after the first, and the page number at the foot.
  - *Report*: a consulting report, like McKinsey Global Institute. A full-bleed cover, coloured section heads, tinted tables, and the title and page number in the footer.
  - *Book*: a novel. A title page (the title, with a subtitle or author under it) and a blank back, so the text starts on a right-hand page. Each level 2 heading is a chapter: it starts a new page, a little way down, and its first letter is a drop cap with the rest of the line in small caps. Text is justified and hyphenated, with indented paragraphs and no space between them; a horizontal line is a scene break (`* * *`). The title runs across the top of left-hand pages and the chapter across right-hand ones, with the page number at the foot. The HTML export reads the same way on one long page.
  - *Compact*: a dense technical reference. Small type, a header with the title and date, and a footer with the section and "page N of M" on every page.
  - *Like Word*: a new Microsoft Word document. Aptos 12 pt (Carlito where Aptos isn't installed), blue headings, 1 inch margins.
  - *Like Google Docs*: a new Google Doc. Arial 11 pt, light headings, 1 inch margins.
  - *Like LaTeX*: a LaTeX article, for a paper. Computer Modern 10 pt, justified and hyphenated, the title, author and date centred, an abstract set in, tables ruled above and below, and the page number at the foot. For "12 pt Times New Roman, double-spaced", choose School and set **Text** below.
- **Text** (HTML, PDF and Word): for a teacher's or publisher's requirements, such as "12 pt Times New Roman, double-spaced, 1 inch margins". **Font** (Times New Roman, Arial, Calibri, Cambria or Georgia), **Size** (8 to 18 pt, including 10.5 and 11.5), **Line spacing** (single, 1.15, 1.5 or double, as Word counts them) and **Margins** (1 cm to 4 cm, and ½, ¾, 1, 1¼ or 2 inches, on every side; not for HTML) each replace the style's; *Style's* keeps it. Headings grow or shrink with the text. The line under them says what the export will have, in those words. A PDF is set on this computer: if it hasn't got the font, the PDF uses a font with the same letter widths (Liberation Serif for Times New Roman, Liberation Sans for Arial, Carlito for Calibri, Caladea for Cambria, Gelasio for Georgia), and the line says so; a Word file names the font, and the reader's computer supplies it.
- **Diagrams** (HTML and PDF): a diagram is drawn as shapes in the style's look (its colours, its font, filled or plain boxes), not as the characters the document holds. A Word file has it as characters.
- **Pages** (PDF): the preview shows the pages as they print. A heading never ends a page. Tables break between rows and repeat their header row. Lists break between items. Paragraphs break between lines and never leave a single line behind. A figure stays with its caption; one that doesn't fit moves to the top of the next page and the text continues. In author-date citation styles the reference list is alphabetical, without footnote numbers. Scripts, frames and event attributes in a document's own HTML are left out.
- **Paper** (PDF): follows the document's page layout. *A4 portrait* and *A4 landscape* print at that size, and *US Letter* is also offered. Each style has its own margins, and the PDF lays out its own pages; with **Page breaks** on, the editor's page breaks are kept as forced breaks. *A4 book* prints facing pages with mirrored margins, wider on the inside. *Book page, 6 × 9 in* and *A5* are book sizes with facing pages; the Book style uses 6 × 9 in unless you choose another paper. On paper without facing pages, a Book export leaves out the blank page after the title. *Page* and *Full width* have no pages and use the style's own A4 settings. You can choose another paper for one export; the editor's page breaks are then left out. The preview shows the text at the paper's width.
- **Page breaks** (A4 layouts only): Markdown gets an empty line (`&nbsp;`) at each page break. HTML and PDF get a real page break.

Maths (section 4.7) is drawn in HTML and PDF, with the fonts it needs written into the file, so the page shows it anywhere, offline too. Markdown exports keep it as `$…$` and `$$` blocks, which Pandoc and Quarto read.

The clean formats leave out notes, figure and diagram metadata and layout tags; archived links stay, going to their copies. Front matter (section 20.1) stays at the top of Markdown and is left out of HTML and PDF. Figures keep their image, caption and credit line. References to figures read "Figure N". Highlights (`<mark>`) and footnotes are kept.

**⋮ → Copy as Markdown** copies clean Markdown with the current settings, without opening the window.

## 15. Sharing on your network

**Share** in a document's top bar lets people on your network open the document in their browser while you have it open. They don't need Simplesaurus.

- **Start sharing** gives three links:
  - **Can edit**: changes go in directly.
  - **Can suggest**: their edits become suggestions for you to accept or reject. They can't switch to editing.
  - **Can view**: read and follow along. The server refuses changes from view links.
- Each link has a **Code** switch, on by default for edit and suggest links. With it on, someone who opens the link gets a two-digit code and waits. You aren't notified. They tell you the code, and you type it under **Let someone in**. With it off, anyone with the link gets in, including anyone already waiting.
- **Working together.** Everyone's changes appear as they type, with each person's cursor and name. Their initials show in the top bar. Simplesaurus saves the file on your computer as usual, including other people's edits. A guest's undo undoes only their own changes.
- **People** in the Share dialog lists who is in. **Remove** sends someone out.
- **Stopping.** **Stop sharing**, closing the document or quitting Simplesaurus ends the session. If anyone is in, Simplesaurus asks first (“Sam is still in this document”), with **Keep sharing** as the default. Guests are told, and their copy stops changing.
- **After stopping**, the links stop working. For 30 minutes after the last share stops, opening one on this network shows a page saying the document isn't shared any more. Simplesaurus then stops its sharing server. Sharing again gives new links, on the same port if it's free.
- **Changes from outside** while sharing, from the `simplesaurus` command or another editor, reach everyone as one change.
- Guests can use editing, notes, suggestions, citations (looked up through your computer), diagrams, spelling and Export. Spelling uses their own dictionary, kept in their browser. They can't use the library, settings, archiving or saving files.
- **Across networks**, use your organisation's shared folder on a Simplesaurus Server (section 17). Its documents are in everyone's Simplesaurus and are edited together live, so they have no **Share** button. To share one with someone outside the organisation, make a copy outside the shared folder.
- **On a phone**, the link works in the browser. On a screen under 760 px wide, the text fits the screen width; the document's page layout is kept. The top bar and the formatting bar each fit on one row that scrolls sideways. The source panel fills the screen. Tap a citation or an underlined word to open its card; tap elsewhere to close it.
- **Security.**
  - Links are long random addresses that work only while you share. Codes keep out people who have only seen a link. The sharing server enforces view-only links.
  - Guests can't read your files or use Simplesaurus's functions. They can ask your computer for citation details and images from a web page. Only people you let in can do this, and only for public web addresses. Requests to your computer, your network or any private address are refused, including through redirects. At most 50 people can be in a document.
  - **The connection isn't encrypted** (plain HTTP). Anyone on the same network can read and alter what passes. Share on networks you trust. On a café or conference network, use your organisation's server over HTTPS (section 17).

## 16. Version history and syncing

### 16.1 Version history

Simplesaurus keeps a history of the library. It saves a version a minute after you stop typing, at least every ten minutes while you type, when you close a document, and before Simplesaurus quits.

- **Version history…** in a document's ⋮ menu lists its versions, newest first. Each shows when it was saved, what changed ("Edited Caching notes", "Moved January report to 2026") and who. The name is the one from the Share dialog, with "with an agent" when the `simplesaurus` command made the change. Renames and moves keep a document's history.
- **Choosing a version** shows the changes since it: added text in green, removed text in red. Long unchanged stretches are collapsed.
- **Restore this version** puts it back. The text it replaces is saved as a version first, even with version history turned off. Stop sharing first if the document is shared.
- The history is a git repository in the library's hidden `.simplesaurus/history.git` folder, with the library as its working folder. It is not named `.git`, so it doesn't clash with a library inside your own git repository. The trash and hidden files aren't included, except attachments (`.attachments/`), which are kept and synced like documents. Git doesn't need to be installed.
- **Settings → History & sync → Keep version history** turns it off.

### 16.2 Syncing with a remote

**Settings → History & sync → Sync with** takes the address of a git remote: a private GitHub or GitLab repository, your own git server, or a folder on a USB drive or network share. With a remote set, Simplesaurus syncs a minute after changes and every five minutes. **Sync now** syncs immediately.

- **Several computers.** Give each the same remote. A computer with no history yet takes the library from the remote. Documents already in its folder are kept beside it; where one has the same path as a document on the remote, the one already there is kept.
- **Working offline.** You can edit on any computer without a connection. The next sync merges the changes, document by document.
  - Changes to different parts of a document combine.
  - If the same lines changed on two computers, this computer's text stays. The other computer's change appears as a suggested edit, in red and green. A bar above the document says so. **Resolve…** opens the conflict editor (section 17, **Clashes**).
  - A document deleted on one computer but edited on the other is kept.
- **Safe while you type.** If a document changes during a sync, the sync stops before changing anything and retries a little later.
- **A Simplesaurus Server as the remote.** When you are connected to one (section 17), **Use the server** makes it the remote. Your library's history is kept on it privately. Syncing signs in with your access key, which is sent with each sync and never stored in the address.
- **Sign-in.** Syncing runs this computer's `git` program, which must be installed. It uses the sign-in git already has for the remote: an SSH key, or `gh auth login` for GitHub. Simplesaurus never asks for or stores a password.
- Simplesaurus tells you when documents arrive from another computer and when overlapping edits become suggestions. If a sync fails, it says so once.

### 16.3 Disabling cloud sync for a document or folder

A document or a folder can be left out of sync, so it is never sent to the remote.

- **Disable Cloud Sync**, in a document's ⋮ menu on the home page or in a folder tab's ⋯ menu, leaves it out: it stays on this computer. **Enable Cloud Sync** puts it back.
- **What shows it.** A kept folder's tab has a cloud with a line through it, and so have the tabs of folders inside it. A kept document's card says **Not synced**, and so does the bar above the document while it is open (the cloud alone in a narrow window).
- **A kept folder** keeps everything in it, its folders too. A document in one can't be synced by itself.
- **A kept document's images and attachments** are kept with it, even when a synced document shows them too.
- **Versions.** Kept documents still have version history. It is in `.simplesaurus/kept.git`, which has no remote.
- **It travels with the file.** A kept document holds the hidden line `<!-- simplesaurus:sync off -->`, and a kept folder holds an empty file named `.keep-here`. A new title, a move or a rename, in Simplesaurus or in a file manager, doesn't put either back into sync. Deleting that line or file does.
- **Already synced?** Keeping something takes it out of the remote's newest version at the next sync. Earlier versions on the remote still hold it, and other computers that sync with the remote remove their copy. To remove it from the remote's history, rewrite that history with git.
- **A sync never changes a kept file.** If another computer sends a file with the same path, this computer's file stays as it is.
- **What it doesn't cover.** Claude reads a document you ask it to work on, and a document you share is sent to the people you share it with. The organisation's shared folder can't be kept: it exists to be shared.

### 16.4 Syncing a folder with a different location

A folder can sync with a git location of its own: a work folder with the company's repository, the rest of the library with your own.

- **+ Cloud**, at the end of the first row of folder tabs whichever folder is open, opens organisation settings or lets you name a folder and enter a Git repository address (GitHub, GitLab, Codeberg or your own Git server). Nothing syncs until you confirm the connection.
- **Obsidian vaults.** Under **+ Cloud**, choose a detected local vault, or use **+ → Add local folder…** to choose its folder (identified by `.obsidian`). Edit the note as Markdown source. **Save** (Ctrl+S or Cmd+S) writes to the same file, without interpreting its HTML, links, embeds or plugin blocks. If the note changed on disk or the folder disconnected, Save stops and your draft stays open for copying. Files with mixed line endings or NUL characters are read-only. It does not run Obsidian plugins or connect to Obsidian Sync.
- **Sync location…**, in a folder tab's ⋯ menu, gives the folder an address. **Settings → History & sync** lists every location, with **Sync now** and how its last sync went, and **Add a folder…**.
- **It syncs there and nowhere else.** The folder and everything in it leave the library's own location at the next sync, and go to the folder's. Earlier versions on the library's location still hold them.
- **What shows it.** The folder's tab has a cloud, and so have the tabs of folders inside it. Its tooltip gives the address.
- **On another computer**, use **Add a folder…** with the same address and a folder name that isn't in the library yet: the folder is brought in from its location. The name can differ between computers.
- **One folder, one location.** A folder inside one that has a location syncs with that one. The organisation's folder syncs with its server.
- **Versions.** The folder has a history of its own from then on (in `.simplesaurus/places`). Versions from before no longer show in the version list.
- **It travels with the folder.** The folder holds a hidden file named `.sync-here`. A rename or a move, in Simplesaurus or the file manager, keeps the location.
- **Disable Cloud Sync** works inside it as anywhere else: what it covers stays on this computer.
- **Remove location** makes the folder sync with the rest of the library again.
- **A computer that hasn't been told** still sends the folder to the library's location. Give the folder its location on every computer that has it.

## 17. Working with your organisation

A **Simplesaurus Server** holds organisations. Each organisation has one **shared folder**. Every member has it in their library, and Simplesaurus keeps it in sync. Documents outside it stay yours.

- **Connecting.** Your organisation's admin sends you an invitation link. Press it and choose **Open in Simplesaurus** on the page it shows, or paste it in **Settings → Organisation**; then give this computer a name, and press **Join**: this computer gets an access key of its own. A link works once, for 7 days; for another computer, ask your admin for another link. If you were given an address and an access key instead, enter both under **I have an address and an access key** and press **Connect**. The shared folder appears on the home page as a tab with the organisation's name and a people icon. **Disconnect** stops syncing. You keep the documents as your own. The address should start `https://`: over `http://` your access key and your documents cross the network unencrypted, and Settings says so under the address.
- **Roles.** The admin sets whether each member **can edit**, **can suggest** or **can view**. A suggester can't switch to editing. Settings shows your role. A badge beside a document's name shows when you suggest or view. If you can view, Simplesaurus never saves or sends changes to the shared folder's documents: you see everyone's changes as they type, or your synced copy when nobody who can edit has the document open.
- **Syncing.** The folder syncs through the server every minute and after each change. **Settings → Organisation** shows the last sync. **Sync now** syncs immediately.
- **Editing together.** Several people can edit a shared-folder document at once. Everyone's changes appear as they type, with names beside cursors and initials in the top bar. Each person's Simplesaurus saves its own copy, and those copies sync without being shown as clashes with each other. The first person to open it syncs the folder first, so everyone starts from the latest synced version. Changes that sync in while it is open live are merged into it. Changing its title while others have it open keeps everyone in the same document.
- **Offline.** Everything works without the server. You edit your copy, and it syncs when the server is back. Meanwhile **Settings → Organisation** shows "Offline". If you edited a document offline and then open it while others edit it live, your changes are merged in. If the connection drops while you have a document open live, you keep editing your copy, Simplesaurus reconnects by itself (after a few seconds, then less often), and what you typed meanwhile is merged in.
- **Moving documents in and out.** Dragging a document onto the shared folder's tab shares it with everyone. Moving one out, or to the trash, removes it from everyone's folder, and so does deleting a folder inside it. Simplesaurus asks first. A removed document stays in the folder's history. The shared folder itself can't be renamed or deleted. If it goes missing from your library (moved or renamed outside Simplesaurus), it stops syncing until it is back: it is never removed for everyone.
- **Clashes.** When two people change the same lines apart (offline, or between syncs), your text stays and the other person's shows as suggestions. A bar above the document says “Sam's changes overlap yours in 2 places”. **Resolve…** opens the conflict editor. For each place it shows the text before either change, and yours and theirs side by side. Choose **Keep mine**, **Keep Sam's**, **Keep both**, or **Edit…** to write the text yourself. Each choice goes into the document at once. A place already fixed by hand is left as it is.
- **Citing a shared document.** A document in the shared folder can be cited from any document, like any other source: **Organisation** in the citation window (section 7), or `simplesaurus source add <doc>` for agents. The citation is pinned to one version of it in the folder's history. Documents that are only yours can't be cited, since nobody else could open them.
- **History.** The shared folder has its own version history in `.simplesaurus/org.git`, separate from your library's. **Version history…** works the same way, for members who can edit.
- **Administering.** Admins see **Administer…** in **Settings → Organisation**, and **⋯** on the organisation's folder tab. It is a window of its own. Its overview says in one line whether everything is working, when the server has an update to install, and when the server's data was last backed up (a server admin can **Back up now**). It shows the server's health and storage, and the documents open live, which admins can close. Server admins also see the organisations and can add them. Admins manage members: **Invite** makes a link to send them, which is shown once and gives their computer its key (waiting invitations are listed and can be cancelled; **⋯ → Link for another computer** is for a member's second computer); **Activity** lists who invited, joined, changed a role or a key, and when; members who have never connected or haven't for 90 days are shown fainter; a server admin can move a member to another organisation; change roles and admins; remove a member. Each member can have several keys, each with a label saying whose it is or where it's used ("Laptop", "Sam's phone"); the server's first key is labelled **Admin key**. Press a member's keys to see them: switch one off (it stops working until it's switched on again), rename it, remove it, or add another. You can't switch off or remove the key you're connected with. **Settings → Organisation** says which key this computer uses. Admins see names, sizes and dates, never document titles or contents.
- **Running a server.** One small program serves any number of organisations. See `server/README.md` in Simplesaurus's source.

## 18. Settings

Settings are saved in `~/.config/simplesaurus/config.json` on Linux, and in the platform's configuration folder elsewhere.

The sections are listed at the left of the Settings window. A section with several groups of settings (Appearance, Editor, Writing, Agents) lists them under its name when it is open: press one to go to it. **Search settings**, at the top, finds a setting by any words of its name or description, whichever section it is in, and says where each one found is.

**Zen mode** (a document's ⋮ menu, Ctrl+Alt+Z, or **Settings → Zen mode**) shows a document with almost nothing around it: only the text. The bar at the top (the way back to your documents, the title and the ⋮ menu) is out of sight until the pointer is at the top of the window, or Tab reaches it. On a touchscreen it stays in sight, so you can leave Zen mode from the ⋮ menu. It turns off the tools in the bar, the formatting bar, the word count and saving line, spelling and grammar, word completion, pop-ups, the minimap, the corner buttons and the sea theme. **Settings → Zen mode → Kept in Zen mode** has a switch for each, to keep it. Nothing else changes: each comes back as you had it when you leave Zen mode, and a save that fails is still said.

| Section | Setting | Values |
| --- | --- | --- |
| General | Documents folder | Any folder |
| General | Home page | **All documents** (the default) or **Desk and columns**, for a large library (section 2.4) |
| Appearance → Colours | Theme | System, Light, Dark |
| Appearance → Colours | Colour scheme | Simplesaurus, one of the schemes that come with it (Solarized, Gruvbox, Nord, Dracula, Catppuccin, Tokyo Night, One Light and GitHub among them), or a scheme you add from a file with Add…. Simplesaurus reads [Base16](https://github.com/tinted-theming/schemes) scheme files (`.yaml`): sixteen colours, from which it takes the page, the words, the accent, the colours of code and the colours of suggestions and highlights. A scheme says itself whether it is light or dark, so it is used whatever Theme says. A colour too faint to read on the scheme's background is made stronger. Remove takes the chosen scheme off the list. |
| Appearance → Fonts | Interface font | The font of menus, buttons and panels: Inter (the default), Onest, Roboto, Figtree, IBM Plex Sans, Source Sans 3, Atkinson Hyperlegible Next (made to be easy to read with low vision) or Arimo. They all come with Simplesaurus. Letters a font doesn't have are drawn in Inter. Documents and exports have their own fonts |
| Appearance → Fonts | Document font | The font of every document while you write. Sans serif: Arimo (the default), Inter, Onest, Roboto, Figtree, IBM Plex Sans, Source Sans 3, Atkinson Hyperlegible Next, Carlito. Serif: Source Serif 4, Tinos, Latin Modern Roman (the font of LaTeX). They all come with Simplesaurus. Each is sized so a page holds about as much text in any of them, and Text size makes them all larger or smaller. Onest, IBM Plex Sans and Source Sans 3 have no italic letters of their own: their upright letters are slanted. Exports use their style's fonts (section 14) |
| Appearance → Window | Skin | How the window around your documents is drawn. Simplesaurus is the usual look. Workbench has square corners, edged buttons, grey title bars and a plain blue, like laboratory software. It works in light and dark, and a colour scheme's colours go over it. Nothing moves or changes size, and documents and exports stay as they are |
| Appearance → Window | Sea theme | A slider: Off, Shallows, Reef, Open sea, Deep sea, The abyss. Off is Simplesaurus as it is. Each step puts more of the plesiosaur's sea around your documents: the colour of water behind the pages, bubbles and seaweed, then fish, then plesiosaurs; the last step is too much. Pages, exports and printing don't change. The higher steps can make typing a little slower on a computer without a graphics card |
| Editor → Text | Text size | Small (0.875×), Default, Large (1.125×), Larger (1.25×) |
| Editor → Text | Line spacing | Compact, Default, Relaxed: the room between lines on screen. Exports have their own (section 14) |
| Editor → Text | Line width | Narrow, Default, Wide: how far a line runs in the full-width layout |
| Editor → Accessibility | Show top-bar labels | On by default. Labels appear beside the top-bar icons, including the suggestion icon, only when there is room. Turn it off to keep just the icons. |
| Editor → Minimap | Show a minimap | On, off: a small picture of the whole document beside it (section 4.8). Also **⋮ → Show minimap** |
| Editor → Minimap | Side | Left, Right |
| Editor → Minimap | Width | Narrow, Default, Wide |
| Editor → Minimap | Show section titles | On, off: the main headings' words in the picture |
| Editor → Minimap | Show marks | On, off: notes, suggestions, find results and flagged sentences along its edge |
| Editor → Minimap | Fade when not in use | Off, on: out of sight until the pointer is over it or the document scrolls |
| Editor → Side panels | Files, Attachments, Citations sources and history | Left or Right, for each: the side of the document each panel opens on, with its corner button. Files and attachments start on the left, the rest on the right (section 2.5) |
| Editor → Code blocks | Number lines | Off, on. Diagrams have no numbers |
| Editor → Code blocks | Wrap long lines | Off, on: off, a long line scrolls sideways. Diagrams never wrap |
| Editor → Previews | Preview figures | On, off: resting the pointer on “Figure 2” shows the figure |
| Writing → Spelling and grammar | Check spelling and grammar | On, off |
| Writing → Spelling and grammar | English | British, American, Australian, Canadian |
| Writing → Spelling and grammar | Dictionary | Words never marked as misspelt |
| Writing → Completion | Complete words as you type | On, off (section 11) |
| Writing → Word count | Count in-text citations, Count the reference list | On, off. Also under the word count in a document's bar |
| Citations | Citation style | See section 7 |
| Citations | Look up URLs with Citoid | On, off |
| History & sync | Keep version history | On, off (section 16) |
| History & sync | Sync with | A git remote, or none (section 16.2) |
| Sharing | Your name | Shown to people you work with and on versions in the history |
| Organisation | Server, Your organisation | The server's address and your access key; your organisation, role and how the shared folder syncs (section 17) |
| Local AI | Text prediction, Citation prediction, Source evaluator | Download the model, then on or off (section 19) |
| Local AI | Source evaluator: use the larger model | On, off (needs the 4.7 GB model) |
| Updates | Check now | Looks for a newer version. If there is one, **Update** downloads and installs it, and **Restart** opens it. A copy built without an update address (a development build, or one built from source) doesn't update itself and says so here. |
| Updates | Check for updates by itself | On (once a day, after Simplesaurus opens; it asks before installing anything), off |
| What's new | | Each version's changes, newest first. |
| Help | Report a problem | Shows exactly what would be sent (the version, your system and recent errors, with folder names hidden), with a box for what you were doing, and opens your mail program with it. Nothing is sent unless you send that message. |
| Help | Open-source licences | The licences of everything Simplesaurus is built with. |
| Developers | Layout transitions | Off, on: beside each button, the layout event it sends and what that would change; in the corner, the layout before, the event that changed it and the layout now. For people working on Simplesaurus itself |
| Developers | Content scheduler | Off, on: what the layout needs loaded, and the scheduler at work: its loads, its tasks, its last slices as bars, and the tasks that ended last |
| Developers | Speed | Off, on: frames a second, the size of the page, memory, and the slowest commands |
| Agents | Connect (one for each agent), Connect all found | Looks for Claude Code, Kiro, Codex, Gemini CLI, GitHub Copilot, Cursor, Windsurf, Cline, OpenCode and Amp on this computer, and lists each as Found, Not found, Connected or Older skill. Connect does what **Connect to Claude** does (checks the `simplesaurus` command, installing it if missing) and puts the Simplesaurus skill in that agent's own skills folder (`~/.kiro/skills`, `~/.agents/skills` for Codex, `~/.gemini/skills`, `~/.copilot/skills`, `~/.cursor/skills`, `~/.codeium/windsurf/skills`, `~/.cline/skills`, `~/.config/opencode/skills`, `~/.config/agents/skills`). Start a new session in the agent, or reload its skills, to use it. The buttons in a document's bar are still Claude Code only. |
| Agents | Copy the skill | Copies the skill's text, for an agent not listed (a Claude project, or another agent's skills folder) |
| Agents | Agent button | On, off; with Claude Code and Kiro both connected, which one it starts. **Request review** and **Address suggestions** in a document's bar start that agent. Claude Code opens in a terminal window, where you can watch it work; closing the window leaves it working. It may only run the `simplesaurus` command and read files. Claude Code goes back to the session that wrote the document when there is one. If that session is busy, or open in a terminal, your request waits and goes to it when it is free; the agent button's menu can start a copy of the session at once instead, or cancel. Kiro starts a new session each time, with no window. |
| Agents | Decisions | On: an agent planning software puts each big choice to you as a box of options. Off: it chooses and lists its choices for you to check |
| Agents | AI use line, Ask for my AI statement | The line at the end of documents an agent writes or reviews (section 22.9). Only Claude Code sessions are recorded for now |
| Agents | Diagrams in chat | On unless turned off. A second skill, `simplesaurus-diagrams`, beside the Simplesaurus skill in each connected agent's skills folder: when a picture would help in a reply, the agent draws it with `simplesaurus diagram --art`, so its boxes and arrows line up. Off takes it out of every connected agent and keeps it out |

The same file also holds your dictionary, the home-page ordering and when each document was last opened.

## 19. Local AI tools

**Settings → General → Disable all AI** turns off everything in Simplesaurus that uses AI: the tools in this section, and the agent button, decisions and the AI use line (section 22). The Local AI and Agents sections leave Settings while it is off. **Enable AI** brings each back as you had it. Spelling, grammar and word completion don't use AI and aren't affected. Agents you have connected keep the Simplesaurus skill and can still use the `simplesaurus` command.

**Settings → Local AI** has writing tools that run small language models on this computer. They send nothing you write or read anywhere. Each tool needs its model downloaded once and can be turned on or off. Downloads can be paused and resumed. The tools need a processor with AVX2 (most from 2015 on); without one they stay off, and Settings says why. Models (Qwen2.5, Apache 2.0, from Hugging Face) are kept in Simplesaurus's data folder (`~/.local/share/simplesaurus/models` on Linux), outside your library, so they are not synced or put in version history. **Delete** removes a model.

| Tool | Model | What it does |
| --- | --- | --- |
| Text prediction | Qwen2.5 0.5B (491 MB) | When you pause, suggests the next few words in grey, from the text before the cursor. **Tab** takes them; typing carries on as normal. It shows only guesses it's fairly sure of, and none in headings, code or links. |
| Citation prediction | Qwen2.5 1.5B (1.1 GB) | Adds the model's judgement to **Check for uncited claims** (section 7.2). It also flags sentences that state a fact needing a source but don't match the rules ("Remote work increases productivity"). Sentences about your own work are still skipped. While it runs, the bottom bar shows a progress bar and "Checking 12 of 40 sentences", with the number found so far. "No claims without a source found" appears only when it has finished. |
| Source evaluator | Qwen2.5 1.5B (shared with citation prediction), or 7B (4.7 GB) for more accuracy | Shows how much of a source's text reads like AI-generated writing. Run it with **Check for AI writing** at the top of the source panel, or in the citation window when adding or editing. In the citation window it turns the tool on if the model is downloaded, or offers to download it. |

**The source evaluator** uses Fast-DetectGPT (Bao et al., 2024). It measures how much more predictable each word is than the model expects. AI-written text is unusually predictable. It reads up to about 1,500 words and needs at least 150. The result is one of:
- **Reads like typical human writing** (score below 0);
- **Some of this reads like AI-generated text** (0 to 1);
- **Much of this reads like AI-generated text** (1 or more).

It also shows the highest-scoring passages. The result is saved on this computer and shown with the source next time.

Treat the result as a reason to look closer, not as proof. Detectors misjudge some human writing, especially by non-native English writers and very formulaic text. Edited AI text can pass as human. Also consider who published the source and whether its claims check out.

Speed on a laptop without a graphics card: a phrase in a second or two at most, a sentence's citation check in about half a second, and a source in a few seconds with the 1.5B model, much longer with the 7B.

## 20. The file format

| In the file | Meaning | Where |
| --- | --- | --- |
| `[^key]` / `[^key]: …` | Citation and its reference | Inline / end of document |
| `<!--cite: narrative-->` | The preceding citation is narrative | Inline |
| `[Figure 2](#ID)` | A reference to a figure (older documents: `Figure 2<!--fig: ID-->`) | Inline |
| `<!-- simplesaurus:figure ID HASH source=KEY [adapted] original=URL -->` | A figure's details: its source's reference key and the image's original address. `HASH` is worked out from its caption's words and ties the two. A diagram figure's reads `ID HASH diagram`. Older files have it without `HASH`, on the line after the caption | End of document, in the figures' order |
| `<mark>…</mark>` | Highlight from other editors, kept unchanged | Inline |
| `> **Suggested edit:** …` / `> **Note on “…”:** …` | A suggestion or note on the paragraph above (section 10) | Own block, after its paragraph |
| `<!--note: …-->…<!--/note-->`, `<!--add: …-->`, `<!--del-->…<!--/del-->` | The same in older documents | Inline |
| `<!-- simplesaurus:diagram KIND HASH rN` … `-->` | A diagram's source, in files from before December 2026. Simplesaurus now keeps it under the drawing, after a `── source ──` line, and moves it there when it opens or saves the file. | Own line, end of file |
| `<!-- simplesaurus:archive` … `-->` | Older documents' archived copies, one `address archived-address` pair per line; put into the links on the next save | Own line, end of file |
| `<!-- simplesaurus:layout NAME -->` | Page layout | Own line, end of file |
| `<!-- simplesaurus:template name="…" category="…" -->` | A built-in template's name and group (section 2.3) | Own line, under the title |
| `<!-- simplesaurus:attachments` … `-->` | The document's attachments, one per line (section 6) | Own line, end of file |
| `<!-- simplesaurus:sources` … `-->` | What was found of each source beyond what its entry shows (full names, volume, pages), for exports with citations as [@key] | Own line, end of file |
| `<!-- simplesaurus:not-claims` … `-->` | Sentences marked **Not a claim** (section 7.2) | Own line, end of file |

A hidden block is recognised only when its comment starts a line. Examples in inline code, as in this table, are not.

### 20.1 Obsidian notes

A folder of Obsidian notes can be a Simplesaurus library, or be opened from one. What Obsidian writes comes back as it was when Simplesaurus saves the note:

- **Front matter** (Obsidian's Properties): a YAML block at the very top, between `---` lines. Simplesaurus keeps it byte for byte at the top of the file and doesn't show it in the editor; a small *Properties* line at the top of the page lists its keys. It isn't edited in Simplesaurus. It isn't part of the title (a `title:` property doesn't change the title), the word count, the home page's preview, pages, or HTML and PDF exports; Markdown export and the `simplesaurus` command keep it at the top. `simplesaurus write` keeps a document's front matter unless the new text starts with its own. A `---` line at the top followed by a blank line or a sentence is a horizontal rule, not front matter.
- **Wikilinks and embeds**: `[[Name]]`, `[[folder/Name|shown text]]`, `[[Name#Heading]]`, `[[Name#^block]]` and `![[image.png]]` stay as written. They show as plain text in the editor. In a table, the `|` before shown text is written `\|`, as Obsidian writes it.
- **Callouts**: `> [!note] Title`, with any type and a `+` or `-` fold marker, stay callouts. They show as quotes in the editor.
- **Maths**: `$…$` and `$$` blocks are drawn, and kept as written (section 4.7). A dollar sign written `\$` stays so.
- `==highlights==`, `#tags`, `%%comments%%`, `^block-ids`, Mermaid code blocks, footnotes and task lists (`- [ ]`) are kept as they are.

Text you type in Simplesaurus that looks like a wikilink (`[[…]]`) is saved as it is, so Obsidian reads it as a link.

## 21. Keyboard shortcuts

| Keys | Action |
| --- | --- |
| Ctrl+N | New document |
| Ctrl+Alt+Z | Zen mode, on or off |
| Ctrl+Alt+B | The files tree, open or closed (section 2.5) |
| Ctrl+S | Save now |
| Ctrl+W | Back to the home page |
| Ctrl+, | Settings |
| Ctrl+Shift+E | Export |
| Ctrl+P | Export, on PDF (to print or save one) |
| Ctrl+Shift+C | Word count |
| F1 | This documentation |
| Ctrl+F | Find (on the home page: search your documents) |
| Ctrl+H (or Ctrl+Alt+F) | Find and replace |
| Tab | Take the suggested end of a word |
| Ctrl+B / Ctrl+I | Bold / italic |
| Ctrl+Alt+M | Add a note |
| Ctrl+Z / Ctrl+Shift+Z | Undo / redo |
| Ctrl+A | A window to copy, select or delete everything; Ctrl+A again selects everything |
| / | Block menu |
| : | Emoji |
| [^ | Cite |
| → at the end of formatted text | Leave the formatting |
| F6 / Shift+F6 | Next or previous part of the window: the toolbar, the document, a panel beside it |
| Alt+PageDown / Alt+PageUp | Next or previous heading |
| Alt+Shift+PageDown / Alt+Shift+PageUp | Next or previous heading, list, table, picture, diagram, code, maths or quote |
| Alt+Enter | From a citation to its reference entry, and back |
| Ctrl+E | Show what is under the pointer enlarged (a paragraph, table, diagram, button or field), until the pointer leaves it |
| Ctrl+R | Read it aloud, enlarged, marking the word or sentence being spoken; again or Esc to stop |
| Enter, Tab, Shift+Tab, Ctrl+Enter | Table navigation (section 4.2) |
| `$$` then Enter | A block of maths; Esc or Ctrl+Enter leaves it (section 4.7) |
| Escape | Close a menu, card or dialog |

### 21.1 Screen readers and the keyboard

Simplesaurus is built to work the way a screen reader already works with a web page and a text editor:

- **A document is ordinary structure.** Headings are headings, lists are lists, tables are tables with header cells, quotes are quotes, and maths carries its TeX as its description. Your screen reader's own commands (its list of headings, its keys for the next heading, table or list) work on a document.
- **Turn on Settings → Editor → Accessibility → Keep the whole document in the page.** In a long document the parts far from the screen are normally left undrawn to keep typing quick, and a screen reader can't find what isn't drawn. With this on, the whole document is always there to read.
- **Every paragraph is a section with a name:** its heading, when it comes straight under one; otherwise "Paragraph starting" and its first words.
- **Diagrams and charts are described in plain English.** They are drawn with line characters, which read aloud as noise, so each carries a description made from what it shows: "Flowchart with 4 steps. Request goes to Cache hit? …", "Bar chart with 4 bars. The largest is SQL Server at 140 ms …". A drawing made by hand is described by the words in it.
- **Every button has a name**, including those that show only an icon; a screen reader says it, and so do the two keys below.
- **Ctrl+E enlarges** whatever is under the pointer, over where it is: a paragraph, list or table, a diagram (drawn as large as the window has room for, with its description under it), or a button, field or line of text anywhere in the app (its name, what it is, and its state: "Bold (Ctrl+B). Button, off."). It stays while the pointer is on it and goes when the pointer leaves; you don't hold the keys. **Ctrl+E** again, or **Esc**, also takes it away. Held down for more than a second, it is a look for as long as you hold: letting go takes it away.
- **The popups on buttons** (a button's name and keys, when the pointer rests on it) can be turned off in **Settings → Editor → Accessibility**. Every button keeps its name for a screen reader and for Ctrl+E.
- **Ctrl+R reads it aloud**, enlarged, marking the word or sentence being spoken. A table is read row by row with each cell's heading; a diagram by its description; a button by its name, what it is and its state. Both keys show and say exactly what a screen reader is given. **Ctrl+R** again or **Esc** stops. With no pointer over the document, both keys use the section the cursor is in. Reading uses the window's own voice where it has one (it then marks exactly the word being said), and otherwise your computer's speech program (on Linux: speech-dispatcher or espeak-ng), keeping the current sentence marked until the speech program finishes it. **Ctrl+E no longer makes inline code:** use a backtick either side.
- **What happens is said.** Messages that appear for a moment, a save or sync that failed, and where a jump landed are announced. What is only for the eye (the drawn selection, a suggested word ending, an agent's cursor) is hidden from a screen reader.
- **Windows** opened over the app are dialogs named by their heading. **Tab** stays inside one, **Esc** closes it, and the keyboard goes back to where it was.
- **F6** and **Shift+F6** move between the parts of the window: the toolbar, the document, and a panel beside it.
- **With the cursor in the text:** **Alt+PageDown** and **Alt+PageUp** go to the next and previous heading, and with **Shift** to the next heading, list, table, picture, diagram, code, maths or quote. What you land on is said. **Alt+Enter** on a citation goes to its reference entry, and from the entry back to where it is cited.
- **Reduced motion and high contrast** follow the system's settings.

## 22. The `simplesaurus` command

`simplesaurus` creates and edits library documents from a terminal, a script or an AI agent. It writes the same files as the app. The app shows changes as they happen. Run `simplesaurus help` for a summary.

### 22.1 Conventions

- **`<doc>`** is a document's id (`my-report.md`), its name without `.md`, its title, or a path to a file in the library.
- **Text input** comes from standard input, or from `--file F` where shown.
- **Output:** results go to standard output. Messages and previews go to standard error. Errors print `simplesaurus: …` and exit with status 1.
- **Library:** the app's library, read from `$XDG_CONFIG_HOME/simplesaurus/config.json` (default `~/.config`).
- **Installing:** `npm run install:cli` in the Simplesaurus project builds and installs the command as `~/.local/bin/simplesaurus`.

### 22.2 Documents

| Command | Does |
| --- | --- |
| `simplesaurus path` | Print the library folder. |
| `simplesaurus list [--folder F]… [--not-folder F]… [--sort modified\|title\|words] [--limit N] [--page N] [--templates] [--json]` | List documents, newest first, as tab-separated id, title, day last changed and length, or as JSON. |
| `simplesaurus folders [--depth N] [--json]` | List the library's folders, parents first. With `--depth`, only that many levels, and how many documents are in each. |
| `simplesaurus folder new <path>` | Make a folder, with its parents (`Clients/Acme`). Prints its path. Names follow the app's rules: not empty, not starting with `.`, not `Templates`. |
| `simplesaurus folder rename <path> <name>` | Rename a folder (its last part) and print its new path. The organisation's folder, or a folder holding it, can't be renamed. |
| `simplesaurus folder move <path> --to <folder>` | Move a folder into another (`""` for the library itself), with everything in it, and print its new path. Links to its documents follow. Never into itself or a folder inside it; the organisation's folder can't be moved. |
| `simplesaurus move <doc> --to <folder>` | Move a document into a folder. `""` is the top of the library. Prints the new id. |
| `simplesaurus templates` | List template names for `new --template`, each with its purpose. |
| `simplesaurus read <doc>` | Print the document's Markdown. |
| `simplesaurus search <words> [--folder F]… [--not-folder F]… [--whole-words] [--sort best\|modified\|title\|words] [--limit N] [--page N] [--json]` | The documents that have every word (any order, capitals ignored, a plural finds its singular; `'"in quotes"'` as a phrase), best first: a title that has them, then the most lines with them all, then those with the words in different lines. Each shows the day it last changed, its length and its first three lines found, with their numbers and the heading they are under. 20 to a page, with how many there are and in which folders. `--folder` looks only in a folder and those inside it, `--not-folder` leaves one out. When nothing has every word, it says how many documents have each. Hidden blocks and front matter aren't searched. |
| `simplesaurus new [--title T] [--template NAME] [--folder F] [--stdin]` | Create a document and print its id. `--folder` puts it in that folder, creating it if needed. `--stdin` reads the body from standard input. |
| `simplesaurus write <doc> [--file F]` | Replace the whole text and print the id. A new title changes the id. Front matter at the top is kept unless the new text has its own. |
| `simplesaurus append <doc> [--file F]` | Add Markdown at the end of the body, before the hidden blocks. |
| `simplesaurus open <doc>` | Show the document in the app by writing `.simplesaurus-open`. Says whether it is on screen. If the app isn't running, it says so with exit status 2. The document opens when the app next starts. |
| `simplesaurus delete <doc>` | Move the document to `.trash/`. |
| `simplesaurus export <doc> [--style S] [--for T] [--pandoc] [--bibliography F] [--ascii] [--underlined]` | Print clean Markdown, as in section 14. `S` is `apa`, `harvard`, `chicago`, `mla`, `ieee` or `numbers`. `--for` is the Export window's **For**: `standard`, `obsidian`, `confluence`, `discord` or `pandoc`. `--pandoc` adds citations as [@key] (the sources in the front matter) and Pandoc or Quarto figures; `--bibliography F` writes the sources to `F`, a `.bib` (BibTeX) or `.json` (CSL JSON) file, and names it in the front matter; `--ascii` draws diagrams in plain characters to any of them. |
| `simplesaurus layout <doc> [NAME]` | Print or set the layout: `page`, `full`, `a4`, `a4-landscape`, `a4-book`. |
| `simplesaurus sync <doc> [on\|off]` | Print or set whether the document syncs. `off` disables cloud sync for it, so it stays on this computer (section 16.3). New text from `write` never puts a kept document back into sync. |

Links between documents are kept working when a document's path changes: `move`, `folder rename`, and any command whose new title renames the file (section 4.3). The documents whose links changed are listed on standard error.

### 22.3 Long documents

| Command | Does |
| --- | --- |
| `simplesaurus outline <doc>` | Headings with word counts. |
| `simplesaurus section <doc> "Heading"` | Print one section: the heading and everything up to the next heading of the same or higher level. |
| `simplesaurus section <doc> "Heading" --delete` | Take out a section: its heading, its text and its subsections. |
| `simplesaurus section … --nth N` | With two or more headings the same (a result inserted twice), read, write or delete the Nth, counting from 1. Without it, the command lists them with their line numbers. |
| `simplesaurus section <doc> "Heading" --write [--file F]` | Replace a section's body, subsections included (a section runs to the next heading of its level or higher). If the text starts with the same heading, that line is dropped. |
| `simplesaurus section <doc> "Heading" --append [--file F]` | Add to the end of a section. |
| `simplesaurus section <doc> "New heading" --create [--after "Heading"] [--level N]` | Add a section, with its body from standard input. `--after` puts it after that section and its subsections, at the same level. Otherwise it goes at the end, at level 2. |
| `simplesaurus replace <doc> --old "text" --new "text" [--all]` | Change wording directly, without a suggestion. The old text must occur exactly once. Citations and hidden comments are kept. `--all` changes every occurrence, in diagrams' sources too, which are redrawn: the way to rename something. |
| `simplesaurus replace <doc> --from-file F` | Several changes at once. F is JSON: a list of `{"old": "…", "new": "…", "all": true}` (`all` optional), applied in order. If any old text isn't found, nothing changes and the error says which. |
| `simplesaurus pages <doc> [--json]` | Where each page starts in the app's on-screen layout: the line in the file, what is there (a heading, a paragraph, row N of a table, item N of a list, line N of a diagram), the section, and pages that end early. The app saves the layout in the library's hidden `.simplesaurus-pages` folder each time it lays the document out. If the document changed since, the command waits briefly for the app. Failing that, it asks for `simplesaurus open <doc>` first. Change the layout with `simplesaurus layout`. |
| `simplesaurus check <doc>` | List what keeps the document from being finished. Exit status 1 if anything is found. |
| `simplesaurus check --file F` | The same checks for a Markdown file anywhere, or standard input with `-`, as it would be saved. For testing what a program or add-on writes. |
| `simplesaurus claims <doc>` | A second opinion after `check`: the Citation prediction model (section 19) reads each uncited sentence the rules didn't flag and lists those it thinks need a source. Exit status 1 if any, 2 if the model isn't downloaded. |
| `simplesaurus not-claim <doc> "text"` | The flagged sentence containing the text isn't a claim: `check` and `claims` stop listing it. |
| `simplesaurus attachments <doc> [--read]` | The document's attachments (section 6), and with `--read` their text, the brief first. |

`check` reports:

- a missing title
- `[NEEDS INPUT: …]` markers
- placeholders (`<topic>`, `<title>`, `{{date}}`, `DM-NNNN`, `TODO`, `TBD`, lorem ipsum)
- lines unchanged from the template
- empty sections and empty list items. A section with only writing guidance counts as empty.
- citations without references, references never cited, and empty references
- diagrams whose source no longer draws completely, drawings edited by hand, and drawings that are missing
- figure problems, and the same source cited under two keys
- sentences that look like claims with no citation (section 7.2)
- an AI use line (section 22.9) still waiting for the author's own statement, when **Settings → Agents → Ask for my AI statement** is on

Numbered things: `simplesaurus refs <doc>` lists everything the text can refer to (figures, captioned tables, numbered equations, theorems, sections) with what to write for each (`[[tbl:id]]`, `[[eq:id]]`, `[[thm:id]]`, `[[sec:Heading words]]`), which the save turns into a link that stays numbered. `simplesaurus headings <doc> [number|plain]` shows or sets whether headings are numbered, and `simplesaurus contents <doc> [--depth N] [--remove]` adds or removes a contents list.

### 22.4 Diagrams

| Command | Does |
| --- | --- |
| `simplesaurus diagram KIND [--file F] [--caption "…"] [--into <doc> [--section "Heading" \| --after "text"]]` | Draw a diagram from source (section 9). Prints the diagram's block as Markdown: its drawing, and its source under it. `--caption` makes it a numbered figure. `--into` appends it to the document. `--section` appends it to the end of that section; `--after` puts it just after the paragraph holding that text. |
| `simplesaurus diagram KIND --art [--ascii]` | Print the drawing alone, with no code fence and no source, to show in a chat or a terminal. `--ascii` draws it with `. ' - \| >`. |
| `simplesaurus diagram tree --from-folder DIR [--depth N] [--hidden] [--into <doc>]` | Draw a folder as a tree, folders first. Skips files in `.gitignore`. `--hidden` includes hidden files and ignored ones. |
| `simplesaurus diagram --redraw <doc> [--force]` | Redraw a document's diagrams from their sources. Drawings from older Simplesaurus versions are redrawn, and so is a drawing changed outside Simplesaurus that lost its tie to its source (found by its likeness to what the source draws). Hand-edited drawings are redrawn only with `--force`. |
| `simplesaurus diagram --help` | Source syntax and an example for every kind. |
| `simplesaurus skill diagrams [on\|off]` | Turn Claude Code's skill for diagrams in chat on or off, as **Settings → Agents → Diagrams in chat** does; bare, say which. |

The drawing matches the app's. You can edit it in the app afterwards.

### 22.5 Sources and citations

Agents can cite sources with the command. A source can be cited only after **all** of it has been read. Every citation needs a supporting **quote** from the source.

| Command | Does |
| --- | --- |
| `simplesaurus source add <url\|doi> [--no-citoid] [--for <doc>]` | Fetch a web page or DOI and print a source id. Stores its text and reference details. `--no-citoid` skips Citoid. `--for` lists the source under a document. |
| `simplesaurus source add <file> [--lines A-B[,C-D…]] [--author NAME]` | A local file, or lines of it. Ranges can also be written `file:A-B` or `file#LA-LB`. Each comma-separated range makes one source. A range past the end of the file is shortened, with a notice. |
| `simplesaurus source add <file.pdf> [--title T] [--author A] [--date YYYY]` | A PDF, on this computer or at a web address. Its text is kept page by page, under a `[Page N]` line for each. It is cited by the title, author and date the file gives unless you give them. A PDF of scanned pages has no text to read. |
| `simplesaurus source add <url> --private (--stdin \| --file F) [--title T] [--author A] [--date YYYY]` | An internal record, such as a Jira issue, Confluence page or private page. You supply its text. Its address is never sent to any service. The entry reads `Owner (Year). *DM-5068: title* [Jira issue]. <link>`. A Jira issue's JSON from its REST API is read as is: summary, status, description and comments, word for word. Adding an internal address without `--private` is refused with this suggestion. |
| `simplesaurus source add <doc>` | A document in the organisation's shared folder (its path, id or title), as its version in the folder's history. Changes not yet in the history are committed first, in your name. Its text leaves out the hidden blocks and front matter. The entry reads `Lovelace, A. (2025). *Launch plan* [Organisation document]. [Acme/plan.md](../Acme/plan.md) (version 3f2a1c9)`, linked relative to the citing document. Nothing is sent anywhere, and `archive` refuses it. A document elsewhere in the library is refused, since others couldn't open it. |
| `simplesaurus source add <repo> --commit <sha>` | A commit: its message and changed files, with a link to the commit on the repository's host. A merge is compared against its first parent. |
| `simplesaurus source read <id> [<id> …] [--page N]` | Print a source's text one page at a time. With several ids, prints page 1 of each. |
| `simplesaurus source read <id> --find "text"` | Print the page that contains the text, ignoring case and spacing. Citing still needs the full receipt. |
| `simplesaurus source check-ai <id> [--accurate] [--json]` | How much of a source's text reads like AI-generated writing, using the Source evaluator (section 19); `--accurate` uses the 7B model. Exit status 2 if the model isn't downloaded. |
| `simplesaurus source list [--doc <doc>]` | List sources fetched so far and mark those not yet read in full. `--doc` lists only those added for or cited in that document. |
| `simplesaurus cite <id> --into <doc> --after "text" --quote "…" --receipt R [--narrative]` | Cite the source in the document right after `text`. |
| `simplesaurus archive <url> --into <doc> [--confirm-public]` | Archive a page and record the copy in the document (section 12). |
| `simplesaurus figure add <id> --image N --caption "…" --into <doc> [--section "Heading" \| --after "text"] [--adapted] [--receipt R] [--confirm-public]` | Add image N of a source (its `⟦image N⟧` marker) as a figure, with a credit and citation. Like `cite`, needs the source read in full (`--receipt` if it hasn't been cited yet). The image must pass the public-link check; `--confirm-public` only when the user has said it may be public. |
| `simplesaurus figure list <doc>` | List figures with their numbers and ids, and any that lost their caption ("no caption"). In text written with the command, `[[fig:ID]]` becomes "Figure N". |
| `simplesaurus figure tie <doc> <figure-id> --caption "…"` | Tie a figure that lost its caption (section 8) to the caption that contains these words and has no figure. |

**Receipts (proof of reading).** A source's text is split into pages of up to 12,000 characters. Receipt parts are spread through the pages, for example `⟦receipt part 3 of 6: 9f2c⟧`. There are two per page, at least four in all, each four hex digits. The parts come from a random salt stored with the source, so they can only be found by reading it. The first citation of a source needs `--receipt` with every part in order, joined by `-`. Later citations of the same source don't.

**Quotes.** `--quote` must appear in the source after both are normalised. Normalising means Unicode NFKC, lower case, plain quotes and dashes, and collapsed whitespace. For a web page or document, the quote must be at least six words. For code and data files, it must be a whole line or at least 12 non-space characters. Line numbers copied from `source read` are ignored.

**Placement.** `--after` is matched against the document's prose, skipping code blocks and comments. The first match is used, so include enough of the sentence to be unambiguous. The citation goes after the match, before any closing punctuation. When the text isn't found, the error shows the nearest text in the document. It is usually the same words with Markdown formatting between them. The reference is added at the first citation of a source and reused afterwards. `--narrative` makes the citation narrative.

**Code sources** in a git repository are pinned to the repository's current commit. The reference reads: `Owner (Year). *path/to/file.py*, lines 120–148 [Source code]. git.example.com/group/repo, commit d091886ea7. <permalink>`

- **Owner** is the owner or group in the repository's `origin` remote, unless `--author` is given. **Year** is the commit's year.
- **The permalink** uses the host's format: GitHub `…/blob/COMMIT/path#L120-L148`, GitLab and most self-hosted forges `…/-/blob/COMMIT/path#L120-148`.
- **Uncommitted changes:** a file with uncommitted changes is marked "with uncommitted changes". It gets no permalink, because its lines are not in any commit.
- **Prose files** in a repository (`.md`, `.txt`, `.rst`, `.adoc`) are not labelled "[Source code]".
- **Files outside git**, such as benchmark output, notes and experiment results, are pinned by the SHA-256 of their contents: `Folder (2026). *~/bench/out.tsv*, lines 1–3 [Data]. Local file, modified 2026-11-17, SHA-256 `e7e791c3fb1b`.` Data files (`.txt`, `.log`, `.csv`, `.tsv`, `.json`, `.out`) are labelled "[Data]".
- **Crates in Cargo's registry** (`~/.cargo/registry/src/…/NAME-VERSION/…`) are cited as that crate version, with a link to the same lines on docs.rs.

**Storage.** Sources are stored in `$XDG_CACHE_HOME/simplesaurus/sources/` (default `~/.cache`), one JSON file per source.

### 22.6 Review

| Command | Does |
| --- | --- |
| `simplesaurus note <doc> --on "exact text" --text "the note"` | Add a note on the text. |
| `simplesaurus suggest <doc> --replace "old" --with "new"` | Suggest replacing text. |
| `simplesaurus suggest <doc> --delete "text"` | Suggest deleting text. |
| `simplesaurus suggest <doc> --after "text" --insert "new"` | Suggest inserting text. |
| `simplesaurus review <doc>` | List the notes and suggested edits, numbered. |
| `simplesaurus review <doc> accept <n>` / `reject <n>` | Accept (the suggested text goes in) or reject (the old text stays) suggestion n. |
| `simplesaurus review <doc> resolve <n>` | Remove note n once it has been dealt with; the text it was on stays. |

The target text is matched like `cite --after`: the first match in the prose is used. Notes and suggestions appear as cards in the app. Accept or reject them there, or with `review`. Numbers after the one acted on change: each `review` action prints the list again.

### 22.7 Decisions

| Command | Does |
| --- | --- |
| `simplesaurus decision add <doc> --question "…" [--section "Heading"]` | Add a decision for the reader, from standard input: a briefing, then each option under a line `### Option: Title`, with `(recommended)` after the one recommended. Two to four options. Refused when **Settings → Agents → Decisions** is off. |
| `simplesaurus decisions <doc> [--json]` | List the decisions: open, or the option chosen and why. |
| `simplesaurus decisions <doc> --wait [--id ID] [--timeout S]` | Wait until the reader chooses, then print the choice. Exit status 3 if the time runs out (default 600 seconds). |
| `simplesaurus decide <doc> <id> <option> [--why "…"]` | Choose an option. |
| `simplesaurus decision reopen <doc> <id>` | Make a decision open again. |

A decision is plain Markdown, so any editor can show and answer it: a heading `### Decision: …`, a heading `#### Option A: …` for each option (one level below), and at the end a list of boxes to tick, `- [ ] A. …`. Ticking one box chooses that option; a paragraph `Why: …` after the list says why. Simplesaurus draws it as a box with a **Choose** button on each option and hides the list. Decisions are numbered in the order they appear: `d1`, `d2`, …. Documents with decisions in the older form, inside `<!--` comments, are written in this form the next time they are saved.

### 22.8 The Claude skill

`~/.claude/skills/simplesaurus/SKILL.md` teaches Claude to write documents with this command: plan, read sources in full, draft section by section, add diagrams, cite with quotes, run `check`, and open the result. Claude uses it for reports, summaries, notes and diagrams meant for you.

### 22.9 The AI use line

When Claude Code writes to a document with this command, the command records the session (and the model that wrote: a subagent's, when one did) in a hidden `simplesaurus:ai` block, and keeps a paragraph at the end of the text:

`*AI use:* Claude (Anthropic) drafted text in this document[^ai-5fa0040a] and reviewed it[^ai-238c32cd].`

It says what Claude did, not how much: the command sees only what is written through it. Each session is an ordinary reference, in the form APA gives for AI models, so it is cited in the chosen citation style: `Anthropic (2026). *Claude Opus 5.5* [Large language model]. Claude Code session 5fa0040a.`, then the session's public page if it has one, or how to open it again (`claude --resume <id>`).

The first sentence is the command's and is kept up to date. After it, write your own statement: how you used Claude and that you checked its work, as journals and universities ask (for example "I used it to draft sections from my notes, then reviewed and edited them, and take responsibility for the content."). It is kept when the line is updated. With **Settings → Agents → Ask for my AI statement** on, `check` lists the document as waiting for a person until it is there. **Settings → Agents → AI use line** turns the recording off.

## 23. Window

On Linux and Windows Simplesaurus draws its own title bar; on a Mac it keeps the system's. Drag the bar to move the window. Double-click it to maximise. The buttons at the right minimise, maximise and close. The window has rounded corners, a shadow and an outline. While a dialog is open, the page behind it doesn't scroll.

## 24. Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| A document is missing from the list | Only `.md` files are listed, in folders up to eight deep and not in hidden folders. Check **Settings → General** points where you expect. |
| A citation is underlined in red | Its `[^key]: …` definition is missing or misspelt. |
| Archive says the link can't be archived | The link failed the public-link check (section 12.2). The dialog shows which part failed. |
| A citation lookup returns only the address | Neither Citoid nor the page gave reference details. Edit the reference by hand. |
| A diagram says "edited by hand" or that its drawing differs from its source | Its drawing and its source no longer match: one of them was changed outside the Diagram window. **Edit** draws it again from the source. |
| Pages break in odd places | Breaks follow the rendered height, which depends on text size and font. Only tables, lists, code blocks and diagrams are split across pages; other blocks move to the next page whole. |
| `simplesaurus open` does nothing | The app isn't running. The document opens on its next start. |
| `simplesaurus cite` says the receipt doesn't match | Read every page with `simplesaurus source read ID --page N` and join all the parts in order. |
