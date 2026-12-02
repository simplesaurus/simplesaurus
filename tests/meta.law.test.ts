// Laws of the hidden blocks at the end of a file (src/format/meta.ts):
// what a document keeps that Markdown has no place for (a diagram's
// source, the page layout, the attachments, front matter while it is in
// the editor). Every save moves them to the end of the file, and every
// reader finds them again, so whatever is put in a block must come back
// as it went in, a save must change nothing a reader of the document
// sees, and saving twice must be saving once: otherwise a file would
// change each time it was opened. tests/meta.test.ts checks the files
// someone thought of; here fast-check makes the blocks and the documents
// (tests/gen/format.ts, tests/gen/markdown.ts).
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { LAYOUTS, META_KINDS, archiveBlock, attachmentsBlock, cleanMarkdown, forEditor, keepHere, keptHere, layoutBlock, metaBlocks, metaToEnd, notClaimsBlock, parseArchive, parseAttachments, parseLayout, parseMeta, parseNotClaims, readMeta, setMeta, splitFrontMatter, stripMeta, withoutFrontMatter, writeMeta } from "../src/format/meta";
import { MOVED_KINDS, bodyOf, frontMatter, headOf, hiddenBlock } from "./gen/format";
import { plainDoc, sharpDoc } from "./gen/markdown";
import { RUNS } from "./gen/runs";

const doc = fc.oneof(plainDoc, sharpDoc);

/** A document with hidden blocks wherever an older file or another editor
 *  could have left them: between its paragraphs, before them, at the end. */
const scattered = (kinds = MOVED_KINDS) =>
  fc.tuple(doc, fc.array(fc.tuple(hiddenBlock(kinds), fc.nat({ max: 12 })), { maxLength: 4 })).map(([text, placed]) => {
    const parts: (string | { block: string })[] = text.trimEnd().split("\n\n");
    for (const [b, at] of placed) parts.splice(at % (parts.length + 1), 0, { block: b.text });
    return {
      /** What a reader sees. */
      text,
      blocks: parts.flatMap((p) => (typeof p === "string" ? [] : [p.block])),
      md: parts.map((p) => (typeof p === "string" ? p : p.block)).join("\n\n") + "\n",
    };
  });

describe("the laws of a hidden block", () => {
  it("whatever its kind, its first line's words and its body, a block is read back as it was written", () => {
    fc.assert(
      fc.property(fc.constantFrom(...META_KINDS).chain((kind) => fc.tuple(fc.constant(kind), headOf(kind), bodyOf(kind))), ([kind, head, text]) => {
        const block = writeMeta(kind, head, text);
        expect(parseMeta(block)).toEqual({ kind, head, body: text.trimEnd() });
        // Nothing in it ends the comment early, and with no body it is one line.
        expect(block.indexOf("-->")).toBe(block.length - 3);
        expect(block.includes("\n")).toBe(text.trim() !== "");
      }),
      { numRuns: RUNS },
    );
  });

  it("the lists kept in blocks come back as they went in: archived copies, attachments, sentences that are not claims, the layout", () => {
    const url = fc.constantFrom("https://valkey.io/docs", "https://example.com/a?b=1&c=2", "https://日本.example/x", "https://web.archive.org/web/2026/https://valkey.io/docs");
    const attachment = fc.record({ path: fc.constantFrom("brief-3f9a1c2e.pdf", "notes 2.txt", "図.png").map((f) => `.attachments/${f}`), label: fc.constantFrom("Assignment brief", "brief", "Notes: week 2", "図"), brief: fc.boolean() });
    fc.assert(
      fc.property(fc.uniqueArray(fc.tuple(url, url), { selector: (p) => p[0], maxLength: 4 }), fc.array(attachment, { maxLength: 4 }), fc.uniqueArray(fc.stringMatching(/^[a-z0-9]{5}$/), { maxLength: 20 }), fc.constantFrom(...LAYOUTS.map((l) => l.id)), (copies, attachments, keys, layout) => {
        const read = (block: string | null) => (block === null ? undefined : (parseMeta(block) ?? undefined));
        expect([...parseArchive(read(archiveBlock(new Map(copies))))]).toEqual(copies);
        expect(parseAttachments(read(attachmentsBlock(attachments)))).toEqual(attachments);
        expect([...parseNotClaims(read(notClaimsBlock(keys)))]).toEqual(keys);
        expect(parseLayout(read(layoutBlock(layout)))).toBe(layout);
      }),
      { numRuns: RUNS },
    );
  });
});

describe("the laws of hidden blocks in a file", () => {
  it("every block is found, in order, wherever it is; without them the file is the text a reader sees", () => {
    fc.assert(
      fc.property(scattered(), ({ text, blocks, md }) => {
        expect(metaBlocks(md)).toEqual(blocks);
        expect(stripMeta(md)).toBe(text);
        expect(stripMeta(text)).toBe(text);
        // Markdown for other tools has none of them, and nothing else changed.
        expect(metaBlocks(cleanMarkdown(md))).toEqual([]);
      }),
      { numRuns: RUNS },
    );
  });

  it("a save moves every block to the end, in order, changing nothing a reader sees; saved again, the file is the same", () => {
    fc.assert(
      fc.property(scattered(), ({ text, blocks, md }) => {
        const saved = metaToEnd(md);
        expect(saved).toBe(blocks.length ? `${text.trimEnd()}\n\n${blocks.join("\n\n")}\n` : md);
        expect(stripMeta(saved)).toBe(text);
        expect(metaToEnd(saved)).toBe(saved);
      }),
      { numRuns: RUNS },
    );
  });

  it("setting a kind's block replaces every block of that kind and leaves the others and the text as they were; removing it leaves none; doing either twice is doing it once", () => {
    fc.assert(
      fc.property(scattered(), hiddenBlock(MOVED_KINDS), ({ text, blocks, md }, put) => {
        const others = blocks.filter((b) => parseMeta(b)?.kind !== put.kind);
        const set = setMeta(md, put.kind, put.text);
        expect(metaBlocks(set)).toEqual([...others, put.text]);
        expect(readMeta(set, put.kind)).toEqual([{ kind: put.kind, head: put.head, body: put.body.trimEnd() }]);
        expect(stripMeta(set)).toBe(text);
        expect(setMeta(set, put.kind, put.text)).toBe(set);
        const gone = setMeta(md, put.kind, null);
        expect(metaBlocks(gone)).toEqual(others);
        expect(stripMeta(gone)).toBe(text);
        expect(setMeta(gone, put.kind, null)).toBe(gone);
      }),
      { numRuns: RUNS },
    );
  });

  it("a document kept on this computer says so, synced again it doesn't, and its text is the same either way", () => {
    fc.assert(
      fc.property(scattered(), fc.boolean(), ({ text, md }, on) => {
        const kept = keepHere(md, on);
        expect(keptHere(kept)).toBe(on);
        expect(keepHere(kept, on)).toBe(kept);
        expect(stripMeta(kept)).toBe(text);
        expect(keptHere(keepHere(kept, !on))).toBe(!on);
      }),
      { numRuns: RUNS },
    );
  });
});

describe("the laws of front matter", () => {
  it("a file with front matter goes into the editor with it as a hidden block, and is saved as the file it was, byte for byte", () => {
    // (Kinds the editor leaves as they are: an old archive block and old charts are rewritten when a file is read.)
    const ending = fc.array(hiddenBlock(["layout", "attachments", "not-claims", "ai", "sync"]), { maxLength: 2 });
    fc.assert(
      fc.property(frontMatter, fc.nat({ max: 2 }), doc, ending, (front, blank, text, blocks) => {
        const rest = [text.trimEnd(), ...blocks.map((b) => b.text)].join("\n\n") + "\n";
        const file = `${front}\n${"\n".repeat(blank)}${rest}`;
        expect(splitFrontMatter(file).front).toBe(front);
        expect(withoutFrontMatter(file)).toBe(rest);
        const editing = forEditor(file);
        expect(splitFrontMatter(editing).front).toBe("");
        expect(readMeta(editing, "properties")).toEqual([{ kind: "properties", head: String(blank), body: front }]);
        expect(metaToEnd(editing)).toBe(file);
        // With no front matter the editor is given the file as it is.
        expect(forEditor(rest)).toBe(rest);
      }),
      { numRuns: RUNS },
    );
  });
});
