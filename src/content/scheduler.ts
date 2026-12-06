// The one place background work runs, so that a press never waits long.
//
// The window's script runs one thing at a time. While background work has
// the thread, a press sits and waits. So everything that fills a screen in
// the background (reading a file, making a thumbnail, warming up a screen
// the pointer rests on) is given to this scheduler as a task, and the
// scheduler limits itself:
//
// - A task is written as steps (a generator: each `yield` ends a step).
//   Only the scheduler moves a task on, so a task can't keep the thread.
// - Steps run in slices of about 8 ms. After a slice the thread is given
//   back, so a waiting press is handled and a frame can be drawn.
// - When the layout layer says a press arrived (`pressed`), no further
//   step starts until the thread has been given back.
// - Work for the screen runs before warm-ups ("hints"); within each, in
//   the order asked.
// - A step may hand back a load (a call that answers later, such as a
//   request to the Native app). At most three loads are under way at once;
//   the rest wait their turn. A hint never takes the last free place, so
//   work for the screen need not wait behind three warm-ups.
// - Each task has a key. `want` says which keys the layout still needs:
//   the others are dropped, and the answer of a load already under way for
//   one is thrown away.
// - When slices start late several times running, the computer is busy.
//   Hints are then held until slices start on time again.
//
// The limit this can't remove: a script can't be interrupted. A single
// step that takes 50 ms holds the thread for 50 ms. The scheduler records
// it (`stats().longestSlice`) but can't stop it. Such work must be cut
// into smaller steps or moved to a worker or the Native app.
//
// Nothing here touches the page: the clock, the way to give the thread
// back and the timers are passed in, so tests drive it with a made-up
// clock (tests/content-scheduler.law.test.ts) and it runs in plain Node.
// The app has one of these: src/content-driver.ts.

/** What a task is for. Work for the screen always runs before a hint. */
export type Priority = "screen" | "hint";

/** A lower number runs first. */
const RANK: Record<Priority, number> = { screen: 0, hint: 1 };

/** A load: a function that starts it. The scheduler calls it when one of
 *  the few places for loads is free. */
export type Load<T = unknown> = () => PromiseLike<T> | T;

/** A task's steps. Each `yield` ends a step. A bare `yield` only gives
 *  other work a turn. `yield* load(...)` waits for a load and gives its
 *  answer; if the load fails, the error is thrown there. */
export type Steps<T> = Generator<Load | undefined, T, unknown>;

/** Wait for a load inside a task: `const text = yield* load(() => read(id))`. */
export function* load<T>(start: Load<T>): Generator<Load, T, unknown> {
  return (yield start) as T;
}

export interface ContentTask<T> {
  /** What this makes ("text of doc 12"). One task per key at a time. */
  key: string;
  priority: Priority;
  /** Makes the steps. Called by the scheduler, as part of the first step. */
  steps: () => Steps<T>;
  /** Given what the steps returned. Never called for a dropped task. */
  done?: (result: T) => void;
  /** Given what a step threw, or why a load failed. Never called for a
   *  dropped task. */
  failed?: (error: unknown) => void;
}

export interface SchedulerOptions {
  /** How long a slice may run before the thread is given back, in ms. */
  sliceMs?: number;
  /** How many loads may be under way at once. */
  maxLoads?: number;
  /** A slice that starts more than this many ms after it was asked for is late. */
  lateMs?: number;
  /** This many late slices running mean the computer is busy; this many on
   *  time running mean it has recovered. */
  lateTimes?: number;
  /** While hints are held and nothing else is waiting, how often to check
   *  whether the computer has recovered, in ms. */
  probeMs?: number;
  /** The time now, in ms. */
  now?: () => number;
  /** Give the thread back to the browser and call `resume` afterwards. */
  giveWay?: (resume: () => void) => void;
  /** Call `f` after `ms`, as setTimeout does. */
  setTimer?: (f: () => void, ms: number) => unknown;
  /** Cancel a timer `setTimer` returned. */
  clearTimer?: (timer: unknown) => void;
}

export interface SchedulerStats {
  /** The longest a slice has held the thread, in ms. */
  longestSlice: number;
  /** Loads under way now, counting those whose answer will be thrown away. */
  loadsInFlight: number;
  /** The most loads ever under way at once. */
  mostLoads: number;
  /** Steps run, counting each start of a load as one. */
  stepsRun: number;
  /** Tasks dropped because their key stopped being wanted. */
  tasksDropped: number;
  /** Tasks asked for and neither finished nor dropped. */
  tasksWaiting: number;
  /** Whether hints are held because slices have been starting late. */
  underPressure: boolean;
}

/** Something the scheduler did, told to whoever is watching (`watch`):
 *  a task asked for or ended, or a slice run (how long it held the
 *  thread, how many steps it ran, and how late it started). */
export type Seen = { is: "asked" | "done" | "failed" | "dropped"; key: string; priority: Priority } | { is: "slice"; ms: number; steps: number; late: number };

/** The scheduler as it is now: for drawing it (src/dev-panel.ts). */
export interface SchedulerPicture {
  mode: "idle" | "yielded" | "probing" | "slice";
  sliceMs: number;
  maxLoads: number;
  /** Keys with a load under way, counting those whose answer will be thrown away. */
  loading: string[];
  /** The tasks under way, in the order they would run. */
  tasks: { key: string; priority: Priority; at: "ready" | "wantsLoad" | "loading" }[];
  underPressure: boolean;
}

/** What a load gave: its answer, or why it failed. */
type Answer = { value: unknown } | { error: unknown };

/** Where a task has got to. */
type At =
  /** Its next step can run (`answer` is what its load gave, to pass in). */
  | { is: "ready"; answer?: Answer }
  /** Its last step handed back a load that has not been started yet. */
  | { is: "wantsLoad"; start: Load }
  /** Its load is under way. */
  | { is: "loading" };

interface Live {
  key: string;
  priority: Priority;
  /** The order asked in: earlier goes first among equals. */
  asked: number;
  make: () => Steps<unknown>;
  steps: Steps<unknown> | null;
  at: At;
  /** False once its key stopped being wanted: nothing more of it runs. */
  wanted: boolean;
  done: (result: unknown) => void;
  failed: (error: unknown) => void;
}

/** What the scheduler itself is doing. */
type Mode =
  /** Nothing can run. An `ask` or a load's answer starts it again. */
  | "idle"
  /** The thread has been given back; the next slice starts on `resume`. */
  | "yielded"
  /** Only held hints are waiting; a timer will check for recovery. */
  | "probing"
  /** A slice is running now. */
  | "slice";

export class Scheduler {
  private readonly sliceMs: number;
  private readonly maxLoads: number;
  private readonly lateMs: number;
  private readonly lateTimes: number;
  private readonly probeMs: number;
  private readonly now: () => number;
  private readonly giveWay: (resume: () => void) => void;
  private readonly setTimer: (f: () => void, ms: number) => unknown;
  private readonly clearTimer: (timer: unknown) => void;

  /** The tasks under way, by key. */
  private readonly tasks = new Map<string, Live>();
  /** Keys with a load under way, wanted or not. */
  private readonly loading = new Set<string>();
  private mode: Mode = "idle";
  private count = 0;
  /** When the next slice was asked for, and how long it was meant to take
   *  to come: a slice later than that by `lateMs` is late. */
  private askedAt = 0;
  private expected = 0;
  private timer: unknown = null;
  /** A press arrived during this slice: start no further step in it. */
  private stop = false;
  private lateRun = 0;
  private onTimeRun = 0;
  private pressure = false;

  /** Who is watching, if anyone: nothing is told, or worked out to tell,
   *  while this is null. */
  private seen: ((s: Seen) => void) | null = null;

  private longestSlice = 0;
  private mostLoads = 0;
  private stepsRun = 0;
  private tasksDropped = 0;

  constructor(o: SchedulerOptions = {}) {
    this.sliceMs = o.sliceMs ?? 8;
    this.maxLoads = Math.max(1, o.maxLoads ?? 3);
    this.lateMs = o.lateMs ?? 50;
    this.lateTimes = Math.max(1, o.lateTimes ?? 3);
    this.probeMs = o.probeMs ?? 50;
    this.now = o.now ?? (() => performance.now());
    const setTimer = o.setTimer ?? ((f, ms) => setTimeout(f, ms));
    this.setTimer = setTimer;
    this.clearTimer = o.clearTimer ?? ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>));
    this.giveWay = o.giveWay ?? ((resume) => void setTimer(resume, 0));
  }

  /** Ask for a task. Nothing of it runs inside this call: its first step
   *  waits for the next slice. False if a task with this key is already
   *  under way: that one carries on (as work for the screen, if either
   *  asked for that) and this one's `steps`, `done` and `failed` are not
   *  used. Asking for a key means it is wanted. */
  ask<T>(task: ContentTask<T>): boolean {
    const live = this.tasks.get(task.key);
    if (live) {
      if (RANK[task.priority] < RANK[live.priority]) {
        live.priority = task.priority;
        this.wake();
      }
      return false;
    }
    this.tasks.set(task.key, {
      key: task.key,
      priority: task.priority,
      asked: this.count++,
      make: task.steps,
      steps: null,
      at: { is: "ready" },
      wanted: true,
      done: (result) => task.done?.(result as T),
      failed: (error) => task.failed?.(error),
    });
    this.seen?.({ is: "asked", key: task.key, priority: task.priority });
    this.wake();
    return true;
  }

  /** Say which keys are still wanted. Every other task is dropped: none of
   *  its steps run again, and neither `done` nor `failed` is called. A load
   *  it has under way can't be called back; its answer is thrown away. */
  want(keys: Iterable<string>): void {
    const wanted = new Set(keys);
    for (const task of [...this.tasks.values()]) {
      if (wanted.has(task.key)) continue;
      task.wanted = false;
      this.tasks.delete(task.key);
      this.tasksDropped++;
      this.seen?.({ is: "dropped", key: task.key, priority: task.priority });
    }
  }

  /** Say a press (or a key, or any input) arrived. If a slice is running,
   *  it starts no further step, and the thread is given back before any
   *  more work. */
  pressed(): void {
    this.stop = true;
  }

  /** Be told of what the scheduler does from now on, or with null, stop. */
  watch(hear: ((s: Seen) => void) | null): void {
    this.seen = hear;
  }

  /** The scheduler as it is now. */
  picture(): SchedulerPicture {
    const tasks = [...this.tasks.values()].sort((a, b) => RANK[a.priority] - RANK[b.priority] || a.asked - b.asked);
    return { mode: this.mode, sliceMs: this.sliceMs, maxLoads: this.maxLoads, loading: [...this.loading], tasks: tasks.map((t) => ({ key: t.key, priority: t.priority, at: t.at.is })), underPressure: this.pressure };
  }

  stats(): SchedulerStats {
    return {
      longestSlice: this.longestSlice,
      loadsInFlight: this.loading.size,
      mostLoads: this.mostLoads,
      stepsRun: this.stepsRun,
      tasksDropped: this.tasksDropped,
      tasksWaiting: this.tasks.size,
      underPressure: this.pressure,
    };
  }

  /** Whether `task` could run a step now. `held` counts a hint that only
   *  pressure is holding back. */
  private canRun(task: Live, held = false): boolean {
    const hint = task.priority !== "screen";
    if (hint && this.pressure && !held) return false;
    if (task.at.is === "ready") return true;
    if (task.at.is === "loading") return false;
    // One place is kept free of hints, so the screen's loads never wait
    // behind a full set of warm-ups. A key has one load at a time, even
    // when the earlier one's answer will be thrown away.
    const places = hint ? Math.max(1, this.maxLoads - 1) : this.maxLoads;
    return this.loading.size < places && !this.loading.has(task.key);
  }

  /** The task to run next: the screen's before hints, then the first asked. */
  private next(): Live | null {
    let best: Live | null = null;
    for (const task of this.tasks.values()) {
      if (!this.canRun(task)) continue;
      if (!best || RANK[task.priority] < RANK[best.priority] || (task.priority === best.priority && task.asked < best.asked)) best = task;
    }
    return best;
  }

  private heldHints(): boolean {
    if (!this.pressure) return false;
    for (const task of this.tasks.values()) if (this.canRun(task, true)) return true;
    return false;
  }

  /** Something changed that may let work run. */
  private wake(): void {
    if (this.mode === "slice" || this.mode === "yielded") return;
    if (this.mode === "probing") {
      // Work for the screen doesn't wait for the check on held hints.
      if (!this.next()) return;
      this.clearTimer(this.timer);
      this.timer = null;
    }
    this.request();
  }

  /** Ask for the next slice, if there is anything for it to do. */
  private request(): void {
    if (this.next()) {
      this.mode = "yielded";
      this.askedAt = this.now();
      this.expected = 0;
      this.giveWay(this.resume);
    } else if (this.heldHints()) {
      this.mode = "probing";
      this.askedAt = this.now();
      this.expected = this.probeMs;
      this.timer = this.setTimer(this.resume, this.probeMs);
    } else {
      this.mode = "idle";
    }
  }

  /** Count a slice as late or on time, and so tell whether the computer
   *  is busy. */
  private notePressure(late: number): void {
    if (late > this.lateMs) {
      this.onTimeRun = 0;
      if (++this.lateRun >= this.lateTimes) this.pressure = true;
    } else {
      this.lateRun = 0;
      if (this.pressure && ++this.onTimeRun >= this.lateTimes) {
        this.pressure = false;
        this.onTimeRun = 0;
      }
    }
  }

  /** One slice: steps until the time is used, a press arrives or nothing
   *  can run. If `done` or `failed` throws, the error goes to the browser
   *  as any uncaught error does, and the next slice is still asked for. */
  private readonly resume = (): void => {
    if (this.mode !== "yielded" && this.mode !== "probing") return;
    this.mode = "slice";
    this.timer = null;
    const start = this.now();
    const late = start - this.askedAt - this.expected;
    this.notePressure(late);
    this.stop = false;
    const before = this.stepsRun;
    try {
      while (!this.stop && this.now() - start < this.sliceMs) {
        const task = this.next();
        if (!task) break;
        this.stepsRun++;
        if (task.at.is === "wantsLoad") this.startLoad(task, task.at.start);
        else this.step(task);
      }
    } finally {
      const ms = this.now() - start;
      this.longestSlice = Math.max(this.longestSlice, ms);
      this.seen?.({ is: "slice", ms, steps: this.stepsRun - before, late });
      this.request();
    }
  };

  /** Run `task` up to its next `yield`. */
  private step(task: Live): void {
    const answer = task.at.is === "ready" ? task.at.answer : undefined;
    task.at = { is: "ready" };
    let result: IteratorResult<Load | undefined, unknown>;
    try {
      task.steps ??= task.make();
      result = answer && "error" in answer ? task.steps.throw(answer.error) : task.steps.next(answer?.value);
    } catch (error) {
      // The step may itself have said the key is no longer wanted.
      if (this.finish(task)) {
        this.seen?.({ is: "failed", key: task.key, priority: task.priority });
        task.failed(error);
      }
      return;
    }
    if (result.done) {
      if (this.finish(task)) {
        this.seen?.({ is: "done", key: task.key, priority: task.priority });
        task.done(result.value);
      }
    } else if (typeof result.value === "function") {
      task.at = { is: "wantsLoad", start: result.value };
    }
  }

  /** Take a task that has ended out of the list. False if it was dropped
   *  meanwhile, so nothing of it is to be passed on. */
  private finish(task: Live): boolean {
    if (!task.wanted) return false;
    this.tasks.delete(task.key);
    return true;
  }

  private startLoad(task: Live, start: Load): void {
    task.at = { is: "loading" };
    this.loading.add(task.key);
    this.mostLoads = Math.max(this.mostLoads, this.loading.size);
    const settle = (answer: Answer) => {
      this.loading.delete(task.key);
      // A dropped task's answer is thrown away here.
      if (task.wanted) task.at = { is: "ready", answer };
      this.wake();
    };
    let answer: PromiseLike<unknown>;
    try {
      answer = Promise.resolve(start());
    } catch (error) {
      answer = Promise.reject(error);
    }
    answer.then(
      (value) => settle({ value }),
      (error: unknown) => settle({ error }),
    );
  }
}
