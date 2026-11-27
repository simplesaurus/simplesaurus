// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import { Editor, rootCtx, defaultValueCtx, editorViewCtx, parserCtx } from "@milkdown/kit/core";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import type { EditorView } from "@milkdown/kit/prose/view";
import { agentEdits, changeTo, showAgentEdit, agentPeople, HIGHLIGHT_MS } from "../src/agent-edits";

async function editor(markdown: string) {
  const root = document.createElement("div");
  document.body.append(root);
  const e = await Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, root);
      ctx.set(defaultValueCtx, markdown);
    })
    .use(commonmark)
    .use(agentEdits)
    .create();
  const view = e.action((ctx) => ctx.get(editorViewCtx));
  const parse = (md: string) => e.action((ctx) => ctx.get(parserCtx)(md));
  return { view, parse };
}

/** Put `md` into the editor as the app does an outside change; what it added, as text. */
function apply(view: EditorView, next: ReturnType<Awaited<ReturnType<typeof editor>>["parse"]>) {
  const r = changeTo(view.state, next);
  view.dispatch(r.tr);
  return { ...r, texts: r.added.map((a) => view.state.doc.textBetween(a.from, a.to, "\n")) };
}

afterEach(() => vi.useRealTimers());

describe("outside changes go in as small edits", () => {
  it("changes only the words that changed, leaving the other paragraphs' elements alone", async () => {
    const { view, parse } = await editor("# Plan\n\nFirst point.\n\nSecond point.\n\nThird point.\n");
    const [title, first, , third] = Array.from(view.dom.children);
    const next = parse("# Plan\n\nFirst point.\n\nSecond point, now longer.\n\nThird point.\n");
    const r = apply(view, next);
    expect(view.state.doc.textContent).toBe(next.textContent);
    expect(r.tr.steps.length).toBe(1);
    expect(r.texts).toEqual([", now longer"]);
    // Not drawn again: what flickered when the whole document was replaced.
    const now = Array.from(view.dom.children);
    expect(now[0]).toBe(title);
    expect(now[1]).toBe(first);
    expect(now[3]).toBe(third);
  });

  it("finds separate changes far apart as separate pieces", async () => {
    const { view, parse } = await editor("A one.\n\nB two.\n\nC three.\n\nD four.\n");
    const r = apply(view, parse("A one.\n\nNew paragraph.\n\nB two.\n\nC three.\n\nD four, more.\n"));
    expect(r.texts).toEqual(["New paragraph.", ", more"]);
    expect(view.state.doc.textContent).toBe("A one.New paragraph.B two.C three.D four, more.");
  });

  it("handles deletions and no change at all", async () => {
    const { view, parse } = await editor("Keep.\n\nDrop me.\n\nKeep too.\n");
    const r = apply(view, parse("Keep.\n\nKeep too.\n"));
    expect(r.added).toEqual([]);
    expect(view.state.doc.textContent).toBe("Keep.Keep too.");
    expect(changeTo(view.state, parse("Keep.\n\nKeep too.\n")).tr.docChanged).toBe(false);
  });
});

describe("the agent, shown", () => {
  it("draws a cursor and highlights what it added, which fades after a few seconds", async () => {
    vi.useFakeTimers();
    const { view, parse } = await editor("One.\n\nTwo.\n");
    const r = apply(view, parse("One.\n\nTwo, from the agent.\n"));
    showAgentEdit(view, r.added, r.end);
    expect(view.dom.querySelector(".agent-cursor")?.textContent).toBe("Agent");
    expect(view.dom.querySelector(".agent-added")?.textContent).toBe(", from the agent");
    expect(agentPeople().map((p) => p.name)).toEqual(["Agent"]);
    vi.advanceTimersByTime(HIGHLIGHT_MS);
    expect(view.dom.querySelector(".agent-added.fading")).not.toBeNull();
    vi.advanceTimersByTime(1000);
    expect(view.dom.querySelector(".agent-added")).toBeNull();
    // The cursor and badge stay a little longer, then go.
    expect(view.dom.querySelector(".agent-cursor")).not.toBeNull();
    vi.advanceTimersByTime(5000);
    expect(view.dom.querySelector(".agent-cursor")).toBeNull();
    expect(agentPeople()).toEqual([]);
  });

  it("puts its cursor at the end of a new block's text", async () => {
    const { view, parse } = await editor("One.\n\nTwo.\n");
    const r = apply(view, parse("One.\n\n## New heading\n\nTwo.\n"));
    showAgentEdit(view, r.added, r.end);
    const caret = view.dom.querySelector(".agent-cursor")!;
    expect(caret.closest("h2")?.textContent).toContain("New heading");
  });
});

describe("what plugins fill in", () => {
  it("doesn't count a heading as changed for its id", async () => {
    const { view, parse } = await editor("# Plan\n\nA.\n\n## Next\n\nB.\n");
    const heading = view.dom.children[0];
    const r = apply(view, parse("# Plan\n\nA b.\n\n## Next\n\nB.\n"));
    expect(r.texts).toEqual([" b"]);
    expect(view.dom.children[0]).toBe(heading);
  });
});
