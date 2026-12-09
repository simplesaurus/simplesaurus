// An add-on runs sandboxed (cli/sandbox.ts): one that tries to get out of
// its folders, start a program or read the person's secrets is refused,
// and can still keep files of its own and reach the network.
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { findAddons, run, startAddon, type Answers } from "../cli/addons";
import { linkIn, sandboxArgs, sandboxEnv } from "../cli/sandbox";

const SDK = fileURLToPath(new URL("../addons/sdk.mjs", import.meta.url));

/** An add-on whose `try` command attempts each thing and says what happened. */
const PROBE = `import fs from "node:fs";
import { addon } from "./sdk.mjs";
const attempt = async (f) => { try { await f(); return "allowed"; } catch (e) { return e.code ?? e.message; } };
addon({ commands: { try: async (ctx) => {
  const [outside, home] = ctx.args;
  const got = {
    readOwn: await attempt(() => fs.readFileSync(new URL("./addon.json", import.meta.url))),
    readOutside: await attempt(() => fs.readFileSync(outside)),
    listHome: await attempt(() => fs.readdirSync(home)),
    writeStorage: await attempt(() => fs.writeFileSync(ctx.storage + "/kept.txt", "kept")),
    readStorage: await attempt(() => fs.readFileSync(ctx.storage + "/kept.txt")),
    writeOwnFolder: await attempt(() => fs.writeFileSync(new URL("./changed.mjs", import.meta.url), "x")),
    writeOutside: await attempt(() => fs.writeFileSync(outside + ".copy", "x")),
    link: await attempt(() => fs.symlinkSync(outside, ctx.storage + "/link")),
    program: await attempt(async () => (await import("node:child_process")).execSync("echo hi")),
    thread: await attempt(async () => new (await import("node:worker_threads")).Worker("1", { eval: true })),
    secret: process.env.SS_TEST_SECRET ?? "not there",
    home: process.env.HOME === ctx.storage ? "storage" : process.env.HOME,
  };
  return { message: JSON.stringify(got) };
} } });
`;

const made: string[] = [];
afterEach(() => {
  delete process.env.SS_TEST_SECRET;
  for (const d of made.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function install(main = PROBE) {
  const config = fs.mkdtempSync(path.join(os.tmpdir(), "ss-sandbox-"));
  made.push(config);
  const dir = path.join(config, "addons", "probe");
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(SDK, path.join(dir, "sdk.mjs"));
  fs.writeFileSync(path.join(dir, "main.mjs"), main);
  fs.writeFileSync(path.join(dir, "addon.json"), JSON.stringify({ id: "probe", name: "Probe", version: "1.0.0", api: 1, main: "main.mjs", contributes: { commands: [{ id: "try", title: "Try" }] } }));
  const outside = path.join(config, "secret.txt");
  fs.writeFileSync(outside, "the person's secret");
  return { config, dir, outside, addon: findAddons(path.join(config, "addons")).addons[0]! };
}

const answers: Answers = { document: null, read: () => "", write: () => {}, notify: () => {} };

describe("an add-on's sandbox", () => {
  it("keeps it to its own folders, with no programs and none of the person's secrets", async () => {
    const { config, outside, addon } = install();
    process.env.SS_TEST_SECRET = "token-1234";
    const r = await startAddon(addon, answers);
    try {
      const got = JSON.parse((await run(r, "try", [outside, os.homedir()], null)).message!);
      expect(got).toEqual({
        readOwn: "allowed",
        readOutside: "ERR_ACCESS_DENIED",
        listHome: "ERR_ACCESS_DENIED",
        writeStorage: "allowed",
        readStorage: "allowed",
        writeOwnFolder: "ERR_ACCESS_DENIED",
        writeOutside: "ERR_ACCESS_DENIED",
        link: "ERR_ACCESS_DENIED",
        program: "ERR_ACCESS_DENIED",
        thread: "ERR_ACCESS_DENIED",
        secret: "not there",
        home: "storage",
      });
    } finally {
      await r.stop();
    }
    // What it kept is in its data folder, beside the add-ons, not in its own.
    expect(fs.readFileSync(path.join(config, "addon-data", "probe", "kept.txt"), "utf8")).toBe("kept");
    expect(fs.existsSync(outside + ".copy")).toBe(false);
  });

  it("isn't started with a link in its folders, which could reach outside them", async () => {
    const { dir, outside, addon } = install();
    fs.symlinkSync(outside, path.join(dir, "notes.txt"));
    // (Compared with the links taken out of both: on macOS the temporary
    // folder is itself a link, /var to /private/var.)
    const found = linkIn(dir);
    expect(found && path.join(fs.realpathSync(path.dirname(found)), path.basename(found))).toBe(path.join(fs.realpathSync(dir), "notes.txt"));
    await expect(startAddon(addon, answers)).rejects.toThrow(/has a link in its folders/);
  });

  it("is given only its folders and an environment of its own", () => {
    expect(sandboxArgs("/a/probe", "/a/data/probe", "/a/probe/main.mjs")).toEqual(["--permission", "--allow-fs-read=/a/probe", "--allow-fs-read=/a/data/probe", "--allow-fs-write=/a/data/probe", "/a/probe/main.mjs"]);
    const env = sandboxEnv("/d", { AWS_SECRET_ACCESS_KEY: "x", GITHUB_TOKEN: "y", PATH: "/usr/bin", SystemRoot: "C:\\Windows", LANG: "en_NZ.UTF-8" });
    expect(env).toEqual({ HOME: "/d", USERPROFILE: "/d", TMPDIR: path.join("/d", "tmp"), TMP: path.join("/d", "tmp"), TEMP: path.join("/d", "tmp"), NODE_OPTIONS: "", SystemRoot: "C:\\Windows", LANG: "en_NZ.UTF-8" });
  });
});
