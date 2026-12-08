// Pictures embedded the way Obsidian writes them: "![[chart.png]]", or
// "![[chart.png|300]]" for a width. The text stays as written in the file
// (so the note still works in Obsidian); here the picture is drawn in its
// place, and the text shows again while the cursor is in it. Obsidian
// finds the file by its name anywhere in the vault, so the backend looks
// beside the document first and then through the library (images.rs).
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";
import type { Node as PMNode } from "@milkdown/kit/prose/model";
import { $prose } from "@milkdown/kit/utils";
import { embedsIn, inPlainText, type DocLink } from "./doc-links";
import { describeFile, isPicture, showNamed } from "./local-images";
import { widget } from "./a11y/widgets";

/** An embed's file and the width asked for (px), if any. */
export function embedOf(link: string): { file: string; width: number | null } {
  const [file = "", size = ""] = link.split("|");
  const w = /^\s*(\d{1,4})(?:x\d{1,4})?\s*$/.exec(size);
  return { file: file.split("#")[0]!.trim(), width: w ? Number(w[1]) : null };
}

/** The embeds in the document that are pictures. */
export const findEmbeds = (() => {
  const all = inPlainText(embedsIn);
  const pictures = new WeakMap<PMNode, DocLink[]>();
  return (doc: PMNode): DocLink[] => {
    let found = pictures.get(doc);
    if (!found) pictures.set(doc, (found = all(doc).filter((l) => isPicture(embedOf(l.link).file))));
    return found;
  };
})();

function picture(link: string): HTMLElement {
  const { file, width } = embedOf(link);
  const img = document.createElement("img");
  img.className = "embed-picture";
  img.alt = describeFile(file.split("/").pop() ?? file);
  img.title = file;
  if (width) img.style.width = `${width}px`;
  showNamed(img, file);
  return img;
}

const drawn = new WeakMap<PMNode, { open: number; set: DecorationSet }>();

export const embeds = $prose(
  () =>
    new Plugin({
      key: new PluginKey("embeds"),
      props: {
        decorations(state) {
          const found = findEmbeds(state.doc);
          if (!found.length) return null;
          const { from, to } = state.selection;
          const open = found.findIndex((l) => from <= l.to && to >= l.from);
          let was = drawn.get(state.doc);
          if (!was || was.open !== open) {
            const decos = found.flatMap((l, i) => [
              // (The key keeps the picture's element while the text around it changes.)
              widget("embedded-picture", l.to, () => picture(l.link), { side: 1, key: `embed:${l.link}`, ignoreSelection: true }),
              ...(i === open ? [] : [Decoration.inline(l.from, l.to, { class: "doc-link-syntax" })]),
            ]);
            was = { open, set: DecorationSet.create(state.doc, decos) };
            drawn.set(state.doc, was);
          }
          return was.set;
        },
      },
    }),
);
