// CHANGELOG.md: what changed in each version, newest first. The app shows it
// in Settings → What's new; scripts/publish.mjs turns its Unreleased section
// into the new version's and sends that section as the release's notes
// (latest.json). This file is imported by both, so it imports nothing and
// uses only types Node can strip (`node scripts/publish.mjs` runs it as is).
//
// The format:
//
//   ## Unreleased
//
//   - Something new.
//
//   ## 0.2.0 (2026-12-03)
//
//   - Something from before, a bullet a change. A long one can carry on
//     onto lines indented under it.
//
// Text outside a `## ` section (the title, an introduction) is ignored.

export interface Release {
  /** "0.2.0"; null for the Unreleased section. */
  version: string | null;
  /** "2026-12-03", if the heading has one. */
  date: string | null;
  /** One change a bullet, as written (Markdown code spans kept). */
  items: string[];
}

const HEADING = /^##\s+(.+?)\s*$/;
const VERSION = /^v?(\d+\.\d+\.\d+)\b/;
const DATE = /\b(\d{4}-\d{2}-\d{2})\b/;

export function parseChangelog(text: string): Release[] {
  const out: Release[] = [];
  let cur: Release | null = null;
  for (const line of text.split(/\r?\n/)) {
    const h = HEADING.exec(line);
    if (h) {
      const title = h[1];
      const v = VERSION.exec(title);
      if (v) cur = { version: v[1], date: DATE.exec(title)?.[1] ?? null, items: [] };
      else if (/^unreleased\b/i.test(title)) cur = { version: null, date: null, items: [] };
      else cur = null; // Some other heading: not a release.
      if (cur) out.push(cur);
      continue;
    }
    if (!cur) continue;
    const item = /^[-*]\s+(.*)$/.exec(line);
    if (item) cur.items.push(item[1].trim());
    else if (/^\s+\S/.test(line) && cur.items.length) cur.items[cur.items.length - 1] += ` ${line.trim()}`;
  }
  return out;
}

/** The changes not released yet. */
export const unreleased = (text: string) => parseChangelog(text).find((r) => r.version === null)?.items ?? [];

/** `version`'s changes as release notes: one "- " line each. */
export function notesFor(text: string, version: string): string {
  const r = parseChangelog(text).find((x) => x.version === version);
  return r ? r.items.map((i) => `- ${i}`).join("\n") : "";
}

/** CHANGELOG.md with its Unreleased section become `version`'s, dated
 *  `date`, under a new empty Unreleased section. Throws when there's
 *  nothing unreleased or `version` is in it already. */
export function release(text: string, version: string, date: string): string {
  if (parseChangelog(text).some((r) => r.version === version)) throw new Error(`CHANGELOG.md already has ${version}`);
  if (!unreleased(text).length) throw new Error("CHANGELOG.md has nothing under Unreleased");
  const lines = text.split("\n");
  const at = lines.findIndex((l) => HEADING.test(l) && /^##\s+unreleased\b/i.test(l));
  lines.splice(at, 1, "## Unreleased", "", `## ${version} (${date})`);
  return lines.join("\n");
}

/** Compare two x.y.z versions: negative when a is older than b. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  return 0;
}

/** The next version: a patch for fixes, minor for new features, major for
 *  changes that break something people rely on. */
export function bump(version: string, kind: "patch" | "minor" | "major"): string {
  const [x, y, z] = version.split(".").map(Number);
  if (kind === "major") return `${x + 1}.0.0`;
  if (kind === "minor") return `${x}.${y + 1}.0`;
  return `${x}.${y}.${z + 1}`;
}
