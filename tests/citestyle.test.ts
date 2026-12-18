import { describe, expect, it } from "vitest";
import { inText, isNote, noteKeys, referenceAuthors, repositoryOwner, sourceInfo, sourceInfos, surname } from "../src/citestyle";
import { exportMarkdown } from "../cli/core";

describe("reading authors and year from an entry", () => {
  it.each([
    ["Lovelace, A., & Babbage, C. (2024). *Notes*. https://x", ["Lovelace", "Babbage"], "2024"],
    ["Vaswani, A., Shazeer, N., Parmar, N. (2017). Attention.", ["Vaswani", "Shazeer", "Parmar"], "2017"],
    ["Linux Foundation (2024). Valkey 8.0 release notes. https://valkey.io", ["Linux Foundation"], "2024"],
    ["Linux Foundation, 2024. Valkey.", ["Linux Foundation"], "2024"],
    ["Ada Lovelace & Charles Babbage (1843). Sketch.", ["Lovelace", "Babbage"], "1843"],
    ["Smith et al. (2020). Big study.", ["Smith"], "2020"],
    ["https://example.com/page (accessed 1 Jan 2025)", [], "2025"],
  ])("%s", (entry, names, year) => {
    const info = sourceInfo(entry);
    expect(info.names).toEqual(names);
    expect(info.year).toBe(year);
  });
  it("n.d. when undated", () => expect(sourceInfo("Redis Ltd. (n.d.). Docs.").year).toBe("n.d."));
});

describe("in-text forms", () => {
  const one = { names: ["Smith"], etAl: false, year: "2024" };
  const two = { names: ["Smith", "Lee"], etAl: false, year: "2024" };
  const three = { names: ["Smith", "Lee", "Wu"], etAl: false, year: "2024" };
  it("APA", () => {
    expect(inText("apa", one, false, "x")).toBe("(Smith, 2024)");
    expect(inText("apa", two, false, "x")).toBe("(Smith & Lee, 2024)");
    expect(inText("apa", two, true, "x")).toBe("Smith and Lee (2024)");
    expect(inText("apa", three, false, "x")).toBe("(Smith et al., 2024)");
  });
  it("Harvard / Chicago / MLA", () => {
    expect(inText("harvard", two, false, "x")).toBe("(Smith and Lee 2024)");
    expect(inText("chicago", three, true, "x")).toBe("Smith, Lee, and Wu (2024)");
    expect(inText("mla", one, false, "x")).toBe("(Smith)");
    expect(inText("mla", three, true, "x")).toBe("Smith et al.");
  });
  it("numbered styles leave the number alone", () => {
    expect(inText("ieee", one, false, "x")).toBeNull();
    expect(inText("numbers", one, true, "x")).toBeNull();
  });
  it("no author falls back to the given name, no year to n.d.", () => {
    expect(inText("apa", { names: [], etAl: false, year: null }, false, "“Valkey docs”")).toBe("(“Valkey docs”, n.d.)");
  });
});

describe("names", () => {
  it("surnames", () => {
    expect(surname("Ada Lovelace")).toBe("Lovelace");
    expect(surname("Guido van Rossum")).toBe("van Rossum");
    expect(surname("Lovelace, Ada")).toBe("Lovelace");
    expect(surname("Linux Foundation")).toBe("Linux Foundation");
  });
  it("reference list authors", () => {
    expect(referenceAuthors(["Vaswani, Ashish", "Shazeer, Noam"])).toBe("Vaswani, A., & Shazeer, N.");
    expect(referenceAuthors(["Ada Lovelace"])).toBe("Lovelace, A.");
    expect(referenceAuthors(["Linux Foundation"])).toBe("Linux Foundation");
  });
});

describe("same author, same year", () => {
  it("gets letters in order of first citation, as APA requires", async () => {
    const { sourceInfos } = await import("../src/citestyle");
    const entries = new Map([
      ["a", "DataMasque (2026). *pool.py*, lines 1–10 [Source code]."],
      ["b", "DataMasque (2026). *pool.py*, lines 23–72 [Source code]."],
      ["c", "Lovelace, A. (1843). Notes."],
      ["d", "Redis Ltd. (n.d.). Docs."],
      ["e", "Redis Ltd. (n.d.). Blog."],
    ]);
    const infos = sourceInfos(entries, ["b", "c", "a", "e", "d"]);
    expect(inText("apa", infos.get("b")!, false, "x")).toBe("(DataMasque, 2026a)");
    expect(inText("apa", infos.get("a")!, false, "x")).toBe("(DataMasque, 2026b)");
    expect(inText("apa", infos.get("c")!, false, "x")).toBe("(Lovelace, 1843)");
    expect(inText("apa", infos.get("e")!, false, "x")).toBe("(Redis Ltd., n.d.-a)");
  });
});

describe("author names from page metadata", () => {
  it("splits several authors given as one string", () => {
    expect(referenceAuthors(["Robin Hänni & Marcin Wojnarowski"])).toBe("Hänni, R., & Wojnarowski, M.");
    expect(referenceAuthors(["Ada Lovelace and Charles Babbage"])).toBe("Lovelace, A., & Babbage, C.");
    expect(referenceAuthors(["Johnson & Johnson Inc."])).toBe("Johnson & Johnson Inc.");
  });
  it("uses a repository's owner when there is no author", () => {
    expect(repositoryOwner("https://github.com/fancy-regex/fancy-regex")).toBe("fancy-regex");
    expect(repositoryOwner("https://github.com/topics/regex")).toBeNull();
    expect(repositoryOwner("https://docs.python.org/3.12/")).toBeNull();
  });
});

describe("works with no author", () => {
  it("are cited by their title, from entries that start with the year", () => {
    const info = sourceInfo("(2026). *Geophagia*. <https://en.wikipedia.org/wiki/Geophagia> (accessed 17 Nov 2026)");
    expect(info).toMatchObject({ names: [], year: "2026", title: "Geophagia" });
    expect(inText("apa", info, false, "x")).toBe("(Geophagia, 2026)");
    expect(inText("apa", info, true, "x")).toBe("Geophagia (2026)");
    expect(inText("harvard", info, false, "x")).toBe("(Geophagia 2026)");
    expect(inText("mla", info, false, "x")).toBe("(Geophagia)");
  });

  it("are cited by their title, from title-first entries (APA)", () => {
    const info = sourceInfo("*Patterns of caching in distributed systems: A survey*. (2024). example.org. <https://example.org/x>");
    expect(info).toMatchObject({ names: [], year: "2024", title: "Patterns of caching in distributed systems: A survey" });
    expect(inText("apa", info, false, "x")).toBe("(Patterns of caching, 2024)");
  });

  it("keep organisations and people as authors", () => {
    expect(sourceInfo("Redis Ltd. (2024). *Valkey*. <https://redis.io>").names).toEqual(["Redis Ltd."]);
    expect(inText("apa", sourceInfo("Lovelace, A. (1843). *Notes*. <https://x.org>"), false, "x")).toBe("(Lovelace, 1843)");
  });
});

describe("a note of the writer's is not a source", () => {
  it.each([
    ["By Danie Els in the absence of the author.", true],
    ["See the appendix for the full table.", true],
    ["Lovelace, A. (1843). *Notes*. <https://x.org>", false],
    ["*Google AI search tells users to eat rocks*. https://bbc.com/x (accessed 17 Nov 2026)", false],
    ["https://example.com/page", false],
    ["Knuth, D. *The TeXbook*. Addison-Wesley.", false],
    ["", false],
  ])("%s", (entry, note) => expect(isNote(entry)).toBe(note));

  const md = "# T\n\nA claim.[^src] An aside.[^aside]\n\n[^src]: Lovelace, A. (1843). *Notes*. <https://x.org>\n[^aside]: By the editor, not the author.\n";
  it("is found by its name", () => expect([...noteKeys(md)]).toEqual(["aside"]));
  it("has no in-text form", () => {
    const infos = sourceInfos(new Map([["aside", "By the editor, not the author."]]), ["aside"]);
    expect(inText("apa", infos.get("aside")!, false, "aside")).toBeNull();
  });
  it("keeps its marker in exported Markdown, where a source is cited in the text", () => {
    const out = exportMarkdown(md, "apa");
    expect(out).toContain("A claim. (Lovelace, 1843)[^src]");
    expect(out).toContain("An aside.[^aside]");
  });
});

describe("a source with only a title", () => {
  it("is cited by its title, never by its name in the file", () => {
    const info = sourceInfo("*Google AI search tells users to glue pizza and eat rocks*. https://www.bbc.com/news/articles/cd11gzejgz4o (accessed 17 Nov 2026)");
    expect(info.title).toBe("Google AI search tells users to glue pizza and eat rocks");
    expect(inText("apa", info, false, "“bbc-cd11gzejgz4o”")).not.toContain("bbc-");
  });
});
