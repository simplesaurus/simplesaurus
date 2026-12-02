// Turns on this repository's git hooks (.githooks/: the gate before a
// push). `npm install` runs it. It only tells git where the hooks are, and
// only in a checkout someone works in: not on GitHub's runners, in a
// package build, or where the source isn't a git checkout at all.
import { spawnSync } from "node:child_process";
import path from "node:path";

const root = path.join(import.meta.dirname, "..");
if (!process.env.CI) {
  const git = (...a) => spawnSync("git", a, { cwd: root, encoding: "utf8" });
  const top = git("rev-parse", "--show-toplevel");
  // Only when this folder is the checkout itself (not node_modules of another).
  if (top.status === 0 && path.resolve(top.stdout.trim()) === root && git("config", "core.hooksPath").stdout.trim() !== ".githooks") {
    git("config", "core.hooksPath", ".githooks");
    console.log("git hooks: .githooks (the gate runs before a push; scripts/gate.mjs)");
  }
}
