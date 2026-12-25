// Add-ons in the app: their blocks drawn in the editor, their blocks and
// commands in the / menu, and Settings → Add-ons, where each is turned on.

import { invoke } from "@tauri-apps/api/core";
import type { EditorView } from "@milkdown/kit/prose/view";
import { TextSelection } from "@milkdown/kit/prose/state";
import { AddonHost, type Addon } from "./host";
import { ManifestError, PERMISSIONS, parseManifest, type BlockKind, type Manifest, type Program } from "./manifest";
import { newer, parseCatalogue, type Listed } from "./catalogue";
import { describeProgram } from "./programs";
import type { RenderResult, Theme } from "./protocol";
import { artOf } from "./file-form";
import { confirm, el, onPress, placeholder, toast } from "../ui";
import { settings } from "../settings";

/** Light or dark, as the window is drawn now. */
export function currentTheme(): Theme {
  const set = document.documentElement.dataset.theme;
  if (set === "dark" || set === "light") return set;
  return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

export const addonHost = new AddonHost({ on: () => settings.addons ?? [], theme: currentTheme, notify: toast });

/** Read the add-ons folder (at start, and from Settings). A failure leaves
 *  no add-ons, and says why in Settings. */
let loaded: Promise<void> | null = null;
export const loadAddons = (again = false) => (again || !loaded ? (loaded = addonHost.load().catch(() => {})) : loaded);

// ------------------------------------------------------------ blocks

/** Drawings already made, by language, theme and source; the oldest go first. */
const drawn = new Map<string, RenderResult>();
const KEEP = 200;

/** A block's drawing as an element: the SVG as an image (an image runs no
 *  script, whatever the SVG holds), the text form if there's no SVG, or
 *  what is wrong with the source. */
export function drawing(r: RenderResult, name: string): HTMLElement {
  const box = el("div", "addon-block");
  if (r.error) {
    box.classList.add("addon-block-error");
    box.textContent = r.error;
  } else if (r.svg) {
    const img = el("img") as HTMLImageElement;
    img.alt = r.text ?? name;
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(r.svg)}`;
    box.append(img);
  } else {
    const pre = el("pre", "addon-block-text", r.text ?? "");
    box.append(pre);
  }
  return box;
}

/** The code blocks' preview (the editor's renderPreview): an add-on's
 *  language is drawn by it; every other language has none. */
export function renderAddonBlock(language: string, content: string, apply: (v: null | string | HTMLElement) => void): void | null {
  const addon = addonHost.blockAddon(language);
  if (!addon) return null;
  const name = addon.manifest.blocks.find((b) => b.language === language.trim().toLowerCase())?.title ?? language;
  const key = `${language}\n${currentTheme()}\n${content}`;
  const hit = drawn.get(key);
  if (hit) return void queueMicrotask(() => apply(drawing(hit, name)));
  addonHost.render(language, content).then(
    (r) => {
      drawn.set(key, r);
      if (drawn.size > KEEP) drawn.delete(drawn.keys().next().value!);
      apply(drawing(r, name));
    },
    (e: unknown) => apply(drawing({ error: `${addon.manifest.name} couldn't draw it: ${e instanceof Error ? e.message : String(e)}` }, name)),
  );
}

// ------------------------------------------------------------- the / menu

/** A code block for `kind`, with its example, where the cursor is: in
 *  place of an empty paragraph, or after the block the cursor is in. */
export function insertAddonBlock(view: EditorView, kind: BlockKind, source = kind.example) {
  const { state } = view;
  const type = state.schema.nodes.code_block;
  if (!type) return;
  const block = type.create({ language: kind.language }, source ? state.schema.text(source) : null);
  const $h = state.selection.$head;
  const empty = $h.parent.type.name === "paragraph" && $h.parent.content.size === 0;
  const tr = state.tr;
  let at: number;
  if (empty && $h.depth > 0) {
    at = $h.before();
    tr.replaceWith(at, $h.after(), block);
  } else {
    at = $h.depth > 0 ? $h.after(1) : state.selection.to;
    tr.insert(at, block);
  }
  tr.setSelection(TextSelection.create(tr.doc, at + 1 + block.content.size)).scrollIntoView();
  view.dispatch(tr);
  view.focus();
}

/** Run an add-on's command on the open document, saying how it went. */
export async function runAddonCommand(addon: Addon, command: string) {
  const title = addon.manifest.commands.find((c) => c.id === command)?.title ?? command;
  try {
    const r = await addonHost.run(addon.manifest.id, command);
    if (r.message) toast(`${addon.manifest.name}: ${r.message}`);
  } catch (e) {
    toast(`${title} didn't work: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** A block's drawing as text, for the file (file-form.ts): the add-on's
 *  text form, or its source. Throws what is wrong with the source. */
export async function drawForFile(language: string, source: string): Promise<string> {
  const r = await addonHost.render(language, source);
  if (r.error) throw new Error(r.error);
  return artOf(r);
}

/** The kinds of block the add-ons turned on draw, for the Diagram window. */
export function addonBlockKinds(): { addon: Addon; block: BlockKind }[] {
  return addonHost.on().flatMap((addon) => addon.manifest.blocks.map((block) => ({ addon, block })));
}

/** What the / menu offers from the add-ons turned on. */
export function addonMenuItems(): { key: string; label: string; block?: BlockKind; addon: Addon; command?: string }[] {
  return addonHost.on().flatMap((addon) => [
    ...addon.manifest.blocks.map((b) => ({ key: `addon-${addon.manifest.id}-block-${b.language}`, label: b.title, block: b, addon })),
    ...addon.manifest.commands.map((c) => ({ key: `addon-${addon.manifest.id}-run-${c.id}`, label: c.title, command: c.id, addon })),
  ]);
}

// --------------------------------------------------------------- Settings

const SANDBOX = "It runs on this computer with limits: it can keep files in a folder of its own, and can't open your other files. The limits don't stop an add-on made to do harm from reaching other programs on your computer, so only install add-ons from people you trust.";
/** What the sandbox lets `m` do with the network, said where it is installed and turned on. */
const NETWORK = (m: Manifest) =>
  m.permissions.includes("network")
    ? "It can reach the internet, so it can send what you let it read there. You can keep it offline in its Settings page."
    : "It can't reach the internet.";

/** What it may do in Simplesaurus (the network is the sandbox's, said by NETWORK). */
const inApp = (m: Manifest) => m.permissions.filter((p) => p !== "network");
const may = (m: Manifest) => inApp(m).map((p) => PERMISSIONS[p].toLowerCase()).join(", ");
/** The programs it may start (API 3), said before it is installed or turned on. */
const PROGRAMS = (m: Manifest, only: Program[] = m.programs) =>
  only.length
    ? `It may start ${only.length === 1 ? "a program" : "programs"}, each in a sandbox of its own that sees none of your files and can't change anything but its own folder${only.some((p) => p.access.length) ? " and what it says" : ""}: ${only.map(describeProgram).join("; ")}.`
    : "";
const adds = (m: Manifest) => [...m.blocks.map((b) => `${b.title} blocks`), ...m.commands.map((c) => c.title), ...m.locations.map((l) => `${l.title} as a cloud location`)];

/** Inspected by addon_packages.rs: the package's addon.json, unchecked. */
interface Inspected {
  manifest: string;
  files: number;
  bytes: number;
  sha256: string;
}

/** Install the package at `path` (a .zip), after saying what it is and may
 *  do; installed, it is turned on. `listed`: the add-on list's entry it
 *  came from. Says how it went; true if it was installed. */
export async function installAddon(path: string, listed: Listed | null, update: (patch: { addons: string[] }) => Promise<void> | void): Promise<boolean> {
  let m: Manifest;
  try {
    const got = await invoke<Inspected>("addon_inspect_file", { path });
    const id = (() => {
      try {
        return String((JSON.parse(got.manifest) as { id?: unknown }).id ?? "");
      } catch {
        return "";
      }
    })();
    m = parseManifest(got.manifest, id);
    if (listed && listed.id !== m.id) throw new ManifestError(`it is the add-on ${m.id}, not ${listed.id}`);
  } catch (e) {
    toast(`That add-on can't be installed: ${e instanceof Error ? e.message : String(e)}`);
    return false;
  }
  const had = addonHost.addons.find((a) => a.manifest.id === m.id)?.manifest;
  const gained = had ? m.permissions.filter((p) => !had.permissions.includes(p)) : [];
  // A program it didn't list before, or one that may now reach more.
  const newPrograms = had ? m.programs.filter((p) => !had.programs.some((q) => q.id === p.id && q.file === p.file && q.command === p.command && p.access.every((x) => q.access.includes(x)))) : [];
  const yes = await confirm({
    title: had ? `Update ${m.name} to ${m.version}?` : `Install ${m.name} ${m.version}?`,
    body: [
      ...(m.description ? [el("p", "", m.description)] : []),
      ...(listed ? [el("p", "setting-detail", `By ${listed.author || "its author"}; its source: ${listed.source}`)] : [el("p", "setting-detail", "From a file, not the add-on list.")]),
      ...(adds(m).length ? [el("p", "", `Adds: ${adds(m).join(", ")}.`)] : []),
      ...(inApp(m).length ? [el("p", "", `In Simplesaurus it may: ${may(m)}.`)] : []),
      ...(gained.length ? [el("p", "", `New in this version, it may also: ${gained.map((p) => PERMISSIONS[p].toLowerCase()).join(", ")}.`)] : []),
      ...(newPrograms.length ? [el("p", "", `New in this version: ${PROGRAMS(m, newPrograms)}`)] : m.programs.length && !had ? [el("p", "", PROGRAMS(m))] : []),
      el("p", "", `${SANDBOX} ${NETWORK(m)}`),
    ],
    ok: had ? "Update" : "Install",
    about: "installAddon",
  });
  if (!yes) return false;
  try {
    await addonHost.turnedOff(m.id);
    await invoke("addon_install_file", { path, id: m.id });
  } catch (e) {
    toast(`${m.name} couldn't be installed: ${e instanceof Error ? e.message : String(e)}`);
    return false;
  }
  await loadAddons(true);
  await update({ addons: [...new Set([...(settings.addons ?? []), m.id])] });
  if (had) void invoke("keep_addon_skills").catch(() => {});
  toast(had ? `${m.name} is updated.` : `${m.name} is installed and on.`);
  return true;
}

/** Download the add-on list's `listed` package (refused unless its SHA-256
 *  is the list's) and install it. */
async function installListed(listed: Listed, update: (patch: { addons: string[] }) => Promise<void> | void): Promise<boolean> {
  let path: string;
  try {
    path = await invoke<string>("addon_download", { url: listed.package, sha256: listed.sha256 });
  } catch (e) {
    toast(`${listed.name} couldn't be downloaded: ${e instanceof Error ? e.message : String(e)}`);
    return false;
  }
  return installAddon(path, listed, update);
}

/** The add-on list, read once a run (Settings → Add-ons → Find add-ons). */
let catalogue: Promise<Listed[]> | null = null;
const readCatalogue = (again = false) => (again || !catalogue ? (catalogue = invoke<string>("addons_catalogue").then(parseCatalogue)) : catalogue);

type Update = (patch: { addons?: string[]; addonsOffline?: string[] }) => Promise<void> | void;

/** Settings follows: the add-ons were installed, removed or looked for again
 *  (settings.ts redraws its add-on pages). */
const changed = () => window.dispatchEvent(new Event("simplesaurus:addons-changed"));
/** Show a Settings section (settings.ts listens). */
const goTo = (section: string) => window.dispatchEvent(new CustomEvent("simplesaurus:settings-show", { detail: section }));
/** The Settings section that is an add-on's page. */
export const addonSection = (id: string) => `addon:${id}`;
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** An add-on's on switch, asking first when it is turned on. */
function onSwitch(m: Manifest, update: Update): HTMLElement {
  const label = el("label", "switch");
  label.innerHTML = `<input type="checkbox" aria-label="${m.name.replace(/"/g, "&quot;")} on"><span></span>`;
  const input = label.querySelector("input")!;
  input.checked = (settings.addons ?? []).includes(m.id);
  input.addEventListener("change", async () => {
    if (input.checked) {
      const yes = await confirm({
        title: `Turn on ${m.name}?`,
        body: [
          el("p", "", `${m.name} is a program. ${SANDBOX} ${NETWORK(m)}`),
          ...(inApp(m).length ? [el("p", "", `In Simplesaurus it may: ${may(m)}.`)] : []),
          ...(m.programs.length ? [el("p", "", PROGRAMS(m))] : []),
        ],
        ok: "Turn on",
        about: "turnOnAddon",
      });
      if (!yes) return void (input.checked = false);
      await update({ addons: [...new Set([...(settings.addons ?? []), m.id])] });
    } else {
      await update({ addons: (settings.addons ?? []).filter((x) => x !== m.id) });
      await addonHost.turnedOff(m.id);
    }
  });
  return label;
}

/** An add-on's internet switch: on unless the person kept it offline. */
function internetSwitch(m: Manifest, update: Update): HTMLElement {
  const label = el("label", "switch");
  label.innerHTML = `<input type="checkbox" aria-label="${m.name.replace(/"/g, "&quot;")} may reach the internet"><span></span>`;
  const input = label.querySelector("input")!;
  input.checked = !(settings.addonsOffline ?? []).includes(m.id);
  input.addEventListener("change", async () => {
    const others = (settings.addonsOffline ?? []).filter((x) => x !== m.id);
    await update({ addonsOffline: input.checked ? others : [...others, m.id] });
    // Started again with or without the network, when next needed.
    await addonHost.turnedOff(m.id);
  });
  return label;
}

/** Remove an add-on, after asking; true if it was removed. */
async function removeAddon(m: Manifest, update: Update): Promise<boolean> {
  const yes = await confirm({
    title: `Remove ${m.name}?`,
    body: [el("p", "", `Its blocks stay in your documents as text, and draw again if it is installed again. The files it kept, and its skill in your agents, are removed too.`)],
    ok: "Remove",
    about: "removeAddon",
  });
  if (!yes) return false;
  try {
    await addonHost.turnedOff(m.id);
    await invoke("addon_uninstall", { id: m.id, keepData: false });
  } catch (e) {
    toast(`${m.name} couldn't be removed: ${errorText(e)}`);
    return false;
  }
  await update({ addons: (settings.addons ?? []).filter((x) => x !== m.id) });
  await loadAddons(true);
  changed();
  toast(`${m.name} is removed.`);
  return true;
}

/** How much an add-on adds, in a few words; its own page names each thing. */
function addsInShort(m: Manifest): string {
  const some = (n: number, one: string, more: string) => (n ? [`${n} ${n === 1 ? one : more}`] : []);
  const parts = [...some(m.blocks.length, "kind of block", "kinds of block"), ...some(m.commands.length, "command", "commands"), ...(m.panel ? ["a page in Tools"] : []), ...(m.skill ? ["a skill for agents"] : [])];
  return parts.length ? `Adds ${new Intl.ListFormat("en", { type: "conjunction" }).format(parts)}.` : "";
}

/** One add-on, installed or not: its name and version, what it is, and its
 *  controls at the end of the row. */
function addonRow(name: string, version: string, lines: string[], controls: HTMLElement[]): HTMLElement {
  const item = el("div", "setting addon-item");
  const text = el("div");
  const title = el("div", "setting-title", name);
  if (version) title.append(" ", el("span", "addon-version", version));
  text.append(title, ...lines.filter(Boolean).map((t) => el("div", "setting-detail", t)));
  const end = el("div", "addon-controls");
  end.append(...controls);
  item.append(text, end);
  return item;
}

const pressed = (cls: string, label: string, act: () => unknown) => {
  const b = el("button", cls, label);
  onPress(b, act);
  return b;
};

/** Settings → Add-ons, in three parts: the add-ons installed (each with its
 *  switch, a way to its page, and its update when there is one), those on
 *  the add-on list to install, and installing from this computer. */
export function addonsBox(update: Update): HTMLElement {
  const box = el("div", "addons-box");
  const mine = el("div");
  const find = el("div");
  /** What the add-on list said: nothing yet, its add-ons, or why it can't be read. */
  let list: Listed[] | string | null = null;

  /** Where each installed add-on's update goes. Filled in place when the
   *  list is read: drawing the rows again would take the switch away from
   *  someone using it. */
  const updates = new Map<string, HTMLElement>();
  const drawUpdates = () => {
    for (const { manifest: m } of addonHost.addons) {
      const newest = Array.isArray(list) ? list.find((l) => l.id === m.id && newer(l.version, m.version)) : undefined;
      updates.get(m.id)?.replaceChildren(...(newest ? [listedButton(newest, `Update to ${newest.version}`)] : []));
    }
  };

  const redraw = () => {
    drawMine();
    drawFind();
  };
  const installed = (ok: boolean) => {
    if (!ok) return;
    changed();
    redraw();
  };
  const listedButton = (l: Listed, label: string) => {
    const b = pressed("secondary", label, async () => installed(await installListed(l, update)));
    b.setAttribute("aria-label", `${label}: ${l.name}`);
    return b;
  };

  const drawMine = () => {
    updates.clear();
    const rows = addonHost.addons.map(({ manifest: m }) => {
      const open = pressed("text-button", "Settings", () => goTo(addonSection(m.id)));
      open.setAttribute("aria-label", `${m.name} settings`);
      const slot = el("span", "addon-update");
      updates.set(m.id, slot);
      return addonRow(m.name, m.version, [m.description, addsInShort(m)], [slot, open, onSwitch(m, update)]);
    });
    const broken = addonHost.broken.map((b) => {
      const item = addonRow(b.folder, "", [`Not working: ${b.error}.`], []);
      item.classList.add("addon-broken");
      return item;
    });
    mine.replaceChildren(...rows, ...broken);
    if (!mine.childElementCount) mine.append(el("p", "setting-detail addon-note", "None yet."));
    drawUpdates();
  };

  /** The examples in Simplesaurus's source, in a development build: to
   *  install without making a package. */
  let examples: string[] = [];
  const drawFind = () => {
    const have = new Set(addonHost.addons.map((a) => a.manifest.id));
    const rows = examples
      .map((path) => ({ path, id: path.split(/[\\/]/).pop() ?? path }))
      .filter((x) => !have.has(x.id))
      .map(({ path, id }) => addonRow(id, "", [`An example in Simplesaurus's source (development builds only): ${path}`], [pressed("secondary", "Install", async () => installed(await installAddon(path, null, update)))]));
    const note = (t: string) => el("p", "setting-detail addon-note", t);
    if (list === null) return find.replaceChildren(...rows, placeholder("addon-note", [30, 60]));
    if (typeof list === "string") return find.replaceChildren(...rows, note(`The add-on list can't be reached now (${list}). You can still install an add-on from a file.`));
    const offered = list.filter((l) => !have.has(l.id));
    rows.push(...offered.map((l) => addonRow(l.name, l.version, [l.description, l.author ? `By ${l.author}.` : ""], [listedButton(l, "Install")])));
    find.replaceChildren(...rows);
    if (!offered.length) find.append(note(list.length ? "You have every add-on on the list." : "The add-on list is empty."));
  };

  /** Read the add-on list; kept for the run unless looked at `again`. */
  const readList = async (again = false) => {
    try {
      list = await readCatalogue(again);
    } catch (e) {
      catalogue = null;
      list = errorText(e);
    }
    drawUpdates();
    drawFind();
  };
  const again = pressed("text-button", "Look again", async () => {
    list = null;
    drawFind();
    await Promise.all([loadAddons(true).then(changed), readList(true)]);
    redraw();
  });
  again.title = "Look for new add-ons and updates, and read the add-ons folder again";

  const pick = (label: string, options: () => Parameters<typeof import("@tauri-apps/plugin-dialog").open>[0]) =>
    pressed("secondary", label, async () => {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const picked = await open(options());
      if (typeof picked === "string") installed(await installAddon(picked, null, update));
    });
  const own = addonRow("Your own add-on", "", ["A .zip, or a folder with an addon.json in it."], [
    pick("Install from a file…", () => ({ multiple: false, filters: [{ name: "Add-ons (.zip)", extensions: ["zip", "ZIP"] }], title: "Choose an add-on (.zip)" })),
    pick("Install from a folder…", () => ({ directory: true, title: "Choose an add-on's folder (the one with its addon.json)" })),
  ]);
  let folder: string | null = null;
  const reveal = pressed("secondary", "Show", async () => {
    try {
      if (folder) await (await import("@tauri-apps/plugin-opener")).revealItemInDir(folder);
    } catch (e) {
      toast(errorText(e));
    }
  });
  reveal.setAttribute("aria-label", "Show the add-ons folder");
  const where = addonRow("Add-ons folder", "", ["Where installed add-ons are kept."], [reveal]);
  void invoke<string | null>("addons_folder").then(
    (f) => {
      folder = f;
      if (f) where.querySelector(".setting-detail")!.textContent = f;
    },
    () => {},
  );
  const here = el("div");
  here.append(own, where);

  const heading = (text: string) => el("h4", "settings-group", text);
  const findHead = el("div", "addons-head");
  findHead.append(heading("Find add-ons"), again);
  box.append(heading("Installed"), mine, findHead, find, heading("On this computer"), here);
  redraw();
  void loadAddons().then(redraw);
  void readList();
  void invoke<string[]>("addons_examples").then(
    (paths) => {
      examples = paths ?? [];
      drawFind();
    },
    () => {},
  );
  return box;
}

/** An add-on's own page in Settings: its switch, what it adds and may do,
 *  its skill for agents, its files, and removing it. */
export function addonPage(id: string, update: Update, row: (title: string, detail: string | null, control: HTMLElement) => HTMLElement): HTMLElement[] {
  const a = addonHost.addons.find((x) => x.manifest.id === id);
  if (!a) return [el("p", "setting-detail", "This add-on isn't installed any more.")];
  const m = a.manifest;
  const rows: HTMLElement[] = [];
  rows.push(row("On", `While on, it draws its blocks and its commands are in the / menu. ${SANDBOX}`, onSwitch(m, update)));
  const sentence = (t: string) => t.trim().replace(/[.\s]+$/, "");
  const what = [...m.blocks.map((b) => `${b.title} blocks (\`\`\`${b.language})`), ...m.commands.map((c) => (c.description ? `${c.title}: ${sentence(c.description)}` : c.title))];
  rows.push(row("What it adds", what.length ? what.join(". ") + "." : "Nothing yet.", el("span")));
  rows.push(row("What it may do", `${inApp(m).length ? `In Simplesaurus it may: ${may(m)}.` : "It asks for nothing in Simplesaurus."} It can keep files in its own folder.`, el("span")));
  if (m.programs.length) rows.push(row("Programs", `${PROGRAMS(m)} On Linux this needs bubblewrap; on Windows add-ons can't start programs yet.`, el("span")));
  if (m.permissions.includes("network")) rows.push(row("Internet", `Lets ${m.name} reach the internet, and servers on this computer. Turned off, it is kept offline, and whatever it does online stops working. A change takes effect when it next starts.`, internetSwitch(m, update)));
  else rows.push(row("Internet", `${m.name} doesn't ask for the internet, so it is kept offline.`, el("span")));

  // Its skill, beside the Simplesaurus skill in the agents' skills folders.
  if (m.skill) {
    const label = el("label", "switch");
    label.innerHTML = `<input type="checkbox"><span></span>`;
    const input = label.querySelector("input")!;
    input.disabled = true;
    void invoke<boolean>("addon_skill_on", { id }).then(
      (on) => ((input.checked = on), (input.disabled = false)),
      () => {},
    );
    input.addEventListener("change", async () => {
      const on = input.checked;
      input.disabled = true;
      try {
        await invoke("set_addon_skill", { id, on });
        toast(on ? `Your agents will know how to use ${m.name}` : `${m.name}: its skill is removed from your agents`);
      } catch (e) {
        input.checked = !on;
        toast(`Couldn't ${on ? "install" : "remove"} the skill: ${errorText(e)}`);
      } finally {
        input.disabled = false;
      }
    });
    rows.push(row("Skill for your agents", `Installs this add-on's skill beside the Simplesaurus skill, in Claude Code's skills folder and each connected agent's, so they know to write its blocks and run its commands with the simplesaurus command. Its author wrote it: install it for add-ons you trust. Kept up to date with the add-on.`, label));
  } else {
    rows.push(row("Skill for your agents", "This add-on has no skill for agents.", el("span")));
  }

  const show = el("button", "secondary", "Show");
  show.addEventListener("click", () => void import("@tauri-apps/plugin-opener").then((o) => o.revealItemInDir(a.dir + "/addon.json")).catch((e: unknown) => toast(errorText(e))));
  rows.push(row("Its files", `Version ${m.version}, in ${a.dir}. What it keeps is in its own folder beside the add-ons (addon-data/${id}).`, show));

  const remove = el("button", "danger", "Remove");
  remove.addEventListener("click", async () => {
    if (await removeAddon(m, update)) goTo("addons");
  });
  rows.push(row("Remove", "Its blocks stay in your documents as text. The files it kept, and its skill in your agents, are removed too.", remove));
  return rows;
}
