// Saving the open document: what is waiting to be saved, what its file
// holds, and the saves in flight, one after another. What is waiting
// belongs to the document it was typed in: a document closed with a failed
// save never has that text written into the next one opened. The backend's
// save is passed in, so this can be tested without the app
// (tests/doc-saves.test.ts).

export type SaveHooks = {
  /** Write `content` to document `id`; resolves to its id afterwards (a new
   *  title renames the file). */
  save: (id: string, content: string) => Promise<string>;
  /** Show how saving is going in the document's bar. */
  status: (text: string, failed?: boolean) => void;
  /** The document's id changed with a save. */
  renamed?: (id: string, before: string) => void;
  /** Turn typing not yet made into file text into an edit now. */
  catchUp?: () => void;
  /** A save failed (said once, until one succeeds). */
  failed?: (why: string) => void;
  /** The editor's text now, for trying a failed save again. */
  text?: () => string | null;
};

/** How long after a failed save it is tried again. */
export const RETRY_MS = 5000;

const reason = (e: unknown) => String(e instanceof Error ? e.message : e).replace(/^Error: /, "");

export class DocSaves {
  /** The open document (follows a rename by a save); null when nothing is saved. */
  id: string | null = null;
  /** The open document's text as it is on disk (as loaded or last saved), so
   *  outside changes can be told apart from the app's own saves. */
  disk: string | null = null;
  /** Which opening of a document this is: a save asked for in one is never
   *  made in another. */
  private session = 0;
  private pending: { session: number; text: string } | null = null;
  private failure: string | null = null;
  private chain: Promise<void> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private retry: ReturnType<typeof setTimeout> | undefined;

  constructor(private hooks: SaveHooks) {}

  /** A document opened: `disk` is its file's text. */
  open(id: string | null, disk: string | null) {
    this.close();
    this.disk = disk;
    this.id = id;
  }

  /** The document closed: whatever was waiting for it is dropped (save it
   *  with `flush` first). */
  close() {
    this.session++;
    this.pending = null;
    this.failure = null;
    clearTimeout(this.timer);
    clearTimeout(this.retry);
    this.id = null;
    this.disk = null;
  }

  /** Why the last save failed, until one succeeds. */
  get failed(): string | null {
    return this.failure;
  }

  /** Whether `text`, read from the file, is a change from outside the app. */
  fromOutside(text: string): boolean {
    return text !== this.disk;
  }

  /** Text waiting to be saved. */
  get pendingText(): string | null {
    return this.pending?.text ?? null;
  }

  /** Whether the editor has changes the file hasn't got. */
  get unsaved(): boolean {
    return this.pending !== null || this.failure !== null;
  }

  /** The document's text changed: save it after a moment. */
  edit(text: string) {
    this.pending = { session: this.session, text };
    this.hooks.status("Saving…");
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), 100);
  }

  /** Forget what is waiting (the document is going to the trash). */
  discard() {
    this.pending = null;
    this.failure = null;
    clearTimeout(this.retry);
  }

  /** Write any pending change. Saves are chained so they never overlap.
   *  After a failed save, the editor's text as it is now is saved: newer
   *  than the text that failed. Never rejects: a failure is in `failed`. */
  flush(): Promise<void> {
    this.hooks.catchUp?.();
    clearTimeout(this.timer);
    if (this.id === null) return this.chain;
    const waiting = this.pending?.session === this.session ? this.pending.text : null;
    const content = waiting ?? (this.failure !== null ? (this.hooks.text?.() ?? null) : null);
    this.pending = null;
    if (content === null) return this.chain;
    clearTimeout(this.retry);
    const session = this.session;
    this.chain = this.chain.then(async () => {
      // Closed since it was asked for: not this document's save any more.
      if (session !== this.session || this.id === null) return;
      const id = this.id;
      const before = this.disk;
      this.disk = content; // set first: the folder watcher may report the save before it returns
      try {
        const saved = await this.hooks.save(id, content);
        if (session !== this.session) return;
        this.id = saved;
        if (saved !== id) this.hooks.renamed?.(saved, id);
        this.failure = null;
        this.hooks.status("Saved");
      } catch (e) {
        if (session !== this.session) return;
        // The file still holds what it held.
        if (this.disk === content) this.disk = before;
        const first = this.failure === null;
        this.failure = reason(e);
        this.hooks.status(`Not saved: ${this.failure}`, true);
        if (first) this.hooks.failed?.(this.failure);
        clearTimeout(this.retry);
        this.retry = setTimeout(() => void this.flush(), RETRY_MS);
      }
    });
    return this.chain;
  }
}
