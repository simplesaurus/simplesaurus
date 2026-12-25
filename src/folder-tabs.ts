import { dropTargets, makeDraggable, type Dragged } from "./card-drag";
import { el } from "./ui";
import { guestToken } from "./guest-shim";
import { layoutNow, onLayout, putLayout, send } from "./layout-driver";
import { folderPath } from "./layout/kinds";
import { initialLayout, type FolderTab } from "./layout/layout";
import { chainOf, isLinked, isWhole, linked, nameOf, parentOf, trail } from "./linked";

// Folders on the home page, as tabs along the top of the document list, the
// way tabs stick up from folders in a filing cabinet:
//
//   | All files | New | 2026 | Work | Other files |   ← the library's top-level folders
//   | All of 2026 | Jan | Feb | + |    ← shown once 2026 is chosen
//
// Each row starts with an "All" tab: every document in that folder and the
// folders inside it. Choosing a folder adds a row for the folders inside it;
// "+" at the end of the last row makes a new folder there.

// The folder chosen on the home page is the layout's tab (layout/layout.ts)
// while the home page is showing. It is kept for next time, and for coming
// back from a document, whose layout has no tab in it.
const KEY = "simplesaurus-folder";
function kept(): string {
  try {
    return localStorage.getItem(KEY) ?? "";
  } catch {
    return "";
  }
}
function keep(folder: string) {
  try {
    localStorage.setItem(KEY, folder);
  } catch {
    /* no storage */
  }
}

/** The "New" tab: documents not in any folder yet (where new ones start).
 *  Not a folder on disk: they sit at the top of the library. */
export const NEW = ":new";

/** The "Other files" tab: Markdown files outside the library that were
 *  opened with Simplesaurus (a double click, Open with), where they are.
 *  Not a folder either: the list is kept on this computer (outside.rs). */
export const OTHER = ":other";

/** A folder as written here ("" = all files, NEW, OTHER, or a path), as
 *  the layout's tab, and back. */
export const tabOf = (folder: string): FolderTab =>
  folder === "" ? { kind: "all" } : folder === NEW ? { kind: "new" } : folder === OTHER ? { kind: "other" } : { kind: "folder", path: folderPath(folder) };
export const folderOf = (tab: FolderTab): string => (tab.kind === "all" ? "" : tab.kind === "new" ? NEW : tab.kind === "other" ? OTHER : tab.path);

/** The tab the home page shows, or will when it is come back to: what an
 *  event that can end on the home page carries (layout/events.ts). */
export const homeTab = (): FolderTab => {
  const screen = layoutNow().screen;
  return screen.kind === "home" ? screen.tab : tabOf(kept());
};
/** The folder chosen on the home page ("" = all files). */
export const currentFolder = (): string => folderOf(homeTab());
/** Choose `folder` on the home page. */
export function setCurrentFolder(folder: string) {
  send({ kind: "chooseTab", tab: tabOf(folder) });
}

// The app's own window starts on the home page, on the tab chosen last
// time; whatever tab the home page moves to is kept.
if (!guestToken) putLayout(initialLayout(tabOf(kept())));
onLayout((now) => {
  if (now.screen.kind === "home") keep(folderOf(now.screen.tab));
});

/** Is this document a file outside the library? Its id is then its full
 *  path ("/home/ann/notes.md", "C:\\Users\\ann\\notes.md"); a library
 *  document's id is relative to the library. */
export const isOutside = isWhole;

/** Is document `id` in `folder` (or a folder inside it)? */
export const inFolder = (id: string, folder: string) =>
  folder === OTHER ? isOutside(id) && !isLinked(id) : isOutside(id) && !isLinked(id) ? false : folder === NEW ? !id.includes("/") : !folder || id.startsWith(`${folder}/`);

/** The folders directly inside `parent` ("" = the library). */
export function childrenOf(folders: string[], parent: string): string[] {
  return folders.filter((f) => parentOf(f) === parent);
}

export const name = nameOf;


export { parentOf };

/** Where something dropped on a tab goes: the tab's folder ("All of 2026":
 *  2026 itself; New and All files: the library itself, out of every
 *  folder); null where a tab isn't a place for it. */
export function dropPlace(item: Dragged, tab: { folder: string; all: boolean }): string | null {
  // Nothing moves between the library and a linked folder, or inside one:
  // its files are another program's to keep.
  if (tab.folder === OTHER || isLinked(tab.folder) || isLinked(item.kind === "doc" ? item.id : item.path)) return null;
  if (item.kind === "doc") {
    // (All files shows every document: it isn't a place to put one.)
    if (tab.all && !tab.folder) return null;
    return tab.folder === NEW ? "" : tab.folder;
  }
  // A folder: anywhere but New (which lists documents), itself, a folder
  // inside it, and where it already is.
  if (tab.folder === NEW) return null;
  const into = tab.folder;
  if (into === item.path || into.startsWith(`${item.path}/`) || into === parentOf(item.path)) return null;
  return into;
}

/** The rows of tabs for `current`, given every folder in the library. */
/** Sent to a row's +: ask for a new folder's name in its place. */
export const NAME_FOLDER = "name-folder";

export function folderTabs(opts: {
  folders: string[];
  current: string;
  addCloud: (anchor: HTMLElement) => void;
  /** What the first row's + offers: a new folder (`name` asks for its
   *  name in the +'s place), or one on this computer. */
  add: (anchor: HTMLElement, name: () => void) => void;
  counts: (folder: string) => number;
  choose: (folder: string) => void;
  create: (parent: string, name: string) => Promise<void>;
  /** A document or a folder dropped on a tab: move it into `into` ("" for
   *  the library itself). */
  drop: (item: Dragged, into: string) => void;
  /** Open a folder while a document is dragged over its tab (the tabs
   *  only: the dragged card stays where it is). */
  peek: (folder: string) => void;
  /** Rename or delete a folder (from its tab's menu). */
  menu: (folder: string, anchor: HTMLElement) => void;
  /** The organisation's shared folder, if there is one, and its organisation:
   *  marked as shared, and with no menu (its name is the organisation's). */
  shared?: { folder: string; organisation: string; /** For its admins: open the administration. */ administer?: () => void };
  /** Is this folder kept on this computer (itself, or by a folder it is
   *  in)? Marked, so it's plain which folders don't sync. */
  kept?: (folder: string) => boolean;
  /** The address a folder syncs with, when it isn't the library's (its
   *  own location, or that of a folder it is in). Marked. */
  place?: (folder: string) => string | undefined;
}): HTMLElement {
  const { folders, current } = opts;
  const tabOfEl = (t: HTMLElement) => ({ folder: t.dataset.folder ?? "", all: t.classList.contains("all") });
  dropTargets.accepts = (item, t) => dropPlace(item, tabOfEl(t)) !== null;
  dropTargets.drop = (item, t) => {
    const into = dropPlace(item, tabOfEl(t));
    if (into !== null) opts.drop(item, into);
  };
  dropTargets.peek = opts.peek;
  const box = el("nav", "folder-tabs");
  box.setAttribute("aria-label", "Folders");
  // The chain of chosen folders: "" then "2026" then "2026/jan"…
  const chain = [""];
  const pseudo = current === NEW || current === OTHER;
  if (!pseudo) chain.push(...chainOf(current));

  chain.forEach((parent, level) => {
    const kids = childrenOf(folders, parent);
    const last = level === chain.length - 1;
    const row = el("div", "folder-row");
    row.setAttribute("role", "tablist");
    // More tabs than fit: the row scrolls sideways with no scrollbar (one
    // would sit between the tabs and the line they stand on); the wheel
    // scrolls it (installSideScroll in ui.ts), and the chosen tab is
    // scrolled into view.
    requestAnimationFrame(() => {
      const on = row.querySelector<HTMLElement>('[aria-selected="true"]');
      if (!on || row.scrollWidth <= row.clientWidth) return;
      const left = on.offsetLeft - row.offsetLeft;
      if (left < row.scrollLeft || left + on.offsetWidth > row.scrollLeft + row.clientWidth) row.scrollLeft = left - 24;
    });
    const chosen = chain[level + 1] ?? (level === 0 && pseudo ? current : null);
    const tab = (label: string, folder: string, active: boolean, all = false) => {
      const b = el("button", `folder-tab${all ? " all" : ""}`);
      b.setAttribute("role", "tab");
      b.setAttribute("aria-selected", String(active));
      b.append(el("span", "folder-tab-name", label), el("span", "folder-tab-count", String(opts.counts(folder))));
      const shared = !all && folder === opts.shared?.folder;
      if (shared) b.classList.add("shared");
      const kept = !all && folder !== NEW && !shared && !!opts.kept?.(folder);
      if (kept) {
        b.classList.add("kept");
        const mark = el("span", "folder-tab-kept");
        mark.setAttribute("role", "img");
        mark.setAttribute("aria-label", "Not synced");
        b.querySelector(".folder-tab-name")!.before(mark);
      }
      b.title = shared ? `Shared with everyone in ${opts.shared!.organisation}` : all ? (folder ? `Everything in ${trail(folder)}, including its folders` : "Every document, in every folder") : folder === NEW ? "Documents not in a folder yet: new documents start here" : folder === OTHER ? "Markdown files outside your library that you opened with Simplesaurus. They stay where they are and have no version history." : folder;
      const outside = !all && isLinked(folder);
      if (outside && linked().roots.includes(folder)) {
        b.classList.add("linked");
        const mark = el("span", "folder-tab-linked");
        mark.setAttribute("role", "img");
        mark.setAttribute("aria-label", "Local folder");
        b.querySelector(".folder-tab-name")!.before(mark);
        b.title = `${folder}: a folder outside your library. Its documents stay where they are and have no version history.`;
      }
      if (kept) b.title = `${name(folder)}: cloud sync is disabled, so it stays on this computer`;
      const place = !all && folder !== NEW && folder !== OTHER && !shared && !kept ? opts.place?.(folder) : undefined;
      if (place) {
        b.classList.add("placed");
        const mark = el("span", "folder-tab-place");
        mark.setAttribute("role", "img");
        mark.setAttribute("aria-label", "Syncs with its own location");
        b.querySelector(".folder-tab-name")!.before(mark);
        b.title = `${name(folder)}: syncs with ${place}`;
      }
      // The organisation's tab, chosen, has its administration for admins.
      if (shared && active && opts.shared?.administer) {
        const admin = el("span", "folder-tab-more", "⋯");
        admin.title = `Administer ${opts.shared.organisation}: members, invitations, the server`;
        admin.setAttribute("role", "button");
        admin.setAttribute("aria-label", admin.title);
        admin.tabIndex = 0;
        const go = (e: Event) => {
          e.stopPropagation();
          opts.shared!.administer!();
        };
        admin.addEventListener("click", go);
        admin.addEventListener("keydown", (e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), go(e)));
        b.append(admin);
      }
      b.addEventListener("click", () => opts.choose(folder));
      // A card dragged here (card-drag.ts): dropped, it moves into this
      // folder ("All of 2026": into 2026 itself; New: out of every folder).
      // "All files" isn't a place. Held over a folder that isn't open yet,
      // the folder opens to show the ones inside it.
      b.dataset.folder = folder;
      b.dataset.spring = String(!all && !active && folder !== NEW && folder !== OTHER);
      if (!all && folder !== NEW && folder !== OTHER && !shared) {
        // Dragged onto another tab, it goes into that folder (card-drag.ts).
        if (!outside) makeDraggable(b, { kind: "folder", path: folder }, () => null);
        b.addEventListener("contextmenu", (e) => {
          e.preventDefault();
          opts.menu(folder, b);
        });
        // The chosen folder shows its menu button.
        if (active) {
          const more = el("span", "folder-tab-more", "⋯");
          more.title = outside ? `More actions for ${name(folder)}` : `Rename or delete ${name(folder)}`;
          more.setAttribute("role", "button");
          more.addEventListener("click", (e) => {
            e.stopPropagation();
            opts.menu(folder, more);
          });
          b.append(more);
        }
      }
      return b;
    };
    row.append(tab(parent ? `All of ${name(parent)}` : "All files", parent, chosen === null, true));
    if (level === 0) row.append(tab("New", NEW, chosen === NEW));
    for (const k of kids) row.append(tab(name(k), k, chosen === k));
    // Local folders that aren't there now: a press says so, and offers to
    // look again or to remove it.
    for (const f of level === 0 ? linked().missing : []) {
      const b = el("button", "folder-tab linked missing");
      const mark = el("span", "folder-tab-linked");
      b.append(mark, el("span", "folder-tab-name", name(f)), el("span", "folder-tab-count", "Not available"));
      b.title = `${f} isn't available now. Is its drive connected?`;
      b.setAttribute("aria-haspopup", "menu");
      b.addEventListener("click", () => opts.menu(f, b));
      b.addEventListener("contextmenu", (e) => (e.preventDefault(), opts.menu(f, b)));
      row.append(b);
    }
    // Files from outside the library, once there are any.
    if (level === 0 && (opts.counts(OTHER) || current === OTHER)) row.append(tab("Other files", OTHER, chosen === OTHER));
    // New folder, inside the folder the last row belongs to.
    if (last) {
      const add = el("button", "folder-tab folder-add", "+");
      add.title = parent ? `New folder in ${trail(parent)}` : "Add a folder";
      add.setAttribute("aria-label", add.title);
      const nameNew = () => {
        const input = el("input", "folder-new");
        input.placeholder = "Folder name";
        input.setAttribute("aria-label", "New folder name");
        add.replaceWith(input);
        input.focus();
        let done = false;
        const finish = async (save: boolean) => {
          if (done) return;
          done = true;
          const n = input.value.trim().replace(/\//g, "-");
          if (save && n) await opts.create(parent, n);
          else input.replaceWith(add);
        };
        input.addEventListener("keydown", (e) => {
          if (e.key === "Enter") void finish(true);
          if (e.key === "Escape") void finish(false);
        });
        input.addEventListener("blur", () => void finish(true));
      };
      // At the top there is a choice; inside a folder, only a new one.
      if (!parent) add.setAttribute("aria-haspopup", "menu");
      add.addEventListener("click", () => (parent ? nameNew() : opts.add(add, nameNew)));
      add.addEventListener(NAME_FOLDER, nameNew);
      row.append(add);
    }
    // A cloud location is the library's, whichever folder is open: always at
    // the end of the first row.
    if (level === 0) {
      const cloud = el("button", "folder-tab folder-add", "+ Cloud");
      cloud.title = "Add cloud location";
      cloud.setAttribute("aria-label", cloud.title);
      cloud.setAttribute("aria-haspopup", "menu");
      cloud.addEventListener("click", () => opts.addCloud(cloud));
      row.append(cloud);
    }
    box.append(row);
  });
  return box;
}

/** Ask for a new name in place of a label (a folder's tab, a card's title). */
export function renameInPlace(anchor: HTMLElement, current: string, label = "Folder name"): Promise<string | null> {
  return new Promise((resolve) => {
    const tab = anchor.closest<HTMLElement>(".folder-tab") ?? anchor;
    const input = el("input", "folder-new");
    input.value = current;
    input.setAttribute("aria-label", label);
    // Inside a card that opens on a press: typing and clicking here are the input's.
    for (const type of ["click", "pointerdown", "mousedown", "keydown", "dblclick"]) input.addEventListener(type, (e) => e.stopPropagation());
    tab.replaceWith(input);
    input.focus();
    input.select();
    let finished = false;
    const finish = (value: string | null) => {
      if (finished) return;
      finished = true;
      if (value === null) input.replaceWith(tab);
      resolve(value);
    };
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") finish(input.value.trim() || null);
      if (e.key === "Escape") finish(null);
    });
    input.addEventListener("blur", () => finish(input.value.trim() && input.value.trim() !== current ? input.value.trim() : null));
  });
}
