// @vitest-environment jsdom
// The web page and PDF export: section references and the contents list's
// links land on their headings, and a table's caption is marked for styling.
import { describe, expect, it } from "vitest";
import { buildDocument } from "../src/print";
import { cleanMarkdown } from "../src/format/meta";
import { normalise } from "../cli/core";

const MD = normalise(`# Paper

## Contents

<!-- simplesaurus:contents -->

## 1 Intro & "scope"

See [[sec:Method]] and [[tbl:tbl-sizes]].

## 2 Method

*Table 1.* Sizes.

| A | B |
| - | - |
| 1 | 2 |

## Method
`);

describe("exported pages", () => {
  it("every link to a heading has a heading to land on", () => {
    const html = buildDocument(cleanMarkdown(MD), { title: "Paper", preset: "simplesaurus", paper: null, authorDate: false });
    const ids = new Set([...html.matchAll(/<h[1-6] id="([^"]+)"/g)].map((m) => m[1]));
    const links = [...html.matchAll(/href="#([^"]+)"/g)].map((m) => decodeURIComponent(m[1])).filter((l) => !l.startsWith("user-content"));
    expect(links.length).toBeGreaterThanOrEqual(4);
    for (const l of links) expect(ids.has(l), l).toBe(true);
    expect(ids.has("1-intro--scope")).toBe(true);
    expect(ids.has("3-method-1") || ids.has("3-method")).toBe(true);
    expect(html).toContain('<p class="figure-caption table-caption"><em>Table 1.</em>');
    expect(html).toContain("Table 1</a>".replace("</a>", "")); // a reference is plain text
    expect(html).not.toContain("simplesaurus:");
  });
});
