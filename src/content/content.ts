// The content a layout is filled with, asked for through the scheduler.
//
// A layout is only a frame (src/layout/). What fills it is asked for here
// by key: this document's text, the list of documents. The layout's needs
// say which keys are wanted. Whatever is asked for is run by the scheduler
// (scheduler.ts), so it comes in slices, few loads at once, the screen's
// before warm-ups. When the layout stops needing a key, what was asked
// for under it is dropped, and whoever asked is told so.
//
// Whoever asks gets one of three answers and has to deal with each:
// ready with the content, failed with the reason, or dropped because the
// layout moved on. That takes the place of counters and "was this
// overtaken?" checks after every wait.
//
// Like the scheduler, this touches nothing of the page: keys are plain
// strings here, and the layout's needs are passed in (src/content-driver.ts).

import { load, type Load, type Priority, type Scheduler, type Steps } from "./scheduler";

/** What came of asking for content. */
export type Loaded<T> =
  | { is: "ready"; value: T }
  | { is: "failed"; error: unknown }
  /** The layout stopped needing it before it arrived. */
  | { is: "dropped" };

/** How long something asked for is wanted: while the layout needs the key
 *  it is asked under, while the layout needs another key (`{ with }`: a
 *  thumbnail is wanted while the list it is in is), or always. */
export type Keep = "needed" | "always" | { with: string };

interface Pending {
  make: () => Steps<unknown>;
  priority: Priority;
  keep: Keep;
  /** Asked for again while under way: run once more before answering, so
   *  the answer is never older than the last time it was asked for. */
  again: boolean;
  waiters: ((got: Loaded<unknown>) => void)[];
}

export class Content {
  private needed = new Set<string>();
  private readonly pending = new Map<string, Pending>();

  constructor(private readonly scheduler: Scheduler) {}

  /** The keys the layout needs now. What was asked for under any other
   *  key is dropped. */
  need(keys: Iterable<string>): void {
    this.needed = new Set(keys);
    const kept: string[] = [];
    const dropped: Pending[] = [];
    for (const [key, p] of this.pending) {
      if (this.wanted(key, p.keep)) kept.push(key);
      else {
        this.pending.delete(key);
        dropped.push(p);
      }
    }
    this.scheduler.want(kept);
    for (const p of dropped) for (const tell of p.waiters) tell({ is: "dropped" });
  }

  /** Whether the layout needs `key` now. */
  needs(key: string): boolean {
    return this.needed.has(key);
  }

  /** How many things are asked for and not yet answered. */
  get waiting(): number {
    return this.pending.size;
  }

  private wanted(key: string, keep: Keep): boolean {
    return keep === "always" || this.needed.has(keep === "needed" ? key : keep.with);
  }

  /** Ask for the content under `key`: `start` begins the load (a request
   *  to the Native app, say) when one of the scheduler's few places is
   *  free. Asked for again while under way, it is loaded once more with
   *  the newer `start`, and everyone gets that answer. */
  load<T>(key: string, start: Load<T>, o: { priority?: Priority; keep?: Keep } = {}): Promise<Loaded<T>> {
    return this.run(
      key,
      function* () {
        return yield* load(start);
      },
      o,
    );
  }

  /** Ask for work under `key`, written as steps (scheduler.ts): each
   *  `yield` gives the thread back if its slice is used up. */
  run<T>(key: string, steps: () => Steps<T>, o: { priority?: Priority; keep?: Keep } = {}): Promise<Loaded<T>> {
    const priority = o.priority ?? "screen";
    const keep = o.keep ?? "needed";
    if (!this.wanted(key, keep)) return Promise.resolve({ is: "dropped" });
    return new Promise((resolve) => {
      const tell = resolve as (got: Loaded<unknown>) => void;
      const under = this.pending.get(key);
      if (under) {
        under.make = steps;
        under.again = true;
        under.keep = keep;
        under.waiters.push(tell);
        // (Raises it to the screen's work, if this asks for that.)
        if (priority === "screen" && under.priority !== "screen") {
          under.priority = priority;
          this.scheduler.ask({ key, priority, steps });
        }
        return;
      }
      const p: Pending = { make: steps, priority, keep, again: false, waiters: [tell] };
      this.pending.set(key, p);
      this.start(key, p);
    });
  }

  private start(key: string, p: Pending): void {
    this.scheduler.ask({
      key,
      priority: p.priority,
      steps: p.make,
      done: (value) => this.finished(key, p, { is: "ready", value }),
      failed: (error) => this.finished(key, p, { is: "failed", error }),
    });
  }

  private finished(key: string, p: Pending, got: Loaded<unknown>): void {
    if (this.pending.get(key) !== p) return;
    if (p.again) {
      p.again = false;
      return this.start(key, p);
    }
    this.pending.delete(key);
    for (const tell of p.waiters) tell(got);
  }
}
