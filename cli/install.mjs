// Puts a `simplesaurus` command in ~/.local/bin that runs the built CLI with
// this Node, so it works in any shell (and for agents) without nvm.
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
