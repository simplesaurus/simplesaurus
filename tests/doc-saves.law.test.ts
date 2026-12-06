// Laws of saving the open document (src/doc-saves.ts): rules that hold for
// every order of typing, waiting, failing disks, changes from outside the
// app and reopening, where tests/doc-saves.test.ts checks the orders
// someone thought of. fast-check makes the orders and, when one breaks a
// rule, reports the shortest that does.
//
// The stand-ins: a document's text is a set of lines, so "nothing typed is
// lost" is "every line is still there"; the editor merges a change from
// outside by taking its lines too, as the app's merge keeps both sides;
// the disk refuses a save made against text it no longer holds, as the
// backend's save_doc does.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import { DocSaves, RETRY_MS, SAVE_TIMEOUT_MS } from "../src/doc-saves";
import { RUNS } from "./gen/runs";

type Step =
  | { do: "type" }
  | { do: "wait"; ms: number }
  | { do: "flush" }
  | { do: "disk"; fails: boolean }
  | { do: "slow"; ms: number }
  | { do: "outside" }
  | { do: "reopen" }
  | { do: "leave" }
  | { do: "return" };

const step: fc.Arbitrary<Step> = fc.oneof(
  { weight: 5, arbitrary: fc.constant<Step>({ do: "type" }) },
  { weight: 4, arbitrary: fc.record({ do: fc.constant("wait" as const), ms: fc.constantFrom(0, 1, 50, 100, 101, 700, RETRY_MS, RETRY_MS + 1) }) },
  { weight: 2, arbitrary: fc.constant<Step>({ do: "flush" }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant("disk" as const), fails: fc.boolean() }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant("slow" as const), ms: fc.constantFrom(0, 30, 150, 6000) }) },
  { weight: 2, arbitrary: fc.constant<Step>({ do: "outside" }) },
  { weight: 1, arbitrary: fc.constant<Step>({ do: "reopen" }) },
  { weight: 2, arbitrary: fc.constant<Step>({ do: "leave" }) },
  { weight: 1, arbitrary: fc.constant<Step>({ do: "return" }) },
);

const lines = (text: string) => new Set(text.split("\n").filter(Boolean));
const text = (set: Iterable<string>) => [...set].sort().map((l) => l + "\n").join("");

/** A library on a stand-in disk, the editor, and a DocSaves between them. */
function world() {
  const files = new Map<string, string>();
  const w = {
    files,
    editor: "",
    fails: false,
    slow: 0,
    /** Saves being written now to each file, and the most there ever
     *  were at once to one file. */
    writing: new Map<string, number>(),
    most: 0,
    /** Every save the disk took: where, and what. */
    written: [] as { id: string; content: string }[],
    saves: null as unknown as DocSaves,
  };
  w.saves = new DocSaves({
    save: async (id, content, base) => {
      w.writing.set(id, (w.writing.get(id) ?? 0) + 1);
      w.most = Math.max(w.most, w.writing.get(id)!);
      try {
        if (w.slow) await new Promise((r) => setTimeout(r, w.slow));
        if (w.fails) throw new Error("The disk is full");
        const holds = files.get(id) ?? null;
        if (holds === null) return { id, gone: true };
        if (base !== null && holds !== base) return { id, found: holds };
        files.set(id, content);
        w.written.push({ id, content });
        return { id };
      } finally {
        w.writing.set(id, w.writing.get(id)! - 1);
      }
    },
    status: () => {},
    text: () => w.editor,
    read: async (id) => files.get(id) ?? null,
    mergeLeft: async (_base, mine, theirs) => text(new Set([...lines(mine), ...lines(theirs)])),
    outside: async (_id, found) => {
      const merged = text(new Set([...lines(w.editor), ...lines(found)]));
      if (merged === w.editor) return;
      w.editor = merged;
      w.saves.edit(merged);
    },
  });
  return w;
}

describe("the laws of saving the open document", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("whatever happens: one save at a time to a file, each document gets only its own text, and once the disk works every line typed or written from outside is in its file, in a document that was left as in the open one", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(step, { maxLength: 40 }), async (steps) => {
        const w = world();
        let n = 0;
        let doc = 0;
        let made = 0;
        const id = () => `doc${doc}.md`;
        /** The lines that belong in each document's file. */
        const wanted = new Map<string, Set<string>>();
        const open = () => {
          w.files.set(id(), "");
          w.editor = "";
          wanted.set(id(), new Set());
          w.saves.open(id(), "");
        };
        /** Open a document that was left: with what it was left holding,
         *  if that isn't saved yet, as the app does. */
        const comeBack = async (to: number) => {
          doc = to;
          const left = await w.saves.resume(id());
          const disk = w.files.get(id())!;
          w.editor = left?.text ?? disk;
          w.saves.open(id(), left ? left.base : disk);
          if (left) w.saves.edit(left.text);
        };
        open();
        for (const s of steps) {
          if (s.do === "type") {
            const line = `${id()} typed ${n++}`;
            wanted.get(id())!.add(line);
            w.editor = text([...lines(w.editor), line]);
            w.saves.edit(w.editor);
          } else if (s.do === "wait") await vi.advanceTimersByTimeAsync(s.ms);
          else if (s.do === "flush") void w.saves.flush();
          else if (s.do === "disk") w.fails = s.fails;
          else if (s.do === "slow") w.slow = s.ms;
          else if (s.do === "outside") {
            const line = `${id()} outside ${n++}`;
            wanted.get(id())!.add(line);
            w.files.set(id(), text([...lines(w.files.get(id())!), line]));
            void w.saves.changedOnDisk([id()]).catch(() => {});
          } else if (s.do === "leave") {
            // Left at once, for a new document: its saving carries on.
            w.saves.leave();
            doc = ++made;
            open();
          } else if (s.do === "return") {
            // Back to the first document, leaving this one the same way.
            if (doc === 0) continue;
            w.saves.leave();
            const back = comeBack(0);
            await vi.advanceTimersByTimeAsync(SAVE_TIMEOUT_MS + 1);
            await back;
          } else {
            // Closing drops what wasn't saved, by design: the next
            // document must still get none of it.
            w.saves.close();
            wanted.set(id(), new Set([...wanted.get(id())!].filter((l) => lines(w.files.get(id())!).has(l))));
            doc = ++made;
            open();
          }
        }
        // The disk works again, and everything in flight is given time.
        w.fails = false;
        w.slow = 0;
        for (let i = 0; i < 6; i++) {
          await vi.advanceTimersByTimeAsync(SAVE_TIMEOUT_MS + RETRY_MS);
          // (As the folder's watcher does: a save still being written when
          // its document was closed lands in the file afterwards.)
          await w.saves.changedOnDisk([id()]).catch(() => {});
          await w.saves.flush();
        }

        expect(w.most).toBeLessThanOrEqual(1);
        for (const s of w.written) for (const line of lines(s.content)) expect(line.startsWith(s.id)).toBe(true);
        expect(w.saves.leftUnsaved).toEqual([]);
        for (const [name, its] of wanted) expect([...its].filter((l) => !lines(w.files.get(name)!).has(l))).toEqual([]);
        const file = w.files.get(id())!;
        expect(w.saves.unsaved).toBe(false);
        expect(file).toBe(w.editor);
        expect(w.saves.disk).toBe(file);
      }),
      {
        numRuns: RUNS,
        // Orders that broke a rule once, tried first for ever.
        examples: [
          // A save queued behind a slow one wrote its older text over the
          // merge the slow one made of an outside change.
          [[{ do: "type" }, { do: "slow", ms: 6000 }, { do: "wait", ms: 5001 }, { do: "type" }, { do: "outside" }]],
          // Left with a change from outside not yet taken in.
          [[{ do: "slow", ms: 150 }, { do: "type" }, { do: "outside" }, { do: "flush" }, { do: "wait", ms: 0 }, { do: "leave" }]],
          // Left with a newer save waiting behind the one being written.
          [[{ do: "type" }, { do: "slow", ms: 150 }, { do: "wait", ms: 101 }, { do: "type" }, { do: "wait", ms: 100 }, { do: "leave" }]],
          // Left while the disk was failing: saved once it works.
          [[{ do: "disk", fails: true }, { do: "type" }, { do: "wait", ms: 101 }, { do: "leave" }, { do: "type" }]],
          // Left with a slow save in flight that was merging an outside change.
          [[{ do: "type" }, { do: "outside" }, { do: "flush" }, { do: "slow", ms: 6000 }, { do: "type" }, { do: "flush" }, { do: "wait", ms: 0 }, { do: "leave" }]],
          // Left with a slow save in flight, and returned to.
          [[{ do: "slow", ms: 6000 }, { do: "type" }, { do: "wait", ms: 101 }, { do: "type" }, { do: "leave" }, { do: "return" }, { do: "type" }]],
        ],
      },
    );
  });
});
