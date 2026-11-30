// What Simplesaurus asks Claude agents to do (ai-prompts.ts).
import { describe, expect, it } from "vitest";
import { addressPrompt, authorSession, reviewPrompt } from "../src/ai-prompts";
import { aiSessionsBody } from "../src/format/ai-use";
import { writeMeta } from "../src/format/meta";

const doc = { id: 'Clients/Acme "Q3" plan.md', title: "Q3 plan" };
const withSessions = (...s: [string, number, number][]) =>
  `# Q3 plan\n\nText.\n\n${writeMeta("ai", "", aiSessionsBody(s.map(([id, words, reviews]) => ({ id, words, reviews, first: "2026-11-30", last: "2026-11-30", url: null, models: [] }))))}\n`;

describe("agent prompts", () => {
  it("name the document with its id quoted for the shell", () => {
    expect(reviewPrompt(doc)).toContain('simplesaurus read "Clients/Acme \\"Q3\\" plan.md"');
    expect(reviewPrompt(doc)).toContain("“Q3 plan”");
    expect(reviewPrompt(doc)).not.toContain("simplesaurus review");
  });

  it("tell a resumed session this is a separate request, and use what it knows", () => {
    const p = addressPrompt(doc, true);
    expect(p).toMatch(/^\[From Simplesaurus: the user pressed "Address suggestions" on a document you wrote\.\]/);
    expect(p).toContain("This is a new request, separate from anything else you were doing.");
    expect(p).toContain("You wrote most of it earlier in this conversation");
    expect(p).toContain('simplesaurus review "Clients/Acme \\"Q3\\" plan.md" accept <n>');
    expect(addressPrompt(doc, false)).not.toContain("You wrote most of it");
  });

  it("go back to the session that wrote most of the document, not a reviewer", () => {
    const a = "5fa0040a-339a-4268-a666-606bb71ab8ed";
    const b = "238c32cd-0b1e-4c55-9d3e-2a1f0e6c9b77";
    expect(authorSession(withSessions([b, 0, 9], [a, 800, 0]))).toBe(a);
    expect(authorSession(withSessions([b, 0, 9]))).toBeNull();
    expect(authorSession("# Plain\n")).toBeNull();
  });
});
