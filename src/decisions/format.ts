// Decisions: a question an agent can't settle alone, put to the reader as
// two to four options, each laid out in full (its diagram, what it costs,
// what it would change). The reader chooses one; the others stay in the
// document as the options that were considered.
//
// In the file a decision is plain Markdown that any editor can read and
// answer: a heading, a subheading per option, and a task list to tick.
//
//   ### Decision: How should the services talk to each other?
//
//   What you need to know first: who calls whom today, what it affects.
//
//   #### Option A: REST calls between services (recommended)
//
//   ```text  (its diagram) ```
//
//   #### Option B: A message queue
//
//   …
//
//   **Choose one:**
//
//   - [ ] A. REST calls between services
//   - [x] B. A message queue
//
//   Why: We need retries.
//
// Ticking a box (here, in Obsidian, on GitHub) is choosing; "Why:" after
// the list is optional. Options are a heading one level below the
// decision's. A decision runs from its heading to the end of the list (or
// the Why paragraph); without the list it is only headings. Decisions are
// numbered in the order they appear: d1, d2, …
//
// Documents from before used HTML comments (<!--decision: d1 chose=b why: …-->,
// <!--option: a recommended-->, <!--/decision-->); `upgradeDecisions` turns
// them into this form, and the app and command save it. No editor code here:
// the `simplesaurus` command imports it.

import { dec } from "../review/format";

export interface Option {
  /** a, b, c… (the letter in the file, lower-case). */
  key: string;
  title: string;
  recommended: boolean;
  /** Its Markdown, after its heading. */
  text: string;
}

export interface Decision {
  id: string;
  question: string;
  /** The Markdown between the decision's heading and its first option. */
  intro: string;
  options: Option[];
  /** The option ticked, if exactly one is. */
  chose: string | null;
  /** More than one box is ticked: open, and `check` says so. */
  ticked: string[];
  why: string;
  /** The decision heading's level (options are one below). */
  level: number;
  /** Where it is in the file: its heading to the end of its list or Why. */
  start: number;
  end: number;
}

const KEYS = "abcdefghijklmnopqrstuvwxyz";
const letter = (key: string) => key.toUpperCase();

/** A decision's heading: "### Decision: …" (levels 1 to 5, so options fit). */
export const RE_DECISION_HEAD = /^(#{1,5})[ \t]+Decision:[ \t]*(.*?)[ \t]*#*[ \t]*$/;
/** An option's heading text (after the #s): "Option B: Title (recommended)". */
export const RE_OPTION_HEAD = /^Option[ \t]+([A-Za-z])[ \t]*[:.)–-][ \t]*(.*?)[ \t]*$/;
const RECOMMENDED = /[ \t]*\((?:Claude[ \t]+)?recommend(?:s|ed)\)[ \t]*$/i;
/** A line of the list: "- [x] B. Title". */
export const RE_TICK = /^[ \t]*[-*+][ \t]+\[([ xX])\][ \t]+([A-Za-z])\b/;
/** The line before the list. */
export const RE_CHOOSE = /^[ \t]*(?:\*\*|__)?Choose one:?(?:\*\*|__)?:?[ \t]*$/i;
/** The reason after it. */
export const RE_WHY = /^[ \t]*(?:\*\*|__)?Why:(?:\*\*|__)?[ \t]*/;

/** An option heading's text as title and recommendation. */
export function parseOptionHead(text: string): { key: string; title: string; recommended: boolean } | null {
  const m = RE_OPTION_HEAD.exec(text.trim());
  if (!m) return null;
  return { key: m[1].toLowerCase(), title: m[2].replace(RECOMMENDED, "").replace(/[*_`]/g, "").trim(), recommended: RECOMMENDED.test(m[2]) };
}

/** A paragraph's first line as plain words: "**Option: REST**" → "Option: REST". */
export const plainLine = (md: string) =>
  (md.trim().split("\n")[0] ?? "")
    .replace(/^#{1,6}\s+/, "")
    .replace(/[*_`]/g, "")
    .trim();

/** Where the file's fenced code blocks are: a heading inside one is an
 *  example, not a heading. */
function fences(md: string): [number, number][] {
  return [...md.matchAll(/^([ \t]*)(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^\1\2[ \t]*$|(?![\s\S]))/gm)].map((m) => [m.index!, m.index! + m[0].length]);
}

interface Line {
  at: number;
  end: number;
  text: string;
  code: boolean;
}
function lines(md: string): Line[] {
  const code = fences(md);
  const out: Line[] = [];
  let at = 0;
  for (const text of md.split("\n")) {
    out.push({ at, end: at + text.length, text, code: code.some(([a, b]) => at >= a && at < b) });
    at += text.length + 1;
  }
  return out;
}
const headingLevel = (l: Line) => (l.code ? 0 : (/^(#{1,6})[ \t]/.exec(l.text)?.[1].length ?? 0));

/** Every decision in a file, in order. */
export function parseDecisions(md: string): Decision[] {
  const ls = lines(md);
  const out: Decision[] = [];
  for (let i = 0; i < ls.length; i++) {
    const h = ls[i].code ? null : RE_DECISION_HEAD.exec(ls[i].text);
    if (!h) continue;
    const level = h[1].length;
    // Its part of the file: up to the next heading at its level or above.
    let stop = i + 1;
    while (stop < ls.length && !(headingLevel(ls[stop]) && headingLevel(ls[stop]) <= level)) stop++;
    const opts: { key: string; title: string; recommended: boolean; line: number }[] = [];
    for (let j = i + 1; j < stop; j++) {
      if (headingLevel(ls[j]) !== level + 1) continue;
      const o = parseOptionHead(ls[j].text.replace(/^#+[ \t]+/, "").replace(/[ \t]+#+[ \t]*$/, ""));
      if (o) opts.push({ ...o, line: j });
    }
    if (opts.length < 2) continue;
    // The list: the last run of tick lines after the last option.
    let listEnd = -1;
    for (let j = stop - 1; j > opts.at(-1)!.line; j--) {
      if (!ls[j].code && RE_TICK.test(ls[j].text)) {
        listEnd = j;
        break;
      }
    }
    if (listEnd < 0) continue;
    let listStart = listEnd;
    while (listStart - 1 > opts.at(-1)!.line && !ls[listStart - 1].code && RE_TICK.test(ls[listStart - 1].text)) listStart--;
    // "Choose one:" just before it (blank lines between) belongs to it.
    let bodyEnd = listStart;
    for (let j = listStart - 1; j > opts.at(-1)!.line; j--) {
      if (!ls[j].text.trim()) continue;
      if (RE_CHOOSE.test(ls[j].text)) bodyEnd = j;
      break;
    }
    // "Why:" just after it.
    let last = listEnd;
    let why = "";
    let k = listEnd + 1;
    while (k < stop && !ls[k].text.trim()) k++;
    if (k < stop && !ls[k].code && RE_WHY.test(ls[k].text)) {
      const para = [ls[k].text.replace(RE_WHY, "")];
      last = k;
      while (last + 1 < stop && ls[last + 1].text.trim() && !headingLevel(ls[last + 1])) para.push(ls[++last].text.trim());
      why = para.join(" ").trim();
    }
    const ticked = ls
      .slice(listStart, listEnd + 1)
      .map((l) => RE_TICK.exec(l.text)!)
      .filter((m) => m[1] !== " ")
      .map((m) => m[2].toLowerCase());
    const slice = (a: number, b: number) => md.slice(ls[a].at, b < ls.length ? ls[b].at : md.length).trim();
    const options = opts.map((o, n) => ({ key: o.key, title: o.title || `Option ${letter(o.key)}`, recommended: o.recommended, text: slice(o.line + 1, n + 1 < opts.length ? opts[n + 1].line : bodyEnd) }));
    const one = ticked.length === 1 && options.some((o) => o.key === ticked[0]) ? ticked[0] : null;
    out.push({
      id: `d${out.length + 1}`,
      question: h[2].replace(/[*_`]/g, "").trim() || "Decision",
      intro: slice(i + 1, opts[0].line),
      options,
      chose: one,
      ticked,
      why,
      level,
      start: ls[i].at,
      end: ls[last].end,
    });
    i = last;
  }
  return out;
}

export interface NewOption {
  title: string;
  recommended?: boolean;
  text: string;
}

/** A decision's Markdown, ready to place in a document, its heading at
 *  `level` (its options one below). */
export function decisionMarkdown(question: string, briefing: string, options: NewOption[], level = 3, chose: string | null = null, why = ""): string {
  if (options.length < 2) throw new Error("a decision needs at least two options");
  if (options.length > KEYS.length) throw new Error("too many options");
  if (options.filter((o) => o.recommended).length > 1) throw new Error("recommend one option at most");
  const lv = Math.min(Math.max(level, 1), 5);
  const one = (s: string) => s.replace(/\s+/g, " ").trim();
  const parts = [`${"#".repeat(lv)} Decision: ${one(question).replace(/^Decision:\s*/i, "")}`];
  if (briefing.trim()) parts.push(briefing.trim());
  options.forEach((o, i) => {
    parts.push(`${"#".repeat(lv + 1)} Option ${letter(KEYS[i])}: ${one(o.title)}${o.recommended ? " (recommended)" : ""}`);
    if (o.text.trim()) parts.push(o.text.trim());
  });
  parts.push("**Choose one:**", options.map((o, i) => `- [${KEYS[i] === chose ? "x" : " "}] ${letter(KEYS[i])}. ${one(o.title)}`).join("\n"));
  if (chose && why.trim()) parts.push(`Why: ${one(why)}`);
  return parts.join("\n\n");
}

/** What an agent writes for a decision's body: the briefing, then each
 *  option under a heading line "Option: <title>" (any heading level), with
 *  "(recommended)" after the title of the one it recommends. */
export function parseOptionsText(text: string): { briefing: string; options: NewOption[] } {
  const parts = text.split(/^#{1,6}[ \t]+Option(?:[ \t]+[A-Za-z])?:[ \t]*(.+?)[ \t]*#*[ \t]*$/im);
  const briefing = parts[0].trim();
  const options: NewOption[] = [];
  for (let i = 1; i < parts.length; i += 2) options.push({ title: parts[i].replace(RECOMMENDED, "").trim(), recommended: RECOMMENDED.test(parts[i]), text: (parts[i + 1] ?? "").trim() });
  return { briefing, options };
}

function find(md: string, id: string): Decision {
  const d = parseDecisions(md).find((x) => x.id === id);
  if (!d) throw new Error(`no decision “${id}” (simplesaurus decisions <doc> lists them)`);
  return d;
}

/** The decision's list (and Why) with `key` ticked, or none. */
function setTicks(md: string, d: Decision, key: string | null, why: string): string {
  const head = md.slice(0, d.start);
  const body = md.slice(d.start, d.end);
  const tail = md.slice(d.end);
  // Drop the old Why, retick the list, add the new Why after it.
  const ls = body.split("\n");
  let lastTick = -1;
  ls.forEach((l, i) => RE_TICK.test(l) && (lastTick = i));
  const kept = ls.slice(0, lastTick + 1).map((l) => {
    const m = RE_TICK.exec(l);
    if (!m) return l;
    const box = l.indexOf("[", l.search(/[-*+]/));
    return `${l.slice(0, box)}[${m[2].toLowerCase() === key ? "x" : " "}]${l.slice(box + 3)}`;
  });
  const w = key && why.trim() ? `\n\nWhy: ${why.replace(/\s+/g, " ").trim()}` : "";
  return head + kept.join("\n") + w + tail;
}

/** The file with option `key` chosen for decision `id`, and why. */
export function decide(md: string, id: string, key: string, why = ""): string {
  md = upgradeDecisions(md);
  const d = find(md, id);
  // (Its letter, or its title: what `decisions` shows.)
  key = (d.options.find((o) => o.key === key) ?? d.options.find((o) => o.title.trim().toLowerCase() === key.trim().toLowerCase()))?.key ?? key;
  if (!d.options.some((o) => o.key === key)) throw new Error(`decision ${id} has no option “${key}” (it has ${d.options.map((o) => o.key).join(", ")})`);
  return setTicks(md, d, key, why);
}

/** The file with decision `id` open again. */
export function reopen(md: string, id: string): string {
  md = upgradeDecisions(md);
  return setTicks(md, find(md, id), null, "");
}

// ------------------------------------------------- the old comment form

const OLD_START = /^<!--decision: ?([a-z0-9-]+)((?: [a-z]+=[a-z0-9-]+)*)(?: why: ?([\s\S]*?))?-->$/;
const OLD_OPTION = /^<!--option: ?([a-z0-9-]+)((?: [a-z]+)*)-->$/;
const OLD_END = /^<!--\/decision-->$/;
const OLD_LINE = /^<!--(?:decision: ?[^\n]*?|option: ?[^\n]*?|\/decision)-->[ \t]*$/gm;

/** The file with decisions in the old comment form written in this one:
 *  each heading one below the section it is in. Run when a file is read. */
export function upgradeDecisions(md: string): string {
  if (!md.includes("<!--decision:")) return md;
  const code = fences(md);
  const marks = [...md.matchAll(OLD_LINE)].filter((m) => !code.some(([a, b]) => m.index! >= a && m.index! < b)).map((m) => ({ at: m.index!, end: m.index! + m[0].length, line: m[0].trim() }));
  let out = md;
  // From the end, so earlier positions stay right.
  const found: { start: number; end: number; text: string }[] = [];
  for (let i = 0; i < marks.length; i++) {
    const s = OLD_START.exec(marks[i].line);
    if (!s) continue;
    const opts: { key: string; recommended: boolean; at: number; end: number }[] = [];
    let j = i + 1;
    for (; j < marks.length; j++) {
      const o = OLD_OPTION.exec(marks[j].line);
      if (!o) break;
      opts.push({ key: o[1], recommended: /\brecommended\b/.test(o[2]), at: marks[j].at, end: marks[j].end });
    }
    if (j >= marks.length || !OLD_END.test(marks[j].line) || opts.length < 2) continue;
    const close = marks[j];
    const chose = /\bchose=([a-z0-9-]+)/.exec(s[2])?.[1] ?? null;
    const why = s[3] ? dec(s[3]).trim() : "";
    // The first paragraph of each part was its title in bold.
    const titled = (text: string) => {
      const t = text.trim();
      const first = t.split(/\n\s*\n/)[0];
      const bold = /^(?:\*\*|__)(.+?)(?:\*\*|__)$/.exec(first.trim());
      return bold ? { title: bold[1], rest: t.slice(first.length).trim() } : { title: plainLine(t), rest: t.slice(first.length).trim() };
    };
    const intro = titled(md.slice(marks[i].end, opts[0].at));
    const options = opts.map((o, k) => {
      const t = titled(md.slice(o.end, k + 1 < opts.length ? opts[k + 1].at : close.at));
      return { key: o.key, title: t.title || `Option ${letter(o.key)}`, recommended: o.recommended, text: t.rest };
    });
    const index = options.findIndex((o) => o.key === chose);
    const section = lines(md.slice(0, marks[i].at)).filter((l) => headingLevel(l)).at(-1);
    const level = section ? headingLevel(section) + 1 : 2;
    found.push({
      start: marks[i].at,
      end: close.end,
      text: decisionMarkdown(intro.title.replace(/^Decision:\s*/i, ""), intro.rest, options, level, index >= 0 ? KEYS[index] : null, why),
    });
    i = j;
  }
  for (const f of found.reverse()) out = out.slice(0, f.start) + f.text + out.slice(f.end);
  return out;
}

/** For other tools (export): a decision is plain Markdown already; only
 *  the old comment form needs writing out. */
export const stripDecisions = (md: string): string => upgradeDecisions(md);
