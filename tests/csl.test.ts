// Citations and sources as data (src/format/csl.ts), and what is kept of a
// source beyond its entry (src/format/source-details.ts).
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { entryMarkdown, type Citation } from "../src/citestyle";
import { bibtex, citeKeys, cslItem, dateParts, pandocCitations } from "../src/format/csl";
import { keepSourceDetails, readEntry, sourceDetails, sourceOf } from "../src/format/source-details";
import { cleanMarkdown, metaToEnd, readMeta } from "../src/format/meta";
import { exportMarkdown, exportSources, keepFrontMatter } from "../cli/core";
import { compatFor } from "../src/format/targets";
import { RUNS } from "./gen/runs";

const PAPER: Citation = {
  title: "Patterns of caching",
  authors: ["Lovelace, Ada", "Babbage, Charles"],
  container: "Journal of Engines",
  publisher: "Engine Press",
  date: "2024-03-01",
  url: "https://doi.org/10.1000/xyz",
  doi: "10.1000/xyz",
  type: "journalArticle",
  volume: "3",
  issue: "2",
  pages: "10–19",
  source: "citoid",
};
const entry = (c: Citation) => entryMarkdown({ ...c, accessed: "18 Nov 2026" });
const doc = (body: string, ...entries: string[]) => `# T\n\n${body}\n\n${entries.join("\n\n")}\n`;

describe("what is kept of a source", () => {
  it("comes back whole for the entry it was looked up for, and isn't in an export", () => {
    const md = keepSourceDetails(doc("A claim[^a].", `[^a]: ${entry(PAPER)}`), PAPER);
    const kept = sourceDetails(readMeta(md, "sources"));
    expect(sourceOf(entry(PAPER), kept)).toMatchObject({ authors: PAPER.authors, date: "2024-03-01", volume: "3", pages: "10–19", accessed: "18 Nov 2026" });
    expect(cleanMarkdown(md)).not.toContain("simplesaurus");
    expect(metaToEnd(md)).toBe(md);
    // Again: the same line, not a second one.
    expect(keepSourceDetails(md, PAPER)).toBe(md);
  });

  it("the entry has the last word where the writer changed it", () => {
    const changed = entry(PAPER).replace("Patterns of caching", "Caching, revised").replace("(2024)", "(2025)");
    const s = sourceOf(changed, [PAPER]);
    expect(s).toMatchObject({ title: "Caching, revised", date: "2025", authors: PAPER.authors, volume: "3" });
    expect(sourceOf(entry(PAPER).replace("Lovelace, A., & Babbage, C.", "Hopper, G."), [PAPER]).authors).toEqual(["Hopper, G."]);
    // An entry for another address is another source.
    expect(sourceOf(entry(PAPER).replace("xyz", "abc"), [PAPER]).volume).toBeUndefined();
  });

  it("isn't kept for an internal record, a page nothing was found for, or a source with no entry; and one whose entry is gone goes", () => {
    const md = doc("A claim[^a].", `[^a]: ${entry(PAPER)}`);
    expect(keepSourceDetails(md, { ...PAPER, kind: "Jira issue" })).toBe(md);
    expect(keepSourceDetails(md, { ...PAPER, source: "none" })).toBe(md);
    expect(keepSourceDetails(md, { ...PAPER, doi: "10.1000/other" })).toBe(md);
    const kept = keepSourceDetails(md, PAPER);
    const other: Citation = { ...PAPER, title: "Other", doi: "10.1000/other" };
    const now = keepSourceDetails(kept.replace(/\[\^a\]: .*/, `[^b]: ${entry(other)}`), other);
    expect(sourceDetails(readMeta(now, "sources")).map((c) => c.title)).toEqual(["Other"]);
  });

  it("stays when a command writes the document's text anew", () => {
    const old = keepSourceDetails(doc("A claim[^a].", `[^a]: ${entry(PAPER)}`), PAPER);
    expect(readMeta(keepFrontMatter(old, doc("New words[^a].", `[^a]: ${entry(PAPER)}`)), "sources")).toEqual(readMeta(old, "sources"));
  });

  it("an entry written by hand still gives its author, year and title", () => {
    expect(readEntry("Linux Foundation, 2024. Valkey in production. https://valkey.io/x")).toMatchObject({ authors: ["Linux Foundation"], date: "2024", title: "Valkey in production", url: "https://valkey.io/x" });
    expect(readEntry("Smith, J. (2020). *A book*. Penguin.")).toMatchObject({ authors: ["Smith"], date: "2020", title: "A book" });
  });
});

describe("sources as data", () => {
  it("dates are read in the forms sources give them", () => {
    const read = (s: string) => dateParts(s)?.["date-parts"][0];
    expect(["2024", "2024-03-01", "2017/06/12", "1 March 2024", "March 2024", "18 Nov 2026", "Mar 5, 2021", "2024-13-40"].map(read)).toEqual([[2024], [2024, 3, 1], [2017, 6, 12], [2024, 3, 1], [2024, 3], [2026, 11, 18], [2021, 3, 5], [2024]]);
    expect(dateParts("n.d.")).toBeNull();
  });

  it("a paper as CSL JSON and as BibTeX", () => {
    const item = cslItem("lovelace", PAPER);
    expect(item).toEqual({ id: "lovelace", type: "article-journal", title: "Patterns of caching", author: [{ family: "Lovelace", given: "Ada" }, { family: "Babbage", given: "Charles" }], issued: { "date-parts": [[2024, 3, 1]] }, "container-title": "Journal of Engines", publisher: "Engine Press", volume: "3", issue: "2", page: "10-19", DOI: "10.1000/xyz" });
    const bib = bibtex([item]);
    expect(bib).toContain("@article{lovelace,\n  author = {Lovelace, Ada and Babbage, Charles},\n  title = {Patterns of caching},\n  journal = {Journal of Engines},");
    expect(bib).toContain("  pages = {10--19}");
  });

  it("an organisation is one name, and what TeX would read as its own is escaped", () => {
    const item = cslItem("k", { title: "50% of R&D at C_x: the NASA way", authors: ["Linux Foundation"], date: "2024", url: "https://example.org/a_b?c=1%20d", type: "webpage" });
    expect(item.author).toEqual([{ literal: "Linux Foundation" }]);
    const bib = bibtex([item]);
    expect(bib).toContain("author = {{Linux Foundation}}");
    expect(bib).toContain("title = {50\\% of {R\\&D} at {C\\_x:} the {NASA} way}");
    expect(bib).toContain("url = {https://example.org/a_b?c=1%20d}");
  });

  it("keys are ones every reader takes, each its own", () => {
    expect([...citeKeys(["smith-2024", "a:b", "fig-one", "é–x", "a b"]).values()]).toEqual(["smith-2024", "a:b", "source-fig-one", "é-x", "a-b"]);
    fc.assert(
      fc.property(fc.uniqueArray(fc.stringMatching(/^[^\s\]]{1,8}$/), { maxLength: 6 }), (keys) => {
        const names = [...citeKeys(keys).values()];
        expect(new Set(names).size).toBe(keys.length);
        for (const n of names) expect(n).toMatch(/^[\p{L}\p{N}_]+(?:[:.+/-][\p{L}\p{N}_]+)*$/u);
      }),
      { numRuns: RUNS },
    );
  });
});

describe("a document for Pandoc", () => {
  const a = `[^a]: ${entry(PAPER)}`;
  const b = "[^b]: Linux Foundation (2024). *Valkey*. Valkey. <https://valkey.io/> (accessed 18 Nov 2026)";
  const note = "[^n]: See the appendix.";

  it("cites with keys: together, in the sentence, and not in code; notes stay notes", () => {
    const md = doc("One[^a][^b]. As [^a]<!--cite: narrative--> says, x[^n]. `[^a]`\n\n```\n[^a]\n[^b]: not an entry\n```", a, b, note);
    const { md: out, items } = pandocCitations(md, null);
    expect(out).toContain("One [@a; @b]. As @a says, x[^n]. `[^a]`\n\n```\n[^a]\n[^b]: not an entry\n```");
    expect(out).toContain(note);
    expect(out).not.toMatch(/^\[\^a\]:/m);
    expect(items.map((x) => x.id)).toEqual(["a", "b"]);
  });

  it("has its sources in its front matter, or named there, beside what the writer has", () => {
    expect(pandocCitations(doc("x[^a]", a), null).md).toMatch(/^---\nreferences:\n {2}- \{"id":"a",.*\}\nreference-section-title: References\n---\n\n# T\n/);
    const file = (front: string) => pandocCitations(`---\n${front}\n---\n\n${doc("x[^a]", a)}`, "t.bib").md.split("\n---\n")[0];
    expect(file("tags: x")).toBe('---\ntags: x\nreference-section-title: References\nbibliography: "t.bib"');
    expect(file("bibliography: mine.bib")).toContain('bibliography: [mine.bib, "t.bib"]');
    expect(file("bibliography: [a.bib, b.bib]")).toContain('bibliography: [a.bib, b.bib, "t.bib"]');
    expect(file("bibliography:\n- a.bib\ntags: x")).toContain('bibliography:\n- "t.bib"\n- a.bib\ntags: x');
  });

  it("lists a source nothing cites, keeps Markdown marks in a title as text, and leaves a document with no sources alone", () => {
    expect(pandocCitations(doc("x[^a]", a, b), null).md).toContain('nocite: "@b"');
    const odd = `[^c]: Smith, J. (2020). *1984. The \\*real\\* story_of_it*. Site. <https://example.org/> (accessed 1 Jan 2026)`;
    expect(pandocCitations(doc("x[^c]", odd), null).md).toContain(JSON.stringify("1984\\. The \\*real\\* story\\_of\\_it"));
    const plain = doc("x[^n]", note);
    expect(pandocCitations(plain, null)).toEqual({ md: plain, items: [] });
  });

  it("is what the command exports, with figures' references beside the citations", () => {
    const md = doc("x[^a].", a);
    expect(exportMarkdown(md, "apa", compatFor("pandoc"))).toContain("x [@a].");
    expect(exportMarkdown(md, "apa", { ...compatFor("pandoc"), bibliography: "s.json" })).toContain('bibliography: "s.json"');
    expect(JSON.parse(exportSources(md, "csl"))[0]).toMatchObject({ id: "a", DOI: "10.1000/xyz" });
    expect(exportSources(md, "bibtex")).toContain("@article{a,");
    // Other targets are as they were.
    expect(exportMarkdown(md, "numbers")).toBe(md);
  });
});
