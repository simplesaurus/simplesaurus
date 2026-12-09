import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import { moveDocument } from "../cli/move";

let root: string;
function setup() {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "ss-move-"));
  const file = path.join(root, "plan.md");
  const dir = path.join(root, "Work");
  fs.mkdirSync(dir);
  fs.writeFileSync(file, "the document");
  return { file, dir, candidate: path.join(dir, "plan.md") };
}

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true });
});

it("keeps a racing destination and an editor save at the old path", () => {
  const { file, dir, candidate } = setup();
  fs.writeFileSync(path.join(dir, "plan-2.md"), "already taken");
  const link = fs.linkSync;
  vi.spyOn(fs, "linkSync").mockImplementation((from, to) => {
    if (to === candidate) {
      fs.writeFileSync(candidate, "another document", { flag: "wx" });
      fs.writeFileSync(file, "a later save", { flag: "wx" });
    }
    link(from, to);
  });
  expect(moveDocument(file, dir)).toBe("plan-3.md");
  expect(fs.readFileSync(file, "utf8")).toBe("a later save");
  expect(fs.readFileSync(candidate, "utf8")).toBe("another document");
  expect(fs.readFileSync(path.join(dir, "plan-3.md"), "utf8")).toBe("the document");
  expect(fs.readdirSync(dir).sort()).toEqual(["plan-2.md", "plan-3.md", "plan.md"]);
});

it("preserves a destination that differs only by case on a case-insensitive disk", () => {
  const { file, dir, candidate } = setup();
  const existing = path.join(dir, "Plan.md");
  fs.writeFileSync(existing, "already there");
  // Exercise the filesystem's collision even on a case-sensitive CI runner.
  const link = fs.linkSync;
  vi.spyOn(fs, "linkSync").mockImplementation((from, to) => link(from, to === candidate ? existing : to));
  expect(moveDocument(file, dir)).toBe("plan-2.md");
  expect(fs.readFileSync(existing, "utf8")).toBe("already there");
  expect(fs.readFileSync(path.join(dir, "plan-2.md"), "utf8")).toBe("the document");
});

it("fails before moving the source if hard links aren't available", () => {
  const { file, dir } = setup();
  vi.spyOn(fs, "linkSync").mockImplementation(() => { throw new Error("unsupported"); });
  expect(() => moveDocument(file, dir)).toThrow("unsupported");
  expect(fs.readFileSync(file, "utf8")).toBe("the document");
  expect(fs.readdirSync(dir)).toEqual([]);
});

it.each([false, true])("recovers from a publication error (new save: %s)", (save) => {
  const { file, dir, candidate } = setup();
  const link = fs.linkSync;
  let parked = "";
  vi.spyOn(fs, "linkSync").mockImplementation((from, to) => {
    if (to === candidate) {
      parked = String(from);
      if (save) fs.writeFileSync(file, "a later save", { flag: "wx" });
      throw new Error("disk full");
    }
    link(from, to);
  });
  if (save) {
    try { moveDocument(file, dir); throw new Error("move succeeded"); } catch (e) {
      expect((e as Error).message).toContain(`Its contents are at ${parked}.`);
    }
    expect(fs.readFileSync(parked, "utf8")).toBe("the document");
    expect(fs.readFileSync(file, "utf8")).toBe("a later save");
  } else {
    expect(() => moveDocument(file, dir)).toThrow("disk full");
    expect(fs.readFileSync(file, "utf8")).toBe("the document");
    expect(fs.readdirSync(dir)).toEqual([]);
  }
});
