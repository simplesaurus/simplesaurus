// What a layout wants shown in it.
//
// A layout is only a frame. `needs` lists the content that fills it: this
// document's text, the list of documents, a file's history. The content
// layer compares the list with what it already has, starts what is
// missing, and keeps a result only while the layout on screen still asks
// for it.
//
// Each piece of content has a key. `keyOf` turns a key into a string that
// is the same for the same content, so two keys can be compared and a key
// can name a slot in a map.

import type { DocId, SettingsSection, SourceId } from "./kinds";
import type { GuestLayout, Layout, LibraryLayout, RightPanel, Window } from "./layout";

export type ContentKey =
  /** Every document in the library, as the home page lists them. */
  | { kind: "documentList" }
  | { kind: "templateList" }
  | { kind: "folderList" }
  /** The folders kept on this computer, which the tabs mark as unsynced. */
  | { kind: "keptFolders" }
  /** The files outside the library that were opened with the app. */
  | { kind: "otherFiles" }
  | { kind: "trashList" }
  /** Where the library and each folder sync: the tabs show a cloud. */
  | { kind: "syncLocations" }
  | { kind: "documentText"; doc: DocId }
  /** Whether this document is kept on this computer ("Not synced"). */
  | { kind: "keptMark"; doc: DocId }
  /** The built-in documentation's text. */
  | { kind: "guideText" }
  /** The shared document a guest is in, which arrives from the host. */
  | { kind: "sharedDocument" }
  /** What a share link is for: the title and the guest's role. */
  | { kind: "joinInfo" }
  | { kind: "history"; doc: DocId }
  | { kind: "attachments"; doc: DocId }
  | { kind: "source"; source: SourceId }
  | { kind: "settingsSection"; section: SettingsSection }
  | { kind: "licences" }
  | { kind: "problemReport" }
  | { kind: "adminOverview" };

/** A key as a string: equal for the same content, different otherwise. */
export function keyOf(k: ContentKey): string {
  switch (k.kind) {
    case "documentList":
    case "templateList":
    case "folderList":
    case "keptFolders":
    case "otherFiles":
    case "trashList":
    case "syncLocations":
    case "guideText":
    case "sharedDocument":
    case "joinInfo":
    case "licences":
    case "problemReport":
    case "adminOverview":
      return k.kind;
    case "documentText":
    case "keptMark":
    case "history":
    case "attachments":
      return `${k.kind}:${k.doc}`;
    case "source":
      return `${k.kind}:${k.source}`;
    case "settingsSection":
      return `${k.kind}:${k.section}`;
    default: {
      const never: never = k;
      return never;
    }
  }
}

/** The content `layout` wants, each key once. */
export function needs(layout: Layout): ContentKey[] {
  const wanted = layout.kind === "library" ? [...screenNeeds(layout), ...layout.windows.flatMap(windowNeeds)] : guestNeeds(layout);
  const seen = new Set<string>();
  return wanted.filter((k) => {
    const key = keyOf(k);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function rightPanelNeeds(doc: DocId, right: RightPanel | null): ContentKey[] {
  if (right === null) return [];
  switch (right.kind) {
    case "citations":
      // The list is read from the document's own text.
      return [];
    case "history":
      return [{ kind: "history", doc }];
    case "source":
      return [{ kind: "source", source: right.source }];
    case "addon":
      // The add-on draws it, from its own folder.
      return [];
    default: {
      const never: never = right;
      return never;
    }
  }
}

/** What the files tree is made from (and the linked folders: linked.ts). */
const treeNeeds: ContentKey[] = [{ kind: "documentList" }, { kind: "folderList" }, { kind: "keptFolders" }, { kind: "syncLocations" }];

function screenNeeds(layout: LibraryLayout): ContentKey[] {
  const screen = layout.screen;
  switch (screen.kind) {
    case "home":
      // The trash takes the place of the list of documents; the strip of
      // templates above it stays.
      if (screen.showing === "trash") return [{ kind: "templateList" }, { kind: "trashList" }];
      return [{ kind: "documentList" }, { kind: "templateList" }, { kind: "folderList" }, { kind: "keptFolders" }, { kind: "otherFiles" }, { kind: "trashList" }, { kind: "syncLocations" }];
    case "creating":
      // Its file doesn't exist yet, so there is nothing to ask for.
      return [];
    case "guide":
      return [{ kind: "guideText" }];
    case "closed":
      return [];
    case "document": {
      const text: ContentKey = { kind: "documentText", doc: screen.doc };
      switch (screen.place) {
        case "library":
        case "template":
          return [
            text,
            { kind: "keptMark", doc: screen.doc },
            ...(screen.left === null ? [] : [{ kind: "attachments", doc: screen.doc } as const]),
            // The tree is made from the library's lists, as the home page is.
            ...(screen.files === null ? [] : treeNeeds),
            ...rightPanelNeeds(screen.doc, screen.right),
          ];
        case "linked":
          return [text, ...(screen.files === null ? [] : treeNeeds), ...rightPanelNeeds(screen.doc, screen.right)];
        case "outside":
          return [text, ...rightPanelNeeds(screen.doc, screen.right)];
        default: {
          const never: never = screen;
          return never;
        }
      }
    }
    default: {
      const never: never = screen;
      return never;
    }
  }
}

function windowNeeds(w: Window): ContentKey[] {
  switch (w.kind) {
    case "settings":
      return [{ kind: "settingsSection", section: w.section }];
    case "licences":
      return [{ kind: "licences" }];
    case "report":
      return [{ kind: "problemReport" }];
    case "admin":
      return [{ kind: "adminOverview" }];
    case "templates":
      return [{ kind: "templateList" }];
    // These are made from what is already on screen, or ask for nothing.
    case "welcome":
    case "memberKey":
    case "syncLocation":
    case "decision":
    case "export":
    case "share":
    case "cite":
    case "wordCount":
    case "wholeDocument":
    case "figure":
    case "diagram":
    case "image":
    case "conflicts":
    case "attachmentName":
    case "confirm":
    case "peoplePresent":
    case "unsaved":
    case "closing":
      return [];
    default: {
      const never: never = w;
      return never;
    }
  }
}

function guestNeeds(layout: GuestLayout): ContentKey[] {
  const screen = layout.screen;
  switch (screen.kind) {
    case "join":
      return screen.step === "loading" ? [{ kind: "joinInfo" }] : [];
    case "joinClosed":
      return [];
    case "guestDocument":
      return [{ kind: "sharedDocument" }, ...(screen.right?.kind === "source" ? [{ kind: "source", source: screen.right.source } as const] : [])];
    default: {
      const never: never = screen;
      return never;
    }
  }
}
