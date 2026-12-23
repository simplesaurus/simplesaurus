// What the desk and columns show (src/home-tree.ts).
import fc from "fast-check";
import { expect, it } from "vitest";
import { busyFolders, libraryTree, recentDocs } from "../src/home-tree";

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

it("puts the folders with the most recent work first, two levels deep", () => {
  const docs = [doc("Clients/Acme/Reports/1.md", 1), doc("Clients/Acme/Notes/2.md", 2), doc("Work/3.md", 1), doc("Old/4.md", 900), doc("5.md")];
  const busy = busyFolders(docs, NOW, 9, 1);
  expect(busy.map((b) => [b.path, b.thisWeek])).toEqual([["Clients/Acme", 2], ["Work", 1], ["Old", 0]]);
  expect(busy[0]!.newest.map((d) => d.id)).toEqual(["Clients/Acme/Reports/1.md"]);
});
