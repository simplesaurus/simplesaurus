// The files tree: the library's documents and folders beside the open
// document, as a code editor shows a project's files. It has a slot of its
// own (side-panel.ts "files"), so it stays open beside attachments, and
// from one document to the next; its side is a setting.
//
// It is rooted at a workspace: the whole library, or a folder. "Set as
// workspace" on a folder roots it there; on the workspace's own row,
// "Widen workspace" roots it at the folder holding it. Opening and closing
// folders never changes the workspace; opening a document from anywhere but
// the tree sets it to the document's folder. The organisation's folder is a
// folder of the library, so it shows in the library's root, marked.
//
// Only documents show (the list the home page has): never attachments,
// images or other files. Folders and documents are moved by dragging them
// onto a folder, renamed in place (F2), made and trashed from each row's
// menu (right click, or the menu key), and the arrow keys move through the
// rows as in any tree. What changes the library is in library-actions.ts,
// shared with the home page; what the rows are is file-tree-model.ts.

import { invoke } from "@tauri-apps/api/core";
import { closePanel, openPanel, panelOn } from "./side-panel";
import { onLayout } from "./layout-driver";
import { documentMenu, folderMenu, type MenuPlace } from "./library-menus";
import { syncLocations, type SyncLocation } from "./sync-locations";
import { loadFor, orElse } from "./content-driver";
import { el, errorText, placeholder, scrolling, showMenu, toast, type MenuItem } from "./ui";
import { ICON } from "./icons";
import { settings } from "./settings";
import { addLocalFolder } from "./local-folder";
import { isLinked, linked, readLinked, trail } from "./linked";
import { createFolder, deleteFolder, holdsShared, moveDocument, moveFolder, renameDocument, renameFolder, trashDocument } from "./library-actions";
import { dropFolder, folderMayGo, folderName, folderOfDoc, movedOpen, parentFolder, rowKey, rows, toReveal, within, workspaceFor, workspaceIn, type Row, type TreeDoc } from "./file-tree-model";

/** What the tree asks of the open document's screen (app.ts). */
export interface TreeHost {
  open: (id: string) => void;
  /** The open document's id, if it is one of the library's. */
  openId: () => string | null;
  /** A new document in `folder`, opened. */
  newDocument: (folder: string) => void;
  /** The open document's title is changed in its text (saving renames it). */
  renameOpen: (title: string) => void;
  /** The open document to the trash, as its ⋮ menu does. */
  trashOpen: () => void;
  /** The open document moved to `folder`, with its saves; its new id. */
  moveOpen: (folder: string) => Promise<string | null>;
  /** The open document's changes written to its file. */
  saveOpen: () => Promise<unknown>;
}
let host: TreeHost | null = null;
export const setTreeHost = (h: TreeHost) => void (host = h);

// Kept on this computer: whether the tree was open, where it is rooted,
// and its width (side-panel.ts). Which folders are open is kept only until
// the app closes: each launch starts with the folders closed but those down
// to the open document. Kept for good, every folder a document had been
// opened from stayed open, and the tree came up with all of them open.
const SHOWN = "simplesaurus.files.shown";
const WORKSPACE = "simplesaurus.files.workspace";
const WIDTH = "simplesaurus.files.width";

const stored = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const store = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* not remembered */
  }
};

let workspace = stored(WORKSPACE) ?? "";
let openFolders = new Set<string>([workspace]);
// (Where they were kept, up to 0.3.3.)
try {
  localStorage.removeItem("simplesaurus.files.open");
} catch {
  /* nothing to take away */
}
function setWorkspace(path: string) {
  workspace = path;
  openFolders.add(path);
  store(WORKSPACE, path);
}

/** For the menus, as last read: the folders kept out of sync, where
 *  folders sync, and the documents kept out of sync. */
let menuData: { kept: string[]; places: SyncLocation[]; keptDocs: Set<string> } = { kept: [], places: [], keptDocs: new Set() };

/** The library as last read: drawn at once when the tree opens again,
 *  then read afresh. */
let lists: { folders: string[]; docs: TreeDoc[] } | null = null;

/** Whether the tree was open when last left: it opens with the next document. */
export const filesWanted = () => stored(SHOWN) === "1";
export const isFilesOpen = () => !!panelOn("files", "files-panel");

/** Open or close the tree (its corner button, Ctrl+Alt+B); remembered. */
export function toggleFiles() {
  if (isFilesOpen()) {
    store(SHOWN, "0");
    closePanel("files");
  } else {
    store(SHOWN, "1");
    openFiles(true);
  }
}

/** Something changed in the library (the folder watcher, or a change made
 *  here): read it again, once things are quiet. */
let refreshTimer = 0;
export function refreshFiles() {
  clearTimeout(refreshTimer);
  refreshTimer = window.setTimeout(() => current?.reload(), 200);
}

let current: { reload: () => Promise<void>; draw: () => void; reveal: () => void } | null = null;

/** Open the tree beside the open document. `focus` puts the keyboard in it. */
export function openFiles(focus = false) {
  const p = el("aside", "files-panel");
  p.setAttribute("aria-label", "Files");
  if (!openPanel("files", p, { kind: "files" }, { onClose: () => (current = null), width: { key: WIDTH, min: 200 } })) return;

  const head = el("header", "files-head");
  const title = el("div", "files-title", "Files");
  const tools = el("div", "files-tools");
  const tool = (icon: string, label: string, run: () => void) => {
    const b = el("button", "files-tool");
    b.innerHTML = icon;
    b.title = label;
    b.setAttribute("aria-label", label);
    b.addEventListener("mousedown", (e) => e.preventDefault());
    b.addEventListener("click", run);
    tools.append(b);
    return b;
  };
  tool(ICON.newDoc, "New document in the workspace", () => host?.newDocument(workspace));
  // (In the whole library, a folder on this computer can be added too.)
  const addFolder = tool(ICON.newFolder, "Add a folder to the workspace", () => {
    if (workspace) return newFolderIn(workspace);
    showMenu({ kind: "fileTree" }, addFolder, [
      { label: "New folder", run: () => newFolderIn("") },
      { label: "Add local folder…", hint: "Its files stay where they are", run: () => void addLocalFolder((id) => host?.open(id), (folder) => void (openFolders.add(folder), reload())) },
    ]);
  });
  tool(ICON.collapse, "Close all folders", () => {
    openFolders = new Set([workspace]);
    draw();
  });
  const close = el("button", "files-tool files-close", "✕");
  close.title = "Close";
  close.setAttribute("aria-label", "Close files");
  close.addEventListener("click", toggleFiles);
  tools.append(close);
  head.append(title, tools);

  const tree = el("div", "files-tree");
  tree.setAttribute("role", "tree");
  tree.setAttribute("aria-label", "Documents and folders");
  p.append(head, tree);

  /** The row with the keyboard's focus, by key: kept from one drawing to the next. */
  let focusKey: string | null = null;
  let shown: Row[] = [];
  /** Where a drag would drop, drawn on its folder's row. */
  let dropAt: string | null = null;
  let renaming = false;

  const draw = () => {
    if (!p.isConnected || renaming) return;
    if (!lists) {
      tree.replaceChildren(placeholder("files-placeholder", [60, 80, 72, 50, 85, 66]));
      return;
    }
    workspace = workspaceIn(workspace, lists.folders);
    const visible = rows({ folders: lists.folders, docs: lists.docs, workspace, open: openFolders, shared: settings.org?.folder ?? null });
    shown = visible;
    const openId = host?.openId() ?? null;
    if (!focusKey || !shown.some((r) => rowKey(r) === focusKey)) focusKey = rowKey(shown.find((r) => r.kind === "doc" && r.id === openId) ?? visible[0]);
    const had = tree.contains(document.activeElement);
    tree.replaceChildren(...shown.map((r) => rowEl(r, openId)));
    if (had) focusRow(focusKey, false);
    title.textContent = workspace ? folderName(workspace) : "Files";
    title.title = workspace ? `Workspace: ${trail(workspace)}` : "Workspace: the whole library";
  };

  const rowEl = (r: Row, openId: string | null): HTMLElement => {
    const row = el("div", `ft-row ft-${r.kind}`);
    const key = rowKey(r);
    row.dataset.key = key;
    row.setAttribute("role", "treeitem");
    row.setAttribute("aria-level", String(r.level));
    row.tabIndex = key === focusKey ? 0 : -1;
    row.style.setProperty("--level", String(r.level - 1));
    const twisty = el("span", "ft-twisty");
    const icon = el("span", "ft-icon");
    const name = el("span", "ft-name", r.kind === "doc" ? r.title : r.name);
    if (r.kind === "doc") {
      icon.innerHTML = ICON.doc;
      row.title = r.id;
      const here = r.id === openId;
      row.setAttribute("aria-selected", String(here));
      if (here) row.setAttribute("aria-current", "page");
    } else {
      row.setAttribute("aria-expanded", String(r.open));
      twisty.innerHTML = ICON.chevron;
      if (r.kind === "folder") {
        icon.innerHTML = r.shared ? ICON.sharedFolder : linked().roots.includes(r.path) ? ICON.linkedFolder : ICON.folder;
        row.title = r.shared && settings.org ? `${r.path}: shared with everyone in ${settings.org.organisation}` : r.path;
        if (r.shared) row.classList.add("shared");
      } else {
        row.title = r.path ? `Workspace: ${trail(r.path)}. Right click to widen it.` : "Workspace: the whole library";
      }
    }
    if (dropAt === key) row.classList.add("drop-target");
    row.append(twisty, icon, name);
    return row;
  };

  /** Open a document from its row: the workspace stays as it is. */
  const openRow = (id: string) => {
    fromTree = id;
    host?.open(id);
  };

  const rowOf = (key: string | null) => shown.find((r) => rowKey(r) === key) ?? null;
  const elOf = (key: string | null) => (key ? tree.querySelector<HTMLElement>(`.ft-row[data-key="${CSS.escape(key)}"]`) : null);

  const focusRow = (key: string | null, scroll = true) => {
    const target = elOf(key);
    if (!target) return;
    for (const r of tree.querySelectorAll<HTMLElement>(".ft-row")) r.tabIndex = -1;
    target.tabIndex = 0;
    focusKey = key;
    target.focus({ preventScroll: !scroll });
    if (scroll) target.scrollIntoView({ block: "nearest" });
  };

  const toggle = (r: Row, open = !(r.kind !== "doc" && r.open)) => {
    if (r.kind === "doc") return;
    if (open) openFolders.add(r.path);
    else openFolders.delete(r.path);
    draw();
  };

  const reload = async () => {
    const [docs, folders, kept, synced] = await Promise.all([
      loadFor({ kind: "documentList" }, () => invoke<{ id: string; title: string; kept: boolean }[]>("list_docs", { templates: false })),
      loadFor({ kind: "folderList" }, () => invoke<string[]>("list_folders")),
      // For the menus: what is kept out of sync, and where folders sync.
      loadFor({ kind: "keptFolders" }, () => invoke<string[]>("kept_folders")),
      loadFor({ kind: "syncLocations" }, syncLocations),
    ]);
    menuData = { kept: orElse(kept, menuData.kept) ?? menuData.kept, places: orElse(synced, menuData.places) ?? menuData.places, keptDocs: docs.is === "ready" ? new Set(docs.value.filter((d) => d.kept).map((d) => d.id)) : menuData.keptDocs };
    if (docs.is === "dropped" || folders.is === "dropped" || !p.isConnected) return;
    if (docs.is === "failed" || folders.is === "failed") {
      if (!lists) tree.replaceChildren(el("p", "files-empty", `Couldn't read the library: ${errorText(docs.is === "failed" ? docs.error : (folders as { error: unknown }).error)}`));
      return;
    }
    const more = linked();
    lists = { folders: [...(folders.value ?? []), ...more.roots, ...more.folders], docs: [...docs.value, ...more.docs].map((d) => ({ id: d.id, title: d.title })) };
    draw();
  };

  /** Open the folders down to the open document, and show its row. */
  const reveal = () => {
    const id = host?.openId();
    if (!id) return;
    for (const f of toReveal(id, workspace)) openFolders.add(f);
    draw();
    elOf(`d:${id}`)?.scrollIntoView({ block: "nearest", behavior: scrolling() });
  };

  // ------------------------------------------------------------ the menus

  const place: MenuPlace = {
    library: () => ({ folders: lists?.folders ?? [], kept: menuData.kept, places: menuData.places }),
    submenu: { kind: "fileTree" },
    changed: () => refreshFiles(),
    open: openRow,
    newDocument: (folder) => host?.newDocument(folder),
    newFolder: (parent) => newFolderIn(parent),
    openId: () => host?.openId() ?? null,
    keys: true,
  };

  const menuFor = (r: Row, at: HTMLElement | { x: number; y: number }) => {
    const openId = host?.openId() ?? null;
    let items: MenuItem[];
    if (r.kind === "doc") {
      items = documentMenu({ id: r.id, title: r.title, kept: menuData.keptDocs.has(r.id) }, at, place, {
        rename: () => startRename(r),
        trash: () => void trash(r),
        // The open document moves and is copied with what was just typed in it.
        ...(host && r.id === openId ? { move: host.moveOpen, saved: host.saveOpen } : {}),
      });
    } else {
      const hasOpen = !!openId && r.path !== "" && within(folderOfDoc(openId), r.path);
      items = folderMenu(r.path, at, place, {
        top: r.kind === "root",
        rename: () => startRename(r),
        remove: () => void trash(r),
        removeBlocked: hasOpen ? "The open document is in it" : false,
        extra: [
          r.kind === "folder"
            ? { label: "Set as workspace", run: () => (setWorkspace(r.path), (focusKey = `r:${r.path}`), draw()) }
            : { label: r.path ? `Widen workspace to ${folderName(parentFolder(r.path))}` : "Widen workspace", disabled: r.path ? false : "It is the whole library", run: () => widen() },
          ...(r.kind === "root" && parentFolder(r.path) ? [{ label: "Workspace: the whole library", run: () => (setWorkspace(""), (focusKey = "r:"), draw()) }] : []),
        ],
      });
    }
    showMenu({ kind: "fileTree" }, at, items);
  };

  const widen = () => {
    if (!workspace) return;
    const was = workspace;
    setWorkspace(parentFolder(workspace));
    // The folder it was is open in the wider tree, so nothing seems to go.
    openFolders.add(was);
    focusKey = `r:${workspace}`;
    draw();
  };

  // ------------------------------------------------------- what changes

  const trash = async (r: Row) => {
    if (isLinked(r.kind === "doc" ? r.id : r.path)) return;
    if (r.kind === "doc") {
      if (r.id === host?.openId()) return host.trashOpen();
      if (await trashDocument(r.id, r.title)) void reload();
    } else if (r.kind === "folder") {
      const count = lists?.docs.filter((d) => within(folderOfDoc(d.id), r.path)).length ?? 0;
      if (await deleteFolder(r.path, count)) void reload();
    }
  };

  /** An input in place of a row's name; `done` gets what was typed, or
   *  null if it was left as it was. */
  const nameInPlace = (row: HTMLElement, value: string, label: string, done: (to: string | null) => Promise<void>) => {
    const nameEl = row.querySelector<HTMLElement>(".ft-name");
    if (!nameEl) return;
    renaming = true;
    const input = el("input", "ft-input");
    input.value = value;
    input.setAttribute("aria-label", label);
    nameEl.replaceWith(input);
    input.focus();
    input.select();
    let finished = false;
    const finish = async (save: boolean) => {
      if (finished) return;
      finished = true;
      const to = input.value.trim();
      renaming = false;
      if (save && to && to !== value) await done(to);
      else await done(null);
      draw();
      focusRow(focusKey, false);
    };
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") void finish(true);
      if (e.key === "Escape") void finish(false);
    });
    input.addEventListener("blur", () => void finish(true));
    input.addEventListener("click", (e) => e.stopPropagation());
  };

  const startRename = (r: Row) => {
    if (r.kind === "root" || isLinked(r.kind === "doc" ? r.id : r.path) || (r.kind === "folder" && holdsShared(r.path))) return;
    const row = elOf(rowKey(r));
    if (!row) return;
    if (r.kind === "doc") {
      nameInPlace(row, r.title, "Document name", async (to) => {
        if (to === null) return;
        if (r.id === host?.openId()) return host.renameOpen(to);
        const id = await renameDocument(r.id, to);
        if (id) {
          focusKey = `d:${id}`;
          await reload();
        }
      });
    } else {
      nameInPlace(row, r.name, "Folder name", async (to) => {
        if (to === null) return;
        const path = await renameFolder(r.path, to);
        if (!path) return;
        follow(r.path, path);
        focusKey = `f:${path}`;
        await reload();
      });
    }
  };

  /** Folder `from` is at `to` now: the open folders and the workspace follow. */
  const follow = (from: string, to: string) => {
    openFolders = movedOpen(openFolders, from, to);
    if (workspace && within(workspace, from)) setWorkspace(`${to}${workspace.slice(from.length)}`);
  };

  const newFolderIn = (parent: string) => {
    openFolders.add(parent);
    draw();
    // A row for the new folder, first in its parent, with its name to type.
    const parentRow = elOf(parent === workspace ? `r:${parent}` : `f:${parent}`);
    if (!parentRow) return;
    const level = Number(parentRow.getAttribute("aria-level")) + 1;
    const row = el("div", "ft-row ft-folder");
    row.style.setProperty("--level", String(level - 1));
    const icon = el("span", "ft-icon");
    icon.innerHTML = ICON.folder;
    row.append(el("span", "ft-twisty"), icon, el("span", "ft-name"));
    parentRow.after(row);
    nameInPlace(row, "", "New folder name", async (name) => {
      row.remove();
      if (name === null) return;
      const made = await createFolder(parent, name.replace(/\//g, "-"));
      if (!made) return;
      focusKey = `f:${made}`;
      await reload();
    });
  };

  /** Drop row `r` (being dragged) into folder `into`. */
  const drop = async (r: Row, into: string) => {
    if (r.kind === "doc") {
      if (r.folder === into) return;
      const to = r.id === host?.openId() ? await host.moveOpen(into) : await moveDocument(r.id, into, r.title);
      if (!to) return;
      toast(`Moved to ${folderName(into)}`);
      openFolders.add(into);
      focusKey = `d:${to}`;
    } else if (r.kind === "folder") {
      if (!folderMayGo(r.path, into)) return;
      const to = await moveFolder(r.path, into);
      if (!to) return;
      follow(r.path, to);
      openFolders.add(into);
      focusKey = `f:${to}`;
    }
    await reload();
  };

  // ------------------------------------------------------ mouse and keys

  tree.addEventListener("click", (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>(".ft-row");
    const r = rowOf(row?.dataset.key ?? null);
    if (!r || renaming) return;
    focusRow(rowKey(r), false);
    if (r.kind === "doc") {
      if (r.id !== host?.openId()) openRow(r.id);
    } else toggle(r);
  });
  // However a row got the focus (Tab, a click, a screen reader), the keys
  // go on from it.
  tree.addEventListener("focusin", (e) => {
    const key = (e.target as HTMLElement).closest<HTMLElement>(".ft-row")?.dataset.key;
    if (key && key !== focusKey) {
      for (const r of tree.querySelectorAll<HTMLElement>(".ft-row")) r.tabIndex = r.dataset.key === key ? 0 : -1;
      focusKey = key;
    }
  });
  tree.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    const row = (e.target as HTMLElement).closest<HTMLElement>(".ft-row");
    // Below the rows: the workspace's own menu.
    const r = rowOf(row?.dataset.key ?? null) ?? shown[0];
    if (!r || renaming) return;
    focusRow(rowKey(r), false);
    menuFor(r, { x: e.clientX, y: e.clientY });
  });
  tree.addEventListener("keydown", (e) => {
    if (renaming || e.ctrlKey || e.metaKey || e.altKey) return;
    const at = shown.findIndex((r) => rowKey(r) === focusKey);
    const r = shown[at];
    if (!r) return;
    const go = (i: number) => shown[i] && focusRow(rowKey(shown[i]));
    const parentKey = () => {
      if (r.kind === "root") return null;
      const folder = r.kind === "doc" ? r.folder : parentFolder(r.path);
      return folder === workspace ? `r:${workspace}` : `f:${folder}`;
    };
    let handled = true;
    switch (e.key) {
      case "ArrowDown":
        go(at + 1);
        break;
      case "ArrowUp":
        go(at - 1);
        break;
      case "Home":
        go(0);
        break;
      case "End":
        go(shown.length - 1);
        break;
      case "ArrowRight":
        if (r.kind !== "doc" && !r.open) toggle(r, true);
        else if (r.kind !== "doc" && (shown[at + 1]?.level ?? 0) > r.level) go(at + 1);
        break;
      case "ArrowLeft":
        if (r.kind !== "doc" && r.open) toggle(r, false);
        else focusRow(parentKey());
        break;
      case "Enter":
      case " ":
        if (r.kind === "doc") openRow(r.id);
        else toggle(r);
        break;
      case "F2":
        startRename(r);
        break;
      case "Delete":
        void trash(r);
        break;
      case "ContextMenu": {
        const box = elOf(focusKey)!.getBoundingClientRect();
        menuFor(r, { x: box.left + 24, y: box.bottom });
        break;
      }
      case "Escape":
        // Back to the text.
        (document.querySelector(".editor-root .ProseMirror") as HTMLElement | null)?.focus();
        break;
      default:
        if (e.key === "F10" && e.shiftKey) {
          const box = elOf(focusKey)!.getBoundingClientRect();
          menuFor(r, { x: box.left + 24, y: box.bottom });
        } else if (e.key.length === 1 && /\S/.test(e.key)) {
          // Typing a letter goes to the next row that starts with it.
          const k = e.key.toLowerCase();
          const label = (x: Row) => (x.kind === "doc" ? x.title : x.name).toLowerCase();
          const next = [...shown.slice(at + 1), ...shown.slice(0, at + 1)].find((x) => label(x).startsWith(k));
          if (next) focusRow(rowKey(next));
        } else handled = false;
    }
    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }
  });

  // Dragging a row onto a folder moves it there, drawn by the app (as the
  // home page's cards are: card-drag.ts says why not the browser's own).
  tree.addEventListener("pointerdown", (down) => {
    if (down.button !== 0 || down.pointerType === "touch" || renaming) return;
    const rowElem = (down.target as HTMLElement).closest<HTMLElement>(".ft-row");
    const r = rowOf(rowElem?.dataset.key ?? null);
    if (!r || r.kind === "root" || isLinked(r.kind === "doc" ? r.id : r.path) || (r.kind === "folder" && holdsShared(r.path))) return;
    let ghost: HTMLElement | null = null;
    let into: string | null = null;
    let spring = 0;
    let springKey: string | null = null;
    let scrollBy = 0;
    let frame = 0;
    const mayGo = (folder: string) => (r.kind === "doc" ? folder !== r.folder && !isLinked(folder) : folderMayGo(r.path, folder));
    const target = (x: number, y: number) => {
      const over = document.elementFromPoint(x, y)?.closest<HTMLElement>(".ft-row");
      const t = over && tree.contains(over) ? rowOf(over.dataset.key ?? null) : null;
      if (!t) return { folder: null, key: null, row: null };
      const folder = dropFolder(t);
      return { folder: mayGo(folder) ? folder : null, key: folder === workspace ? `r:${folder}` : `f:${folder}`, row: t };
    };
    const scroll = () => {
      if (!scrollBy) return void (frame = 0);
      tree.scrollTop += scrollBy;
      frame = requestAnimationFrame(scroll);
    };
    const move = (e: PointerEvent) => {
      if (!ghost) {
        if (Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < 6) return;
        ghost = el("div", "ft-ghost", r.kind === "doc" ? r.title : r.name);
        document.body.append(ghost);
        rowElem!.classList.add("dragging");
        document.body.classList.add("dragging-tree");
      }
      ghost.style.transform = `translate(${e.clientX + 12}px, ${e.clientY + 8}px)`;
      const t = target(e.clientX, e.clientY);
      into = t.folder;
      const key = t.folder === null ? null : t.key;
      if (key !== dropAt) {
        if (dropAt) elOf(dropAt)?.classList.remove("drop-target");
        dropAt = key;
        if (dropAt) elOf(dropAt)?.classList.add("drop-target");
      }
      // Held over a closed folder, it opens.
      const hover = t.row && t.row.kind === "folder" && !t.row.open ? rowKey(t.row) : null;
      if (hover !== springKey) {
        clearTimeout(spring);
        springKey = hover;
        if (hover && t.row) {
          const folderRow = t.row;
          spring = window.setTimeout(() => {
            toggle(folderRow, true);
            elOf(rowKey(r))?.classList.add("dragging");
          }, 700);
        }
      }
      // Near the top or bottom edge, the tree scrolls.
      const box = tree.getBoundingClientRect();
      scrollBy = e.clientY < box.top + 28 ? -8 : e.clientY > box.bottom - 28 ? 8 : 0;
      if (scrollBy && !frame) frame = requestAnimationFrame(scroll);
    };
    const finish = (commit: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("keydown", key, true);
      clearTimeout(spring);
      cancelAnimationFrame(frame);
      if (!ghost) return;
      ghost.remove();
      document.body.classList.remove("dragging-tree");
      if (dropAt) elOf(dropAt)?.classList.remove("drop-target");
      dropAt = null;
      elOf(rowKey(r))?.classList.remove("dragging");
      // The click that follows letting go isn't a click on a row.
      const swallow = (e: Event) => (e.stopPropagation(), e.preventDefault());
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, { capture: true }));
      if (commit && into !== null) void drop(r, into);
    };
    const up = () => finish(true);
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      finish(false);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("keydown", key, true);
  });

  current = { reload, draw, reveal };
  // (Drawn again when they come, if they changed: app.ts `onLinked`.)
  void readLinked();
  // What the window already knows, at once; then the library as it is now.
  reveal();
  if (focus) focusRow(focusKey);
  void reload().then(() => {
    reveal();
    if (focus && !tree.contains(document.activeElement)) focusRow(focusKey);
  });
}

/** The document last opened from a row of the tree, on its way to the screen. */
let fromTree: string | null = null;

// Another document came on screen (or the open one took a new name): the
// workspace is the folder it is in (workspaceFor has when it stays as it
// was), and its row is marked, and shown. However it was opened: from the
// home page, a file manager, a link or the command.
let shownDoc: string | null = null;
onLayout((now, was, by) => {
  const screen = now.screen.kind === "document" ? now.screen : null;
  const doc = screen ? String(screen.doc) : null;
  if (doc === shownDoc) return;
  shownDoc = doc;
  if ((screen?.place === "library" || screen?.place === "linked") && doc) {
    const browsed = doc === fromTree || by.kind === "documentRenamed" || (by.kind === "documentCreated" && was.screen.kind === "document");
    const to = workspaceFor(doc, workspace, browsed ? "browsed" : "opened");
    if (to !== workspace) {
      // A folder made since the library was last read is there all the same:
      // without it the tree would start from the folder above.
      if (lists) for (let f = to; f; f = parentFolder(f)) if (!lists.folders.includes(f)) lists.folders.push(f);
      setWorkspace(to);
    }
  }
  if (doc) fromTree = null;
  if (current) {
    current.reveal();
    refreshFiles();
  }
});
