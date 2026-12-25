import { describe, expect, it } from "vitest";
import { applies, compatFor, forTarget, targetOf, TARGETS } from "../src/format/targets";

const DOC = `---
tags: [a]
---

# Title

Text with a source[^s1] and another[^s2], then the first again[^s1].

#### Deep heading

---

| Event | What happens |
| --- | --- |
| Lid closed | Its beat stops |
| VPN drops | Marked \\| down |

| Name | Age | Town |
| --- | --- | --- |
| Ann | 30 | Wellington |

- [ ] to do
- [x] done

The area is $\\pi r^2$, costs \`$5\` in code.

$$
\\int_0^1 x\\,dx
$$

![Chart](images/chart.png) and ![Web](https://example.com/a.png)

\`\`\`text
┌──┐
│ [^s1] | a | b |
└──┘
\`\`\`

[^s1]: Shaw, B. (2026). *Notes*.
[^s2]: Adams, C. (2025). *Paper*.
`;

describe("Markdown for a target", () => {
  it("writes tables as lists: two columns as name and value, more with their headings", () => {
    const out = forTarget(DOC, { tablesAsLists: true });
    expect(out).toContain("- **Lid closed**: Its beat stops\n- **VPN drops**: Marked | down");
    expect(out).toContain("- **Ann**: Age: 30; Town: Wellington");
    expect(out).not.toContain("| --- |");
  });

  it("numbers footnotes as a References list, in order of first citing", () => {
    const out = forTarget(DOC, { footnotesAsList: true });
    expect(out).toContain("a source[1] and another[2], then the first again[1].");
    expect(out).toMatch(/\*\*References\*\*\n\n1\. Shaw, B\. \(2026\)\. \*Notes\*\.\n2\. Adams/);
    expect(out).not.toMatch(/^\[\^s1\]:/m);
  });

  it("in author-date styles drops the markers and lists references alphabetically", () => {
    const out = forTarget(DOC, { footnotesAsList: true }, { authorDate: true });
    expect(out).toContain("a source and another, then the first again.");
    expect(out).toMatch(/\*\*References\*\*\n\n- Adams[^\n]*\n- Shaw/);
  });

  it("writes maths as code, and a $$ block as a latex block", () => {
    const out = forTarget(DOC, { mathsAsCode: true });
    expect(out).toContain("The area is `$\\pi r^2$`, costs `$5` in code.");
    expect(out).toContain("```latex\n\\int_0^1 x\\,dx\n```");
  });

  it("writes images as links, and ones from this computer by their description", () => {
    const out = forTarget(DOC, { imagesAsLinks: true });
    expect(out).toContain("[Image: Chart] and [Web](https://example.com/a.png)");
  });

  it("keeps headings to level 3 and leaves out horizontal lines, but not front matter", () => {
    const out = forTarget(DOC, { shallowHeadings: true });
    expect(out).toContain("**Deep heading**");
    expect(out).toContain("# Title");
    expect(out.startsWith("---\ntags: [a]\n---")).toBe(true);
    expect(out.split("\n").filter((l) => l === "---").length).toBe(2);
  });

  it("writes tick boxes as ☐ and ☑", () => {
    expect(forTarget(DOC, { plainTasks: true })).toContain("- ☐ to do\n- ☑ done");
  });

  it("leaves out the front matter", () => {
    expect(forTarget(DOC, { noFrontMatter: true }).startsWith("# Title")).toBe(true);
  });

  it("leaves code blocks alone, whatever the settings (only diagrams' lines change)", () => {
    const out = forTarget(DOC, compatFor("discord"));
    expect(out).toContain("```text\n.--.\n| [^s1] | a | b |\n'--'\n```");
  });

  it("for Slack, keeps tables (a pasted one becomes a real table) and diagrams' lines, and writes what Slack has no form for", () => {
    const out = forTarget(DOC, compatFor("slack"));
    expect(out).toBe(forTarget(DOC, { plainTasks: true, footnotesAsList: true, mathsAsCode: true, imagesAsLinks: true, noFrontMatter: true }));
    expect(out).toContain("- ☐ to do\n- ☑ done");
    expect(out.startsWith("# Title")).toBe(true);
    expect(out).not.toBe(forTarget(DOC, compatFor("discord")));
  });

  it("changes nothing for Standard Markdown or Obsidian", () => {
    expect(forTarget(DOC, compatFor("standard"))).toBe(DOC);
    expect(forTarget(DOC, compatFor("obsidian"))).toBe(DOC);
  });

  it("writes the first two levels of heading as a line with a row under it, and reads back the same", () => {
    const md = "Intro.\n# The title\n\nText.\n\n## A part ##\n\n### Deeper\n\n## 1. Numbered\n\n## - dash\n\n```md\n# in code\n```\n\n## | a | b |\n\n# C#\n";
    const out = forTarget(md, { underlinedHeadings: true });
    expect(out).toBe("Intro.\n\nThe title\n=========\n\nText.\n\nA part\n------\n\n### Deeper\n\n1\\. Numbered\n-----------\n\n\\- dash\n------\n\n```md\n# in code\n```\n\n## | a | b |\n\nC#\n===\n");
    // Done twice it changes nothing more.
    expect(forTarget(out, { underlinedHeadings: true })).toBe(out);
  });

  it("names the target whose settings these are, and none for a mix", () => {
    for (const t of TARGETS.filter((t) => t.id !== "obsidian")) expect(targetOf(compatFor(t.id))).toBe(t.id === "standard" ? "standard" : t.id);
    expect(targetOf({ ...compatFor("discord"), plainTasks: false })).toBeNull();
  });

  it("says which settings would change a document", () => {
    expect([...applies(DOC)].sort()).toEqual(["citeKeys", "footnotesAsList", "imagesAsLinks", "mathsAsCode", "noFrontMatter", "pandoc", "plainDiagrams", "plainTasks", "shallowHeadings", "tablesAsLists", "underlinedHeadings"]);
    expect([...applies("# Just\n\nText.\n")]).toEqual(["pandoc", "citeKeys", "underlinedHeadings"]);
    expect([...applies("Just\n\n### Deep\n\nText.\n")]).toEqual(["pandoc", "citeKeys"]);
  });
});
