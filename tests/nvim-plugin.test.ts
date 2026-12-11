// The Neovim plugin (nvim/), run in a real headless Neovim against a
// library in a temporary folder, with the command as this checkout builds
// it. The checks themselves are in nvim/tests/spec.lua. Skipped where
// Neovim 0.10 or newer isn't installed.
import { beforeAll, describe, expect, it } from "vitest";
import { copyBundle } from "./cli-bundle";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { homeFor } from "./cli-home";
import { LAYOUTS } from "../src/format/meta";
import { TARGETS } from "../src/format/targets";

const root = path.join(import.meta.dirname, "..");

/** Whether a Neovim new enough for the plugin is on the path. */
function neovim(): boolean {
  const r = spawnSync("nvim", ["--version"], { encoding: "utf8" });
  const m = /^NVIM v(\d+)\.(\d+)/.exec(r.stdout ?? "");
  return !!m && (Number(m[1]) > 0 || Number(m[2]) >= 10);
}

let bundle = "";
beforeAll(() => {
  bundle = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ss-cli-")), "simplesaurus.mjs");
  copyBundle(bundle);
});

describe.skipIf(!neovim())("the Neovim plugin", () => {
  it("passes its checks in a headless Neovim", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "ss-home-"));
    const lib = path.join(home, "lib");
    const { env, config } = homeFor(home);
    fs.mkdirSync(config, { recursive: true });
    fs.writeFileSync(path.join(config, "config.json"), JSON.stringify({ library: lib }));
    fs.mkdirSync(path.join(lib, "Sub"), { recursive: true });
    fs.writeFileSync(path.join(lib, "plan.md"), "# The plan\n\nSee [[notes]] and [the notes](Sub/notes.md#second-part).\n\nA -> B\nB -> C\n");
    fs.writeFileSync(path.join(lib, "Sub", "notes.md"), "# Notes\n\nalpha beta\n\n## Second part\n\ngamma\n");
    // Markdown that isn't in the library: worked on where it is.
    fs.writeFileSync(path.join(home, "elsewhere.md"), "# Elsewhere\n\nSee [beside](beside.md#second-part) and [[notes]].\n\n## More\n\nText.\n");
    fs.writeFileSync(path.join(home, "beside.md"), "# Beside\n\nOne.\n\n## Second part\n\nTwo.\n");
    fs.writeFileSync(path.join(home, "plain.txt"), "plain\n");
    fs.writeFileSync(path.join(home, "code.md"), "# Code\n\n```lua\nlocal function hello() return 1 end\n```\n\n```py\ndef hello():\n    return 1\n```\n\n```flow\nnot code\n```\n\n```nosuchlanguage\nx\n```\n\n```rust\nfn main() {}\n```\n");
    // A diagram as the command writes it: its drawing, then its source.
    fs.writeFileSync(path.join(lib, "drawn.md"), "# Drawn\n\nHow an idea moves.\n");
    const drew = spawnSync(process.execPath, [bundle, "diagram", "flow", "--into", "drawn"], { env, encoding: "utf8", input: "Idea -> Draft\n" });
    expect(drew.status, drew.stderr).toBe(0);
    // A hidden block of several lines, as older documents keep a diagram's source.
    fs.writeFileSync(path.join(lib, "kept.md"), "# Kept\n\nText.\n\n<!-- simplesaurus:diagram flow 40a35970 r15\nIdea -> Draft\n-->\n");

    fs.writeFileSync(path.join(lib, "cited.md"), "# Cited\n\nPrograms are for people to read[^knuth-1984].\n\n## References\n\n[^knuth-1984]: Knuth, D. (1984). *Literate programming*.\n");
    fs.writeFileSync(path.join(home, "paper.txt"), "Sleep helps memory. That is the whole finding.\n");

    const r = spawnSync("nvim", ["--headless", "--clean", "--cmd", `set rtp^=${path.join(root, "nvim")}`, "-c", `luafile ${path.join(root, "nvim", "tests", "spec.lua")}`], {
      env: { ...env, SS_CMD: JSON.stringify([process.execPath, bundle]), SS_LIB: lib, SS_TARGETS: JSON.stringify(TARGETS.map((t) => t.id)), SS_LAYOUTS: JSON.stringify(LAYOUTS.map((l) => l.id)) },
      encoding: "utf8",
      timeout: 120000,
    });
    expect(r.status, `${r.stderr}\n${r.stdout}`).toBe(0);
  }, 150000);
});
