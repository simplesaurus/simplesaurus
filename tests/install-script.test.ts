// The install script (scripts/install.sh), as `curl … | sh` runs it.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { describe, expect, it } from "vitest";

const script = fs.readFileSync("scripts/install.sh", "utf8");
const code = script.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");

describe("the install script", () => {
  it("never expands $@ or $*-as-a-list: the bash 3.2 that macOS runs as sh calls an empty \"$@\" unbound under set -u", () => {
    expect(code).toMatch(/^set -eu$/m);
    // Only as ${1+"$@"}, or where there are always arguments (sudo_ is given a command).
    const bare = code.split("\n").filter((l) => /"\$@"/.test(l.replace(/\$\{1\+"\$@"\}/g, "")) && !/^sudo_\(\)/.test(l.trim()));
    expect(bare).toEqual([]);
  });

  it("puts braces round a variable that text other than plain ASCII follows: macOS's bash, without a UTF-8 locale, reads the first byte of “…” as part of the name", () => {
    expect(code.split("\n").filter((l) => /\$[A-Za-z_][A-Za-z0-9_]*[^\x00-\x7F]/.test(l))).toEqual([]);
  });

  it.each(["sh", "bash", "dash"].filter((s) => spawnSync("sh", ["-c", `command -v ${s}`]).status === 0))("runs under %s with no arguments as far as the download address", (shell) => {
    const r = spawnSync(shell, ["-s"], { input: script, encoding: "utf8", env: { PATH: process.env.PATH, HOME: "/nonexistent" } });
    expect(r.stderr).not.toMatch(/unbound|parameter not set/i);
    // Windows' sh (Git Bash) is told the script isn't for it, as it should be.
    expect(r.stderr).toContain(process.platform === "win32" ? "this script is for Linux and macOS" : "no download address");
  });

  it("refuses an option it doesn't know, and takes the ones it does", () => {
    const run = (...args: string[]) => spawnSync("sh", ["-s", "--", ...args], { input: script, encoding: "utf8", env: { PATH: process.env.PATH, HOME: "/nonexistent" } });
    expect(run("--nonsense").stderr).toContain("unknown option --nonsense");
    expect(run("--help").status).toBe(0);
  });
});
