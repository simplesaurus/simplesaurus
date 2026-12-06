// The colour schemes that come with Simplesaurus: the files in schemes/,
// from Tinted Theming's collection (https://github.com/tinted-theming/schemes,
// MIT: schemes/LICENSE, which scripts/notices.mjs puts in the app's
// licences). To include another: put its file there.

import type { StoredScheme } from "./formats";
import { schemeFromFile } from "./formats";

const files = import.meta.glob<string>("./schemes/*.yaml", { query: "?raw", import: "default", eager: true });

/** By name, as the Colour scheme list shows them. */
export const BUILTIN_SCHEMES: StoredScheme[] = Object.entries(files)
  .map(([file, text]) => schemeFromFile(text, file))
  .sort((a, b) => a.name.localeCompare(b.name));
