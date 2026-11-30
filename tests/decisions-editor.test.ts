// @vitest-environment jsdom
// Decisions in the editor: the file comes back as it was, the comments are
// hidden, the box has a heading per option, and choosing writes the choice.
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { Editor, rootCtx, defaultValueCtx, editorViewCtx, remarkStringifyOptionsCtx } from "@milkdown/kit/core";
import type { Ctx } from "@milkdown/kit/ctx";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { reviewSchema } from "../src/review/model";
import { reviewPlugin, fileMarkdown } from "../src/review/plugin";
import { metaToEnd } from "../src/format/meta";
import { decisionMarkdown, parseDecisions, parseOptionsText } from "../src/decisions/format";
import { forEditor } from "../src/format/meta";
import { decisionsPlugin, scanDecisions, setChoice } from "../src/decisions/plugin";

const ART = "```text\n┌─────┐     ┌─────┐\n│ API │ ──> │ DB  │\n└─────┘     └─────┘\n```";
const { briefing, options } = parseOptionsText(`The web app calls the API directly today.

### Option: REST calls (recommended)

What we run already.

${ART}

### Option: A message queue

Retries for free; one more thing to run.
`);
const DOC = `# Plan\n\n## Decisions\n\n${decisionMarkdown("How should the services talk?", briefing, options, 3)}\n\n## Risks\n\nNone yet.\n`;

async function editor(md = DOC) {
  const root = document.createElement("div");
  document.body.append(root);
  let c!: Ctx;
  const e = await Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, root);
      ctx.set(defaultValueCtx, forEditor(md));
      // As the app writes lists (app.ts).
      ctx.update(remarkStringifyOptionsCtx, (o) => ({ ...o, bullet: "-" as const }));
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

  it("draw a box over the headings, with a Choose button per option, and hide the list", async () => {
    const { view } = await editor();
    expect(view.dom.querySelector(".decision-head")?.textContent).toBe("Decision2 options to choose fromRead them, then press Choose on the one you want.");
    const heads = [...view.dom.querySelectorAll(".decision-option-head")].map((h) => h.textContent);
    expect(heads).toEqual(["Claude recommendsChoose A", "Choose B"]);
    expect(view.dom.querySelectorAll(".decision-list")).toHaveLength(2);
    expect(view.dom.querySelector(".decision-rec")?.textContent).toBe(" (recommended)");
    expect(scanDecisions(view.state.doc).decisions[0]).toMatchObject({ id: "d1", question: "How should the services talk?", chose: null });
  });

  it("record a choice by ticking its box, fold the others, and open again", async () => {
    const { view, file } = await editor();
    setChoice(view, "d1", "b", "We need retries");
    expect(parseDecisions(file())[0]).toMatchObject({ chose: "b", why: "We need retries" });
    expect(file()).toBe(DOC.replace("- [ ] B.", "- [x] B.").replace("A message queue\n\n## Risks", "A message queue\n\nWhy: We need retries\n\n## Risks"));
    expect(view.dom.querySelector(".decision-head")?.textContent).toBe("DecisionDecided");
    // Option A is folded away; its band isn't drawn.
    expect([...view.dom.querySelectorAll(".decision-option-head")].map((h) => h.textContent)).toEqual(["Chosen"]);
    expect(view.dom.querySelectorAll(".decision-option.folded").length).toBeGreaterThan(0);
    const show = [...view.dom.querySelectorAll<HTMLButtonElement>(".decision-foot button")].find((b) => b.textContent!.startsWith("Show"))!;
    expect(view.dom.querySelector(".decision-why-para")?.textContent).toBe("Why: We need retries");
    show.click();
    expect(view.dom.querySelectorAll(".decision-option.folded")).toHaveLength(0);
    expect([...view.dom.querySelectorAll(".decision-option-head")].map((h) => h.textContent)).toEqual(["Claude recommendsNot chosen", "Chosen"]);
    setChoice(view, "d1", null);
    expect(file()).toBe(DOC);
  });

  it("open a document in the old comment form as the new", async () => {
    const old = DOC.replace(/### Decision: [\s\S]*?- \[ \] B\. A message queue/, "<!--decision: d1 chose=a-->\n\n**Decision: How should the services talk?**\n\nThe web app calls the API directly today.\n\n<!--option: a recommended-->\n\n**REST calls**\n\nWhat we run already.\n\n<!--option: b-->\n\n**A message queue**\n\nRetries for free.\n\n<!--/decision-->");
    const { view, file } = await editor(old);
    expect(scanDecisions(view.state.doc).decisions[0]).toMatchObject({ chose: "a" });
    expect(file()).not.toContain("<!--");
    expect(file()).toContain("- [x] A. REST calls\n- [ ] B. A message queue");
  });
});
