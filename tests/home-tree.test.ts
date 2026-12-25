// What the desk and columns show (src/home-tree.ts).
import fc from "fast-check";
import { expect, it } from "vitest";
import { byDay, libraryTree, namedInside, recentDocs, usedFolders } from "../src/home-tree";

const DAY = 864e5;
const NOW = 1.8e12;
const doc = (id: string, daysAgo = 0) => ({ id, modified: NOW - daysAgo * DAY });

it("counts every document in each folder holding it, and lists it in one", () => {
  const part = fc.constantFrom("a", "b", "c");
  const path = fc.array(part, { maxLength: 4 }).map((p) => p.join("/"));
  fc.assert(
    fc.property(fc.array(path), fc.array(path), (folders, places) => {
      const docs = places.map((p, i) => doc(`${p ? `${p}/` : ""}${i}.md`));
      const tree = libraryTree(folders.filter(Boolean), docs);
      expect(tree.get("")!.count).toBe(docs.length);
      for (const f of tree.values()) {
        const inside = docs.filter((d) => !f.path || d.id.startsWith(`${f.path}/`));
        expect(f.count).toBe(inside.length);
        expect(f.count).toBe(f.docs.length + f.folders.reduce((n, p) => n + tree.get(p)!.count, 0));
      }
      // Every folder can be reached from the library.
      const reached = new Set<string>();
      const walk = (p: string) => (reached.add(p), tree.get(p)!.folders.forEach(walk));
      walk("");
      expect([...tree.keys()].filter((p) => !reached.has(p))).toEqual([]);
    }),
  );
});

it("lists folders by name, 2 before 10", () => {
  expect(libraryTree(["10", "2", "b", "A"], []).get("")!.folders).toEqual(["2", "10", "A", "b"]);
});

it("goes back to the documents opened last, then those changed last", () => {
  const docs = [doc("new.md", 0), doc("old.md", 90), doc("older.md", 200)];
  expect(recentDocs(docs, { "older.md": 5, "old.md": 9 }, 3).map((d) => d.id)).toEqual(["old.md", "older.md", "new.md"]);
  expect(recentDocs(docs, {}, 2).map((d) => d.id)).toEqual(["new.md", "old.md"]);
});

it("puts the folders gone to most first, whatever has changed, and not those always on screen", () => {
  const docs = [doc("Clients/Acme/1.md", 300), doc("Clients/Acme/2.md", 300), doc("Clients/Beta/3.md", 300), doc("Work/4.md"), ...Array.from({ length: 50 }, (_, i) => doc(`Synced/All/${i}.md`))];
  const opened = { "Clients/Beta/3.md": NOW - DAY, "Clients/Acme/1.md": NOW - 2 * DAY, "Clients/Acme/2.md": NOW - 3 * DAY, "Work/4.md": NOW };
  expect(usedFolders(docs, opened, NOW, 9)).toEqual(["Clients/Acme", "Clients/Beta"]);
  expect(usedFolders(docs, opened, NOW, 1)).toEqual(["Clients/Acme"]);
  expect(usedFolders(docs, {}, NOW, 9)).toEqual([]);
});

it("says when documents were opened, those never opened last", () => {
  const noon = new Date(2026, 11, 23, 12).getTime();
  const docs = ["a", "b", "c", "d", "e"].map((id) => doc(id));
  const opened = { a: noon - 1, b: noon - DAY, c: noon - 3 * DAY, d: noon - 90 * DAY };
  expect(byDay(docs, opened, noon).map((g) => [g.name, g.docs.map((d) => d.id).join()])).toEqual([["Today", "a"], ["Yesterday", "b"], ["Earlier this week", "c"], ["Before that", "d"], ["Changed lately", "e"]]);
});

it("finds what is named inside a folder, however deep, and nothing beside it", () => {
  const docs = ["A/Plan.md", "A/B/C/Site plan.md", "A/B/Other.md", "AB/Plan.md", "Plan.md"].map((id) => ({ ...doc(id), title: id.split("/").pop()!.replace(".md", "") }));
  const tree = libraryTree(["A/B/Plans", "A/B/C"], docs);
  const found = namedInside(tree, docs, "A", "plan");
  expect(found.folders).toEqual(["A/B/Plans"]);
  expect(found.docs.map((d) => d.id)).toEqual(["A/Plan.md", "A/B/C/Site plan.md"]);
  expect(namedInside(tree, docs, "A", "PLAN site").docs.map((d) => d.id)).toEqual(["A/B/C/Site plan.md"]);
});
