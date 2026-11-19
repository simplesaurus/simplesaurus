// A document's attachments (attachments.rs has the files): its list, kept
// in a hidden block at the end of the document, like archived links.
//
//   <!-- simplesaurus:attachments
//   .attachments/essay-brief-3f9a1c2e.pdf | Assignment brief | brief
//   .attachments/rubric-77ab0d11.docx | Marking rubric
//   -->

import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { attachmentsBlock, parseAttachments, type Attachment } from "./format/meta";
import { lastMeta, replaceMeta } from "./meta-blocks";
import type { Node as PMNode } from "@milkdown/kit/prose/model";

export type { Attachment };

/** The document's attachments. */
export const readAttachments = (doc: PMNode): Attachment[] => parseAttachments(lastMeta(doc, "attachments"));

/** Replace the document's list (no list: no block). */
export function setAttachments(view: EditorView, list: Attachment[]) {
  view.dispatch(replaceMeta(view.state.tr, "attachments", attachmentsBlock(list)).setMeta("addToHistory", true));
}

/** Told when a document's list changes (an edit, undo, sync, a guest). */
const watchers = new Set<() => void>();
export const onAttachmentsChange = (f: () => void) => (watchers.add(f), () => watchers.delete(f));

/** Tells the panel when the list changes. */
export const attachmentsMeta = $prose(
  () =>
    new Plugin({
      key: new PluginKey("attachments-meta"),
      view(view) {
        let last = JSON.stringify(readAttachments(view.state.doc));
        return {
          update(v, prev) {
            if (v.state.doc === prev.doc) return;
            const now = JSON.stringify(readAttachments(v.state.doc));
            if (now !== last) {
              last = now;
              for (const f of watchers) f();
            }
          },
        };
      },
    }),
);
