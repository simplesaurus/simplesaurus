// Content loaded ahead of being asked for: the pointer is resting on what
// opens it (ui.ts `whenPointerRests`), so by the press it is already here
// or on its way. A document's text when the pointer rests on its card, a
// document's versions when it rests on the menu that lists them.
//
// A rest is only a guess, so what it starts is kept small and can't go
// stale:
//
//   - It runs as a hint through the content scheduler (content-driver.ts):
//     after the screen's own work, never in the last place for loads, and
//     held back while the computer is busy.
//   - One load of each kind at a time. Sweeping the pointer over a grid of
//     cards reads the card it stops on, not each one it crossed.
//   - What was loaded is taken once, for the same thing, within a few
//     seconds. Otherwise it is forgotten, and the open reads it afresh as
//     it always did. Whoever knows it has changed (a file changed on disk)
//     says `forgetAhead`.
//   - A load ahead that fails says nothing: the open reads it itself, and
//     reports that if it fails too.

import { load } from "./content/scheduler";
import { work } from "./content-driver";

/** How long something loaded ahead may wait to be taken. */
export const AHEAD_MS = 5000;

interface Entry {
  id: string;
  /** When the pointer rested. */
  at: number;
  /** The load, once the scheduler has started it. */
  reading: Promise<unknown> | null;
}

/** The newest thing asked for ahead, of each kind. */
const kept = new Map<string, Entry>();

const fresh = (e: Entry) => performance.now() - e.at < AHEAD_MS;

/** Start loading `id`'s content of kind `what` ahead: `start` begins it
 *  when the scheduler gives it a turn. Asked again for the same thing
 *  while that is still fresh, nothing more is started. */
export function loadAhead<T>(what: string, id: string, start: () => Promise<T>): void {
  const now = kept.get(what);
  if (now?.id === id && fresh(now)) return;
  const entry: Entry = { id, at: performance.now(), reading: null };
  kept.set(what, entry);
  void work(
    `ahead:${what}`,
    function* () {
      // Overtaken by another rest, forgotten or too old before its turn
      // came: nothing is read.
      if (kept.get(what) !== entry || !fresh(entry)) return;
      try {
        yield* load(() => {
          entry.reading = start();
          return entry.reading;
        });
      } catch {
        if (kept.get(what) === entry) kept.delete(what);
      }
    },
    { priority: "hint", keep: "always" },
  );
}

/** What was loaded ahead for `id`, or its load under way: taken once, so
 *  the next asking reads afresh. Null when nothing was started for it, or
 *  it has waited too long. A load that failed gives `again()` in its place. */
export function takeAhead<T>(what: string, id: string, again: () => Promise<T>): Promise<T> | null {
  const e = kept.get(what);
  if (!e || e.id !== id) return null;
  kept.delete(what);
  if (!fresh(e) || !e.reading) return null;
  return (e.reading as Promise<T>).catch(again);
}

/** Forget what was loaded ahead: all of kind `what`, or only `id`'s. */
export function forgetAhead(what: string, id?: string): void {
  if (id === undefined || kept.get(what)?.id === id) kept.delete(what);
}

/** Whether something of kind `what` is kept ahead for `id` (for tests and the browser checks). */
export const hasAhead = (what: string, id: string): boolean => kept.get(what)?.id === id;
