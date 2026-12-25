// Add-ons: their addon.json, the protocol both sides speak, and the example
// add-on (addons/gantt) run as the simplesaurus command runs it.
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { buildSync } from "esbuild";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { API_VERSION, ManifestError, blockOwner, parseManifest } from "../src/addons/manifest";
import { Connection, ERRORS, RpcError, allowed, applyEdits, documentHandlers, lineSplitter, versionOf } from "../src/addons/protocol";
import { findAddons, render, run, skillText, startAddon, withAddon, type Answers } from "../cli/addons";
import { homeFor } from "./cli-home";
import { blocksNetwork } from "../cli/sandbox";

const networkWarning = `it isn't allowed the internet, and the Node.js it would run with (${process.version}) can't keep it off: that needs Node.js 25 or newer`;
// @ts-expect-error: plain JavaScript, as add-ons are written
import { blocks, parse, sorted } from "../addons/gantt/gantt.mjs";
import { addonBlocksIn, fenced } from "../src/addons/file-form";
const charts = (md: string) => addonBlocksIn(md, ["gantt"]);

const ADDONS = fileURLToPath(new URL("../addons", import.meta.url));
const GANTT = path.join(ADDONS, "gantt");
const ganttJson = () => JSON.parse(fs.readFileSync(path.join(GANTT, "addon.json"), "utf8"));

describe("addon.json", () => {
  const base = { id: "kanban", name: "Kanban", version: "1.0.0", api: 1, main: "main.mjs" };
  const parsed = (over: Record<string, unknown>, folder = "kanban") => parseManifest(JSON.stringify({ ...base, ...over }), folder);
  const refused = (over: Record<string, unknown>, folder = "kanban") => {
    try {
      parsed(over, folder);
    } catch (e) {
      expect(e).toBeInstanceOf(ManifestError);
      return (e as Error).message;
    }
    throw new Error("accepted");
  };

  it("reads the example add-on's", () => {
    const m = parseManifest(fs.readFileSync(path.join(GANTT, "addon.json"), "utf8"), "gantt");
    expect(m.blocks.map((b) => b.language)).toEqual(["gantt"]);
    expect(m.commands.map((c) => c.id)).toEqual(["sort", "add-task"]);
    expect(m.permissions).toEqual(["document:read", "document:edit", "notify"]);
    expect(m.skill).toBe("skill.md");
    expect(m.panel).toEqual({ title: "Plan", page: "panel.html" });
  });

  it("takes a panel page only as an .html file inside its folder", () => {
    const bad = (panel: unknown) => () => parseManifest(JSON.stringify({ ...ganttJson(), contributes: { panel } }), "gantt");
    expect(bad({ title: "Plan", page: "../x.html" })).toThrow(/inside the add-on's folder/);
    expect(bad({ title: "Plan", page: "main.mjs" })).toThrow(/must be an .html file/);
    expect(bad({ page: "panel.html" })).toThrow(/contributes.panel.title is missing/);
  });

  it("keeps the program and the skill inside the add-on's folder", () => {
    for (const main of ["../evil.mjs", "/usr/bin/x", "C:\\x.mjs", "a/../../b.mjs", "\\\\server\\x", "a//b.mjs", ""]) expect(refused({ main })).toMatch(/main/);
    expect(parsed({ main: "lib\\main.mjs" }).main).toBe("lib/main.mjs");
    expect(refused({ contributes: { skill: "../../.ssh/id_rsa" } })).toMatch(/skill/);
  });

  it("is named by its folder, and asks for an API this Simplesaurus has", () => {
    expect(refused({}, "other")).toMatch(/folder must be called kanban/);
    expect(refused({ id: "Bad Id" }, "Bad Id")).toMatch(/lower-case/);
    expect(refused({ api: API_VERSION + 1 })).toMatch(/newer Simplesaurus/);
    expect(refused({ api: 0 })).toMatch(/api/);
  });

  it("refuses unknown permissions, Simplesaurus's own languages and things given twice", () => {
    expect(refused({ permissions: ["disk:everything"] })).toMatch(/unknown permission/);
    expect(refused({ contributes: { blocks: [{ language: "diff", title: "x" }] } })).toMatch(/Simplesaurus's own/);
    expect(refused({ contributes: { blocks: [{ language: "k", title: "a" }, { language: "k", title: "b" }] } })).toMatch(/twice/);
    expect(refused({ contributes: { commands: [{ id: "go", title: "a" }, { id: "go", title: "b" }] } })).toMatch(/twice/);
    expect(refused({ contributes: { commands: [{ id: "go" }] } })).toMatch(/title/);
  });

  it("finds a block's add-on by its language", () => {
    const a = { manifest: parsed({ contributes: { blocks: [{ language: "kanban", title: "Board" }] } }) };
    expect(blockOwner([a], " Kanban ")).toBe(a);
    expect(blockOwner([a], "gantt")).toBeUndefined();
  });
});

/** Two Connections joined to each other, as the two ends of an add-on's pipes. */
function pair(handlers: Record<string, (p: unknown) => unknown> = {}) {
  let toB = (_: string) => {};
  let toA = (_: string) => {};
  const told: [string, unknown][] = [];
  const a = new Connection((l) => queueMicrotask(() => toB(l)));
  const b = new Connection((l) => queueMicrotask(() => toA(l)), handlers, (m, p) => told.push([m, p]));
  toB = (l) => b.receive(l);
  toA = (l) => a.receive(l);
  return { a, b, told };
}

describe("the protocol", () => {
  it("answers a request, and says which method there is none of", async () => {
    const { a } = pair({ add: (p) => (p as { x: number; y: number }).x + (p as { y: number }).y });
    expect(await a.request("add", { x: 2, y: 3 })).toBe(5);
    await expect(a.request("nope")).rejects.toMatchObject({ code: ERRORS.NO_METHOD });
  });

  it("passes on an error's code and message", async () => {
    const { a } = pair({
      stale: () => {
        throw new RpcError(ERRORS.STALE, "read it again");
      },
      boom: async () => {
        throw new Error("broken");
      },
    });
    await expect(a.request("stale")).rejects.toMatchObject({ code: ERRORS.STALE, message: "read it again" });
    await expect(a.request("boom")).rejects.toMatchObject({ code: ERRORS.INTERNAL, message: "broken" });
  });

  it("gives up on a request after its time, and refuses what's waiting when closed", async () => {
    const { a } = pair({ never: () => new Promise(() => {}) });
    await expect(a.request("never", {}, 20)).rejects.toMatchObject({ code: ERRORS.TIMEOUT });
    const waiting = a.request("never", {}, 5000);
    a.close("it stopped");
    await expect(waiting).rejects.toMatchObject({ code: ERRORS.STOPPED, message: "it stopped" });
    await expect(a.request("never")).rejects.toMatchObject({ code: ERRORS.STOPPED });
  });

  it("ignores lines that aren't messages, and passes notifications on", async () => {
    const { a, b, told } = pair({ ping: () => "pong" });
    b.receive("Debugger listening on ws://…");
    b.receive("[1,2]");
    b.receive("");
    a.notify("log", { line: "hi" });
    expect(await a.request("ping")).toBe("pong");
    expect(told).toEqual([["log", { line: "hi" }]]);
  });

  it("splits chunks into lines wherever the chunks end", () => {
    const got: string[] = [];
    const feed = lineSplitter((l) => got.push(l));
    for (const c of ['{"a":', '1}\n{"b"', ":2}\r\n\n", '{"c":3}']) feed(c);
    expect(got).toEqual(['{"a":1}', '{"b":2}', ""]);
    feed("\n");
    expect(got.at(-1)).toBe('{"c":3}');
  });
});

describe("editing the document", () => {
  it("makes edits given in any order, and refuses overlapping or outside ones", () => {
    expect(applyEdits("one two three", [{ from: 8, to: 13, insert: "3" }, { from: 0, to: 3, insert: "1" }])).toBe("1 two 3");
    expect(applyEdits("ab", [{ from: 1, to: 1, insert: "x" }, { from: 1, to: 1, insert: "y" }])).toBe("axyb");
    expect(() => applyEdits("abc", [{ from: 0, to: 2, insert: "" }, { from: 1, to: 3, insert: "" }])).toThrow(/overlap/);
    expect(() => applyEdits("abc", [{ from: 2, to: 9, insert: "" }])).toThrow(/outside/);
    expect(() => applyEdits("abc", [{ from: 2, to: 1, insert: "" }])).toThrow(/outside/);
    expect(() => applyEdits("abc", [{ from: 0.5, to: 1, insert: "" }])).toThrow(/whole-number/);
    expect(() => applyEdits("abc", "all")).toThrow(/list/);
  });

  it("refuses an edit to a version that is no longer the document's", () => {
    let text = "# Plan\n";
    const h = documentHandlers({ name: () => "plan.md", read: () => text, write: (t) => (text = t) }, () => {});
    const read = h["document/read"]!({}) as { version: string; text: string };
    const edited = h["document/edit"]!({ version: read.version, edits: [{ from: 7, to: 7, insert: "Soon.\n" }] }) as { version: string };
    expect(text).toBe("# Plan\nSoon.\n");
    expect(edited.version).toBe(versionOf(text));
    expect(() => h["document/edit"]!({ version: read.version, edits: [] })).toThrow(expect.objectContaining({ code: ERRORS.STALE }));
  });

  it("takes a figure's details out with its caption, and numbers the rest again", () => {
    let text = "# R\n\nText.\n";
    const h = documentHandlers({ name: () => "r.md", read: () => text, write: (t) => (text = t) }, () => {}, ["quickchart"]);
    const put = (caption: string) => {
      const read = h["document/read"]!({}) as { version: string };
      h["document/insert"]!({ version: read.version, markdown: "[[diagram:g]]", diagrams: { g: { kind: "quickchart", source: `type: bar\n\nA,B\n${caption},1`, caption } } });
    };
    put("First");
    put("Second");
    const block = text.indexOf("```quickchart");
    const cut = text.indexOf("*Figure 2.*") - 2; // the first block and its caption
    const read = h["document/read"]!({}) as { version: string };
    h["document/edit"]!({ version: read.version, edits: [{ from: block, to: cut, insert: "" }] });
    expect(text).not.toContain("fig-first");
    expect(text).toContain("*Figure 1.* Second.");
    expect(text.match(/simplesaurus:figure/g)).toHaveLength(1);
  });

  it("says so when no document is open", () => {
    const h = documentHandlers({ name: () => null, read: () => "", write: () => {} }, () => {});
    expect(() => h["document/read"]!({})).toThrow(expect.objectContaining({ code: ERRORS.NO_DOCUMENT }));
  });

  it("refuses what the add-on hasn't the permission for", () => {
    const h = allowed(["document:read"], documentHandlers({ name: () => "a.md", read: () => "x", write: () => {} }, () => {}));
    expect(h["document/read"]!({})).toMatchObject({ text: "x" });
    expect(() => h["document/edit"]!({})).toThrow(expect.objectContaining({ code: ERRORS.NOT_ALLOWED }));
    expect(() => h.notify!({ message: "hi" })).toThrow(/notify permission/);
  });
});

describe("the Gantt add-on's own rules", () => {
  it("reads tasks and says which line it can't", () => {
    expect(parse("# plan\nA: 2027-01-04 -> 2027-01-08\n\nB: 2027-01-06 -> 2027-01-06").tasks.map((t: { name: string }) => t.name)).toEqual(["A", "B"]);
    expect(parse("A: 2027-01-04 -> 2027-01-08\nB soon").error).toMatch(/Line 2/);
    expect(parse("A: 2027-01-09 -> 2027-01-08").error).toMatch(/ends before it starts/);
    expect(parse("  ").error).toMatch(/No tasks/);
  });

  it("finds its blocks and sorts their tasks, comments staying put", () => {
    const doc = "# P\n\n```gantt\nB: 2027-02-01 -> 2027-02-02\n# later\nA: 2027-01-01 -> 2027-01-02\n```\n\n```js\nx\n```\n";
    const [b] = blocks(doc);
    expect(doc.slice(b.from, b.to)).toBe(b.body);
    expect(sorted(b.body)).toBe("A: 2027-01-01 -> 2027-01-02\n# later\nB: 2027-02-01 -> 2027-02-02\n");
    expect(blocks(doc)).toHaveLength(1);
  });

  it("ships the same sdk.mjs as addons/sdk.mjs", () => {
    expect(fs.readFileSync(path.join(GANTT, "sdk.mjs"), "utf8")).toBe(fs.readFileSync(path.join(ADDONS, "sdk.mjs"), "utf8"));
  });
});

/** A copy of the Gantt add-on in a fresh add-ons folder, its addon.json changed by `change`. */
function installGantt(change: (j: Record<string, unknown>) => void = () => {}, root = fs.mkdtempSync(path.join(os.tmpdir(), "ss-addons-"))) {
  const dir = path.join(root, "gantt");
  fs.cpSync(GANTT, dir, { recursive: true });
  const j = ganttJson();
  change(j);
  fs.writeFileSync(path.join(dir, "addon.json"), JSON.stringify(j));
  return root;
}

const PLAN = "# Plan\n\n```gantt\nTest: 2027-02-01 -> 2027-02-12\nDesign: 2027-01-04 -> 2027-01-15\n```\n";

function memoryDoc(text: string, document: string | null = "plan.md") {
  const doc = { text, told: [] as string[] };
  const answers: Answers = { document, read: () => doc.text, write: (t) => (doc.text = t), notify: (m) => doc.told.push(m) };
  return { doc, answers };
}

describe("an add-on's copy of the library", () => {
  it("is the version Simplesaurus ships, and an older copy is said when it starts", async () => {
    const { SDK_VERSION, sdkBehind } = await import("../src/addons/manifest");
    const sdk = fs.readFileSync(path.join(ADDONS, "sdk.mjs"), "utf8");
    expect(sdk).toContain(`export const SDK_VERSION = ${SDK_VERSION};`);
    expect(sdkBehind("Plans", { sdk: SDK_VERSION })).toBeNull();
    expect(sdkBehind("Plans", {})).toBeNull(); // no library: its own protocol code
    expect(sdkBehind("Plans", { sdk: 1 })).toMatch(/^Plans: its copy of the add-on library \(sdk\.mjs, version 1\) is older/);

    const root = installGantt();
    const file = path.join(root, "gantt", "sdk.mjs");
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(`SDK_VERSION = ${SDK_VERSION};`, "SDK_VERSION = 1;"));
    const [addon] = findAddons(root).addons;
    const said: string[] = [];
    const write = process.stderr.write.bind(process.stderr);
    process.stderr.write = ((t: string) => (said.push(String(t)), true)) as typeof process.stderr.write;
    try {
      await withAddon(addon!, memoryDoc("").answers, async () => {});
    } finally {
      process.stderr.write = write;
    }
    expect(said.join("")).toMatch(/warning: Gantt charts: its copy of the add-on library \(sdk\.mjs, version 1\)/);
  });
});

describe("an add-on run as a program", () => {
  it("is found, with a folder that isn't an add-on said why", () => {
    const root = installGantt();
    fs.mkdirSync(path.join(root, "junk"));
    const { addons, broken } = findAddons(root);
    expect(addons.map((a) => a.manifest.id)).toEqual(["gantt"]);
    expect(broken).toEqual([{ dir: path.join(root, "junk"), error: "it has no addon.json" }]);
    expect(findAddons(path.join(root, "missing"))).toEqual({ addons: [], broken: [] });
  });

  it("draws its block as a picture and as text, and says what is wrong with a bad one", async () => {
    const [addon] = findAddons(installGantt()).addons;
    const { answers } = memoryDoc("");
    await withAddon(addon!, answers, async (r) => {
      const got = await render(r, "gantt", "Design: 2027-01-04 -> 2027-01-15\nBuild: 2027-01-11 -> 2027-02-05", "dark");
      expect(got.svg).toMatch(/^<svg /);
      expect(got.svg!.match(/<rect /g)).toHaveLength(2);
      expect(got.text).toMatch(/^ {8}2027-01-04 +2027-02-05\nDesign {2}█+\nBuild {3} +█+$/);
      expect((await render(r, "gantt", "nonsense")).error).toMatch(/Line 1/);
      await expect(render(r, "kanban", "x")).rejects.toThrow(/doesn't draw kanban/);
    });
  });

  it("changes the document through its commands, and only with the permission", async () => {
    const [addon] = findAddons(installGantt()).addons;
    const { doc, answers } = memoryDoc(PLAN);
    await withAddon(addon!, answers, async (r) => {
      // A block written as source is drawn as it is sorted: the chart as
      // text, then its source, in the one block.
      expect(await run(r, "sort", [], "plan.md")).toEqual({ message: "Sorted 1 gantt chart." });
      const [d] = charts(doc.text);
      expect(d!.source).toBe("Design: 2027-01-04 -> 2027-01-15\nTest: 2027-02-01 -> 2027-02-12");
      expect(d!.art).toMatch(/^ +2027-01-04 +2027-02-12\nDesign {2}█+\nTest {4} +█+$/);
      expect(doc.text).toBe("# Plan\n\n" + fenced("gantt", d!.art!, d!.source) + "\n");
      expect(await run(r, "sort", [], "plan.md")).toEqual({ message: "The tasks are in order already." });
      expect(await run(r, "add-task", ["Review", "2027-02-15", "2027-02-19"], "plan.md")).toEqual({ message: "Added Review." });
      const [after] = charts(doc.text);
      expect(after!.source).toBe("Design: 2027-01-04 -> 2027-01-15\nTest: 2027-02-01 -> 2027-02-12\nReview: 2027-02-15 -> 2027-02-19");
      expect(after!.art).toContain("\nReview ");
      expect(charts(doc.text)).toHaveLength(1);
      await expect(run(r, "add-task", ["Review", "soon"], "plan.md")).rejects.toThrow(/needs a name, a start and an end/);
    });
    const [readOnly] = findAddons(installGantt((j) => (j.permissions = ["document:read"]))).addons;
    const other = memoryDoc(PLAN);
    await withAddon(readOnly!, other.answers, async (r) => {
      await expect(run(r, "sort", [], "plan.md")).rejects.toThrow(/needs the document:edit permission/);
    });
    expect(other.doc.text).toBe(PLAN);
  });

  it("answers its panel page, and posts to it while it works", async () => {
    const [addon] = findAddons(installGantt()).addons;
    const { doc, answers } = memoryDoc(PLAN);
    const posted: unknown[] = [];
    answers.post = (d) => posted.push(d);
    await withAddon(addon!, answers, async (r) => {
      const ask = (data: unknown) => r.connection.request("panel/message", { data, document: "plan.md" });
      expect(await ask({ do: "list" })).toEqual({ document: "plan.md", tasks: [{ name: "Test", start: "2027-02-01", end: "2027-02-12" }, { name: "Design", start: "2027-01-04", end: "2027-01-15" }], error: null });
      const added = (await ask({ do: "add", name: "Review", start: "2027-02-15", end: "2027-02-19" })) as { tasks: { name: string }[] };
      expect(added.tasks.map((t) => t.name)).toEqual(["Test", "Design", "Review"]);
      expect(posted).toEqual([{ busy: "Adding Review…" }]);
      expect(charts(doc.text)[0]!.source).toContain("Review: 2027-02-15 -> 2027-02-19");
      await expect(ask({ do: "add", name: "Late", start: "2027-03-02", end: "2027-03-01" })).rejects.toThrow(/ends before it starts/);
    });
  });

  it("puts in Markdown with proper citations, its sources in the reference list", async () => {
    const root = installGantt();
    fs.writeFileSync(
      path.join(root, "gantt", "main.mjs"),
      `import { addon } from "./sdk.mjs";\naddon({ commands: { cite: (ctx) => ctx.insert("HBB is haemoglobin beta[^up].", { sources: { up: { url: "https://www.uniprot.org/uniprotkb/P68871/entry", title: "HBB", container: "UniProtKB" } } }) } });\n`,
    );
    const [addon] = findAddons(root).addons;
    const { doc, answers } = memoryDoc("# Proteins\n\nIntro.\n");
    await withAddon(addon!, answers, async (r) => {
      expect(await run(r, "cite", [], "plan.md")).toMatchObject({ keys: { up: "uniprot-entry" } });
    });
    expect(doc.text).toMatch(/^# Proteins\n\nIntro\.\n\nHBB is haemoglobin beta\[\^uniprot-entry\]\.\n\n\[\^uniprot-entry\]: .*\*HBB\*.*<https:\/\/www\.uniprot\.org\/uniprotkb\/P68871\/entry>/);
  });

  it("is said to have stopped when its program dies, and to be slow when it doesn't answer", async () => {
    const root = installGantt();
    fs.writeFileSync(path.join(root, "gantt", "main.mjs"), `import { addon } from "./sdk.mjs";\naddon({ commands: { die: () => process.exit(3), wait: () => new Promise(() => {}) } });\n`);
    const [addon] = findAddons(root).addons;
    const { answers } = memoryDoc("");
    const r = await startAddon(addon!, answers);
    await expect(r.connection.request("command/run", { command: "wait", args: [], document: null }, 100)).rejects.toMatchObject({ code: ERRORS.TIMEOUT });
    await expect(run(r, "die", [], null)).rejects.toMatchObject({ code: ERRORS.STOPPED, message: expect.stringMatching(/stopped \(exit 3\)/) });
    await r.stop();
  });

  it("tells agents what it adds", () => {
    const [addon] = findAddons(installGantt()).addons;
    const s = skillText(addon!);
    expect(s).toMatch(/^# Gantt charts \(Simplesaurus add-on gantt\)/);
    expect(s).toContain("```gantt");
    expect(s).toContain("`simplesaurus addon gantt add-task --doc <doc> …`");
  });
});

describe("simplesaurus addon", () => {
  let bundle = "";
  beforeAll(() => {
    bundle = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ss-cli-")), "simplesaurus.mjs");
    buildSync({ entryPoints: [fileURLToPath(new URL("../cli/simplesaurus.ts", import.meta.url))], bundle: true, platform: "node", format: "esm", target: "node20", outfile: bundle, loader: { ".md": "text" }, logLevel: "warning" });
  });

  it("lists add-ons, draws a block and runs a command on a document", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "ss-home-"));
    const { env, config } = homeFor(home);
    const lib = path.join(home, "lib");
    fs.mkdirSync(lib, { recursive: true });
    fs.mkdirSync(config, { recursive: true });
    fs.writeFileSync(path.join(config, "config.json"), JSON.stringify({ library: lib }));
    fs.mkdirSync(path.join(config, "addons"));
    installGantt(undefined, path.join(config, "addons"));
    fs.writeFileSync(path.join(lib, "plan.md"), PLAN);
    const ss = (args: string[], input?: string) => spawnSync(process.execPath, [bundle, ...args], { env, input, encoding: "utf8" });

    const list = ss(["addons"]);
    expect(list.status).toBe(0);
    expect(list.stdout).toMatch(/^gantt\tGantt charts 0\.1\.0\n {4}```gantt {2}Gantt chart\n {4}sort {2}/);

    const drawn = ss(["addon", "gantt", "render", "gantt"], "A: 2027-01-04 -> 2027-01-08\n");
    expect(drawn.status).toBe(0);
    expect(drawn.stdout).toBe("   2027-01-04                    2027-01-08\nA  ████████████████████████████████████████\n");

    const sorted = ss(["addon", "gantt", "sort", "--doc", "plan.md"]);
    // On a Node.js before 25 the command says it couldn't keep Gantt offline (cli/sandbox.ts).
    expect(sorted.stderr).toBe(blocksNetwork(process.version) ? "" : `warning: Gantt charts: ${networkWarning}, so it can reach the network.\n`);
    expect(sorted.stdout).toBe("Sorted 1 gantt chart.\n");
    const file = () => fs.readFileSync(path.join(lib, "plan.md"), "utf8");
    expect(charts(file()).map((d) => d.source)).toEqual(["Design: 2027-01-04 -> 2027-01-15\nTest: 2027-02-01 -> 2027-02-12"]);

    // An agent's way round: a block written as source, drawn; its source read and set.
    fs.writeFileSync(path.join(lib, "plan.md"), file() + "\n```gantt\nShip: 2027-03-01 -> 2027-03-05\n```\n");
    expect(ss(["addon", "gantt", "draw", "--doc", "plan.md"]).stdout).toBe("Drew 1 block in plan.md.\n");
    expect(charts(file()).map((d) => [d.source, d.art !== null])).toEqual([["Design: 2027-01-04 -> 2027-01-15\nTest: 2027-02-01 -> 2027-02-12", true], ["Ship: 2027-03-01 -> 2027-03-05", true]]);
    expect(ss(["addon", "gantt", "draw", "--doc", "plan.md"]).stdout).toBe("Drew 0 blocks in plan.md.\n");
    expect(ss(["addon", "gantt", "source", "--doc", "plan.md", "2"]).stdout).toBe("Ship: 2027-03-01 -> 2027-03-05\n");
    const set = ss(["addon", "gantt", "set", "--doc", "plan.md", "2"], "Ship: 2027-03-01 -> 2027-03-09\n");
    expect(set.stdout).toBe("Drew block 2 again in plan.md.\n");
    expect(charts(file())[1]!.source).toBe("Ship: 2027-03-01 -> 2027-03-09");
    expect(ss(["addon", "gantt", "set", "--doc", "plan.md", "2"], "nonsense\n").stderr).toMatch(/Line 1/);
    const md = ss(["addon", "gantt", "render", "gantt", "--markdown"], "A: 2027-01-04 -> 2027-01-08\n").stdout;
    expect(charts(md)).toMatchObject([{ language: "gantt", source: "A: 2027-01-04 -> 2027-01-08" }]);
    expect(charts(md)[0]!.art).toMatch(/^A {2}█+$/m);

    const unknown = ss(["addon", "gantt", "fly"]);
    expect(unknown.status).toBe(1);
    expect(unknown.stderr).toBe("simplesaurus: gantt has no command fly: sort, add-task\n");
    expect(ss(["addon", "gantt", "skill"]).stdout).toContain("Gantt charts: a plan as bars along time.");
  });
});
