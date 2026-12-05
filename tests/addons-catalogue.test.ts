// The add-on list (src/addons/catalogue.ts): what is offered from it, and
// which versions are updates.
import { describe, expect, it } from "vitest";
import { newer, parseCatalogue } from "../src/addons/catalogue";

const SHA = "a".repeat(64);
const entry = (o: Record<string, unknown> = {}) => ({ id: "gantt", name: "Gantt charts", version: "1.0.0", description: "Plans", author: "Someone", source: "https://github.com/someone/gantt", package: "https://github.com/someone/gantt/releases/download/v1.0.0/gantt.zip", sha256: SHA, ...o });

describe("the add-on list", () => {
  it("reads its add-ons, in name order", () => {
    const got = parseCatalogue(JSON.stringify({ addons: [entry({ id: "zed", name: "Zed" }), entry()] }));
    expect(got.map((l) => l.id)).toEqual(["gantt", "zed"]);
    expect(got[1]).toMatchObject({ package: entry().package, sha256: SHA });
  });

  it("leaves out an add-on that isn't well formed, or is there twice", () => {
    const bad = [
      entry({ id: "../x" }),
      entry({ id: "a", package: "http://example.com/a.zip" }),
      entry({ id: "b", package: "file:///etc/passwd" }),
      entry({ id: "c", sha256: "abc" }),
      entry({ id: "d", source: "javascript:alert(1)" }),
      entry({ id: "e", name: "" }),
      entry({ id: "f", version: 2 }),
      "nonsense",
      null,
    ];
    expect(parseCatalogue(JSON.stringify({ addons: [...bad, entry(), entry({ name: "Again" })] })).map((l) => l.name)).toEqual(["Gantt charts"]);
  });

  it("says when the list itself is wrong", () => {
    expect(() => parseCatalogue("<html>")).toThrow(/isn't JSON/);
    expect(() => parseCatalogue("{}")).toThrow(/has no addons/);
  });

  it("knows which version is newer", () => {
    expect(newer("1.0.1", "1.0.0")).toBe(true);
    expect(newer("1.10.0", "1.9.9")).toBe(true);
    expect(newer("2", "1.9")).toBe(true);
    expect(newer("1.0.0", "1.0.0")).toBe(false);
    expect(newer("1.0.0", "1.0.1")).toBe(false);
    expect(newer("1.0.0", "1.0.0-beta")).toBe(true);
    expect(newer("1.0.0-beta", "1.0.0")).toBe(false);
    expect(newer("1.0.0-beta.2", "1.0.0-beta.1")).toBe(true);
  });
});
