// How many cases each law tries (tests/*.law.test.ts). Few while working,
// so a save answers in seconds; `npm run gate` sets LAW_RUNS for many more
// before a change reaches main.
export const RUNS = Number(process.env.LAW_RUNS) || 500;

/** The time limit for a law whose cases are slow (an editor made for each,
 *  a library moved about): a slow case times the gate's many cases, on a
 *  busy machine, is past the 30 seconds a test gets by default. */
export const SLOW_LAW_MS = 300_000;
