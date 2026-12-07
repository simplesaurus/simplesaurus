// Pictures embedded as Obsidian writes them (embeds.ts, doc-links.ts).
import { describe, expect, it } from "vitest";
import { embedsIn, wikilinksIn } from "../src/doc-links";
import { embedOf } from "../src/embeds";
import { isPicture } from "../src/local-images";

describe("a picture embedded as Obsidian writes it", () => {
  it("is found in text, and isn't a link to a document", () => {
    const text = "See ![[chart.png]] and ![[Pasted image 2024.jpg|300]], not [[Note]], ![[Note]] or [[fig:one]].";
    expect(embedsIn(text).map((e) => e[2])).toEqual(["chart.png", "Pasted image 2024.jpg|300"]);
    expect(wikilinksIn(text).map((e) => e[2])).toEqual(["Note", "Note"]);
  });

  it("names its file and may give a width", () => {
    expect(embedOf("chart.png")).toEqual({ file: "chart.png", width: null });
    expect(embedOf("folder/chart.png|300")).toEqual({ file: "folder/chart.png", width: 300 });
    expect(embedOf("chart.png|640x480")).toEqual({ file: "chart.png", width: 640 });
    expect(embedOf("chart.png|a caption")).toEqual({ file: "chart.png", width: null });
  });

  it("is drawn only for the kinds of picture the app shows", () => {
    expect(["a.png", "b.JPG", "c.pdf", "d.mp4"].map(isPicture)).toEqual([true, true, false, false]);
  });
});
