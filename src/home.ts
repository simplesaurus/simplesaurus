// The home page: start a document (blank or from a template), folders, and
// every document, with search and the trash.

import { syncLocations, locationOf, placeName, withChange, type SyncLocation } from "./sync-locations";
import { invoke } from "@tauri-apps/api/core";
import { commands } from "./bindings";
import { h, iconButton, toast, showMenu, whenPointerRests, scrolling, type MenuItem } from "./ui";
import { ICON } from "./icons";
import { openSettings, prepareSettings, setDeskSmall, setSortBy, settings } from "./settings";
import { forgetAhead, loadAhead } from "./ahead";
import guide from "./docs/guide.md?raw";
import { thumbnail } from "./thumb";
import { deskHome, type Desk } from "./home-desk";
import { fillInPieces, PIECE } from "./in-pieces";
import { makeDraggable, type Dragged } from "./card-drag";
import { showTrash, BIN_ICON } from "./trash-view";
import { cloudLocationsMenu } from "./cloud-locations-menu";
import { bringingNote } from "./addons/locations";
import { folderTabs, currentFolder, setCurrentFolder, homeTab, inFolder, NEW, OTHER, renameInPlace, name as folderName, NAME_FOLDER } from "./folder-tabs";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { makeQuickNote, onNow, quickNoteText } from "./calendar";
import type { Happening } from "./ics";
import { openTemplateGallery, stripTemplates, templateInfo, noteTemplateUse } from "./template-gallery";
import { windowControls } from "./window";
import { importFiles, importSummary, pickForImport, droppedForImport, cantImport, type Picked } from "./import";
import { addLocalFolder } from "./local-folder";
import { isLinked, isWhole, linked, linkedRead, readLinked, trail } from "./linked";
import { layoutNow, send } from "./layout-driver";
import { loadFor, orElse } from "./content-driver";
import { docId, folderPath } from "./layout/kinds";
import { documentMenu, folderMenu, type MenuPlace } from "./library-menus";
import type { Menu } from "./layout/layout";
import { searchBar } from "./search-bar";
import { described, emptySearch, isFiltered, isSearching, look, looksInside, matching, outsideLibrary, type Answer } from "./library-search";
import type { Excerpt, Found } from "./bindings";
import { createFolder, deleteFolder as deleteFolderNow, moveDocument, moveFolder as moveFolderNow, renameDocument, renameFolder as renameFolderTo, trashDocument } from "./library-actions";

export interface DocSummary {
  id: string;
  title: string;
  preview: string;
  head: string;
  modified: number;
  created: number;
  /** Kept on this computer: left out of sync. */
  kept: boolean;
}

/** Where the home page can go (main.ts until app.ts is in, then app.ts). */
interface Nav {
  open: (id: string) => Promise<void>;
  home: () => Promise<void>;
  guide: () => Promise<void>;
  /** Make a document's screen ahead of opening it (app.ts). */
  prepare?: (id: string, title: string, builtIn?: boolean) => void;
  /** Show a new document's screen while its file is made (app.ts). */
  opening?: (title: string, template?: boolean, folder?: string) => void;
  /** Open a document at the `nth` place it has `words` (app.ts). */
  openAt?: (id: string, words: string, nth: number) => Promise<void>;
}
let nav: Nav;
export const setNav = (n: Nav) => void (nav = n);

import { localDate } from "./library-actions";
export { localDate };

/** The date that matches the current ordering. */
function cardDate(d: DocSummary): string {
  if (settings.sortBy === "created") return `Created ${edited(d.created)}`;
  if (settings.sortBy === "opened") return settings.opened[d.id] ? `Opened ${edited(settings.opened[d.id])}` : "Not opened yet";
  return `Edited ${edited(d.modified)}`;
}

// Made once: making a formatter for each card's date was a good part of
// drawing the home page.
const TIME = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const DAY = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const DAY_YEAR = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", year: "numeric" });

function edited(ms: number): string {
  const d = new Date(ms);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return TIME.format(d);
  return (d.getFullYear() === now.getFullYear() ? DAY : DAY_YEAR).format(d);
}

/** Cards made before, kept while what they show is unchanged: switching
 *  folders, searching and coming back home move cards rather than make
 *  them. Those of documents no longer listed go (keepCards). */
const cards = new Map<string, HTMLElement>();
/** `on`: which list it is in. A card can be in one place, and a search
 *  must not take one from the desk. */
function cardFor(d: DocSummary, folder: string, on: "list" | "desk" = "list"): HTMLElement {
  // (Whether it syncs is part of what a card shows, its "Not synced" and
  // its menu, and comes from its folder as much as from the document:
  // cloud sync turned on or off for a folder changes no document's file.)
  const key = [d.id, d.modified, d.title, d.head.length, folder, cardDate(d), d.kept, keptIn(d.id) ?? "", settings.homePage, on].join("\0");
  let card = cards.get(key);
  if (!card) cards.set(key, (card = docCard(d, folder)));
  return card;
}
function keepCards(docs: DocSummary[]) {
  const ids = new Set(docs.map((d) => d.id));
  for (const key of cards.keys()) if (!ids.has(key.slice(0, key.indexOf("\0")))) cards.delete(key);
  // (Each folder and date wording makes its own: not without end.)
  if (cards.size > docs.length * 4 + 50) cards.clear();
}

/** The home page as last drawn. Leaving it for a document, it stays in the
 *  page, hidden and inert (parkHome), so the browser keeps its layout:
 *  coming back shows it at once (showLastHome), and it's made again only if
 *  the library changed meanwhile (renderHome). */
let lastHome: HTMLElement | null = null;
let lastShown = "";
export function parkHome(app: HTMLElement) {
  for (const c of [...app.children]) if (c !== lastHome) c.remove();
  if (lastHome?.parentElement !== app) return;
  lastHome.classList.add("parked");
  lastHome.inert = true;
}
export function showLastHome(app: HTMLElement): boolean {
  if (!lastHome) return false;
  for (const c of [...app.children]) if (c !== lastHome) c.remove();
  if (lastHome.parentElement !== app) {
    app.append(lastHome);
    desk?.restore();
  }
  lastHome.classList.remove("parked");
  lastHome.inert = false;
  return true;
}

const guideButton = () => {
  const b = h("button", { class: "tool-button", title: "Simplesaurus documentation (F1)", html: `${ICON.help}<span>Docs</span>` });
  b.addEventListener("click", () => void nav.guide());
  return b;
};

export function settingsButton() {
  const b = iconButton(ICON.gear, "Settings", () => void openSettings());
  whenPointerRests(b, prepareSettings);
  return b;
}

// --------------------------------------------------------------------- home

/** The search bar, with the settings under it: one for every home page drawn. */
const searcher = searchBar(() => searchAgain(), () => document.querySelector<HTMLElement>(".home:not(.parked) .doc-grid .doc-card")?.focus());
/** What was found inside the documents for the search as it is, or as it
 *  was until a newer answer comes; null when that isn't asked. */
let answer: Answer | null = null;
let looking = 0;
/** Draw the list of documents again (set by renderHome). */
let redrawList = () => {};

/** The search, its settings or the library changed: ask again. What is on
 *  screen stays until the answer is here. */
function searchAgain() {
  const mine = ++looking;
  const s = searcher.now();
  // (The trash is showing: a search is of the documents.)
  if (showingTrash()) {
    send({ kind: "showDocuments" });
    void nav.home();
    return;
  }
  if (!looksInside(s)) {
    answer = null;
    return redrawList();
  }
  // Without words typed there is nothing on screen to keep.
  if (!answer) redrawList();
  const outside = currentFolder() === OTHER;
  void look(outside ? outsideLibrary(s) : s, outside).then((a) => {
    if (mine !== looking) return;
    answer = a;
    redrawList();
  });
}

/** Put the cursor in the search bar (Ctrl+F on the home page). */
document.addEventListener("keydown", (e) => {
  const now = layoutNow();
  if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "f" || now.kind !== "library" || now.screen.kind !== "home" || now.windows.length) return;
  e.preventDefault();
  searcher.focus();
});

/** A search's order: the best match first, unless another was chosen from
 *  the list's own menu since the search began. */
let bestFirst = true;

/** The pieces of a document's text with the words in them, in place of its
 *  picture: pressing one opens the document there. */
function foundIn(d: DocSummary, f: Found): HTMLElement {
  const piece = (e: Excerpt) => {
    const b = h("button", { class: "found-piece", type: "button", title: "Open the document here" }, e.before, h("mark", { textContent: e.found }), e.after);
    b.addEventListener("click", (ev) => {
      ev.stopPropagation();
      searcher.used();
      void (nav.openAt ? nav.openAt(d.id, e.found, e.nth) : nav.open(d.id));
    });
    return b;
  };
  const more = f.count - f.excerpts.length;
  return h(
    "div",
    { class: "doc-found" },
    ...(f.excerpts.length ? f.excerpts.map(piece) : [h("p", { class: "found-start", textContent: d.preview })]),
    more > 0 ? h("span", { class: "found-more", textContent: `${more} more in this document` }) : null,
  );
}
/** A card as a search result, or as it was. */
function asFound(card: HTMLElement, d: DocSummary): HTMLElement {
  card.querySelector(".doc-found")?.remove();
  const f = searcher.now().words.trim() ? answer?.found.get(d.id) : undefined;
  card.classList.toggle("is-found", !!f);
  if (f) card.prepend(foundIn(d, f));
  return card;
}

/** Documents made here and not opened yet (`newDocument`): one left
 *  without ever being changed is removed (app.ts `closeEditor`). Taken out
 *  as each is opened, so an id is never thought new a second time. */
export const newlyMade = new Set<string>();

/** Make a document (from `template`, if given) and open it. It goes in
 *  `folder`, or else the folder chosen on the home page. */
export async function newDocument(template: string | null, asTemplate = false, folder?: string) {
  if (template && !asTemplate) noteTemplateUse(template);
  // Its screen at once; the document once its file is made.
  send({ kind: "newDocument", template: asTemplate });
  // A new document goes in the folder asked for, or the one chosen on the home page.
  const into = folder ?? (currentFolder() === NEW ? "" : currentFolder());
  nav.opening?.(asTemplate ? "New template" : "Untitled document", asTemplate, into);
  let id: string;
  try {
    id = await invoke<string>("create_doc", { template, asTemplate, today: localDate(), folder: asTemplate || into === OTHER ? null : into || null });
  } catch (e) {
    toast(`Couldn't make the document: ${e}`);
    send({ kind: "createFailed", tab: homeTab() });
    return nav.home();
  }
  newlyMade.add(id);
  await nav.open(id);
}

/** The note for what's on now (calendar.ts): made in the quick-notes
 *  folder, or the one already made for it opened. */
export async function newQuickNote(event: Happening) {
  send({ kind: "newDocument", template: false });
  nav.opening?.(event.summary, false);
  let id: string;
  try {
    id = await makeQuickNote(event);
  } catch (e) {
    toast(`Couldn't make the note: ${e}`);
    send({ kind: "createFailed", tab: homeTab() });
    return nav.home();
  }
  await nav.open(id);
}

/** The first card in the strip from five minutes before an event starts
 *  until it ends: a note for it. */
function quickNoteCard(event: Happening): HTMLElement {
  const card = h("div", { class: "template-card quick-note-card" });
  const until = new Date(event.end).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const soon = event.start > Date.now();
  const open = h("button", { class: "template-open", title: soon ? `Notes for “${event.summary}”, starting at ${clock(event.start)}` : `Notes for “${event.summary}”, on now until ${until}` }, thumbnail(quickNoteText(event), "thumb-template"));
  open.addEventListener("click", () => newQuickNote(event));
  const name = h("div", { class: "template-name" }, h("span", { textContent: event.summary }));
  const when = h("div", { class: "quick-note-when", textContent: soon ? `Starts at ${clock(event.start)}` : `On now · until ${until}` });
  card.append(open, name, when);
  return card;
}

export async function trash(id: string, what: string) {
  if (await trashDocument(id, homeDocs.find((d) => d.id === id)?.title ?? "this document", what)) void nav.home();
}

/** The last card in the strip: every template, grouped. */
function galleryCard(templates: DocSummary[]): HTMLElement {
  const card = h("div", { class: "template-card" });
  const open = h("button", { class: "template-open", title: "Every template, by kind: study, work, engineering and your own" }, h("div", { class: "thumb thumb-blank thumb-gallery", html: ICON.grid }));
  open.addEventListener("click", () => openTemplateGallery(templates, (id) => void newDocument(id), (id) => void nav.open(id)));
  const name = h("div", { class: "template-name clickable" }, h("span", { textContent: `All templates (${templates.length})` }));
  name.addEventListener("click", () => open.click());
  card.append(open, name);
  return card;
}

function templateCard(t: DocSummary | null): HTMLElement {
  const card = h("div", { class: "template-card" });
  const open = h(
    "button",
    { class: "template-open", title: t ? `New document from “${t.title}”` : "New blank document" },
    t ? thumbnail(t.head, "thumb-template") : h("div", { class: "thumb thumb-blank", html: ICON.plus }),
  );
  open.addEventListener("click", () => newDocument(t?.id ?? null));
  const label = t ? templateInfo(t).name : "Blank document";
  open.title = t ? `New document from “${label}”: ${templateInfo(t).useFor}` : "New blank document";
  const name = h("div", { class: "template-name" }, h("span", { textContent: label }));
  if (t) {
    const more = iconButton(ICON.more, "Template options", (e) => {
      e.stopPropagation();
      showMenu({ kind: "templateCard", doc: docId(t.id) }, more, [
        { label: "Use template", run: () => newDocument(t.id) },
        { label: "Edit template", run: () => nav.open(t.id) },
        "sep",
        { label: "Remove template", danger: true, run: () => trash(t.id, "Template") },
      ]);
    });
    more.classList.add("small");
    name.append(more);
  }
  card.append(open, name);
  return card;
}

/** The date the chosen order goes by. */
const sortedBy = (d: DocSummary) => (settings.sortBy === "created" ? d.created : settings.sortBy === "opened" ? (settings.opened[d.id] ?? 0) : d.modified);

/** The orders as menu items, the chosen one ticked. */
const sortItems = (): MenuItem[] =>
  (Object.keys(SORTS) as (keyof typeof SORTS)[]).map((k) => ({
    label: `${k === settings.sortBy ? "✓ " : "\u2003"}${SORTS[k]}`,
    run: () => void setSortBy(k).then(() => nav.home()),
  }));

const SORTS = { edited: "Last edited", opened: "Last opened", created: "Created" } as const;

const BEST = "Best match";

/** "Last edited ▾": how the documents are ordered. */
function sortMenu(): HTMLElement {
  const b = h("button", { class: "sort-button", title: "Order documents by" });
  // Searching for words has an order of its own.
  const words = !!searcher.now().words.trim();
  const best = words && bestFirst;
  b.innerHTML = `${best ? BEST : SORTS[settings.sortBy]} <svg viewBox="0 0 24 24" width="16" height="16"><path d="M7 10l5 5 5-5" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>`;
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    showMenu(
      { kind: "sort" },
      b,
      [
        ...(words ? [{ label: `${best ? "✓ " : "\u2003"}${BEST}`, run: () => ((bestFirst = true), redrawList()) }] : []),
        ...(Object.keys(SORTS) as (keyof typeof SORTS)[]).map((k) => ({
          label: `${!best && k === settings.sortBy ? "✓ " : "\u2003"}${SORTS[k]}`,
          run: async () => {
            if (words) bestFirst = false;
            await setSortBy(k);
            redrawList();
            void nav.home();
          },
        })),
      ],
    );
  });
  return b;
}

/** Resting the pointer on a card makes its document's screen ahead, and
 *  starts reading its text (ahead.ts): by the press both are on their way.
 *  The text is forgotten when the pointer leaves without pressing. */
function readyOnHover(card: HTMLElement, id: string, title: string, builtIn = false) {
  whenPointerRests(card, () => {
    nav.prepare?.(id, title, builtIn);
    if (!builtIn) loadAhead("text", id, () => invoke<string>("read_doc", { id }));
  });
  if (builtIn) return;
  // (A press hides the home page, which the pointer then "leaves": what
  // was read for the press is kept.)
  let pressed = false;
  card.addEventListener("pointerdown", () => (pressed = true));
  card.addEventListener("pointerleave", () => {
    if (!pressed) forgetAhead("text", id);
    pressed = false;
  });
}

function guideCard(): HTMLElement {
  const card = h("article", { class: "doc-card guide-card", tabIndex: 0, title: "Open the Simplesaurus documentation (read only)", role: "button", ariaLabel: "Open the Simplesaurus documentation" });
  card.append(
    thumbnail(guide.slice(0, 1500)),
    h(
      "div",
      { class: "doc-meta" },
      h("div", { class: "doc-title", textContent: "Simplesaurus documentation" }),
      h("div", { class: "doc-sub" }, h("span", { class: "doc-icon", html: ICON.help }), h("span", { textContent: "Documentation · read only" })),
    ),
  );
  card.addEventListener("click", () => void nav.guide());
  card.addEventListener("keydown", (e) => e.key === "Enter" && void nav.guide());
  readyOnHover(card, "", "Simplesaurus documentation", true);
  return card;
}

/** The library's folders, as last listed by the home page. */
let homeFolders: string[] = [];
/** The folders kept on this computer (left out of sync), each ending in "/". */
let keptFolders: string[] = [];
/** Where the library syncs: its own location, and each folder's (sync-locations.ts). */
let places: SyncLocation[] = [];
/** The kept folder a path is in, if any ("Work/" for "Work/2026"). */
const keptIn = (path: string) => keptFolders.find((f) => `${path}/`.startsWith(f) || path.startsWith(f));



async function renameFolder(folder: string, anchor: HTMLElement) {
  const to = await renameInPlace(anchor, folderName(folder));
  if (to) await renameFolderTo(folder, to);
  void nav.home();
}

/** Draw the folder tabs again, from what is known (set by renderHome). */
let redrawTabs = () => {};

/** "Add cloud location": from the tabs, or the library's menu on the desk. */
const cloudMenu = (anchor: HTMLElement) =>
  cloudLocationsMenu(anchor, { pressed: (f, url) => ((places = withChange(places, f, url)), redrawTabs()), settled: () => void nav.home() }, (id) => void nav.open(id), showFolder);

const showFolder = (folder: string) => {
  setCurrentFolder(folder);
  void nav.home();
};
/** A folder on this computer, shown with the library's. */
const localFolder = (): MenuItem => ({ label: "Add local folder…", hint: "Its files stay where they are", run: () => void addLocalFolder((id) => void nav.open(id), showFolder) });

/** The home page as a place menus are opened from (library-menus.ts). */
const menuPlace = (submenu: Menu): MenuPlace => ({
  library: () => ({ folders: homeFolders, kept: keptFolders, places }),
  submenu,
  changed: () => void nav.home(),
  // A new sync location shows on its tab at the press.
  syncPressed: (folder, url) => ((places = withChange(places, folder, url)), redrawTabs()),
  open: (id) => nav.open(id),
  newDocument: (folder) => void newDocument(null, false, folder),
  newFolder: (parent) => {
    if (onDesk()) return desk?.nameFolder(parent, (label) => renameInPlace(label, "", "New folder name").then((name) => (name ? addFolder(parent, name.replace(/\//g, "-")) : undefined)));
    // The folder's row of tabs, and its + made ready to type in.
    setCurrentFolder(parent);
    void nav.home().then(() => document.querySelector<HTMLElement>(".home:not(.parked) .folder-row:last-child .folder-add")?.dispatchEvent(new Event(NAME_FOLDER)));
  },
});

/** Make a folder, and look at it. */
async function addFolder(parent: string, name: string) {
  const made = await createFolder(parent, name);
  if (made) setCurrentFolder(made);
  void nav.home();
}

/** Something dropped on a folder ("" for the library itself). */
function dropInto(item: Dragged, to: string) {
  if (item.kind === "folder") return void moveFolder(item.path, to);
  const from = item.id.includes("/") ? item.id.slice(0, item.id.lastIndexOf("/")) : "";
  if (from !== to) void moveTo(item.id, to);
}

/** A folder into another ("" for the library itself), with everything in it. */
async function moveFolder(folder: string, into: string) {
  await moveFolderNow(folder, into);
  void nav.home();
}

async function deleteFolder(folder: string, count: number) {
  if (await deleteFolderNow(folder, count)) void nav.home();
}

/** Move a document to another folder, then show the list again. */
async function moveTo(id: string, folder: string) {
  const title = homeDocs.find((d) => d.id === id)?.title ?? "this document";
  if (await moveDocument(id, folder, title)) toast(folder ? `Moved to ${folder}` : "Moved out of its folder");
  void nav.home();
}

/** A library document's menu. `label` is where its name is shown: Rename
 *  edits it there. */
const docMenu = (d: DocSummary, at: HTMLElement | { x: number; y: number }, label: () => HTMLElement | null) =>
  showMenu(
    { kind: "documentCard", doc: docId(d.id) },
    at,
    documentMenu(d, at, menuPlace({ kind: "moveTo", doc: docId(d.id) }), {
      rename: () => {
        const title = label();
        if (title) void renameInPlace(title, d.title, "Document name").then(async (to) => (to && (await renameDocument(d.id, to)), nav.home()));
      },
      trash: () => trash(d.id, "Document"),
    }),
  );

function docCard(d: DocSummary, viewing = ""): HTMLElement {
  // The whole card opens the document, and says so wherever the pointer rests on it (its picture too).
  const card = h("article", { class: "doc-card", tabIndex: 0, title: `Open “${d.title}”`, role: "button", ariaLabel: `Open ${d.title}` });
  // Drag a card onto a folder tab to move it there.
  if (!isLinked(d.id)) makeDraggable(card, { kind: "doc", id: d.id }, () => document.querySelector<HTMLElement>(".home:not(.parked) .home-scroll"));
  const here = d.id.includes("/") ? d.id.slice(0, d.id.lastIndexOf("/")) : "";
  // The card's menu: from its ⋮ button, or a right-click on the card.
  const menu = (at: HTMLElement | { x: number; y: number }) => docMenu(d, at, () => card.querySelector<HTMLElement>(".doc-title"));
  const more = iconButton(ICON.more, "More actions", (e) => {
    e.stopPropagation();
    menu(more);
  });
  more.classList.add("small");
  card.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    menu({ x: e.clientX, y: e.clientY });
  });
  card.append(
    // Kept on this computer: said in the corner of its page.
    ...(d.kept ? [h("span", { class: "doc-kept", textContent: "Not synced", title: "Cloud sync is disabled: it stays on this computer" })] : []),
    thumbnail(d.head),
    h(
      "div",
      { class: "doc-meta" },
      h("div", { class: "doc-title", textContent: d.title }),
      h(
        "div",
        { class: "doc-sub" },
        h("span", { class: "doc-icon", html: ICON.doc }),
        // Which folder it is in, when that isn't the one being looked at.
        here && here !== viewing ? folderLabel(d, trail(here).slice(viewing && viewing !== NEW ? trail(viewing).length + 3 : 0), here) : null,
        h("span", { textContent: cardDate(d) }),
        more,
      ),
    ),
  );
  const open = () => (searcher.used(), nav.open(d.id));
  card.addEventListener("click", open);
  readyOnHover(card, d.id, d.title);
  card.addEventListener("keydown", (e) => e.key === "Enter" && e.target === card && open());
  return card;
}

/** The folder a file outside the library is in. */
const dirOf = (d: DocSummary) => d.id.slice(0, Math.max(d.id.lastIndexOf("/"), d.id.lastIndexOf("\\")));

/** The menu of a file outside the library. */
const otherMenu = (d: DocSummary, at: HTMLElement | { x: number; y: number }) =>
  showMenu({ kind: "documentCard", doc: docId(d.id) }, at, [
    { label: "Open", run: () => nav.open(d.id) },
    { label: "Show in folder", run: () => void revealItemInDir(d.id).catch((e) => toast(String(e))) },
    "sep",
    { label: "Remove from Other files", run: async () => {
      await invoke("forget_other_doc", { id: d.id }).catch((e) => toast(String(e)));
      toast("Removed from Other files. The file itself is unchanged.");
      void nav.home();
    } },
  ]);

/** The folder on a document's card. With the desk it is a button: the
 *  columns open there, with the document chosen. */
function folderLabel(d: DocSummary, text: string, path: string): HTMLElement {
  if (!onDesk()) return h("span", { class: "doc-folder", textContent: text, title: path });
  // (The folder's own name: with the path before it, a card has no room for it.)
  const b = h("button", { class: "doc-folder", type: "button", textContent: folderName(path), title: `Show in ${trail(path)}` });
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    // (From a search: its words go, or its results would stay in the way.)
    if (isSearching(searcher.now())) searcher.set(emptySearch());
    desk?.showIn(d);
  });
  return b;
}

/** A file outside the library on the Other files tab: opened where it is.
 *  Its menu takes it off the list or shows it in its folder; it can't be
 *  moved into a folder or trashed from here (it isn't the library's). */
function otherCard(d: DocSummary): HTMLElement {
  const dir = dirOf(d);
  const card = h("article", { class: "doc-card", tabIndex: 0, title: `Open “${d.title}” (${d.id})`, role: "button", ariaLabel: `Open ${d.title}` });
  const menu = (at: HTMLElement | { x: number; y: number }) => otherMenu(d, at);
  const more = iconButton(ICON.more, "More actions", (e) => {
    e.stopPropagation();
    menu(more);
  });
  more.classList.add("small");
  card.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    menu({ x: e.clientX, y: e.clientY });
  });
  card.append(
    thumbnail(d.head),
    h(
      "div",
      { class: "doc-meta" },
      h("div", { class: "doc-title", textContent: d.title }),
      h(
        "div",
        { class: "doc-sub" },
        h("span", { class: "doc-icon", html: ICON.doc }),
        h("span", { class: "doc-folder", textContent: homeDir ? dir.replace(homeDir, "~") : dir, title: dir }),
        h("span", { textContent: cardDate(d) }),
        more,
      ),
    ),
  );
  card.addEventListener("click", () => nav.open(d.id));
  card.addEventListener("keydown", (e) => e.key === "Enter" && e.target === card && nav.open(d.id));
  return card;
}

/** The home folder, shown as ~ in other files' folders. */
let homeDir = "";
void import("@tauri-apps/api/path").then((p) => p.homeDir()).then((d) => (homeDir = d.replace(/[\\/]$/, "")), () => {});

/** The documents the home page last listed (for their titles). */
let homeDocs: DocSummary[] = [];

/** Draw the home page: new documents, templates, folders, documents.
 *  `listed` is told once the backend has answered with what's in the
 *  library (the launch log's mark between the backend's work and the
 *  window's). */
export async function renderHome(app: HTMLElement, listed?: () => void) {
  // All asked for at once, as the home page's content (content-driver.ts):
  // a few are under way at a time, the documents first, and none of it
  // arrives if the home page has been left meanwhile.
  const [gotDocs, gotTemplates, gotFolders, gotTrash, gotKept, gotOthers, gotSynced] = await Promise.all([
    loadFor({ kind: "documentList" }, () => invoke<DocSummary[]>("list_docs", { templates: false })),
    loadFor({ kind: "templateList" }, () => invoke<DocSummary[]>("list_docs", { templates: true })),
    loadFor({ kind: "folderList" }, () => invoke<string[]>("list_folders")),
    loadFor({ kind: "trashList" }, () => commands.listTrash()),
    loadFor({ kind: "keptFolders" }, () => invoke<string[]>("kept_folders")),
    // Files outside the library opened with Simplesaurus (outside.rs).
    loadFor({ kind: "otherFiles" }, () => invoke<DocSummary[]>("list_other_docs")),
    loadFor({ kind: "syncLocations" }, syncLocations),
  ]);
  // The documents and templates are the page: without them there is
  // nothing to draw, and why is said by whoever asked for the page.
  if (gotDocs.is === "failed") throw gotDocs.error;
  if (gotTemplates.is === "failed") throw gotTemplates.error;
  const [libraryFolders, trash, kept, allOthers, synced] = [orElse(gotFolders, []), orElse(gotTrash, []), orElse(gotKept, []), orElse(gotOthers, []), orElse(gotSynced, [])];
  // Left before it arrived (or the trash is showing in its place): the
  // home page stays as it was drawn.
  if (gotDocs.is === "dropped" || gotTemplates.is === "dropped" || !libraryFolders || !trash || !kept || !allOthers || !synced) return;
  // The linked folders with the library's, as last read; read again behind
  // the page, which is drawn afresh if they changed (app.ts `onLinked`).
  const more = linked();
  void readLinked();
  const [docs, templates] = [[...gotDocs.value, ...more.docs], gotTemplates.value];
  const folders = [...libraryFolders, ...more.roots, ...more.folders];
  // (One opened before its folder was linked is on that list too.)
  const others = allOthers.filter((d) => !isLinked(d.id));
  keptFolders = kept ?? [];
  places = synced;
  listed?.();
  homeDocs = docs;
  // Each launch begins at the desk, whatever folder was open last.
  if (!started && onDesk()) setCurrentFolder("");
  started = true;
  const inTrash = trash.length;
  // The chosen folder, unless it has gone (renamed or removed outside).
  // (A linked folder may only not be read yet; one whose drive has gone has
  // no folder above it to show.)
  for (let f = currentFolder(); f && f !== NEW && f !== OTHER && !folders.includes(f); f = currentFolder()) {
    if (isWhole(f) && !linkedRead()) break;
    if (isWhole(f) && !isLinked(f)) setCurrentFolder("");
    else send({ kind: "folderGone", path: folderPath(f) });
  }
  if (currentFolder() === OTHER && !others.length) send({ kind: "otherFilesEmptied" });
  homeFolders = folders;
  searcher.folders(folders);
  keepCards(docs);
  // Nothing changed since it was drawn, and it's what's on screen: kept as it is.
  const shown = JSON.stringify([docs, others, templates, folders, linked().missing, inTrash, currentFolder(), settings.homePage, settings.sortBy, settings.sortBy === "opened" || onDesk() ? settings.opened : 0, onNow()]);
  if (shown === lastShown && lastHome?.parentElement === app && !lastHome.inert && app.children.length === 1) return;
  lastShown = shown;

  const home = h("div", { class: "home" });
  const grid = h("div", { class: "doc-grid" });
  /** How much of which list is drawn: the same list drawn again (a document
   *  changed) keeps its length, so the page doesn't move under the reader. */
  let drawnOf = "";
  let drawnCount = 0;
  /** The documents that answer the search; null when nothing is searched for. */
  let found: DocSummary[] | null = null;
  const renderGrid = () => {
    const folder = currentFolder();
    const s = folder === OTHER ? outsideLibrary(searcher.now()) : searcher.now();
    const words = s.words.trim();
    const searching = isSearching(s);
    if (!words) bestFirst = true;
    // The desk and its columns, but for search results and the trash.
    const columns = onDesk() && !searching && !showingTrash();
    const back = columns && !!desk?.el.hidden;
    if (desk) desk.el.hidden = !columns;
    scroller.hidden = columns;
    if (columns) {
      home.classList.remove("searching");
      drawnOf = "";
      grid.replaceChildren();
      desk?.update({ docs, others, folders: [...folders, ...linked().missing], current: currentFolder(), opened: settings.opened });
      if (back) desk?.restore();
      return;
    }
    const score = (d: DocSummary) => (words && bestFirst ? (answer?.found.get(d.id)?.score ?? 0) : 0);
    found = searching ? matching(folder === OTHER ? others : docs, s, answer, settings.opened) : null;
    const shown = (found ?? (folder === OTHER ? others : docs))
      .filter((d) => inFolder(d.id, folder))
      .sort((a, b) => score(b) - score(a) || sortedBy(b) - sortedBy(a) || b.modified - a.modified);
    // The built-in documentation, always last (it isn't a file in the folder).
    const guideShown = !folder && (!searching || (!!words && !isFiltered(s) && !s.onlyIn.length && s.how !== "pattern" && s.place !== "title" && guide.toLowerCase().includes(words.toLowerCase())));
    const of = JSON.stringify([folder, s, settings.sortBy]);
    const start = of === drawnOf ? drawnCount : PIECE;
    drawnOf = of;
    fillInPieces(grid, guideShown ? [...shown, null] : shown, (d) => (d ? asFound(folder === OTHER ? otherCard(d) : cardFor(d, folder), d) : guideCard()), { start, drawn: (n) => (drawnCount = n) });
    // Results are to be read, so the start of a new document makes way.
    home.classList.toggle("searching", searching);
    const elsewhere = folder && folder !== OTHER ? (found?.length ?? 0) : 0;
    const problem = answer?.problem ?? "";
    if (!shown.length && !(searching && looksInside(s) && !answer)) {
      const empty = problem ? `${problem}.` : searching ? `No documents ${folder ? "here " : ""}match${words ? ` “${words}”` : ""}${words && described(s) ? ", " : " "}${described(s)}`.trimEnd() + "." : folder === OTHER ? "No other files. Markdown files you open with Simplesaurus from outside your library are listed here." : folder === NEW ? "Nothing unsorted: every document is in a folder. New documents start here." : folder ? "No documents in this folder yet. Start one above: it will be made here." : docs.length ? "" : "No documents of your own yet. Start one above.";
      if (empty && !guideShown) {
        // A folder just connected: its documents are on their way.
        const coming = !searching && !problem && folder && folder !== OTHER && folder !== NEW ? bringingNote(folder, empty) : null;
        const box = coming ?? h("div", { class: "empty", textContent: empty });
        if (elsewhere && !problem) {
          const all = h("button", { class: "text-button", type: "button", textContent: `Show ${elsewhere} in all files` });
          all.addEventListener("click", () => (setCurrentFolder(""), renderGrid()));
          box.append(h("div", {}, all));
        }
        grid.append(box);
      }
    }
    heading.textContent = searching ? "Search results" : folder === NEW ? "New" : folder === OTHER ? "Other files" : folder ? trail(folder) : "Documents";
    // What was searched for, and how many have it, said aloud too.
    const count = `${shown.length} document${shown.length === 1 ? "" : "s"}`;
    const about = !searching || problem ? "" : looksInside(s) && !answer ? "Searching…" : [answer?.near && words ? `Nothing is spelled “${words}”: close matches` : "", count, described(s)].filter(Boolean).join(" · ");
    if (note.textContent !== about) note.textContent = about;
    sorter.replaceChildren(sortMenu());
    drawTabs();
  };
  const drawTabs = () => {
    const folder = currentFolder();
    tabsSlot.replaceChildren(
      folderTabs({
        folders,
        current: folder,
        addCloud: cloudMenu,
        add: (anchor, name) => showMenu({ kind: "folder", path: folderPath("") }, anchor, [{ label: "New folder", run: name }, localFolder()]),
        shared: settings.org
          ? {
              folder: settings.org.folder,
              organisation: settings.org.organisation,
              ...(settings.org.org_admin || settings.org.server_admin ? { administer: () => void import("./admin").then((a) => a.openAdmin()) } : {}),
            }
          : undefined,
        kept: (f) => !!keptIn(f),
        place: (f) => ((at) => (at ? placeName(at) || "its own location (no address yet)" : undefined))(locationOf(places, f)),
        // While searching, how many of each folder's match. (Other files are
        // searched on their own tab.)
        counts: (f) => {
          const list = f === OTHER ? (folder === OTHER && found ? found : others) : folder !== OTHER && found ? found : docs;
          return list.filter((d) => inFolder(d.id, f)).length;
        },
        choose: (f) => {
          // The library and the files outside it are searched apart.
          const other = (f === OTHER) !== (currentFolder() === OTHER);
          setCurrentFolder(f);
          if (other && looksInside(searcher.now())) {
            answer = null;
            searchAgain();
          } else renderGrid();
        },
        drop: dropInto,
        peek: (f) => {
          setCurrentFolder(f);
          drawTabs();
        },
        menu: (f, anchor) =>
          showMenu(
            { kind: "folder", path: folderPath(f) },
            anchor,
            folderMenu(f, anchor, menuPlace({ kind: "folder", path: folderPath(f) }), {
              rename: () => void renameFolder(f, anchor),
              remove: () => void deleteFolder(f, docs.filter((d) => inFolder(d.id, f)).length),
            }),
          ),
        create: addFolder,
      }),
    );
  };
  redrawTabs = () => (onDesk() ? renderGrid() : drawTabs());
  const heading = h("h2", { textContent: "Documents" });
  const note = h("span", { class: "search-note", role: "status" });
  const sorter = h("div");
  const recent = h("section", { class: "recent" });
  // The trash: out of the way at the bottom, not one of the folders.
  const bin = h("button", { class: "trash-bin", title: inTrash ? `Trash: ${inTrash} item${inTrash === 1 ? "" : "s"}` : "Trash (empty)", html: `${BIN_ICON}<span>Trash</span>${inTrash ? `<span class="trash-count">${inTrash}</span>` : ""}` });
  // The trash in place of the documents, while the layout says so.
  const drawTrash = () => {
    bin.hidden = true;
    if (desk) desk.el.hidden = true;
    scroller.hidden = false;
    // (What is drawn is no longer the list: the next visit draws it again.)
    lastShown = "";
    return showTrash(recent, () => {
      send({ kind: "showDocuments" });
      void nav.home();
    });
  };
  bin.addEventListener("click", () => {
    send({ kind: "showTrash" });
    if (showingTrash()) void drawTrash().then(() => recent.scrollIntoView({ behavior: scrolling(), block: "start" }));
  });
  const tabsSlot = h("div", { class: "folder-tabs-slot" });
  redrawList = renderGrid;
  // Everything below the bar scrolls; the bar and the trash stay put
  // because they're outside it (sticky or fixed over a scrolling area
  // flickered in WebKitGTK while scrolling).
  const scroller = h("div", { class: "home-scroll", role: "main" });
  desk = onDesk() ? (desk ?? makeDesk()) : null;
  renderGrid();
  recent.append(h("div", { class: "recent-head" }, h("div", { class: "recent-title" }, heading, note), sorter), tabsSlot, grid);
  // The documents may have changed: look in them again.
  if (looksInside(searcher.now())) searchAgain();

  const happening = onNow();
  const quickNote = happening ? [quickNoteCard(happening)] : [];
  const newTemplate = h("button", { class: "text-button", textContent: "New template" });
  newTemplate.addEventListener("click", () => newDocument(null, true));
  // Import: Markdown, text and Word files, or a folder of them (import.ts).
  const importBtn = h("button", { class: "text-button", textContent: "Import…", title: "Bring in Markdown, text and Word files (and more kinds with Pandoc: Settings → Import & export), or a folder of them" });
  importBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    showMenu({ kind: "import" }, importBtn, [
      { label: "Files…", run: () => void pickForImport(false).then(bringIn) },
      { label: "A folder…", run: () => void pickForImport(true).then(bringIn) },
    ]);
  });

  lastHome = home;
  scroller.append(
    ...(desk
      ? []
      : [
          h(
            "section",
            { class: "start-band" },
            h(
              "div",
              { class: "band-inner" },
              h("div", { class: "band-head" }, h("h2", { textContent: "Start a new document" }), h("div", { class: "band-actions" }, importBtn, newTemplate)),
              h("div", { class: "template-strip" }, ...quickNote, templateCard(null), ...stripTemplates(templates, quickNote.length ? 3 : 4).map(templateCard), galleryCard(templates)),
            ),
          ),
        ]),
    recent,
  );
  const fill = () =>
    home.append(
      h(
        "header",
        { class: "app-bar", dataset: { tauriDragRegion: "" } },
        h("div", { class: "brand", html: `${ICON.logo}<span>Simplesaurus</span>`, dataset: { tauriDragRegion: "" } }),
        searcher.bar,
        h("div", { class: "app-bar-end", dataset: { tauriDragRegion: "" } }, desk && newButton(templates), guideButton(), settingsButton(), windowControls()),
      ),
      // The search's settings take the place of the desk's folders.
      h("div", { class: "home-body" }, searcher.panel, desk && desk.el, scroller),
      bin,
    );
  // Files dropped on the home page from outside the app are imported.
  const outside = (e: DragEvent) => !!e.dataTransfer?.types.includes("Files");
  home.addEventListener("dragover", (e) => {
    if (!outside(e)) return;
    e.preventDefault();
    home.classList.add("import-drop");
  });
  home.addEventListener("dragleave", (e) => {
    if (e.target === home || !home.contains(e.relatedTarget as Node | null)) home.classList.remove("import-drop");
  });
  home.addEventListener("drop", (e) => {
    if (!outside(e)) return;
    e.preventDefault();
    home.classList.remove("import-drop");
    void droppedForImport(e.dataTransfer!.files).then((files) => (files.length ? bringIn(files) : toast(cantImport())));
  });
  searcher.keepFocus(() => {
    fill();
    app.replaceChildren(home);
    desk?.restore();
  });
}

// ------------------------------------------------------ the desk (home-desk.ts)

const onDesk = () => settings.homePage === "desk";
let desk: Desk | null = null;
let started = false;

const makeDesk = (): Desk =>
  deskHome({
    open: (id) => void nav.open(id),
    card: (d) => (inFolder(d.id, OTHER) ? otherCard(d) : cardFor(d, "", "desk")),
    documentMenu: (d, at, label) => (inFolder(d.id, OTHER) ? otherMenu(d, at) : docMenu(d, at, label)),
    folderMenu: (f, at, label) => {
      const org = settings.org;
      const extra: MenuItem[] = [
        ...(org && f === org.folder && (org.org_admin || org.server_admin) ? [{ label: `Administer ${org.organisation}…`, run: () => void import("./admin").then((a) => a.openAdmin()) }] : []),
        ...(f ? [] : [localFolder(), { label: "Add cloud location…", run: () => cloudMenu(at instanceof HTMLElement ? at : (label() ?? document.body)) }]),
        ...sortItems(),
      ];
      showMenu(
        { kind: "folder", path: folderPath(f) },
        at,
        folderMenu(f, at, menuPlace({ kind: "folder", path: folderPath(f) }), {
          extra,
          rename: () => {
            const on = label();
            if (on) void renameFolder(f, on);
          },
          remove: () => void deleteFolder(f, homeDocs.filter((d) => inFolder(d.id, f)).length),
        }),
      );
    },
    ready: (on, d) => readyOnHover(on, d.id, d.title),
    choose: (f) => (setCurrentFolder(f), redrawList()),
    drop: dropInto,
    when: sortedBy,
    date: (d) => (sortedBy(d) ? edited(sortedBy(d)) : "Not yet"),
    lastSeen: (d) => edited(settings.opened[d.id] || d.modified),
    sorter: sortMenu,
    small: () => settings.deskSmall,
    setSmall: (keys) => void setDeskSmall(keys),
    shared: (f) => f === settings.org?.folder,
    kept: (f) => !!keptIn(f),
    now: () => {
      const event = onNow();
      if (!event) return null;
      const b = h("button", { class: "secondary", type: "button", textContent: `Notes for “${event.summary}”` });
      b.addEventListener("click", () => void newQuickNote(event));
      return b;
    },
  });

/** The desk's "New", in place of the band of templates. */
function newButton(templates: DocSummary[]): HTMLElement {
  const b = h("button", { class: "primary desk-new", type: "button", ariaLabel: "New" }, "+", h("span", { textContent: " New" }));
  b.setAttribute("aria-haspopup", "menu");
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    const f = currentFolder();
    const into = f && f !== NEW && f !== OTHER ? f : "";
    showMenu({ kind: "new" }, b, [
      { label: "Blank document", ...(into ? { hint: `In ${folderName(into)}` } : {}), run: () => void newDocument(null) },
      ...stripTemplates(templates, 4).map((t): MenuItem => ({ label: templateInfo(t).name, run: () => void newDocument(t.id) })),
      { label: `All templates (${templates.length})…`, run: () => openTemplateGallery(templates, (id) => void newDocument(id), (id) => void nav.open(id)) },
      "sep",
      { label: "New folder", run: () => menuPlace({ kind: "new" }).newFolder(into) },
      localFolder(),
      { label: "New template", run: () => void newDocument(null, true) },
      "sep",
      { label: "Import files…", run: () => void pickForImport(false).then(bringIn) },
      { label: "Import a folder…", run: () => void pickForImport(true).then(bringIn) },
    ]);
  });
  return b;
}

// Settings → General → Home page: drawn the other way at once, behind the
// Settings window. Behind a document, the page kept for coming back to is
// the old one: it is let go, and made when the document is left.
window.addEventListener("simplesaurus:home-page", () => {
  const app = lastHome?.parentElement;
  if (!app || !lastHome) return;
  if (!lastHome.inert) return void renderHome(app);
  lastHome.remove();
  lastHome = null;
});

/** Is the home page showing the trash in place of the documents? */
const showingTrash = () => ((s) => s.kind === "home" && s.showing === "trash")(layoutNow().screen);

/** Every template, to start a document from one (the welcome's "A template"). */
export async function openAllTemplates() {
  const templates = await invoke<DocSummary[]>("list_docs", { templates: true });
  openTemplateGallery(templates, (id) => void newDocument(id), (id) => void nav.open(id));
}

/** Import `files` into the folder being looked at; open the document when
 *  it was one, else show them in the list. */
export async function bringIn(files: Picked[]) {
  if (!files.length) return;
  const folder = currentFolder();
  toast(files.length === 1 ? `Importing ${files[0].name}…` : `Importing ${files.length} files…`);
  // (Into the library, not a linked folder: the pictures and history of
  // what is brought in are kept there.)
  const away = isLinked(folder);
  const r = await importFiles(files, folder === NEW || away ? "" : folder || "");
  toast(importSummary(r));
  if (r.ids.length === 1 && files.length === 1) return void nav.open(r.ids[0]);
  // The desk doesn't list them: where they went does.
  if (away || (onDesk() && !folder)) setCurrentFolder(NEW);
  nav.home();
}

