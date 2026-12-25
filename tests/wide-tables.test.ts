// Tables too wide for the page (src/format/wide-tables.ts): `check` lists
// them, and the command warns when a write makes one.
import { beforeAll, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { copyBundle } from "./cli-bundle";
import { homeFor } from "./cli-home";
import { checkDocument } from "../cli/core";
import { TABLE_WIDTH, wideTables } from "../src/format/wide-tables";

const COLS = ["Branch", "Ticket", "Owner", "Status", "Files changed", "Risk", "Notes from the reviewer", "Deadline"];
const wide = `| ${COLS.join(" | ")} |\n|${COLS.map(() => "---").join("|")}|\n| feature/a-long-branch | DM-1 | Sam | Waiting | src/agent/engine.py | Low | Asked for a clearer error | 2026-12-10 |`;
const narrow = "| Name | Count |\n|---|---|\n| Apples | 3 |";

describe("a table too wide for the page", () => {
  it("is one whose longest row, written plainly, is over the limit", () => {
    const [t, ...more] = wideTables(`# Doc\n\n${narrow}\n\n${wide}\n`);
    expect(more).toEqual([]);
    expect(t).toMatchObject({ head: COLS, columns: 8 });
    expect(t!.width).toBeGreaterThan(TABLE_WIDTH);
    // Exactly at the limit is fine; one character over is not.
    const at = (n: number) => `| ${"x".repeat(n - 4)} |\n|---|\n| y |`;
    expect(wideTables(at(TABLE_WIDTH))).toEqual([]);
    expect(wideTables(at(TABLE_WIDTH + 1))).toHaveLength(1);
  });

  it("isn't one shown as code", () => {
    expect(wideTables(`# Doc\n\n\`\`\`md\n${wide}\n\`\`\`\n`)).toEqual([]);
  });

  it("is listed by check, named by its first columns, with what to do", () => {
    const problems = checkDocument(`# Doc\n\n${narrow}\n\n${wide}\n`).filter((p) => p.kind === "wide table");
    expect(problems).toHaveLength(1);
    expect(problems[0]!.detail).toMatch(/^The table “Branch \| Ticket \| Owner \| …” is too wide: its longest row is \d+ characters \(8 columns\)/);
    expect(problems[0]!.detail).toContain("split it into two tables");
  });
});

describe("writing a wide table with the command", () => {
  let bundle = "";
  beforeAll(() => {
    bundle = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ss-cli-")), "simplesaurus.mjs");
    copyBundle(bundle);
  });

  it("warns about a table the write made, not one that was already there", () => {
    const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ss-home-")));
    const lib = path.join(home, "lib");
    const { env, config } = homeFor(home);
    fs.mkdirSync(config, { recursive: true });
    fs.mkdirSync(lib);
    fs.writeFileSync(path.join(config, "config.json"), JSON.stringify({ library: lib }));
    const run = (args: string[], input = "") => spawnSync(process.execPath, [bundle, ...args], { env, input, cwd: home, encoding: "utf8" });

    fs.writeFileSync(path.join(lib, "plan.md"), `# Plan\n\n## Status\n\nNothing yet.\n\n## Old\n\n${wide}\n`);
    const quiet = run(["section", "plan", "Status", "--write"], "Still nothing.\n");
    expect(quiet.status).toBe(0);
    expect(quiet.stderr).not.toContain("too wide");

    const loud = run(["section", "plan", "Status", "--write"], `${wide.replace("Sam", "Alex")}\n`);
    expect(loud.status).toBe(0);
    expect(loud.stderr.match(/warning: The table “Branch \| Ticket \| Owner \| …” is too wide/g)).toHaveLength(1);
  });
});
