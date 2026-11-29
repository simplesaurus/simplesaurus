// The AI-use line: the command records each Claude Code session that writes
// to a document and cites it, as agents run it, against a temporary library.
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { buildSync } from "esbuild";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { homeFor } from "./cli-home";
import { aiStatement, mainAuthors, parseAiSessions, recordSession, sessionUrl } from "../src/format/ai-use";
import { readMeta } from "../src/format/meta";

const A = "5fa0040a-339a-4268-a666-606bb71ab8ed";
const B = "238c32cd-0b1e-4c55-9d3e-2a1f0e6c9b77";

describe("ai-use format", () => {
  it("adds each write to its session", () => {
    let list = recordSession([], { id: A, words: 100, reviews: 0, date: "2026-11-30", url: null });
    list = recordSession(list, { id: A, words: 20, reviews: 0, date: "2026-12-01", url: null });
    list = recordSession(list, { id: B, words: -5, reviews: 3, date: "2026-12-01", url: null });
    expect(list).toEqual([
      { id: A, words: 120, reviews: 0, first: "2026-11-30", last: "2026-12-01", url: null },
      { id: B, words: 0, reviews: 3, first: "2026-12-01", last: "2026-12-01", url: null },
    ]);
    expect(aiStatement(list, 150)).toBe("*AI use:* Claude (Anthropic) drafted this document[^ai-5fa0040a] and reviewed it[^ai-238c32cd].");
    expect(aiStatement(list, 1000)).toBe("*AI use:* Claude (Anthropic) drafted parts of this document[^ai-5fa0040a] and reviewed it[^ai-238c32cd].");
    expect(mainAuthors(list).map((s) => s.id)).toEqual([A]);
  });

  it("finds a public session page in Claude Code's variables", () => {
    expect(sessionUrl({ X: "see https://claude.ai/code/session_01AbC-d_9 now" })).toBe("https://claude.ai/code/session_01AbC-d_9");
    expect(sessionUrl({ X: "https://example.com" })).toBeNull();
  });
});

let bundle = "";
beforeAll(() => {
  bundle = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ss-cli-")), "simplesaurus.mjs");
  buildSync({ entryPoints: [fileURLToPath(new URL("../cli/simplesaurus.ts", import.meta.url))], bundle: true, platform: "node", format: "esm", target: "node20", outfile: bundle, loader: { ".md": "text" }, logLevel: "warning" });
});

function library() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ss-home-"));
  const lib = path.join(home, "lib");
  fs.mkdirSync(homeFor(home).config, { recursive: true });
  fs.writeFileSync(path.join(homeFor(home).config, "config.json"), JSON.stringify({ library: lib }));
  fs.mkdirSync(path.join(lib, "Templates"), { recursive: true });
  const run = (session: string | null | { id: string; env: Record<string, string> }, input: string, ...args: string[]) => {
    const extra = typeof session === "string" ? { CLAUDE_CODE_SESSION_ID: session } : session ? { CLAUDE_CODE_SESSION_ID: session.id, ...session.env } : {};
    const env = { ...homeFor(home).env, ...extra };
    const r = spawnSync(process.execPath, [bundle, ...args], { env, encoding: "utf8", input });
    if (r.status !== 0) throw new Error(r.stderr);
    return r.stdout.trim();
  };
  const read = (id: string) => fs.readFileSync(path.join(lib, id), "utf8");
  return { run, read, lib, config: path.join(homeFor(home).config, "config.json") };
}

const DRAFT = "# Queue choice\n\nValkey is fast and cheap. Redis needs a licence for this use, so we pick Valkey.\n";

describe("the AI-use line from the command line", () => {
  it("cites the session that drafted a document, with how to open it again", () => {
    const { run, read } = library();
    const id = run(null, "", "new", "--title", "Queue choice");
    run(A, DRAFT, "write", id);
    const md = read(id);
    expect(md).toContain("we pick Valkey.\n\n*AI use:* Claude (Anthropic) drafted this document[^ai-5fa0040a].\n\n[^ai-5fa0040a]: Anthropic (2026). *Claude Code session 5fa0040a* [AI conversation],");
    expect(md).toContain(`Not public; open it again with \`claude --resume ${A}\`.`);
    expect(parseAiSessions(readMeta(md, "ai").at(-1)?.body)).toMatchObject([{ id: A, reviews: 0 }]);
    expect(parseAiSessions(readMeta(md, "ai").at(-1)?.body)[0].words).toBeGreaterThan(10);
  });

  it("adds a reviewer, and keeps one line as sessions write again", () => {
    const { run, read } = library();
    const id = run(null, "", "new", "--title", "Queue choice");
    run(A, DRAFT, "write", id);
    run(B, "", "note", id, "--on", "fast and cheap", "--text", "Source for this?");
    run(B, "", "suggest", id, "--replace", "fast and cheap", "--with", "fast and free");
    run(A, "More on licences.\n", "append", id);
    const md = read(id);
    expect(md.match(/\*AI use:\*/g)).toHaveLength(1);
    expect(md).toContain("*AI use:* Claude (Anthropic) drafted this document[^ai-5fa0040a] and reviewed it[^ai-238c32cd].");
    expect(md.indexOf("More on licences.")).toBeLessThan(md.indexOf("*AI use:*"));
    expect(parseAiSessions(readMeta(md, "ai").at(-1)?.body).find((s) => s.id === B)).toMatchObject({ words: 0, reviews: 2 });
  });

  it("links a public session page when Claude Code gives one", () => {
    const { run, read } = library();
    const id = run(null, "", "new", "--title", "Queue choice");
    const url = "https://claude.ai/code/session_01Xyz";
    run({ id: A, env: { CLAUDE_CODE_REMOTE_SESSION_URL: url } }, DRAFT, "write", id);
    expect(read(id)).toContain(`*Claude Code session 5fa0040a* [AI conversation], `);
    expect(read(id)).toContain(`<${url}>`);
    expect(read(id)).not.toContain("claude --resume");
  });

  it("records nothing when the AI use line is turned off in Settings", () => {
    const { run, read, config } = library();
    fs.writeFileSync(config, JSON.stringify({ ...JSON.parse(fs.readFileSync(config, "utf8")), claudeAiUse: false }));
    const id = run(null, "", "new", "--title", "Queue choice");
    run(A, DRAFT, "write", id);
    expect(read(id)).not.toContain("AI use");
    expect(read(id)).not.toContain("simplesaurus:ai");
  });

  it("records nothing without a session, or in a template", () => {
    const { run, read, lib } = library();
    const id = run(null, "", "new", "--title", "Queue choice");
    run(null, DRAFT, "write", id);
    expect(read(id)).not.toContain("AI use");
    fs.writeFileSync(path.join(lib, "Templates/plan.md"), "# Plan\n");
    run(A, DRAFT.replace("Queue choice", "Plan"), "write", "Templates/plan.md");
    expect(read("Templates/plan.md")).not.toContain("AI use");
  });
});
