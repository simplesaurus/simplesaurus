// The built-in guide (src/docs/guide.md) renders as written: a table cut
// in two by a paragraph shows its later rows as a line of pipes.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { micromark } from "micromark";
import { gfm, gfmHtml } from "micromark-extension-gfm";

const guide = fs.readFileSync(`${__dirname}/../src/docs/guide.md`, "utf8");

describe("the guide", () => {
  it("has no table rows left outside a table", () => {
    const html = micromark(guide, { extensions: [gfm()], htmlExtensions: [gfmHtml()] });
    // A row that is part of a table is a <tr>; one that isn't is left in
    // the page as a line starting with a pipe.
    const stray = html.split("\n").filter((line) => /^(<p>)?\|\s/.test(line)).map((line) => line.slice(0, 60));
    expect(stray).toEqual([]);
  });
});
