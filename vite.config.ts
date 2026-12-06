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

export default defineConfig({
  plugins: [invokeTiming],
  clearScreen: false,
  server: { port: 1420, strictPort: true, watch: { ignored: ["src-tauri", "server", "relay", "ai", "target", "dist", "cli/dist", ".claude"].map((d) => `${top}${d}/**`) } },
  // SIMPLESAURUS_UNMINIFIED: functions keep their names, so a recorded
  // session can say which one held the window up (src/record.ts; the
  // build scripts/slow-pc.sh is given).
  build: { target: "es2022", minify: process.env.SIMPLESAURUS_UNMINIFIED ? false : "esbuild" },
  // Harper (the spelling and grammar checker) finds its WebAssembly file next
  // to its own code. Pre-bundled for the dev server, its code moves into
  // Vite's cache folder and the file isn't there, so checking silently
  // stops working in `tauri dev`. Served from node_modules, it is found.
  optimizeDeps: { exclude: ["harper.js"] },
});
