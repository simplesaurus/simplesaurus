// Add-ons in the app: their blocks drawn in the editor, their blocks and
// commands in the / menu, and Settings → Add-ons, where each is turned on.

import { invoke } from "@tauri-apps/api/core";
import type { EditorView } from "@milkdown/kit/prose/view";
import { TextSelection } from "@milkdown/kit/prose/state";
import { AddonHost, type Addon } from "./host";
import { PERMISSIONS, type BlockKind } from "./manifest";
import type { RenderResult, Theme } from "./protocol";
import { confirm, el, toast } from "../ui";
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
export function insertAddonBlock(view: EditorView, kind: BlockKind) {
  const { state } = view;
  const type = state.schema.nodes.code_block;
  if (!type) return;
  const block = type.create({ language: kind.language }, kind.example ? state.schema.text(kind.example) : null);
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

/** What the / menu offers from the add-ons turned on. */
export function addonMenuItems(): { key: string; label: string; block?: BlockKind; addon: Addon; command?: string }[] {
  return addonHost.on().flatMap((addon) => [
    ...addon.manifest.blocks.map((b) => ({ key: `addon-${addon.manifest.id}-block-${b.language}`, label: b.title, block: b, addon })),
    ...addon.manifest.commands.map((c) => ({ key: `addon-${addon.manifest.id}-run-${c.id}`, label: c.title, command: c.id, addon })),
  ]);
}

// --------------------------------------------------------------- Settings

/** Settings → Add-ons: each add-on with what it adds and may do, and its switch. */
export function addonsBox(update: (patch: { addons: string[] }) => Promise<void> | void): HTMLElement {
  const box = el("div", "addons-box");
  const draw = () => {
    box.replaceChildren();
    const on = new Set(settings.addons ?? []);
    if (!addonHost.addons.length && !addonHost.broken.length) box.append(el("p", "setting-detail", "No add-ons yet. An add-on is a folder put in the add-ons folder below."));
    for (const a of addonHost.addons) {
      const m = a.manifest;
      const item = el("div", "setting addon-item");
      const text = el("div");
      const title = el("div", "setting-title", `${m.name} ${m.version}`);
      title.id = `addon-${m.id}`;
      const adds = [...m.blocks.map((b) => `${b.title} blocks`), ...m.commands.map((c) => c.title)];
      const detail = el("div", "setting-detail", [m.description, adds.length ? `Adds: ${adds.join(", ")}.` : ""].filter(Boolean).join(" "));
      const may = el("div", "setting-detail", m.permissions.length ? `May: ${m.permissions.map((p) => PERMISSIONS[p].toLowerCase()).join(", ")}.` : "Asks for nothing from Simplesaurus.");
      text.append(title, detail, may);
      const label = el("label", "switch");
      label.innerHTML = `<input type="checkbox"><span></span>`;
      const input = label.querySelector("input")!;
      input.checked = on.has(m.id);
      input.setAttribute("aria-labelledby", title.id);
      input.addEventListener("change", async () => {
        if (input.checked) {
          const yes = await confirm({
            title: `Turn on ${m.name}?`,
            body: [
              el("p", "", `${m.name} is a program that runs on this computer in a sandbox: it can reach the internet and keep files in a folder of its own, and can't read or change anything else on your computer. It can send what you let it read to the internet, so turn on add-ons from people you trust.`),
              ...(m.permissions.length ? [el("p", "", `In Simplesaurus it may: ${m.permissions.map((p) => PERMISSIONS[p].toLowerCase()).join(", ")}.`)] : []),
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
      item.append(text, label);
      box.append(item);
    }
    for (const b of addonHost.broken) {
      const item = el("div", "setting addon-item");
      const text = el("div");
      text.append(el("div", "setting-title", b.folder), el("div", "setting-detail", `Not working: ${b.error}.`));
      item.append(text);
      box.append(item);
    }
    const foot = el("div", "setting addon-folder");
    const where = el("div", "setting-detail", "");
    void invoke<string | null>("addons_folder").then((f) => (where.textContent = f ? `The add-ons folder: ${f}` : ""));
    const again = el("button", "secondary", "Look again");
    again.addEventListener("click", async () => {
      await loadAddons(true);
      draw();
    });
    foot.append(where, again);
    box.append(foot);
  };
  draw();
  void loadAddons().then(draw);
  return box;
}
