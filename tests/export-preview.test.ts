// @vitest-environment jsdom
// The PDF preview in Export (src/export.ts) runs the page in a frame with no
// access to the window: the page prints and scales itself when asked
// (src/print.ts), and the window only sends it messages.
import { afterEach, describe, expect, it, vi } from "vitest";
import { onDocument } from "./on-screen";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { openExportDialog } from "../src/export";
import { buildDocument } from "../src/print";

const A4 = { name: "A4", width: 210, height: 297 };

afterEach(() => {
  document.body.innerHTML = "";
  localStorage.clear();
});

describe("the Export window's PDF preview", () => {
  const open = () => {
    localStorage.setItem("simplesaurus:export", JSON.stringify({ format: "pdf" }));
    onDocument();
    openExportDialog({ title: "T", paged: true, layout: "a4", markdown: () => "# T\n\nHi\n", file: () => "# T\n\nHi\n" }, { style: "apa", setStyle: () => {} });
    return document.querySelector<HTMLIFrameElement>(".export-frame")!;
  };

  it("runs the page apart from the window", () => {
    const frame = open();
    const sandbox = (frame.getAttribute("sandbox") ?? "").split(/\s+/);
    expect(sandbox).toContain("allow-scripts");
    expect(sandbox).not.toContain("allow-same-origin");
  });

  it("never reaches into the page: it prints by sending a message", () => {
    const frame = open();
    let reached = false;
    Object.defineProperty(frame, "contentDocument", { get: () => ((reached = true), null) });
    const win = frame.contentWindow!;
    const post = vi.spyOn(win, "postMessage").mockImplementation(() => {});
    const print = vi.spyOn(win, "print").mockImplementation(() => {});
    frame.dispatchEvent(new Event("load"));
    document.querySelector<HTMLButtonElement>(".print")!.click();
    expect(reached).toBe(false);
    expect(print).not.toHaveBeenCalled();
    expect(post).toHaveBeenCalledWith("print", "*");
  });
});

describe("the preview page's own script", () => {
  /** The scripts of a built page, run in this document as the page would. */
  const preview = (html: string) => {
    const d = new DOMParser().parseFromString(html, "text/html");
    const s = d.getElementById("pl-preview");
    return { script: s, nonce: /'nonce-([^']+)'/.exec(html)?.[1] };
  };

  it("is only in the preview, and carries the page's nonce", () => {
    const p = preview(buildDocument("Hi\n", { title: "T", preset: "simplesaurus", paper: A4, authorDate: true, preview: true }));
    expect(p.script).not.toBeNull();
    expect(p.script!.getAttribute("nonce")).toBe(p.nonce);
    expect(preview(buildDocument("Hi\n", { title: "T", preset: "simplesaurus", paper: A4, authorDate: true, preview: false })).script).toBeNull();
    expect(preview(buildDocument("Hi\n", { title: "T", preset: "simplesaurus", paper: null, authorDate: true })).script).toBeNull();
  });

  /** Run the preview script against a page of `pageWidth` in a window `innerWidth` wide. */
  const run = (pageWidth: number, innerWidth: number) => {
    const p = preview(buildDocument("Hi\n", { title: "T", preset: "simplesaurus", paper: A4, authorDate: true, preview: true }));
    document.body.innerHTML = `<div class="page"></div>`;
    Object.defineProperty(document.querySelector(".page")!, "offsetWidth", { get: () => pageWidth });
    vi.spyOn(window, "innerWidth", "get").mockReturnValue(innerWidth);
    const added: [string, EventListenerOrEventListenerObject][] = [];
    const add = window.addEventListener.bind(window);
    vi.spyOn(window, "addEventListener").mockImplementation((type: string, fn: EventListenerOrEventListenerObject, o?: boolean | AddEventListenerOptions) => {
      added.push([type, fn]);
      add(type, fn, o);
    });
    new Function(p.script!.textContent!)();
    vi.mocked(window.addEventListener).mockRestore();
    return () => added.forEach(([type, fn]) => window.removeEventListener(type, fn));
  };

  it("prints when its parent asks, and only its parent", () => {
    const done = run(800, 1200);
    const print = vi.spyOn(window, "print").mockImplementation(() => {});
    window.dispatchEvent(new MessageEvent("message", { data: "print", source: null }));
    expect(print).not.toHaveBeenCalled();
    window.dispatchEvent(new MessageEvent("message", { data: "something else", source: window.parent }));
    expect(print).not.toHaveBeenCalled();
    window.dispatchEvent(new MessageEvent("message", { data: "print", source: window.parent }));
    expect(print).toHaveBeenCalledTimes(1);
    done();
    vi.restoreAllMocks();
  });

  it("scales its sheet down to fit the frame once it has loaded, never up", () => {
    let done = run(800 - 32, 400);
    window.dispatchEvent(new Event("load"));
    expect(document.documentElement.style.zoom).toBe("0.5");
    done();
    vi.restoreAllMocks();
    done = run(300, 1200);
    window.dispatchEvent(new Event("load"));
    expect(document.documentElement.style.zoom).toBe("1");
    done();
    vi.restoreAllMocks();
  });
});
