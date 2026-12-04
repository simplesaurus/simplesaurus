// The conflict editor: where two people changed the same lines of a
// document while apart (a sync, or coming back to a shared document after
// editing offline), the merge kept this side's text with the other side's
// as suggestions, and recorded each clash (src-tauri/src/conflicts.rs).
// Here each clash is shown side by side (before, yours, theirs) to keep
// yours, theirs, both, or an edit of your own; the choice replaces what the
// merge wrote there.

import { invoke } from "@tauri-apps/api/core";
import { confirm, el, onPress, openOverlay } from "./ui";
import { reviewIn, smallestChanges } from "./review/file-form";

export interface Clash {
  base: string;
  ours: string;
  theirs: string;
  /** What the merge wrote in the document there. */
  merged: string;
}

export interface ConflictRecord {
  path: string;
  from: string;
  at: number;
  clashes: Clash[];
}

/** `text` with the clash's merged lines replaced by `choice`; null when the
 *  document no longer holds them (dealt with by hand since). */
export function resolveText(text: string, clash: Clash, choice: string): string | null {
  // The file has suggestions as quotes (review/file-form.ts): read in the
  // inline form the merge wrote, each replacement as its smallest change.
  text = smallestChanges(reviewIn(text));
  const crlf = text.includes("\r\n");
  const merged = smallestChanges(crlf ? clash.merged.replace(/\n/g, "\r\n") : clash.merged);
  // The editor writes an invisible U+200B before a marker that begins a
  // block (review/model.ts `marker`), which the merge's text doesn't have:
  // a suggestion at the start of a line (a paragraph deleted here and
  // edited there) is found with or without it, and it goes with the rest.
  const found = new RegExp(merged.split("<!--").map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\u200B?<!--")).exec(text);
  if (!found) return null;
  const put = crlf ? choice.replace(/\r?\n/g, "\r\n") : choice;
  return text.slice(0, found.index) + put + text.slice(found.index + found[0].length);
}

/** The clashes still waiting in a document whose text is `text`. */
export const waiting = (rec: ConflictRecord, text: string) => rec.clashes.filter((c) => resolveText(text, c, c.ours) !== null);

/** A document's clashes still waiting; a record whose clashes have all been
 *  dealt with (by hand) is cleared. `text` gives the document's text, or
 *  null when it has closed meanwhile (then nothing is cleared). */
export async function clashesIn(path: string, text: () => string | null): Promise<ConflictRecord | null> {
  const rec = await invoke<ConflictRecord | null>("conflict_get", { path }).catch(() => null);
  if (!rec) return null;
  // (The document's text only when there's a record: in a long one, making
  // it takes a moment, on every opening otherwise.)
  const now = text();
  if (now === null) return null;
  const left = waiting(rec, now);
  if (!left.length) {
    await invoke("conflict_clear", { path }).catch(() => {});
    return null;
  }
  return { ...rec, clashes: left };
}

const who = (rec: ConflictRecord) => rec.from || "Someone else";
const places = (n: number) => (n === 1 ? "one place" : `${n} places`);

/** The bar above a document with clashes waiting. */
export function conflictBar(rec: ConflictRecord, resolve: () => void): HTMLElement {
  const bar = el("div", "conflict-bar");
  bar.setAttribute("role", "status");
  const go = el("button", "secondary", "Resolve…");
  onPress(go, resolve);
  bar.append(el("span", undefined, `${who(rec)}'s changes overlap yours in ${places(rec.clashes.length)}. Theirs show as suggestions until you choose.`), go);
  return bar;
}

/** The conflict editor for `rec`. `text` reads the document as it is now;
 *  `apply` puts new text in its place. `done` runs once every clash is dealt
 *  with. */
export function openConflictEditor(rec: ConflictRecord, o: { text: () => Promise<string>; apply: (text: string) => Promise<void>; done: () => void }) {
  const dialog = el("div", "dialog conflict-dialog");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-label", "Resolve changes");
  const head = el("div", "admin-head");
  const closeBtn = el("button", "ghost", "Close");
  head.append(el("h2", undefined, `${who(rec)}'s changes and yours`), closeBtn);
  const list = el("div", "conflict-list");
  dialog.append(head, el("p", "admin-note", `You both changed ${places(rec.clashes.length)}. For each, keep yours, theirs, both, or write what it should say.`), list);
  const close = openOverlay(dialog, { window: { kind: "conflicts" } });
  onPress(closeBtn, () => close());

  let left = rec.clashes.length;
  const handled = () => {
    if (--left > 0) return;
    void invoke("conflict_clear", { path: rec.path }).catch(() => {});
    o.done();
    close();
  };

  rec.clashes.forEach((clash, i) => {
    const card = el("section", "conflict-card");
    const side = (label: string, text: string, cls: string) => {
      const col = el("div", `conflict-side ${cls}`);
      col.append(el("div", "conflict-label", label), el("pre", "conflict-text", text || "(nothing)"));
      return col;
    };
    const sides = el("div", "conflict-sides");
    sides.append(side("Before", clash.base, "base"), side("Yours", clash.ours, "ours"), side(`${who(rec)}'s`, clash.theirs, "theirs"));
    const actions = el("div", "dialog-actions conflict-actions");
    const settle = async (choice: string, said: string) => {
      const now = await o.text();
      const next = resolveText(now, clash, choice);
      if (next === null) card.replaceChildren(el("p", "admin-note", `Place ${i + 1}: changed since in the document, so it's left as it is.`));
      else {
        await o.apply(next);
        card.replaceChildren(el("p", "admin-note", `Place ${i + 1}: ${said}.`));
      }
      card.classList.add("settled");
      handled();
    };
    const button = (label: string, cls: string, run: () => unknown) => {
      const b = el("button", cls, label);
      onPress(b, run);
      actions.append(b);
    };
    button("Keep mine", "secondary", () => settle(clash.ours, "kept yours"));
    button(`Keep ${who(rec)}'s`, "secondary", () => settle(clash.theirs, `kept ${who(rec)}'s`));
    button("Keep both", "secondary", () => settle([clash.ours, clash.theirs].filter(Boolean).join("\n"), "kept both"));
    button("Edit…", "text-button", () => {
      const area = el("textarea", "conflict-edit");
      area.value = clash.ours;
      area.rows = Math.min(12, Math.max(3, clash.ours.split("\n").length + 1));
      const use = el("button", "primary", "Use this");
      onPress(use, async () => {
        if (!area.value.trim() && !(await confirm({ title: "Remove this part?", body: ["The text there will be empty."], ok: "Remove it", about: "removeConflictPart" }))) return;
        await settle(area.value, "used your edit");
      });
      actions.replaceChildren(use);
      card.insertBefore(area, actions);
      area.focus();
    });
    card.append(el("div", "conflict-title", `Place ${i + 1}`), sides, actions);
    list.append(card);
  });
}
