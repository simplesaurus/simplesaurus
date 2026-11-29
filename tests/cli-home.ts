// A home folder for the `simplesaurus` command in a test: the environment
// to run it with, and where it will look for its settings there, on
// whichever system the tests run (cli/paths.ts has the rule per system).
import path from "node:path";
import { cacheRoot, configRoot } from "../cli/paths";

export function homeFor(home: string) {
  const env: Record<string, string | undefined> = {
    ...process.env,
    HOME: home,
    USERPROFILE: home,
    XDG_CONFIG_HOME: path.join(home, "config"),
    XDG_CACHE_HOME: path.join(home, "cache"),
    APPDATA: path.join(home, "AppData", "Roaming"),
    LOCALAPPDATA: path.join(home, "AppData", "Local"),
  };
  // Not as written by Claude Code (these tests may run under it): a test
  // that wants a session sets one (cli-ai-use.test.ts).
  for (const k of Object.keys(env)) if (k.startsWith("CLAUDE_CODE_")) delete env[k];
  const sys = { platform: process.platform, env, home };
  return { env, config: path.join(configRoot(sys), "simplesaurus"), cache: path.join(cacheRoot(sys), "simplesaurus") };
}
