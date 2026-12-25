vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { describe, expect, it, vi } from "vitest";
import { Schema, type Node as PMNode } from "@milkdown/kit/prose/model";
import { Vocabulary } from "../src/word-completion";

const schema = new Schema({ nodes: { doc: { content: "block+" }, text: {}, paragraph: { group: "block", content: "text*" } } });
const para = (t: string) => schema.nodes.paragraph!.create(null, t ? schema.text(t) : null);
const doc = (...blocks: (string | PMNode)[]) => schema.nodes.doc!.create(null, blocks.map((b) => (typeof b === "string" ? para(b) : b)));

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
    v.setDocument(doc("The anonymous survey. The anonymous form. Anonymous answers."));
    expect(v.complete("ano")).toBe("nymous");
  });

  it("stays quiet for short beginnings, nearly finished words and unknown ones", () => {
    expect(vocab().complete("an")).toBeNull();
    expect(vocab().complete("databas")).toBeNull();
    expect(vocab().complete("xyl")).toBeNull();
    // A word only in this document, once, may be the one being typed.
    const v = new Vocabulary();
    v.setDocument(doc("Some unfinished"));
    expect(v.complete("unf")).toBeNull();
    // Twice counts, whatever the case.
    v.setDocument(doc("Anonymisation matters. We do anonymisation."));
    expect(v.complete("anon")).toBe("ymisation");
  });

  it("suggests dictionary words", () => {
    const v = new Vocabulary();
    v.setExtra(["Kubernetes", "k8s"]);
    expect(v.complete("Kub")).toBe("ernetes");
  });

  it("following a document's changes knows what reading it afresh does", () => {
    const words = ["anonymous", "anonymity", "Anonymous", "database", "databank", "kestrel", "kestrels", "Kestrel", "simple", "simpler"];
    let seed = 7;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const text = () => Array.from({ length: random(5) }, () => words[random(words.length)]).join(" ");
    const following = vocab();
    let blocks = [para("anonymous anonymous")];
    for (let i = 0; i < 400; i++) {
      const at = random(blocks.length + 1);
      blocks = [...blocks.slice(0, at), ...Array.from({ length: random(3) }, () => para(text())), ...blocks.slice(at + random(3))];
      if (!blocks.length) blocks = [para("")];
      // (The same paragraph twice: counted twice.)
      if (random(6) === 0) blocks = [...blocks, blocks[0]!];
      following.setDocument(doc(...blocks));
      const afresh = vocab();
      afresh.setDocument(doc(...blocks));
      for (const typed of ["ano", "Ano", "dat", "kes", "Kes", "sim"]) expect(following.complete(typed)).toBe(afresh.complete(typed));
    }
  });
});
