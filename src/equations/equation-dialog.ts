// The Equation window: an equation written by hand on the paper, and under it
// what it reads as, set as maths, with its LaTeX to put right. It goes in the
// document as a maths block like one that was typed; the ink isn't kept.
// Reading it takes a model, downloaded here the first time (reader.ts).

import type { EditorView } from "@milkdown/kit/prose/view";
import { listen } from "@tauri-apps/api/event";
import { themeInk } from "../diagrams/drawing-dialog";
import { inkBoard, type BoardTool } from "../diagrams/ink-board";
import { emptyInk, type Ink } from "../diagrams/ink";
import { insertMathBlock } from "../maths";
import { loadKatex, renderTex } from "../maths-render";
import { errorText, fromHtml, openOverlay } from "../ui";
import { downloadModel, MODEL_CREDIT, modelStatus, openReader, stopDownload, type ModelStatus, type Reader } from "./reader";

/** How long the pen rests before what is written is read, in ms. */
const REST = 350;

/** One closed without being put in the document: opened again, it is as it was. */
let draft: { ink: Ink; tex: string; typed: boolean } | null = null;

export function openEquationEditor(view: EditorView) {
  const kept = draft;
  draft = null;
  const dialog = fromHtml(`
    <div class="dialog drawing-dialog equation-dialog" role="dialog" aria-label="Equation">
      <header class="drawing-head"><h2>Equation</h2></header>
      <div class="drawing-tools" role="toolbar" aria-label="Drawing tools">
        <div class="segmented drawing-tool" role="radiogroup" aria-label="Tool">
          <button role="radio" data-tool="pen">Pen</button><button role="radio" data-tool="eraser">Eraser</button>
        </div>
        <span class="spacer"></span>
        <button class="ghost undo" title="Undo (Ctrl+Z)">Undo</button>
        <button class="ghost redo" title="Redo (Ctrl+Shift+Z)">Redo</button>
        <button class="ghost clear" title="Take every stroke off the paper">Clear</button>
      </div>
      <div class="drawing-paper"></div>
      <div class="equation-get" hidden>
        <div class="equation-get-words"><strong>Turning handwriting into LaTeX needs a download</strong><span class="equation-get-what"></span></div>
        <div class="ai-progress" hidden><div class="ai-progress-fill"></div></div>
        <button class="primary equation-download"></button>
      </div>
      <div class="equation-read">
        <div class="equation-shown" aria-live="polite"></div>
        <label class="equation-tex-field">LaTeX <input class="equation-tex" spellcheck="false" autocomplete="off" autocapitalize="off" placeholder="Written for you as you write, or type it"></label>
        <button class="ghost equation-again" title="Read what is on the paper, in place of what you typed" hidden>Read it again</button>
      </div>
      <footer class="dialog-foot">
        <button class="ghost zoom-out" aria-label="Zoom out" title="Zoom out">−</button>
        <span class="zoom-level" aria-label="Zoom">100%</span>
        <button class="ghost zoom-in" aria-label="Zoom in" title="Zoom in">+</button>
        <button class="ghost zoom-fit" title="Show all you have written">Fit</button>
        <span class="dialog-note" role="status"></span>
        <span class="spacer"></span>
        <button class="ghost cancel">Cancel</button>
        <button class="primary apply">Insert equation</button>
      </footer>
    </div>`);
  const $ = <T extends HTMLElement>(sel: string) => dialog.querySelector<T>(sel)!;
  const shown = $(".equation-shown");
  const tex = $<HTMLInputElement>(".equation-tex");
  const again = $(".equation-again");
  const note = $(".dialog-note");
  const get = $(".equation-get");
  const download = $<HTMLButtonElement>(".equation-download");

  let tool: BoardTool["tool"] = "pen";
  let reader: Reader | null = null;
  let ready = false;
  let closed = false;
  /** The LaTeX was changed by hand: more ink doesn't write over it. */
  let typed = kept?.typed ?? false;
  let rest = 0;
  /** The newest ink isn't in the LaTeX yet. */
  let behind = false;
  /** Insert was pressed while it wasn't: it goes in once it is. */
  let wanted = false;
  tex.value = kept?.tex ?? "";

  // ----------------------------------------------------------- what it says

  const hint = (words: string) => {
    shown.classList.add("quiet");
    shown.textContent = words;
  };
  const show = () => {
    const now = tex.value.trim();
    if (!now) return hint(!board.strokes().length ? "Write an equation above" : ready ? "Reading…" : reader ? "Getting ready…" : "");
    const drawn = renderTex(now, true);
    if (drawn.html === undefined) return hint(`This LaTeX can't be set as maths: ${drawn.error}`);
    shown.classList.remove("quiet");
    shown.innerHTML = drawn.html;
  };
  const read = () => {
    window.clearTimeout(rest);
    const strokes = board.strokes();
    again.hidden = !typed || !strokes.length || !reader;
    wanted = false;
    behind = !typed && !!strokes.length;
    if (typed) return;
    if (!strokes.length) {
      reader?.forget();
      tex.value = "";
      return show();
    }
    show();
    // Asked before the model is loaded, it is read once it is.
    rest = window.setTimeout(() => reader?.read(strokes.map((s) => s.points)), REST);
  };

  const board = inkBoard({
    ink: kept?.ink ?? emptyInk(),
    tool: () => ({ tool, colour: "black", width: 5 }),
    colour: themeInk,
    onZoom: (percent) => ($(".zoom-level").textContent = `${percent}%`),
    onChange: () => {
      note.textContent = "";
      showState();
      read();
    },
  });
  $(".drawing-paper").append(board.el);

  // -------------------------------------------------------------- the model

  const start = () => {
    get.hidden = true;
    reader = openReader({
      onReady: () => {
        ready = true;
        show();
      },
      onRead: (said) => {
        if (typed) return;
        behind = false;
        note.textContent = "";
        tex.value = said;
        if (!said) return hint("Nothing was read: try writing it larger or clearer");
        show();
        if (wanted) commit();
      },
      onError: (why) => {
        behind = wanted = false;
        note.textContent = `The handwriting couldn't be read: ${why}`;
      },
    });
    read();
  };
  const mb = (n: number) => `${Math.round(n / 1e6)} MB`;
  const offer = (s: ModelStatus) => {
    get.hidden = false;
    $(".equation-get-what").textContent = `${mb(s.size)}, once. After that it works offline, and what you write stays on this computer. It is ${MODEL_CREDIT}.`;
    const bar = $(".equation-get .ai-progress");
    bar.hidden = !s.downloading && !s.done;
    $(".equation-get .ai-progress-fill").style.width = `${Math.min(100, (s.done / s.size) * 100)}%`;
    download.textContent = s.downloading ? "Pause" : s.done ? "Carry on" : "Download";
    download.dataset.busy = String(s.downloading);
  };
  const look = async () => {
    const s = await modelStatus();
    if (closed) return s;
    if (s.downloaded && !s.downloading) {
      if (!reader) start();
    } else offer(s);
    return s;
  };
  const fetchIt = async () => {
    note.textContent = "";
    const s = await modelStatus();
    offer({ ...s, downloading: true });
    try {
      await downloadModel();
    } catch (e) {
      if (!closed) note.textContent = errorText(e);
    }
    if (!closed) await look();
  };
  download.addEventListener("click", () => void (download.dataset.busy === "true" ? stopDownload() : fetchIt()));
  const heard = listen<number>("equation-model", (e) => {
    if (closed || get.hidden) return;
    void modelStatus().then((s) => {
      if (closed) return;
      if (s.downloading) offer({ ...s, done: e.payload });
      else void look();
    });
  });

  // -------------------------------------------------------------- the tools

  const undo = $<HTMLButtonElement>(".undo");
  const redo = $<HTMLButtonElement>(".redo");
  const clear = $<HTMLButtonElement>(".clear");
  const showState = () => {
    undo.disabled = !board.canUndo();
    redo.disabled = !board.canRedo();
    clear.disabled = !board.strokes().length;
  };
  const tools = [...dialog.querySelectorAll<HTMLButtonElement>(".drawing-tool button")];
  const showTools = () => {
    for (const b of tools) b.setAttribute("aria-checked", String(b.dataset.tool === tool));
    board.el.classList.toggle("erasing", tool === "eraser");
  };
  for (const b of tools)
    b.addEventListener("click", () => {
      tool = b.dataset.tool as BoardTool["tool"];
      showTools();
    });
  undo.addEventListener("click", board.undo);
  redo.addEventListener("click", board.redo);
  clear.addEventListener("click", () => {
    typed = false;
    board.clear();
  });
  $(".zoom-in").addEventListener("click", () => board.zoom(1.25));
  $(".zoom-out").addEventListener("click", () => board.zoom(0.8));
  $(".zoom-fit").addEventListener("click", board.fit);
  tex.addEventListener("input", () => {
    typed = !!tex.value.trim();
    behind = wanted = false;
    note.textContent = "";
    again.hidden = !typed || !board.strokes().length || !reader;
    show();
  });
  again.addEventListener("click", () => {
    typed = false;
    tex.value = "";
    read();
  });

  // ------------------------------------------------------------- putting in

  let done = false;
  let close = () => {};
  const commit = () => {
    if (behind && reader) {
      wanted = true;
      note.textContent = "Reading the last of it…";
      return;
    }
    const now = tex.value.trim();
    if (!now) {
      note.textContent = !board.strokes().length ? "Write an equation first." : reader ? "Nothing was read: write it again, or type the LaTeX." : "Download what reads it, or type the LaTeX.";
      return;
    }
    insertMathBlock(view, now);
    done = true;
    close();
  };
  $(".apply").addEventListener("click", commit);
  $(".cancel").addEventListener("click", () => {
    done = true;
    close();
  });
  dialog.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.target === tex || e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      return commit();
    }
    if (!(e.ctrlKey || e.metaKey) || e.target === tex) return;
    const k = e.key.toLowerCase();
    if (k !== "z" && k !== "y") return;
    e.preventDefault();
    if (k === "y" || e.shiftKey) board.redo();
    else board.undo();
  });

  showTools();
  showState();
  show();
  void loadKatex().then(() => !closed && show());
  void look().catch((e) => (note.textContent = errorText(e)));
  close = openOverlay(dialog, {
    window: { kind: "diagram" },
    modal: true,
    onClose: () => {
      closed = true;
      window.clearTimeout(rest);
      if (!done && (board.strokes().length || tex.value.trim())) draft = { ink: { ...emptyInk(), strokes: board.strokes() }, tex: tex.value, typed };
      reader?.close();
      board.destroy();
      void heard.then((off) => off());
      view.focus();
    },
  });
  // The paper, not the LaTeX: on a tablet that would bring up the keyboard.
  board.el.focus();
}
