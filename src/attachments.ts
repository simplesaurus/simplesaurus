// A document's attachments (attachments.rs has the files): its list, kept
// in a hidden block at the end of the document, like archived links.
//
//   <!-- simplesaurus:attachments
//   .attachments/essay-brief-3f9a1c2e.pdf | Assignment brief | brief
//   .attachments/rubric-77ab0d11.docx | Marking rubric
//   -->

import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet, type EditorView } from "@milkdown/kit/prose/view";
import type { Node as PMNode } from "@milkdown/kit/prose/model";

export interface Attachment {
  path: string;
  label: string;
  /** The assignment brief: opened first, and what agents read first. */
  brief: boolean;
}

export const BLOCK = /^<!--\s*simplesaurus:attachments\n?([\s\S]*?)\n?-->\s*$/;

/** The list in a block's text. */
export function parseAttachments(body: string): Attachment[] {
  return body
    .split("\n")
    .map((l) => l.split("|").map((p) => p.trim()))
    .filter(([p]) => p?.startsWith(".attachments/"))
    .map(([path, label, flags]) => ({ path, label: label || path.split("/").pop()!, brief: /\bbrief\b/.test(flags ?? "") }));
}

export function attachmentsBlock(list: Attachment[]): string {
  // "|" would split a label: it becomes "/".
  return `<!-- simplesaurus:attachments\n${list.map((a) => `${a.path} | ${a.label.replace(/\|/g, "/").replace(/-->/g, "→")}${a.brief ? " | brief" : ""}`).join("\n")}\n-->`;
}

function blockOf(node: PMNode): string | null {
  if (node.type.name !== "paragraph" || node.childCount !== 1) return null;
  const c = node.firstChild!;
  if (c.type.name !== "html") return null;
  return BLOCK.exec(c.attrs.value)?.[1] ?? null;
}

/** The document's attachments, and where the block is. */
export function readAttachments(doc: PMNode): { list: Attachment[]; pos: number | null; size: number } {
  let found: { list: Attachment[]; pos: number | null; size: number } = { list: [], pos: null, size: 0 };
  doc.forEach((n, off) => {
    const body = blockOf(n);
    if (body !== null) found = { list: parseAttachments(body), pos: off, size: n.nodeSize };
  });
  return found;
}

/** Replace the document's list (no list: no block). */
export function setAttachments(view: EditorView, list: Attachment[]) {
  const { state } = view;
  const { pos, size } = readAttachments(state.doc);
  const { schema } = state;
  let tr = state.tr;
  if (pos !== null) tr = tr.delete(pos, pos + size);
  if (list.length) tr = tr.insert(tr.doc.content.size, schema.nodes.paragraph.create(null, schema.nodes.html.create({ value: attachmentsBlock(list) })));
  view.dispatch(tr.setMeta("addToHistory", true));
}

/** Told when a document's list changes (an edit, undo, sync, a guest). */
const watchers = new Set<() => void>();
export const onAttachmentsChange = (f: () => void) => (watchers.add(f), () => watchers.delete(f));

/** Keeps the block out of sight, and tells the panel when the list changes. */
export const attachmentsMeta = $prose(
  () =>
    new Plugin({
      key: new PluginKey("attachments-meta"),
      view(view) {
        let last = JSON.stringify(readAttachments(view.state.doc).list);
        return {
          update(v, prev) {
            if (v.state.doc === prev.doc) return;
            const now = JSON.stringify(readAttachments(v.state.doc).list);
            if (now !== last) {
              last = now;
              for (const f of watchers) f();
            }
          },
        };
      },
      props: {
        decorations(state) {
          const { pos, size } = readAttachments(state.doc);
          return pos === null ? null : DecorationSet.create(state.doc, [Decoration.node(pos, pos + size, { class: "simplesaurus-meta" })]);
        },
      },
    }),
);
