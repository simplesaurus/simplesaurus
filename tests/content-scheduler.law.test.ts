// Laws of the content scheduler (src/content/scheduler.ts): rules that
// hold for every set of background tasks, every moment a press arrives,
// every change of what the layout wants and every lateness of the thread,
// where tests/content-scheduler.test.ts checks the cases someone thought
// of. fast-check makes the runs and, when one breaks a rule, reports the
// shortest that does.
//
// The stand-ins: time is a number this file moves. A step "takes" its
// cost by moving the clock on, as a busy script does. Giving the thread
// back and timers put an entry in a list of things to happen, each with a
// time; the run takes them in order of time, some of them late. A load is
// a promise the run settles when its time comes.
//
// The test keeps its own plain record of each task (ready, waiting to
// load, loading, over, dropped) and of whether the thread has been late,
// and checks every step the scheduler starts against that record.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { Scheduler, type Priority, type Steps } from "../src/content/scheduler";
import { RUNS } from "./gen/runs";

const SLICE_MS = 8;
const LATE_MS = 50;
const PROBE_MS = 50;

type StepSpec = {
  /** How long the step holds the thread, in ms. */
  cost: number;
  /** A press arrives while it runs. */
  press: boolean;
  /** The layout changes while it runs, and wants only these keys. */
  want: null | string[];
  throws: boolean;
  /** The step ends by asking for a load (ignored on a task's last step). */
  load: null | { startCost: number; ms: number; fails: boolean };
};

type Act =
  | { do: "ask"; key: string; priority: Priority; steps: StepSpec[] }
  | { do: "want"; keys: string[] }
  | { do: "press" }
  | { do: "wait"; ms: number };

type Run = {
  maxLoads: number;
  /** How many late slices running mean the computer is busy. */
  lateTimes: number;
  acts: Act[];
  /** How late each giving-back of the thread and each timer is, in turn
   *  (used round and round). */
  lates: number[];
};

const KEYS = ["a", "b", "c", "d", "e"];
const key = fc.constantFrom(...KEYS);
const priority = fc.constantFrom<Priority>("screen", "screen", "hint");

const stepSpec: fc.Arbitrary<StepSpec> = fc.record({
  cost: fc.constantFrom(0, 1, 2, 3, 5, 8, 9, 20),
  press: fc.oneof({ weight: 6, arbitrary: fc.constant(false) }, { weight: 1, arbitrary: fc.constant(true) }),
  want: fc.oneof({ weight: 12, arbitrary: fc.constant(null) }, { weight: 1, arbitrary: fc.subarray(KEYS) }),
  throws: fc.oneof({ weight: 12, arbitrary: fc.constant(false) }, { weight: 1, arbitrary: fc.constant(true) }),
  load: fc.oneof(
    { weight: 2, arbitrary: fc.constant(null) },
    {
      weight: 1,
      arbitrary: fc.record({
        startCost: fc.constantFrom(0, 0, 1, 9),
        ms: fc.constantFrom(0, 1, 5, 30, 200),
        fails: fc.oneof({ weight: 6, arbitrary: fc.constant(false) }, { weight: 1, arbitrary: fc.constant(true) }),
      }),
    },
  ),
});

const act: fc.Arbitrary<Act> = fc.oneof(
  { weight: 6, arbitrary: fc.record({ do: fc.constant("ask" as const), key, priority, steps: fc.array(stepSpec, { minLength: 1, maxLength: 5 }) }) },
  { weight: 2, arbitrary: fc.record({ do: fc.constant("want" as const), keys: fc.subarray(KEYS) }) },
  { weight: 1, arbitrary: fc.constant<Act>({ do: "press" }) },
  { weight: 4, arbitrary: fc.record({ do: fc.constant("wait" as const), ms: fc.constantFrom(0, 1, 4, 8, 20, 100) }) },
);

/** A step that does nothing but take its turn. */
const plain: StepSpec = { cost: 0, press: false, want: null, throws: false, load: null };

const run: fc.Arbitrary<Run> = fc.record({
  maxLoads: fc.constantFrom(1, 2, 3),
  lateTimes: fc.constantFrom(1, 2, 3),
  acts: fc.array(act, { maxLength: 30 }),
  lates: fc.array(fc.constantFrom(0, 0, 10, 60, 90), { minLength: 1, maxLength: 6 }),
});

/** The test's own record of one task the scheduler accepted. */
type Model = {
  name: string;
  key: string;
  priority: Priority;
  asked: number;
  steps: StepSpec[];
  at: "ready" | "wantsLoad" | "loading" | "over";
  dropped: boolean;
  outcome: null | { done: unknown } | { failed: unknown };
};

/** How a task with these steps must end, if it is never dropped. */
function expected(name: string, steps: StepSpec[]): { done: unknown } | { failed: unknown } {
  for (const [i, s] of steps.entries()) {
    if (s.throws) return { failed: `${name} step ${i} threw` };
    if (s.load?.fails && i < steps.length - 1) return { failed: `${name} load ${i} failed` };
  }
  return { done: `${name} result` };
}

type Happening = { at: number; order: number; kind: "resume" | "load"; asked: number; wait: number; go: () => void | Promise<void> };

/** Play one run against a scheduler, checking the laws as it goes. */
async function play(r: Run) {
  let clock = 0;
  let order = 0;
  const happenings: Happening[] = [];
  let lateIndex = 0;
  let noMoreLateness = false;
  const late = () => (noMoreLateness ? 0 : (r.lates[lateIndex++ % r.lates.length] ?? 0));
  const happen = (h: Omit<Happening, "order">) => {
    const entry = { ...h, order: order++ };
    happenings.push(entry);
    return entry;
  };

  // The record the laws are checked against.
  const models: Model[] = [];
  const loading = new Set<string>();
  let mostLoads = 0;
  let inSlice = false;
  let sliceStart = 0;
  let longestSlice = 0;
  let pressedSinceYield = false;
  let lateRun = 0;
  let onTimeRun = 0;
  let pressure = false;
  let begun = 0;
  let drops = 0;

  const rank = (p: Priority) => (p === "screen" ? 0 : 1);
  const canRun = (m: Model) => {
    if (m.at === "over" || m.dropped) return false;
    if (m.priority === "hint" && pressure) return false;
    if (m.at === "ready") return true;
    if (m.at === "loading") return false;
    const places = m.priority === "hint" ? Math.max(1, r.maxLoads - 1) : r.maxLoads;
    return loading.size < places && !loading.has(m.key);
  };

  const scheduler = new Scheduler({
    sliceMs: SLICE_MS,
    maxLoads: r.maxLoads,
    lateMs: LATE_MS,
    lateTimes: r.lateTimes,
    probeMs: PROBE_MS,
    now: () => clock,
    giveWay: (resume) => void happen({ at: clock + late(), kind: "resume", asked: clock, wait: 0, go: resume }),
    setTimer: (f, ms) => happen({ at: clock + ms + late(), kind: "resume", asked: clock, wait: ms, go: f }),
    clearTimer: (timer) => {
      const i = happenings.indexOf(timer as Happening);
      if (i >= 0) happenings.splice(i, 1);
    },
  });

  /** The rules broken so far. They are gathered and looked at when the run
   *  is over, because most are checked inside a step, where the scheduler
   *  would take a thrown error for the task's own failure. */
  const broken = new Set<string>();
  const law = (holds: boolean, rule: string) => {
    if (!holds) broken.add(rule);
  };

  /** Every step, and every start of a load, comes through here first. */
  const begin = (m: Model) => {
    begun++;
    law(inSlice, "a step ran outside a slice");
    law(clock - sliceStart < SLICE_MS, "a step started after the slice's time was used");
    law(!pressedSinceYield, "a step started after a press, before the thread was given back");
    law(!m.dropped, "a step of a dropped task ran");
    law(m.at !== "over", "a step of a finished task ran");
    law(m.priority === "screen" || !pressure, "a hint ran while the thread was late");
    law(canRun(m), "a step ran that the record says could not");
    for (const other of models) {
      if (other === m || !canRun(other)) continue;
      if (rank(other.priority) < rank(m.priority)) law(false, "a hint ran while work for the screen could");
      else if (other.priority === m.priority && other.asked < m.asked) law(false, "a task ran while one asked for earlier, as important, could");
    }
  };

  function* body(m: Model): Steps<string> {
    for (const [i, s] of m.steps.entries()) {
      begin(m);
      m.at = "ready";
      clock += s.cost;
      if (s.press) {
        scheduler.pressed();
        pressedSinceYield = true;
      }
      if (s.want) want(s.want);
      if (s.throws) throw `${m.name} step ${i} threw`;
      if (i === m.steps.length - 1) break;
      const l = s.load;
      if (!l) {
        yield;
        continue;
      }
      m.at = "wantsLoad";
      try {
        yield start(m, i, l);
      } catch (error) {
        // The load failed: being told so is a step like any other.
        begin(m);
        throw error;
      }
    }
    return `${m.name} result`;
  }

  /** The load a step hands back: started by the scheduler, settled by the run. */
  const start = (m: Model, i: number, l: NonNullable<StepSpec["load"]>) => () => {
    begin(m);
    law(loading.size < r.maxLoads, "more loads at once than allowed");
    law(!loading.has(m.key), "a key was loaded twice at once");
    m.at = "loading";
    loading.add(m.key);
    mostLoads = Math.max(mostLoads, loading.size);
    clock += l.startCost;
    return new Promise<void>((resolve, reject) => {
      happen({
        at: clock + l.ms,
        kind: "load",
        asked: clock,
        wait: l.ms,
        go: () => {
          loading.delete(m.key);
          if (!m.dropped) m.at = "ready";
          if (l.fails) reject(`${m.name} load ${i} failed`);
          else resolve();
        },
      });
    });
  };

  const want = (keys: string[]) => {
    for (const m of models) {
      if (m.at === "over" || m.dropped || keys.includes(m.key)) continue;
      m.dropped = true;
      drops++;
    }
    scheduler.want(keys);
  };

  const over = (m: Model, outcome: { done: unknown } | { failed: unknown }) => {
    law(!m.dropped, "a dropped task's result was passed on");
    law(m.outcome === null, "a task ended twice");
    m.at = "over";
    m.outcome ??= outcome;
  };

  /** Let the next thing in the list happen. */
  const next = async () => {
    happenings.sort((a, b) => a.at - b.at || a.order - b.order);
    const h = happenings.shift()!;
    clock = Math.max(clock, h.at);
    if (h.kind === "load") {
      await h.go();
      // The scheduler hears of the answer a moment later, as with any promise.
      await Promise.resolve();
      await Promise.resolve();
      return;
    }
    // A slice (or a check on held hints) starts: was it late?
    if (clock - h.asked - h.wait > LATE_MS) {
      onTimeRun = 0;
      if (++lateRun >= r.lateTimes) pressure = true;
    } else {
      lateRun = 0;
      if (pressure && ++onTimeRun >= r.lateTimes) {
        pressure = false;
        onTimeRun = 0;
      }
    }
    pressedSinceYield = false;
    inSlice = true;
    sliceStart = clock;
    try {
      await h.go();
    } finally {
      inSlice = false;
      longestSlice = Math.max(longestSlice, clock - sliceStart);
    }
  };

  for (const a of r.acts) {
    if (a.do === "ask") {
      const live = models.find((m) => m.key === a.key && m.at !== "over" && !m.dropped);
      const name = `${a.key}${models.length}`;
      const m: Model = { name, key: a.key, priority: a.priority, asked: models.length, steps: a.steps, at: "ready", dropped: false, outcome: null };
      const started = scheduler.ask({ key: a.key, priority: a.priority, steps: () => body(m), done: (done) => over(m, { done }), failed: (failed) => over(m, { failed }) });
      expect(started, "asking for a key under way started it again, or a free key was refused").toBe(!live);
      if (!live) models.push(m);
      else if (rank(a.priority) < rank(live.priority)) live.priority = a.priority;
    } else if (a.do === "want") {
      want(a.keys);
    } else if (a.do === "press") {
      scheduler.pressed();
      pressedSinceYield = true;
    } else {
      const until = clock + a.ms;
      while (happenings.some((h) => h.at <= until)) await next();
      clock = Math.max(clock, until);
    }
  }

  // Everything is given time, and the thread is no longer late.
  noMoreLateness = true;
  for (let i = 0; happenings.length; i++) {
    expect(i, "the scheduler never came to rest").toBeLessThan(5000);
    await next();
  }

  expect([...broken]).toEqual([]);
  for (const m of models) {
    if (m.dropped) expect(m.outcome, `${m.name} was dropped but its result was passed on`).toBe(null);
    else expect(m.outcome, `${m.name} stayed wanted and must end as its steps say`).toEqual(expected(m.name, m.steps));
  }
  expect(mostLoads).toBeLessThanOrEqual(r.maxLoads);
  expect(scheduler.stats()).toEqual({
    longestSlice,
    loadsInFlight: 0,
    mostLoads,
    stepsRun: begun,
    tasksDropped: drops,
    tasksWaiting: 0,
    underPressure: pressure,
  });
}

describe("the laws of the content scheduler", () => {
  it("whatever is asked, pressed, dropped or late: a slice starts no step after its time is used or after a press, few loads run at once and never two for one key, the screen's work goes before hints, hints wait while the thread is late, nothing of a dropped task runs or is passed on, and every task still wanted ends", async () => {
    await fc.assert(fc.asyncProperty(run, play), {
      numRuns: RUNS,
      // Runs tried first for ever. The scheduler as first written broke no
      // rule, so these are the runs that caught a deliberately broken one
      // which the made-up runs reach only once in thousands of tries.
      examples: [
        // A key is dropped while its load is under way, then asked for
        // again: the new load must wait for the old one to come back.
        [
          {
            maxLoads: 3,
            lateTimes: 3,
            acts: [
              { do: "ask", key: "e", priority: "screen", steps: [{ ...plain, load: { startCost: 0, ms: 200, fails: false } }, plain] },
              { do: "wait", ms: 0 },
              { do: "want", keys: [] },
              { do: "ask", key: "e", priority: "screen", steps: [{ ...plain, load: { startCost: 0, ms: 0, fails: false } }, plain] },
              { do: "wait", ms: 100 },
            ],
            lates: [0],
          },
        ],
      ],
    });
  });
});
