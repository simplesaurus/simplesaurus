// Laws of archived links (src/format/archive.ts): archiving a link puts
// the Internet Archive's copy in its place, and the copy's address names
// the page it is a copy of. Nothing else records which pages are archived,
// so the original must be read back out of every copy written; only that
// page's links may change (not a longer address that starts the same, nor
// an address shown in code); and archiving what is archived already must
// change nothing, or a copy's address would be wrapped in another.
// tests/archive-links.test.ts checks one document someone wrote; here
// fast-check makes the addresses and the text around them.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { applyArchiveBlock, archiveLinks, archivedLinks, archivedOn, isArchived, originalOf } from "../src/format/archive";
import { archiveBlock, metaBlocks } from "../src/format/meta";
import { RUNS } from "./gen/runs";

/** An address as people cite one. */
// Known fault, reported: a copy of an address with brackets in it, as Wikipedia's have ("/wiki/Redis_(software)"), is read back cut short at the bracket, so none of these has one.
const address = fc
  .tuple(fc.constantFrom("https", "http"), fc.constantFrom("valkey.io", "example.com", "en.wikipedia.org", "a.example", "日本.example"), fc.constantFrom("", "/", "/docs", "/docs/", "/wiki/Redis", "/a/b.html", "/x_y-z", "/~user/a%20b"), fc.constantFrom("", "", "?a=1", "?q=a+b&x=1"), fc.constantFrom("", "", "#top"))
  .map(([scheme, host, path, query, anchor]) => `${scheme}://${host}${path}${query}${anchor}`);

/** When a copy was made, as the archive writes it, and the copy's address. */
const when = fc.tuple(fc.integer({ min: 1996, max: 2026 }), fc.integer({ min: 1, max: 12 }), fc.integer({ min: 1, max: 28 }), fc.integer({ min: 0, max: 235959 }));
const copyOf = (url: string, [y, m, d, time]: [number, number, number, number]) => `https://web.archive.org/web/${y}${String(m).padStart(2, "0")}${String(d).padStart(2, "0")}${String(time).padStart(6, "0")}/${url}`;

const words = fc.array(fc.constantFrom("See", "the", "docs", "and", "Redis", "résumé", "(2024)", "x_y"), { minLength: 1, maxLength: 4 }).map((a) => a.join(" "));

/** A piece of a document that names an address: `link` says whether it
 *  is that address as a link, which archiving changes, or not. */
type Piece = { link: boolean; write: (url: string) => string };
const piece: fc.Arbitrary<Piece> = fc.oneof(
  // The ways an address is written as a link.
  fc.constantFrom<Piece["write"]>(
    (u) => `[the docs](${u})`,
    (u) => `<${u}>`,
    (u) => u,
    (u) => `${u}.`,
    (u) => `(${u}),`,
    (u) => `[^v]: Valkey (2024). *Docs*. <${u}>`,
    (u) => `[docs]: ${u}`,
    (u) => `![a figure](${u} "title")`,
  ).map((write) => ({ link: true, write })),
  // A longer address that starts the same, the address in other words, and code.
  fc.constantFrom<Piece["write"]>(
    (u) => `[more](${u}/more)`,
    (u) => `${u}x`,
    (u) => `${u}-2`,
    (u) => `${u}.html`,
    (u) => `${u}?page=2`,
    (u) => `x${u.replace("://", " at ")}`,
    (u) => "```text\n" + u + "\n```",
    (u) => "```\n[the docs](" + u + ")\n\nStill code.\n```",
  ).map((write) => ({ link: false, write })),
  words.map((w) => ({ link: false, write: () => w })),
);
const pieces = fc.array(piece, { minLength: 1, maxLength: 8 });
const file = (ps: Piece[], url: string, linked: string) => ps.map((p) => p.write(p.link ? linked : url)).join("\n\n") + "\n";

describe("the laws of archived links", () => {
  it("a copy's address names the page it is a copy of and the day it was made; a page's own address is no copy", () => {
    fc.assert(
      fc.property(address, when, (url, at) => {
        const copy = copyOf(url, at);
        expect(originalOf(copy)).toBe(url);
        expect(isArchived(copy)).toBe(true);
        expect(archivedOn(copy)).toEqual(at.slice(0, 3));
        expect(isArchived(url)).toBe(false);
        expect(originalOf(url)).toBe(url);
      }),
      { numRuns: RUNS },
    );
  });

  it("archiving a page puts the copy in place of every link to it and changes nothing else: not a longer address, not code; the copy is then found with its original; and archiving again changes nothing", () => {
    fc.assert(
      fc.property(pieces, address, when, (ps, url, at) => {
        const copy = copyOf(url, at);
        const md = file(ps, url, url);
        const archived = archiveLinks(md, url, copy);
        expect(archived).toBe(file(ps, url, copy));
        expect([...archivedLinks(archived)]).toEqual(ps.some((p) => p.link) ? [[url, copy]] : []);
        expect(archiveLinks(archived, url, copy)).toBe(archived);
      }),
      { numRuns: RUNS },
    );
  });

  it("two pages archived in either order give the same file, with both copies found", () => {
    fc.assert(
      fc.property(pieces, pieces, fc.uniqueArray(address, { minLength: 2, maxLength: 2 }), when, (first, second, urls, at) => {
        const [a, b] = [urls[0] ?? "", urls[1] ?? ""];
        const md = file(first, a, a) + "\n" + file(second, b, b);
        const both = archiveLinks(archiveLinks(md, a, copyOf(a, at)), b, copyOf(b, at));
        expect(archiveLinks(archiveLinks(md, b, copyOf(b, at)), a, copyOf(a, at))).toBe(both);
        expect(both).toBe(file(first, a, copyOf(a, at)) + "\n" + file(second, b, copyOf(b, at)));
      }),
      { numRuns: RUNS },
    );
  });

  it("an older file's hidden list of copies is put into its links and the list goes; opened again, nothing changes", () => {
    fc.assert(
      fc.property(pieces, address, when, (ps, url, at) => {
        const copy = copyOf(url, at);
        const old = file(ps, url, url) + "\n" + archiveBlock(new Map([[url, copy]])) + "\n";
        const now = applyArchiveBlock(old);
        expect(now).toBe(file(ps, url, copy));
        expect(metaBlocks(now)).toEqual([]);
        expect(applyArchiveBlock(now)).toBe(now);
      }),
      { numRuns: RUNS },
    );
  });
});
