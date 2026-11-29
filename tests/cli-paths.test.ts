// The command's folders on each system (cli/paths.ts) are the app's: what
// Rust's `dirs` crate gives the backend there.
import { describe, expect, it } from "vitest";
import path from "node:path";
import { cacheRoot, configRoot, documentsRoot } from "../cli/paths";

/** A path as this system joins it (the tests run on Windows too: the rule
 *  under test is which folders, not which slash). */
const p = (...parts: string[]) => path.join(...parts);

describe("where the simplesaurus command looks, as the app does", () => {
  it("on Linux: the XDG folders, or their defaults under the home folder", () => {
    const home = p("/home", "ann");
    const s = { platform: "linux" as const, env: {}, home };
    expect(configRoot(s)).toBe(p(home, ".config"));
    expect(cacheRoot(s)).toBe(p(home, ".cache"));
    expect(documentsRoot(s)).toBe(home);
    expect(documentsRoot(s, 'XDG_DOCUMENTS_DIR="$HOME/Docs"\n')).toBe(`${home}/Docs`);
    const full = path.resolve("x");
    const x = { ...s, env: { XDG_CONFIG_HOME: p(full, "config"), XDG_CACHE_HOME: p(full, "cache") } };
    expect(configRoot(x)).toBe(p(full, "config"));
    expect(cacheRoot(x)).toBe(p(full, "cache"));
    // One that isn't a full path is ignored, as dirs does.
    expect(configRoot({ ...s, env: { XDG_CONFIG_HOME: "config" } })).toBe(p(home, ".config"));
  });

  it("on a Mac: under Library, and Documents; XDG variables are not read there", () => {
    const home = p("/Users", "ann");
    const s = { platform: "darwin" as const, env: { XDG_CONFIG_HOME: path.resolve("x", "config"), XDG_CACHE_HOME: path.resolve("x", "cache") }, home };
    expect(configRoot(s)).toBe(p(home, "Library", "Application Support"));
    expect(cacheRoot(s)).toBe(p(home, "Library", "Caches"));
    expect(documentsRoot(s)).toBe(p(home, "Documents"));
  });

  it("on Windows: the roaming and local application folders, and Documents", () => {
    // (Joined as this system joins paths: the rule is which folders, and
    // Windows itself is where the backslashes are.)
    const home = path.join("C:", "Users", "ann");
    const s = { platform: "win32" as const, env: {}, home };
    expect(configRoot(s)).toBe(path.join(home, "AppData", "Roaming"));
    expect(cacheRoot(s)).toBe(path.join(home, "AppData", "Local"));
    expect(documentsRoot(s)).toBe(path.join(home, "Documents"));
  });
});
