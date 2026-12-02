import { describe, expect, it } from "vitest";
import { numberedProblems, pandocNumbered, readNumbered, renumberNumbered, stripNumbered, tieNumbered } from "../src/numbered";
import { cleanMarkdown, metaToEnd } from "../src/format/meta";

const save = (md: string) => renumberNumbered(metaToEnd(md));

const DOC = `# Paper

See [[tbl:latency-cache-size]] and [[eq:eq-equation]].

*Table 9.* Latency by cache size.

| Size | p50 |
| --- | --- |
| 1 | 2 |

$$
E = mc^2 \\tag{7}
$$

**Lemma 4.** Every bounded sequence has a convergent subsequence.

**Theorem 3 (Pythagoras).** In a right triangle, $a^2 + b^2 = c^2$.

**Theorem 8.** A second one.
`;

describe("numbered tables, equations and theorems", () => {
  it("are given a hidden line each and numbered in order on save", () => {
    const out = save(DOC);
    expect(out).toContain("*Table 1.* Latency by cache size.");
    expect(out).toContain("E = mc^2 \\tag{1}");
    expect(out).toContain("**Lemma 1.** Every");
    expect(out).toContain("**Theorem 1 (Pythagoras).**");
    expect(out).toContain("**Theorem 2.** A second one.");
    expect(out).toMatch(/<!-- simplesaurus:table tbl-latency-cache-size [0-9a-f]{8} -->/);
    expect(out).toMatch(/<!-- simplesaurus:equation eq-equation [0-9a-f]{8} -->/);
    expect(out).toMatch(/<!-- simplesaurus:theorem thm-pythagoras [0-9a-f]{8} -->/);
    expect(out).toContain("See [Table 1](#tbl-latency-cache-size) and [Equation 1](#eq-equation).");
    // The hidden lines are at the end, after everything a reader sees.
    expect(out.indexOf("simplesaurus:table")).toBeGreaterThan(out.indexOf("A second one."));
  });
  it("saving again changes nothing", () => {
    const once = save(DOC);
    expect(save(once)).toBe(once);
  });
  it("keep their ids when they move, and references follow the new numbers", () => {
    const once = save(DOC + "\nBy [[thm:pythagoras]] and [[thm:thm-second-one]].\n");
    expect(once).toContain("By [Theorem 1](#thm-pythagoras) and [Theorem 2](#thm-second-one).");
    const a = "**Theorem 1 (Pythagoras).** In a right triangle, $a^2 + b^2 = c^2$.";
    const b = "**Theorem 2.** A second one.";
    const swapped = save(once.replace(a, "X").replace(b, a).replace("X", b));
    expect(swapped).toContain("By [Theorem 2](#thm-pythagoras) and [Theorem 1](#thm-second-one).");
    expect(swapped).toContain("**Theorem 1.** A second one.");
  });
  it("keep their ids when their words change here, and when they change elsewhere in place", () => {
    const once = save(DOC);
    const id = /simplesaurus:table (\S+)/.exec(once)![1];
    // Changed in another editor: no key matches, but it is where it was.
    const edited = save(once.replace("Latency by cache size.", "Median latency."));
    expect(/simplesaurus:table (\S+)/.exec(edited)![1]).toBe(id);
    expect(edited).toContain("[Table 1](#tbl-latency-cache-size)");
  });
  it("a reference to something deleted reads ?, and check says so", () => {
    const once = save(DOC);
    const gone = save(once.replace(/\$\$\nE = mc\^2 \\tag\{1\}\n\$\$\n\n/, ""));
    expect(gone).toContain("[Equation ?](#eq-equation)");
    expect(numberedProblems(gone).join("\n")).toContain("eq-equation");
    expect(numberedProblems(once)).toEqual([]);
  });
  it("a line whose thing is gone and that nothing refers to goes too", () => {
    const once = save(DOC);
    const gone = save(once.replace("**Lemma 1.** Every bounded sequence has a convergent subsequence.\n\n", ""));
    expect(gone).not.toContain("simplesaurus:theorem thm-every-bounded-sequence");
    expect(readNumbered(gone).orphans).toEqual([]);
  });
  it("an equation with no tag, or a paragraph that only mentions a table, is not numbered", () => {
    const out = save("# A\n\n$$\nx = 1\n$$\n\nSee Table 1. And *Table one* is fine.\n\n**Note.** Not a theorem.\n");
    expect(out).not.toContain("simplesaurus:");
  });
  it("examples in code are left alone", () => {
    const out = save(DOC + "\nWrite `[[tbl:x]]` or `[Table 3](#tbl-x)`.\n\n```md\n*Table 5.* Not a caption.\n```\n");
    expect(out).toContain("`[[tbl:x]]` or `[Table 3](#tbl-x)`");
    expect(out).toContain("```md\n*Table 5.* Not a caption.\n```");
    expect(readNumbered(out).items.filter((x) => x.kind === "table")).toHaveLength(1);
  });
  it("two equal equations are told apart by their place", () => {
    const md = save("# A\n\n$$\nx \\tag{1}\n$$\n\n$$\nx \\tag{1}\n$$\n\nSee [[eq:eq-equation-2]].\n");
    expect(md).toContain("x \\tag{2}");
    expect(md).toContain("[Equation 2](#eq-equation-2)");
  });
  it("exports keep the visible numbers and drop the hidden lines", () => {
    const out = cleanMarkdown(save(DOC));
    expect(out).toContain("See Table 1 and Equation 1.");
    expect(out).not.toContain("simplesaurus:");
    expect(stripNumbered("`[Table 1](#tbl-a)`")).toBe("`[Table 1](#tbl-a)`");
  });
  it("Pandoc and Quarto get their own cross-reference form", () => {
    const out = pandocNumbered(tieNumbered(save(DOC)));
    expect(out).toContain("| 1 | 2 |\n\n: Latency by cache size. {#tbl-latency-cache-size}");
    expect(out).toContain("$$\nE = mc^2\n$$ {#eq-equation}");
    expect(out).toContain("::: {#thm-pythagoras}\n## Pythagoras\n\nIn a right triangle");
    expect(out).toContain("::: {#lem-every-bounded-sequence}");
    expect(out).toContain("See @tbl-latency-cache-size and @eq-equation.");
    expect(out).not.toContain("*Table 1.*");
  });
});
