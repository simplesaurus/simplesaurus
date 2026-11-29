// The commands between the window and the backend are matched by name, as
// text, on both sides: a renamed or removed command compiles and passes
// the type checker, and fails only when its button is pressed (without a
// word, where the call ignores errors). So: every command the window
// calls is one the backend has, and the backend has none nobody calls.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const root = path.join(__dirname, "..");
const files = (dir: string, ext: string): string[] =>
  fs.readdirSync(path.join(root, dir), { recursive: true }).map(String).filter((f) => f.endsWith(ext)).map((f) => path.join(root, dir, f));

/** The names in `tauri::generate_handler![…]` (the last part of each path). */
function registered(): string[] {
  const lib = fs.readFileSync(path.join(root, "src-tauri/src/lib.rs"), "utf8");
  const list = /generate_handler!\[([\s\S]*?)\]/.exec(lib)![1];
  return list.split(",").map((n) => n.replace(/\/\/.*$/gm, "").trim().split("::").pop()!).filter(Boolean);
}

/** Every name the window gives `invoke`: a literal, or either side of a choice. */
function called(): string[] {
  const names = new Set<string>();
  for (const f of files("src", ".ts")) {
    const text = fs.readFileSync(f, "utf8");
    for (const m of text.matchAll(/\binvoke(?:<[^(]*?>)?\(\s*([^,)]*?"[a-z_]+"[^,)]*)/g)) for (const n of m[1].matchAll(/"([a-z_]+)"/g)) names.add(n[1]);
  }
  return [...names];
}

describe("the commands between the window and the backend", () => {
  it("are found: enough of them to trust the lists", () => {
    expect(registered().length).toBeGreaterThan(80);
    expect(called().length).toBeGreaterThan(80);
  });

  it("every command the window calls is one the backend has", () => {
    const has = new Set(registered());
    expect(called().filter((n) => !has.has(n)).sort()).toEqual([]);
  });

  it("the backend has no command the window never calls", () => {
    const used = new Set(called());
    expect(registered().filter((n) => !used.has(n)).sort()).toEqual([]);
  });
});
