// How many cases each law tries (tests/*.law.test.ts). Few while working,
// so a save answers in seconds; `npm run gate` sets LAW_RUNS for many more
// before a change reaches main.
export const RUNS = Number(process.env.LAW_RUNS) || 500;

/** The time limit for a law whose cases are slow (an editor made for each,
 *  a library moved about): a slow case times the gate's many cases, on a
 *  busy machine, is past the 30 seconds a test gets by default. */
export const SLOW_LAW_MS = 300_000;

const immediate = setImmediate;
let cases = 0;
/** For a law whose cases wait on promises alone: every twenty-fifth case,
 *  let the worker's own timers and messages have a turn. Promises that
 *  resolve at once never give them one, and after a minute of that the
 *  test runner reports that the worker stopped answering ("Timeout calling
 *  onTaskUpdate"), with every test passing. */
export const breathe = (): Promise<void> | void => (++cases % 25 === 0 ? new Promise<void>((r) => immediate(r)) : undefined);
