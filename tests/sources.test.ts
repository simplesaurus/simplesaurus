import { describe, expect, it } from "vitest";
import { addSourceFrom, checkQuote, checkReceipt, fullReceipt, htmlToText, pages, renderPage, receiptParts, PAGE } from "../cli/sources";
import { jiraText } from "../cli/jira";
import { checkDocument, createSection, orderReferences, diagramsIn, findPhrase, notFound, outline, readSection, redrawDiagrams, writeSection } from "../cli/core";
import { hash as hashArt } from "../src/diagrams/format";

const para = (i: number) => `Paragraph ${i}. ` + "SQLite is an embedded database that reads and writes directly to ordinary disk files. ".repeat(8);
const longText = Array.from({ length: 60 }, (_, i) => para(i)).join("\n\n");
const src = (text = longText) => addSourceFrom("https://www.sqlite.org/whentouse.html", "Appropriate Uses For SQLite", text, { authors: [], url: "https://www.sqlite.org/whentouse.html" });

/** What an agent would collect by reading every page. */
const collect = (s: ReturnType<typeof src>) =>
  pages(s.text)
    .map((_, i) => renderPage(s, i))
    .join("\n")
    .match(/⟦receipt part \d+ of \d+: ([0-9a-f]{4})⟧/g)!
    .map((m) => m.slice(-5, -1));

describe("reading a source", () => {
  it("splits long text into pages at paragraph breaks, none over the page size", () => {
    const ps = pages(longText);
    expect(ps.length).toBeGreaterThan(1);
    for (const p of ps) expect(p.length).toBeLessThanOrEqual(PAGE);
    expect(ps.join("\n\n")).toBe(longText);
  });

  it("reading every page gives the whole receipt; any one page gives only part", () => {
    const s = src();
    const parts = collect(s);
    expect(parts).toEqual(receiptParts(s));
    expect(checkReceipt(s, parts.join("-"))).toBeNull();
    const firstPageOnly = renderPage(s, 0).match(/: ([0-9a-f]{4})⟧/g)!.map((m) => m.slice(2, 6));
    expect(checkReceipt(s, firstPageOnly.join("-"))).toMatch(/doesn't match/);
  });

  it("no receipt part sits at the very start or only at the end of a page", () => {
    const s = src();
    const page = renderPage(s, 0);
    const body = page.split("\n").slice(3).join("\n");
    expect(body.indexOf("⟦receipt")).toBeGreaterThan(200);
    expect(page.match(/⟦receipt/g)!.length).toBe(receiptParts(s).length / pages(s.text).length);
  });

  it("a short source still shows all its parts, on its one page", () => {
    const s = src([para(1), para(2), para(3)].join("\n\n"));
    expect(collect(s)).toEqual(receiptParts(s));
    expect(fullReceipt(s).split("-")).toHaveLength(4);
  });

  it("the receipt can't be worked out from the text alone", () => {
    expect(fullReceipt(src())).not.toBe(fullReceipt(src()));
  });
});

describe("quotes", () => {
  const s = src("SQLite does not compete with client/server databases. SQLite competes with fopen(). ".repeat(4));
  it("accept passages copied from the source, forgiving case, spacing and quote marks", () => {
    expect(checkQuote(s, "SQLite does not compete with client/server   databases.")).toBeNull();
    expect(checkQuote(s, "sqlite DOES NOT compete with client/server databases")).toBeNull();
  });
  it("refuse invented, paraphrased or tiny quotes", () => {
    expect(checkQuote(s, "SQLite is faster than PostgreSQL for every workload")).toMatch(/isn't in/);
    expect(checkQuote(s, "competes with fopen")).toMatch(/too short/);
    expect(checkQuote(s, undefined)).toMatch(/needs --quote/);
  });
});

describe("extracting text from a page", () => {
  it("keeps the article, marks headings and lists, drops scripts and navigation", () => {
    const { title, text } = htmlToText(`<html><head><title>When to use &amp; why</title><script>var x</script></head>
      <body><nav>Home | About</nav><article><h1>Appropriate uses</h1><p>SQLite works&nbsp;well.</p><ul><li>One</li><li>Two</li></ul></article><footer>©</footer></body></html>`);
    expect(title).toBe("When to use & why");
    expect(text).toBe("# Appropriate uses\n\nSQLite works well.\n\n- One\n- Two");
  });
});

describe("long documents", () => {
  const doc = "# Report\n\nIntro.\n\n## Findings\n\nOld findings.\n\n### Detail\n\nDetail text.\n\n## Next steps\n\nSteps.\n\n[^a]: Ref.\n";
  it("outlines headings with word counts", () => {
    expect(outline(doc)).toBe("# Report  (1 words)\n  ## Findings  (2 words)\n    ### Detail  (2 words)\n  ## Next steps  (1 words)");
  });
  it("reads and rewrites one section, leaving the rest alone", () => {
    expect(readSection(doc, "findings")).toBe("## Findings\n\nOld findings.\n\n### Detail\n\nDetail text.\n");
    const next = writeSection(doc, "Findings", "New findings.", "replace");
    expect(next).toBe("# Report\n\nIntro.\n\n## Findings\n\nNew findings.\n\n## Next steps\n\nSteps.\n\n[^a]: Ref.\n");
    expect(writeSection(doc, "Next steps", "More.", "append")).toContain("## Next steps\n\nSteps.\n\nMore.\n\n[^a]: Ref.");
  });
});

describe("check", () => {
  const template = "# Spike: <topic>\n\n## Question\n\nWhat did this spike set out to answer? One or two sentences.\n";
  it("finds placeholders, template text, empty sections and citation gaps", () => {
    const md = "# Spike: <topic>\n\n## Question\n\nWhat did this spike set out to answer? One or two sentences.\n\n## Findings\n\n## Next\n\nSee[^x].\n\n[^y]: Unused.\n";
    const kinds = checkDocument(md, [template]).map((p) => p.kind);
    expect(kinds).toEqual(expect.arrayContaining(["placeholder", "template text", "empty section", "citation"]));
    expect(checkDocument(md, [template]).filter((p) => p.kind === "citation")).toHaveLength(2);
  });
  it("passes a finished document", () => {
    expect(checkDocument("# Spike: storage\n\n## Question\n\nSQLite or Postgres?[^s]\n\n[^s]: SQLite (n.d.). Uses.\n", [template])).toEqual([]);
  });
});
describe("section --write with the heading included", () => {
  it("doesn't repeat the heading", () => {
    const md = "# Doc\n\n## Findings\n\nOld.\n\n## Next\n\nKeep.\n";
    const out = writeSection(md, "Findings", "## Findings\n\nNew findings.\n", "replace");
    expect(out.match(/## Findings/g)).toHaveLength(1);
    expect(out).toContain("## Findings\n\nNew findings.\n\n## Next");
  });
});

describe("finding text next to inline code", () => {
  it("handles double-backtick spans that contain a backtick", () => {
    const md = "**Broken code span.** `` `$ + < = > ^ ` | ~` `` contains a backtick, so the span ends after `^`.\n";
    expect(findPhrase(md, "so the span ends after")).toBeGreaterThan(0);
    expect(findPhrase(md, "contains a backtick")).toBeGreaterThan(0);
    expect(findPhrase(md, "| ~")).toBe(-1); // inside the code span
  });
});

describe("not found", () => {
  it("shows the nearest text", () => {
    const md = "The cache is **always** warm before the run starts.\n";
    expect(notFound(md, "cache is always warm").message).toContain("Nearest text: “cache is **always** warm”");
    expect(notFound(md, "the run starts quickly").message).toContain("Nearest text: “the run starts.");
  });
});

describe("diagrams drawn by an older renderer", () => {
  const src = "A -> B: yes";
  const oldArt = "┌───┐\n│ A │\n└───┘   (drawn by an older version)";
  const oldFile = `# Doc\n\n\`\`\`text\n${oldArt}\n\`\`\`\n\n<!-- simplesaurus:diagram flow ${hashArt(oldArt)}\n${src}\n-->\n`;
  it("are not reported as edited by hand, and --redraw updates them", () => {
    const [d] = diagramsIn(oldFile);
    expect(d.outdated).toBe(true);
    expect(d.handEdited).toBe(false);
    expect(checkDocument(oldFile).filter((p) => p.kind === "diagram")).toEqual([]);
    const { md, redrawn } = redrawDiagrams(oldFile);
    expect(redrawn).toBe(1);
    expect(diagramsIn(md)[0]).toMatchObject({ outdated: false, handEdited: false });
    expect(md).toMatch(/simplesaurus:diagram flow [0-9a-f]+ r\d+\n/);
  });
  it("hand edits to a current drawing are reported, and kept unless forced", () => {
    const { md } = redrawDiagrams(oldFile);
    const edited = md.replace("│ A │", "│ X │").replace(/(diagram flow )[0-9a-f]+/, (_, p) => p + hashArt(diagramsIn(md)[0].art!.replace("│ A │", "│ X │")));
    expect(diagramsIn(edited)[0].handEdited).toBe(true);
    expect(checkDocument(edited).some((p) => /edited by hand/.test(p.detail))).toBe(true);
    expect(redrawDiagrams(edited)).toMatchObject({ redrawn: 0, skipped: 1 });
    expect(redrawDiagrams(edited, true).redrawn).toBe(1);
  });
});

describe("reference order", () => {
  it("puts entries in the order of first citation", () => {
    const md = "# Doc\n\nFirst[^b], then[^a], again[^b].\n\n[^a]: Entry A.\n[^c]: Never cited.\n[^b]: Entry B.\n\n<!-- simplesaurus:layout a4 -->\n";
    expect(orderReferences(md)).toBe("# Doc\n\nFirst[^b], then[^a], again[^b].\n\n[^b]: Entry B.\n\n[^a]: Entry A.\n\n[^c]: Never cited.\n\n<!-- simplesaurus:layout a4 -->\n");
    const sorted = "# D\n\nA[^a] B[^b].\n\n[^a]: A.\n\n[^b]: B.\n";
    expect(orderReferences(sorted)).toBe(sorted);
  });
});

describe("feedback from report writing", () => {
  it("a whole line of a data file is a full quote", () => {
    const s = addSourceFrom("/x/stats.txt", "stats", "1│    279 Medium\n2│     41 High", { title: "stats", authors: [], url: "/x/stats.txt" });
    s.code = { root: "/x", file: "stats.txt", commit: "", from: 1, to: 2, dirty: false, web: null, owner: null, year: "2026", entry: "" };
    expect(checkQuote(s, "279 Medium")).toBeNull();
    expect(checkQuote(s, "279")).toContain("too short");
  });
  it("adds a section after another, at its level", () => {
    const md = "# Doc\n\n## A\n\nText.\n\n### A.1\n\nMore.\n\n## B\n\nEnd.\n";
    const out = createSection(md, "New", "## New\n\nBody.", "A");
    expect(out).toContain("### A.1\n\nMore.\n\n## New\n\nBody.\n\n## B");
    expect(() => createSection(out, "New", "x")).toThrow("already");
  });
  it("reads a Jira issue's JSON as text", () => {
    const j = JSON.stringify({ key: "DM-1", fields: { summary: "Mask emoji", created: "2025-03-01T10:00:00Z", status: { name: "Open" }, description: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Emoji break the mask." }] }] }, comment: { comments: [{ author: { displayName: "Sam" }, created: "2025-03-02", body: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Seen in prod." }] }] } }] } } });
    const r = jiraText(j)!;
    expect(r.title).toBe("DM-1: Mask emoji");
    expect(r.date).toBe("2025");
    expect(r.text).toContain("Status: Open");
    expect(r.text).toContain("Emoji break the mask.");
    expect(r.text).toContain("Comment by Sam, 2025-03-02:\n\nSeen in prod.");
    expect(jiraText("plain ticket text")).toBeNull();
  });
});
