// @vitest-environment jsdom
// Opening, leaving and closing documents in the app itself (src/app.ts),
// at the moments where something is still under way: a save, a slow read,
// a long document filling in, a live room being joined. What matters each
// time is that no words are lost, that none end up in another document's
// file, and that one document is open at the end.
//
// This is the real app.ts with the real editor. Only what is outside the
// window is stood in for: the backend (files in memory, and any command
// can be held up until the test lets it go) and the server's socket.
// scripts/leave-check.mjs checks leaving in a real browser too.
//
// `it.fails` marks a fault the app has now: the test says what should
// happen, and passes while it doesn't. Fixing the fault makes it fail;
// take the `.fails` off then.
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { EditorView } from "@milkdown/kit/prose/view";
import guide from "../src/docs/guide.md?raw";

// ------------------------------------------------------------- the backend

const files: Record<string, string> = {};
/** Every command the window sent, in order. */
let calls: { cmd: string; args: Record<string, unknown> }[] = [];
/** Commands held up: each waits here until it is let go. */
const held = new Map<string, Promise<void>>();
/** Hold up `cmd` (for one document, if `id` is given) until the returned function is called. */
function hold(cmd: string, id?: string): () => void {
  let go!: () => void;
  const key = id ? `${cmd}:${id}` : cmd;
  held.set(key, new Promise((r) => (go = r)));
  return () => (held.delete(key), go());
}

const listeners = new Map<string, ((e: { payload: unknown }) => void)[]>();
const callbacks = new Map<number, (e: never) => void>();
/** An event from the backend. */
const emit = (event: string, payload: unknown) => listeners.get(event)?.forEach((f) => f({ payload }));

const ORG = { organisation: "Acme", folder: "Acme", role: "edit", org_admin: false, server_admin: false };

async function backend(cmd: string, a: Record<string, unknown>): Promise<unknown> {
  calls.push({ cmd, args: a });
  await held.get(cmd);
  if (typeof a.id === "string") await held.get(`${cmd}:${a.id}`);
  const id = a.id as string;
  switch (cmd) {
    case "plugin:event|listen": {
      const name = a.event as string;
      listeners.set(name, [...(listeners.get(name) ?? []), callbacks.get(a.handler as number) as never]);
      return a.handler;
    }
    case "list_docs":
      return a.templates ? [] : Object.entries(files).map(([id, head]) => ({ id, title: id, preview: "", head, modified: 1, created: 1, kept: false }));
    case "read_doc":
      if (files[id] === undefined) throw new Error("No such document");
      return files[id];
    case "get_settings":
      return { grammar: false, wordCompletion: false, shareName: "Ann", org: ORG };
    case "save_doc":
      // As the backend's: written only over what the window last knew was there.
      if (typeof a.base === "string" && files[id] !== a.base) return { id, found: files[id] };
      files[id] = a.content as string;
      // The folder watcher sees the app's own writes too.
      setTimeout(() => emit("library-changed", [id]), 20);
      return { id, found: null };
    case "org_live":
      return { socket: "ws://server/room", role: "edit" };
    case "org_base":
      return files[`Acme/${a.path as string}`] ?? null;
    case "merge_text":
      return { text: a.ours, conflicts: 0 };
    case "list_folders":
    case "list_trash":
    case "list_other_docs":
    case "library_words":
    case "ai_models":
    case "kept_folders":
    case "sync_locations":
    case "runnable_agents":
    case "addons_list":
      return [];
  }
  return cmd.startsWith("plugin:path|") ? "/home/you" : null;
}

/** The server's end of each connection made, the newest last. */
const sockets: Socket[] = [];
class Socket {
  static readonly OPEN = 1;
  readyState = 1;
  binaryType = "";
  onmessage: ((e: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  constructor(readonly url: string) {
    sockets.push(this);
  }
  send() {}
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.();
  }
  /** The server lets this member in, first into an empty room. */
  admit() {
    this.onmessage?.({ data: JSON.stringify({ type: "admitted", id: 1, role: "edit", title: "", seed: true }) });
  }
}

// ----------------------------------------------- what jsdom hasn't got

function standIns() {
  let n = 0;
  Object.assign(window, {
    __TAURI_INTERNALS__: {
      metadata: { currentWindow: { label: "main" }, currentWebview: { windowLabel: "main", label: "main" } },
      transformCallback: (f: (e: never) => void) => (callbacks.set(++n, f), n),
      unregisterCallback: () => {},
      invoke: (cmd: string, args: Record<string, unknown> = {}) => backend(cmd, args),
    },
    __TAURI_EVENT_PLUGIN_INTERNALS__: { unregisterListener: () => {} },
  });
  class Observer {
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
  }
  vi.stubGlobal("ResizeObserver", Observer);
  vi.stubGlobal("IntersectionObserver", Observer);
  vi.stubGlobal("WebSocket", Socket);
  vi.stubGlobal("matchMedia", (media: string) => ({ matches: false, media, addEventListener() {}, removeEventListener() {} }));
  Object.assign(document, { fonts: { addEventListener() {}, removeEventListener() {}, load: async () => [], ready: Promise.resolve() } });
  const nowhere = { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 };
  Range.prototype.getClientRects = () => [nowhere] as never;
  Range.prototype.getBoundingClientRect = () => nowhere as never;
  Element.prototype.scrollTo = () => {};
  Element.prototype.scrollIntoView = () => {};
}

// ------------------------------------------------------------- the person

/** The editors made, to reach the open one's view. */
const editors = vi.hoisted(() => [] as { editor: { action: (f: (ctx: never) => unknown) => unknown } }[]);
vi.mock("../src/crepe", async (original) => {
  const real = await original<typeof import("../src/crepe")>();
  return {
    ...real,
    Crepe: class extends real.Crepe {
      constructor(...args: ConstructorParameters<typeof real.Crepe>) {
        super(...args);
        editors.push(this as never);
      }
    },
  };
});

let openEditor: (id: string) => Promise<void>;
let showOpening: (title: string) => void;
let editorViewCtx: unknown;
/** The home page once the app had started. */
let atStart = "";
const view = () => editors.at(-1)!.editor.action((ctx: { get: (c: unknown) => unknown }) => ctx.get(editorViewCtx)) as EditorView;
/** Type at the end of the first paragraph after the title. */
function type(words: string) {
  const v = view();
  const at = v.state.doc.child(0).nodeSize + v.state.doc.child(1).nodeSize - 1;
  v.dispatch(v.state.tr.insertText(words, at));
}
const pages = () => document.querySelectorAll(".ProseMirror").length;
const shown = () => document.querySelector(".ProseMirror")?.textContent ?? "";
const goHome = () => document.querySelector<HTMLElement>('.doc-bar [title="Back to documents"]')!.click();
const atHome = () => pages() === 0 && !!document.querySelector(".home:not(.parked)");
const sent = (cmd: string) => calls.filter((c) => c.cmd === cmd);
const until = (what: () => unknown, timeout = 8000) => vi.waitFor(() => expect(what()).toBeTruthy(), { timeout, interval: 10 });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const A = "# Alpha\n\nFirst words.\n";
const B = "# Beta\n\nOther words.\n";
const PLAN = "# Plan\n\nStart here.\n";

// (Milkdown's cursor plugin says at every editor that our marks aren't inclusive, which is meant.)
const warn = console.warn;
console.warn = (...a: unknown[]) => void (String(a[0]).startsWith("[prosemirror-virtual-cursor]") || warn(...a));

beforeAll(async () => {
  standIns();
  document.body.innerHTML = '<div id="app"></div>';
  // The home page drawn before the app's code is in has read them (main.ts).
  const { setLinked } = await import("../src/linked");
  const none = { roots: [], missing: [], folders: [], docs: [], cut: false };
  setLinked({ ...none, roots: ["/data/uni"], folders: ["/data/uni/2026"] });
  const app = await import("../src/app");
  ({ editorViewCtx } = await import("@milkdown/kit/core"));
  openEditor = (id) => app.openEditor(id);
  showOpening = app.showOpening;
  await (await import("../src/settings")).loadSettings();
  await app.start();
  await vi.waitFor(() => expect(document.querySelector(".home")).toBeTruthy(), { timeout: 5000 }).catch(() => {});
  atStart = document.querySelector(".home")?.textContent ?? "";
  setLinked(none);
}, 120000);

beforeEach(() => {
  Object.assign(files, { "a.md": A, "b.md": B, "long.md": guide, "Acme/plan.md": PLAN, "Acme/budget.md": "# Budget\n\nFigures.\n" });
  calls = [];
  sockets.length = 0;
});

afterEach(async () => {
  held.clear();
  if (pages()) {
    goHome();
    await until(atHome, 15000);
  }
  // What closing sets off (the last save, the home page drawn again after it) is over.
  await wait(400);
});

// --------------------------------------------------------------- the tests

it("local folders read before the app's code was in are on the home page once it has started", () => {
  expect(atStart).toContain("uni");
});

describe("leaving while a save is under way", () => {
  it("words typed just before going home are in the file, though no save had begun", async () => {
    await openEditor("a.md");
    type(" Typed last.");
    expect(sent("save_doc")).toHaveLength(0);
    goHome();
    await until(atHome);
    await until(() => files["a.md"]!.includes("Typed last."));
  });

  it("going home doesn't wait for a slow save, and what was typed during it is saved too", async () => {
    await openEditor("a.md");
    const go = hold("save_doc");
    type(" One.");
    await until(() => sent("save_doc").length === 1);
    type(" Two.");
    goHome();
    await until(atHome);
    expect(files["a.md"]).toBe(A);
    go();
    await until(() => files["a.md"]!.includes("One. Two."));
  });

  it("opening another document during a slow save puts each document's words in its own file", async () => {
    await openEditor("a.md");
    const go = hold("save_doc", "a.md");
    type(" For alpha.");
    await until(() => sent("save_doc").length === 1);
    await openEditor("b.md");
    type(" For beta.");
    go();
    await until(() => files["a.md"]!.includes("For alpha.") && files["b.md"]!.includes("For beta."));
    expect(files["a.md"]).not.toContain("beta");
    expect(files["b.md"]).not.toContain("alpha");
    expect(pages()).toBe(1);
  });

  it("a document opened again before its save has finished has what was typed", async () => {
    await openEditor("a.md");
    const go = hold("save_doc", "a.md");
    type(" Still going.");
    goHome();
    await until(() => atHome() && sent("save_doc").length === 1);
    const opened = openEditor("a.md");
    await wait(50);
    go();
    await opened;
    // (Read before the save landed, it can open with the old text for a
    // moment, until the folder watcher tells of the save.)
    await until(() => shown().includes("Still going."));
    await until(() => files["a.md"]!.includes("Still going."));
  });
});

describe("opening a second document before the first has finished", () => {
  it("the first is still being read: the second opens, alone, and typing goes to its file", async () => {
    const go = hold("read_doc", "a.md");
    const first = openEditor("a.md");
    await until(() => sent("read_doc").length === 1);
    const second = openEditor("b.md");
    await wait(30);
    go();
    await Promise.all([first, second]);
    expect(pages()).toBe(1);
    expect(shown()).toContain("Other words.");
    type(" Mine.");
    await until(() => files["b.md"]!.includes("Mine."));
    expect(files["a.md"]).toBe(A);
  });

  it("the first is long and still filling in: the second opens, can be typed in, and the first's file isn't written", async () => {
    const first = openEditor("long.md");
    await until(() => pages() === 1 && shown().length > 100);
    expect(view().editable).toBe(false);
    // The rest of it isn't put in once it has been left.
    let most = 0;
    const watching = new MutationObserver(() => (most = Math.max(most, shown().length)));
    watching.observe(document.body, { subtree: true, childList: true });
    await Promise.all([first, openEditor("b.md")]);
    watching.disconnect();
    expect(most).toBeLessThan(guide.length / 2);
    expect(pages()).toBe(1);
    expect(shown()).toContain("Other words.");
    expect(view().editable).toBe(true);
    type(" Mine.");
    await until(() => files["b.md"]!.includes("Mine."));
    expect(files["long.md"]).toBe(guide);
  });

  it("asked for three at once, the last one is open", async () => {
    await Promise.all([openEditor("a.md"), openEditor("long.md"), openEditor("b.md")]);
    expect(pages()).toBe(1);
    expect(shown()).toContain("Other words.");
  });

  it("going home while a document is being read leaves the home page showing", async () => {
    const go = hold("read_doc", "a.md");
    const opening = openEditor("a.md");
    await until(() => sent("read_doc").length === 1);
    goHome();
    go();
    await opening;
    await until(atHome);
    await wait(100);
    expect(atHome()).toBe(true);
    expect(sent("save_doc")).toHaveLength(0);
  });
});

describe("a change from outside the app", () => {
  it("on the home page draws its list again", async () => {
    emit("library-changed", ["a.md"]);
    await until(() => sent("list_docs").length > 0);
    await until(atHome);
  });

  it("to another file, just before a document is opened, doesn't stop it opening", async () => {
    // The home page draws itself again a quarter of a second after a change.
    emit("library-changed", ["a.md"]);
    const go = hold("read_doc", "b.md");
    const opening = openEditor("b.md");
    await wait(350);
    go();
    await opening;
    await wait(50);
    expect(shown()).toContain("Other words.");
  });

  it("to a document just left doesn't reach the one now open", async () => {
    await openEditor("a.md");
    await openEditor("b.md");
    files["a.md"] = "# Alpha\n\nWritten by an agent.\n";
    emit("library-changed", ["a.md"]);
    await wait(100);
    expect(shown()).not.toContain("Written by an agent.");
    expect(files["b.md"]).toBe(B);
  });

  it("read as the document is being left isn't written over", async () => {
    await openEditor("a.md");
    const go = hold("read_doc", "a.md");
    files["a.md"] = "# Alpha\n\nWritten by an agent.\n";
    emit("library-changed", ["a.md"]);
    await until(() => sent("read_doc").length === 2);
    goHome();
    go();
    await until(atHome);
    await wait(100);
    expect(files["a.md"]).toBe("# Alpha\n\nWritten by an agent.\n");
  });

  it("opening and leaving a document never writes its file", async () => {
    await openEditor("a.md");
    await wait(900);
    goHome();
    await until(atHome);
    expect(sent("save_doc")).toHaveLength(0);
  });
});

// Each thing that changes what the home page shows, under each thing that can
// be over it: the change waits, and isn't lost (a sync run from Settings left
// the list as it was until a document had been opened and closed).
describe("a change to the home page while something is over it", () => {
  // (The page drawn again as the app starts isn't one of these.)
  beforeAll(() => wait(400));
  const changes: Record<string, () => unknown> = {
    "documents changed": () => emit("library-changed", ["a.md"]),
    "a local folder changed": async () => {
      const { linked, setLinked } = await import("../src/linked");
      setLinked({ ...linked(), roots: linked().roots.length ? [] : ["/data/uni"] });
    },
    "a calendar event started": () => window.dispatchEvent(new Event("simplesaurus:calendar")),
  };
  const covers: Record<string, () => Promise<() => void>> = {
    Settings: async () => {
      await (await import("../src/settings")).openSettings();
      return () => document.querySelector<HTMLElement>('.dialog-overlay [title="Close"]')!.click();
    },
    "a menu": async () => {
      const { showMenu, closeMenu } = await import("../src/ui");
      showMenu({ kind: "new" }, { x: 0, y: 0 }, [{ label: "Nothing", run: () => {} }]);
      return closeMenu;
    },
  };
  const covered = async () => {
    const { windows, menu } = (await import("../src/layout-driver")).layoutNow();
    return windows.length > 0 || menu !== null;
  };

  for (const [what, change] of Object.entries(changes))
    for (const [over, open] of Object.entries(covers))
      it(`${what}, under ${over}: drawn again once it closes`, async () => {
        expect(atHome()).toBe(true);
        const close = await open();
        expect(await covered()).toBe(true);
        calls = [];
        await change();
        await wait(350);
        expect(sent("list_docs")).toHaveLength(0);
        close();
        expect(await covered()).toBe(false);
        await until(() => sent("list_docs").length > 0, 2000);
      });

  it("a document that arrived by sync is on the page when Settings closes", async () => {
    const close = await covers.Settings!();
    files["synced.md"] = "# From the other computer\n";
    emit("library-changed", ["synced.md"]);
    await wait(350);
    close();
    await until(() => document.querySelector(".home")?.textContent?.includes("synced.md"), 2000);
    delete files["synced.md"];
  });

  it("closing something with nothing changed under it draws nothing", async () => {
    const close = await covers["a menu"]!();
    calls = [];
    close();
    await wait(350);
    expect(sent("list_docs")).toHaveLength(0);
  });
});

describe("a live room in the organisation's folder", () => {
  /** Open the plan and be let into its room. */
  async function join() {
    const opened = openEditor("Acme/plan.md");
    await until(() => sockets.length === 1);
    sockets[0]!.admit();
    await opened;
    await until(() => sent("org_live_mark").some((c) => c.args.path === "Acme/plan.md"));
  }

  it("leaving closes the connection and says no document is live", async () => {
    await join();
    goHome();
    await until(() => atHome() && sockets[0]!.readyState === 3);
    expect(sent("org_live_mark").at(-1)!.args.path).toBeNull();
  });

  it("words typed in the room just before leaving are in the file", async () => {
    await join();
    type(" In the room.");
    goHome();
    await until(atHome);
    await until(() => files["Acme/plan.md"]!.includes("In the room."));
  });

  it("left while the server is still being asked for the room: the document isn't live afterwards", async () => {
    const go = hold("org_live");
    const opening = openEditor("Acme/plan.md");
    await until(() => sent("org_live").length === 1);
    goHome();
    go();
    await until(() => sockets.length === 1);
    sockets[0]!.admit();
    await opening;
    await until(() => atHome() && sockets[0]!.readyState === 3);
    expect(sent("org_live_mark").every((c) => c.args.path === null || calls.indexOf(c) < calls.findLastIndex((d) => d.cmd === "org_live_mark" && d.args.path === null))).toBe(true);
    expect(files["Acme/plan.md"]).toBe(PLAN);
  });

  it("another document opened while a room is being joined gets none of the room's words", async () => {
    const opening = openEditor("Acme/plan.md");
    await until(() => sockets.length === 1);
    const next = openEditor("b.md");
    sockets[0]!.admit();
    await Promise.all([opening, next]);
    expect(pages()).toBe(1);
    expect(shown()).toContain("Other words.");
    expect(sockets[0]!.readyState).toBe(3);
    type(" Mine.");
    await until(() => files["b.md"]!.includes("Mine."));
    expect(files["b.md"]).not.toContain("Start here.");
    expect(files["Acme/plan.md"]).toBe(PLAN);
  });

  it("words typed just before the connection drops are saved, though the document is then left", async () => {
    await join();
    type(" Kept.");
    sockets[0]!.close();
    goHome();
    await until(atHome);
    await until(() => files["Acme/plan.md"]!.includes("Kept."));
  });

  it("a connection that drops leaves the words on screen, and isn't tried again once the document is left", async () => {
    await join();
    type(" Kept.");
    sockets[0]!.close();
    expect(shown()).toContain("Kept.");
    goHome();
    await until(atHome);
    // (The first try again comes after two seconds: org-live.ts.)
    await wait(2300);
    expect(sockets).toHaveLength(1);
  });

  it("left for another document there after a drop: only the new one's room is joined", async () => {
    await join();
    sockets[0]!.close();
    const opened = openEditor("Acme/budget.md");
    await until(() => sockets.length === 2);
    sockets[1]!.admit();
    await opened;
    await wait(2300);
    expect(sockets).toHaveLength(2);
    expect(sockets[1]!.readyState).toBe(1);
    expect(shown()).toContain("Figures.");
  });

  it("left while a dropped room is being joined again: let in too late, the connection is closed", async () => {
    await join();
    sockets[0]!.close();
    await until(() => sockets.length === 2, 4000);
    goHome();
    await until(atHome);
    await wait(100);
    sockets[1]!.admit();
    await until(() => sockets[1]!.readyState === 3);
    expect(sent("org_live_mark").at(-1)!.args.path).toBeNull();
    expect(files["Acme/plan.md"]).toBe(PLAN);
  });

  it("going home doesn't wait for a server that doesn't answer", async () => {
    const opening = openEditor("Acme/plan.md");
    await until(() => sockets.length === 1);
    goHome();
    await until(atHome, 3000);
    sockets[0]!.admit();
    await opening;
  });

  // Opening waits for the room to be joined, and the next document waits
  // for that (`live.first` in app.ts): five seconds, or fifteen for the
  // first answer.
  it.fails("another document opens without waiting for a server that doesn't answer", async () => {
    const opening = openEditor("Acme/plan.md");
    await until(() => sockets.length === 1);
    const next = openEditor("b.md");
    try {
      await until(() => shown().includes("Other words."), 3000);
    } finally {
      sockets[0]!.admit();
      await Promise.all([opening, next]);
    }
  });

  // (An editor is in one live document at a time: Milkdown's `connect` does
  // nothing when connected already, so guests would see nothing typed.)
  it("Share isn't offered in the organisation's folder, and is outside it", async () => {
    const share = () => document.querySelector("button.share-button");
    await join();
    expect(share()).toBeNull();
    await openEditor("a.md");
    expect(share()).not.toBeNull();
  });

  it("nor for a new document there, whose screen was made before its folder was known", async () => {
    showOpening("Plan");
    await join();
    expect(shown()).toContain("Start here.");
    expect(document.querySelector("button.share-button")).toBeNull();
  });

  it("asked to share one from a terminal, it says why not", async () => {
    emit("ask-share", "Acme/plan.md");
    await until(() => sockets.length === 1);
    sockets[0]!.admit();
    await until(() => [...document.querySelectorAll(".toast")].some((t) => t.textContent!.includes("everyone in Acme")));
    expect(sent("share_start")).toHaveLength(0);
  });
});
