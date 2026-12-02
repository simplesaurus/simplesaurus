// The editor as the app's documents meet it, for laws about what is
// written to a file: the real schema with the plugins that change what is
// saved (as tests/roundtrip.test.ts sets it up).
import { Editor, rootCtx, defaultValueCtx } from "@milkdown/kit/core";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { getMarkdown } from "@milkdown/kit/utils";
import { emoji } from "../../src/emoji";
import { references } from "../../src/references";
import { archivePlugin } from "../../src/archive-store";
import { citePreview } from "../../src/cite-preview";

/** What the editor writes for a file holding `markdown`, opened and saved
 *  with nothing changed. */
export async function saved(markdown: string): Promise<string> {
  const root = document.createElement("div");
  document.body.append(root);
  const e = await Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, root);
      ctx.set(defaultValueCtx, markdown);
    })
    .use(commonmark)
    .use(gfm)
    .use(emoji)
    .use(references)
    .use(citePreview)
    .use(archivePlugin(() => {}))
    .create();
  try {
    return e.action(getMarkdown());
  } finally {
    await e.destroy();
    root.remove();
  }
}
