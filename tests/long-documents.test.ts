// What a save and the command's reading do in a long document (100,000
// words is an ordinary one here) grows with its length, not with its
// square: four times the document, about four times the work. Compared with
// itself, so that a slow or busy computer passes too.
import { describe, expect, it } from "vitest";
import { checkDocument, normalise, outline } from "../cli/core";

const doc = (sections: number) =>
  `# Long\n\n${Array.from({ length: sections }, (_, i) => `## Part ${i}\n\nSome words in part ${i}, with \`code\` and a [link](#part-${i}).\n\n- one\n- two\n\nMore words.\n`).join("\n")}`;

/** The quickest of a few runs: the one least disturbed by other work. */
function quickest(run: () => unknown): number {
  let best = Infinity;
  for (let i = 0; i < 4; i++) {
    const t = performance.now();
    run();
    best = Math.min(best, performance.now() - t);
  }
  return best;
}

describe("long documents", () => {
  for (const [name, run] of [["a save", normalise], ["the outline", outline], ["the check", checkDocument]] as const)
    it(`${name} grows with the document`, () => {
      const [small, large] = [doc(400), doc(1600)];
      run(small);
      const times = quickest(() => run(large)) / quickest(() => run(small));
      expect(times).toBeLessThan(10); // (Its square: 16.)
    }, 60_000);
});
