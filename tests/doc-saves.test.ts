// Saving the open document (src/doc-saves.ts), with the backend's save_doc
// stood in for.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DocSaves, PAUSE_MS, RETRY_MS, SAVE_TIMEOUT_MS, UNSAVED_AT_MOST_MS, pauseBeforeSaving, whileUnchanged } from "../src/doc-saves";

type Call = { id: string; content: string };

/** A DocSaves whose saves are recorded, and fail while `fail` says so. */
function setup(o: { editor?: () => string | null } = {}) {
  const calls: Call[] = [];
  const statuses: { text: string; failed: boolean }[] = [];
  const failures: string[] = [];
  const renames: [string, string][] = [];
  const state = { fail: false, rename: null as string | null, hold: null as Promise<void> | null };
  const saves = new DocSaves({
    save: async (id, content) => {
      calls.push({ id, content });
      if (state.hold) await state.hold;
      if (state.fail) throw new Error("The disk is full");
      return { id: state.rename ?? id };
    },
    status: (text, failed = false) => statuses.push({ text, failed }),
    renamed: (id, before) => renames.push([id, before]),
    failed: (why) => failures.push(why),
    text: o.editor ?? (() => null),
  });
  return { saves, calls, statuses, failures, renames, state };
}

describe("saving the open document", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("saves after a moment, and follows the file when a new title renames it", async () => {
    const { saves, calls, renames, state } = setup();
    saves.open("a.md", "# A\n");
    state.rename = "b.md";
    saves.edit("# B\n");
    await vi.advanceTimersByTimeAsync(100);
    expect(calls).toEqual([{ id: "a.md", content: "# B\n" }]);
    expect(saves.id).toBe("b.md");
    expect(renames).toEqual([["b.md", "a.md"]]);
    // The next save goes to the new name, not the old one.
    state.rename = null;
    saves.edit("# B\n\nMore.\n");
    await saves.flush();
    expect(calls[1]).toEqual({ id: "b.md", content: "# B\n\nMore.\n" });
  });

  it("takes the id when the queued save runs, so a save queued behind a rename goes to the new name", async () => {
    const { saves, calls, state } = setup();
    saves.open("a.md", "# A\n");
    let release!: () => void;
    state.hold = new Promise((r) => (release = r));
    state.rename = "b.md";
    saves.edit("# B\n");
    const first = saves.flush();
    saves.edit("# B\n\nMore.\n");
    const second = saves.flush();
    state.hold = null;
    release();
    await Promise.all([first, second]);
    expect(calls.map((c) => c.id)).toEqual(["a.md", "b.md"]);
  });

  it("knows its own save when the folder watcher reports it", async () => {
    const { saves, state } = setup();
    saves.open("a.md", "# A\n");
    let release!: () => void;
    state.hold = new Promise((r) => (release = r));
    saves.edit("# A\n\nTyped.\n");
    const done = saves.flush();
    await vi.advanceTimersByTimeAsync(0);
    // The watcher can report the file before save_doc returns.
    expect(saves.fromOutside("# A\n\nTyped.\n")).toBe(false);
    expect(saves.fromOutside("# A\n\nAn agent's line.\n")).toBe(true);
    release();
    await done;
    expect(saves.fromOutside("# A\n\nTyped.\n")).toBe(false);
  });

  it("never writes a document's failed save into the next document opened", async () => {
    const { saves, calls, state } = setup();
    saves.open("a.md", "# A\n");
    state.fail = true;
    saves.edit("# A\n\nUnsaved typing.\n");
    await saves.flush();
    expect(saves.failed).toBeTruthy();
    // The person leaves without saving, and opens another document.
    saves.close();
    state.fail = false;
    saves.open("b.md", "# B\n");
    await saves.flush();
    await vi.advanceTimersByTimeAsync(RETRY_MS * 2);
    expect(calls.filter((c) => c.id === "b.md")).toEqual([]);
  });

  it("counts a save that never answers as failed, so the saves after it, and leaving, don't wait for ever", async () => {
    let editor = "# A\n\nTyped.\n";
    const { saves, calls, statuses, failures, state } = setup({ editor: () => editor });
    saves.open("a.md", "# A\n");
    state.hold = new Promise(() => {}); // a backend bug: the save never answers
    saves.edit(editor);
    const leaving = saves.flush();
    await vi.advanceTimersByTimeAsync(SAVE_TIMEOUT_MS);
    await leaving; // flush (and so closing the window) is over
    expect(saves.failed).toMatch(/no answer/);
    expect(failures).toHaveLength(1);
    expect(statuses.at(-1)).toMatchObject({ failed: true });
    // The backend answers again: the next try saves the text as it is then.
    state.hold = null;
    editor = "# A\n\nTyped. More.\n";
    await vi.advanceTimersByTimeAsync(RETRY_MS);
    expect(calls.at(-1)).toEqual({ id: "a.md", content: "# A\n\nTyped. More.\n" });
    expect(saves.failed).toBeNull();
  });

  it("tries a failed save again after a pause, with the editor's text as it is then", async () => {
    let editor = "# A\n\nUnsaved typing.\n";
    const { saves, calls, state, statuses, failures } = setup({ editor: () => editor });
    saves.open("a.md", "# A\n");
    state.fail = true;
    saves.edit(editor);
    await saves.flush();
    expect(statuses.at(-1)).toEqual({ text: "Not saved: The disk is full", failed: true });
    expect(failures).toEqual(["The disk is full"]);
    state.fail = false;
    editor = "# A\n\nUnsaved typing, and more.\n";
    await vi.advanceTimersByTimeAsync(RETRY_MS);
    expect(calls.at(-1)).toEqual({ id: "a.md", content: editor });
    expect(saves.failed).toBeNull();
    expect(statuses.at(-1)).toEqual({ text: "Saved", failed: false });
  });

  it("never saves an older text over a newer one after a failure", async () => {
    let editor = "# A\n\nFirst.\n";
    const { saves, calls, state } = setup({ editor: () => editor });
    saves.open("a.md", "# A\n");
    let release!: () => void;
    state.hold = new Promise((r) => (release = r));
    state.fail = true;
    saves.edit(editor);
    const first = saves.flush();
    await vi.advanceTimersByTimeAsync(0);
    editor = "# A\n\nFirst. Second.\n";
    saves.edit(editor);
    const second = saves.flush();
    // The first save fails; the second, with the newer text, succeeds.
    state.hold = null;
    release();
    await first;
    state.fail = false;
    await second;
    await saves.flush();
    await vi.advanceTimersByTimeAsync(RETRY_MS * 2);
    const after = calls.slice(2);
    expect(after.every((c) => c.content === editor)).toBe(true);
    expect(saves.failed).toBeNull();
  });

  it("after a failed save, still knows what the file holds", async () => {
    const { saves, state } = setup();
    saves.open("a.md", "# A\n");
    state.fail = true;
    saves.edit("# A\n\nUnsaved typing.\n");
    await saves.flush();
    // The file still holds the old text: that isn't a change from outside.
    expect(saves.fromOutside("# A\n")).toBe(false);
    expect(saves.disk).toBe("# A\n");
    expect(saves.unsaved).toBe(true);
  });

  it("never saves a document opened read-only, though its text changes (a view member's live document)", async () => {
    const { saves, calls, statuses } = setup();
    saves.open("Acme/plan.md", "# Plan\n", { readOnly: true });
    // Someone who can edit types in the room: the viewer's document changes.
    saves.edit("# Plan\n\nTyped by someone else.\n");
    await vi.advanceTimersByTimeAsync(1000);
    await saves.flush();
    expect(calls).toEqual([]);
    expect(statuses).toEqual([]);
    expect(saves.unsaved).toBe(false);
  });

  it("knows a document nobody changed from one that was typed in, however briefly", async () => {
    let typed: string | null = null;
    const calls: Call[] = [];
    const saves: DocSaves = new DocSaves({
      save: async (id, content) => (calls.push({ id, content }), { id }),
      status: () => {},
      // Typing not yet made into file text: made into an edit when asked.
      catchUp: () => {
        if (typed !== null) saves.edit(typed);
        typed = null;
      },
    });
    saves.open("untitled.md", "");
    expect(saves.untouched).toBe(true);
    // Left as it was opened: nothing is saved.
    await saves.leave();
    expect(calls).toEqual([]);
    // Typed in a moment before it is asked: it counts.
    saves.open("untitled.md", "");
    typed = "A word.\n";
    expect(saves.untouched).toBe(false);
    // Typed and then put back as it was: still someone's document.
    saves.open("other.md", "");
    saves.edit("x");
    saves.edit("");
    expect(saves.untouched).toBe(false);
    // The next document opened starts again.
    saves.open("next.md", "# Next\n");
    expect(saves.untouched).toBe(true);
  });

  it("forgets what was waiting when the document closes", async () => {
    const { saves, calls } = setup();
    saves.open("a.md", "# A\n");
    saves.edit("# A\n\nTyped.\n");
    saves.close();
    saves.open("b.md", "# B\n");
    await vi.advanceTimersByTimeAsync(1000);
    await saves.flush();
    expect(calls).toEqual([]);
  });
});

/** A DocSaves over a pretend file: each save waits until the test lets it
 *  finish, and only then is the file's text the saved one (as the backend
 *  renames its hidden file into place at the end). */
function onDisk(start: string, o: { rename?: string; rewrite?: (saved: string) => string } = {}) {
  const file = { text: start };
  const gates: (() => void)[] = [];
  const saved: string[] = [];
  const outside: { text: string; base: string | null }[] = [];
  const saves = new DocSaves({
    save: async (id, content) => {
      await new Promise<void>((r) => gates.push(r));
      file.text = content;
      saved.push(content);
      // The backend may change the file again before it returns (links to
      // the document follow its new name: library.rs, links.rs).
      if (o.rewrite) file.text = o.rewrite(content);
      return { id: o.rename ?? id };
    },
    status: () => {},
    read: async () => file.text,
    outside: async (_id, text, base) => void outside.push({ text, base }),
  });
  saves.open("a.md", start);
  /** Let the oldest save still waiting finish. */
  const finish = async () => {
    await vi.waitFor(() => expect(gates.length).toBeGreaterThan(0));
    gates.shift()!();
    await new Promise((r) => setTimeout(r, 0));
  };
  return { saves, file, saved, outside, finish };
}

describe("changes to the file from outside the app", () => {
  it("only takes reports of the open document's file", async () => {
    const { saves, file, outside } = onDisk("# A\n");
    file.text = "# A\n\nAn agent's line.\n";
    await saves.changedOnDisk(["b.md", "Work/"]);
    expect(outside).toEqual([]);
    await saves.changedOnDisk(["b.md", "a.md"]);
    expect(outside).toEqual([{ text: "# A\n\nAn agent's line.\n", base: "# A\n" }]);
  });

  it("takes in its links rewritten when a new title renamed the file, reported under the new name while that save runs", async () => {
    const { saves, outside, finish } = onDisk("# Plan\n\n[[plan#Goals]]\n", {
      rename: "project-plan.md",
      rewrite: (t) => t.replace("[[plan#", "[[project-plan#"),
    });
    saves.edit("# Project plan\n\n[[plan#Goals]]\n");
    const done = saves.flush();
    // The watcher reports the new name before save_doc returns.
    const check = saves.changedOnDisk(["project-plan.md"]);
    await finish();
    await Promise.all([done, check]);
    expect(saves.id).toBe("project-plan.md");
    expect(outside).toEqual([{ text: "# Project plan\n\n[[project-plan#Goals]]\n", base: "# Project plan\n\n[[plan#Goals]]\n" }]);
  });

  it("never takes the app's own earlier save for one while a later save is running", async () => {
    const { saves, outside, finish } = onDisk("# A\n");
    saves.edit("# A\n\nOne.\n");
    const first = saves.flush();
    saves.edit("# A\n\nOne. Two.\n");
    const second = saves.flush();
    // The first save lands; the folder watcher reports it while the second
    // is being written, and the file still holds the first.
    await finish();
    const check = saves.changedOnDisk();
    await finish();
    await Promise.all([first, second, check]);
    expect(outside).toEqual([]);
    expect(saves.disk).toBe("# A\n\nOne. Two.\n");
  });

  it("knows what the file holds only once a save has finished", async () => {
    const { saves, finish } = onDisk("# A\n");
    saves.edit("# A\n\nOne.\n");
    const done = saves.flush();
    await new Promise((r) => setTimeout(r, 0));
    expect(saves.disk).toBe("# A\n");
    await finish();
    await done;
    expect(saves.disk).toBe("# A\n\nOne.\n");
  });

  it("still hands on a real outside change, after the saves before it", async () => {
    const { saves, file, outside, finish } = onDisk("# A\n");
    saves.edit("# A\n\nOne.\n");
    const done = saves.flush();
    await finish();
    await done;
    file.text = "# A\n\nOne.\n\nAn agent's line.\n";
    await saves.changedOnDisk();
    expect(outside).toEqual([{ text: "# A\n\nOne.\n\nAn agent's line.\n", base: "# A\n\nOne.\n" }]);
  });
});

describe("a save over a file that changed since the window saw it", () => {
  /** The backend's save_doc: writes only over what the window last saw. */
  function guarded(start: string, merge: (ours: string, theirs: string) => string) {
    const file = { text: start };
    const writes: string[] = [];
    const outside: { text: string; base: string | null }[] = [];
    let editor = start;
    const saves: DocSaves = new DocSaves({
      save: async (id, content, base) => {
        if (file.text !== base && file.text !== content) return { id, found: file.text };
        file.text = content;
        writes.push(content);
        return { id };
      },
      status: () => {},
      read: async () => file.text,
      // The app merges what's there with what's on screen, which is saved.
      outside: async (_id, text, base) => {
        outside.push({ text, base });
        editor = merge(editor, text);
        saves.edit(editor);
      },
    });
    saves.open("a.md", start);
    const type = (text: string) => {
      editor = text;
      saves.edit(text);
    };
    return { saves, file, writes, outside, type };
  }

  it("merges an agent's edit instead of writing over it", async () => {
    const { saves, file, writes, outside, type } = guarded("# A\n", (ours, theirs) => ours + theirs.slice("# A\n".length));
    type("# A\n\nTyped.\n");
    // An agent appends before the save reaches the disk.
    file.text = "# A\n\nAn agent's line.\n";
    await saves.flush();
    expect(outside).toEqual([{ text: "# A\n\nAn agent's line.\n", base: "# A\n" }]);
    expect(writes).toEqual(["# A\n\nTyped.\n\nAn agent's line.\n"]);
    expect(file.text).toBe("# A\n\nTyped.\n\nAn agent's line.\n");
    expect(saves.disk).toBe(file.text);
    expect(saves.unsaved).toBe(false);
  });

  it("doesn't count an outside change as seen when taking it in failed: the next save still doesn't write over it", async () => {
    const file = { text: "# A\n" };
    const bases: (string | null)[] = [];
    let failing = true;
    let editor = "# A\n";
    const saves: DocSaves = new DocSaves({
      save: async (id, content, base) => {
        bases.push(base);
        if (file.text !== base && file.text !== content) return { id, found: file.text };
        file.text = content;
        return { id };
      },
      status: () => {},
      read: async () => file.text,
      outside: async (_id, text) => {
        // (The merge couldn't be made, or its record couldn't be written.)
        if (failing) throw new Error("couldn't merge");
        editor = `${editor}${text.slice("# A\n".length)}`;
        saves.edit(editor);
      },
    });
    saves.open("a.md", "# A\n");
    // An agent writes the file; the watcher says so; taking it in fails.
    file.text = "# A\n\nAn agent's line.\n";
    await expect(saves.changedOnDisk()).rejects.toThrow("couldn't merge");
    expect(saves.disk).toBe("# A\n");
    // The person types: the save is refused (the file isn't what the window
    // saw), the agent's line is merged in this time, and both are kept.
    failing = false;
    editor = "# A\n\nTyped.\n";
    saves.edit(editor);
    await saves.flush();
    expect(bases[0]).toBe("# A\n");
    expect(file.text).toBe("# A\n\nTyped.\n\nAn agent's line.\n");
  });

  it("keeps both edits when leaving before an outside change has been merged", async () => {
    let disk = "outside";
    let finish!: () => void;
    let started!: () => void;
    const merging = new Promise<void>((resolve) => { started = resolve; });
    const saves = new DocSaves({
      status: () => {},
      read: async () => disk,
      outside: () => new Promise<void>((resolve) => { finish = resolve; started(); }),
      save: async (id, content, base) => {
        if (base !== disk) return { id, found: disk };
        disk = content;
        return { id };
      },
      mergeLeft: async (_base, mine, theirs) => `${mine} + ${theirs}`,
    });
    saves.open("a.md", "base");
    saves.edit("typed");
    const change = saves.changedOnDisk();
    await merging;
    const saved = saves.leave();
    finish();
    await Promise.all([change, saved]);
    expect(disk).toBe("typed + outside");
  });

  it("writes the text it is given with what the window last saw", async () => {
    const { saves, file, writes } = guarded("# A\n", (ours) => ours);
    expect(await saves.write("# A\n\nAn earlier version.\n")).toBe("a.md");
    expect(writes).toEqual(["# A\n\nAn earlier version.\n"]);
    // Changed since: nothing written, and it is handed on instead.
    file.text = "# A\n\nAn agent's line.\n";
    expect(await saves.write("# A\n\nAnother version.\n")).toBeNull();
    expect(file.text).toBe("# A\n\nAn agent's line.\n");
  });
});

describe("a document whose file has gone", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("is not saved back under its old name until the person chooses to keep it there", async () => {
    const calls: { id: string; content: string; base: string | null }[] = [];
    const gone: string[] = [];
    const statuses: { text: string; failed: boolean }[] = [];
    const saves = new DocSaves({
      // Renamed or deleted outside the app: the backend writes nothing
      // while the window says it last saw a file there.
      save: async (id, content, base) => {
        calls.push({ id, content, base });
        return base === null ? { id, found: null } : { id, found: null, gone: true };
      },
      status: (text, failed = false) => statuses.push({ text, failed }),
      gone: (id) => gone.push(id),
    });
    saves.open("a.md", "# A\n");
    saves.edit("# A\n\nTyped.\n");
    await saves.flush();
    expect(gone).toEqual(["a.md"]);
    expect(saves.unsaved).toBe(true);
    expect(saves.failed).not.toBeNull();
    expect(statuses.at(-1)?.failed).toBe(true);
    // Typing on: nothing more is sent, now or later.
    saves.edit("# A\n\nTyped more.\n");
    await saves.flush();
    await vi.advanceTimersByTimeAsync(RETRY_MS * 3);
    expect(calls).toHaveLength(1);
    expect(statuses.at(-1)?.failed).toBe(true);
    // Kept here: saved with no file seen, so the backend writes it.
    await saves.keepHere();
    expect(calls[1]).toEqual({ id: "a.md", content: "# A\n\nTyped more.\n", base: null });
    expect(saves.unsaved).toBe(false);
    expect(saves.failed).toBeNull();
    expect(gone).toEqual(["a.md"]);
  });
});

describe("work made from the editor's text that takes a moment (a merge in the backend)", () => {
  it("is made again from the text as it is now when something was typed meanwhile, so what was typed isn't replaced", async () => {
    let editor = "Typed";
    const merges: string[] = [];
    // The merge adds the agent's line to whatever it was given; the person
    // types one more letter while the first one is away.
    const apply = vi.fn();
    await whileUnchanged(
      () => editor,
      async () => {
        const ours = editor;
        merges.push(ours);
        if (merges.length === 1) editor = "Typed!";
        return `${ours} + the agent's line`;
      },
      apply,
    );
    expect(merges).toEqual(["Typed", "Typed!"]);
    expect(apply).toHaveBeenCalledExactlyOnceWith("Typed! + the agent's line");
  });

  it("keeps the last keystroke when all three immediate attempts go stale", async () => {
    let editor = "abc";
    const apply = vi.fn();
    await whileUnchanged(() => editor, async () => {
      const snapshot = editor;
      if (snapshot.length < 6) editor += "x";
      return snapshot + " outside";
    }, apply);
    expect(apply).toHaveBeenCalledExactlyOnceWith("abcxxx outside");
  });

  it("does not apply a merge after leaving the document or room", async () => {
    let stamp: string | null = "open";
    const apply = vi.fn();
    await whileUnchanged(() => stamp, async () => { stamp = null; return "stale"; }, apply);
    expect(apply).not.toHaveBeenCalled();
  });
});

describe("how long typing waits to be saved", () => {
  it("is a pause in typing, but never more than ten seconds of typing without one", () => {
    expect(pauseBeforeSaving(0)).toBe(PAUSE_MS);
    expect(pauseBeforeSaving(5000)).toBe(PAUSE_MS);
    // A key every 300 ms for ten seconds: the timer is set again at each,
    // and at the last it is set for now.
    let waited = 0;
    let saved = false;
    for (let t = 0; t <= UNSAVED_AT_MOST_MS && !saved; t += 300) {
      waited = t;
      saved = pauseBeforeSaving(waited) < 300;
    }
    expect(saved).toBe(true);
    expect(waited).toBeLessThanOrEqual(UNSAVED_AT_MOST_MS);
    expect(pauseBeforeSaving(UNSAVED_AT_MOST_MS + 5000)).toBe(0);
  });
});
