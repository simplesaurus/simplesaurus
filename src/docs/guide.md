# Simplesaurus documentation

Technical reference for Simplesaurus: how the editor works, what it stores and where, and every command of the `simplesaurus` command-line tool. This document is read-only and built into the app; open it from its card at the end of the documents list, the **Docs** button on the home page, or **F1**.

## 1. Overview

Simplesaurus is a Markdown editor with a word-processor interface. There is no source view: you edit the formatted document, and Simplesaurus writes standard Markdown (CommonMark with GitHub-flavoured extensions: tables, task lists, strikethrough, footnotes).

```text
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

Three rules apply throughout:

1. **A document is one `.md` file.** There is no database and no sidecar file. Everything Simplesaurus knows about a document is in the file.
2. **Files read correctly anywhere.** Simplesaurus's own data is kept in HTML comments, which Markdown viewers don't display. A document opened in GitHub, VS Code or Obsidian shows only the document.
3. **The folder is the source of truth.** The app watches the library folder and reflects any change made by another program, including the `simplesaurus` command.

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
| `<library>/*.md` | Documents. Only the top level is listed; other subfolders are ignored. |
| `<library>/Templates/*.md` | Templates. |
| `<library>/.trash/` | The trash: deleted documents, templates and folders, until restored or deleted for good from the app. `.index.json` records where each came from. |
| `<library>/.simplesaurus-open` | A request from the `simplesaurus open` command; the app opens the named document and removes the file. |

The library defaults to `Simplesaurus` inside your Documents folder (as set by `XDG_DOCUMENTS_DIR`), or `~/Simplesaurus` without one. Change it in **Settings → General**. Changing it doesn't move any files.

### 2.2 File names

A document's file name is made from its title:

- **The title** is the first line starting with `# ` (a level-1 heading). Without one, it's the first non-empty line with any leading `#` removed.
- **The name** is the title lower-cased, with every run of characters other than letters and digits replaced by one `-`, cut to 60 characters. "Spike: Redis vs. Valkey!" becomes `spike-redis-vs-valkey.md`. A title with no letters or digits gives `untitled.md`.
- **Clashes** get a number: `notes.md`, `notes-2.md`, `notes-3.md`.
- **Renaming follows the title.** When a save changes the title, the file is written and then renamed to match. A document's id is its file name (for a template, `Templates/<name>`).

### 2.3 Templates

A template is an ordinary document in `Templates/`. Creating a document from one copies its text and replaces every `{{date}}` with today's date in your local time zone (`YYYY-MM-DD`). **Save as template** copies a document into `Templates/` without filling in `{{date}}`.

Simplesaurus ships with 25 templates in three groups:

| Group | Templates |
| --- | --- |
| Study | Essay, Literature review, Lab report, Research proposal, Case study, Reflection, Lecture notes, Reading notes |
| Work | Memo, Project plan, Meeting notes, Status report, Options shortlist, Decision record, Retrospective, Product requirements, Investigation, How-to or runbook |
| Engineering | Design proposal, Spike report, Code review or audit, Explainer, Incident postmortem, Merge request, Jira ticket |

- **Updates.** Built-in templates are added to every library. A newer version replaces a built-in you never edited; one you edited is left alone, and one you removed stays removed. `Templates/.builtin` records which built-ins a library has been given.
- **Template details.** A built-in names itself on a hidden line under its title: `<!-- simplesaurus:template name="Essay" category="Study" -->`. Documents made from the template don't get this line. A template without one is listed under **Your templates**, by its title.
- **Writing guidance.** Under each heading, an italic paragraph says what to write in that section. The first one, under the title, says what the template is for and what it is not for (the template gallery shows its first sentence). It's ordinary text: replace it as you write the section. `simplesaurus check` reports any guidance left in.
- **Optional sections.** Their guidance starts "Optional:" and says when they apply; delete the section, guidance and all, when they don't.
- **What only a person knows.** Write `[NEEDS INPUT: what is needed]` instead of a guess. `simplesaurus check` lists every one until it is replaced.

### 2.4 The home page

- **Start a new document** shows Blank document, four templates (those you used most recently, then your own, then Essay, Lecture notes, Meeting notes, Memo, Project plan and Design proposal) and **All templates**. All templates opens a gallery grouped into Your templates, Study, Work and Engineering, with a search box. Each card shows a thumbnail of the first 1,500 characters and what the template is for; **Edit** opens the template itself.
- **Documents** lists every document. The menu beside the heading orders them by **Last edited** (file modification time), **Last opened** (recorded by Simplesaurus when you open a document; documents never opened go last) or **Created** (the file's creation time, or its modification time where the filesystem doesn't record creation). The date on each card matches the ordering. This documentation's card is always last.
- **Folders** appear as tabs along the top of the document list. The first row is **All files**, **New** and the library's top-level folders. **New** holds the documents not in any folder yet (on disk, those at the top of the library): new documents start there unless a folder is chosen. Choosing a folder adds a row for the folders inside it, starting with **All of** that folder: every document in it and in the folders inside it. Each tab shows how many documents it holds. **+** at the end of the last row makes a folder there. New documents (blank or from a template) are made in the chosen folder, and the choice is remembered. A card shows its folder when it isn't the one being looked at. To move a document, drag its card onto a folder's tab (onto **New** to take it out of every folder, onto **All of 2026** to put it in 2026 itself), or use **Move to…** in its menu (from **⋮**, or by right-clicking the card), which lists New and every folder. While dragging, hold the card near the top or bottom of the window to scroll, and hold it over a folder's tab for about a second to open that folder and drop into one inside it. Right-click a folder's tab, or use **⋯** on the chosen one, to **Rename** or **Delete** it; deleting asks first and moves the folder and everything in it to the trash. Folders are ordinary folders in the library: hidden ones (starting with `.`) and `Templates` aren't shown, and folders go up to eight deep.
- **Trash.** Deleted documents, templates and folders go to the trash, opened from the bin at the bottom left of the home page (with a count). It is kept apart from the folders. Each item says where it came from and when it was deleted. **Restore** puts it back in its folder, making the folder again if it has gone; it gets a new name if something has taken its place. **Delete for good** and **Empty trash** delete permanently, after asking. On disk the trash is the library's `.trash` folder; `.trash/.index.json` records where each item came from, and `simplesaurus delete` writes it too.
- **Search** matches titles and an excerpt of each document's text, case-insensitively.
- The list refreshes 250 ms after the library folder changes.

## 3. Saving and outside changes

```text
┌────────┐               ┌─────────┐       ┌──────┐   ┌─────────┐
│ Editor │               │ Backend │       │ Disk │   │ Watcher │
└────┬───┘               └────┬────┘       └───┬──┘   └────┬────┘
     ├──┐ typing stops        │                │           │
     ├◀─┘                     │                │           │
     │                        │                │           │
     │        save_doc        │                │           │
     ├───────────────────────▶┤                │           │
     │                        │                │           │
     │                        │  write, rename │           │
     │                        ├───────────────▶┤           │
     │                        │                │           │
     │                        │                │  changed  │
     │                        │                ├╌╌╌╌╌╌╌╌╌╌▶┤
     │                        │                │           │
     │                   library-changed       │           │
     ├◀╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌┼╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌┼╌╌╌╌╌╌╌╌╌╌╌┤
     │                        │                │           │
┌────┴───┐               ┌────┴────┐       ┌───┴──┐   ┌────┴────┐
│ Editor │               │ Backend │       │ Disk │   │ Watcher │
└────────┘               └─────────┘       └──────┘   └─────────┘
```

- **Saving is automatic.** 600 ms after you stop typing, the document is converted to Markdown and written. **Ctrl+S** saves at once. Leaving a document, switching to another, or closing the window saves any pending change first.
- **Before writing**, Simplesaurus moves its hidden blocks (diagram sources, archived links, page layout) to the end of the file, so the body stays readable in other tools.
- **Outside changes.** When the open document's file changes on disk and you have no unsaved edits, the editor reloads it, keeping your scroll position, and says "Updated with changes made outside Simplesaurus". If you do have unsaved edits, they're kept, and you're told the file changed. Simplesaurus recognises its own saves and doesn't reload for them.
- **Deleting** (**⋮ → Move to trash**) moves the file to `.trash/`. To restore it, move it back into the library folder.

## 4. Editing

### 4.1 Blocks and formatting

| To get | Type, or use |
| --- | --- |
| A block (heading, list, table, code, quote, maths, image, diagram) | **/** at the start of an empty line, or **+** beside a line |
| Heading 1–6 | `#` to `######` and a space, or the block type menu in the formatting bar |
| Bold, italic, strikethrough, inline code | **Ctrl+B**, **Ctrl+I**, the formatting bar, or `**…**`, `*…*`, `~~…~~`, `` `…` `` |
| Bullet and numbered lists | `- `, `1. ` (task lists from the formatting bar) |
| Quote | `> ` |
| Emoji | `:` and a name, such as `:rocket:`; saved as the Unicode character |

- **Moving blocks:** drag the handle (⠿) to the left of a block.
- **Leaving formatting at the end of a paragraph:** press **→**. A grey underscore after the cursor shows that the next characters will be unformatted. This works for bold, italic, strikethrough, inline code and suggested insertions.
- **Clicking below the last block** puts the cursor at the end of the document.
- **Selecting text** marks it like a yellow highlighter pen, one stroke per line. Nothing is added to the document.
- **Highlights from other editors** (`<mark>…</mark>`) are shown highlighted and kept unchanged. Simplesaurus has no tool for adding them.
- **Code blocks** are plain text with syntax colouring; formatting doesn't apply inside them.

### 4.2 Tables

| Key | In a table |
| --- | --- |
| Enter | Move to the cell below; in the last row, add a row |
| Tab / Shift+Tab | Next / previous cell; in the last cell, add a row |
| Ctrl+Enter | Leave the table (to a new paragraph after it) |

Right-click a cell to insert rows and columns, delete them, align a column, or delete the table. Drag the handles beside a row or above a column to reorder.

### 4.3 Links

- **Images** are ordinary Markdown images; their description (alt text) is kept exactly. New images come in as figures (section 8).
- **Pasting a web address** makes a link. A web address written as plain text gets a dashed underline; resting on it offers **Make link**, **Use page title** (fetches the page's title as the link text) and **Make all N links** (every plain-text address in the document, shown when there's more than one).
- **Resting on a link** for 450 ms opens its menu: open, copy, **Edit** (text and address separately), remove, **Archive**. Links open in your default browser.
- **Archived links** are listed in an *Archived links* section at the end of the document, and the link gets an archive icon; see section 12.

### 4.4 Read-only documents

This documentation is the only read-only document. Editing tools are hidden, typing is ignored, it is never saved, and spelling isn't checked. **⋮ → Copy as Markdown** still works.

### 4.5 Word count

The count under the document's title ("1,234 words") updates as you type; with text selected it shows "120 of 1,234 words". Click it (or press **Ctrl+Shift+C**) for the breakdown:

- **Your text**: headings, paragraphs, lists, tables and captions. Hidden metadata, diagram boxes and suggested deletions don't count; suggested additions do.
- **In-text citations**: the words your citation style puts in the text, such as "(IBM, 2024)" in APA. Numbered styles add no words.
- **Reference list**: the entries at the end.

Most assignments count your text and in-text citations but not the reference list, so that's the default. Switch either on or off in the breakdown to match your brief; the choice is remembered for every document.

## 5. Find and replace

**Ctrl+F** (or **Ctrl+H**) opens the find bar over the document, with its replace field. **⇄** hides the replace field, and it stays hidden until you show it again. Any selected text is searched for straight away.

- **Results:** every match is highlighted and the bar counts them ("2 of 7"). **Enter** goes to the next match, **Shift+Enter** to the previous one, and **Esc** closes the bar.
- **Options**, remembered between documents:
  - **Aa** matches case.
  - **ab** matches whole words only.
  - **.\*** searches by regular expression. The replacement can use `$1`, `$2` and `$&`.
  - **≈ Fuzzy** finds it despite typos, accents and spelling variants: "recieve" finds "receive", "cafe" finds "café", "anonymisation" finds "anonymization". It allows one mistake per five letters (two swapped letters count as one), and words shorter than four letters must match exactly.
- **Always:** curly and straight quotes and dashes match each other.
- **Replace** changes the current match; **Replace all** changes every one, and a single **Ctrl+Z** undoes it. In Suggesting mode, replacements become suggestions.
- **Never matched or replaced:** citations and hidden metadata, so a replace can't delete a citation.

## 6. Attachments

Keep an assignment brief, a marking rubric or a reading beside the document. The **paperclip** in the top bar opens the attachments panel on the left; its badge counts the document's attachments.

- **Adding:** **Attach a file…** (or **+**), or drop files on the open panel. The first file, or one named like a brief ("brief", "assignment", "task"), is marked as the assignment brief, which the panel opens first. **⋮ → Mark as the assignment brief** changes it.
- **What shows:**
  - **PDFs:** shown page by page, with text you can select and copy.
  - **Word (.docx):** shown with its headings, lists and tables.
  - **Images and text files:** shown as they are.
  - **Anything else:** **Open in its app**.
- **Switching and removing:** the list at the top of the panel switches between attachments. **⋮** renames one, opens it in its own app, or removes it from the document. The file stays in the library, in case another document uses it.
- **Remembered:** the panel opens again with the document if you left it open. Drag its right edge to resize it.
- **Where they're kept:** files are copied into the library's hidden `.attachments` folder, so they sync and are kept in version history with your documents, up to 25 MB each. The same file attached twice is kept once. The document lists its attachments in a hidden block at its end (`<!-- simplesaurus:attachments … -->`), left out of exports.
- **Their text** is read when a file is attached and kept beside it (`.attachments/<file>.txt`), so agents can read the brief: `simplesaurus attachments <doc> --read`.
- **Sharing:** people you share with can view the document's attachments, and no other file.

## 7. Citations and references

Citations are Markdown footnotes: `[^key]` in the text and a `[^key]: …` definition. Simplesaurus shows the definitions as a References list at the end of the document.

- **Citing:** type `[^`, then pick an existing source, name a new one, or paste a web address or DOI to look it up.
- **The citation window.** **Cite** in the top bar opens it; the citation goes where the cursor is. Add a source in one of three ways:
  - **Link or DOI:** Simplesaurus looks up the details.
  - **Code on this computer:** choose a file, click a line, and shift-click another for a range. If the file is in a git repository with a GitHub or GitLab remote (self-hosted GitLab too), the citation links to exactly those lines at the current commit. The window warns if the lines have changes not yet committed (the link shows the committed version) or the commit isn't pushed yet (the link works once it is).
  - **By hand.**

  Every detail is an editable field. The preview shows how the citation will read in the text, in your citation style, and its line in the references.
- **The citations list.** The list icon at the bottom right of the window opens every source in the document, in the order they're numbered, and the figures below them. It shares the right-hand side with an open source.
  - **Sources:**
    - **Click one** to open its edit window. **Cite** cites it at the cursor; **Open** shows the source in the panel (**‹ Citations** comes back to the list); **Remove** deletes it and its citations in the text, after asking (Ctrl+Z undoes it).
    - **Marked "Not cited yet"** when nothing in the text cites it.
    - **The AI-writing result** shows next to each source that has been checked (Settings → Local AI).
  - **Check claims** underlines sentences that look like claims but cite nothing, the same as ⋮ → Check claims without a source (section 7.2); it reads **Stop checking claims** while the check is on.
  - **Check all for AI** checks every web source not yet checked, one after another, with the progress and each result showing as they arrive. Press it again to stop, or to retry any that couldn't be checked.
  - **Figures:** **Refer** writes "Figure N" at the cursor; click a figure to scroll to it.
  - **+ New** adds a citation at the cursor, and the box at the top filters the list.
- **No duplicates.** A source is listed once in the references, however often it's cited. Citing an address that's already there cites the existing entry: from the citation window (**Cite [^key] again**), by pasting it after `[^`, or for a figure's credit. Addresses count as the same source when they differ only in `http`/`https`, `www.`, a trailing slash, tracking parameters (`utm_…`) or `doi.org`; different lines of the same code file are different sources. `simplesaurus check` reports a source already listed twice.
- **Citations typed by hand.** Text like "(Smith, 2024)", "(Smith & Lee 2024, p. 3)", "Smith et al. (2024)" or, in numbered styles, "[3]", gets a wavy underline when its author and year match a source in the references. Click it and choose **Link it**: the text becomes a real citation of that source, which then follows the citation style, renumbers with the others and updates the reference list. If two sources by the same author share a year, pick the one meant. **Leave as text** hides the underline for this session.
- **Editing a citation:** **Edit** on a citation's card (hover over it), or the pencil at the end of its reference, opens the same window on its details. Changing the **key** renames it everywhere it's cited. An entry not written by Simplesaurus opens as text (**Edit as fields** switches).
- **Lookup:** a web address or DOI is first sent to Wikipedia's Citoid service, which returns author, date, title and publisher. If Citoid fails, is turned off, or the link isn't public (section 12), Simplesaurus fetches the page and reads its metadata itself: `citation_*` tags (used by journals and scholarly sites), Dublin Core tags, Open Graph tags and the page title.
- **In-text form:** citations show in the editor in the style chosen in **Settings → Citations**. The file stores only `[^key]`; a narrative citation adds `<!--cite: narrative-->` after it.

| Style | Parenthetical | Narrative |
| --- | --- | --- |
| APA 7 | (Smith & Lee, 2024) | Smith and Lee (2024) |
| Harvard | (Smith and Lee 2024) | Smith and Lee (2024) |
| Chicago author-date | (Smith and Lee 2024) | Smith and Lee (2024) |
| MLA 9 | (Smith and Lee) | Smith and Lee |
| IEEE | [1] | [1] |
| Numbered footnotes | text¹ | text¹ |

- **Same author and year:** works are distinguished as 2024a, 2024b, in order of first citation.
- **Checks:** a citation with no definition is underlined in red; a definition never cited is dimmed.
- **Hovering a citation** for 450 ms shows its reference, its links (including any archived copy) and a switch between parenthetical and narrative.

### 7.1 Reading a source beside the document

**Open beside** on a citation's card, or the panel icon at the end of a reference (shown on hover), opens the source in a panel to the right of the document. Drag the panel's left edge to resize it; the width is remembered. While it's open, every citation of that source in the text, and its reference, are highlighted.

- **Live** (the default) is the site itself, in a browser view laid over the panel: scripts run, links work, and you can sign in (GitLab, Jira, …); sign-ins are remembered. It is hidden while a menu or dialog is open. Sites that refuse to be shown inside other pages still show, since it isn't a frame.
- **Copy** is a copy of the page loaded by this computer and shown with nothing on it running. Following a link loads it in the panel (**←** goes back); Ctrl+click opens it in your browser. Sites you've signed in to in Live or a Simplesaurus window use your sign-in.
- **Text** shows the readable text: the text saved by `simplesaurus source add` when there is one (what an agent read and quoted), otherwise the page's main text.
- **Current / Archived** appears when the source has an archived copy: the archived copy is the page as it was when cited.
- **Private sources** (added with `--private`, such as Jira issues) open on their saved text; **Live** shows the site itself if you choose it.
- **Open in your browser** (↗) and **Open in a Simplesaurus window** (the window button) open the page being looked at, including where Live's links have led. PDFs and other files open in your browser.
- **Neither Live nor the Simplesaurus window** can use any of Simplesaurus's functions. Pages in them that ask for your camera, microphone, location, notifications or similar are refused automatically, without a prompt (Linux; the same for Simplesaurus's own window).
- **In a shared document's browser view** (a guest, or a phone), **Copy** shows the site itself in a frame (a site that refuses to be shown inside other pages stays blank; open it in a new tab), and **Text** isn't offered.

### 7.2 Claims without a source

**⋮ → Check claims without a source** underlines sentences that look like factual claims but have no citation or link:
- **Figures:** percentages, sums of money, "3 times faster", "1 in 10".
- **Attribution:** "studies show", "according to", "it is widely accepted".
- **Superlatives:** "the fastest", "the most popular".
- **History:** years a few back or more ("in 2018").
- **Research language:** "has been shown to", "is linked to".

The writer's own results ("we measured", "in our tests", "this change") aren't flagged, except when they credit someone else. A citation at the end of a paragraph covers the paragraph.

Click an underlined sentence for why it was flagged, then:
- **Cite…** opens the citation window with the cursor at the end of the sentence. Once cited, the underline goes.
- **Not a claim** stops flagging that sentence. This is remembered in the file (a hidden `<!-- simplesaurus:not-claims … -->` block at the end, left out of exports). Changing the sentence brings it back.

The bar at the bottom counts what's left; **Next** steps through them and **Done** ends the check. It runs on this computer. It uses fixed rules, so it misses claims that read like ordinary sentences. `simplesaurus check` lists the same sentences, and `simplesaurus not-claim` marks one.

## 8. Figures

A figure is an image from a source, with a numbered caption and a credit line, as citation styles set them out. In the file it is three paragraphs:

- The image: `![Request latency by cache size](https://web.archive.org/web/20261117093000id_/https://example.com/latency.png)`
- The caption and credit line: `*Figure 2.* Request latency by cache size. Adapted from *Valkey 8.0 performance*, [^valkey]<!--cite: narrative-->.`
- Its details, hidden: `<!-- simplesaurus:figure fig-request-latency-cache source=valkey adapted original=https://example.com/latency.png -->`

- **Adding:** right-click → **Add figure…**, the **Figure** button in the formatting bar, or **/** then *Figure from a source*. Paste the address of an image or of the page it's on (then pick an image). Right-clicking a link offers **Make figure from this link…**.
- **The image is the Internet Archive's copy** as captured, so it can't change or disappear. The image goes through the public-link check (section 12.2) and a confirmation, and is archived if the archive doesn't have it yet. Simplesaurus never stores images locally, so images from non-public pages can't be figures.
- **The credit line** reads "From *Title*, Author (Year)", or "Adapted from…" when *Adapted* is ticked (cropped, redrawn, or only part of the data). The author and year are a narrative citation, so they follow the citation style, and the source is in the reference list. A credit line is not permission: publishing someone else's figure may need the copyright holder's permission.
- **Numbers are automatic.** Figures are numbered in order; adding, removing or moving one renumbers every caption and every reference.
- **Referring to a figure:** type **[^** and pick it from the list (figures are listed with sources). The text reads "Figure 2", stored as `Figure 2<!--fig: id-->`; a reference to a removed figure reads "Figure ?".
- **Other viewers** show the image, the caption and the credit line; the hidden comment and markers are invisible.

## 9. Diagrams and charts

Diagrams are drawn with Unicode box-drawing characters in a fenced `text` code block, so they display correctly in any Markdown viewer and in plain text. The source you edit is kept in a hidden comment at the end of the file, linked to the drawing by a hash of the drawing.

| Kind | Source syntax |
| --- | --- |
| Flowchart (`flow`) | One arrow per line: `A -> B`. Chains: `A -> B -> C`. Label the last arrow: `A -> B: yes`. Several arrows between the same two boxes are drawn as one, with their labels joined. A box shows labels on up to two incoming arrows. |
| Sequence (`sequence`) | `A -> B: message`, `A ..> B: reply` (dashed), `A -> A: self call`. Columns follow first mention; `participant Name` lines set the order. |
| Tree (`tree`) | One item per line; indent children with spaces or tabs. |
| Layers (`layers`) | One layer per line, top to bottom; `A \| B \| C` splits a layer into side-by-side boxes. |
| Timeline (`timeline`) | `when: what`, one event per line. |
| Bar chart (`bar`) | `Label: value`, one bar per line. A unit after the number is shown (`Postgres: 120 ms`). Bars are to scale, 40 characters for the largest, in eighths of a character. |
| Line chart (`line`) | `x: 1, 2, 4, 8` for the x values, then one series per line: `Name: y1, y2, y3, y4`. Each series has a marker (● ○ ◆ ▲ ■ ✕, ◉ where two meet), listed under the chart; the y axis starts at zero and ends at a round number. |

- **Creating:** **Diagram** in the top bar, or **/** then a diagram kind. Each kind has a **Form** and a **Text** editor; they edit the same source.
- **Tree from a folder:** **Generate from folder…** walks a folder, folders first, respecting `.gitignore` and skipping hidden files.
- **Hovering a diagram** shows **Edit** and **Make plain text** (keeps the drawing, removes the source, so it can no longer be edited as a diagram).
- **Edits to the drawing by hand** (in Simplesaurus or elsewhere) are kept; the diagram is labelled "edited by hand", and editing its source redraws it.
- **After an update** that changes how diagrams are drawn, existing drawings stay as they are (they are not reported as hand-edited) until their source is edited or `simplesaurus diagram --redraw` is run.
- **Warnings** appear in the editor when a source can't be drawn completely, such as an arrow to an empty name.
- **Captions:** give a diagram or chart a caption in its dialog (or `--caption` with the command) and it becomes a numbered figure, in the same sequence as image figures. Refer to it with **[^** like any figure. Own work has no credit line.

## 10. Notes and suggested edits

The mode switch in the top bar selects **Editing** (changes apply directly) or **Suggesting** (every insertion and deletion is recorded as a suggestion). In either mode, right-click selected text for **Add note** (**Ctrl+Alt+M**), **Suggest an edit…** and **Suggest deleting**.

| In the editor | In the file |
| --- | --- |
| Inserted text, green | `<!--add: inserted text-->` |
| Deleted text, red and struck through | `<!--del-->deleted text<!--/del-->` |
| A note on some text, highlighted | `<!--note: the note-->text<!--/note-->` |

- **Cards** for each note and suggestion sit beside the page, level with their text. **✓** accepts a suggestion (or resolves a note), **✕** rejects it. **⋮ → Accept all / Reject all** handles every suggestion.
- **Narrow windows and book layout:** when there's no room beside the page, the cards move into a panel that slides out from a tab on the right edge.
- **In other viewers** the document reads as it was before the suggestions: the comments are hidden, deletions still show as text, and insertions don't show.
- **Encoding:** `--` inside a note or insertion is written as `-&#45;` so it can't end the comment early. A marker at the very start of a line is preceded by a zero-width space (U+200B), so other Markdown tools don't treat the line as an HTML block.

## 11. Spelling and grammar

Checking uses Harper, an open-source checker compiled to WebAssembly and run in a background worker. No text leaves your computer.

- **Red underline:** correctness (spelling, grammar, punctuation, agreement, capitalisation, word order).
- **Blue underline:** clarity and style (repetition, wordiness, word choice).
- **Resting on an underline** for 450 ms opens a card with the explanation, up to four fixes, **Ignore** (for this session) and, for spelling, **Add to dictionary** (any word-like term, including identifiers such as `utf8` or `jsonb`).
- **Right-clicking an underline** puts the same choices at the top of the menu: the fixes, **Add to dictionary** and **Ignore**.
- **Settings → Writing → Dictionary** lists the words you've added: remove one with ✕, or type words to add (several at once, separated by spaces).
- **Not checked:** code blocks, inline code, diagrams, reference definitions, web addresses, text suggested for deletion.
- **Names** aren't marked as misspelt: words with capitals inside them (DataMasque, PostgreSQL), all-capital acronyms, words with digits or underscores, capitalised words in mid-sentence (Informix), and a capitalised word at the start of a sentence that the document uses as a name elsewhere. Lower-case words are always checked; use **Add to dictionary** for anything else.
- **Settings → Writing** turns checking off and chooses British, American, Australian or Canadian English. With checking off, the system's own spell checker is used instead.

- **Word completion.** While you type a word, the rest of a likely word shows in grey after the cursor: press **Tab** to take it, or keep typing. **Esc** hides it. Suggestions come from this document first, then the rest of your library and your dictionary, matching the case you typed. It starts after three letters, only for words of five letters or more, and not in code, links or after pasting. Everything happens on this computer, and the grey text is never part of the document until you take it. It's off on touch screens, whose keyboards have their own; turn it off in **Settings → Writing**.

## 12. The Internet Archive and other online services

### 12.1 What leaves your computer

| Feature | Sends | To |
| --- | --- | --- |
| Archive (link menu, `simplesaurus archive`) | The link's address; the archive then fetches and publishes the page | web.archive.org |
| Citation lookup, Use page title | The link's address, only if it passes the public-link check | Wikipedia's Citoid service |
| Citation lookup without Citoid | A normal request for the page | The page's own server |
| Citing an internal address (Jira, Confluence, private network) | Nothing: the entry is made from the address alone | — |
| Spelling and grammar, diagrams, saving, code citations | Nothing | — |

### 12.2 The public-link check

A copy saved to the Internet Archive is public and effectively permanent. Before anything is sent, Simplesaurus checks the link from your own computer, so the check itself sends nothing to a third party. The backend repeats the check before archiving, so the dialog can't be bypassed.

```text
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
```

| Check | Blocks |
| --- | --- |
| Address | Non-web schemes; a username or password in the address; parameters such as `token`, `key`, `signature`, `sig`, `session`, `code` and AWS, Google Cloud and Azure signed-link parameters; `localhost`, single-word hosts, and `.local`, `.internal`, `.corp`, `.lan` and similar domains; private IP addresses |
| Workspace apps | Jira and Confluence (`atlassian.net`), Slack, Notion, Linear, Trello, Asana, monday.com, ClickUp, Airtable, Coda, Zendesk, ServiceNow, Salesforce, HubSpot, Teams, Outlook, Gmail, Google Calendar, the AWS, Azure and Google Cloud consoles, Datadog, Sentry, Grafana Cloud |
| DNS | A host that doesn't resolve, or resolves to any private address: 10/8, 172.16/12, 192.168/16, 100.64/10 (carrier-grade NAT and Tailscale), loopback, link-local, IPv6 unique-local and link-local |
| Anonymous fetch | Run without cookies, following up to six redirects one at a time and re-checking each. Blocks on a 401, 403 or 407 response, any other error status, a redirect to a sign-in page (Okta, Microsoft, Google, Atlassian, Auth0, OneLogin, Duo, Ping, JumpCloud, or paths such as `/login` and `/sso`), or a `noarchive`, `noindex` or `none` robots instruction |

Two results need an extra confirmation rather than being blocked: a page containing a password field, and a share link (Google Docs and Drive, Dropbox, OneDrive, SharePoint, Box, published Notion pages, GitHub gists, HackMD, Loom, WeTransfer, Pastebin, Figma, Miro). Every link that passes still shows its exact address before it is sent.

The check can't be certain. A page reachable without signing in only from your office or VPN network passes the anonymous fetch; the archive then can't reach the page, but it does receive the address.

## 13. Page layout

The layout button in the top bar sets the layout for that document. It is stored in the file as `<!-- simplesaurus:layout NAME -->` at the end; the default (Page) stores nothing.

| Layout | `NAME` | Display |
| --- | --- | --- |
| Page | `page` | One continuous sheet |
| Full width | `full` | No sheet; text fills the window |
| A4 portrait | `a4` | 210 × 297 mm pages, 25 mm margins, page numbers |
| A4 landscape | `a4-landscape` | 297 × 210 mm pages |
| A4 book | `a4-book` | A4 portrait pages in side-by-side pairs, scrolling vertically. Needs a wide window. |

**Page breaks** are calculated from the rendered height of each block. A heading is kept with the block after it, so a heading is never the last thing on a page. Blocks taller than a page are not split. Text size (**Settings → General**: Small, Default, Large, Larger) affects every document and therefore where pages break.

- **Narrow windows.** When the window is too narrow for the page (or, in book layout, for two pages side by side), the pages are scaled down to fit. Page breaks stay where they would be at full size.
- **Wide diagrams** are made smaller to fit the width of the text, in every layout. On pages, wide code is too (it can't be split sideways); otherwise code scrolls sideways.

## 14. Exporting

**Export** in the top bar (or **⋮ → Export…**, or **Ctrl+Shift+E**) opens the Export window: options on the left, and on the right a preview of exactly what will be exported (the file's text for Markdown, with long lines wrapped for reading; the page for HTML and PDF). Your last choices are remembered.

| Format | What you get |
| --- | --- |
| Markdown | Clean Markdown for other tools (below). **Copy**, or **Save as…** a `.md` file. |
| Simplesaurus Markdown | The file exactly as Simplesaurus saves it, with notes, suggestions and diagram sources. |
| HTML | A standalone web page (one file, styles included), from the clean Markdown. The style's opening is kept: a title block or coloured banner with the details line under it. |
| PDF | The pages as previewed. **Download PDF** saves them straight to a file you choose, at the document's paper size (on Linux; elsewhere it opens the print dialog). **Print…** opens the print dialog, for a printer or its own Save as PDF. |

Options (not for Simplesaurus Markdown):

- **Citations:** the style for in-text citations, written out before each footnote marker (defaults to the style in Settings).
- **Suggestions:** *as before the suggestions* (deletions stay, insertions are dropped) or *with all suggestions applied*. The document itself is not changed.
- **Style** (HTML and PDF), each modelled on real documents of its kind:
  - *Simplesaurus*: a modern technical document (like AWS whitepapers): clean sans-serif, tinted table heads, the title at the top of each page and the section and page number at the foot.
  - *Academic*: an APA 7 paper: a title page, Times 12 pt, double spacing, centred level-1 headings, the page number top right, and a References page with hanging indents in alphabetical order.
  - *Report*: a consulting report (like McKinsey Global Institute): a full-bleed cover, coloured section heads, tinted tables, the title and page number in the footer.
  - *Book*: a book page (Tufte-style): Palatino, italic headings, ragged right, letter-spaced small-caps running heads on facing pages.
  - *Compact*: a dense technical reference: small type, a header with the title and date and a footer with the section and "page N of M" on every page.
- **Pages** (PDF): the document lays out its own pages, so the preview shows exactly what prints. A heading never ends a page; tables break between rows and repeat their header row; lists break between items and paragraphs between lines (never leaving a single line behind); a figure and its caption stay together, and one that doesn't fit moves to the top of the next page while the text continues. In author-date citation styles the reference list is alphabetical without footnote numbers. Anything executable in a document's own HTML (scripts, frames, event attributes) is left out.
- **Paper** (PDF): follows the document's page layout. *A4 portrait* and *A4 landscape* print at that size with the editor's 25 mm margins, so pages break where they do in the editor; *A4 book* prints facing pages with mirrored margins (wider on the inside). *Page* and *Full width* have no pages, so the style's own A4 settings apply. Another paper can be chosen for one export; the editor's page breaks are then left out, since they wouldn't fit it. The preview shows the text at the paper's width.
- **Page breaks** (A4 layouts only): an empty line (`&nbsp;`) at each page break in Markdown; a real page break in HTML and PDF.

The clean formats always leave out notes, figure and diagram metadata, archived-link and layout tags. Figures keep their image, caption and credit line; references to figures read "Figure N". Highlights (`<mark>`) and footnotes are kept.

**⋮ → Copy as Markdown** copies clean Markdown with the current settings, without opening the window.

## 15. Sharing on your network

**Share** in a document's top bar lets people on the same network (the office Wi-Fi, a home network) open the document in their own browser while you have it open. They don't need Simplesaurus.

- **Start sharing** gives three links: **Can edit** (changes go straight in), **Can suggest** (their edits become suggestions for you to accept or reject; they can't switch to editing) and **Can view** (read and follow along; the server refuses changes from view links).
- **Codes.** Each link has a **Code** switch. With it on (the default for edit and suggest links), someone who opens the link gets a two-digit code and waits. You aren't notified: they tell you their code, and you type it under **Let someone in**. With it off (the default for view links), anyone with the link gets straight in; turning it off lets in whoever is waiting on that link.
- **Working together.** Everyone's changes appear as they type, with each person's cursor and name. Their initials show in the top bar. Your copy is the real one: Simplesaurus saves the file as usual, including other people's edits. Guests' undo only undoes their own changes.
- **People** in the Share dialog lists who is in; **Remove** sends someone out.
- **Stopping.** **Stop sharing**, closing the document or quitting Simplesaurus ends the session. While anyone is in, Simplesaurus asks first (“Sam is still in this document”) and **Keep sharing** is the default. Guests are told, and their copy stops changing. The links stop working: opening one shows a page saying the document isn't shared any more (on this network, for 30 minutes after the last share stops; Simplesaurus then stops its sharing server). Sharing again gives new links, on the same port when it's free.
- **Changes from outside** (the `simplesaurus` command, another editor) while sharing are applied as one change that everyone sees.
- **What guests can use:** editing, notes, suggestions, citations (looked up through your computer), diagrams, spelling (their own dictionary, kept in their browser) and Export. Not the library, settings, archiving or saving files.
- **Across networks.** For people on other networks, use your organisation's shared folder on a Simplesaurus Server instead (section 17): its documents are in everyone's Simplesaurus, and edited together live.
- **On a phone.** The link works in a phone's browser. On a screen under 760 px wide the text flows to the screen's width whatever the document's page layout (the layout itself is unchanged), the top bar and the formatting bar each fit on one row that scrolls sideways, and the source panel fills the screen. Tap a citation or an underlined word to open its card; tap elsewhere to close it.
- **Security.**
  - **Links** are long random addresses that work only while you share; codes keep out people who only see a link; view-only is enforced by the sharing server, not just the browser.
  - **Your computer.** Guests can't read your files or use Simplesaurus's functions. The few lookups they can ask your computer to do (citation details and images from a web page) work only for people you let in, and only fetch public web addresses: never your computer, your network, or anything that resolves to a private address, even by redirect. At most 50 people can be in a document.
  - **On this network, the connection isn't encrypted** (plain HTTP): anyone on the same network can read what passes, and could alter it. Share on networks you trust. On a café or conference network, work through your organisation's server over HTTPS instead (section 17).

## 16. Version history and syncing

### 16.1 Version history

Simplesaurus keeps a history of the library as you work: a version a minute after you stop typing (and at least every ten minutes while you keep going), when you close a document, and before Simplesaurus quits.

- **Version history…** in a document's ⋮ menu lists its versions, newest first, with when each was saved, what changed ("Edited Caching notes", "Moved January report to 2026") and who: your name from the Share dialog, and "with an agent" when the `simplesaurus` command made the change. A document is followed through renames and moves.
- **Choosing a version** shows what has changed since it: green for what was added since, red for what is gone. Long unchanged stretches are collapsed.
- **Restore this version** puts it back. The text it replaces is saved as a version first, so nothing is lost. (Stop sharing first, if the document is shared.)
- **Where it's kept.** A git repository in the library's hidden `.simplesaurus/history.git` folder, with the library as its working folder. It is not a `.git` folder, so it never clashes with a library that is inside a git repository of your own. The trash and hidden files aren't part of it. No git installation is needed.
- **Settings → History & sync → Keep version history** turns it off.

### 16.2 Syncing with a remote

**Settings → History & sync → Sync with** takes the address of a git remote: a private GitHub or GitLab repository, a git server of your own, or a folder (on a USB drive or a network share). With one set, Simplesaurus syncs a minute after changes and every five minutes; **Sync now** syncs straight away.

- **Several computers.** Give each the same remote. A computer with no history yet takes the library from the remote; documents already in its folder are kept beside it.
- **Working offline.** Edit on any computer without a connection; the next sync merges the changes, document by document.
  - **Changes to different parts of a document combine.**
  - **The same lines changed on two computers:** this computer's text stays, and the other computer's change appears as a suggested edit (red and green), so nothing is lost. A bar above the document says so; **Resolve…** opens the conflict editor (section 17, **Clashes**).
  - **A document deleted on one computer but edited on the other is kept.**
- **Safe while you type.** If a document changes during a sync, the sync stops before touching anything and tries again a little later.
- **A Simplesaurus Server as the remote.** Connected to one (section 17), **Use the server** makes it the remote: your library's history is kept on it, privately, signed in with your access key (sent with each sync; never stored in the address).
- **Sign-in.** Syncing runs this computer's `git` program (which must be installed), with the sign-in it already has for the remote: an SSH key, or `gh auth login` for GitHub. Simplesaurus never asks for or stores a password.
- **Messages.** Simplesaurus says when documents came in from another computer, or when overlapping edits became suggestions, and says once if a sync fails.

## 17. Working with your organisation

A **Simplesaurus Server** holds organisations. Each has one **shared folder**, which every member has in their own library and Simplesaurus keeps in sync. Everyone in the organisation gets what you write in it. Documents outside it stay yours.

- **Connecting.** Your organisation's admin gives you the server's address and your access key. Enter both in **Settings → Organisation** and press **Connect**. The shared folder appears on the home page as a tab with the organisation's name and a people icon. **Disconnect** stops syncing; the documents stay with you, as your own.
- **Roles.** Each member **can edit**, **can suggest** (their changes are suggestions, and they can't switch to editing) or **can view** (read only), as the admin sets. Settings shows yours; in a document, a badge beside its name says when you suggest or view.
- **Syncing.** The folder syncs every minute and after each change, through the server. **Settings → Organisation** shows when it last did; **Sync now** does it straight away.
- **Editing together.** Open a document in the shared folder while others have it open, and you edit it together: everyone's changes appear as they type, with names beside cursors and initials in the top bar. Each person's Simplesaurus saves its own copy.
- **Offline.** Everything works without the server: you edit your copy, and it syncs when the server is back (**Settings → Organisation** says "Offline"). Opening a document that others are editing live, after editing it offline, merges your changes in.
- **Moving documents in and out.** Dragging a document onto the shared folder's tab shares it with everyone; moving one out, or to the trash, removes it from everyone's folder. Simplesaurus asks first. A document removed stays in the folder's history.
- **Clashes.** When two people changed the same lines while apart (offline, or between syncs), nothing is lost: your text stays, the other person's shows as suggestions, and a bar above the document says “Sam's changes overlap yours in 2 places”. **Resolve…** opens the conflict editor: for each place, the text before either change, yours and theirs side by side, with **Keep mine**, **Keep Sam's**, **Keep both** and **Edit…** to write what it should say. Each choice goes into the document at once. A place already sorted out by hand is left as it is.
- **History.** The shared folder has its own version history, apart from your library's (in `.simplesaurus/org.git`); **Version history…** works the same.
- **Administering.** An admin sees **Administer…** in **Settings → Organisation**: the server's health and storage, its organisations (server admins only, who can add them), members (add one, and give them the access key shown once; change roles and admins; make a new key; remove), and the documents open live, which can be closed. Admins see names, sizes and dates, never what documents say or their titles.
- **Running a server.** One small program, for any number of organisations. See `server/README.md` in Simplesaurus's source.

## 18. Settings

Settings are saved in `~/.config/simplesaurus/config.json` (on Linux; the platform's configuration folder elsewhere).

| Section | Setting | Values |
| --- | --- | --- |
| General | Documents folder | Any folder |
| General | Theme | System, Light, Dark |
| General | Document font | Sans, Serif |
| General | Text size | Small (0.875×), Default, Large (1.125×), Larger (1.25×) |
| Writing | Check spelling and grammar | On, off |
| Writing | Complete words as you type | On, off (section 11) |
| Writing | English | British, American, Australian, Canadian |
| Writing | Dictionary | Words never marked as misspelt |
| Citations | Citation style | See section 7 |
| Citations | Look up URLs with Citoid | On, off |
| History & sync | Keep version history | On, off (section 16) |
| History & sync | Sync with | A git remote, or none (section 16.2) |
| Sharing | Your name | Shown to people you work with, and on versions in the history |
| Organisation | Server, Your organisation | The server's address and your access key; your organisation, role and how the shared folder syncs (section 17) |
| Local AI | Text prediction, Citation prediction, Source evaluator | Download the model, then on or off (section 19) |
| Local AI | Source evaluator: use the larger model | On, off (needs the 4.7 GB model) |
| Claude | Connect to Claude | Checks that the `simplesaurus` command runs as an agent would run it (installing it in `~/.local/bin` if it's missing; it needs Node.js) and sees this library, then installs the Simplesaurus skill in `~/.claude/skills/simplesaurus/` (a different older copy is kept as `SKILL.md.bak`) |
| Claude | Copy skill | Copies the skill's text, for a Claude project or another agent |

The same file also holds your dictionary, the home-page ordering and when each document was last opened.

## 19. Local AI tools

**Settings → Local AI** has writing tools that run small language models on this computer. Nothing you write or read is sent anywhere by them. Each tool needs its model downloaded once, and each can be turned on or off. Downloads can be paused and resume where they stopped. Models (Qwen2.5, Apache 2.0, from Hugging Face) are kept in Simplesaurus's data folder (`~/.local/share/simplesaurus/models` on Linux), not in your library, so they're never synced or put in version history. **Delete** removes one.

| Tool | Model | What it does |
| --- | --- | --- |
| Text prediction | Qwen2.5 0.5B (491 MB) | When you pause, suggests the next few words in grey, from the text before the cursor. **Tab** takes them; typing carries on as normal. It only shows a guess it's fairly sure of, and nothing in headings, code or links. |
| Citation prediction | Qwen2.5 1.5B (1.1 GB) | Adds the model's judgement to **Check claims** (section 7.2): it also flags sentences that state a fact needing a source but don't match the rules ("Remote work increases productivity"). Sentences about your own work are still left alone. While it reads them, the bar at the bottom shows a progress bar and "Checking 12 of 40 sentences", with how many it has found so far; "No claims without a source found" appears only once it has finished. |
| Source evaluator | Qwen2.5 1.5B (shared with citation prediction), or 7B (4.7 GB) for more accuracy | **Check for AI writing** in the citation window (adding or editing; it turns the tool on if its model is downloaded, or offers to download it) and at the top of the source panel: how much of the source's text reads like AI-generated writing. |

**The source evaluator** uses Fast-DetectGPT (Bao et al., 2024). It measures how much more predictable each word of the text is than the model expects; AI-written text is unusually predictable. It reads up to about 1,500 words and needs at least 150. The result is one of:
- **Reads like typical human writing** (score below 0);
- **Some of this reads like AI-generated text** (0 to 1);
- **Much of this reads like AI-generated text** (1 or more).

It also shows the passages that scored highest. The result is remembered on this computer, so the source shows it next time.

Treat it as a warning sign to look closer, never as proof. Detectors misjudge some human writing, especially by non-native English writers and very formulaic text, and AI text that has been edited can pass as human. Weigh it alongside who published the source and whether its claims check out.

Speed, on a laptop without a graphics card: a phrase in under a second or two, a sentence's citation check in about half a second, and a source in a few seconds with the 1.5B model (much longer with the 7B).

## 20. The file format

| In the file | Meaning | Where |
| --- | --- | --- |
| `[^key]` / `[^key]: …` | Citation and its reference | Inline / end of document |
| `<!--cite: narrative-->` | The preceding citation is narrative | Inline |
| `Figure 2<!--fig: ID-->` | A reference to a figure | Inline |
| `<!-- simplesaurus:figure ID source=KEY [adapted] original=URL -->` | A figure's details: its source's reference key, and the image's original address | Own line, after the figure's caption |
| `<mark>…</mark>` | Highlight (from other editors; kept unchanged) | Inline |
| `<!--note: …-->…<!--/note-->` | Note on the enclosed text | Inline |
| `<!--add: …-->` | Suggested insertion | Inline |
| `<!--del-->…<!--/del-->` | Suggested deletion | Inline |
| `<!-- simplesaurus:diagram KIND HASH rN` … `-->` | Diagram source; `HASH` links it to its drawing, `rN` is the version of the drawing code that made it (none means 1) | Own line, end of file |
| `<!-- simplesaurus:archive` … `-->` | Archived copies, one `address archived-address` pair per line | Own line, end of file |
| `<!-- simplesaurus:layout NAME -->` | Page layout | Own line, end of file |

Hidden blocks are recognised only when the comment starts a line, so an example written in inline code (as in this table) is never taken for one.

## 21. Keyboard shortcuts

| Keys | Action |
| --- | --- |
| Ctrl+N | New document |
| Ctrl+S | Save now |
| Ctrl+W | Back to the home page |
| Ctrl+, | Settings |
| Ctrl+Shift+E | Export |
| Ctrl+Shift+C | Word count |
| F1 | This documentation |
| Ctrl+F | Find |
| Ctrl+H (or Ctrl+Alt+F) | Find and replace |
| Tab | Take the suggested end of a word |
| Ctrl+B / Ctrl+I | Bold / italic |
| Ctrl+Alt+M | Add a note |
| Ctrl+Z / Ctrl+Shift+Z | Undo / redo |
| / | Block menu |
| : | Emoji |
| [^ | Cite |
| → at the end of formatted text | Leave the formatting |
| Enter, Tab, Shift+Tab, Ctrl+Enter | Table navigation (section 4.2) |
| Escape | Close a menu, card or dialog |

## 22. The `simplesaurus` command

`simplesaurus` creates and edits documents in the library from a terminal, a script or an AI agent. It writes the same files the app writes, and the app shows changes as they happen. Run `simplesaurus help` for a summary.

### 22.1 Conventions

- **`<doc>`** is a document's id (`my-report.md`), its name without `.md`, its title, or a path to a file in the library.
- **Text input** comes from standard input, or from `--file F` where shown.
- **Output:** results go to standard output; messages and previews to standard error. Errors print `simplesaurus: …` and exit with status 1.
- **Library:** the same as the app's, read from `$XDG_CONFIG_HOME/simplesaurus/config.json` (default `~/.config`).
- **Installing:** `npm run install:cli` in the Simplesaurus project builds the command and installs it as `~/.local/bin/simplesaurus`.

### 22.2 Documents

| Command | Does |
| --- | --- |
| `simplesaurus path` | Print the library folder. |
| `simplesaurus list [--templates] [--json]` | List documents, newest first: id and title, tab-separated, or JSON. |
| `simplesaurus folders` | List the library's folders, parents first. |
| `simplesaurus move <doc> --to <folder>` | Move a document into a folder (`""` for the top of the library); prints its new id. |
| `simplesaurus templates` | List templates by name (as `new --template` takes it), each with what it is for. |
| `simplesaurus read <doc>` | Print the document's Markdown. |
| `simplesaurus new [--title T] [--template NAME] [--folder F] [--stdin]` | Create a document and print its id. `--folder` makes it in that folder (created if needed); `--stdin` takes the body from standard input. |
| `simplesaurus write <doc> [--file F]` | Replace the whole text. Prints the id, which changes if the title did. |
| `simplesaurus append <doc> [--file F]` | Add Markdown to the end of the body (before the hidden blocks). |
| `simplesaurus open <doc>` | Show the document in the app, by writing `.simplesaurus-open`, and say whether it is on screen. If the app isn't running it says so (exit status 2), and the document opens on the app's next start. |
| `simplesaurus delete <doc>` | Move the document to `.trash/`. |
| `simplesaurus export <doc> [--style S]` | Print clean Markdown, as in section 14. `S` is `apa`, `harvard`, `chicago`, `mla`, `ieee` or `numbers`. |
| `simplesaurus layout <doc> [NAME]` | Print the layout, or set it: `page`, `full`, `a4`, `a4-landscape`, `a4-book`. |

### 22.3 Long documents

| Command | Does |
| --- | --- |
| `simplesaurus outline <doc>` | Headings with word counts. |
| `simplesaurus section <doc> "Heading"` | Print one section: the heading and everything up to the next heading of the same or higher level. |
| `simplesaurus section <doc> "Heading" --write [--file F]` | Replace a section's content. The text is the section's body; if it starts with the same heading, that line is dropped. |
| `simplesaurus section <doc> "Heading" --append [--file F]` | Add to the end of a section. |
| `simplesaurus section <doc> "New heading" --create [--after "Heading"] [--level N]` | Add a section (its body from standard input): after that section and its subsections, at the same level; without `--after`, at the end as a level-2 section. |
| `simplesaurus replace <doc> --old "text" --new "text"` | Change wording directly (not as a suggestion). The old text must occur exactly once; citations and hidden comments are kept. |
| `simplesaurus pages <doc> [--json]` | Where each page starts, as the app lays the document out on screen: the line in the file, what's there (a heading, a paragraph, row N of a table, item N of a list, line N of a diagram), the section, and pages that end early. The app records the layout whenever it lays the document out (in the library's hidden `.simplesaurus-pages` folder); if the document changed since, the command waits briefly for the app, and otherwise asks for `simplesaurus open <doc>` first. Change the layout with `simplesaurus layout`. |
| `simplesaurus check <doc>` | List what keeps the document from being finished. Exit status 1 if anything is found. |

`check` reports: a missing title; `[NEEDS INPUT: …]` markers; placeholders (`<topic>`, `<title>`, `{{date}}`, `DM-NNNN`, `TODO`, `TBD`, lorem ipsum); lines left unchanged from the template; empty sections (a section holding only writing guidance is empty) and empty list items; citations without references, references never cited, and empty references; diagrams whose source no longer draws completely.

### 22.4 Diagrams

| Command | Does |
| --- | --- |
| `simplesaurus diagram KIND [--file F] [--into <doc> [--section "Heading"]]` | Draw a diagram from source (section 9). Prints the Markdown: the drawing and its hidden source. With `--into`, appends it to the document, or with `--section`, to the end of that section. |
| `simplesaurus diagram tree --from-folder DIR [--depth N] [--hidden] [--into <doc>]` | A tree of a folder: folders first, `.gitignore` respected; `--hidden` includes hidden files. |
| `simplesaurus diagram --redraw <doc> [--force]` | Redraw a document's diagrams from their sources. Drawings made by an older version of Simplesaurus are redrawn; hand-edited ones only with `--force`. |
| `simplesaurus diagram --help` | Source syntax and an example for every kind. |

The drawing is identical to the app's, and can be edited in the app afterwards.

### 22.5 Sources and citations

The command lets agents cite sources, with two safeguards: a source can only be cited after **all** of it has been read, and every citation needs a **quote** from the source that supports it.

| Command | Does |
| --- | --- |
| `simplesaurus source add <url\|doi> [--no-citoid] [--for <doc>]` | Fetch a web page or DOI, keep its text and reference details, and print a source id. `--no-citoid` skips Citoid. `--for` lists the source under a document. |
| `simplesaurus source add <file> [--lines A-B[,C-D…]] [--author NAME]` | A local file, or lines of it (also written `file:A-B` or `file#LA-LB`). Several ranges, separated by commas, make one source each. A range past the end of the file is shortened, with a notice. |
| `simplesaurus source add <url> --private (--stdin \| --file F) [--title T] [--author A] [--date YYYY]` | An internal record (Jira issue, Confluence page, private page): its text is given rather than fetched, and its address never goes to any service. The entry reads `Owner (Year). *DM-5068: title* [Jira issue]. <link>`. A Jira issue's JSON (as its REST API returns it) is read as it is: summary, status, description and comments, word for word. Adding an internal address without `--private` is refused with this suggestion. |
| `simplesaurus source add <repo> --commit <sha>` | A commit: its message and the files it changed (for a merge, against its first parent), with a link to the commit on the repository's host. |
| `simplesaurus source read <id> [<id> …] [--page N]` | Print sources' text, one page at a time. With several ids, page 1 of each. |
| `simplesaurus source read <id> --find "text"` | Print the page that contains the text (case and spacing ignored). Citing still needs the full receipt. |
| `simplesaurus source list [--doc <doc>]` | Sources fetched so far, marking those not yet read in full; with `--doc`, only those added for or cited in that document. |
| `simplesaurus cite <id> --into <doc> --after "text" --quote "…" --receipt R [--narrative]` | Cite the source in the document right after `text`. |
| `simplesaurus archive <url> --into <doc> [--confirm-public]` | Archive a page and record the copy in the document (section 12). |
| `simplesaurus figure add <id> --image N --caption "…" --into <doc> [--section "Heading" \| --after "text"] [--adapted]` | Add image N of a source (its `⟦image N⟧` marker) as a figure, crediting and citing the source. Needs the source read in full, like `cite`. |
| `simplesaurus figure list <doc>` | Figures, their numbers and ids. In text written with the command, `[[fig:ID]]` becomes "Figure N". |

**Receipts (proof of reading).** A source's text is split into pages of up to 12,000 characters. Receipt parts (two per page, at least four in all, each four hex digits) are spread through the pages, for example `⟦receipt part 3 of 6: 9f2c⟧`. They are derived from a random salt kept with the source, so they can't be worked out without reading it. The first citation of a source needs `--receipt` with every part in order, joined by `-`. Later citations of the same source don't.

**Quotes.** `--quote` must appear in the source after both are normalised: Unicode-normalised (NFKC), lower-cased, curly quotes and dashes made plain, and whitespace collapsed. For a web page or document the quote must be at least six words; for code and data files, a whole line or at least 12 non-space characters, and line numbers copied from `source read` are ignored.

**Placement.** When text isn't found, the error shows the nearest text in the document (usually the same words with Markdown formatting between them). `--after` is matched against the document's prose (not code blocks or comments), and the first match is used, so include enough of the sentence to be unambiguous. The citation goes after it, before any closing punctuation. The reference is added the first time a source is cited and reused afterwards. `--narrative` makes the citation narrative.

**Code sources** in a git repository are pinned to the repository's current commit. The reference reads: `Owner (Year). *path/to/file.py*, lines 120–148 [Source code]. git.example.com/group/repo, commit d091886ea7. <permalink>`

- **Owner** is the repository's owner or group from its `origin` remote, unless `--author` is given; **Year** is the commit's year.
- **The permalink** uses the host's format: GitHub `…/blob/COMMIT/path#L120-L148`, GitLab and most self-hosted forges `…/-/blob/COMMIT/path#L120-148`.
- **Uncommitted changes:** a file with uncommitted changes is marked "with uncommitted changes" and gets no permalink, since its lines don't exist at any commit.
- **Prose files** in a repository (`.md`, `.txt`, `.rst`, `.adoc`) are not labelled "[Source code]".
- **Files outside git** (benchmark output, notes, experiment results) are pinned by the SHA-256 of their contents instead of a commit: `Folder (2026). *~/bench/out.tsv*, lines 1–3 [Data]. Local file, modified 2026-11-17, SHA-256 `e7e791c3fb1b`.` Data files (`.txt`, `.log`, `.csv`, `.tsv`, `.json`, `.out`) are labelled "[Data]".
- **Crates in Cargo's registry** (`~/.cargo/registry/src/…/NAME-VERSION/…`) are cited as that crate version, with a link to the same lines on docs.rs.

**Storage.** Sources are kept in `$XDG_CACHE_HOME/simplesaurus/sources/` (default `~/.cache`), one JSON file per source.

### 22.6 Review

| Command | Does |
| --- | --- |
| `simplesaurus note <doc> --on "exact text" --text "the note"` | Add a note on the text. |
| `simplesaurus suggest <doc> --replace "old" --with "new"` | Suggest replacing text. |
| `simplesaurus suggest <doc> --delete "text"` | Suggest deleting text. |
| `simplesaurus suggest <doc> --after "text" --insert "new"` | Suggest inserting text. |

The target text is matched like `cite --after`: the first match in the prose is used. Notes and suggestions appear as cards in the app, to accept or reject there.

### 22.7 The Claude skill

`~/.claude/skills/simplesaurus/SKILL.md` teaches Claude to write documents with this command: plan, read sources in full, draft section by section, add diagrams, cite with quotes, run `check`, and open the result. Claude uses it for reports, summaries, notes and diagrams meant for you to read.

## 23. Window

Simplesaurus draws its own title bar: drag the bar to move the window, double-click it to maximise, and use the buttons at the right to minimise, maximise and close. The window has rounded corners, a shadow and an outline. While a dialog is open, the page behind it doesn't scroll.

## 24. Troubleshooting

| Problem | Cause and fix |
| --- | --- |
| A document is missing from the list | Only `.md` files at the top level of the library are listed. Check **Settings → General** points where you expect. |
| A citation is underlined in red | Its `[^key]: …` definition is missing or misspelt. |
| Archive says the link can't be archived | The link failed the public-link check (section 12.2); the dialog says which part. |
| A citation lookup returns only the address | Neither Citoid nor the page itself provided details. Edit the reference by hand. |
| A diagram says "edited by hand" | Its drawing differs from its source. Editing the diagram redraws it from the source. |
| Pages break in odd places | Breaks follow the rendered height, which depends on text size and font. A block taller than a page isn't split. |
| `simplesaurus open` does nothing | The app isn't running. The document opens on its next start. |
| `simplesaurus cite` says the receipt doesn't match | Read every page with `simplesaurus source read ID --page N` and join all the parts in order. |

<!-- simplesaurus:diagram layers bf85c2a4
Simplesaurus app and the simplesaurus command
Library folder: plain Markdown files
Any Markdown viewer or text editor
-->

<!-- simplesaurus:diagram tree ed42ac63
~/Simplesaurus/
  my-report.md
  notes.md
  Templates/
    spike-report.md
  .trash/
  .simplesaurus-open
-->

<!-- simplesaurus:diagram sequence 7bbcd3e4
Editor -> Editor: typing stops
Editor -> Backend: save_doc
Backend -> Disk: write, rename
Disk ..> Watcher: changed
Watcher ..> Editor: library-changed
-->

<!-- simplesaurus:diagram flow ab1c1eaf
Archive clicked -> Address check -> DNS check -> Anonymous fetch -> Share link?
Share link? -> Extra confirmation: yes
Share link? -> Show exact address: no
Extra confirmation -> Show exact address -> Send to the archive
-->
