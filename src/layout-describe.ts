// A layout in a line of words, and the events that lead on from it: for
// the developer panel (dev-panel.ts), which shows the machine's state.
//
// Nothing is kept here about which layout follows which: step.ts is the
// one place that says. What leads on from a layout is found by trying
// every kind of event on it and keeping those that give another layout.

import type { LayoutEvent, Openable } from "./layout/events";
import { docId, settingsSection } from "./layout/kinds";
import type { FolderTab, Layout, Menu } from "./layout/layout";
import { step } from "./layout/step";

const tabName = (t: FolderTab) => (t.kind === "folder" ? `folder ${t.path}` : t.kind);

/** The screen, with the facts it carries. */
function screenWords(l: Layout): string {
  const s = l.screen;
  switch (s.kind) {
    case "home":
      return `home (${tabName(s.tab)}, ${s.showing})`;
    case "creating":
      return `creating (${s.template ? "template" : "document"})`;
    case "document": {
      const sharing = s.place === "library" ? (s.sharing.kind === "private" ? "private" : `shared${s.sharing.people ? ", people in it" : ""}${s.sharing.kept ? ", kept" : ""}`) : null;
      return `document ${s.doc} (${[s.place, s.saves, sharing].filter(Boolean).join(", ")})`;
    }
    case "join":
      return `join (${s.step})`;
    case "joinClosed":
      return `joinClosed (${s.why})`;
    case "guestDocument":
      return `guestDocument (${s.role}${s.ended ? ", ended" : ""})`;
    default:
      return s.kind;
  }
}

/** What is beside and on top of the screen: panels, windows (the last on
 *  top) and the open menu. "" when there is nothing. */
function overWords(l: Layout): string {
  const s = l.screen;
  const files = s.kind === "document" && s.place !== "outside" && s.files ? "files" : null;
  const left = s.kind === "document" && s.place !== "outside" && s.place !== "linked" && s.left ? `left ${s.left.kind}` : null;
  const right = (s.kind === "document" || s.kind === "guestDocument") && s.right ? `right ${s.right.kind}` : null;
  const windows = l.windows.length ? `windows ${l.windows.map((w) => (w.kind === "settings" ? `settings (${w.section})` : w.kind === "confirm" ? `confirm (${w.about})` : w.kind)).join(" › ")}` : null;
  const menu = l.menu ? `menu ${l.menu.kind}` : null;
  return [files, left, right, windows, menu].filter(Boolean).join(" · ");
}

/** A layout in words: "document notes.md (library, saved, private) · right citations". */
export function describeLayout(l: Layout): string {
  const over = overWords(l);
  return `${l.kind === "guest" ? "guest: " : ""}${screenWords(l)}${over ? ` · ${over}` : ""}`;
}

/** An event in words: its kind, and the one fact that tells it from
 *  others of its kind. */
export function describeEvent(e: LayoutEvent): string {
  switch (e.kind) {
    case "openDocument":
    case "documentCreated":
      return `${e.kind} ${e.doc} (${e.place})`;
    case "back":
    case "chooseTab":
      return `${e.kind} ${tabName(e.tab)}`;
    case "openPanel":
      return `openPanel ${e.panel.kind}`;
    case "closePanel":
      return `closePanel ${e.side}`;
    case "openWindow":
      return `openWindow ${e.which.kind}`;
    case "openMenu":
      return `openMenu ${e.menu.kind}`;
    case "answer":
      return `answer ${e.yes ? "yes" : "no"}`;
    case "showSettingsSection":
      return `showSettingsSection ${e.section}`;
    default:
      return e.kind;
  }
}

// -------------------------------------------------------------- what's next

const ALL: FolderTab = { kind: "all" };
const DOC = docId("example.md");
const WINDOWS: Openable[] = [
  { kind: "settings", section: settingsSection("general") },
  { kind: "confirm", about: "emptyTrash" },
  ...(["licences", "report", "admin", "memberKey", "syncLocation", "templates", "welcome", "export", "share", "cite", "wordCount", "wholeDocument", "figure", "diagram", "image", "conflicts", "decision", "attachmentName"] as const).map((kind) => ({ kind })),
];
const MENUS: Menu[] = [...(["sort", "import", "more", "mode", "pageLayout", "drawing", "claude", "attachment", "documentName", "context", "member"] as const).map((kind) => ({ kind })), { kind: "documentCard", doc: DOC }];

/** One of each kind of event, and of each variant of a kind that the
 *  machine tells apart: [the variant's name, the event]. */
const TRIED: [string, LayoutEvent][] = [
  // What a person does.
  ...(["library", "template", "linked", "outside"] as const).map((place): [string, LayoutEvent] => [place, { kind: "openDocument", doc: DOC, place }]),
  ["", { kind: "openGuide" }],
  ["document", { kind: "newDocument", template: false }],
  ["template", { kind: "newDocument", template: true }],
  ["", { kind: "back", tab: ALL }],
  ...(["all", "new", "other"] as const).map((kind): [string, LayoutEvent] => [kind, { kind: "chooseTab", tab: { kind } }]),
  ["", { kind: "showTrash" }],
  ["", { kind: "showDocuments" }],
  ...(["files", "attachments", "citations", "history"] as const).map((kind): [string, LayoutEvent] => [kind, { kind: "openPanel", panel: { kind } }]),
  ["files", { kind: "closePanel", side: "files" }],
  ["left", { kind: "closePanel", side: "left" }],
  ["right", { kind: "closePanel", side: "right" }],
  ...WINDOWS.map((which): [string, LayoutEvent] => [which.kind, { kind: "openWindow", which }]),
  ["", { kind: "closeWindow" }],
  ["", { kind: "escape" }],
  ["yes", { kind: "answer", yes: true }],
  ["no", { kind: "answer", yes: false }],
  ...MENUS.map((menu): [string, LayoutEvent] => [menu.kind, { kind: "openMenu", menu }]),
  ["", { kind: "closeMenu" }],
  ["", { kind: "trashDocument", tab: ALL }],
  ["", { kind: "stopSharing" }],
  ["", { kind: "submitName" }],
  ["", { kind: "closeRequested" }],
  // From outside.
  ["", { kind: "documentCreated", doc: DOC, place: "library" }],
  ["", { kind: "createFailed", tab: ALL }],
  ["", { kind: "openFailed", tab: ALL }],
  ["", { kind: "libraryMoved", tab: ALL }],
  ["", { kind: "sharingStarted", kept: false }],
  ["", { kind: "sharingEnded" }],
  ["someone joined", { kind: "peopleChanged", present: true }],
  ["everyone left", { kind: "peopleChanged", present: false }],
  ["", { kind: "saveFailed" }],
  ["", { kind: "saveSucceeded" }],
  ["", { kind: "fileGone" }],
  ["", { kind: "fileKeptHere" }],
  ["", { kind: "closingSlow" }],
  ["", { kind: "closingSaveFailed" }],
  ["", { kind: "closingDone" }],
  ["", { kind: "otherFilesEmptied" }],
  ["", { kind: "joinInfoLoaded" }],
  ...(["linkDead", "notShared", "full"] as const).map((why): [string, LayoutEvent] => [why, { kind: "joinRefused", why }]),
  ["", { kind: "codeIssued" }],
  ...(["edit", "suggest", "view"] as const).map((role): [string, LayoutEvent] => [role, { kind: "admitted", role }]),
  ["", { kind: "removedFromDocument" }],
];

/** An event that leads on from a layout. */
export interface Next {
  /** The event's kind. */
  event: string;
  /** Which of its kind ("citations" for openPanel); "" for a kind with one. */
  variant: string;
  /** The layout it gives. */
  to: string;
  /** What it changes: the new screen, or on the same screen what is then
   *  beside and on top of it. */
  change: string;
}

/** Every event that would change `l`, in the order events.ts lists them:
 *  what a person does, then what comes from outside. */
export function nextFrom(l: Layout): Next[] {
  const out: Next[] = [];
  for (const [variant, event] of TRIED) {
    let to: Layout;
    try {
      to = step(l, event);
    } catch {
      continue;
    }
    if (to === l) continue;
    const same = screenWords(to) === screenWords(l);
    out.push({ event: event.kind, variant, to: describeLayout(to), change: same ? overWords(to) || "nothing beside or over it" : describeLayout(to) });
  }
  return out;
}
