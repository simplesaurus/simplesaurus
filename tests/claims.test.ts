import { describe, expect, it } from "vitest";
import { claimKey, claimReasons, claimsInMarkdown, notClaims, notClaimsBlock, sentences } from "../src/claims";

const kinds = (s: string) => claimReasons(s).map((r) => r.kind);

describe("claims that may need a source", () => {
  it("spots the marks of a claim", () => {
    expect(kinds("Masking cuts breach costs by 40% on average.")).toEqual(["number"]);
    expect(kinds("Studies show that most breaches start with stolen passwords.")).toContain("attribution");
    expect(kinds("It is widely accepted that test data should never be real data.")).toEqual(["attribution"]);
    expect(kinds("PostgreSQL is the most popular open-source database today.")).toEqual(["superlative"]);
    expect(kinds("The GDPR came into force in 2018 across the whole EU.")).toEqual(["history"]);
    expect(kinds("Sleep deprivation has been shown to reduce reaction times.")).toEqual(["research"]);
    expect(kinds("Redis is 3 times faster than the old cache for reads.")).toEqual(["number"]);
  });

  it("leaves alone ordinary sentences, questions and the writer's own results", () => {
    expect(kinds("Run the installer and choose a folder for the library.")).toEqual([]);
    expect(kinds("Does masking cut breach costs by 40% on average?")).toEqual([]);
    expect(kinds("In our tests the new cache was 3 times faster than the old one.")).toEqual([]);
    expect(kinds("This change reduces memory use by 25% on the large fixtures.")).toEqual([]);
    expect(kinds("We released version 2 in 2024 after the beta period.")).toEqual([]);
    // Others' findings still need a source, even in a sentence about us.
    expect(kinds("According to Gartner, our sector spends the most on security.")).toContain("attribution");
  });

  it("splits sentences without breaking at abbreviations or decimals", () => {
    expect(sentences("Use e.g. a mask. Version 2.5 is out! Dr. Smith agrees.").map((s) => s.text)).toEqual(["Use e.g. a mask.", "Version 2.5 is out!", "Dr. Smith agrees."]);
  });

  it("finds uncited claims in a file, skipping cited ones, code and the reference list", () => {
    const md = [
      "# Report",
      "",
      "Masking cuts breach costs by 40% on average. We then set it up.",
      "",
      "Breaches cost firms $4 million each on average [^ibm].",
      "",
      "Some context first. Then the claim: 60% of firms mask test data. All of this is from one survey [^s].",
      "",
      "```",
      "rate = 40% faster in 2019",
      "```",
      "",
      "- Studies show users reuse passwords everywhere.",
      "",
      "| 2019 | 40% |",
      "",
      "[^ibm]: IBM (2024). *Cost of a Data Breach*. In 2024 it was 4.88 million.",
      "[^s]: Survey.",
    ].join("\n");
    expect(claimsInMarkdown(md).map((c) => c.text)).toEqual(["Masking cuts breach costs by 40% on average.", "Studies show users reuse passwords everywhere."]);
  });

  it("remembers “Not a claim” by the sentence's words, in a hidden block", () => {
    const s = "Masking cuts breach costs by 40% on average.";
    expect(claimKey(s)).toBe(claimKey("Masking  cuts breach costs by 40% on average [^x]"));
    expect(claimKey(s)).not.toBe(claimKey("Masking cuts breach costs by 50% on average."));
    const md = `# R\n\n${s}\n\n${notClaimsBlock([claimKey(s)])}\n`;
    expect(notClaims(md).has(claimKey(s))).toBe(true);
    expect(claimsInMarkdown(md)).toEqual([]);
  });

  it("marks a sentence with code in it as not a claim, through the command", async () => {
    const { markNotClaim } = await import("../cli/core");
    const md = "# R\n\nIt is 40% faster than `regex` on long lines.\n";
    expect(claimsInMarkdown(md).map((c) => c.text)).toEqual(["It is 40% faster than `regex` on long lines."]);
    const r = markNotClaim(md, "40% faster");
    expect(r.md).toContain("<!-- simplesaurus:not-claims");
    expect(claimsInMarkdown(r.md)).toEqual([]);
    expect(() => markNotClaim(r.md, "40% faster")).toThrow(/No flagged claim/);
  });
});

describe("the local model's claim check from the command line (simplesaurus claims)", () => {
  const md = [
    "# R",
    "",
    "Masking cuts breach costs by 40% on average.",
    "",
    "Passwords were first used on time-sharing computers at MIT.",
    "",
    "Postgres stores rows in pages on disk [^pg]. Indexes point at those pages.",
    "",
    "We chose Postgres because the team already knows it well.",
    "",
    "Short one.",
    "",
    "[^pg]: Postgres docs.",
  ].join("\n");

  it("asks about the uncited sentences the rules don't flag, as the app does", async () => {
    const { sentencesForModel } = await import("../cli/core");
    // Not the rule-flagged figure, the cited paragraph, the writer's own
    // decision, or a fragment too short to be a claim.
    expect(sentencesForModel(md)).toEqual(["Passwords were first used on time-sharing computers at MIT."]);
  });

  it("lists the sentences the model flags, and not-claim stops it asking", async () => {
    const { markNotClaim, modelClaims, sentencesForModel } = await import("../cli/core");
    const s = "Passwords were first used on time-sharing computers at MIT.";
    expect(modelClaims(md, new Map([[s, 0.83]]))).toEqual([{ text: s, chance: 0.83 }]);
    expect(modelClaims(md, new Map([[s, 0.4]]))).toEqual([]);
    const r = markNotClaim(md, "time-sharing");
    expect(r.sentence).toBe(s);
    expect(sentencesForModel(r.md)).toEqual([]);
    expect(modelClaims(r.md, new Map([[s, 0.83]]))).toEqual([]);
  });
});
