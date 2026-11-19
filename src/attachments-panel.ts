// The attachments panel, on the left of the document: an assignment brief,
// a rubric, a reading… shown inside Simplesaurus. PDFs with pdf.js (pages, and
// text you can select and copy), Word files as clean HTML (mammoth),
// images and text as they are; anything else opens in its own app.

import { invoke } from "@tauri-apps/api/core";
import type { EditorView } from "@milkdown/kit/prose/view";
import { onAttachmentsChange, readAttachments, setAttachments, type Attachment } from "./attachments";

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

const WIDTH_KEY = "simplesaurus:attach-width";
const OPEN_KEY = "simplesaurus:attach-open";
const isGuest = () => document.documentElement.classList.contains("guest");

const ext = (path: string) => path.split(".").pop()?.toLowerCase() ?? "";
const kindOf = (path: string): "pdf" | "docx" | "image" | "text" | "other" => {
  const e = ext(path);
  if (e === "pdf") return "pdf";
  if (e === "docx") return "docx";
  if (["png", "jpg", "jpeg", "gif", "webp", "svg", "avif"].includes(e)) return "image";
  if (["txt", "md", "markdown", "csv", "json", "html", "htm", "rtf"].includes(e)) return "text";
  return "other";
};

/** The file's bytes, from the app (raw) or, for a guest, the host (base64). */
export async function attachmentBytes(path: string): Promise<ArrayBuffer> {
  const r = await invoke<ArrayBuffer | { base64: string } | number[]>("read_attachment", { path });
  if (r instanceof ArrayBuffer) return r;
  if (Array.isArray(r)) return new Uint8Array(r).buffer;
  const bin = atob(r.base64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}

async function pdfjs() {
  const lib = await import("pdfjs-dist/legacy/build/pdf.mjs");
  const worker = (await import("pdfjs-dist/legacy/build/pdf.worker.mjs?url")).default;
  lib.GlobalWorkerOptions.workerSrc = worker;
  await import("pdfjs-dist/legacy/web/pdf_viewer.css");
  return lib;
}

/** The text of an attachment, for agents and search (empty if it has none). */
export async function attachmentText(path: string, bytes: ArrayBuffer): Promise<string> {
  const kind = kindOf(path);
  if (kind === "pdf") {
    const lib = await pdfjs();
    const pdf = await lib.getDocument({ data: new Uint8Array(bytes.slice(0)) }).promise;
    const pages: string[] = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const content = await (await pdf.getPage(i)).getTextContent();
      let line = "";
      const lines: string[] = [];
      for (const item of content.items as { str?: string; hasEOL?: boolean }[]) {
        line += item.str ?? "";
        if (item.hasEOL) {
          lines.push(line);
          line = "";
        }
      }
      if (line) lines.push(line);
      pages.push(`[Page ${i}]\n${lines.join("\n")}`);
    }
    return pages.join("\n\n");
  }
  if (kind === "docx") {
    const mammoth = await import("mammoth");
    return (await mammoth.extractRawText({ arrayBuffer: bytes })).value;
  }
  if (kind === "text") return new TextDecoder().decode(bytes);
  return "";
}

/** Only what a document needs: no scripts, no handlers, no outside loads. */
function clean(html: string): DocumentFragment {
  const t = document.createElement("template");
  t.innerHTML = html;
  t.content.querySelectorAll("script, style, iframe, object, embed, link, meta, form").forEach((n) => n.remove());
  t.content.querySelectorAll("*").forEach((n) => {
    for (const a of [...n.attributes]) {
      const v = a.value.trim().toLowerCase();
      if (a.name.startsWith("on") || ((a.name === "href" || a.name === "src") && !(v.startsWith("data:image/") || v.startsWith("http") || v.startsWith("#")))) n.removeAttribute(a.name);
    }
    if (n.tagName === "A") n.setAttribute("target", "_blank");
  });
  return t.content;
}

let panel: HTMLElement | null = null;

export const isAttachmentsOpen = () => !!panel;

export function closeAttachments(docId?: string) {
  panel?.remove();
  panel = null;
  window.dispatchEvent(new Event("simplesaurus:panels"));
  if (docId) remember(docId, false);
}

function remember(docId: string, open: boolean) {
  try {
    const all = JSON.parse(localStorage.getItem(OPEN_KEY) ?? "{}");
    if (open) all[docId] = true;
    else delete all[docId];
    localStorage.setItem(OPEN_KEY, JSON.stringify(all));
  } catch {
    /* not remembered */
  }
}

/** Was the panel open the last time this document was? */
export function wasOpen(docId: string): boolean {
  try {
    return !!JSON.parse(localStorage.getItem(OPEN_KEY) ?? "{}")[docId];
  } catch {
    return false;
  }
}

/** Add files (paths on this computer) to the document's attachments. */
export async function addFiles(view: EditorView, paths: string[]): Promise<string | null> {
  let last: string | null = null;
  for (const p of paths) {
    const a = await invoke<{ path: string; name: string }>("attach_file", { path: p });
    const { list } = readAttachments(view.state.doc);
    if (!list.some((x) => x.path === a.path)) {
      const label = a.name.replace(/\.[^.]+$/, "");
      // The first one, or one that says so, is the brief.
      const brief = !list.some((x) => x.brief) && (list.length === 0 || /brief|assignment|task|instructions/i.test(label));
      setAttachments(view, [...list, { path: a.path, label, brief }]);
    }
    last = a.path;
    // Its text, read once, for agents and search.
    void attachmentBytes(a.path)
      .then((b) => attachmentText(a.path, b))
      .then((text) => text.trim() && invoke("save_attachment_text", { path: a.path, text }))
      .catch(() => {});
  }
  return last;
}

/** Open the panel for the document in `view` (with `docId` for remembering). */
export async function openAttachments(view: EditorView, docId: string, show?: string) {
  const body = document.querySelector<HTMLElement>(".editor-body");
  if (!body) return;
  closeAttachments();
  const p = el("aside", "attach-panel");
  panel = p;
  remember(docId, true);
  try {
    const w = Number(localStorage.getItem(WIDTH_KEY));
    if (w) p.style.width = `${w}px`;
  } catch {
    /* no storage */
  }
  body.prepend(p);

  const grip = el("div", "attach-grip");
  grip.addEventListener("mousedown", (e) => {
    e.preventDefault();
    const startX = e.clientX;
    const start = p.offsetWidth;
    const max = body.clientWidth - 360;
    const move = (m: MouseEvent) => (p.style.width = `${Math.max(260, Math.min(max, start + m.clientX - startX))}px`);
    const up = () => {
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", up);
      try {
        localStorage.setItem(WIDTH_KEY, String(p.offsetWidth));
      } catch {
        /* no storage */
      }
      void drawCurrent();
    };
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", up);
  });

  const head = el("header", "attach-head");
  const picker = el("select", "attach-picker");
  picker.setAttribute("aria-label", "Attachment");
  const add = el("button", "source-icon", "+");
  add.title = "Attach a file: an assignment brief, a rubric, a reading…";
  add.hidden = isGuest() || !view.editable;
  const more = el("button", "source-icon", "⋮");
  more.title = "More";
  const close = el("button", "source-icon", "✕");
  close.title = "Close";
  close.addEventListener("click", () => closeAttachments(docId));
  head.append(picker, add, more, close);
  const viewer = el("div", "attach-view");
  p.append(grip, head, viewer);

  let current: Attachment | null = null;
  const list = () => readAttachments(view.state.doc).list;

  const fill = () => {
    const all = list();
    picker.replaceChildren(...all.map((a) => Object.assign(el("option", undefined, a.brief ? `${a.label} (brief)` : a.label), { value: a.path })));
    picker.hidden = !all.length;
    more.hidden = !all.length;
    if (current && !all.some((a) => a.path === current!.path)) current = null;
    current = current ? all.find((a) => a.path === current!.path)! : (all.find((a) => a.path === show) ?? all.find((a) => a.brief) ?? all[0] ?? null);
    if (current) picker.value = current.path;
  };

  const empty = () => {
    const box = el("div", "attach-empty");
    box.append(el("p", undefined, isGuest() ? "Nothing is attached to this document." : "Attach the assignment brief, a marking rubric or a reading, to keep it beside the document while you write."));
    if (!isGuest() && view.editable) {
      const b = el("button", "primary", "Attach a file…");
      b.addEventListener("click", pick);
      box.append(b, el("p", "attach-hint", "PDF, Word (.docx), images and text show here; other files open in their own app. Or drop files here."));
    }
    viewer.replaceChildren(box);
  };

  let drawing = 0;
  async function drawCurrent() {
    const n = ++drawing;
    if (!current) return empty();
    const a = current;
    viewer.replaceChildren(el("div", "source-loading", "Loading…"));
    let bytes: ArrayBuffer;
    try {
      bytes = await attachmentBytes(a.path);
    } catch (e) {
      viewer.replaceChildren(el("div", "attach-empty", String(e)));
      return;
    }
    if (n !== drawing || panel !== p) return;
    const kind = kindOf(a.path);
    const page = el("div", `attach-doc attach-${kind}`);
    try {
      if (kind === "pdf") {
        const lib = await pdfjs();
        const pdf = await lib.getDocument({ data: new Uint8Array(bytes) }).promise;
        if (n !== drawing) return;
        viewer.replaceChildren(page);
        const width = Math.max(200, viewer.clientWidth - 24);
        // Pages are drawn as they scroll into view.
        const seen = new IntersectionObserver(
          (entries) => {
            for (const en of entries) {
              if (!en.isIntersecting) continue;
              seen.unobserve(en.target);
              const holder = en.target as HTMLElement;
              void (async () => {
                const pg = await pdf.getPage(Number(holder.dataset.page));
                const base = pg.getViewport({ scale: 1 });
                const viewport = pg.getViewport({ scale: width / base.width });
                const ratio = window.devicePixelRatio || 1;
                const canvas = el("canvas");
                canvas.width = Math.floor(viewport.width * ratio);
                canvas.height = Math.floor(viewport.height * ratio);
                canvas.style.width = `${viewport.width}px`;
                canvas.style.height = `${viewport.height}px`;
                holder.style.height = `${viewport.height}px`;
                holder.style.setProperty("--scale-factor", String(viewport.scale));
                holder.replaceChildren(canvas);
                await pg.render({ canvasContext: canvas.getContext("2d")!, viewport, transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined }).promise;
                // Text you can select and copy, over the page.
                const layer = el("div", "textLayer");
                holder.append(layer);
                await new lib.TextLayer({ textContentSource: pg.streamTextContent(), container: layer, viewport }).render();
              })();
            }
          },
          { root: viewer, rootMargin: "600px 0px" },
        );
        for (let i = 1; i <= pdf.numPages; i++) {
          const holder = el("div", "attach-pdf-page");
          holder.dataset.page = String(i);
          holder.style.height = `${Math.round(width * 1.414)}px`;
          page.append(holder);
          seen.observe(holder);
        }
        return;
      }
      if (kind === "docx") {
        const mammoth = await import("mammoth");
        const r = await mammoth.convertToHtml({ arrayBuffer: bytes });
        page.append(clean(r.value));
      } else if (kind === "image") {
        const img = el("img");
        img.src = URL.createObjectURL(new Blob([bytes], { type: ext(a.path) === "svg" ? "image/svg+xml" : `image/${ext(a.path) === "jpg" ? "jpeg" : ext(a.path)}` }));
        img.alt = a.label;
        page.append(img);
      } else if (kind === "text") {
        page.append(el("pre", undefined, new TextDecoder().decode(bytes)));
      } else {
        const box = el("div", "attach-empty");
        box.append(el("p", undefined, `Simplesaurus can't show .${ext(a.path)} files here.`));
        if (!isGuest()) {
          const o = el("button", "primary", "Open in its app");
          o.addEventListener("click", () => void invoke("open_attachment", { path: a.path }));
          box.append(o);
        }
        page.append(box);
      }
    } catch (e) {
      page.replaceChildren(el("div", "attach-empty", `This file couldn't be shown (${String(e).replace(/^Error: /, "")}).`));
    }
    if (n === drawing) viewer.replaceChildren(page);
  }

  async function pick() {
    const { open } = await import("@tauri-apps/plugin-dialog");
    const chosen = await open({ title: "Attach files", multiple: true }).catch(() => null);
    const paths = Array.isArray(chosen) ? chosen : typeof chosen === "string" ? [chosen] : [];
    if (!paths.length) return;
    try {
      const last = await addFiles(view, paths);
      fill();
      if (last) {
        current = list().find((a) => a.path === last) ?? current;
        if (current) picker.value = current.path;
      }
      void drawCurrent();
    } catch (e) {
      viewer.prepend(el("div", "attach-error", String(e)));
    }
  }

  add.addEventListener("click", () => void pick());
  picker.addEventListener("change", () => {
    current = list().find((a) => a.path === picker.value) ?? null;
    void drawCurrent();
  });
  more.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!current) return;
    const a = current;
    const items: { label: string; run: () => void; danger?: boolean }[] = [];
    if (!isGuest()) items.push({ label: "Open in its app", run: () => void invoke("open_attachment", { path: a.path }) });
    if (view.editable && !isGuest()) {
      items.push({
        label: "Rename…",
        run: () => {
          const name = prompt("Name", a.label)?.trim();
          if (name) setAttachments(view, list().map((x) => (x.path === a.path ? { ...x, label: name } : x)));
        },
      });
      if (!a.brief) items.push({ label: "Mark as the assignment brief", run: () => setAttachments(view, list().map((x) => ({ ...x, brief: x.path === a.path }))) });
      items.push({
        label: "Remove from this document",
        danger: true,
        run: () => {
          if (confirm(`Remove “${a.label}” from this document? The file stays in the library's attachments, in case another document uses it.`)) setAttachments(view, list().filter((x) => x.path !== a.path));
        },
      });
    }
    const menu = el("div", "menu attach-menu");
    for (const it of items) {
      const b = el("button", it.danger ? "danger" : undefined, it.label);
      b.addEventListener("click", () => {
        menu.remove();
        it.run();
      });
      menu.append(b);
    }
    const r = more.getBoundingClientRect();
    menu.style.position = "fixed";
    menu.style.left = `${r.left}px`;
    menu.style.top = `${r.bottom + 4}px`;
    document.body.append(menu);
    setTimeout(() => document.addEventListener("mousedown", function off(ev) {
      if (!menu.contains(ev.target as Node)) {
        menu.remove();
        document.removeEventListener("mousedown", off);
      }
    }), 0);
  });

  // Files dropped on the panel are attached (the app sees their paths).
  if (!isGuest() && view.editable) {
    void import("@tauri-apps/api/webview")
      .then(({ getCurrentWebview }) =>
        getCurrentWebview().onDragDropEvent(async (ev) => {
          if (panel !== p) return;
          const pay = ev.payload as { type: string; paths?: string[]; position?: { x: number; y: number } };
          const r = p.getBoundingClientRect();
          const ratio = window.devicePixelRatio || 1;
          const over = !!pay.position && pay.position.x / ratio >= r.left && pay.position.x / ratio <= r.right;
          p.classList.toggle("drop-target", (pay.type === "over" || pay.type === "enter") && over);
          if (pay.type === "drop" && over && pay.paths?.length) {
            p.classList.remove("drop-target");
            try {
              const last = await addFiles(view, pay.paths);
              fill();
              current = list().find((a) => a.path === last) ?? current;
              void drawCurrent();
            } catch (e) {
              viewer.prepend(el("div", "attach-error", String(e)));
            }
          }
        }),
      )
      .catch(() => {});
  }

  // The list changes with the document (undo, sync, another person).
  const unwatch = onAttachmentsChange(() => {
    if (panel !== p) return void unwatch();
    const before = current?.path;
    fill();
    if (current?.path !== before) void drawCurrent();
  });

  fill();
  await drawCurrent();
}
