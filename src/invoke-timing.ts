// `@tauri-apps/api/core` as the app imports it (vite.config.ts sends every
// import of it here, except this file's own): the same, but with `invoke`
// able to be timed, for the freeze log (freeze-log.ts). Tauri's own
// `invoke` can't be replaced in the page, as it's read-only there.

import * as core from "@tauri-apps/api/core";
export * from "@tauri-apps/api/core";

type Run = (cmd: string, args?: core.InvokeArgs, options?: core.InvokeOptions) => Promise<unknown>;
let around: ((cmd: string, args: core.InvokeArgs | undefined, run: () => Promise<unknown>) => Promise<unknown>) | null = null;

/** How often each command was sent and the longest it took, while the
 *  developer panel is showing its Speed part (dev-panel.ts). Not counted
 *  otherwise: a command then goes straight through. */
const times = new Map<string, { count: number; slowest: number }>();
let counted = false;
let sent = 0;
let waiting = 0;
export const commandTimes = () => ({ count: sent, waiting, byCommand: times });
export function countCommands(on: boolean) {
  if (on === counted) return;
  counted = on;
  times.clear();
  sent = 0;
  waiting = 0;
}
/** Told of every command as it answers (record.ts): how long it took, and whether it failed. */
const heard: ((cmd: string, ms: number, failed: boolean) => void)[] = [];
export const onInvoke = (f: (typeof heard)[number]) => void heard.push(f);

export function invoke<T>(cmd: string, args?: core.InvokeArgs, options?: core.InvokeOptions): Promise<T> {
  const run = () => (core.invoke as Run)(cmd, args, options);
  const answer = (around ? around(cmd, args, run) : run()) as Promise<T>;
  if (heard.length) {
    const at = performance.now();
    const tell = (failed: boolean) => () => heard.forEach((f) => f(cmd, performance.now() - at, failed));
    answer.then(tell(false), tell(true));
  }
  if (!counted) return answer;
  const began = performance.now();
  sent++;
  waiting++;
  const done = () => {
    if (!counted) return;
    waiting = Math.max(0, waiting - 1);
    const t = times.get(cmd) ?? { count: 0, slowest: 0 };
    times.set(cmd, { count: t.count + 1, slowest: Math.max(t.slowest, performance.now() - began) });
  };
  answer.then(done, done);
  return answer;
}

/** Run every command through `f` from now on. */
export function timeInvokes(f: NonNullable<typeof around>) {
  around = f;
}
