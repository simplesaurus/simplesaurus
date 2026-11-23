// Saving the open document (src/doc-saves.ts), with the backend's save_doc
// stood in for.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DocSaves, RETRY_MS } from "../src/doc-saves";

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
      return state.rename ?? id;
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
