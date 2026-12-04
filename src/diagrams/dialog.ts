// The diagram editor: pick a kind, fill in a form (or type the source),
// see the art live.

import { openOverlay, fromHtml } from "../ui";
import type { EditorView } from "@milkdown/kit/prose/view";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { KINDS, diagramWarnings, render, type DiagramKind } from "./render";
import { diagramFigure, insertDiagram, setDiagramCaption, updateDiagram, type Link } from "./plugin";
import { FORMS } from "./forms";
import { NOTHING_TO_DRAW, parseDelimited, sourceFromCells, tableLink, takesTable } from "./import-data";
import { captionWords } from "./plugin";
import { creditChart } from "./credit";

const MODE_KEY = "simplesaurus.diagramMode";
const savedMode = (): "form" | "text" => {
  try {
    return localStorage.getItem(MODE_KEY) === "text" ? "text" : "form";
  } catch {
    return "form";
  }
};

export function openDiagramEditor(view: EditorView, link: Link | null, initialKind: DiagramKind = "flow") {
  let kind: DiagramKind = link?.kind ?? initialKind;
  const sources = new Map<DiagramKind, string>(KINDS.map((k) => [k.kind, k.example]));
  if (link) sources.set(link.kind, link.source);

  const dialog = fromHtml(`
    <div class="dialog" role="dialog" aria-label="Diagram">
      <header class="dialog-head">
        <div class="kind-tabs" role="tablist"></div>
        <div class="segmented mode-switch" role="radiogroup" aria-label="Editor">
          <button role="radio" data-mode="form">Form</button><button role="radio" data-mode="text">Text</button>
        </div>
      </header>
      <p class="dialog-help"></p>
      <div class="tree-tools" hidden>
        <button class="ghost from-folder">Generate from folder…</button>
        <label>Depth <select class="tree-depth">
          <option>1</option><option>2</option><option selected>3</option><option>4</option><option>5</option><option>6</option>
        </select></label>
        <label><input type="checkbox" class="tree-hidden"> Include hidden and git-ignored files</label>
        <span class="tree-status"></span>
      </div>
      <div class="import-tools" hidden>
        <button class="ghost import-file">Import a file…</button>
        <input class="import-pick" type="file" accept=".csv,.tsv,.tab,.txt,text/csv,text/tab-separated-values,text/plain" hidden>
        <span class="import-from">
          <input class="import-link" type="url" placeholder="Or a link: a Google Sheets address, or a CSV file on the web" spellcheck="false" aria-label="Link to import data from">
          <input class="import-range" placeholder="Cells, e.g. A1:D12" spellcheck="false" aria-label="Range of cells to import (all of the sheet when empty)" title="Only for a Google Sheets link: the cells to take. Empty takes the whole tab.">
          <button class="secondary import-go">Import</button>
        </span>
        <span class="import-status" role="status"></span>
      </div>
      <div class="dialog-body">
        <div class="diagram-left">
          <div class="diagram-form"></div>
          <textarea class="diagram-src" spellcheck="false" aria-label="Diagram source"></textarea>
        </div>
        <pre class="diagram-preview" aria-label="Preview"></pre>
      </div>
      <label class="diagram-caption-field">Caption <input class="diagram-caption" placeholder="Optional: makes it a numbered figure you can refer to, e.g. How a request is served"></label>
      <footer class="dialog-foot">
        <span class="dialog-note"></span>
        <span class="spacer"></span>
        <button class="ghost cancel">Cancel</button>
        <button class="primary apply"></button>
      </footer>
    </div>`);
  const $ = <T extends HTMLElement>(sel: string) => dialog.querySelector<T>(sel)!;
  const tabs = $(".kind-tabs");
  const help = $(".dialog-help");
  const src = $<HTMLTextAreaElement>(".diagram-src");
  const preview = $(".diagram-preview");
  const note = $(".dialog-note");
  const apply = $<HTMLButtonElement>(".apply");
  const treeTools = $(".tree-tools");
  const treeStatus = $(".tree-status");
  const form = $(".diagram-form");
  let mode = savedMode();
  let lastFolder: string | null = null;

  const generateTree = async (pick: boolean) => {
    let folder = lastFolder;
    if (pick || !folder) {
      const chosen = await open({ directory: true, defaultPath: lastFolder ?? undefined, title: "Choose a folder to draw" });
      if (typeof chosen !== "string") return;
      folder = chosen;
    }
    lastFolder = folder;
    treeStatus.textContent = "Reading…";
    try {
      src.value = await invoke<string>("folder_tree", {
        path: folder,
        maxDepth: Number($<HTMLSelectElement>(".tree-depth").value),
        includeHidden: $<HTMLInputElement>(".tree-hidden").checked,
      });
      treeStatus.textContent = "";
      refresh();
      if (mode === "form") buildForm();
    } catch (e) {
      treeStatus.textContent = String(e);
    }
  };
  $(".from-folder").addEventListener("click", () => generateTree(true));
  // Changing an option re-reads the folder already chosen.
  $(".tree-depth").addEventListener("change", () => lastFolder && generateTree(false));
  $(".tree-hidden").addEventListener("change", () => lastFolder && generateTree(false));
  // Data from outside (import-data.ts): a file read here, or a link the app
  // fetches. `credited`: the link the chart's data came from, cited under
  // the chart when it is inserted.
  const importTools = $(".import-tools");
  const importStatus = $(".import-status");
  const importLink = $<HTMLInputElement>(".import-link");
  const importRange = $<HTMLInputElement>(".import-range");
  const importPick = $<HTMLInputElement>(".import-pick");
  let credited: { kind: DiagramKind; url: string } | null = null;
  // A guest's browser can't ask the app to fetch a link: a file only.
  $(".import-from").hidden = document.documentElement.classList.contains("guest");
  const said = (text: string, bad = false) => {
    importStatus.textContent = text;
    importStatus.classList.toggle("bad", bad);
  };
  const imported = (text: string, from: string, url: string | null) => {
    if (!takesTable(kind)) return;
    const source = sourceFromCells(kind, parseDelimited(text));
    if (!source) return said(NOTHING_TO_DRAW, true);
    src.value = source;
    credited = url ? { kind, url } : null;
    refresh();
    if (mode === "form") buildForm();
    const rows = source.split("\n").length - (kind === "bar" ? 0 : 1);
    said(`Imported ${rows} ${kind === "bar" ? "bar" : kind === "line" ? "series" : "row"}${rows === 1 || kind === "line" ? "" : "s"} from ${from}.${url ? " The link is cited under the chart." : ""}`);
  };
  $(".import-file").addEventListener("click", () => importPick.click());
  importPick.addEventListener("change", async () => {
    const file = importPick.files?.[0];
    importPick.value = "";
    if (file) imported(await file.text(), file.name, null);
  });
  const importFromLink = async () => {
    const at = tableLink(importLink.value, importRange.value);
    if (!at) return said("Paste a web address (https://…).", true);
    said("Fetching…");
    try {
      imported(await invoke<string>("fetch_table", { url: at.fetch, google: at.google }), at.google ? "the sheet" : "the link", at.cite);
    } catch (e) {
      said(String(e).replace(/^Error:\s*/, ""), true);
    }
  };
  $(".import-go").addEventListener("click", () => void importFromLink());
  for (const box of [importLink, importRange])
    box.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      e.preventDefault();
      void importFromLink();
    });
  apply.textContent = link ? "Update diagram" : "Insert diagram";
  if (link?.handEdited) note.textContent = "This diagram was edited by hand. Updating redraws it from the source.";

  const refresh = () => {
    sources.set(kind, src.value);
    try {
      preview.textContent = render(kind, src.value) || "Nothing to draw yet.";
      preview.classList.remove("error");
      const warnings = diagramWarnings(kind, src.value);
      note.textContent = warnings[0] ?? (link?.handEdited ? "This diagram was edited by hand. Updating redraws it from the source." : "");
    } catch (e) {
      preview.textContent = `Can't draw this yet: ${e}`;
      preview.classList.add("error");
    }
  };
  const buildForm = () =>
    FORMS[kind](form, sources.get(kind)!, (text) => {
      src.value = text;
      refresh();
    });
  const showMode = () => {
    dialog.querySelectorAll<HTMLButtonElement>(".mode-switch button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.mode === mode)));
    form.hidden = mode !== "form";
    src.hidden = mode !== "text";
    // The syntax summary only matters when typing the text.
    help.hidden = mode !== "text";
    if (mode === "form") buildForm();
  };
  dialog.querySelectorAll<HTMLButtonElement>(".mode-switch button").forEach((b) =>
    b.addEventListener("click", () => {
      mode = b.dataset.mode as "form" | "text";
      try {
        localStorage.setItem(MODE_KEY, mode);
      } catch {
        /* per-viewer preference only */
      }
      showMode();
      (mode === "text" ? src : form.querySelector<HTMLElement>("input"))?.focus();
    }),
  );
  const selectKind = (k: DiagramKind) => {
    kind = k;
    tabs.querySelectorAll("button").forEach((b) => b.setAttribute("aria-selected", String(b.dataset.kind === k)));
    help.textContent = KINDS.find((i) => i.kind === k)!.help;
    treeTools.hidden = k !== "tree";
    importTools.hidden = !takesTable(k);
    src.value = sources.get(k)!;
    refresh();
    showMode();
  };
  for (const k of KINDS) {
    const b = document.createElement("button");
    b.textContent = k.name;
    b.dataset.kind = k.kind;
    b.setAttribute("role", "tab");
    b.addEventListener("click", () => selectKind(k.kind));
    tabs.append(b);
  }

  let close = () => {};
  const captionIn = $<HTMLInputElement>(".diagram-caption");
  const existing = link ? diagramFigure(view.state.doc, link.block) : null;
  captionIn.value = existing ? captionWords(existing.caption) : "";
  const commit = () => {
    let at: number;
    if (link) {
      updateDiagram(view, link, kind, src.value);
      at = link.block;
    } else at = insertDiagram(view, kind, src.value);
    if (captionIn.value.trim() || existing) setDiagramCaption(view, at, captionIn.value);
    // Data imported from a link, for the chart being inserted: cited under it.
    if (credited && credited.kind === kind) creditChart(view, at, captionIn.value, credited.url);
    close();
  };
  src.addEventListener("input", refresh);
  src.addEventListener("keydown", (e) => {
    if (e.key === "Tab") {
      // Tabs indent (trees need them) instead of leaving the box.
      e.preventDefault();
      src.setRangeText("  ", src.selectionStart, src.selectionEnd, "end");
      refresh();
    }
  });
  dialog.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) commit();
  });
  $(".cancel").addEventListener("click", () => close());
  apply.addEventListener("click", commit);

  close = openOverlay(dialog, { window: { kind: "diagram" }, onClose: () => view.focus() });
  selectKind(kind);
  if (mode === "text") {
    src.focus();
    // A new diagram starts from an example: select it so typing replaces it.
    if (!link) src.select();
  } else form.querySelector<HTMLInputElement>("input")?.focus();
}
