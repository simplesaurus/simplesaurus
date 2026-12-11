// @vitest-environment jsdom
// How tables are written to the file (src/table-form.ts).
import { describe, expect, it } from "vitest";
import { Editor, rootCtx, defaultValueCtx, editorViewCtx, serializerCtx } from "@milkdown/kit/core";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { TABLE_WIDTH, tableStringify, tidyRule } from "../src/table-form";

async function written(markdown: string): Promise<string> {
  const root = document.createElement("div");
  document.body.append(root);
  const e = await Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, root);
      ctx.set(defaultValueCtx, markdown);
    })
    .config(tableStringify)
    .use(commonmark).use(gfm)
    .create();
  return e.action((ctx) => ctx.get(serializerCtx)(ctx.get(editorViewCtx).state.doc)).trim();
}

const SHORT = "| Key | Action |\n|---|:-:|\n| Ctrl+S | Save now |\n| F1 | This documentation |";
const LONG =
  "| What | Where it lives | What it unlocks |\n|---|---|--:|\n| The key pair | `/.keys/private.pem` on the shared keys volume | Every stored connection password, the run secret and instance secret inside a queued task, Git SSH keys |\n| Run secrets | Not stored | The other half of a run's seeds, a \\| b |";

describe("a table in the file", () => {
  it("has its columns lined up when it fits", async () => {
    expect(await written(SHORT)).toBe("| Key    |       Action       |\n| ------ | :----------------: |\n| Ctrl+S |      Save now      |\n| F1     | This documentation |");
  });

  it("is written with no padding when lined up it would be wider than the limit", async () => {
    const out = await written(LONG);
    expect(out).toBe(
      "| What | Where it lives | What it unlocks |\n| --- | --- | ---: |\n| The key pair | `/.keys/private.pem` on the shared keys volume | Every stored connection password, the run secret and instance secret inside a queued task, Git SSH keys |\n| Run secrets | Not stored | The other half of a run's seeds, a \\| b |",
    );
    // And read back, it is written the same.
    expect(await written(out)).toBe(out);
  });

  it("is lined up at the limit and not one past it", async () => {
    const row = (n: number) => `| a | ${"x".repeat(n)} |`;
    const table = (n: number) => `| A | B |\n|---|---|\n${row(n)}`;
    // "| a | " is 6, " |" is 2.
    const fits = await written(table(TABLE_WIDTH - 8));
    expect(fits.split("\n")[1]).toMatch(/^\| - \| -{10,} \|$/);
    expect((await written(table(TABLE_WIDTH - 7))).split("\n")[1]).toBe("| --- | --- |");
  });

  it("keeps each column's alignment in the rule line", () => {
    expect(tidyRule("| a | b | c |\n| - | :-: | -: |\n| 1 | 2 | 3 |")).toBe("| a | b | c |\n| --- | :---: | ---: |\n| 1 | 2 | 3 |");
  });
});
