// `simplesaurus diagram --source`: the kind and source of the diagram in
// the Markdown on stdin, for an editor that changes a diagram where it is
// (nvim/lua/simplesaurus/diagram.lua).
import { beforeAll, describe, expect, it } from "vitest";
import { copyBundle } from "./cli-bundle";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { homeFor } from "./cli-home";

let bundle = "";
let env: Record<string, string | undefined> = {};
beforeAll(() => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ss-home-"));
  bundle = path.join(home, "simplesaurus.mjs");
  copyBundle(bundle);
  const made = homeFor(home);
  env = made.env;
  fs.mkdirSync(made.config, { recursive: true });
  fs.writeFileSync(path.join(made.config, "config.json"), JSON.stringify({ library: path.join(home, "lib") }));
});
const run = (args: string[], input: string) => {
  const r = spawnSync(process.execPath, [bundle, ...args], { env, input, encoding: "utf8" });
  return { out: r.stdout, err: r.stderr, code: r.status };
};

describe("simplesaurus diagram --source", () => {
  it("gives back what a diagram was drawn from, whether its source is in view or read from the drawing", () => {
    const drawn: [string, string][] = [["flow", "A -> B\nB -> C: yes"], ["tree", "root\n  leaf"], ["layers", "Web\nAPI\nDatabase"], ["bar", "Cats: 3\nDogs: 5"]];
    for (const [kind, source] of drawn) {
      const block = run(["diagram", kind], source + "\n").out;
      const found = JSON.parse(run(["diagram", "--source"], `Some text.\n\n${block}\nMore.\n`).out);
      expect(found.kind, kind).toBe(kind);
      // Drawn again from what came back, it is the same diagram.
      expect(run(["diagram", kind], found.source + "\n").out, kind).toBe(block);
    }
  });

  it("--redraw draws a chart again from its source, changed in another editor", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "ss-chart-"));
    const file = path.join(home, "chart.md");
    fs.writeFileSync(file, "# Chart\n");
    run(["diagram", "line", "--into", file], "x: 1, 2, 3\nSpeed: 1, 2, 3\n");
    const chart = () => fs.readFileSync(file, "utf8").match(/```line\n[\s\S]*?\n```/)![0];
    const was = chart();
    expect(run(["diagram", "--redraw", file], "").err).toContain("Redrew 0 diagrams");
    // A chart keeps its source under the drawing (diagram-source-everywhere).
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(/^Speed: 1, 2, 3$/m, "Speed: 1, 2, 9"));
    expect(run(["diagram", "--redraw", file], "").err).toContain("Redrew 1 diagram ");
    expect(chart()).not.toBe(was);
  });

  it("says so when there is no diagram, or none it can read", () => {
    expect(run(["diagram", "--source"], "Just text.\n").err).toContain("no diagram");
    expect(run(["diagram", "--source"], "```flow\nnot a drawing\n```\n").err).toContain("no diagram");
    // A chart saved before charts kept their source, with no table beside it.
    const line = run(["diagram", "line"], "Speed: 1, 2, 3\n").out.match(/```line\n[\s\S]*?\n```/)![0].replace(/── source ──\n[\s\S]*?\n```$/, "```");
    const r = run(["diagram", "--source"], line + "\n");
    expect(r.code).toBe(1);
    expect(r.err).toContain("table");
  });
});
