import { describe, expect, it } from "vitest";
import { decide, decisionMarkdown, freeDecisionId, parseDecisions, parseOptionsText, reopen, stripDecisions } from "../src/decisions/format";

const ART = "```text\n┌─────┐     ┌─────┐\n│ API │ ──> │ DB  │\n└─────┘     └─────┘\n```";
const AGENT = `Today the web app calls the API directly; see the diagram in Where things stand.

### Option: REST calls between services (recommended)

Simple and what we run already.

${ART}

### Option: A message queue

Decouples the services; one more thing to run.
`;

const block = (id = "d1") => {
  const { briefing, options } = parseOptionsText(AGENT);
  return decisionMarkdown(id, "How should the services talk to each other?", briefing, options);
};
const doc = (...blocks: string[]) => `# Plan\n\n## Decisions\n\n${blocks.join("\n\n")}\n\n## Risks\n\nNone yet.\n`;

describe("decisions", () => {
  it("are written as comments around ordinary Markdown", () => {
    const md = block();
    expect(md.split("\n\n").filter((p) => p.startsWith("<!--"))).toEqual(["<!--decision: d1-->", "<!--option: a recommended-->", "<!--option: b-->", "<!--/decision-->"]);
    expect(md).toContain("**Decision: How should the services talk to each other?**");
    expect(md).toContain("**REST calls between services**");
    expect(md).toContain(ART);
  });

  it("are read back with their options, recommendation and place", () => {
    const md = doc(block());
    const [d] = parseDecisions(md);
    expect(d).toMatchObject({ id: "d1", question: "How should the services talk to each other?", chose: null, why: "" });
    expect(d.intro).toContain("Today the web app calls the API directly");
    expect(d.options.map((o) => [o.key, o.title, o.recommended])).toEqual([
      ["a", "REST calls between services", true],
      ["b", "A message queue", false],
    ]);
    expect(d.options[0].text).toContain(ART);
    expect(md.slice(d.start, d.end).startsWith("<!--decision: d1-->")).toBe(true);
    expect(md.slice(d.start, d.end).endsWith("<!--/decision-->")).toBe(true);
  });

  it("record the choice and why, and can be opened again", () => {
    const md = doc(block());
    const chosen = decide(md, "d1", "b", "We need retries -- and the queue gives them");
    expect(chosen).toContain("<!--decision: d1 chose=b why: We need retries -&#45; and the queue gives them-->");
    expect(parseDecisions(chosen)[0]).toMatchObject({ chose: "b", why: "We need retries -- and the queue gives them" });
    expect(reopen(chosen, "d1")).toBe(md);
    expect(() => decide(md, "d1", "z")).toThrow(/no option “z”/);
    expect(() => decide(md, "d9", "a")).toThrow(/no decision “d9”/);
  });

  it("number new ones after those there", () => {
    expect(freeDecisionId(doc())).toBe("d1");
    expect(freeDecisionId(doc(block("d1"), block("d2")))).toBe("d3");
  });

  it("ignore examples in code and decisions that aren't whole", () => {
    expect(parseDecisions("```md\n" + block() + "\n```\n")).toEqual([]);
    expect(parseDecisions(block().replace("<!--/decision-->", ""))).toEqual([]);
  });

  it("export as plain Markdown: every option while open, the choice first once decided", () => {
    const open = stripDecisions(doc(block()));
    expect(open).not.toContain("<!--");
    expect(open).toContain("**REST calls between services**");
    expect(open).toContain("**A message queue**");
    const done = stripDecisions(decide(doc(block()), "d1", "b", "We need retries"));
    expect(done).toMatch(/\*\*Decided:\*\* A message queue\. We need retries\.\n\n\*\*A message queue\*\*[\s\S]*\*Considered and not chosen:\*\n\n\*\*REST calls between services\*\*/);
    expect(done).toContain("## Risks");
  });

  it("need two options and one recommendation at most", () => {
    expect(() => decisionMarkdown("d1", "Q", "", [{ title: "Only", text: "" }])).toThrow(/two options/);
    expect(() => decisionMarkdown("d1", "Q", "", [{ title: "A", text: "", recommended: true }, { title: "B", text: "", recommended: true }])).toThrow(/one option/);
  });
});
