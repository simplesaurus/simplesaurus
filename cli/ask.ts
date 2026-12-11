// Asking the running app to do something only it can: open a document's
// Share window, or sync now. The command writes the request as
// `.simplesaurus-ask` in the library folder, which the app is watching
// (src-tauri/src/watch.rs `Ask`); the app removes it, does it, and writes
// how it went to `.simplesaurus-answer`.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { SyncOutcome } from "../src/sync-summary";

export type Asking = { ask: "share"; doc: string } | { ask: "sync" };
/** One location's sync: the library's own (folder "") or a folder's. */
export interface Synced { folder: string; outcome: { Ok?: SyncOutcome; Err?: string } }
export type Answer = { done: unknown } | { error: string };

const REQUEST = ".simplesaurus-ask";
const ANSWER = ".simplesaurus-answer";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Ask the app, and wait for its answer: `patience` milliseconds once it
 *  has taken the request (a sync waits on the network). Null when no app
 *  takes it within `taken` milliseconds: it isn't running, or is too old
 *  to know of requests. */
export async function askApp(lib: string, asking: Asking, patience: number, taken = 3000): Promise<Answer | null> {
  const request = path.join(lib, REQUEST);
  const answer = path.join(lib, ANSWER);
  const id = crypto.randomUUID();
  fs.rmSync(answer, { force: true });
  fs.writeFileSync(request, JSON.stringify({ id, ...asking }));
  for (let waited = 0; fs.existsSync(request); waited += 100) {
    if (waited >= taken) {
      // Not left for an app started later: by then nobody is waiting.
      fs.rmSync(request, { force: true });
      return null;
    }
    await sleep(100);
  }
  for (let waited = 0; waited < patience; waited += 100) {
    try {
      const said = JSON.parse(fs.readFileSync(answer, "utf8")) as { id?: string; done?: unknown; error?: string };
      if (said.id === id) {
        fs.rmSync(answer, { force: true });
        return typeof said.error === "string" ? { error: said.error } : { done: said.done };
      }
    } catch {
      /* not written yet */
    }
    await sleep(100);
  }
  return { error: `Simplesaurus took the request but hasn't answered in ${Math.round(patience / 1000)} seconds` };
}
