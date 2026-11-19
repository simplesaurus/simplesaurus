// The file format of diagrams, with no editor code: shared by the app and
// the `simplesaurus` command.

import { KINDS, type DiagramKind } from "./render";

export function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

// After the hash, "r2" says which version of the renderer drew the art:
// when the renderer changes, older drawings differ from what their source
// now draws without anyone having edited them. No "rN" means version 1.
export const COMMENT = /^<!--\s*simplesaurus:diagram\s+(\w+)\s+([0-9a-f]+)(?:\s+r(\d+))?\n([\s\S]*?)\n?-->\s*$/;
/** Bump whenever a change to render.ts changes the art for some source. */
export const RENDERER = 2;
// Simplesaurus's hidden blocks: diagram sources, archived links, page layout.
// Always on a line of their own, so an example in inline code (`<!-- … -->`)
// is never mistaken for one.
export const COMMENT_ANYWHERE = /^<!--\s*simplesaurus:(?:diagram|archive|layout|not-claims|attachments)\s[\s\S]*?-->[ \t]*\n*/gm;

export interface Source { kind: DiagramKind; hash: string; source: string; renderer: number }

export function parseComment(value: string): Source | null {
  const m = COMMENT.exec(value);
  if (!m || !KINDS.some((k) => k.kind === m[1])) return null;
  return { kind: m[1] as DiagramKind, hash: m[2], source: m[4], renderer: Number(m[3] ?? 1) };
}

export function makeComment(kind: DiagramKind, art: string, source: string): string {
  // "-->" would end the comment early.
  const safe = source.replace(/-->/g, "->").trimEnd();
  return `<!-- simplesaurus:diagram ${kind} ${hash(art)} r${RENDERER}\n${safe}\n-->`;
}

/** Move every diagram source to the end of the file. Run on save. */
export function sourcesToEnd(md: string): string {
  const found = md.match(COMMENT_ANYWHERE)?.map((c) => c.trim()) ?? [];
  if (!found.length) return md;
  const body = md.replace(COMMENT_ANYWHERE, "").replace(/\n{3,}/g, "\n\n").trimEnd();
  return `${body}\n\n${found.join("\n\n")}\n`;
}

/** Remove diagram sources entirely (for "Copy Markdown" into other tools). */
export function stripSources(md: string): string {
  return md.replace(COMMENT_ANYWHERE, "").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}

