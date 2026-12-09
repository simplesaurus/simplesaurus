// The add-on list: one JSON file in a GitHub repository Simplesaurus keeps
// (addon_packages.rs `CATALOGUE`). An add-on's author builds a .zip of its
// folder (bundled, so it needs nothing installed), attaches it to a GitHub
// release of their own repository, and adds it to the list by a pull request,
// which is looked at before it is merged. The list pins each package by
// SHA-256, so a release's file changed afterwards isn't installed.
//
//   { "addons": [ {
//       "id": "gantt", "name": "Gantt charts", "version": "1.0.0",
//       "description": "…", "author": "…",
//       "source": "https://github.com/someone/simplesaurus-gantt",
//       "package": "https://github.com/someone/simplesaurus-gantt/releases/download/v1.0.0/gantt-1.0.0.zip",
//       "sha256": "…64 hex…"
//   } ] }

export interface Listed {
  id: string;
  name: string;
  version: string;
  description: string;
  author: string;
  source: string;
  package: string;
  sha256: string;
}

const ID = /^[a-z][a-z0-9-]{0,39}$/;
const HEX = /^[0-9a-f]{64}$/i;
const https = (s: unknown): s is string => {
  if (typeof s !== "string") return false;
  try {
    return new URL(s).protocol === "https:";
  } catch {
    return false;
  }
};
const text = (s: unknown, max: number) => (typeof s === "string" ? s.trim().slice(0, max) : "");

/** The list's add-ons that are well formed (one that isn't is left out, so
 *  one mistake doesn't empty the list), each id once. */
export function parseCatalogue(json: string): Listed[] {
  let v: unknown;
  try {
    v = JSON.parse(json);
  } catch {
    throw new Error("the add-on list isn't JSON");
  }
  const list = (v as { addons?: unknown } | null)?.addons;
  if (!Array.isArray(list)) throw new Error("the add-on list has no addons");
  const seen = new Set<string>();
  const out: Listed[] = [];
  for (const raw of list) {
    const o = (typeof raw === "object" && raw !== null ? raw : {}) as Record<string, unknown>;
    const id = text(o.id, 40);
    if (!ID.test(id) || seen.has(id) || !https(o.package) || !https(o.source) || typeof o.sha256 !== "string" || !HEX.test(o.sha256)) continue;
    const name = text(o.name, 60);
    const version = text(o.version, 30);
    if (!name || !version) continue;
    seen.add(id);
    out.push({ id, name, version, description: text(o.description, 300), author: text(o.author, 80), source: o.source as string, package: o.package as string, sha256: o.sha256.toLowerCase() });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Whether version `a` is newer than `b` (numbers compared in turn; a
 *  version with a "-" part is older than the same without). */
export function newer(a: string, b: string): boolean {
  const parse = (v: string) => {
    const [main = "", pre] = v.split("-", 2);
    return { nums: main.split(".").map((n) => Number.parseInt(n, 10) || 0), pre: pre ?? null };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d) return d > 0;
  }
  if (x.pre === null) return y.pre !== null;
  return y.pre !== null && x.pre > y.pre;
}
