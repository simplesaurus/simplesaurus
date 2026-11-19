vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { describe, expect, it, vi } from "vitest";
import { Vocabulary } from "../src/word-completion";

const vocab = () => {
  const v = new Vocabulary();
  v.setLibrary([["anonymisation", 12], ["anonymous", 3], ["DataMasque", 30], ["database", 8], ["databases", 2], ["Simplesaurus", 5]]);
  return v;
};

describe("word completion", () => {
  it("finishes the most used word that starts as typed", () => {
    expect(vocab().complete("ano")).toBe("nymisation");
    expect(vocab().complete("Dat")).toBe("aMasque");
    expect(vocab().complete("dat")).toBe("abase");
  });

  it("keeps the case as typed, and capitals at the start of a sentence", () => {
    expect(vocab().complete("Anon")).toBe("ymisation");
    // "plain" doesn't finish a name written with a capital.
    expect(vocab().complete("plain")).toBeNull();
    expect(vocab().complete("DAT")).toBeNull();
  });

  it("prefers this document's words", () => {
    const v = vocab();
    v.setDocument("The anonymous survey. The anonymous form. Anonymous answers.");
    expect(v.complete("ano")).toBe("nymous");
  });

  it("stays quiet for short beginnings, nearly finished words and unknown ones", () => {
    expect(vocab().complete("an")).toBeNull();
    expect(vocab().complete("databas")).toBeNull();
    expect(vocab().complete("xyl")).toBeNull();
    // A word only in this document, once, may be the one being typed.
    const v = new Vocabulary();
    v.setDocument("Some unfinished");
    expect(v.complete("unf")).toBeNull();
    // Twice counts, whatever the case.
    v.setDocument("Anonymisation matters. We do anonymisation.");
    expect(v.complete("anon")).toBe("ymisation");
  });

  it("suggests dictionary words", () => {
    const v = new Vocabulary();
    v.setExtra(["Kubernetes", "k8s"]);
    expect(v.complete("Kub")).toBe("ernetes");
  });
});
