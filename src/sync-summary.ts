// What a sync did, in a sentence: said by the app (a toast, Settings →
// History & sync) and by the `simplesaurus` command (`sync --now`). No
// interface code here, so the command can use it.

export interface SyncOutcome { result: string; changed: string[]; with_suggestions: string[] }

/** "Brought in 2 documents; 1 has suggestions", for a sync's outcome. */
export function syncSummary(r: SyncOutcome): string {
  const n = r.changed.length;
  const docs = `${n} document${n === 1 ? "" : "s"}`;
  const sugg = r.with_suggestions.length ? `; ${r.with_suggestions.length === 1 ? "one was" : `${r.with_suggestions.length} were`} edited on both computers, so the other computer's changes are shown as suggestions` : "";
  switch (r.result) {
    case "pushed":
      return "Synced: this computer's changes are on the remote.";
    case "pulled":
      return n ? `Synced: brought in ${docs} from another computer.` : "Synced.";
    case "merged":
      return `Synced: merged ${docs} from another computer${sugg}.`;
    case "busy":
      return "A document was being edited; it will sync in a moment.";
    case "offline":
      return "Offline: your changes wait on this computer and sync when the remote is back.";
    default:
      return "Up to date.";
  }
}
