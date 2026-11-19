// Builds the local AI helper (`simplesaurus-ai`, release mode: the models are
// far too slow otherwise) and prints where it is. On x86-64 it's built for
// processors with AVX2 and FMA (x86-64-v3): several times faster, and the
// app only starts it on such a processor (simplesaurus_ai::supported).
// Used by `npm run build:ai` (the app's builds) and by cli/install.mjs.
import { spawnSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const crate = path.dirname(fileURLToPath(import.meta.url));
const exe = process.platform === "win32" ? "simplesaurus-ai.exe" : "simplesaurus-ai";

export function buildHelper({ quiet = false } = {}) {
  const env = { ...process.env, PATH: `${path.join(os.homedir(), ".cargo", "bin")}${path.delimiter}${process.env.PATH ?? ""}` };
  if (process.arch === "x64") env.RUSTFLAGS = `${env.RUSTFLAGS ?? ""} -C target-cpu=x86-64-v3`.trim();
  const r = spawnSync("cargo", ["build", "--release", "--bin", "simplesaurus-ai"], { cwd: crate, env, stdio: quiet ? "ignore" : "inherit" });
  if (r.status !== 0) throw new Error(`the local AI helper didn't build${r.error ? ` (${r.error.message})` : ""}`);
  const target = process.env.CARGO_TARGET_DIR ? path.resolve(crate, process.env.CARGO_TARGET_DIR) : path.join(crate, "target");
  return path.join(target, "release", exe);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(buildHelper());
