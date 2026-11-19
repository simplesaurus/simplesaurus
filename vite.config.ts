import { defineConfig } from "vite";

export default defineConfig({
  clearScreen: false,
  server: { port: 1420, strictPort: true, watch: { ignored: ["**/src-tauri/**", "**/server/**", "**/relay/**", "**/target/**"] } },
  build: { target: "es2022" },
  // Harper (the spelling and grammar checker) finds its WebAssembly file next
  // to its own code. Pre-bundled for the dev server, its code moves into
  // Vite's cache folder and the file isn't there, so checking silently
  // stops working in `tauri dev`. Served from node_modules, it is found.
  optimizeDeps: { exclude: ["harper.js"] },
});
