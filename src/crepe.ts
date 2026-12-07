// The editor: Crepe, made from its parts with only the features the app
// uses. Crepe's own class loads every feature's code whether used or not,
// KaTeX (its LaTeX feature) included; maths has its own code here
// (maths.ts), which loads KaTeX only for a document with maths in it.

import { CrepeBuilder } from "@milkdown/crepe/builder";
import { blockEdit, type BlockEditFeatureConfig } from "@milkdown/crepe/feature/block-edit";
import { codeMirror, type CodeMirrorFeatureConfig } from "@milkdown/crepe/feature/code-mirror";
import { cursor } from "@milkdown/crepe/feature/cursor";
import { linkTooltip } from "@milkdown/crepe/feature/link-tooltip";
import { listItem } from "@milkdown/crepe/feature/list-item";
import { placeholder, type PlaceholderFeatureConfig } from "@milkdown/crepe/feature/placeholder";
import { table } from "@milkdown/crepe/feature/table";
import { topBar, type TopBarFeatureConfig } from "@milkdown/crepe/feature/top-bar";
import { languages } from "@codemirror/language-data";
import { syncHeadingIdPlugin, syncListOrderPlugin } from "@milkdown/kit/preset/commonmark";
import { listOrder } from "./list-order";

export interface EditorConfig {
  root: HTMLElement;
  defaultValue: string;
  codeMirror: CodeMirrorFeatureConfig;
  placeholder: PlaceholderFeatureConfig;
  blockEdit: BlockEditFeatureConfig;
  topBar: TopBarFeatureConfig;
}

// Crepe's defaults for code blocks (its default-config, which isn't
// exported; icons copied from @milkdown/crepe/src/icons).
const CODE_DEFAULTS: CodeMirrorFeatureConfig = {
  languages,
  expandIcon: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="w-6 h-6" > <path stroke-linecap="round" stroke-linejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" /> </svg>`,
  searchIcon: `<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="w-6 h-6" > <path stroke-linecap="round" stroke-linejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" /> </svg>`,
  clearSearchIcon: `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" > <g clip-path="url(#clip0_1098_15553)"> <path d="M18.3007 5.70973C17.9107 5.31973 17.2807 5.31973 16.8907 5.70973L12.0007 10.5897L7.1107 5.69973C6.7207 5.30973 6.0907 5.30973 5.7007 5.69973C5.3107 6.08973 5.3107 6.71973 5.7007 7.10973L10.5907 11.9997L5.7007 16.8897C5.3107 17.2797 5.3107 17.9097 5.7007 18.2997C6.0907 18.6897 6.7207 18.6897 7.1107 18.2997L12.0007 13.4097L16.8907 18.2997C17.2807 18.6897 17.9107 18.6897 18.3007 18.2997C18.6907 17.9097 18.6907 17.2797 18.3007 16.8897L13.4107 11.9997L18.3007 7.10973C18.6807 6.72973 18.6807 6.08973 18.3007 5.70973Z" /> </g> <defs> <clipPath id="clip0_1098_15553"> <rect width="24" height="24" /> </clipPath> </defs> </svg>`,
  searchPlaceholder: "Search language",
  noResultText: "No result",
  previewToggleIcon: (previewOnly) => (previewOnly ? `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" > <g clip-path="url(#clip0_1013_1585)"> <path d="M14.06 9.02L14.98 9.94L5.92 19H5V18.08L14.06 9.02ZM17.66 3C17.41 3 17.15 3.1 16.96 3.29L15.13 5.12L18.88 8.87L20.71 7.04C21.1 6.65 21.1 6.02 20.71 5.63L18.37 3.29C18.17 3.09 17.92 3 17.66 3ZM14.06 6.19L3 17.25V21H6.75L17.81 9.94L14.06 6.19Z" /> </g> <defs> <clipPath id="clip0_1013_1585"> <rect width="24" height="24" /> </clipPath> </defs> </svg>` : `<svg xmlns="http://www.w3.org/2000/svg" height="24px" viewBox="0 -960 960 960" width="24px" > <path d="m644-428-58-58q9-47-27-88t-93-32l-58-58q17-8 34.5-12t37.5-4q75 0 127.5 52.5T660-500q0 20-4 37.5T644-428Zm128 126-58-56q38-29 67.5-63.5T832-500q-50-101-143.5-160.5T480-720q-29 0-57 4t-55 12l-62-62q41-17 84-25.5t90-8.5q151 0 269 83.5T920-500q-23 59-60.5 109.5T772-302Zm20 246L624-222q-35 11-70.5 16.5T480-200q-151 0-269-83.5T40-500q21-53 53-98.5t73-81.5L56-792l56-56 736 736-56 56ZM222-624q-29 26-53 57t-41 67q50 101 143.5 160.5T480-280q20 0 39-2.5t39-5.5l-36-38q-11 3-21 4.5t-21 1.5q-75 0-127.5-52.5T300-500q0-11 1.5-21t4.5-21l-84-82Zm319 93Zm-151 75Z" /> </svg>`),
};

/** Crepe with the app's features, in Crepe's own order: cursor, list items,
 *  link tooltips, the block handle and slash menu, the placeholder, code
 *  blocks, tables and the top bar. (Off: the floating toolbar, image
 *  blocks, AI and Crepe's LaTeX.) */
export class Crepe extends CrepeBuilder {
  constructor(c: EditorConfig) {
    super({ root: c.root, defaultValue: c.defaultValue });
    this.addFeature(cursor)
      .addFeature(listItem)
      .addFeature(linkTooltip)
      .addFeature(blockEdit, c.blockEdit)
      .addFeature(placeholder, c.placeholder)
      .addFeature(codeMirror, { ...CODE_DEFAULTS, ...c.codeMirror })
      .addFeature(table)
      .addFeature(topBar, c.topBar);
    // Two of Milkdown's plugins walk the whole document after every
    // change, which a long document feels on each key. One writes an id
    // into every heading: nothing here reads it (links to headings go by
    // the headings' words: headings.ts), and a heading is still drawn
    // with one. The other keeps numbered lists' labels in order:
    // list-order.ts does that a block at a time.
    void this.editor.remove([syncHeadingIdPlugin, syncListOrderPlugin].flat());
    this.editor.use(listOrder);
  }
}
