// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { FORMS, _internal } from "../src/diagrams/forms";
import { KINDS, render } from "../src/diagrams/render";

/** Mount a form, capture what it writes. */
function mount(kind: (typeof KINDS)[number]["kind"], src: string) {
  const root = document.createElement("div");
  let out = src;
  FORMS[kind](root, src, (s) => (out = s));
  return { root, out: () => out };
}

describe("forms keep the drawing the same", () => {
  for (const k of KINDS) {
    it(`${k.name}: reading the example and writing it back draws the same diagram`, () => {
      const { root, out } = mount(k.kind, k.example);
      // Touch every input so each form writes its model back out.
      root.querySelectorAll<HTMLInputElement>("input").forEach((i) => i.dispatchEvent(new Event("input")));
      expect(render(k.kind, out())).toBe(render(k.kind, k.example));
    });
  }
});

describe("flowchart form", () => {
  it("“+ next” adds a connected step", () => {
    const { root, out } = mount("flow", "Start");
    root.querySelector<HTMLButtonElement>(".f-chip")!.click();
    const inputs = root.querySelectorAll<HTMLInputElement>(".f-steps .f-input");
    inputs[1].value = "Finish";
    inputs[1].dispatchEvent(new Event("input"));
    expect(out()).toBe("Start -> Finish");
  });

  it("removing a step removes its connections", () => {
    const m = _internal.parseFlow("A -> B\nB -> C: ok");
    expect(m.steps).toEqual(["A", "B", "C"]);
    expect(_internal.writeFlow({ steps: ["A", "C"], links: [{ from: 0, to: 1, label: "" }] })).toBe("A -> C");
  });

  it("names can't break the syntax", () => {
    expect(_internal.writeFlow({ steps: ["a -> b", "x: y"], links: [{ from: 0, to: 1, label: "" }] })).toBe("a → b -> x:\u00a0y");
  });
});

describe("tree form", () => {
  it("Tab indents a line under the one above, and its children follow", () => {
    const { root, out } = mount("tree", "root\n  a\n  b\n    b1");
    const b = root.querySelectorAll<HTMLInputElement>(".f-tree .f-input")[2];
    b.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab" }));
    expect(out()).toBe("root\n  a\n    b\n      b1");
  });
});

describe("sequence form", () => {
  it("lists participants first so their order is kept", () => {
    expect(_internal.writeSeq({ people: ["B", "A"], msgs: [{ from: 1, to: 0, text: "hi", reply: false }] })).toBe(
      "participant B\nparticipant A\nA -> B: hi",
    );
  });
});

describe("state machine form", () => {
  it("marks the start and the ends, and writes them as [*]", () => {
    const { root, out } = mount("state", "Idle -> Running: start\nRunning -> Idle: stop");
    const marks = [...root.querySelectorAll<HTMLButtonElement>(".f-mark")];
    expect(marks.map((b) => b.textContent)).toEqual(["Start", "End", "Start", "End"]);
    marks[0].click();
    root.querySelectorAll<HTMLButtonElement>(".f-mark")[3].click();
    expect(out()).toBe("[*] -> Idle\nIdle -> Running: start\nRunning -> Idle: stop\nRunning -> [*]");
    expect(root.querySelectorAll<HTMLButtonElement>(".f-mark")[0].getAttribute("aria-pressed")).toBe("true");
  });

  it("keeps an end's event, and drops the start and end of a removed state", () => {
    const m = _internal.parseStates("[*] -> A\nA -> B\nB -> [*]: crash");
    expect(m.steps).toEqual(["A", "B"]);
    expect([m.start, [...m.ends]]).toEqual([0, [[1, "crash"]]]);
    expect(_internal.writeStates(m)).toBe("[*] -> A\nA -> B\nB -> [*]: crash");
    const { root, out } = mount("state", "[*] -> A\nA -> B\nB -> [*]");
    root.querySelectorAll<HTMLButtonElement>(".f-remove")[1].click();
    expect(out()).toBe("[*] -> A");
  });
});
