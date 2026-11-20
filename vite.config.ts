import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

// Not watched: the Rust folders at the top of the repository, the build
// output, and .claude (agents' worktrees: whole copies of the repository
// with their own build folders, enough to exhaust the system's file
// watchers and stop `tauri dev`). By full path, not by name: a worktree
// called "server" (inside .claude) must still be watched when the dev
// server runs from it.
const top = fileURLToPath(new URL(".", import.meta.url));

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
  ["milkdown", /^@milkdown\//],
  ["yjs", /^(yjs|y-|lib0)/],
];

export default defineConfig({
  clearScreen: false,
  server: { port: 1420, strictPort: true, watch: { ignored: ["src-tauri", "server", "relay", "ai", "target", "dist", "cli/dist", ".claude"].map((d) => `${top}${d}/**`) } },
  build: {
    target: "es2022",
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
          const pkg = /node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(id)?.[1];
          if (!pkg) return undefined;
          for (const [chunk, test] of LIBRARIES) if (test.test(pkg)) return chunk;
          return undefined;
        },
      },
    },
  },
  // Workers have no page: a package with a version that uses one (the
  // "browser" export condition) is given its plain version instead. The
  // thumbnails' Markdown (thumb-worker.ts) decodes &amp; and such with
  // decode-named-character-reference, whose browser version uses document.
  worker: {
    format: "es",
    plugins: () => [
      {
        name: "no-page-in-workers",
        enforce: "pre",
        resolveId: (id: string) => (id === "decode-named-character-reference" ? createRequire(import.meta.url).resolve(id) : undefined),
      },
    ],
  },
  // Harper (the spelling and grammar checker) finds its WebAssembly file next
  // to its own code. Pre-bundled for the dev server, its code moves into
  // Vite's cache folder and the file isn't there, so checking silently
  // stops working in `tauri dev`. Served from node_modules, it is found.
  optimizeDeps: { exclude: ["harper.js"] },
});
