# What's new in Simplesaurus

Each version's changes, newest first. Add a line under Unreleased with each
change people will notice; `npm run publish-release` makes it the next
version's (src/changelog.ts has the format). The app shows this file in
Settings → What's new, so write for the people using it: what they can do
now, in the app's words (STYLE.md: Words).

## Unreleased

- Documents saved by Notepad and other Windows programs now show their title, not "# Title".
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
