# What's new in Simplesaurus

Each version's changes, newest first. Add a line under Unreleased with each
change people will notice; `npm run publish-release` makes it the next
version's (src/changelog.ts has the format). The app shows this file in
Settings → What's new, so write for the people using it: what they can do
now, in the app's words (STYLE.md: Words).

## Unreleased

- A new document you never type in isn't kept: go back to your documents, open another or close Simplesaurus and it is gone, where before every press of New left an untitled document behind. One you typed in, or that something else wrote to, stays.
- In Settings, a set of choices is no longer cut off at its end where the window is narrow (**Canadian**, the last kind of English): it goes under its name when there isn't room beside it.
- **Disable all AI**, the first thing in Settings → General, turns off everything in Simplesaurus that uses AI and hides its settings: the Local AI tools, the agent button, decisions and the AI use line, with the Local AI and Agents sections. **Enable AI** brings each back as you had it. Spelling, grammar and word completion never use AI and stay.
- The links in a contents list work: press one to go to its heading. Any other link to a heading of the same document (“Section 2.1”) goes there with Ctrl held, or from the address in the link's popup, which did nothing before.
- The agent button is no longer an empty button in a document's bar: it showed, with nothing in it, when no agent it can start was connected or the button was turned off in Settings, and in a narrow window, where the tools show their icons without their words. It now has an icon, and is hidden when it should be.
- The simplesaurus command can tell apart headings with the same words: name one by the heading above it (`"Editor > Its job"`), and when the words alone match several it lists each one that way.
- A document opens sooner when the pointer has rested on its card: its text is read while you decide to press. The same goes for a document's versions when the pointer rests on its ⋮ menu, and for showing an attached PDF or Word file when it rests on the attachments button.
- A new chart: the heatmap. Give it columns and rows of numbers and each number is a cell, darker the larger it is (░ ▒ ▓ █), with what each shade stands for listed under it. Like a line chart, its numbers are a table in the file: change one there, in any editor, and the heatmap is drawn again.
- A bar chart, line chart or heatmap can import its data: from a CSV or TSV file, or from a link to a Google Sheet (the whole tab, or a range of its cells such as A1:D12) or to a CSV file on the web. A chart whose data came from a link cites it: “Data from …” after its caption, or under the chart, with the link added to the references.
- **Settings → Developers**, for people working on Simplesaurus itself, all off unless turned on: beside each button, the layout event it sends and what that would change; and in the corner of the window the layout the app is in, the one before and the event between, what is being loaded, and how fast the app is drawing and its commands are answering.
- Settings is a tree, as in a code editor: Editor, Writing and Agents list their groups of settings under their name (Editor → Minimap), and **Search settings** finds a setting by any words of its name or description, wherever it is. The font, text size, minimap and figure previews moved from General to the new Editor section.
- New in Settings → Editor: the minimap on the left or the right, narrower or wider, without its marks, or fading out until you use it; line spacing and line width for the text on screen; and line numbers and wrapped lines in code blocks.

## 0.2.0 (2026-12-05)

- **Settings → Agents** connects more than Claude Code: Kiro, Codex, Gemini CLI, GitHub Copilot, Cursor, Windsurf, Cline, OpenCode and Amp get the Simplesaurus skill in their own skills folder, so they can write documents here with the `simplesaurus` command. Simplesaurus finds the ones on your computer (the welcome offers to connect them), and **Diagrams in chat** and `simplesaurus skill diagrams` cover every agent you've connected. Settings → Claude is now part of Agents.
- Numbered headings: **⋮ → Number headings** writes 1, 1.1, 2 into the headings and keeps them right as sections are added and moved. Type a number on a heading yourself and it is underlined: click it to number the rest. Nothing is stored: a document numbers its headings while the first one below its title starts with 1 and another has a number.
- **Settings → General → Sea theme** is a slider that puts the plesiosaur's sea around your documents. It starts at Off, which leaves Simplesaurus as it is. Each step adds more: the colour of water behind the pages, bubbles and seaweed, then light from the surface and fish, then plesiosaurs swimming past and bubbles where you click. Until the last step the sea stays beside your document and around the home page's thumbnails, never over them; the last step is too much. Your pages, exports and printing don't change.
- The agent button in a document's bar (when an agent is connected): **Request review** has the agent leave notes and suggested edits; **Address suggestions** has it deal with them, sent back to the Claude session that wrote the document when there is one. It can start Claude Code or Kiro (choose which in **Settings → Agents** when you have both); Kiro runs as a Simplesaurus agent that may only use the simplesaurus command and read files. A document an agent worked on ends with an AI use line citing each session, linked to it.
- A window asked for while another is open takes its place: Settings by its shortcut (Ctrl+,) over Export closes Export and opens Settings, where before one sat on the other. A question, the welcome and a window opened from another (the licences from Settings) are left as they are.
- Going back to your documents, or opening another, closes whatever was open over the document at the press: a window opened in the moment before the home page was ready is no longer closed with it.
- Leaving a document never waits and never asks about saving: the home page or the next document comes at once, and the document you left is saved behind it, tried again until it works (a message says so if a save fails, and when it is saved at last). A document left unsaved opens again as you left it. You are still asked before leaving a document whose file has gone, and before closing Simplesaurus while something still isn't saved.
- An export for a target without deep headings no longer loses a deep heading made only of stars when the export is exported again, and leaves out a deep heading with no words.
- Links between documents keep finding the right document in two more cases: a link to a document at the top of the library that is renamed to a name a nearer document has, and a link written as a path from the library's folder when another document is moved to that same path beside the linking one. Both become relative paths.
- In a flowchart or state diagram, the label of a box's arrow to itself is no longer drawn over the label of an arrow going back up from the same box.
- Resolving a clash after a sync no longer changes other suggestions in the document. A suggested deletion earlier in the text, and the next suggested replacement after it, could both come back altered.
- A change made to the open document from outside the app (by Claude, another editor or sync) while you were typing and a save was slow could be taken in, shown, and then left out of the file by the next save. It now stays in the file.
- A folder can sync with a git location of its own: **Sync location…** in the folder tab's ⋯ menu, or **Add a folder…** in Settings → History & sync, which now lists every location with its own **Sync now** and status. The folder syncs there and nowhere else, keeps its location when renamed or moved, and its tab shows a cloud. Two folders, or a folder and the library, can't share one address, and a folder that already has documents won't start syncing with a location that holds different ones (it says what the location holds instead of merging the two).
- **Disable Cloud Sync**: a document (its ⋮ menu on the home page) or a folder (its tab's ⋯ menu) can be left out of sync, so it is never sent to the remote. Its images and attachments stay with it, it keeps its version history here, and a sync never writes over it. A new title, a move or a rename doesn't put it back into sync. Something already synced leaves the remote's newest version; earlier versions there still hold it. It is marked wherever you see it: a cloud with a line through it on the folder's tab (and the folders inside it), and **Not synced** on the document's card and beside its title while it is open. **Enable Cloud Sync** puts it back. `simplesaurus sync <doc> off` does the same from the command line.
- Links to a heading keep working when its number changes, from other documents too, and in an exported web page or PDF a section reference and the contents list go to their headings.
- A contents list: **⋮ → Insert contents list** adds a list of links to the headings, rebuilt as they change. A heading that reads **Contents** is underlined: click it to add the list under it.
- Tables, equations and theorems can be numbered and referred to, as figures are: **Table with a caption**, **Numbered equation**, **Theorem**, **Lemma**, **Definition** and the rest, and **Proof**, in the `/` menu's Numbered group. Type `[^` to refer to one, or to a section: "Table 2", "Equation 1", "Section 2.1" stay right as things move. The file stays plain Markdown.
- `simplesaurus refs`, `simplesaurus headings` and `simplesaurus contents` do the same from the command line, and `check` reports a reference that points at nothing.
- Figure numbers and references written inside code are left as they are (a save renumbered them).
- On Linux, when the computer runs out of memory and the window goes blank (nothing to see, and no way to close it), Simplesaurus loads the window again. If it can't, the window gets the system's title bar so it can be closed.
- Claude can cite PDFs: `simplesaurus source add` reads a PDF on this computer or at a web address, page by page (it said PDFs couldn't be read, and took a PDF file for code). A PDF of scanned pages has no text to read, and it says so.
- Markdown files opened from the file manager (a double click, Open with) open where they are instead of being copied into your library, and are listed in a new **Other files** tab on the home page. They're saved in place, under their own name, with no version history.
- A code block written out as text (a line of ``` or ```python, some lines, a closing ```) has its opening backticks underlined: click them to make it a real code block. Nothing changes until you do.
- Export for Slack: Markdown to paste into a Slack message, which Slack formats (a table becomes a real table). References are a list, tick boxes are ☐ and ☑, maths is code and images are links. Also `simplesaurus export <doc> --for slack`.
- A diff in a code block (language `diff`) shows its added lines in green and its removed lines in red.
- `simplesaurus search <words>` lists the documents with a line holding every word, and where. The skill tells Claude to look in the library first (a codebase guide, earlier decisions, earlier reports) and gives it the commands used most, so it needn't read the whole help each time.
- A document name the command doesn't know says which documents were probably meant.
- Archive all sources, in the citations list: saves a public copy of every web source on the Internet Archive after you confirm the list once. Sources that don't look public are left out and named. Archived sources show the date of their copy.
- The citations list and version history can be made wider or narrower by dragging their left edge, as an open source can. The width is remembered.
- A folder tab's ⋯ opens its menu (rename, delete). Pressing it chose the tab again instead, so nothing happened.
- Codebase guides: ask Claude for a report or guide to a codebase and it writes one that teaches the code's architecture to someone who has never seen it, and maps where every piece is written, with each claim linked to the exact lines. A new Codebase guide template starts one, and Check lists what a guide still lacks: codemap rows with no code, names a diagram uses before they are explained, and questions with no answer.
- The simplesaurus command keeps the whole value of a flag written `--quote=…` when the value itself contains “=”, as code usually does (it was cut off at the first one).
- Two new kinds of diagram: **Progress**, a bar for each thing being done, each out of its own total (`Build: 7/10 tasks` or `Test: 25%`), with the value under its bar; and **Timeline across**, events left to right along a line, the date above and the event under it; add `now: 2.4` and the line is solid up to where you are (40% of the way from the 2nd event to the 3rd) and dotted after. Both are saved as their drawing alone, so a value or event changed in another editor is drawn again.
- Flowcharts no longer show connections that don't exist: a box with several arrows enters a box it shares with others by an arrow of its own, so its line never joins theirs, and where lines cross, one is drawn over the other rather than joined. Rewriting a section that held a diagram no longer leaves the old diagram's source behind.
- Archiving a link now points the link (and its reference entry) at the archived copy, so it works in other editors and in exports. Simplesaurus still offers the current page beside it.
- Trees, layers, timelines and sequence diagrams are saved as their drawing alone, which Simplesaurus reads back, so they can be changed in other editors too. Flowcharts and state diagrams keep their hidden source for now.
- Suggested edits and notes are saved as short quotes after their paragraph, saying in words what to change (“fast and cheap” → “fast, but costs more at scale”), so they read and can be acted on in any editor. Simplesaurus still shows them as tracked changes; one whose words it can't find once only is marked, never placed on a guess.
- Charts have nothing hidden, so other Markdown editors can change them: a bar chart is its drawing, with each value written beside its bar, and a line chart's numbers are a table, in an Appendix: Data for figures when it is a numbered figure. Change a value anywhere and the chart is redrawn.
- References to figures are saved as ordinary links, so “Figure 2” reads and links the same in other Markdown editors.
- The AI use line says what the agent did rather than guessing how much, names the model (Claude Opus 5.5, or a subagent's), and cites each Claude session as an ordinary reference in APA's form for AI models, so it follows your citation style. Write your own statement after its first sentence (how you used the agent, that you checked its work): it is kept. Turn on Settings → Agents → Ask for my AI statement and Check lists the document until you have written it.
- The simplesaurus command can rename something everywhere, diagrams included (replace --all), make several changes at once or none (replace --from-file), put a diagram after a given paragraph (diagram --after), and redraw a diagram whose drawing was changed outside Simplesaurus.
- The minimap is quieter: soft lines for text, a short coloured mark for each heading and light tints for figures, tables and code, with the section under the pointer named beside it. Main section titles show in it too; turn them off in Settings → General. A document with pages shows them as pages in the minimap, side by side for two-page view, which no longer puts the minimap over the right-hand page.
- Connecting Claude Code finds the simplesaurus command, and the agent button finds Claude Code, when your shell adds their folder to the PATH in ~/.zshrc (it said the command wasn't found).
- Settings → Agents can turn off each agent feature: the agent button, decisions and the AI use line. Settings → General → Preview figures turns off figure previews.
- Decisions: when an agent plans software for you, it puts each big choice to you as a box of options, each with a diagram and what it would cost. Choose one, say why if you like, and the agent carries on from your choice; the others fold away and you can change your mind. Each option starts with a band showing its letter and a Choose button. A decision is written as plain Markdown other editors can answer: a heading for the decision and for each option, and a list of boxes to tick at the end (tick one in Obsidian, on GitHub or anywhere else to choose it). A new Architecture plan template starts a plan this way.
- Rest the pointer on a reference to a figure ("Figure 2") to see the figure and its caption, with Go to figure to scroll to it.

## 0.1.1 (2026-11-29)

- Documents saved by Notepad and other Windows programs now show their title, not "# Title".
- On Windows, opening a source beside a document no longer freezes Simplesaurus, updating no longer closes it without saving, and syncing and Local AI no longer open console windows.
- On a Mac, opening a Markdown file with Simplesaurus from Finder opens it.
- On Windows and on a Mac, documents Claude writes appear in the app: the simplesaurus command now uses the same library and settings as the app.
- What you type while Claude edits the same document is no longer lost.
- Working together in an organisation's folder: opening a document first no longer puts an older text back over a colleague's, and a change where one person deleted a paragraph another edited is offered for resolving.
- The simplesaurus command keeps a reference list whose entries are one line apart.
- A long document says Opening… until it can be typed in.
- Exports look better. PDF and HTML: task lists show their boxes, tables keep their column alignment and never cut a heading in two, diagrams' lines join, long code wraps instead of shrinking and carries on over the page, a figure stays in its own section, and ==highlight== is highlighted. Word: maths is real equations, prices are no longer taken for maths, and tables are lighter with columns sized to what they hold.
- Exports of Obsidian notes: a callout is a titled box, not its [!note] marker. A picture among words stays in its line, a tall one fits the page with its caption, and citing a source twice in a Word file no longer leaves an empty footnote.
- Simplesaurus says when version history couldn't keep a version, and when it can't watch your library's folder.
- Version history and sync work in a library on a USB stick, SD card or other drive formatted exFAT.
- Cite a doi.org link and the paper's details are filled in, as for the DOI on its own.
- Ctrl+Shift+E opens Export without also making the selected text code.
- A new folder's name works on every system: names Windows can't hold (ending in a dot, with a colon, CON…) are refused.

## 0.1.0 (2026-11-29)

- The first release of Simplesaurus: documents are plain Markdown files in a folder of your choosing, shown as you write.
- Cite web pages and papers, with the reference list written for you.
- Diagrams, maths, figures and tables, and export to PDF, Word, HTML and Markdown.
- Version history for every document, and sync with a git remote to back up the library and keep it the same on every computer.
- Writing tools that run on this computer: spelling and grammar, word completion, and Local AI.
- Claude can write documents in your library: Settings → Claude.
- Simplesaurus updates itself: Settings → Updates.
