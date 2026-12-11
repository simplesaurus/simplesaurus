import { defineConfig, type Plugin } from "vite";
import { fileURLToPath } from "node:url";

// Not watched: the Rust folders at the top of the repository, the build
// output, and .claude (agents' worktrees: whole copies of the repository
// with their own build folders, enough to exhaust the system's file
// watchers and stop `tauri dev`). By full path, not by name: a worktree
// called "server" (inside .claude) must still be watched when the dev
// server runs from it.
const top = fileURLToPath(new URL(".", import.meta.url));

// The app's imports of Tauri's `invoke` go through src/invoke-timing.ts,
// so the freeze log can time commands (src/freeze-log.ts). Not in tests,
// which mock the module itself.
const timing = `${top}src/invoke-timing.ts`;
const invokeTiming: Plugin = {
  name: "invoke-timing",
  enforce: "pre",
  resolveId(source, importer) {
    if (source === "@tauri-apps/api/core" && importer && importer !== timing && !process.env.VITEST) return timing;
  },
};

/** Library groups that get files of their own (build.manualChunks). */
const LIBRARIES: [string, RegExp][] = [
  ["prosemirror", /^(prosemirror-|orderedmap|rope-sequence|w3c-keyname)/],
  // (The core only: language packs load when a code block needs one.)
  ["codemirror", /^(@codemirror\/(view|state|language|commands|autocomplete|search|lint|theme-one-dark|language-data)$|@lezer\/(common|highlight|lr)$|style-mod|crelt)/],
  ["katex", /^katex$/],
  ["vue", /^(vue|@vue\/)/],
  // (The home page's card pictures use micromark alone: apart, so it
  // doesn't bring the editor's Markdown with it.)
  ["micromark", /^(micromark|decode-named|character-entities|character-reference|devlop)/],
  ["markdown", /^(remark-|mdast-|unified|unist-|vfile|markdown-table|zwitch|longest-streak|ccount|bail|trough|is-plain-obj|extend)/],
  // Crepe apart from Milkdown's core: they load as separate steps (main.ts).
  // (Not its components: Milkdown's kit has them too, and the two parts
  // would need each other.)
  ["crepe", /^@milkdown\/crepe$/],
  ["milkdown", /^@milkdown\//],
  ["yjs", /^(yjs|y-|lib0|@milkdown\/plugin-collab)/],
];

// Parts of the code that import each other in a circle run in the wrong
// order ("… is not a function" at launch): stop the build.
const noCircularParts: Plugin = {
  name: "no-circular-parts",
  generateBundle(_options: unknown, bundle: Record<string, { type: string; imports?: string[] }>) {
    const imports = new Map(Object.entries(bundle).filter(([, c]) => c.type === "chunk").map(([name, c]) => [name, c.imports ?? []]));
    const seen = new Set<string>();
    const visit = (name: string, path: string[]) => {
      if (path.includes(name)) throw new Error(`The build's parts import each other in a circle: ${[...path, name].join(" → ")} (vite.config.ts LIBRARIES)`);
      if (seen.has(name)) return;
      for (const next of imports.get(name) ?? []) visit(next, [...path, name]);
      seen.add(name);
    };
    for (const name of imports.keys()) visit(name, []);
  },
};

/** In a worker, packages built for both the page and workers take their
 *  worker build: Vite gives workers the browser one, and some of those use
 *  the page (decode-named-character-reference decodes &eacute; and the
 *  like with document.createElement, which a worker hasn't got). */
const workerBuilds: Plugin = {
  name: "worker-builds",
  enforce: "pre",
  async resolveId(id, importer) {
    if (id !== "decode-named-character-reference") return null;
    const found = await this.resolve(id, importer, { skipSelf: true });
    return found ? found.id.replace(/index\.dom\.js$/, "index.js") : null;
  },
};

export default defineConfig({
  plugins: [invokeTiming, noCircularParts],
  // Workers (the home page's thumbnails: src/thumb-worker.ts) are modules.
  worker: { format: "es", plugins: () => [workerBuilds] },
  clearScreen: false,
  server: { port: 1420, strictPort: true, watch: { ignored: ["src-tauri", "server", "relay", "ai", "target", "dist", "cli/dist", ".claude"].map((d) => `${top}${d}/**`) } },
  // SIMPLESAURUS_UNMINIFIED: functions keep their names, so a recorded
  // session can say which one held the window up (src/record.ts; the
  // build scripts/slow-pc.sh is given).
  build: {
    target: "es2022",
    minify: process.env.SIMPLESAURUS_UNMINIFIED ? false : "esbuild",
    rollupOptions: {
      output: {
        // The editor's libraries in parts of their own, not one 2 MB file:
        // a browser compiles and runs one file in one go, holding the
        // window up (a third of a second after launch, longer on a slow
        // computer); smaller files it compiles in the background.
        manualChunks(id) {
          // Vite's helper for loading parts on demand: on its own, or it
          // lands in one of the parts below and the home page loads that.
          if (id.includes("preload-helper")) return "load";
          // Styles stay with what imports them (main.ts: all of them, at
          // launch), not with their library's code.
          if (/\.css($|\?)/.test(id)) return undefined;
          // Crepe's feature entry points are steps of their own (main.ts):
          // in Crepe's file, loading one would run all of Crepe.
          if (/@milkdown\/crepe\/lib\/esm\/feature\//.test(id)) return undefined;
          const pkg = /node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(id)?.[1];
          if (!pkg) return undefined;
          for (const [chunk, test] of LIBRARIES) if (test.test(pkg)) return chunk;
          return undefined;
        },
      },
    },
  },
  // Harper (the spelling and grammar checker) finds its WebAssembly file next
  // to its own code. Pre-bundled for the dev server, its code moves into
  // Vite's cache folder and the file isn't there, so checking silently
  // stops working in `tauri dev`. Served from node_modules, it is found.
  optimizeDeps: { exclude: ["harper.js"] },
});
