// Archived copies in the links themselves (src/format/archive.ts).
import { describe, expect, it } from "vitest";
import { applyArchiveBlock, archiveLinks, archivedLinks, originalOf } from "../src/format/archive";
import { sourceIdentity } from "../src/citestyle";
import { archiveMap, checkDocument, setArchive } from "../cli/core";

const COPY = "https://web.archive.org/web/20261116093000/https://valkey.io/docs";

describe("an archived copy", () => {
  it("names the page it is a copy of", () => {
    expect(originalOf(COPY)).toBe("https://valkey.io/docs");
    expect(originalOf("https://web.archive.org/web/2026id_/http:/x.io/a.png")).toBe("http://x.io/a.png");
    expect(originalOf("https://valkey.io")).toBe("https://valkey.io");
    // The same source either way, for duplicates and citing a page again.
    expect(sourceIdentity(COPY)).toBe(sourceIdentity("https://valkey.io/docs/"));
  });
});

describe("archiving a link", () => {
  const MD = "# T\n\nSee [the docs](https://valkey.io/docs) and https://valkey.io/docs.\n\nNot [this](https://valkey.io/docs/more) or https://valkey.io/docsx.\n\n```text\nhttps://valkey.io/docs\n```\n\n[^v]: Valkey (2024). *Docs*. <https://valkey.io/docs>\n";

  it("puts the copy in its place: links, bare addresses, entries; not longer addresses or code", () => {
    const out = archiveLinks(MD, "https://valkey.io/docs", COPY);
    expect(out).toContain(`See [the docs](${COPY}) and ${COPY}.`);
    expect(out).toContain("Not [this](https://valkey.io/docs/more) or https://valkey.io/docsx.");
    expect(out).toContain("```text\nhttps://valkey.io/docs\n```");
    expect(out).toContain(`<${COPY}>`);
    // Done twice, the copy isn't archived again.
    expect(archiveLinks(out, "https://valkey.io/docs", COPY)).toBe(out);
    expect([...archivedLinks(out)]).toEqual([["https://valkey.io/docs", COPY]]);
  });

  it("from the command: nothing hidden, and the copy listed", () => {
    const out = setArchive(MD, "https://valkey.io/docs", COPY);
    expect(out).not.toContain("simplesaurus:archive");
    expect([...archiveMap(out)]).toEqual([["https://valkey.io/docs", COPY]]);
    // The entry and a new citation of the page are one source, not two.
    expect(checkDocument(out).filter((p) => p.kind === "duplicate citation")).toEqual([]);
  });
});

describe("a file with the old hidden block", () => {
  it("has its copies put in its links, and the block goes", () => {
    const old = `# T\n\nSee [the docs](https://valkey.io/docs).\n\n<!-- simplesaurus:archive\nhttps://valkey.io/docs ${COPY}\nhttps://gone.example ${COPY.replace("valkey.io/docs", "gone.example")}\n-->\n`;
    expect(applyArchiveBlock(old)).toBe(`# T\n\nSee [the docs](${COPY}).\n`);
  });
});
