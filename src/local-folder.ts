// "Add local folder…": a folder on this computer shown with the library's
// (linked.ts), its files left where they are.

import { invoke } from "@tauri-apps/api/core";
import { isLinked, linked, readLinked } from "./linked";
import { errorText, toast } from "./ui";
import { openVaultEditor, type VaultNote } from "./vault-editor";

/** Choose a note in added folder `folder`, and open it. */
export async function browseFolder(folder: string, open: (id: string) => void) {
  const note = await invoke<string | VaultNote | null>("open_synced_markdown", { folder });
  if (typeof note === "string") open(note);
  else if (note) openVaultEditor(note);
}

/** Ask for a folder, starting at `start`, and add it. `show` is given its
 *  path once its documents are listed. An Obsidian vault's aren't: a note is
 *  chosen from it, to edit as it is written, and given to `open`. */
export async function addLocalFolder(open: (id: string) => void, show: (folder: string) => void, start: string | null = null) {
  try {
    const folder = await invoke<string | null>("choose_synced_folder", { start });
    if (!folder) return;
    await readLinked();
    // (Windows gives whole paths as "\\?\C:\Uni".)
    const path = folder.startsWith("\\\\?\\") ? folder.slice(4).replaceAll("\\", "/") : folder;
    if (!isLinked(path)) return await browseFolder(folder, open);
    show(path);
    if (linked().cut) toast("This folder has more in it than Simplesaurus shows. Add the folder your notes are in instead.");
  } catch (e) {
    toast(errorText(e));
  }
}
