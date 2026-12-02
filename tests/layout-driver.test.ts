// The layout the app is in (src/layout-driver.ts): events go in one at a
// time, and whoever draws hears of each change and of nothing else.
import { beforeEach, describe, expect, it } from "vitest";
import { layoutNow, onLayout, putLayout, send } from "../src/layout-driver";
import { docId } from "../src/layout/kinds";
import { initialLayout, type Layout } from "../src/layout/layout";

const doc = docId("notes.md");

describe("the layout the app is in", () => {
  beforeEach(() => putLayout(initialLayout({ kind: "all" })));

  it("moves to the layout the machine gives, and tells who is listening what changed and why", () => {
    const heard: [Layout, Layout, string][] = [];
    const stop = onLayout((now, was, by) => heard.push([now, was, by.kind]));
    const home = layoutNow();
    const opened = send({ kind: "openDocument", doc, place: "library" });
    expect(opened.screen.kind).toBe("document");
    expect(layoutNow()).toBe(opened);
    expect(heard).toEqual([[opened, home, "openDocument"]]);
    stop();
    send({ kind: "back", tab: { kind: "all" } });
    expect(heard.length).toBe(1);
  });

  it("tells nobody when an event changes nothing", () => {
    let heard = 0;
    const stop = onLayout(() => heard++);
    const before = layoutNow();
    expect(send({ kind: "closeWindow" })).toBe(before);
    expect(heard).toBe(0);
    stop();
  });

  it("shows the closing notice at the request, takes it away when the person stays, and ends closed", () => {
    send({ kind: "openDocument", doc, place: "library" });
    const before = layoutNow();
    expect(send({ kind: "closeRequested" }).windows).toEqual([{ kind: "closing", says: "saving" }]);
    expect(send({ kind: "closingSlow" }).windows).toEqual([{ kind: "closing", says: "stillSaving" }]);
    send({ kind: "closingSaveFailed" });
    expect(layoutNow().windows.at(-1)).toEqual({ kind: "unsaved", then: { kind: "closeApp" } });
    expect(send({ kind: "answer", yes: false })).toEqual(before);
    send({ kind: "closeRequested" });
    expect(send({ kind: "closingDone" }).screen).toEqual({ kind: "closed" });
  });

  it("asks while closing from the home page too, about a document left earlier that still isn't saved", () => {
    send({ kind: "closeRequested" });
    send({ kind: "closingSaveFailed" });
    expect(layoutNow().windows.at(-1)).toEqual({ kind: "unsaved", then: { kind: "closeApp" } });
    expect(send({ kind: "answer", yes: true }).windows).toEqual([{ kind: "closing", says: "saving" }]);
  });
});
