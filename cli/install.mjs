// Puts a `simplesaurus` command in ~/.local/bin that runs the built CLI with
// this Node, so it works in any shell (and for agents) without nvm. Also
// builds the local AI helper (src-tauri/src/bin/simplesaurus-ai.rs, in
// release mode: the models are far too slow in debug) and puts it next to
// the built CLI in cli/dist/, where the CLI looks for it (cli/local-ai.ts).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const cli = path.join(here, "dist", "simplesaurus.mjs");
const bin = path.join(os.homedir(), ".local", "bin");
fs.mkdirSync(bin, { recursive: true });
const target = path.join(bin, "simplesaurus");
fs.writeFileSync(target, `#!/bin/sh\nexec "${process.execPath}" "${cli}" "$@"\n`, { mode: 0o755 });
console.log(`Installed ${target}`);

// The helper. Without it the CLI still works; only the local AI commands
// (source check-ai, claims) say it's missing.
const tauri = path.join(here, "..", "src-tauri");
const exe = process.platform === "win32" ? "simplesaurus-ai.exe" : "simplesaurus-ai";
const env = { ...process.env, PATH: `${path.join(os.homedir(), ".cargo", "bin")}${path.delimiter}${process.env.PATH ?? ""}` };
console.log("Building the local AI helper (cargo build --release; the first build takes several minutes)…");
const built = spawnSync("cargo", ["build", "--release", "--bin", "simplesaurus-ai"], { cwd: tauri, env, stdio: "inherit" });
if (built.status !== 0) {
  console.warn(`The local AI helper didn't build${built.error ? ` (${built.error.message})` : ""}: simplesaurus source check-ai and simplesaurus claims won't work until it does.`);
} else {
  const targetDir = process.env.CARGO_TARGET_DIR ? path.resolve(tauri, process.env.CARGO_TARGET_DIR) : path.join(tauri, "target");
  const helper = path.join(here, "dist", exe);
  // Copied, not linked: `cargo clean` mustn't break the command.
  fs.copyFileSync(path.join(targetDir, "release", exe), `${helper}.tmp`);
  fs.chmodSync(`${helper}.tmp`, 0o755);
  fs.renameSync(`${helper}.tmp`, helper);
  console.log(`Installed ${helper}`);
}
