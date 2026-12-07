// Images from this computer: pasted, dropped (through Milkdown's upload
// plugin, with `uploader` below), or picked with "Image from this computer". Each is copied into an `images` folder beside the
// document (src-tauri/src/images.rs) and linked with a relative path, so the
// document stays ordinary Markdown that any viewer shows. The window can't
// read files itself, so a local image is shown from its bytes, asked of the
// backend once and kept as a blob address.

import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import type { Node as PMNode, Schema } from "@milkdown/kit/prose/model";
import type { Ctx } from "@milkdown/kit/ctx";
import { uploadConfig } from "@milkdown/kit/plugin/upload";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { el, errorText, openOverlay, toast } from "./ui";

const KINDS = ["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp"];

/** The open document's id: local image links are relative to its folder. */
let documentId: string | null = null;
const shown = new Map<string, Promise<string>>();

/** Set by openEditorNow (null: none, or one with no folder, like the guide). */
export function setImageDocument(id: string | null) {
  documentId = id;
  for (const url of shown.values()) void url.then((u) => URL.revokeObjectURL(u), () => {});
  shown.clear();
}

/** A link to a file beside the document, not a web address or data. */
export const isLocal = (src: string) => !!src && !/^[a-z][a-z0-9+.-]*:/i.test(src) && !src.startsWith("//") && !src.startsWith("#");

const extOf = (s: string) => (/\.([a-z0-9]+)(?:[?#]|$)/i.exec(s)?.[1] ?? "").toLowerCase();
const mime = (ext: string) => (ext === "svg" ? "image/svg+xml" : ext === "jpg" ? "image/jpeg" : `image/${ext}`);

/** "survey-results_final.png" → "Survey results final". */
export function describeFile(name: string): string {
  const s = name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim();
  return s ? s[0].toUpperCase() + s.slice(1) : "Image";
}

/** Show `src` in `img`: a local image from its bytes, anything else as is. */
function show(img: HTMLImageElement, src: string) {
  img.classList.remove("image-missing");
  if (!isLocal(src) || !documentId) {
    img.src = src;
    return;
  }
  const key = `${documentId}\n${src}`;
  let url = shown.get(key);
  if (!url) {
    const doc = documentId;
    url = invoke<ArrayBuffer>("image_read", { doc, src }).then((bytes) => URL.createObjectURL(new Blob([bytes], { type: mime(extOf(src)) })));
    shown.set(key, url);
  }
  url.then(
    (u) => {
      if (img.dataset.src === src) img.src = u;
    },
    (e) => {
      shown.delete(key);
      img.classList.add("image-missing");
      img.title = errorText(e);
    },
  );
}

/** Whether `name` is a picture file the app shows. */
export const isPicture = (name: string) => KINDS.includes(extOf(name));

/** Show the picture named `name` in `img`, found as Obsidian finds an
 *  embed: beside the document, else by its name anywhere in the library. */
export function showNamed(img: HTMLImageElement, name: string) {
  if (!documentId) return void img.classList.add("image-missing");
  const key = `${documentId}\nnamed:${name}`;
  let url = shown.get(key);
  if (!url) {
    url = invoke<ArrayBuffer>("image_find", { doc: documentId, name }).then((bytes) => URL.createObjectURL(new Blob([bytes], { type: mime(extOf(name)) })));
    shown.set(key, url);
  }
  url.then(
    (u) => void (img.src = u),
    (e) => {
      shown.delete(key);
      img.classList.add("image-missing");
      img.title = errorText(e);
    },
  );
}

/** Keep image file `file` for the open document; its link. */
async function keep(file: File): Promise<string> {
  const ext = extOf(file.name) || (file.type.split("/")[1] ?? "").replace("jpeg", "jpg").replace("svg+xml", "svg");
  if (!KINDS.includes(ext)) throw new Error(`Simplesaurus shows PNG, JPG, GIF, WebP, SVG, AVIF and BMP images; this is ${ext ? `a .${ext} file` : "not one of them"}.`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  return invoke<string>("image_save", bytes, { headers: { doc: encodeURIComponent(documentId!), ext, name: encodeURIComponent(/^image\.\w+$/.test(file.name) || !file.name ? "pasted image" : file.name.replace(/\.[^.]+$/, "")) } });
}

/** Put an image (`src`, described by `alt`) where the selection is. */
function place(view: EditorView, src: string, alt: string) {
  const image = view.state.schema.nodes.image;
  if (!image) return;
  view.dispatch(view.state.tr.replaceSelectionWith(image.create({ src, alt })).scrollIntoView());
  view.focus();
}

/** Milkdown's uploader for pasted and dropped files (its upload plugin,
 *  which Crepe turns on, places what this returns where they were pasted or
 *  dropped): each image file kept beside the document. */
export async function uploader(files: FileList, schema: Schema): Promise<PMNode[]> {
  const images = [...files].filter((f) => f.type.startsWith("image/") || KINDS.includes(extOf(f.name)));
  if (!images.length) return [];
  if (!documentId) {
    toast("Images from this computer can be added to documents in your library.");
    return [];
  }
  const nodes: PMNode[] = [];
  for (const f of images) {
    try {
      const src = await keep(f);
      // A pasted screenshot is called "image.png": say what it is.
      nodes.push(schema.nodes.image.create({ src, alt: /^image\.\w+$/.test(f.name) || !f.name ? "Pasted image" : describeFile(f.name) }));
    } catch (e) {
      toast(`Couldn't add the image: ${errorText(e)}`);
    }
  }
  return nodes;
}

/** Use `uploader` for pastes and drops (after Crepe has set its own). */
export const imageUploads = (ctx: Ctx) => ctx.update(uploadConfig.key, (prev) => ({ ...prev, uploader }));

/** "Image from this computer": pick a file, then place it at the cursor. */
export async function insertImageFromComputer(view: EditorView) {
  if (!documentId) return toast("Images from this computer can be added to documents in your library.");
  const path = await open({ multiple: false, filters: [{ name: "Images", extensions: KINDS }] });
  if (typeof path !== "string") return;
  try {
    const src = await invoke<string>("image_import", { doc: documentId, path });
    place(view, src, describeFile(path.split(/[\\/]/).pop() ?? ""));
  } catch (e) {
    toast(`Couldn't add the image: ${errorText(e)}`);
  }
}

/** The image at `pos`, if there is one. */
export const imageAt = (view: EditorView, pos: number): PMNode | null => {
  const n = view.state.doc.nodeAt(pos);
  return n?.type.name === "image" ? n : null;
};

/** Describe image…: change an image's description (its alt text), which
 *  screen readers, exports and agents read in its place. */
export function describeImage(view: EditorView, pos: number) {
  const node = imageAt(view, pos);
  if (!node) return;
  const dialog = el("div", "dialog confirm-dialog");
  dialog.setAttribute("role", "dialog");
  const input = el("input", "settings-input");
  input.value = node.attrs.alt ?? "";
  input.style.width = "100%";
  const save = el("button", "primary", "Save");
  const actions = el("div", "dialog-actions");
  actions.append(save);
  dialog.append(el("h2", undefined, "Describe image"), el("p", undefined, "What the image shows, for screen readers and anyone who can't see it."), input, actions);
  const close = openOverlay(dialog, { window: { kind: "image" }, onClose: () => view.focus() });
  const done = () => {
    const now = imageAt(view, pos);
    if (now) view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { ...now.attrs, alt: input.value.trim() }));
    close();
  };
  save.addEventListener("click", done);
  input.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    // Handled here: the editor gets focus back at once and would take the Enter too.
    e.preventDefault();
    done();
  });
  input.focus();
  input.select();
}

export const localImages = $prose(
  () =>
    new Plugin({
      key: new PluginKey("local-images"),
      props: {
        nodeViews: {
          image: (node) => {
            const img = document.createElement("img");
            const set = (n: PMNode) => {
              img.alt = n.attrs.alt ?? "";
              img.title = n.attrs.title ?? "";
              img.dataset.src = n.attrs.src ?? "";
              show(img, n.attrs.src ?? "");
            };
            set(node);
            return { dom: img, update: (n) => n.type === node.type && (set(n), true) };
          },
        },
      },
    }),
);
