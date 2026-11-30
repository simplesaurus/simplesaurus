import { describe, expect, it } from "vitest";
import { decide, decisionMarkdown, parseDecisions, parseOptionsText, reopen, stripDecisions, upgradeDecisions } from "../src/decisions/format";

const ART = "```text\n┌─────┐     ┌─────┐\n│ API │ ──> │ DB  │\n└─────┘     └─────┘\n```";
const AGENT = `Today the web app calls the API directly; see the diagram in Where things stand.

### Option: REST calls between services (recommended)

Simple and what we run already.

${ART}

### Option: A message queue

Decouples the services; one more thing to run.
`;

const block = (q = "How should the services talk to each other?") => {
  const { briefing, options } = parseOptionsText(AGENT);
  return decisionMarkdown(q, briefing, options, 3);
};
const doc = (...blocks: string[]) => `# Plan\n\n## Decisions\n\n${blocks.join("\n\n")}\n\n## Risks\n\nNone yet.\n`;

describe("decisions", () => {
  it("are plain Markdown: headings, and boxes to tick", () => {
    const md = block();
    expect(md).not.toContain("<!--");
    expect(md).toContain("### Decision: How should the services talk to each other?");
    expect(md).toContain("#### Option A: REST calls between services (recommended)");
    expect(md).toContain("#### Option B: A message queue");
    expect(md).toContain("**Choose one:**\n\n- [ ] A. REST calls between services\n- [ ] B. A message queue");
    expect(md).toContain(ART);
  });

  it("are read back with their options, recommendation and place", () => {
    const md = doc(block());
    const [d] = parseDecisions(md);
    expect(d).toMatchObject({ id: "d1", question: "How should the services talk to each other?", chose: null, why: "", level: 3 });
    expect(d.intro).toContain("Today the web app calls the API directly");
    expect(d.options.map((o) => [o.key, o.title, o.recommended])).toEqual([
      ["a", "REST calls between services", true],
      ["b", "A message queue", false],
    ]);
    expect(d.options[0].text).toContain(ART);
    expect(d.options[1].text).not.toContain("Choose one");
    expect(md.slice(d.start, d.end).startsWith("### Decision:")).toBe(true);
    expect(md.slice(d.start, d.end).endsWith("- [ ] B. A message queue")).toBe(true);
  });

  it("are chosen by ticking a box, with why after the list, and can be opened again", () => {
    const md = doc(block());
    const chosen = decide(md, "d1", "b", "We need retries -- and the queue gives them");
    expect(chosen).toContain("- [ ] A. REST calls between services\n- [x] B. A message queue\n\nWhy: We need retries -- and the queue gives them\n\n## Risks");
    expect(parseDecisions(chosen)[0]).toMatchObject({ chose: "b", why: "We need retries -- and the queue gives them" });
    expect(reopen(chosen, "d1")).toBe(md);
    expect(() => decide(md, "d1", "z")).toThrow(/no option “z”/);
    expect(() => decide(md, "d9", "a")).toThrow(/no decision “d9”/);
  });

  it("take a tick made in another editor, in any list style", () => {
    const md = doc(block()).replace("- [ ] B.", "* [X] B.");
    expect(parseDecisions(md)[0].chose).toBe("b");
    // Two ticked is no choice yet.
    const two = md.replace("- [ ] A.", "- [x] A.");
    expect(parseDecisions(two)[0]).toMatchObject({ chose: null, ticked: ["a", "b"] });
  });

  it("are numbered in order, and ignore examples in code and decisions without boxes", () => {
    expect(parseDecisions(doc(block("One?"), block("Two?"))).map((d) => [d.id, d.question])).toEqual([
      ["d1", "One?"],
      ["d2", "Two?"],
    ]);
    expect(parseDecisions("```md\n" + block() + "\n```\n")).toEqual([]);
    expect(parseDecisions(doc(block().replace(/\*\*Choose one:\*\*[\s\S]*$/, "")))).toEqual([]);
  });

  it("need two options and one recommendation at most", () => {
    expect(() => decisionMarkdown("Q", "", [{ title: "Only", text: "" }])).toThrow(/two options/);
    expect(() => decisionMarkdown("Q", "", [{ title: "A", text: "", recommended: true }, { title: "B", text: "", recommended: true }])).toThrow(/one option/);
  });
});

describe("decisions in the old comment form", () => {
  const OLD = `# Plan

## Decisions

<!--decision: d1 chose=b why: We need retries -&#45; and the queue gives them-->

**Decision: How should the services talk to each other?**

Today the web app calls the API directly.

<!--option: a recommended-->

**REST calls between services**

Simple.

${ART}

<!--option: b-->

**A message queue**

Decouples the services.

<!--/decision-->

## Risks

None yet.
`;

  it("are written in the new form, one level below their section, choice and all", () => {
    const md = upgradeDecisions(OLD);
    expect(md).not.toContain("<!--");
    expect(md).toContain("### Decision: How should the services talk to each other?\n\nToday the web app calls the API directly.\n\n#### Option A: REST calls between services (recommended)\n\nSimple.");
    expect(md).toContain("- [ ] A. REST calls between services\n- [x] B. A message queue\n\nWhy: We need retries -- and the queue gives them\n\n## Risks");
    expect(parseDecisions(md)[0]).toMatchObject({ chose: "b", why: "We need retries -- and the queue gives them" });
    expect(decide(OLD, "d1", "a")).toContain("- [x] A. REST");
    expect(stripDecisions(OLD)).toBe(md);
  });

  it("leave a file without them alone", () => {
    expect(upgradeDecisions(doc(block()))).toBe(doc(block()));
  });
});
