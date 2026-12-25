// The Drawing window: paper to draw a diagram on by hand (ink-board.ts has
// the paper), its name, and the pens. A drawing goes in the document as a
// diagram of its own kind (ink.ts), its name as its caption, so it is a
// numbered figure like any other. Handwriting is the same on ruled lines,
// with no name and no caption.

import type { EditorView } from "@milkdown/kit/prose/view";
import { settings, update } from "../settings";
import { el, fromHtml, openOverlay } from "../ui";
import { captionWords, diagramFigure, insertDiagram, setDiagramCaption, updateDiagram, type Link } from "./plugin";
import { cropInk, darkInk, emptyInk, lightInk, readInk, writeInk, type Ink } from "./ink";
import { inkBoard, type BoardTool } from "./ink-board";

const PEN_COLOURS = ["black", "blue", "red", "green", "orange", "purple", "grey"];
const HIGHLIGHTER_COLOURS = ["yellow", "green", "blue", "red", "orange", "purple"];
const WIDTHS: Record<"pen" | "highlighter", [string, number][]> = {
  pen: [["Thin", 3], ["Medium", 5], ["Thick", 9]],
  highlighter: [["Thin", 20], ["Medium", 32], ["Thick", 48]],
};
/** On handwriting's sheet, which is shown smaller. */
const WRITING_WIDTHS: typeof WIDTHS = {
  pen: [["Thin", 7], ["Medium", 10], ["Thick", 16]],
  highlighter: [["Thin", 60], ["Medium", 90], ["Thick", 120]],
};

/** What each colour is in the window's theme. */
export const themeInk = (name: string) => (document.documentElement.dataset.theme === "dark" ? darkInk(name) : lightInk(name));

/** Drawings closed without being put in the document, by what they were
 *  opened from: opened again, they are as they were left. */
const drafts = new Map<string, string>();
const HANDWRITING = "handwriting";

export function openDrawingEditor(view: EditorView, link: Link | null, handwriting = false) {
  const from = link?.source ?? (handwriting ? HANDWRITING : "");
  const draft = drafts.get(from);
  const ink: Ink = draft ? readInk(draft) : link ? readInk(link.source) : { ...emptyInk(), lines: handwriting ? 1 : 0 };
  const figure = link ? diagramFigure(view.state.doc, link.block) : null;

  const dialog = fromHtml(`
    <div class="dialog drawing-dialog" role="dialog" aria-label="Drawing">
      <header class="drawing-head">
        <h2>${ink.lines ? "Handwriting" : "Diagram"}</h2>
        <label class="drawing-name-field">Name <input class="drawing-name" placeholder="What it shows, e.g. Pump circuit"></label>
      </header>
      <div class="drawing-tools" role="toolbar" aria-label="Drawing tools">
        <div class="segmented drawing-tool" role="radiogroup" aria-label="Tool">
          <button role="radio" data-tool="pen">Pen</button><button role="radio" data-tool="highlighter">Highlighter</button><button role="radio" data-tool="eraser">Eraser</button>
        </div>
        <div class="drawing-colours" role="radiogroup" aria-label="Colour"></div>
        <div class="segmented drawing-widths" role="radiogroup" aria-label="Thickness"></div>
        <span class="spacer"></span>
        <button class="ghost guides" title="Show how tall capitals and small letters are">Guides</button>
        <button class="ghost undo" title="Undo (Ctrl+Z)">Undo</button>
        <button class="ghost redo" title="Redo (Ctrl+Shift+Z)">Redo</button>
        <button class="ghost clear" title="Take every stroke off the paper">Clear</button>
      </div>
      <div class="drawing-paper"></div>
      <footer class="dialog-foot">
        <button class="ghost zoom-out" aria-label="Zoom out" title="Zoom out">−</button>
        <span class="zoom-level" aria-label="Zoom">100%</span>
        <button class="ghost zoom-in" aria-label="Zoom in" title="Zoom in">+</button>
        <button class="ghost zoom-fit" title="Show all you have drawn">Fit</button>
        <span class="dialog-note" role="status"></span>
        <span class="spacer"></span>
        <button class="ghost cancel">Cancel</button>
        <button class="primary apply"></button>
      </footer>
    </div>`);
  const $ = <T extends HTMLElement>(sel: string) => dialog.querySelector<T>(sel)!;
  const name = $<HTMLInputElement>(".drawing-name");
  const note = $(".dialog-note");
  const apply = $<HTMLButtonElement>(".apply");
  name.value = draft ? ink.name : figure ? captionWords(figure.caption) : ink.name;
  if (draft) note.textContent = "This is as you left it: it isn't in the document yet.";
  else if (link?.handEdited) note.textContent = "Its preview was changed by hand. Updating draws it again.";

  const widthsOf = ink.lines ? WRITING_WIDTHS : WIDTHS;
  const pens = { pen: { colour: "black", width: widthsOf.pen[1]![1] }, highlighter: { colour: "yellow", width: widthsOf.highlighter[1]![1] } };
  let tool: BoardTool["tool"] = "pen";

  let changed = !!draft;
  const board = inkBoard({
    ink,
    tool: () => ({ tool, ...pens[tool === "eraser" ? "pen" : tool] }),
    colour: themeInk,
    guides: () => settings.writingGuides,
    onZoom: (percent) => ($(".zoom-level").textContent = `${percent}%`),
    onChange: () => {
      changed = true;
      note.textContent = "";
      showState();
    },
  });
  $(".drawing-paper").append(board.el);

  const lined = ink.lines > 0;
  $(".drawing-name-field").hidden = lined;
  const guides = $(".guides");
  guides.hidden = !lined;
  const showGuides = () => guides.setAttribute("aria-pressed", String(settings.writingGuides));
  showGuides();
  guides.addEventListener("click", () => {
    const saved = update({ writingGuides: !settings.writingGuides });
    showGuides();
    board.redraw();
    void saved.then(() => (showGuides(), board.redraw()));
  });
  apply.textContent = `${link ? "Update" : "Insert"} ${lined ? "handwriting" : "drawing"}`;

  const undo = $<HTMLButtonElement>(".undo");
  const redo = $<HTMLButtonElement>(".redo");
  const clear = $<HTMLButtonElement>(".clear");
  const showState = () => {
    undo.disabled = !board.canUndo();
    redo.disabled = !board.canRedo();
    clear.disabled = !board.strokes().length;
  };
  const radio = (label: string, on: boolean, pick: () => void, cls = "") => {
    const b = el("button", cls);
    b.type = "button";
    b.setAttribute("role", "radio");
    b.setAttribute("aria-checked", String(on));
    b.setAttribute("aria-label", label);
    b.title = label;
    b.addEventListener("click", () => {
      pick();
      showTools();
    });
    return b;
  };
  const showTools = () => {
    dialog.querySelectorAll<HTMLButtonElement>(".drawing-tool button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.tool === tool)));
    const colours = $(".drawing-colours");
    const widths = $(".drawing-widths");
    colours.hidden = widths.hidden = tool === "eraser";
    board.el.classList.toggle("erasing", tool === "eraser");
    if (tool === "eraser") return;
    const mine = pens[tool];
    const held = dialog.contains(document.activeElement) ? document.activeElement?.getAttribute("aria-label") : null;
    colours.replaceChildren(
      ...(tool === "pen" ? PEN_COLOURS : HIGHLIGHTER_COLOURS).map((c) => {
        const b = radio(c.charAt(0).toUpperCase() + c.slice(1), mine.colour === c, () => (mine.colour = c), "drawing-colour");
        b.style.setProperty("--swatch", themeInk(c));
        return b;
      }),
    );
    widths.replaceChildren(
      ...widthsOf[tool].map(([label, w]) => {
        const b = radio(label, mine.width === w, () => (mine.width = w));
        b.textContent = label;
        return b;
      }),
    );
    // Made again, so the one that had the keyboard gets it back.
    if (held) dialog.querySelector<HTMLElement>(`.drawing-tools [aria-label="${held}"]`)?.focus();
  };
  dialog.querySelectorAll<HTMLButtonElement>(".drawing-tool button").forEach((b) =>
    b.addEventListener("click", () => {
      tool = b.dataset.tool as BoardTool["tool"];
      showTools();
    }),
  );
  undo.addEventListener("click", board.undo);
  redo.addEventListener("click", board.redo);
  clear.addEventListener("click", board.clear);
  $(".zoom-in").addEventListener("click", () => board.zoom(1.25));
  $(".zoom-out").addEventListener("click", () => board.zoom(0.8));
  $(".zoom-fit").addEventListener("click", board.fit);

  const source = () => writeInk(cropInk({ ...ink, name: lined ? "" : name.value, lines: board.lines(), strokes: board.strokes() }));
  let done = false;
  let close = () => {};
  const commit = () => {
    if (!board.strokes().length) return void (note.textContent = "Draw something first.");
    if (!lined && !name.value.trim()) {
      note.textContent = "Give it a name: it becomes the figure's caption.";
      return name.focus();
    }
    const text = source();
    let at: number;
    if (link) {
      updateDiagram(view, link, "drawing", text);
      at = link.block;
    } else at = insertDiagram(view, "drawing", text);
    if (!lined) setDiagramCaption(view, at, name.value);
    done = true;
    close();
  };
  name.addEventListener("input", () => {
    changed = true;
    note.textContent = "";
  });
  apply.addEventListener("click", commit);
  // Cancel means it: only a window closed another way keeps what was drawn.
  $(".cancel").addEventListener("click", () => {
    done = true;
    close();
  });
  dialog.addEventListener("keydown", (e) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    if (e.key === "Enter") return commit();
    // In the name, undo is the name's own.
    if (e.target === name) return;
    const k = e.key.toLowerCase();
    if (k !== "z" && k !== "y") return;
    e.preventDefault();
    if (k === "y" || e.shiftKey) board.redo();
    else board.undo();
  });

  showTools();
  showState();
  close = openOverlay(dialog, {
    window: { kind: "diagram" },
    // A stroke that ends off the paper must not close it.
    modal: true,
    onClose: () => {
      drafts.delete(from);
      if (!done && changed && board.strokes().length) drafts.set(from, source());
      board.destroy();
      view.focus();
    },
  });
  // The paper, not the name: on a tablet the name would bring up the keyboard,
  // over the paper. It is asked for when the drawing goes in.
  board.el.focus();
}
