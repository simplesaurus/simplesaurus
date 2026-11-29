// Decisions: a question an agent can't settle alone, put to the reader as
// two to four options, each laid out in full (its diagram, what it costs,
// what it would change). The reader chooses one in the app; the others stay
// in the document, folded away, as the options that were considered.
//
// In the file a decision is ordinary Markdown between three kinds of HTML
// comment, each on a line of its own, so every other viewer shows the
// question and every option one after the other:
//
//   <!--decision: d1-->
//
//   **Decision: How should the services talk to each other?**
//
//   What you need to know first: who calls whom today, what it affects.
//
//   <!--option: a recommended-->
//
//   **REST calls between services**
//
//   ```text  (its diagram) ```
//
//   <!--option: b-->
//
//   **A message queue**
//
//   <!--/decision-->
//
// Once chosen, the first comment says which and why:
//
//   <!--decision: d1 chose=a why: We already run everything over HTTP-->
//
// The comments stay where they are (unlike the hidden blocks in
// format/meta.ts, which move to the end of the file). No editor code here:
// the `simplesaurus` command imports it.

import { dec, enc } from "../review/format";

export interface Option {
  key: string;
  /** The first line of its text, without Markdown emphasis. */
  title: string;
  recommended: boolean;
  /** Its Markdown, between its comment and the next. */
  text: string;
}

export interface Decision {
  id: string;
  /** The first line of the text before the first option, without "Decision:". */
  question: string;
  /** The Markdown before the first option: the question and the briefing. */
  intro: string;
  options: Option[];
  /** The option chosen, if one is. */
  chose: string | null;
  why: string;
  /** Where it is in the file: from its first comment to the end of its last. */
  start: number;
  end: number;
}

export const RE_DECISION = /^<!--decision: ?([a-z0-9-]+)((?: [a-z]+=[a-z0-9-]+)*)(?: why: ?([\s\S]*?))?-->$/;
export const RE_OPTION = /^<!--option: ?([a-z0-9-]+)((?: [a-z]+)*)-->$/;
export const RE_END = /^<!--\/decision-->$/;
/** Any of the three, as a whole line. */
const LINE = /^<!--(?:decision: ?[^\n]*?|option: ?[^\n]*?|\/decision)-->[ \t]*$/gm;

const KEYS = "abcdefghijklmnopqrstuvwxyz";

/** Where the file's fenced code blocks are: a marker inside one is an
 *  example, not a marker. */
function fences(md: string): [number, number][] {
  return [...md.matchAll(/^([ \t]*)(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^\1\2[ \t]*$|(?![\s\S]))/gm)].map((m) => [m.index!, m.index! + m[0].length]);
}
/** The marker lines outside code, in order. */
function markerLines(md: string) {
  const code = fences(md);
  return [...md.matchAll(LINE)].filter((m) => !code.some(([a, b]) => m.index! >= a && m.index! < b));
}

/** The text of a marker line's comment, or null. */
export function parseStart(line: string): { id: string; chose: string | null; why: string } | null {
  const m = RE_DECISION.exec(line.trim());
  if (!m) return null;
  const chose = /\bchose=([a-z0-9-]+)/.exec(m[2])?.[1] ?? null;
  return { id: m[1], chose, why: m[3] ? dec(m[3]).trim() : "" };
}
export function parseOption(line: string): { key: string; recommended: boolean } | null {
  const m = RE_OPTION.exec(line.trim());
  return m ? { key: m[1], recommended: /\brecommended\b/.test(m[2]) } : null;
}

export function startLine(id: string, chose: string | null = null, why = ""): string {
  const w = why.trim() ? ` why: ${enc(why.trim())}` : "";
  return `<!--decision: ${id}${chose ? ` chose=${chose}` : ""}${w}-->`;
}
export const optionLine = (key: string, recommended = false) => `<!--option: ${key}${recommended ? " recommended" : ""}-->`;
export const END_LINE = "<!--/decision-->";

/** A paragraph's first line as plain words: "**Option: REST**" → "Option: REST". */
export const plainLine = (md: string) =>
  (md.trim().split("\n")[0] ?? "")
    .replace(/^#{1,6}\s+/, "")
    .replace(/[*_`]/g, "")
    .trim();

/** Every decision in a file, in order. A decision with no end, or no
 *  options, isn't one (its comments are left as they are). */
export function parseDecisions(md: string): Decision[] {
  const marks = markerLines(md).map((m) => ({ at: m.index!, end: m.index! + m[0].length, line: m[0].trim() }));
  const out: Decision[] = [];
  for (let i = 0; i < marks.length; i++) {
    const head = parseStart(marks[i].line);
    if (!head) continue;
    const opts: { key: string; recommended: boolean; at: number; end: number }[] = [];
    let j = i + 1;
    for (; j < marks.length; j++) {
      const o = parseOption(marks[j].line);
      if (o) opts.push({ ...o, at: marks[j].at, end: marks[j].end });
      else break;
    }
    if (j >= marks.length || !RE_END.test(marks[j].line) || !opts.length) continue;
    const close = marks[j];
    const intro = md.slice(marks[i].end, opts[0].at).trim();
    const options = opts.map((o, k) => {
      const text = md.slice(o.end, k + 1 < opts.length ? opts[k + 1].at : close.at).trim();
      return { key: o.key, recommended: o.recommended, text, title: plainLine(text) || `Option ${o.key.toUpperCase()}` };
    });
    out.push({
      id: head.id,
      question: plainLine(intro).replace(/^Decision:\s*/i, "") || "Decision",
      intro,
      options,
      chose: head.chose && options.some((o) => o.key === head.chose) ? head.chose : null,
      why: head.why,
      start: marks[i].at,
      end: close.end,
    });
    i = j;
  }
  return out;
}

/** An id no decision in the file has yet: d1, d2, … */
export function freeDecisionId(md: string): string {
  const taken = new Set(parseDecisions(md).map((d) => d.id));
  for (let n = 1; ; n++) if (!taken.has(`d${n}`)) return `d${n}`;
}

export interface NewOption {
  title: string;
  recommended?: boolean;
  text: string;
}

/** A decision's Markdown, ready to place in a document. */
export function decisionMarkdown(id: string, question: string, briefing: string, options: NewOption[]): string {
  if (options.length < 2) throw new Error("a decision needs at least two options");
  if (options.length > KEYS.length) throw new Error("too many options");
  if (options.filter((o) => o.recommended).length > 1) throw new Error("recommend one option at most");
  const parts = [startLine(id), `**Decision: ${question.trim().replace(/^Decision:\s*/i, "")}**`];
  if (briefing.trim()) parts.push(briefing.trim());
  options.forEach((o, i) => {
    parts.push(optionLine(KEYS[i], !!o.recommended), `**${o.title.trim()}**`);
    if (o.text.trim()) parts.push(o.text.trim());
  });
  parts.push(END_LINE);
  return parts.join("\n\n");
}

/** What an agent writes for a decision's body: the briefing, then each
 *  option under a heading line "Option: <title>" (any heading level), with
 *  "(recommended)" after the title of the one it recommends. */
export function parseOptionsText(text: string): { briefing: string; options: NewOption[] } {
  const parts = text.split(/^#{1,6}[ \t]+Option:[ \t]*(.+?)[ \t]*#*[ \t]*$/im);
  const briefing = parts[0].trim();
  const options: NewOption[] = [];
  for (let i = 1; i < parts.length; i += 2) {
    const rec = /\s*\(recommended\)\s*$/i;
    options.push({ title: parts[i].replace(rec, "").trim(), recommended: rec.test(parts[i]), text: (parts[i + 1] ?? "").trim() });
  }
  return { briefing, options };
}

function find(md: string, id: string): Decision {
  const d = parseDecisions(md).find((x) => x.id === id);
  if (!d) throw new Error(`no decision “${id}” (simplesaurus decisions <doc> lists them)`);
  return d;
}

/** The file with option `key` chosen for decision `id`, and why. */
export function decide(md: string, id: string, key: string, why = ""): string {
  const d = find(md, id);
  if (!d.options.some((o) => o.key === key)) throw new Error(`decision ${id} has no option “${key}” (it has ${d.options.map((o) => o.key).join(", ")})`);
  return replaceStart(md, d, startLine(id, key, why));
}

/** The file with decision `id` open again. */
export const reopen = (md: string, id: string): string => replaceStart(md, find(md, id), startLine(id));

function replaceStart(md: string, d: Decision, line: string): string {
  const first = md.indexOf("-->", d.start) + 3;
  return md.slice(0, d.start) + line + md.slice(first);
}

/** For other tools (export): no comments. An open decision reads as its
 *  question and every option; a decided one as its question, the choice
 *  and why, the chosen option, then the others as considered. */
export function stripDecisions(md: string): string {
  const ds = parseDecisions(md);
  let out = "";
  let at = 0;
  for (const d of ds) {
    out += md.slice(at, d.start);
    at = d.end;
    const chosen = d.options.find((o) => o.key === d.chose);
    if (!chosen) {
      out += [d.intro, ...d.options.map((o) => o.text)].filter(Boolean).join("\n\n");
      continue;
    }
    const rest = d.options.filter((o) => o !== chosen);
    out += [
      d.intro,
      `**Decided:** ${chosen.title}${d.why ? `. ${d.why.replace(/[.\s]+$/, "")}.` : "."}`,
      chosen.text,
      rest.length ? "*Considered and not chosen:*" : "",
      ...rest.map((o) => o.text),
    ]
      .filter(Boolean)
      .join("\n\n");
  }
  out += md.slice(at);
  // Comments left from a decision that isn't whole (not examples in code).
  for (const m of markerLines(out).reverse()) out = out.slice(0, m.index!) + out.slice(m.index! + m[0].length);
  return out.replace(/\n{3,}/g, "\n\n");
}
