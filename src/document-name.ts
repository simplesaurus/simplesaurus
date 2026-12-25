// The open document's name in its bar: a button with the document's own
// menu, the same one its row in the files tree has (library-menus.ts), so
// it can be renamed, moved or trashed with the tree closed. Rename edits
// the name where it is. A file outside the library has only what can be
// done to one; a template, the guide and a guest's document have no menu,
// and their name is plain text.

import { invoke } from "@tauri-apps/api/core";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { refreshFiles, type TreeHost } from "./file-tree";
import { folderName } from "./file-tree-model";
import { documentMenu } from "./library-menus";
import { el, errorText, h, showMenu, toast, whenPointerRests, type MenuItem } from "./ui";

type At = HTMLElement | { x: number; y: number };

export interface NameOptions {
  title: string;
  /** What is done to the open document (app.ts). */
  host: TreeHost;
  /** The file's path, when it is outside the library. */
  outside: (() => string) | null;
  /** Why it can't be renamed here, if it can't. */
  renameBlocked: string | false;
  /** Something in the menu changed the document's place or syncing. */
  changed: () => void;
}

/** What the menu needs of the library, as last read for document `id`. */
interface Known {
  id: string;
  folders: string[];
  kept: string[];
  docKept: boolean;
}

export function documentName(o: NameOptions): HTMLButtonElement {
  const name = h("button", { class: "doc-name", title: "Rename, move and more", textContent: o.title });
  name.setAttribute("aria-haspopup", "menu");

  let known: Known | null = null;
  const read = async (): Promise<void> => {
    const id = o.outside ? null : o.host.openId();
    if (!id) return;
    const [folders, kept, docKept] = await Promise.all([
      invoke<string[]>("list_folders").catch(() => known?.folders ?? []),
      invoke<string[]>("kept_folders").catch(() => known?.kept ?? []),
      invoke<boolean>("doc_kept", { id }).catch(() => false),
    ]);
    if (o.host.openId() === id) known = { id, folders, kept, docKept };
  };
  // Read ahead, so the press shows the menu at once.
  whenPointerRests(name, () => void read());
  name.addEventListener("focus", () => void read());

  const rename = () => {
    const id = o.host.openId();
    if (!id || !name.isConnected || name.hidden) return;
    const was = name.textContent ?? "";
    const input = el("input", "doc-name-input");
    input.value = was;
    input.setAttribute("aria-label", "Document name");
    input.style.width = `${Math.max(180, name.offsetWidth + 24)}px`;
    name.hidden = true;
    name.before(input);
    input.focus();
    input.select();
    let finished = false;
    const finish = (save: boolean) => {
      if (finished) return;
      finished = true;
      const to = input.value.trim();
      const byKeys = document.activeElement === input;
      name.hidden = false;
      input.remove();
      // (Left for another document meanwhile: the name typed wasn't for that one.)
      if (save && to && to !== was && o.host.openId() === id) {
        // Shown at once; the document's text says the same a moment later.
        name.textContent = to;
        o.host.renameOpen(to);
      }
      if (byKeys) name.focus();
    };
    input.addEventListener("keydown", (e) => {
      e.stopPropagation();
      if (e.key === "Enter") finish(true);
      if (e.key === "Escape") finish(false);
    });
    input.addEventListener("blur", () => finish(true));
  };

  const items = (at: At): MenuItem[] => {
    if (o.outside) {
      const path = o.outside();
      const say = (e: unknown) => toast(errorText(e));
      return [
        { label: "Copy path", run: () => void navigator.clipboard.writeText(path).then(() => toast("Path copied"), say) },
        { label: "Show in file manager", run: () => void revealItemInDir(path).catch(say) },
      ];
    }
    const id = o.host.openId();
    if (!id || known?.id !== id) return [];
    const { folders, kept, docKept } = known;
    const changed = () => {
      refreshFiles();
      void read();
      o.changed();
    };
    return documentMenu(
      { id, title: name.textContent ?? "", kept: docKept },
      at,
      {
        library: () => ({ folders, kept, places: [] }),
        submenu: { kind: "documentName" },
        changed,
        open: (doc) => o.host.open(doc),
        newDocument: (folder) => o.host.newDocument(folder),
        newFolder: () => {},
        openId: () => o.host.openId(),
      },
      {
        rename,
        renameBlocked: o.renameBlocked,
        trash: () => o.host.trashOpen(),
        move: async (folder) => {
          const to = await o.host.moveOpen(folder);
          if (to) toast(`Moved to ${folderName(folder)}`);
          return to;
        },
        saved: () => o.host.saveOpen(),
      },
    );
  };

  const open = async (at: At) => {
    // (Pressed before anything was read, or just after it was renamed.)
    if (!o.outside && known?.id !== o.host.openId()) await read();
    const list = items(at);
    if (list.length && name.isConnected) showMenu({ kind: "documentName" }, at, list);
  };
  name.addEventListener("click", () => void open(name));
  name.addEventListener("contextmenu", (e) => {
    e.preventDefault();
    void open({ x: e.clientX, y: e.clientY });
  });
  return name;
}
