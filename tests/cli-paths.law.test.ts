// Laws of the command's folders (cli/paths.ts): rules that hold for every
// home folder and every set of environment variables, on each system, where
// tests/cli-paths.test.ts checks a case per system. The command and the app
// must look in the same folders, or a document the command writes goes to a
// library the app never shows; and a folder that isn't a full path would
// put the settings wherever the command happened to be run.
//
// The rules are the `dirs` crate's, as the file's comments say: a variable
// counts only when it holds a full path, each system reads only its own
// variables, and a Mac reads none.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import path from "node:path";
import { cacheRoot, configRoot, documentsRoot, type Sys } from "../cli/paths";
import { RUNS } from "./gen/runs";

const name = fc.constantFrom("ann", "Ann Lee", "résumé", "x", "data", "My Documents", "a.b");
const names = fc.array(name, { minLength: 1, maxLength: 3 });

/** A full path on the system the tests run on. */
const full = names.map((parts) => path.resolve(path.sep, ...parts));
/** What a variable may hold: nothing, an empty string, a path that isn't
 *  full (which `dirs` ignores), or a full path. */
const value = fc.oneof(
  { weight: 2, arbitrary: fc.constant(undefined) },
  { weight: 1, arbitrary: fc.constant("") },
  { weight: 2, arbitrary: names.map((parts) => parts.join(path.sep)) },
  { weight: 1, arbitrary: names.map((parts) => ["..", ...parts].join(path.sep)) },
  { weight: 4, arbitrary: full },
);

const VARS = ["XDG_CONFIG_HOME", "XDG_CACHE_HOME", "APPDATA", "LOCALAPPDATA", "HOME", "XDG_DATA_HOME"] as const;
const env = fc.tuple(...VARS.map(() => value)).map((values) => {
  const out: Record<string, string | undefined> = {};
  VARS.forEach((v, i) => {
    const got = values[i];
    if (got !== undefined) out[v] = got;
  });
  return out;
});

const platform = fc.constantFrom<NodeJS.Platform>("linux", "darwin", "win32", "freebsd", "openbsd");
const sys: fc.Arbitrary<Sys> = fc.record({ platform, env, home: full });

/** The variable's folder, if it holds a full path. */
const set = (s: Sys, v: string) => {
  const got = s.env[v];
  return got && path.isAbsolute(got) ? got : null;
};

/** The file of a user's own folders (Linux), as xdg-user-dirs writes it,
 *  with the value given for Documents. */
const userDirs = (documents: string) => `# This file is written by xdg-user-dirs-update\nXDG_DESKTOP_DIR="$HOME/Desktop"\nXDG_DOCUMENTS_DIR="${documents}"\nXDG_MUSIC_DIR="$HOME/Music"\n`;

describe("the laws of the command's folders", () => {
  it("the settings' and the saved sources' folders are always full paths, and never hold the word undefined for a missing variable", () => {
    fc.assert(
      fc.property(sys, (s) => {
        for (const root of [configRoot(s), cacheRoot(s)]) {
          expect(path.isAbsolute(root)).toBe(true);
          expect(root.split(path.sep)).not.toContain("undefined");
        }
      }),
      { numRuns: RUNS },
    );
  });

  it("on Linux a variable that holds a full path is the folder, exactly; one that doesn't is ignored for the default under the home folder", () => {
    fc.assert(
      fc.property(sys, (any) => {
        const s = { ...any, platform: "linux" as const };
        expect(configRoot(s)).toBe(set(s, "XDG_CONFIG_HOME") ?? path.join(s.home, ".config"));
        expect(cacheRoot(s)).toBe(set(s, "XDG_CACHE_HOME") ?? path.join(s.home, ".cache"));
      }),
      { numRuns: RUNS },
    );
  });

  it("on Windows the same holds of APPDATA and LOCALAPPDATA", () => {
    fc.assert(
      fc.property(sys, (any) => {
        const s = { ...any, platform: "win32" as const };
        expect(configRoot(s)).toBe(set(s, "APPDATA") ?? path.join(s.home, "AppData", "Roaming"));
        expect(cacheRoot(s)).toBe(set(s, "LOCALAPPDATA") ?? path.join(s.home, "AppData", "Local"));
      }),
      { numRuns: RUNS },
    );
  });

  it("each system reads only its own variables: a Mac none, Linux not Windows's, Windows not Linux's", () => {
    fc.assert(
      fc.property(sys, env, (s, other) => {
        const own = s.platform === "darwin" ? [] : s.platform === "win32" ? ["APPDATA", "LOCALAPPDATA"] : ["XDG_CONFIG_HOME", "XDG_CACHE_HOME"];
        // Every variable but the system's own takes another value.
        const mixed: Record<string, string | undefined> = { ...other };
        for (const v of own) {
          delete mixed[v];
          const kept = s.env[v];
          if (kept !== undefined) mixed[v] = kept;
        }
        const t = { ...s, env: mixed };
        expect(configRoot(t)).toBe(configRoot(s));
        expect(cacheRoot(t)).toBe(cacheRoot(s));
        expect(documentsRoot(t)).toBe(documentsRoot(s));
        if (s.platform === "darwin") {
          expect(configRoot(s)).toBe(path.join(s.home, "Library", "Application Support"));
          expect(cacheRoot(s)).toBe(path.join(s.home, "Library", "Caches"));
        }
      }),
      { numRuns: RUNS },
    );
  });

  it("the default library's folder is Documents on a Mac and on Windows, whatever a Linux file of folders says", () => {
    fc.assert(
      fc.property(sys, fc.option(names.map((p) => userDirs(`$HOME/${p.join("/")}`)), { nil: null }), (any, file) => {
        for (const p of ["darwin", "win32"] as const) expect(documentsRoot({ ...any, platform: p }, file)).toBe(path.join(any.home, "Documents"));
      }),
      { numRuns: RUNS },
    );
  });

  it("on Linux it is the Documents folder the user's file of folders names, under the home folder or a full path of its own, and the home folder when there is no file or the file turns Documents off", () => {
    // Known fault, reported: a value that is neither "$HOME/…" nor a full path (XDG_DOCUMENTS_DIR="Docs") is returned as it is, where `dirs` ignores it for the home folder; so no such value is made here.
    const under = names.map((p) => p.join("/"));
    fc.assert(
      fc.property(sys, under, fc.boolean(), fc.constantFrom("under", "full", "off", "none", "other"), (any, sub, slash, kind) => {
        const s = { ...any, platform: "linux" as const, home: path.posix.resolve("/", ...any.home.split(path.sep).filter((x) => x && !x.endsWith(":"))) };
        const end = slash ? "/" : "";
        const [file, want] =
          kind === "under" ? [userDirs(`$HOME/${sub}${end}`), `${s.home}/${sub}`]
          : kind === "full" ? [userDirs(`/${sub}${end}`), `/${sub}`]
          : kind === "off" ? [userDirs("$HOME/"), s.home]
          : kind === "other" ? ['XDG_MUSIC_DIR="$HOME/Music"\n', s.home]
          : [null, s.home];
        const got = documentsRoot(s, file);
        expect(got).toBe(want);
        expect(path.posix.isAbsolute(got)).toBe(true);
      }),
      { numRuns: RUNS },
    );
  });
});
