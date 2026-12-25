// The open document's Publish button, in a folder where changes are drafts
// until they are published (locations.ts, `publish`): "Publish" for one the
// other side doesn't have, "Update" for a change to one it has. Beside the
// document's name, "Draft" says that what is on screen isn't out yet.

import { draftOf, publishDocument, type Draft } from "./locations";
import { errorText, h, onPress, toast } from "../ui";

export interface PublishButton {
  mark: HTMLElement;
  button: HTMLButtonElement;
  /** Look again: it was saved, renamed or synced. */
  look: () => void;
}

/** `doc` is the open document's id; `save` writes what was just typed. */
export function publishButton(o: { doc: () => string | null; save: () => Promise<unknown> }): PublishButton {
  const mark = h("span", { class: "doc-draft-mark", textContent: "Draft", hidden: true });
  const button = h("button", { class: "secondary publish-button", hidden: true });
  let draft: Draft | null = null;
  let asked = 0;

  const show = (d: Draft | null) => {
    draft = d;
    mark.hidden = button.hidden = !d;
    if (!d) return;
    const to = d.bridge.title;
    button.textContent = d.new ? "Publish" : "Update";
    button.title = d.new ? `Put this document on ${to}, where others can read it` : `Put your changes on ${to}, where others can read them`;
    mark.title = d.new ? `Only on this computer: it isn't on ${to} yet.` : `Your changes are only on this computer: ${to} has the document as it was.`;
  };
  const read = async () => {
    const id = o.doc();
    const mine = ++asked;
    const d = id ? await draftOf(id).catch(() => null) : null;
    if (mine === asked) show(d);
  };

  onPress(button, async () => {
    if (!draft) return;
    const to = draft.bridge.title;
    try {
      await o.save();
      // As it is now: it may have been renamed by that save.
      const id = o.doc();
      const d = id ? await draftOf(id) : null;
      const why = d ? await publishDocument(d) : null;
      toast(why ? `Not published: ${why}` : `Published to ${to}.`);
    } catch (e) {
      toast(`Couldn't publish: ${errorText(e)}`);
    }
    await read();
  });
  return { mark, button, look: () => void read() };
}
