// The command's folders on each system (cli/paths.ts) are the app's: what
// Rust's `dirs` crate gives the backend there.
import { describe, expect, it } from "vitest";
import path from "node:path";
import { cacheRoot, configRoot, documentsRoot } from "../cli/paths";

describe("where the simplesaurus command looks, as the app does", () => {
  it("on Linux: the XDG folders, or their defaults under the home folder", () => {
    const s = { platform: "linux" as const, env: {}, home: "/home/ann" };
    expect(configRoot(s)).toBe("/home/ann/.config");
    expect(cacheRoot(s)).toBe("/home/ann/.cache");
    expect(documentsRoot(s)).toBe("/home/ann");
    expect(documentsRoot(s, 'XDG_DOCUMENTS_DIR="$HOME/Docs"\n')).toBe("/home/ann/Docs");
    const x = { ...s, env: { XDG_CONFIG_HOME: "/x/config", XDG_CACHE_HOME: "/x/cache" } };
    expect(configRoot(x)).toBe("/x/config");
    expect(cacheRoot(x)).toBe("/x/cache");
    // One that isn't a full path is ignored, as dirs does.
    expect(configRoot({ ...s, env: { XDG_CONFIG_HOME: "config" } })).toBe("/home/ann/.config");
  });

  it("on a Mac: under Library, and Documents; XDG variables are not read there", () => {
    const s = { platform: "darwin" as const, env: { XDG_CONFIG_HOME: "/x/config", XDG_CACHE_HOME: "/x/cache" }, home: "/Users/ann" };
    expect(configRoot(s)).toBe("/Users/ann/Library/Application Support");
    expect(cacheRoot(s)).toBe("/Users/ann/Library/Caches");
    expect(documentsRoot(s)).toBe("/Users/ann/Documents");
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
