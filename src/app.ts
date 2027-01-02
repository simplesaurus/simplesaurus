// The app beyond the home page: the editor and everything around it. It's
// loaded by main.ts once the home page is drawn (see there).

import { codeTheme } from "./code-theme";
import { inOrder } from "./in-order";
import { DocSaves, inTime, pauseBeforeSaving, whileUnchanged } from "./doc-saves";
import { wordCounter } from "./word-count";
import { fitToolbarLabels } from "./toolbar-labels";
import { el, onPress, h, iconButton, nextPaint, placeholder, toolButton, toast, showMenu, attempt, errorText, confirm, type LeavingQuestion, type MenuItem, whenPointerRests } from "./ui";
import { ICON, FIGURE_ICON, IMAGE_ICON, MATHS_ICON } from "./icons";
import { localImages, imageUploads, setImageDocument, insertImageFromComputer } from "./local-images";
import { renderHome, parkHome, showLastHome, setNav, newDocument, newlyMade, trash, localDate, settingsButton } from "./home";
import { guestToken } from "./guest-shim";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import { Crepe } from "./crepe";
import { drawMathsLater, drawMathsNow, insertMathBlock, maths } from "./maths";
import { firstBlock } from "./first-block";
import { mayHaveMaths } from "./format/maths";
import { loadKatex } from "./maths-render";
import { editorViewCtx, remarkStringifyOptionsCtx } from "@milkdown/kit/core";
import { tableStringify } from "./table-form";
import type { EditorView } from "@milkdown/kit/prose/view";
import { emoji } from "./emoji";
import { references, citeUrlAtCursor, isUrl, withInTextCitations } from "./references";
import { openCiteDialog, setCitingDoc } from "./cite-dialog";
import { wordCompletion } from "./word-completion";
import { claimsCheck, isChecking, setChecking } from "./claims-check";
import { findReplace, openFind, openFindAt } from "./find-replace";
import { minimap } from "./minimap";
import { handCitations } from "./hand-citations";
import { typedFences } from "./typed-fences";
import { attachmentsMeta, onAttachmentsChange, readAttachments } from "./attachments";
import { lastMeta, metaHide, markInternal, replaceMeta } from "./meta-blocks";
import { closeAttachments, isAttachmentsOpen, openAttachments, warmAttachments, wasOpen } from "./attachments-panel";
import { closeCitations, docWatch, isCitationsOpen, onDocChange, openCitations } from "./citations-panel";
import { diagrams } from "./diagrams/plugin";
import { cleanMarkdown, exportStyleBlock, forEditor, metaToEnd, parseExportStyle, withoutFrontMatter } from "./format/meta";
import { obsidianStringify } from "./obsidian";
import { splitForOpening } from "./format/opening";
import { fillIn, setPartlyOpen } from "./open-in-pieces";
import { openDiagramEditor } from "./diagrams/dialog";
import { openDrawingEditor } from "./diagrams/drawing-dialog";
import { openEquationEditor } from "./equations/equation-dialog";
import { KINDS } from "./diagrams/render";
import { homeTab, isOutside } from "./folder-tabs";
import { isLinked, linked, linkedRead, onLinked, readLinked } from "./linked";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { syncSummary, addToDictionary, loadSettings, openSettings, onLibraryMoved, recordOpened, docMoved, settings, zenHides, inOrgFolder, refreshOrg, update as updateSettings } from "./settings";
import { baseOnJoin, followRename, joinOrgDocument, roomIsEmpty, stayLive, whenFilled } from "./org-live";
import { screenFits, type DocRole, type Made } from "./screens";
import { clashesIn, conflictBar, openConflictEditor } from "./conflicts";
import { grammar } from "./grammar";
import { loadPacks, packWordsNow } from "./word-packs";
import guide from "./docs/guide.md?raw";
import { reviewSchema, stripReview } from "./review/model";
import { docFromFile, reviewPlugin, fileMarkdown, fileMarkdownAhead, isSuggesting, setSuggesting, addNote, resolveAll, resolvedDoc } from "./review/plugin";
import { reviewMargin } from "./review/margin";
import { linkPopup } from "./link-popup";
import { bareLinks } from "./bare-links";
import { excerptFor } from "./doc-link-preview";
import { docLinks, setLinkPreview, setLinkFollower, shownAs } from "./doc-links";
import { refPlaceholders } from "./ref-placeholders";
import { underlineHeading } from "./underline-heading";
import { embeds } from "./embeds";
import { archivePlugin } from "./archive-store";
import { pageClick } from "./page-click";
import { tableTools } from "./table-tools";
import { codeContextMenu, contextMenu } from "./context-menu";
import { codeReview, codeReviewExtension } from "./review/code";
import { wholeDocument } from "./whole-document";
import { highlightMark } from "./highlight";
import { selectionInk } from "./selection-ink";
import { touchSelection } from "./touch-selection";
import { dragAcrossCode } from "./drag-across-code";
import { dragMove } from "./drag-move";
import { figurePlugin, figuresOpened } from "./figure-plugin";
import { culling } from "./culling";
import { a11y } from "./a11y/plugin";
import { nameTableButtons, nameTopBar } from "./a11y/names";
import { announce } from "./a11y/announce";
import { addTableCaption, insertTheorem, numberEquation, numberedOpened, numberedPlugin } from "./numbered-plugin";
import { goToHeading, headingsNumbered, headingsPlugin, insertContents, setHeadingNumbers } from "./headings-plugin";
import { anchorChanges, slugs } from "./headings";
import { THEOREM_WORDS } from "./numbered";
import { createTable } from "@milkdown/kit/preset/gfm";

const NUMBERED_SVG = (d: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const TABLE_ICON = NUMBERED_SVG('<rect x="4" y="8" width="16" height="12" rx="1.5"/><path d="M4 12h16M4 16h16M10 8v12M7 4.5h10"/>');
const THEOREM_ICON = NUMBERED_SVG('<path d="M5 5v14M9 7h10M9 12h10M9 17h6"/>');
const CONTENTS_ICON = NUMBERED_SVG('<path d="M5 6h14M8 11h11M8 16h11M5 11h.01M5 16h.01"/>');
import { figurePreview } from "./figure-preview";
import { decisionsPlugin } from "./decisions/plugin";
import { staleReviewPlugin } from "./review/stale";
import { agentButton } from "./ai-actions";
import { figuresToEnd, pandocFigures } from "./figures";
import { pandocNumbered, tieNumbered } from "./numbered";
import { openFigureDialog } from "./figure-dialog";
import { bibtex, pandocCitations } from "./format/csl";
import type { CitationStyle } from "./citestyle";
import { openExportDialog, type ExportFormat } from "./export";
import type { PresetId } from "./print";
import { onBeforeRestart } from "./updates";
import { layoutNow, onLayout, putLayout, send } from "./layout-driver";
import { loadFor } from "./content-driver";
import { initialGuestLayout } from "./layout/layout";
import type { LayoutEvent } from "./layout/events";
import { docId } from "./layout/kinds";
import type { EndsSharing, Place, Window } from "./layout/layout";
import { openHistoryPanel } from "./history-panel";
import { forgetAhead, loadAhead, takeAhead } from "./ahead";
import { adoptPanels, drawnSide, onPanelsChange, type Side } from "./side-panel";
import { closeTools, isToolsOpen, openTools, panelAddons } from "./addons/panel";
import { filesWanted, isFilesOpen, openFiles, refreshFiles, setTreeHost, toggleFiles, type TreeHost } from "./file-tree";
import { documentName } from "./document-name";
import { moveDocument } from "./library-actions";

import { markExit } from "./mark-exit";
import { agentEdits, changeTo, showAgentEdit, agentPeople, onAgentPresence } from "./agent-edits";
import { pagination, pageBreaks, withPageBreaks, isPaged, LAYOUTS, layoutOf, setLayout, onPagesMeasured, assumeDefaultLayout } from "./pagination";
import { pageMap } from "./page-map";
import { citePreview, openExternal } from "./cite-preview";
import { windowControls } from "./window";
import { collab, collabServiceCtx } from "@milkdown/plugin-collab";
import { $prose } from "@milkdown/kit/utils";
import { Plugin, TextSelection, type Transaction } from "@milkdown/kit/prose/state";
import { onBridgeSynced, startLocations } from "./addons/locations";
import { publishButton } from "./addons/publish-button";
import { addonHost, addonMenuItems, drawing, loadAddons, renderAddonBlock, runAddonCommand } from "./addons/app";
import { addonDiagrams, refreshAddonDiagrams } from "./addons/diagram-plugin";
import { ERRORS, RpcError } from "./addons/protocol";
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import type { Ctx } from "@milkdown/kit/ctx";
import type { ShareConnection } from "./collab";
import { HostShare, avatars, presentPeople, openShareDialog, joinScreen, confirmEndSharing, keptBaseline, setKept, viaServer, type GuestSession } from "./share";


const app = document.getElementById("app")!;

// Opening a document and going home happen one at a time: a second request
// (a click while an agent's change reopens the document, say) waits for the
// first, so there is never more than one editor.
// A request made while another is unfinished (Back while a long document is
// still filling in) makes that one stop at its next step: it doesn't wait
// for it to finish.
// The layout moves at the press (`pressed`): the machine is asked for the
// next screen, and says at once whether to go, to ask something first, or
// that nothing happens (a question about leaving is already up). What can
// be drawn before the work is drawn then too; the work comes in turn.
let navigating: Promise<unknown> = Promise.resolve();
let navSeq = 0;
/** Whether navigation `seq` has been overtaken by a newer request. */
const superseded = (seq: number) => seq !== navSeq;
function queued<A extends unknown[]>(pressed: (...a: A) => Asked, run: (asked: Asked, ...a: A) => Promise<void>) {
  return (...a: A): Promise<void> => {
    const asked = pressed(...a);
    if (asked === "no") return Promise.resolve();
    navSeq++;
    const next = navigating.then(() => run(asked, ...a));
    navigating = next.catch(() => {});
    return next;
  };
}
// The home page as it was, at the press (unless a question comes first:
// people are in a shared document, or its file has gone).
const showHome = queued(() => {
  const asked = request({ kind: "back", tab: homeTab() });
  if (asked === "go" && crepe) showLastHome(app);
  return asked;
}, showHomeNow);
export const openEditor = queued(
  (id: string, builtIn?: { markdown: string }, _joined?: GuestSession) => request(builtIn ? { kind: "openGuide" } : { kind: "openDocument", doc: docId(id), place: placeOf(id) }),
  openEditorNow,
);
/** Open a document where a search of the library found something in it. */
async function openWhere(id: string, words: string, nth: number) {
  await openEditor(id);
  if (crepe && saves.id === id) openFindAt(words, nth);
}
setNav({ open: (id) => openEditor(id), openAt: openWhere, home: () => showHome(), guide: () => openGuide(), prepare, opening: showOpening });
/** Follow a link written in the open document to the document (and the
 *  heading in it) that it finds: links.rs `find`. */
async function followLink(link: string, wiki: boolean) {
  const from = saves.id;
  if (!from) return toast("Links between documents work in your own documents");
  let found: { id: string; heading: string | null } | null;
  try {
    found = await invoke<{ id: string; heading: string | null } | null>("find_link", { from, link, wiki });
  } catch (e) {
    return toast(String(e).replace(/^Error:\s*/, ""));
  }
  if (!found) return toast(`No document is named “${wiki ? shownAs(link.split("|")[0]!.split("#")[0]!) : link}”`);
  if (found.id !== saves.id) await openEditor(found.id);
  const heading = found.heading;
  if (!heading || !crepe || saves.id !== found.id) return;
  // A wikilink names a heading by its words, a Markdown link by its link name.
  const view = editorView();
  if (!goToHeading(view, `#${encodeURIComponent(heading)}`) && !goToHeading(view, `#${slugs([heading])[0] ?? ""}`)) toast(`“${heading}” is no longer a heading there`);
}
setLinkFollower((link, wiki) => void followLink(link, wiki));
setLinkPreview(async (link, wiki) => {
  const from = saves.id;
  if (!from || guest || isOutside(from)) return null;
  const found = await invoke<{ id: string; heading: string | null } | null>("find_link", { from, link, wiki });
  if (!found || saves.id !== from || found.id === from) return null;
  return excerptFor(found.id, await invoke<string>("read_doc", { id: found.id }), found.heading);
});
onLibraryMoved(() => void showHome());
/** The open document's Export window (Ctrl+Shift+E). */
let openExportNow: ((start?: ExportFormat) => void) | null = null;
/** The open document's word count breakdown (Ctrl+Shift+C). */
let openWordCount: (() => void) | null = null;

/** Leave the open document for the home page, once any question about
 *  leaving it has been answered yes. */
async function showHomeNow(asked: Asked) {
  if (asked === "ask" && !(await answerQuestions())) return;
  prepared = null;
  // The home page as it was, at once (drawn before the editor is taken
  // down, which takes a moment); then as the library is now.
  if (crepe && showLastHome(app)) await nextPaint();
  await closeEditor();
  // Drawn as the library is from here on: nothing before this is missing.
  homeMissed = false;
  await renderHome(app);
}


// ------------------------------------------------------------------- editor

let crepe: Crepe | null = null;
/** This document, shared on the network (host side). */
let hosting: HostShare | null = null;
/** In a browser that joined a shared document. */
let guest: GuestSession | null = null;
/** Set while an edit hasn't been turned into file text yet (that waits for
 *  a pause in typing): does it now. */
let catchUp: (() => void) | null = null;
let statusEl: HTMLElement | null = null;
/** Looks again at whether the open document has changes to publish. */
let lookAtDraft: (() => void) | null = null;
/** The formatting bar's buttons, by key, in the order they are drawn; and the undo of naming them. */
let topBarKeys: string[] = [];
let unnameTopBar: (() => void) | null = null;
let titleEl: HTMLElement | null = null;

function setStatus(text: string, failed = false) {
  if (!statusEl) return;
  statusEl.textContent = text;
  statusEl.classList.toggle("failed", failed);
  // A save or sync that failed is said at once; the rest is there to be read.
  if (failed && text) announce(text, true);
}

function titleOf(md: string): string {
  md = stripReview(withoutFrontMatter(md));
  const h1 = /^#\s+(.+)$/m.exec(md)?.[1];
  const first = md.split("\n").map((l) => l.replace(/^#+\s*/, "").trim()).find(Boolean);
  return (h1 ?? first ?? "").trim() || "Untitled document";
}

/** The open document's saves (doc-saves.ts): its id, what its file holds,
 *  and what is waiting to be saved. */
const saves = new DocSaves({
  save: async (id, content, base) => {
    const saved = await invoke<{ id: string; found: string | null; gone?: boolean }>("save_doc", { id, content, base });
    lookAtDraft?.();
    // Headings whose link names changed (a new number): links to them from
    // other documents follow, behind the save (headings.ts, links.rs).
    if (base !== undefined && base !== null && !saved.found && !saved.gone) {
      const names = anchorChanges(base, content);
      if (names.size) void invoke("heading_links", { id: saved.id, names: Object.fromEntries(names) }).catch(() => {});
    }
    return saved;
  },
  status: (text, failed) => {
    setStatus(text, failed);
    tellFacts();
    // Kept for a problem report (problems.rs): what failed, not the text.
    if (failed) void invoke("problem_note", { text: `save: ${text}` }).catch(() => {});
  },
  renamed: (id, before) => {
    if (((screen) => screen.kind === "document" && screen.doc === before)(layoutNow().screen)) send({ kind: "documentRenamed", to: docId(id) });
    void recordOpened(id, before);
    // A live document's room follows it to its new name.
    if (orgLive && settings.org) void followRename(settings.org.folder, before, id).catch(() => {});
  },
  catchUp: () => catchUp?.(),
  text: () => (crepe ? currentText() : null),
  failed: (why) => toast(`Couldn't save this document: ${why}. Simplesaurus keeps trying; leave it open until it says Saved.`),
  read: (id) => invoke<string>("read_doc", { id }).catch(() => null),
  outside: (id, text, base) => tookOutsideChange(id, text, base),
  gone: () => (tellFacts(), showGoneBar()),
  mergeLeft: async (base, mine, theirs) => (await invoke<{ text: string; conflicts: number }>("merge_text", { base: base ?? "", ours: mine, theirs, path: "", from: "Outside Simplesaurus" })).text,
  leftUnsaved: (id, why, stopped) => toast(stopped ? `The last changes to ${named(id)} couldn't be saved: ${why}.` : `${named(id)} isn't saved yet: ${why}. Simplesaurus keeps trying.`),
  leftSaved: (id) => toast(`${named(id)} is saved now.`),
});
/** A document's name as said in a message: its file's, in quotes. */
function named(id: string): string {
  return `“${id.slice(id.lastIndexOf("/") + 1).replace(/\.md$/i, "")}”`;
}

// The citation window links an organisation document from the open one.
setCitingDoc(() => saves.id);

/** The bar above a document whose file was renamed, moved or deleted
 *  outside Simplesaurus: nothing is saved until the person chooses to save
 *  it under its old name again (or leaves it, asked first: see answerQuestions). */
function showGoneBar() {
  document.querySelector(".gone-bar")?.remove();
  const bar = el("div", "conflict-bar gone-bar");
  bar.setAttribute("role", "status");
  const keep = el("button", "secondary", "Save it here again");
  keep.title = "Save this document under its old name, beside wherever its file went";
  onPress(keep, async () => {
    await saves.keepHere();
    tellFacts();
    if (!saves.failed) bar.remove();
  });
  bar.append(el("span", undefined, "This document's file was renamed, moved or deleted outside Simplesaurus, so your changes aren't being saved. Look for it on the home page, or save it here again."), keep);
  document.querySelector(".doc-bar")?.after(bar);
}
/** Write any pending change. */
const flush = () => saves.flush();

// ------------------------------------------------- the layout machine
// What is on screen is the layout's to say (src/layout/, layout-driver.ts):
// the screen, its panels, the windows and the menu. Whatever a person asks
// for is sent to the machine as an event, and what is drawn follows the
// layout it gives. The facts that decide what leaving a document asks
// (whether its saves are reaching its file, who it is shared with) are
// sent as they change (tellFacts).
// A document is always saved when it is left: its saving carries on behind
// the next screen (doc-saves.ts `leave`), so leaving never waits and never
// asks, unless people are in it or its file has gone.

const placeOf = (id: string): Place => (isLinked(id) ? "linked" : isOutside(id) ? "outside" : id.startsWith("Templates/") ? "template" : "library");

/** One of the two questions about leaving. */
const asksAboutLeaving = (w: Window | undefined): w is LeavingQuestion => w?.kind === "peoplePresent" || w?.kind === "unsaved";

/** What the machine made of a request to leave the screen: go ahead, ask
 *  the question it has put on top first, or nothing (it changed nothing:
 *  another question about leaving is waiting, or the app is closing). */
type Asked = "go" | "ask" | "no";

/** The person asked for `event`, which leaves the screen. */
function request(event: Extract<LayoutEvent, { kind: "openDocument" | "openGuide" | "back" | "trashDocument" }>): Asked {
  // A guest in a browser has one document and is never asked.
  if (guestToken) return "go";
  if (isClosing() || asksAboutLeaving(layoutNow().windows.at(-1))) return "no";
  const now = send(event);
  if (asksAboutLeaving(now.windows.at(-1))) return "ask";
  return arrived(event) ? "go" : "no";
}

/** Is the layout on the screen `event` asked for? */
function arrived(event: Extract<LayoutEvent, { kind: "openDocument" | "openGuide" | "back" | "trashDocument" }>): boolean {
  const screen = layoutNow().screen;
  switch (event.kind) {
    case "openDocument":
      return screen.kind === "document" && screen.doc === event.doc;
    case "openGuide":
      return screen.kind === "guide";
    case "back":
    case "trashDocument":
      return screen.kind === "home";
  }
}

/** Tell the machine the facts about the open document that it doesn't
 *  have yet: whether its changes are reaching its file, and whether it is
 *  shared, with people in it. Called whenever one may have changed. (While
 *  another document is on its way to the screen, the facts here are about
 *  the one being left, and nothing is said.) */
function tellFacts() {
  const doc = () => {
    const screen = layoutNow().screen;
    return screen.kind === "document" && screen.doc === saves.id ? screen : null;
  };
  if (guestToken || !doc()) return;
  const saved = saves.gone ? "fileGone" : saves.failed !== null ? "failed" : "saved";
  if (saved === "fileGone") send({ kind: "fileGone" });
  else {
    if (doc()?.saves === "fileGone") send({ kind: "fileKeptHere" });
    send({ kind: saved === "failed" ? "saveFailed" : "saveSucceeded" });
  }
  const screen = doc();
  if (screen?.place !== "library") return;
  if (!hosting) return void send({ kind: "sharingEnded" });
  // (Kept or not is settled when sharing starts.)
  if (screen.sharing.kind === "hosting" && screen.sharing.kept !== hosting.kept) send({ kind: "sharingEnded" });
  send({ kind: "sharingStarted", kept: hosting.kept });
  send({ kind: "peopleChanged", present: hosting.people.length > 0 });
}

/** What the person asked for, in the question about people still here. */
function saidFor(then: EndsSharing): string {
  switch (then.kind) {
    case "home":
      return "go back to your documents";
    case "document":
    case "guide":
      return "open another document";
    case "trashDocument":
      return "move this document to the trash";
    case "stopSharing":
      return "stop sharing";
    case "closeApp":
      return "close Simplesaurus";
  }
}

/** The question about changes that can't be saved: the open document's,
 *  or those of documents left earlier whose saving hasn't worked yet. True
 *  to go ahead without them, which drops them. `about` is the question as
 *  the layout has it, or the same asked before the app restarts to update. */
async function askUnsaved(about: Extract<LeavingQuestion, { kind: "unsaved" }> | "restartUnsaved"): Promise<boolean> {
  const closing = about === "restartUnsaved" || about.then.kind === "closeApp";
  const left = saves.failed === null ? saves.leftUnsaved : [];
  const yes = await confirm({
    title: left.length ? (left.length === 1 ? "A document isn't saved" : `${left.length} documents aren't saved`) : "This document isn't saved",
    body: [
      left.length
        ? `Simplesaurus is still trying to save ${left.map(named).join(", ")}. If you close now, the changes since ${left.length === 1 ? "it was" : "they were"} last saved are lost.`
        : `Saving failed: ${saves.failed ?? "it couldn't be saved"}. If you leave now, the changes since it was last saved are lost.`,
    ],
    ok: closing ? "Close without saving" : "Leave without saving",
    cancel: closing ? "Keep Simplesaurus open" : "Keep editing",
    about,
  });
  if (yes) {
    if (left.length) saves.dropLeft();
    else saves.discard();
  }
  return yes;
}

/** Whether the app is closing: the notice covers it, and nothing else may
 *  change the screen. */
const isClosing = () => layoutNow().windows.some((w) => w.kind === "closing");

/** Ask the questions the machine has put on top, one after another: about
 *  the people in a shared document, then about a document that can't be
 *  saved. Each answer goes to the machine from the question itself (ui.ts
 *  `confirm`). True when every answer was to go ahead. */
async function answerQuestions(): Promise<boolean> {
  for (;;) {
    const top = layoutNow().windows.at(-1);
    if (!asksAboutLeaving(top)) return true;
    const yes = top.kind === "peoplePresent" ? await confirmEndSharing(hosting?.people ?? [], saidFor(top.then), top) : await askUnsaved(top);
    // (A question that couldn't be drawn is taken as no, and taken away.)
    if (layoutNow().windows.at(-1) === top) send({ kind: "answer", yes: false });
    if (!yes) return false;
  }
}

/** Before the app restarts to update: everything saved, the open document
 *  and any left with changes. Asks before going on without one. */
async function savedBeforeRestart(): Promise<boolean> {
  await flush();
  const left = await saves.settleLeft();
  return saves.failed === null && !left.length ? true : askUnsaved("restartUnsaved");
}

/** What to stop when the open document closes (watchers that would
 *  otherwise keep its screen, and everything it holds, in memory). */
let whileOpen: (() => void)[] = [];

/** The open document's room in the organisation's folder (org-live.ts). */
let orgLive: ShareConnection | null = null;
/** The document whose room in the organisation's folder is being joined. */
let orgJoining: string | null = null;
/** A view member's room that has no document yet: shown (and bound to the
 *  editor) once someone who can edit fills it. */
let orgWaiting: ShareConnection | null = null;

/** Tell the backend which document is open live, with its text now (or
 *  that none is), so sync doesn't merge another member's earlier copy of
 *  the same room with this one as if they had worked apart. In order: a
 *  document left and the next joined must not arrive the other way round. */
function markLive(id: string | null, text?: string) {
  void inOrder("org-live-mark", () => invoke("org_live_mark", { path: id, text: text ?? null })).catch(() => {});
}

/** What a document allows: a guest's role; in the organisation's folder,
 *  the member's role there (edit: as their own); otherwise all of it. */
function roleFor(id: string, guest: GuestSession | null): DocRole {
  if (guest) return guest.role;
  if (settings.org && inOrgFolder(id)) return settings.org.role === "edit" ? "host" : settings.org.role;
  return "host";
}

/** The open document, when it was made just now (New document, or from a
 *  template) and opened for the first time: its id and the text it was
 *  made with. */
let openedNew: { id: string; text: string } | null = null;

/** Remove a new document that was never changed, as if it had never been
 *  made. The backend removes it only while its file still holds `text`. */
async function discardNew(made: { id: string; text: string }) {
  const gone = await invoke<boolean>("discard_new_doc", made).catch(() => false);
  if (gone) await docMoved(made.id, null);
}

/** Move the open document to the trash (its ⋮ menu, or the files tree),
 *  once any question about leaving it is answered, and go home. */
async function trashOpen(isTemplate: boolean) {
  const asked = request({ kind: "trashDocument", tab: homeTab() });
  if (asked === "no" || (asked === "ask" && !(await answerQuestions()))) return;
  await flush();
  const target = saves.id!;
  saves.discard();
  // To the trash as asked, new or not.
  openedNew = null;
  await closeEditor();
  await trash(target, isTemplate ? "Template" : "Document");
}

/** Give the open document the title `title`: its first top-level heading
 *  says it (one is added at the top if it has none), and the save that
 *  follows renames its file. */
function retitleOpen(title: string) {
  if (!crepe || readOnly) return;
  const view = editorView();
  const { state } = view;
  let at: { pos: number; size: number } | null = null;
  state.doc.forEach((node, pos) => {
    if (!at && node.type.name === "heading" && node.attrs.level === 1) at = { pos, size: node.nodeSize };
  });
  const found = at as { pos: number; size: number } | null;
  const tr = found
    ? state.tr.replaceWith(found.pos + 1, found.pos + found.size - 1, state.schema.text(title))
    : state.tr.insert(0, state.schema.node("heading", { level: 1 }, state.schema.text(title)));
  view.dispatch(tr);
}

// What the files tree (file-tree.ts) and the document's name
// (document-name.ts) ask of the open document.
const treeHost: TreeHost = {
  open: (id) => void openEditor(id),
  openId: () => (crepe && !guest && saves.id && placeOf(saves.id) !== "outside" ? saves.id : null),
  newDocument: (folder) => void newDocument(null, false, folder),
  renameOpen: retitleOpen,
  trashOpen: () => void trashOpen(!!saves.id?.startsWith("Templates/")),
  moveOpen: (folder) => saves.relocate((id) => moveDocument(id, folder, titleEl?.textContent || "this document")),
  saveOpen: () => flush(),
};
setTreeHost(treeHost);

/** Zen mode on or off (the ⋮ menu, Ctrl+Alt+Z): a document with almost
 *  nothing around it. What it keeps is chosen in Settings → Zen mode. */
function toggleZen() {
  const on = !settings.zen;
  void updateSettings({ zen: on });
  toast(on ? "Zen mode: Ctrl+Alt+Z, or the ⋮ menu, to leave it" : "Zen mode is off");
}

async function closeEditor() {
  // Left at once: what its file hasn't got is saved behind what comes next
  // (doc-saves.ts `leave`), and its last state goes into the history then.
  const closed = saves.id;
  const keptText = hosting?.kept && closed ? currentText() : null;
  // A new document nobody typed in was never used: not kept. (One shared
  // on the network or open live with others is theirs too, and stays.)
  const unused = openedNew && openedNew.id === closed && !hosting && !orgLive && saves.untouched ? openedNew : null;
  openedNew = null;
  const left = saves.leave();
  // Before the home page lists the library again, so it isn't drawn there.
  if (unused) await discardNew(unused);
  else if (closed) void left.then(() => invoke("history_commit")).catch(() => null);
  setImageDocument(null);
  for (const stop of whileOpen.splice(0)) stop();
  adoptOutside = null;
  orgWaiting?.close();
  orgWaiting = null;
  orgLeft = null;
  if (orgLive) {
    const live = orgLive;
    orgLive = null;
    markLive(null);
    try {
      crepe?.editor.action((ctx) => ctx.get(collabServiceCtx).disconnect());
    } catch {
      /* not connected */
    }
    live.close();
  }
  // Closing a shared document ends the sharing; guests are told. A kept
  // one stays open on the server: remember the text as left, to merge
  // changes made to the file meanwhile on return.
  if (hosting) {
    const h = hosting;
    hosting = null;
    // Live editing off first: its cursors mustn't outlive the editor.
    try {
      crepe?.editor.action((ctx) => ctx.get(collabServiceCtx).disconnect());
    } catch {
      /* not connected */
    }
    if (h.kept && closed && keptText !== null) {
      await setKept(closed, keptText);
      h.leave();
    } else await h.stop();
  }
  addonHost.setDocument(null);
  if (crepe) await crepe.destroy();
  crepe = null;
  statusEl = null;
  titleEl = null;
  document.querySelectorAll(".suggest-popup").forEach((p) => p.remove());
  // (Its windows and panels went when the layout left it: ui.ts, side-panel.ts.)
}

/** Words word completion always offers: the dictionary, and the word
 *  packs' words once they've loaded (asked for here too, for when spelling
 *  is off). Joined once per change. */
let completionFrom: [string[], string[]] | null = null;
let completion: string[] = [];
function completionWords(): string[] {
  void loadPacks(settings.wordPacks ?? []);
  const [dict, packs] = [settings.dictionary, packWordsNow()];
  if (completionFrom?.[0] !== dict || completionFrom[1] !== packs) {
    completionFrom = [dict, packs];
    completion = packs.length ? [...dict, ...packs] : dict;
  }
  return completion;
}

function editorView() {
  return crepe!.editor.action((ctx) => ctx.get(editorViewCtx));
}

/** The built-in documentation: shown like a document, but read-only and never saved. */
let readOnly = false;

// The page map: after each layout, where the open document's pages start,
// saved for the simplesaurus command (simplesaurus pages <doc>), so agents can see
// page breaks. It carries a hash of the text it was made from.
let pageMapTimer = 0;
onPagesMeasured((breaks, view) => {
  if (readOnly || !saves.id || !crepe) return;
  const id = saves.id;
  clearTimeout(pageMapTimer);
  pageMapTimer = window.setTimeout(() => {
    if (!crepe || saves.id !== id || view.isDestroyed) return;
    // The text the file has (or is about to have): what the command checks against.
    const md = saves.pendingText ?? saves.disk ?? currentText();
    const map = pageMap(view.state.doc, breaks, md);
    const json = JSON.stringify(map, null, 1);
    void inOrder(`page-map:${id}`, () => invoke("save_page_map", { id, json })).catch(() => {});
  }, 400);
});

export async function openGuide() {
  await openEditor("", { markdown: guide });
}

/** A document's screen: the bar with its buttons, and the page with
 *  placeholder lines where the text will be. Made before the document is
 *  read (openEditorNow fills it in), or ahead of time when the pointer rests
 *  on the document's card (prepare), so opening it changes the screen at
 *  once. It changes nothing else in the app: openEditorNow takes it on. */
function buildScreen(id: string, o: { builtIn: boolean; guest: GuestSession | null; title: string }) {
  const { builtIn, guest } = o;
  const role = roleFor(id, guest);
  const readOnly = builtIn || role === "view";
  const isTemplate = id.startsWith("Templates/");
  // A file outside the library, opened where it is (outside.rs): no
  // version history, sharing, attachments, templates or trash, which are
  // all the library's.
  const outside = isOutside(id);

  const back = iconButton(ICON.back, "Back to documents", () => void showHome());
  const home = h("button", { class: "doc-home", title: "Back to documents", html: ICON.logo });
  home.addEventListener("click", () => void showHome());
  // Its own menu, but for what isn't one of the person's documents.
  const titleEl =
    builtIn || guest || isTemplate
      ? h("div", { class: "doc-name", textContent: o.title })
      : documentName({
          title: o.title,
          host: treeHost,
          outside: outside ? () => saves.id ?? id : null,
          renameBlocked: role === "view" || role === "suggest" ? "Only someone who can edit it can rename it" : false,
          changed: () => (showKept(), publish?.look()),
        });
  const statusEl = h("span", { class: "status", textContent: builtIn ? "Read only" : isTemplate ? "Editing a template" : "" });
  const wordsBtn = h("button", { class: "word-count", title: "Word count: what it includes (Ctrl+Shift+C)" });
  // Kept on this computer (itself, or by its folder): said beside the title
  // for as long as the document is open, so it's never a surprise that it
  // isn't on another computer.
  const keptEl = h("span", { class: "doc-kept-mark", html: "<span>Not synced</span>", title: "Cloud sync is disabled: this document stays on this computer. Change it from the menu of the document's name." });
  keptEl.hidden = true;
  const showKept = (doc = saves.id) => {
    if (doc && !builtIn && !outside) void invoke<boolean>("doc_kept", { id: doc }).then((kept) => (keptEl.hidden = !kept)).catch(() => {});
  };
  showKept(id);
  // In a folder whose changes wait to be published (addons/publish-button.ts).
  const publish = readOnly || guest || isTemplate || outside ? null : publishButton({ doc: () => saves.id, save: flush });

  // Who else is in the document (shared documents).
  // An agent editing the document shows there too (agent-edits.ts).
  const presence = h("div", { class: "presence" });
  let present: ShareConnection | null = null;
  const drawPresence = () => presence.replaceChildren(avatars([...(present ? presentPeople(present) : []), ...agentPeople()]));
  const showPresence = (conn: ShareConnection) => {
    present = conn;
    conn.awareness.on("change", drawPresence);
    drawPresence();
  };
  const bindCollab = (conn: ShareConnection) =>
    crepe!.editor.action((ctx) => ctx.get(collabServiceCtx).bindDoc(conn.doc).setAwareness(conn.awareness).connect());

  // Share on the local network (host): links, join requests, who's in.
  const shareBtn = toolButton(ICON.share, "Share", "Share on your network: others edit, suggest or view in their browser", () =>
    openShareDialog({
      title: titleEl?.textContent || "Document",
      current: hosting,
      start: async (keep) => {
        await flush();
        hosting = await HostShare.start(saves.id!, titleEl?.textContent || "Document", editorView().state.doc, keep);
        if (hosting.kept) setKept(saves.id!, currentText());
        bindCollab(hosting.conn);
        showPresence(hosting.conn);
        shareBtn.classList.add("on");
        whileOpen.push(hosting.onChange(tellFacts));
        tellFacts();
        return hosting;
      },
      stop: async () => {
        // The machine asks first if people are in it (over the Share window).
        tellFacts();
        send({ kind: "stopSharing" });
        if (!(await answerQuestions())) return false;
        const h = hosting;
        hosting = null;
        tellFacts();
        if (!h) return;
        if (saves.id) setKept(saves.id, null);
        crepe?.editor.action((ctx) => ctx.get(collabServiceCtx).disconnect());
        await h.stop();
        present = null;
        drawPresence();
        shareBtn.classList.remove("on");
      },
    }),
  );
  shareBtn.classList.add("share-button");

  const citeInput = h("input", { class: "cite-input", type: "url", placeholder: "Paste a URL or DOI and press Enter", hidden: true });
  const citeBtn = toolButton(ICON.cite, "Cite", "Add a citation: from a link, a DOI, code on this computer, or by hand", () => openCiteDialog(editorView()));
  citeInput.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      citeInput.hidden = true;
      editorView().focus();
    }
    if (e.key !== "Enter") return;
    const url = citeInput.value.trim();
    if (!isUrl(url)) {
      citeInput.classList.add("bad");
      return;
    }
    citeInput.classList.remove("bad");
    citeInput.value = "";
    citeInput.hidden = true;
    const view = editorView();
    view.focus();
    citeUrlAtCursor(view, url);
  });

  const diagramBtn = toolButton(ICON.diagram, "Diagram", "Insert a box-drawing diagram", () => openDiagramEditor(editorView(), null));
  const drawBtn = toolButton(ICON.draw, "Drawing", "Write or draw by hand, with a pen, a finger or a mouse", (e) => {
    e.stopPropagation();
    showMenu({ kind: "drawing" }, drawBtn, [
      { label: "Handwriting", hint: "Written on ruled lines", run: () => openDrawingEditor(editorView(), null, true) },
      { label: "Equation", hint: "Written by hand, turned into LaTeX", run: () => openEquationEditor(editorView()) },
      { label: "Diagram", hint: "A sketch with a name, as a numbered figure", run: () => openDrawingEditor(editorView(), null) },
    ]);
  });
  // Claude: review, or deal with notes and suggestions (ai-actions.ts).
  const claudeBtn =
    readOnly || guest || isTemplate
      ? null
      : agentButton({
          library: () => invoke<string>("library_path"),
          docId: () => saves.id,
          title: () => titleOf(currentText()),
          text: () => (crepe ? currentText() : ""),
          flush,
        });
  const commentBtn = toolButton(ICON.comment, "Note", "Add a note (Ctrl+Alt+M)", () => noteAtCursor());
  commentBtn.setAttribute("aria-label", commentBtn.title);

  // Editing / Suggesting, as in Google Docs.
  const modeBtn = h("button", { class: "mode-button" });
  const showMode = () => {
    const on = crepe ? isSuggesting(editorView().state) : false;
    modeBtn.classList.toggle("suggesting", on);
    const label = on ? "Suggesting" : "Editing";
    modeBtn.setAttribute("aria-label", label);
    modeBtn.title = label;
    modeBtn.innerHTML = `${on ? ICON.suggest : ICON.pencil}<span class="toolbar-label">${label}</span><svg viewBox="0 0 24 24" width="16" height="16"><path d="M7 10l5 5 5-5" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>`;
  };
  modeBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    showMenu({ kind: "mode" }, modeBtn, [
      { label: "Editing: change the document directly", run: () => { setSuggesting(editorView(), false); showMode(); } },
      { label: "Suggesting: edits become suggestions", run: () => { setSuggesting(editorView(), true); showMode(); } },
    ]);
  });
  showMode();

  // Page layout, stored in the document.
  const layoutBtn = toolButton(ICON.layout, "Page layout", "Page layout", (e) => {
    e.stopPropagation();
    const now = layoutOf(editorView().state.doc).layout;
    showMenu({ kind: "pageLayout" }, layoutBtn, LAYOUTS.map((l) => ({ label: `${l.id === now ? "✓ " : "\u2003"}${l.name} — ${l.hint}`, run: () => setLayout(editorView(), l.id) })));
  });

  const copyMarkdown = async () => {
    // Diagram sources are Simplesaurus's own metadata; other tools only need the art.
    // Exports leave out Simplesaurus's own metadata: diagram sources, suggestions
    // and notes. Pending suggestions are not applied.
    await navigator.clipboard.writeText(exportMarkdown({ style: settings.citationStyle, pageBreaks: true, suggestions: "original" }));
    toast("Markdown copied");
  };
  // The Export window: options, a preview, then copy, save or print.
  const openExport = (start?: ExportFormat) =>
    openExportDialog(
      {
        title: titleEl?.textContent || "Document",
        paged: isPaged(),
        layout: layoutOf(editorView().state.doc).layout,
        style: parseExportStyle(lastMeta(editorView().state.doc, "export")),
        // Kept in the document only by someone who may change it: a person
        // who can view or suggest picks a style for their own export.
        ...(readOnly || role === "suggest" ? {} : {
          setStyle: (preset: PresetId) => {
            const view = editorView();
            if (parseExportStyle(lastMeta(view.state.doc, "export")) !== preset) view.dispatch(replaceMeta(view.state.tr, "export", exportStyleBlock(preset)));
          },
        }),
        markdown: exportMarkdown,
        bibtex: exportBibtex,
        file: currentText,
        doc: saves.id ?? undefined,
        addons: {
          languages: addonHost.on().flatMap((a) => a.manifest.blocks.map((b) => b.language)),
          // On paper: the light drawing, whatever the window's theme.
          draw: (language, source, want) => addonHost.render(language, source, "light", want),
        },
      },
      { style: settings.citationStyle, setStyle: (citationStyle) => void updateSettings({ citationStyle }) },
      start,
    );
  const exportBtn = toolButton(ICON.export, "Export", "Export as Markdown, HTML, PDF or Word (Ctrl+Shift+E; Ctrl+P for a PDF)", () => openExport());

  // Version history: earlier versions of this document, and Restore.
  const showHistory = async () => {
    if (!saves.id) return;
    void openHistoryPanel(
      saves.id,
      currentText,
      async (text, label) => {
        if (hosting) return toast("Stop sharing before restoring an earlier version");
        await flush();
        if (saves.failed) return toast(`Not restored: this document's latest changes aren't saved yet (${saves.failed})`);
        // The text as it is now is saved as a version first (even with
        // version history off), so restoring never loses anything: if that
        // fails, nothing is restored.
        try {
          await invoke("history_commit", { force: true });
        } catch (e) {
          return toast(`Not restored: the current text couldn't be saved to the history first (${errorText(e)})`);
        }
        // In turn with the saves, and never over a change made outside since.
        const id = await saves.write(text);
        if (id === null) return toast("Not restored: the document changed outside Simplesaurus just now. Try again.");
        await openEditor(id);
        toast(`Restored the version from ${label}. The text it replaced is in the history too.`);
      },
      flush,
    );
  };

  // Claims without a source (claims-check.ts): on until Done.
  const checkClaimsItem = () => {
    const on = isChecking(editorView().state);
    return { label: on ? "Stop checking claims" : "Check for uncited claims", run: () => setChecking(editorView(), !on) };
  };

  // The ⋮ menu: what each person can do. Viewers, suggesting guests and the
  // read-only guide only take a copy; editing guests also review; the owner
  // also has the file's own actions.
  const more = iconButton(ICON.more, "More", (e) => {
    e.stopPropagation();
    const edits = !readOnly && role !== "suggest";
    const owns = edits && !guest;
    const items: (MenuItem | false)[] = [
      { label: "Export…", run: () => openExport() },
      { label: "Copy as Markdown", run: copyMarkdown },
      // A view of the document, for everyone; remembered (Settings → Editor → Minimap).
      // (Not offered while Zen mode has the minimap off: it wouldn't show.)
      !zenHides("minimap") && { label: settings.minimap ? "Hide minimap" : "Show minimap", run: () => void updateSettings({ minimap: !settings.minimap }) },
      { label: settings.zen ? "Leave Zen mode" : "Zen mode", hint: "Ctrl+Alt+Z", run: toggleZen },
      owns && !outside && { label: "Version history…", run: () => void showHistory() },
      outside && { label: "Show in folder", run: () => void revealItemInDir(saves.id ?? id).catch((e) => toast(errorText(e))) },
      edits && "sep",
      // Nothing is stored: the first heading says so (headings.ts).
      edits && (headingsNumbered(editorView().state.doc)
        ? { label: "Remove heading numbers", run: () => setHeadingNumbers(editorView(), false) }
        : { label: "Number headings", run: () => setHeadingNumbers(editorView(), true) }),
      edits && { label: "Insert contents list", run: () => insertContents(editorView()) },
      edits && checkClaimsItem(),
      edits && { label: "Accept all suggestions", run: () => resolveAll(editorView(), true) },
      edits && { label: "Reject all suggestions", run: () => resolveAll(editorView(), false) },
      // The add-ons' commands (also in the / menu).
      ...(edits ? addonMenuItems().filter((i) => i.command) : []).flatMap((i, n) => [n === 0 && ("sep" as const), { label: `${i.label} (${i.addon.manifest.name})`, run: () => void runAddonCommand(i.addon, i.command!) }]),
      owns && !outside && "sep",
      owns && !isTemplate && !outside && { label: "Save as template", run: () => void attempt("Couldn't save it as a template", async () => {
        await flush();
        await invoke("create_doc", { template: saves.id, asTemplate: true, today: localDate() });
        toast("Saved as a template");
      }) },
      owns && !outside && { label: isTemplate ? "Remove template" : "Move to trash", danger: true, run: () => trashOpen(isTemplate) },
    ];
    showMenu({ kind: "more" }, more, items.filter((i): i is MenuItem => !!i));
  });
  // Its menu has Version history: resting on it reads the list of versions
  // ahead (history-panel.ts uses it if nothing new needed keeping).
  whenPointerRests(more, () => {
    const id = saves.id;
    if (id && !readOnly && role !== "suggest" && !guest && !outside) loadAhead("history", id, () => invoke("history_versions", { id }));
  });

  // Corner buttons: the files tree, attachments (the brief, a rubric…) and
  // the citations list; each sits in the bottom corner of the side its
  // panel opens on (Settings → Editor → Side panels).
  const filesBtn = iconButton(ICON.files, "Files: your documents and folders (Ctrl+Alt+B)", () => {
    toggleFiles();
    filesBtn.classList.toggle("on", isFilesOpen());
  });
  filesBtn.classList.add("corner-button", "files-button");
  const attachBtn = iconButton(ICON.attach, "Attachments: the assignment brief, the rubric, readings", () => {
    if (isAttachmentsOpen()) closeAttachments(saves.id ?? undefined);
    else if (saves.id) void openAttachments(editorView(), saves.id);
    attachBtn.classList.toggle("on", isAttachmentsOpen());
  });
  attachBtn.classList.add("corner-button", "attach-button");
  // Resting on it fetches what shows a PDF or a Word file, if this document
  // has one attached: the panel then opens with the file, not a wait.
  whenPointerRests(attachBtn, () => crepe && warmAttachments(editorView()));
  const citesBtn = iconButton(ICON.citations, "Citations: every source and figure", () => {
    if (isCitationsOpen()) closeCitations();
    else openCitations(editorView(), () => openCiteDialog(editorView()));
    citesBtn.classList.toggle("on", isCitationsOpen());
  });
  citesBtn.classList.add("corner-button", "cites-button");
  // Beside it, the add-ons' own pages (addons/panel.ts), when one has a panel.
  const toolsBtn = iconButton(ICON.tools, "Tools: pages from your add-ons", () => {
    if (isToolsOpen()) closeTools();
    else openTools();
    toolsBtn.classList.toggle("on", isToolsOpen());
  });
  toolsBtn.classList.add("corner-button", "corner-tools");
  // Shown while an add-on with a panel is on (panel.ts keeps it so).
  toolsBtn.hidden = panelAddons().length === 0;
  const corners = { left: h("div", { class: "corner-group corner-left" }), right: h("div", { class: "corner-group corner-right" }) };
  // A guest has no add-ons: they run on the host's computer.
  const tools: [Side, HTMLElement][] = guest ? [] : [["right", toolsBtn]];
  const cornerButtons: [Side, HTMLElement][] = builtIn ? [] : outside ? [...(isLinked(id) ? [["files", filesBtn] as [Side, HTMLElement]] : []), ["right", citesBtn], ...tools] : [["files", filesBtn], ["left", attachBtn], ["right", citesBtn], ...tools];
  /** Each button in the corner of its panel's side, the outermost panel's
   *  nearest the window's edge. */
  const placeCorners = () => {
    corners.left.replaceChildren(...cornerButtons.filter(([slot]) => drawnSide(slot) === "left").map(([, b]) => b));
    corners.right.replaceChildren(...cornerButtons.filter(([slot]) => drawnSide(slot) === "right").map(([, b]) => b).reverse());
  };
  placeCorners();
  window.addEventListener("simplesaurus:panel-sides", () => (corners.left.isConnected ? placeCorners() : undefined));
  const attachCount = () => {
    const n = crepe ? readAttachments(editorView().state.doc).length : 0;
    attachBtn.dataset.count = n ? String(n) : "";
    // Closed from inside the panel: the button follows.
    attachBtn.classList.toggle("on", isAttachmentsOpen());
    citesBtn.classList.toggle("on", isCitationsOpen());
    toolsBtn.classList.toggle("on", isToolsOpen());
    filesBtn.classList.toggle("on", isFilesOpen());
  };

  const root = h("div", { class: "editor-root" });
  // The text's place on the page until the editor has drawn it.
  // (Under the strip the formatting bar will fill, so nothing moves when it does.)
  const loading = h("div", { class: "doc-loading" }, h("div", { class: "top-bar-placeholder" }), placeholder("doc-placeholder", [55, 100, 96, 98, 64, 0, 100, 97, 92, 99, 45]));
  root.append(loading);
  const page = h(
      "div",
      { class: "editor-page" },
      h(
        "header",
        { class: "doc-bar", dataset: { tauriDragRegion: "", compact: "" } },
        ...(guest ? [h("span", { class: "doc-home guest-logo", html: ICON.logo })] : [back, home]),
        h(
          "div",
          { class: "doc-heading", dataset: { tauriDragRegion: "" } },
          titleEl,
          h(
            "div",
            { class: "doc-heading-sub" },
            isTemplate ? h("span", { class: "badge", textContent: "Template" }) : null,
            // A guest's role, or a member's in the organisation's folder (other than editing).
            role !== "host" ? h("span", { class: "role-badge", textContent: { edit: "Can edit", suggest: "Suggesting", view: "Viewing" }[role] }) : null,
            statusEl,
            wordsBtn,
            keptEl,
            publish?.mark ?? null,
          ),
        ),
        h("span", { class: "spacer", dataset: { tauriDragRegion: "" } }),
        presence,
        // The guide is read-only: no editing tools. Suggesting guests can't
        // switch to editing; page layout is the host's (or an editor's).
        ...(claudeBtn ? [claudeBtn.button] : []),
        ...(readOnly ? [] : [citeInput, citeBtn, diagramBtn, drawBtn, commentBtn, h("span", { class: "bar-divider" }), ...(role === "suggest" ? [] : [modeBtn, layoutBtn])]),
        ...(publish ? [publish.button] : []),
        ...(builtIn || guest || isTemplate || outside ? [] : [shareBtn]),
        exportBtn,
        more,
        ...(guest ? [] : [settingsButton(), windowControls()]),
      ),
      // The document, with its side panels beside it (side-panel.ts);
      // corner buttons open them.
      h("div", { class: "editor-body" }, h("div", { class: "editor-center", role: "main" }, root, corners.left, corners.right)),
    );
  // What Zen mode leaves in the bar when it hides the tools (style.css).
  for (const stays of [back, home, more, presence]) stays.classList.add("zen-stays");
  return { page, claudeBtn, publish, root, loading, titleEl, statusEl, wordsBtn, attachBtn, attachCount, bindCollab, showPresence, drawPresence, openExport };
}

/** A screen made ahead (prepare), for the document it's for. */
let prepared: (Made & { screen: ReturnType<typeof buildScreen> }) | null = null;

/** Make document `id`'s screen ahead of opening it: the pointer is resting
 *  on its card. Only from the home page; one at a time. */
export function prepare(id: string, title: string, builtIn = false) {
  if (crepe || guestToken || (prepared?.id === id && prepared.builtIn === builtIn)) return;
  prepared = { id, builtIn, role: roleFor(id, null), outside: isOutside(id), screen: buildScreen(id, { builtIn, guest: null, title }) };
}

/** A new document's screen, shown at once while its file is made: the
 *  next document opened takes it on (whatever its id turns out to be).
 *  `folder` is where it is being made. */
export function showOpening(title: string, template = false, folder = "") {
  if (crepe || guestToken) return;
  // (Built for a template's id when it's a template: its own badge and
  // buttons; and for one outside the library in a local folder.)
  const madeFor = template ? "Templates/new" : isOutside(folder) ? `${folder}/new.md` : "";
  prepared = { id: "*", builtIn: false, role: roleFor(madeFor, null), outside: isOutside(madeFor), screen: buildScreen(madeFor, { builtIn: false, guest: null, title }) };
  parkHome(app);
  assumeDefaultLayout();
  app.append(prepared.screen.page);
}

async function openEditorNow(asked: Asked, id: string, builtIn?: { markdown: string }, joined?: GuestSession) {
  const seq = navSeq;
  // Made just now (home.ts `newDocument`), and so new only this once.
  const made = !builtIn && !joined && newlyMade.delete(id);
  if (asked === "ask" && !(await answerQuestions())) return;
  await closeEditor();
  if (superseded(seq)) return;
  guest = joined ?? null;
  const role = roleFor(id, guest);
  readOnly = !!builtIn || role === "view";
  // The screen first (made ahead if the pointer rested on the card), then
  // the document read into it.
  // (Only one built for this role: a new document's is made before its
  // folder is known, and in the organisation's folder a member who may
  // only suggest or view gets their own bar, not an owner's.)
  const ready = prepared && screenFits(prepared, { id, builtIn: !!builtIn, role, outside: isOutside(id), guest: !!guest }) ? prepared.screen : null;
  // One made ahead and not used was put on the page by showOpening.
  if (prepared && !ready) prepared.screen.page.remove();
  prepared = null;
  const screen = ready ?? buildScreen(id, { builtIn: !!builtIn, guest, title: guest ? guest.title : builtIn ? titleOf(builtIn.markdown) : "" });
  const { root, loading, wordsBtn, attachBtn, attachCount, bindCollab, showPresence, drawPresence, openExport } = screen;
  ({ titleEl, statusEl } = screen);
  openWordCount = () => wordsBtn.click();
  presenceFor = showPresence;
  openExportNow = openExport;
  // The organisation's documents are open live with its members already,
  // and an editor is in one live document at a time: shared as well, guests
  // would see nothing of what is typed. (Taken off here, since a new
  // document's screen is made before its folder is known.)
  if (!builtIn && !guest && inOrgFolder(id)) screen.page.querySelector(".share-button")?.remove();
  parkHome(app);
  // Until its text is read, laid out as the default layout: the loading
  // placeholder is the shape the document most likely has.
  assumeDefaultLayout();
  app.append(screen.page);
  whileOpen.push(fitToolbarLabels(screen.page.querySelector<HTMLElement>(".doc-bar")!));
  if (screen.claudeBtn) whileOpen.push(screen.claudeBtn.mount());
  // The files tree stays open from the document before (the layout kept
  // it), or opens as it was when last left.
  adoptPanels(screen.page.querySelector<HTMLElement>(".editor-body")!);
  if (!builtIn && !guest && placeOf(id) !== "outside" && filesWanted() && !isFilesOpen()) openFiles();
  // A guest's document arrives from the host (through the shared document).
  let markdown: string;
  // Left with changes that aren't saved yet: opened as it was left.
  let left: { text: string; base: string | null } | null = null;
  try {
    if (builtIn) markdown = builtIn.markdown;
    else if (guest) markdown = "";
    else {
      // The document's text, as the content of the layout's screen: if the
      // screen has been left by the time it arrives, it is dropped.
      // (Already read, or being read, if the pointer rested on its card: ahead.ts.)
      const read = () => invoke<string>("read_doc", { id });
      const got = await loadFor({ kind: "documentText", doc: docId(id) }, () => takeAhead("text", id, read) ?? read());
      if (got.is === "dropped") return;
      if (got.is === "failed") throw got.error;
      markdown = got.value;
    }
    if (!builtIn && !guest) left = await saves.resume(id);
    if (superseded(seq)) {
      // Not opened after all: its saving carries on behind again.
      if (left) saves.leaveText(id, left.text, left.base);
      // A new document left before it had opened was never used either.
      else if (made) void discardNew({ id, text: markdown });
      return;
    }
  } catch (e) {
    toast(`Couldn't open it: ${errorText(e)}`);
    send({ kind: "openFailed", tab: homeTab() });
    void showHome();
    return;
  }
  // No id: nothing is saved (flush needs one). Guests never save: the host does.
  saves.open(builtIn || guest ? null : id, builtIn || guest ? null : left ? left.base : markdown, { readOnly });
  if (left) {
    markdown = left.text;
    saves.edit(left.text);
  }
  openedNew = made && !left && saves.id ? { id: saves.id, text: markdown } : null;
  setImageDocument(saves.id);
  tellFacts();
  if (!builtIn && !guest) void recordOpened(id);
  if (!guest) titleEl!.textContent = titleOf(markdown);

  // Front matter goes in as a hidden block (format/meta.ts).
  const opening = splitForOpening(forEditor(markdown));
  // KaTeX, for a document with maths, loads while the editor is made, so
  // the maths at its start is drawn as soon as it shows (maths.ts).
  if (mayHaveMaths(markdown)) void loadKatex();
  // The add-ons folder, read once (later: from Settings), for the / menu and
  // the blocks add-ons draw.
  // (Left meanwhile: the check after the editor is made returns, as there.)
  if (!guest) await loadAddons();
  crepe = new Crepe({
    root,
    // A long document opens with its start; the rest follows (below).
    defaultValue: opening.head,
    // Features (crepe.ts): the fixed top bar replaces the floating
    // selection toolbar, which otherwise pops up over the top bar's own
    // menus. Image blocks are off: they rewrite an image's alt text to a
    // size ratio on save ("![1.00](…)"), and upload local files. Images stay
    // ordinary Markdown images; new ones come in as figures (archived
    // copies). Maths is maths.ts, not Crepe's LaTeX.
    topBar: {
      buildTopBar: (builder) => {
        builder.getGroup("insert").addItem("figure", {
          icon: FIGURE_ICON,
          active: () => false,
          onRun: (ctx) => openFigureDialog(ctx.get(editorViewCtx)),
        });
        builder.getGroup("insert").addItem("local-image", {
          icon: IMAGE_ICON,
          active: () => false,
          onRun: (ctx) => void insertImageFromComputer(ctx.get(editorViewCtx)),
        });
        builder.getGroup("block").addItem("maths", {
          icon: MATHS_ICON,
          active: () => false,
          onRun: (ctx) => insertMathBlock(ctx.get(editorViewCtx)),
        });
        // The buttons are icons alone: each is named by its key (a11y/names.ts), in this order.
        topBarKeys = builder.build().flatMap((g) => g.items.filter((i) => !("selector" in i && i.selector)).map((i) => i.key));
      },
    },
    // Our own code colours, readable in both themes (code-theme.ts).
    // A block in an add-on's language is drawn by the add-on (addons/app.ts).
    // Notes and suggestions on code, and its right-click menu (review/code.ts).
    codeMirror: { theme: codeTheme, extensions: [codeReviewExtension(codeContextMenu)], onCopy: () => toast("Code copied") },
    placeholder: { text: "Start with a title. Type / for blocks, : for emoji, [^ to cite.", mode: "doc" },
    blockEdit: {
      buildMenu: (builder) => {
        builder.getGroup("advanced").addItem("maths", {
          label: "Maths",
          icon: MATHS_ICON,
          onRun: (ctx) => {
            const view = ctx.get(editorViewCtx);
            clearSlashText(view);
            insertMathBlock(view);
          },
        });
        // Things the text refers to by number (numbered.ts, headings.ts).
        const numbered = builder.addGroup("numbered", "Numbered");
        const run = (act: (view: EditorView, ctx: Ctx) => void) => (ctx: Ctx) => {
          const view = ctx.get(editorViewCtx);
          clearSlashText(view);
          act(view, ctx);
        };
        numbered.addItem("table-caption", { label: "Table with a caption", icon: TABLE_ICON, onRun: run((view, ctx) => addTableCaption(view, createTable(ctx, 3, 3))) });
        numbered.addItem("equation", { label: "Numbered equation", icon: MATHS_ICON, onRun: run((view) => numberEquation(view)) });
        for (const word of [...THEOREM_WORDS, "Proof"]) numbered.addItem(`theorem-${word.toLowerCase()}`, { label: word, icon: THEOREM_ICON, onRun: run((view) => insertTheorem(view, word)) });
        numbered.addItem("contents", { label: "Contents list", icon: CONTENTS_ICON, onRun: run((view) => insertContents(view)) });
        const figures = builder.addGroup("figures", "Figures");
        figures.addItem("figure", {
          label: "Figure from a source",
          icon: FIGURE_ICON,
          onRun: (ctx) => {
            const view = ctx.get(editorViewCtx);
            clearSlashText(view);
            openFigureDialog(view);
          },
        });
        figures.addItem("local-image", {
          label: "Image from this computer",
          icon: IMAGE_ICON,
          onRun: (ctx) => {
            const view = ctx.get(editorViewCtx);
            clearSlashText(view);
            void insertImageFromComputer(view);
          },
        });
        const group = builder.addGroup("diagrams", "Diagrams");
        for (const k of KINDS) {
          group.addItem(`diagram-${k.kind}`, {
            label: k.kind === "drawing" ? "Drawing by hand" : `${k.name} diagram`,
            icon: (k.kind === "drawing" ? ICON.draw : ICON.diagram).replace(/width="20" height="20"/, 'width="24" height="24"'),
            onRun: (ctx) => {
              const view = ctx.get(editorViewCtx);
              clearSlashText(view);
              openDiagramEditor(view, null, k.kind);
            },
          });
        }
        group.addItem("handwritten-equation", {
          label: "Equation by hand",
          icon: ICON.draw.replace(/width="20" height="20"/, 'width="24" height="24"'),
          onRun: (ctx) => {
            const view = ctx.get(editorViewCtx);
            clearSlashText(view);
            openEquationEditor(view);
          },
        });
        group.addItem("handwriting", {
          label: "Handwriting",
          icon: ICON.draw.replace(/width="20" height="20"/, 'width="24" height="24"'),
          onRun: (ctx) => {
            const view = ctx.get(editorViewCtx);
            clearSlashText(view);
            openDrawingEditor(view, null, true);
          },
        });
        // What the add-ons turned on add (Settings → Add-ons).
        const fromAddons = addonMenuItems();
        if (fromAddons.length && !readOnly) {
          const addons = builder.addGroup("addons", "Add-ons");
          for (const item of fromAddons) {
            addons.addItem(item.key, {
              label: item.label,
              icon: (item.block ? ICON.diagram : ICON.export).replace(/width="20" height="20"/, 'width="24" height="24"'),
              onRun: (ctx) => {
                const view = ctx.get(editorViewCtx);
                clearSlashText(view);
                if (item.block) openDiagramEditor(view, null, "flow", { language: item.block.language });
                else if (item.command) void runAddonCommand(item.addon, item.command);
              },
            });
          }
        }
      },
    },
  });
  // Bullets stay "-", as written by the command and most editors (Milkdown
  // would otherwise rewrite every list to "*" on save).
  crepe.editor.config((ctx) => ctx.update(remarkStringifyOptionsCtx, (o) => ({ ...o, bullet: "-" as const })));
  // Wikilinks, embeds and callouts are written as they were (obsidian.ts).
  crepe.editor.config(obsidianStringify);
  // Tables too wide to line up are written with no padding (table-form.ts).
  crepe.editor.config(tableStringify);
  crepe.editor.config(imageUploads).use(localImages).use(collab).use(emoji).use(references).use(refPlaceholders).use(citePreview).use(diagrams(openDiagramEditor)).use(addonDiagramsPlugin).use(reviewSchema).use(reviewPlugin()).use(reviewMargin).use(codeReview).use(linkPopup).use(bareLinks).use(docLinks)
    .use(underlineHeading).use(embeds).use(archivePlugin((url) => void openExternal(url))).use(pageClick).use(tableTools).use(contextMenu).use(wholeDocument).use(markExit).use(pagination).use(highlightMark).use(selectionInk).use(touchSelection()).use(dragAcrossCode).use(dragMove).use(figurePlugin).use(numberedPlugin).use(headingsPlugin).use(figurePreview).use(decisionsPlugin).use(staleReviewPlugin).use(maths).use(firstBlock)
    .use(grammar(() => ({ enabled: settings.grammar && !readOnly, dialect: settings.dialect, dictionary: settings.dictionary, packs: settings.wordPacks ?? [] }), (w) => void addToDictionary(w)))
    .use(claimsCheck((v) => openCiteDialog(v)))
    .use(findReplace)
    .use(minimap)
    .use(culling)
    .use(a11y(() => titleEl?.textContent ?? ""))
    .use(handCitations)
    .use(typedFences)
    .use(metaHide)
    .use(attachmentsMeta)
    .use(docWatch)
    .use(agentEdits)
    .use(wordCounter(wordsBtn))
    .use(wordCompletion(() => {
      // Touch keyboards predict for themselves; read-only documents take no typing.
      const on = !readOnly && !guest && !matchMedia("(pointer: coarse)").matches;
      return { enabled: on && settings.wordCompletion !== false, phrases: on && settings.aiTextPrediction, dictionary: completionWords() };
    }));
  // Baseline set once the document has finished loading (including turning
  // review markers into marks), so merely opening a file never rewrites it.
  // It's turned into text at the first edit, not on opening: in a long
  // document that takes a while.
  let loaded: ProseNode | null = null;
  let last: string | null = null;
  // Every change to the document, including other people's in a shared
  // document. (Milkdown's own change listener skips changes kept out of the
  // undo history, which is how changes from others arrive, so the host
  // would never save them.)
  let changeTimer = 0;
  /** When the oldest change not yet turned into file text was made. */
  let unsavedSince: number | null = null;
  const changed = (ctx: Ctx, doc: ProseNode) => {
    if (!loaded) return;
    const md = metaToEnd(fileMarkdown(ctx, doc));
    last ??= metaToEnd(fileMarkdown(ctx, loaded));
    // A guest: the host saves; just keep the title current.
    if (guest) {
      if (titleEl) titleEl.textContent = titleOf(md);
      return;
    }
    if (md === last) return;
    last = md;
    if (titleEl) titleEl.textContent = titleOf(md);
    saves.edit(md);
  };
  crepe.editor.use(
    $prose(
      (ctx) =>
        new Plugin({
          view: (view) => {
            // Turning the document into file text takes a while in a long
            // one: done in a pause, not between keystrokes. But not put
            // off for ever: someone typing without a 0.7 s pause still
            // has their words saved every ten seconds, where a crash
            // would otherwise take everything since the last pause.
            const inAPause = () => {
              clearTimeout(changeTimer);
              unsavedSince ??= performance.now();
              catchUp = () => {
                clearTimeout(changeTimer);
                catchUp = null;
                unsavedSince = null;
                if (!view.isDestroyed) changed(ctx, view.state.doc);
              };
              changeTimer = window.setTimeout(catchUp, pauseBeforeSaving(performance.now() - unsavedSince));
            };
            // Joining a live room or dropping out of one makes the
            // editor's plugins again, this one too: what was typed just
            // before is still to be saved.
            if (unsavedSince !== null) inAPause();
            return {
              update: (_view, prev) => {
                if (!view.state.doc.eq(prev.doc)) inAPause();
              },
              // (`unsavedSince` stays, for the plugin made in its place.)
              destroy: () => {
                clearTimeout(changeTimer);
                catchUp = null;
              },
            };
          },
        }),
    ),
  );
  // The page and its placeholder are drawn first: building the editor
  // holds the window up for a moment in a long document.
  await nextPaint();
  // From before the editor is made (its plugins start work as it is) until
  // the rest is in: open-in-pieces.ts `partlyOpen`.
  setPartlyOpen(opening.rest.length > 0);
  const making = crepe;
  try {
    await crepe.create();
    unnameTopBar?.();
    const editorRoot = document.querySelector<HTMLElement>(".editor-root") ?? document.body;
    const untopBar = nameTopBar(editorRoot, topBarKeys);
    const untables = nameTableButtons(editorRoot);
    unnameTopBar = () => (untopBar(), untables());
  } catch (e) {
    if (crepe === making) setPartlyOpen(false);
    throw e;
  }
  loading.remove();
  if (superseded(seq)) {
    // (Unless what superseded it has begun its own editor.)
    if (crepe === making || !crepe) setPartlyOpen(false);
    return;
  }
  // The rest of a long document, a piece per frame (its start is on screen).
  // Not editable until it's all in: what's typed meanwhile would be lost.
  if (opening.rest.length) {
    const me = crepe;
    me.setReadonly(true);
    // Said, since keys do nothing meanwhile (and cleared below; a document
    // left before it's all in takes its screen, and this line, with it).
    if (!readOnly) setStatus("Opening…");
    // Its maths beyond the start, drawn once it's all in (maths.ts).
    drawMathsLater();
    const all = await fillIn((f) => me.editor.action(f), opening, () => crepe === me && !superseded(seq)).finally(() => {
      // (Unless another document has begun opening meanwhile: its own.)
      if (crepe === me || !crepe) setPartlyOpen(false);
    });
    if (!all) return;
    // The pieces aren't edits: nothing to save (that would make the
    // document into file text, in a long one a moment's work, for nothing).
    clearTimeout(changeTimer);
    catchUp = null;
    unsavedSince = null;
    if (!readOnly) {
      me.setReadonly(false);
      setStatus("");
    }
    const view = me.editor.action((ctx) => ctx.get(editorViewCtx));
    // What the plugins do for a freshly opened document, now it is whole.
    figuresOpened(view);
    numberedOpened(view);
    // Its maths, drawn once it's all in and editable (maths.ts says why).
    requestAnimationFrame(() => setTimeout(() => drawMathsNow(view)));
  }
  // The text for its first save, made ahead in idle moments.
  if (!readOnly) whileOpen.push(crepe.editor.action((ctx) => fileMarkdownAhead(ctx, ctx.get(editorViewCtx))));
  // Add-ons see this document once it's all in (a long one's text is only
  // part of it before); their edits go in as an agent's do.
  addonHost.setDocument(
    builtIn || guest
      ? null
      : {
          name: id,
          read: currentText,
          write: (text) => {
            if (readOnly) throw new RpcError(ERRORS.NOT_ALLOWED, "the document can't be changed now");
            replaceText(text, { agent: true });
          },
        },
  );
  // The attachments panel as it was left for this document.
  attachCount();
  // (Stopped when the document closes: each holds this document's screen.)
  whileOpen.push(onAttachmentsChange(attachCount));
  if (screen.publish) {
    const { look } = screen.publish;
    lookAtDraft = look;
    look();
    whileOpen.push(onBridgeSynced(look), () => (lookAtDraft = null));
  }
  // Counts and button states as the document and panels change.
  whileOpen.push(onDocChange(attachCount), onPanelsChange(attachCount), onAgentPresence(drawPresence));
  if (!builtIn && saves.id && wasOpen(saves.id)) {
    void openAttachments(editorView(), saves.id);
    attachBtn.classList.add("on");
  }
  if (readOnly) {
    crepe.setReadonly(true);
    root.classList.add("read-only");
  }
  await new Promise((r) => setTimeout(r));
  if (guest) {
    // The shared document replaces the (empty) one the editor started with.
    bindCollab(guest.conn);
    showPresence(guest.conn);
    if (role === "suggest") setSuggesting(editorView(), true);
    await new Promise((r) => setTimeout(r));
  }
  // In the organisation's folder: edited live with whoever else has it
  // open, and in Suggesting mode for a member who suggests.
  if (!guest && !builtIn && saves.id && inOrgFolder(saves.id)) {
    if (role === "suggest") setSuggesting(editorView(), true);
    // In the room, and back in after a dropped or refused connection while
    // the document stays open.
    let first = true;
    const live = stayLive(
      (dropped) => {
        const now = saves.id;
        const once = first;
        first = false;
        return now && crepe && inOrgFolder(now) ? joinOrgRoom(now, once, bindCollab, showPresence, dropped) : Promise.resolve(false);
      },
      () => setStatus(orgLeft === null ? "Offline: editing your copy" : "Reconnecting to live editing…"),
    );
    whileOpen.push(live.stop);
    await live.first;
  }
  // A document kept open on a server while this app was away: back in,
  // with everyone's changes since.
  if (!guest && !builtIn && saves.id && viaServer() && !inOrgFolder(saves.id)) {
    const left = await keptBaseline(saves.id);
    if (left !== null) await rejoinKept(saves.id, markdown, left);
  }
  loaded = editorView().state.doc;
  // An outside change put in place is the file's text, not an edit to save.
  adoptOutside = (text) => {
    loaded = editorView().state.doc;
    last = null;
    if (titleEl) titleEl.textContent = titleOf(text);
  };
  void showConflicts();
  // Back from a kept document with others' changes: the file gets them now.
  if (hosting && saves.id) {
    last = currentText();
    if (last !== markdown) {
      saves.edit(last);
      void flush();
    }
  }
  cursorAfterTitle(editorView());
  editorView().focus();
}

/** A document opens with the cursor at the end of its title (its first
 *  block), ready to go on from it, unless the cursor has been put
 *  somewhere already. */
export function cursorAfterTitle(view: EditorView) {
  const { doc, selection } = view.state;
  const first = doc.firstChild;
  if (!first?.isTextblock || !selection.empty || selection.from > 1) return;
  view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, 1 + first.content.size)).setMeta("addToHistory", false));
}

/** After an outside change was put into the open document in place: it is
 *  what the file holds, so not saved back (set by openEditor once the
 *  document has finished loading). */
let adoptOutside: ((text: string) => void) | null = null;

/** Shows who is in the open document (set by openEditor). */
let presenceFor: ((conn: ShareConnection) => void) | null = null;

/** The open document's text, as its file holds it. */
function currentText(): string {
  return crepe!.editor.action((ctx) => metaToEnd(fileMarkdown(ctx, ctx.get(editorViewCtx).state.doc)));
}

/** The open document as Markdown for other tools (Copy as Markdown, Export):
 *  citations written out in `style`, no Simplesaurus metadata. In a page
 *  layout, each page break can become an empty line. */
function exportMarkdown(o: { style: CitationStyle; pageBreaks: boolean; suggestions: "original" | "accepted"; pandoc?: boolean; citeKeys?: boolean; bibliography?: string; ink?: boolean }): string {
  return crepe!.editor.action((ctx) => {
    const state = ctx.get(editorViewCtx).state;
    let doc = o.pageBreaks && isPaged() ? withPageBreaks(state.doc, pageBreaks(state)) : state.doc;
    if (o.suggestions === "accepted") doc = resolvedDoc(doc, true);
    const md = fileMarkdown(ctx, o.citeKeys ? doc : withInTextCitations(doc, o.style));
    // Pandoc or Quarto: figures and references to them as they number them.
    const out = o.pandoc ? pandocNumbered(tieNumbered(pandocFigures(figuresToEnd(md)))) : md;
    return cleanMarkdown(o.citeKeys ? pandocCitations(out, o.bibliography ?? null).md : out, o.ink);
  });
}

/** The open document's sources as a BibTeX file (Export). */
const exportBibtex = (): string => bibtex(pandocCitations(currentText(), null).items);

/** Put file text into the open document as one change (shared ones send it to everyone). */
function replaceText(text: string, outside?: { agent: boolean }) {
  crepe!.editor.action((ctx) => {
    const view = ctx.get(editorViewCtx);
    // Only what differs is replaced (agent-edits.ts): the rest of the page
    // isn't drawn again.
    // An outside change isn't the person's typing: not a suggestion in
    // Suggesting mode, and not undone by their Ctrl+Z.
    const tag = (tr: Transaction) => (outside ? markInternal(tr).setMeta("addToHistory", false) : tr);
    const { tr, added, end } = changeTo(view.state, docFromFile(ctx, text), tag);
    if (!tr.docChanged) return;
    view.dispatch(tr);
    if (outside?.agent) showAgentEdit(view, added, end);
  });
}

/** What the open document said when its live connection dropped: the room's
 *  text then, which is what a rejoin merges the copy edited since from. */
let orgLeft: string | null = null;

/** The open document's text as its file would hold it, from file text (the
 *  editor writes some things its own way): so it compares with currentText. */
function asFile(text: string): string {
  return crepe!.editor.action((ctx) => metaToEnd(fileMarkdown(ctx, docFromFile(ctx, text))));
}

/** Join the room of document `id` in the organisation's folder: the room's
 *  document (everyone's changes) becomes the document. Edits made here while
 *  offline (the file differs from what the server last had) are merged in;
 *  where they clash with someone's, theirs show as suggestions. Offline: the
 *  copy here is edited, and syncs when the server is back. `first`: the
 *  join as the document opens; later ones rejoin after a dropped or refused
 *  connection, merging what was typed meanwhile. True once in; `dropped` is
 *  called if the connection ends. */
async function joinOrgRoom(id: string, first: boolean, bind: (c: ShareConnection) => void, presence: (c: ShareConnection) => void, dropped: () => void): Promise<boolean> {
  const inner = id.slice(settings.org!.folder.length + 1);
  const editor = crepe;
  let conn: ShareConnection;
  // To fill an empty room: the folder synced first, and what that brought
  // merged into the editor (not reopened: the join is under way).
  // (`filled`: the text the room was filled with, to merge what is typed
  // after it from.)
  let filled: string | null = null;
  const fresh = async () => {
    // Brought up to date first, for a while: a slow server leaves the room
    // to be filled from what's here. Either way `filled` is the text of
    // the very document handed over (the limit is under org-live.ts's own,
    // past which it would fill the room from an older one).
    const upToDate = (async () => {
      await flush();
      await invoke("org_sync").catch(() => null);
      await saves.changedOnDisk();
    })();
    await Promise.race([upToDate.catch(() => null), new Promise((r) => setTimeout(r, 2500))]);
    filled = currentText();
    return editorView().state.doc;
  };
  orgJoining = id;
  try {
    conn = await joinOrgDocument(
      inner,
      editorView().state.doc,
      () => {
        if (orgWaiting === conn) {
          orgWaiting = null;
          return dropped();
        }
        if (orgLive !== conn) return;
        orgLive = null;
        orgLeft = currentText();
        markLive(null);
        crepe?.editor.action((ctx) => ctx.get(collabServiceCtx).disconnect());
        toast("Live editing stopped. Your copy keeps everything; Simplesaurus is reconnecting.");
        dropped();
      },
      fresh,
    );
  } catch {
    return false;
  } finally {
    if (orgJoining === id) orgJoining = null;
  }
  // Closed meanwhile (or closed and opened again: that opening joins itself).
  if (saves.id !== id || !crepe || crepe !== editor) {
    conn.close();
    return false;
  }
  if (readOnly) {
    // A view member: the room's document as it is, never merged with this
    // copy (a viewer's changes would reach no one). An empty room is shown
    // once someone who can edit fills it; until then, this copy.
    presence(conn);
    const show = () => {
      if (orgWaiting === conn) orgWaiting = null;
      if (saves.id !== id || conn.closed) return;
      orgLive = conn;
      bind(conn);
    };
    if (!roomIsEmpty(conn)) show();
    else {
      orgWaiting = conn;
      void whenFilled(conn).then(show);
    }
    return true;
  }
  // What this copy says now, just before it takes the room's document: on
  // opening, the file's text and whatever a sync has merged into it since
  // (not the text it opened with, which a sync before filling the room has
  // already moved on from); on a rejoin, with what was typed while out.
  const ours = currentText();
  const left = first ? null : orgLeft;
  orgLeft = null;
  orgLive = conn;
  bind(conn);
  presence(conn);
  await new Promise((r) => setTimeout(r, 50));
  if (orgLive !== conn || saves.id !== id) return true;
  let shared = currentText();
  // Merged from: the room's text when the connection dropped, or what the
  // server last had (as the file holds it, on opening).
  // (Which of them is decided in org-live.ts, `baseOnJoin`, and tested there.)
  const from = baseOnJoin({ filled, ours, shared, left });
  let base = from === "nothing" ? null : from === "filled" ? filled : from === "left" ? left : await invoke<string | null>("org_base", { path: inner }).catch(() => null);
  // The server's text is a file's; `ours` is the editor's writing of one.
  if (base !== null && from === "server") base = asFile(base);
  if (base !== null && ours !== base) {
    // (Made again with the room's text as it is now if anyone typed while
    // the merge was away: its text replaces the room's, for everyone.)
    await whileUnchanged(
      () => orgLive === conn && saves.id === id && crepe === editor ? editorView().state.doc : null,
      () => {
        if (crepe === editor) shared = currentText();
        return invoke<{ text: string; conflicts: number }>("merge_text", { base, ours, theirs: shared, path: id });
      },
      (m) => {
        replaceText(m.text);
        if (m.conflicts) void showConflicts();
        const what = first ? "Your changes made offline were merged with everyone's" : "Back in live editing. What you typed meanwhile was merged with everyone's changes";
        // (Typed as the document opened: it is simply there, nothing to say.)
        if (from !== "filled" || m.conflicts) toast(m.conflicts ? `${what}; where they overlap someone else's, theirs are shown as suggestions.` : `${what}.`);
      },
    );
  } else if (!first) toast("Back in live editing.");
  if (orgLive === conn && saves.id === id) markLive(id, currentText());
  return true;
}

/** The bar for clashes waiting in the open document, if any: Resolve opens
 *  the conflict editor (conflicts.ts). */
async function showConflicts() {
  const id = saves.id;
  if (!id || !crepe || readOnly) return;
  document.querySelector(".conflict-bar:not(.gone-bar)")?.remove();
  // (Closed while the record was read: no text, and nothing cleared.)
  const rec = await clashesIn(id, () => (crepe && saves.id === id ? currentText() : null));
  if (!rec || saves.id !== id) return;
  const bar = conflictBar(rec, () =>
    openConflictEditor(rec, {
      text: async () => currentText(),
      apply: async (t) => replaceText(t),
      done: () => bar.remove(),
    }),
  );
  document.querySelector(".doc-bar")?.after(bar);
}

/** Rejoin a kept document: the server's copy (everyone's changes) becomes
 *  the document; changes made to the file while away are merged in, and
 *  where they clash with someone's, theirs show as suggestions. */
async function rejoinKept(id: string, fileText: string, left: string) {
  let h: HostShare;
  try {
    h = await HostShare.rejoin(id, titleEl?.textContent || "Document", editorView().state.doc);
  } catch (e) {
    toast(`Couldn't reach the sharing server (${e}). Your changes will be merged with everyone's when it's back.`);
    return;
  }
  if (saves.id !== id) return h.leave();
  hosting = h;
  whileOpen.push(h.onChange(tellFacts));
  tellFacts();
  crepe!.editor.action((ctx) => ctx.get(collabServiceCtx).bindDoc(h.conn.doc).setAwareness(h.conn.awareness).connect());
  await new Promise((r) => setTimeout(r, 50));
  document.querySelector<HTMLElement>(".share-button")?.classList.add("on");
  presenceFor?.(h.conn);
  const shared = currentText();
  if (fileText !== left && fileText !== shared) {
    const m = await invoke<{ text: string; conflicts: number }>("merge_text", { base: left, ours: fileText, theirs: shared, path: id });
    replaceText(m.text);
    if (m.conflicts) void showConflicts();
    toast(m.conflicts ? "Back in the shared document. Your changes made while away were merged; where they overlap someone else's, theirs are shown as suggestions." : "Back in the shared document. Your changes made while away were merged with everyone's.");
  } else if (shared !== fileText) toast("Back in the shared document, with everyone's changes while you were away.");
}

function noteAtCursor() {
  const r = addNote(editorView());
  if (r === false) toast("Select some text to add a note");
  else if (r === "existing") toast("That text already has a note, so it's open for editing");
}

/** Remove the "/query" text the slash menu was opened with. */
function clearSlashText(view: EditorView) {
  const { $from } = view.state.selection;
  const before = $from.parent.textBetween(0, $from.parentOffset, undefined, "￼");
  const m = /\/[^\s/]*$/.exec(before);
  if (m) view.dispatch(view.state.tr.delete($from.pos - m[0].length, $from.pos));
}

// ---------------------------------------------------------------- shortcuts

const settingsOpen = () => layoutNow().windows.some((w) => w.kind === "settings");

// Find and replace, before the editor's own keys see them.
document.addEventListener(
  "keydown",
  (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (!mod || !crepe || e.shiftKey || settingsOpen()) return;
    const k = e.key.toLowerCase();
    if (k === "f" && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      openFind(false);
    } else if ((k === "h" && !e.altKey) || (k === "f" && e.altKey)) {
      e.preventDefault();
      e.stopPropagation();
      openFind(true);
    }
  },
  true,
);

// Export and word count, before the editor's own keys see them too: with
// Shift held and nothing bound to it, ProseMirror falls back to the key
// without Shift, so Ctrl+Shift+E also made the selection code (Mod-e).
document.addEventListener(
  "keydown",
  (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || !crepe || settingsOpen()) return;
    const k = e.key.toLowerCase();
    // Ctrl+P, the key for printing everywhere else: Export, on PDF.
    const print = () => openExportNow?.("pdf");
    const run = e.shiftKey ? (k === "e" ? () => openExportNow?.() : k === "c" ? openWordCount : null) : k === "p" ? print : null;
    if (!run) return;
    e.preventDefault();
    e.stopPropagation();
    run();
  },
  true,
);

document.addEventListener("keydown", (e) => {
  if (settingsOpen()) return;
  const mod = e.ctrlKey || e.metaKey;
  // A guest has no library: no new documents, nothing to go back to.
  // (In lower case: with Caps Lock on the key arrives as "N".)
  const k = e.key.toLowerCase();
  if (guest && mod && (k === "n" || k === "w" || k === ",")) return e.preventDefault();
  if (mod && k === "s" && !e.shiftKey) {
    e.preventDefault();
    void flush();
  } else if (mod && k === "n" && !e.shiftKey) {
    e.preventDefault();
    void newDocument(null);
  } else if (mod && k === "w" && !e.shiftKey && crepe) {
    e.preventDefault();
    void showHome();
  } else if (mod && e.altKey && e.key.toLowerCase() === "m" && crepe) {
    e.preventDefault();
    noteAtCursor();
  } else if (mod && e.altKey && k === "b" && crepe && !guest && saves.id && placeOf(saves.id) !== "outside") {
    e.preventDefault();
    toggleFiles();
  } else if (mod && e.altKey && k === "z" && crepe && !guest) {
    e.preventDefault();
    toggleZen();
  } else if (e.key === "F1") {
    e.preventDefault();
    void openGuide();
  } else if (mod && e.key === ",") {
    e.preventDefault();
    void openSettings();
  }
});

// Don't lose the last half-second of typing when the window closes.
// Closing the window while people are in a shared document asks first; going
// ahead tells them sharing has ended before the window goes.
// Saving and committing can take a few seconds (the commit waits for a sync
// that is talking to the server), so the window says at once that it is
// closing instead of seeming not to respond.
// The machine decides each step (src/layout/step.ts): the question about
// people, the notice, the question when a save fails, and when it is done.
// The notice is drawn from the layout, so it shows whenever the machine
// says it does and never otherwise.
let closingNotice: { overlay: HTMLElement; said: HTMLElement } | null = null;
onLayout((now) => {
  const notice = now.windows.find((w) => w.kind === "closing");
  if (!notice) {
    closingNotice?.overlay.remove();
    closingNotice = null;
    return;
  }
  if (!closingNotice) {
    const overlay = el("div", "dialog-overlay closing-notice");
    const card = el("div", "closing-card");
    card.setAttribute("role", "status");
    const said = el("span", "");
    card.append(el("div", "join-spinner"), said);
    overlay.append(card);
    document.body.append(overlay);
    closingNotice = { overlay, said };
  }
  closingNotice.said.textContent = notice.kind === "closing" && notice.says === "stillSaving" ? "Still saving… a save that doesn't finish soon is reported, and you can close without it." : "Saving your work before closing…";
  // A question about a save that failed shows alone.
  closingNotice.overlay.hidden = now.windows.at(-1)?.kind !== "closing";
});
void getCurrentWindow().onCloseRequested(async (event) => {
  // A second click on close while the first is still saving: the first
  // closes the window when it's done.
  if (isClosing()) return event.preventDefault();
  tellFacts();
  send({ kind: "closeRequested" });
  /** Staying after all: the notice goes, and the window stays open. */
  const stay = () => {
    event.preventDefault();
  };
  // People in a shared document, or a document whose file has gone, are
  // asked about first.
  if (!(await answerQuestions())) return stay();
  // Every step below has a time limit (a save: SAVE_TIMEOUT_MS, then the
  // "isn't saved" question; the commit: 10 s, then skipped), so this never
  // waits for ever. Said, so a long wait reads as working, not stuck.
  const slow = setTimeout(() => send({ kind: "closingSlow" }), 6000);
  try {
    await flush();
    // The open document's save failed, or one left earlier still isn't
    // saved: asked before closing without it.
    if ((saves.failed !== null && !saves.gone) || (await saves.settleLeft()).length) {
      send({ kind: "closingSaveFailed" });
      if (!(await answerQuestions())) return stay();
    }
    // A new document open and never typed in goes with the window.
    if (openedNew && openedNew.id === saves.id && !hosting && !orgLive && saves.untouched) await inTime(discardNew(openedNew), 5000, "Removing the unused document").catch(() => {});
    await invoke("history_commit").catch(() => null);
    // Ending sharing tells the others; if the network doesn't answer, the
    // window goes anyway (they see the connection drop).
    if (hosting) await inTime(closeEditor(), 10000, "Ending sharing").catch(() => {});
    send({ kind: "closingDone" });
  } catch (e) {
    // A fault here must not leave a window that can't be closed: it is
    // noted for a problem report, and the window goes.
    noteProblem(`closing: ${errorText(e)}`, e);
  } finally {
    clearTimeout(slow);
  }
});


// A new citation style redraws the open document's citations; an add-on
// turned on or off draws its blocks, or shows their text.
window.addEventListener("simplesaurus:settings", () => {
  if (!crepe) return;
  editorView().dispatch(editorView().state.tr.setMeta("simplesaurus:settings", true));
  refreshAddonDiagrams(editorView());
});

/** Add-ons' blocks in the file's form (addons/file-form.ts), drawn by them. */
const addonDiagramsPlugin = addonDiagrams({
  kindOf: (language) => {
    const a = addonHost.blockAddon(language);
    const b = a?.manifest.blocks.find((x) => x.language === language);
    return a && b ? { title: b.title, addon: a.manifest.name } : null;
  },
  draw: (language, source, apply) =>
    void renderAddonBlock(language, source, (v) => apply(v instanceof HTMLElement ? v : drawing({ error: typeof v === "string" ? v : "Nothing to draw" }, language))),
  edit: (view, link) => openDiagramEditor(view, null, "flow", { language: link.language, link }),
});


// A failure nothing else caught is said, not lost.
window.addEventListener("unhandledrejection", (e) => {
  toast(`Something went wrong: ${errorText(e.reason)}`);
  noteProblem(`window: ${errorText(e.reason)}`, e.reason);
});
window.addEventListener("error", (e) => noteProblem(`window: ${e.message} (${e.filename?.split("/").pop() ?? ""}:${e.lineno})`, e.error));
/** An error in the window, kept for a problem report (problems.rs), with
 *  where in the code it happened. */
function noteProblem(text: string, error: unknown) {
  const where = error instanceof Error ? (error.stack ?? "").split("\n").slice(1, 4).map((l) => l.trim()).join(" < ") : "";
  void invoke("problem_note", { text: where ? `${text} at ${where}` : text }).catch(() => {});
}
// ------------------------------------------- changes from outside the app

// Agents (the `simplesaurus` command), text editors and sync tools write to the
// library folder; the backend watches it.
let homeRefresh = 0;
/** Whether the home page is what the person is looking at, with nothing
 *  over it. (A document on its way has no editor yet, but the layout moved
 *  to it at the press: drawing the home page then would take its place.) */
const homeInView = () => !crepe && layoutNow().screen.kind === "home" && !layoutNow().windows.length && !layoutNow().menu;
/** Something on the home page changed while it wasn't in view (Settings or
 *  a menu was over it): it is drawn again when it next is. */
let homeMissed = false;
/** What the home page shows has changed: draw it again, now if it is in
 *  view, else once what is over it has closed. The one way to redraw it for
 *  a change nobody pressed for, so that none is lost. */
function homeChanged() {
  homeMissed = !homeInView();
  if (!homeMissed) void showHome();
}
/** The same in `ms`, together with any other change by then. */
function homeChangedSoon(ms: number) {
  clearTimeout(homeRefresh);
  homeRefresh = window.setTimeout(homeChanged, ms);
}
// (Not at once: what closed may be making way for something else, as a menu
// does for the window its item opens.)
onLayout(() => {
  if (homeMissed && homeInView()) homeChangedSoon(0);
});
async function onLibraryChanged(ids: string[]) {
  // A file changed: what was read ahead of opening one may be the old text.
  forgetAhead("text");
  forgetAhead("history");
  if (ids.some(isOutside)) void readLinked();
  if (!crepe) {
    // Home page: refresh the lists (debounced: one change is often several events).
    homeChangedSoon(250);
    return;
  }
  if (isFilesOpen()) refreshFiles();
  if (!saves.id) return;
  await saves.changedOnDisk(ids);
}

/** The open document's file holds `text`, written from outside the app over
 *  `base`, what the window last knew was in it (doc-saves.ts decides that,
 *  and runs this in turn with the saves: it must not wait for one). */
async function tookOutsideChange(id: string, text: string, base: string | null) {
  // Written by the simplesaurus command: shown as the agent editing.
  const agent = await invoke<boolean>("agent_wrote", { id }).catch(() => false);
  if (id !== saves.id || !crepe) return;
  catchUp?.();
  // A view member in a live document sees the room's text, which already
  // has everyone's changes; the file only follows it by sync.
  if (readOnly && orgLive) return;
  if (saves.unsaved || hosting || orgLive || orgJoining === id) {
    // Typing not saved yet, or a shared document or live room (reopening
    // would start a different one, or rejoin the room and take its text
    // over the change): merge the outside change into what's on screen as
    // one change, which is then saved (and sent to everyone). Where both
    // changed the same words, the outside change shows as a suggestion.
    base ??= text;
    // (Made again if something was typed while the merge was away: its
    // text replaces what's on screen.)
    const from = base;
    const editor = crepe;
    await whileUnchanged(
      () => saves.id === id && crepe === editor ? editorView().state.doc : null,
      async () => {
        if (id !== saves.id || !crepe) return { text, conflicts: 0 };
        const ours = currentText();
        return ours === from ? { text, conflicts: 0 } : invoke<{ text: string; conflicts: number }>("merge_text", { base: from, ours, theirs: text, path: id, from: "Outside Simplesaurus" });
      },
      (m) => {
        replaceText(m.text, { agent });
        if (m.conflicts) void showConflicts();
        if (m.conflicts || !agent) toast(m.conflicts ? "Changes made outside Simplesaurus were merged with yours; where they overlap, they're shown as suggestions" : "Updated with changes made outside Simplesaurus");
      },
    );
    return;
  }
  // Loaded: the change goes in where it is, as the few edits it is (no
  // reopening, so nothing on the page flickers or moves).
  if (adoptOutside) {
    replaceText(text, { agent });
    adoptOutside(text);
    void showConflicts();
    if (!agent) toast("Updated with changes made outside Simplesaurus");
    return;
  }
  // Still loading: reopened. Not waited for: this runs in turn with the
  // saves, and reopening saves first.
  void (async () => {
    const scroller = document.querySelector(".editor-root");
    const top = scroller?.scrollTop ?? 0;
    await openEditor(id);
    document.querySelector(".editor-root")?.scrollTo({ top });
    toast("Updated with changes made outside Simplesaurus");
  })();
}

/** Open what another program asked for. A file outside the library may be in
 *  a linked folder that hasn't been read yet: waited for a moment, so that
 *  it opens with the files tree beside it. */
async function openFromOutside(id: string) {
  if (isOutside(id) && !linkedRead()) await Promise.race([readLinked(), new Promise((r) => setTimeout(r, 1500))]);
  await openEditor(id);
}

// What is in the linked folders arrived, or changed: the home page and the
// files tree are drawn with it.
function showLinked() {
  if (!crepe) homeChanged();
  else if (isFilesOpen()) refreshFiles();
}
onLinked(showLinked);
// One that wasn't there may be back (its drive plugged in again): looked for
// when the person comes back to the window.
window.addEventListener("focus", () => void (linked().missing.length && readLinked()));
void listen<string[]>("library-changed", (e) => void onLibraryChanged(e.payload));
// An event on the calendar started or ended: the home page's note for it
// comes or goes (calendar.ts).
window.addEventListener("simplesaurus:calendar", homeChanged);
// Background syncs: say when documents came in from elsewhere, or when
// overlapping edits became suggestions; say a failure once, not every time.
let lastSyncError = "";
void listen<{ Ok?: { result: string; changed: string[]; with_suggestions: string[] }; Err?: string }>("history-synced", (e) => {
  const r = e.payload;
  if (r.Err) {
    if (r.Err !== lastSyncError) toast(`Couldn't sync: ${r.Err}`);
    lastSyncError = r.Err;
    return;
  }
  lastSyncError = "";
  if (r.Ok && (r.Ok.changed.length || r.Ok.with_suggestions.length)) toast(syncSummary(r.Ok));
});
// A folder with a sync location of its own (sync-locations.ts): the same,
// naming the folder.
const lastPlaceError = new Map<string, string>();
void listen<{ folder: string; outcome: { Ok?: { result: string; changed: string[]; with_suggestions: string[] }; Err?: string } }>("place-synced", (e) => {
  const { folder, outcome: r } = e.payload;
  if (r.Err) {
    if (r.Err !== lastPlaceError.get(folder)) toast(`Couldn't sync “${folder}”: ${r.Err}`);
    lastPlaceError.set(folder, r.Err);
    return;
  }
  lastPlaceError.delete(folder);
  if (r.Ok && (r.Ok.changed.length || r.Ok.with_suggestions.length)) toast(`“${folder}”: ${syncSummary(r.Ok)}`);
});
// Version history that has stopped keeping versions: said once per cause
// (it is tried again each minute while documents change).
let lastHistoryError = "";
void listen<string>("history-failed", (e) => {
  if (e.payload !== lastHistoryError) toast(`Version history couldn't keep a version: ${errorText(e.payload)}. Your documents are saved; it will try again.`);
  lastHistoryError = e.payload;
});
void listen<string>("open-doc", (e) => void openFromOutside(e.payload));
// `simplesaurus share <doc>` (from a terminal or another editor): the
// document, with its Share window open. Sharing starts when Share is
// pressed there, as when the window is opened by hand.
void listen<string>("ask-share", async (e) => {
  await openEditor(e.payload);
  const share = document.querySelector<HTMLButtonElement>("button.share-button");
  if (share) share.click();
  else if (settings.org && inOrgFolder(e.payload)) toast(`This document is shared already, with everyone in ${settings.org.organisation}. To share it on your network, make a copy outside the organisation's folder.`);
  else toast("This document can't be shared: templates, the built-in guides and files outside the library aren't.");
});

if (guestToken) {
  // A browser that opened a share link: join, then the shared document.
  putLayout(initialGuestLayout());
  void loadSettings().then(() =>
    joinScreen(
      app,
      guestToken!,
      (s) => openEditor("shared", undefined, s),
      (why) => {
        crepe?.setReadonly(true);
        document.querySelector(".editor-page")?.classList.add("share-ended");
        toast(why);
        setStatus(why);
      },
    ),
  );
}

/** After main.ts has drawn the home page. */
export async function start() {
  void loadAddons().then(startLocations);
  // The first home page is drawn before this code is in (main.ts), and what
  // is in the linked folders may have come since: no one was told.
  if (linked().roots.length || linked().missing.length) showLinked();
  // Updating restarts the app: the open document is saved first.
  onBeforeRestart(savedBeforeRestart);
  // The library's folder isn't being watched (the system's limit on
  // watched folders, usually): said once, since nothing else would show it.
  void invoke<string | null>("watch_problem")
    .then((why) => why && toast(`Simplesaurus can't watch your library's folder (${errorText(why)}), so changes made outside it show only when a document is opened again.`))
    .catch(() => {});
  // No document is open live in a window just started (one reloaded may
  // have left the backend thinking so).
  markLive(null);
  // The organisation, as the server has it now (a role may have changed).
  if (settings.serverUrl && settings.serverKey) {
    const before = JSON.stringify(settings.org);
    void refreshOrg().then(
      (org) => (JSON.stringify(org) !== before && !crepe && layoutNow().screen.kind === "home" ? void showHome() : undefined),
      () => {},
    );
  }
  // A document requested (`simplesaurus open`) before the window was ready.
  const id = await invoke<string | null>("take_open_request").catch(() => null);
  if (id) await openFromOutside(id);
  // A Markdown file the app was opened with (a double click, Open with).
  const launched = await invoke<[string, boolean] | null>("take_launch_file").catch(() => null);
  // The first run on this computer: the welcome (welcome.ts), unless a
  // file was opened with the app.
  if (!launched && !id && (await invoke<boolean>("first_run").catch(() => false))) void import("./welcome").then((w) => w.openWelcome((d) => openEditor(d)));
  // It crashed last time: offer a report, once (report.ts).
  const crash = await invoke<string | null>("take_crash").catch(() => null);
  if (crash) void import("./report").then((r) => r.openReportDialog({ crash }));
  // One from outside the library opens where it is, and is listed under Other files.
  if (launched) await openFromOutside(launched[0]);
}
