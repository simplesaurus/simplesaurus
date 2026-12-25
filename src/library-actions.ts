// Changes to the library's documents and folders: moving, renaming, making
// and trashing them. The home page and the files tree (file-tree.ts) both
// do these, so the rules live here once: what is asked first (the
// organisation's folder changes for everyone), what the backend is told,
// and what else follows a move (settings that name a document, the layout's
// chosen folder). Each says what went wrong in a toast and gives back null
// or false, so the caller only redraws.

import { invoke } from "@tauri-apps/api/core";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { confirm, errorText, toast } from "./ui";
import { agentName, agentToStartSoon } from "./ai-actions";
import { docMoved, settings } from "./settings";
import { send } from "./layout-driver";
import { folderPath } from "./layout/kinds";
import { isWhole, readLinked } from "./linked";

/** Today as YYYY-MM-DD in the local time zone (not UTC). */
export function localDate(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** The last part of a folder's path, its name. */
const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);

/** Is `path` (a document or a folder) in the organisation's shared folder? */
export const inShared = (path: string) => !!settings.org && (path === settings.org.folder || path.startsWith(`${settings.org.folder}/`));

/** Is `folder` the organisation's shared folder, or one holding it? Those
 *  can't be renamed, moved or deleted here: they are everyone's. */
export const holdsShared = (folder: string) => !!settings.org && (folder === settings.org.folder || settings.org.folder.startsWith(`${folder}/`));

/** Moving a document into or out of the organisation's shared folder, or
 *  trashing one in it, changes it for everyone there: asked first. */
export async function everyoneAgrees(action: "into" | "out" | "trash", title: string): Promise<boolean> {
  const org = settings.org;
  if (!org) return true;
  const say = {
    into: { title: `Share “${title}” with ${org.organisation}?`, body: `Everyone in ${org.organisation} will have it in their “${org.folder}” folder, and can work on it.`, ok: "Share it" },
    out: { title: `Take “${title}” out of ${org.organisation}'s folder?`, body: `It stays with you, but leaves everyone else's “${org.folder}” folder.`, ok: "Take it out" },
    trash: { title: `Move “${title}” to the trash for everyone?`, body: `It leaves everyone's “${org.folder}” folder. It stays in the folder's history.`, ok: "Move to trash" },
  }[action];
  return confirm({ title: say.title, body: [say.body], ok: say.ok, about: "changeForEveryone" });
}

/** Move document `id` (titled `title`) into `folder` ("" for none); its
 *  new id, or null if it stayed. */
export async function moveDocument(id: string, folder: string, title: string): Promise<string | null> {
  if (inShared(id) !== inShared(folder) && !(await everyoneAgrees(inShared(folder) ? "into" : "out", title))) return null;
  try {
    const to = await invoke<string>("move_doc", { id, folder });
    void docMoved(id, to);
    return to;
  } catch (e) {
    toast(String(e));
    return null;
  }
}

/** Move folder `path` into folder `into` ("" for the library itself); its
 *  new path, or null if it stayed. */
export async function moveFolder(path: string, into: string): Promise<string | null> {
  // Into or out of the organisation's folder changes who has everything
  // in it: asked first, as for a document.
  if (inShared(path) !== inShared(into) && !(await everyoneAgrees(inShared(into) ? "into" : "out", `${nameOf(path)} and everything in it`))) return null;
  try {
    const to = await invoke<string>("move_folder", { path, into });
    if (to === path) return null;
    void docMoved(path, to);
    // The chosen folder (or one inside it) follows the move, as a rename.
    send({ kind: "folderRenamed", from: folderPath(path), to: folderPath(to) });
    toast(into ? `Moved ${nameOf(path)} into ${nameOf(into)}` : `Moved ${nameOf(path)} out of its folder`);
    return to;
  } catch (e) {
    toast(String(e));
    return null;
  }
}

/** Give folder `path` the name `name`; its new path, or null. */
export async function renameFolder(path: string, name: string): Promise<string | null> {
  try {
    const to = await invoke<string>("rename_folder", { path, name });
    void docMoved(path, to);
    // The chosen folder (or one inside it) follows the rename.
    send({ kind: "folderRenamed", from: folderPath(path), to: folderPath(to) });
    return to;
  } catch (e) {
    toast(String(e));
    return null;
  }
}

/** Make folder `name` in `parent` ("" for the library); its path, or null. */
export async function createFolder(parent: string, name: string): Promise<string | null> {
  try {
    return await invoke<string>("create_folder", { path: parent ? `${parent}/${name}` : name });
  } catch (e) {
    toast(String(e));
    return null;
  }
}

/** Move folder `path`, holding `count` documents, to the trash, once the
 *  person agrees. True if it went. */
export async function deleteFolder(path: string, count: number): Promise<boolean> {
  const name = nameOf(path);
  const what = count ? `${name} and the ${count === 1 ? "document" : `${count} documents`} in it` : name;
  // In the organisation's folder it leaves everyone's: asked as such.
  const ok = inShared(path)
    ? await everyoneAgrees("trash", name)
    : await confirm({ title: `Delete ${name}?`, body: [`${what.charAt(0).toUpperCase()}${what.slice(1)} will move to the trash, where you can restore ${count ? "them" : "it"}.`], ok: "Delete folder", about: "deleteFolder" });
  if (!ok) return false;
  try {
    await invoke("delete_folder", { path });
    void docMoved(path, null);
    // The chosen folder went with it: the folder it was in shows.
    send({ kind: "folderGone", path: folderPath(path) });
    toast(`${name} moved to the trash`);
    return true;
  } catch (e) {
    toast(String(e));
    return false;
  }
}

/** Move document `id` to the trash (asked first in the organisation's
 *  folder). True if it went. `what` names it in the toast. */
export async function trashDocument(id: string, title: string, what = "Document"): Promise<boolean> {
  if (inShared(id) && !(await everyoneAgrees("trash", title))) return false;
  try {
    await invoke("delete_doc", { id });
  } catch (e) {
    toast(String(e));
    return false;
  }
  void docMoved(id, null);
  toast(`${what} moved to the trash`);
  return true;
}

/** Give document `id` the title `title`, which renames its file; its new
 *  id, or null. (Not for the open document: its title is in the editor.) */
export async function renameDocument(id: string, title: string): Promise<string | null> {
  try {
    const to = await invoke<string>("rename_doc", { id, title });
    void docMoved(id, to);
    return to;
  } catch (e) {
    toast(String(e));
    return null;
  }
}

/** Keep a document or folder on this computer (out of sync), or sync it again. */
export async function keepHere(path: string, folder: boolean, on: boolean): Promise<boolean> {
  try {
    await invoke("keep_here", { path, folder, on });
    const what = folder ? "folder" : "document";
    toast(on ? `Cloud sync disabled for this ${what}: it stays on this computer` : `Cloud sync enabled for this ${what}`);
    return true;
  } catch (e) {
    toast(errorText(e));
    return false;
  }
}

/** A copy of document `id` beside it, titled "… (copy)"; its id, or null. */
export async function duplicateDocument(id: string): Promise<string | null> {
  try {
    const made = await invoke<string>("duplicate_doc", { id });
    toast("Made a copy");
    return made;
  } catch (e) {
    toast(errorText(e));
    return null;
  }
}

/** Document `id` as a new template. */
export async function saveAsTemplate(id: string): Promise<boolean> {
  try {
    await invoke("create_doc", { template: id, asTemplate: true, today: localDate() });
    toast("Saved as a template");
    return true;
  } catch (e) {
    toast(errorText(e));
    return false;
  }
}

/** Where `path` (a document or folder in the library; "" for the library) is on disk. */
const onDisk = async (path: string) => {
  if (isWhole(path)) return path;
  const root = await invoke<string>("library_path");
  return path ? `${root}/${path}` : root;
};

/** Stop showing a local folder with the library. Nothing in it changes. */
export async function removeLocalFolder(folder: string) {
  try {
    await invoke("forget_synced_folder", { folder });
  } catch (e) {
    toast(errorText(e));
    return;
  }
  toast(`${nameOf(folder)} was removed from Simplesaurus. Its files are unchanged.`);
  await readLinked();
}

/** Show a document or folder in the system's file manager. */
export const showInFileManager = (path: string) =>
  void onDisk(path)
    .then(revealItemInDir)
    .catch((e) => toast(errorText(e)));

/** Put the full path of a document or folder on the clipboard. */
export const copyPath = (path: string) =>
  void onDisk(path)
    .then((full) => navigator.clipboard.writeText(full))
    .then(() => toast("Path copied"))
    .catch((e) => toast(errorText(e)));

/** A terminal in a folder (or a document's folder, the agent told which
 *  document) running the agent chosen in Settings → Agents (agent_here.rs). */
export async function startAgentHere(at: { folder: string } | { doc: string }) {
  const agent = await agentToStartSoon();
  if (!agent) return toast("No agent with the Simplesaurus skill is set up on this computer. See Settings → Agents.");
  try {
    await invoke("start_agent_here", { agent, folder: "folder" in at ? at.folder : "", doc: "doc" in at ? at.doc : null });
    toast(`${agentName(agent)} is starting in a terminal`);
  } catch (e) {
    toast(errorText(e));
  }
}
