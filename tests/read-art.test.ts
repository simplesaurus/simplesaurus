// Reading drawings back into their sources (src/diagrams/read-art.ts),
// tested on thousands of random sources a kind: each one's drawing must be
// read back into a source that draws it again exactly.
import { describe, expect, it } from "vitest";
import { render, type DiagramKind } from "../src/diagrams/render";
import { sourceOfArt } from "../src/diagrams/read-art";

/** A small seeded random generator (mulberry32), so a failure can be run again. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const WORDS = ["api", "Worker", "queue", "Postgres", "auth/", "src", "Ünïcode", "日本語", "v2.1", "x", "a-b", "(beta)", "README.md", "S3 bucket", "100%", "café", "#7", "→ next", "it's", "a.b.c", "re: x", "key=value", "  ", "—", "ⅷ", "😀"];

function gen(kind: DiagramKind, r: () => number): string {
  const pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  const n = (lo: number, hi: number) => lo + Math.floor(r() * (hi - lo + 1));
  // Blank words inside a label, but never a label of nothing (a box with no
  // name isn't drawn; such a source keeps its hidden source, not tested here).
  const label = (words = n(1, 3)): string => {
    const l = Array.from({ length: words }, () => pick(WORDS)).join(" ");
    return words && !l.trim() ? label(words) : l;
  };
  switch (kind) {
    case "tree": {
      // A valid tree: each line at most one level deeper than the one above.
      const out = [label()];
      let d = 0;
      for (let i = n(0, 12); i > 0; i--) {
        d = n(1, Math.max(1, d + 1));
        out.push("  ".repeat(d) + label());
      }
      return out.join("\n");
    }
    case "layers":
      return Array.from({ length: n(1, 5) }, () => Array.from({ length: n(1, 4) }, () => label()).join(" | ")).join("\n");
    case "events": {
      // Sometimes with a now, anywhere on or off the timeline.
      const tl = gen("timeline", r);
      return r() < 0.5 ? tl : `${tl}\nnow: ${(r() * 7 - 0.5).toFixed(n(0, 2))}`;
    }
    case "timeline":
      return Array.from({ length: n(1, 6) }, () => `${pick(["2026-09", "Q1", "Week 3", "v1.0", "Day 1", "Jan 2027"])}: ${label(n(0, 4))}`.replace(/: $/, "")).join("\n");
    case "sequence": {
      const people = Array.from(new Set(Array.from({ length: n(1, 4) }, () => pick(["Browser", "API", "Worker", "DB", "Queue", "日本", "S3", "Auth service", "a", "Long participant name"]))));
      const out = people.map((p) => `participant ${p}`);
      for (let i = n(1, 12); i > 0; i--) {
        const a = pick(people);
        const b = r() < 0.2 ? a : pick(people);
        out.push(`${a} ${r() < 0.3 ? "..>" : "->"} ${b}${r() < 0.85 ? `: ${label(n(1, 4))}` : ""}`);
      }
      return out.join("\n");
    }
    default:
      throw new Error(kind);
  }
}

describe.each(["tree", "layers", "timeline", "events", "sequence"] as DiagramKind[])("a %s drawing", (kind) => {
  it("is read back into a source that draws it again exactly, for 3,000 random sources", { timeout: 60000 }, () => {
    const r = rng(20261201);
    const failed: string[] = [];
    let tried = 0;
    for (let i = 0; i < 3000; i++) {
      const src = gen(kind, r);
      const art = render(kind, src);
      if (!art) continue;
      tried++;
      if (sourceOfArt(kind, art) === null) failed.push(src);
    }
    expect(tried).toBeGreaterThan(2500);
    // The first few that failed, to run again by hand.
    if (failed.length) console.log("FAILED", kind, JSON.stringify(failed[0]), "\n" + render(kind, failed[0]));
    expect(failed.slice(0, 3)).toEqual([]);
  });

  // Any drawing it reads, it reads only if the source read draws it again
  // exactly (an edit can leave a different but valid drawing: a tree whose
  // "├" became "x" is a tree with another root). One that isn't valid isn't read.
  it("isn't read from a drawing with a stray line", () => {
    const art = render(kind, gen(kind, rng(7)));
    expect(sourceOfArt(kind, `${art}\n  ┤ stray`)).toBeNull();
  });
});

describe("reading a drawing", () => {
  it("gives the source that drew it, for the examples", () => {
    expect(sourceOfArt("tree", render("tree", "datamasque/\n  agent/\n    masking/\n  docs/"))).toBe("datamasque/\n  agent/\n    masking/\n  docs/");
    expect(sourceOfArt("layers", render("layers", "Browser\nAuth | Masking"))).toBe("Browser\nAuth | Masking");
    expect(sourceOfArt("timeline", render("timeline", "2026-09: Spike\n2026-10: Demo"))).toBe("2026-09: Spike\n2026-10: Demo");
    // Now to a tenth, as written; finer, to what the drawing shows.
    const tl = "2026-09: Spike started\n2026-10: Prototype demo\n2026-11: Decision\n2027-01: GA";
    for (const now of ["1", "2.4", "3", "3.9"]) expect(sourceOfArt("events", render("events", `${tl}\nnow: ${now}`))).toBe(`${tl}\nnow: ${now}`);
    expect(sourceOfArt("events", render("events", `${tl}\nnow: 1.05`))).toBe(`${tl}\nnow: 1.1`);
    expect(sourceOfArt("sequence", render("sequence", "Browser -> API: POST /mask\nWorker ..> API: done"))).toBe("participant Browser\nparticipant API\nparticipant Worker\nBrowser -> API: POST /mask\nWorker ..> API: done");
  });

  it("not for kinds it can't read yet", () => {
    expect(sourceOfArt("flow", render("flow", "A -> B"))).toBeNull();
  });
});
