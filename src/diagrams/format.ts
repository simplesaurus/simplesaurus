// The file format of diagrams, with no editor code: shared by the app and
// the `simplesaurus` command.

import { KINDS, type DiagramKind } from "./render";
import { parseMeta, writeMeta } from "../format/meta";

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
/** Bump whenever a change to render.ts changes the art for some source. */
export const RENDERER = 13;

export interface Source { kind: DiagramKind; hash: string; source: string; renderer: number }

/** A diagram's hidden block (format/meta.ts): `diagram <kind> <hash> r<N>`, then the source. */
export function parseComment(value: string): Source | null {
  const meta = parseMeta(value);
  const m = meta?.kind === "diagram" ? /^(\w+)\s+([0-9a-f]+)(?:\s+r(\d+))?$/.exec(meta.head) : null;
  if (!m || !KINDS.some((k) => k.kind === m[1])) return null;
  return { kind: m[1] as DiagramKind, hash: m[2], source: meta!.body, renderer: Number(m[3] ?? 1) };
}

export function makeComment(kind: DiagramKind, art: string, source: string): string {
  return writeMeta("diagram", `${kind} ${hash(art)} r${RENDERER}`, source);
}
