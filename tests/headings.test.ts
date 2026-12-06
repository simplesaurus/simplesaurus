import { describe, expect, it } from "vitest";
import { addContents, findContents, headingProblems, headingsIn, isNumbered, outline, rebuildContents, removeContents, renumberHeadings, slugs } from "../src/headings";

describe("heading link names, as GitHub gives them", () => {
  it("lower case, punctuation dropped, spaces to hyphens, repeats counted", () => {
    expect(slugs(["Goals and constraints", "What I've assumed", "2.1 Goals", "Goals and constraints", "Über uns: café!", "a_b c-d"])).toEqual([
      "goals-and-constraints", "what-ive-assumed", "21-goals", "goals-and-constraints-1", "über-uns-café", "a_b-c-d",
    ]);
  });
});

describe("whether a document numbers its headings", () => {
  it("is read from the first heading below the title", () => {
    expect(isNumbered("1 Introduction")).toBe(true);
    expect(isNumbered("1. Introduction")).toBe(true);
    expect(isNumbered("Introduction")).toBe(false);
    expect(isNumbered("2026 in review")).toBe(false);
    expect(isNumbered("3 options")).toBe(false);
    expect(isNumbered(undefined)).toBe(false);
  });
});

const DOC = `# My paper

## 1 Introduction

See [[sec:method]] and [the goals](#goals).

### Goals

## Method

### 9.9 Setup

#### Deep

## 2026 in review
`;

describe("numbered headings", () => {
  it("are numbered by level, the title left alone", () => {
    const out = renumberHeadings(DOC);
    expect(headingsIn(out).map((h) => h.text)).toEqual(["My paper", "1 Introduction", "1.1 Goals", "2 Method", "2.1 Setup", "2.1.1 Deep", "3 2026 in review"]);
  });
  it("links follow a heading's new name, and a reference reads Section N", () => {
    const out = renumberHeadings(DOC);
    expect(out).toContain("See [Section 2](#2-method) and [the goals](#11-goals).");
    expect(renumberHeadings(out)).toBe(out);
  });
  it("keep the first heading's full stop", () => {
    const out = renumberHeadings(DOC.replace("## 1 Introduction", "## 1. Introduction"));
    expect(headingsIn(out).map((h) => h.text).slice(1, 4)).toEqual(["1. Introduction", "1.1 Goals", "2. Method"]);
  });
  it("renumber when a section is added or moved", () => {
    const once = renumberHeadings(DOC);
    const out = renumberHeadings(once.replace("## 2 Method", "## Background\n\n## 2 Method"));
    expect(headingsIn(out).map((h) => h.text)).toContain("3 Method");
    expect(out).toContain("See [Section 3](#3-method)");
  });
  it("turned off, the numbers go and references read as the heading", () => {
    const out = renumberHeadings(renumberHeadings(DOC), false);
    expect(headingsIn(out).map((h) => h.text)).toEqual(["My paper", "Introduction", "Goals", "Method", "Setup", "Deep", "2026 in review"]);
    expect(out).toContain("See [Method](#method) and [the goals](#goals).");
  });
  it("turned on in a document that had none", () => {
    const out = renumberHeadings("# T\n\n## A\n\nSee [B](#b).\n\n## B\n", true);
    expect(out).toBe("# T\n\n## 1 A\n\nSee [Section 2](#2-b).\n\n## 2 B\n");
  });
  it("a document that doesn't number them is left exactly as it is", () => {
    const md = "# T\n\n## Intro\n\n## 2026 in review\n\n### 3 options\n\nSee [Intro](#intro), [here](#3-options), [Figure 1](#fig-a) and `[x](#intro)`.\n";
    expect(renumberHeadings(md)).toBe(md);
  });
  it("a link that reads as a numbered heading does, in a document that doesn't number them", () => {
    const md = "# T\n\n## How to read this\n\nGo to [10. Codemap](#10-codemap).\n\n## 10. Codemap\n";
    expect(renumberHeadings(md)).toBe(md);
  });
  it("a preface with no number before 1. Overview numbers nothing", () => {
    const md = "# T\n\n## How to read this\n\n## 1. Overview\n\n## 2. Parts\n";
    expect(renumberHeadings(md)).toBe(md);
  });
  it("headings in code are not headings", () => {
    const md = "# T\n\n## 1 A\n\n```md\n## Not one\n```\n\n## 7 B\n";
    expect(headingsIn(renumberHeadings(md)).map((h) => h.text)).toEqual(["T", "1 A", "2 B"]);
  });
  it("with no title, every heading is numbered", () => {
    expect(headingsIn(renumberHeadings("## 1 A\n\n## B\n\n## 5 C\n")).map((h) => h.text)).toEqual(["1 A", "2 B", "3 C"]);
  });
  it("one numbered heading alone numbers nothing", () => {
    const md = "# T\n\n## 1 thing I learned\n\n## Another\n\n### More\n";
    expect(renumberHeadings(md)).toBe(md);
    expect(headingsIn(renumberHeadings(md, true)).map((h) => h.text)).toEqual(["T", "1 thing I learned", "2 Another", "2.1 More"]);
  });
});

describe("a contents list", () => {
  const WITH = `# T

## Contents

<!-- simplesaurus:contents -->

- old

## 1 Intro

### 1.1 Goals

#### Deep

##### Deeper

## Method
`;
  const LIST = "- [1 Intro](#1-intro)\n  - [1.1 Goals](#11-goals)\n    - [1.1.1 Deep](#111-deep)\n- [2 Method](#2-method)";
  it("is rebuilt from the headings, three levels deep, without its own heading; the marker of before 0.2.1 is taken out", () => {
    const out = renumberHeadings(WITH);
    expect(out).toContain(`## Contents\n\n${LIST}\n\n## 1 Intro`);
    expect(out).not.toContain("simplesaurus:contents");
    expect(renumberHeadings(out)).toBe(out);
  });
  it("is known without a marker: a list of links to headings under a heading that reads Contents", () => {
    const md = "# T\n\n## Table of contents\n\n- [A](#a)\n- [Gone](#gone)\n\n## A\n\n### B\n\n## C\n";
    expect(rebuildContents(md)).toBe("# T\n\n## Table of contents\n\n- [A](#a)\n  - [B](#b)\n- [C](#c)\n\n## A\n\n### B\n\n## C\n");
    expect(findContents(md)).toMatchObject({ depth: 3, own: 1 });
  });
  it("somewhere else is one only by the line above it, which stays", () => {
    const md = "# T\n\nIn this paper:\n\n<!-- simplesaurus:contents -->\n\n- [A](#a)\n- [Old name](#old-name)\n\n## A\n\n## New name\n";
    const out = rebuildContents(md);
    expect(out).toBe("# T\n\nIn this paper:\n\n<!-- simplesaurus:contents -->\n\n- [A](#a)\n- [New name](#new-name)\n\n## A\n\n## New name\n");
    expect(rebuildContents(out)).toBe(out);
  });
  it("leaves every other list alone", () => {
    for (const md of [
      // Not links to headings.
      "# T\n\n## Contents\n\n- one\n- two\n\n## A\n\n## B\n",
      // Links to headings and something else.
      "# T\n\n## Contents\n\n- [A](#a)\n- see [B](#b) too\n\n## A\n\n## B\n",
      // Links to the headings, in order, but not under Contents: the writer's own list.
      "# T\n\nSee:\n\n- [A](#a)\n- [B](#b)\n\n## A\n\n## B\n\n## C\n",
      // Links to anchors that aren't this document's headings, in the writer's own words.
      "# T\n\n## Contents\n\n- [Getting started](#start)\n- [Reference](#ref)\n\n<a name=\"start\"></a>\n\n## A\n\n## B\n",
      // An item with more than its link under it.
      "# T\n\n## Contents\n\n- [A](#a)\n  1. a step\n- [B](#b)\n\n## A\n\n## B\n",
      // In code.
      "# T\n\n## Contents\n\n```\n- [A](#a)\n- [B](#b)\n```\n\n## A\n\n## B\n",
    ]) {
      expect(findContents(md), md).toBeNull();
      expect(renumberHeadings(md), md).toBe(md);
    }
  });
  it("stores a depth only when it isn't three levels, on a line above the list", () => {
    expect(rebuildContents("# T\n\n## A\n\n### B\n\n<!-- simplesaurus:contents 1 -->\n")).toBe("# T\n\n## A\n\n### B\n\n<!-- simplesaurus:contents 1 -->\n\n- [A](#a)\n");
    const two = addContents("# T\n\n## A\n\n### B\n\n#### C\n", 2)!;
    expect(two).toBe("# T\n\n## Contents\n\n<!-- simplesaurus:contents 2 -->\n\n- [A](#a)\n  - [B](#b)\n\n## A\n\n### B\n\n#### C\n");
    expect(renumberHeadings(two)).toBe(two);
    // Back to three levels: the line goes.
    expect(addContents(two)).toBe("# T\n\n## Contents\n\n- [A](#a)\n  - [B](#b)\n    - [C](#c)\n\n## A\n\n### B\n\n#### C\n");
  });
  it("is added under a heading of its own and removed, leaving the heading", () => {
    const md = "# T\n\nWords.\n\n## 1 A\n\n## 2 B\n";
    const added = addContents(md)!;
    expect(added).toBe("# T\n\nWords.\n\n## Contents\n\n- [1 A](#1-a)\n- [2 B](#2-b)\n\n## 1 A\n\n## 2 B\n");
    expect(removeContents(added)).toBe("# T\n\nWords.\n\n## Contents\n\n## 1 A\n\n## 2 B\n");
    expect(addContents("# T\n\nNo headings.\n")).toBeNull();
    expect(removeContents(md)).toBeNull();
  });
  it("takes a list whole: items with blank lines between them, and a link with a title", () => {
    const md = "# T\n\n## Contents\n\n- [A](#a \"The first\")\n\n- [Old](#old)\n\nAfter.\n\n## A\n\n## B\n";
    const out = rebuildContents(md);
    expect(out).toBe("# T\n\n## Contents\n\n- [A](#a)\n- [B](#b)\n\nAfter.\n\n## A\n\n## B\n");
    expect(rebuildContents(out)).toBe(out);
  });
  it("keeps the text that follows the list", () => {
    const out = rebuildContents("<!-- simplesaurus:contents -->\n\n- x\n  - y\n\nAfter.\n\n## A\n");
    expect(out).toBe("<!-- simplesaurus:contents -->\n\n- [A](#a)\n\nAfter.\n\n## A\n");
  });
});

describe("check", () => {
  it("reports a section reference that points at no heading", () => {
    expect(headingProblems("# T\n\n## 1 A\n\nSee [Section 4](#4-gone) and [[sec:nothing]].\n")).toHaveLength(2);
    expect(headingProblems(renumberHeadings(DOC))).toEqual([]);
  });
});

describe("the outline of headings from the editor", () => {
  it("is the same rule", () => {
    const o = outline([{ level: 1, text: "T" }, { level: 2, text: "1 A" }, { level: 3, text: "B" }, { level: 2, text: "9 C" }], true);
    expect(o.texts).toEqual(["T", "1 A", "1.1 B", "2 C"]);
    expect(o.slugs).toEqual(["t", "1-a", "11-b", "2-c"]);
  });
});
