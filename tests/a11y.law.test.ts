// @vitest-environment jsdom
// The law of the screen reader registry (src/a11y/registry.ts): nothing is
// part of a document, or drawn into one, without an entry saying how a
// screen reader reads it. A new block, mark, widget or key fails here
// until it has one.
import fs from "node:fs";
import path from "node:path";
import { describe as group, expect, it } from "vitest";
import { Editor, rootCtx, defaultValueCtx, schemaCtx, editorViewCtx } from "@milkdown/kit/core";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { imageBlockComponent } from "@milkdown/kit/component/image-block";
import { TextSelection } from "@milkdown/kit/prose/state";
import { highlightMark } from "../src/highlight";
import { reviewSchema } from "../src/review/model";
import { maths } from "../src/maths";
import { references } from "../src/references";
import { describe, drawingInWords, KEYS, MARKS, NODES, stopOf, unregistered, WIDGETS, wordsOfDrawing } from "../src/a11y/registry";
import { a11y, act, actionOf, nextStop, sectionOf, whereInWords } from "../src/a11y/plugin";
import { dress } from "../src/a11y/widgets";
import { announcer, lastSaid } from "../src/a11y/announce";
import { asDialog, regions } from "../src/a11y/regions";
import { sectionsOf } from "../src/a11y/sections";
import { clock, enlarge, close, HOLD, pressed, targetAt, watchReading } from "../src/a11y/read-aloud";
import { describeElement, unnamed } from "../src/a11y/element";
import { nameTableButtons, nameTopBar, topBarName } from "../src/a11y/names";
import { hoverHints } from "../src/a11y/hints";
import { paced, wordsOf } from "../src/a11y/speech";
import { KINDS } from "../src/diagrams/render";
import { diagramInWords, IN_WORDS } from "../src/diagrams/in-words";

// jsdom lays nothing out; scrolling to the cursor asks where it is.
const nowhere = () => [{ left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 }] as unknown as DOMRectList;
Range.prototype.getClientRects = nowhere;
Element.prototype.getClientRects = nowhere;
Range.prototype.getBoundingClientRect = () => nowhere()[0] as DOMRect;

/** Every file of the app's own code. */
// (Joined with "/" on every system: the lists below are written that way,
// and Windows's own separator failed them on the v0.3.0 installer.)
function sources(dir = "src"): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(path.posix.join(dir, e.name)) : e.name.endsWith(".ts") ? [path.posix.join(dir, e.name)] : []));
}

/** The files that add a kind of block or mark to documents: each is in the editor made below. */
const SCHEMA_FILES = ["src/highlight.ts", "src/maths.ts", "src/review/model.ts"];

async function editor(markdown = "") {
  const root = document.createElement("div");
  document.body.append(root);
  const e = await Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, root);
      ctx.set(defaultValueCtx, markdown);
    })
    .use(commonmark)
    .use(gfm)
    .use(imageBlockComponent)
    .use(highlightMark)
    .use(reviewSchema)
    .use(maths)
    .use(references)
    .use(a11y(() => "Plan"))
    .create();
  return { e, root, view: e.ctx.get(editorViewCtx) };
}

const DOC = ["# Plan", "", "Opening words.", "", "## Parts", "", "- one", "- two", "", "| a | b |", "| - | - |", "| 1 | 2 |", "", "```text", "┌────────┐   ┌────────┐", "│ Client │──▶│ Server │", "└────────┘   └────────┘", "```", "", "## Costs", "", "> quoted", "", "Last words."].join("\n");

group("the screen reader registry", () => {
  it("has an entry for every kind of block and mark a document can hold, and none for kinds that are gone", async () => {
    const { e } = await editor();
    const schema = e.ctx.get(schemaCtx);
    expect(unregistered(schema)).toEqual([]);
    expect(Object.keys(NODES).filter((n) => !(n in schema.nodes))).toEqual([]);
    expect(Object.keys(MARKS).filter((m) => !(m in schema.marks))).toEqual([]);
    await e.destroy();
  });

  it("is checked against every file that adds a kind of block or mark", () => {
    const adding = sources().filter((f) => /\$(node|mark)Schema\(/.test(fs.readFileSync(f, "utf8")));
    expect(adding.sort(), "a new file adds to the schema: use it in this test's editor, add its names to the registry, then list it here").toEqual(SCHEMA_FILES);
  });

  it("says what every top-level kind of block is, and each labelled kind has its label", () => {
    for (const [name, entry] of Object.entries(NODES)) {
      if (entry.reads === "part") continue;
      expect(entry.says, `${name} needs words for what it is`).toBeTypeOf("function");
      if (entry.reads === "labelled") expect(entry.label ?? entry.says, name).toBeTypeOf("function");
    }
  });

  it("draws every widget through the one helper, with a kind the registry knows", () => {
    // (The helper's kind is typed as a key of WIDGETS, so a call with another kind doesn't compile.)
    const direct = sources().filter((f) => f !== "src/a11y/widgets.ts" && /Decoration\s*\.widget\(/.test(fs.readFileSync(f, "utf8")));
    // CodeMirror's own widgets (another library's Decoration): each hides itself.
    expect(direct).toEqual(["src/code-pages.ts"]);
    expect(fs.readFileSync("src/code-pages.ts", "utf8")).toMatch(/aria-hidden/);
    const used = new Set(sources().flatMap((f) => [...fs.readFileSync(f, "utf8").matchAll(/\bwidget\("([a-z-]+)",/g)].map((m) => m[1])));
    expect(Object.keys(WIDGETS).filter((k) => !used.has(k)), "entries for widgets nothing draws").toEqual([]);
    for (const [kind, entry] of Object.entries(WIDGETS)) expect(entry.why.length, kind).toBeGreaterThan(5);
  });

  it("hides what is only for the eye and names what isn't, keeping a name the widget gave itself", () => {
    const ink = dress("selection-ink", document.createElement("div")) as HTMLElement;
    expect(ink.getAttribute("aria-hidden")).toBe("true");
    const bar = dress("diagram-bar", document.createElement("div")) as HTMLElement;
    expect([bar.getAttribute("role"), bar.getAttribute("aria-label"), bar.hasAttribute("aria-hidden")]).toEqual(["toolbar", "Diagram", false]);
    const own = document.createElement("div");
    own.setAttribute("aria-label", "Page 3");
    expect((dress("page-break", own) as HTMLElement).getAttribute("aria-label")).toBe("Page 3");
  });

  it("lists every key it adds in the guide", () => {
    const guide = fs.readFileSync("src/docs/guide.md", "utf8");
    for (const k of KEYS) for (const keys of k.keys.split(" / ")) expect(guide, keys).toContain(keys);
  });
});

group("a document, for a screen reader", () => {
  it("is named, keeps its blocks' own elements, and labels a drawing with its words", async () => {
    const { e, root } = await editor(DOC);
    const pm = root.querySelector(".ProseMirror")!;
    expect(pm.getAttribute("aria-label")).toBe("Plan, document");
    // A multi-line text box, as rich text editors are, with its blocks the ordinary elements inside it.
    expect([pm.getAttribute("role"), pm.getAttribute("aria-multiline")]).toEqual(["textbox", "true"]);
    expect([pm.querySelectorAll("h1, h2").length, pm.querySelectorAll("ul > li").length, pm.querySelectorAll("table").length, pm.querySelectorAll("blockquote").length]).toEqual([3, 2, 1, 1]);
    const drawing = pm.querySelector("[aria-roledescription='diagram']")!;
    // (Drawn by hand, with no source: its words. One made by the app is described from its source.)
    expect(drawing.getAttribute("aria-label")).toBe("Diagram with 2 labels: Client, Server.");
    // Each paragraph is a section with a name: its heading's, when it is straight under one.
    expect([...pm.querySelectorAll("p[role=group]")].map((p) => p.getAttribute("aria-label"))).toEqual(["Plan", "Paragraph starting Last words."]);
    await e.destroy();
  });

  it("puts a drawing into words without its lines", () => {
    expect(wordsOfDrawing("┌──────────┐\n│ Read (1) │──▶ Write 50%\n└──────────┘")).toEqual(["Read (1)", "Write 50%"]);
    expect(drawingInWords("────")).toBe("Diagram");
  });

  it("moves by heading and by any stop, and says where it landed", async () => {
    announcer();
    const { e, view } = await editor(DOC);
    const { doc } = view.state;
    const kinds: (string | null)[] = [];
    doc.forEach((n) => kinds.push(stopOf(n)));
    expect(kinds).toEqual(["heading", null, "heading", "list", "table", "diagram", "heading", "quote", null]);
    expect(nextStop(doc, 0, 1, ["heading"])?.index).toBe(2);
    expect(nextStop(doc, 2, 1)?.index).toBe(3);
    expect(nextStop(doc, 0, -1)).toBeNull();
    expect(sectionOf(doc, 3)).toEqual(["Plan", "Parts"]);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, 1)));
    expect(act(view, "next-heading")).toBe(true);
    expect(view.state.selection.$from.parent.textContent).toBe("Parts");
    act(view, "next-stop");
    act(view, "next-stop");
    expect(whereInWords(view.state)).toBe("Table, 2 rows, 2 columns: a, b. In Plan, Parts. Block 5 of 9");
    await new Promise((r) => setTimeout(r, 60));
    expect(lastSaid()).toBe(describe(view.state.doc.child(4)));
    // The end: said, and the cursor stays.
    for (let i = 0; i < 6; i++) act(view, "next-heading");
    await new Promise((r) => setTimeout(r, 60));
    expect(lastSaid()).toBe("No more headings");
    await e.destroy();
  });

  it("takes the keys the registry lists, and leaves every other key alone", () => {
    const key = (key: string, mods: Partial<Record<"altKey" | "shiftKey" | "ctrlKey" | "metaKey", boolean>> = {}) => actionOf({ key, altKey: false, shiftKey: false, ctrlKey: false, metaKey: false, ...mods });
    expect([key("PageDown", { altKey: true }), key("PageUp", { altKey: true }), key("PageDown", { altKey: true, shiftKey: true }), key("Enter", { altKey: true })]).toEqual(["next-heading", "previous-heading", "next-stop", "follow-citation"]);
    expect([key("PageDown"), key("Enter"), key("PageDown", { altKey: true, ctrlKey: true }), key("F2"), key("h", { altKey: true })]).toEqual([null, null, null, null, null]);
    expect([key("r", { ctrlKey: true }), key("e", { ctrlKey: true }), key("E", { ctrlKey: true, shiftKey: true }), key("r")]).toEqual(["read-aloud", "enlarge", null, null]);
  });
});

group("the window, for a screen reader and the keyboard", () => {
  it("names a window opened over the app by its heading", () => {
    const d = document.createElement("div");
    d.innerHTML = "<h2>Export</h2><button>Close</button>";
    asDialog(d);
    expect([d.getAttribute("role"), d.getAttribute("aria-modal"), document.createElement("div").id, d.querySelector("h2")!.id === d.getAttribute("aria-labelledby")]).toEqual(["dialog", "true", "", true]);
  });

  it("finds the parts of the window F6 moves between, by what they are", () => {
    const page = document.createElement("div");
    page.innerHTML = `<header class="doc-bar"><button>Back</button></header><div class="editor-body"><aside><button>Attach</button></aside><div class="editor-center"><div contenteditable="true"></div></div><div data-region="Sources"><button>Add</button></div><div class="empty"></div></div>`;
    document.body.append(page);
    // (jsdom lays nothing out: every element counts as on the screen only if offsetParent is given.)
    for (const el of page.querySelectorAll<HTMLElement>("*")) Object.defineProperty(el, "offsetParent", { value: page });
    expect(regions(page).map((r) => r.name)).toEqual(["Toolbar", "Panel", "Document", "Sources"]);
    page.remove();
  });
});

group("sections, enlarged and read aloud", () => {
  it("describes every kind of diagram in plain English, from its own example", () => {
    expect(Object.keys(IN_WORDS).sort()).toEqual(KINDS.map((k) => k.kind).sort());
    for (const k of KINDS) {
      const words = diagramInWords(k.kind, k.example);
      expect(words, k.kind).toMatch(/^[A-Z0-9][^─-╿]{30,}\.$/);
      expect(words, k.kind).not.toMatch(/undefined|NaN|\[object/);
    }
    expect(diagramInWords("flow", "Request -> Cache hit?\nCache hit? -> Return cached: yes")).toBe("Flowchart with 3 steps. Request goes to Cache hit?. Cache hit? goes to Return cached, when yes.");
    expect(diagramInWords("state", "[*] -> Idle\nIdle -> Running: start\nRunning -> [*]")).toBe("State machine with 2 states: Idle and Running. It starts at Idle. From Idle, start goes to Running. Running is an end state.");
    expect(diagramInWords("sequence", "Browser -> API: POST\nAPI ..> Browser: 202")).toBe("Sequence of 2 messages between Browser and API. 1. Browser calls API: POST. 2. API replies to Browser: 202.");
    expect(diagramInWords("tree", "app/\n  src/\n    main.ts\n  docs/")).toBe("Tree of 4 items. At the top: app/. app/ holds src/ and docs/. src/ holds main.ts.");
    expect(diagramInWords("layers", "Browser\nAuth | Masking\nPostgres")).toBe("Layer diagram with 3 layers, from top to bottom. At the top: Browser. Below that: Auth and Masking, side by side. At the bottom: Postgres.");
    expect(diagramInWords("events", "2026-09: Spike\n2026-10: Demo\nnow: 1.5")).toBe("Timeline of 2 events, earliest first. 2026-09: Spike. 2026-10: Demo. Now is past event 1, 50% of the way to event 2.");
    expect(diagramInWords("bar", "Postgres: 120 ms\nOracle: 60 ms")).toBe("Bar chart with 2 bars. The largest is Postgres at 120 ms; the smallest is Oracle at 60 ms. Postgres: 120 ms. Oracle: 60 ms.");
    expect(diagramInWords("treemap", "Rust: 75\nSQL: 25")).toContain("Rust: 75, 75% of the whole.");
    expect(diagramInWords("progress", "Build: 7/10 tasks\nTest: 25%")).toBe("Progress of 2 things. Build: 7 of 10 tasks done. Test: 25% done.");
    expect(diagramInWords("line", "x: 1, 2, 4\nMeasured: 1, 5, 3")).toBe("Line chart with 1 line over 3 points, from 1 to 4. Measured rises from 1 to 3, with a high of 5 at 2.");
    expect(diagramInWords("heatmap", "x: am, pm\nMon: 3, 8\nTue: 0, 2")).toBe("Heatmap of 2 rows by 2 columns. The highest is 8, for Mon at pm; the lowest is 0, for Tue at am. Mon: am 3, pm 8. Tue: am 0, pm 2.");
  });

  it("names every block as a section, and says a table by its rows and a list by its items", async () => {
    const { e, view } = await editor(DOC);
    const all = sectionsOf(view.state.doc);
    expect(all.map((s) => s.name)).toEqual([
      "Heading level 1: Plan",
      "Plan",
      "Heading level 2: Parts",
      "List, 2 items: one",
      "Table, 2 rows, 2 columns: a, b",
      "Diagram with 2 labels: Client, Server",
      "Heading level 2: Costs",
      "Quote: quoted",
      "Paragraph starting Last words.",
    ]);
    expect(all[3]!.spoken).toBe("one. two.");
    expect(all[4]!.spoken).toBe("Table with 2 columns: a, b. Row 1. a: 1, b: 2.");
    expect(all[5]!.art).toContain("│ Client │");
    // Moving on from a drawing (the cursor is put beside it, not in its own editor) goes past it.
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1)));
    for (let i = 0; i < 4; i++) act(view, "next-stop");
    await new Promise((r) => setTimeout(r, 60));
    expect(lastSaid()).toBe("Diagram with 2 labels: Client, Server");
    act(view, "next-stop");
    act(view, "previous-stop");
    await new Promise((r) => setTimeout(r, 60));
    expect(lastSaid()).toBe("Diagram with 2 labels: Client, Server");
    await e.destroy();
  });

  it("shows a section enlarged with each word its own element, and takes it away when asked again", async () => {
    const { e, view } = await editor(DOC);
    const all = sectionsOf(view.state.doc);
    const at = (n: number) => targetAt(view.nodeDOM(all[n]!.pos) as HTMLElement)!;
    enlarge(at(8), false);
    const card = document.querySelector(".read-aloud")!;
    expect([card.querySelector(".read-aloud-title")!.textContent, [...card.querySelectorAll(".read-word")].map((w) => w.textContent), card.getAttribute("aria-label")]).toEqual(["Paragraph starting Last words.", ["Last", "words."], "Enlarged: Paragraph starting Last words."]);
    // A drawing is shown, bigger, with its description beside it.
    enlarge(at(5), false);
    expect(document.querySelectorAll(".read-aloud").length).toBe(1);
    expect(document.querySelector(".read-aloud-art")!.textContent).toContain("Server");
    expect(document.querySelector(".read-aloud")!.classList.contains("art-looked")).toBe(true);
    enlarge(at(5), false);
    expect(document.querySelector(".read-aloud")).toBeNull();
    enlarge(at(1), false);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(document.querySelector(".read-aloud")).toBeNull();
    close();
    await e.destroy();
  });

  it("gives every word its turn, longer words and sentence ends longer", () => {
    const words = wordsOf("Hi, there.  Extraordinary");
    expect(words).toEqual([{ text: "Hi,", at: 0 }, { text: "there.", at: 4 }, { text: "Extraordinary", at: 12 }]);
    const ms = paced(words);
    expect(ms[0]! < ms[1]! && ms[2]! > 170 + 42 * 12).toBe(true);
  });

  it("enlarges and reads a button, a field or a line of text by what a screen reader is given for it", () => {
    const page = document.createElement("div");
    page.innerHTML = `<button id="b" aria-label="Add a note" title="Add a note (Ctrl+Alt+M)" aria-pressed="true"><svg><path/></svg></button>
      <button id="t">Export</button><button id="none"><svg></svg></button><button id="off" disabled>Share</button>
      <label>Text size <select id="s"><option>Small</option><option selected>Large</option></select></label>
      <label><input id="c" type="checkbox" checked> Show a minimap</label>
      <a id="a" href="#x">What's new</a><p id="p">Nothing here yet.</p><input id="i" placeholder="Search documents" value="plan">`;
    document.body.append(page);
    const said = (id: string) => describeElement(page.querySelector<HTMLElement>(`#${id}`)!)?.spoken;
    expect(said("b")).toBe("Add a note. Button, on. Add a note (Ctrl+Alt+M).");
    expect(said("t")).toBe("Export. Button.");
    expect(said("none")).toBe("No name. Button.");
    expect(said("off")).toBe("Share. Button, not available now.");
    expect(said("s")).toBe("Text size. List of choices. Holds: Large.");
    expect(said("c")).toBe("Show a minimap. Tick box, ticked.");
    expect(said("a")).toBe("What's new. Link.");
    expect(said("p")).toBe("Nothing here yet.");
    expect(said("i")).toBe("Search documents. Text field. Holds: plan.");
    // From inside a button (its icon), it is the button.
    expect(describeElement(page.querySelector<HTMLElement>("#b svg") as unknown as HTMLElement)?.name).toBe("Add a note");
    expect(unnamed(page).map((e) => e.id)).toEqual(["none"]);
    const target = targetAt(page.querySelector<HTMLElement>("#t"))!;
    enlarge(target, false);
    expect([document.querySelector(".read-aloud-title")!.textContent, document.querySelector(".read-aloud-text")!.textContent!.trim()]).toEqual(["Button", "Export. Button."]);
    close();
    page.remove();
  });

  it("names again only the paragraphs a change touched, and ends with the names a fresh look gives", async () => {
    const md = Array.from({ length: 60 }, (_, i) => (i % 10 === 0 ? `## Part ${i / 10}` : `Words of paragraph ${i} go here.`)).join("\n\n");
    const { e, view, root } = await editor(md);
    const names = () => [...root.querySelectorAll(".ProseMirror > p[role=group]")].map((p) => p.getAttribute("aria-label"));
    const fresh = () => sectionsOf(view.state.doc).filter((s) => s.node.type.name === "paragraph").map((s) => s.name);
    expect(names()).toEqual(fresh());
    // Typing at the start of a paragraph renames it; deleting a heading retitles the paragraph under it; splitting adds one.
    const at = (index: number) => sectionsOf(view.state.doc).find((s) => s.index === index)!;
    view.dispatch(view.state.tr.insertText("New ", at(25).pos + 1));
    expect(names()[22]).toBe("Paragraph starting New Words of…");
    view.dispatch(view.state.tr.delete(at(30).pos, at(30).pos + at(30).node.nodeSize));
    view.dispatch(view.state.tr.split(at(42).pos + 6));
    view.dispatch(view.state.tr.insertText("Very first. ", at(1).pos + 1));
    expect(names()).toEqual(fresh());
    expect(names().length).toBe(55);
    await e.destroy();
  });

  it("names the formatting bar's icon buttons by their keys, and one without a name of its own by its key in words", async () => {
    const bar = document.createElement("div");
    bar.innerHTML = `<div><div class="top-bar-inner"><button class="top-bar-item active"><svg></svg></button><button class="top-bar-item"><svg></svg></button></div></div>`;
    document.body.append(bar);
    expect(unnamed(bar).length).toBe(2);
    const undo = nameTopBar(bar, ["bold", "brand-new-thing"]);
    const buttons = [...bar.querySelectorAll("button")];
    expect(buttons.map((b) => [b.getAttribute("aria-label"), b.getAttribute("aria-pressed")])).toEqual([["Bold (Ctrl+B)", "true"], ["Brand new thing", "false"]]);
    expect([unnamed(bar).length, topBarName("task-list")]).toEqual([0, "Task list"]);
    // Drawn again by the library, they are named again.
    buttons[1]!.replaceWith(Object.assign(document.createElement("button"), { className: "top-bar-item" }));
    await new Promise((r) => setTimeout(r, 20));
    expect(bar.querySelectorAll("button")[1]!.getAttribute("aria-label")).toBe("Brand new thing");
    undo();
    bar.remove();
  });

  it("names the table handles' icon buttons by what each does, and a table drawn later too", async () => {
    const icon = "<button type='button'><span class='milkdown-icon'><svg></svg></span></button>";
    const table = `<div class="milkdown-table-block"><div data-role="col-drag-handle"><div class="button-group">${icon.repeat(4)}</div></div><div data-role="row-drag-handle"><div class="button-group">${icon}</div></div><div data-role="x-line-drag-handle">${icon}</div><div data-role="y-line-drag-handle">${icon}</div></div>`;
    const root = document.createElement("div");
    root.innerHTML = table;
    document.body.append(root);
    expect(unnamed(root).length).toBe(7);
    const undo = nameTableButtons(root);
    expect([...root.querySelectorAll("button")].map((b) => b.getAttribute("aria-label"))).toEqual(["Align column left", "Centre column", "Align column right", "Delete column", "Delete row", "Add row", "Add column"]);
    root.insertAdjacentHTML("beforeend", table);
    await new Promise((r) => setTimeout(r, 50));
    expect(unnamed(root).length).toBe(0);
    undo();
    root.remove();
  });

  it("closes an enlarged window on Ctrl+E instead of opening another, and on letting go of a long hold", async () => {
    expect([pressed(false, false, false), pressed(false, true, false), pressed(false, true, true), pressed(true, true, true), pressed(true, true, false), pressed(true, false, false)]).toEqual(["open", "close", "close", "close", "open", "open"]);
    watchReading();
    const page = document.createElement("div");
    page.innerHTML = `<button id="one">Export</button><button id="two">Share</button>`;
    document.body.append(page);
    const key = (type: string, more: KeyboardEventInit = {}) => document.dispatchEvent(new KeyboardEvent(type, { key: "e", ctrlKey: true, bubbles: true, ...more }));
    const over = (id: string) => page.querySelector(`#${id}`)!.dispatchEvent(new Event("pointermove", { bubbles: true }));
    const shown = () => document.querySelector(".read-aloud-text")?.textContent?.trim() ?? null;
    over("one");
    key("keydown");
    key("keyup");
    expect(shown()).toBe("Export. Button.");
    // Ctrl+E again closes the window that is open; it doesn't open another.
    key("keydown");
    key("keyup");
    expect(shown()).toBeNull();
    over("two");
    // Held: the repeats change nothing, and letting go after more than a second closes it.
    let now = 1000;
    const real = clock.now;
    clock.now = () => now;
    key("keydown");
    for (let i = 0; i < 5; i++) key("keydown", { repeat: true });
    expect(shown()).toBe("Share. Button.");
    now += HOLD + 50;
    key("keyup");
    expect(shown()).toBeNull();
    // A short press stays open after letting go.
    key("keydown");
    now += 200;
    key("keyup");
    expect(shown()).toBe("Share. Button.");
    clock.now = real;
    close();
    page.remove();
  });

  it("turns the hover popups off without taking any button's name, for what is on the page and what comes later, and back on", async () => {
    const page = document.createElement("div");
    page.innerHTML = `<button id="icon" title="Add a note (Ctrl+Alt+M)"><svg></svg></button><button id="words" title="Send it as a file">Export</button>`;
    document.body.append(page);
    const b = (id: string) => page.querySelector<HTMLElement>(`#${id}`)!;
    hoverHints(false);
    expect([b("icon").hasAttribute("title"), b("icon").getAttribute("aria-label"), b("words").hasAttribute("title"), b("words").hasAttribute("aria-label")]).toEqual([false, "Add a note (Ctrl+Alt+M)", false, false]);
    expect(describeElement(b("words"))?.spoken).toBe("Export. Button. Send it as a file.");
    const late = Object.assign(document.createElement("button"), { id: "late", title: "Later" });
    page.append(late);
    b("words").title = "Changed";
    await new Promise((r) => setTimeout(r, 20));
    expect([late.hasAttribute("title"), late.getAttribute("aria-label"), b("words").hasAttribute("title"), b("words").dataset.hint]).toEqual([false, "Later", false, "Changed"]);
    expect(unnamed(page)).toEqual([]);
    // The document's own text is left alone (the editor would put it back, for ever); so is anything that keeps putting its title back.
    const doc = document.createElement("div");
    doc.className = "ProseMirror";
    doc.innerHTML = `<p><a id="link" title="Where it goes">a link</a></p><span contenteditable="false"><button id="drawn" title="Edit">Edit</button></span>`;
    page.append(doc);
    const stubborn = Object.assign(document.createElement("button"), { title: "Mine" });
    page.append(stubborn);
    let puts = 0;
    const back = new MutationObserver(() => stubborn.hasAttribute("title") || (puts++, (stubborn.title = "Mine")));
    back.observe(stubborn, { attributes: true });
    await new Promise((r) => setTimeout(r, 100));
    back.disconnect();
    expect([b("link").title, b("drawn").hasAttribute("title"), puts < 12, stubborn.title]).toEqual(["Where it goes", false, true, "Mine"]);
    stubborn.remove();
    hoverHints(true);
    expect([b("icon").title, b("words").title, late.title, b("icon").dataset.hint]).toEqual(["Add a note (Ctrl+Alt+M)", "Changed", "Later", undefined]);
    page.remove();
  });
});
