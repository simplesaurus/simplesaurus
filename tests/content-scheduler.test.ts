// The content scheduler (src/content/scheduler.ts) by example: what each
// of its rules looks like for one small case. The rules are checked for
// every case in tests/content-scheduler.law.test.ts.
//
// Time here is a number the test moves. `work(5)` is a step holding the
// thread for 5 ms. Giving the thread back only notes that a slice is
// waiting; `bench.slice()` lets it start.
import { describe, expect, it } from "vitest";
import { Scheduler, load, type SchedulerOptions, type Steps } from "../src/content/scheduler";

function bench(o: SchedulerOptions = {}) {
  let clock = 0;
  const slices: (() => void)[] = [];
  const timers: { f: () => void; at: number }[] = [];
  const scheduler = new Scheduler({
    now: () => clock,
    giveWay: (resume) => void slices.push(resume),
    setTimer: (f, ms) => {
      const timer = { f, at: clock + ms };
      timers.push(timer);
      return timer;
    },
    clearTimer: (timer) => void timers.splice(timers.indexOf(timer as (typeof timers)[number]), 1),
    ...o,
  });
  return {
    scheduler,
    /** A step's work: it holds the thread for `ms`. */
    work: (ms: number) => void (clock += ms),
    /** How many slices are waiting for the thread. */
    waiting: () => slices.length,
    /** The thread comes back, `late` ms after it was given away. */
    slice(late = 0) {
      clock += late;
      slices.shift()?.();
    },
    /** The next timer rings, `late` ms after its time. */
    ring(late = 0) {
      const timer = timers.shift();
      if (!timer) return;
      clock = Math.max(clock, timer.at) + late;
      timer.f();
    },
    timers: () => timers.length,
  };
}

/** A load the test answers when it likes. */
function slowLoad<T = string>() {
  let answer!: (value: T) => void;
  let fail!: (why: unknown) => void;
  let started = false;
  const promise = new Promise<T>((yes, no) => {
    answer = yes;
    fail = no;
  });
  return {
    start: () => {
      started = true;
      return promise;
    },
    started: () => started,
    async answer(value: T) {
      answer(value);
      await promise;
    },
    async fail(why: unknown) {
      fail(why);
      await promise.catch(() => {});
    },
  };
}

describe("the content scheduler", () => {
  it("runs nothing in the call that asks: the first step waits for a slice", () => {
    const b = bench();
    const ran: string[] = [];
    b.scheduler.ask({
      key: "list",
      priority: "screen",
      *steps() {
        ran.push("step");
      },
    });
    expect(ran).toEqual([]);
    b.slice();
    expect(ran).toEqual(["step"]);
  });

  it("runs steps until 8 ms are used, then gives the thread back before the next", () => {
    const b = bench();
    const ran: number[] = [];
    b.scheduler.ask({
      key: "thumbnails",
      priority: "screen",
      *steps() {
        for (let i = 0; i < 5; i++) {
          ran.push(i);
          b.work(3);
          yield;
        }
      },
    });
    b.slice();
    // 3 + 3 + 3 ms: the third step began inside the 8 ms and ran over a little.
    expect(ran).toEqual([0, 1, 2]);
    expect(b.waiting()).toBe(1);
    b.slice();
    expect(ran).toEqual([0, 1, 2, 3, 4]);
    expect(b.scheduler.stats().longestSlice).toBe(9);
  });

  it("gives a task's result to done", () => {
    const b = bench();
    let result = 0;
    b.scheduler.ask({
      key: "sum",
      priority: "screen",
      *steps() {
        yield;
        return 42;
      },
      done: (n) => (result = n),
    });
    b.slice();
    expect(result).toBe(42);
  });

  it("starts no further step in a slice once a press arrives", () => {
    const b = bench();
    const ran: number[] = [];
    b.scheduler.ask({
      key: "outline",
      priority: "screen",
      *steps() {
        for (let i = 0; i < 3; i++) {
          ran.push(i);
          // The press arrives during the first step.
          if (i === 0) b.scheduler.pressed();
          yield;
        }
      },
    });
    b.slice();
    expect(ran).toEqual([0]);
    expect(b.waiting()).toBe(1);
    b.slice();
    expect(ran).toEqual([0, 1, 2]);
  });

  it("runs work for the screen before a hint, even one asked for first", () => {
    const b = bench();
    const ran: string[] = [];
    const task = (name: string) =>
      function* (): Steps<void> {
        ran.push(`${name} 1`);
        yield;
        ran.push(`${name} 2`);
      };
    b.scheduler.ask({ key: "warm-up", priority: "hint", steps: task("hint") });
    b.scheduler.ask({ key: "doc", priority: "screen", steps: task("screen") });
    b.scheduler.ask({ key: "panel", priority: "screen", steps: task("later screen") });
    b.slice();
    expect(ran).toEqual(["screen 1", "screen 2", "later screen 1", "later screen 2", "hint 1", "hint 2"]);
  });

  it("gives a load's answer to the step after it", async () => {
    const b = bench();
    const read = slowLoad();
    let result = "";
    b.scheduler.ask({
      key: "doc",
      priority: "screen",
      *steps() {
        const text = yield* load(read.start);
        return text.toUpperCase();
      },
      done: (text) => (result = text),
    });
    b.slice();
    expect(read.started()).toBe(true);
    expect(b.waiting()).toBe(0);
    await read.answer("hello");
    b.slice();
    expect(result).toBe("HELLO");
  });

  it("has at most three loads under way, and starts the next when one comes back", async () => {
    const b = bench();
    const loads = [slowLoad(), slowLoad(), slowLoad(), slowLoad(), slowLoad()];
    for (const [i, l] of loads.entries()) {
      b.scheduler.ask({
        key: `file ${i}`,
        priority: "screen",
        *steps() {
          yield* load(l.start);
        },
      });
    }
    b.slice();
    expect(loads.map((l) => l.started())).toEqual([true, true, true, false, false]);
    await loads[1]?.answer("text");
    b.slice();
    expect(loads.map((l) => l.started())).toEqual([true, true, true, true, false]);
    expect(b.scheduler.stats()).toMatchObject({ loadsInFlight: 3, mostLoads: 3 });
  });

  it("keeps one place for the screen's loads free of hints", () => {
    const b = bench();
    const hints = [slowLoad(), slowLoad(), slowLoad()];
    const forScreen = slowLoad();
    for (const [i, l] of hints.entries()) {
      b.scheduler.ask({
        key: `card ${i}`,
        priority: "hint",
        *steps() {
          yield* load(l.start);
        },
      });
    }
    b.slice();
    expect(hints.map((l) => l.started())).toEqual([true, true, false]);
    b.scheduler.ask({
      key: "doc",
      priority: "screen",
      *steps() {
        yield* load(forScreen.start);
      },
    });
    b.slice();
    expect(forScreen.started()).toBe(true);
  });

  it("drops a task whose key is no longer wanted: its other steps never run", () => {
    const b = bench();
    const ran: string[] = [];
    let ended = false;
    b.scheduler.ask({
      key: "doc 1",
      priority: "screen",
      *steps() {
        ran.push("first");
        b.work(8);
        yield;
        ran.push("second");
      },
      done: () => (ended = true),
      failed: () => (ended = true),
    });
    b.slice();
    b.scheduler.want(["doc 2"]);
    b.slice();
    expect(ran).toEqual(["first"]);
    expect(ended).toBe(false);
    expect(b.scheduler.stats()).toMatchObject({ tasksDropped: 1, tasksWaiting: 0 });
  });

  it("throws away the answer of a load whose key stopped being wanted", async () => {
    const b = bench();
    const read = slowLoad();
    const got: string[] = [];
    b.scheduler.ask({
      key: "doc 1",
      priority: "screen",
      *steps() {
        got.push(yield* load(read.start));
      },
      done: () => got.push("done"),
    });
    b.slice();
    b.scheduler.want([]);
    await read.answer("text of doc 1");
    b.slice();
    expect(got).toEqual([]);
    expect(b.scheduler.stats().loadsInFlight).toBe(0);
  });

  it("does not start a key again while it is under way", () => {
    const b = bench();
    let made = 0;
    const task = {
      key: "doc",
      priority: "screen" as const,
      *steps(): Steps<void> {
        made++;
        yield;
      },
    };
    expect(b.scheduler.ask(task)).toBe(true);
    expect(b.scheduler.ask(task)).toBe(false);
    b.slice();
    expect(made).toBe(1);
    // Once it has finished, asking makes it afresh.
    expect(b.scheduler.ask(task)).toBe(true);
  });

  it("moves a hint up when the screen asks for the same key", () => {
    const b = bench();
    const ran: string[] = [];
    const task = (name: string) =>
      function* (): Steps<void> {
        ran.push(name);
      };
    b.scheduler.ask({ key: "card 1", priority: "hint", steps: task("card 1") });
    b.scheduler.ask({ key: "card 2", priority: "hint", steps: task("card 2") });
    // The pointer rested on card 2, and now presses it.
    b.scheduler.ask({ key: "card 2", priority: "screen", steps: task("never made") });
    b.slice();
    expect(ran).toEqual(["card 2", "card 1"]);
  });

  it("fails only the task whose step throws", () => {
    const b = bench();
    const ended: string[] = [];
    b.scheduler.ask({
      key: "broken",
      priority: "screen",
      *steps() {
        yield;
        throw new Error("bad file");
      },
      done: () => ended.push("broken done"),
      failed: (e) => ended.push(`broken failed: ${(e as Error).message}`),
    });
    b.scheduler.ask({
      key: "fine",
      priority: "screen",
      *steps() {
        yield;
      },
      done: () => ended.push("fine done"),
    });
    b.slice();
    expect(ended).toEqual(["broken failed: bad file", "fine done"]);
  });

  it("fails a task whose load fails, unless the task catches it", async () => {
    const b = bench();
    const first = slowLoad();
    const second = slowLoad();
    const ended: string[] = [];
    b.scheduler.ask({
      key: "gives up",
      priority: "screen",
      *steps() {
        yield* load(first.start);
      },
      failed: (e) => ended.push(`failed: ${String(e)}`),
    });
    b.scheduler.ask({
      key: "copes",
      priority: "screen",
      *steps() {
        try {
          return yield* load(second.start);
        } catch {
          return "nothing to show";
        }
      },
      done: (text) => ended.push(`done: ${text}`),
    });
    b.slice();
    await first.fail("no such file");
    await second.fail("no such file");
    b.slice();
    expect(ended).toEqual(["failed: no such file", "done: nothing to show"]);
  });

  it("lets a result ask for more work", () => {
    const b = bench();
    const ran: string[] = [];
    b.scheduler.ask({
      key: "list",
      priority: "screen",
      *steps() {
        ran.push("list");
      },
      done: () =>
        void b.scheduler.ask({
          key: "first card",
          priority: "screen",
          *steps() {
            ran.push("first card");
          },
        }),
    });
    b.slice();
    expect(ran).toEqual(["list", "first card"]);
  });

  it("holds hints once three slices running start late, and lets them go after three on time", () => {
    const b = bench();
    const ran: string[] = [];
    b.scheduler.ask({
      key: "doc",
      priority: "screen",
      *steps() {
        for (let i = 0; i < 4; i++) {
          b.work(8);
          yield;
        }
        ran.push("screen");
      },
    });
    b.scheduler.ask({
      key: "warm-up",
      priority: "hint",
      *steps() {
        ran.push("hint");
      },
    });
    // The computer is busy: each slice starts 60 ms after it was asked for.
    for (let i = 0; i < 5; i++) b.slice(60);
    expect(ran).toEqual(["screen"]);
    expect(b.scheduler.stats().underPressure).toBe(true);
    // Only the hint is left. A timer looks every 50 ms for the thread
    // being on time again.
    expect(b.waiting()).toBe(0);
    b.ring();
    b.ring();
    expect(ran).toEqual(["screen"]);
    b.ring();
    expect(ran).toEqual(["screen", "hint"]);
    expect(b.scheduler.stats().underPressure).toBe(false);
    expect(b.timers()).toBe(0);
  });

  it("does not make the screen's work wait for the check on held hints", () => {
    const b = bench({ lateTimes: 1 });
    const ran: string[] = [];
    b.scheduler.ask({ key: "doc", priority: "screen", *steps() {} });
    b.slice(60);
    b.scheduler.ask({ key: "warm-up", priority: "hint", *steps() {} });
    expect(b.timers()).toBe(1);
    b.scheduler.ask({
      key: "panel",
      priority: "screen",
      *steps() {
        ran.push("panel");
      },
    });
    expect(b.timers()).toBe(0);
    b.slice();
    expect(ran).toEqual(["panel"]);
  });

  it("cannot cut short a step that is too long, but records it", () => {
    const b = bench();
    b.scheduler.ask({
      key: "whole document at once",
      priority: "screen",
      *steps() {
        b.work(50);
      },
    });
    b.slice();
    expect(b.scheduler.stats().longestSlice).toBe(50);
  });

  it("still asks for the next slice when done throws", () => {
    const b = bench();
    let ran = false;
    b.scheduler.ask({
      key: "list",
      priority: "screen",
      *steps() {},
      done: () => {
        throw new Error("the drawing code broke");
      },
    });
    b.scheduler.ask({
      key: "doc",
      priority: "screen",
      *steps() {
        ran = true;
      },
    });
    expect(() => b.slice()).toThrow("the drawing code broke");
    b.slice();
    expect(ran).toBe(true);
  });

  it("works with the real clock and timers when none are passed in", async () => {
    const scheduler = new Scheduler();
    const result = await new Promise<string>((done, failed) => {
      scheduler.ask({
        key: "doc",
        priority: "screen",
        *steps() {
          const text = yield* load(() => new Promise<string>((answer) => setTimeout(() => answer("text"), 1)));
          yield;
          return `${text} read`;
        },
        done,
        failed,
      });
    });
    expect(result).toBe("text read");
    expect(scheduler.stats()).toMatchObject({ stepsRun: 4, loadsInFlight: 0, mostLoads: 1, tasksWaiting: 0 });
  });
});
