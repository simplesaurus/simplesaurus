// The content layer's folder (src/content/) stands alone: its files may
// bring in only each other. The scheduler there must run with a made-up
// clock in plain Node, and nothing in it may reach the page, the editor or
// the Native app by itself; what it needs of those is passed in.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";

const folder = path.join(import.meta.dirname, "../src/content");

const files = (fs.readdirSync(folder, { recursive: true }) as string[]).filter((f) => /\.(ts|tsx|js|mjs)$/.test(f)).map((f) => path.join(folder, f));

/** Every path a file brings in: import, export from, import() and require(). */
function broughtIn(source: string): string[] {
  const found: string[] = [];
  const patterns = [/\b(?:import|export)\b[^;'"`]*?\bfrom\s*["']([^"']+)["']/g, /\bimport\s*["']([^"']+)["']/g, /\b(?:import|require)\s*\(\s*["'`]([^"'`]+)["'`]/g];
  for (const pattern of patterns) for (const m of source.matchAll(pattern)) if (m[1]) found.push(m[1]);
  return found;
}

/** The source without its comments, which may talk about the window freely. */
const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

describe("the content layer's folder", () => {
  it("has files to check", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it("finds each way of bringing a file in", () => {
    const source = `import a from "./a";\nimport type { B } from '../b';\nexport * from "c";\nimport "d";\nconst e = await import("e");\nconst f = require("f");\nimport {\n  g,\n} from "@tauri-apps/api/core";`;
    expect(broughtIn(source).sort()).toEqual(["../b", "./a", "@tauri-apps/api/core", "c", "d", "e", "f"]);
  });

  it("brings in nothing from outside itself: no page, no editor, no Native app", () => {
    const outside: string[] = [];
    for (const file of files) {
      for (const from of broughtIn(fs.readFileSync(file, "utf8"))) {
        const inside = from.startsWith(".") && !path.relative(folder, path.resolve(path.dirname(file), from)).startsWith("..");
        if (!inside) outside.push(`${path.relative(folder, file)} brings in ${from}`);
      }
    }
    expect(outside).toEqual([]);
  });

  it("does not reach for the page", () => {
    const reaches: string[] = [];
    for (const file of files) {
      const found = code(fs.readFileSync(file, "utf8")).match(/\b(?:document|window|navigator|localStorage|requestAnimationFrame|requestIdleCallback)\b/g);
      if (found) reaches.push(`${path.relative(folder, file)} uses ${[...new Set(found)].join(", ")}`);
    }
    expect(reaches).toEqual([]);
  });
});
