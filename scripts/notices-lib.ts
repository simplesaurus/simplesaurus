// The open-source licences list (scripts/notices.mjs): which of a package's
// files are its licence, and the list itself. Imports nothing and uses only
// types Node can strip, so notices.mjs runs it as it is; tests/notices.test.ts
// checks it.

export interface Notice {
  /** "yjs", "serde", "Node.js". */
  name: string;
  version: string;
  /** Where it's from: "npm", "Rust", or a few words for anything else. */
  kind: string;
  /** The licence as the package states it ("MIT OR Apache-2.0"), if it does. */
  licence: string | null;
  /** Its licence files' text; empty when the package came without one. */
  texts: string[];
}

const LICENCE = /^(licen[cs]e|copying|unlicen[cs]e)([-_.].*)?$/i;
const NOTICE = /^notice([-_.].*)?$/i;

/** Which of a package's top-level files to include. A package licensed
 *  "MIT OR Apache-2.0" (most Rust crates) is used under MIT, so only its MIT
 *  file goes in; otherwise every licence file does, and Apache's NOTICE
 *  files, which Apache-2.0 requires to be passed on. */
export function licenceFiles(files: string[], licence: string | null): string[] {
  const lic = files.filter((f) => LICENCE.test(f)).sort();
  const notices = files.filter((f) => NOTICE.test(f)).sort();
  const choice = !!licence && /\bOR\b|\//.test(licence) && /\bMIT\b/.test(licence);
  const mit = lic.filter((f) => /mit/i.test(f));
  if (choice && mit.length) return mit;
  return [...lic, ...notices];
}

/** Text with line ends and trailing spaces evened out, so the same licence
 *  copied by many packages is written once. */
export const normalise = (t: string) =>
  t
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.trimEnd())
    .join("\n")
    .trim();

/** `text` in lines of at most `width` characters, broken at spaces. */
export function wrap(text: string, width = 72): string {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    if (line && line.length + 1 + word.length > width) lines.push(line), (line = word);
    else line = line ? `${line} ${word}` : word;
  }
  return [...lines, line].join("\n");
}

/** The whole list: `head` (Simplesaurus's own notice), each package by
 *  kind and name, then each different licence text once with the packages
 *  that carry it, then `tail` (Simplesaurus's own licence). */
export function noticesText(head: string, entries: Notice[], tail: string): string {
  const rule = "=".repeat(72);
  const out: string[] = [head.trim(), "", rule, `OPEN-SOURCE SOFTWARE IN SIMPLESAURUS (${entries.length} packages)`, rule, ""];
  const sorted = [...entries].sort((a, b) => a.kind.localeCompare(b.kind) || a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
  let kind = "";
  for (const e of sorted) {
    if (e.kind !== kind) out.push(...(kind ? [""] : []), `${(kind = e.kind)}:`);
    out.push(`  ${e.name} ${e.version}: ${e.licence ?? "licence not stated"}`);
  }
  // Each text once, with who carries it.
  const users = new Map<string, string[]>();
  const missing: Notice[] = [];
  for (const e of sorted) {
    if (!e.texts.length) missing.push(e);
    for (const t of e.texts) {
      const n = normalise(t);
      if (n) users.set(n, [...(users.get(n) ?? []), `${e.name} ${e.version}`]);
    }
  }
  out.push("", rule, "LICENCE TEXTS", rule);
  for (const [text, who] of users) out.push("", "-".repeat(72), wrap(`${who.join(", ")}:`), "", text);
  if (missing.length) {
    out.push("", "-".repeat(72), "Published without their licence text; each licence's standard text is at https://spdx.org/licenses/:", "");
    for (const e of missing) out.push(`  ${e.name} ${e.version}: ${e.licence ?? "licence not stated"}`);
  }
  out.push("", rule, tail.trim(), "");
  return out.join("\n");
}
