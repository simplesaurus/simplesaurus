// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
const opened: string[] = [];
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: (url: string) => void opened.push(url) }));
import { guardLinks } from "../src/link-guard";

guardLinks(window);
const settle = () => new Promise((r) => setTimeout(r, 20));
function link(href: string) {
  const a = document.createElement("a");
  a.setAttribute("href", href);
  a.innerHTML = "<b>words</b>";
  document.body.append(a);
  return a;
}
const press = (el: Element) => {
  const e = new MouseEvent("click", { bubbles: true, cancelable: true });
  el.dispatchEvent(e);
  return e;
};

describe("a press on a link never loads it in the window", () => {
  beforeEach(() => void (opened.length = 0));

  it("a web address nothing else took opens outside the app", async () => {
    const e = press(link("https://example.com/page").firstElementChild!);
    expect(e.defaultPrevented).toBe(true);
    await settle();
    expect(opened).toEqual(["https://example.com/page"]);
  });

  it("one a part of the app took is left to it", async () => {
    const a = link("https://example.com/mine");
    let mine = 0;
    a.addEventListener("click", (e) => { e.preventDefault(); mine++; });
    expect(press(a).defaultPrevented).toBe(true);
    await settle();
    expect([mine, opened]).toEqual([1, []]);
  });

  it("an address that isn't one to open (a file of the app's, a script) does nothing", async () => {
    for (const href of ["plan.md", "/other", "javascript:alert(1)", "file:///etc/passwd"]) expect(press(link(href)).defaultPrevented, href).toBe(true);
    await settle();
    expect(opened).toEqual([]);
  });

  it("in text being typed in, a press opens nothing (it puts the cursor there)", async () => {
    const a = link("https://example.com/editing");
    // (jsdom has no isContentEditable: what a browser says of a link in an editable page.)
    Object.defineProperty(a, "isContentEditable", { value: true });
    expect(press(a).defaultPrevented).toBe(true);
    await settle();
    expect(opened).toEqual([]);
  });

  it("a middle or right press loads nothing and opens nothing", async () => {
    const a = link("https://example.com/aux");
    for (const button of [1, 2]) {
      const e = new MouseEvent("auxclick", { bubbles: true, cancelable: true, button });
      a.dispatchEvent(e);
      expect(e.defaultPrevented).toBe(true);
    }
    await settle();
    expect(opened).toEqual([]);
  });

  it("a link within the page is the page's own", () => {
    expect(press(link("#heading")).defaultPrevented).toBe(false);
  });

  it("a press stopped on its way up still loads nothing", async () => {
    const a = link("https://example.com/stopped");
    a.addEventListener("click", (e) => e.stopPropagation());
    expect(press(a).defaultPrevented).toBe(true);
    await settle();
    expect(opened).toEqual([]);
  });
});
