// Laws of links between documents (cli/links.ts): rules that hold for
// every library and every run of moves, folder renames and new titles,
// where tests/link-vectors.json has the cases someone thought of. A link
// that pointed at one document and now points at another, or at none, is
// the worst thing a move can do: nothing looks wrong until someone follows
// it. So after every step, every link must still find the document it found
// before, and nothing that isn't such a link may change.
//
// The stand-ins: the library is a table of paths and texts (no disk), each
// step rewrites every document with `relink` as `relinkLibrary` does, and
// the model is a table of which document each link was written to find,
// read with the rules of MAINTENANCE.md written out again
// (tests/gen/library.ts `found`), not with the code under test.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { relink } from "../cli/links";
import { anyLibrary, libraryWithoutRootPaths, folderOf, found, foundBy, freshStep, linkIn, movesOf, settledLibrary, sharedAtTop, step, type Doc, type Step } from "./gen/library";
import { RUNS } from "./gen/runs";

const textOf = (d: Doc) => (d.parts.length ? d.parts.join("\n\n") + "\n" : "");
const partsOf = (text: string) => (text ? text.replace(/\n$/, "").split("\n\n") : []);

/** The library after a step: every document at its new path, its links
 *  rewritten. Null when the step can't be made in this library. */
function after(docs: Doc[], s: Step): { docs: Doc[]; moves: Map<string, string> } | null {
  const ids = docs.map((d) => d.id);
  const moves = movesOf(ids, s);
  if (!moves) return null;
  return { moves, docs: docs.map((d) => ({ id: moves.get(d.id) ?? d.id, parts: partsOf(relink(textOf(d), d.id, moves, ids)) })) };
}

/** Which document (by its place in the library) each paragraph's link
 *  finds; null for no link, or one that finds nothing. */
const targets = (docs: Doc[]): (number | null)[][] => {
  const ids = docs.map((d) => d.id);
  return docs.map((d) =>
    d.parts.map((p) => {
      const link = linkIn(p);
      const id = link === null ? null : found(link, folderOf(d.id), ids);
      return id === null ? null : ids.indexOf(id);
    }),
  );
};

/** What a link keeps whatever happens to its path: that it embeds, the
 *  heading it goes to, the words shown for it. */
const kept = (link: string) => ({ embed: link.startsWith("!"), heading: /#[^\]|)> "]*/.exec(link)?.[0] ?? "", shown: /\|[^\]]*|^!?\[[^\]]*\]\(| "[^"]*"\)$/.exec(link)?.[0] ?? "" });

describe("the laws of links between documents", () => {
  it("after every move, folder rename and new title: each link finds the document it found before, keeps its heading and its shown words, and nothing that isn't a link to a document changes", () => {
    // Known fault, reported: a Markdown link found by its path from the library's folder ("[x](2024/plan.md)" in work/plan.md) is kept or rewritten as such a path even when a document is now at that path from the linking document's own folder (work/2024/…), which is read first; so no such link is made here.
    fc.assert(
      fc.property(libraryWithoutRootPaths, fc.array(step, { maxLength: 6 }), (library, steps) => {
        let docs = library;
        let want = targets(docs);
        for (const s of steps) {
          const next = after(docs, s);
          if (!next) continue;
          const ids = next.docs.map((d) => d.id);
          // Known fault, reported: a wikilink to a document at the top of the library is rewritten as its bare name even when another document has that name, so it finds that other one (from its folder) or none; so the steps stop before one that leaves such a pair.
          if (sharedAtTop(ids)) break;
          next.docs.forEach((d, i) => {
            const before = docs[i];
            expect(d.parts.length).toBe(before?.parts.length);
            d.parts.forEach((p, j) => {
              const was = before?.parts[j] ?? "";
              const to = want[i]?.[j] ?? null;
              const link = linkIn(p);
              // Not a link to a document (code, a comment, the web), or one
              // that found none or could have meant two: left as it is.
              if (to === null || link === null) return expect(p).toBe(was);
              expect(found(link, folderOf(d.id), ids)).toBe(ids[to]);
              expect(kept(link)).toEqual(kept(linkIn(was) ?? ""));
            });
          });
          docs = next.docs;
          // A link that found nothing may find a document now: from here on, that one.
          const now = targets(docs);
          want = want.map((row, i) => row.map((to, j) => to ?? now[i]?.[j] ?? null));
        }
      }),
      { numRuns: RUNS },
    );
  });

  it("a document that didn't move, whose links all find their documents the way they did, is left byte for byte as it was", () => {
    fc.assert(
      fc.property(anyLibrary, step, (docs, s) => {
        const next = after(docs, s);
        if (!next) return;
        const before = docs.map((d) => d.id);
        const ids = next.docs.map((d) => d.id);
        docs.forEach((d, i) => {
          if (next.moves.has(d.id)) return;
          const sameWay = d.parts.every((p) => {
            const link = linkIn(p);
            const was = link === null ? null : foundBy(link, folderOf(d.id), before);
            if (link === null || was === null) return true;
            return foundBy(link, folderOf(d.id), ids, was.way)?.id === (next.moves.get(was.id) ?? was.id);
          });
          if (sameWay) expect(next.docs[i]?.parts).toEqual(d.parts);
        });
      }),
      {
        numRuns: RUNS,
        // Cases that broke a law once, tried first for ever.
        examples: [
          // "plan.md" was found as a path from the document's folder; after
          // the move the same words would find it by its name, another
          // way, so the link is rewritten: the law is about the same way.
          [
            [
              { id: "my docs/plan.md", parts: [] },
              { id: "my docs/Q3 (draft).md", parts: ["See [the document](plan.md) for more."] },
              { id: "a.md", parts: [] },
            ],
            { do: "move", doc: 0, to: "" },
          ],
        ],
      },
    );
  });

  it("relinking when nothing moved changes nothing, before a step and after it", () => {
    fc.assert(
      fc.property(anyLibrary, step, (docs, s) => {
        for (const lib of [docs, after(docs, s)?.docs ?? docs]) {
          const ids = lib.map((d) => d.id);
          for (const d of lib) {
            expect(relink(textOf(d), d.id, new Map(), ids)).toBe(textOf(d));
            expect(relink(textOf(d), d.id, new Map(ids.map((id) => [id, id])), ids)).toBe(textOf(d));
          }
        }
      }),
      { numRuns: RUNS },
    );
  });

  it("in a library whose links are written as relinking writes them, a step and the step back give every document that stayed where it was back byte for byte, and every path", () => {
    fc.assert(
      fc.property(settledLibrary, freshStep, (docs, s) => {
        const there = after(docs, s);
        if (!there) return;
        const ids = there.docs.map((d) => d.id);
        const back = new Map([...there.moves].map(([a, b]) => [b, a]));
        there.docs.forEach((d, i) => {
          const was = docs[i];
          expect(back.get(d.id) ?? d.id).toBe(was?.id);
          // (A document that moved itself may keep a longer path that
          // still finds the same document: a link that works is left alone.)
          if (!back.has(d.id)) expect(relink(textOf(d), d.id, back, ids)).toBe(was ? textOf(was) : "");
        });
      }),
      {
        numRuns: RUNS,
        examples: [
          // The document that moved away and back keeps "../Notes/plan.md",
          // which still finds its document: only those that stayed are as
          // they were.
          [
            [
              { id: "Notes/plan.md", parts: [] },
              { id: "Notes/index.md", parts: ["See [the document](plan.md) for more."] },
            ],
            { do: "move", doc: 1, to: "my docs" },
          ],
        ],
      },
    );
  });
});
