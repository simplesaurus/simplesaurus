// What `simplesaurus check` adds for a codebase guide (the Codebase guide
// template, skill/codebase-guide.md): a document whose byline names the
// commit it describes ("**Commit:** `abc1234`"). Each rule catches something
// the guide promises its reader and an agent can skip: code cited at that one
// commit, a codemap whose rows lead to lines, names introduced before a
// diagram uses them, every part's section with the same subsections, and a
// question bank whose questions each lead to an answer.

import { chartsIn } from "../src/diagrams/chart-file";
import { stripMeta as stripSources } from "../src/format/meta";
import { diagramsIn, entries, headings, type Heading, type Problem } from "./core";

/** The commit a guide describes, from its byline; null if it isn't a guide. */
export function guideCommit(md: string): string | null {
  const m = /\*\*Commit:\*\*\s*`?([0-9a-f]{7,40})\b/i.exec(stripSources(md));
  return m ? m[1].toLowerCase() : null;
}

/** A section by its heading, ignoring a leading number ("10. Codemap: …"). */
function section(hs: Heading[], starts: string, level?: number): Heading | undefined {
  const want = starts.toLowerCase();
  return hs.find((h) => (level === undefined || h.level === level) && h.text.replace(/^\d+\.\s*/, "").toLowerCase().startsWith(want));
}

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[`*_]/g, "")
    .replace(/\(.*?\)/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** Glossary terms: a list item's bold words or the words before its ":" or
 *  " — ", and a table's first column. */
function terms(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split("\n")) {
    const item = /^\s*[-*]\s+(.*)$/.exec(line);
    if (item) {
      const bold = /^\*\*(.+?)\*\*/.exec(item[1]);
      const head = bold ? bold[1] : item[1].split(/:\s|\s[—–-]\s/)[0];
      out.push(...head.split(/\s*(?:,|\bor\b|\/)\s*/));
      continue;
    }
    const row = /^\|([^|]+)\|/.exec(line);
    if (row && !/^\s*:?-+:?\s*$/.test(row[1])) out.push(row[1]);
  }
  return out.map(norm).filter((t) => t.length > 1);
}

/** The names a diagram gives its boxes, for the kinds that name parts:
 *  layers (each box) and sequence (each participant). */
function boxNames(kind: string, source: string): string[] {
  const lines = source.split("\n").map((l) => l.trim()).filter(Boolean);
  if (kind === "layers") return lines.flatMap((l) => l.split("|")).map((s) => s.trim()).filter(Boolean);
  if (kind === "sequence") {
    const names = new Set<string>();
    for (const l of lines) {
      const p = /^participant\s+(.+)$/i.exec(l);
      if (p) names.add(p[1].trim());
      const m = /^(.+?)\s*(?:->|\.\.>)\s*(.+?)\s*:/.exec(l);
      if (m) [m[1], m[2]].forEach((n) => names.add(n.trim()));
    }
    return [...names];
  }
  return [];
}

const linked = (text: string) => /\]\([^)]+\)|\[\[[^\]]+\]\]/.test(text);

/** The problems that keep a codebase guide from being finished, or none for
 *  a document that isn't one. */
export function guideProblems(md: string): Problem[] {
  const commit = guideCommit(md);
  if (!commit) return [];
  const problems: Problem[] = [];
  const body = stripSources(md);
  const hs = headings(md);
  const text = (h: Heading) => body.slice(h.bodyStart, h.end);

  // Code cited at the guide's commit, and committed.
  for (const [key, entry] of entries(md)) {
    const at = /commit `([0-9a-f]{7,40})`/i.exec(entry);
    if (!at) continue;
    const sha = at[1].toLowerCase();
    if (!sha.startsWith(commit) && !commit.startsWith(sha))
      problems.push({ kind: "unpinned code", detail: `[^${key}] cites code at commit ${sha}, not the guide's ${commit}: cite those lines again at ${commit}, or update the guide to one commit.` });
    else if (/with uncommitted changes/.test(entry))
      problems.push({ kind: "unpinned code", detail: `[^${key}] cites lines with uncommitted changes, which have no permalink: ask for them to be committed, then cite them again.` });
  }

  // The codemap: every row leads to lines.
  const map = section(hs, "codemap");
  if (map) {
    const rows = text(map)
      .split("\n")
      .filter((l) => /^\s*\|/.test(l))
      .slice(2) // the header and its rule
      .filter((l) => !/^\s*\|[\s|:-]*\|?\s*$/.test(l));
    for (const row of rows) {
      // A group's heading row: a name, and nothing in the other cells.
      const cells = row.trim().replace(/^\||\|$/g, "").split("|").map((c) => c.trim());
      if (cells.slice(1).every((c) => !c)) continue;
      if (!/\[\^[^\]\s]+\]/.test(row)) {
        const what = row.split("|")[1]?.trim() || row.trim();
        problems.push({ kind: "codemap row without lines", detail: `The codemap row “${what}” cites no code: cite the lines it points to.` });
      }
    }
  }

  // Names introduced before a diagram uses them.
  const glossary = section(hs, "words you");
  const parts = section(hs, "the parts");
  const partHeads = parts ? hs.filter((h) => h.start > parts.start && h.start < parts.end && h.level === parts.level + 1) : [];
  const known = [...(glossary ? terms(text(glossary)) : []), ...partHeads.map((h) => norm(h.text))];
  const intro = section(hs, "what it does");
  const has = (name: string) => {
    const n = norm(name);
    if (!n) return true;
    return known.some((t) => t === n || ` ${n} `.includes(` ${t} `) || ` ${t} `.includes(` ${n} `));
  };
  // Diagrams in either form: a drawing with its source in a hidden comment,
  // or a plain fence (```layers) read back into its source.
  const drawn = [
    ...diagramsIn(md).map((d) => ({ kind: d.kind, source: d.source, block: d.block })),
    ...chartsIn(md).map((c) => ({ kind: c.kind, source: c.source, block: md.slice(c.start, c.end) })),
  ];
  for (const d of drawn) {
    const at = d.block ? body.indexOf(d.block) : -1;
    if (intro && at >= intro.start && at < intro.end) continue; // the context, before any names
    for (const name of boxNames(d.kind, d.source)) {
      if (!has(name)) problems.push({ kind: "unintroduced name", detail: `“${name}” in a ${d.kind} diagram isn't in Words you'll meet or a part's heading: introduce it there, or use the name it has.` });
    }
  }

  // Each part's section has the subsections a returning reader looks for
  // (a part moved to its own document leaves a summary and a link).
  for (const part of partHeads) {
    const subs = hs.filter((h) => h.start > part.start && h.start < part.end).map((h) => h.text.toLowerCase());
    if (!subs.length && linked(text(part))) continue;
    for (const need of ["Its job", "Where to start reading", "Rules it keeps"]) {
      if (!subs.some((s) => s.startsWith(need.toLowerCase()))) problems.push({ kind: "missing part subsection", detail: `The part “${part.text}” has no “${need}” subsection.` });
    }
  }

  // The question bank: each question leads to its answer.
  const bank = section(hs, "questions this guide answers");
  if (bank) {
    for (const line of text(bank).split("\n")) {
      const q = /^\s*(?:[-*]|\d+\.)\s+(.+)$/.exec(line);
      if (q && !linked(q[1])) problems.push({ kind: "unanswered question", detail: `The question “${q[1].trim()}” doesn't link to the section that answers it.` });
    }
  }
  return problems;
}
