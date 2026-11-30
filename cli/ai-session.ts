// Which Claude model is writing, for the AI use entry (src/format/ai-use.ts).
// Claude Code tells a command its session's id but not its model, and a
// subagent's commands carry its parent's id. Each one's conversation is a
// transcript: ~/.claude/projects/<folder>/<session>.jsonl for the session,
// <session>/subagents/agent-*.jsonl for its subagents. The one writing
// right now is the one whose transcript changed last (its request to run
// this command was just written), and its last reply names its model.

import fs from "node:fs";
import path from "node:path";

/** The transcripts of session `id` and its subagents, under `projects`. */
function transcripts(projects: string, id: string): string[] {
  const out: string[] = [];
  let dirs: string[] = [];
  try {
    dirs = fs.readdirSync(projects);
  } catch {
    return out;
  }
  for (const d of dirs) {
    const main = path.join(projects, d, `${id}.jsonl`);
    if (!fs.existsSync(main)) continue;
    out.push(main);
    const subs = path.join(projects, d, id, "subagents");
    try {
      for (const f of fs.readdirSync(subs)) if (f.endsWith(".jsonl")) out.push(path.join(subs, f));
    } catch {
      /* no subagents */
    }
  }
  return out;
}

/** The last model named in a transcript (read from its end). */
function lastModel(file: string): string | null {
  let fd: number | null = null;
  try {
    fd = fs.openSync(file, "r");
    const size = fs.fstatSync(fd).size;
    const len = Math.min(size, 256 * 1024);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    const found = [...buf.toString("utf8").matchAll(/"model":"([a-z0-9][a-z0-9.-]*)"/g)].map((m) => m[1]);
    return found.at(-1) ?? null;
  } catch {
    return null;
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
}

/** The model of whoever in session `id` is running this command, if the
 *  transcripts say. `projects`: Claude Code's ~/.claude/projects. */
export function writingModel(projects: string, id: string): string | null {
  const files = transcripts(projects, id)
    .map((f) => {
      try {
        return { f, t: fs.statSync(f).mtimeMs };
      } catch {
        return null;
      }
    })
    .filter((x): x is { f: string; t: number } => !!x)
    .sort((a, b) => b.t - a.t);
  for (const { f } of files) {
    const m = lastModel(f);
    if (m) return m;
  }
  return null;
}
