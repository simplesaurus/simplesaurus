// The rules `simplesaurus check` adds for a codebase guide (cli/guide-check.ts).
import { describe, expect, it } from "vitest";
import { checkDocument, diagramBlock } from "../cli/core";
import { guideCommit, guideProblems } from "../cli/guide-check";

const entry = (sha: string, extra = "") => `Acme (2026). *src/app.ts*, lines 1–9 [Source code${extra}]. github.com/acme/app, commit \`${sha}\`. <https://github.com/acme/app/blob/${sha}/src/app.ts#L1-L9>`;

function guide(opts: { layers?: string; codemapRow?: string; part?: string; question?: string; sha?: string; dirty?: boolean } = {}) {
  const layers = diagramBlock("layers", opts.layers ?? "Server\nStore").markdown;
  return `# Codebase guide: App

**Date:** 2026-11-30 · **Commit:** \`abc1234def\` · **Written for:** new developers

## 1. What it does

It serves files.[^a]

## 2. Words you'll meet

- **Server**: answers requests.
- **Store** — keeps files.

## 3. The big picture

${layers}

## 5. The parts

### Server

${opts.part ?? "#### Its job\n\nAnswers.\n\n#### Where to start reading\n\nmain.\n\n#### Rules it keeps\n\nNone."}

## 10. Codemap: where is…?

| To find | Look at | Lines |
|---|---|---|
${opts.codemapRow ?? "| where requests arrive | `serve` | [^a] |"}

## 11. Questions this guide answers

- ${opts.question ?? "[What is it for?](#1-what-it-does)"}

[^a]: ${entry(opts.sha ?? "abc1234def", opts.dirty ? ", with uncommitted changes" : "")}
`;
}

const kinds = (md: string) => guideProblems(md).map((p) => p.kind);

describe("codebase guide checks", () => {
  it("a finished guide has no guide problems, and other documents get none", () => {
    expect(guideCommit(guide())).toBe("abc1234def");
    expect(guideProblems(guide())).toEqual([]);
    expect(guideProblems("# Notes\n\n| a | b |\n|---|---|\n| x | y |\n")).toEqual([]);
  });

  it("finds code cited at another commit, or uncommitted", () => {
    expect(kinds(guide({ sha: "fff0000aaa" }))).toEqual(["unpinned code"]);
    expect(kinds(guide({ dirty: true }))).toEqual(["unpinned code"]);
  });

  it("finds a codemap row that cites no lines", () => {
    expect(guideProblems(guide({ codemapRow: "| where files are kept | `Store` | |" })).map((p) => p.detail)).toEqual([
      "The codemap row “where files are kept” cites no code: cite the lines it points to.",
    ]);
  });

  it("takes a row with nothing but a name as a group's heading", () => {
    expect(guideProblems(guide({ codemapRow: "| **Server** | | |\n| where requests arrive | `serve` | [^a] |" }))).toEqual([]);
  });

  it("finds a diagram box the glossary hasn't introduced", () => {
    expect(guideProblems(guide({ layers: "Server (src/server)\nCache | Store" })).map((p) => p.detail)).toEqual([
      "“Cache” in a layers diagram isn't in Words you'll meet or a part's heading: introduce it there, or use the name it has.",
    ]);
  });

  it("finds a part without its subsections, unless it moved to its own document", () => {
    expect(kinds(guide({ part: "#### Its job\n\nAnswers." }))).toEqual(["missing part subsection", "missing part subsection"]);
    expect(guideProblems(guide({ part: "Answers requests. See [[Server]]." }))).toEqual([]);
  });

  it("finds a question with no link to its answer", () => {
    expect(kinds(guide({ question: "Why is it built like this?" }))).toEqual(["unanswered question"]);
  });

  it("is part of check", () => {
    expect(checkDocument(guide({ question: "Why?" })).some((p) => p.kind === "unanswered question")).toBe(true);
  });
});
