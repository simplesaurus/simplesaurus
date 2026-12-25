// `simplesaurus`: use Simplesaurus from the command line, so agents (and scripts)
// can make the same documents a person makes in the app. The app watches
// its library folder, so changes appear in its window straight away.
//
// Run `simplesaurus help` for the commands.

import { addonBlocksIn, artOf, drawBlocks, fenced } from "../src/addons/file-form";
import { pictureSize, placeBlocks } from "../src/addons/export-blocks";
import { addContents, removeContents, anchorChanges, bare, contentsHeading, headingsIn, outline as headingOutline, plainHeading, renumberHeadings, sectionText } from "../src/headings";
import { PREFIX, readNumbered } from "../src/numbered";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ignore from "ignore";
import { KINDS, diagramWarnings, type DiagramKind } from "../src/diagrams/render";
import { jiraText } from "./jira";
import { carryImages, tidyImages } from "./images";
import { moveDocument } from "./move";
import { decodeText, likeFile, plainText, questionMarksForLetters } from "./text-file";
import { Changed, moveToTrash, sideFilesMoved, writeWhole } from "./files";
import { configRoot, documentsRoot } from "./paths";
import { libraryIds, openRanges, orgFolder, reanchorLibrary, relinkLibrary, titled, type Titles } from "./links";
import { Flags, helpFor, pageOf, wrongFlags } from "./args";
import { brokenLinks, byFolder, excerpt, nearestDocs, searchLibrary } from "./find";
import { anyFolder, inChosen, type FolderChoice } from "../src/search-folders";
import { checkAddress, checkPublic, isDocumentLink, isPrivate, workspace } from "./public-check";
import dns from "node:dns/promises";
import { diagramCaption, dropDeletedFigures, entryTitle, figureId, figureIds, figureMarkdown, figuresIn, rawArchived, readFigures, tieFigure } from "../src/figures";
import { hash as diagramHash } from "../src/diagrams/format";
import { commitRef, codeEntry, codeRef, numbered, parseRef, permalink } from "./code-source";
import { pinOrgVersion } from "./org-source";
import { isPdf, pdfText, pdfWords } from "./pdf";
import { ORG_KIND, orgCitation, orgText } from "../src/org-cite";
import { keepSourceDetails } from "../src/format/source-details";
import { type SourceImage, addSourceFrom, checkQuote, checkReceipt, htmlToText, listSources, loadSource, sourcePages, renderPage, saveSource, type Source } from "./sources";
import { STYLES, isAuthorDate, type CitationStyle } from "../src/citestyle";
import { TARGETS, compatFor, type Target } from "../src/format/targets";
import { wideTableProblem, wideTables } from "../src/format/wide-tables";
import { plainArt } from "../src/diagrams/ascii";
import { compareArt, compareWarnings } from "../src/diagrams/compare";
import { strWidth } from "../src/diagrams/canvas";
import { chartsIn, hasTable, redrawCharts } from "../src/diagrams/chart-file";
import { diagramSkillOn, setDiagramSkill } from "./skills";
import { markdownToWord } from "../src/word";
import { Unavailable, claimChances, evaluateText, evaluationText } from "./local-ai";
import { LAYOUTS, isLayout, setDefaultLayout, keepHere, keptHere, layoutBlock, metaBlocks, parseAttachments, parseLayout, readMeta, setMeta, splitFrontMatter, withoutFrontMatter } from "../src/format/meta";
import { withoutInk, wordsIn } from "../src/format/words";
import { sessionUrl } from "../src/format/ai-use";
import { writingModel } from "./ai-session";
import { describeItem, resolveNote, reviewItems, settleSuggestion } from "./review";
import { reviewIn, reviewOut } from "../src/review/file-form";
import { decide, decisionMarkdown, parseDecisions, parseOptionsText, reopen, upgradeDecisions, type Decision } from "../src/decisions/format";
import {
  TREE_SKIP, deleteSection, dropOrphanSources, recordAiUse, replaceAll, replaceMany, createSection, keepFrontMatter, insertAfterParagraph, redrawDiagrams, addNote, checkDocument, entries, replaceText, citedKey, findHeading, outline, readSection, writeSection, appendBlock, archiveMap, citeAfter, diagramBlock, entryText, exportMarkdown, exportSources,
  freeKey, freeName, namedForTitle, keyForUrl, markNotClaim, modelClaims, notClaimHint, sentencesForModel, normalise, setArchive, setEntry, slugify, suggestEdit, suggestInsert, titleOf,
  type Citation,
} from "./core";
import { askApp, type Synced } from "./ask";
import { syncSummary } from "../src/sync-summary";
import { exportDrawings, findAddons, run as runAddon, render as renderAddon, skillText as addonSkill, withAddon } from "./addons";

const HELP = `simplesaurus — create and edit Simplesaurus documents from the command line.

Documents are Markdown files in the Simplesaurus library folder. The app watches
that folder: whatever you write shows up in its window straight away.

A <doc> is a document's id ("my-report.md"), its name without ".md", its
title, or a path to its file. The path of a Markdown file that isn't in the
library works too: it is read and changed where it is and keeps its name.
(Not for move, delete, open, share or sync, which are the library's.)

DOCUMENTS
  simplesaurus path                         Print the library folder
  simplesaurus list [--folder F]… [--not-folder F]… [--sort modified|title|words]
      [--limit N] [--page N] [--templates] [--json]
                                         List documents, newest first: id, title, the day
                                         it last changed and its length
  simplesaurus home --json                  The library at a glance, for an editor's home
                                         page: each document with its open notes,
                                         suggestions and decisions, the folders, and
                                         the files opened from outside the library
  simplesaurus templates                    List templates, each with what it is for
  simplesaurus search <words> [--folder F]… [--not-folder F]… [--whole-words]
      [--sort best|modified|title|words] [--limit N] [--page N] [--json]
                                         Which documents say something, and where:
                                         those with every word (any order, capitals
                                         ignored; '"in quotes"' as a phrase), best
                                         first, with the first lines found, their
                                         numbers and the heading each is under (for
                                         section). 20 to a page; the folders with the
                                         most are listed at the end. --json: them all.
                                         Look here before writing: the library may
                                         already hold a plan, guide or decision
  simplesaurus read <doc>                   Print a document's Markdown
  simplesaurus folders [--depth N] [--json]  List the library's folders. --depth 1: only the
                                         top ones, with how many documents are in each
  simplesaurus folder new <path>            Make a folder ("Clients/Acme": parents too);
                                         prints its path
  simplesaurus folder rename <path> <name>  Rename a folder (its last part); prints its
                                         new path
  simplesaurus folder move <path> --to <folder>  Move a folder into another ("" for the
                                         library itself), with everything in it; prints
                                         its new path
  simplesaurus move <doc> --to <folder>     Move a document into a folder ("" for the
                                         library itself); prints its new id
      Links to a document ([[Name]], [text](path/Name.md)) are kept working when
      its path changes (move, folder rename, a new title renaming the file);
      the documents whose links changed are listed on stderr.
  simplesaurus new [--title T] [--template NAME] [--folder F] [--stdin | --file F]
                                         Create a document; prints its id.
                                         --stdin: body from standard input
                                         (Windows PowerShell 5.1 turns letters
                                         outside ASCII into "?" when it pipes: use
                                         --file there, or first run
                                         $OutputEncoding = [Text.UTF8Encoding]::new($false))
  simplesaurus write <doc> [--file F]       Replace a document's text (stdin or --file);
                                         prints its id (renamed to match a new title).
                                         Front matter (---) at the top is kept unless
                                         the new text has its own
  simplesaurus append <doc> [--file F]      Add Markdown to the end of the body
  simplesaurus open <doc>                   Show the document in the Simplesaurus window;
                                         says whether it is on screen (exit 2 if
                                         the app isn't running)
  simplesaurus share <doc>                  Show the document in Simplesaurus with its Share
                                         window open, where the user chooses who may
                                         view, suggest or edit and starts sharing
                                         (exit 2 if the app isn't running)
  simplesaurus delete <doc>                 Move a document to the library's .trash
  simplesaurus export <doc> [--style S] [--for T] [--pandoc] [--bibliography F] [--ascii] [--underlined] [--no-addon-links] [--format docx --out F]
                                         Clean Markdown for other tools: no
                                         Simplesaurus metadata, in-text citations.
                                         Add-ons' blocks as web links to their
                                         pictures where the add-on has one, else
                                         their text (--no-addon-links: text)
                                         --format docx --out F: a Word file at F
                                         (citations as footnotes, images embedded,
                                         add-ons' blocks as pictures)
                                         --pandoc: figures in Quarto's cross-
                                         reference form: ![caption](image){#fig-id},
                                         a diagram in a ::: {#fig-id} div, and
                                         references as @fig-id (Quarto numbers
                                         them); citations as [@key], with their
                                         sources in the front matter
                                         --bibliography F: the sources in a file
                                         of their own, F.bib (BibTeX) or F.json
                                         (CSL JSON), named in the front matter
                                         --ascii: diagrams drawn with . ' - | >,
                                         which line up in Confluence's code font.
                                         --underlined: # and ## headings as a line
                                         of text with a row of = or - under it.
                                         --for: what the Markdown is for, as the
                                         Export window's For: ${TARGETS.map((t) => t.id).join(", ")}
                                         (confluence: plain diagrams, references
                                         as a list, maths as code, images as
                                         links; discord: those, and tables as
                                         lists, headings to level 3, ☐ ☑; slack:
                                         to paste into a message: tables kept,
                                         references as a list, ☐ ☑, maths as
                                         code, images as links)

DIAGRAMS (box-drawing art, editable in the app)
  simplesaurus diagram <kind> [--file F] [--caption "…"] [--into <doc> [--section "Heading" | --after "text"]] [--art [--ascii] [--compare]]
      kinds: ${KINDS.map((k) => k.kind).join(", ")} (bar, line, heatmap and progress are charts).
      Source from stdin or --file. --caption makes it a numbered figure,
      referred to in text as [[fig:<id>]].
      Prints the Markdown to paste; with --into, appends it to the document
      (with --section, to the end of that section; with --after, just after
      the paragraph holding that text).
      --art: print the drawing alone (no fence, no source), to show in
      a chat or a terminal; add --ascii for . ' - | > in place of lines.
      --art --compare: two or three versions of the diagram drawn together,
      each version's source after a line "--- Title" (side by side when they
      fit in 80 columns). In a flowchart or state diagram, boxes only in the
      second of two versions are marked new, and those only in the first gone.
  simplesaurus diagram tree --from-folder DIR [--depth N] [--hidden] [--into <doc>]
  simplesaurus diagram --source          The kind and source of the diagram in the
                                         Markdown on stdin (its \`\`\`kind block), as
                                         JSON: for editors that change one in place
  simplesaurus diagram --redraw <doc> [--force]
                                         Redraw a document's diagrams from their
                                         sources now (any write of the document
                                         does it too). --force: also the oldest
                                         files' hand-edited ones, whose source
                                         is hidden at the end of the file
  simplesaurus skill diagrams [on|off]
      Claude Code's skill for diagrams in chat replies (Simplesaurus →
      Settings → Agents → Diagrams in chat): on unless turned off. Bare, says
      which; on or off when the user asks. Off removes the skill and keeps it
      out; sessions already running keep it until they end.
  simplesaurus addons                        The add-ons installed, what each adds
  simplesaurus addon <add-on> skill          What an add-on's blocks and commands do
  simplesaurus addon <add-on> <command> [--doc <doc>] [words…]
                                             Run an add-on's command (on a document)
  simplesaurus addon <add-on> render <language> [--file f] [--svg] [--dark] [--markdown]
                                             Draw an add-on's block from its source
                                             (--markdown: as the file keeps it)
  simplesaurus addon <add-on> draw --doc <doc>
                                             Draw its blocks not drawn yet, or edited elsewhere
  simplesaurus addon <add-on> source|set --doc <doc> [n]
                                             A block's source; set: a new one (stdin), drawn
  simplesaurus diagram --help               Source syntax for every kind

SOURCES AND CITATIONS (a source must be read in full before it can be cited)
  simplesaurus source add <url|doi|file> [--no-citoid] [--for <doc>]
                                         Fetch a source, keep its text; prints its id.
                                         --for: list it under that document
  simplesaurus source add <file.pdf|url of a PDF> [--title T] [--author A] [--date YYYY]
                                         A PDF: its text, under a [Page N] line for
                                         each page. Cited by what the file says of
                                         itself unless told. Scanned pages have no
                                         text to read
  simplesaurus source add <file> [--lines A-B[,C-D…]] [--author NAME]
                                         Lines of a file (also file:A-B or
                                         file#LA-LB), one source per range. In git:
                                         pinned to the commit, with a permalink.
                                         Elsewhere (benchmark output, a crate in
                                         ~/.cargo/registry): pinned by SHA-256;
                                         crates link to docs.rs
  simplesaurus source read <id> [<id> …] [--page N]
                                         Print sources' text, page by page. Receipt
                                         parts are spread through the text.
  simplesaurus source read <id> --find "text"
                                         Print the page that contains the text
                                         (citing still needs the full receipt)
  simplesaurus source add <url> --private (--stdin | --file F) [--title T] [--author A] [--date YYYY]
                                         (a Jira issue's REST JSON is read as is:
                                         summary, details, description, comments)
                                         An internal record (Jira issue, Confluence
                                         page, private page): its text is given,
                                         nothing is fetched or sent anywhere, and
                                         the entry reads "Owner (Year). *DM-5068:
                                         title* [Jira issue]. <link>"
  simplesaurus source add <doc>             A document in the organisation's shared
                                         folder (its path, id or title), pinned
                                         to its version in the folder's history
                                         (changes not yet committed are committed
                                         first). The entry reads "Author (Year).
                                         *Title* [Organisation document].
                                         [Acme/plan.md](../Acme/plan.md) (version
                                         3f2a1c9)", linked relative to the citing
                                         document. Nothing is fetched or sent
                                         anywhere. Documents in your own library
                                         are refused: readers couldn't open them
  simplesaurus source add <repo> --commit <sha>
                                         A commit: its message and the files it
                                         changed, with a link to the commit
  simplesaurus source list [--doc <doc>]    Sources fetched so far, or those added
                                         for or cited in one document
  simplesaurus source check-ai <id> [--accurate] [--json]
                                         How much of a source's text reads like
                                         AI-generated writing, by a model on this
                                         computer (up to a minute; --accurate: a
                                         larger model, slower). Run it on a web
                                         source before relying on it. A warning
                                         sign, not proof. Exit 2 if the model
                                         isn't downloaded (Settings → Local AI)
  simplesaurus cite <source-id> --into <doc> --after "text" --quote "…" --receipt R [--narrative]
      Cites the source right after "text" in the document. --quote: a passage
      copied word for word from the source that supports the claim. --receipt:
      every receipt part from the source's pages, in order, joined by "-".
      Adds the bibliography entry the first time; reuses it after that.
      The receipt is needed for a source's first citation only; the quote,
      every time. The marker goes before closing punctuation.
  simplesaurus figure add <source-id> --image N --caption "…" --into <doc>
                [--section "Heading" | --after "text"] [--adapted] [--receipt R]
      An image from a source you have read (N: its ⟦image N⟧ marker) as a
      numbered figure with a caption and a credit line ("From …", or with
      --adapted "Adapted from …"), citing the source. The image is the
      Internet Archive's copy: never local, so only public images. Refer to
      a figure in text as [[fig:<id>]]: it becomes "Figure N" and is
      renumbered when figures move.
  simplesaurus figure list <doc>            Figures, numbers and ids (and any whose
                                         caption was changed or moved outside
                                         Simplesaurus: "no caption")
  simplesaurus figure tie <doc> <figure-id> --caption "words from it"
                                         Tie such a figure's details again to
                                         its caption (a paragraph starting
                                         *Figure N.* that has no figure)
  simplesaurus archive <url> --into <doc>   Save the page to the Internet Archive and
                                         record the copy (public: web.archive.org).
                                         Refuses links that aren't public (private
                                         address, login, credentials, workspace
                                         apps like Jira, organisation documents). Share links need
                                         --confirm-public, given only when the
                                         user has said the page may be public.

LONG DOCUMENTS
  simplesaurus outline <doc>                Headings, with word counts
  simplesaurus section <doc> "Heading"      Print one section
  simplesaurus section <doc> "Heading" --write|--append [--file F]
                                         Replace or extend a section (stdin): the
                                         body only; a leading copy of the
                                         heading is dropped. A section runs to the
                                         next heading of its level or higher, so
                                         --write replaces its subsections too
  simplesaurus section <doc> "Heading" --delete
                                         Take out a section: its heading, text and
                                         subsections
                                         Two headings the same? Add --nth N (from 1)
                                         to read, write or delete the Nth
  simplesaurus section <doc> "New heading" --create [--after "Heading"] [--level N] [--file F]
                                         Add a section (stdin: its body): after
                                         that section and its subsections, at the
                                         same level; else at the end, as ##
  simplesaurus replace <doc> --old "text" --new "text" [--all]
                                         Change wording directly (not a suggestion),
                                         keeping citations and metadata. The text
                                         must occur once; --all changes every
                                         occurrence, in diagrams too (redrawn from
                                         their changed sources): use it to rename
  simplesaurus replace <doc> --from-file F  Many changes at once: F is JSON, a list of
                                         {"old": "…", "new": "…", "all": true?},
                                         applied in order, all or none (if any old
                                         text isn't found, nothing changes). The way
                                         to make several edits: no shell quoting
  simplesaurus refs <doc>                   Everything the text can refer to (figures,
                                         captioned tables, numbered equations,
                                         theorems, sections), each with what to
                                         write: [[tbl:id]], [[eq:id]], [[thm:id]],
                                         [[sec:Heading words]]. On save it becomes
                                         a link ("Table 2") that stays numbered.
                                         To number something, write its label: a
                                         paragraph "*Table 1.* Caption" above a
                                         table, \\tag{1} in a $$ block, or a
                                         paragraph starting "**Theorem 1.**" (or
                                         Lemma, Proposition, Corollary, Definition,
                                         Example, Remark; a name in brackets:
                                         "**Theorem 1 (Zorn).**"). Any number will
                                         do: the save puts them in order
  simplesaurus headings <doc> [number|plain]
                                         Show, or set, whether headings are
                                         numbered (1, 1.1, 2 by level, written into
                                         the headings and kept right on save). A
                                         document numbers them while its first
                                         heading below the title starts with 1
                                         and another heading has a number
  simplesaurus contents <doc> [--depth N] [--remove]
                                         Add a contents list before the first
                                         heading (links to the headings, N levels
                                         deep, 3 unless said), rebuilt on save
  simplesaurus layout <doc> [page|full|a4|a4-landscape|a4-book]
                                         Show or set the document's page layout
  simplesaurus sync <doc> [on|off]          Show or set whether the document syncs.
                                         off disables cloud sync for it: it is never
                                         sent to the library's git remote (with the
                                         images and attachments it shows), and
                                         keeps its versions here
  simplesaurus sync --now                   Sync the library (and each folder with a sync
                                         location of its own) now, through the running
                                         app, and say what it did. Exit 2 if the app
                                         isn't running: it syncs when it next starts
  simplesaurus pages <doc> [--json]         Where each page starts, as the app lays
                                         the document out on screen (the file line,
                                         the block, and pages that end early). The
                                         app must have the document open
                                         (simplesaurus open <doc>)
  simplesaurus check <doc>                  Problems that keep it from being finished:
                                         placeholders, template text, empty sections,
                                         citation gaps, broken diagrams, and claims
                                         that may need a source. Exit 1 if any.
  simplesaurus check --file F               The same for a Markdown file anywhere (- for
                                         stdin), as it would be saved: for testing
                                         what a program or add-on writes.
  simplesaurus attachments <doc>            Files attached to the document in the app (an
                                         assignment brief, a rubric…): their names,
                                         and with --read, their text (the brief
                                         first). Read the brief before writing.
  simplesaurus claims <doc>                 A second opinion after check: a model on this
                                         computer reads each uncited sentence the
                                         rules didn't flag and lists those it
                                         judges need a source. Exit 1 if any, 2 if
                                         the model isn't downloaded (Settings →
                                         Local AI)
  simplesaurus not-claim <doc> "text"       A flagged sentence (containing text) isn't a
                                         claim that needs a source: check and
                                         claims stop listing it. Cite real claims
                                         instead.

DECISIONS (a choice for the reader: two to four options, chosen in the app)
  simplesaurus decision add <doc> --question "…" [--section "Heading"] [--file F]
      Body from stdin or --file: a briefing (what the reader needs to know to
      choose), then each option under a heading line "### Option: <title>",
      "(recommended)" after the title of the one you recommend. Goes at the
      end of the section (or the document); prints the decision's id.
  simplesaurus decisions <doc> [--json]     List decisions: open or chosen, and why
  simplesaurus decisions <doc> --wait [--id ID] [--timeout SECONDS]
      Wait until the reader chooses (any open decision, or ID), then print
      what they chose and why. Exit 3 if the time runs out first (default
      600 seconds): run it again to keep waiting.
  simplesaurus decide <doc> <id> <option> [--why "…"]
                                         Choose an option (when the reader has
                                         said which, in the conversation)
  simplesaurus decision reopen <doc> <id>   Make a decision open again

REVIEW (shown in the app as Google-Docs-style margin cards)
  simplesaurus note <doc> --on "exact text" --text "the note"
  simplesaurus suggest <doc> --replace "old text" --with "new text"
  simplesaurus suggest <doc> --delete "text"
  simplesaurus suggest <doc> --after "text" --insert "new text"
  simplesaurus review <doc>                 List the notes and suggested edits, numbered
  simplesaurus review <doc> accept <n>      Accept suggestion n (its text goes in)
  simplesaurus review <doc> reject <n>      Reject suggestion n (the old text stays)
  simplesaurus review <doc> resolve <n>     Resolve note n once dealt with (the note
                                         goes, its text stays)
      Numbers after n change with each action: each prints the list again.
`;

// ----------------------------------------------------------------- args

const argv = process.argv.slice(2);
const flags = new Flags();
/** Every value given for a flag that may be given more than once. */
const given = new Map<string, string[]>();
const give = (k: string, v: string) => void (flags.set(k, v), given.set(k, [...(given.get(k) ?? []), v]));
/** Options that take no value: the word after one is a word of its own.
 *  (So is the one after --delete, except in `suggest`, where it is the text
 *  to delete.) tests/cli-flags.test.ts checks that none is missing. */
const NO_VALUE = new Set(["accurate", "adapted", "all", "append", "art", "as-template", "ascii", "compare", "confirm-public", "create", "dark", "force", "help", "hidden", "json", "markdown", "narrative", "no-addon-links", "no-citoid", "now", "pandoc", "private", "read", "remove", "source", "stdin", "svg", "templates", "underlined", "wait", "whole-words", "write"]);
const positional: string[] = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  // After a bare "--", every word is a word, "--like-this" too.
  if (a === "--") {
    positional.push(...argv.slice(i + 1));
    break;
  }
  if (a.startsWith("--")) {
    // --key=value: the value is everything after the first "=" (code
    // quoted with --quote= is full of them).
    const eq = a.indexOf("=");
    const k = eq < 0 ? a.slice(2) : a.slice(2, eq);
    const v = eq < 0 ? undefined : a.slice(eq + 1);
    const next = argv[i + 1];
    if (v !== undefined) give(k, v);
    else if (next !== undefined && !next.startsWith("--") && !NO_VALUE.has(k) && !(k === "delete" && argv[0] !== "suggest")) {
      give(k, next);
      i++;
    } else flags.set(k, true);
  } else positional.push(a);
}
const flag = (k: string) => (typeof flags.get(k) === "string" ? (flags.get(k) as string) : undefined);
const has = (k: string) => flags.has(k);

function fail(msg: string): never {
  process.stderr.write(`simplesaurus: ${msg}\n`);
  process.exit(1);
}

// -------------------------------------------------------------- library

const HOME = os.homedir();
/** This computer, for the folders the app and the command share (paths.ts). */
const SYS = { platform: process.platform, env: process.env, home: HOME };
const configDir = () => path.join(configRoot(SYS), "simplesaurus");
const configFile = () => path.join(configDir(), "config.json");
/** Add-ons: a folder each (cli/addons.ts), on this computer, never in the library. */
const addonsDir = () => path.join(configDir(), "addons");

/** Whether AI is disabled in the app (Settings → General → Disable all
 *  AI): then every AI feature is off, whatever its own setting says, as
 *  the app works it out (src/settings.ts `withoutAi`). */
const aiOff = () => readConfig().aiOff === true;

function readConfig(): Record<string, unknown> {
  try {
    return JSON.parse(fs.readFileSync(configFile(), "utf8"));
  } catch {
    return {};
  }
}

/** The Documents folder as the app's `dirs` crate finds it, else home. On
 *  Windows the known folder is asked of the registry (it is often moved
 *  into OneDrive, which no rule about the home folder can tell); the app
 *  also writes the library's folder into its settings the first time it
 *  finds it, which is read before this. */
function documentsDir(): string {
  if (process.platform === "win32") {
    try {
      const out = execFileSync("reg", ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Shell Folders", "/v", "Personal"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
      const m = /Personal\s+REG_\w+\s+(.+)/.exec(out);
      if (m && path.isAbsolute(m[1].trim())) return m[1].trim();
    } catch {
      /* no registry answer */
    }
  }
  let userDirs: string | null = null;
  try {
    userDirs = fs.readFileSync(path.join(configRoot(SYS), "user-dirs.dirs"), "utf8");
  } catch {
    /* no user-dirs file */
  }
  return documentsRoot(SYS, userDirs);
}

function library(): string {
  const configured = readConfig().library;
  const dir = typeof configured === "string" && path.isAbsolute(configured) ? configured : path.join(documentsDir(), "Simplesaurus");
  fs.mkdirSync(path.join(dir, "Templates"), { recursive: true });
  return dir;
}

const citationStyle = (): CitationStyle => {
  const s = flag("style") ?? readConfig().citationStyle;
  return STYLES.some((x) => x.id === s) ? (s as CitationStyle) : "apa";
};

// ------------------------------------------------------------ documents

/** `outside`: a Markdown file that isn't in the library, worked on where it
 *  is. Its id is its absolute path, as in the app (outside.rs). */
interface Doc { id: string; file: string; title: string; modified: number; outside?: true }

/** A folder inside the library ("2026/jan"; "" is the library itself), as
 *  the app allows: plain names, nothing hidden, not Templates. */
function validFolder(folder: string): boolean {
  if (!folder) return true;
  const parts = folder.split("/");
  return parts.length <= 8 && parts.every((p, i) => p && !p.startsWith(".") && p.trim() === p && !/[\\:]/.test(p) && p.length <= 80 && !(i === 0 && p === "Templates"));
}

/** Folders in the library, parents before children. */
function listFolders(dir = library(), prefix = "", depth = 0): string[] {
  if (depth >= 8) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && validFolder(prefix + e.name))
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((e) => [prefix + e.name, ...listFolders(path.join(dir, e.name), `${prefix}${e.name}/`, depth + 1)]);
}

/** Each document with its text, one at a time: a library can be larger than
 *  the memory. `where`: only those in these folders are read. */
function* eachDoc(templates = false, where: FolderChoice = anyFolder()): Generator<Doc & { text: string }> {
  const root = library();
  const dirs = templates ? [["Templates", "Templates/"]] : [["", ""], ...listFolders().map((f) => [f, `${f}/`])];
  for (const [rel, prefix] of dirs) {
    if (!inChosen(`${prefix}x.md`, where)) continue;
    const dir = path.join(root, rel);
    for (const name of docNames(dir)) {
      const file = path.join(dir, name);
      const text = fs.readFileSync(file, "utf8");
      yield { id: prefix + name, file, title: titleOf(text) ?? name.replace(/\.md$/, ""), modified: fs.statSync(file).mtimeMs, text };
    }
  }
}

/** The names of the documents in a folder itself. */
const docNames = (dir: string) =>
  !fs.existsSync(dir)
    ? []
    : fs
        .readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.isFile() && e.name.endsWith(".md") && !e.name.startsWith("."))
        .map((e) => e.name);

function listDocs(templates = false): Doc[] {
  const out: Doc[] = [];
  for (const { id, file, title, modified } of eachDoc(templates)) out.push({ id, file, title, modified });
  return out.sort((a, b) => b.modified - a.modified);
}

/** The folders chosen with --folder and --not-folder, as many as given. */
function chosenFolders(): FolderChoice {
  const chosen = (k: string) => {
    if (flags.get(k) === true) fail(`--${k} needs a folder (simplesaurus folders lists them)`);
    return (given.get(k) ?? []).map((f) => f.replace(/^\/+|\/+$/g, "")).filter(Boolean);
  };
  const where = { onlyIn: chosen("folder"), notIn: chosen("not-folder") };
  const asked = [...where.onlyIn, ...where.notIn];
  // Said, or a name spelled wrong reads as "nothing was found".
  const folders = asked.length ? new Set(listFolders()) : new Set<string>();
  for (const f of asked) if (!folders.has(f)) fail(`no folder “${f}” (simplesaurus folders lists them)`);
  return where;
}

/** --limit and --page (from 1). A limit of 0 is no limit. */
function pageAsked(limit: number): { limit: number; page: number } {
  const whole = (k: string, least: number, otherwise: number) => {
    if (!has(k)) return otherwise;
    const n = Number(flag(k));
    return Number.isInteger(n) && n >= least ? n : fail(`--${k} is a whole number from ${least}`);
  };
  return { limit: whole("limit", 0, limit), page: whole("page", 1, 1) };
}

/** --sort, one of `kinds` (the first unless given). */
function sortAsked<K extends string>(...kinds: K[]): K {
  const s = has("sort") ? flag("sort") : kinds[0];
  return kinds.find((k) => k === s) ?? fail(`--sort is one of: ${kinds.join(", ")}`);
}
const inOrder = {
  modified: (a: { modified: number }, b: { modified: number }) => b.modified - a.modified,
  title: (a: { title: string }, b: { title: string }) => a.title.localeCompare(b.title),
  words: (a: { words: number }, b: { words: number }) => b.words - a.words,
};
const dayOf = (ms: number) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const many = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
/** What wasn't shown, and how to see it; nothing when all of it was. */
function sayMore(total: number, shown: number, { limit, page }: { limit: number; page: number }) {
  if (shown >= total) return;
  if (!shown) return void process.stderr.write(`Page ${page} is past the end: there are ${many(total, "document")}, ${limit} to a page\n`);
  const from = (page - 1) * limit + 1;
  const to = from + shown - 1;
  process.stderr.write(`${from} to ${to} of ${many(total, "document")}.${to < total ? ` --page ${page + 1} for the next, --limit 0 for all.` : ""}\n`);
}

function resolveDoc(ref: string | undefined, templates = false): Doc {
  if (!ref) fail("which document? (an id, name, title or path)");
  // By its id, as search and list give it: no need to read the whole library.
  const at = docAt(ref) ?? docAt(`${ref}.md`);
  if (at) return at;
  const all = [...listDocs(false), ...listDocs(true)];
  const abs = path.resolve(ref);
  const want = ref.toLowerCase();
  const found =
    all.find((d) => d.file === abs) ??
    all.find((d) => d.id === ref || d.id === `${ref}.md`) ??
    all.find((d) => d.title.toLowerCase() === want) ??
    (templates ? all.find((d) => d.id === `Templates/${ref}` || d.id === `Templates/${ref}.md`) : undefined) ??
    all.find((d) => d.id === idOnDisk(ref));
  if (!found) {
    const outside = outsideDoc(abs);
    if (outside) return outside;
    // What it was probably meant to be, so the next try is right.
    const near = nearestDocs(ref, all);
    fail(near.length ? `no document “${ref}”. Did you mean:\n${near.map((d) => `  ${d.id}\t${d.title}`).join("\n")}` : `no document “${ref}” (try: simplesaurus list, or simplesaurus search <words>)`);
  }
  return found;
}

/** An existing file or folder's path in the library, as it is on disk:
 *  Windows and macOS find it in any case, and Windows by its short name
 *  ("DOCUME~1") too. Null: not there, or not in the library. */
function onDisk(at: string): string | null {
  if (!fs.existsSync(at)) return null;
  const rel = path.relative(fs.realpathSync.native(library()), fs.realpathSync.native(at));
  return rel && !path.isAbsolute(rel) && rel.split(path.sep)[0] !== ".." ? rel.split(path.sep).join("/") : null;
}

/** The id of the document `ref` leads to on disk: from the library's
 *  folder (its ".md" left out or not) or from the current one. */
const idOnDisk = (ref: string) => onDisk(path.resolve(library(), ref)) ?? onDisk(path.resolve(library(), `${ref}.md`)) ?? onDisk(path.resolve(ref));

/** The document whose id is exactly `id`, or null. (Folders are checked as
 *  `listFolders` does: nothing in .trash, say, is a document.) */
function docAt(id: string): Doc | null {
  const parts = id.split("/");
  const name = parts.pop()!;
  const folder = parts.join("/");
  if (path.isAbsolute(id) || (folder && folder !== "Templates" && !(parts.length <= 8 && parts.every((_, i) => validFolder(parts.slice(0, i + 1).join("/")))))) return null;
  const dir = path.join(library(), folder);
  if (!docNames(dir).includes(name)) return null;
  const file = path.join(dir, name);
  return { id, file, title: titleOf(fs.readFileSync(file, "utf8")) ?? name.replace(/\.md$/, ""), modified: fs.statSync(file).mtimeMs };
}

/** The Markdown file at `abs`, when it is one that isn't in the library
 *  folder: the app opens such a file where it is, and so does this command.
 *  (A file in the library that isn't a document, in .trash say, is neither.) */
function outsideDoc(abs: string): Doc | null {
  if (!/\.(md|markdown)$/i.test(abs) || !fs.statSync(abs, { throwIfNoEntry: false })?.isFile()) return null;
  const real = fs.realpathSync.native(abs);
  const lib = fs.realpathSync.native(library());
  if (real === lib || real.startsWith(lib + path.sep)) return null;
  return { id: abs, file: abs, title: titleOf(fs.readFileSync(abs, "utf8")) ?? path.basename(abs).replace(/\.(md|markdown)$/i, ""), modified: fs.statSync(abs).mtimeMs, outside: true };
}

/** For what only a document in the library has (a place in its folders,
 *  the trash, sharing, sync, the app's window by request). */
function inLibrary(doc: Doc, what: string): Doc {
  if (doc.outside) fail(`${doc.file} isn't in the library (${library()}), and ${what}. To bring it in: simplesaurus new --stdin < ${JSON.stringify(doc.file)}`);
  return doc;
}

function readStdin(): string {
  let text: string;
  try {
    text = decodeText(fs.readFileSync(0));
  } catch {
    return "";
  }
  if (process.platform === "win32" && questionMarksForLetters(text))
    process.stderr.write('warning: the text has "?" where letters may have been. Windows PowerShell 5.1 replaces every letter outside ASCII in what it pipes: use --file, or first run $OutputEncoding = [Text.UTF8Encoding]::new($false)\n');
  return text;
}
const input = () => (flag("file") ? decodeText(fs.readFileSync(flag("file")!)) : readStdin());

/** Today in the local time zone (toISOString would give the UTC date). */
const isoToday = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Note that this command (an agent, usually) wrote a file, so the app's
 *  version history marks the change as made with an agent. */
function noteAgentWrite(id: string) {
  // (The history is of the library's folder: a file outside it has none.)
  if (path.isAbsolute(id)) return;
  try {
    const dir = path.join(library(), ".simplesaurus");
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, "agent-writes"), `${id}\n`);
  } catch {
    /* history is a nicety: never fail a write over it */
  }
}

/** The Claude Code session running this command, when its writes are to
 *  be recorded for the AI use line (Settings → Agents → AI use line). */
function aiSession(): string | null {
  const id = process.env.CLAUDE_CODE_SESSION_ID;
  return id && /^[0-9a-f-]{8,}$/.test(id) && readConfig().claudeAiUse !== false && !aiOff() ? id : null;
}

/** Write a document; like the app, rename the file to match its title.
 *  Returns the (possibly new) id. `seen` is the file's text as this
 *  command read it, when `text` was made from that: if the file has
 *  changed since (Simplesaurus has it open and saved what was typed),
 *  nothing is written and the command says to run it again, where writing
 *  would put the older text back over the newer. */
/** A document's text as the command works on it: suggestions and notes
 *  in the inline form (review/file-form.ts), without its file's byte order
 *  mark and line endings (`save` puts those back: text-file.ts). */
function readDoc(file: string): string {
  return reviewIn(plainText(fs.readFileSync(file, "utf8")));
}

function save(doc: Doc, text: string, seen?: string): string {
  // A figure deleted by this write takes its details with it (figures.ts).
  // Decisions in the old comment form are written in the new (decisions/format.ts).
  const before = upgradeDecisions(fs.existsSync(doc.file) ? readDoc(doc.file) : "");
  // A diagram in an older file whose drawing was replaced (a section
  // rewritten) takes its hidden source with it, as a deleted figure takes its details.
  let body = normalise(dropOrphanSources(upgradeDecisions(dropDeletedFigures(before, text))).md);
  // Written by Claude Code: which session, for the AI-use line (ai-use.ts).
  const session = aiSession();
  if (session && !doc.id.startsWith("Templates/") && body !== normalise(before)) {
    body = normalise(recordAiUse(before, body, { id: session, date: isoToday(), url: sessionUrl(process.env), model: writingModel(path.join(HOME, ".claude", "projects"), session) }));
  }
  const dir = path.dirname(doc.file);
  const current = path.basename(doc.file);
  const taken = new Set(fs.readdirSync(dir));
  // (The title it had: in the file, or in what the command read of it.)
  const wasNamed = namedForTitle(current, titleOf(before) ?? null) || (seen !== undefined && namedForTitle(current, titleOf(seen) ?? null));
  // (A file outside the library keeps its name, as in the app: outside.rs.)
  const name = wasNamed && !doc.outside ? freeName(taken, slugify(titleOf(body) ?? "untitled"), current) : current;
  // (An outside file's id is its path, which on Windows has \ in it.)
  const id = doc.outside ? path.join(dir, name) : doc.id.slice(0, doc.id.lastIndexOf("/") + 1) + name;
  // Noted before writing: the app, seeing the file change, asks whether an
  // agent wrote it (to show the agent editing).
  noteAgentWrite(doc.id);
  if (id !== doc.id) noteAgentWrite(id);
  // Suggestions and notes as quotes, in words (review/file-form.ts). `seen`
  // is what the command read, in the inline form: the file it came from.
  body = reviewOut(body);
  const onDisk = fs.existsSync(doc.file) ? fs.readFileSync(doc.file, "utf8") : "";
  if (seen !== undefined && reviewIn(plainText(onDisk)) === seen) seen = onDisk;
  try {
    writeWhole(doc.file, likeFile(body, onDisk), seen);
  } catch (e) {
    if (e instanceof Changed) fail(e.message);
    throw e;
  }
  if (name !== current) fs.renameSync(doc.file, path.join(dir, name));
  // A table too wide for the page that this write made or changed (one
  // that was there before is the author's): said now, as `check` would.
  const had = new Set(wideTables(before).map((t) => JSON.stringify(t)));
  for (const t of wideTables(body)) if (!had.has(JSON.stringify(t))) process.stderr.write(`warning: ${wideTableProblem(t)}\n`);
  // Nothing in the library links to a file outside it by id.
  if (doc.outside) return id;
  // Links written with its title as it was follow a new one too.
  const titles = titleOf(onDisk) !== titleOf(body) ? titled(titleOf(onDisk), doc.id) : undefined;
  if (id !== doc.id) sideFilesMoved(library(), doc.id, id);
  if (id !== doc.id || titles?.size) relinked(new Map([[doc.id, id]]), titles);
  // Headings whose link names changed (a new number): links to them from
  // other documents follow (links.ts).
  const renamed = reanchorLibrary(library(), id, anchorChanges(plainText(onDisk), body));
  for (const other of renamed) noteAgentWrite(other);
  if (renamed.length) process.stderr.write(`Updated links to headings in ${renamed.length === 1 ? "1 document" : `${renamed.length} documents`}: ${renamed.join(", ")}\n`);
  return id;
}

/** After documents' paths changed (old id -> new id): links to them in
 *  other documents, and their own relative links, kept working (links.ts);
 *  says which documents changed, on stderr. */
function relinked(moves: Map<string, string>, titles?: Titles) {
  const changed = relinkLibrary(library(), moves, undefined, titles);
  for (const id of changed) noteAgentWrite(id);
  if (changed.length) process.stderr.write(`Updated links in ${changed.length === 1 ? "1 document" : `${changed.length} documents`}: ${changed.join(", ")}\n`);
}

const BAD_FOLDER = "a folder name can't be empty, start with a dot, be Templates, end with a dot, use < > : \" | ? * or be a name Windows keeps for itself (CON, NUL, COM1…)";

/** A name every system can hold, for a folder being made or renamed, as the
 *  app checks it (library.rs `portable_name`): a library syncs between
 *  Windows, macOS and Linux. */
const portableName = (part: string) =>
  !/[\x00-\x1f<>:"|?*\\]/.test(part) && !/[. ]$/.test(part) && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(part.split(".")[0].trimEnd());

/** Make a folder (and its parents), as the app does (library.rs `create_folder`). */
function newFolder(want: string): string {
  const folder = want.trim().replace(/^\/+|\/+$/g, "");
  if (!folder || !validFolder(folder) || !folder.split("/").every(portableName)) fail(BAD_FOLDER);
  // (Windows and macOS find it in any case: the name it has is the one said.)
  const there = onDisk(path.join(library(), folder));
  if (there) {
    process.stderr.write(`The folder ${there} is there already.\n`);
    return there;
  }
  fs.mkdirSync(path.join(library(), folder), { recursive: true });
  return folder;
}

/** Rename a folder's last part, as the app does (library.rs `rename_folder_in`):
 *  never the organisation's folder or one holding it; links to the documents
 *  inside follow. */
function renameFolder(from: string, newName: string): string {
  const lib = library();
  const folder = from.trim().replace(/^\/+|\/+$/g, "");
  const org = orgFolder(lib);
  if (org && (org === folder || org.startsWith(`${folder}/`))) fail("the organisation's folder can't be renamed here: it is everyone's");
  const name = newName.trim().replaceAll("/", "-");
  const parent = folder.includes("/") ? folder.slice(0, folder.lastIndexOf("/")) : "";
  const to = parent ? `${parent}/${name}` : name;
  if (!folder || !validFolder(folder) || !name || !validFolder(to) || !portableName(name)) fail(BAD_FOLDER);
  if (!fs.statSync(path.join(lib, folder), { throwIfNoEntry: false })?.isDirectory()) fail(`no folder “${folder}” (try: simplesaurus folders)`);
  return relocateFolder(lib, folder, to);
}

/** A folder at a new path, by a rename or a move (library.rs
 *  `relocate_folder`): with everything in it and beside it, and the links
 *  to its documents. */
function relocateFolder(lib: string, folder: string, to: string): string {
  if (to === folder) return to;
  // (Where case makes no difference, "notes" is there when "Notes" is being
  // renamed to it: the folder itself.)
  if (fs.existsSync(path.join(lib, to)) && onDisk(path.join(lib, to)) !== folder) fail(`there is already a folder called ${to.slice(to.lastIndexOf("/") + 1)} there`);
  fs.renameSync(path.join(lib, folder), path.join(lib, to));
  sideFilesMoved(lib, folder, to);
  relinked(new Map(libraryIds(lib, to).map((id) => [folder + id.slice(to.length), id])));
  return to;
}

/** Move a folder into another ("" for the library itself), as the app does
 *  (library.rs `move_folder_in`): never the organisation's folder, never
 *  into itself or a folder inside it. */
function moveFolder(from: string, intoFolder: string): string {
  const lib = library();
  const folder = from.trim().replace(/^\/+|\/+$/g, "");
  const into = intoFolder.trim().replace(/^\/+|\/+$/g, "");
  const org = orgFolder(lib);
  if (org && (org === folder || org.startsWith(`${folder}/`))) fail("the organisation's folder can't be moved here: it is everyone's");
  const isDir = (f: string) => !!fs.statSync(path.join(lib, f), { throwIfNoEntry: false })?.isDirectory();
  if (!folder || !validFolder(folder) || !isDir(folder)) fail(`no folder “${folder}” (try: simplesaurus folders)`);
  if (into && (!validFolder(into) || !isDir(into))) fail(`no folder “${into}” (try: simplesaurus folders)`);
  if (into === folder || into.startsWith(`${folder}/`)) fail("a folder can't be moved into itself");
  const name = folder.slice(folder.lastIndexOf("/") + 1);
  const to = into ? `${into}/${name}` : name;
  if (to === folder) return to;
  // As the app checks (library.rs `move_folder_in`): a folder the library
  // can hold there, nothing in it too deep to be found again, and a folder
  // with a sync location of its own never inside another, nor inside the
  // organisation's.
  const dirs = (dir: string) => fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith("."));
  const below = (dir: string, depth: number): number => (depth > 8 ? depth : Math.max(0, ...dirs(dir).map((e) => 1 + below(path.join(dir, e.name), depth + 1))));
  if (!validFolder(to) || to.split("/").length + below(path.join(lib, folder), 0) > 8) fail("it can't be moved there: its folders would be too deep, or its name is one Simplesaurus uses");
  const synced = (f: string) => fs.existsSync(path.join(lib, f, ".sync-here"));
  const holdsPlace = (dir: string, depth: number): boolean => fs.existsSync(path.join(dir, ".sync-here")) || (depth < 8 && dirs(dir).some((e) => holdsPlace(path.join(dir, e.name), depth + 1)));
  const parents = into ? into.split("/").map((_, i, all) => all.slice(0, i + 1).join("/")) : [];
  if (holdsPlace(path.join(lib, folder), 0) && (parents.some(synced) || (!!org && (to === org || to.startsWith(`${org}/`))))) {
    fail("it has a sync location of its own, so it can't go inside a folder that syncs somewhere else: remove its location first");
  }
  return relocateFolder(lib, folder, to);
}

function create(body: string, asTemplate = false, folder = ""): string {
  const root = library();
  folder = folder.replace(/^\/+|\/+$/g, "");
  if (!validFolder(folder)) fail(`not a folder name Simplesaurus allows: ${folder}`);
  if (!asTemplate && folder && !fs.existsSync(path.join(root, folder)) && !folder.split("/").every(portableName)) fail(BAD_FOLDER);
  const rel = asTemplate ? "Templates" : folder;
  const dir = path.join(root, rel);
  fs.mkdirSync(dir, { recursive: true });
  const name = freeName(new Set<string>(fs.readdirSync(dir)), slugify(titleOf(body) ?? "untitled"));
  writeWhole(path.join(dir, name), normalise(body));
  noteAgentWrite((rel ? `${rel}/` : "") + name);
  return (rel ? `${rel}/` : "") + name;
}

// -------------------------------------------------------------- network

const UA = "Simplesaurus/0.1 (markdown editor; command line)";

async function getJson(url: string): Promise<unknown> {
  const r = await fetch(url, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

async function citoid(url: string): Promise<Citation | null> {
  try {
    const items = (await getJson(`https://en.wikipedia.org/api/rest_v1/data/citation/mediawiki/${encodeURIComponent(url)}`)) as Record<string, unknown>[];
    const it = items[0];
    const s = (k: string) => (typeof it?.[k] === "string" && (it[k] as string).trim() ? (it[k] as string).trim() : undefined);
    if (!it || !s("title") || s("title") === url) return null;
    const authors = ((it.author as string[][] | undefined) ?? [])
      // Citoid gives [given, family], but splits "A B & C D" as given "A B &
      // C", family "D": keep such names whole (they are split on "&" later).
      .map((a) => (a.length === 2 && !/\s(?:&|and)\s/.test(a[0]) ? `${a[1]}, ${a[0]}` : a.join(" ")).trim())
      .filter(Boolean);
    return {
      title: s("title"),
      authors,
      container: s("publicationTitle") ?? s("websiteTitle") ?? s("blogTitle") ?? s("bookTitle") ?? s("repository"),
      publisher: s("publisher") ?? s("institution") ?? s("university"),
      date: s("date"),
      type: s("itemType"),
      volume: s("volume"),
      issue: s("issue"),
      pages: s("pages"),
      isbn: Array.isArray(it.ISBN) ? it.ISBN.find((x): x is string => typeof x === "string") : s("ISBN"),
      issn: Array.isArray(it.ISSN) ? it.ISSN.find((x): x is string => typeof x === "string") : s("ISSN"),
      place: s("place"),
      // The address given, not Citoid's canonical one: that may drop a
      // version ("/3.12/" -> "/3/") and so cite a different page.
      url: /^https?:/.test(url) ? url : (s("url") ?? url),
      doi: s("DOI"),
    };
  } catch {
    return null;
  }
}

const unescape = (s: string) =>
  s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;|&#x27;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

/** Read citation_*, OpenGraph and <title> metadata from the page itself. */
async function fromPage(url: string): Promise<Citation | null> {
  try {
    const r = await fetch(url, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) return null;
    const html = await r.text();
    const metas: [string, string][] = [];
    for (const tag of html.match(/<meta\s[^>]*>/gi) ?? []) {
      let key: string | undefined;
      let content: string | undefined;
      for (const m of tag.matchAll(/([a-z:_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
        const v = m[2] ?? m[3] ?? "";
        const k = m[1].toLowerCase();
        if (k === "name" || k === "property" || k === "itemprop") key = v.toLowerCase();
        else if (k === "content") content = unescape(v);
      }
      if (key && content) metas.push([key, content]);
    }
    const first = (...keys: string[]) => keys.map((k) => metas.find(([mk]) => mk === k)?.[1]).find(Boolean);
    let authors = metas.filter(([k]) => k === "citation_author" || k === "dc.creator").map(([, v]) => v);
    if (!authors.length) {
      const a = first("author", "article:author");
      if (a && !a.startsWith("http")) authors = [a];
    }
    const title = first("citation_title", "dc.title", "og:title", "twitter:title") ?? (/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] && unescape(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)![1]));
    if (!title) return null;
    return {
      title,
      authors,
      container: first("citation_journal_title", "og:site_name", "application-name"),
      publisher: first("citation_publisher", "dc.publisher"),
      date: first("citation_publication_date", "citation_date", "dc.date", "article:published_time", "datepublished")?.slice(0, 10),
      url, // as given (og:url may be a canonical page that differs)
      doi: first("citation_doi")?.startsWith("10.") ? first("citation_doi") : undefined,
      type: first("citation_journal_title") ? "journalArticle" : undefined,
      volume: first("citation_volume"),
      issue: first("citation_issue"),
      pages: [first("citation_firstpage"), first("citation_lastpage")].filter(Boolean).join("-") || undefined,
      isbn: first("citation_isbn"),
      issn: first("citation_issn"),
    };
  } catch {
    return null;
  }
}

async function lookUp(source: string, useCitoid: boolean): Promise<Citation> {
  const isDoi = /^10\.\d{4,}\//.test(source);
  if (!isDoi && !/^https?:\/\//.test(source)) fail("cite needs a web address (https://…) or a DOI (10.…)");
  return (
    // Citoid (Wikipedia) fetches the address itself: public pages only.
    (useCitoid && (isDoi || (await checkPublic(source)).verdict === "ok") ? await citoid(source) : null) ??
    (await fromPage(isDoi ? `https://doi.org/${source}` : source)) ?? { url: source, authors: [] }
  );
}

/** The document's bibliography key for a source: the existing entry when
 *  it already cites it, otherwise a new key (the entry is then to be added
 *  with setEntry, which also leaves an existing entry as it is). */
function ensureEntry(md: string, s: Source, citing: string): { key: string; isNew: boolean; entry: string } {
  // An organisation document's entry links to it from where the citing
  // document is, so it is written for that document.
  const entry = s.code ? s.code.entry : s.entry ? s.entry : s.org ? entryText(orgCitation(s.org, citing)) : entryText(s.citation);
  const existing = citedKey(md, s.url) ?? [...entries(md)].find(([, t]) => t === entry)?.[0] ?? null;
  if (existing) return { key: existing, isNew: false, entry: entries(md).get(existing) ?? entry };
  // A commit's key is its source id ("commit-31f79309"); a line range's, the
  // file and lines; anything else, from its address.
  const base = s.code && !s.code.file ? s.id
    : s.code ? `${path.basename(s.code.file).replace(/\.\w+$/, "")}-${s.code.from}-${s.code.to}`
    : s.org ? path.basename(s.org.id).replace(/\.md$/i, "")
    : s.entry ? path.basename(s.url).replace(/\.\w+$/, "")
    : keyForUrl(s.url);
  return { key: flag("key") ?? freeKey(md, base), isNew: true, entry };
}

/** What is known of a source beyond its entry, kept in the document for
 *  exports that write sources as data. Not for lines of code, a document
 *  of the organisation's or an internal record: their entries say it all. */
const keepDetails = (md: string, s: Source): string => (s.code || s.org || s.entry || s.private ? md : keepSourceDetails(md, s.citation));

/** The Internet Archive's raw copy of an image: an existing capture if
 *  there is one, else a new one. Never a local copy. */
async function archivedImage(url: string): Promise<string> {
  const v = (await getJson(`https://archive.org/wayback/available?url=${encodeURIComponent(url)}`).catch(() => null)) as {
    archived_snapshots?: { closest?: { available?: boolean; url?: string } };
  } | null;
  const snap = v?.archived_snapshots?.closest;
  if (snap?.available && snap.url) return rawArchived(snap.url);
  return rawArchived((await archiveCopy(url)).url);
}

/** Lines of a file in a git repository, pinned to the current commit. */
function addCodeSource(file: string, from?: number, to?: number): Source {
  const { ref, text } = codeRef(file, from, to);
  if (to !== undefined && ref.to < to)
    process.stderr.write(`Note: ${ref.file} has only ${ref.to} lines, so the range is lines ${ref.from}–${ref.to} (not ${from}–${to}).\n`);
  const entry = codeEntry(ref, flag("author"));
  const where = `${ref.file}#L${ref.from}-${ref.to}`;
  const url = permalink(ref) ?? (ref.local ? `${ref.file}#L${ref.from}-${ref.to}` : `${ref.web ?? ref.root}@${ref.commit}:${where}`);
  const base = path.basename(ref.file).replace(/\.\w+$/, "");
  const source = addSourceFrom(url, `${ref.file} lines ${ref.from}–${ref.to}`, numbered(text, ref.from), { title: ref.file, authors: [], url });
  source.id = `${base}-${ref.from}-${ref.to}-${source.id.slice(-4)}`.toLowerCase().replace(/[^a-z0-9-]+/g, "-");
  source.code = { ...ref, entry };
  if (ref.dirty) process.stderr.write(`Note: ${ref.file} has uncommitted changes, so the citation can't link to a commit that contains them.\n`);
  return source;
}

/** Fetch a source's readable text and citation details, and cache it. */
/** What an internal address is, from its shape alone (nothing is fetched). */
export function internalKind(url: string): { kind: string; owner: string; key: string | null } {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return { kind: "Internal document", owner: "", key: null };
  }
  const sub = u.hostname.split(".")[0];
  const owner = sub ? sub[0].toUpperCase() + sub.slice(1) : "";
  const jira = /\/browse\/([A-Z][A-Z0-9]+-\d+)/.exec(u.pathname) ?? (/selectedIssue=([A-Z][A-Z0-9]+-\d+)/.exec(u.search));
  if (jira) return { kind: "Jira issue", owner, key: jira[1] };
  if (/\/wiki\//.test(u.pathname) || /confluence/i.test(u.hostname)) return { kind: "Confluence page", owner, key: null };
  const mr = /\/-\/merge_requests\/(\d+)/.exec(u.pathname);
  if (mr) return { kind: "Merge request", owner, key: `!${mr[1]}` };
  const pr = /\/pull\/(\d+)/.exec(u.pathname);
  if (pr) return { kind: "Pull request", owner, key: `#${pr[1]}` };
  return { kind: "Internal document", owner, key: null };
}

/** An internal record: its text comes from stdin or --file (pasted, or
 *  from a tool that can read it), and nothing is fetched or sent anywhere. */
function addPrivateSource(url: string): Source {
  let text = input();
  // Jira's own JSON (REST API, or saved from a tool): kept verbatim as text.
  const jira = jiraText(text);
  if (jira) text = jira.text;
  if (!text.trim()) fail("a private source needs its text: give it on stdin (--stdin) or with --file. Nothing is fetched, so Simplesaurus only knows what you give it");
  const k = internalKind(url);
  const firstLine = text.trim().split("\n")[0].replace(/^#+\s*/, "").trim();
  let title = flag("title") ?? jira?.title ?? (firstLine.length <= 120 ? firstLine : k.key ?? url);
  if (k.key && !title.includes(k.key)) title = `${k.key}: ${title}`;
  const date = flag("date") ?? jira?.date ?? String(new Date().getFullYear());
  const citation = { title, authors: flag("author") ? [flag("author")!] : [], publisher: flag("author") ? undefined : k.owner || undefined, date, url, kind: k.kind };
  const source = addSourceFrom(url, title, text.trim(), citation);
  source.private = true;
  saveSource(source);
  return source;
}

/** The library's document `ref` names (its file's path, its id or its
 *  title), or null when it names none: a file outside the library, an
 *  address. */
function libraryDoc(ref: string): Doc | null {
  if (/^(https?:|10\.\d{4,}\/)/.test(ref)) return null;
  const lib = library();
  const abs = path.resolve(ref);
  if (fs.existsSync(abs)) {
    const rel = path.relative(lib, abs);
    if (!fs.statSync(abs).isFile() || rel.startsWith("..") || path.isAbsolute(rel) || !/\.md$/i.test(rel)) return null;
    const id = rel.split(path.sep).join("/");
    return listDocs(false).find((d) => d.file === abs) ?? { id, file: abs, title: titleOf(fs.readFileSync(abs, "utf8")) ?? path.basename(abs, ".md"), modified: 0 };
  }
  const all = listDocs(false);
  return all.find((d) => d.id === ref || d.id === `${ref}.md`) ?? all.find((d) => d.title.toLowerCase() === ref.toLowerCase()) ?? null;
}

/** A document in the organisation's shared folder: its version in the
 *  folder's history (changes not yet committed are committed first), as
 *  Markdown without Simplesaurus's hidden blocks or front matter. Nothing
 *  is fetched or sent anywhere. Any other document in the library is
 *  refused: people reading the citing document couldn't open it. */
function addOrgSource(doc: Doc): Source {
  const lib = library();
  const org = orgFolder(lib);
  if (!org || !doc.id.startsWith(`${org}/`))
    fail(
      `${doc.id} is in your own library${org ? `, not in ${org}/, the organisation's shared folder` : " (this library has no organisation)"}: people reading the document that cites it couldn't open it, so it can't be a source. ` +
        (org ? `Only documents in ${org}/ can be cited; move it there first if everyone in the organisation may read it.` : "Only documents in an organisation's shared folder can be cited."),
    );
  if (flag("lines")) fail("a document is cited whole: leave out --lines");
  let v;
  try {
    v = pinOrgVersion(lib, org, doc.id.slice(org.length + 1), String(readConfig().shareName ?? ""), doc.title);
  } catch (e) {
    fail(`couldn't read ${doc.id}'s history: ${(e as Error).message}`);
  }
  const text = orgText(v.text);
  if (!text) fail(`${doc.id} is empty in its latest version, so there is nothing to cite`);
  const title = titleOf(v.text) ?? path.basename(doc.id, ".md");
  const version = { id: doc.id, commit: v.commit, author: v.author, time: v.time, title };
  const source = addSourceFrom(doc.id, title, text, { ...orgCitation(version, doc.id), url: doc.id, kind: ORG_KIND });
  source.id = `${path.basename(doc.id, ".md").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32) || "document"}-${v.commit.slice(0, 7)}`;
  source.org = version;
  source.private = true;
  saveSource(source);
  process.stderr.write(`Pinned to the version of ${new Date(v.time).toISOString().slice(0, 10)} by ${v.author} (${v.commit.slice(0, 7)}) in the organisation's history.\n`);
  return source;
}

/** A PDF as a source: its text, page by page, cited by what was looked up
 *  for its address, then what the file says of itself, then its name.
 *  --title, --author and --date say otherwise (files often say little). */
async function addPdfSource(bytes: Uint8Array, url: string, name: string, found: Citation | null, file?: string): Promise<Source> {
  const pdf = await pdfText(bytes).catch((e) => fail(`${name}: ${(e as Error).message}`));
  const words = pdfWords(pdf.text).length;
  if (words < 200)
    fail(`${name} has almost no text that can be read (${words} characters in ${pdf.pages} page${pdf.pages === 1 ? "" : "s"}): it is probably scanned pages, which need their text recognised (OCR) first`);
  const title = flag("title") ?? (found?.title || pdf.title || name.replace(/\.pdf$/i, ""));
  const citation: Citation = {
    ...found,
    title,
    authors: flag("author") ? [flag("author")!] : found?.authors.length ? found.authors : pdf.authors,
    date: flag("date") ?? (found?.date || pdf.date),
    url,
  };
  const source = addSourceFrom(url, title, pdf.text, citation);
  if (file) {
    // A file on this computer has no address a reader can open: as other
    // local files, it is named and pinned by a hash of its contents.
    const d = fs.statSync(file).mtime;
    const modified = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const year = citation.date?.slice(0, 4) || "n.d.";
    const who = citation.authors.join(", ");
    source.entry = `${who ? `${who} (${year}). *${title}* [PDF].` : `*${title}* [PDF]. (${year}).`} Local file ${url}, modified ${modified}, SHA-256 \`${crypto.createHash("sha256").update(bytes).digest("hex").slice(0, 12)}\`.`;
  }
  saveSource(source);
  return source;
}

/** The start of a file, enough to tell what it is. */
function fileStart(file: string): Uint8Array {
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.alloc(1024);
    return buf.subarray(0, fs.readSync(fd, buf, 0, 1024, 0));
  } finally {
    fs.closeSync(fd);
  }
}

async function addSource(ref: string, useCitoid: boolean, lines = flag("lines")): Promise<Source> {
  if (flag("commit")) {
    // A commit: its message and diffstat, linked on the repository's host.
    const c = commitRef(ref, flag("commit")!);
    const source = addSourceFrom(c.url, c.title, c.text, { title: c.title, authors: [], url: c.url });
    source.id = `commit-${c.sha.slice(0, 8)}`;
    source.code = { root: ref, file: "", commit: c.sha, from: 0, to: 0, dirty: false, web: null, owner: null, year: "", entry: c.entry };
    saveSource(source);
    return source;
  }
  if (has("private")) {
    if (!/^https?:\/\//.test(ref)) fail("source add --private needs the record's address (its link), so readers of the document can open it");
    return addPrivateSource(ref);
  }
  // A document in the library: only the organisation's can be cited.
  const doc = libraryDoc(ref);
  if (doc) return addOrgSource(doc);
  // A file inside a git repository is cited as code, pinned to its commit.
  const parsed = parseRef(ref, lines);
  // One argument holding "path --lines A-B" (a shell variable under zsh,
  // which doesn't split words): say so rather than "not a file".
  const glued = /^(.+?)\s+--(lines|author)\b/.exec(ref);
  if (glued && !fs.existsSync(ref))
    fail(`no file “${ref}”. It looks like the path and --${glued[2]} arrived as one argument; pass them separately: simplesaurus source add "${glued[1]}" --${glued[2]} …`);
  // Any local file: in git, pinned to the commit; otherwise (benchmark
  // output, a crate in ~/.cargo/registry), pinned by a hash of its contents.
  if (fs.existsSync(parsed.file) && fs.statSync(parsed.file).isFile()) {
    // A PDF is read as its text, whole: it has pages, not lines.
    if (isPdf(fileStart(parsed.file))) {
      if (parsed.from !== undefined) fail(`${parsed.file} is a PDF, which is read whole: leave out the lines`);
      const abs = path.resolve(parsed.file);
      const home = os.homedir();
      const shown = abs.startsWith(home + path.sep) ? `~/${path.relative(home, abs).split(path.sep).join("/")}` : abs;
      return addPdfSource(fs.readFileSync(abs), shown, path.basename(abs), null, abs);
    }
    const s = addCodeSource(parsed.file, parsed.from, parsed.to);
    saveSource(s);
    return s;
  }
  let url = ref;
  let text: string;
  let title = "";
  let images: SourceImage[] = [];
  if (fs.existsSync(ref)) {
    url = path.resolve(ref);
    text = fs.readFileSync(ref, "utf8");
    title = titleOf(text) ?? path.basename(ref);
  } else {
    if (/^10\.\d{4,}\//.test(ref)) url = `https://doi.org/${ref}`;
    if (!/^https?:\/\//.test(url)) fail("source add needs a web address (https://…), a DOI (10.…) or a file path");
    // Internal records (Jira, a private wiki) can't be fetched, and their
    // address shouldn't reach any outside service: they're added with
    // their text instead. Judged from the address and DNS only.
    const quick = checkAddress(new URL(url));
    const app = workspace(new URL(url));
    const priv = quick?.verdict === "blocked" || app || (await dns.lookup(new URL(url).hostname, { all: true }).then((a) => a.some((x) => isPrivate(x.address))).catch(() => false));
    if (priv) fail(`${url} is internal (${app ?? quick?.reason ?? "a private network address"}), so it can't be fetched or looked up. Add its text instead, and nothing leaves this machine: simplesaurus source add "${url}" --private --stdin < ticket.txt  (optional: --title "…" --author "…" --date YYYY)`);
    const r = await fetch(url, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(20000) }).catch((e) => fail(`couldn't fetch ${url}: ${e.message}`));
    if (!r.ok) fail(`couldn't fetch ${url}: HTTP ${r.status}`);
    const type = r.headers.get("content-type") ?? "";
    const bytes = new Uint8Array(await r.arrayBuffer());
    url = r.url || url;
    // By what it is, not only what the server calls it (PDFs are often
    // sent as application/octet-stream).
    if (isPdf(bytes)) return addPdfSource(bytes, url, new URL(url).pathname.split("/").filter(Boolean).pop() || url, await lookUp(url, useCitoid));
    const raw = new TextDecoder().decode(bytes);
    if (/html/i.test(type) || /^\s*</.test(raw)) ({ title, text, images } = htmlToText(raw, url));
    else text = raw;
  }
  if (text.trim().length < 200) fail(`${ref} has almost no readable text (${text.trim().length} characters): it may need a browser to render`);
  const citation = fs.existsSync(ref) ? { title, authors: [], url } : await lookUp(url, useCitoid);
  const source = addSourceFrom(url, citation.title || title || url, text, citation);
  if (images.length) source.images = images;
  saveSource(source);
  return source;
}

async function archiveCopy(url: string): Promise<{ url: string; fresh: boolean }> {
  try {
    const r = await fetch(`https://web.archive.org/save/${url}`, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(90000) });
    const i = r.url.indexOf("web.archive.org/web/");
    if (i >= 0) return { url: `https://${r.url.slice(i)}`, fresh: true };
    const loc = r.headers.get("content-location");
    if (loc?.startsWith("/web/")) return { url: `https://web.archive.org${loc}`, fresh: true };
  } catch {
    /* fall back to an existing snapshot */
  }
  const v = (await getJson(`https://archive.org/wayback/available?url=${encodeURIComponent(url)}`).catch(() => null)) as {
    archived_snapshots?: { closest?: { available?: boolean; url?: string } };
  } | null;
  const snap = v?.archived_snapshots?.closest;
  if (snap?.available && snap.url) return { url: snap.url.replace(/^http:/, "https:"), fresh: false };
  fail("the Internet Archive couldn't save this page and has no earlier copy of it");
}

// ----------------------------------------------------------------- tree

/** A folder as Tree-diagram source: folders first, .gitignore respected. */
function folderTree(root: string, maxDepth: number, hidden: boolean): string {
  if (!fs.existsSync(root)) fail(`there's no folder at ${root}`);
  if (!fs.statSync(root).isDirectory()) fail(`${root} is not a folder`);
  const PER_FOLDER = 25;
  let budget = 400;
  const out = [`${path.basename(path.resolve(root))}/`];
  const walk = (dir: string, depth: number, rules: ReturnType<typeof ignore>) => {
    // Each folder's .gitignore adds to the rules from above (an
    // approximation of git's per-folder scoping, close enough for a diagram).
    let local = rules;
    const gi = path.join(dir, ".gitignore");
    if (!hidden && fs.existsSync(gi)) local = ignore().add(rules).add(fs.readFileSync(gi, "utf8"));
    const entries = fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => hidden || (!e.name.startsWith(".") && !TREE_SKIP.includes(e.name)))
      .filter((e) => {
        if (hidden) return true;
        const rel = path.relative(root, path.join(dir, e.name)) + (e.isDirectory() ? "/" : "");
        return !local.ignores(rel);
      })
      .sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
    let shown = 0;
    for (const e of entries) {
      if (shown === PER_FOLDER || budget === 0) break;
      out.push(`${"  ".repeat(depth)}${e.name}${e.isDirectory() ? "/" : ""}`);
      shown++;
      budget--;
      if (e.isDirectory() && depth < maxDepth) walk(path.join(dir, e.name), depth + 1, local);
    }
    if (shown < entries.length) out.push(`${"  ".repeat(depth)}… ${entries.length - shown} more`);
  };
  walk(root, 1, ignore());
  return out.join("\n");
}

// ------------------------------------------------------------- commands

/** A decision for an agent to read: open, or what was chosen and why. */
function describeDecision(d: Decision): string {
  const opts = d.options.map((o) => `    ${o.key}  ${o.title}${o.recommended ? " (recommended)" : ""}${o.key === d.chose ? "  ← chosen" : ""}`).join("\n");
  const status = d.chose ? `chosen: ${d.chose}${d.why ? `, because: ${d.why}` : " (no reason given)"}` : d.ticked.length > 1 ? `open: more than one box is ticked (${d.ticked.join(", ")})` : "open";
  return `${d.id}  ${d.question}\n  ${status}\n${opts}`;
}

const DIAGRAM_HELP = KINDS.map((k) => `${k.name} (${k.kind})\n  ${k.help}\n  Example:\n${k.example.split("\n").map((l) => "    " + l).join("\n")}`).join("\n\n");

/** Run from a checkout's cli/dist, a bundle older than the code beside it
 *  is said: what was changed since isn't in it (`npm run build:cli`). */
function staleBuild(): string | null {
  const self = process.argv[1] ? path.resolve(process.argv[1]) : "";
  if (path.basename(path.dirname(self)) !== "dist") return null;
  const root = path.resolve(path.dirname(self), "..", "..");
  if (!fs.existsSync(path.join(root, "cli", "simplesaurus.ts"))) return null;
  let built: number;
  try {
    built = fs.statSync(self).mtimeMs;
  } catch {
    return null;
  }
  const newer = (dir: string): string | null => {
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return null;
    }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name === "dist" || e.name === "node_modules" || e.name.startsWith(".")) continue;
        const n = newer(p);
        if (n) return n;
      } else if (/\.(ts|md)$/.test(e.name) && fs.statSync(p).mtimeMs > built) return p;
    }
    return null;
  };
  const changed = newer(path.join(root, "cli")) ?? newer(path.join(root, "src"));
  return changed ? `warning: this simplesaurus was built before ${path.relative(root, changed)} last changed, so it may not do what that code does. Run npm run build:cli in ${root}.\n` : null;
}

async function main() {
  const stale = staleBuild();
  if (stale) process.stderr.write(stale);
  // A document that stores no layout has the one chosen in Settings.
  setDefaultLayout(readConfig().defaultLayout);
  const [cmd, ...rest] = positional;
  // (`diagram --help` is its own, and an add-on's options are the add-on's.)
  if (cmd && cmd !== "help" && cmd !== "diagram" && cmd !== "addon" && has("help")) return void process.stdout.write(helpFor(HELP, cmd) || HELP);
  const wrong = cmd ? wrongFlags(cmd, [...flags.keys()]) : null;
  if (wrong) fail(wrong);
  switch (cmd) {
    case undefined:
    case "help":
      return void process.stdout.write(HELP);

    case "path":
      return console.log(library());

    case "list":
    case "templates": {
      const templates = cmd === "templates" || has("templates");
      const at = pageAsked(0);
      const sort = sortAsked("modified", "title", "words");
      const every: (Doc & { words: number })[] = [];
      for (const { id, file, title, modified, text } of eachDoc(templates, templates ? anyFolder() : chosenFolders())) every.push({ id, file, title, modified, words: wordsIn(withoutInk(text)) });
      const docs = pageOf(every.sort(inOrder[sort]), at.limit, at.page);
      if (has("json")) return console.log(JSON.stringify(docs.map(({ id, title, modified, words }) => ({ id, title, modified: new Date(modified).toISOString(), words })), null, 2));
      if (cmd === "templates") {
if (!docs.length) return void process.stderr.write("There are no templates in the library\n");
                // Each template's first guide says what it is for: the name to pass
        // to `new --template`, then that.
        for (const d of docs) {
          const name = d.id.replace(/^Templates\//, "").replace(/\.md$/, "");
          const use = /^\*([^*\n][^\n]*?)\*[ \t]*$/m.exec(fs.readFileSync(d.file, "utf8"))?.[1].replace(/\s+/g, " ") ?? d.title;
          console.log(`${name}\n    ${use}`);
        }
        return;
      }
      for (const d of docs) console.log(`${d.id}\t${d.title}\t${dayOf(d.modified)}\t${many(d.words, "word")}`);
      return sayMore(every.length, docs.length, at);
    }

    case "home": {
      // The library at a glance, for a home page that isn't the app's (the
      // Neovim plugin's): every document with what is waiting in it, the
      // folders, and the Markdown files opened from outside the library.
      if (!has("json")) fail("home --json (the library at a glance, for an editor's home page)");
      const docs = listDocs(false).map((d) => {
        const md = readDoc(d.file);
        const items = reviewItems(md);
        return {
          id: d.id,
          title: d.title,
          modified: new Date(d.modified).toISOString(),
          notes: items.filter((i) => i.kind === "note").length,
          suggestions: items.filter((i) => i.kind === "suggestion").length,
          decisions: parseDecisions(upgradeDecisions(md)).filter((x) => x.chose === null).length,
        };
      });
      const folders = listFolders().map((f) => ({ path: f, documents: docs.filter((d) => path.posix.dirname(d.id) === f).length }));
      // (The app's list, on this computer only: outside.rs. Newest first.)
      let other: { file: string; title: string }[] = [];
      try {
        const listed: unknown = JSON.parse(fs.readFileSync(path.join(path.dirname(configFile()), "other-files.json"), "utf8"));
        other = (Array.isArray(listed) ? listed : []).filter((f): f is string => typeof f === "string").flatMap((f) => {
          const d = outsideDoc(f);
          return d ? [{ file: d.file, title: d.title }] : [];
        });
      } catch {
        /* none opened yet */
      }
      return console.log(JSON.stringify({ library: library(), docs, folders, other }, null, 2));
    }

    case "search": {
      const query = rest.join(" ").trim();
      if (!query) fail("search <words> [--folder F]… [--not-folder F]… [--whole-words] [--sort best|modified|title|words] [--limit N] [--page N] [--json]");
      const where = chosenFolders();
      const sort = sortAsked("best", "modified", "title", "words");
      const at = pageAsked(has("json") ? 0 : 20);
      const { found, terms, near, searched } = searchLibrary(eachDoc(false, where), query, { wholeWords: has("whole-words") });
      if (sort !== "best") found.sort(inOrder[sort]);
      const shown = pageOf(found, at.limit, at.page);
      if (has("json")) return console.log(JSON.stringify(shown.map((f) => ({ ...f, modified: new Date(f.modified).toISOString() })), null, 2));
      if (!found.length) {
        process.stderr.write(`Nothing in ${many(searched, "document")} has all of: ${query}\n`);
        // Which word to change, for the next try.
        if (terms.length > 1) process.stderr.write(`On their own: ${terms.map((t) => `${t.term} in ${t.docs}`).join(", ")}\n`);
        if (near.length) process.stderr.write(`Closest:\n${near.map((n) => `  ${n.id}\t${n.title}\thas ${n.has.join(", ")}`).join("\n")}\n`);
        return;
      }
      for (const f of shown) {
        const lines = f.count ? `\t${many(f.count, "line")}${f.apart ? ", the words in different ones" : ""}` : "";
        console.log(`${f.id}\t${f.title}${lines}\t${dayOf(f.modified)}\t${many(f.words, "word")}${f.old ? "\tmay be out of date" : ""}`);
        let under = "";
        for (const l of f.lines) {
          if (l.heading !== under && l.heading !== f.title) console.log(`  § ${l.heading}`);
          under = l.heading;
          console.log(`  ${l.line}: ${excerpt(l.text, query)}`);
        }
        if (f.start) console.log(`  starts: ${excerpt(f.start, "")}`);
      }
      // Where the rest are, so the next search can be of the right folder.
      const folders = byFolder(found.map((f) => f.id), where.onlyIn.length === 1 ? where.onlyIn[0] : "");
      if (found.length > shown.length && folders.length > 1) process.stderr.write(`By folder: ${folders.slice(0, 8).map((f) => `${f.folder} ${f.count}`).join(", ")}${folders.length > 8 ? `, and ${folders.length - 8} more folders` : ""}\n`);
      return sayMore(found.length, shown.length, at);
    }

    case "read":
      return void process.stdout.write(fs.readFileSync(resolveDoc(rest[0], true).file, "utf8"));

    case "new": {
      const written = has("stdin") || flag("file") ? input() : "";
      let template = "";
      if (flag("template")) {
        const t = inLibrary(resolveDoc(flag("template")!.replace(/^Templates\//, "Templates/"), true), "templates are its Templates folder's");
        // The template's own name-and-category line stays with the template.
        template = fs.readFileSync(t.file, "utf8").replace(/^[ \t]*<!-- simplesaurus:template[^\n]*-->[ \t]*\n(?:[ \t]*\n)?/m, "").replaceAll("{{date}}", isoToday());
      }
      // Replace the template's first heading, or start with one.
      const titled = (body: string) =>
        !flag("title") ? body : /^# .*$/m.test(body) ? body.replace(/^# .*$/m, `# ${flag("title")}`) : `# ${flag("title")}\n\n${body}`;
      const body = titled(template + (template && written ? `\n${written}` : written));
      const id = create(body || "# Untitled\n", has("as-template"), flag("folder") ?? "");
      // What an agent wrote into it counts for the AI use line; the
      // template's guide and the title don't.
      const session = aiSession();
      if (written.trim() && session && !has("as-template")) {
        const doc = resolveDoc(id, true);
        const md = readDoc(doc.file);
        writeWhole(doc.file, normalise(recordAiUse(titled(template), md, { id: session, date: isoToday(), url: sessionUrl(process.env), model: writingModel(path.join(HOME, ".claude", "projects"), session) })), md);
      }
      return console.log(id);
    }

    case "folders": {
      const all = listFolders();
      if (!has("depth") && !has("json")) return all.forEach((f) => console.log(f));
      const depth = has("depth") ? Number(flag("depth")) : Infinity;
      if (!(depth >= 1)) fail("--depth is a number from 1");
      // How many documents are in each, and in the folders inside it.
      const inside = new Map<string, number>();
      for (const f of all) {
        const n = docNames(path.join(library(), f)).length;
        for (let up = f; ; up = up.slice(0, up.lastIndexOf("/"))) {
          inside.set(up, (inside.get(up) ?? 0) + n);
          if (!up.includes("/")) break;
        }
      }
      const shown = all.filter((f) => f.split("/").length <= depth).map((f) => ({ path: f, documents: inside.get(f) ?? 0 }));
      if (has("json")) return console.log(JSON.stringify(shown, null, 2));
      for (const f of shown) console.log(`${f.path}\t${many(f.documents, "document")}`);
      if (shown.length < all.length) process.stderr.write(`${many(all.length - shown.length, "folder")} inside these: a larger --depth lists them\n`);
      return;
    }

    case "folder": {
      const [what, folder, name] = rest;
      if (what === "new" && folder !== undefined) return console.log(newFolder(folder));
      if (what === "rename" && folder !== undefined && name !== undefined) return console.log(renameFolder(folder, name));
      if (what === "move" && folder !== undefined) return console.log(moveFolder(folder, flag("to") ?? fail("folder move needs --to <folder> (\"\" for the library itself)")));
      return fail("folder new <path>, folder rename <path> <new name>, or folder move <path> --to <folder>");
    }

    case "move": {
      const doc = inLibrary(resolveDoc(rest[0]), "only its documents have a folder there to move to");
      if (doc.id.startsWith("Templates/")) fail("templates stay in Templates");
      let to = (flag("to") ?? fail("move needs --to <folder> (\"\" for the library itself)")).replace(/^\/+|\/+$/g, "");
      if (!validFolder(to)) fail(`not a folder name Simplesaurus allows: ${to}`);
      fs.mkdirSync(path.join(library(), to), { recursive: true });
      // As it is on disk: "NOTES" is the folder Notes on Windows and macOS.
      if (to) to = onDisk(path.join(library(), to)) ?? to;
      const dir = path.join(library(), to);
      if (path.resolve(dir) === path.resolve(path.dirname(doc.file))) return console.log(doc.id);
      // Its images from this computer go with it.
      let text = fs.readFileSync(doc.file, "utf8");
      let moved = carryImages(library(), path.dirname(doc.file), dir, text);
      const name = moveDocument(doc.file, dir);
      const latest = fs.readFileSync(path.join(dir, name), "utf8");
      if (latest !== text) {
        text = latest;
        moved = carryImages(library(), path.dirname(doc.file), dir, text);
      }
      // Its image links, rewritten for the new folder: over the text they
      // were made from only (Simplesaurus may have saved it meanwhile; then
      // from what it holds now).
      for (let tries = 0; moved.text !== text; tries++) {
        try {
          writeWhole(path.join(dir, name), moved.text, text);
          break;
        } catch (e) {
          if (!(e instanceof Changed) || tries === 2) throw e;
          text = fs.readFileSync(path.join(dir, name), "utf8");
          moved = carryImages(library(), path.dirname(doc.file), dir, text);
        }
      }
      tidyImages(library(), moved.old);
      const id = (to ? `${to}/` : "") + name;
      noteAgentWrite(id);
      sideFilesMoved(library(), doc.id, id);
      relinked(new Map([[doc.id, id]]));
      return console.log(id);
    }

    case "write": {
      const doc = resolveDoc(rest[0], true);
      const text = input();
      if (!text.trim()) fail("nothing to write (give the Markdown on stdin or with --file)");
      const id = save(doc, keepFrontMatter(readDoc(doc.file), text));
      const words = wordsIn(withoutFrontMatter(withoutInk(text)).replace(/<!--[\s\S]*?-->/g, ""));
      process.stderr.write(`Wrote ${words} words to ${id}\n`);
      return console.log(id);
    }

    case "append": {
      const doc = resolveDoc(rest[0], true);
      const text = input();
      if (!text.trim()) fail("nothing to append");
      const md = readDoc(doc.file);
      return console.log(save(doc, appendBlock(md, text), md));
    }

    case "open": {
      const doc = inLibrary(resolveDoc(rest[0], true), "Simplesaurus opens a file outside it from the file itself (Open with, or its Open button)");
      const request = path.join(library(), ".simplesaurus-open");
      fs.writeFileSync(request, doc.id);
      // The running app takes the request at once (it watches the folder).
      for (let i = 0; i < 30 && fs.existsSync(request); i++) await new Promise((r) => setTimeout(r, 100));
      if (!fs.existsSync(request)) return console.log(`Opened ${doc.id} in Simplesaurus: it's on screen now.`);
      console.log(`Simplesaurus isn't running, so ${doc.id} isn't on screen yet. It opens when Simplesaurus next starts; tell the user the document is ready.`);
      process.exitCode = 2;
      return;
    }

    case "delete": {
      const doc = inLibrary(resolveDoc(rest[0], true), "the trash is the library's");
      // As the app does (files.ts).
      moveToTrash(library(), doc.id, doc.file);
      noteAgentWrite(doc.id);
      return console.log(`Moved ${doc.id} to the trash (restore it from the trash icon on Simplesaurus's home page)`);
    }

    case "export": {
      const target = flag("for");
      if (target !== undefined && !TARGETS.some((t) => t.id === target)) throw new Error(`--for takes ${TARGETS.map((t) => t.id).join(", ")}`);
      const compat = { ...(target ? compatFor(target as Target) : {}) };
      if (has("pandoc")) compat.pandoc = compat.citeKeys = true;
      if (has("ascii")) compat.plainDiagrams = true;
      if (has("underlined")) compat.underlinedHeadings = true;
      // Add-ons' pictures as web links, as Standard Markdown has them, unless asked not to.
      compat.addonLinks = !has("no-addon-links") && (target ? compatFor(target as Target).addonLinks : true);
      const doc = resolveDoc(rest[0]);
      const md = readDoc(doc.file);
      const format = flag("format") ?? "markdown";
      if (format !== "markdown" && format !== "docx") throw new Error("--format takes markdown or docx");
      const bibliography = flag("bibliography");
      if (bibliography !== undefined && !/\.(bib|json)$/i.test(bibliography)) throw new Error("--bibliography takes a file ending in .bib (BibTeX) or .json (CSL JSON)");
      if (bibliography !== undefined && format !== "markdown") throw new Error("--bibliography goes with Markdown (leave out --format)");
      if (bibliography !== undefined) {
        compat.citeKeys = true;
        fs.writeFileSync(bibliography, exportSources(md, /\.bib$/i.test(bibliography) ? "bibtex" : "csl"));
        process.stderr.write(`Wrote the sources to ${path.resolve(bibliography)}\n`);
      }
      // Add-ons' blocks drawn (src/addons/export-blocks.ts): a link for Markdown, a PNG for Word.
      const { drawings, languages } = await exportDrawings(md, findAddons(addonsDir()).addons, format === "docx" ? ["png"] : compat.addonLinks ? ["link"] : []);
      if (format === "markdown") return void process.stdout.write(exportMarkdown(md, citationStyle(), { ...compat, ...(bibliography ? { bibliography: path.basename(bibliography) } : {}) }, (m) => placeBlocks(m, languages, drawings, compat.addonLinks ? "link" : "text").md));
      // Pandoc's forms are Markdown's: in a Word file they would show as written.
      compat.pandoc = compat.citeKeys = false;
      const out = flag("out");
      if (!out) throw new Error("--format docx needs --out <file.docx>");
      // A4, turned for an A4 landscape layout; its images from beside it.
      const landscape = parseLayout(readMeta(md, "layout").at(-1)) === "a4-landscape";
      const dir = path.dirname(doc.file);
      const lib = path.resolve(library());
      let pictures = new Map<string, string>();
      const text = exportMarkdown(md, citationStyle(), compat, (m) => {
        const p = placeBlocks(m, languages, drawings, "png");
        pictures = p.images;
        return p.md;
      }, true);
      const bytes = await markdownToWord(text, {
        title: titleOf(md) ?? path.basename(doc.file, ".md"),
        paper: landscape ? { width: 297, height: 210 } : { width: 210, height: 297 },
        authorDate: isAuthorDate(citationStyle()),
        image: async (src) => {
          const drawn = pictures.get(src);
          if (drawn) {
            const size = pictureSize(drawings.get(src.replace(/\.png$/, "")));
            return { bytes: Buffer.from(drawn.slice(drawn.indexOf(",") + 1), "base64"), ...(size ? { size } : {}) };
          }
          if (/^[a-z]+:/i.test(src) || src.startsWith("/")) return null;
          const file = path.resolve(dir, decodeURIComponent(src.split(/[?#]/)[0]));
          if (!file.startsWith(lib + path.sep) || !fs.existsSync(file)) return null;
          return { bytes: new Uint8Array(fs.readFileSync(file)) };
        },
      });
      try {
        fs.writeFileSync(out, bytes);
      } catch (e) {
        const { code } = e as NodeJS.ErrnoException;
        // (Word holds the file it has open: EBUSY, or EPERM.)
        if (code === "EBUSY" || (code === "EPERM" && process.platform === "win32")) fail(`${out} is open in another program (Word?): close it there, or choose another file with --out`);
        if (code === "ENOENT") fail(`there is no folder ${path.dirname(path.resolve(out))} to write ${path.basename(out)} in`);
        throw e;
      }
      return console.log(path.resolve(out));
    }

    case "addons": {
      const { addons, broken } = findAddons(addonsDir());
      if (has("json")) return console.log(JSON.stringify({ addons: addons.map((a) => a.manifest), broken }, null, 2));
      if (!addons.length && !broken.length) return console.log(`No add-ons. An add-on is a folder in ${addonsDir()}`);
      for (const { manifest: m } of addons) {
        console.log(`${m.id}\t${m.name} ${m.version}`);
        for (const b of m.blocks) console.log(`    \`\`\`${b.language}  ${b.title}`);
        for (const c of m.commands) console.log(`    ${c.id}  ${c.description}`);
      }
      for (const b of broken) console.log(`${path.basename(b.dir)}\tnot working: ${b.error}`);
      return;
    }

    case "addon": {
      const [id, what, ...words] = rest;
      if (!id || !what) fail("usage: simplesaurus addon <add-on> <command> [--doc <doc>] [words…] (simplesaurus addons lists them)");
      const { addons, broken } = findAddons(addonsDir());
      const addon = addons.find((a) => a.manifest.id === id);
      if (!addon) {
        const b = broken.find((x) => path.basename(x.dir) === id);
        fail(b ? `the add-on ${id} isn't working: ${b.error}` : `no add-on ${id} (simplesaurus addons lists them)`);
      }
      // Only the options each takes: an unknown one would take the word
      // after it and be ignored, so the add-on ran without either.
      const takes = what === "skill" ? [] : what === "render" ? ["file", "dark", "svg", "markdown"] : what === "source" ? ["doc"] : what === "set" ? ["doc", "file"] : ["doc"];
      const unknown = [...flags.keys()].filter((k) => !takes.includes(k));
      if (unknown.length)
        fail(`simplesaurus addon ${id} ${what} doesn't take ${unknown.map((k) => `--${k}`).join(", ")}${takes.length ? ` (it takes ${takes.map((k) => `--${k}`).join(", ")})` : ""}. Nothing was run. To give the add-on a word starting with --, put it after a lone --.`);
      if (what === "skill") return void process.stdout.write(addonSkill(addon));
      const doc = flag("doc") ? resolveDoc(flag("doc"), true) : null;
      let seen = doc ? readDoc(doc.file) : "";
      let docId = doc?.id ?? null;
      const answers = {
        document: docId,
        read: () => (doc ? (seen = readDoc(doc.file)) : ""),
        write: (text: string) => {
          if (!doc) return;
          docId = save({ ...doc, id: docId! }, text, seen);
          seen = text;
        },
        notify: (m: string) => void process.stderr.write(`${addon.manifest.name}: ${m}\n`),
        file: () => doc?.file ?? null,
      };
      try {
        if (what === "render") {
          const language = words[0] ?? addon.manifest.blocks[0]?.language;
          if (!language) fail(`${id} draws no blocks`);
          const given = input();
          const got = await withAddon(addon, answers, (r) => renderAddon(r, language, given, has("dark") ? "dark" : "light"));
          if (got.error) fail(got.error);
          // As the file keeps it (src/addons/file-form.ts): the drawing, then its source.
          if (has("markdown")) return void process.stdout.write(fenced(language, artOf(got), given.trimEnd()) + "\n");
          return void process.stdout.write(((has("svg") ? got.svg : got.text ?? got.svg) ?? "").trimEnd() + "\n");
        }
        if (what === "source" || what === "set") {
          // One of its blocks, by number (1, the first, unless given).
          if (!doc) fail(`usage: simplesaurus addon ${id} ${what} --doc <doc> [n]`);
          const languages = addon.manifest.blocks.map((b) => b.language);
          const was = readDoc(doc.file);
          const all = addonBlocksIn(was, languages);
          const n = Number(words[0] ?? 1);
          const d = all[n - 1];
          if (!d) fail(all.length ? `${doc.id} has ${all.length} ${id} block${all.length === 1 ? "" : "s"}; there is no ${words[0]}` : `${doc.id} has no ${id} blocks`);
          if (what === "source") return void process.stdout.write(d.source.trimEnd() + "\n");
          const source = input().trimEnd();
          if (!source) fail("no source (give it on stdin or with --file)");
          const got = await withAddon(addon, answers, (r) => renderAddon(r, d.language, source));
          if (got.error) fail(got.error);
          docId = save(doc, was.replace(d.whole, fenced(d.language, artOf(got), source)), was);
          return console.log(`Drew block ${n} again in ${docId}.`);
        }
        if (what === "draw") {
          // Blocks not drawn yet (all source), or edited elsewhere, drawn.
          if (!doc) fail(`usage: simplesaurus addon ${id} draw --doc <doc>`);
          const languages = addon.manifest.blocks.map((b) => b.language);
          const was = readDoc(doc.file);
          const problems: string[] = [];
          const { md, drawn } = await withAddon(addon, answers, (r) =>
            drawBlocks(was, languages, async (language, source) => {
              const got = await renderAddon(r, language, source);
              if (got.error) {
                problems.push(got.error);
                return null;
              }
              return artOf(got);
            }),
          );
          if (drawn) docId = save(doc, md, was);
          console.log(`Drew ${drawn} block${drawn === 1 ? "" : "s"} in ${docId}.`);
          for (const p of problems) process.stderr.write(`Not drawn: ${p}\n`);
          return;
        }
        if (!addon.manifest.commands.some((c) => c.id === what)) fail(`${id} has no command ${what}: ${addon.manifest.commands.map((c) => c.id).join(", ") || "it has none"}`);
        const got = await withAddon(addon, answers, (r) => runAddon(r, what, words, docId));
        if (got.message) console.log(got.message);
        if (docId && docId !== doc?.id) console.log(docId);
        return;
      } catch (e) {
        fail(`${id}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }

    case "skill": {
      if (rest[0] !== "diagrams" || (rest[1] && rest[1] !== "on" && rest[1] !== "off")) fail("usage: simplesaurus skill diagrams [on|off]");
      if (!rest[1]) return console.log(`Diagrams in chat is ${diagramSkillOn() ? "on" : "off"}.`);
      return console.log(setDiagramSkill(rest[1] === "on"));
    }

    case "diagram": {
      if (flag("redraw")) {
        // Redraw from the stored sources: drawings from an older renderer
        // always; hand-edited ones only with --force.
        const doc = resolveDoc(flag("redraw")!, true);
        const was = readDoc(doc.file);
        const drawn = redrawDiagrams(was, has("force"));
        const { skipped } = drawn;
        // A chart whose table of numbers was changed in another editor is
        // drawn again from the table too.
        const md = redrawCharts(drawn.md);
        const arts = (text: string) => chartsIn(text).map((c) => c.art);
        const before = arts(drawn.md);
        const redrawn = drawn.redrawn + arts(md).filter((art, i) => art !== before[i]).length;
        // Sources whose drawing is gone go too (save drops them).
        const { dropped } = dropOrphanSources(md);
        if (redrawn || dropped) save(doc, md, was);
        process.stderr.write(`Redrew ${redrawn} diagram${redrawn === 1 ? "" : "s"} in ${doc.id}.${dropped ? ` Removed ${dropped} source${dropped === 1 ? "" : "s"} of diagrams no longer in it.` : ""}${skipped ? ` ${skipped} edited by hand left as they are (add --force to redraw them from their source).` : ""}\n`);
        return;
      }
      if (has("source")) {
        // For an editor that changes a diagram where it is (the Neovim
        // plugin's): what the diagram in this Markdown was drawn from.
        const found = chartsIn(input())[0];
        if (!found) fail("no diagram in that Markdown (a ```kind block with its drawing)");
        if (!found.source.trim())
          fail(hasTable(found.kind) ? `a ${found.kind} chart is drawn from the table of numbers under it: change the table, and the chart is drawn again when the document is saved in Simplesaurus` : `this ${found.kind} diagram's drawing was changed by hand and can't be read back, and it has no source under it`);
        return console.log(JSON.stringify({ kind: found.kind, source: found.source }));
      }
      const kind = rest[0] as DiagramKind | undefined;
      if (!kind || has("help")) return void process.stdout.write(DIAGRAM_HELP + "\n");
      if (!KINDS.some((k) => k.kind === kind)) fail(`unknown diagram kind “${kind}” (${KINDS.map((k) => k.kind).join(", ")})`);
      const source = flag("from-folder")
        ? (kind === "tree" ? folderTree(flag("from-folder")!, Number(flag("depth") ?? 3), has("hidden")) : fail("--from-folder only works with tree"))
        : input();
      if (!source.trim()) fail("no diagram source (give it on stdin or with --file; see simplesaurus diagram --help)");
      // Versions of one diagram drawn together, for a chat or a terminal.
      if (has("compare")) {
        if (!has("art") || flag("into") || flag("caption")) fail("--compare draws versions together for a chat: use it with --art, without --into or --caption");
        for (const w of compareWarnings(kind, source)) process.stderr.write(`warning: ${w}\n`);
        const art = compareArt(kind, source);
        return void process.stdout.write((has("ascii") ? plainArt(art) : art) + "\n");
      }
      const drawn = diagramBlock(kind, source.trimEnd());
      const { art } = drawn;
      let { markdown } = drawn;
      // With a caption, the diagram is a numbered figure ("Figure N").
      let figId: string | null = null;
      if (flag("caption")) {
        const taken = flag("into") ? figureIds(fs.readFileSync(resolveDoc(flag("into")!, true).file, "utf8")) : [];
        figId = flag("id") ?? figureId(flag("caption")!, taken);
        // After the diagram's block (its drawing, and its source if in view).
        const fence = /^```[\s\S]*?\n```/.exec(markdown)![0];
        markdown = markdown.replace(fence, `${fence}\n\n${diagramCaption(figId, flag("caption")!)}`);
      }
      for (const w of diagramWarnings(kind, source)) process.stderr.write(`warning: ${w}\n`);
      // The drawing alone, for a chat or a terminal: nothing to edit later.
      if (has("art")) {
        if (flag("into") || flag("caption")) fail("--art prints the drawing alone: leave out --into and --caption");
        // In a document a wide drawing is scaled to fit; a terminal wraps it.
        const wide = Math.max(...art.split("\n").map(strWidth));
        if (wide > 100) process.stderr.write(`warning: the drawing is ${wide} columns wide, and a terminal narrower than that wraps it, which breaks the drawing. Shorten labels or lay it out top to bottom.\n`);
        return void process.stdout.write((has("ascii") ? plainArt(art) : art) + "\n");
      }
      if (flag("into")) {
        const doc = resolveDoc(flag("into"), true);
        const md = readDoc(doc.file);
        const section = flag("section");
        let next: string;
        const after = flag("after");
        if (after && section) fail("give --section or --after, not both");
        if (after) {
          // Just after the paragraph holding that text (its source moves to
          // the end of the file on save).
          try {
            next = insertAfterParagraph(md, after, markdown);
          } catch (e) {
            fail((e as Error).message);
          }
        } else if (section) {
          // The block goes at the end of the section; a figure's hidden
          // details go with the others at the end of the file.
          const hidden = metaBlocks(markdown)[0] ?? "";
          next = writeSection(md, section, markdown.replace(hidden, "").trim(), "append").trimEnd() + "\n\n" + hidden + "\n";
        } else next = appendBlock(md, markdown);
        const id = save(doc, next, md);
        process.stderr.write(`Added this ${kind} diagram to ${section ? `“${findHeading(md, section).text}” in ` : after ? `after “${after}” in ` : ""}${id}:\n${art}\n`);
        if (figId) process.stderr.write(`It is figure “${figId}”: refer to it in the text as [[fig:${figId}]].\n`);
      } else console.log(markdown);
      return;
    }

    case "source": {
      const sub = rest[0];
      if (sub === "add") {
        const ref = rest[1] ?? fail("source add needs a web address, DOI, file path, or a document in the organisation's shared folder");
        // Several ranges ("--lines 1-8,231-240"): one source each.
        const ranges = flag("lines")?.split(",").map((r) => r.trim()).filter(Boolean) ?? [undefined];
        const forDoc = flag("for") ? resolveDoc(flag("for")!, true).id : null;
        const added: Source[] = [];
        for (const range of ranges) {
          const s = await addSource(ref, !has("no-citoid"), range);
          if (forDoc) {
            s.docs = [...new Set([...(s.docs ?? []), forDoc])];
            saveSource(s);
          }
          added.push(s);
          const n = sourcePages(s).length;
          console.log(`${s.id}\t${s.title}\t${s.text.length} characters, ${n} page${n > 1 ? "s" : ""}`);
        }
        const one = added.length === 1 ? added[0] : null;
        const n = one ? sourcePages(one).length : 0;
        process.stderr.write(
          one
            ? `Now read all of it: simplesaurus source read ${one.id}${n > 1 ? " (then --page 2 … " + n + ")" : ""}\n`
            : `Now read them all: simplesaurus source read ${added.map((s) => s.id).join(" ")}\n`,
        );
        // Citing before reading is the commonest mistake: say what cite will ask for.
        process.stderr.write("Keep each ⟦receipt part …⟧ as you read: the first cite of a source needs them all, in order, as --receipt a1b2-c3d4-…\n");
        return;
      }
      if (sub === "read") {
        // Ids never contain spaces: split, so a zsh variable holding several works.
        const ids = rest.slice(1).flatMap((x) => x.split(/\s+/)).filter(Boolean);
        if (!ids.length) fail("source read <id> [<id> …] [--page N | --find \"text\"]");
        const sources = ids.map((id) => loadSource(id) ?? fail(`no source “${id}” (simplesaurus source list)`));
        const find = flag("find");
        const out: string[] = [];
        for (const s of sources) {
          const n = sourcePages(s).length;
          let page = Number(flag("page") ?? 1);
          if (find) {
            // The page holding a passage, to check a quote against it.
            const want = find.toLowerCase().replace(/\s+/g, " ");
            const hit = sourcePages(s).findIndex((p) => p.toLowerCase().replace(/^[ \t]*\d+│ ?/gm, "").replace(/\s+/g, " ").includes(want));
            if (hit < 0) fail(`“${find}” isn't in ${s.id} (spacing and case are ignored; the text must otherwise match)`);
            page = hit + 1;
            if (!s.verified) process.stderr.write(`Note: citing ${s.id} still needs its full receipt, from every page.\n`);
          }
          if (!(page >= 1 && page <= n)) fail(`${s.id} has ${n} page(s)`);
          out.push(renderPage(s, page - 1));
          if (sources.length > 1 && !find && n > 1 && page === 1) out.push(`(${s.id} has ${n} pages: read the rest with simplesaurus source read ${s.id} --page 2 …)`);
        }
        return console.log(out.join("\n\n"));
      }
      if (sub === "list") {
        const doc = flag("doc") ? resolveDoc(flag("doc")!, true).id : null;
        for (const s of listSources()) {
          if (doc && !s.docs?.includes(doc)) continue;
          console.log(`${s.id}\t${s.title}\t${s.url}${s.verified ? "" : "\t(not read in full yet)"}`);
        }
        return;
      }
      if (sub === "check-ai") {
        const id = rest[1] ?? fail("source check-ai <id> [--accurate] (simplesaurus source list)");
        const s = loadSource(id) ?? fail(`no source “${id}” (simplesaurus source list)`);
        if (s.code) fail(`${s.id} is code, not writing: there's nothing to check for AI writing`);
        if (aiOff()) fail("AI is disabled in Settings → General, so the source evaluator is off");
        process.stderr.write(`Checking ${s.id} for AI writing on this computer (up to a minute${has("accurate") ? ", longer with --accurate" : ""})…\n`);
        // As the app: the kept text, without image markers.
        const e = evaluateText(s.text.replace(/⟦[^⟧]*⟧/g, " "), has("accurate"));
        return console.log(has("json") ? JSON.stringify(e, null, 2) : evaluationText(e));
      }
      fail("source add <url|doi|file|org doc> [--for <doc>] · source read <id> [<id> …] [--page N | --find TEXT] · source list [--doc <doc>] · source check-ai <id> [--accurate]");
    }

    case "cite": {
      const ref = rest[0] ?? fail("cite which source? (simplesaurus source list)");
      const s = loadSource(ref);
      if (!s) {
        fail(
          /^(https?:|10\.)/.test(ref)
            ? `cite takes a source id, not an address: add and read the source first (simplesaurus source add ${ref}, then simplesaurus source read <id>)`
            : `no source “${ref}” (simplesaurus source list)`,
        );
      }
      // The receipt proves the whole source was read; it is asked for once
      // per source. Every citation still needs its own supporting quote.
      if (!s.verified || flag("receipt")) {
        const bad = checkReceipt(s, flag("receipt"));
        if (bad) fail(bad);
      }
      const badQuote = checkQuote(s, flag("quote"));
      if (badQuote) fail(badQuote);
      const after = flag("after") ?? fail('cite needs --after "the text in the document that the quote supports"');
      const doc = resolveDoc(flag("into") ?? fail("cite needs --into <doc>"), true);
      if (!s.docs?.includes(doc.id)) {
        s.docs = [...(s.docs ?? []), doc.id];
        saveSource(s);
      }
      const was = readDoc(doc.file);
      let md = was;
      const { key, isNew, entry } = ensureEntry(md, s, doc.id);
      md = keepDetails(citeAfter(setEntry(md, key, entry), after, key, has("narrative")), s);
      save(doc, md, was);
      if (!s.verified) saveSource({ ...s, verified: true });
      if (isNew) process.stderr.write(`Added a bibliography entry [^${key}]: ${entry}\n`);
      process.stderr.write(`Cited [^${key}] after “${after}”, supported by: “${flag("quote")!.trim()}”\n`);
      console.log(`[^${key}]`);
      return;
    }

    case "figure": {
      const sub = rest[0];
      if (sub === "list") {
        const doc = resolveDoc(rest[1] ?? fail("figure list <doc>"), true);
        const { figures, orphans } = readFigures(readDoc(doc.file));
        if (!figures.length && !orphans.length) return console.log(`${doc.id} has no figures.`);
        const what = (f: { diagram?: boolean; source: string; adapted: boolean; original: string }) => (f.diagram ? "diagram or chart" : `[^${f.source}]${f.adapted ? "\tadapted" : ""}\t${f.original}`);
        figures.forEach((f) => console.log(`Figure ${f.number}\t${f.id}\t${what(f)}`));
        // Details whose caption was changed or moved elsewhere: no number.
        orphans.forEach((f) => console.log(`no caption\t${f.id}\t${what(f)}\t(tie it again: simplesaurus figure tie ${doc.id} ${f.id} --caption "…")`));
        return;
      }
      if (sub === "tie") {
        const doc = resolveDoc(rest[1] ?? fail('figure tie <doc> <figure-id> --caption "words from its caption"'), true);
        const id = rest[2] ?? fail('figure tie <doc> <figure-id> --caption "words from its caption"');
        const words = flag("caption") ?? fail('figure tie needs --caption "words from the caption" (a caption starting *Figure N.* that has no figure)');
        const md = readDoc(doc.file);
        if (!readFigures(md).orphans.some((o) => o.id === id))
          fail(figuresIn(md).some((f) => f.id === id) ? `figure “${id}” already has its caption` : `${doc.id} has no figure “${id}” (simplesaurus figure list ${doc.id})`);
        const tied = tieFigure(md, id, words) ?? fail(`no caption without a figure contains “${words}” (a caption is a paragraph starting *Figure N.*)`);
        const saved = save(doc, tied, md);
        const n = figuresIn(fs.readFileSync(resolveDoc(saved, true).file, "utf8")).find((f) => f.id === id)?.number;
        process.stderr.write(`Tied figure “${id}” to its caption: it is Figure ${n ?? "?"} in ${saved}.\n`);
        return;
      }
      if (sub !== "add") fail('figure add <source-id> --image N --caption "…" --into <doc> [--section "Heading" | --after "text"] [--adapted] · figure list <doc> · figure tie <doc> <figure-id> --caption "…"');
      const s = loadSource(rest[1] ?? "") ?? fail(`no source “${rest[1] ?? ""}” (simplesaurus source list)`);
      // As for a citation: the source must have been read in full.
      if (!s.verified || flag("receipt")) {
        const bad = checkReceipt(s, flag("receipt"));
        if (bad) fail(bad);
      }
      if (!s.images?.length) fail(`${s.id} has no images on record (only web pages added with this version of simplesaurus do: add it again)`);
      const pick = flag("image") ?? fail(`figure add needs --image N: the number of an ⟦image N⟧ marker in ${s.id}`);
      const image = /^\d+$/.test(pick) ? s.images[Number(pick) - 1] : s.images.find((i) => i.url === pick);
      if (!image) fail(`${s.id} has no image “${pick}”: it has ${s.images.length}, numbered as the ⟦image N⟧ markers in its text`);
      const caption = flag("caption") ?? fail('figure add needs --caption "what the figure shows" (a title, like a sentence without a full stop)');
      // The image is published from the Internet Archive, so it must be public.
      const check = await checkPublic(image.url);
      if (check.verdict === "blocked") fail(`can't use this image: ${check.reason} Figures only use the Internet Archive's copy, never a local one, so images from non-public sources can't be figures.`);
      if (check.verdict === "confirm" && !has("confirm-public")) fail(`${check.reason} Ask the user; only if they say it may be made public, run again with --confirm-public.`);
      const doc = resolveDoc(flag("into") ?? fail("figure add needs --into <doc>"), true);
      process.stderr.write("Finding or making the Internet Archive's copy of the image…\n");
      const archived = await archivedImage(image.url);
      const was = readDoc(doc.file);
      let md = was;
      const { key, isNew, entry } = ensureEntry(md, s, doc.id);
      md = keepDetails(setEntry(md, key, entry), s);
      const id = flag("id") ?? figureId(caption, figureIds(md));
      if (figureIds(md).includes(id)) fail(`${doc.id} already has a figure “${id}”`);
      const block = figureMarkdown({ id, source: key, adapted: has("adapted"), original: image.url }, archived, caption, entryTitle(md, key));
      if (flag("section")) md = writeSection(md, flag("section")!, block, "append");
      else if (flag("after")) md = insertAfterParagraph(md, flag("after")!, block);
      else md = appendBlock(md, block);
      if (!s.docs?.includes(doc.id)) s.docs = [...(s.docs ?? []), doc.id];
      saveSource({ ...s, verified: true });
      const saved = save(doc, md, was);
      const n = figuresIn(normalise(md)).findIndex((f) => f.id === id) + 1;
      if (isNew) process.stderr.write(`Added a bibliography entry [^${key}]: ${entry}\n`);
      process.stderr.write(`Added Figure ${n} (${id}) to ${saved}. Refer to it in the text as [[fig:${id}]]; it becomes “Figure ${n}” and stays numbered.\n`);
      console.log(id);
      return;
    }

    case "replace": {
      const doc = resolveDoc(rest[0], true);
      if (flag("from-file")) {
        let edits: unknown;
        try {
          edits = JSON.parse(fs.readFileSync(flag("from-file")!, "utf8"));
        } catch (e) {
          fail(`--from-file: not JSON (${(e as Error).message})`);
        }
        if (!Array.isArray(edits)) fail('--from-file: a JSON list of {"old": "…", "new": "…"}');
        const md = readDoc(doc.file);
        let r: { md: string; count: number };
        try {
          r = replaceMany(md, edits as { old: string; new: string; all?: boolean }[]);
        } catch (e) {
          fail((e as Error).message);
        }
        const id = save(doc, r!.md, md);
        process.stderr.write(`Made ${(edits as unknown[]).length} edit${(edits as unknown[]).length === 1 ? "" : "s"} (${r!.count} place${r!.count === 1 ? "" : "s"}) in ${id}\n`);
        return console.log(id);
      }
      const old = flag("old") ?? fail('replace needs --old "exact text" --new "new text"');
      const next = flag("new") ?? fail('replace needs --new "new text" (use --new "" to delete)');
      const md = readDoc(doc.file);
      let r: { md: string; count: number };
      try {
        r = has("all") ? replaceAll(md, old, next) : { md: replaceText(md, old, next), count: 1 };
      } catch (e) {
        fail((e as Error).message);
      }
      const id = save(doc, r!.md, md);
      process.stderr.write(`Replaced “${old}”${has("all") ? ` in ${r!.count} place${r!.count === 1 ? "" : "s"}` : ""} in ${id}\n`);
      return console.log(id);
    }

    case "share": {
      const doc = inLibrary(resolveDoc(rest[0]), "only its documents are shared");
      const said = await askApp(library(), { ask: "share", doc: doc.id }, 10000);
      if (!said) {
        console.log(`Simplesaurus isn't running (or is a version from before this command could ask it), so ${doc.id} can't be shared yet: start Simplesaurus and run this again.`);
        process.exitCode = 2;
        return;
      }
      if ("error" in said) fail(said.error);
      return console.log(`The Share window for ${doc.id} is open in Simplesaurus: choose there who may view, suggest or edit, and send them a link.`);
    }

    case "sync": {
      if (has("now")) {
        if (rest.length) fail("sync --now syncs the whole library: leave the document out");
        // A sync waits on the network: give it the time git itself would.
        const said = await askApp(library(), { ask: "sync" }, 180000);
        if (!said) {
          console.log("Simplesaurus isn't running (or is a version from before this command could ask it): the library syncs when it next starts.");
          process.exitCode = 2;
          return;
        }
        if ("error" in said) fail(said.error);
        let failed = false;
        for (const { folder, outcome } of said.done as Synced[]) {
          const where = folder ? `“${folder}”: ` : "";
          if (outcome.Ok) console.log(where + syncSummary(outcome.Ok));
          else {
            failed = true;
            console.log(`${where}Couldn't sync: ${outcome.Err}`);
          }
        }
        if (failed) process.exitCode = 1;
        return;
      }
      const doc = inLibrary(resolveDoc(rest[0], true), "only its documents sync");
      const md = readDoc(doc.file);
      const want = rest[1];
      if (!want) return console.log(keptHere(md) ? "off" : "on");
      if (want !== "on" && want !== "off") fail("sync: on or off");
      if (orgFolder(library()) && doc.id.startsWith(`${orgFolder(library())}/`)) fail("documents in the organisation's folder are shared with its members: cloud sync can't be disabled for them");
      const id = save(doc, keepHere(md, want === "off"), md);
      return console.log(id);
    }

    case "refs": {
      // Everything in the document that the text can refer to, with what
      // to write for each: the save turns it into a link that stays numbered.
      const doc = resolveDoc(rest[0], true);
      const md = normalise(readDoc(doc.file));
      const lines: string[] = [];
      for (const f of figuresIn(md)) lines.push(`Figure ${f.number}\t[[fig:${f.id}]]\t${f.caption.text.slice(0, 70)}`);
      for (const x of readNumbered(md).items) lines.push(`${x.word} ${x.number}\t[[${PREFIX[x.kind]}:${x.id}]]\t${x.text}`);
      const hs = headingsIn(md);
      const o = headingOutline(hs, hs[0]?.level === 1, undefined, contentsHeading(md, hs));
      hs.forEach((h, i) => {
        if (i === 0 && h.level === 1) return;
        lines.push(`${sectionText(o.numbers[i], o.texts[i])}\t[[sec:${plainHeading(bare(h.text))}]]\t${"#".repeat(h.level)}`);
      });
      return console.log(lines.length ? lines.join("\n") : "Nothing to refer to yet: no headings, figures, captioned tables, numbered equations or theorems.");
    }

    case "headings": {
      // Number the headings, or take the numbers out. Nothing is stored:
      // the document numbers them while its first heading starts with 1.
      const doc = resolveDoc(rest[0], true);
      const md = readDoc(doc.file);
      const want = rest[1];
      const hs = headingsIn(md);
      const own = contentsHeading(md, hs);
      const first = hs.find((h, i) => !(i === 0 && h.level === 1) && i !== own);
      if (!want) return console.log(headingOutline(hs, hs[0]?.level === 1, undefined, own).numbers.some(Boolean) ? "numbered" : "plain");
      if (want !== "number" && want !== "plain") fail("simplesaurus headings <doc> [number|plain]");
      if (!first) fail(`${doc.id} has no headings below its title`);
      return console.log(save(doc, renumberHeadings(md, want === "number"), md));
    }

    case "contents": {
      // A contents list: a list of links to the headings, rebuilt on save.
      const doc = resolveDoc(rest[0], true);
      const md = readDoc(doc.file);
      const depth = flag("depth");
      if (depth && !/^[1-5]$/.test(depth)) fail("--depth is 1 to 5");
      if (flags.has("remove")) return console.log(save(doc, removeContents(md) ?? fail(`${doc.id} has no contents list`), md));
      // (One it has already is made again, as deep as asked: three levels unless said.)
      return console.log(save(doc, addContents(md, depth ? Number(depth) : undefined) ?? fail(`${doc.id} has no headings below its title to list`), md));
    }

    case "layout": {
      const doc = resolveDoc(rest[0], true);
      const md = readDoc(doc.file);
      const want = rest[1];
      if (!want) return console.log(parseLayout(readMeta(md, "layout").at(-1)));
      if (!isLayout(want)) fail(`layouts: ${LAYOUTS.map((l) => l.id).join(", ")}`);
      const id = save(doc, setMeta(md, "layout", layoutBlock(want)), md);
      return console.log(id);
    }

    case "pages": {
      // The app's page layout of the document (it records one each time it
      // lays the document out on screen): where each page starts.
      const doc = resolveDoc(rest[0], true);
      const mapFile = path.join(library(), ".simplesaurus-pages", `${doc.id.replace(/\//g, "__")}.json`);
      type PageMap = { hash: string; layout: string; pages: number; measured: string; breaks: { page: number; kind: string; part?: number; text: string; within?: string; section: string; emptyAtEndOfPreviousPage: number }[] };
      const read = (): PageMap | null => {
        try {
          return JSON.parse(fs.readFileSync(mapFile, "utf8"));
        } catch {
          return null;
        }
      };
      const md = () => readDoc(doc.file);
      const layoutTag = parseLayout(readMeta(md(), "layout").at(-1));
      if (layoutTag === "page" || layoutTag === "full")
        return console.log(`${doc.id} has the “${layoutTag}” layout, which has no pages. Choose a page layout first: simplesaurus layout ${doc.id} a4 (or a4-landscape, a4-book).`);
      // The app lays the document out again after a change (as when the
      // layout was just set): wait a little for the map to catch up.
      let map = read();
      for (let i = 0; i < 40 && (!map || map.hash !== diagramHash(md())); i++) {
        await new Promise((r) => setTimeout(r, 250));
        map = read();
      }
      if (!map || map.hash !== diagramHash(md())) {
        fail(`${map ? "the page layout on record is for an older version of" : "Simplesaurus hasn't laid out"} ${doc.id}. Page breaks are measured by the app on screen: run simplesaurus open ${doc.id}, then simplesaurus pages ${doc.id} again.`);
      }
      // Where each page starts in the file: the line holding its first text.
      const lines = md().split("\n");
      const plain = (t: string) => t.replace(/[*_`~\[\]\\]/g, "");
      const lineOf = (text: string, from: number, row = false) => {
        // A table row: a "|" line holding its first two cells.
        const probes = (row ? text.split(" | ").slice(0, 2) : [text]).map((p) => plain(p).slice(0, 40).trim()).filter(Boolean);
        if (!probes.length) return 0;
        for (let i = from; i < lines.length; i++) {
          const l = plain(lines[i]);
          if (row && !lines[i].trimStart().startsWith("|")) continue;
          if (probes.every((p) => l.includes(p))) return i + 1;
        }
        return 0;
      };
      if (has("json")) return console.log(JSON.stringify(map, null, 1));
      console.log(`${doc.id}: ${map.pages} page${map.pages === 1 ? "" : "s"} in the ${map.layout} layout (measured by the app, ${map.measured.slice(11, 16)} UTC).`);
      console.log("Page 1 starts at the top.");
      // (Not in front matter, which isn't on the pages.)
      const front = splitFrontMatter(md()).front;
      let from = front ? front.split("\n").length : 0;
      for (const b of map.breaks) {
        const at = lineOf(b.text, from, b.kind === "table-row");
        if (at) from = at - 1;
        const what =
          b.kind === "table-row" ? `table row ${b.part} of “${b.within}…” (the table continues)`
          : b.kind === "list-item" ? `list item ${b.part} (the list continues)`
          : b.kind === "code-line" ? `line ${b.part} of a code block or diagram (it continues)`
          : b.kind === "heading" ? "the heading"
          : b.kind;
        const gap = b.emptyAtEndOfPreviousPage > 120 ? `; page ${b.page - 1} ends ${b.emptyAtEndOfPreviousPage} px (about ${Math.round(b.emptyAtEndOfPreviousPage / 22)} lines) early` : "";
        console.log(`Page ${b.page} starts${at ? ` at line ${at}` : ""} with ${what}: “${b.text.slice(0, 70)}”${b.section ? ` (in “${b.section}”)` : ""}${gap}`);
      }
      return;
    }

    case "outline":
      return console.log(outline(readDoc(resolveDoc(rest[0], true).file)) || "(no headings)");

    case "section": {
      const doc = resolveDoc(rest[0], true);
      const name = rest[1] ?? fail('section needs a heading: simplesaurus section <doc> "Heading"');
      // The text to write first: it takes as long as whatever is piped in,
      // and Simplesaurus may save the document meanwhile. Then the file.
      const writing = has("create") || has("write") || has("append");
      const text = writing ? input() : "";
      const md = readDoc(doc.file);
      if (has("create")) {
        const id = save(doc, createSection(md, name, text, flag("after"), flag("level") ? Number(flag("level")) : undefined), md);
        process.stderr.write(`Added the section “${name}”${flag("after") ? ` after “${findHeading(md, flag("after")!).text}”` : " at the end"} in ${id}\n`);
        return console.log(id);
      }
      // Which of several with the same heading (counting from 1).
      const nth = flag("nth") === undefined ? undefined : Number(flag("nth"));
      if (has("delete")) {
        const { md: next, heading } = deleteSection(md, name, nth);
        const id = save(doc, next, md);
        process.stderr.write(`Took out the section “${heading.text}” (its text and subsections) from ${id}\n`);
        return console.log(id);
      }
      if (!writing) return void process.stdout.write(readSection(md, name, nth));
      if (!text.trim()) fail("nothing to write into the section (stdin or --file)");
      const id = save(doc, writeSection(md, name, text, has("append") ? "append" : "replace", nth), md);
      process.stderr.write(`${has("append") ? "Added to" : "Rewrote"} “${findHeading(md, name, nth).text}” in ${id}\n`);
      return console.log(id);
    }

    case "check": {
      // A Markdown file anywhere (or "-": standard input), as it would be
      // saved, for testing what a program writes: not compared with templates.
      const file = flag("file");
      const doc = file ? { id: file === "-" ? "standard input" : file, file: "" } : resolveDoc(rest[0], true);
      const md = file ? normalise(decodeText(fs.readFileSync(file === "-" ? 0 : file))) : readDoc(doc.file);
      const templates = file ? [] : listDocs(true).map((t) => fs.readFileSync(t.file, "utf8"));
      const problems = checkDocument(md, doc.id.startsWith("Templates/") ? [] : templates, (both) => {
        const [kind, ...src] = both.split("\n");
        const source = src.join("\n");
        return diagramWarnings(kind as DiagramKind, source);
      }, { aiStatement: readConfig().claudeAiStatement === true && !aiOff() });
      // Links to other documents: the evidence of a report from the library.
      if (!file && doc.id && /\[\[/.test(md)) {
        let all: Doc[] | null = null;
        const texts = new Map<string, string | null>();
        const find = (name: string) => {
          const key = name.replace(/\.md$/i, "").toLowerCase();
          if (!texts.has(key)) {
            all ??= listDocs(false);
            const named = (d: Doc) => [d.id.slice(0, -3), path.posix.basename(d.id, ".md"), d.title].some((n) => n.toLowerCase() === key);
            const to = all.find(named);
            texts.set(key, to ? readDoc(to.file) : null);
          }
          return texts.get(key)!;
        };
        for (const detail of brokenLinks(md, openRanges(md), find)) problems.push({ kind: "link", detail });
      }
      if (!problems.length) {
        console.log(`OK: ${doc.id} has no problems.`);
        // (Not a problem: they may be waiting for the person.)
        const open = reviewItems(md).length;
        if (open) console.log(`${many(open, "note or suggestion").replace("note or suggestions", "notes or suggestions")} still open in it: simplesaurus review ${doc.id}`);
        return;
      }
      for (const p of problems) console.log(`- ${p.kind}: ${p.detail}`);
      process.exit(1);
    }

    case "claims": {
      const doc = resolveDoc(rest[0], true);
      const md = readDoc(doc.file);
      // (With AI disabled: the rules alone, as the app's Check claims.)
      const asked = aiOff() ? [] : sentencesForModel(md);
      if (asked.length) process.stderr.write(`Asking the local model about ${asked.length} sentence${asked.length === 1 ? "" : "s"} the rules didn't flag…\n`);
      const chances = claimChances(asked);
      const found = modelClaims(md, new Map(asked.map((t, i) => [t, chances[i] ?? 0])));
      if (!found.length) return console.log(`OK: the local model found no other claims without a source in ${doc.id}.`);
      for (const c of found) console.log(`- unsourced claim (local model, ${Math.round(c.chance * 100)}%): “${c.text}” Cite a source for it. ${notClaimHint(c.text)}`);
      process.exit(1);
    }

    case "attachments": {
      const doc = resolveDoc(rest[0], true);
      const md = readDoc(doc.file);
      const list = parseAttachments(readMeta(md, "attachments").at(-1)).sort((a, b) => Number(b.brief) - Number(a.brief));
      if (!list.length) return console.log(`${doc.id} has no attachments.`);
      const lib = library();
      for (const a of list) {
        const file = path.join(lib, a.path);
        const exists = fs.existsSync(file);
        console.log(`${a.brief ? "Assignment brief: " : ""}${a.label}  (${a.path}${exists ? "" : ", missing on this computer"})`);
        if (!has("read")) continue;
        let text = "";
        try {
          text = fs.readFileSync(`${file}.txt`, "utf8");
        } catch {
          text = /\.(txt|md|markdown|csv)$/i.test(a.path) && exists ? fs.readFileSync(file, "utf8") : "";
        }
        console.log(text.trim() ? `\n${text.trim()}\n` : "\n(No text kept for this file: open the document in the app once, or read the file itself.)\n");
      }
      return;
    }

    case "not-claim": {
      const doc = resolveDoc(rest[0], true);
      const text = rest[1] ?? fail('not-claim needs the text of a flagged sentence: simplesaurus not-claim <doc> "text"');
      let r;
      const was = readDoc(doc.file);
      try {
        r = markNotClaim(was, text);
      } catch (e) {
        fail((e as Error).message);
      }
      const id = save(doc, r!.md, was);
      process.stderr.write(`Not a claim: “${r!.sentence}”\n`);
      return console.log(id);
    }

    case "archive": {
      const url = rest[0];
      // An organisation document (its source id, its path, or the link in
      // its entry) is private: only the organisation's members can read it.
      if (url && !/^https?:\/\//.test(url) && (loadSource(url)?.org || isDocumentLink(url) || libraryDoc(url)))
        fail(`not archived: ${url} is a document in the library (an organisation document): only people with the library can open it, and Simplesaurus never sends it anywhere`);
      if (!url || !/^https?:\/\//.test(url)) fail("archive needs a web address (https://…)");
      const doc = resolveDoc(flag("into") ?? fail("archive needs --into <doc>"), true);
      // A copy in the archive is public and effectively permanent.
      const check = await checkPublic(url);
      if (check.verdict === "blocked") fail(`not archived: ${check.reason}`);
      if (check.verdict === "confirm" && !has("confirm-public"))
        fail(`not archived: ${check.reason} Ask the user; only if they say it may be made public, run again with --confirm-public.`);
      const res = await archiveCopy(url);
      const md = readDoc(doc.file);
      save(doc, setArchive(md, url, res.url), md);
      console.log(res.url);
      process.stderr.write(res.fresh ? "Archived just now\n" : "The archive returned its latest existing copy\n");
      return;
    }

    case "note": {
      const doc = resolveDoc(rest[0], true);
      const on = flag("on") ?? fail('note needs --on "exact text in the document"');
      const text = flag("text") ?? fail('note needs --text "the note"');
      const md = readDoc(doc.file);
      return console.log(save(doc, addNote(md, on, text), md));
    }

    case "suggest": {
      const doc = resolveDoc(rest[0], true);
      const md = readDoc(doc.file);
      let next: string;
      if (flag("replace") !== undefined) next = suggestEdit(md, flag("replace")!, flag("with") ?? fail("--replace needs --with"));
      else if (flag("delete")) next = suggestEdit(md, flag("delete")!, "");
      else if (flag("after")) next = suggestInsert(md, flag("after")!, flag("insert") ?? fail("--after needs --insert"));
      else fail('suggest needs --replace "old" --with "new", --delete "text", or --after "text" --insert "new"');
      return console.log(save(doc, next, md));
    }

    case "decision": {
      const [what, ref, id] = rest;
      const doc = resolveDoc(ref, true);
      if (what === "add") {
        if (readConfig().claudeDecisions === false || aiOff())
          fail(`decisions are turned off in Simplesaurus (${aiOff() ? "AI is disabled in Settings → General" : "Settings → Agents → Decisions"}): make this choice yourself, and list it with why under “What I've assumed” for the user to check`);
        const question = flag("question") ?? fail('decision add needs --question "…"');
        const text = input();
        const { briefing, options } = parseOptionsText(text);
        if (options.length < 2) fail('a decision needs two to four options, each under a heading line "### Option: <title>"');
        if (options.length > 4) fail("give four options at most: the reader has to weigh each one");
        const raw = readDoc(doc.file);
        const md = upgradeDecisions(raw);
        // One level below the section it goes in.
        const level = flag("section") ? findHeading(md, flag("section")!).level + 1 : 2;
        let block: string;
        try {
          block = decisionMarkdown(question, briefing, options, level);
        } catch (e) {
          fail((e as Error).message);
        }
        const next = flag("section") ? writeSection(md, flag("section")!, block!, "append") : appendBlock(md, block!);
        const at = next.indexOf(block!);
        const did = parseDecisions(next).find((d) => d.start >= at)?.id ?? "d?";
        const saved = save(doc, next, raw);
        process.stderr.write(`Added decision ${did} with ${options.length} options to ${saved}${flag("section") ? ` in “${findHeading(md, flag("section")!).text}”` : ""}\n`);
        return console.log(did);
      }
      if (what === "reopen" && id) {
        const md = readDoc(doc.file);
        try {
          return console.log(save(doc, reopen(md, id), md));
        } catch (e) {
          fail((e as Error).message);
        }
      }
      return fail("decision add <doc> --question \"…\", or decision reopen <doc> <id>");
    }

    case "decisions": {
      const doc = resolveDoc(rest[0], true);
      const read = () => parseDecisions(upgradeDecisions(readDoc(doc.file)));
      if (!has("wait")) {
        const ds = read();
        if (has("json")) return console.log(JSON.stringify(ds.map(({ start, end, intro, ...d }) => d), null, 2));
        if (!ds.length) return console.log(`${doc.id} has no decisions.`);
        for (const d of ds) console.log(describeDecision(d));
        return;
      }
      // Waiting for the reader: the app writes the file when they choose.
      const want = flag("id");
      const before = new Map(read().map((d) => [d.id, d.chose]));
      if (want && !before.has(want)) fail(`no decision “${want}” in ${doc.id}`);
      const open = [...before].filter(([d, chose]) => (want ? d === want : chose === null)).map(([d]) => d);
      if (!open.length) fail(want ? `decision ${want} isn't open: it's chosen already (decision reopen to open it again)` : `${doc.id} has no open decisions`);
      const limit = Date.now() + Number(flag("timeout") ?? 600) * 1000;
      while (Date.now() < limit) {
        let now: Decision[] = [];
        try {
          now = read();
        } catch {
          /* mid-save: read it next time */
        }
        const done = now.filter((d) => open.includes(d.id) && d.chose !== null && d.chose !== before.get(d.id));
        if (done.length) {
          for (const d of done) console.log(describeDecision(d));
          const left = now.filter((d) => d.chose === null).length;
          if (left) console.log(`\n${left} decision${left === 1 ? " is" : "s are"} still open.`);
          return;
        }
        await new Promise((r) => setTimeout(r, 1000));
      }
      process.stdout.write(`No choice yet (${open.join(", ")} still open). Run the same command again to keep waiting.\n`);
      process.exit(3);
    }

    case "decide": {
      const [ref, id, key] = rest;
      const doc = resolveDoc(ref, true);
      if (!id || !key) fail("decide <doc> <id> <option>, e.g. decide plan d1 b");
      const md = readDoc(doc.file);
      try {
        return console.log(save(doc, decide(md, id, key, flag("why") ?? ""), md));
      } catch (e) {
        fail((e as Error).message);
      }
      return;
    }

    case "review": {
      const [ref, action, num] = rest;
      const doc = resolveDoc(ref, true);
      const list = (md: string) => {
        const items = reviewItems(md);
        console.log(items.length ? items.map(describeItem).join("\n") : `No notes or suggestions left in ${doc.id}.`);
      };
      const md = readDoc(doc.file);
      if (!action) return list(md);
      const n = Number(num);
      if (!["accept", "reject", "resolve"].includes(action) || !Number.isInteger(n) || n < 1) fail("review <doc> [accept|reject|resolve <n>]");
      let next = md;
      try {
        next = action === "resolve" ? resolveNote(md, n) : settleSuggestion(md, n, action === "accept");
      } catch (e) {
        fail((e as Error).message);
      }
      const id = save(doc, next, md);
      process.stderr.write(`${action === "resolve" ? "Resolved" : action === "accept" ? "Accepted" : "Rejected"} item ${n} in ${id}. Left:\n`);
      return list(readDoc(resolveDoc(id, true).file));
    }

    case "archived":
      for (const [o, c] of archiveMap(fs.readFileSync(resolveDoc(rest[0]).file, "utf8"))) console.log(`${o}\t${c}`);
      return;

    default:
      fail(`unknown command “${cmd}” (simplesaurus help)`);
  }
}

main().then(() => {
  const unused = flags.unused();
  if (unused.length) process.stderr.write(`warning: ${unused.map((k) => `--${k}`).join(", ")} did nothing: simplesaurus ${positional[0] ?? ""} ${unused.length === 1 ? "doesn't use it" : "doesn't use them"} here (simplesaurus ${positional[0] ?? ""} --help)\n`);
}).catch((e) => {
  // No helper or no model: exit 2, so it isn't mistaken for "problems found".
  if (e instanceof Unavailable) {
    process.stderr.write(`simplesaurus: ${e.message}\n`);
    process.exit(2);
  }
  fail(e instanceof Error ? e.message : String(e));
});
