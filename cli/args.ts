// The command's options, and which of them were looked at: one nothing asked
// for did nothing, and an agent that isn't told takes what it was given for
// what it asked for ("list --folder Wiki" once listed the whole library).

/** The options given, noting each as it is looked at. */
export class Flags extends Map<string, string | true> {
  private readonly seen = new Set<string>();
  override get(k: string) {
    this.seen.add(k);
    return super.get(k);
  }
  override has(k: string) {
    this.seen.add(k);
    return super.has(k);
  }
  /** Those given that nothing has looked at. (--help is always answered.) */
  unused(): string[] {
    return [...this.keys()].filter((k) => k !== "help" && !this.seen.has(k));
  }
}

/** The options of the commands that only look, where a wrong one is refused
 *  before anything is printed. (Any other command says afterwards that an
 *  option did nothing: `Flags.unused`.) */
export const TAKES: Record<string, string[]> = {
  path: [],
  list: ["templates", "json", "folder", "not-folder", "sort", "limit", "page"],
  search: ["json", "folder", "not-folder", "sort", "limit", "page", "whole-words"],
  folders: ["depth", "json"],
  read: [],
  outline: [],
};

/** What is wrong with the options given to `cmd`, or null. */
export function wrongFlags(cmd: string, given: string[]): string | null {
  const takes = TAKES[cmd];
  const wrong = takes ? given.filter((k) => !takes.includes(k)) : [];
  if (!takes || !wrong.length) return null;
  const all = (ks: string[]) => ks.map((k) => `--${k}`).join(", ");
  return `simplesaurus ${cmd} doesn't take ${all(wrong)} (${takes.length ? `it takes ${all(takes)}` : "it takes no options"})`;
}

/** The part of the help that is about `cmd`: each of its lines, with what is
 *  indented under it. */
export function helpFor(help: string, cmd: string): string {
  const out: string[] = [];
  let on = false;
  for (const line of help.split("\n")) {
    const own = /^ {2}simplesaurus ([a-z-]+)/.exec(line);
    if (own) on = own[1] === cmd;
    else if (!/^ {3,}\S/.test(line)) on = false;
    if (on) out.push(line);
  }
  return out.length ? out.join("\n") + "\n" : "";
}

/** One page of `all`: `limit` of them (0: all), from page 1. */
export const pageOf = <T>(all: T[], limit: number, page: number): T[] => (limit ? all.slice((page - 1) * limit, page * limit) : all);
