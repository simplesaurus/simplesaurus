// Decisions from the command line, run as agents run it, against a library
// in a temporary folder: adding one, listing them, and waiting while the
// reader chooses (here another process writes the choice, as the app would).
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { buildSync } from "esbuild";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { homeFor } from "./cli-home";
import { decide, parseDecisions } from "../src/decisions/format";

let bundle = "";
beforeAll(() => {
  bundle = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ss-cli-")), "simplesaurus.mjs");
  buildSync({ entryPoints: [fileURLToPath(new URL("../cli/simplesaurus.ts", import.meta.url))], bundle: true, platform: "node", format: "esm", target: "node20", outfile: bundle, loader: { ".md": "text" }, logLevel: "warning" });
});

function library(files: Record<string, string>) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ss-home-"));
  const lib = path.join(home, "lib");
  fs.mkdirSync(homeFor(home).config, { recursive: true });
  fs.writeFileSync(path.join(homeFor(home).config, "config.json"), JSON.stringify({ library: lib }));
  fs.mkdirSync(lib, { recursive: true });
  for (const [id, text] of Object.entries(files)) fs.writeFileSync(path.join(lib, id), text);
  const runWith = (input: string, ...args: string[]) => {
    const r = spawnSync(process.execPath, [bundle, ...args], { env: homeFor(home).env, encoding: "utf8", input });
    return { out: r.stdout, err: r.stderr, code: r.status };
  };
  const start = (...args: string[]) => spawn(process.execPath, [bundle, ...args], { env: homeFor(home).env });
  const file = (id: string) => path.join(lib, id);
  return { run: (...a: string[]) => runWith("", ...a), runWith, start, file, read: (id: string) => fs.readFileSync(file(id), "utf8"), config: path.join(homeFor(home).config, "config.json") };
}

const PLAN = "# Plan\n\n## Decisions\n\nOne question for you.\n\n## Risks\n\nNone yet.\n";
const BODY = `The services share one database today.

### Option: REST calls (recommended)

What we run already.

### Option: A message queue

Retries for free; one more thing to run.
`;

describe("decisions from the command line", () => {
  it("adds a decision at the end of a section and lists it", () => {
    const { runWith, run, read } = library({ "plan.md": PLAN });
    const r = runWith(BODY, "decision", "add", "plan", "--question", "How should the services talk?", "--section", "Decisions");
    expect(r).toMatchObject({ out: "d1\n", code: 0 });
    expect(r.err).toContain("Added decision d1 with 2 options to plan.md in “Decisions”");
    const md = read("plan.md");
    // One level below its section, plain Markdown, ending in the boxes to tick.
    expect(md).not.toContain("<!--");
    expect(md.indexOf("### Decision: ")).toBeGreaterThan(md.indexOf("One question for you."));
    expect(md).toContain("#### Option A: ");
    expect(md.indexOf("- [ ] B. ")).toBeLessThan(md.indexOf("## Risks"));
    expect(run("decisions", "plan").out).toBe(
      "d1  How should the services talk?\n  open\n    a  REST calls (recommended)\n    b  A message queue\n",
    );
    expect(runWith(BODY, "decision", "add", "plan", "--question", "Which database?").out).toBe("d2\n");
  });

  it("refuses when decisions are turned off in Settings, saying what to do instead", () => {
    const { runWith, config, read } = library({ "plan.md": PLAN });
    fs.writeFileSync(config, JSON.stringify({ ...JSON.parse(fs.readFileSync(config, "utf8")), claudeDecisions: false }));
    const r = runWith(BODY, "decision", "add", "plan", "--question", "Q?");
    expect(r.code).toBe(1);
    expect(r.err).toContain("decisions are turned off in Simplesaurus");
    expect(r.err).toContain("What I've assumed");
    expect(read("plan.md")).toBe(PLAN);
  });

  it("refuses while AI is disabled in Settings, whatever the decisions setting says", () => {
    const { runWith, config, read } = library({ "plan.md": PLAN });
    fs.writeFileSync(config, JSON.stringify({ ...JSON.parse(fs.readFileSync(config, "utf8")), claudeDecisions: true, aiOff: true }));
    const r = runWith(BODY, "decision", "add", "plan", "--question", "Q?");
    expect(r.code).toBe(1);
    expect(r.err).toContain("AI is disabled in Settings → General");
    expect(read("plan.md")).toBe(PLAN);
  });

  it("refuses a decision with fewer than two options", () => {
    const { runWith } = library({ "plan.md": PLAN });
    const r = runWith("Just one.\n\n### Option: Only this\n", "decision", "add", "plan", "--question", "Q?");
    expect(r.code).toBe(1);
    expect(r.err).toContain("two to four options");
  });

  it("records a choice, and opens it again", () => {
    const { runWith, run, read } = library({ "plan.md": PLAN });
    runWith(BODY, "decision", "add", "plan", "--question", "How should the services talk?");
    expect(run("decide", "plan", "d1", "b", "--why", "We need retries").code).toBe(0);
    expect(run("decisions", "plan").out).toContain("chosen: b, because: We need retries\n    a  REST calls (recommended)\n    b  A message queue  ← chosen");
    expect(run("decide", "plan", "d1", "z").err).toContain("no option “z”");
    run("decision", "reopen", "plan", "d1");
    expect(parseDecisions(read("plan.md"))[0].chose).toBeNull();
  });

  it("waits until the reader chooses, then says what they chose and why", async () => {
    const { runWith, start, file, read } = library({ "plan.md": PLAN });
    runWith(BODY, "decision", "add", "plan", "--question", "How should the services talk?");
    const waiting = start("decisions", "plan", "--wait", "--timeout", "20");
    let out = "";
    waiting.stdout.on("data", (b) => (out += b));
    const exited = new Promise<number | null>((r) => waiting.on("exit", r));
    await new Promise((r) => setTimeout(r, 1500));
    expect(out).toBe("");
    // The app saves the choice.
    fs.writeFileSync(file("plan.md"), decide(read("plan.md"), "d1", "a", "Simplest"));
    expect(await exited).toBe(0);
    expect(out).toContain("chosen: a, because: Simplest");
  }, 20_000);

  it("gives up after the timeout with exit 3, and says to wait again", () => {
    const { runWith, run } = library({ "plan.md": PLAN });
    runWith(BODY, "decision", "add", "plan", "--question", "Q?");
    const r = run("decisions", "plan", "--wait", "--timeout", "1");
    expect(r.code).toBe(3);
    expect(r.out).toContain("No choice yet (d1 still open)");
    expect(run("decisions", "plan", "--wait", "--id", "d9").err).toContain("no decision “d9”");
  });
});
