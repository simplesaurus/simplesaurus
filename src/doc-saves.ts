// Saving the open document: what is waiting to be saved, what its file
// holds, and the saves in flight, one after another. What is waiting
// belongs to the document it was typed in: a document closed with a failed
// save never has that text written into the next one opened. The backend's
// save is passed in, so this can be tested without the app
// (tests/doc-saves.test.ts).

export type SaveHooks = {
  /** Write `content` to document `id` if its file still holds `base` (what
   *  the window last knew was in it); resolves to its id afterwards (a new
   *  title renames the file), and with `found`, the file's text, when it
   *  had changed and nothing was written. */
  save: (id: string, content: string, base: string | null) => Promise<{ id: string; found?: string | null; gone?: boolean }>;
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
  /** Read document `id`'s file (null: it couldn't be read). */
  read?: (id: string) => Promise<string | null>;
  /** Document `id`'s file isn't there any more (renamed, moved or deleted
   *  outside the app): nothing is saved until `keepHere`. */
  gone?: (id: string) => void;
  /** Document `id`'s file holds `text`, written from outside the app over
   *  `base` (what the window last knew was in it). */
  outside?: (id: string, text: string, base: string | null) => Promise<void>;
  /** For a document left before its save finished, whose file then turned
   *  out to hold `theirs`, written from outside the app over `base`: the
   *  two merged, to save in place of `mine`. */
  mergeLeft?: (base: string | null, mine: string, theirs: string) => Promise<string>;
  /** A document left with changes couldn't be saved (said once for each;
   *  it is tried again unless `stopped`: its file has gone, or changed with
   *  nothing to merge it). */
  leftUnsaved?: (id: string, why: string, stopped: boolean) => void;
  /** A document said to be unsaved after it was left is saved now. */
  leftSaved?: (id: string) => void;
};

/** A document left with changes its file hasn't got: saved behind whatever
 *  is on screen now, and tried again until it is. */
type Left = {
  id: string;
  text: string;
  /** What the window last knew the file held. */
  base: string | null;
  /** The save being written when it was left, which may have landed. */
  wrote: string | null;
  timer?: ReturnType<typeof setTimeout>;
  /** Taken back by `resume`, or given up: no more tries. */
  stopped: boolean;
  /** `leftUnsaved` has been called for it. */
  told: boolean;
  /** The try being made now. */
  running: Promise<void>;
  /** Call when it is over: saved, given up or taken back. */
  done: () => void;
};

/** How long after a failed save it is tried again. */
export const RETRY_MS = 5000;

/** How long a save may take before it counts as failed (and is tried
 *  again): a save that never answers (a bug in the backend) must not leave
 *  every save after it, and closing the window, waiting for ever. Generous:
 *  a slow disk takes seconds, not this. */
export const SAVE_TIMEOUT_MS = 20000;

/** `promise`, or a failure saying so once `ms` have passed. */
export function inTime<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} got no answer in ${Math.round(ms / 1000)} seconds`)), ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/** `run`, which works from the editor's text and takes a moment (a merge
 *  in the backend), made again if the editor changed while it was away:
 *  its result is about to replace what the editor holds, and one made from
 *  a moment ago would take out what was typed (or, in a live room, what
 *  others typed) since. `stamp` gives something that is the same only while
 *  the editor's document is (the document itself), or null once this
 *  opening/connection is gone. Apply in the same turn as the check. */
export async function whileUnchanged<T>(stamp: () => unknown, run: () => Promise<T>, apply: (result: T) => void): Promise<void> {
  for (let n = 1; ; n++) {
    const was = stamp();
    if (was == null) return;
    const result = await run();
    const now = stamp();
    if (now == null) return;
    if (now === was) return apply(result);
    // A busy room or continuous typing: give it a pause rather than
    // flooding the backend or accepting a result we know is stale.
    if (n >= 3) await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/** How long to wait after a change before turning the document into file
 *  text to save, given how long the oldest unsaved change has waited
 *  already (ms): a pause in typing (0.7 s), but never more than ten seconds
 *  after that oldest change, however steadily someone types. */
export const PAUSE_MS = 700;
export const UNSAVED_AT_MOST_MS = 10000;
export const pauseBeforeSaving = (waited: number) => Math.max(0, Math.min(PAUSE_MS, UNSAVED_AT_MOST_MS - waited));

/** Why nothing is saved while the document's file has gone. */
export const GONE = "its file was renamed, moved or deleted outside Simplesaurus";

const reason = (e: unknown) => String(e instanceof Error ? e.message : e).replace(/^Error: /, "");

export class DocSaves {
  /** The open document (follows a rename by a save); null when nothing is saved. */
  id: string | null = null;
  /** The open document's text as it is on disk (as loaded, or as a finished
   *  save wrote it), so outside changes can be told apart from the app's own
   *  saves. */
  disk: string | null = null;
  /** The text of the save being written now. */
  private writing: string | null = null;
  /** The text of a save asked for and not finished: waiting its turn, or
   *  being written. */
  private asked: string | null = null;
  /** How many outside changes had been taken in (`takenIn`) when `asked`
   *  was set: text asked for before the latest is from before that merge,
   *  and when its turn comes it is not what gets written (see `flush`). */
  private askedAt = 0;
  /** Which opening of a document this is: a save asked for in one is never
   *  made in another. */
  private session = 0;
  private pending: { session: number; text: string } | null = null;
  private failure: string | null = null;
  private chain: Promise<void> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private retry: ReturnType<typeof setTimeout> | undefined;
  /** How many changes from outside the app have been taken in (`takeIn`):
   *  text set aside to save before the latest is older than the file. */
  private takenIn = 0;
  /** The file has gone (see `gone`): nothing is saved until `keepHere`. */
  private lost = false;
  /** Opened read-only: its text can change (a view member's live document
   *  follows everyone else's typing) but this app never saves it; the file
   *  changes only by sync. */
  private readOnly = false;

  /** This opening of the document has changed it: an edit, a change from
   *  outside the app taken in, or its whole text written (Restore). */
  private changedHere = false;

  constructor(private hooks: SaveHooks) {}

  /** Whether the open document is as it was opened: nothing typed (typing
   *  not yet made into file text is caught up first), nothing taken in
   *  from outside, nothing written. A new document left like this was
   *  never used, and is removed rather than kept (app.ts `closeEditor`). */
  get untouched(): boolean {
    this.hooks.catchUp?.();
    return !this.changedHere;
  }

  /** A document opened: `disk` is its file's text. */
  open(id: string | null, disk: string | null, o: { readOnly?: boolean } = {}) {
    this.close();
    this.disk = disk;
    this.id = id;
    this.readOnly = !!o.readOnly;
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
    this.writing = null;
    this.asked = null;
    this.lost = false;
    this.readOnly = false;
    this.changedHere = false;
  }

  /** Documents left with changes not saved yet (`leave`), by id. */
  private left = new Map<string, Left>();

  /** Leave the open document at once, whatever its saves are doing: what
   *  it has that its file hasn't is saved behind whatever comes next, and
   *  tried again until it is (`leftUnsaved` says so if a try fails). So
   *  leaving never waits for a save, and never loses one. A document whose
   *  file has gone has nowhere to be saved: its changes are dropped, which
   *  the person is asked about before this is called. Resolves when the
   *  saving behind is over (at once, when there was nothing to save). */
  leave(): Promise<void> {
    this.hooks.catchUp?.();
    const id = this.id;
    const waiting = this.pending?.session === this.session ? this.pending.text : null;
    // A save still waiting its turn that was asked for before a change from
    // outside was taken in holds text from before that merge: left to be
    // saved as it is, it would write the file back without the outside
    // change. The editor's text as it is now has it (as `flush` would use
    // when that save's turn came; tests/doc-saves.law.test.ts found this).
    const asked = this.asked !== null && this.askedAt !== this.takenIn ? (this.hooks.text?.() ?? this.asked) : this.asked;
    const text = waiting ?? (this.failure !== null ? (this.hooks.text?.() ?? null) : null) ?? asked ?? this.writing;
    const job = id === null || text === null || this.lost || this.readOnly || (text === this.disk && this.writing === null) ? null : { id, text, base: this.disk, wrote: this.writing };
    const after = this.chain;
    this.close();
    if (!job) return Promise.resolve();
    // After the save in flight (it gives up when it sees the document has
    // closed, but what it wrote may have landed).
    return this.saveBehind(job, after);
  }

  /** Save `text` to document `id`, which isn't open, behind whatever is on
   *  screen, as `leave` does (`base`: what its file held when the window
   *  last saw it). For a document taken back with `resume` and then not
   *  opened after all. */
  leaveText(id: string, text: string, base: string | null): Promise<void> {
    return this.saveBehind({ id, text, base, wrote: null }, Promise.resolve());
  }

  private saveBehind(job: Pick<Left, "id" | "text" | "base" | "wrote">, after: Promise<void>): Promise<void> {
    // One already waiting for this document is older: this takes its place.
    const before = this.left.get(job.id);
    if (before) {
      before.stopped = true;
      clearTimeout(before.timer);
      before.done();
    }
    let done = () => {};
    const over = new Promise<void>((r) => (done = r));
    const left: Left = { ...job, stopped: false, told: false, running: Promise.resolve(), done };
    this.left.set(left.id, left);
    left.running = after.catch(() => {}).then(() => this.saveLeft(left));
    return over;
  }

  /** One round of saving a document that was left. */
  private async saveLeft(left: Left): Promise<void> {
    const over = (saved: boolean) => {
      if (this.left.get(left.id) === left) this.left.delete(left.id);
      left.stopped = true;
      left.done();
      if (saved && left.told) this.hooks.leftSaved?.(left.id);
    };
    const giveUp = (why: string) => {
      over(false);
      this.hooks.leftUnsaved?.(left.id, why, true);
    };
    for (let tries = 0; tries < 3; tries++) {
      if (left.stopped) return;
      try {
        const saved = await inTime(this.hooks.save(left.id, left.text, left.base), SAVE_TIMEOUT_MS, "Saving");
        if (left.stopped) return;
        if (saved.gone) return giveUp(GONE);
        if (saved.found == null || saved.found === left.text) return over(true);
        if (saved.found === left.wrote) {
          // The save in flight when it was left did land: saved over that.
          left.base = left.wrote;
          left.wrote = null;
          continue;
        }
        if (!this.hooks.mergeLeft) return giveUp("its file changed while it was being saved");
        left.text = await this.hooks.mergeLeft(left.base, left.text, saved.found);
        left.base = saved.found;
      } catch (e) {
        if (left.stopped) return;
        if (!left.told) this.hooks.leftUnsaved?.(left.id, reason(e), false);
        left.told = true;
        break;
      }
    }
    if (left.stopped) return;
    clearTimeout(left.timer);
    left.timer = setTimeout(() => (left.running = this.saveLeft(left)), RETRY_MS);
  }

  /** The ids of documents left with changes that aren't saved yet. */
  get leftUnsaved(): string[] {
    return [...this.left.keys()];
  }

  /** Document `id` is being opened again: if it was left with changes not
   *  saved yet, its text as it was left and what its file held then, to
   *  open it with (and the saving behind it stops: the open document's
   *  saves take over). Null when there is nothing waiting. */
  async resume(id: string): Promise<{ text: string; base: string | null } | null> {
    const left = this.left.get(id);
    if (!left) return null;
    clearTimeout(left.timer);
    // The try being made now is let finish: it may be the one that works.
    await left.running.catch(() => {});
    clearTimeout(left.timer);
    if (left.stopped) return null;
    left.stopped = true;
    this.left.delete(id);
    left.done();
    // (Against what the window knew the file held: if the save in flight
    // did land, the file's text is found to differ and is merged in, where
    // a save made against it unseen would be taken for the file's.)
    return { text: left.text, base: left.base };
  }

  /** Try now to save every document left with changes (the app is
   *  closing): resolves to the ids of those still not saved. */
  async settleLeft(): Promise<string[]> {
    await Promise.all(
      [...this.left.values()].map(async (left) => {
        await left.running.catch(() => {});
        if (left.stopped) return;
        clearTimeout(left.timer);
        left.running = this.saveLeft(left);
        await left.running.catch(() => {});
      }),
    );
    return this.leftUnsaved;
  }

  /** Stop trying to save the documents that were left (the person chose to
   *  close without them). */
  dropLeft() {
    for (const left of this.left.values()) {
      left.stopped = true;
      clearTimeout(left.timer);
      left.done();
    }
    this.left.clear();
  }

  /** Whether the open document's file has gone (see `keepHere`). */
  get gone(): boolean {
    return this.lost;
  }

  /** Why the last save failed, until one succeeds. */
  get failed(): string | null {
    return this.failure;
  }

  /** Whether `text`, read from the file, is a change from outside the app:
   *  neither what it holds nor the save being written. */
  fromOutside(text: string): boolean {
    return text !== this.disk && text !== this.writing;
  }

  /** Run `fn` after the saves asked for so far and before any asked for
   *  later, so what it reads from the file is never between two of the
   *  window's own saves. `fn` must not wait for a save (`flush`): that
   *  save is queued behind it. */
  private inTurn(fn: () => Promise<void>): Promise<void> {
    const run = this.chain.then(fn);
    this.chain = run.catch(() => {});
    return run;
  }

  /** The document's file changed on disk (the folder watcher said so):
   *  read it in turn with the saves, and hand a change from outside the app
   *  to `outside`. (The watcher reports the window's own saves too, often
   *  while the next one is being written.) `ids`: the documents the watcher
   *  named, checked once the saves before have run, so a change reported
   *  under the name a save is renaming the file to is taken in (links
   *  rewritten to follow the new name: links.rs `relink_library`). */
  changedOnDisk(ids?: string[]): Promise<void> {
    const session = this.session;
    return this.inTurn(async () => {
      const id = this.id;
      if (id === null || session !== this.session || !this.hooks.read || (ids && !ids.includes(id))) return;
      const text = await this.hooks.read(id);
      if (text === null || id !== this.id || session !== this.session || !this.fromOutside(text)) return;
      await this.takeIn(id, text);
    });
  }

  /** Move the open document's file (to another folder): what is waiting
   *  is saved first, then `move` runs in turn with the saves and gives its
   *  new id, which later saves use. Anything the move changed in the file
   *  (its images' paths) is taken in as a change from outside. Null if it
   *  didn't move. */
  async relocate(move: (id: string) => Promise<string | null>): Promise<string | null> {
    if (this.lost) return null;
    await this.flush();
    const session = this.session;
    let to: string | null = null;
    await this.inTurn(async () => {
      const id = this.id;
      if (id === null || session !== this.session) return;
      to = await move(id);
      if (to === null || to === id || session !== this.session) return;
      this.id = to;
      this.hooks.renamed?.(to, id);
    });
    if (to !== null) await this.changedOnDisk([to]);
    return to;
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
    if (this.readOnly) return;
    this.changedHere = true;
    this.pending = { session: this.session, text };
    if (this.lost) return this.hooks.status(`Not saved: ${GONE}`, true);
    this.hooks.status("Saving…");
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), 100);
  }

  /** Forget what is waiting (the document is going to the trash). */
  discard() {
    this.pending = null;
    this.failure = null;
    this.lost = false;
    clearTimeout(this.retry);
  }

  /** The person chose to keep the document under its old name after its
   *  file went: saved there again, written whatever is (or isn't) there. */
  keepHere(): Promise<void> {
    if (!this.lost) return this.chain;
    this.lost = false;
    this.disk = null;
    return this.flush();
  }

  /** The file has gone: say so, and save nothing until `keepHere`. */
  private fileGone(session: number, id: string, text: string | null) {
    this.lost = true;
    if (text !== null) this.pending ??= { session, text };
    this.failure = GONE;
    clearTimeout(this.retry);
    this.hooks.status(`Not saved: ${GONE}`, true);
    this.hooks.gone?.(id);
  }

  /** Write any pending change. Saves are chained so they never overlap.
   *  After a failed save, the editor's text as it is now is saved: newer
   *  than the text that failed. Never rejects: a failure is in `failed`.
   *
   *  A save waits its turn holding the text it was asked to write. If a
   *  change from outside the app is taken in while it waits (the save
   *  before it was refused, and wrote the two merged), that text is from
   *  before the merge: written as it is, it would put the file back without
   *  the outside change, with nothing left to say so. So when its turn
   *  comes it writes what is waiting by then, or the editor's text as it
   *  is now (tests/doc-saves.law.test.ts found this order). */
  flush(): Promise<void> {
    this.hooks.catchUp?.();
    clearTimeout(this.timer);
    if (this.id === null || this.lost) return this.chain;
    const waiting = this.pending?.session === this.session ? this.pending.text : null;
    const content = waiting ?? (this.failure !== null ? (this.hooks.text?.() ?? null) : null);
    this.pending = null;
    if (content === null) return this.chain;
    clearTimeout(this.retry);
    const session = this.session;
    const takenIn = this.takenIn;
    this.asked = content;
    this.askedAt = takenIn;
    this.chain = this.chain.then(() => this.saveInTurn(content, session, takenIn));
    return this.chain;
  }

  /** The save `flush` asked for, when its turn comes. `asked` follows the
   *  text it is writing, unless a later save has been asked for since:
   *  that one's text is newer. */
  private async saveInTurn(content: string, session: number, takenIn: number): Promise<void> {
    let mine: string | null = content;
    const now = (text: string | null) => {
      if (session === this.session && this.asked === mine) {
        this.asked = text;
        this.askedAt = this.takenIn;
      }
      mine = text;
      return text;
    };
    try {
      let text: string | null = content;
      if (takenIn !== this.takenIn && session === this.session) {
        this.hooks.catchUp?.();
        text = now(this.take(session) ?? this.hooks.text?.() ?? content);
      }
      // A save refused because the file changed is merged and saved again
      // (a few times at most: then after a moment).
      for (let tries = 0; text !== null; tries++) {
        // Closed since it was asked for: not this document's save any more.
        if (session !== this.session || this.id === null) return;
        if (tries === 3) {
          this.pending ??= { session, text };
          this.timer = setTimeout(() => void this.flush(), 100);
          return;
        }
        const id = this.id;
        this.writing = text;
        try {
          const saved = await inTime(this.hooks.save(id, text, this.disk), SAVE_TIMEOUT_MS, "Saving");
          if (session !== this.session) return;
          if (saved.gone) return this.fileGone(session, id, text);
          if (saved.found != null) {
            // The file changed since the window saw it, and nothing was
            // written: what's there is merged with what's on screen (as a
            // change from outside), and that is saved instead.
            this.pending ??= { session, text };
            if (!this.hooks.outside) return;
            this.writing = null;
            await this.takeIn(id, saved.found);
            this.hooks.catchUp?.();
            text = now(this.take(session));
            continue;
          }
          this.disk = text;
          this.id = saved.id;
          if (saved.id !== id) this.hooks.renamed?.(saved.id, id);
          this.failure = null;
          this.hooks.status("Saved");
        } catch (e) {
          if (session !== this.session) return;
          const first = this.failure === null;
          this.failure = reason(e);
          this.hooks.status(`Not saved: ${this.failure}`, true);
          if (first) this.hooks.failed?.(this.failure);
          clearTimeout(this.retry);
          this.retry = setTimeout(() => void this.flush(), RETRY_MS);
        } finally {
          if (session === this.session) this.writing = null;
        }
        text = null;
      }
    } finally {
      now(null);
    }
  }

  /** Acknowledge the new disk base only after the editor has taken in the
   *  change. Leaving during a merge must save against the old base. */
  private async takeIn(id: string, text: string) {
    const session = this.session;
    this.changedHere = true;
    await this.hooks.outside?.(id, text, this.disk);
    if (this.session === session) {
      this.disk = text;
      this.takenIn++;
    }
  }

  /** What is waiting to be saved in this opening of the document, taken. */
  private take(session: number): string | null {
    const text = this.pending?.session === session ? this.pending.text : null;
    this.pending = null;
    clearTimeout(this.timer);
    return text;
  }

  /** Write `text` as the document's whole text, in turn with the saves
   *  (Restore). Resolves to the document's id, or null when its file had
   *  changed since the window saw it: then nothing is written, and the
   *  change is handed to `outside`. */
  write(text: string): Promise<string | null> {
    const session = this.session;
    let result: string | null = null;
    return this.inTurn(async () => {
      if (session !== this.session || this.id === null) return;
      const id = this.id;
      this.writing = text;
      this.changedHere = true;
      try {
        const saved = await inTime(this.hooks.save(id, text, this.disk), SAVE_TIMEOUT_MS, "Saving");
        if (session !== this.session) return;
        if (saved.gone) return this.fileGone(session, id, null);
        if (saved.found != null) {
          this.writing = null;
          await this.takeIn(id, saved.found);
          return;
        }
        this.disk = text;
        this.id = saved.id;
        if (saved.id !== id) this.hooks.renamed?.(saved.id, id);
        result = saved.id;
      } finally {
        if (session === this.session) this.writing = null;
      }
    }).then(() => result);
  }
}
