// @vitest-environment jsdom
// Decisions in the editor: the file comes back as it was, the comments are
// hidden, the box has a heading per option, and choosing writes the choice.
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { Editor, rootCtx, defaultValueCtx, editorViewCtx } from "@milkdown/kit/core";
import type { Ctx } from "@milkdown/kit/ctx";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { reviewSchema } from "../src/review/model";
import { reviewPlugin, fileMarkdown } from "../src/review/plugin";
import { metaToEnd } from "../src/format/meta";
import { decisionMarkdown, parseDecisions, parseOptionsText } from "../src/decisions/format";
import { decisionsPlugin, scanDecisions, setChoice } from "../src/decisions/plugin";

const ART = "```text\n┌─────┐     ┌─────┐\n│ API │ ──> │ DB  │\n└─────┘     └─────┘\n```";
const { briefing, options } = parseOptionsText(`The web app calls the API directly today.

### Option: REST calls (recommended)

What we run already.

${ART}

### Option: A message queue

Retries for free; one more thing to run.
`);
const DOC = `# Plan\n\n## Decisions\n\n${decisionMarkdown("d1", "How should the services talk?", briefing, options)}\n\n## Risks\n\nNone yet.\n`;

async function editor(md = DOC) {
  const root = document.createElement("div");
  document.body.append(root);
  let c!: Ctx;
  const e = await Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, root);
      ctx.set(defaultValueCtx, md);
      c = ctx;
    })
    .use(commonmark).use(gfm).use(reviewSchema).use(reviewPlugin()).use(decisionsPlugin)
    .create();
  await new Promise((r) => setTimeout(r, 10));
  const view = e.action((ctx) => ctx.get(editorViewCtx));
  return { view, file: () => metaToEnd(fileMarkdown(c, view.state.doc)) };
}

describe("decisions in the editor", () => {
  afterEach(() => document.body.replaceChildren());

  it("load and save unchanged", async () => {
    const { file } = await editor();
    expect(file()).toBe(DOC);
  });

  it("hide the comments and show a heading for the decision and each option", async () => {
    const { view } = await editor();
    expect(view.dom.querySelectorAll(".decision-marker")).toHaveLength(4);
    expect(view.dom.querySelector(".decision-head")?.textContent).toBe("Decision2 options to choose fromRead them, then press Choose on the one you want.");
    const heads = [...view.dom.querySelectorAll(".decision-option-head")].map((h) => h.textContent);
    expect(heads).toEqual(["AOption AClaude recommendsChoose A", "BOption BChoose B"]);
    expect(view.dom.querySelectorAll(".decision-part").length).toBeGreaterThanOrEqual(6);
    expect(scanDecisions(view.state.doc).decisions[0]).toMatchObject({ id: "d1", question: "How should the services talk?", chose: null });
  });

  it("record a choice in the file, fold the others, and open again", async () => {
    const { view, file } = await editor();
    setChoice(view, "d1", "b", "We need retries");
    expect(parseDecisions(file())[0]).toMatchObject({ chose: "b", why: "We need retries" });
    expect(file()).toBe(DOC.replace("<!--decision: d1-->", "<!--decision: d1 chose=b why: We need retries-->"));
    expect(view.dom.querySelector(".decision-head")?.textContent).toBe("DecisionDecided");
    // Option A is folded away; its heading isn't drawn.
    expect([...view.dom.querySelectorAll(".decision-option-head")].map((h) => h.textContent)).toEqual(["BOption BChosen"]);
    expect(view.dom.querySelectorAll(".decision-option.folded").length).toBeGreaterThan(0);
    const show = [...view.dom.querySelectorAll<HTMLButtonElement>(".decision-foot button")].find((b) => b.textContent!.startsWith("Show"))!;
    expect(view.dom.querySelector(".decision-why")?.textContent).toBe("Why: We need retries");
    show.click();
    expect(view.dom.querySelectorAll(".decision-option.folded")).toHaveLength(0);
    expect([...view.dom.querySelectorAll(".decision-option-head")].map((h) => h.textContent)).toEqual(["AOption AClaude recommendsNot chosen", "BOption BChosen"]);
    setChoice(view, "d1", null);
    expect(file()).toBe(DOC);
  });
});
