// @vitest-environment jsdom
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { describe, expect, it, vi } from "vitest";
import { Schema } from "@milkdown/kit/prose/model";
import { citationNodes, entryFields, entryFor, entryUrl, type Citation } from "../src/references";
import { lineLink } from "../src/cite-dialog";

const schema = new Schema({
  nodes: { doc: { content: "block+" }, paragraph: { group: "block", content: "inline*" }, footnote_definition: { group: "block", content: "paragraph", attrs: { label: {} } }, text: { group: "inline" } },
  marks: { emphasis: {}, link: { attrs: { href: {} } } },
});
const entry = (c: Citation) => schema.nodes.footnote_definition.create({ label: "k" }, schema.nodes.paragraph.create(null, citationNodes(schema, c)));

describe("citation window", () => {
  it("reads back the details it wrote, so a citation can be edited", () => {
    const cases: Citation[] = [
      { authors: ["Lovelace, A."], date: "1843", title: "Notes on the Analytical Engine", container: "Taylor's Scientific Memoirs", url: "https://example.org/notes", accessed: "3 Jan 2026", source: "none" },
      { authors: [], date: "2024", title: "Valkey 8.0 performance", container: "Linux Foundation", url: "https://valkey.io/blog", accessed: "1 Feb 2026", source: "none" },
      { authors: ["Smith, J.", "Jones, K."], date: "2020", title: "A study", url: "", doi: "10.1000/xyz123", accessed: "5 May 2026", source: "none" },
    ];
    for (const c of cases) {
      const back = entryFields(entry(c))!;
      expect(back, c.title).not.toBeNull();
      expect(back.title).toBe(c.title);
      expect(back.date).toBe(c.date);
      expect(back.accessed).toBe(c.accessed);
      expect(back.doi ?? back.url).toBe(c.doi ?? c.url);
      // Written again from what was read, it's the same entry.
      expect(entry(back).textContent).toBe(entry(c).textContent);
    }
  });

  it("takes the page's address, not its site's name that became a link", () => {
    const link = (text: string, href: string) => schema.text(text, [schema.marks.link.create({ href })]);
    const url = "https://www.example.org/guide/a.html";
    const def = schema.nodes.footnote_definition.create({ label: "a" }, schema.nodes.paragraph.create(null, [
      link("www.example.org", "http://www.example.org"), schema.text(" (n.d.). "), schema.text("T", [schema.marks.emphasis.create()]), schema.text(". "), link(url, url), schema.text(" (accessed 1 Jan 2026)"),
    ]));
    expect(entryUrl(def)).toBe(url);
    const doc = schema.nodes.doc.create(null, [def]);
    expect(entryFor(doc, url)).toBe("a");
    expect(entryFor(doc, "https://example.org")).toBeNull();
    const back = entryFields(def)!;
    expect(back.url).toBe(url);
    // Saved from the window, the name is no longer a link.
    expect(entry(back).textContent).toBe(`example.org (n.d.). T. ${url} (accessed 1 Jan 2026)`);
  });

  it("reads an address in plain text whole, brackets and all", () => {
    const def = schema.nodes.footnote_definition.create({ label: "a" }, schema.nodes.paragraph.create(null, [schema.text("X (2020). T. https://example.org/Foo_(bar).")]));
    expect(entryUrl(def)).toBe("https://example.org/Foo_(bar)");
    expect(entryFor(schema.nodes.doc.create(null, [def]), "https://example.org/Foo_(bar)")).toBe("a");
  });

  it("leaves hand-written entries to be edited as text", () => {
    const hand = schema.nodes.footnote_definition.create({ label: "k" }, schema.nodes.paragraph.create(null, [schema.text("See the meeting notes from Tuesday.")]));
    expect(entryFields(hand)).toBeNull();
  });

  it("links lines the way each host does", () => {
    const f = { commit: "abc123", path: "src/a b.rs" };
    expect(lineLink({ ...f, web: "https://github.com/o/r", host_kind: "github" }, 10, 20)).toBe("https://github.com/o/r/blob/abc123/src/a%20b.rs#L10-L20");
    expect(lineLink({ ...f, web: "https://gitlab.example.com/g/r", host_kind: "gitlab" }, 7, 7)).toBe("https://gitlab.example.com/g/r/-/blob/abc123/src/a%20b.rs#L7");
    expect(lineLink({ ...f, web: "https://gitlab.com/g/r", host_kind: "gitlab" }, 1, 3)).toBe("https://gitlab.com/g/r/-/blob/abc123/src/a%20b.rs#L1-3");
    expect(lineLink({ ...f, web: null, host_kind: "other" }, 1, 3)).toBe("");
  });
});
