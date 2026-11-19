// Puts a `simplesaurus` command in ~/.local/bin that runs the built CLI with
// this Node, so it works in any shell (and for agents) without nvm. Also
// builds the local AI helper (ai/build.mjs) and puts it next to the built
// CLI in cli/dist/, where the CLI looks for it (cli/local-ai.ts).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildHelper } from "../ai/build.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const cli = path.join(here, "dist", "simplesaurus.mjs");
const bin = path.join(os.homedir(), ".local", "bin");
fs.mkdirSync(bin, { recursive: true });
const target = path.join(bin, "simplesaurus");
fs.writeFileSync(target, `#!/bin/sh\nexec "${process.execPath}" "${cli}" "$@"\n`, { mode: 0o755 });
console.log(`Installed ${target}`);

// The helper. Without it the CLI still works; only the local AI commands
// (source check-ai, claims) say it's missing.
const helper = path.join(here, "dist", process.platform === "win32" ? "simplesaurus-ai.exe" : "simplesaurus-ai");
console.log("Building the local AI helper (cargo build --release; the first build takes several minutes)…");
try {
  const built = buildHelper();
  // Copied, not linked: `cargo clean` mustn't break the command.
  fs.copyFileSync(built, `${helper}.tmp`);
  fs.chmodSync(`${helper}.tmp`, 0o755);
  fs.renameSync(`${helper}.tmp`, helper);
  console.log(`Installed ${helper}`);
} catch (e) {
  console.warn(`${e.message}: simplesaurus source check-ai and simplesaurus claims won't work until it does.`);
}
