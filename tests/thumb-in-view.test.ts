// @vitest-environment jsdom
// The home page's thumbnails (src/thumb.ts): only those near the view are
// drawn, however many documents there are.
import { beforeEach, expect, it, vi } from "vitest";

type Entry = { target: Element; isIntersecting: boolean };
let tell: (entries: Entry[]) => void;
const watched: Element[] = [];

beforeEach(() => {
  vi.resetModules();
  watched.length = 0;
  document.body.replaceChildren();
  vi.stubGlobal("Worker", undefined);
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(cb: (entries: Entry[]) => void) {
        tell = cb;
      }
      observe(e: Element) {
        watched.push(e);
      }
    },
  );
});

const words = (e: Element) => e.textContent!.trim();

it("draws a thumbnail as it comes near, empties it as it goes, and draws it again", async () => {
  const { thumbnail } = await import("../src/thumb");
  const made = Array.from({ length: 50 }, (_, i) => thumbnail(`# Page ${i}\n`));
  document.body.append(...made);
  expect(watched).toHaveLength(50);
  tell(made.map((target, i) => ({ target, isIntersecting: i < 3 })));
  await vi.waitFor(() => expect(made.filter((m) => words(m)).map(words)).toEqual(["Page 0", "Page 1", "Page 2"]));
  tell([{ target: made[0]!, isIntersecting: false }]);
  expect(words(made[0]!)).toBe("");
  tell([{ target: made[0]!, isIntersecting: true }]);
  expect(words(made[0]!)).toBe("Page 0");
});

it("keeps what the home page shows while it is behind an open document", async () => {
  const { thumbnail } = await import("../src/thumb");
  const home = document.createElement("div");
  const t = thumbnail("# Kept\n");
  home.append(t);
  document.body.append(home);
  tell([{ target: t, isIntersecting: true }]);
  await vi.waitFor(() => expect(words(t)).toBe("Kept"));
  home.classList.add("parked");
  tell([{ target: t, isIntersecting: false }]);
  expect(words(t)).toBe("Kept");
});
