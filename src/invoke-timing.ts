// `@tauri-apps/api/core` as the app imports it (vite.config.ts sends every
// import of it here, except this file's own): the same, but with `invoke`
// able to be timed, for the freeze log (freeze-log.ts). Tauri's own
// `invoke` can't be replaced in the page, as it's read-only there.

import * as core from "@tauri-apps/api/core";
export * from "@tauri-apps/api/core";

type Run = (cmd: string, args?: core.InvokeArgs, options?: core.InvokeOptions) => Promise<unknown>;
let around: ((cmd: string, args: core.InvokeArgs | undefined, run: () => Promise<unknown>) => Promise<unknown>) | null = null;

export function invoke<T>(cmd: string, args?: core.InvokeArgs, options?: core.InvokeOptions): Promise<T> {
  const run = () => (core.invoke as Run)(cmd, args, options);
  return (around ? around(cmd, args, run) : run()) as Promise<T>;
}

/** Run every command through `f` from now on. */
export function timeInvokes(f: NonNullable<typeof around>) {
  around = f;
}
