// Skins (Settings → Appearance → Skin): the window around a document drawn
// another way. Each is a stylesheet in skins/, under
// `:root[data-skin="<id>"]`, that only paints (STYLE.md: Skins). To add
// one: its stylesheet, its import in main.ts, and a line here.

export const SKINS = [
  { id: "simplesaurus", name: "Simplesaurus" },
  { id: "workbench", name: "Workbench" },
] as const;

export type SkinId = (typeof SKINS)[number]["id"];

/** A saved choice, or the usual look when it isn't one of the skins. */
export const skinId = (value: unknown): SkinId => SKINS.find((s) => s.id === value)?.id ?? "simplesaurus";

/** Where the next launch's first frame finds the skin (index.html). */
export const SKIN_KEY = "simplesaurus-skin";

export function applySkin(root: HTMLElement, id: SkinId) {
  const own = id === "simplesaurus";
  if (own) delete root.dataset.skin;
  else root.dataset.skin = id;
  try {
    if (own) localStorage.removeItem(SKIN_KEY);
    else localStorage.setItem(SKIN_KEY, id);
  } catch {
    /* the first frame is in the usual look */
  }
}
