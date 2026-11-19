// First: in a browser that opened a share link, it stands in for the backend.
import { guestToken } from "./guest-shim";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { listen } from "@tauri-apps/api/event";
import { Crepe } from "@milkdown/crepe";
import { editorViewCtx, remarkStringifyOptionsCtx } from "@milkdown/kit/core";
import type { EditorView } from "@milkdown/kit/prose/view";
import "@milkdown/crepe/theme/common/style.css";
import "@milkdown/crepe/theme/frame.css";
import "./style.css";
import { emoji } from "./emoji";
import { references, citeUrlAtCursor, isUrl, withInTextCitations } from "./references";
import { openCiteDialog } from "./cite-dialog";
import { wordCompletion } from "./word-completion";
import { claimsCheck, isChecking, setChecking } from "./claims-check";
import { findReplace, openFind } from "./find-replace";
import { handCitations } from "./hand-citations";
import { attachmentsMeta, onAttachmentsChange, readAttachments } from "./attachments";
import { closeAttachments, isAttachmentsOpen, openAttachments, wasOpen } from "./attachments-panel";
import { closeCitations, docWatch, isCitationsOpen, onDocChange, openCitations } from "./citations-panel";
import { diagrams, sourcesToEnd, stripSources } from "./diagrams/plugin";
import { openDiagramEditor } from "./diagrams/dialog";
import { KINDS } from "./diagrams/render";
import { syncSummary, addToDictionary, loadSettings, openSettings, recordOpened, setSortBy, settings } from "./settings";
import { grammar } from "./grammar";
import guide from "./docs/guide.md?raw";
import { thumbnail } from "./thumb";
import { reviewSchema, stripReview } from "./review/model";
import { docFromFile, reviewPlugin, fileMarkdown, isSuggesting, setSuggesting, addNote, resolveAll, resolvedDoc } from "./review/plugin";
import { reviewMargin } from "./review/margin";
import { linkPopup } from "./link-popup";
import { bareLinks } from "./bare-links";
import { archivePlugin } from "./archive-store";
import { pageClick } from "./page-click";
import { tableTools } from "./table-tools";
import { contextMenu } from "./context-menu";
import { highlightMark } from "./highlight";
import { selectionInk } from "./selection-ink";
import { figurePlugin } from "./figure-plugin";
import { openFigureDialog } from "./figure-dialog";
import { stripFigures } from "./figures";
import { openExportDialog } from "./export";
import { closeSourcePanel } from "./source-panel";
import { openHistoryPanel, closeHistoryPanel } from "./history-panel";
import { makeDraggable } from "./card-drag";
import { showTrash, BIN_ICON, type TrashItem } from "./trash-view";
import { folderTabs, currentFolder, setCurrentFolder, inFolder, NEW, confirmDialog, renameInPlace, name as folderName } from "./folder-tabs";
import { openTemplateGallery, stripTemplates, templateInfo, noteTemplateUse } from "./template-gallery";

// Every part sets fill="none": the formatting bar fills its icons.
const FIGURE_ICON = `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="4" y="3.5" width="16" height="12" rx="1.5" fill="none"/><path d="M6.5 13l3.5-4 2.5 3 2-2 3 3" fill="none"/><path d="M6 19h12M8 21.5h8" fill="none"/></svg>`;
import { markExit } from "./mark-exit";
import { pagination, pageBreaks, withPageBreaks, isPaged, LAYOUTS, layoutOf, setLayout, onPagesMeasured, type PageBreak } from "./pagination";
import { hash as textHash } from "./diagrams/format";
import { openExternal } from "./cite-preview";
import { windowControls, installWindowFrame } from "./window";
import { collab, collabServiceCtx } from "@milkdown/plugin-collab";
import { $prose } from "@milkdown/kit/utils";
import { Plugin } from "@milkdown/kit/prose/state";
import type { Node as ProseNode } from "@milkdown/kit/prose/model";
import type { Ctx } from "@milkdown/kit/ctx";
import type { ShareConnection } from "./collab";
import { HostShare, avatars, presentPeople, openShareDialog, joinScreen, confirmEndSharing, keptBaseline, setKept, viaServer, type GuestSession } from "./share";

interface DocSummary {
  id: string;
  title: string;
  preview: string;
  head: string;
  modified: number;
  created: number;
}

const app = document.getElementById("app")!;

// -------------------------------------------------------------------- icons

const svg = (d: string, size = 20) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const ICON = {
  citations: svg('<path d="M8 6h12M8 12h12M8 18h12"/><path d="M3.5 6h.01M3.5 12h.01M3.5 18h.01" stroke-width="2.6" stroke-linecap="round"/>'),
  attach: svg('<path d="M20.5 11.5l-8.2 8.2a5.5 5.5 0 0 1-7.8-7.8l8.6-8.6a3.7 3.7 0 0 1 5.2 5.2l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6l7.9-7.9"/>'),
  logo: `<svg viewBox="0 0 24 24" width="26" height="26"><rect x="1.5" y="1.5" width="21" height="21" rx="6" fill="var(--accent)"/><path d="M5.5 7.2c2.3-1 4.4-.9 6.5.6 2.1-1.5 4.2-1.6 6.5-.6v10c-2.3-1-4.4-.9-6.5.6-2.1-1.5-4.2-1.6-6.5-.6z" fill="#fff"/><path d="M12 7.8v10" stroke="var(--accent)" stroke-width="1.3"/></svg>`,
  search: svg('<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>'),
  gear: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
  export: `<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11M7.5 8.5 12 4l4.5 4.5" fill="none"/><path d="M5 14v4.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V14" fill="none"/></svg>`,
  more: `<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><circle cx="12" cy="5.5" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="12" cy="18.5" r="1.6"/></svg>`,
  back: svg('<path d="M15 5l-7 7 7 7"/>'),
  doc: svg('<path d="M7 3.5h7l4 4V20a.5.5 0 0 1-.5.5h-10.5A.5.5 0 0 1 6.5 20V4a.5.5 0 0 1 .5-.5z"/><path d="M13.5 3.5V8h4.5"/>', 16),
  cite: svg('<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>'),
  diagram: svg('<rect x="3" y="3" width="8" height="5" rx="1"/><rect x="13" y="16" width="8" height="5" rx="1"/><path d="M7 8v5h10v3"/>'),
  copy: svg('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>'),
  layout: svg('<rect x="3.5" y="4" width="7.5" height="16" rx="1"/><rect x="13" y="4" width="7.5" height="16" rx="1"/>'),
  help: svg('<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5v.7"/><circle cx="12" cy="17" r=".6" fill="currentColor"/>'),
  grid: svg('<rect x="4" y="4" width="6.5" height="6.5" rx="1"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1"/>', 28),
  comment: svg('<path d="M4.5 5h15v10.5H10l-4.5 4v-4h-1z"/><path d="M12 8v5M9.5 10.5h5"/>'),
  share: svg('<circle cx="9" cy="8.5" r="3"/><path d="M3.5 19c.6-3 2.8-4.8 5.5-4.8s4.9 1.8 5.5 4.8"/><path d="M17.5 8.5v6M14.5 11.5h6"/>'),
  pencil: svg('<path d="M4 20l1-4L16 5l3 3L8 19z"/>', 18),
  suggest: svg('<path d="M4 20l1-4L16 5l3 3L8 19z"/><path d="M14 20h6"/>', 18),
  plus: `<svg viewBox="0 0 48 48" width="56" height="56"><path d="M24 10v28M10 24h28" stroke="var(--accent)" stroke-width="3.5" stroke-linecap="round"/></svg>`,
};

// ------------------------------------------------------------------ helpers

type Props<K extends keyof HTMLElementTagNameMap> = Omit<Partial<HTMLElementTagNameMap[K]>, "dataset"> & {
  class?: string;
  html?: string;
  dataset?: Record<string, string>;
};

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props<K> = {} as Props<K>,
  ...children: (Node | string | null | false)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  const { class: cls, html, dataset, ...rest } = props;
  if (cls) el.className = cls;
  if (html) el.innerHTML = html;
  if (dataset) Object.assign(el.dataset, dataset);
  Object.assign(el, rest);
  for (const c of children) if (c) el.append(c);
  return el;
}

const iconButton = (icon: string, title: string, onClick: (e: MouseEvent) => void) => {
  const b = h("button", { class: "icon-button", title, html: icon });
  b.setAttribute("aria-label", title);
  b.addEventListener("click", onClick);
  return b;
};

const toolButton = (icon: string, label: string, title: string, onClick: () => void) => {
  const b = h("button", { class: "tool-button", title, html: `${icon}<span>${label}</span>` });
  b.addEventListener("click", onClick);
  return b;
};

/** Today as YYYY-MM-DD in the local time zone (not UTC). */
function localDate(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** The date that matches the current ordering. */
function cardDate(d: DocSummary): string {
  if (settings.sortBy === "created") return `Created ${edited(d.created)}`;
  if (settings.sortBy === "opened") return settings.opened[d.id] ? `Opened ${edited(settings.opened[d.id])}` : "Not opened yet";
  return `Edited ${edited(d.modified)}`;
}

function edited(ms: number): string {
  const d = new Date(ms);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleDateString(undefined, { day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }) });
}

function toast(text: string) {
  document.querySelector(".toast")?.remove();
  const t = h("div", { class: "toast", textContent: text });
  t.setAttribute("role", "status");
  document.body.append(t);
  setTimeout(() => t.remove(), 2600);
}

let openMenu: HTMLElement | null = null;
function closeMenu() {
  openMenu?.remove();
  openMenu = null;
}
document.addEventListener("click", closeMenu);
document.addEventListener("keydown", (e) => e.key === "Escape" && closeMenu());

type MenuItem = { label: string; danger?: boolean; disabled?: boolean; run: () => void } | "sep";

/** A menu under `anchor`, or at a point (where the mouse was right-clicked). */
function showMenu(anchor: HTMLElement | { x: number; y: number }, items: MenuItem[]) {
  closeMenu();
  const menu = h("div", { class: "menu" });
  menu.setAttribute("role", "menu");
  for (const it of items) {
    if (it === "sep") {
      menu.append(h("div", { class: "menu-sep" }));
      continue;
    }
    const row = h("button", { class: `menu-item${it.danger ? " danger" : ""}`, textContent: it.label, disabled: !!it.disabled });
    row.setAttribute("role", "menuitem");
    row.addEventListener("click", (e) => {
      e.stopPropagation();
      closeMenu();
      it.run();
    });
    menu.append(row);
  }
  document.body.append(menu);
  const r = anchor instanceof HTMLElement ? anchor.getBoundingClientRect() : { top: anchor.y, bottom: anchor.y, left: anchor.x };
  const top = r.bottom + 4 + menu.offsetHeight > window.innerHeight ? r.top - menu.offsetHeight - 4 : r.bottom + 4;
  menu.style.top = `${Math.max(8, top)}px`;
  menu.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - menu.offsetWidth - 8))}px`;
  openMenu = menu;
  menu.querySelector<HTMLButtonElement>("button")?.focus();
}

const guideButton = () => {
  const b = h("button", { class: "tool-button", title: "Simplesaurus documentation (F1)", html: `${ICON.help}<span>Docs</span>` });
  b.addEventListener("click", () => void openGuide());
  return b;
};

const settingsButton = () => iconButton(ICON.gear, "Settings", () => openSettings(() => void showHome()));

// --------------------------------------------------------------------- home

let search = "";

async function newDocument(template: string | null, asTemplate = false) {
  if (template && !asTemplate) noteTemplateUse(template);
  // A new document goes in the folder chosen on the home page.
  const id = await invoke<string>("create_doc", { template, asTemplate, today: localDate(), folder: asTemplate || currentFolder() === NEW ? null : currentFolder() || null });
  await openEditor(id);
}

async function trash(id: string, what: string) {
  await invoke("delete_doc", { id });
  toast(`${what} moved to the trash`);
  void showHome();
}

/** The last card in the strip: every template, grouped. */
function galleryCard(templates: DocSummary[]): HTMLElement {
  const card = h("div", { class: "template-card" });
  const open = h("button", { class: "template-open", title: "Every template, by kind: study, work, engineering and your own" }, h("div", { class: "thumb thumb-blank thumb-gallery", html: ICON.grid }));
  open.addEventListener("click", () => openTemplateGallery(templates, (id) => void newDocument(id), (id) => void openEditor(id)));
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
      showMenu(more, [
        { label: "Use template", run: () => newDocument(t.id) },
        { label: "Edit template", run: () => openEditor(t.id) },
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
      b,
      (Object.keys(SORTS) as (keyof typeof SORTS)[]).map((k) => ({
        label: `${k === settings.sortBy ? "✓ " : "\u2003"}${SORTS[k]}`,
        run: async () => {
          await setSortBy(k);
          void showHome();
        },
      })),
    );
  });
  return b;
}

function guideCard(): HTMLElement {
  const card = h("article", { class: "doc-card guide-card", tabIndex: 0, title: "Simplesaurus documentation (read only)" });
  card.append(
    thumbnail(guide.slice(0, 1500)),
    h(
      "div",
      { class: "doc-meta" },
      h("div", { class: "doc-title", textContent: "Simplesaurus documentation" }),
      h("div", { class: "doc-sub" }, h("span", { class: "doc-icon", html: ICON.help }), h("span", { textContent: "Documentation · read only" })),
    ),
  );
  card.addEventListener("click", () => void openGuide());
  card.addEventListener("keydown", (e) => e.key === "Enter" && void openGuide());
  return card;
}

/** The library's folders, as last listed by the home page. */
let homeFolders: string[] = [];

async function renameFolder(folder: string, anchor: HTMLElement) {
  const to = await renameInPlace(anchor, folderName(folder));
  if (!to) return;
  try {
    const path = await invoke<string>("rename_folder", { path: folder, name: to });
    // The chosen folder (or one inside it) follows the rename.
    const cur = currentFolder();
    if (cur === folder || cur.startsWith(`${folder}/`)) setCurrentFolder(path + cur.slice(folder.length));
  } catch (e) {
    toast(String(e));
  }
  void showHome();
}

async function deleteFolder(folder: string, count: number) {
  const what = count ? `${folderName(folder)} and the ${count === 1 ? "document" : `${count} documents`} in it` : folderName(folder);
  const ok = await confirmDialog(`Delete ${folderName(folder)}?`, `${what[0].toUpperCase()}${what.slice(1)} will move to the trash, where you can restore ${count ? "them" : "it"}.`, "Delete folder");
  if (!ok) return;
  try {
    await invoke("delete_folder", { path: folder });
    if (currentFolder() === folder || currentFolder().startsWith(`${folder}/`)) setCurrentFolder(folder.includes("/") ? folder.slice(0, folder.lastIndexOf("/")) : "");
    toast(`${folderName(folder)} moved to the trash`);
  } catch (e) {
    toast(String(e));
  }
  void showHome();
}

/** Move a document to another folder, then show the list again. */
async function moveTo(id: string, folder: string) {
  try {
    await invoke("move_doc", { id, folder });
    toast(folder ? `Moved to ${folder}` : "Moved out of its folder");
  } catch (e) {
    toast(String(e));
  }
  void showHome();
}

function docCard(d: DocSummary, viewing = ""): HTMLElement {
  const card = h("article", { class: "doc-card", tabIndex: 0 });
  // Drag a card onto a folder tab to move it there.
  makeDraggable(card, d.id, () => document.getElementById("app"));
  const here = d.id.includes("/") ? d.id.slice(0, d.id.lastIndexOf("/")) : "";
  // The card's menu: from its ⋮ button, or a right-click on the card.
  const menu = (at: HTMLElement | { x: number; y: number }) =>
    showMenu(at, [
      { label: "Open", run: () => openEditor(d.id) },
      {
        label: "Move to…",
        // Where it can go: New (no folder), then every folder; not where it is.
        run: () =>
          showMenu(at, [
            { label: "New (no folder)", disabled: here === "", run: () => void moveTo(d.id, "") },
            ...(homeFolders.length ? (["sep"] as const) : []),
            ...homeFolders.map((f) => ({ label: `${"\u2003".repeat(f.split("/").length - 1)}${f.split("/").pop()}`, disabled: f === here, run: () => void moveTo(d.id, f) })),
          ]),
      },
      "sep",
      { label: "Save as template", run: async () => {
        await invoke("create_doc", { template: d.id, asTemplate: true, today: localDate() });
        toast("Saved as a template");
        void showHome();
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
    thumbnail(d.head),
    h(
      "div",
      { class: "doc-meta" },
      h("div", { class: "doc-title", textContent: d.title, title: d.title }),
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
  card.addEventListener("click", () => openEditor(d.id));
  card.addEventListener("keydown", (e) => e.key === "Enter" && e.target === card && openEditor(d.id));
  return card;
}

/** Before anything that ends sharing: ask, if people are in the document. */
async function mayEndSharing(action: string, stopping = false): Promise<boolean> {
  // A kept document stays open for the others when this app leaves.
  if (!hosting || !hosting.people.length || (hosting.kept && !stopping)) return true;
  return confirmEndSharing(hosting.people, action);
}

async function showHome() {
  if (!(await mayEndSharing("go back to your documents"))) return;
  await closeEditor();
  const [docs, templates, folders] = await Promise.all([
    invoke<DocSummary[]>("list_docs", { templates: false }),
    invoke<DocSummary[]>("list_docs", { templates: true }),
    invoke<string[]>("list_folders").catch(() => [] as string[]),
  ]);
  const inTrash = (await invoke<TrashItem[]>("list_trash").catch(() => [] as TrashItem[])).length;
  // The chosen folder, unless it has gone (renamed or removed outside).
  if (currentFolder() && currentFolder() !== NEW && !folders.includes(currentFolder())) setCurrentFolder("");
  homeFolders = folders;

  const searchBox = h("input", { type: "search", placeholder: "Search", value: search });
  searchBox.setAttribute("aria-label", "Search documents");
  const searchWrap = h("label", { class: "search", html: ICON.search }, searchBox);

  const grid = h("div", { class: "doc-grid" });
  const renderGrid = () => {
    const q = search.trim().toLowerCase();
    const when = (d: DocSummary) =>
      settings.sortBy === "created" ? d.created : settings.sortBy === "opened" ? (settings.opened[d.id] ?? 0) : d.modified;
    const folder = currentFolder();
    const shown = docs
      .filter((d) => inFolder(d.id, folder))
      .filter((d) => !q || d.title.toLowerCase().includes(q) || d.preview.toLowerCase().includes(q))
      .sort((a, b) => when(b) - when(a) || b.modified - a.modified);
    // The built-in documentation, always last (it isn't a file in the folder).
    const guideShown = !folder && (!q || guide.toLowerCase().includes(q));
    grid.replaceChildren(...shown.map((d) => docCard(d, folder)), ...(guideShown ? [guideCard()] : []));
    if (!shown.length) {
      const empty = q ? `No documents match “${search}”.` : folder === NEW ? "Nothing unsorted: every document is in a folder. New documents start here." : folder ? "No documents in this folder yet. Start one above: it will be made here." : docs.length ? "" : "No documents of your own yet. Start one above.";
      if (empty) grid.append(h("div", { class: "empty", textContent: empty }));
    }
    heading.textContent = search ? "Search results" : folder === NEW ? "New" : folder ? folder.split("/").join(" › ") : "Documents";
    drawTabs();
  };
  const drawTabs = () => {
    const folder = currentFolder();
    tabsSlot.replaceChildren(
      folderTabs({
        folders,
        current: folder,
        counts: (f) => docs.filter((d) => inFolder(d.id, f)).length,
        choose: (f) => {
          setCurrentFolder(f);
          renderGrid();
        },
        drop: (id, f) => {
          const to = f === NEW ? "" : f;
          const from = id.includes("/") ? id.slice(0, id.lastIndexOf("/")) : "";
          if (from !== to) void moveTo(id, to);
        },
        peek: (f) => {
          setCurrentFolder(f);
          drawTabs();
        },
        menu: (f, anchor) =>
          showMenu(anchor, [
            { label: "Rename folder", run: () => void renameFolder(f, anchor) },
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
          void showHome();
        },
      }),
    );
  };
  const heading = h("h2", { textContent: "Documents" });
  const recent = h("section", { class: "recent" });
  // The trash: out of the way at the bottom, not one of the folders.
  const bin = h("button", { class: "trash-bin", title: inTrash ? `Trash: ${inTrash} item${inTrash === 1 ? "" : "s"}` : "Trash (empty)", html: `${BIN_ICON}<span>Trash</span>${inTrash ? `<span class="trash-count">${inTrash}</span>` : ""}` });
  bin.addEventListener("click", () => {
    bin.hidden = true;
    void showTrash(recent, () => void showHome(), toast).then(() => recent.scrollIntoView({ behavior: "smooth", block: "start" }));
  });
  const tabsSlot = h("div", { class: "folder-tabs-slot" });
  searchBox.addEventListener("input", () => {
    search = searchBox.value;
    renderGrid();
  });
  renderGrid();
  recent.append(h("div", { class: "recent-head" }, heading, sortMenu()), tabsSlot, grid);

  const newTemplate = h("button", { class: "text-button", textContent: "New template" });
  newTemplate.addEventListener("click", () => newDocument(null, true));

  app.replaceChildren(
    h(
      "div",
      { class: "home" },
      h(
        "header",
        { class: "app-bar", dataset: { tauriDragRegion: "" } },
        h("div", { class: "brand", html: `${ICON.logo}<span>Simplesaurus</span>`, dataset: { tauriDragRegion: "" } }),
        searchWrap,
        h("div", { class: "app-bar-end", dataset: { tauriDragRegion: "" } }, guideButton(), settingsButton(), windowControls()),
      ),
      h(
        "section",
        { class: "start-band" },
        h(
          "div",
          { class: "band-inner" },
          h("div", { class: "band-head" }, h("h2", { textContent: "Start a new document" }), newTemplate),
          h("div", { class: "template-strip" }, templateCard(null), ...stripTemplates(templates).map(templateCard), galleryCard(templates)),
        ),
      ),
      recent,
      bin,
    ),
  );
}

// ------------------------------------------------------------------- editor

let crepe: Crepe | null = null;
/** This document, shared on the network (host side). */
let hosting: HostShare | null = null;
/** In a browser that joined a shared document. */
let guest: GuestSession | null = null;
let currentId: string | null = null;
let pending: string | null = null;
/** The open document's text as it is on disk (as loaded or last saved), so
 *  outside changes can be told apart from the app's own saves. */
let diskText: string | null = null;
let timer: number | undefined;
let saving: Promise<void> = Promise.resolve();
let statusEl: HTMLElement | null = null;
let titleEl: HTMLElement | null = null;

function setStatus(text: string) {
  if (statusEl) statusEl.textContent = text;
}

function titleOf(md: string): string {
  md = stripReview(md);
  const h1 = /^#\s+(.+)$/m.exec(md)?.[1];
  const first = md.split("\n").map((l) => l.replace(/^#+\s*/, "").trim()).find(Boolean);
  return (h1 ?? first ?? "").trim() || "Untitled document";
}

/** Write any pending change. Saves are chained so they never overlap. */
function flush(): Promise<void> {
  clearTimeout(timer);
  if (pending === null || currentId === null) return saving;
  const content = pending;
  pending = null;
  saving = saving.then(async () => {
    try {
      diskText = content; // set first: the folder watcher may report the save before it returns
      const before = currentId!;
      currentId = await invoke<string>("save_doc", { id: currentId, content });
      if (currentId !== before) void recordOpened(currentId, before);
      setStatus("Saved");
    } catch (e) {
      setStatus(`Not saved: ${e}`);
      pending ??= content;
    }
  });
  return saving;
}

async function closeEditor() {
  await flush();
  // A closed document's last state goes into the history.
  if (currentId) void invoke("history_commit").catch(() => null);
  closeHistoryPanel();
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
    if (h.kept && currentId) {
      setKept(currentId, currentText());
      h.leave();
    } else await h.stop();
  }
  if (crepe) await crepe.destroy();
  crepe = null;
  currentId = null;
  statusEl = null;
  titleEl = null;
  document.querySelectorAll(".suggest-popup, .dialog-overlay").forEach((p) => p.remove());
  closeSourcePanel();
  closeAttachments();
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
  if (readOnly || !currentId || !crepe) return;
  const id = currentId;
  clearTimeout(pageMapTimer);
  pageMapTimer = window.setTimeout(() => {
    if (!crepe || currentId !== id || view.isDestroyed) return;
    // The text the file has (or is about to have): what the command checks against.
    const md = pending ?? diskText ?? crepe.editor.action((ctx) => sourcesToEnd(fileMarkdown(ctx, view.state.doc)));
    const map = pageMap(view.state.doc, breaks, md);
    void invoke("save_page_map", { id, json: JSON.stringify(map, null, 1) }).catch(() => {});
  }, 400);
});

/** A block in a few words: a table by its header row. */
function describeBlock(n: import("@milkdown/kit/prose/model").Node | null | undefined): string {
  if (!n) return "";
  if (n.type.name === "table" && n.firstChild) {
    const cells: string[] = [];
    n.firstChild.forEach((c) => cells.push(c.textContent.trim()));
    return cells.join(" | ");
  }
  return n.textContent.replace(/\s+/g, " ").trim();
}

/** What the page map says about each break, in terms an agent can act on. */
function pageMap(doc: import("@milkdown/kit/prose/model").Node, breaks: PageBreak[], md: string) {
  const headings: { pos: number; text: string }[] = [];
  doc.forEach((n, p) => {
    if (n.type.name === "heading") headings.push({ pos: p, text: n.textContent });
  });
  return {
    version: 1,
    hash: textHash(md),
    layout: layoutOf(doc).layout,
    pages: breaks.length + 1,
    measured: new Date().toISOString(),
    breaks: breaks.map((b) => {
      const $p = doc.resolve(Math.min(b.pos, doc.content.size));
      const node = doc.nodeAt(b.pos);
      const top = $p.depth > 0 ? $p.node(1) : node;
      let kind = node?.type.name ?? "block";
      let text = node?.textContent ?? "";
      let part: number | undefined;
      if (b.line !== undefined) {
        kind = "code-line";
        part = b.line + 1;
        text = text.split("\n")[b.line] ?? "";
      } else if ($p.depth > 0 && $p.parent.type.name === "table") {
        kind = "table-row";
        part = $p.index() + 1;
        // Cells apart, as in the file's table row.
        const cells: string[] = [];
        node?.forEach((c) => cells.push(c.textContent.trim()));
        text = cells.join(" | ");
      } else if ($p.depth > 0) {
        kind = "list-item";
        part = $p.index() + 1;
      }
      return {
        page: b.page + 1,
        kind,
        ...(part !== undefined ? { part } : {}),
        text: text.replace(/\s+/g, " ").trim().slice(0, 100),
        // The block it's in (for a row, item or line), and the section.
        within: part !== undefined ? describeBlock(top).slice(0, 60) : undefined,
        section: headings.filter((h) => h.pos < b.pos).pop()?.text ?? "",
        emptyAtEndOfPreviousPage: Math.round(b.fill),
      };
    }),
  };
}

async function openGuide() {
  await openEditor("", { markdown: guide });
}

async function openEditor(id: string, builtIn?: { markdown: string }, joined?: GuestSession) {
  if (!(await mayEndSharing("open another document"))) return;
  await closeEditor();
  guest = joined ?? null;
  const role = guest?.role ?? "host";
  readOnly = !!builtIn || role === "view";
  // A guest's document arrives from the host (through the shared document).
  const markdown = builtIn ? builtIn.markdown : guest ? "" : await invoke<string>("read_doc", { id });
  diskText = builtIn || guest ? null : markdown;
  // No id: nothing is saved (flush needs one). Guests never save: the host does.
  currentId = builtIn || guest ? null : id;
  if (!builtIn && !guest) void recordOpened(id);
  const isTemplate = id.startsWith("Templates/");

  const back = iconButton(ICON.back, "Back to documents", () => void showHome());
  const home = h("button", { class: "doc-home", title: "Back to documents", html: ICON.logo });
  home.addEventListener("click", () => void showHome());
  titleEl = h("div", { class: "doc-name", textContent: guest ? guest.title : titleOf(markdown) });
  statusEl = h("span", { class: "status", textContent: builtIn ? "Read only" : isTemplate ? "Editing a template" : "" });

  // Who else is in the document (shared documents).
  const presence = h("div", { class: "presence" });
  const showPresence = (conn: ShareConnection) => {
    const draw = () => presence.replaceChildren(avatars(presentPeople(conn)));
    conn.awareness.on("change", draw);
    draw();
  };
  presenceFor = showPresence;
  const bindCollab = (conn: ShareConnection) =>
    crepe!.editor.action((ctx) => ctx.get(collabServiceCtx).bindDoc(conn.doc).setAwareness(conn.awareness).connect());

  // Share on the local network (host): links, join requests, who's in.
  const shareBtn = toolButton(ICON.share, "Share", "Share on your network: others edit, suggest or view in their browser", () =>
    openShareDialog({
      title: titleEl?.textContent || "Document",
      current: hosting,
      start: async (keep) => {
        await flush();
        hosting = await HostShare.start(currentId!, titleEl?.textContent || "Document", editorView().state.doc, keep);
        if (hosting.kept) setKept(currentId!, currentText());
        bindCollab(hosting.conn);
        showPresence(hosting.conn);
        shareBtn.classList.add("on");
        return hosting;
      },
      stop: async () => {
        if (!(await mayEndSharing("stop sharing", true))) return false;
        const h = hosting;
        hosting = null;
        if (!h) return;
        if (currentId) setKept(currentId, null);
        crepe?.editor.action((ctx) => ctx.get(collabServiceCtx).disconnect());
        await h.stop();
        presence.replaceChildren();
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
  const commentBtn = iconButton(ICON.comment, "Add a note (Ctrl+Alt+M)", () => noteAtCursor());

  // Editing / Suggesting, as in Google Docs.
  const modeBtn = h("button", { class: "mode-button" });
  const showMode = () => {
    const on = crepe ? isSuggesting(editorView().state) : false;
    modeBtn.classList.toggle("suggesting", on);
    modeBtn.innerHTML = `${on ? ICON.suggest : ICON.pencil}<span>${on ? "Suggesting" : "Editing"}</span><svg viewBox="0 0 24 24" width="16" height="16"><path d="M7 10l5 5 5-5" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>`;
  };
  modeBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    showMenu(modeBtn, [
      { label: "Editing — change the document directly", run: () => { setSuggesting(editorView(), false); showMode(); } },
      { label: "Suggesting — edits become suggestions", run: () => { setSuggesting(editorView(), true); showMode(); } },
    ]);
  });
  showMode();

  // Page layout, stored in the document.
  const layoutBtn = iconButton(ICON.layout, "Page layout", (e) => {
    e.stopPropagation();
    const now = layoutOf(editorView().state.doc).layout;
    showMenu(layoutBtn, LAYOUTS.map((l) => ({ label: `${l.id === now ? "✓ " : "\u2003"}${l.name} — ${l.hint}`, run: () => setLayout(editorView(), l.id) })));
  });

  const copyMarkdown = async () => {
    // Diagram sources are Simplesaurus's own metadata; other tools only need the art.
    // Exports leave out Simplesaurus's own metadata: diagram sources, suggestions
    // and notes. Pending suggestions are not applied.
    const md = crepe!.editor.action((ctx) => {
      const state = ctx.get(editorViewCtx).state;
      // In "A4 pages" layout, each page break becomes an empty line.
      const doc = isPaged() ? withPageBreaks(state.doc, pageBreaks(state)) : state.doc;
      return fileMarkdown(ctx, withInTextCitations(doc, settings.citationStyle));
    });
    await navigator.clipboard.writeText(stripFigures(stripReview(stripSources(md))));
    toast("Markdown copied");
  };
  // The Export window: options, a preview, then copy, save or print.
  const openExport = () =>
    openExportDialog(
      {
        title: titleEl?.textContent || "Document",
        paged: isPaged(),
        layout: layoutOf(editorView().state.doc).layout,
        markdown: (o) =>
          crepe!.editor.action((ctx) => {
            const state = ctx.get(editorViewCtx).state;
            let doc = o.pageBreaks && isPaged() ? withPageBreaks(state.doc, pageBreaks(state)) : state.doc;
            if (o.suggestions === "accepted") doc = resolvedDoc(doc, true);
            const md = fileMarkdown(ctx, withInTextCitations(doc, o.style));
            return stripFigures(stripReview(stripSources(md))).replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
          }),
        file: () => crepe!.editor.action((ctx) => sourcesToEnd(fileMarkdown(ctx, ctx.get(editorViewCtx).state.doc))),
      },
      { style: settings.citationStyle },
    );
  const exportBtn = toolButton(ICON.export, "Export", "Export as Markdown, HTML or PDF (Ctrl+Shift+E)", openExport);

  // Version history: earlier versions of this document, and Restore.
  const showHistory = async () => {
    await flush();
    if (!currentId) return;
    void openHistoryPanel(
      currentId,
      () => crepe!.editor.action((ctx) => sourcesToEnd(fileMarkdown(ctx, ctx.get(editorViewCtx).state.doc))),
      async (text, label) => {
        if (hosting) return toast("Stop sharing before restoring an earlier version");
        await flush();
        // The text as it is now is saved as a version first, so restoring
        // never loses anything.
        await invoke("history_commit").catch(() => null);
        const id = await invoke<string>("save_doc", { id: currentId, content: text });
        diskText = text;
        await openEditor(id);
        toast(`Restored the version from ${label}. The text it replaced is in the history too.`);
      },
    );
  };

  // Claims without a source (claims-check.ts): on until Done.
  const checkClaimsItem = () => {
    const on = isChecking(editorView().state);
    return { label: on ? "Stop checking claims" : "Check claims without a source", run: () => setChecking(editorView(), !on) };
  };

  const more = iconButton(ICON.more, "More", (e) => {
    e.stopPropagation();
    if (guest && role === "edit")
      return showMenu(more, [
        { label: "Export…", run: openExport },
        { label: "Copy as Markdown", run: copyMarkdown },
        "sep",
        checkClaimsItem(),
        { label: "Accept all suggestions", run: () => resolveAll(editorView(), true) },
        { label: "Reject all suggestions", run: () => resolveAll(editorView(), false) },
      ]);
    if (readOnly || guest) return showMenu(more, [{ label: "Export…", run: openExport }, { label: "Copy as Markdown", run: copyMarkdown }]);
    showMenu(more, [
      { label: "Export…", run: openExport },
      { label: "Copy as Markdown", run: copyMarkdown },
      { label: "Version history…", run: () => void showHistory() },
      "sep",
      checkClaimsItem(),
      "sep",
      { label: "Accept all suggestions", run: () => resolveAll(editorView(), true) },
      { label: "Reject all suggestions", run: () => resolveAll(editorView(), false) },
      "sep",
      ...(isTemplate
        ? []
        : [{ label: "Save as template", run: async () => {
            await flush();
            await invoke("create_doc", { template: currentId, asTemplate: true, today: localDate() });
            toast("Saved as a template");
          } }]),
      "sep" as const,
      { label: isTemplate ? "Remove template" : "Move to trash", danger: true, run: async () => {
        if (!(await mayEndSharing("move this document to the trash"))) return;
        await flush();
        const target = currentId!;
        pending = null;
        await closeEditor();
        await trash(target, isTemplate ? "Template" : "Document");
      } },
    ]);
  });

  // Corner buttons: attachments (the brief, a rubric…) on the left, the
  // citations list on the right; each opens its panel on that side.
  const attachBtn = iconButton(ICON.attach, "Attachments: the assignment brief, the rubric, readings", () => {
    if (isAttachmentsOpen()) closeAttachments(currentId ?? undefined);
    else if (currentId) void openAttachments(editorView(), currentId);
    attachBtn.classList.toggle("on", isAttachmentsOpen());
  });
  attachBtn.classList.add("corner-button", "corner-left", "attach-button");
  const citesBtn = iconButton(ICON.citations, "Citations: every source and figure", () => {
    if (isCitationsOpen()) closeCitations();
    else openCitations(editorView(), () => openCiteDialog(editorView()));
    citesBtn.classList.toggle("on", isCitationsOpen());
  });
  citesBtn.classList.add("corner-button", "corner-right");
  const attachCount = () => {
    const n = crepe ? readAttachments(editorView().state.doc).list.length : 0;
    attachBtn.dataset.count = n ? String(n) : "";
    // Closed from inside the panel: the button follows.
    attachBtn.classList.toggle("on", isAttachmentsOpen());
    citesBtn.classList.toggle("on", isCitationsOpen());
  };

  const root = h("div", { class: "editor-root" });
  app.replaceChildren(
    h(
      "div",
      { class: "editor-page" },
      h(
        "header",
        { class: "doc-bar", dataset: { tauriDragRegion: "" } },
        ...(guest ? [h("span", { class: "doc-home guest-logo", html: ICON.logo })] : [back, home]),
        h(
          "div",
          { class: "doc-heading", dataset: { tauriDragRegion: "" } },
          titleEl,
          h(
            "div",
            { class: "doc-heading-sub" },
            isTemplate ? h("span", { class: "badge", textContent: "Template" }) : null,
            guest ? h("span", { class: "role-badge", textContent: { edit: "Can edit", suggest: "Suggesting", view: "Viewing" }[guest.role] }) : null,
            statusEl,
          ),
        ),
        h("span", { class: "spacer", dataset: { tauriDragRegion: "" } }),
        presence,
        // The guide is read-only: no editing tools. Suggesting guests can't
        // switch to editing; page layout is the host's (or an editor's).
        ...(readOnly ? [] : [citeInput, citeBtn, diagramBtn, commentBtn, h("span", { class: "bar-divider" }), ...(role === "suggest" ? [] : [modeBtn, layoutBtn])]),
        ...(builtIn || guest || isTemplate ? [] : [shareBtn]),
        exportBtn,
        more,
        ...(guest ? [] : [settingsButton(), windowControls()]),
      ),
      // The document, with attachments on its left and a source or the
      // citations list on its right; corner buttons open them.
      h("div", { class: "editor-body" }, h("div", { class: "editor-center" }, root, ...(builtIn ? [] : [attachBtn, citesBtn]))),
    ),
  );

  crepe = new Crepe({
    root,
    defaultValue: markdown,
    // The fixed top bar replaces the floating selection toolbar, which
    // otherwise pops up over the top bar's own menus.
    // Image blocks are off: they rewrite an image's alt text to a size ratio
    // on save ("![1.00](…)"), and upload local files. Images stay ordinary
    // Markdown images; new ones come in as figures (archived copies).
    features: { [Crepe.Feature.AI]: false, [Crepe.Feature.TopBar]: true, [Crepe.Feature.Toolbar]: false, [Crepe.Feature.ImageBlock]: false },
    featureConfigs: {
      [Crepe.Feature.TopBar]: {
        buildTopBar: (builder) => {
          builder.getGroup("insert").addItem("figure", {
            icon: FIGURE_ICON,
            active: () => false,
            onRun: (ctx) => openFigureDialog(ctx.get(editorViewCtx)),
          });
        },
      },
      [Crepe.Feature.Placeholder]: { text: "Start with a title. Type / for blocks, : for emoji, [^ to cite.", mode: "doc" },
      [Crepe.Feature.BlockEdit]: {
        buildMenu: (builder) => {
          builder.addGroup("figures", "Figures").addItem("figure", {
            label: "Figure from a source",
            icon: FIGURE_ICON,
            onRun: (ctx) => {
              const view = ctx.get(editorViewCtx);
              clearSlashText(view);
              openFigureDialog(view);
            },
          });
          const group = builder.addGroup("diagrams", "Diagrams");
          for (const k of KINDS) {
            group.addItem(`diagram-${k.kind}`, {
              label: `${k.name} diagram`,
              icon: ICON.diagram.replace(/width="20" height="20"/, 'width="24" height="24"'),
              onRun: (ctx) => {
                const view = ctx.get(editorViewCtx);
                clearSlashText(view);
                openDiagramEditor(view, null, k.kind);
              },
            });
          }
        },
      },
    },
  });
  // Bullets stay "-", as written by the command and most editors (Milkdown
  // would otherwise rewrite every list to "*" on save).
  crepe.editor.config((ctx) => ctx.update(remarkStringifyOptionsCtx, (o) => ({ ...o, bullet: "-" as const })));
  crepe.editor.use(collab).use(emoji).use(references).use(diagrams(openDiagramEditor)).use(reviewSchema).use(reviewPlugin()).use(reviewMargin).use(linkPopup).use(bareLinks).use(archivePlugin((url) => void openExternal(url))).use(pageClick).use(tableTools).use(contextMenu).use(markExit).use(pagination).use(highlightMark).use(selectionInk).use(figurePlugin)
    .use(grammar(() => ({ enabled: settings.grammar && !readOnly, dialect: settings.dialect, dictionary: settings.dictionary }), (w) => void addToDictionary(w)))
    .use(claimsCheck((v) => openCiteDialog(v)))
    .use(findReplace)
    .use(handCitations)
    .use(attachmentsMeta)
    .use(docWatch)
    .use(wordCompletion(() => {
      // Touch keyboards predict for themselves; read-only documents take no typing.
      const on = !readOnly && !guest && !matchMedia("(pointer: coarse)").matches;
      return { enabled: on && settings.wordCompletion !== false, phrases: on && settings.aiTextPrediction, dictionary: settings.dictionary };
    }));
  // Baseline set once the document has finished loading (including turning
  // review markers into marks), so merely opening a file never rewrites it.
  let last: string | null = null;
  // Every change to the document, including other people's in a shared
  // document. (Milkdown's own change listener skips changes kept out of the
  // undo history, which is how changes from others arrive, so the host
  // would never save them.)
  let changeTimer = 0;
  const changed = (ctx: Ctx, doc: ProseNode) => {
    if (last === null) return;
    const md = sourcesToEnd(fileMarkdown(ctx, doc));
    // A guest: the host saves; just keep the title current.
    if (guest) {
      if (titleEl) titleEl.textContent = titleOf(md);
      return;
    }
    if (md === last) return;
    last = md;
    pending = md;
    if (titleEl) titleEl.textContent = titleOf(md);
    setStatus("Saving…");
    clearTimeout(timer);
    timer = window.setTimeout(flush, 600);
  };
  crepe.editor.use(
    $prose(
      (ctx) =>
        new Plugin({
          view: () => ({
            update: (view, prev) => {
              if (view.state.doc.eq(prev.doc)) return;
              clearTimeout(changeTimer);
              changeTimer = window.setTimeout(() => !view.isDestroyed && changed(ctx, view.state.doc), 150);
            },
            destroy: () => clearTimeout(changeTimer),
          }),
        }),
    ),
  );
  await crepe.create();
  // The attachments panel as it was left for this document.
  attachCount();
  const unwatchAttachments = onAttachmentsChange(() => (attachBtn.isConnected ? attachCount() : unwatchAttachments()));
  // Counts and button states as the document and panels change.
  const unwatchDoc = onDocChange(() => (attachBtn.isConnected ? attachCount() : unwatchDoc()));
  const onPanels = () => (attachBtn.isConnected ? attachCount() : window.removeEventListener("simplesaurus:panels", onPanels));
  window.addEventListener("simplesaurus:panels", onPanels);
  if (!builtIn && currentId && wasOpen(currentId)) {
    void openAttachments(editorView(), currentId);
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
  // A document kept open on a server while this app was away: back in,
  // with everyone's changes since.
  if (!guest && !builtIn && currentId && viaServer() && keptBaseline(currentId) !== undefined) await rejoinKept(currentId, markdown);
  last = crepe.editor.action((ctx) => sourcesToEnd(fileMarkdown(ctx, ctx.get(editorViewCtx).state.doc)));
  // Back from a kept document with others' changes: the file gets them now.
  if (hosting && currentId && last !== markdown) {
    pending = last;
    void flush();
  }
  editorView().focus();
}

/** Shows who is in the open document (set by openEditor). */
let presenceFor: ((conn: ShareConnection) => void) | null = null;

/** The open document's text, as its file holds it. */
function currentText(): string {
  return crepe!.editor.action((ctx) => sourcesToEnd(fileMarkdown(ctx, ctx.get(editorViewCtx).state.doc)));
}

/** Put file text into the open document as one change (shared ones send it to everyone). */
function replaceText(text: string) {
  crepe!.editor.action((ctx) => {
    const view = ctx.get(editorViewCtx);
    const doc = docFromFile(ctx, text);
    view.dispatch(view.state.tr.replaceWith(0, view.state.doc.content.size, doc.content));
  });
}

/** Rejoin a kept document: the server's copy (everyone's changes) becomes
 *  the document; changes made to the file while away are merged in, and
 *  where they clash with someone's, theirs show as suggestions. */
async function rejoinKept(id: string, fileText: string) {
  const left = keptBaseline(id)!;
  let h: HostShare;
  try {
    h = await HostShare.rejoin(id, titleEl?.textContent || "Document", editorView().state.doc);
  } catch (e) {
    toast(`Couldn't reach the sharing server (${e}). Your changes will be merged with everyone's when it's back.`);
    return;
  }
  if (currentId !== id) return h.leave();
  hosting = h;
  crepe!.editor.action((ctx) => ctx.get(collabServiceCtx).bindDoc(h.conn.doc).setAwareness(h.conn.awareness).connect());
  await new Promise((r) => setTimeout(r, 50));
  document.querySelector<HTMLElement>(".share-button")?.classList.add("on");
  presenceFor?.(h.conn);
  const shared = currentText();
  if (fileText !== left && fileText !== shared) {
    const m = await invoke<{ text: string; conflicts: number }>("merge_text", { base: left, ours: fileText, theirs: shared });
    replaceText(m.text);
    toast(m.conflicts ? "Back in the shared document. Your changes made while away were merged; where they met someone else's, theirs are shown as suggestions." : "Back in the shared document. Your changes made while away were merged with everyone's.");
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

// Find and replace, before the editor's own keys see them.
document.addEventListener(
  "keydown",
  (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (!mod || !crepe || e.shiftKey) return;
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

document.addEventListener("keydown", (e) => {
  const mod = e.ctrlKey || e.metaKey;
  // A guest has no library: no new documents, nothing to go back to.
  if (guest && mod && (e.key === "n" || e.key === "w" || e.key === ",")) return e.preventDefault();
  if (mod && e.key === "s") {
    e.preventDefault();
    void flush();
  } else if (mod && e.key === "n") {
    e.preventDefault();
    void newDocument(null);
  } else if (mod && e.key === "w" && crepe) {
    e.preventDefault();
    void showHome();
  } else if (mod && e.altKey && e.key.toLowerCase() === "m" && crepe) {
    e.preventDefault();
    noteAtCursor();
  } else if (mod && e.shiftKey && e.key.toLowerCase() === "e" && crepe) {
    e.preventDefault();
    document.querySelector<HTMLButtonElement>(".doc-bar .tool-button[title^='Export']")?.click();
  } else if (e.key === "F1") {
    e.preventDefault();
    void openGuide();
  } else if (mod && e.key === ",") {
    e.preventDefault();
    void openSettings(() => void showHome());
  }
});

// Don't lose the last half-second of typing when the window closes.
// Closing the window while people are in a shared document asks first; going
// ahead tells them sharing has ended before the window goes.
void getCurrentWindow().onCloseRequested(async (event) => {
  if (!(await mayEndSharing("close Simplesaurus"))) return event.preventDefault();
  await flush();
  await invoke("history_commit").catch(() => null);
  if (hosting) await closeEditor();
});

window.addEventListener("simplesaurus:toast", (e) => toast((e as CustomEvent<string>).detail));

// A new citation style redraws the open document's citations.
window.addEventListener("simplesaurus:settings", () => {
  if (crepe) editorView().dispatch(editorView().state.tr.setMeta("simplesaurus:settings", true));
});

installWindowFrame();
// ------------------------------------------- changes from outside the app

// Agents (the `simplesaurus` command), text editors and sync tools write to the
// library folder; the backend watches it.
let homeRefresh = 0;
async function onLibraryChanged(ids: string[]) {
  if (!crepe) {
    // Home page: refresh the lists (debounced: one change is often several events).
    clearTimeout(homeRefresh);
    homeRefresh = window.setTimeout(() => {
      if (!crepe && !document.querySelector(".dialog-overlay, .menu")) void showHome();
    }, 250);
    return;
  }
  if (!currentId || !ids.includes(currentId)) return;
  const id = currentId;
  const text = await invoke<string>("read_doc", { id }).catch(() => null);
  if (text === null || text === diskText || id !== currentId) return;
  if (pending !== null) {
    toast("This document changed on disk. Your unsaved edits are kept.");
    return;
  }
  if (hosting) {
    // Shared: apply the new text as one change, so everyone gets it
    // (reopening would start a different shared document).
    diskText = text;
    crepe.editor.action((ctx) => {
      const view = ctx.get(editorViewCtx);
      const doc = docFromFile(ctx, text);
      view.dispatch(view.state.tr.replaceWith(0, view.state.doc.content.size, doc.content));
    });
    toast("Updated with changes made outside Simplesaurus");
    return;
  }
  const scroller = document.querySelector(".editor-root");
  const top = scroller?.scrollTop ?? 0;
  await openEditor(id);
  document.querySelector(".editor-root")?.scrollTo({ top });
  toast("Updated with changes made outside Simplesaurus");
}

void listen<string[]>("library-changed", (e) => void onLibraryChanged(e.payload));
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
void listen<string>("open-doc", (e) => void openEditor(e.payload));

if (guestToken) {
  // A browser that opened a share link: join, then the shared document.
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
} else void loadSettings()
  .then(showHome)
  .then(async () => {
    // A document requested (`simplesaurus open`) before the window was ready.
    const id = await invoke<string | null>("take_open_request").catch(() => null);
    if (id) await openEditor(id);
  });
