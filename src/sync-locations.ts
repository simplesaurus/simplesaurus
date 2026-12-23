// Where the library syncs. The library has one git location; a folder can
// have one of its own (a work folder with the company's repository), and
// then syncs there and nowhere else (src-tauri/src/places.rs).
//
// Here: the list in Settings → History & sync, and the dialog that gives a
// folder its location (from the list, or from a folder tab's menu).

import { invoke } from "@tauri-apps/api/core";
import { el, openOverlay, placeholder, toast } from "./ui";
import { settings, syncSummary, update } from "./settings";
import { bridgeRemoved, bridgeSummary, locationSaid, syncBridge, type Bridge } from "./addons/locations";

export interface SyncOutcome { result: string; changed: string[]; with_suggestions: string[] }

/** One location: the library's own (folder "") or a folder's. */
export interface SyncLocation {
  folder: string;
  url: string;
  /** The last sync in this session: when (ms), and how it went. */
  at: number | null;
  result: SyncOutcome | null;
  error: string | null;
  /** What it is connected to, when it syncs through an add-on. */
  bridge?: Bridge | null;
}

export const syncLocations = () => invoke<SyncLocation[] | null>("sync_locations").then((l) => l ?? []).catch(() => [] as SyncLocation[]);

/** A git address short enough for a menu or a tooltip:
 *  "git@github.com:acme/notes.git" is "github.com/acme/notes". */
export function shortAddress(url: string): string {
  let u = url.trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, "").replace(/^[^@/]+@/, "");
  u = u.replace(/^([^/:]+):(?!\d+\/)/, "$1/").replace(/\.git\/?$/, "").replace(/\/+$/, "");
  return u || url.trim();
}

/** The location a folder syncs with: its own, or that of a folder it is in. */
export function locationOf(all: SyncLocation[], folder: string): SyncLocation | undefined {
  return all.find((l) => l.folder && (folder === l.folder || folder.startsWith(`${l.folder}/`)));
}

/** Where a location is, for a menu or a tooltip. */
export const placeName = (l: SyncLocation) => l.bridge?.title ?? shortAddress(l.url);

/** How a location's last sync went, in a line. */
export function statusText(l: SyncLocation): string {
  if (!l.url) return l.folder ? "No address yet." : "Not syncing.";
  if (l.error) return `Couldn't sync: ${l.error}`;
  if (!l.result || l.at == null) return "Syncs a minute after changes, and every five minutes.";
  const at = new Date(l.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return `${l.bridge ? bridgeSummary(l.bridge, l.result) : syncSummary(l.result)} (${at})`;
}

const HELP = "A git address: a GitHub or GitLab repository (make it private), your own server, or a folder on a drive. Uses this computer's git sign-in.";

/** Give a folder a location of its own, change it, or take it away.
 *  `folder` empty: a folder is chosen (or named, to bring one in from its
 *  location).
 *
 *  The dialog closes as its button is pressed (STYLE.md, Loading): saving
 *  can wait behind a sync in progress, and the first sync talks to the
 *  remote. Both run behind, and say how they went. `on.pressed` runs at
 *  the press with the location as it will be (`url` null: removed), so
 *  what shows it is drawn at once; `on.settled` when the backend has
 *  answered, to draw what is true (the same, unless it failed). */
export interface LocationChange { pressed: (folder: string, url: string | null) => void; settled: () => void }
export function openLocationDialog(folder: string, current: string, on: LocationChange, folders: string[] = []) {
  const dialog = el("div", "dialog sync-dialog");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-label", "Sync location");
  const name = el("input");
  name.placeholder = "Work";
  name.setAttribute("aria-label", "Folder");
  name.spellcheck = false;
  if (folders.length) {
    const list = el("datalist");
    list.id = "sync-dialog-folders";
    for (const f of folders) list.append(Object.assign(el("option"), { value: f }));
    name.setAttribute("list", list.id);
    dialog.append(list);
  }
  const url = el("input");
  url.placeholder = "git@github.com:acme/notes.git";
  url.setAttribute("aria-label", "Git address");
  url.spellcheck = false;
  url.value = current;
  const field = (label: string, input: HTMLElement) => {
    const l = el("label", "sync-field");
    l.append(el("span", undefined, label), input);
    return l;
  };
  const foot = el("footer", "dialog-foot");
  const cancel = el("button", "ghost", "Cancel");
  const save = el("button", "primary", current ? "Save and sync" : "Sync here");
  const close = openOverlay(dialog, { window: { kind: "syncLocation" } });
  const said = (e: unknown) => String(e).replace(/^Error:\s*/, "");
  cancel.addEventListener("click", close);
  save.addEventListener("click", () => {
    const f = (folder || name.value).trim().replace(/^\/+|\/+$/g, "");
    const u = url.value.trim();
    if (!f) return void name.focus();
    if (!u) return void url.focus();
    close();
    on.pressed(f, u);
    toast(`Syncing “${f}” with ${shortAddress(u)}…`);
    void (async () => {
      try {
        await invoke("sync_location_set", { folder: f, url: u });
      } catch (e) {
        toast(`Couldn't give “${f}” that location: ${said(e)}`);
        return on.settled();
      }
      try {
        toast(`“${f}”: ${syncSummary(await invoke<SyncOutcome>("sync_location_now", { folder: f }))}`);
      } catch (e) {
        toast(`Couldn't sync “${f}”: ${said(e)}`);
      }
      on.settled();
    })();
  });
  dialog.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target instanceof HTMLInputElement) save.click();
  });
  foot.append(el("span", "spacer"));
  if (current) {
    const remove = el("button", "ghost danger", "Remove location");
    remove.title = "The folder syncs with the rest of the library again";
    remove.addEventListener("click", () => {
      close();
      on.pressed(folder, null);
      void invoke("sync_location_remove", { folder })
        .then(() => toast(`“${folder}” syncs with the rest of the library again`), (e) => toast(`Couldn't remove the location: ${said(e)}`))
        .then(on.settled);
    });
    foot.prepend(remove);
  }
  foot.append(cancel, save);
  dialog.append(
    el("h2", undefined, folder ? `Sync “${folder.split("/").pop()}” with its own location` : "Sync a folder with its own location"),
    el("p", "dialog-help", folder
      ? "This folder and everything in it syncs with this address and nowhere else: it leaves the library's own location at the next sync."
      : "The folder and everything in it syncs with this address and nowhere else. Name a folder that isn't in the library yet to bring one in from its location."),
  );
  if (!folder) dialog.append(field("Folder", name));
  dialog.append(field("Git address", url), el("p", "dialog-help", HELP), foot);
  (folder ? url : name).focus();
}

/** The locations with one folder's changed as a press says (`url` null:
 *  removed): what the screen shows until the backend has answered. */
export function withChange(all: SyncLocation[], folder: string, url: string | null): SyncLocation[] {
  const rest = all.filter((l) => l.folder !== folder);
  return url === null ? rest : [...rest, { folder, url, at: null, result: null, error: null }].sort((a, b) => a.folder.localeCompare(b.folder));
}

/** One location's line in Settings: its address, Sync now, how it went. */
function locationRow(l: SyncLocation, redraw: () => void): HTMLElement {
  const box = el("div", "sync-place");
  const url = el("input");
  url.placeholder = l.folder ? "git@github.com:acme/notes.git" : "git@github.com:you/notes.git";
  url.setAttribute("aria-label", l.folder ? `Git address for ${l.folder}` : "Git address for the library");
  url.value = l.bridge?.title ?? l.url;
  url.readOnly = !!l.bridge;
  url.spellcheck = false;
  const now = el("button", "text-button", "Sync now");
  const status = el("div", `sync-status${l.error ? " warning" : ""}`, statusText(l));
  const say = (text: string, warning = false) => {
    status.textContent = text;
    status.classList.toggle("warning", warning);
  };
  /** Saves a changed address. False: it couldn't be. */
  const save = async () => {
    if (l.bridge) return true;
    const v = url.value.trim();
    if (v === l.url) return true;
    try {
      if (l.folder) {
        if (!v) return say("Give an address, or remove the location.", true), false;
        await invoke("sync_location_set", { folder: l.folder, url: v });
      } else {
        await invoke("history_set_remote", { url: v });
        await update({ historyRemote: v });
      }
      l.url = v;
      say(v ? "Saved. It syncs a minute after changes, and every five minutes." : "Not syncing.");
      return true;
    } catch (e) {
      say(String(e), true);
      return false;
    }
  };
  url.addEventListener("change", () => void save());
  now.addEventListener("click", async () => {
    if (!(await save())) return;
    if (!l.url) return say("Add an address first.");
    now.disabled = true;
    say("Syncing…");
    try {
      say(l.bridge ? bridgeSummary(l.bridge, await syncBridge(l.folder, l.bridge, true)) : syncSummary(await invoke<SyncOutcome>("sync_location_now", { folder: l.folder })));
      drawSaid();
    } catch (e) {
      say(String(e), true);
    }
    now.disabled = false;
  });
  const head = el("div", "sync-place-head");
  head.append(el("span", "sync-place-name", l.folder || "The library"), el("span", "sync-place-what", l.folder ? "This folder and everything in it" : "Everything that isn't in a folder below"));
  const line = el("div", "sync-line");
  line.append(url, now);
  if (l.folder) {
    const remove = el("button", "text-button", "Remove");
    remove.title = "The folder syncs with the rest of the library again";
    // Gone from the list at the press; back, with why, if it couldn't be.
    remove.addEventListener("click", () => {
      box.hidden = true;
      void invoke("sync_location_remove", { folder: l.folder }).then(() => {
        if (l.bridge) bridgeRemoved(l.bridge);
        redraw();
      }, (e) => {
        box.hidden = false;
        say(String(e), true);
      });
    });
    line.append(remove);
  } else if (settings.serverUrl && settings.serverKey) {
    // With a sharing server, it can be the location too: signed in with
    // the server's access key.
    const use = el("button", "text-button", "Use the server");
    use.title = `Back up and sync the library on ${settings.serverUrl}`;
    use.addEventListener("click", () => {
      url.value = `${settings.serverUrl}/git/library.git`;
      now.click();
    });
    line.append(use);
  }
  // What the add-on said about its last sync: a page it left alone, and why.
  const said = el("ul", "sync-said");
  const drawSaid = () => {
    const all = l.bridge ? locationSaid(l.bridge.id) : [];
    said.hidden = !all.length;
    said.replaceChildren(...all.map((m) => el("li", undefined, m.path ? `${m.path.replace(/\.md$/, "")}: ${m.text}` : m.text)));
  };
  drawSaid();
  box.append(head, line, status, said);
  return box;
}

/** Settings → History & sync: every location, and adding a folder's.
 *  The library's line is drawn at once from what Settings already knows;
 *  the folders' lines come when the backend has listed them. */
export function locationsBox(): HTMLElement {
  const box = el("div", "sync-places");
  let all: SyncLocation[] = [{ folder: "", url: settings.historyRemote, at: null, result: null, error: null }];
  let folders: string[] = [];
  const add = el("button", "text-button sync-place-add", "Add a folder…");
  add.title = "Sync one folder with a different location";
  add.addEventListener("click", () => {
    const free = folders.filter((f) => !locationOf(all, f) && !all.some((l) => l.folder.startsWith(`${f}/`)));
    openLocationDialog("", "", { pressed: (f, u) => ((all = withChange(all, f, u)), draw(false)), settled: () => void fill() }, free);
  });
  const draw = (waiting: boolean) => box.replaceChildren(...all.map((l) => locationRow(l, () => void fill())), ...(waiting ? [placeholder("sync-place-wait", [45, 80])] : []), add);
  const fill = async () => {
    const [listed, f] = await Promise.all([syncLocations(), invoke<string[] | null>("list_folders").then((f) => f ?? []).catch(() => [] as string[])]);
    if (listed.length) all = listed;
    folders = f;
    // Not while an address is being typed: the line would lose it.
    if (!box.contains(document.activeElement) || document.activeElement === add) draw(false);
    else box.querySelector(".placeholder, .placeholders")?.remove();
  };
  draw(true);
  void fill();
  return box;
}
