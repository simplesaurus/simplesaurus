import { describe, expect, it } from "vitest";
import { evaluationText } from "../cli/local-ai";

describe("simplesaurus source check-ai", () => {
  it("words the result as the app does: verdict, score line, passages, caveat", () => {
    const text = evaluationText({ score: 0.42, verdict: "some", words: 1234, model: "Qwen2.5 1.5B", passages: [{ text: "A passage.", score: 1.1 }] });
    expect(text.split("\n")).toEqual([
      "Some of this reads like AI-generated text",
      "Score 0.42 (below 0 is typical of human writing) · 1,234 words · Qwen2.5 1.5B",
      "",
      "Passages that read most like AI:",
      "- (score 1.10) “A passage.”",
      "",
      expect.stringMatching(/^A warning sign to look closer, not proof\./),
    ]);
  });

  it("shows no passages for typical human writing", () => {
    const text = evaluationText({ score: -1.2, verdict: "human", words: 300, model: "Qwen2.5 1.5B", passages: [{ text: "A passage.", score: -0.5 }] });
    expect(text).toMatch(/^Reads like typical human writing\n/);
    expect(text).not.toContain("Passages");
  });
});
