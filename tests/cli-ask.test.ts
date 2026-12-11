// `simplesaurus share` and `sync --now` ask the running app (cli/ask.ts).
// Here the test stands in for the app: it takes the request from the
// library folder and writes the answer, as src-tauri/src/watch.rs does.
import { beforeAll, describe, expect, it } from "vitest";
import { copyBundle } from "./cli-bundle";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { homeFor } from "./cli-home";

let bundle = "";
beforeAll(() => {
  bundle = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ss-cli-")), "simplesaurus.mjs");
  copyBundle(bundle);
});

function library() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ss-home-"));
  const lib = path.join(home, "lib");
  const { env, config } = homeFor(home);
  fs.mkdirSync(config, { recursive: true });
  fs.writeFileSync(path.join(config, "config.json"), JSON.stringify({ library: lib }));
  fs.mkdirSync(lib, { recursive: true });
  fs.writeFileSync(path.join(lib, "plan.md"), "# The plan\n\nText.\n");
  /** Run the command; `app` answers the request it writes, if given. */
  const run = (args: string[], app?: (asked: Record<string, unknown>) => Record<string, unknown>) =>
    new Promise<{ out: string; err: string; code: number | null; asked: Record<string, unknown> | null }>((resolve) => {
      const child = spawn(process.execPath, [bundle, ...args], { env });
      let out = "";
      let err = "";
      let asked: Record<string, unknown> | null = null;
      child.stdout.on("data", (d) => (out += d));
      child.stderr.on("data", (d) => (err += d));
      const request = path.join(lib, ".simplesaurus-ask");
      const poll = setInterval(() => {
        if (!app || asked || !fs.existsSync(request)) return;
        try {
          asked = JSON.parse(fs.readFileSync(request, "utf8"));
        } catch {
          return; // half written
        }
        fs.rmSync(request);
        fs.writeFileSync(path.join(lib, ".simplesaurus-answer"), JSON.stringify({ id: asked!.id, ...app(asked!) }));
      }, 20);
      child.on("close", (code) => {
        clearInterval(poll);
        resolve({ out, err, code, asked });
      });
    });
  return { lib, run };
}

describe("asking the running app", () => {
  it("share asks for the document's Share window", async () => {
    const { lib, run } = library();
    const r = await run(["share", "The plan"], () => ({ done: "plan.md" }));
    expect(r.asked).toMatchObject({ ask: "share", doc: "plan.md" });
    expect(r.code, r.err).toBe(0);
    expect(r.out).toContain("The Share window for plan.md is open");
    expect(fs.existsSync(path.join(lib, ".simplesaurus-answer"))).toBe(false);
  });

  it("says what the app said when it can't", async () => {
    const { run } = library();
    const r = await run(["share", "plan"], () => ({ error: "no document “plan.md” in the library" }));
    expect(r.code).toBe(1);
    expect(r.err).toContain("no document “plan.md”");
  });

  it("without the app, says so and leaves no request behind", async () => {
    const { lib, run } = library();
    const r = await run(["share", "plan"]);
    expect(r.code).toBe(2);
    expect(r.out).toContain("isn't running");
    expect(fs.existsSync(path.join(lib, ".simplesaurus-ask"))).toBe(false);
  });

  it("sync --now says how each location went", async () => {
    const { run } = library();
    const r = await run(["sync", "--now"], () => ({
      done: [
        { folder: "", outcome: { Ok: { result: "pulled", changed: ["a.md", "b.md"], with_suggestions: [] } } },
        { folder: "Work", outcome: { Err: "the remote refused the sign-in" } },
      ],
    }));
    expect(r.asked).toMatchObject({ ask: "sync" });
    expect(r.out).toContain("Synced: brought in 2 documents from another computer.");
    expect(r.out).toContain("“Work”: Couldn't sync: the remote refused the sign-in");
    expect(r.code).toBe(1);
  });

  it("sync still sets one document's syncing", async () => {
    const { run } = library();
    expect((await run(["sync", "plan"])).out.trim()).toBe("on");
    expect((await run(["sync", "--now", "plan"])).err).toContain("leave the document out");
  });
});
