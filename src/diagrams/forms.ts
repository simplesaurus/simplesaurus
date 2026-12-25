// Structured editors for each diagram kind. Each one reads the diagram's
// source text into a small model, shows it as a form, and writes the text
// back on every change, so the text format (and the file) stays the same.

import { outsideBraces } from "./marks";
import type { DiagramKind } from "./render";
import { el } from "../ui";

type Change = (src: string) => void;

// ---------------------------------------------------------------- helpers


function input(value: string, placeholder: string, onInput: (v: string) => void, cls = "f-input"): HTMLInputElement {
  const i = el("input", cls);
  i.value = value;
  i.placeholder = placeholder;
  i.addEventListener("input", () => onInput(i.value));
  return i;
}

function iconBtn(label: string, title: string, onClick: () => void, cls = "f-icon"): HTMLButtonElement {
  const b = el("button", cls, label);
  b.type = "button";
  b.title = title;
  b.setAttribute("aria-label", title);
  b.addEventListener("click", onClick);
  return b;
}

function addBtn(label: string, onClick: () => void): HTMLButtonElement {
  return iconBtn(`+ ${label}`, label, onClick, "f-add");
}

function select(options: string[], value: number, onChange: (i: number) => void, placeholder = "Choose…"): HTMLSelectElement {
  const s = el("select", "f-select");
  // (Named by what it is for: once chosen, the placeholder isn't shown.)
  if (placeholder) s.setAttribute("aria-label", placeholder.replace(/…$/, ""));
  const blank = el("option", "", placeholder);
  blank.value = "-1";
  s.append(blank);
  options.forEach((o, i) => {
    const opt = el("option", "", o || `(step ${i + 1})`);
    opt.value = String(i);
    s.append(opt);
  });
  s.value = String(value);
  s.addEventListener("change", () => onChange(Number(s.value)));
  return s;
}

function section(title: string, hint = ""): HTMLElement {
  const s = el("div", "f-section");
  const h = el("div", "f-title", title);
  s.append(h);
  if (hint) s.append(el("div", "f-hint", hint));
  return s;
}

/** Reorder / delete buttons for row `i` of `list`. */
function rowTools<T>(list: T[], i: number, changed: () => void): HTMLElement {
  const box = el("span", "f-rowtools");
  const move = (d: number) => {
    const j = i + d;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    changed();
  };
  box.append(
    iconBtn("↑", "Move up", () => move(-1)),
    iconBtn("↓", "Move down", () => move(1)),
    iconBtn("✕", "Remove", () => {
      list.splice(i, 1);
      changed();
    }, "f-icon f-remove"),
  );
  return box;
}

/** Text that is safe inside the line-based source syntax. */
const clean = (s: string) => s.replace(/\s*->\s*|\s*\.\.>\s*/g, " → ").replace(/:\s/g, ": ").replace(/\n/g, " ").trim();

const lines = (src: string) => src.split("\n").map((l) => l.trimEnd()).filter((l) => l.trim() && !l.trim().startsWith("#"));

function splitLabel(s: string): [string, string] {
  const i = outsideBraces(s).search(/:\s/);
  return i < 0 ? [s.trim(), ""] : [s.slice(0, i).trim(), s.slice(i + 1).trim()];
}

/** Focus the last matching input after a re-render. */
function focusLast(root: HTMLElement, sel: string) {
  requestAnimationFrame(() => {
    const all = root.querySelectorAll<HTMLInputElement>(sel);
    all[all.length - 1]?.focus();
  });
}

// --------------------------------------------------------------- flowchart

interface Flow { steps: string[]; links: { from: number; to: number; label: string }[] }

function parseFlow(src: string): Flow {
  const steps: string[] = [];
  const idx = (name: string) => {
    let i = steps.indexOf(name);
    if (i < 0) i = steps.push(name) - 1;
    return i;
  };
  const links: Flow["links"] = [];
  for (const line of lines(src)) {
    const parts = line.split(/\s*->\s*/);
    let label = "";
    if (parts.length > 1) [parts[parts.length - 1], label] = splitLabel(parts[parts.length - 1]);
    const ids = parts.filter((p) => p.trim()).map((p) => idx(p.trim()));
    for (let i = 0; i + 1 < ids.length; i++) links.push({ from: ids[i], to: ids[i + 1], label: i + 2 === ids.length ? label : "" });
  }
  return { steps, links };
}

function writeFlow(m: Flow): string {
  const used = new Set<number>();
  const out: string[] = [];
  for (const l of m.links) {
    if (l.from < 0 || l.to < 0 || !m.steps[l.from]?.trim() || !m.steps[l.to]?.trim()) continue;
    used.add(l.from).add(l.to);
    out.push(`${clean(m.steps[l.from])} -> ${clean(m.steps[l.to])}${l.label.trim() ? `: ${clean(l.label)}` : ""}`);
  }
  // Steps without connections still appear, on their own line.
  m.steps.forEach((s, i) => !used.has(i) && s.trim() && out.unshift(clean(s)));
  return out.join("\n");
}

// ------------------------------------------------------------- state machine

/** A state machine: a flowchart of states, with the state it starts in
 *  (`[*] -> A`) and those it can end in (`A -> [*]`, with the event). */
interface States extends Flow { start: number; startLabel: string; ends: Map<number, string> }

function parseStates(src: string): States {
  const special: [string, string, string][] = [];
  const rest: string[] = [];
  for (const line of lines(src)) {
    const parts = line.split(/\s*->\s*/);
    const [last, label] = parts.length > 1 ? splitLabel(parts[parts.length - 1]) : ["", ""];
    if (parts.length === 2 && parts[0].trim() === "[*]") special.push(["start", last, label]);
    else if (parts.length === 2 && last === "[*]") special.push(["end", parts[0].trim(), label]);
    else rest.push(line);
  }
  const m: States = { ...parseFlow(rest.join("\n")), start: -1, startLabel: "", ends: new Map() };
  const idx = (name: string) => {
    const i = m.steps.indexOf(name);
    return i < 0 ? m.steps.push(name) - 1 : i;
  };
  for (const [kind, name, label] of special) {
    if (kind === "start") [m.start, m.startLabel] = [idx(name), label];
    else m.ends.set(idx(name), label);
  }
  return m;
}

function writeStates(m: States): string {
  const named = (i: number) => (m.steps[i]?.trim() ? clean(m.steps[i]) : "");
  const withLabel = (s: string, label: string) => `${s}${label.trim() ? `: ${clean(label)}` : ""}`;
  const start = named(m.start) ? [withLabel(`[*] -> ${named(m.start)}`, m.startLabel)] : [];
  const ends = [...m.ends].filter(([i]) => named(i)).map(([i, label]) => withLabel(`${named(i)} -> [*]`, label));
  // A state that is only a start or an end isn't written alone as well.
  const body = writeFlow(m)
    .split("\n")
    .filter((l) => l && !(l === named(m.start) || [...m.ends.keys()].some((i) => l === named(i))));
  return [...start, ...body, ...ends].join("\n");
}

/** The words of the flowchart form, and the state machine's. */
const FLOW_WORDS = {
  steps: ["Steps", "Each step is a box."],
  links: ["Connections", "Arrows between steps, with an optional label such as “yes”."],
  name: "Step name",
  next: "Add a step that follows this one",
  remove: "Remove step",
  addStep: "Add step",
  addLink: "Add connection",
  first: "Start",
};
const STATE_WORDS = {
  steps: ["States", "Each state is a box. Mark the one it starts in, and any it can end in."],
  links: ["Transitions", "Arrows between states, labelled with what moves it, such as “start”. An arrow from a state to itself is a loop."],
  name: "State name",
  next: "Add a state this one moves to",
  remove: "Remove state",
  addStep: "Add state",
  addLink: "Add transition",
  first: "Idle",
};

function stateForm(root: HTMLElement, src: string, change: Change) {
  flowForm(root, src, change, true);
}

function flowForm(root: HTMLElement, src: string, change: Change, states = false) {
  const m: States = states ? parseStates(src) : { ...parseFlow(src), start: -1, startLabel: "", ends: new Map() };
  const w = states ? STATE_WORDS : FLOW_WORDS;
  const emit = () => change(states ? writeStates(m) : writeFlow(m));
  /** A state's Start or End button: pressed or not. */
  const mark = (text: string, title: string, on: boolean, toggle: () => void) => {
    const b = iconBtn(text, title, () => (toggle(), draw(), emit()), "f-chip f-mark");
    b.setAttribute("aria-pressed", String(on));
    return b;
  };
  const draw = () => {
    root.replaceChildren();
    const steps = section(w.steps[0], w.steps[1]);
    m.steps.forEach((name, i) => {
      const row = el("div", "f-row");
      row.append(
        el("span", "f-num", String(i + 1)),
        input(name, w.name, (v) => {
          m.steps[i] = v;
          emit();
          redrawLinks();
        }),
        ...(states
          ? [
              mark("Start", "The state it starts in", m.start === i, () => (m.start = m.start === i ? -1 : i)),
              mark("End", "A state it can end in", m.ends.has(i), () => (m.ends.has(i) ? m.ends.delete(i) : m.ends.set(i, ""))),
            ]
          : []),
        iconBtn("+ next", w.next, () => {
          const j = m.steps.push("") - 1;
          m.links.push({ from: i, to: j, label: "" });
          draw();
          emit();
          focusLast(root, ".f-steps .f-input");
        }, "f-chip"),
        iconBtn("✕", w.remove, () => {
          m.steps.splice(i, 1);
          m.links = m.links
            .filter((l) => l.from !== i && l.to !== i)
            .map((l) => ({ ...l, from: l.from > i ? l.from - 1 : l.from, to: l.to > i ? l.to - 1 : l.to }));
          m.start = m.start === i ? -1 : m.start > i ? m.start - 1 : m.start;
          m.ends = new Map([...m.ends].filter(([j]) => j !== i).map(([j, label]) => [j > i ? j - 1 : j, label]));
          draw();
          emit();
        }, "f-icon f-remove"),
      );
      row.querySelector("input")!.addEventListener("keydown", (e) => {
        if (e.key === "Enter") (row.querySelector(".f-chip") as HTMLButtonElement).click();
      });
      steps.append(row);
    });
    steps.classList.add("f-steps");
    steps.append(addBtn(w.addStep, () => {
      m.steps.push("");
      draw();
      focusLast(root, ".f-steps .f-input");
    }));

    const links = section(w.links[0], w.links[1]);
    const linkRows = el("div");
    const redrawLinks = () => {
      linkRows.replaceChildren(
        ...m.links.map((l, i) => {
          const row = el("div", "f-row");
          row.append(
            select(m.steps, l.from, (v) => ((l.from = v), emit()), "From…"),
            el("span", "f-arrow", "→"),
            select(m.steps, l.to, (v) => ((l.to = v), emit()), "To…"),
            input(l.label, "label", (v) => ((l.label = v), emit()), "f-input f-small"),
            rowTools(m.links, i, () => (redrawLinks(), emit())),
          );
          return row;
        }),
      );
    };
    redrawLinks();
    links.append(linkRows, addBtn(w.addLink, () => {
      m.links.push({ from: Math.max(0, m.steps.length - 2), to: m.steps.length - 1, label: "" });
      redrawLinks();
      emit();
    }));
    root.append(steps, links);
  };
  if (m.steps.length === 0) m.steps.push(w.first);
  draw();
}

// ---------------------------------------------------------------- sequence

interface Seq { people: string[]; msgs: { from: number; to: number; text: string; reply: boolean }[] }

function parseSeq(src: string): Seq {
  const people: string[] = [];
  const idx = (n: string) => {
    let i = people.indexOf(n);
    if (i < 0) i = people.push(n) - 1;
    return i;
  };
  const msgs: Seq["msgs"] = [];
  for (const line of lines(src)) {
    const m = /^(.+?)\s*(\.\.>|->)\s*(.+)$/.exec(line.trim());
    if (!m) {
      idx(line.trim().replace(/^participant\s+/i, ""));
      continue;
    }
    const [to, text] = splitLabel(m[3]);
    msgs.push({ from: idx(m[1].trim()), to: idx(to), text, reply: m[2] === "..>" });
  }
  return { people, msgs };
}

function writeSeq(m: Seq): string {
  const named = m.people.map((p) => clean(p));
  return [
    // Listing participants first fixes their left-to-right order.
    ...named.filter(Boolean).map((p) => `participant ${p}`),
    ...m.msgs
      .filter((x) => named[x.from] && named[x.to])
      .map((x) => `${named[x.from]} ${x.reply ? "..>" : "->"} ${named[x.to]}${x.text.trim() ? `: ${clean(x.text)}` : ""}`),
  ].join("\n");
}

function seqForm(root: HTMLElement, src: string, change: Change) {
  const m = parseSeq(src);
  if (m.people.length === 0) m.people.push("Client", "Server");
  const emit = () => change(writeSeq(m));
  const draw = () => {
    root.replaceChildren();
    const people = section("Participants", "Left to right across the top.");
    const chips = el("div", "f-chips");
    m.people.forEach((p, i) => {
      const chip = el("span", "f-chipbox");
      chip.append(
        input(p, "Name", (v) => {
          m.people[i] = v;
          emit();
          redrawMsgs();
        }, "f-input f-chipinput"),
        iconBtn("✕", "Remove participant", () => {
          m.people.splice(i, 1);
          m.msgs = m.msgs
            .filter((x) => x.from !== i && x.to !== i)
            .map((x) => ({ ...x, from: x.from > i ? x.from - 1 : x.from, to: x.to > i ? x.to - 1 : x.to }));
          draw();
          emit();
        }, "f-icon f-remove"),
      );
      chips.append(chip);
    });
    chips.append(addBtn("Add", () => {
      m.people.push("");
      draw();
      focusLast(root, ".f-chipinput");
    }));
    people.append(chips);

    const msgs = section("Messages", "Top to bottom. Pick the same participant twice for a self-call.");
    const rows = el("div");
    const redrawMsgs = () => {
      rows.replaceChildren(
        ...m.msgs.map((x, i) => {
          const row = el("div", "f-row");
          const kind = select(["→ call", "⇢ reply"], x.reply ? 1 : 0, (v) => ((x.reply = v === 1), emit()), "");
          kind.setAttribute("aria-label", "Call or reply");
          kind.classList.add("f-kind");
          kind.querySelector("option[value='-1']")?.remove();
          row.append(
            select(m.people, x.from, (v) => ((x.from = v), emit()), "From…"),
            kind,
            select(m.people, x.to, (v) => ((x.to = v), emit()), "To…"),
            input(x.text, "message", (v) => ((x.text = v), emit())),
            rowTools(m.msgs, i, () => (redrawMsgs(), emit())),
          );
          return row;
        }),
      );
    };
    redrawMsgs();
    msgs.append(rows, addBtn("Add message", () => {
      const last = m.msgs[m.msgs.length - 1];
      // Default to the reverse of the last message: requests are usually answered.
      m.msgs.push(last ? { from: last.to, to: last.from, text: "", reply: !last.reply } : { from: 0, to: Math.min(1, m.people.length - 1), text: "", reply: false });
      redrawMsgs();
      emit();
      focusLast(root, ".f-row .f-input:not(.f-chipinput)");
    }));
    root.append(people, msgs);
  };
  draw();
}

// -------------------------------------------------------------------- tree

interface TreeRow { depth: number; text: string }

function parseTree(src: string): TreeRow[] {
  const stack: number[] = [];
  return lines(src).map((l) => {
    const indent = /^\s*/.exec(l.replace(/\t/g, "    "))![0].length;
    while (stack.length && stack[stack.length - 1] >= indent) stack.pop();
    const depth = stack.length;
    stack.push(indent);
    return { depth, text: l.trim().replace(/^[-*+]\s+/, "") };
  });
}

const writeTree = (rows: TreeRow[]) => rows.filter((r) => r.text.trim()).map((r) => "  ".repeat(r.depth) + r.text.trim()).join("\n");

function treeForm(root: HTMLElement, src: string, change: Change) {
  let rows = parseTree(src);
  if (rows.length === 0) rows = [{ depth: 0, text: "" }];
  const emit = () => change(writeTree(rows));
  const draw = (focus = -1) => {
    root.replaceChildren();
    const s = section("Outline", "Enter adds a line · Tab indents · Shift+Tab outdents · Backspace on an empty line removes it.");
    rows.forEach((r, i) => {
      const row = el("div", "f-row f-tree");
      row.style.paddingLeft = `${r.depth * 22}px`;
      const field = input(r.text, i === 0 ? "Root" : "Item", (v) => ((r.text = v), emit()));
      const indent = (d: number) => {
        const max = i === 0 ? 0 : rows[i - 1].depth + 1;
        const next = Math.max(0, Math.min(max, r.depth + d));
        if (next === r.depth) return;
        // Children move with their parent.
        const delta = next - r.depth;
        for (let j = i + 1; j < rows.length && rows[j].depth > r.depth; j++) rows[j].depth += delta;
        r.depth = next;
        draw(i);
        emit();
      };
      field.addEventListener("keydown", (e) => {
        if (e.key === "Tab") {
          e.preventDefault();
          indent(e.shiftKey ? -1 : 1);
        } else if (e.key === "Enter") {
          e.preventDefault();
          rows.splice(i + 1, 0, { depth: r.depth, text: "" });
          draw(i + 1);
        } else if (e.key === "Backspace" && field.value === "" && rows.length > 1) {
          e.preventDefault();
          rows.splice(i, 1);
          draw(Math.max(0, i - 1));
          emit();
        } else if (e.key === "ArrowUp" && i > 0) draw(i - 1);
        else if (e.key === "ArrowDown" && i + 1 < rows.length) draw(i + 1);
      });
      row.append(
        el("span", "f-bullet", r.depth === 0 ? "■" : "•"),
        field,
        iconBtn("⇤", "Outdent (Shift+Tab)", () => indent(-1)),
        iconBtn("⇥", "Indent (Tab)", () => indent(1)),
      );
      s.append(row);
    });
    s.append(addBtn("Add line", () => {
      rows.push({ depth: Math.min(1, rows.length), text: "" });
      draw(rows.length - 1);
    }));
    root.append(s);
    if (focus >= 0) requestAnimationFrame(() => root.querySelectorAll<HTMLInputElement>(".f-tree .f-input")[focus]?.focus());
  };
  draw();
}

// ------------------------------------------------------------------ layers

function layersForm(root: HTMLElement, src: string, change: Change) {
  let m = lines(src).map((l) => l.split("|").map((s) => s.trim()));
  if (m.length === 0) m = [[""]];
  const emit = () => change(m.map((r) => r.filter((b) => b.trim()).map((b) => b.replace(/\|/g, "/")).join(" | ")).filter(Boolean).join("\n"));
  const draw = () => {
    root.replaceChildren();
    const s = section("Layers", "Top to bottom. Add boxes to a layer to put them side by side.");
    m.forEach((layer, i) => {
      const row = el("div", "f-row f-layer");
      row.append(el("span", "f-num", String(i + 1)));
      const boxes = el("div", "f-chips");
      layer.forEach((b, j) => {
        const chip = el("span", "f-chipbox");
        chip.append(input(b, "Box", (v) => ((layer[j] = v), emit()), "f-input f-chipinput"));
        if (layer.length > 1) {
          chip.append(iconBtn("✕", "Remove box", () => {
            layer.splice(j, 1);
            draw();
            emit();
          }, "f-icon f-remove"));
        }
        boxes.append(chip);
      });
      boxes.append(iconBtn("+ box", "Add a box beside these", () => {
        layer.push("");
        draw();
        requestAnimationFrame(() => root.querySelectorAll<HTMLElement>(".f-layer")[i]?.querySelectorAll("input")[layer.length - 1]?.focus());
      }, "f-chip"));
      row.append(boxes, rowTools(m, i, () => (draw(), emit())));
      s.append(row);
    });
    s.append(addBtn("Add layer", () => {
      m.push([""]);
      draw();
      focusLast(root, ".f-layer .f-chipinput");
    }));
    root.append(s);
  };
  draw();
}

// ---------------------------------------------------------------- timeline

function timelineForm(root: HTMLElement, src: string, change: Change) {
  let m = lines(src).map((l) => splitLabel(l.trim()));
  if (m.length === 0) m = [["", ""]];
  const emit = () => change(m.filter(([w, t]) => w.trim() || t.trim()).map(([w, t]) => `${clean(w) || "?"}: ${clean(t)}`).join("\n"));
  const draw = () => {
    root.replaceChildren();
    const s = section("Events", "In order. “When” can be anything: a date, a quarter, “Week 3”.");
    m.forEach((ev, i) => {
      const row = el("div", "f-row");
      const what = input(ev[1], "What happened", (v) => ((ev[1] = v), emit()));
      what.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && i === m.length - 1) {
          m.push(["", ""]);
          draw();
          focusLast(root, ".f-when");
        }
      });
      row.append(input(ev[0], "When", (v) => ((ev[0] = v), emit()), "f-input f-when"), what, rowTools(m, i, () => (draw(), emit())));
      s.append(row);
    });
    s.append(addBtn("Add event", () => {
      m.push(["", ""]);
      draw();
      focusLast(root, ".f-when");
    }));
    root.append(s);
  };
  draw();
}

// --------------------------------------------------------- events across

/** The timeline's events, and under them where "now" is. */
function eventsForm(root: HTMLElement, src: string, change: Change) {
  const isNow = (l: string) => /^now\s*:/i.test(l.trim());
  let now = lines(src).filter(isNow).map((l) => l.trim().replace(/^now\s*:\s*/i, "")).pop() ?? "";
  let events = lines(src).filter((l) => !isNow(l)).join("\n");
  const emit = () => change([events, now.trim() ? `now: ${clean(now)}` : ""].filter(Boolean).join("\n"));
  const list = el("div");
  timelineForm(list, events, (v) => ((events = v), emit()));
  const s = section("Now", "Where you are: 2.4 is past the 2nd event and 40% of the way to the 3rd. Leave it empty to show no progress.");
  s.append(input(now, "2.4", (v) => ((now = v), emit()), "f-input f-when"));
  root.append(list, s);
}

// ------------------------------------------------------------------- bar

/** Before and after pairs, one a row: a before and an after field. */
function diffForm(root: HTMLElement, src: string, change: Change) {
  let m = lines(src)
    .filter((l) => l.includes("=>"))
    .map((l): [string, string] => [l.slice(0, l.indexOf("=>")).trim(), l.slice(l.indexOf("=>") + 2).trim()]);
  if (m.length === 0) m = [["", ""]];
  const emit = () => change(m.filter(([a, b]) => a.trim() || b.trim()).map(([a, b]) => `${a.replace(/\n/g, " ").trim()} => ${b.replace(/\n/g, " ").trim()}`).join("\n"));
  const draw = () => {
    root.replaceChildren();
    const s = section("Pairs", "One per row: the text before, and after. The words that changed are underlined.");
    m.forEach((pair, i) => {
      const row = el("div", "f-row");
      row.append(input(pair[0], "Before", (v) => ((pair[0] = v), emit()), "f-input f-label"), input(pair[1], "After", (v) => ((pair[1] = v), emit())), rowTools(m, i, () => (draw(), emit())));
      s.append(row);
    });
    s.append(addBtn("Add pair", () => {
      m.push(["", ""]);
      draw();
      focusLast(root, ".f-label");
    }));
    root.append(s);
  };
  draw();
}

/** Label and value rows: a bar chart's, or (with its own wording) a
 *  progress chart's. */
function barForm(root: HTMLElement, src: string, change: Change, words = { title: "Bars", hint: "One per row. The value is a number, optionally with a unit: 120 ms.", value: "Value", add: "Add bar" }) {
  let m = lines(src).map((l) => {
    const i = l.lastIndexOf(":");
    return i < 0 ? [l.trim(), ""] : [l.slice(0, i).trim(), l.slice(i + 1).trim()];
  });
  if (m.length === 0) m = [["", ""]];
  const emit = () => change(m.filter(([a, b]) => a.trim() || b.trim()).map(([a, b]) => `${clean(a).replace(/:/g, "") || "?"}: ${clean(b)}`).join("\n"));
  const draw = () => {
    root.replaceChildren();
    const s = section(words.title, words.hint);
    m.forEach((bar, i) => {
      const row = el("div", "f-row");
      const value = input(bar[1], words.value, (v) => ((bar[1] = v), emit()), "f-input f-when");
      value.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && i === m.length - 1) {
          m.push(["", ""]);
          draw();
          focusLast(root, ".f-label");
        }
      });
      row.append(input(bar[0], "Label", (v) => ((bar[0] = v), emit()), "f-input f-label"), value, rowTools(m, i, () => (draw(), emit())));
      s.append(row);
    });
    s.append(addBtn(words.add, () => {
      m.push(["", ""]);
      draw();
      focusLast(root, ".f-label");
    }));
    root.append(s);
  };
  draw();
}

// ------------------------------------------------------------------ line

/** The x values and a row for each series: a line chart's, or (with its own
 *  wording) a heatmap's columns and rows. */
function lineForm(
  root: HTMLElement,
  src: string,
  change: Change,
  words = { xs: "X values", xsHint: "Comma-separated, in order: 1, 2, 4, 8 or Jan, Feb, Mar.", xsEg: "1, 2, 4, 8", rows: "Series", rowsHint: "One per row: a name, then one value per x value, comma-separated.", add: "Add series", name: "Series" },
) {
  const ls = lines(src);
  let xs = ls.find((l) => /^x\s*:/i.test(l))?.replace(/^x\s*:/i, "").trim() ?? "";
  let m = ls.filter((l) => (words.xs === "" || !/^x\s*:/i.test(l)) && l.includes(":")).map((l) => [l.slice(0, l.indexOf(":")).trim(), l.slice(l.indexOf(":") + 1).trim()]);
  if (m.length === 0) m = [["", ""]];
  // A kind with no axis (a board) has no x line and no field for it.
  const axis = words.xs !== "";
  const emit = () => change([...(axis ? [`x: ${clean(xs)}`] : []), ...m.filter(([a, b]) => a.trim() || b.trim()).map(([a, b]) => `${clean(a).replace(/:/g, "") || words.name}: ${clean(b)}`)].join("\n"));
  const draw = () => {
    root.replaceChildren();
    if (axis) {
      const ax = section(words.xs, words.xsHint);
      ax.append(input(xs, words.xsEg, (v) => ((xs = v), emit()), "f-input"));
      root.append(ax);
    }
    const s = section(words.rows, words.rowsHint);
    m.forEach((ser, i) => {
      const row = el("div", "f-row");
      row.append(input(ser[0], "Name", (v) => ((ser[0] = v), emit()), "f-input f-when f-label"), input(ser[1], "1, 1.9, 3.4, 5.8", (v) => ((ser[1] = v), emit())), rowTools(m, i, () => (draw(), emit())));
      s.append(row);
    });
    s.append(addBtn(words.add, () => {
      m.push(["", ""]);
      draw();
      focusLast(root, ".f-label");
    }));
    root.append(s);
  };
  draw();
}

export const FORMS: Record<DiagramKind, (root: HTMLElement, src: string, change: Change) => void> = {
  bar: barForm,
  line: lineForm,
  flow: flowForm,
  state: stateForm,
  sequence: seqForm,
  tree: treeForm,
  layers: layersForm,
  timeline: timelineForm,
  progress: (root, src, change) => barForm(root, src, change, { title: "Bars", hint: "One per row, each out of its own total: 60%, 3/5 or 3 of 5. Words after it are shown: 3/5 tasks.", value: "60% or 3/5", add: "Add bar" }),
  events: eventsForm,
  treemap: (root, src, change) => barForm(root, src, change, { title: "Parts", hint: "One per row: a label and its value. A unit after the number is shown: 120 kloc.", value: "120 kloc", add: "Add part" }),
  grid: (root, src, change) =>
    lineForm(root, src, change, { xs: "Columns", xsHint: "Their labels, comma-separated, in order: 5b3540be, 2a0492d9.", xsEg: "first, second, third", rows: "Rows", rowsHint: "One per row: a name, then one cell per column, comma-separated. A cell starting with done, failed, waiting, warning, here or - gets a mark.", add: "Add row", name: "Row" }),
  lanes: (root, src, change) =>
    lineForm(root, src, change, { xs: "Range", xsHint: "Optional: where the time axis starts and ends, 10:00-13:30. A lane called now marks where you are.", xsEg: "10:00-13:30", rows: "Lanes", rowsHint: "One per row: a name, then spans (10:05-10:50) and points (12:24 failed), comma-separated.", add: "Add lane", name: "Lane" }),
  diff: diffForm,
  scatter: (root, src, change) => {
    // The axis names are rows of their own: x and y.
    lineForm(root, src, change, { xs: "", xsHint: "", xsEg: "", rows: "Points", rowsHint: "A row called x names what runs across, one called y what runs up; then one per point: its name, then x, y.", add: "Add point", name: "Point" });
  },
  // Drawn by hand, in a window of its own (drawing-dialog.ts).
  drawing: (root) => root.replaceChildren(el("p", "f-hint", "Drawings are made in the Drawing window.")),
  gitgraph: (root, src, change) =>
    lineForm(root, src, change, { xs: "", xsHint: "", xsEg: "", rows: "Branches", rowsHint: "One per row: the branch's name, then its items, comma-separated: commit names, from X, merge X, ..., here.", add: "Add branch", name: "Branch" }),
  board: (root, src, change) =>
    lineForm(root, src, change, { xs: "", xsHint: "", xsEg: "", rows: "Columns", rowsHint: "One per row: the column's name, then its cards, comma-separated. Words from @ on go on a card's second line: DM-5714 @dm-5714.", add: "Add column", name: "Column" }),
  stack: (root, src, change) => barForm(root, src, change, { title: "Bars", hint: "One per row: a label, then its parts, each a name and a number, comma-separated: Docker 40, cargo 23 GB. A row called target draws a line where the bars should reach.", value: "Docker 40, cargo 23 GB", add: "Add bar" }),
  heatmap: (root, src, change) =>
    lineForm(root, src, change, { xs: "Columns", xsHint: "Their labels, comma-separated, in order: Mon, Tue, Wed or 9am, 12pm, 3pm.", xsEg: "Mon, Tue, Wed", rows: "Rows", rowsHint: "One per row: a name, then one number per column, comma-separated.", add: "Add row", name: "Row" }),
};

// Exported for tests.
export const _internal = { parseFlow, writeFlow, parseStates, writeStates, parseSeq, writeSeq, parseTree, writeTree };
