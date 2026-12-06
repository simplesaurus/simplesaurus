// Updating Simplesaurus (src-tauri/src/updates.rs): a check once a day after
// launching, and on demand from Settings → Updates. A newer version shows a
// notice; Update downloads and installs it, then Restart opens it.
// A build without an update address (development, built from source) never
// checks, and Settings says so.

import { inlineMarkdown } from "./inline-markdown";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { el } from "./ui";
import { settings } from "./settings";

export interface UpdateStatus {
  enabled: boolean;
  /** Not enabled because a package manager updates this copy. */
  managed?: boolean;
  version: string;
}
export interface Found {
  version: string;
  notes: string | null;
}

const LAST = "simplesaurus:update-checked";
const DAY = 24 * 60 * 60 * 1000;

export const updateStatus = () => invoke<UpdateStatus>("update_status");
export const checkForUpdate = () => invoke<Found | null>("update_check");

/** "4.2 MB of 18.0 MB". */
const mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`;

/** Download and install the update the last check found, telling `progress`
 *  how far it's got; then the new version is ready to restart into. True:
 *  installed. False: downloaded, and installed when restarting (Windows,
 *  where installing ends the app: updates.rs `INSTALL_EXITS`). */
export async function installUpdate(progress: (text: string) => void): Promise<boolean> {
  const stop = await listen<[number, number | null]>("update-progress", ({ payload: [got, total] }) =>
    progress(total ? `Downloading: ${mb(got)} of ${mb(total)}` : `Downloading: ${mb(got)}`),
  );
  try {
    progress("Downloading…");
    return (await invoke<boolean | null>("update_install")) !== false;
  } finally {
    stop();
  }
}

/** What must finish before restarting (the editor's pending save); one that
 *  resolves false stops the restart (the person chose to keep editing). */
const beforeRestart: (() => Promise<boolean>)[] = [];
export const onBeforeRestart = (f: () => Promise<boolean>) => void beforeRestart.push(f);

export async function restartForUpdate() {
  const go = await Promise.all(beforeRestart.map((f) => f().catch(() => true)));
  if (go.includes(false)) return;
  await invoke("update_restart");
}

/** The notice for a newer version: Update, then Restart; or Later. */
export function showUpdateNotice(found: Found) {
  document.querySelector(".update-notice")?.remove();
  const box = el("div", "update-notice");
  box.setAttribute("role", "status");
  const text = el("p", undefined, `Simplesaurus ${found.version} is available.`);
  const later = el("button", "ghost", "Later");
  const go = el("button", "primary", "Update");
  const actions = el("div", "update-actions");
  actions.append(later, go);
  box.append(text);
  // What's new in it (the release's notes: CHANGELOG.md's lines for that
  // version, scripts/publish.mjs), the first few.
  const notes = (found.notes ?? "").split("\n").map((l) => l.replace(/^\s*[-*]\s+/, "").trim()).filter(Boolean);
  if (notes.length) {
    const ul = el("ul", "update-notes");
    for (const n of notes.slice(0, 3)) {
      const li = el("li");
      li.append(...inlineMarkdown(n));
      ul.append(li);
    }
    if (notes.length > 3) ul.append(el("li", undefined, `and ${notes.length - 3} more`));
    box.append(ul);
  }
  box.append(actions);
  let installed = false;
  later.addEventListener("click", () => box.remove());
  go.addEventListener("click", async () => {
    if (installed) return void restartForUpdate();
    // (Later stays: on a connection that has gone quiet the download never
    // ends, and the notice could otherwise not be put away.)
    go.disabled = true;
    try {
      const done = await installUpdate((t) => (text.textContent = t));
      installed = true;
      text.textContent = done ? `Simplesaurus ${found.version} is installed. Restart to use it.` : `Simplesaurus ${found.version} is downloaded. Restart to install it.`;
      go.textContent = "Restart";
      later.textContent = "Restart later";
    } catch (e) {
      text.textContent = String(e);
      later.textContent = "Close";
      go.hidden = true;
    } finally {
      go.disabled = false;
    }
  });
  document.body.append(box);
}

/** After launching: check once a day, if this copy updates and it's wanted. */
export async function checkAfterLaunch() {
  if (!settings.autoUpdate) return;
  let last = 0;
  try {
    last = Number(localStorage.getItem(LAST)) || 0;
  } catch {
    /* no storage: check */
  }
  if (Date.now() - last < DAY) return;
  const status = await updateStatus().catch(() => null);
  if (!status?.enabled) return;
  try {
    const found = await checkForUpdate();
    try {
      localStorage.setItem(LAST, String(Date.now()));
    } catch {
      /* fine */
    }
    if (found) showUpdateNotice(found);
  } catch {
    // Offline or the server is down: try again next launch.
  }
}
