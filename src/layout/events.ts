// Everything that can change the layout.
//
// The first group is what a person does: open a document, press Back,
// open a panel, answer a question. The second group comes from outside:
// a save failed, someone joined the shared document, the host let a
// guest in.
//
// An event carries every fact step.ts needs to work out the next layout.
// Events that can end on the home page carry the folder tab to show there.
// A document's layout has no tab in it, because the tab changes nothing
// about a document's frame. Whoever sends the event remembers the tab that
// was last chosen, as the home page does today.

import type { DocId, FolderPath, SettingsSection } from "./kinds";
import type { FilesPanel, FolderTab, GuestRole, JoinRefusal, LeftPanel, Menu, Place, RightPanel, Window } from "./layout";

/** A window that an event can open. The two questions about leaving a
 *  document and the closing notice are left out: only step.ts shows those. */
export type Openable = Exclude<Window, { kind: "peoplePresent" | "unsaved" | "closing" }>;

export type LayoutEvent =
  // ------------------------------------------------- what a person does
  /** A document's card, "Open" in a menu, a template to edit, or the
   *  `simplesaurus open` command. */
  | { kind: "openDocument"; doc: DocId; place: Place }
  /** The Docs button, the documentation's card, or F1. */
  | { kind: "openGuide" }
  /** A new document or template. Its screen shows while its file is made. */
  | { kind: "newDocument"; template: boolean }
  /** Back, the logo, or Ctrl+W: to the home page, on `tab`. */
  | { kind: "back"; tab: FolderTab }
  | { kind: "chooseTab"; tab: FolderTab }
  /** The bin at the bottom of the home page. */
  | { kind: "showTrash" }
  /** "← Documents" above the trash. */
  | { kind: "showDocuments" }
  | { kind: "openPanel"; panel: FilesPanel | LeftPanel | RightPanel }
  /** A slot's panel closed (its name says the slot, not where it is drawn). */
  | { kind: "closePanel"; side: "files" | "left" | "right" }
  | { kind: "openWindow"; which: Openable }
  /** The top window's own way out: its Close or Cancel button, or a click
   *  outside it. For a question this is the safe answer. */
  | { kind: "closeWindow" }
  | { kind: "escape" }
  /** The answer to the question on top. Yes is the choice that goes ahead. */
  | { kind: "answer"; yes: boolean }
  | { kind: "showSettingsSection"; section: SettingsSection }
  | { kind: "openMenu"; menu: Menu }
  /** A click outside the menu, or an item chosen that opens nothing. */
  | { kind: "closeMenu" }
  /** "Move to trash" in the open document's menu. */
  | { kind: "trashDocument"; tab: FolderTab }
  /** "Stop sharing" in the Share window. */
  | { kind: "stopSharing" }
  /** A guest pressed Join with a name typed. */
  | { kind: "submitName" }
  /** The person asked to close the app's window. */
  | { kind: "closeRequested" }

  // --------------------------------------------------------- from outside
  /** The new document's file exists now. */
  | { kind: "documentCreated"; doc: DocId; place: Place }
  | { kind: "createFailed"; tab: FolderTab }
  /** The document on screen couldn't be read. */
  | { kind: "openFailed"; tab: FolderTab }
  /** The library was pointed at another folder. */
  | { kind: "libraryMoved"; tab: FolderTab }
  /** The open document's file took a new name from its title. */
  | { kind: "documentRenamed"; to: DocId }
  | { kind: "sharingStarted"; kept: boolean }
  /** Sharing is over. For a guest, the host stopped it. */
  | { kind: "sharingEnded" }
  /** Someone joined the shared document, or the last person left it. */
  | { kind: "peopleChanged"; present: boolean }
  | { kind: "saveFailed" }
  | { kind: "saveSucceeded" }
  /** The open document's file was renamed, moved or deleted outside the app. */
  | { kind: "fileGone" }
  /** "Save it here again" worked: the document has a file once more. */
  | { kind: "fileKeptHere" }
  /** A folder was removed, with everything in it. */
  | { kind: "folderGone"; path: FolderPath }
  | { kind: "folderRenamed"; from: FolderPath; to: FolderPath }
  /** The app has been closing for six seconds and is still saving. */
  | { kind: "closingSlow" }
  /** A save failed while the app was closing. */
  | { kind: "closingSaveFailed" }
  /** Everything closing waits for is done: the saves, the last version in
   *  the history, and telling the people in a shared document. */
  | { kind: "closingDone" }
  /** The last file outside the library was taken off the list. */
  | { kind: "otherFilesEmptied" }
  /** A guest's link answered with the document's title and the guest's role. */
  | { kind: "joinInfoLoaded" }
  | { kind: "joinRefused"; why: JoinRefusal }
  /** The host wants a code: the guest's page shows one to read out. */
  | { kind: "codeIssued" }
  | { kind: "admitted"; role: GuestRole }
  /** The host removed this guest. */
  | { kind: "removedFromDocument" };
