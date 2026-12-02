// Where the command looks for Simplesaurus's settings, its saved sources
// and the default library: the same folders the app uses, on each system.
//
// The app finds them with Rust's `dirs` crate (src-tauri/src/config.rs
// `config_file`, source_view.rs `saved_source`, library.rs
// `default_library`). These are that crate's rules, written out: the two
// must agree, or documents written by the command go to a library the app
// never shows. tests/cli-paths.test.ts has a case per system.

import path from "node:path";

export interface Sys {
  platform: NodeJS.Platform;
  env: Record<string, string | undefined>;
  home: string;
}

/** An environment variable that names a folder by its full path (`dirs`
 *  ignores one that doesn't). */
const folder = (s: Sys, name: string) => {
  const v = s.env[name];
  return v && path.isAbsolute(v) ? v : null;
};

/** `dirs::config_dir()`: where `simplesaurus/config.json` is. */
export function configRoot(s: Sys): string {
  if (s.platform === "darwin") return path.join(s.home, "Library", "Application Support");
  if (s.platform === "win32") return folder(s, "APPDATA") ?? path.join(s.home, "AppData", "Roaming");
  return folder(s, "XDG_CONFIG_HOME") ?? path.join(s.home, ".config");
}

/** `dirs::cache_dir()`: where `simplesaurus/sources/` is. */
export function cacheRoot(s: Sys): string {
  if (s.platform === "darwin") return path.join(s.home, "Library", "Caches");
  if (s.platform === "win32") return folder(s, "LOCALAPPDATA") ?? path.join(s.home, "AppData", "Local");
  return folder(s, "XDG_CACHE_HOME") ?? path.join(s.home, ".cache");
}

/** `dirs::document_dir()`, else the home folder: where the default library,
 *  `Simplesaurus`, goes. `userDirs` is the text of the XDG user-dirs file
 *  (Linux), if there is one. On Windows the Documents folder can be moved
 *  (to OneDrive, say) in a way only the system can say, so there this is a
 *  guess: the app writes the library's folder into its settings the first
 *  time it finds it, and the command reads that first. */
export function documentsRoot(s: Sys, userDirs: string | null = null): string {
  if (s.platform === "darwin" || s.platform === "win32") return path.join(s.home, "Documents");
  const m = userDirs === null ? null : /^XDG_DOCUMENTS_DIR="(.*)"$/m.exec(userDirs);
  // A value that is neither under $HOME nor a full path is ignored, as
  // `dirs` ignores it: taken as written it was a folder relative to
  // wherever the command happened to be run.
  const named = m?.[1];
  if (named !== undefined && /^(\$HOME(\/|$)|\/)/.test(named)) return named.replace(/^\$HOME/, s.home).replace(/\/$/, "") || s.home;
  return s.home;
}
