// Harper itself, in plain Node (its WebAssembly module is too slow to load
// in the simulated browser). Its positions count UTF-16 units, as
// JavaScript strings and ProseMirror positions do, so text masked the way
// checkableText masks it lines up with the document.
import { describe, expect, it } from "vitest";
import { LocalLinter, Dialect } from "harper.js";
import { binaryInlined } from "harper.js/binaryInlined";

describe("Harper, on this machine", () => {
  it("finds problems at the right positions, after emoji and masked code", async () => {
    // "A 🔥 note: we recieve the the data in `code` daily. https://x.io", masked:
    const text = "A 🔥 note: we recieve the the data in        daily.              ";
    const linter = new LocalLinter({ binary: binaryInlined, dialect: Dialect.British });
    await linter.setup();
    const found = (await linter.lint(text, { language: "plaintext" })).map((l) => [l.lint_kind(), text.slice(l.span().start, l.span().end)]);
    expect(found).toContainEqual(["Spelling", "recieve"]);
    expect(found).toContainEqual(["Repetition", "the the"]);
    expect(found.some(([, t]) => t === "colour")).toBe(false);
  }, 60000);

  it("British English accepts British spellings", async () => {
    const linter = new LocalLinter({ binary: binaryInlined, dialect: Dialect.British });
    await linter.setup();
    const lints = await linter.lint("The colour of the organisation's centre.", { language: "plaintext" });
    expect(lints.filter((l) => l.lint_kind() === "Spelling")).toHaveLength(0);
  }, 60000);
});

import { isLikelyName, namesIn, touchesSkipped } from "../src/grammar";

describe("names and code aren't spelling mistakes", () => {
  const t = "DataMasque masks Infomix and SQL. Informix works. Teh cat sat.";
  const at = (w: string) => [t.indexOf(w), t.indexOf(w) + w.length] as const;
  const names = namesIn([t, "We tested Informix today."]);
  it("treats names as names", () => {
    for (const w of ["DataMasque", "Infomix", "SQL", "Informix"]) expect(isLikelyName(t, ...at(w), names), w).toBe(true);
    // A capitalised word at the start of a sentence that is never used as a name is still checked.
    expect(isLikelyName(t, ...at("Teh"), names)).toBe(false);
    expect(isLikelyName(t, ...at("cat"), names)).toBe(false);
  });
  it("drops issues that touch blanked-out code", () => {
    expect(touchesSkipped({ start: 5, end: 6 }, [[6, 18]])).toBe(true);
    expect(touchesSkipped({ start: 19, end: 22 }, [[6, 18]])).toBe(false);
  });
});
