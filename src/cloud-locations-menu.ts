import { invoke } from "@tauri-apps/api/core";
import { folderPath } from "./layout/kinds";
import { loadAddons } from "./addons/app";
import { addonLocations, openBridgeDialog } from "./addons/locations";
import { openSettings, settings } from "./settings";
import { openLocationDialog, type LocationChange } from "./sync-locations";
import { addLocalFolder, browseFolder } from "./local-folder";
import { showMenu, toast, type MenuItem } from "./ui";

type Choices = { vaults: string[]; providers: { name: string; path: string }[]; folders: { path: string; available: boolean; vault: boolean }[] };

// Git, an organisation and what the add-ons offer; and the folders a sync
// app keeps on this computer, which are added as any local folder is
// (local-folder.ts). A vault's notes aren't listed on the home page, so the
// vaults added are found here.

export async function cloudLocationsMenu(anchor: HTMLElement, change: LocationChange, open: (id: string) => void, show: (folder: string) => void = () => {}) {
  const pick = (start: string) => void addLocalFolder(open, show, start);
  const failed = (e: unknown) => toast(String(e));
  // Pressed just after the app opened, they may not have been read yet.
  await loadAddons();
  const items: MenuItem[] = [
    { label: settings.org ? "Organisation settings…" : "Connect an organisation…", run: () => void openSettings("organisation") },
    { label: "Git repository…", hint: "GitHub, GitLab, Codeberg or your own server", run: () => openLocationDialog("", "", change) },
    ...addonLocations().map(({ addon, kind }): MenuItem => ({ label: `${kind.title}…`, hint: kind.hint || `Through the add-on ${addon.manifest.name}`, run: () => openBridgeDialog(addon, kind, change.settled) })),
  ];
  try {
    const { providers, folders, vaults } = await invoke<Choices>("synced_folder_choices");
    const added = folders.filter((f) => f.vault);
    const found = vaults.filter((path) => !added.some((f) => f.path === path));
    if (providers.length || found.length) items.push("sep");
    for (const p of providers) items.push({ label: `${p.name} folder…`, hint: p.path, run: () => pick(p.path) });
    for (const path of found) items.push({ label: `Obsidian vault: ${path.split(/[\\/]/).pop()}…`, hint: path, run: () => pick(path) });
    if (added.length) items.push("sep");
    for (const f of added) items.push({ label: f.path, hint: f.available ? "Open Markdown file…" : "Not available", disabled: !f.available, run: () => void browseFolder(f.path, open).catch(failed) });
    if (added.length) items.push({ label: "Remove a vault…", hint: "Leaves files unchanged", run: () => {
      showMenu({ kind: "folder", path: folderPath("") }, anchor, added.map((f) => ({ label: f.path, hint: "Remove from Simplesaurus", run: () => {
        void invoke("forget_synced_folder", { folder: f.path }).then(() => toast("The vault was removed from Simplesaurus. Its files are unchanged."), failed);
      } })));
    } });
  } catch (e) { failed(e); }
  if (anchor.isConnected) showMenu({ kind: "folder", path: folderPath("") }, anchor, items);
}
