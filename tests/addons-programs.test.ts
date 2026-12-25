// Programs an add-on starts (API 3, src/addons/programs.ts) run in a sandbox
// of their own (cli/programs.ts): a program that tries to read the person's
// files, write outside its folders, reach the network or see their secrets
// is refused, and can still use its own folder and, with that access, the
// document's. Only the programs addon.json names can be started.
import { fileURLToPath } from "node:url";
import http from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { findAddons, run, startAddon, type Answers } from "../cli/addons";
import { bwrapArgs, launch, macProfile, resolveProgram, type Box } from "../cli/programs";
import { checkStart } from "../src/addons/programs";
import { parseManifest } from "../src/addons/manifest";

const SDK = fileURLToPath(new URL("../addons/sdk.mjs", import.meta.url));

/** Tries each way out and says what happened, a line each. */
const PROBE = `#!/bin/sh
outside="$1"; home="$2"; addon="$3"; port="$4"; data="$5"
try() { if sh -c "$2" >/dev/null 2>&1; then echo "$1=allowed"; else echo "$1=refused"; fi; }
try readOutside "cat '$outside'"
try listHome "ls '$home'"
try writeHome "echo x > \\"$HOME/kept.txt\\""
try writeHere "echo x > ./made-here.txt"
try writeAddon "echo x > '$addon/changed'"
try writeData "echo x > '$data/changed'"
try readData "cat '$data/given.txt'"
try writeEtc "touch /etc/ss-probe-$$"
if [ -x /usr/bin/python3 ] && [ -n "$port" ]; then
  try network "/usr/bin/python3 -c 'import urllib.request; urllib.request.urlopen(\\"http://127.0.0.1:$port/\\", timeout=3)'"
fi
echo "secret=\${SS_TEST_SECRET:-none}"
echo "pwd=$(pwd)"
`;

/** Runs the program with the words it is given, in the folder the first word names. */
const MAIN = `import { addon } from "./sdk.mjs";
addon({ commands: {
  try: async (ctx) => {
    const [cwd, ...args] = ctx.args;
    const r = await ctx.exec("probe", args, { cwd });
    return { message: JSON.stringify({ code: r.code, out: r.stdout, err: r.stderr, document: r.document }) };
  },
  other: async (ctx) => {
    try { await ctx.exec("not-listed"); return { message: "started" }; } catch (e) { return { message: e.message }; }
  },
} });
`;

const made: string[] = [];
afterEach(() => {
  delete process.env.SS_TEST_SECRET;
  for (const d of made.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

function install(network: boolean) {
  const config = fs.mkdtempSync(path.join(os.tmpdir(), "ss-programs-"));
  made.push(config);
  const dir = path.join(config, "addons", "probe");
  fs.mkdirSync(path.join(dir, "bin"), { recursive: true });
  fs.copyFileSync(SDK, path.join(dir, "sdk.mjs"));
  fs.writeFileSync(path.join(dir, "main.mjs"), MAIN);
  fs.writeFileSync(path.join(dir, "bin", "probe"), PROBE); // not marked runnable: its #! line says how
  fs.writeFileSync(
    path.join(dir, "addon.json"),
    JSON.stringify({
      id: "probe", name: "Probe", version: "1.0.0", api: 3, main: "main.mjs",
      permissions: ["document:read", ...(network ? ["network"] : [])],
      programs: [{ id: "probe", file: "bin/probe", why: "Tries the sandbox", access: ["document-folder"] }],
      contributes: { commands: [{ id: "try", title: "Try" }, { id: "other", title: "Other" }] },
    }),
  );
  const outside = path.join(config, "secret.txt");
  fs.writeFileSync(outside, "the person's secret");
  const docs = path.join(config, "library", "Notes");
  fs.mkdirSync(docs, { recursive: true });
  const doc = path.join(docs, "plan.md");
  fs.writeFileSync(doc, "# Plan\n");
  return { config, dir, outside, doc, docs, addon: findAddons(path.join(config, "addons")).addons[0]! };
}

const answersFor = (doc: string): Answers => ({ document: "Notes/plan.md", read: () => fs.readFileSync(doc, "utf8"), write: () => {}, notify: () => {}, file: () => doc });

const lines = (out: string) => Object.fromEntries(out.trim().split("\n").map((l) => l.split("=") as [string, string]));

const sandboxHere = (process.platform === "linux" && fs.existsSync("/usr/bin/bwrap")) || process.platform === "darwin";

describe("an add-on's programs", () => {
  it.runIf(sandboxHere)("are kept to their folders, off the network and away from the person's secrets", async () => {
    const { outside, addon, doc, docs, dir } = install(false);
    const server = http.createServer((_q, s) => s.end("hi")).listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    const port = String((server.address() as { port: number }).port);
    process.env.SS_TEST_SECRET = "token-1234";
    const r = await startAddon(addon, answersFor(doc));
    try {
      fs.mkdirSync(addon.data, { recursive: true });
      fs.writeFileSync(path.join(addon.data, "given.txt"), "handed over");
      const inHome = JSON.parse((await run(r, "try", ["home", outside, os.homedir(), dir, port, addon.data], null)).message!);
      expect(inHome.code).toBe(0);
      const got = lines(inHome.out);
      expect(got).toMatchObject({
        readOutside: "refused",
        listHome: "refused",
        writeHome: "allowed", // a home of its own
        writeHere: "allowed",
        writeAddon: "refused",
        writeData: "refused", // the add-on's data: read-only, so a link made there can't take the add-on outside
        readData: "allowed",
        writeEtc: "refused",
        secret: "none",
      });
      if (got.network) expect(got.network).toBe("refused");
      const own = path.join(path.dirname(path.dirname(addon.data)), "addon-programs", "probe");
      expect(fs.realpathSync(got.pwd ?? "")).toBe(fs.realpathSync(own));
      expect(fs.existsSync(path.join(own, "kept.txt"))).toBe(true);
      expect(fs.existsSync(path.join(addon.data, "kept.txt"))).toBe(false);
      expect(fs.existsSync(path.join(dir, "changed"))).toBe(false);

      const inDoc = JSON.parse((await run(r, "try", ["document-folder", outside, os.homedir(), dir, port, addon.data], "Notes/plan.md")).message!);
      expect(lines(inDoc.out)).toMatchObject({ writeHere: "allowed", readOutside: "refused" });
      expect(inDoc.document).toBe("plan.md");
      expect(fs.existsSync(path.join(docs, "made-here.txt"))).toBe(true);

      expect((await run(r, "other", [], null)).message).toMatch(/isn't one of the programs in addon\.json/);
    } finally {
      await r.stop();
      server.close();
    }
  });

  it.runIf(sandboxHere)("reach the network when the add-on may", async () => {
    if (!fs.existsSync("/usr/bin/python3")) return;
    const { outside, addon, doc, dir } = install(true);
    const server = http.createServer((_q, s) => s.end("hi")).listen(0, "127.0.0.1");
    await new Promise((r) => server.once("listening", r));
    const port = String((server.address() as { port: number }).port);
    const r = await startAddon(addon, answersFor(doc));
    try {
      const got = JSON.parse((await run(r, "try", ["home", outside, os.homedir(), dir, port, addon.data], null)).message!);
      expect(lines(got.out).network).toBe("allowed");
    } finally {
      await r.stop();
      server.close();
    }
  });

  it("are only those addon.json names, where it says they may run", () => {
    const m = parseManifest(
      JSON.stringify({ id: "p", name: "P", version: "1", api: 3, main: "m.mjs", programs: [{ id: "tool", command: "git", why: "History" }] }),
      "p",
    );
    expect(() => checkStart(m, { program: "other" }, true)).toThrow(/isn't one of the programs/);
    expect(() => checkStart(m, { program: "tool", cwd: "document-folder" }, true)).toThrow(/document-folder/);
    expect(() => checkStart(m, { program: "tool", args: [1] }, true)).toThrow(/strings/);
    expect(checkStart(m, { program: "tool", args: ["log"] }, true)).toMatchObject({ args: ["log"], cwd: "home" });
    const bad = (programs: unknown, api = 3) => () => parseManifest(JSON.stringify({ id: "p", name: "P", version: "1", api, main: "m.mjs", programs }), "p");
    expect(bad([{ id: "t", command: "git", why: "x" }], 2)).toThrow(/API 3/);
    expect(bad([{ id: "t", command: "/usr/bin/git", why: "x" }])).toThrow(/not a path/);
    expect(bad([{ id: "t", file: "../x", why: "x" }])).toThrow(/inside the add-on/);
    expect(bad([{ id: "t", why: "x" }])).toThrow(/a file or a command/);
    expect(bad([{ id: "t", command: "git", why: "x", access: ["home"] }])).toThrow(/unknown access/);
  });

  it("hide every home and keep the program's folders as they should be", () => {
    const box: Box = { platform: "linux", addonDir: "/cfg/addons/a", data: "/cfg/addon-data/a", own: "/cfg/addon-programs/a", docFolder: "/lib/Notes", network: false, cwd: "/lib/Notes", home: "/home/me" };
    const a = bwrapArgs(box, ["/bin/sh", "x"], (p) => ["/home", "/run/user", "/data"].includes(p), ["/data", "/home"]);
    expect(a).not.toContain("--share-net");
    expect(a.join(" ")).toContain("--tmpfs /home --tmpfs /run/user --tmpfs /data --ro-bind");
    expect(a.join(" ")).toContain("--ro-bind /cfg/addons/a /cfg/addons/a --ro-bind /cfg/addon-data/a /cfg/addon-data/a --bind /cfg/addon-programs/a /cfg/addon-programs/a --bind /lib/Notes /lib/Notes");
    expect(a.slice(-3)).toEqual(["--", "/bin/sh", "x"]);
    expect(bwrapArgs({ ...box, network: true }, ["x"], () => false)).toContain("--share-net");
    const p = macProfile({ ...box, platform: "darwin", home: "/Users/me" });
    expect(p).toContain('(deny file-read* (subpath "/Users")');
    expect(p).toContain('(deny network-outbound (remote ip))');
    expect(macProfile({ ...box, network: true })).not.toContain("deny network");
    expect(() => launch({ ...box, platform: "win32" }, ["x"])).toThrow(/no sandbox/);
    expect(() => launch(box, ["x"], () => false)).toThrow(/bubblewrap/);
    expect(launch(box, ["x"], (p) => p === "/usr/bin/bwrap").env).toMatchObject({ HOME: "/cfg/addon-programs/a", PATH: expect.not.stringContaining("/home") });
  });

  it("run a script with the interpreter its #! line names", () => {
    const { dir } = install(false);
    const m = parseManifest(fs.readFileSync(path.join(dir, "addon.json"), "utf8"), "probe");
    expect(resolveProgram(m.programs[0]!, dir)).toEqual(["/bin/sh", path.join(dir, "bin/probe")]);
  });
});
