// The layout: one value that says which frame is on screen.
//
// A frame is everything that appears the moment something is pressed: the
// screen, the panels beside a document, the windows on top and an open
// menu. What fills the frame (a document's text, the list of documents)
// is content, and content is kept elsewhere. Scroll position, the text in
// a field, hover and focus stay in the page and are never part of this.
//
// Every part is a union with a `kind`, and each kind carries only the
// fields that make sense for it. That way a layout that makes no sense
// can't be written: a guest in a browser has no home page, only a document
// has panels, and only a library document can be shared.
//
// A layout also carries the few facts that decide the next frame, such as
// whether people are in a shared document. Those facts arrive as events
// (events.ts), so step.ts never has to look anything up.

import type { DocId, FolderPath, SettingsSection, SourceId } from "./kinds";

// ----------------------------------------------------------------- screens

/** The folder tab chosen on the home page. "new" holds documents in no
 *  folder yet, and "other" holds files outside the library. */
export type FolderTab = { kind: "all" } | { kind: "new" } | { kind: "other" } | { kind: "folder"; path: FolderPath };

/** The home page. It shows the documents under the chosen tab, or the
 *  trash in their place. */
export type HomeScreen = { kind: "home"; tab: FolderTab; showing: "documents" | "trash" };

/** A new document's screen, shown while its file is being made. */
export type CreatingScreen = { kind: "creating"; template: boolean };

/** The built-in documentation. It is read only and has no panels. */
export type GuideScreen = { kind: "guide" };

/** The app's window has gone: its work was saved and it closed. Nothing
 *  leads on from here. */
export type ClosedScreen = { kind: "closed" };

/** Whether the open document's changes are reaching its file. A save that
 *  failed is tried again, and carries on after the document is left.
 *  "fileGone" means the file was renamed, moved or deleted outside the app:
 *  a bar above the document says so, and nothing can be saved until the
 *  person asks, so leaving it asks first. */
export type Saves = "saved" | "failed" | "fileGone";

/** Whether this document is shared on the network from this computer.
 *  `people` says whether anyone else is in it now. A `kept` document stays
 *  open for the others when this app leaves it. */
export type Sharing = { kind: "private" } | { kind: "hosting"; people: boolean; kept: boolean };

/** The panel in a document's "left" slot. (Each slot is drawn on the side
 *  Settings → Editor → Side panels gives it: side-panel.ts.) */
export type LeftPanel = { kind: "attachments" };

/** The library's files as a tree (file-tree.ts), in a slot of its own, so
 *  it stays open beside attachments and from one document to the next. */
export type FilesPanel = { kind: "files" };

/** The panel in a document's "right" slot. `addon`: the page an add-on
 *  draws (addons/panel.ts), by the add-on's id. */
export type RightPanel = { kind: "citations" } | { kind: "history" } | { kind: "source"; source: SourceId } | { kind: "addon"; addon: string };

/** A panel that needs no library: these are the ones a file outside the
 *  library, and a guest, can open. */
export type PlainRightPanel = Exclude<RightPanel, { kind: "history" }>;

/** A guest's panels: add-ons run on the host's computer, not in a guest's browser. */
export type GuestRightPanel = Exclude<PlainRightPanel, { kind: "addon" }>;

/** Where a document lives. A template is a library document that can't be
 *  shared. A file outside the library has no history and no attachments; one
 *  in a linked folder (linked.ts) shows in the files tree. */
export type Place = "library" | "template" | "linked" | "outside";

/** An open document of the person's own. */
export type DocumentScreen =
  | { kind: "document"; place: "library"; doc: DocId; saves: Saves; sharing: Sharing; files: FilesPanel | null; left: LeftPanel | null; right: RightPanel | null }
  | { kind: "document"; place: "template"; doc: DocId; saves: Saves; files: FilesPanel | null; left: LeftPanel | null; right: RightPanel | null }
  | { kind: "document"; place: "linked"; doc: DocId; saves: Saves; files: FilesPanel | null; right: PlainRightPanel | null }
  | { kind: "document"; place: "outside"; doc: DocId; saves: Saves; right: PlainRightPanel | null };

export type LibraryScreen = HomeScreen | CreatingScreen | GuideScreen | DocumentScreen | ClosedScreen;

/** A guest's first screen, in a browser that opened a share link. The page
 *  loads what the link is for, asks for a name, connects, and may show a
 *  code to tell the host. */
export type JoinScreen = { kind: "join"; step: "loading" | "name" | "connecting" | "code" };

/** Why a share link let nobody in. */
export type JoinRefusal = "linkDead" | "notShared" | "full";

/** The message a guest sees when the link can't be used. Nothing leads on
 *  from here: the guest needs a new link from the host. */
export type JoinClosedScreen = { kind: "joinClosed"; why: JoinRefusal };

/** What a guest may do in the shared document. */
export type GuestRole = "edit" | "suggest" | "view";

/** The shared document, as a guest sees it. `ended` means the host stopped
 *  sharing or removed the guest: the text stays on screen, read only. */
export type GuestDocumentScreen = { kind: "guestDocument"; role: GuestRole; right: GuestRightPanel | null; ended: boolean };

export type GuestScreen = JoinScreen | JoinClosedScreen | GuestDocumentScreen;

// ----------------------------------------------------------------- windows

/** Somewhere a person asked to go while a document was open. */
export type Destination = { kind: "home"; tab: FolderTab } | { kind: "document"; doc: DocId; place: Place } | { kind: "guide" };

/** Closing the app's window. */
export type ClosesApp = { kind: "closeApp" };

/** What a person asked for that would cut off the people in a shared
 *  document. Going somewhere else, moving the document to the trash and
 *  closing the app all close it; stopping sharing keeps it open. */
export type EndsSharing = Destination | ClosesApp | { kind: "trashDocument"; tab: FolderTab } | { kind: "stopSharing" };

/** A yes-or-no question with nothing to remember but its subject. */
export type ConfirmTopic =
  | "deleteFolder"
  | "emptyTrash"
  | "deleteForGood"
  /** Moving or trashing something in the organisation's folder, which
   *  changes it for everyone there. */
  | "changeForEveryone"
  | "removeSource"
  | "removeAttachment"
  /** Sending a public copy of a link, or of every source, to the Internet Archive. */
  | "archiveLink"
  | "archiveAll"
  /** Leaving a part empty while resolving a clash. */
  | "removeConflictPart"
  | "disconnectOrganisation"
  | "deleteModel"
  /** What an add-on's location asks before it changes the other side. */
  | "sendToLocation"
  /** Restarting to update while something still isn't saved. */
  | "restartUnsaved"
  /** The server's administration: a member's key removed, a member
   *  removed, a live document closed for everyone. */
  | "removeKey"
  | "removeMember"
  | "moveMember"
  | "closeForEveryone"
  /** Turning on an add-on: a program that will run on this computer. */
  | "turnOnAddon"
  | "installAddon"
  | "removeAddon";

/** A window on top of the screen. Three of them are questions.
 *  "peoplePresent" is "people are still in this document": it remembers
 *  what was asked for, and yes carries on with it. "unsaved" is "this
 *  document isn't saved": yes goes ahead without the changes. It is asked
 *  only where saving can't carry on afterwards: the document's file has
 *  gone, or the app is closing.
 *
 *  "closing" is the notice that covers the app once the person has asked
 *  to close it: "Saving your work before closing…", and after a few
 *  seconds a line that it is still saving. */
export type Window =
  | { kind: "settings"; section: SettingsSection }
  | { kind: "licences" }
  | { kind: "report" }
  | { kind: "admin" }
  /** A member's access key, shown once from the administration. Like the
   *  welcome it has no way out but its own button. */
  | { kind: "memberKey" }
  /** Where a folder syncs: from its tab's menu, or from Settings. */
  | { kind: "syncLocation" }
  | { kind: "templates" }
  | { kind: "welcome" }
  | { kind: "export" }
  | { kind: "share" }
  | { kind: "cite" }
  | { kind: "wordCount" }
  /** Ctrl+A in a document: copy, delete or select all of it. */
  | { kind: "wholeDocument" }
  | { kind: "figure" }
  | { kind: "diagram" }
  | { kind: "image" }
  | { kind: "conflicts" }
  /** "Choose this option?" for a decision in the document. */
  | { kind: "decision" }
  | { kind: "attachmentName" }
  | { kind: "confirm"; about: ConfirmTopic }
  | { kind: "peoplePresent"; then: EndsSharing }
  | { kind: "unsaved"; then: Destination | ClosesApp }
  | { kind: "closing"; says: "saving" | "stillSaving" };

/** The windows a guest can have. A guest has no Settings and no library,
 *  and is never asked about leaving. */
export type GuestWindow = Extract<Window, { kind: "export" | "cite" | "wordCount" | "wholeDocument" | "figure" | "diagram" | "image" | "decision" | "confirm" }>;

// ------------------------------------------------------------------- menus

/** An open menu. Only one is open at a time. Each belongs to the screen,
 *  but for "member", which is a member's menu in the administration window. */
export type Menu =
  | { kind: "sort" }
  | { kind: "import" }
  /** The desk's "New": a document, from a template or not, or an import. */
  | { kind: "new" }
  | { kind: "documentCard"; doc: DocId }
  | { kind: "moveTo"; doc: DocId }
  | { kind: "templateCard"; doc: DocId }
  | { kind: "folder"; path: FolderPath }
  | { kind: "more" }
  | { kind: "mode" }
  | { kind: "pageLayout" }
  /** What to make by hand: the bar's Drawing button. */
  | { kind: "drawing" }
  | { kind: "claude" }
  | { kind: "attachment" }
  /** A document's or a folder's menu in the files tree. */
  | { kind: "fileTree" }
  /** The same menu, from the open document's name in its bar. */
  | { kind: "documentName" }
  | { kind: "context" }
  | { kind: "member" };

/** The menus a guest can open: the ones in a document's bar and its text. */
export type GuestMenu = Extract<Menu, { kind: "more" | "mode" | "pageLayout" | "drawing" | "context" }>;

// ------------------------------------------------------------------ layout

/** The app's own window, with the person's library. `windows` is a stack:
 *  the last one is on top. */
export type LibraryLayout = { kind: "library"; screen: LibraryScreen; windows: readonly Window[]; menu: Menu | null };

/** A browser that opened a share link. */
export type GuestLayout = { kind: "guest"; screen: GuestScreen; windows: readonly GuestWindow[]; menu: GuestMenu | null };

export type Layout = LibraryLayout | GuestLayout;

/** The layout the app starts in: the home page on the tab chosen last time. */
export const initialLayout = (tab: FolderTab): LibraryLayout => ({ kind: "library", screen: { kind: "home", tab, showing: "documents" }, windows: [], menu: null });

/** The layout a browser starts in after opening a share link. */
export const initialGuestLayout = (): GuestLayout => ({ kind: "guest", screen: { kind: "join", step: "loading" }, windows: [], menu: null });
