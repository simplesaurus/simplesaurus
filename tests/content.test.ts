// Content asked for through the scheduler (src/content/content.ts): each
// thing asked for is answered once, as ready, failed or dropped, and it is
// dropped exactly when the layout stops needing its key.
import { describe, expect, it } from "vitest";
import { Content, type Loaded } from "../src/content/content";
import { Scheduler } from "../src/content/scheduler";

/** A content layer whose scheduler gives way to a turn of the event loop. */
const make = (maxLoads = 3) => new Content(new Scheduler({ maxLoads, giveWay: (resume) => void setTimeout(resume, 0) }));
/** Let everything that can run, run. */
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
};
/** A load that answers when told to. */
function held<T>() {
  let answer!: (value: T) => void;
  let fail!: (error: unknown) => void;
  let started = 0;
  const promise = new Promise<T>((yes, no) => ((answer = yes), (fail = no)));
  return { start: () => (started++, promise), answer, fail, started: () => started };
}

describe("content asked for through the scheduler", () => {
  it("gives what a load answered, for a key the layout needs", async () => {
    const content = make();
    content.need(["documentList"]);
    expect(await content.load("documentList", () => Promise.resolve(["a.md"]))).toEqual({ is: "ready", value: ["a.md"] });
    expect(content.waiting).toBe(0);
  });

  it("says a load failed, with why, and never rejects", async () => {
    const content = make();
    content.need(["documentText:a.md"]);
    expect(await content.load("documentText:a.md", () => Promise.reject(new Error("No such file")))).toMatchObject({ is: "failed", error: { message: "No such file" } });
  });

  it("drops at once what the layout doesn't need, without starting it", async () => {
    const content = make();
    content.need(["documentList"]);
    const load = held<string>();
    expect(await content.load("history:a.md", load.start)).toEqual({ is: "dropped" });
    await settle();
    expect(load.started()).toBe(0);
  });

  it("drops what was asked for when the layout stops needing it, and throws its answer away", async () => {
    const content = make();
    content.need(["documentText:a.md"]);
    const load = held<string>();
    const got = content.load("documentText:a.md", load.start);
    await settle();
    expect(load.started()).toBe(1);
    content.need(["documentList"]);
    expect(await got).toEqual({ is: "dropped" });
    load.answer("# A");
    await settle();
    expect(content.waiting).toBe(0);
  });

  it("answers everyone who asked for one key with the load made last, so no answer is older than the asking", async () => {
    const content = make();
    content.need(["documentList"]);
    const [first, second] = [held<string[]>(), held<string[]>()];
    const a = content.load("documentList", first.start);
    await settle();
    // The library changed, and the list is asked for again.
    const b = content.load("documentList", second.start);
    first.answer(["old.md"]);
    await settle();
    expect(second.started()).toBe(1);
    second.answer(["old.md", "new.md"]);
    expect(await a).toEqual({ is: "ready", value: ["old.md", "new.md"] });
    expect(await b).toEqual({ is: "ready", value: ["old.md", "new.md"] });
  });

  it("keeps work that goes with another key while the layout needs that key, and work kept always whatever it needs", async () => {
    const content = make();
    content.need(["documentList"]);
    const drawn: string[] = [];
    const steps = (name: string) =>
      function* () {
        yield;
        drawn.push(name);
      };
    const withList = content.run("work:thumbnails", steps("thumbnails"), { keep: { with: "documentList" } });
    const always = content.run("work:warm-up", steps("warm-up"), { keep: "always", priority: "hint" });
    content.need(["documentText:a.md"]);
    expect(await withList).toEqual({ is: "dropped" });
    expect(await always).toEqual({ is: "ready", value: undefined });
    expect(drawn).toEqual(["warm-up"]);
  });

  it("has only a few loads under way at once, the rest waiting their turn", async () => {
    const content = make(2);
    const keys = ["a", "b", "c", "d"];
    content.need(keys);
    const loads = keys.map(() => held<string>());
    const got = keys.map((key, i) => content.load(key, loads[i]!.start));
    await settle();
    expect(loads.map((l) => l.started())).toEqual([1, 1, 0, 0]);
    loads[0]!.answer("A");
    await settle();
    expect(loads.map((l) => l.started())).toEqual([1, 1, 1, 0]);
    loads.slice(1).forEach((l, i) => l.answer("BCD"[i]!));
    expect((await Promise.all(got)).map((g: Loaded<string>) => (g.is === "ready" ? g.value : g.is))).toEqual(["A", "B", "C", "D"]);
  });

  it("answers each asking once, whatever order needs change and loads finish in", async () => {
    // A small walk: every order of {answer, fail, stop needing, need again}
    // for two keys, each asked for once.
    const moves = ["answerA", "failB", "dropA", "dropB", "needBoth"] as const;
    const orders = moves.flatMap((a) => moves.flatMap((b) => moves.map((c) => [a, b, c])));
    for (const order of orders) {
      const content = make();
      content.need(["A", "B"]);
      const [la, lb] = [held<string>(), held<string>()];
      const answers: Record<string, string[]> = { A: [], B: [] };
      void content.load("A", la.start).then((g) => answers.A!.push(g.is));
      void content.load("B", lb.start).then((g) => answers.B!.push(g.is));
      await settle();
      for (const move of order) {
        if (move === "answerA") la.answer("a");
        if (move === "failB") lb.fail(new Error("no"));
        if (move === "dropA") content.need(["B"]);
        if (move === "dropB") content.need(["A"]);
        if (move === "needBoth") content.need(["A", "B"]);
        await settle();
      }
      la.answer("a");
      lb.fail(new Error("no"));
      content.need([]);
      await settle();
      expect([order, answers.A!.length, answers.B!.length]).toEqual([order, 1, 1]);
      // Once dropped, an answer that comes later is never passed on.
      if (order.indexOf("dropA") >= 0 && (order.indexOf("answerA") < 0 || order.indexOf("dropA") < order.indexOf("answerA"))) expect([order, answers.A]).toEqual([order, ["dropped"]]);
      expect(content.waiting).toBe(0);
    }
    // 125 orders, each settling through thousands of setTimeout(0)s: about
    // 14s on Linux, and past two minutes on GitHub's Windows runners, whose
    // timers are coarser (which failed the v0.3.0 installer). Ten minutes:
    // still a bound, for a walk that never ends.
  }, 600_000);
});
