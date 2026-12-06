// Base16 colour schemes (https://github.com/tinted-theming/home): sixteen
// colours, base00 to base0F, each with a stated job. base00 to base07 run
// from the background to the brightest words; base08 to base0F are accents.
// Base24 schemes are read too: their eight more colours aren't needed.
//
// A scheme file is YAML, in one of two shapes:
//
//   system: "base16"            scheme: "Name"
//   name: "Name"                author: "Someone"
//   variant: "dark"             base00: "181818"
//   palette:                    …
//     base00: "#181818"
//     …

import { luminance, parseHex, toHex } from "./colour";
import type { Palette, Role } from "./palette";

const SLOTS = ["base00", "base01", "base02", "base03", "base04", "base05", "base06", "base07", "base08", "base09", "base0A", "base0B", "base0C", "base0D", "base0E", "base0F"] as const;
type Slot = (typeof SLOTS)[number];

/** Which Base16 colour each role takes, after the scheme's styling guide
 *  (base08 is "diff deleted", base0B "diff inserted", base0D "functions,
 *  headings", and so on). The guide names no accent: base0D is the custom. */
const ROLE_SLOT: Record<Role, Slot> = {
  page: "base00",
  chrome: "base00",
  canvas: "base01",
  surface: "base01",
  raised: "base02",
  border: "base02",
  text: "base05",
  muted: "base04",
  accent: "base0D",
  second: "base0C",
  danger: "base08",
  insert: "base0B",
  remove: "base08",
  note: "base0A",
  agent: "base0E",
  warning: "base09",
  info: "base0D",
  codeKeyword: "base0E",
  codeLiteral: "base09",
  codeComment: "base03",
  codeType: "base0A",
};

/** A scheme file as a palette. Throws, in words for the person who chose
 *  the file, if it isn't a Base16 scheme. */
export function readBase16(text: string): Palette {
  const fields = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    // `key: value`, at any indent (the colours may be under `palette:`),
    // the value in quotes or not, with a comment after it or not.
    const m = /^\s*([A-Za-z][\w-]*)\s*:\s*(?:"([^"]*)"|'([^']*)'|([^#\s][^#]*?))?\s*(?:#.*)?$/.exec(line);
    if (m?.[1]) fields.set(m[1].toLowerCase(), (m[2] ?? m[3] ?? m[4] ?? "").trim());
  }
  const slots = {} as Record<Slot, string>;
  const missing: string[] = [];
  for (const slot of SLOTS) {
    const rgb = parseHex(fields.get(slot.toLowerCase()) ?? "");
    if (rgb) slots[slot] = toHex(rgb);
    else missing.push(slot);
  }
  if (missing.length === SLOTS.length) throw new Error("This isn't a Base16 scheme: it has no base00 to base0F colours.");
  if (missing.length) throw new Error(`This Base16 scheme is missing ${missing.join(", ")}.`);
  const named = fields.get("variant");
  // (Schemes older than the `variant` field: by which is brighter.)
  const variant = named === "light" || named === "dark" ? named : luminance(slots.base00) > luminance(slots.base05) ? "light" : "dark";
  const colours = Object.fromEntries((Object.keys(ROLE_SLOT) as Role[]).map((r) => [r, slots[ROLE_SLOT[r]]])) as Record<Role, string>;
  return { name: fields.get("name") || fields.get("scheme") || "Base16 scheme", variant, colours };
}
