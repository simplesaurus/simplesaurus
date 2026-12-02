// @vitest-environment jsdom
// The law of saving a file unchanged: what the editor writes for a document
// is what it writes again when that file is opened. A document that kept
// changing each time it was opened and saved (an escape added each time, a
// list renumbered) would show as changed in history and sync with nothing
// typed. tests/roundtrip.test.ts checks documents someone wrote; this one,
// documents put together at random (tests/gen/markdown.ts).
import { describe, expect, it, vi } from "vitest";
import fc from "fast-check";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { saved } from "./gen/editor";
import { plainDoc, sharpDoc } from "./gen/markdown";
import { RUNS, SLOW_LAW_MS, breathe } from "./gen/runs";

// Each case makes two editors, so these try fewer than the other laws.
const runs = Math.max(20, Math.round(RUNS / 10));

/** The words of a document in order, without its marks, and without the
 *  numbers of a numbered list, which saving may change: lists one after
 *  another are one list in Markdown, numbered on from the first, so three
 *  short ones come back numbered 1 to 10. (Nor a lone digit elsewhere.) */
const wordsOf = (md: string) => (md.replace(/^[ \t]*\d+[.)](?=[ \t]|$)/gm, "").match(/[\p{L}\p{N}\p{Extended_Pictographic}]+/gu) ?? []).filter((w) => !/^\d$/.test(w));

vi.setConfig({ testTimeout: SLOW_LAW_MS });

describe("the law of saving a file unchanged", () => {
  it("a document of ordinary words keeps every word in order when saved, and once saved is saved the same again", async () => {
    await fc.assert(
      fc.asyncProperty(plainDoc, async (md) => {
        await breathe();
        const once = await saved(md);
        expect(wordsOf(once)).toEqual(wordsOf(md));
        expect(await saved(once)).toBe(once);
      }),
      {
        numRuns: runs,
        // Cases that broke the law once, tried first for ever.
        examples: [
          // Three numbered lists in a row are one list of ten: "10" was
          // counted as a word the document never had.
          ["1. *cache*\n2. cache\n3. cache\n4. **cache**\n\n1. cache\n2. cache\n3. [^redis]\n4. cache\n\n1. cache\n2. [^redis]\n\n[^redis]: A source, <https://example.com/redis>\n"],
        ],
      },
    );
  });

  it("so is one whose words hold the characters Markdown reads as marks", async () => {
    await fc.assert(
      fc.asyncProperty(sharpDoc, async (md) => {
        await breathe();
        const once = await saved(md);
        expect(await saved(once)).toBe(once);
      }),
      { numRuns: runs },
    );
  });
});
