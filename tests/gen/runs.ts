// How many cases each law tries (tests/*.law.test.ts). Few while working,
// so a save answers in seconds; `npm run gate` sets LAW_RUNS for many more
// before a change reaches main.
export const RUNS = Number(process.env.LAW_RUNS) || 500;
