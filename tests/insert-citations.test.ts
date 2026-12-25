// Markdown an add-on puts in with proper citations (src/format/insert.ts).
import { describe, expect, it } from "vitest";
import { insertWithCitations } from "../src/format/insert";
import { normalise } from "../cli/core";
import { dayMonthYear } from "../src/citestyle";

const UNIPROT = { url: "https://www.uniprot.org/uniprotkb/P68871/entry", title: "HBB: Hemoglobin subunit beta", container: "UniProtKB", publisher: "UniProt Consortium", version: "release 2026_04" };
const PMC = { doi: "10.1093/nar/gkac1052", title: "UniProt: the Universal Protein Knowledgebase in 2023", authors: ["The UniProt Consortium"], date: "2023", container: "Nucleic Acids Research" };

describe("inserting Markdown with citations", () => {
  it("puts the block above the reference list, adds an entry for each source, and renames the markers to their keys", () => {
    const doc = "# Proteins\n\nIntro[^old].\n\n[^old]: Someone (2020). *Old*. <https://example.org/old>\n\n<!-- simplesaurus:sync off -->\n";
    const r = insertWithCitations(doc, "## HBB\n\nP68871 is haemoglobin beta[^up], described in [^paper].", { up: UNIPROT, paper: PMC });
    expect(r.keys).toEqual({ up: "uniprot-entry", paper: "doi-gkac1052" });
    const [up, paper] = [r.keys.up!, r.keys.paper!];
    expect(r.text).toContain(`Intro[^old].\n\n## HBB\n\nP68871 is haemoglobin beta[^${up}], described in [^${paper}].\n\n[^old]: Someone (2020). *Old*. <https://example.org/old>\n\n[^${up}]: `);
    expect(r.text).toContain("<https://www.uniprot.org/uniprotkb/P68871/entry>");
    expect(r.text).toContain("release 2026_04");
    expect(r.text).toContain("*UniProt: the Universal Protein Knowledgebase in 2023*");
    expect(r.text).toContain("https://doi.org/10.1093/nar/gkac1052");
    expect(r.text.endsWith("\n\n<!-- simplesaurus:sync off -->\n")).toBe(true);
    // As Simplesaurus writes it: saving changes nothing more.
    expect(normalise(r.text)).toBe(r.text);
  });

  it("cites an address already in the list with its own entry, and gives each new source a free key", () => {
    const doc = `Text[^uniprot-entry].\n\n[^uniprot-entry]: UniProt Consortium. *HBB*. <${UNIPROT.url}> (accessed 1 Dec 2026)\n`;
    const r = insertWithCitations(doc, "Again[^a].", { a: UNIPROT });
    expect(r.keys).toEqual({ a: "uniprot-entry" });
    expect(r.text.match(/^\[\^uniprot-entry\]:/gm)).toHaveLength(1);
    const other = insertWithCitations(doc, "Other[^a].", { a: { url: "https://www.uniprot.org/uniprotkb/P69905/entry" } });
    expect(other.keys.a).toBe("uniprot-entry-2");
    expect(other.text).toContain(`(accessed ${dayMonthYear()})`);
  });

  it("goes where it is asked, as a block of its own", () => {
    const doc = "# T\n\nFirst.\n\nLast.\n";
    const r = insertWithCitations(doc, "Middle[^a].", { a: { url: "https://example.org/a" } }, doc.indexOf("Last."));
    expect(r.text.startsWith("# T\n\nFirst.\n\nMiddle[^")).toBe(true);
    expect(r.text).toContain("].\n\nLast.\n\n[^");
  });

  it("refuses what it can't make proper citations of", () => {
    const go = (md: string, sources: Record<string, unknown>, at?: number) => () => insertWithCitations("# T\n\nText.\n\n[^x]: X. <https://x.org>\n", md, sources, at ?? null);
    expect(go("A[^a].", {})).toThrow(/\[\^a\] has no source/);
    expect(go("A.", { a: { url: "https://a.org" } })).toThrow(/source a isn't cited/);
    expect(go("A[^a].\n\n[^a]: Mine.", { a: { url: "https://a.org" } })).toThrow(/footnote definition of its own/);
    expect(go("A[^a].", { a: { title: "No address" } })).toThrow(/needs a url .* or a doi/);
    expect(go("A[^a].", { a: { url: "javascript:alert(1)" } })).toThrow(/needs a url/);
    expect(go("A[^a].", { a: { url: "https://a.org", authors: "Me" } })).toThrow(/authors must be a list/);
    expect(go("A[^a].", { a: { url: "https://a.org" } }, 9999)).toThrow(/before its reference list/);
    // A line break in a field can't start a new line of its own in the file.
    const r = insertWithCitations("Text.\n", "A[^a].", { a: { url: "https://a.org", title: "Two\n\n# lines" } });
    expect(r.text).toContain("*Two # lines*");
  });
});

describe("inserting diagrams and figures", () => {
  it("draws each diagram as the file keeps it, numbers a captioned one, and makes references to it links", async () => {
    const { insertMarkdown } = await import("../src/format/insert");
    const { diagramCaption } = await import("../src/figures");
    const doc = `# Design\n\nIntro.\n\n\`\`\`tree\nroot\n└── kid\n\`\`\`\n\n${diagramCaption("fig-the-parts", "The parts")}\n`;
    const tied = normalise(doc);
    const r = insertMarkdown(
      tied,
      "The run goes as [[fig:steps]] shows, after the parts in [[fig:fig-the-parts]][^up].\n\n[[diagram:steps]]\n\n[[diagram:bars]]",
      {
        sources: { up: { url: "https://www.uniprot.org/uniprotkb/P68871/entry" } },
        diagrams: { steps: { kind: "flow", source: "Ask -> Fetch -> Draw", caption: "The steps" }, bars: { kind: "bar", source: "A: 3\nB: 5" } },
      },
    );
    expect(r.figures).toEqual({ steps: "fig-the-steps" });
    expect(r.text).toContain("The run goes as [Figure 2](#fig-the-steps) shows, after the parts in [Figure 1](#fig-the-parts)[^uniprot-entry].");
    expect(r.text).toMatch(/```flow\n[\s\S]*── source ──\nAsk -> Fetch -> Draw\n```\n\n\*Figure 2\.\* The steps\./);
    expect(r.text).toMatch(/```bar\n/);
    expect(r.text).not.toContain("[[");
    // Saved, nothing more changes but the hidden details moving to the end.
    expect(normalise(r.text)).toBe(normalise(normalise(r.text)));
    expect(normalise(r.text)).toContain("[Figure 2](#fig-the-steps)");
  });

  it("puts in the add-on's own blocks as source, numbered and cited when captioned", async () => {
    const { insertMarkdown } = await import("../src/format/insert");
    const { figuresIn } = await import("../src/figures");
    const r = insertMarkdown("# Results\n\nText.\n", "[[diagram:g]]\n\nAs [[fig:g]] shows.", {
      sources: { d: { url: "https://example.org/yield" } },
      diagrams: { g: { kind: "quickchart", source: "type: line\n\nWeek,A\n1,2\n\n", caption: "Yield by week. Data from [^d]" } },
      ownKinds: ["quickchart"],
    });
    expect(r.figures).toEqual({ g: "fig-yield-week-data" });
    expect(r.text).toContain("```quickchart\ntype: line\n\nWeek,A\n1,2\n```\n\n*Figure 1.* Yield by week. Data from [^example-yield].");
    expect(r.text).toContain("As [Figure 1](#fig-yield-week-data) shows.");
    const saved = normalise(r.text);
    expect(figuresIn(saved).map((f) => f.number)).toEqual([1]);
    expect(normalise(saved)).toBe(saved);
    // Another add-on's language, or a source that would end the block, is refused.
    expect(() => insertMarkdown("# T\n", "[[diagram:g]]", { diagrams: { g: { kind: "quickchart", source: "x" } } })).toThrow(/kind must be one of/);
    expect(() => insertMarkdown("# T\n", "[[diagram:g]]", { diagrams: { g: { kind: "quickchart", source: "a\n```\nb" } }, ownKinds: ["quickchart"] })).toThrow(/end the code block/);
  });

  it("refuses diagrams and references it can't make", async () => {
    const { insertMarkdown } = await import("../src/format/insert");
    const go = (md: string, diagrams: Record<string, unknown>) => () => insertMarkdown("# T\n\nText.\n", md, { diagrams });
    expect(go("[[diagram:a]]", {})).toThrow(/has no diagram/);
    expect(go("Text.", { a: { kind: "flow", source: "A -> B" } })).toThrow(/isn't placed/);
    expect(go("[[diagram:a]]", { a: { kind: "pie", source: "x" } })).toThrow(/kind must be one of/);
    expect(go("[[diagram:a]]", { a: { kind: "flow", source: " " } })).toThrow(/needs its source/);
    expect(go("See [[fig:a]].\n\n[[diagram:a]]", { a: { kind: "flow", source: "A -> B" } })).toThrow(/has no caption/);
    expect(go("See [[fig:nope]].", {})).toThrow(/is no figure/);
  });
});

describe("where an insert goes", () => {
  const DOC = "# Binder\n\n## The target\n\nIL-6.\n\n### Notes\n\nShort.\n\n## Prior art\n\nNone yet.\n\n```text\n## Not a heading\n```\n\n[^x]: X. <https://x.org>\n";
  it("at the end of a named section, subsections and all, or after a paragraph", async () => {
    const { insertMarkdown } = await import("../src/format/insert");
    expect(insertMarkdown(DOC, "Domains.", { section: "The target" }).text).toContain("Short.\n\nDomains.\n\n## Prior art");
    expect(insertMarkdown(DOC, "Domains.", { section: "the tar" }).text).toContain("Short.\n\nDomains.\n\n## Prior art");
    expect(insertMarkdown(DOC, "Domains.", { after: "IL-6" }).text).toContain("IL-6.\n\nDomains.\n\n### Notes");
    // The last section ends above the reference list.
    expect(insertMarkdown(DOC, "Papers.", { section: "Prior art" }).text).toContain("```\n\nPapers.\n\n[^x]:");
  });

  it("says which headings there are when it can't find one, and takes one way only", async () => {
    const { insertMarkdown } = await import("../src/format/insert");
    expect(() => insertMarkdown(DOC, "A.", { section: "Not a heading" })).toThrow(/no heading “Not a heading” \(# Binder; ## The target; ### Notes; ## Prior art\)/);
    expect(() => insertMarkdown(DOC, "A.", { section: "" + "#" })).toThrow(/matches 4 headings/);
    expect(() => insertMarkdown(DOC, "A.", { after: "nowhere" })).toThrow(/no paragraph has “nowhere”/);
    expect(() => insertMarkdown(DOC, "A.", { section: "Prior art", after: "IL-6" })).toThrow(/one of at, section and after/);
  });

  it("gives a DOI's source a key of its own, not its journal's", async () => {
    const { keyForUrl } = await import("../src/citestyle");
    const { freeKey } = await import("../cli/core");
    expect(freeKey("", keyForUrl("https://doi.org/10.1126/science.aaz1776"))).toBe("doi-science-aaz1776");
    expect(freeKey("", keyForUrl("https://example.com/report.pdf"))).toBe("example-report");
  });
});

describe("an insert placed in a section", () => {
  const DOC = "# Notes\n\n## Alignment\n\nText about alignment.\n\n### A subsection\n\nBelongs to Alignment.\n\n## Trees\n\nT.\n";
  it("goes inside it, under its heading, and a second one follows the first", async () => {
    const { insertMarkdown } = await import("../src/format/insert");
    const one = insertMarkdown(DOC, "## Run 1\n\nA.", { section: "Alignment" }).text;
    expect(one).toContain("Belongs to Alignment.\n\n### Run 1\n\nA.\n\n## Trees");
    const two = insertMarkdown(one, "## Run 2\n\nB.", { section: "Alignment" }).text;
    expect(two).toContain("### Run 1\n\nA.\n\n### Run 2\n\nB.\n\n## Trees");
  });
  it("picks one of two headings the same with nth, and lists them without", async () => {
    const { insertMarkdown } = await import("../src/format/insert");
    const doc = "# D\n\n## R\n\nOne.\n\n## R\n\nTwo.\n";
    expect(() => insertMarkdown(doc, "X.", { section: "R" })).toThrow(/matches 2 headings \(1: line 3, ## R; 2: line 7, ## R\)/);
    expect(insertMarkdown(doc, "X.", { section: "R", nth: 1 }).text).toContain("One.\n\nX.\n\n## R");
  });
});
