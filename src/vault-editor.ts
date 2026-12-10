import { invoke } from "@tauri-apps/api/core";
import { el, openOverlay } from "./ui";

export interface VaultNote { name: string; text: string; session: string }

/** A textarea normalises newlines. Restore the file's convention on save;
 * never silently normalise a mixed-ending note, even when editing one word. */
export function openVaultEditor(note: VaultNote) {
  const bom = note.text.startsWith("\uFEFF") ? "\uFEFF" : "";
  const endings = new Set(note.text.match(/\r\n|\r|\n/g) ?? []);
  const newline = [...endings][0] ?? "\n";
  const dialog = el("div", "dialog licences-dialog");
  const source = el("textarea", "licences-text");
  source.setAttribute("aria-label", "Vault note Markdown source");
  source.style.flex = "1";
  source.spellcheck = false;
  source.value = note.text.slice(bom.length);
  let saved = source.value;
  const unsupported = endings.size > 1 || note.text.includes("\0");
  const status = el("p", undefined, unsupported ? "Read-only: mixed line endings or binary content cannot be edited safely." : "Edit Markdown source. Save writes to the original vault note.");
  status.setAttribute("role", "status");
  const save = el("button", "primary", "Save");
  const done = el("button", "secondary", "Close");
  const discard = el("button", "secondary", "Discard changes");
  discard.hidden = true;
  const foot = el("footer", "dialog-foot");
  foot.append(save, done, discard);
  dialog.append(el("h2", undefined, note.name), source, status, foot);
  let busy = false;
  const dirty = () => source.value !== saved;
  const refresh = () => {
    source.readOnly = unsupported || busy;
    save.disabled = unsupported || busy || !dirty();
    done.disabled = busy;
  };
  const requestClose = () => {
    if (busy) return;
    if (!dirty()) return close();
    discard.hidden = false;
    status.textContent = "You have unsaved changes. Save, discard them, or keep editing.";
  };
  const keys = (e: KeyboardEvent) => {
    if (!dialog.isConnected) return;
    if (e.key === "Escape" || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s")) {
      e.preventDefault(); e.stopImmediatePropagation();
      if (e.key === "Escape") requestClose(); else save.click();
    }
  };
  const close = openOverlay(dialog, { window: { kind: "syncLocation" }, modal: true, onClose: () => {
    window.removeEventListener("keydown", keys, true);
    void invoke("close_vault_note", { session: note.session }).catch(() => {});
  } });
  window.addEventListener("keydown", keys, true);
  done.addEventListener("click", requestClose);
  discard.addEventListener("click", close);
  source.addEventListener("input", () => { discard.hidden = true; status.textContent = dirty() ? "Unsaved changes" : "No changes"; refresh(); });
  save.addEventListener("click", async () => {
    if (save.disabled) return;
    const draft = source.value;
    busy = true; discard.hidden = true; refresh();
    try {
      await invoke("save_vault_note", { session: note.session, text: bom + draft.replace(/\n/g, newline) });
      saved = draft;
      status.textContent = "Saved to the vault.";
    } catch (e) { status.textContent = `Not saved: ${String(e)} Your edits are still here.`; }
    finally { busy = false; refresh(); }
  });
  refresh(); source.focus();
}
