// Generated libraries, for laws about links between documents
// (cli/links.ts): a few documents in folders, with links between them in
// every form the app keeps working, and text that looks like a link where
// none is read. Also the steps that change a document's path, and how a
// link finds its document, written out from MAINTENANCE.md ("Links between
// documents") so the laws don't ask the code under test what it meant.
import fc from "fast-check";

export interface Doc {
  /** Its path from the library's folder: "work/plan.md". */
  id: string;
  /** Its paragraphs: a link in a sentence, or text that isn't a link. */
  parts: string[];
}

export type Step =
  | { do: "move"; doc: number; to: string }
  | { do: "folder"; from: number; to: string }
  | { do: "title"; doc: number; stem: string };

// ------------------------------------------------------------- paths

export const folderOf = (id: string) => (id.includes("/") ? id.slice(0, id.lastIndexOf("/")) : "");
export const stemOf = (id: string) => id.slice(id.lastIndexOf("/") + 1).replace(/\.md$/i, "");
const idOf = (folder: string, stem: string) => (folder ? `${folder}/${stem}.md` : `${stem}.md`);
const low = (s: string) => s.toLowerCase();

/** `to` as a path from `folder`. */
function relativeTo(folder: string, to: string): string {
  const a = folder ? folder.split("/") : [];
  const b = to.split("/");
  let same = 0;
  while (same < a.length && same < b.length - 1 && a[same] === b[same]) same++;
  return [...a.slice(same).map(() => ".."), ...b.slice(same)].join("/");
}

// ------------------------------------------------- how a link finds

/** The ways a link names its document: by file name, by its path from
 *  the library's folder (or the end of that path), or by a path from the
 *  linking document's folder. */
export type Way = "name" | "root" | "relative";

/** The document a link finds and the way it finds it, from a document in
 *  `folder`, in a library of these ids; null when it finds none, or isn't
 *  a link to a document. With `only`, the document it finds that way alone
 *  (what "the same link, found the same way" finds after a change). */
export function foundBy(link: string, folder: string, ids: string[], only?: Way): { id: string; way: Way } | null {
  const byName = (stem: string) => {
    const all = ids.filter((id) => low(stemOf(id)) === low(stem));
    if (all.length === 1) return all[0] ?? null;
    const here = all.filter((id) => low(folderOf(id)) === low(folder));
    return here.length === 1 ? (here[0] ?? null) : null;
  };
  const fromRoot = (p: string) => ids.find((id) => low(id) === low(`${p}.md`)) ?? null;
  const byEnd = (p: string) => {
    const all = ids.filter((id) => low(id).endsWith(low(`/${p}.md`)));
    return all.length === 1 ? (all[0] ?? null) : null;
  };
  const relative = (p: string) => {
    const at = folder ? folder.split("/") : [];
    for (const part of p.split("/")) {
      if (part === "" || part === ".") continue;
      if (part !== "..") at.push(part);
      else if (!at.length) return null;
      else at.pop();
    }
    return fromRoot(at.join("/"));
  };
  /** The first of these ways that finds a document (or the `only` one). */
  const first = (ways: [Way, () => string | null][]) => {
    for (const [way, find] of ways) {
      if (only && only !== way) continue;
      const id = find();
      if (id !== null) return { id, way };
    }
    return null;
  };

  const wiki = /^!?\[\[([^[\]|#]*)(?:#[^[\]|]*)?(?:\|[^[\]]*)?\]\]$/.exec(link);
  if (wiki) {
    const t = (wiki[1] ?? "").trim().replace(/\.md$/i, "");
    if (!t) return null;
    if (!t.includes("/")) return first([["name", () => byName(t)]]);
    if (t.startsWith("./") || t.startsWith("../")) return first([["relative", () => relative(t)]]);
    return first([["root", () => fromRoot(t) ?? byEnd(t)]]);
  }
  const md = /^!?\[[^[\]]*\]\((?:<([^<>]*)>|([^\s<>]+))(?: "[^"]*")?\)$/.exec(link);
  if (!md) return null;
  const dest = (md[1] ?? md[2] ?? "").replace(/#.*$/, "");
  let path: string;
  try {
    path = decodeURIComponent(dest);
  } catch {
    return null;
  }
  if (!/\.md$/i.test(path) || path.startsWith("/") || /^[a-z][a-z0-9+.-]*:/i.test(path)) return null;
  const p = path.replace(/\.md$/i, "");
  return first([["relative", () => relative(p)], p.includes("/") ? ["root", () => fromRoot(p)] : ["name", () => byName(p)]]);
}

/** The document a link finds. */
export const found = (link: string, folder: string, ids: string[]): string | null => foundBy(link, folder, ids)?.id ?? null;

/** Is there a document at the top of the library with the file name of
 *  another document? */
export const sharedAtTop = (ids: string[]): boolean => ids.some((id) => !folderOf(id) && ids.some((other) => other !== id && low(stemOf(other)) === low(stemOf(id))));

/** The sentence a link is written in, and the link in a paragraph (null:
 *  the paragraph isn't one of these sentences). */
export const sentence = (link: string) => `See ${link} for more.`;
export const linkIn = (part: string): string | null => /^See (.*) for more\.$/.exec(part)?.[1] ?? null;

// ------------------------------------------------------ writing links

type Form = "name" | "path" | "wiki-relative" | "relative" | "md-name" | "md-root";

interface Written {
  to: number;
  form: Form;
  embed: boolean;
  /** "#Heading" after the document's name. */
  heading: string;
  /** The words shown for a wikilink, or a Markdown link's title. */
  shown: string;
  /** ".md" on a wikilink. */
  ext: boolean;
  /** A Markdown link's path in <…>, or with %XX for more than it needs. */
  style: "plain" | "angle" | "percent";
  /** "./" before a relative path that doesn't need it. */
  dot: boolean;
  /** The name in capitals: names are found whatever their case. */
  upper: boolean;
}

/** A path as a Markdown link's destination. */
function destination(path: string, heading: string, style: Written["style"]): string {
  if (style === "angle") return `<${path}${heading}>`;
  let out = "";
  for (const c of path) out += /[ %()<>]/.test(c) || (style === "percent" && /[^\x00-\x7f]/.test(c)) ? encodeURIComponent(c).replace(/[()]/g, (x) => `%${x.charCodeAt(0).toString(16).toUpperCase()}`) : c;
  return out + heading;
}

function write(from: string, to: string, w: Written): string {
  const stem = w.upper ? stemOf(to).toUpperCase() : stemOf(to);
  const folder = folderOf(to);
  const bang = w.embed ? "!" : "";
  if (w.form === "name" || w.form === "path" || w.form === "wiki-relative") {
    const rel = relativeTo(folderOf(from), idOf(folder, stem)).replace(/\.md$/, "");
    const target = w.form === "name" ? stem : w.form === "path" ? idOf(folder, stem).replace(/\.md$/, "") : rel.startsWith("../") ? rel : `./${rel}`;
    return `${bang}[[${target}${w.ext ? ".md" : ""}${w.heading}${w.shown ? `|${w.shown}` : ""}]]`;
  }
  const rel = relativeTo(folderOf(from), idOf(folder, stem));
  const path = w.form === "md-name" ? `${stem}.md` : w.form === "md-root" ? idOf(folder, stem) : w.dot && !rel.startsWith("../") ? `./${rel}` : rel;
  return `${bang}[the ${w.shown || "document"}](${destination(path, w.heading, w.style)}${w.shown ? ` "${w.shown}"` : ""})`;
}

/** Text with a document's name in it that is not a link to it: code, a
 *  comment, the web, a figure, a picture. Relinking never changes these. */
const decoys = (stem: string) => [
  `\`[[${stem}]]\` is how a link is written.`,
  "```\n[[" + stem + "]] [x](" + stem + ".md)\n```",
  `<!-- [[${stem}]] and [x](${stem}.md) -->`,
  `[on the web](https://example.com/${stem}.md)`,
  `[[fig:${stem}]]`,
  `[from the top](/${stem}.md)`,
  `![a picture](${stem}.png)`,
  `Words about ${stem}, and nothing more.`,
];

// --------------------------------------------------------- libraries

const FOLDERS = ["", "", "work", "work/2024", "2024", "Notes", "my docs"];
const STEMS = ["plan", "Plan B", "notes", "index", "résumé", "a", "Q3 (draft)"];
/** Folders and names no generated library starts with. */
const NEW_FOLDERS = ["jobs", "old/work", "Team docs", "work/2025"];
const NEW_STEMS = ["roadmap", "The plan", "b"];

const written = (forms: Form[], plainOnly: boolean): fc.Arbitrary<Written> =>
  fc.record({
    to: fc.nat({ max: 20 }),
    form: fc.constantFrom(...forms),
    embed: fc.boolean(),
    heading: fc.constantFrom("", "", "#Costs", "#^block-1"),
    shown: fc.constantFrom("", "", "plan"),
    ext: plainOnly ? fc.constant(false) : fc.boolean(),
    style: plainOnly ? fc.constant("plain" as const) : fc.constantFrom("plain" as const, "plain" as const, "angle" as const, "percent" as const),
    dot: plainOnly ? fc.constant(false) : fc.boolean(),
    upper: plainOnly ? fc.constant(false) : fc.boolean(),
  });

const part = (forms: Form[], plainOnly: boolean) =>
  fc.oneof({ weight: 4, arbitrary: written(forms, plainOnly) }, { weight: 1, arbitrary: fc.record({ decoy: fc.nat({ max: 7 }), of: fc.nat({ max: 20 }) }) });

const place = fc.record({ folder: fc.constantFrom(...FOLDERS), stem: fc.constantFrom(...STEMS) });

function library(forms: Form[], plainOnly: boolean, oneName: boolean): fc.Arbitrary<Doc[]> {
  // No two documents with one path (whatever its case); for `oneName`, no
  // two with one file name either.
  const places = fc.uniqueArray(place, { minLength: 2, maxLength: 5, selector: (p) => (oneName ? low(p.stem) : low(idOf(p.folder, p.stem))) });
  return fc.tuple(places, fc.array(fc.array(part(forms, plainOnly), { maxLength: 4 }), { minLength: 5, maxLength: 5 })).map(([at, parts]) => {
    const ids = at.map((p) => idOf(p.folder, p.stem));
    return ids.map((id, i) => ({
      id,
      parts: (parts[i] ?? []).map((p) => {
        if ("decoy" in p) return decoys(stemOf(ids[p.of % ids.length] ?? id))[p.decoy] ?? "";
        return sentence(write(id, ids[p.to % ids.length] ?? id, p));
      }),
    }));
  });
}

/** A library with links in every form, and names that may be shared. */
export const anyLibrary = library(["name", "path", "wiki-relative", "relative", "md-name", "md-root"], false, false);

/** The same without Markdown links by a path from the library's folder
 *  ("[x](work/plan.md)" in a document that is itself in a folder). */
export const libraryWithoutRootPaths = library(["name", "path", "wiki-relative", "relative", "md-name"], false, false);

/** A library whose links are written the way relinking writes them: a
 *  bare name where every name is one document's, or the shortest relative
 *  path. Only these come back the same from a move there and back. */
export const settledLibrary = library(["name", "relative"], true, true);

export const step: fc.Arbitrary<Step> = fc.oneof(
  { weight: 3, arbitrary: fc.record({ do: fc.constant("move" as const), doc: fc.nat({ max: 20 }), to: fc.constantFrom(...FOLDERS, ...NEW_FOLDERS) }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant("folder" as const), from: fc.nat({ max: 20 }), to: fc.constantFrom(...NEW_FOLDERS, "Notes", "work") }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant("title" as const), doc: fc.nat({ max: 20 }), stem: fc.constantFrom(...NEW_STEMS, ...STEMS) }) },
);

/** A step whose names are new to every library (so it can be undone). */
export const freshStep: fc.Arbitrary<Step> = fc.oneof(
  fc.record({ do: fc.constant("move" as const), doc: fc.nat({ max: 20 }), to: fc.constantFrom(...FOLDERS, ...NEW_FOLDERS) }),
  fc.record({ do: fc.constant("folder" as const), from: fc.nat({ max: 20 }), to: fc.constantFrom(...NEW_FOLDERS) }),
  fc.record({ do: fc.constant("title" as const), doc: fc.nat({ max: 20 }), stem: fc.constantFrom(...NEW_STEMS) }),
);

/** Every folder that holds a document, or a folder that does. */
function folders(ids: string[]): string[] {
  const out = new Set<string>();
  for (const id of ids) for (let f = folderOf(id); f; f = folderOf(f)) out.add(f);
  return [...out].sort();
}

/**
 * The paths a step changes (old -> new), or null when it can't be made in
 * this library: nothing would move, two documents would have one path, or
 * a folder would be renamed to one that is there (or into itself).
 */
export function movesOf(ids: string[], s: Step): Map<string, string> | null {
  const moves = new Map<string, string>();
  if (s.do === "folder") {
    const all = folders(ids);
    const from = all[s.from % (all.length || 1)];
    if (!from || all.some((f) => low(f) === low(s.to)) || low(`${s.to}/`).startsWith(low(`${from}/`))) return null;
    for (const id of ids) if (id.startsWith(`${from}/`)) moves.set(id, `${s.to}/${id.slice(from.length + 1)}`);
  } else {
    const id = ids[s.doc % ids.length];
    if (!id) return null;
    moves.set(id, s.do === "move" ? idOf(s.to, stemOf(id)) : idOf(folderOf(id), s.stem));
  }
  const after = ids.map((id) => moves.get(id) ?? id);
  const changed = [...moves].some(([a, b]) => a !== b);
  return changed && new Set(after.map(low)).size === after.length ? moves : null;
}
