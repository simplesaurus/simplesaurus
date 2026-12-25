// The layout machine: one function that takes the layout on screen and an
// event, and gives back the next layout.
//
// It answers at once because it only works out a value. It never waits,
// never reads the page or the disk, and never calls the native app. A test
// (tests/layout.test.ts) reads this folder's imports and fails if that
// changes.
//
// A question that has to be answered before leaving a document is a
// layout of its own. Back in a shared document with people in it gives
// the same document with a "people are still here" question on top. Yes
// carries on to the home page, and no takes the question away again.
//
// Leaving a document never waits for its save. A save that failed carries
// on being tried after the document has gone from the screen, so nothing
// is asked. The two cases where a save can't carry on do ask: the
// document's file has gone, and the app is closing.
//
// Closing the app shows a notice at once, in place of any window that was
// open. While it shows, nothing a person does changes the layout. It ends when the work
// is done (the window goes), or when a save fails (a question shows in its
// place, and staying takes both away).
//
// Every `switch` over a `kind` ends in a line that only compiles when
// every kind has a case. Adding a kind of event, window or menu then
// lists each place that has to decide what it means.
//
// Rules this file keeps, which the test checks on every layout it can reach:
//   - A menu is open only while no window is on top, but for a member's
//     menu, which belongs to the window of the administration.
//   - A question about leaving, and the closing notice, take the place of
//     any other window on the screen.
//   - A window opens when nothing is on top, or from inside the window it
//     belongs to (the licences from Settings, say).
//   - Going to another screen closes every window, panel and menu.

import type { LayoutEvent, Openable } from "./events";
import { folderPath, type FolderPath } from "./kinds";
import type {
  ClosesApp,
  ConfirmTopic,
  Destination,
  DocumentScreen,
  EndsSharing,
  FilesPanel,
  FolderTab,
  GuestLayout,
  GuestMenu,
  GuestScreen,
  GuestWindow,
  Layout,
  LeftPanel,
  LibraryLayout,
  LibraryScreen,
  Menu,
  Place,
  RightPanel,
  Window,
} from "./layout";

/** The layout after `event` happens in `layout`. An event that means
 *  nothing here gives back the same layout. */
export function step(layout: Layout, event: LayoutEvent): Layout {
  switch (layout.kind) {
    case "library":
      return stepLibrary(layout, event);
    case "guest":
      return stepGuest(layout, event);
    default: {
      const never: never = layout;
      return never;
    }
  }
}

// ------------------------------------------------------------ small pieces

const topOf = <W>(windows: readonly W[]): W | null => windows[windows.length - 1] ?? null;

const sameTab = (a: FolderTab, b: FolderTab) => a.kind === b.kind && (a.kind !== "folder" || (b.kind === "folder" && a.path === b.path));

const samePanel = (a: FilesPanel | LeftPanel | RightPanel | null, b: FilesPanel | LeftPanel | RightPanel) =>
  a !== null &&
  a.kind === b.kind &&
  (a.kind !== "source" || (b.kind === "source" && a.source === b.source)) &&
  (a.kind !== "addon" || (b.kind === "addon" && a.addon === b.addon));

/** Is folder `path` the folder `parent`, or somewhere inside it? */
const isWithin = (path: FolderPath, parent: FolderPath) => path === parent || path.startsWith(`${parent}/`);

/** One of the two questions that must be answered before anything else. */
const asksAboutLeaving = (w: Window | null) => w !== null && (w.kind === "peoplePresent" || w.kind === "unsaved");

/** A screen by itself: no window, no menu. */
const show = (screen: LibraryScreen): LibraryLayout => ({ kind: "library", screen, windows: [], menu: null });

const home = (tab: FolderTab): LibraryScreen => ({ kind: "home", tab, showing: "documents" });

/** A document as it first opens: saved, private, with no panels but the
 *  files tree, which stays open from the document before (`files`). */
function opened(doc: Destination & { kind: "document" }, files: FilesPanel | null): DocumentScreen {
  const place: Place = doc.place;
  switch (place) {
    case "library":
      return { kind: "document", place, doc: doc.doc, saves: "saved", sharing: { kind: "private" }, files, left: null, right: null };
    case "template":
      return { kind: "document", place, doc: doc.doc, saves: "saved", files, left: null, right: null };
    case "linked":
      return { kind: "document", place, doc: doc.doc, saves: "saved", files, right: null };
    case "outside":
      return { kind: "document", place, doc: doc.doc, saves: "saved", right: null };
    default: {
      const never: never = place;
      return never;
    }
  }
}

/** The files tree open on `screen`, if any. The same value is carried to
 *  the next document, so the tree drawn for it stays. */
const filesOf = (screen: LibraryScreen): FilesPanel | null => (screen.kind === "document" && screen.place !== "outside" ? screen.files : null);

/** The layout on arriving at `to` from `from`. */
function arrive(to: Destination, from: LibraryScreen): LibraryLayout {
  switch (to.kind) {
    case "home":
      return show(home(to.tab));
    case "document":
      return show(opened(to, filesOf(from)));
    case "guide":
      return show({ kind: "guide" });
    default: {
      const never: never = to;
      return never;
    }
  }
}

const withoutTop = (l: LibraryLayout): LibraryLayout => ({ ...l, windows: l.windows.slice(0, -1) });
const guestWithoutTop = (l: GuestLayout): GuestLayout => ({ ...l, windows: l.windows.slice(0, -1) });

/** Would this cut people off from a shared document? Leaving a kept
 *  document doesn't, because it stays open for them. Stopping always does. */
function cutsPeopleOff(screen: LibraryScreen, stopping: boolean): boolean {
  if (screen.kind !== "document" || screen.place !== "library" || screen.sharing.kind !== "hosting") return false;
  return screen.sharing.people && (stopping || !screen.sharing.kept);
}

/** Can this screen's changes never be saved, because the document's file
 *  has gone? A save that only failed is tried again, so it doesn't count. */
const cannotSave = (screen: LibraryScreen) => screen.kind === "document" && screen.saves === "fileGone";

/** Leave the screen for `to`, asking first where the person could lose
 *  something. People in a shared document are asked about first, and a
 *  document whose file has gone second. A question takes the place of any
 *  other window that was open. */
function leave(l: LibraryLayout, to: Destination): LibraryLayout {
  if (asksAboutLeaving(topOf(l.windows))) return l;
  if (cutsPeopleOff(l.screen, false)) return { ...l, windows: [{ kind: "peoplePresent", then: to }], menu: null };
  if (cannotSave(l.screen)) return { ...l, windows: [{ kind: "unsaved", then: to }], menu: null };
  return arrive(to, l.screen);
}

const closeApp: ClosesApp = { kind: "closeApp" };

/** Show the closing notice, in place of any window that was open. Where
 *  the document's file has gone, the save is known to fail, so its question
 *  shows with it. */
function closing(l: LibraryLayout): LibraryLayout {
  const notice: Window = { kind: "closing", says: "saving" };
  return { ...l, menu: null, windows: cannotSave(l.screen) ? [notice, { kind: "unsaved", then: closeApp }] : [notice] };
}

/** The top window gone. The question a failed save asks while the app is
 *  closing takes the closing notice away with it: the person is staying. */
function dismissed(l: LibraryLayout, top: Window): LibraryLayout {
  const staysOpen = top.kind === "unsaved" && top.then.kind === "closeApp";
  return { ...l, menu: null, windows: l.windows.slice(0, staysOpen ? -2 : -1) };
}

/** The layout while the closing notice is on top. It covers the app, so
 *  only the three things that can happen to closing move it. */
function stepClosing(l: LibraryLayout, top: Window & { kind: "closing" }, e: LayoutEvent): LibraryLayout {
  if (e.kind === "closingDone") return show({ kind: "closed" });
  if (e.kind === "closingSlow" && top.says === "saving") return { ...l, windows: [...l.windows.slice(0, -1), { kind: "closing", says: "stillSaving" }] };
  // Asked over any screen: the save that failed may be of a document that
  // was left, its saving carrying on behind the home page.
  if (e.kind === "closingSaveFailed") return { ...l, windows: [...l.windows, { kind: "unsaved", then: closeApp }] };
  return l;
}

/** The person said yes to "people are still here": carry on with what
 *  they asked for. */
function carryOn(l: LibraryLayout, then: EndsSharing): LibraryLayout {
  const screen = l.screen;
  switch (then.kind) {
    case "stopSharing":
      // The document stays open, with the Share window still on top.
      if (screen.kind !== "document" || screen.place !== "library") return withoutTop(l);
      return { ...withoutTop(l), screen: { ...screen, sharing: { kind: "private" } } };
    case "trashDocument":
      // Nothing is asked about saving: the document is going to the trash.
      return arrive({ kind: "home", tab: then.tab }, screen);
    case "closeApp":
      // The notice takes the question's place.
      return closing(l);
    case "home":
    case "document":
    case "guide":
      // The second question, if the document's file has gone.
      if (cannotSave(screen)) return { ...l, windows: [...l.windows.slice(0, -1), { kind: "unsaved", then }] };
      return arrive(then, screen);
    default: {
      const never: never = then;
      return never;
    }
  }
}

// ------------------------------------------------ what may open, and where

/** Is this document the library's own, with its history and attachments? */
const inLibrary = (screen: DocumentScreen): screen is DocumentScreen & { place: "library" | "template" } => screen.place === "library" || screen.place === "template";

const filesOpen = (screen: LibraryScreen) => filesOf(screen) !== null;
const attachmentsOpen = (screen: LibraryScreen) => screen.kind === "document" && inLibrary(screen) && screen.left !== null;
const citationsOpen = (screen: LibraryScreen | GuestScreen) => (screen.kind === "document" || screen.kind === "guestDocument") && screen.right?.kind === "citations";

/** May a yes-or-no question about `about` be asked here? */
function confirmFits(screen: LibraryScreen, top: Window | null, about: ConfirmTopic): boolean {
  switch (about) {
    case "deleteFolder":
      return top === null && ((screen.kind === "home" && screen.showing === "documents") || filesOpen(screen));
    case "emptyTrash":
    case "deleteForGood":
      return top === null && screen.kind === "home" && screen.showing === "trash";
    case "changeForEveryone":
      return top === null && ((screen.kind === "home" && screen.showing === "documents") || filesOpen(screen));
    case "removeSource":
    case "archiveAll":
      return top === null && citationsOpen(screen);
    case "archiveLink":
      // From a link in the text, or from the figure window's source.
      return screen.kind === "document" && (top === null || top.kind === "figure");
    case "removeConflictPart":
      return top?.kind === "conflicts";
    case "removeKey":
    case "removeMember":
    case "moveMember":
    case "closeForEveryone":
      return top?.kind === "admin";
    case "removeAttachment":
      return top === null && attachmentsOpen(screen);
    case "disconnectOrganisation":
    case "deleteModel":
    case "turnOnAddon":
    case "installAddon":
    case "removeAddon":
      return top?.kind === "settings";
    case "restartUnsaved":
    // Sync now is in Settings; a new location syncs once its window has closed.
    case "sendToLocation":
      // The update is started from Settings, or from its notice.
      return top === null || top.kind === "settings";
    default: {
      const never: never = about;
      return never;
    }
  }
}

/** May `w` take the place of the windows open now? Not of a question or
 *  the closing notice, which wait for their answer, nor of the welcome or
 *  a member's key, which have no way out but their own buttons; not of a window of its own
 *  kind, which is already what was asked for; and a question never does,
 *  since it is asked from the window under it. */
function takesTheirPlace(open: readonly Window[], w: Window): boolean {
  if (open.length === 0 || w.kind === "confirm") return false;
  return open.every((o) => o.kind !== "confirm" && o.kind !== "peoplePresent" && o.kind !== "unsaved" && o.kind !== "closing" && o.kind !== "welcome" && o.kind !== "memberKey" && o.kind !== w.kind);
}

/** May window `w` open on this screen, with `top` the window on top now? */
function mayOpen(screen: LibraryScreen, top: Window | null, w: Openable): boolean {
  switch (w.kind) {
    case "settings":
      return top === null;
    case "licences":
      return top?.kind === "settings";
    case "admin":
      // A window of its own (from Settings, which closes for it, or the
      // organisation's folder tab).
      return top === null;
    case "report":
      // From Settings, or by itself after a crash, over whatever the app
      // opened with.
      return top?.kind === "settings" || top === null;
    case "memberKey":
      return top?.kind === "admin";
    case "syncLocation":
      // From Settings, a folder tab's menu, or a folder's menu in the files tree.
      return top?.kind === "settings" || (top === null && ((screen.kind === "home" && screen.showing === "documents") || (screen.kind === "document" && !!filesOf(screen))));
    case "templates":
    case "welcome":
      return top === null && screen.kind === "home";
    case "export":
    case "wordCount":
    case "wholeDocument":
      return top === null && (screen.kind === "document" || screen.kind === "guide");
    case "share":
      return top === null && screen.kind === "document" && screen.place === "library";
    case "cite":
    case "figure":
    case "diagram":
    case "image":
    case "conflicts":
    case "decision":
      return top === null && screen.kind === "document";
    case "attachmentName":
      return top === null && attachmentsOpen(screen);
    case "confirm":
      return confirmFits(screen, top, w.about);
    default: {
      const never: never = w;
      return never;
    }
  }
}

/** Is `menu` one of this screen's menus, with `top` the window on top? */
function menuFits(screen: LibraryScreen, top: Window | null, menu: Menu): boolean {
  if (menu.kind === "member") return top?.kind === "admin";
  if (top !== null) return false;
  switch (menu.kind) {
    case "sort":
    case "documentCard":
    case "moveTo":
    case "folder":
      return screen.kind === "home" && screen.showing === "documents";
    case "import":
    case "new":
    case "templateCard":
      return screen.kind === "home";
    case "more":
      return screen.kind === "document" || screen.kind === "guide";
    case "mode":
    case "pageLayout":
    case "drawing":
    case "context":
      return screen.kind === "document";
    case "claude":
    case "documentName":
      return screen.kind === "document" && screen.place !== "template";
    case "attachment":
      return attachmentsOpen(screen);
    case "fileTree":
      return filesOpen(screen);
    default: {
      const never: never = menu;
      return never;
    }
  }
}

/** The windows with no way out but their own buttons: Escape leaves them. */
const staysOnEscape = (w: Window) => w.kind === "welcome" || w.kind === "memberKey";

/** Open `panel` beside the document, in place of any panel on its side. */
function openPanel(l: LibraryLayout, panel: FilesPanel | LeftPanel | RightPanel): LibraryLayout {
  const screen = l.screen;
  if (screen.kind !== "document" || l.windows.length > 0) return l;
  switch (panel.kind) {
    case "files":
      if (screen.place === "outside" || samePanel(screen.files, panel)) return l;
      return { ...l, menu: null, screen: { ...screen, files: panel } };
    case "attachments":
      if (!inLibrary(screen) || samePanel(screen.left, panel)) return l;
      return { ...l, menu: null, screen: { ...screen, left: panel } };
    case "history":
      if (!inLibrary(screen) || samePanel(screen.right, panel)) return l;
      return { ...l, menu: null, screen: { ...screen, right: panel } };
    case "citations":
    case "source":
    case "addon":
      if (samePanel(screen.right, panel)) return l;
      return { ...l, menu: null, screen: { ...screen, right: panel } };
    default: {
      const never: never = panel;
      return never;
    }
  }
}

// ------------------------------------------------- the app's own window

function stepLibrary(l: LibraryLayout, e: LayoutEvent): Layout {
  const screen = l.screen;
  const top = topOf(l.windows);
  // The app's window has gone: nothing happens any more.
  if (screen.kind === "closed") return l;
  if (top?.kind === "closing") return stepClosing(l, top, e);
  switch (e.kind) {
    case "closeRequested":
      // A question about leaving is answered first.
      if (asksAboutLeaving(top)) return l;
      if (cutsPeopleOff(screen, false)) return { ...l, menu: null, windows: [{ kind: "peoplePresent", then: closeApp }] };
      return closing(l);
    // These three only mean something while the closing notice is on top.
    case "closingSlow":
    case "closingSaveFailed":
    case "closingDone":
      return l;
    case "openDocument":
    case "documentCreated":
      return leave(l, { kind: "document", doc: e.doc, place: e.place });
    case "openGuide":
      return leave(l, { kind: "guide" });
    case "newDocument":
      // From a document, the new file is made first and opens when it is
      // ready ("documentCreated"), so nothing changes yet.
      return screen.kind === "home" ? show({ kind: "creating", template: e.template }) : l;
    case "back":
    case "libraryMoved":
      return screen.kind === "home" ? l : leave(l, { kind: "home", tab: e.tab });
    case "createFailed":
      return screen.kind === "creating" ? show(home(e.tab)) : l;
    case "openFailed":
      return screen.kind === "document" ? show(home(e.tab)) : l;
    case "chooseTab":
      if (screen.kind !== "home" || screen.showing !== "documents" || top !== null || sameTab(screen.tab, e.tab)) return l;
      return { ...l, menu: null, screen: { ...screen, tab: e.tab } };
    case "showTrash":
      if (screen.kind !== "home" || screen.showing !== "documents" || top !== null) return l;
      return { ...l, menu: null, screen: { ...screen, showing: "trash" } };
    case "showDocuments":
      if (screen.kind !== "home" || screen.showing !== "trash" || top !== null) return l;
      return { ...l, menu: null, screen: { ...screen, showing: "documents" } };
    case "openPanel":
      return openPanel(l, e.panel);
    case "closePanel": {
      if (screen.kind !== "document" || top !== null) return l;
      if (e.side === "files") return screen.place !== "outside" && screen.files !== null ? { ...l, menu: null, screen: { ...screen, files: null } } : l;
      if (e.side === "left") return inLibrary(screen) && screen.left !== null ? { ...l, menu: null, screen: { ...screen, left: null } } : l;
      return screen.right !== null ? { ...l, menu: null, screen: { ...screen, right: null } } : l;
    }
    case "openWindow":
      if (mayOpen(screen, top, e.which)) return { ...l, windows: [...l.windows, e.which], menu: null };
      // A window that opens by itself, asked for by its shortcut while
      // others are open: they close and it opens, so two never sit one
      // on the other.
      return takesTheirPlace(l.windows, e.which) && mayOpen(screen, null, e.which) ? { ...l, windows: [e.which], menu: null } : l;
    case "closeWindow":
      return top === null ? l : dismissed(l, top);
    case "escape":
      // The menu first, then the window on top. The welcome has no way out
      // but its own buttons.
      if (l.menu !== null) return { ...l, menu: null };
      return top === null || staysOnEscape(top) ? l : dismissed(l, top);
    case "answer":
      if (top === null) return l;
      if (top.kind === "confirm") return { ...withoutTop(l), menu: null };
      if (top.kind === "unsaved") {
        if (!e.yes) return dismissed(l, top);
        // Closing anyway: the notice shows again until the rest is done.
        return top.then.kind === "closeApp" ? withoutTop(l) : arrive(top.then, l.screen);
      }
      if (top.kind === "peoplePresent") return e.yes ? carryOn(l, top.then) : withoutTop(l);
      return l;
    case "showSettingsSection":
      if (top?.kind !== "settings" || top.section === e.section) return l;
      return { ...l, windows: [...l.windows.slice(0, -1), { kind: "settings", section: e.section }] };
    case "openMenu":
      // A menu opened while another is open takes its place.
      return menuFits(screen, top, e.menu) ? { ...l, menu: e.menu } : l;
    case "closeMenu":
      return l.menu === null ? l : { ...l, menu: null };
    case "trashDocument":
      if (screen.kind !== "document" || !inLibrary(screen) || top !== null) return l;
      if (cutsPeopleOff(screen, false)) return { ...l, windows: [{ kind: "peoplePresent", then: { kind: "trashDocument", tab: e.tab } }], menu: null };
      return show(home(e.tab));
    case "stopSharing":
      if (top?.kind !== "share" || screen.kind !== "document" || screen.place !== "library" || screen.sharing.kind !== "hosting") return l;
      // Asked even for a kept document: stopping closes it for everyone.
      if (cutsPeopleOff(screen, true)) return { ...l, windows: [...l.windows, { kind: "peoplePresent", then: { kind: "stopSharing" } }] };
      return { ...l, screen: { ...screen, sharing: { kind: "private" } } };
    case "documentRenamed":
      return screen.kind === "document" && screen.doc !== e.to ? { ...l, screen: { ...screen, doc: e.to } } : l;
    case "sharingStarted":
      if (screen.kind !== "document" || screen.place !== "library" || screen.sharing.kind !== "private") return l;
      return { ...l, screen: { ...screen, sharing: { kind: "hosting", people: false, kept: e.kept } } };
    case "sharingEnded":
      if (screen.kind !== "document" || screen.place !== "library" || screen.sharing.kind !== "hosting") return l;
      return { ...l, screen: { ...screen, sharing: { kind: "private" } } };
    case "peopleChanged":
      if (screen.kind !== "document" || screen.place !== "library" || screen.sharing.kind !== "hosting" || screen.sharing.people === e.present) return l;
      return { ...l, screen: { ...screen, sharing: { ...screen.sharing, people: e.present } } };
    case "saveFailed":
      return screen.kind === "document" && screen.saves === "saved" ? { ...l, screen: { ...screen, saves: "failed" } } : l;
    case "saveSucceeded":
      return screen.kind === "document" && screen.saves === "failed" ? { ...l, screen: { ...screen, saves: "saved" } } : l;
    case "fileGone":
      return screen.kind === "document" && screen.saves !== "fileGone" ? { ...l, screen: { ...screen, saves: "fileGone" } } : l;
    case "fileKeptHere":
      return screen.kind === "document" && screen.saves === "fileGone" ? { ...l, screen: { ...screen, saves: "saved" } } : l;
    case "folderGone": {
      // The chosen folder went (or a folder it was in): the home page
      // shows the folder that one was in, or all files if it was in none.
      if (screen.kind !== "home" || screen.tab.kind !== "folder" || !isWithin(screen.tab.path, e.path)) return l;
      const cut = e.path.lastIndexOf("/");
      return { ...l, screen: { ...screen, tab: cut < 0 ? { kind: "all" } : { kind: "folder", path: folderPath(e.path.slice(0, cut)) } } };
    }
    case "folderRenamed": {
      // The chosen folder, or one inside it, follows the new name.
      if (screen.kind !== "home" || screen.tab.kind !== "folder" || !isWithin(screen.tab.path, e.from) || e.from === e.to) return l;
      const path = folderPath(e.to + screen.tab.path.slice(e.from.length));
      return { ...l, screen: { ...screen, tab: { kind: "folder", path } } };
    }
    case "otherFilesEmptied":
      return screen.kind === "home" && screen.tab.kind === "other" ? { ...l, screen: { ...screen, tab: { kind: "all" } } } : l;
    // What only happens to a guest.
    case "submitName":
    case "joinInfoLoaded":
    case "joinRefused":
    case "codeIssued":
    case "admitted":
    case "removedFromDocument":
      return l;
    default: {
      const never: never = e;
      return never;
    }
  }
}

// ------------------------------------------------------ a guest's browser

/** `w` as a guest's window, or null if a guest can't have it. */
function guestWindow(w: Openable): GuestWindow | null {
  switch (w.kind) {
    case "export":
    case "cite":
    case "wordCount":
    case "wholeDocument":
    case "figure":
    case "diagram":
    case "image":
    case "decision":
    case "confirm":
      return w;
    case "settings":
    case "licences":
    case "report":
    case "admin":
    case "memberKey":
    case "syncLocation":
    case "templates":
    case "welcome":
    case "share":
    case "conflicts":
    case "attachmentName":
      return null;
    default: {
      const never: never = w;
      return never;
    }
  }
}

/** `menu` as a guest's menu, or null if a guest can't have it. */
function guestMenu(menu: Menu): GuestMenu | null {
  switch (menu.kind) {
    case "more":
    case "mode":
    case "pageLayout":
    case "drawing":
    case "context":
      return menu;
    case "sort":
    case "import":
    case "new":
    case "documentCard":
    case "moveTo":
    case "templateCard":
    case "folder":
    case "claude":
    case "attachment":
    case "fileTree":
    case "documentName":
    case "member":
      return null;
    default: {
      const never: never = menu;
      return never;
    }
  }
}

/** May a guest open window `w` here? A guest who can only view, or whose
 *  document has ended, gets the windows that change nothing. */
function guestMayOpen(screen: GuestScreen, top: GuestWindow | null, w: GuestWindow): boolean {
  if (screen.kind !== "guestDocument") return false;
  const writes = screen.role !== "view" && !screen.ended;
  // A link can be archived from the figure window too; the rest open alone.
  if (w.kind === "confirm" && w.about === "archiveLink") return writes && (top === null || top.kind === "figure");
  if (top !== null) return false;
  switch (w.kind) {
    case "export":
    case "wordCount":
    case "wholeDocument":
      return true;
    case "cite":
    case "figure":
    case "diagram":
    case "image":
    case "decision":
      return writes;
    case "confirm":
      return writes && (w.about === "removeSource" || w.about === "archiveAll") && citationsOpen(screen);
    default: {
      const never: never = w;
      return never;
    }
  }
}

function guestMenuFits(screen: GuestScreen, menu: GuestMenu): boolean {
  if (screen.kind !== "guestDocument") return false;
  switch (menu.kind) {
    case "more":
    case "drawing":
    case "context":
      return true;
    case "mode":
    case "pageLayout":
      return screen.role === "edit";
    default: {
      const never: never = menu;
      return never;
    }
  }
}

function stepGuest(l: GuestLayout, e: LayoutEvent): Layout {
  const screen = l.screen;
  const top = topOf(l.windows);
  switch (e.kind) {
    case "joinInfoLoaded":
      return screen.kind === "join" && screen.step === "loading" ? { ...l, screen: { kind: "join", step: "name" } } : l;
    case "submitName":
      return screen.kind === "join" && screen.step === "name" ? { ...l, screen: { kind: "join", step: "connecting" } } : l;
    case "codeIssued":
      return screen.kind === "join" && screen.step === "connecting" ? { ...l, screen: { kind: "join", step: "code" } } : l;
    case "admitted":
      if (screen.kind !== "join" || (screen.step !== "connecting" && screen.step !== "code")) return l;
      return { ...l, screen: { kind: "guestDocument", role: e.role, right: null, ended: false } };
    case "joinRefused":
      return screen.kind === "join" ? { ...l, screen: { kind: "joinClosed", why: e.why } } : l;
    case "sharingEnded":
      if (screen.kind === "join") return { ...l, screen: { kind: "joinClosed", why: "notShared" } };
      return screen.kind === "guestDocument" && !screen.ended ? { ...l, screen: { ...screen, ended: true } } : l;
    case "removedFromDocument":
      return screen.kind === "guestDocument" && !screen.ended ? { ...l, screen: { ...screen, ended: true } } : l;
    case "openPanel": {
      const panel = e.panel;
      if (screen.kind !== "guestDocument" || top !== null || panel.kind === "attachments" || panel.kind === "files" || panel.kind === "history" || panel.kind === "addon" || samePanel(screen.right, panel)) return l;
      return { ...l, menu: null, screen: { ...screen, right: panel } };
    }
    case "closePanel":
      if (screen.kind !== "guestDocument" || top !== null || e.side !== "right" || screen.right === null) return l;
      return { ...l, menu: null, screen: { ...screen, right: null } };
    case "openWindow": {
      const w = guestWindow(e.which);
      if (w === null) return l;
      if (guestMayOpen(screen, top, w)) return { ...l, windows: [...l.windows, w], menu: null };
      // As in the app's own window: it takes the place of the open ones.
      return takesTheirPlace(l.windows, w) && guestMayOpen(screen, null, w) ? { ...l, windows: [w], menu: null } : l;
    }
    case "closeWindow":
      return top === null ? l : guestWithoutTop(l);
    case "escape":
      if (l.menu !== null) return { ...l, menu: null };
      return top === null ? l : guestWithoutTop(l);
    case "answer":
      return top?.kind === "confirm" ? guestWithoutTop(l) : l;
    case "openMenu": {
      const menu = guestMenu(e.menu);
      return menu !== null && top === null && guestMenuFits(screen, menu) ? { ...l, menu } : l;
    }
    case "closeMenu":
      return l.menu === null ? l : { ...l, menu: null };
    // What only happens in the app's own window: a guest has no library,
    // no Settings, and shares nothing.
    case "openDocument":
    case "documentCreated":
    case "openGuide":
    case "newDocument":
    case "back":
    case "libraryMoved":
    case "createFailed":
    case "openFailed":
    case "chooseTab":
    case "showTrash":
    case "showDocuments":
    case "showSettingsSection":
    case "trashDocument":
    case "stopSharing":
    case "closeRequested":
    case "closingSlow":
    case "closingSaveFailed":
    case "closingDone":
    case "documentRenamed":
    case "sharingStarted":
    case "peopleChanged":
    case "saveFailed":
    case "saveSucceeded":
    case "fileGone":
    case "fileKeptHere":
    case "folderGone":
    case "folderRenamed":
    case "otherFilesEmptied":
      return l;
    default: {
      const never: never = e;
      return never;
    }
  }
}
