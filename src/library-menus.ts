// The menu of a document and of a folder: one list, wherever it is opened
// from (a row of the files tree, the open document's name, a card or a folder
// tab on the home page),
// so the same things can be done to a document or a folder from either.
// What differs by place (how a name is edited, what is redrawn after, the
// layout's kind of menu) comes in a MenuPlace; the actions themselves are
// library-actions.ts's.

import type { Menu } from "./layout/layout";
import { showMenu, type MenuItem, toast } from "./ui";
import { settings } from "./settings";
import { agentName, agentToStart, runnableAgents } from "./ai-actions";
import { locationOf, openLocationDialog, shortAddress, type SyncLocation } from "./sync-locations";
import { folderMayGo, folderOfDoc } from "./file-tree-model";
import { copyPath, duplicateDocument, holdsShared, keepHere, moveDocument, moveFolder, saveAsTemplate, showInFileManager, startAgentHere, removeLocalFolder } from "./library-actions";
import { isLinked, linked, readLinked } from "./linked";

/** What the library holds that the menus need, as last read. */
export interface LibraryNow {
  folders: readonly string[];
  /** The folders kept on this computer (out of sync), each ending in "/". */
  kept: readonly string[];
  /** Where the library and its folders sync. */
  places: readonly SyncLocation[];
}

export interface MenuPlace {
  library: () => LibraryNow;
  /** The layout's menu that the Move to… list opens as. */
  submenu: Menu;
  /** Something changed: draw again. */
  changed: () => void;
  /** A sync location chosen, before the backend has answered. */
  syncPressed?: (folder: string, url: string | null) => void;
  open: (id: string) => void;
  newDocument: (folder: string) => void;
  newFolder: (parent: string) => void;
  /** The open document's id, if one is open beside the menu. */
  openId?: () => string | null;
  /** Show F2 and Delete beside Rename and Move to trash (the tree has those keys). */
  keys?: boolean;
}

/** The kept folder `path` is in, if any ("Work/" for "Work/2026"). */
export const keptIn = (kept: readonly string[], path: string) => kept.find((f) => `${path}/`.startsWith(f) || path.startsWith(f));

const KEEP = "Disable Cloud Sync";
const UNKEEP = "Enable Cloud Sync";
const KEEP_HINT = "Stays on this computer";

// Found out once, so the menus know at once whether there is an agent.
void runnableAgents();

function agentItem(at: { folder: string } | { doc: string }): MenuItem {
  const agent = agentToStart();
  return {
    label: "Start agent here",
    ...(agent ? { hint: `${agentName(agent)}, in a terminal` } : {}),
    disabled: settings.aiOff ? "AI is turned off in Settings" : agent === null ? "No agent with the Simplesaurus skill is set up (Settings → Agents)" : false,
    run: () => void startAgentHere(at),
  };
}

/** Every folder as a choice, indented by depth, after "Library" (the top). */
function folderChoices(folders: readonly string[], allowed: (folder: string) => boolean | string, go: (folder: string) => void): MenuItem[] {
  const no = (f: string) => {
    const ok = allowed(f);
    return ok === true ? false : ok || true;
  };
  return [
    { label: "Library (no folder)", disabled: no(""), run: () => go("") },
    ...(folders.length ? (["sep"] as const) : []),
    ...folders.map((f) => ({ label: `${" ".repeat(f.split("/").length - 1)}${f.split("/").pop()}`, disabled: no(f), run: () => go(f) })),
  ];
}

// In a linked folder (linked.ts) there is no history or trash to take
// anything back from, and its files are another program's to sync: they are
// opened, started and found here, and moved or deleted in the file manager.

const linkedDocumentMenu = (d: { id: string }, place: MenuPlace): MenuItem[] => [
  { label: "Open", disabled: place.openId?.() === d.id ? "It's open" : false, run: () => place.open(d.id) },
  { label: "New document here", run: () => place.newDocument(folderOfDoc(d.id)) },
  "sep",
  { label: "Copy path", run: () => copyPath(d.id) },
  { label: "Show in file manager", run: () => showInFileManager(d.id) },
];

const linkedFolderMenu = (f: string, place: MenuPlace, extra: MenuItem[] = []): MenuItem[] => [
  { label: "New document", run: () => place.newDocument(f) },
  { label: "New folder", run: () => place.newFolder(f) },
  ...(extra.length ? (["sep", ...extra] as MenuItem[]) : []),
  "sep",
  { label: "Copy path", run: () => copyPath(f) },
  { label: "Show in file manager", run: () => showInFileManager(f) },
  ...(linked().roots.includes(f) ? (["sep", removeItem(f)] as MenuItem[]) : []),
];

const removeItem = (f: string): MenuItem => ({ label: "Remove from Simplesaurus", hint: "Leaves files unchanged", run: () => void removeLocalFolder(f) });

/** A local folder that isn't there now. */
const missingFolderMenu = (f: string): MenuItem[] => [
  { label: "Look again", hint: "Not available now", run: () => void readLinked().then(() => linked().missing.includes(f) && toast(`${f} still isn't available. Is its drive connected?`)) },
  "sep",
  removeItem(f),
];

/** A document's menu. `rename` edits its name where it is shown; `trash`
 *  moves it to the trash (the open document by its own way), and so does
 *  `move`, if it is open; `saved` writes its changes to its file, before
 *  the file is copied. */
export function documentMenu(d: { id: string; title: string; kept: boolean }, at: HTMLElement | { x: number; y: number }, place: MenuPlace, own: { rename: () => void; renameBlocked?: string | false; trash: () => void; move?: (folder: string) => Promise<string | null>; saved?: () => Promise<unknown> }): MenuItem[] {
  if (isLinked(d.id)) return linkedDocumentMenu(d, place);
  const lib = place.library();
  const here = folderOfDoc(d.id);
  const isOpen = place.openId?.() === d.id;
  const inKept = keptIn(lib.kept, d.id);
  const move = own.move ?? ((folder: string) => moveDocument(d.id, folder, d.title));
  const saved = own.saved ?? (() => Promise.resolve());
  return [
    { label: "Open", disabled: isOpen ? "It's open" : false, run: () => place.open(d.id) },
    { label: "Rename", ...(place.keys ? { hint: "F2" } : {}), disabled: own.renameBlocked || false, run: own.rename },
    { label: "Duplicate", run: () => void saved().then(() => duplicateDocument(d.id)).then((made) => made && place.changed()) },
    {
      label: "Move to…",
      run: () =>
        showMenu(place.submenu, at, folderChoices(lib.folders, (f) => f !== here || "It's here", (f) => void move(f).then((to) => to && place.changed()))),
    },
    { label: "New document here", run: () => place.newDocument(here) },
    "sep",
    agentItem({ doc: d.id }),
    { label: "Copy path", run: () => copyPath(d.id) },
    { label: "Show in file manager", run: () => showInFileManager(d.id) },
    "sep",
    // Out of sync, or back in. One kept by its folder is the folder's to change.
    d.kept
      ? { label: UNKEEP, disabled: inKept ? `Cloud sync is disabled for its folder “${inKept.slice(0, -1)}”` : false, run: () => void keepHere(d.id, false, false).then((ok) => ok && place.changed()) }
      : { label: KEEP, hint: KEEP_HINT, run: () => void keepHere(d.id, false, true).then((ok) => ok && place.changed()) },
    { label: "Save as template", run: () => void saved().then(() => saveAsTemplate(d.id)).then((ok) => ok && place.changed()) },
    "sep",
    { label: "Move to trash", ...(place.keys ? { hint: "Delete" } : {}), danger: true, run: own.trash },
  ];
}

/** A folder's menu ("" is the library itself). `top` is the workspace's
 *  own row in the tree: it isn't renamed, moved or deleted from there.
 *  `extra` comes after New folder (the tree's workspace choices). */
export function folderMenu(
  f: string,
  at: HTMLElement | { x: number; y: number },
  place: MenuPlace,
  own: { rename: () => void; remove: () => void; removeBlocked?: string | false; top?: boolean; extra?: MenuItem[] },
): MenuItem[] {
  if (linked().missing.includes(f)) return missingFolderMenu(f);
  if (isLinked(f)) return linkedFolderMenu(f, place, own.extra);
  const lib = place.library();
  const fixed = f !== "" && holdsShared(f) ? "The organisation's folder is everyone's" : false;
  const changeable = f !== "" && !own.top;
  const kept = keptIn(lib.kept, f);
  const syncs = locationOf([...lib.places], f);
  return [
    { label: "New document", run: () => place.newDocument(f) },
    { label: "New folder", run: () => place.newFolder(f) },
    ...(own.extra?.length ? (["sep", ...own.extra] as MenuItem[]) : []),
    ...(changeable
      ? ([
          "sep",
          { label: "Rename", ...(place.keys ? { hint: "F2" } : {}), disabled: fixed, run: own.rename },
          {
            label: "Move to…",
            disabled: fixed,
            run: () =>
              showMenu(place.submenu, at, folderChoices(lib.folders, (into) => folderMayGo(f, into) || (into === f ? "It's this folder" : "It's here, or inside it"), (into) => void moveFolder(f, into).then((to) => to && place.changed()))),
          },
        ] as MenuItem[])
      : []),
    "sep",
    agentItem({ folder: f }),
    { label: "Copy path", run: () => copyPath(f) },
    { label: "Show in file manager", run: () => showInFileManager(f) },
    ...(f
      ? ([
          "sep",
          kept
            ? { label: UNKEEP, disabled: kept !== `${f}/` ? `Cloud sync is disabled for the folder “${kept.slice(0, -1)}” it is in` : false, run: () => void keepHere(f, true, false).then((ok) => ok && place.changed()) }
            : { label: KEEP, hint: KEEP_HINT, run: () => void keepHere(f, true, true).then((ok) => ok && place.changed()) },
          {
            label: "Sync location…",
            hint: syncs ? shortAddress(syncs.url) || "No address yet" : "The library's",
            disabled: syncs && syncs.folder !== f ? `It syncs with the location of the folder “${syncs.folder}” it is in` : false,
            run: () => openLocationDialog(f, syncs?.url ?? "", { pressed: place.syncPressed ?? (() => {}), settled: place.changed }),
          },
        ] as MenuItem[])
      : []),
    ...(changeable
      ? (["sep", { label: "Delete folder…", ...(place.keys ? { hint: "Delete" } : {}), danger: true, disabled: fixed || own.removeBlocked || false, run: own.remove }] as MenuItem[])
      : []),
  ];
}
