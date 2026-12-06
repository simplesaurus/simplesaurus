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
import { aiEntry, aiSessionsBody, aiStatement, mainAuthors, modelName, parseAiSessions, recordSession, sessionUrl } from "../src/format/ai-use";
import { inText, sourceInfo } from "../src/citestyle";
import { checkDocument, wordsAdded } from "../cli/core";
import { readMeta } from "../src/format/meta";

const A = "5fa0040a-339a-4268-a666-606bb71ab8ed";
const B = "238c32cd-0b1e-4c55-9d3e-2a1f0e6c9b77";

describe("ai-use format", () => {
  it("adds each write to its session, with the models that wrote", () => {
    let list = recordSession([], { id: A, words: 100, reviews: 0, date: "2026-11-30", url: null, model: "claude-opus-5-5" });
    list = recordSession(list, { id: A, words: 20, reviews: 0, date: "2026-12-01", url: null, model: "claude-fable-5-2" });
    list = recordSession(list, { id: A, words: 5, reviews: 0, date: "2026-12-01", url: null, model: "claude-opus-5-5" });
    list = recordSession(list, { id: B, words: -5, reviews: 3, date: "2026-12-01", url: null });
    expect(list).toEqual([
      { id: A, words: 125, reviews: 0, first: "2026-11-30", last: "2026-12-01", url: null, models: ["claude-opus-5-5", "claude-fable-5-2"] },
      { id: B, words: 0, reviews: 3, first: "2026-12-01", last: "2026-12-01", url: null, models: [] },
    ]);
    expect(parseAiSessions(aiSessionsBody(list))).toEqual(list);
    expect(mainAuthors(list).map((s) => s.id)).toEqual([A]);
  });

  it("says what Claude did, never how much", () => {
    const s = (id: string, words: number, reviews: number) => ({ id, words, reviews, first: "2026-11-30", last: "2026-11-30", url: null, models: [] });
    expect(aiStatement([s(A, 10, 0), s(B, 0, 3)])).toBe("*AI use:* Claude (Anthropic) drafted text in this document[^ai-5fa0040a] and reviewed it[^ai-238c32cd].");
    expect(aiStatement([s(B, 0, 3)])).toBe("*AI use:* Claude (Anthropic) reviewed this document[^ai-238c32cd].");
    expect(aiStatement([s(A, 0, 0)])).toBeNull();
  });

  it("writes an ordinary reference in APA's form for AI models, cited in any style", () => {
    const s = { id: A, words: 10, reviews: 0, first: "2026-11-30", last: "2026-12-01", url: null, models: ["claude-opus-5-5", "claude-fable-5-2"] };
    const entry = aiEntry(s);
    expect(entry).toBe(`Anthropic (2026). *Claude Opus 5.5, Claude Fable 5.2* [Large language model]. Claude Code session 5fa0040a. Not public: open it again with \`claude --resume ${A}\`.`);
    expect(aiEntry({ ...s, url: "https://claude.ai/code/session_01X" })).toBe("Anthropic (2026). *Claude Opus 5.5, Claude Fable 5.2* [Large language model]. Claude Code session 5fa0040a. <https://claude.ai/code/session_01X> (accessed 1 Dec 2026)");
    expect(inText("apa", sourceInfo(entry), false, "x")).toBe("(Anthropic, 2026)");
    expect(inText("mla", sourceInfo(entry), false, "x")).toBe("(Anthropic)");
  });

  it("names models as people know them", () => {
    expect(modelName("claude-opus-5-5")).toBe("Claude Opus 5.5");
    expect(modelName("claude-sonnet-4-5-20250929")).toBe("Claude Sonnet 4.5");
    expect(modelName("fable")).toBe("Claude Fable");
  });

  it("finds a public session page in Claude Code's variables", () => {
    expect(sessionUrl({ X: "see https://claude.ai/code/session_01AbC-d_9 now" })).toBe("https://claude.ai/code/session_01AbC-d_9");
    expect(sessionUrl({ X: "https://example.com" })).toBeNull();
  });

  it("counts the words a write added, not the change in length", () => {
    const guide = "# Plan\n\n## Summary\n\n*Write two sentences saying what is built and why it matters to the team.*\n";
    const filled = "# Plan\n\n## Summary\n\nBroncio runs builds on a development machine in the cloud, so laptops stay cool.\n";
    expect(wordsAdded(guide, filled)).toBeGreaterThanOrEqual(12);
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
  /** A Claude Code transcript for session `id` (or one of its subagents) whose last reply is by `model`. */
  const transcript = (id: string, model: string, subagent?: string) => {
    const dir = path.join(home, ".claude", "projects", "-work");
    const file = subagent ? path.join(dir, id, "subagents", `agent-${subagent}.jsonl`) : path.join(dir, `${id}.jsonl`);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify({ type: "assistant", message: { model } })}\n`);
  };
  return { run, read, lib, transcript, config: path.join(homeFor(home).config, "config.json") };
}

const DRAFT = "# Queue choice\n\nValkey is fast and cheap. Redis needs a licence for this use, so we pick Valkey.\n";

describe("the AI-use line from the command line", () => {
  it("cites the session that drafted a document, with how to open it again", () => {
    const { run, read } = library();
    const id = run(null, "", "new", "--title", "Queue choice");
    run(A, DRAFT, "write", id);
    const md = read(id);
    expect(md).toContain("we pick Valkey.\n\n*AI use:* Claude (Anthropic) drafted text in this document[^ai-5fa0040a].\n\n[^ai-5fa0040a]: Anthropic (2026). *Claude* [Large language model]. Claude Code session 5fa0040a.");
    expect(md).toContain(`Not public: open it again with \`claude --resume ${A}\`.`);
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
    expect(md).toContain("*AI use:* Claude (Anthropic) drafted text in this document[^ai-5fa0040a] and reviewed it[^ai-238c32cd].");
    expect(md.indexOf("More on licences.")).toBeLessThan(md.indexOf("*AI use:*"));
    expect(parseAiSessions(readMeta(md, "ai").at(-1)?.body).find((s) => s.id === B)).toMatchObject({ words: 0, reviews: 2 });
  });

  it("links a public session page when Claude Code gives one", () => {
    const { run, read } = library();
    const id = run(null, "", "new", "--title", "Queue choice");
    const url = "https://claude.ai/code/session_01Xyz";
    run({ id: A, env: { CLAUDE_CODE_REMOTE_SESSION_URL: url } }, DRAFT, "write", id);
    expect(read(id)).toContain("[Large language model]. Claude Code session 5fa0040a. ");
    expect(read(id)).toContain(`<${url}>`);
    expect(read(id)).not.toContain("claude --resume");
  });

  it("names the model writing, a subagent's when its transcript changed last", () => {
    const { run, read, transcript } = library();
    transcript(A, "claude-opus-5-5");
    const id = run(null, "", "new", "--title", "Queue choice");
    run(A, DRAFT, "write", id);
    expect(read(id)).toContain("*Claude Opus 5.5* [Large language model]");
    // A Fable subagent of the same session writes next: its transcript is newer.
    transcript(A, "claude-fable-5-2", "ad17b94116eaa2b15");
    run(A, "And more.\n", "append", id);
    expect(read(id)).toContain("*Claude Opus 5.5, Claude Fable 5.2* [Large language model]");
  });

  it("records what an agent writes into a new document, not the template's guide", () => {
    const { run, read, lib } = library();
    fs.writeFileSync(path.join(lib, "Templates/plan.md"), "# <Title>\n\n## Summary\n\n*Say what is built and why, in two sentences, for the whole team.*\n");
    const id = run(A, "## Detail\n\nBroncio runs builds on a development machine.\n", "new", "--title", "Broncio", "--template", "plan", "--stdin");
    const s = parseAiSessions(readMeta(read(id), "ai").at(-1)?.body)[0];
    expect(s.id).toBe(A);
    expect(s.words).toBeGreaterThanOrEqual(7);
    expect(s.words).toBeLessThan(12);
    expect(read(id)).toContain("*AI use:* Claude (Anthropic) drafted text in this document[^ai-5fa0040a].");
  });

  it("keeps what the author added after its sentence, and check asks for it until then when that's on", () => {
    const { run, read, lib } = library();
    const id = run(null, "", "new", "--title", "Queue choice");
    run(A, DRAFT, "write", id);
    const asks = () => checkDocument(read(id), [], undefined, { aiStatement: true }).map((p) => p.detail).join("\n");
    expect(asks()).toContain("the author says how they used it and that they checked its work");
    // Off (the default), check doesn't ask.
    expect(checkDocument(read(id), []).map((p) => p.detail).join("\n")).not.toContain("the author says how");
    const own = "I used it to draft the comparison, then checked each claim and take responsibility for the content.";
    fs.writeFileSync(path.join(lib, id), read(id).replace(/(\*AI use:\*[^\n]*)/, `$1 ${own}`));
    run(B, "", "note", id, "--on", "fast and cheap", "--text", "Source?");
    expect(read(id)).toContain(`*AI use:* Claude (Anthropic) drafted text in this document[^ai-5fa0040a] and reviewed it[^ai-238c32cd]. ${own}`);
    expect(asks()).not.toContain("the author says how");
  });

  it("records nothing when the AI use line is turned off in Settings", () => {
    const { run, read, config } = library();
    fs.writeFileSync(config, JSON.stringify({ ...JSON.parse(fs.readFileSync(config, "utf8")), claudeAiUse: false }));
    const id = run(null, "", "new", "--title", "Queue choice");
    run(A, DRAFT, "write", id);
    expect(read(id)).not.toContain("AI use");
    expect(read(id)).not.toContain("simplesaurus:ai");
  });

  it("records nothing while AI is disabled in Settings, though the line's own setting is on", () => {
    const { run, read, config } = library();
    fs.writeFileSync(config, JSON.stringify({ ...JSON.parse(fs.readFileSync(config, "utf8")), claudeAiUse: true, aiOff: true }));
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
