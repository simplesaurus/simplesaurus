// The command bundled once for the whole run, where each test file of the
// command line used to bundle it for itself: eleven builds of the same
// file at once, under the gate's long runs of the laws, took longer than
// a hook may. A test file copies it (tests/cli-bundle.ts).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildSync } from "esbuild";
import type { TestProject } from "vitest/node";
import type {} from "./cli-bundle";

export default function setup(project: TestProject) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ss-cli-bundle-"));
  const outfile = path.join(dir, "simplesaurus.mjs");
  buildSync({ entryPoints: [fileURLToPath(new URL("../cli/simplesaurus.ts", import.meta.url))], bundle: true, platform: "node", format: "esm", target: "node20", outfile, loader: { ".md": "text" }, logLevel: "warning" });
  project.provide("cliBundle", outfile);
  return () => fs.rmSync(dir, { recursive: true, force: true });
}
