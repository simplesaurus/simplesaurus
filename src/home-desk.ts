// The home page as a desk and columns (Settings → General → Home page), for
// a library too big to look through as one list of cards:
//
//   | Desk           |  Pick up where you left off     ← until a folder is
//   | Folders you use|  four pages, then a list          chosen
//   |   Planning     |
//   | All folders    |  Clients › Acme › Reports   [Filter]
//   |   Clients      |  | Reports |  1 Findings     | the start of the
//   |   Work         |  | Notes   |  2 Budget       | one pointed at
//
// The library's own folders stay at the left. The folder looked at has the
// room, so that names can be read; the columns before it only list folders,
// and as many of them show as fit (style.css): the path above has them all.
// One press opens a document, here as everywhere.
//
// What is chosen is the home page's folder (folder-tabs.ts `currentFolder`),
// as with the tabs: "" is the desk, so coming back from a document finds the
// columns as they were left, and a new document goes in the folder looked
// at. Only the document marked is kept here.
//
// home.ts lists the library, says what each thing does (DeskHost), and draws
// search results and the trash in the desk's place. What is shown is worked
// out in home-tree.ts.

import type { DocSummary } from "./home";
import { h, iconButton, whenPointerRests } from "./ui";
import { ICON } from "./icons";
import { thumbnail } from "./thumb";
import { dropTargets, makeDraggable, type Dragged } from "./card-drag";
import { dropPlace, inFolder, name, NEW, OTHER, parentOf } from "./folder-tabs";
import { isLinked, linked, trail } from "./linked";
import { byDay, chain, libraryTree, namedInside, recentDocs, usedFolders, type Folder } from "./home-tree";
import { linesOf } from "./text-lines";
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
  /** What is minimised (settings.ts `deskSmall`), and to change it. */
  small: () => readonly string[];
  setSmall: (keys: string[]) => void;
  /** The date that goes with the chosen order: as a number, as written in
   *  a list. */
  when: (d: DocSummary) => number;
  date: (d: DocSummary) => string;
  /** When it was last opened, or else changed. */
  lastSeen: (d: DocSummary) => string;
  /** The button that says and sets the order documents are listed in. */
  sorter: () => HTMLElement;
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
  /** Open the columns at a document's folder, with it marked. */
  showIn: (d: DocSummary) => void;
  /** Type the name of a new folder in the column of `parent`. */
  nameFolder: (parent: string, ask: (label: HTMLElement) => Promise<unknown>) => void;
}

/** What a column lists: folders, then documents. "Not in a folder" and
 *  "Other files" are listed with the library's folders. `within` is the
 *  folder it was found in by the filter, when that isn't the one looked at. */
type Item = { kind: "folder"; path: string; name: string; count: number; within?: string } | { kind: "doc"; doc: DocSummary; within?: string };
const keyOf = (i: Item) => (i.kind === "folder" ? `f:${i.path}` : `d:${i.doc.id}`);

/** Documents shown as pages on the desk, and then as a list. */
const PAGES = 4;
const LISTED = 24;
/** Folders kept at hand above the library's own. */
const USED = 5;

/** The preview's name among what is minimised (no folder has it). */
const PREVIEW = ":preview";
/** Minimised things remembered: folders come and go. */
const REMEMBERED = 60;

const own = (folder: string) => folder !== NEW && folder !== OTHER;
const label = (folder: string) => (folder === "" ? "All folders" : folder === NEW ? "Not in a folder" : folder === OTHER ? "Other files" : name(folder));
const written = (folder: string) => (own(folder) ? trail(folder) : label(folder));
const many = (n: number) => `${n.toLocaleString()} document${n === 1 ? "" : "s"}`;
/** The folders from the library in to `folder`, itself included. */
const columnsTo = (folder: string) => ["", ...(own(folder) ? chain(folder) : [folder])];

interface Column {
  folder: string;
  el: HTMLElement;
  list: PickList<Item>;
  /** `last`: it is the folder looked at, and lists its documents too. */
  draw: (last: boolean) => void;
}

export function deskHome(host: DeskHost): Desk {
  let now: DeskNow = { docs: [], others: [], folders: [], current: "", opened: {} };
  let tree = new Map<string, Folder<DocSummary>>();
  /** The document marked in its column: shown there, or opened from it. */
  let picked: string | null = null;
  let columns: Column[] = [];

  const deskButton = h("button", { class: "desk-button", type: "button", html: `${ICON.desk}<span>Desk</span>` });
  deskButton.addEventListener("click", () => choose(""));
  const used = h("nav", { class: "desk-used", ariaLabel: "Folders you use" });
  const deskTop = h("div", { class: "desk-top" }, deskButton);
  const side = h("div", { class: "desk-side" }, deskTop, used);
  const crumbs = h("nav", { class: "desk-path", ariaLabel: "Folder" });
  const filter = h("input", { class: "desk-filter", type: "search" });
  const tools = h("div", { class: "desk-tools" });
  const bar = h("div", { class: "desk-bar" }, crumbs, filter, tools);
  const preview = h("aside", { class: "desk-preview", ariaLabel: "Preview" });
  const strip = h("div", { class: "desk-columns" });
  const page = h("div", { class: "desk-page" });
  const el = h("div", { class: "desk" }, side, h("div", { class: "desk-main" }, page, bar, strip));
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

  // ------------------------------------------------------- minimising them

  const isSmall = (key: string) => host.small().includes(key);
  /** Two buttons for `box`: one minimises it to a strip with its name on it,
   *  the other is that strip, and opens it again. Kept in the settings, so a
   *  column stays as it was left. */
  const foldable = (box: HTMLElement, key: string, called: string, to: "left" | "right" = "left") => {
    const set = (small: boolean) => {
      host.setSmall([...host.small().filter((k) => k !== key), ...(small ? [key] : [])].slice(-REMEMBERED));
      update(now);
      (small ? strip : fold).focus();
    };
    const fold = iconButton(to === "left" ? ICON.foldLeft : ICON.foldRight, `Minimise ${called}`, () => set(true));
    fold.classList.add("small");
    const strip = h("button", { class: "desk-strip", type: "button", title: `Show ${called}`, ariaLabel: `Show ${called}`, html: to === "left" ? ICON.foldRight : ICON.foldLeft }, h("span", { textContent: called }));
    strip.setAttribute("aria-expanded", "false");
    strip.addEventListener("click", () => set(false));
    box.append(strip);
    return fold;
  };

  // ----------------------------------------------------------- the columns

  const words = () => filter.value.trim();
  const docsIn = (folder: string) => (folder === OTHER ? now.others : (tree.get(folder === NEW ? "" : folder)?.docs ?? []));
  const countOf = (folder: string) => (own(folder) ? (tree.get(folder)?.count ?? 0) : docsIn(folder).length);
  const folderItem = (path: string): Item => ({ kind: "folder", path, name: label(path), count: countOf(path) });
  const inOrder = (docs: readonly DocSummary[]) => [...docs].sort((a, b) => host.when(b) - host.when(a) || b.modified - a.modified);

  const itemsOf = (folder: string, last: boolean): Item[] => {
    const inside = own(folder) ? (tree.get(folder)?.folders ?? []).map(folderItem) : [];
    if (folder === "") return [...inside, ...(countOf(NEW) ? [folderItem(NEW)] : []), ...(now.others.length ? [folderItem(OTHER)] : [])];
    if (!last) return inside;
    if (!words()) return [...inside, ...inOrder(docsIn(folder)).map((doc): Item => ({ kind: "doc", doc }))];
    // Filtered: from every folder inside this one too.
    if (!own(folder)) return inOrder(docsIn(folder)).filter((d) => d.title.toLowerCase().includes(words().toLowerCase())).map((doc): Item => ({ kind: "doc", doc }));
    const found = namedInside(tree, now.docs, folder, words());
    const within = (path: string) => chain(parentOf(path)).slice(chain(folder).length).map(name).join(" › ");
    return [...found.folders.map((p) => ({ ...folderItem(p), within: within(p) })), ...inOrder(found.docs).map((doc): Item => ({ kind: "doc", doc, within: within(doc.id) }))];
  };

  /** Lines for an item in a list this wide: its name on up to two, and the
   *  folder it was found in under it. What is beside the name is as wide as
   *  style.css makes it: the edges and the icon, then a date, or a number
   *  and an arrow. */
  const linesFor = (item: Item, width: number, folder: string, last: boolean) => {
    const beside = 62 + (last ? (item.kind === "doc" ? 84 : 96) : folder ? 0 : 52) + (item.kind === "folder" && own(item.path) && host.kept(item.path) ? 26 : 0);
    return linesOf(item.kind === "doc" ? item.doc.title : item.name, width - beside, 13.5, 2) + (item.within ? 1 : 0);
  };

  /** A local folder that isn't there now. */
  const missing = (path: string) => linked().missing.includes(path);

  const rowFor = (item: Item): HTMLElement => {
    const within = item.within ? h("span", { class: "desk-within", textContent: item.within }) : null;
    if (item.kind === "doc") {
      const d = item.doc;
      const row = h("div", { class: "desk-row", title: d.title }, h("span", { class: "desk-icon", html: ICON.doc }), h("span", { class: "desk-about" }, h("span", { class: "desk-name", textContent: d.title }), within), h("span", { class: "desk-of", textContent: host.date(d) }));
      host.ready(row, d);
      whenPointerRests(row, () => show(d));
      if (inFolder(d.id, "") && !isLinked(d.id)) makeDraggable(row, { kind: "doc", id: d.id }, () => null);
      return row;
    }
    const shared = own(item.path) && host.shared(item.path);
    const kept = own(item.path) && !shared && host.kept(item.path);
    if (missing(item.path)) return h("div", { class: "desk-row missing", title: `${item.path} isn't available now. Is its drive connected?` }, h("span", { class: "desk-icon", html: ICON.linkedFolder }), h("span", { class: "desk-about" }, h("span", { class: "desk-name", textContent: item.name })), h("span", { class: "desk-of", textContent: "Not available" }));
    const row = h(
      "div",
      { class: "desk-row", title: kept ? `${item.name}: cloud sync is disabled, so it stays on this computer` : shared ? `${item.name}: shared with your organisation` : `${written(item.path)}: ${many(item.count)}`, dataset: { folder: item.path } },
      h("span", { class: "desk-icon", html: own(item.path) ? (shared ? ICON.sharedFolder : linked().roots.includes(item.path) ? ICON.linkedFolder : ICON.folder) : ICON.doc }),
      h("span", { class: "desk-about" }, h("span", { class: "desk-name", textContent: item.name }), within),
      kept ? h("span", { class: "folder-tab-kept", role: "img", ariaLabel: "Not synced" }) : null,
      h("span", { class: "desk-of", textContent: item.count.toLocaleString() }),
      h("span", { class: "desk-into", html: ICON.chevron }),
    );
    if (own(item.path) && !shared && !isLinked(item.path)) makeDraggable(row, { kind: "folder", path: item.path }, () => null);
    return row;
  };

  const makeColumn = (folder: string): Column => {
    const list: PickList<Item> = pickList<Item>({
      label: label(folder),
      key: keyOf,
      row: rowFor,
      lines: (item, width) => linesFor(item, width, folder, col.classList.contains("last")),
      pick: (item) => {
        if (item.kind === "folder" && missing(item.path)) {
          const row = list.rowOf(keyOf(item));
          return row ? host.folderMenu(item.path, row, () => null) : undefined;
        }
        if (item.kind === "folder") return choose(item.path);
        // (Marked, so that coming back finds the place.)
        picked = item.doc.id;
        list.choose(keyOf(item));
        host.open(item.doc.id);
      },
      reached: (item) => item.kind === "doc" && show(item.doc),
      menu: (item, at) => {
        const shown = () => list.rowOf(keyOf(item))?.querySelector<HTMLElement>(".desk-name") ?? null;
        if (item.kind === "doc") host.documentMenu(item.doc, at, shown);
        else if (own(item.path)) host.folderMenu(item.path, at, shown);
      },
      onKey: (e, item) => {
        const here = columns.findIndex((c) => c.list === list);
        if (e.key === "ArrowRight" && item?.kind === "folder" && !missing(item.path)) {
          e.preventDefault();
          if (columns[here + 1]?.folder !== item.path) choose(item.path);
          columns.find((c) => c.folder === item.path)?.list.focus();
        } else if (e.key === "ArrowLeft" && here > 0) {
          e.preventDefault();
          const before = columns[here - 1]!;
          // One that didn't fit: looked at instead, which shows it.
          if (!before.list.el.getClientRects().length) choose(before.folder);
          before.list.focus();
        }
      },
    });
    const none = h("div", { class: "desk-none" });
    const col: HTMLElement = h("section", { class: "desk-column", ariaLabel: label(folder) }, none, list.el);
    if (!folder) {
      const title = h("span", { class: "desk-name", textContent: label(folder) });
      const more = iconButton(ICON.more, "More actions for your library", () => host.folderMenu("", more, () => title));
      deskTop.append(foldable(side, "", "All folders"));
      more.classList.add("small");
      // Something dragged here comes out of its folder.
      col.prepend(h("div", { class: "desk-head", dataset: { folder: "" } }, title, more));
    } else if (own(folder)) {
      col.prepend(h("div", { class: "desk-head", dataset: { folder } }, h("span", { class: "desk-name", textContent: label(folder), title: written(folder) }), foldable(col, folder, label(folder))));
    }
    const draw = (last: boolean) => {
      const items = itemsOf(folder, last);
      col.classList.toggle("last", last);
      // (The folder looked at is always shown whole.)
      if (folder) col.classList.toggle("is-small", !last && isSmall(folder));
      none.hidden = items.length > 0;
      none.textContent = last && words() ? `Nothing in ${label(folder)} is named “${words()}”.` : folder ? "Nothing in this folder yet." : "No folders yet.";
      list.set(items);
    };
    return { folder, el: col, list, draw };
  };

  // -------------------------------------------- the path, and what it holds

  const drawBar = () => {
    const at = now.current;
    const path = own(at) ? chain(at) : [at];
    const toDesk = h("button", { class: "desk-crumb desk-home", type: "button", textContent: "Desk" });
    toDesk.addEventListener("click", () => choose(""));
    const title = h("h2", { class: "desk-crumb", textContent: label(at), title: `${written(at)}: ${many(countOf(at))}` });
    const parts: Node[] = [toDesk];
    for (const p of path.slice(0, -1)) {
      const b = h("button", { class: "desk-crumb", type: "button", textContent: label(p), title: written(p), dataset: { folder: p } });
      b.addEventListener("click", () => enter(p));
      parts.push(b);
    }
    crumbs.replaceChildren(...[...parts, title].flatMap((c, i) => (i ? [h("span", { class: i === 1 ? "desk-into desk-home" : "desk-into", html: ICON.chevron }), c] : [c])));
    filter.placeholder = `Filter ${many(countOf(at))}`;
    filter.setAttribute("aria-label", `Filter ${label(at)} and the folders in it by name`);
    tools.replaceChildren(host.sorter());
    if (own(at)) {
      const more = iconButton(ICON.more, `More actions for ${label(at)}`, () => host.folderMenu(at, more, () => title));
      tools.append(more);
    }
  };
  const filtered = () => {
    const column = columns.at(-1);
    column?.draw(true);
    column?.list.toTop();
    showFirst();
  };
  filter.addEventListener("input", filtered);
  filter.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && filter.value) {
      e.preventDefault();
      filter.value = "";
      filtered();
    } else if (e.key === "ArrowDown" || e.key === "Enter") {
      e.preventDefault();
      columns.at(-1)?.list.focus();
    }
  });

  // ---------------------------------------------------------- the preview

  /** What the preview shows, to leave it alone while it is the same. */
  let shownOf = "";
  const previewed = h("div", { class: "desk-preview-body" });
  preview.append(previewed);
  const foldPreview = foldable(preview, PREVIEW, "Preview", "right");
  const show = (d: DocSummary | undefined) => {
    const of = d ? JSON.stringify([d.id, d.title, d.modified, d.head.length]) : "";
    if (of === shownOf) return;
    shownOf = of;
    preview.hidden = !d;
    if (!d) return previewed.replaceChildren();
    const sheet = h("div", { class: "desk-sheet", title: `Open “${d.title}”` }, thumbnail(d.head, "thumb-preview"));
    sheet.addEventListener("click", () => host.open(d.id));
    host.ready(sheet, d);
    previewed.replaceChildren(h("div", { class: "desk-previewed" }, h("span", { textContent: d.title }), foldPreview), sheet);
  };
  /** Until something is pointed at: the document marked, or the first. */
  const showFirst = () => {
    const items = itemsOf(now.current, true);
    const docs = items.flatMap((i) => (i.kind === "doc" ? [i.doc] : []));
    show(docs.find((d) => d.id === picked) ?? docs[0]);
  };

  // -------------------------------------------------------------- the desk

  const line = (d: DocSummary): HTMLElement => {
    const title = h("span", { class: "desk-name", textContent: d.title });
    const outside = inFolder(d.id, OTHER);
    const from = outside ? label(OTHER) : d.id.includes("/") ? written(parentOf(d.id)) : "";
    const b = h("button", { class: "desk-line", type: "button", title: `Open “${d.title}”${from ? `, in ${from}` : ""}` }, h("span", { class: "desk-icon", html: ICON.doc }), title, h("span", { class: "desk-within", textContent: outside || !from ? from : name(parentOf(d.id)) }), h("span", { class: "desk-of", textContent: host.lastSeen(d) }));
    b.addEventListener("click", () => host.open(d.id));
    b.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      host.documentMenu(d, { x: e.clientX, y: e.clientY }, () => title);
    });
    host.ready(b, d);
    return b;
  };

  let pageOf = "";
  const drawPage = () => {
    const recent = recentDocs([...now.docs, ...now.others], now.opened, PAGES + LISTED);
    const onNow = host.now();
    const groups = byDay(recent.slice(PAGES), now.opened, Date.now());
    // The same as it is: left alone, with the keyboard's place in it.
    const of = JSON.stringify([recent.map((d) => [d.id, d.title, d.kept, d.head.length, host.lastSeen(d)]), groups.map((g) => [g.name, g.docs.length]), onNow?.textContent]);
    if (of === pageOf) return;
    pageOf = of;
    if (!recent.length) {
      page.replaceChildren(h("div", { class: "empty", textContent: "No documents of your own yet. Start one with New, above." }));
      return;
    }
    page.replaceChildren(
      h("div", { class: "desk-title" }, h("h2", { textContent: "Pick up where you left off" }), onNow),
      h("div", { class: "desk-cards" }, ...recent.slice(0, PAGES).map(host.card)),
      ...groups.map((g) => h("section", { class: "desk-group", ariaLabel: g.name }, h("h3", { textContent: g.name }), ...g.docs.map(line))),
    );
  };

  /** The folders gone to most, a press away from anywhere. */
  let usedOf = "";
  const drawUsed = () => {
    const paths = usedFolders(now.docs, now.opened, Date.now(), USED).filter((p) => tree.has(p));
    const of = JSON.stringify([paths, now.current]);
    if (of === usedOf) return;
    usedOf = of;
    used.hidden = !paths.length;
    used.replaceChildren(
      h("div", { class: "desk-head", textContent: "Folders you use" }),
      ...paths.map((p) => {
        const title = h("span", { class: "desk-name", textContent: name(p) });
        const b = h("button", { class: "desk-row", type: "button", title: written(p), dataset: { folder: p } }, h("span", { class: "desk-icon", html: ICON.folder }), title);
        b.setAttribute("aria-current", String(p === now.current));
        b.addEventListener("click", () => choose(p));
        b.addEventListener("contextmenu", (e) => {
          e.preventDefault();
          host.folderMenu(p, { x: e.clientX, y: e.clientY }, () => title);
        });
        return b;
      }),
    );
  };

  // --------------------------------------------------------------- drawing

  /** Go into the columns from something that goes away with the press: the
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
    if (moved) filter.value = "";
    if (picked !== null && !(own(now.current) ? now.docs : docsIn(now.current)).some((d) => d.id === picked)) picked = null;
    const atDesk = now.current === "";
    const wanted = columnsTo(now.current);
    // Shown first: a list that isn't on screen can't be scrolled to its row.
    el.classList.toggle("at-desk", atDesk);
    page.hidden = !atDesk;
    bar.hidden = strip.hidden = atDesk;
    // The columns that are still wanted stay, with their place.
    let same = 0;
    while (same < wanted.length && columns[same]?.folder === wanted[same]) same++;
    for (const c of columns.splice(same)) c.el.remove();
    for (const folder of wanted.slice(same)) columns.push(makeColumn(folder));
    if (!atDesk && !preview.isConnected) strip.append(preview);
    columns.forEach((c, i) => {
      if (i === 0) {
        if (c.el.parentElement !== side) side.append(c.el);
      } else if (c.el.parentElement !== strip) strip.insertBefore(c.el, preview);
      c.draw(i > 0 && i === columns.length - 1);
      const next = columns[i + 1];
      c.list.choose(next ? `f:${next.folder}` : picked === null ? null : `d:${picked}`, i >= same || moved);
    });
    side.classList.toggle("is-small", isSmall(""));
    preview.classList.toggle("is-small", isSmall(PREVIEW));
    deskButton.setAttribute("aria-current", String(atDesk));
    drawUsed();
    if (atDesk) {
      drawPage();
      page.scrollTop = pageTop;
    } else {
      drawBar();
      showFirst();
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
    },
    showIn: (d) => enter(inFolder(d.id, OTHER) ? OTHER : d.id.includes("/") ? parentOf(d.id) : NEW, d.id),
    nameFolder: (parent, ask) => {
      if (parent !== now.current) choose(parent);
      const column = columns.at(-1);
      if (!column) return;
      const spot = h("div", { class: "desk-naming" });
      column.list.el.before(spot);
      const at = h("span");
      spot.append(at);
      void ask(at).finally(() => spot.remove());
    },
  };
}
