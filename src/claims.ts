// Claims that may need a source: sentences with the marks of a factual
// claim (numbers, attribution, superlatives, history, research language)
// and no citation or link near them. Rules, on this computer: the app's
// "Check claims" (claims-check.ts) and `simplesaurus check` both use them.
//
// "Not a claim" is remembered in the file, in a hidden block at the end
// (like archived links), by a fingerprint of the sentence:
//
//   <!-- simplesaurus:not-claims
//   k3j9a1 0x8f2c
//   -->
//
// Change the sentence and it's checked again.

export interface ClaimReason {
  kind: "number" | "attribution" | "superlative" | "history" | "research" | "model";
  /** For the person: why this sentence looks like it needs a source. */
  why: string;
}

const OLD_YEAR = new Date().getFullYear() - 3;
const HISTORY = {
  test(s: string) {
    for (const m of s.matchAll(/\b(?:in|since|by|during|until|from|founded in|invented in|introduced in|released in|launched in|discovered in|published in|acquired in) (?:(?:early|mid|late)[- ])?(1[5-9]\d\d|20\d\d)(?:s)?\b(?!-\d)/gi)) {
      if (Number(m[1]) <= OLD_YEAR) return true;
    }
    return false;
  },
};

const RULES: { kind: ClaimReason["kind"]; re: { test(s: string): boolean }; why: string; own?: boolean }[] = [
  {
    kind: "attribution",
    re: /\b(?:studies|research|experts?|scientists|researchers|surveys?|reports?|evidence|statistics|analysts|doctors)\s+(?:have\s+|has\s+)?(?:show(?:s|n)?|suggests?|indicates?|found|finds?|agree|says?|claims?|proves?|confirms?|estimates?)\b|\baccording to\b|\bit is (?:widely |well |generally |commonly |now )?(?:known|accepted|believed|recognised|recognized|agreed|established)\b|\b(?:many|most) (?:people|experts|researchers|scientists|companies|organisations|organizations|users|developers|customers) (?:believe|think|agree|say|use|prefer|report)\b/i,
    why: "It says someone found or believes this: say who, with a citation.",
  },
  {
    kind: "research",
    re: /\b(?:has|have) been (?:shown|proven|found|demonstrated|reported) to\b|\b(?:is|are) (?:linked|associated|correlated) with\b|\bis (?:proven|known) to\b|\bclinically\b|\bstatistically significant\b/i,
    why: "Research language: it rests on a study, so cite it.",
  },
  {
    kind: "number",
    re: /\d(?:[\d,.]*\d)?\s?(?:%|per ?cent\b|percent\b)|\b\d+(?:\.\d+)?\s?(?:x|×|times)\s+(?:faster|slower|more|less|larger|smaller|higher|lower|cheaper|better)\b|[$£€¥]\s?\d|\b\d+(?:\.\d+)?\s?(?:million|billion|trillion|thousand)\b|\b\d{1,3}(?:,\d{3}){2,}\b|\b(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten) (?:in|out of) (?:\d{1,3}|ten|a hundred|a thousand)\b(?!-)/i,
    why: "A figure: say where it comes from.",
    own: true,
  },
  {
    kind: "superlative",
    // Not "the first case" or "the worst case": ordinals and the writer's
    // own rankings are everywhere in reports.
    re: /\bthe (?:fastest|largest|biggest|best|most (?:popular|widely used|common|commonly used|effective|successful|used)|leading|cheapest)\b(?![- ](?:case|step|item|part|line|option|one)s?\b)|\bthe first (?:company|person|country|database|language|product|tool|study|time in history)\b|\bthe only (?:company|country|database|language|product|tool)\b|\b(?:the world's|the industry's|the market's) \w+/i,
    why: "A superlative (“the fastest”, “the first”): it needs evidence.",
    own: true,
  },
  {
    kind: "history",
    // Years a few back or more: recent ones are usually the writer's own
    // record ("since 2026-10-11", "bugs filed in 2026").
    re: HISTORY,
    why: "History or a date: cite where it's recorded.",
    own: true,
  },
];

/** "We measured", "our tests", "this report": the writer's own work, which
 *  needs no outside source (attribution to others still does). */
const OWN_WORK = /\b(?:we|our|ours|us|I|my|me)\b|\bthis (?:report|document|paper|study|spike|change|merge request|MR|PR|pull request|test|benchmark|section|proposal|plan|investigation)\b|\b(?:in|from) (?:the|these|those) (?:tests?|benchmarks?|results?|measurements?|runs?)\b|\b(?:measured|benchmarked|prototype|spike)\b/i;

/** "We measured", "this report": the writer's own work. */
export const isOwnWork = (s: string) => OWN_WORK.test(s);

/** The reason given for a sentence the local model flagged. */
export const MODEL_REASON: ClaimReason = { kind: "model", why: "The local model judges this a factual claim that needs a source." };

/** Sentences worth asking the local model about: long enough to be a
 *  claim, not questions, not the writer's own work. */
export const askModel = (s: string) => s.length >= 30 && !s.trim().endsWith("?") && !OWN_WORK.test(s) && !/\[NEEDS INPUT/i.test(s);

/** Why `sentence` looks like a claim that needs a source; empty if it doesn't. */
export function claimReasons(sentence: string): ClaimReason[] {
  const s = sentence.trim();
  if (s.length < 20 || s.endsWith("?") || /\[NEEDS INPUT/i.test(s)) return [];
  const own = OWN_WORK.test(s);
  const out: ClaimReason[] = [];
  for (const r of RULES) {
    if (r.own && own) continue;
    if (r.re.test(s)) out.push({ kind: r.kind, why: r.why });
  }
  return out;
}

export interface Sentence {
  from: number;
  to: number;
  text: string;
}

/** Sentences of a paragraph's text, with their offsets. A full stop after
 *  a short abbreviation, an initial or a number doesn't end one. */
export function sentences(text: string): Sentence[] {
  const out: Sentence[] = [];
  const end = /[.!?…]+["'”’)\]]*(?=\s+|$)/g;
  let start = 0;
  for (const m of text.matchAll(end)) {
    const stop = m.index! + m[0].length;
    const before = text.slice(start, m.index!);
    // "e.g.", "Dr.", "U.S.", "v2.", "Fig.": not the end.
    if (m[0] === "." && /(?:\b(?:e\.g|i\.e|etc|vs|cf|al|Dr|Mr|Mrs|Ms|Prof|St|Fig|No|approx|incl|ca)|\b[A-Z]|\b\w\.\w)$/.test(before)) continue;
    const next = text.slice(stop).trimStart()[0];
    if (next && /[a-z]/.test(next)) continue;
    push(start, stop);
    start = stop;
  }
  push(start, text.length);
  return out;

  function push(a: number, b: number) {
    const raw = text.slice(a, b);
    const lead = raw.length - raw.trimStart().length;
    const t = raw.trim();
    if (t) out.push({ from: a + lead, to: a + lead + t.length, text: t });
  }
}

/** A short fingerprint of a sentence for "Not a claim": the words only, so
 *  spacing, citations and punctuation don't change it. */
export function claimKey(sentence: string): string {
  const norm = sentence
    .replace(/\[\^[^\]]*\]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  let h = 0x811c9dc5;
  for (let i = 0; i < norm.length; i++) {
    h ^= norm.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

export const NOT_CLAIMS = /^<!--\s*simplesaurus:not-claims\n?([\s\S]*?)\n?-->\s*$/m;

/** The fingerprints marked "Not a claim" in a file. */
export function notClaims(md: string): Set<string> {
  const m = NOT_CLAIMS.exec(md);
  return new Set((m?.[1] ?? "").split(/\s+/).filter(Boolean));
}

export function notClaimsBlock(keys: Iterable<string>): string {
  const list = [...new Set(keys)];
  // Six fingerprints a line keeps the block short and diffs readable.
  const lines: string[] = [];
  for (let i = 0; i < list.length; i += 6) lines.push(list.slice(i, i + 6).join(" "));
  return `<!-- simplesaurus:not-claims\n${lines.join("\n")}\n-->`;
}

/** A paragraph's sentences that may need a source. `cited(from, to)` says
 *  whether a citation or link sits in that range of the text. A citation
 *  at the end of the paragraph covers the paragraph: writers often cite
 *  once, at the end, for everything before it. */
export function uncitedSentences(text: string, cited: (from: number, to: number) => boolean): Sentence[] {
  const all = sentences(text);
  if (!all.length) return [];
  const last = all[all.length - 1];
  if (cited(last.from, last.to)) return [];
  return all.filter((s) => !cited(s.from, s.to));
}

/** `model(s)`: extra reasons from the local model, if it has judged `s`. */
export function uncitedClaims(text: string, cited: (from: number, to: number) => boolean, dismissed: (s: Sentence) => boolean, model?: (s: Sentence) => ClaimReason[]): (Sentence & { reasons: ClaimReason[] })[] {
  const out: (Sentence & { reasons: ClaimReason[] })[] = [];
  for (const s of uncitedSentences(text, cited)) {
    let reasons = claimReasons(s.text);
    if (!reasons.length && model) reasons = model(s);
    if (reasons.length && !dismissed(s)) out.push({ ...s, reasons });
  }
  return out;
}

/** For the command line: claims in a Markdown file's prose that may need a
 *  source. Headings, code, tables, quotes, the reference list and hidden
 *  comments are left out. Detection reads the text with code blanked out
 *  (same length), and the sentence is reported as written. */
export function claimsInMarkdown(md: string): (Sentence & { reasons: ClaimReason[] })[] {
  const dismissed = notClaims(md);
  const blank = (c: string) => c.replace(/[^\n]/g, " ");
  const body = md
    .replace(/<!--[\s\S]*?-->/g, blank)
    .replace(/^(```|~~~)[\s\S]*?^\1[^\n]*$/gm, blank)
    .replace(/`[^`]*`/g, (c) => "`" + blank(c.slice(1, -1)) + "`");
  const out: (Sentence & { reasons: ClaimReason[] })[] = [];
  const blocks = /[^\n]+(?:\n(?![ \t]*\n)[^\n]*)*/g;
  for (const b of body.matchAll(blocks)) {
    const t = b[0].trim();
    if (!t || /^(?:#|\||>|\[\^[^\]]+\]:|!\[|<)/.test(t)) continue;
    // List items are separate paragraphs; a paragraph's lines are one.
    const starts = [0, ...[...b[0].matchAll(/\n(?=\s*(?:[-*+]|\d+[.)])\s)/g)].map((m) => m.index! + 1), b[0].length];
    for (let k = 0; k + 1 < starts.length; k++) {
      const a = b.index! + starts[k];
      const raw = body.slice(a, b.index! + starts[k + 1]);
      const marker = /^\s*(?:(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?)?/.exec(raw)![0].length;
      const text = raw.slice(marker).replace(/\n/g, " ");
      const orig = md.slice(a + marker, a + raw.length);
      const cited = (x: number, y: number) => /\[\^[^\]]+\]|\]\([^)]+\)|<https?:\/\/|https?:\/\/|\[\[fig:/.test(text.slice(x, Math.min(text.length, y + 12)));
      const said = (c: Sentence) => orig.slice(c.from, c.to).replace(/\s+/g, " ");
      for (const c of uncitedClaims(text, cited, (c) => dismissed.has(claimKey(said(c))))) out.push({ ...c, text: said(c), from: a + marker + c.from, to: a + marker + c.to });
    }
  }
  return out;
}
