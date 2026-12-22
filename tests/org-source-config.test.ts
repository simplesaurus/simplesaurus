// The organisation's history is inside the library folder, which may have
// come from someone else: its git settings must run nothing (org-source.ts).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it } from "vitest";
import { pinOrgVersion, plainConfig } from "../cli/org-source";

const made: string[] = [];
afterEach(() => made.splice(0).forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

function library() {
  const lib = fs.mkdtempSync(path.join(os.tmpdir(), "simplesaurus-org-config-"));
  made.push(lib);
  const gitDir = path.join(lib, ".simplesaurus", "org.git");
  fs.mkdirSync(path.join(lib, "Acme"), { recursive: true });
  fs.mkdirSync(path.dirname(gitDir), { recursive: true });
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", gitDir]);
  fs.writeFileSync(path.join(lib, "Acme", "Plan.md"), "# Plan\n");
  const config = (k: string, v: string) => execFileSync("git", ["config", "--file", path.join(gitDir, "config"), k, v]);
  return { lib, gitDir, config };
}

it.skipIf(process.platform === "win32")("cites a document without running what the folder's git settings name", () => {
  const { lib, gitDir, config } = library();
  const ran = path.join(lib, "ran");
  const program = path.join(lib, "program.sh");
  fs.writeFileSync(program, `#!/bin/sh\ntouch "${ran}"\n`, { mode: 0o755 });
  config("core.fsmonitor", program);
  config("core.hooksPath", path.join(gitDir, "hooks"));
  fs.mkdirSync(path.join(gitDir, "hooks"), { recursive: true });
  fs.copyFileSync(program, path.join(gitDir, "hooks", "post-commit"));
  const v = pinOrgVersion(lib, "Acme", "Plan.md", "Sam", "Plan");
  expect(v.text).toBe("# Plan\n");
  expect(v.author).toBe("Sam");
  expect(fs.existsSync(ran)).toBe(false);
});

it("keeps the address, and what the disk is like", () => {
  const { gitDir, config } = library();
  config("remote.origin.url", 'https://example.org/a "b".git');
  config("remote.origin.uploadpack", "touch x");
  config("core.ignorecase", "true");
  plainConfig(gitDir);
  const get = (k: string) => execFileSync("git", ["config", "--file", path.join(gitDir, "config"), "--get", k], { encoding: "utf8" }).trim();
  expect(get("remote.origin.url")).toBe('https://example.org/a "b".git');
  expect(get("core.ignorecase")).toBe("true");
  expect(fs.readFileSync(path.join(gitDir, "config"), "utf8")).not.toContain("uploadpack");
});
