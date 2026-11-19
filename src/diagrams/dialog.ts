// The diagram editor: pick a kind, fill in a form (or type the source),
// see the art live.

import type { EditorView } from "@milkdown/kit/prose/view";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { KINDS, diagramWarnings, render, type DiagramKind } from "./render";
import { diagramFigure, insertDiagram, setDiagramCaption, updateDiagram, type Link } from "./plugin";
import { FORMS } from "./forms";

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

  const overlay = document.createElement("div");
  overlay.className = "dialog-overlay";
  overlay.innerHTML = `
    <div class="dialog" role="dialog" aria-label="Diagram">
      <header class="dialog-head">
        <div class="kind-tabs" role="tablist"></div>
        <div class="segmented mode-switch" role="radiogroup" aria-label="Editor">
          <button role="radio" data-mode="form">Form</button><button role="radio" data-mode="text">Text</button>
        </div>
      </header>
      <p class="dialog-help"></p>
      <div class="tree-tools" hidden>
        <button class="ghost from-folder">📁 Generate from folder…</button>
        <label>Depth <select class="tree-depth">
          <option>1</option><option>2</option><option selected>3</option><option>4</option><option>5</option><option>6</option>
        </select></label>
        <label><input type="checkbox" class="tree-hidden"> Include hidden and git-ignored files</label>
        <span class="tree-status"></span>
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
    </div>`;
  const $ = <T extends HTMLElement>(sel: string) => overlay.querySelector<T>(sel)!;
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
    overlay.querySelectorAll<HTMLButtonElement>(".mode-switch button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.mode === mode)));
    form.hidden = mode !== "form";
    src.hidden = mode !== "text";
    // The syntax summary only matters when typing the text.
    help.hidden = mode !== "text";
    if (mode === "form") buildForm();
  };
  overlay.querySelectorAll<HTMLButtonElement>(".mode-switch button").forEach((b) =>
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

  const close = () => {
    overlay.remove();
    view.focus();
  };
  const captionIn = $<HTMLInputElement>(".diagram-caption");
  const existing = link ? diagramFigure(view.state.doc, link.block) : null;
  captionIn.value = existing ? existing.caption.replace(/\.$/, "") : "";
  const commit = () => {
    let at: number;
    if (link) {
      updateDiagram(view, link, kind, src.value);
      at = link.block;
    } else at = insertDiagram(view, kind, src.value);
    if (captionIn.value.trim() || existing) setDiagramCaption(view, at, captionIn.value);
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
  overlay.addEventListener("keydown", (e) => {
    if (e.key === "Escape") close();
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) commit();
  });
  overlay.addEventListener("mousedown", (e) => e.target === overlay && close());
  $(".cancel").addEventListener("click", close);
  apply.addEventListener("click", commit);

  document.body.append(overlay);
  selectKind(kind);
  if (mode === "text") {
    src.focus();
    // A new diagram starts from an example: select it so typing replaces it.
    if (!link) src.select();
  } else form.querySelector<HTMLInputElement>("input")?.focus();
}
