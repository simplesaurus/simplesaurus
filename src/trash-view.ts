// The trash, opened from the small bin at the bottom of the home page. It
// isn't one of the folder tabs: what is deleted is out of the way, and from
// here it can be put back or deleted for good.

import { invoke } from "@tauri-apps/api/core";
import { thumbnail } from "./thumb";
import { el, confirm, toast, errorText } from "./ui";
import { loadFor, orElse } from "./content-driver";

export interface TrashItem {
  name: string;
  original: string;
  folder: boolean;
  deleted: number;
  title: string;
  head: string;
  documents: number;
}

export const BIN_ICON = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 7h15M9.5 7V5h5v2M6.5 7l1 12.5h9L17.5 7M10 10.5v6M14 10.5v6"/></svg>`;
const FOLDER_ICON = `<svg viewBox="0 0 24 24" width="44" height="44" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M3.5 6.5a1 1 0 0 1 1-1h5l2 2h8a1 1 0 0 1 1 1v9.5a1 1 0 0 1-1 1h-15a1 1 0 0 1-1-1z"/></svg>`;


const when = (ms: number) => {
  const d = new Date(ms);
  const days = Math.floor((Date.now() - ms) / 86400000);
  if (days < 1 && d.getDate() === new Date().getDate()) return `today, ${d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`;
  return d.toLocaleDateString([], { day: "numeric", month: "short", ...(d.getFullYear() !== new Date().getFullYear() ? { year: "numeric" } : {}) });
};

/** Where an item was: "2026 › jan", "Templates", or the top of the library. */
const whereFrom = (i: TrashItem) => {
  const at = i.original.includes("/") ? i.original.slice(0, i.original.lastIndexOf("/")) : "";
  return at ? at.split("/").join(" › ") : "the top of the library";
};

/** Draw the trash into `box`; `back` returns to the documents, `toast` says what happened. */
export async function showTrash(box: HTMLElement, back: () => void) {
  const items = orElse(await loadFor({ kind: "trashList" }, () => invoke<TrashItem[]>("list_trash")), [] as TrashItem[]);
  // The home page was left before the list arrived: nothing to draw.
  if (!items) return;
  const head = el("div", "recent-head trash-head");
  const backBtn = el("button", "text-button", "← Documents");
  backBtn.addEventListener("click", back);
  const title = el("h2", undefined, "Trash");
  const empty = el("button", "text-button danger-text", "Empty trash");
  empty.hidden = !items.length;
  empty.addEventListener("click", async () => {
    const ok = await confirm({ title: "Empty the trash?", body: [`The ${items.length === 1 ? "item" : `${items.length} items`} in the trash will be deleted for good. This can't be undone.`], ok: "Delete for good", about: "emptyTrash" });
    if (!ok) return;
    try {
      await invoke("empty_trash");
      toast("Trash emptied");
    } catch (e) {
      toast(`Couldn't empty the trash: ${errorText(e)}`);
    }
    void showTrash(box, back);
  });
  head.append(backBtn, title, el("span", "spacer"), empty);
  const note = el("p", "trash-note", items.length ? "Deleted documents and folders wait here. Restore puts one back where it was." : "The trash is empty.");
  const grid = el("div", "doc-grid");
  for (const i of items) {
    const card = el("article", "doc-card trash-card");
    const pic = i.folder ? el("div", "thumb trash-folder") : thumbnail(i.head);
    if (i.folder) pic.innerHTML = FOLDER_ICON;
    const meta = el("div", "doc-meta");
    meta.append(
      el("div", "doc-title", i.folder ? `${i.title} (folder${i.documents ? `, ${i.documents} document${i.documents === 1 ? "" : "s"}` : ""})` : i.title),
      el("div", "trash-from", `From ${whereFrom(i)} · deleted ${when(i.deleted)}`),
    );
    const actions = el("div", "trash-actions");
    const restore = el("button", "text-button", "Restore");
    restore.addEventListener("click", async () => {
      try {
        const to = await invoke<string>("restore_trash", { name: i.name });
        toast(`${i.title} restored${to.includes("/") ? ` to ${to.slice(0, to.lastIndexOf("/")).split("/").join(" › ")}` : ""}`);
      } catch (e) {
        toast(`Couldn't restore it: ${errorText(e)}`);
      }
      void showTrash(box, back);
    });
    const purge = el("button", "text-button danger-text", "Delete for good");
    purge.addEventListener("click", async () => {
      const ok = await confirm({ title: `Delete ${i.title} for good?`, body: [i.folder && i.documents ? `The folder and the ${i.documents === 1 ? "document" : `${i.documents} documents`} in it will be gone. This can't be undone.` : "It will be gone. This can't be undone."], ok: "Delete for good", about: "deleteForGood" });
      if (!ok) return;
      await invoke("purge_trash", { name: i.name }).catch((e) => toast(`Couldn't delete it: ${errorText(e)}`));
      void showTrash(box, back);
    });
    actions.append(restore, purge);
    meta.append(actions);
    card.append(pic, meta);
    grid.append(card);
  }
  box.replaceChildren(head, note, grid);
}
