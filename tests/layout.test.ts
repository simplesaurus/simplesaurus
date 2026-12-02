// The layout machine (src/layout/), checked in full.
//
// The machine has a limited number of layouts once real ids are replaced
// by a few stand-ins: two documents, two folders, one source and two
// Settings sections. A real document's id says where it lives, so each
// stand-in document has its place: A is in the library, and B is a
// template or a file outside it. The walk below starts from the two layouts the app
// can start in, applies every event to every layout it finds, and stops
// when nothing new turns up. Each rule is then checked on every layout
// found, so a rule that passes holds for all of them.
//
// After the walk come a few examples that read as the real flows, and a
// check that the machine's folder imports nothing that could make it wait.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { LayoutEvent, Openable } from "../src/layout/events";
import { docId, folderPath, settingsSection, sourceId } from "../src/layout/kinds";
import { initialGuestLayout, initialLayout, type ConfirmTopic, type FolderTab, type GuestRole, type JoinRefusal, type Layout, type Menu, type Place, type Window } from "../src/layout/layout";
import { keyOf, needs } from "../src/layout/needs";
import { step } from "../src/layout/step";

// ---------------------------------------------------------------- stand-ins

const A = docId("a.md");
const B = docId("b.md");
const DOCS = [A, B];
const F1 = folderPath("2026");
const F2 = folderPath("Work");
const FOLDERS = [F1, F2];
const SOURCE = sourceId("https://example.org/paper");
const GENERAL = settingsSection("general");
const HELP = settingsSection("help");

const ALL: FolderTab = { kind: "all" };
const TABS: FolderTab[] = [ALL, { kind: "new" }, { kind: "other" }, ...FOLDERS.map((path): FolderTab => ({ kind: "folder", path }))];
/** Each document that can be opened, with where it lives. */
const OPENED: { doc: typeof A; place: Place }[] = [
  { doc: A, place: "library" },
  { doc: B, place: "template" },
  { doc: B, place: "outside" },
];
const ROLES: GuestRole[] = ["edit", "suggest", "view"];
const REFUSALS: JoinRefusal[] = ["linkDead", "notShared", "full"];
const TOPICS: ConfirmTopic[] = ["deleteFolder", "emptyTrash", "deleteForGood", "removeSource", "removeAttachment", "disconnectOrganisation", "deleteModel"];

const OPENABLE: Openable[] = [
  { kind: "settings", section: GENERAL },
  { kind: "settings", section: HELP },
  { kind: "licences" },
  { kind: "report" },
  { kind: "admin" },
  { kind: "templates" },
  { kind: "welcome" },
  { kind: "export" },
  { kind: "share" },
  { kind: "cite" },
  { kind: "wordCount" },
  { kind: "figure" },
  { kind: "diagram" },
  { kind: "image" },
  { kind: "conflicts" },
  { kind: "attachmentName" },
  ...TOPICS.map((about): Openable => ({ kind: "confirm", about })),
];

const MENUS: Menu[] = [
  { kind: "sort" },
  { kind: "import" },
  ...DOCS.flatMap((doc): Menu[] => [
    { kind: "documentCard", doc },
    { kind: "moveTo", doc },
    { kind: "templateCard", doc },
  ]),
  ...FOLDERS.map((path): Menu => ({ kind: "folder", path })),
  { kind: "more" },
  { kind: "mode" },
  { kind: "pageLayout" },
  { kind: "claude" },
  { kind: "attachment" },
  { kind: "context" },
];

/** Every event, with every stand-in it can carry. */
const EVENTS: LayoutEvent[] = [
  ...OPENED.flatMap(({ doc, place }): LayoutEvent[] => [{ kind: "openDocument", doc, place }, { kind: "documentCreated", doc, place }]),
  { kind: "openGuide" },
  { kind: "newDocument", template: false },
  { kind: "newDocument", template: true },
  ...TABS.flatMap((tab): LayoutEvent[] => [
    { kind: "back", tab },
    { kind: "chooseTab", tab },
    { kind: "trashDocument", tab },
    { kind: "createFailed", tab },
    { kind: "openFailed", tab },
    { kind: "libraryMoved", tab },
  ]),
  { kind: "showTrash" },
  { kind: "showDocuments" },
  { kind: "openPanel", panel: { kind: "attachments" } },
  { kind: "openPanel", panel: { kind: "citations" } },
  { kind: "openPanel", panel: { kind: "history" } },
  { kind: "openPanel", panel: { kind: "source", source: SOURCE } },
  { kind: "closePanel", side: "left" },
  { kind: "closePanel", side: "right" },
  ...OPENABLE.map((which): LayoutEvent => ({ kind: "openWindow", which })),
  { kind: "closeWindow" },
  { kind: "escape" },
  { kind: "answer", yes: true },
  { kind: "answer", yes: false },
  { kind: "showSettingsSection", section: GENERAL },
  { kind: "showSettingsSection", section: HELP },
  ...MENUS.map((menu): LayoutEvent => ({ kind: "openMenu", menu })),
  { kind: "closeMenu" },
  { kind: "stopSharing" },
  { kind: "submitName" },
  // A renamed document takes the id A. (Renaming to B as well would only
  // walk every library layout a second time under another name.)
  { kind: "documentRenamed", to: A },
  { kind: "sharingStarted", kept: false },
  { kind: "sharingStarted", kept: true },
  { kind: "sharingEnded" },
  { kind: "peopleChanged", present: true },
  { kind: "peopleChanged", present: false },
  { kind: "saveFailed" },
  { kind: "saveSucceeded" },
  { kind: "fileGone" },
  { kind: "fileKeptHere" },
  ...FOLDERS.map((path): LayoutEvent => ({ kind: "folderGone", path })),
  ...FOLDERS.flatMap((from) => FOLDERS.map((to): LayoutEvent => ({ kind: "folderRenamed", from, to }))),
  { kind: "otherFilesEmptied" },
  { kind: "joinInfoLoaded" },
  ...REFUSALS.map((why): LayoutEvent => ({ kind: "joinRefused", why })),
  { kind: "codeIssued" },
  ...ROLES.map((role): LayoutEvent => ({ kind: "admitted", role })),
  { kind: "removedFromDocument" },
];

// ----------------------------------------------------------------- the walk

/** Make a value and everything in it read only, so a `step` that changed
 *  what it was given would fail at once. */
function frozen<T>(value: T): T {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) return value;
  Object.freeze(value);
  for (const inner of Object.values(value)) frozen(inner);
  return value;
}

/** A layout as text, for a failure's message. */
const text = (layout: Layout) => JSON.stringify(layout);

// A number for each layout: the same number for the same layout. The walk
// compares layouts a few hundred thousand times, and comparing numbers is
// what keeps it quick. A step that changes one part of a layout hands the
// other parts on as they are, so each part (the screen, a window, the menu)
// of a layout the walk has kept is given its number once (`remember`) and
// looked up after that. A part met for the first time is numbered by its text.
const partNumbers = new Map<object, number>();
const partTexts = new Map<string, number>();
function part(value: object | null, remember = false): number {
  if (value === null) return 0;
  let n = partNumbers.get(value);
  if (n !== undefined) return n;
  const made = JSON.stringify(value);
  n = partTexts.get(made);
  if (n === undefined) partTexts.set(made, (n = partTexts.size + 1));
  if (remember) partNumbers.set(value, n);
  return n;
}
/** A number for each stack of windows met, built up a window at a time. */
const stacks = new Map<number, number>();
const PARTS = 2 ** 16;
function numberOf(layout: Layout): number {
  let stack = 0;
  for (const w of layout.windows) {
    const key = stack * PARTS + part(w);
    let n = stacks.get(key);
    if (n === undefined) stacks.set(key, (n = stacks.size + 1));
    stack = n;
  }
  // Each part's number stays far below PARTS (the walk stops long before),
  // so the three never run into each other.
  return (stack * PARTS + part(layout.menu)) * PARTS + part(layout.screen);
}
const same = (a: Layout, b: Layout) => numberOf(a) === numberOf(b);

/** More layouts than the machine should ever have. Reaching it means an
 *  event makes new layouts without end. */
const LIMIT = 30_000;

interface Walk {
  layouts: Layout[];
  /** For each layout, the events that change it, beside the layout each
   *  gives (by its place in `layouts`). */
  moves: [LayoutEvent, number][][];
  /** Events that made `step` throw, as text. */
  thrown: string[];
}

function walk(): Walk {
  frozen(EVENTS);
  for (const event of EVENTS) if (event.kind === "openWindow") part(event.which, true);
  const layouts: Layout[] = [];
  const index = new Map<number, number>();
  const moves: [LayoutEvent, number][][] = [];
  const thrown: string[] = [];
  const add = (layout: Layout): number => {
    const key = numberOf(layout);
    const known = index.get(key);
    if (known !== undefined) return known;
    index.set(key, layouts.length);
    layouts.push(frozen(layout));
    for (const kept of [layout.screen, layout.menu, ...layout.windows]) part(kept, true);
    return layouts.length - 1;
  };
  add(initialLayout(ALL));
  add(initialGuestLayout());
  for (let i = 0; i < layouts.length && layouts.length < LIMIT; i++) {
    const layout = layouts[i]!;
    const changed: [LayoutEvent, number][] = [];
    for (const event of EVENTS) {
      let after: Layout;
      try {
        after = step(layout, event);
      } catch (e) {
        thrown.push(`${text(layout)} + ${JSON.stringify(event)}: ${String(e)}`);
        continue;
      }
      if (after === layout) continue;
      const to = add(after);
      if (to !== i) changed.push([event, to]);
    }
    moves.push(changed);
  }
  return { layouts, moves, thrown };
}

const started = performance.now();
const cpu = process.cpuUsage();
const found = walk();
const walkTook = performance.now() - started;
const walkCpu = process.cpuUsage(cpu).user / 1000;
const { layouts } = found;

const windowsOf = (layout: Layout): readonly Window[] => layout.windows;
/** `layout` with its top window closed. */
const withoutTop = (layout: Layout): Layout => (layout.kind === "library" ? { ...layout, windows: layout.windows.slice(0, -1) } : { ...layout, windows: layout.windows.slice(0, -1) });
const isHome = (layout: Layout) => layout.kind === "library" && layout.screen.kind === "home" && layout.windows.length === 0 && layout.menu === null;
const asksAboutLeaving = (w: Window | undefined) => w?.kind === "peoplePresent" || w?.kind === "unsaved";
/** The layouts that break a rule, as text, so a failure shows which. */
const breaking = (rule: (layout: Layout, i: number) => boolean) => layouts.filter((l, i) => !rule(l, i)).map(text).slice(0, 5);

describe("every layout the machine can reach", () => {
  it("is one of a limited number, found by a walk that ends", () => {
    expect(layouts.length).toBeLessThan(LIMIT);
    if (process.env.LAYOUT_WALK_TIME) console.info(`walk: ${layouts.length} layouts in ${walkTook.toFixed(0)} ms (${walkCpu.toFixed(0)} ms of processor time)`);
    expect(layouts.length).toBe(8939);
  });

  it("never makes step throw, whatever the event", () => {
    expect(found.thrown).toEqual([]);
  });

  it("closes its menu on Escape, or else its top window, or else stays as it is", () => {
    expect(
      breaking((layout) => {
        const after = step(layout, { kind: "escape" });
        if (layout.menu !== null) return same(after, { ...layout, menu: null });
        const top = layout.windows.at(-1);
        // The welcome is the one window with no way out but its own buttons.
        if (top === undefined || top.kind === "welcome") return after === layout;
        return same(after, withoutTop(layout));
      }),
    ).toEqual([]);
  });

  it("closes its top window with the window's own way out, the welcome included", () => {
    expect(
      breaking((layout) => {
        const after = step(layout, { kind: "closeWindow" });
        return layout.windows.length === 0 ? after === layout : same(after, withoutTop(layout));
      }),
    ).toEqual([]);
  });

  it("can get to the home page if it is the app's own window, and never if it is a guest's", () => {
    // Backwards from the home page: every layout that some chain of events
    // brings there.
    const before: number[][] = layouts.map(() => []);
    found.moves.forEach((changed, from) => changed.forEach(([, to]) => before[to]!.push(from)));
    const reaches = new Set<number>(layouts.flatMap((l, i) => (isHome(l) ? [i] : [])));
    const queue = [...reaches];
    for (let at = queue.pop(); at !== undefined; at = queue.pop()) {
      for (const from of before[at]!) {
        if (reaches.has(from)) continue;
        reaches.add(from);
        queue.push(from);
      }
    }
    expect(breaking((layout, i) => reaches.has(i) === (layout.kind === "library"))).toEqual([]);
  });

  it("has an event that changes it, unless it is a guest's link that can't be used", () => {
    expect(breaking((layout, i) => (found.moves[i]!.length === 0) === (layout.kind === "guest" && layout.screen.kind === "joinClosed"))).toEqual([]);
  });

  it("has a menu open only while no window is on top", () => {
    expect(breaking((layout) => layout.menu === null || layout.windows.length === 0)).toEqual([]);
  });

  it("has at most three windows on top, no two of one kind", () => {
    expect(breaking((layout) => layout.windows.length <= 3 && new Set(windowsOf(layout).map((w) => w.kind)).size === layout.windows.length)).toEqual([]);
  });

  it("asks at most one question, as the top window", () => {
    const question = (w: Window) => asksAboutLeaving(w) || w.kind === "confirm";
    expect(breaking((layout) => windowsOf(layout).every((w, i) => !question(w) || i === layout.windows.length - 1))).toEqual([]);
  });

  it("asks about leaving only over a document, and about people only over a library document", () => {
    expect(
      breaking((layout) =>
        windowsOf(layout).every((w) => {
          if (w.kind === "unsaved") return layout.screen.kind === "document";
          if (w.kind === "peoplePresent") return layout.screen.kind === "document" && layout.screen.place === "library";
          return true;
        }),
      ),
    ).toEqual([]);
  });

  it("shows a question about leaving with no other window, except stopping sharing over the Share window", () => {
    expect(
      breaking((layout) => {
        const ws = windowsOf(layout);
        const top = ws.at(-1);
        if (!asksAboutLeaving(top)) return true;
        if (top?.kind === "peoplePresent" && top.then.kind === "stopSharing") return ws.length === 2 && ws[0]!.kind === "share";
        return ws.length === 1;
      }),
    ).toEqual([]);
  });

  it("has each window only on a screen that has a way to open it", () => {
    const document: Window["kind"][] = ["export", "wordCount", "cite", "figure", "diagram", "image", "conflicts", "share", "attachmentName", "peoplePresent", "unsaved"];
    const homeOnly: Window["kind"][] = ["templates", "welcome"];
    const underSettings: Window["kind"][] = ["licences", "admin"];
    expect(
      breaking((layout) =>
        windowsOf(layout).every((w, i) => {
          const screen = layout.screen.kind;
          if (homeOnly.includes(w.kind)) return screen === "home";
          if (underSettings.includes(w.kind)) return windowsOf(layout)[i - 1]?.kind === "settings";
          if (w.kind === "share") return layout.screen.kind === "document" && layout.screen.place === "library";
          if (w.kind === "attachmentName") return layout.screen.kind === "document" && layout.screen.place !== "outside" && layout.screen.left !== null;
          if (document.includes(w.kind)) return screen === "document" || screen === "guestDocument" || (screen === "guide" && (w.kind === "export" || w.kind === "wordCount"));
          return true;
        }),
      ),
    ).toEqual([]);
  });

  it("takes a question about leaving away again when the person stays", () => {
    expect(
      breaking((layout) => {
        if (!asksAboutLeaving(layout.windows.at(-1))) return true;
        return same(step(layout, { kind: "answer", yes: false }), withoutTop(layout));
      }),
    ).toEqual([]);
  });

  it("asks about leaving over the same screen, and over exactly the same layout when nothing else was open", () => {
    const wrong: string[] = [];
    layouts.forEach((layout, i) => {
      if (asksAboutLeaving(layout.windows.at(-1))) return;
      const plain = layout.windows.length === 0 && layout.menu === null;
      for (const [event, to] of found.moves[i]!) {
        const asked = layouts[to]!;
        if (!asksAboutLeaving(asked.windows.at(-1))) continue;
        const same = part(asked.screen) === part(layout.screen) && asked.menu === null && (!plain || asked.windows.length === 1);
        if (!same) wrong.push(`${text(layout)} + ${JSON.stringify(event)}`);
      }
    });
    expect(wrong.slice(0, 5)).toEqual([]);
  });

  it("never needs the same content twice", () => {
    expect(
      breaking((layout) => {
        const keys = needs(layout).map(keyOf);
        return new Set(keys).size === keys.length;
      }),
    ).toEqual([]);
  });

  it("needs a document's content only when a document is on screen", () => {
    const ofDocument = ["documentText", "keptMark", "history", "attachments", "sharedDocument"];
    expect(
      breaking((layout) => {
        const wanted = needs(layout).filter((k) => ofDocument.includes(k.kind));
        if (layout.screen.kind === "document") {
          const doc = layout.screen.doc;
          return wanted.some((k) => k.kind === "documentText") && wanted.every((k) => "doc" in k && k.doc === doc);
        }
        if (layout.screen.kind === "guestDocument") return wanted.length === 1 && wanted[0]!.kind === "sharedDocument";
        return wanted.length === 0;
      }),
    ).toEqual([]);
  });

  it("needs the library's lists only on the home page, apart from the templates window", () => {
    const lists = ["documentList", "folderList", "keptFolders", "otherFiles", "trashList", "templateList"];
    expect(breaking((layout) => layout.screen.kind === "home" || needs(layout).every((k) => !lists.includes(k.kind)))).toEqual([]);
  });
});

// ----------------------------------------------------------------- examples

/** Apply `events` in turn, starting from `layout`. */
const after = (layout: Layout, ...events: LayoutEvent[]) => events.reduce(step, layout);

const homePage = initialLayout({ kind: "folder", path: F1 });
const open: LayoutEvent = { kind: "openDocument", doc: A, place: "library" };
const back: LayoutEvent = { kind: "back", tab: { kind: "folder", path: F1 } };
const yes: LayoutEvent = { kind: "answer", yes: true };
const no: LayoutEvent = { kind: "answer", yes: false };
const sharedWithPeople = after(homePage, open, { kind: "sharingStarted", kept: false }, { kind: "peopleChanged", present: true });

describe("the flows, one at a time", () => {
  it("opens a document from the home page with nothing on top and no panels", () => {
    expect(after(homePage, open)).toEqual({
      kind: "library",
      screen: { kind: "document", place: "library", doc: A, saves: "saved", sharing: { kind: "private" }, left: null, right: null },
      windows: [],
      menu: null,
    });
  });

  it("goes back from a saved, private document to the home page on the tab it was left on", () => {
    expect(after(homePage, open, back)).toEqual(homePage);
  });

  it("asks before going back while people are in a shared document", () => {
    const asked = after(sharedWithPeople, back);
    expect(asked.screen).toEqual(sharedWithPeople.screen);
    expect(asked.windows).toEqual([{ kind: "peoplePresent", then: { kind: "home", tab: { kind: "folder", path: F1 } } }]);
  });

  it("returns to exactly the layout before when the person keeps sharing", () => {
    expect(after(sharedWithPeople, back, no)).toEqual(sharedWithPeople);
    expect(after(sharedWithPeople, back, { kind: "escape" })).toEqual(sharedWithPeople);
  });

  it("goes to the home page when the person stops sharing to leave", () => {
    expect(after(sharedWithPeople, back, yes)).toEqual(homePage);
  });

  it("asks where the person was going, and takes them there on yes", () => {
    const other: LayoutEvent = { kind: "openDocument", doc: B, place: "outside" };
    expect(after(sharedWithPeople, other, yes).screen).toEqual({ kind: "document", place: "outside", doc: B, saves: "saved", right: null });
    expect(after(sharedWithPeople, { kind: "openGuide" }, yes).screen).toEqual({ kind: "guide" });
  });

  it("leaves a kept shared document without asking, because it stays open for the others", () => {
    const kept = after(homePage, open, { kind: "sharingStarted", kept: true }, { kind: "peopleChanged", present: true });
    expect(after(kept, back)).toEqual(homePage);
  });

  it("asks before stopping sharing with people in the document, even a kept one, and keeps the Share window open", () => {
    const kept = after(homePage, open, { kind: "sharingStarted", kept: true }, { kind: "peopleChanged", present: true }, { kind: "openWindow", which: { kind: "share" } });
    const asked = after(kept, { kind: "stopSharing" });
    expect(asked.windows).toEqual([{ kind: "share" }, { kind: "peoplePresent", then: { kind: "stopSharing" } }]);
    expect(after(asked, no)).toEqual(kept);
    const stopped = after(asked, yes);
    expect(stopped.windows).toEqual([{ kind: "share" }]);
    expect(stopped.screen).toMatchObject({ kind: "document", sharing: { kind: "private" } });
  });

  it("asks before leaving a document whose save failed, and leaves without the changes on yes", () => {
    const failed = after(homePage, open, { kind: "saveFailed" });
    const asked = after(failed, back);
    expect(asked.windows).toEqual([{ kind: "unsaved", then: { kind: "home", tab: { kind: "folder", path: F1 } } }]);
    expect(after(asked, no)).toEqual(failed);
    expect(after(asked, yes)).toEqual(homePage);
    expect(after(failed, { kind: "saveSucceeded" }, back)).toEqual(homePage);
  });

  it("asks about the people first and the failed save second", () => {
    const both = after(sharedWithPeople, { kind: "saveFailed" });
    const second = after(both, back, yes);
    expect(second.windows).toEqual([{ kind: "unsaved", then: { kind: "home", tab: { kind: "folder", path: F1 } } }]);
    // Keeping the document after all leaves it shared, with the people in it.
    expect(after(second, no)).toEqual(both);
    expect(after(second, yes)).toEqual(homePage);
  });

  it("keeps a document open when its file is deleted, and asks before leaving it", () => {
    const gone = after(homePage, open, { kind: "fileGone" });
    expect(gone.screen).toMatchObject({ kind: "document", doc: A, saves: "fileGone" });
    expect(after(gone, back).windows).toEqual([{ kind: "unsaved", then: { kind: "home", tab: { kind: "folder", path: F1 } } }]);
    expect(after(gone, { kind: "fileKeptHere" }, back)).toEqual(homePage);
  });

  it("moves a shared document to the trash only after asking, and without asking about saving", () => {
    const failing = after(sharedWithPeople, { kind: "saveFailed" });
    const asked = after(failing, { kind: "trashDocument", tab: ALL });
    expect(asked.windows).toEqual([{ kind: "peoplePresent", then: { kind: "trashDocument", tab: ALL } }]);
    expect(after(asked, yes)).toEqual(initialLayout(ALL));
  });

  it("ignores another request to leave while a question about leaving is on top", () => {
    const asked = after(sharedWithPeople, back);
    expect(step(asked, { kind: "openGuide" })).toBe(asked);
    expect(step(asked, { kind: "openDocument", doc: B, place: "library" })).toBe(asked);
  });

  it("shows a new document's screen at once, then the document when its file is made", () => {
    const creating = after(homePage, { kind: "newDocument", template: false });
    expect(creating.screen).toEqual({ kind: "creating", template: false });
    expect(needs(creating)).toEqual([]);
    expect(after(creating, { kind: "documentCreated", doc: B, place: "library" }).screen).toMatchObject({ kind: "document", doc: B });
    expect(after(creating, { kind: "createFailed", tab: { kind: "folder", path: F1 } })).toEqual(homePage);
  });

  it("opens one panel a side beside a document, a new one taking the place of the old", () => {
    const doc = after(homePage, open, { kind: "openPanel", panel: { kind: "attachments" } }, { kind: "openPanel", panel: { kind: "citations" } }, { kind: "openPanel", panel: { kind: "history" } });
    expect(doc.screen).toMatchObject({ left: { kind: "attachments" }, right: { kind: "history" } });
    expect(after(doc, { kind: "closePanel", side: "left" }).screen).toMatchObject({ left: null, right: { kind: "history" } });
  });

  it("gives a file outside the library no history, attachments or sharing", () => {
    const outside = after(homePage, { kind: "openDocument", doc: B, place: "outside" });
    for (const event of [
      { kind: "openPanel", panel: { kind: "history" } },
      { kind: "openPanel", panel: { kind: "attachments" } },
      { kind: "openWindow", which: { kind: "share" } },
      { kind: "sharingStarted", kept: false },
    ] satisfies LayoutEvent[])
      expect(step(outside, event)).toBe(outside);
  });

  it("closes panels, windows and menus when the screen changes", () => {
    const busy = after(homePage, open, { kind: "openPanel", panel: { kind: "citations" } }, { kind: "openWindow", which: { kind: "export" } });
    expect(after(busy, back)).toEqual(homePage);
    expect(after(busy, back, open)).toEqual(after(homePage, open));
  });

  it("stacks the licences on Settings, and Escape closes one window at a time", () => {
    const stacked = after(homePage, { kind: "openWindow", which: { kind: "settings", section: HELP } }, { kind: "openWindow", which: { kind: "licences" } });
    expect(stacked.windows).toEqual([{ kind: "settings", section: HELP }, { kind: "licences" }]);
    expect(after(stacked, { kind: "escape" }).windows).toEqual([{ kind: "settings", section: HELP }]);
    expect(after(stacked, { kind: "escape" }, { kind: "escape" })).toEqual(homePage);
  });

  it("changes the section of Settings in place", () => {
    const settings = after(homePage, { kind: "openWindow", which: { kind: "settings", section: GENERAL } });
    expect(after(settings, { kind: "showSettingsSection", section: HELP }).windows).toEqual([{ kind: "settings", section: HELP }]);
    expect(needs(settings).map(keyOf)).toContain("settingsSection:general");
  });

  it("does not let Escape close the welcome", () => {
    const welcome = after(homePage, { kind: "openWindow", which: { kind: "welcome" } });
    expect(step(welcome, { kind: "escape" })).toBe(welcome);
    expect(after(welcome, { kind: "closeWindow" })).toEqual(homePage);
  });

  it("has one menu open at a time, and closes it when a window opens", () => {
    const sort = after(homePage, { kind: "openMenu", menu: { kind: "sort" } });
    const card = after(sort, { kind: "openMenu", menu: { kind: "documentCard", doc: A } });
    expect(card.menu).toEqual({ kind: "documentCard", doc: A });
    expect(after(card, { kind: "escape" })).toEqual(homePage);
    expect(after(card, { kind: "openWindow", which: { kind: "settings", section: GENERAL } }).menu).toBeNull();
  });

  it("shows the trash in place of the documents, and comes back to the same tab", () => {
    const trash = after(homePage, { kind: "showTrash" });
    expect(trash.screen).toEqual({ kind: "home", tab: { kind: "folder", path: F1 }, showing: "trash" });
    expect(needs(trash).map(keyOf)).toEqual(["templateList", "trashList"]);
    expect(after(trash, { kind: "showDocuments" })).toEqual(homePage);
  });

  it("follows the chosen folder when it is renamed, and falls back to all files when it goes", () => {
    const inside = initialLayout({ kind: "folder", path: folderPath("2026/jan") });
    expect(after(inside, { kind: "folderRenamed", from: F1, to: folderPath("2027") }).screen).toMatchObject({ tab: { kind: "folder", path: "2027/jan" } });
    expect(after(inside, { kind: "folderGone", path: F1 }).screen).toMatchObject({ tab: { kind: "all" } });
    expect(step(inside, { kind: "folderGone", path: folderPath("20") })).toBe(inside);
  });

  it("follows the open document to its new name", () => {
    const renamed = after(homePage, open, { kind: "documentRenamed", to: B });
    expect(needs(renamed).map(keyOf)).toEqual(["documentText:b.md", "keptMark:b.md"]);
  });

  it("needs a document's text, and its history only while the history panel is open", () => {
    const doc = after(homePage, open);
    expect(needs(doc).map(keyOf)).toEqual(["documentText:a.md", "keptMark:a.md"]);
    expect(needs(after(doc, { kind: "openPanel", panel: { kind: "history" } })).map(keyOf)).toEqual(["documentText:a.md", "keptMark:a.md", "history:a.md"]);
  });

  it("needs the list of templates once when the templates window is over the home page", () => {
    const gallery = after(homePage, { kind: "openWindow", which: { kind: "templates" } });
    expect(needs(gallery).map(keyOf)).toEqual(["documentList", "templateList", "folderList", "keptFolders", "otherFiles", "trashList"]);
  });

  it("takes a guest from the link to the document: name, code, let in", () => {
    const start = initialGuestLayout();
    expect(needs(start).map(keyOf)).toEqual(["joinInfo"]);
    const waiting = after(start, { kind: "joinInfoLoaded" }, { kind: "submitName" }, { kind: "codeIssued" });
    expect(waiting.screen).toEqual({ kind: "join", step: "code" });
    const inside = after(waiting, { kind: "admitted", role: "suggest" });
    expect(inside.screen).toEqual({ kind: "guestDocument", role: "suggest", right: null, ended: false });
    expect(needs(inside).map(keyOf)).toEqual(["sharedDocument"]);
  });

  it("gives a guest no way to a home page, Settings or another document", () => {
    const inside = after(initialGuestLayout(), { kind: "joinInfoLoaded" }, { kind: "submitName" }, { kind: "admitted", role: "edit" });
    for (const event of [back, open, { kind: "openGuide" }, { kind: "newDocument", template: false }, { kind: "openWindow", which: { kind: "settings", section: GENERAL } }] satisfies LayoutEvent[])
      expect(step(inside, event)).toBe(inside);
  });

  it("leaves a guest's document on screen, read only, when the host stops sharing", () => {
    const inside = after(initialGuestLayout(), { kind: "joinInfoLoaded" }, { kind: "submitName" }, { kind: "admitted", role: "edit" });
    const ended = after(inside, { kind: "sharingEnded" });
    expect(ended.screen).toMatchObject({ kind: "guestDocument", ended: true });
    expect(step(ended, { kind: "openWindow", which: { kind: "cite" } })).toBe(ended);
    expect(after(ended, { kind: "openWindow", which: { kind: "export" } }).windows).toEqual([{ kind: "export" }]);
  });

  it("tells a guest the link can't be used, and nothing leads on from there", () => {
    const closed = after(initialGuestLayout(), { kind: "joinRefused", why: "linkDead" });
    expect(closed.screen).toEqual({ kind: "joinClosed", why: "linkDead" });
    for (const event of EVENTS) expect(step(closed, event)).toBe(closed);
  });
});

// ------------------------------------------------------- the import rule

describe("the layout folder", () => {
  const dir = fileURLToPath(new URL("../src/layout/", import.meta.url));
  const files = fs.readdirSync(dir).filter((f) => f.endsWith(".ts"));
  const read = (file: string) => fs.readFileSync(path.join(dir, file), "utf8");

  it("holds the machine's files", () => {
    expect(files.sort()).toEqual(["events.ts", "kinds.ts", "layout.ts", "needs.ts", "step.ts"]);
  });

  it("imports nothing from outside itself", () => {
    // A line that starts an import or an export from another file, an
    // import with nothing named, and the two ways to load a file by a call.
    const ways = [/^\s*(?:import|export)\b[^;]*?\bfrom\s*["']([^"']+)["']/gm, /^\s*import\s*["']([^"']+)["']/gm, /\bimport\s*\(\s*["']([^"']+)["']/g, /\brequire\s*\(\s*["']([^"']+)["']/g];
    const imports = files.flatMap((file) => ways.flatMap((way) => [...read(file).matchAll(way)].map((m) => ({ file, from: m[1]! }))));
    // The check sees the imports that are there: step.ts reads the layout's types.
    expect(imports).toContainEqual({ file: "step.ts", from: "./layout" });
    const outside = imports.filter(({ from }) => !/^\.\/[\w-]+$/.test(from) || !files.includes(`${from.slice(2)}.ts`)).map(({ file, from }) => `${file}: ${from}`);
    expect(outside).toEqual([]);
  });

  it("has nothing in step or needs that waits, or that touches the page", () => {
    const banned = [/\bawait\b/, /\basync\b/, /\bPromise\b/, /\bsetTimeout\b/, /\bdocument\./, /\bwindow\./];
    const used = ["step.ts", "needs.ts"].flatMap((file) => banned.filter((word) => word.test(read(file))).map((word) => `${file}: ${word.source}`));
    expect(used).toEqual([]);
  });
});
