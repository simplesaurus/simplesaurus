// The home page as a desk and columns (Settings → General → Home page), for
// a library too big to look through as one list of cards:
//
//   | Desk          |  Pick up where you left off   ← until a folder is
//   |---------------|  Folders you're working in       chosen
//   | Archive     › |
//   | Clients     › |  | Acme › | Reports › | a preview  ← a column for each
//   | Not in a folder  | …      | …         |              folder chosen
//
// The library's own folders stay at the left. What is chosen is the home
// page's folder (folder-tabs.ts `currentFolder`), as with the tabs: "" is the
// desk, so coming back from a document finds the columns as they were left,
// and a new document goes in the folder looked at. Only the document
// previewed is kept here.
//
// home.ts lists the library, says what each thing does (DeskHost), and draws
// search results and the trash in the desk's place. What is shown is worked
// out in home-tree.ts.

import type { DocSummary } from "./home";
import { h, iconButton } from "./ui";
import { ICON } from "./icons";
import { thumbnail } from "./thumb";
import { dropTargets, makeDraggable, type Dragged } from "./card-drag";
import { dropPlace, inFolder, name, NEW, OTHER, parentOf } from "./folder-tabs";
import { busyFolders, chain, libraryTree, recentDocs, type Folder } from "./home-tree";
import { pickList, type PickList } from "./pick-list";

type At = HTMLElement | { x: number; y: number };

export interface DeskHost {
  open: (id: string) => void;
  /** A document's card, as in the list of documents. */
  card: (d: DocSummary) => HTMLElement;
  /** Its menu; `label` is where its name is shown, to be edited there. */
  documentMenu: (d: DocSummary, at: At, label: () => HTMLElement | null) => void;
  /** A folder's menu ("": the library's own). */
  folderMenu: (path: string, at: At, label: () => HTMLElement | null) => void;
  /** Make a document's screen ahead while the pointer rests on `on`. */
  ready: (on: HTMLElement, d: DocSummary) => void;
  /** Look at a folder ("": the desk), and draw. */
  choose: (folder: string) => void;
  drop: (item: Dragged, into: string) => void;
  /** The date that goes with the chosen order: as a number, as written in
   *  a list, and with its words ("Edited 12 May"). */
  when: (d: DocSummary) => number;
  date: (d: DocSummary) => string;
  dated: (d: DocSummary) => string;
  /** The organisation's folder: marked, and not for dragging. */
  shared: (path: string) => boolean;
  /** Kept out of sync: marked. */
  kept: (path: string) => boolean;
  /** A button for what is on now in the calendar, if anything is. */
  now: () => HTMLElement | null;
}

export interface DeskNow {
  docs: DocSummary[];
  /** Files outside the library. */
  others: DocSummary[];
  folders: string[];
  current: string;
  opened: Readonly<Record<string, number>>;
}

export interface Desk {
  el: HTMLElement;
  update: (now: DeskNow) => void;
  /** Put back on the page, or shown again: its lists are scrolled to where they were. */
  restore: () => void;
  /** Open the columns at a document's folder, with it chosen. */
  showIn: (d: DocSummary) => void;
  /** Type the name of a new folder in the column of `parent`. */
  nameFolder: (parent: string, ask: (label: HTMLElement) => Promise<unknown>) => void;
}

/** What a column lists: folders, then documents. "Not in a folder" and
 *  "Other files" are listed with the library's folders. */
type Item = { kind: "folder"; path: string; name: string; count: number } | { kind: "doc"; doc: DocSummary };
const keyOf = (i: Item) => (i.kind === "folder" ? `f:${i.path}` : `d:${i.doc.id}`);

/** As many as fit across a window of ordinary width. */
const RECENT = 6;
const BUSY = 9;
const EACH = 4;
/** A column with more in it than this has a field to filter it. */
const LONG = 30;

const label = (folder: string) => (folder === "" ? "All documents" : folder === NEW ? "Not in a folder" : folder === OTHER ? "Other files" : name(folder));
const written = (folder: string) => (folder === NEW || folder === OTHER ? label(folder) : folder.split("/").join(" › "));
const many = (n: number) => `${n.toLocaleString()} document${n === 1 ? "" : "s"}`;
/** The folders from the library in to `folder`, itself included. */
const columnsTo = (folder: string) => ["", ...(folder === NEW || folder === OTHER ? [folder] : chain(folder))];

interface Column {
  folder: string;
  el: HTMLElement;
  list: PickList<Item>;
  draw: () => void;
}

export function deskHome(host: DeskHost): Desk {
  let now: DeskNow = { docs: [], others: [], folders: [], current: "", opened: {} };
  let tree = new Map<string, Folder<DocSummary>>();
  /** The document previewed, by id. */
  let picked: string | null = null;
  let columns: Column[] = [];

  const deskButton = h("button", { class: "desk-button", type: "button", html: `${ICON.desk}<span>Desk</span>` });
  deskButton.addEventListener("click", () => choose(""));
  const side = h("div", { class: "desk-side" }, deskButton);
  const back = h("div", { class: "desk-back" });
  const strip = h("div", { class: "desk-columns" });
  const page = h("div", { class: "desk-page" });
  const el = h("div", { class: "desk" }, side, h("div", { class: "desk-main" }, back, page, strip));
  el.setAttribute("role", "main");

  const choose = (folder: string, doc: string | null = null) => {
    picked = doc;
    host.choose(folder);
  };
  el.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || e.defaultPrevented || !now.current || (e.target as HTMLElement).closest("input")) return;
    e.preventDefault();
    choose("");
    deskButton.focus();
  });

  // ----------------------------------------------------------- the columns

  const docsIn = (folder: string) => (folder === OTHER ? now.others : (tree.get(folder === NEW ? "" : folder)?.docs ?? []));
  const countOf = (folder: string) => (folder === OTHER ? now.others.length : folder === NEW ? docsIn(NEW).length : (tree.get(folder)?.count ?? 0));
  const folderItem = (path: string): Item => ({ kind: "folder", path, name: label(path), count: countOf(path) });

  const itemsOf = (folder: string): Item[] => {
    const inside = folder === NEW || folder === OTHER ? [] : (tree.get(folder)?.folders ?? []).map(folderItem);
    if (folder === "") return [...inside, ...(countOf(NEW) ? [folderItem(NEW)] : []), ...(now.others.length ? [folderItem(OTHER)] : [])];
    const docs = [...docsIn(folder)].sort((a, b) => host.when(b) - host.when(a) || b.modified - a.modified);
    return [...inside, ...docs.map((doc): Item => ({ kind: "doc", doc }))];
  };

  const rowFor = (item: Item): HTMLElement => {
    if (item.kind === "doc") {
      const d = item.doc;
      const row = h("div", { class: "desk-row", title: d.title }, h("span", { class: "desk-icon", html: ICON.doc }), h("span", { class: "desk-name", textContent: d.title }), h("span", { class: "desk-of", textContent: host.date(d) }));
      host.ready(row, d);
      if (inFolder(d.id, "")) makeDraggable(row, { kind: "doc", id: d.id }, () => null);
      return row;
    }
    const own = item.path !== NEW && item.path !== OTHER;
    const shared = own && host.shared(item.path);
    const kept = own && !shared && host.kept(item.path);
    const row = h(
      "div",
      { class: "desk-row", title: kept ? `${item.name}: cloud sync is disabled, so it stays on this computer` : shared ? `${item.name}: shared with your organisation` : written(item.path), dataset: { folder: item.path } },
      h("span", { class: "desk-icon", html: own ? (shared ? ICON.sharedFolder : ICON.folder) : ICON.doc }),
      h("span", { class: "desk-name", textContent: item.name }),
      kept ? h("span", { class: "folder-tab-kept", role: "img", ariaLabel: "Not synced" }) : null,
      h("span", { class: "desk-of", textContent: item.count.toLocaleString() }),
      h("span", { class: "desk-into", html: ICON.chevron }),
    );
    if (own && !shared) makeDraggable(row, { kind: "folder", path: item.path }, () => null);
    return row;
  };

  const makeColumn = (folder: string): Column => {
    const list = pickList<Item>({
      label: label(folder),
      key: keyOf,
      row: rowFor,
      pick: (item) => {
        if (item.kind === "folder") return choose(item.path);
        // Pressed once it is shown; pressed again (a double click, or Enter
        // twice) it opens.
        if (picked === item.doc.id) return host.open(item.doc.id);
        choose(folder, item.doc.id);
      },
      menu: (item, at) => {
        const shown = () => list.rowOf(keyOf(item))?.querySelector<HTMLElement>(".desk-name") ?? null;
        if (item.kind === "doc") host.documentMenu(item.doc, at, shown);
        else if (item.path !== NEW && item.path !== OTHER) host.folderMenu(item.path, at, shown);
      },
      onKey: (e, item) => {
        const here = columns.findIndex((c) => c.list === list);
        if (e.key === "ArrowRight" && item?.kind === "folder") {
          e.preventDefault();
          if (columns[here + 1]?.folder !== item.path) choose(item.path);
          columns[here + 1]?.list.focus();
        } else if (e.key === "ArrowLeft" && here > 0) {
          e.preventDefault();
          columns[here - 1]?.list.focus();
        }
      },
    });
    const head = h("div", { class: "desk-head" });
    const filter = h("input", { class: "desk-filter", type: "search", placeholder: "Filter", ariaLabel: `Filter ${label(folder)}` });
    const none = h("div", { class: "desk-none" });
    const col = h("section", { class: "desk-column", ariaLabel: label(folder) }, head, filter, none, list.el);
    const fill = () => {
      const all = itemsOf(folder);
      const words = filter.value.trim().toLowerCase();
      const some = words ? all.filter((i) => (i.kind === "folder" ? i.name : i.doc.title).toLowerCase().includes(words)) : all;
      filter.hidden = all.length <= LONG && !words;
      none.hidden = some.length > 0;
      none.textContent = words ? `Nothing here matches “${filter.value.trim()}”.` : folder ? "Nothing in this folder yet." : "No folders yet.";
      list.set(some);
    };
    filter.addEventListener("input", fill);
    filter.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && filter.value) {
        e.preventDefault();
        filter.value = "";
        fill();
      } else if (e.key === "ArrowDown" || e.key === "Enter") {
        e.preventDefault();
        list.focus();
      }
    });
    const draw = () => {
      // The heading is where a folder dragged here goes into this one, as a tab is.
      const title = h("span", { class: "desk-name", textContent: label(folder), title: folder ? written(folder) : "Every document, in every folder" });
      const parts: Node[] = [title, h("span", { class: "desk-of", textContent: countOf(folder).toLocaleString() })];
      if (folder !== NEW && folder !== OTHER) {
        const more = iconButton(ICON.more, `More actions for ${label(folder)}`, () => host.folderMenu(folder, more, () => title));
        more.classList.add("small");
        parts.push(more);
        head.dataset.folder = folder;
      }
      head.replaceChildren(...parts);
      fill();
    };
    return { folder, el: col, list, draw };
  };

  // --------------------------------------------------------- beside them

  /** A document's name to press, with its date: in a panel or a preview. */
  const line = (d: DocSummary): HTMLElement => {
    const name = h("span", { class: "desk-name", textContent: d.title });
    const b = h("button", { class: "desk-line", type: "button", title: `Open “${d.title}”` }, name, h("span", { class: "desk-of", textContent: host.date(d) }));
    b.addEventListener("click", () => host.open(d.id));
    b.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      host.documentMenu(d, { x: e.clientX, y: e.clientY }, () => name);
    });
    host.ready(b, d);
    return b;
  };

  const preview = (): HTMLElement => {
    const box = h("aside", { class: "desk-preview", ariaLabel: "Preview" });
    const d = picked === null ? undefined : docsIn(now.current).find((x) => x.id === picked);
    if (!d) {
      const newest = (now.current === OTHER ? now.others : now.docs.filter((x) => inFolder(x.id, now.current))).slice().sort((a, b) => host.when(b) - host.when(a)).slice(0, 12);
      box.append(h("div", { class: "desk-label", textContent: newest.length ? `Newest in ${label(now.current)}` : "No documents in this folder yet" }), ...newest.map(line));
      return box;
    }
    const sheet = h("div", { class: "desk-sheet", title: `Open “${d.title}”` }, thumbnail(d.head, "thumb-preview"));
    sheet.addEventListener("click", () => host.open(d.id));
    const open = h("button", { class: "primary", type: "button", textContent: "Open" });
    open.addEventListener("click", () => host.open(d.id));
    const more = iconButton(ICON.more, `More actions for ${d.title}`, () => host.documentMenu(d, more, () => title));
    const title = h("span", { class: "desk-name", textContent: d.title });
    box.append(sheet, h("div", { class: "desk-facts" }, h("div", { class: "desk-about" }, title, h("span", { class: "desk-of", textContent: host.dated(d) })), more, open));
    host.ready(sheet, d);
    return box;
  };

  // -------------------------------------------------------------- the desk

  let pageOf = "";
  const drawPage = () => {
    const at = Date.now();
    const recent = recentDocs([...now.docs, ...now.others], now.opened, RECENT);
    const busy = busyFolders(now.docs, at, BUSY, EACH);
    const onNow = host.now();
    // The same as it is: left alone, with the keyboard's place in it.
    const of = JSON.stringify([recent.map((d) => [d.id, d.title, d.kept, d.head.length, host.date(d)]), busy.map((b) => [b.path, b.thisWeek, countOf(b.path), b.newest.map((d) => [d.id, d.title, host.date(d)])]), onNow?.textContent]);
    if (of === pageOf) return;
    pageOf = of;
    if (!recent.length) {
      page.replaceChildren(h("div", { class: "empty", textContent: "No documents of your own yet. Start one with New, above." }));
      return;
    }
    const panel = (b: (typeof busy)[number]) => {
      const go = h("button", { class: "desk-panel-head", type: "button" }, h("span", { class: "desk-icon", html: ICON.folder }), h("span", { class: "desk-about" }, h("span", { class: "desk-name", textContent: written(b.path) }), h("span", { class: "desk-of", textContent: b.thisWeek ? `${b.thisWeek.toLocaleString()} changed this week` : many(countOf(b.path)) })));
      const all = h("button", { class: "text-button", type: "button", textContent: `All ${countOf(b.path).toLocaleString()}`, ariaLabel: `All ${many(countOf(b.path))} in ${written(b.path)}` });
      for (const x of [go, all]) x.addEventListener("click", () => enter(b.path));
      return h("section", { class: "desk-panel", ariaLabel: written(b.path) }, go, ...b.newest.map(line), all);
    };
    page.replaceChildren(
      h("div", { class: "desk-title" }, h("h2", { textContent: "Pick up where you left off" }), onNow),
      h("div", { class: "desk-cards" }, ...recent.map(host.card)),
      ...(busy.length ? [h("div", { class: "desk-title" }, h("h2", { textContent: "Folders you’re working in" })), h("div", { class: "desk-panels" }, ...busy.map(panel))] : []),
    );
  };

  // --------------------------------------------------------------- drawing

  /** Go from the desk into the columns: what was pressed has gone, so the
   *  keyboard goes to the last column. */
  const enter = (folder: string, doc: string | null = null) => {
    choose(folder, doc);
    columns.at(-1)?.list.focus();
  };

  let pageTop = 0;
  page.addEventListener("scroll", () => page.isConnected && !page.hidden && (pageTop = page.scrollTop), { passive: true });

  const update = (next: DeskNow) => {
    const moved = next.current !== now.current;
    now = next;
    tree = libraryTree(now.folders, now.docs);
    if (picked !== null && !docsIn(now.current).some((d) => d.id === picked)) picked = null;
    const atDesk = now.current === "";
    const wanted = columnsTo(now.current);
    // Shown first: a list that isn't on screen can't be scrolled to its row.
    el.classList.toggle("at-desk", atDesk);
    page.hidden = !atDesk;
    strip.hidden = atDesk;
    // The columns that are still wanted stay, with their place and filter.
    let same = 0;
    while (same < wanted.length && columns[same]?.folder === wanted[same]) same++;
    for (const c of columns.splice(same)) c.el.remove();
    for (const folder of wanted.slice(same)) columns.push(makeColumn(folder));
    columns.forEach((c, i) => {
      if (!c.el.isConnected || i >= same) (i ? strip : side).append(c.el);
      c.draw();
      const next = columns[i + 1];
      c.list.choose(next ? `f:${next.folder}` : picked === null ? null : `d:${picked}`, i >= same || moved);
    });
    deskButton.setAttribute("aria-current", String(atDesk));
    strip.querySelector(".desk-preview")?.remove();
    if (atDesk) {
      drawPage();
      page.scrollTop = pageTop;
    } else {
      strip.append(preview());
      // At a phone's width the first column is away: the way back.
      const toDesk = h("button", { class: "text-button", type: "button", textContent: "‹ Desk" });
      toDesk.addEventListener("click", () => choose(""));
      const up = parentOf(now.current);
      const toUp = up && now.current !== NEW && now.current !== OTHER ? h("button", { class: "text-button", type: "button", textContent: label(up) }) : null;
      toUp?.addEventListener("click", () => choose(up));
      back.replaceChildren(toDesk, ...(toUp ? [toUp] : []));
      if (moved || picked !== null) strip.scrollLeft = strip.scrollWidth;
    }
    dropTargets.accepts = (item, on) => dropPlace(item, { folder: on.dataset.folder ?? "", all: !on.dataset.folder }) !== null;
    dropTargets.drop = (item, on) => {
      const into = dropPlace(item, { folder: on.dataset.folder ?? "", all: !on.dataset.folder });
      if (into !== null) host.drop(item, into);
    };
  };

  return {
    el,
    update,
    restore: () => {
      for (const c of columns) c.list.restore();
      page.scrollTop = pageTop;
      strip.scrollLeft = strip.scrollWidth;
    },
    showIn: (d) => enter(inFolder(d.id, OTHER) ? OTHER : d.id.includes("/") ? parentOf(d.id) : NEW, d.id),
    nameFolder: (parent, ask) => {
      if (parent !== now.current) choose(parent);
      const column = columns.at(-1);
      if (!column) return;
      const spot = h("div", { class: "desk-naming" });
      column.el.querySelector(".desk-head")!.after(spot);
      const at = h("span");
      spot.append(at);
      void ask(at).finally(() => spot.remove());
    },
  };
}
