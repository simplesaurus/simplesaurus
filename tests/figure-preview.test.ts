// @vitest-environment jsdom
// Hovering "Figure N" shows that figure: its picture and its caption.
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { Editor, rootCtx, defaultValueCtx, editorViewCtx } from "@milkdown/kit/core";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { reviewSchema } from "../src/review/model";
import { reviewPlugin } from "../src/review/plugin";
import { figurePlugin } from "../src/figure-plugin";
import { figurePreview } from "../src/figure-preview";
import { diagramCaption, figureMarkdown, renumberFigures } from "../src/figures";

const IMG = "https://web.archive.org/web/20261117093000id_/https://example.com/a.png";
const ART = "┌───┐\n│ A │\n└───┘";
const DOC = renumberFigures(
  [
    "# Doc",
    "",
    "See [[fig:fig-a]], [[fig:fig-chart]] and [[fig:gone]].",
    "",
    figureMarkdown({ id: "fig-a", source: "valkey", adapted: false, original: "https://example.com/a.png" }, IMG, "Request latency", "Valkey 8.0 performance"),
    "",
    "```text\n" + ART + "\n```",
    "",
    diagramCaption("fig-chart", "The parts"),
    "",
    "[^valkey]: Linux Foundation (2024). *Valkey 8.0 performance*. <https://valkey.io>",
    "",
  ].join("\n"),
);

async function editor() {
  const root = document.createElement("div");
  document.body.append(root);
  const e = await Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, root);
      ctx.set(defaultValueCtx, DOC);
    })
    .use(commonmark).use(gfm).use(reviewSchema).use(reviewPlugin()).use(figurePlugin).use(figurePreview)
    .create();
  await new Promise((r) => setTimeout(r, 10));
  return e.action((ctx) => ctx.get(editorViewCtx));
}

const card = () => document.querySelector<HTMLElement>(".figure-card")!;

function hover(el: Element) {
  vi.useFakeTimers();
  el.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
  vi.advanceTimersByTime(500);
  vi.useRealTimers();
}

describe("figure preview", () => {
  afterEach(() => document.body.replaceChildren());

  it("shows a diagram's drawing and caption when its reference is hovered", async () => {
    const view = await editor();
    const refs = view.dom.querySelectorAll(".figure-ref");
    expect([...refs].map((r) => r.textContent)).toEqual(["Figure 1", "Figure 2", "Figure ?"]);
    expect(card().hidden).toBe(true);
    hover(refs[1]);
    expect(card().hidden).toBe(false);
    expect(card().querySelector(".figure-card-art")?.textContent).toBe(ART);
    expect(card().querySelector(".figure-card-caption")?.textContent).toBe("Figure 2. The parts.");
    expect(card().querySelector("button")?.textContent).toBe("Go to figure");
  });

  it("shows an image figure's picture", async () => {
    const view = await editor();
    hover(view.dom.querySelectorAll(".figure-ref")[0]);
    expect(card().querySelector<HTMLImageElement>(".figure-card-image")?.src).toBe(IMG);
    expect(card().querySelector(".figure-card-caption")?.textContent).toMatch(/^Figure 1\. Request latency\./);
  });

  it("says so when the figure is gone", async () => {
    const view = await editor();
    hover(view.dom.querySelectorAll(".figure-ref")[2]);
    expect(card().textContent).toBe("This figure isn't in the document any more.");
  });
});
