import { invoke } from "@tauri-apps/api/core";
import { folderPath } from "./layout/kinds";
import { loadAddons } from "./addons/app";
import { addonLocations, openBridgeDialog } from "./addons/locations";
import { openSettings, settings } from "./settings";
import { openLocationDialog, type LocationChange } from "./sync-locations";
import { openVaultEditor, type VaultNote } from "./vault-editor";
import { showMenu, toast, type MenuItem } from "./ui";

type Choices = { vaults: string[]; providers: { name: string; path: string }[]; folders: { path: string; available: boolean }[] };

export async function cloudLocationsMenu(anchor: HTMLElement, change: LocationChange, open: (id: string) => void) {
  const browse = async (folder: string) => {
    const note = await invoke<string | VaultNote | null>("open_synced_markdown", { folder });
    if (typeof note === "string") open(note);
    else if (note) openVaultEditor(note);
  };
  const pick = async (start: string | null) => {
    const folder = await invoke<string | null>("choose_synced_folder", { start });
    if (folder) await browse(folder);
  };
  const failed = (e: unknown) => toast(String(e));
  // Pressed just after the app opened, they may not have been read yet.
  await loadAddons();
  const items: MenuItem[] = [
    { label: settings.org ? "Organisation settings…" : "Connect an organisation…", run: () => void openSettings("organisation") },
    { label: "Git repository…", hint: "GitHub, GitLab, Codeberg or your own server", run: () => openLocationDialog("", "", change) },
    ...addonLocations().map(({ addon, kind }): MenuItem => ({ label: `${kind.title}…`, hint: kind.hint || `Through the add-on ${addon.manifest.name}`, run: () => openBridgeDialog(addon, kind, change.settled) })),
    "sep",
    { label: "Add synced folder…", hint: "Choose a folder on this computer", run: () => void pick(null).catch(failed) },
  ];
  try {
    const { providers, folders, vaults } = await invoke<Choices>("synced_folder_choices");
    for (const p of providers) items.push({ label: `${p.name} folder…`, hint: p.path, run: () => void pick(p.path).catch(failed) });
    for (const path of vaults) {
      if (!folders.some(f => f.path === path)) items.push({ label: `Obsidian vault: ${path.split(/[\\/]/).pop()}…`, hint: path, run: () => void pick(path).catch(failed) });
    }
    if (folders.length) items.push("sep");
    for (const f of folders) items.push({ label: f.path, hint: f.available ? "Open Markdown file…" : "Location unavailable", disabled: !f.available, run: () => void browse(f.path).catch(failed) });
    if (folders.length) items.push({ label: "Forget a saved location…", hint: "Leaves files unchanged", run: () => {
      showMenu({ kind: "folder", path: folderPath("") }, anchor, folders.map(f => ({ label: f.path, hint: "Forget location", run: () => {
        void invoke("forget_synced_folder", { folder: f.path }).then(() => toast("Location forgotten. Files were left unchanged."), failed);
      } })));
    } });
  } catch (e) { failed(e); }
  if (anchor.isConnected) showMenu({ kind: "folder", path: folderPath("") }, anchor, items);
}
