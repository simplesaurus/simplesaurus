// The home page: start a document (blank or from a template), folders, and
// every document, with search and the trash.

import { syncLocations, locationOf, shortAddress, openLocationDialog, withChange, type SyncLocation } from "./sync-locations";
import { invoke } from "@tauri-apps/api/core";
import { commands } from "./bindings";
import { h, iconButton, toast, showMenu, confirm, whenPointerRests, scrolling } from "./ui";
import { ICON } from "./icons";
import { docMoved, openSettings, prepareSettings, setSortBy, settings } from "./settings";
import { forgetAhead, loadAhead } from "./ahead";
import guide from "./docs/guide.md?raw";
import { thumbnail } from "./thumb";
import { makeDraggable } from "./card-drag";
import { showTrash, BIN_ICON } from "./trash-view";
import { folderTabs, currentFolder, setCurrentFolder, homeTab, inFolder, NEW, OTHER, renameInPlace, name as folderName } from "./folder-tabs";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { makeQuickNote, onNow, quickNoteText } from "./calendar";
import type { Happening } from "./ics";
import { openTemplateGallery, stripTemplates, templateInfo, noteTemplateUse } from "./template-gallery";
import { windowControls } from "./window";
import { importFiles, importSummary, pickForImport, droppedForImport, type Picked } from "./import";
import { layoutNow, send } from "./layout-driver";
import { loadFor, orElse } from "./content-driver";
import { docId, folderPath } from "./layout/kinds";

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
  opening?: (title: string, template?: boolean) => void;
}
let nav: Nav;
export const setNav = (n: Nav) => void (nav = n);

/** Today as YYYY-MM-DD in the local time zone (not UTC). */
export function localDate(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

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
function cardFor(d: DocSummary, folder: string): HTMLElement {
  // (Whether it syncs is part of what a card shows, its "Not synced" and
  // its menu, and comes from its folder as much as from the document:
  // cloud sync turned on or off for a folder changes no document's file.)
  const key = [d.id, d.modified, d.title, d.head.length, folder, cardDate(d), d.kept, keptIn(d.id) ?? ""].join("\0");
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
  if (lastHome.parentElement !== app) app.append(lastHome);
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

let search = "";

/** Documents made here and not opened yet (`newDocument`): one left
 *  without ever being changed is removed (app.ts `closeEditor`). Taken out
 *  as each is opened, so an id is never thought new a second time. */
export const newlyMade = new Set<string>();

export async function newDocument(template: string | null, asTemplate = false) {
  if (template && !asTemplate) noteTemplateUse(template);
  // Its screen at once; the document once its file is made.
  send({ kind: "newDocument", template: asTemplate });
  nav.opening?.(asTemplate ? "New template" : "Untitled document", asTemplate);
  // A new document goes in the folder chosen on the home page.
  let id: string;
  try {
    id = await invoke<string>("create_doc", { template, asTemplate, today: localDate(), folder: asTemplate || currentFolder() === NEW ? null : currentFolder() || null });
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
  if (inShared(id) && !(await everyoneAgrees("trash", homeDocs.find((d) => d.id === id)?.title ?? "this document"))) return;
  await invoke("delete_doc", { id });
  void docMoved(id, null);
  toast(`${what} moved to the trash`);
  void nav.home();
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

const SORTS = { edited: "Last edited", opened: "Last opened", created: "Created" } as const;

/** "Last edited ▾": how the documents are ordered. */
function sortMenu(): HTMLElement {
  const b = h("button", { class: "sort-button", title: "Order documents by" });
  b.innerHTML = `${SORTS[settings.sortBy]} <svg viewBox="0 0 24 24" width="16" height="16"><path d="M7 10l5 5 5-5" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>`;
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    showMenu(
      { kind: "sort" },
      b,
      (Object.keys(SORTS) as (keyof typeof SORTS)[]).map((k) => ({
        label: `${k === settings.sortBy ? "✓ " : "\u2003"}${SORTS[k]}`,
        run: async () => {
          await setSortBy(k);
          void nav.home();
        },
      })),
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

/** Keep a document or folder on this computer, or sync it again. */
async function keepHere(path: string, folder: boolean, on: boolean) {
  try {
    await invoke("keep_here", { path, folder, on });
    const what = folder ? "Folder" : "Document";
    toast(on ? `Cloud sync disabled for this ${what.toLowerCase()}: it stays on this computer` : `Cloud sync enabled for this ${what.toLowerCase()}`);
  } catch (e) {
    toast(String(e));
  }
  void nav.home();
}
const KEEP = "Disable Cloud Sync";
const UNKEEP = "Enable Cloud Sync";
const KEEP_HINT = "Stays on this computer";


async function renameFolder(folder: string, anchor: HTMLElement) {
  const to = await renameInPlace(anchor, folderName(folder));
  if (!to) return;
  try {
    const path = await invoke<string>("rename_folder", { path: folder, name: to });
    void docMoved(folder, path);
    // The chosen folder (or one inside it) follows the rename.
    send({ kind: "folderRenamed", from: folderPath(folder), to: folderPath(path) });
  } catch (e) {
    toast(String(e));
  }
  void nav.home();
}

/** A folder into another ("" for the library itself), with everything in it. */
async function moveFolder(folder: string, into: string) {
  // Into or out of the organisation's folder changes who has everything
  // in it: asked first, as for a document.
  if (inShared(folder) !== inShared(into) && !(await everyoneAgrees(inShared(into) ? "into" : "out", `${folderName(folder)} and everything in it`))) return;
  try {
    const path = await invoke<string>("move_folder", { path: folder, into });
    void docMoved(folder, path);
    // The chosen folder (or one inside it) follows the move, as a rename.
    send({ kind: "folderRenamed", from: folderPath(folder), to: folderPath(path) });
    toast(into ? `Moved ${folderName(folder)} into ${folderName(into)}` : `Moved ${folderName(folder)} out of its folder`);
  } catch (e) {
    toast(String(e));
  }
  void nav.home();
}

async function deleteFolder(folder: string, count: number) {
  const what = count ? `${folderName(folder)} and the ${count === 1 ? "document" : `${count} documents`} in it` : folderName(folder);
  // In the organisation's folder it leaves everyone's: asked as such.
  const ok = inShared(folder)
    ? await everyoneAgrees("trash", folderName(folder))
    : await confirm({ title: `Delete ${folderName(folder)}?`, body: [`${what[0].toUpperCase()}${what.slice(1)} will move to the trash, where you can restore ${count ? "them" : "it"}.`], ok: "Delete folder", about: "deleteFolder" });
  if (!ok) return;
  try {
    await invoke("delete_folder", { path: folder });
    void docMoved(folder, null);
    // The chosen folder went with it: the folder it was in shows.
    send({ kind: "folderGone", path: folderPath(folder) });
    toast(`${folderName(folder)} moved to the trash`);
  } catch (e) {
    toast(String(e));
  }
  void nav.home();
}

/** Move a document to another folder, then show the list again. */
/** Moving a document into or out of the organisation's shared folder, or
 *  trashing one in it, changes it for everyone there: asked first. */
async function everyoneAgrees(action: "into" | "out" | "trash", title: string): Promise<boolean> {
  const org = settings.org;
  if (!org) return true;
  const say = {
    into: { title: `Share “${title}” with ${org.organisation}?`, body: `Everyone in ${org.organisation} will have it in their “${org.folder}” folder, and can work on it.`, ok: "Share it" },
    out: { title: `Take “${title}” out of ${org.organisation}'s folder?`, body: `It stays with you, but leaves everyone else's “${org.folder}” folder.`, ok: "Take it out" },
    trash: { title: `Move “${title}” to the trash for everyone?`, body: `It leaves everyone's “${org.folder}” folder. It stays in the folder's history.`, ok: "Move to trash" },
  }[action];
  return confirm({ title: say.title, body: [say.body], ok: say.ok, about: "changeForEveryone" });
}

const inShared = (path: string) => !!settings.org && (path === settings.org.folder || path.startsWith(`${settings.org.folder}/`));

async function moveTo(id: string, folder: string) {
  const title = homeDocs.find((d) => d.id === id)?.title ?? "this document";
  if (inShared(id) !== inShared(folder) && !(await everyoneAgrees(inShared(folder) ? "into" : "out", title))) return;
  try {
    void docMoved(id, await invoke<string>("move_doc", { id, folder }));
    toast(folder ? `Moved to ${folder}` : "Moved out of its folder");
  } catch (e) {
    toast(String(e));
  }
  void nav.home();
}

function docCard(d: DocSummary, viewing = ""): HTMLElement {
  // The whole card opens the document, and says so wherever the pointer rests on it (its picture too).
  const card = h("article", { class: "doc-card", tabIndex: 0, title: `Open “${d.title}”`, role: "button", ariaLabel: `Open ${d.title}` });
  // Drag a card onto a folder tab to move it there.
  makeDraggable(card, { kind: "doc", id: d.id }, () => document.querySelector<HTMLElement>(".home:not(.parked) .home-scroll"));
  const here = d.id.includes("/") ? d.id.slice(0, d.id.lastIndexOf("/")) : "";
  // The card's menu: from its ⋮ button, or a right-click on the card.
  const menu = (at: HTMLElement | { x: number; y: number }) =>
    showMenu({ kind: "documentCard", doc: docId(d.id) }, at, [
      { label: "Open", run: () => nav.open(d.id) },
      {
        label: "Move to…",
        // Where it can go: New (no folder), then every folder; not where it is.
        run: () =>
          showMenu({ kind: "moveTo", doc: docId(d.id) }, at, [
            { label: "New (no folder)", disabled: here === "", run: () => void moveTo(d.id, "") },
            ...(homeFolders.length ? (["sep"] as const) : []),
            ...homeFolders.map((f) => ({ label: `${"\u2003".repeat(f.split("/").length - 1)}${f.split("/").pop()}`, disabled: f === here, run: () => void moveTo(d.id, f) })),
          ]),
      },
      // Out of sync, or back in. One kept by its folder is the folder's to change.
      d.kept
        ? { label: UNKEEP, disabled: keptIn(d.id) ? `Cloud sync is disabled for its folder “${keptIn(d.id)!.slice(0, -1)}”` : false, run: () => void keepHere(d.id, false, false) }
        : { label: KEEP, hint: KEEP_HINT, run: () => void keepHere(d.id, false, true) },
      "sep",
      { label: "Save as template", run: async () => {
        await invoke("create_doc", { template: d.id, asTemplate: true, today: localDate() });
        toast("Saved as a template");
        void nav.home();
      } },
      "sep",
      { label: "Move to trash", danger: true, run: () => trash(d.id, "Document") },
    ]);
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
        here && here !== viewing ? h("span", { class: "doc-folder", textContent: (viewing && viewing !== NEW ? here.slice(viewing.length + 1) : here).split("/").join(" › "), title: here }) : null,
        h("span", { textContent: cardDate(d) }),
        more,
      ),
    ),
  );
  card.addEventListener("click", () => nav.open(d.id));
  readyOnHover(card, d.id, d.title);
  card.addEventListener("keydown", (e) => e.key === "Enter" && e.target === card && nav.open(d.id));
  return card;
}

/** A file outside the library on the Other files tab: opened where it is.
 *  Its menu takes it off the list or shows it in its folder; it can't be
 *  moved into a folder or trashed from here (it isn't the library's). */
function otherCard(d: DocSummary): HTMLElement {
  const card = h("article", { class: "doc-card", tabIndex: 0, title: `Open “${d.title}” (${d.id})`, role: "button", ariaLabel: `Open ${d.title}` });
  const dir = d.id.slice(0, Math.max(d.id.lastIndexOf("/"), d.id.lastIndexOf("\\")));
  const menu = (at: HTMLElement | { x: number; y: number }) =>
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
  const [folders, trash, kept, others, synced] = [orElse(gotFolders, []), orElse(gotTrash, []), orElse(gotKept, []), orElse(gotOthers, []), orElse(gotSynced, [])];
  // Left before it arrived (or the trash is showing in its place): the
  // home page stays as it was drawn.
  if (gotDocs.is === "dropped" || gotTemplates.is === "dropped" || !folders || !trash || !kept || !others || !synced) return;
  const [docs, templates] = [gotDocs.value, gotTemplates.value];
  keptFolders = kept ?? [];
  places = synced;
  listed?.();
  homeDocs = docs;
  const inTrash = trash.length;
  // The chosen folder, unless it has gone (renamed or removed outside).
  for (let f = currentFolder(); f && f !== NEW && f !== OTHER && !folders.includes(f); f = currentFolder()) send({ kind: "folderGone", path: folderPath(f) });
  if (currentFolder() === OTHER && !others.length) send({ kind: "otherFilesEmptied" });
  homeFolders = folders;
  keepCards(docs);
  // Nothing changed since it was drawn, and it's what's on screen: kept as it is.
  const shown = JSON.stringify([docs, others, templates, folders, inTrash, currentFolder(), settings.sortBy, settings.sortBy === "opened" ? settings.opened : 0, search, onNow()]);
  if (shown === lastShown && lastHome?.parentElement === app && !lastHome.inert && app.children.length === 1) return;
  lastShown = shown;

  const searchBox = h("input", { type: "search", placeholder: "Search", value: search });
  searchBox.setAttribute("aria-label", "Search documents");
  const searchWrap = h("label", { class: "search", html: ICON.search }, searchBox);

  const grid = h("div", { class: "doc-grid" });
  const renderGrid = () => {
    const q = search.trim().toLowerCase();
    const when = (d: DocSummary) =>
      settings.sortBy === "created" ? d.created : settings.sortBy === "opened" ? (settings.opened[d.id] ?? 0) : d.modified;
    const folder = currentFolder();
    const shown = (folder === OTHER ? others : docs)
      .filter((d) => inFolder(d.id, folder))
      .filter((d) => !q || d.title.toLowerCase().includes(q) || d.preview.toLowerCase().includes(q))
      .sort((a, b) => when(b) - when(a) || b.modified - a.modified);
    // The built-in documentation, always last (it isn't a file in the folder).
    const guideShown = !folder && (!q || guide.toLowerCase().includes(q));
    grid.replaceChildren(...shown.map((d) => (folder === OTHER ? otherCard(d) : cardFor(d, folder))), ...(guideShown ? [guideCard()] : []));
    if (!shown.length) {
      const empty = q ? `No documents match “${search}”.` : folder === OTHER ? "No other files. Markdown files you open with Simplesaurus from outside your library are listed here." : folder === NEW ? "Nothing unsorted: every document is in a folder. New documents start here." : folder ? "No documents in this folder yet. Start one above: it will be made here." : docs.length ? "" : "No documents of your own yet. Start one above.";
      if (empty) grid.append(h("div", { class: "empty", textContent: empty }));
    }
    heading.textContent = search ? "Search results" : folder === NEW ? "New" : folder === OTHER ? "Other files" : folder ? folder.split("/").join(" › ") : "Documents";
    drawTabs();
  };
  const drawTabs = () => {
    const folder = currentFolder();
    tabsSlot.replaceChildren(
      folderTabs({
        folders,
        current: folder,
        shared: settings.org
          ? {
              folder: settings.org.folder,
              organisation: settings.org.organisation,
              ...(settings.org.org_admin || settings.org.server_admin ? { administer: () => void import("./admin").then((a) => a.openAdmin()) } : {}),
            }
          : undefined,
        kept: (f) => !!keptIn(f),
        place: (f) => ((at) => (at ? shortAddress(at.url) || "its own location (no address yet)" : undefined))(locationOf(places, f)),
        counts: (f) => (f === OTHER ? others.length : docs.filter((d) => inFolder(d.id, f)).length),
        choose: (f) => {
          setCurrentFolder(f);
          renderGrid();
        },
        drop: (item, to) => {
          if (item.kind === "folder") return void moveFolder(item.path, to);
          const from = item.id.includes("/") ? item.id.slice(0, item.id.lastIndexOf("/")) : "";
          if (from !== to) void moveTo(item.id, to);
        },
        peek: (f) => {
          setCurrentFolder(f);
          drawTabs();
        },
        menu: (f, anchor) =>
          showMenu({ kind: "folder", path: folderPath(f) }, anchor, [
            { label: "Rename folder", run: () => void renameFolder(f, anchor) },
            keptIn(f)
              ? { label: UNKEEP, disabled: keptIn(f) !== `${f}/` ? `Cloud sync is disabled for the folder “${keptIn(f)!.slice(0, -1)}” it is in` : false, run: () => void keepHere(f, true, false) }
              : { label: KEEP, hint: KEEP_HINT, run: () => void keepHere(f, true, true) },
            // Its own git location, or the library's.
            ((at) => ({
              label: "Sync location…",
              hint: at ? shortAddress(at.url) || "No address yet" : "The library's",
              disabled: at && at.folder !== f ? `It syncs with the location of the folder “${at.folder}” it is in` : false,
              // The tab shows it at the press; the page is drawn again
              // from the backend once that has answered.
              run: () => openLocationDialog(f, at?.url ?? "", { pressed: (folder, url) => ((places = withChange(places, folder, url)), drawTabs()), settled: () => void nav.home() }),
            }))(locationOf(places, f)),
            "sep",
            { label: "Delete folder…", danger: true, run: () => void deleteFolder(f, docs.filter((d) => inFolder(d.id, f)).length) },
          ]),
        create: async (parent, name) => {
          try {
            const made = await invoke<string>("create_folder", { path: parent ? `${parent}/${name}` : name });
            setCurrentFolder(made);
          } catch (e) {
            toast(String(e));
          }
          void nav.home();
        },
      }),
    );
  };
  const heading = h("h2", { textContent: "Documents" });
  const recent = h("section", { class: "recent" });
  // The trash: out of the way at the bottom, not one of the folders.
  const bin = h("button", { class: "trash-bin", title: inTrash ? `Trash: ${inTrash} item${inTrash === 1 ? "" : "s"}` : "Trash (empty)", html: `${BIN_ICON}<span>Trash</span>${inTrash ? `<span class="trash-count">${inTrash}</span>` : ""}` });
  // The trash in place of the documents, while the layout says so.
  const drawTrash = () => {
    bin.hidden = true;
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
  searchBox.addEventListener("input", () => {
    search = searchBox.value;
    renderGrid();
  });
  renderGrid();
  recent.append(h("div", { class: "recent-head" }, heading, sortMenu()), tabsSlot, grid);

  const happening = onNow();
  const quickNote = happening ? [quickNoteCard(happening)] : [];
  const newTemplate = h("button", { class: "text-button", textContent: "New template" });
  newTemplate.addEventListener("click", () => newDocument(null, true));
  // Import: Markdown, text and Word files, or a folder of them (import.ts).
  const importBtn = h("button", { class: "text-button", textContent: "Import…", title: "Bring in Markdown, text and Word files, or a folder of them" });
  importBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    showMenu({ kind: "import" }, importBtn, [
      { label: "Files…", run: () => void pickForImport(false).then(bringIn) },
      { label: "A folder…", run: () => void pickForImport(true).then(bringIn) },
    ]);
  });

  lastHome = h(
      "div",
      { class: "home" },
      h(
        "header",
        { class: "app-bar", dataset: { tauriDragRegion: "" } },
        h("div", { class: "brand", html: `${ICON.logo}<span>Simplesaurus</span>`, dataset: { tauriDragRegion: "" } }),
        searchWrap,
        h("div", { class: "app-bar-end", dataset: { tauriDragRegion: "" } }, guideButton(), settingsButton(), windowControls()),
      ),
      // Everything below the bar scrolls; the bar and the trash stay put
      // because they're outside it (sticky or fixed over a scrolling area
      // flickered in WebKitGTK while scrolling).
      h(
        "div",
        { class: "home-scroll", role: "main" },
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
        recent,
      ),
      bin,
    );
  // Files dropped on the home page from outside the app are imported.
  const home = lastHome;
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
    void droppedForImport(e.dataTransfer!.files).then((files) => (files.length ? bringIn(files) : toast("Only Markdown, text and Word (.docx) files can be imported.")));
  });
  app.replaceChildren(lastHome);
}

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
  const r = await importFiles(files, folder === NEW ? "" : folder || "");
  toast(importSummary(r));
  if (r.ids.length === 1 && files.length === 1) nav.open(r.ids[0]);
  else nav.home();
}

