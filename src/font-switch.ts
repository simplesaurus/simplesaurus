// Changing a font the window is drawn in: the interface's (ui-fonts.ts) or
// the documents' (doc-fonts.ts). The change is made once the new font's
// files are in, so its text never shows in another font meanwhile, and a
// document isn't laid out twice.

import { loadDocFont, type DocFontId } from "./doc-fonts";
import { loadUiFont, type UiFontId } from "./ui-fonts";

/** A function that draws the window's `attr` in a font once `load` has its
 *  files in (of two choices close together, the newer wins). It says
 *  whether the font changed. `first`: the font before any is chosen. */
function fontSwitch<Id extends string>(attr: "uiFont" | "docFont", first: Id, load: (id: Id) => Promise<unknown>) {
  let newest = 0;
  return async (id: Id): Promise<boolean> => {
    const mine = ++newest;
    const root = document.documentElement;
    if ((root.dataset[attr] ?? first) === id) return false;
    // (No document.fonts: the tests' page.)
    if (document.fonts) await load(id).catch(() => {});
    if (mine !== newest) return false;
    root.dataset[attr] = id;
    return true;
  };
}

/** Draw the interface in a font (`data-ui-font`, ui-fonts.css). */
export const applyUiFont = fontSwitch<UiFontId>("uiFont", "inter", loadUiFont);

/** Draw documents in a font (`data-doc-font`, doc-fonts.css). */
export const applyDocFont = fontSwitch<DocFontId>("docFont", "arimo", loadDocFont);
