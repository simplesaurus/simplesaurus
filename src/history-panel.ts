// Version history, beside the document: the versions Simplesaurus committed
// (history.rs), what changed since each, and Restore.

import { takeAhead } from "./ahead";
import { invoke } from "@tauri-apps/api/core";
import { closePanel, openPanel, panelOn } from "./side-panel";
import { el, errorText, placeholder } from "./ui";
import { loadFor } from "./content-driver";
import { docId } from "./layout/kinds";

export interface Version {
  id: string;
  time: number;
  summary: string;
  author: string;
  path: string;
  agent: boolean;
}


/** Lines that read as text: hidden comments (diagram sources, guidance,
 *  review markers' bodies) aren't what a person compares. */
const visible = (md: string) =>
  md
    .replace(/<!--[\s\S]*?-->/g, "")
    .split("\n")
    .map((l) => l.trimEnd());

export type DiffLine = { kind: "same" | "added" | "removed"; text: string };

/** Line differences from `before` to `after` (longest common subsequence). */
export function diffLines(before: string[], after: string[]): DiffLine[] {
  const n = before.length;
  const m = after.length;
  // Lengths of common subsequences from each position, built backwards.
  const lcs: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) lcs[i][j] = before[i] === after[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (before[i] === after[j]) {
      out.push({ kind: "same", text: before[i] });
      i++;
      j++;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) out.push({ kind: "removed", text: before[i++] });
    else out.push({ kind: "added", text: after[j++] });
  }
  while (i < n) out.push({ kind: "removed", text: before[i++] });
  while (j < m) out.push({ kind: "added", text: after[j++] });
  return out;
}

const when = (ms: number) => {
  const d = new Date(ms);
  const today = new Date();
  const time = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (d.toDateString() === today.toDateString()) return `Today, ${time}`;
  const y = new Date(today);
  y.setDate(today.getDate() - 1);
  if (d.toDateString() === y.toDateString()) return `Yesterday, ${time}`;
  return `${d.toLocaleDateString([], { day: "numeric", month: "short", ...(d.getFullYear() !== today.getFullYear() ? { year: "numeric" } : {}) })}, ${time}`;
};

let panel: HTMLElement | null = null;

export function closeHistoryPanel() {
  if (panel && panelOn("right") === panel) closePanel("right");
}

/** Open the history of document `id`. `current()` is its text now;
 *  `restore(text, label)` puts an old version back; `save()` writes what
 *  hasn't been saved yet (the panel shows at once, and lists the versions
 *  once that's done). */
export async function openHistoryPanel(id: string, current: () => string, restore: (text: string, label: string) => void, save: () => Promise<void>) {
  const p = el("aside", "source-panel history-panel");
  if (!openPanel("right", p, { kind: "history" }, { onClose: () => (panel = null), width: { key: "simplesaurus.history.width", min: 300 } })) return;
  panel = p;

  const head = el("header", "source-head");
  const titles = el("div", "source-titles");
  titles.append(el("div", "source-title", "Version history"), el("div", "source-where", "Saved automatically as you work"));
  const close = el("button", "source-icon");
  close.innerHTML = `<svg viewBox="0 0 16 16" width="14" height="14"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`;
  close.title = "Close";
  close.addEventListener("click", closeHistoryPanel);
  head.append(titles, close);
  const list = el("div", "history-list");
  const view = el("div", "history-view");
  p.append(head, list, view);
  const loading = placeholder("history-loading", [72, 40, 0, 72, 40, 0, 72, 40]);
  list.append(loading);

  // Anything not yet in history goes in first, so the list is current.
  await save();
  const kept = await invoke<string | null>("history_commit").catch(() => "unknown");
  // The list read when the pointer rested on the menu (ahead.ts) is the
  // list still, unless a version was kept just now.
  const read = () => invoke<Version[]>("history_versions", { id });
  const ahead = takeAhead("history", id, read);
  const got = await loadFor({ kind: "history", doc: docId(id) }, () => (kept === null ? ahead : null) ?? read());
  // The panel closed, or the document was left, before the list arrived.
  if (got.is === "dropped" || panel !== p) return;
  if (got.is === "failed") view.textContent = String(got.error);
  const versions = got.is === "ready" ? got.value : [];
  loading.remove();
  if (!versions.length) {
    list.append(el("p", "history-empty", "No versions yet. Simplesaurus saves one a minute after you stop typing, and when you close the document."));
    return;
  }

  const show = async (v: Version, row: HTMLElement, latest: boolean) => {
    list.querySelectorAll(".history-row").forEach((r) => r.classList.toggle("active", r === row));
    view.replaceChildren(el("div", "source-loading", "Loading…"));
    const old = await invoke<string>("history_read", { version: v.id, path: v.path }).catch((e) => ({ failed: errorText(e) }));
    if (panel !== p) return;
    // Not readable: say so, with nothing to restore.
    if (typeof old !== "string") {
      view.replaceChildren(el("p", "history-empty", `Couldn't read this version: ${old.failed} Try another version.`));
      return;
    }
    const lines = diffLines(visible(old), visible(current()));
    const changed = lines.filter((l) => l.kind !== "same").length;
    const bar = el("div", "history-bar");
    bar.append(el("span", "history-legend", latest && !changed ? "This is the document as it is now." : changed ? "Green: added since this version · Red: gone since" : "No changes since this version."));
    if (changed) {
      const btn = el("button", "history-restore", "Restore this version");
      btn.addEventListener("click", () => restore(old, when(v.time)));
      bar.append(btn);
    }
    const diff = el("div", "history-diff");
    // Long runs of unchanged lines fold away, keeping two lines of context.
    let run: DiffLine[] = [];
    const flush = (end: boolean) => {
      const keep = 2;
      if (run.length > keep * 2 + 1) {
        const head = diff.childElementCount ? run.slice(0, keep) : [];
        const tail = end ? [] : run.slice(-keep);
        for (const l of head) diff.append(line(l));
        const fold = el("button", "history-fold", `${run.length - head.length - tail.length} unchanged lines`);
        const hidden = run.slice(head.length, run.length - tail.length);
        fold.addEventListener("click", () => fold.replaceWith(...hidden.map(line)));
        diff.append(fold);
        for (const l of tail) diff.append(line(l));
      } else for (const l of run) diff.append(line(l));
      run = [];
    };
    const line = (l: DiffLine) => el("div", `history-line ${l.kind}`, l.text || " ");
    for (const l of lines) {
      if (l.kind === "same") run.push(l);
      else {
        flush(false);
        diff.append(line(l));
      }
    }
    flush(true);
    view.replaceChildren(bar, diff);
  };

  versions.forEach((v, i) => {
    const row = el("button", "history-row");
    const top = el("div", "history-when", i === 0 ? `${when(v.time)} · latest` : when(v.time));
    const what = el("div", "history-what", v.summary);
    const who = el("div", "history-who", v.author + (v.agent ? " · with an agent" : ""));
    row.append(top, what, who);
    row.addEventListener("click", () => void show(v, row, i === 0));
    list.append(row);
  });
  void show(versions[Math.min(1, versions.length - 1)], list.children[Math.min(1, versions.length - 1)] as HTMLElement, versions.length === 1);
}
