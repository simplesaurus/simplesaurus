// Saves to one file, one after another in the order they were asked for.
// Commands that write run off the backend's main thread (so a slow disk
// can't freeze the window), and two of them sent at once could otherwise
// finish in either order, leaving the older text in the file.

const queues = new Map<string, Promise<unknown>>();

/** Run `f` after every earlier `inOrder` call with the same `key` has finished. */
export function inOrder<T>(key: string, f: () => Promise<T>): Promise<T> {
  const run = (queues.get(key) ?? Promise.resolve()).then(f, f);
  const tail = run.catch(() => {});
  queues.set(key, tail);
  void tail.then(() => {
    if (queues.get(key) === tail) queues.delete(key);
  });
  return run;
}
