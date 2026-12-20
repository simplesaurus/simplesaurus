// Writes the @font-face rules of the fonts chosen in Settings → Appearance:
// src/ui-fonts.css from the list in src/ui-fonts.ts (the interface's), and
// src/doc-fonts.css from src/doc-fonts.ts (the documents'), using the font
// packages' own rules. Run it after changing a list or updating a font
// package (tests/ui-fonts.test.ts and tests/doc-fonts.test.ts say when
// either is out of date):
//
//   node scripts/ui-fonts.mjs

import fs from "node:fs";
import path from "node:path";
import { UI_FONTS, uiFontFamily } from "../src/ui-fonts.ts";
import { DOC_FONTS, docFontFamily } from "../src/doc-fonts.ts";

const root = path.resolve(import.meta.dirname, "..");

/** The characters taken from each font. Not its maths and symbols: only
 *  some have them, and Inter's do for all. */
const SUBSETS = ["latin", "latin-ext", "vietnamese", "cyrillic", "cyrillic-ext", "greek", "greek-ext"];

/** One @font-face rule. `adjust`: its size-adjust, in percent. */
const face = ({ family, src, format = "woff2", style = "normal", weight, range, adjust }) =>
  `@font-face {\n  font-family: "${family}";\n  font-style: ${style};\n  font-display: swap;\n  font-weight: ${weight};\n${adjust ? `  size-adjust: ${adjust}%;\n` : ""}  src: url("${src}") format("${format}");\n${range ? `  unicode-range: ${range};\n` : ""}}\n`;

/** The faces a font package's stylesheet declares, in SUBSETS, each with
 *  its file as the app imports it, its weight, style and characters. */
function packageFaces(pkg, sheet) {
  const file = path.join(root, "node_modules", pkg, sheet);
  if (!fs.existsSync(file)) return [];
  const css = fs.readFileSync(file, "utf8");
  const out = [];
  for (const [, subset, body] of css.matchAll(/\/\* \S+?-((?:latin|vietnamese|cyrillic|greek|hebrew|math|symbols)(?:-ext)?)-(?:wght|\d+)(?:-normal|-italic)? \*\/\s*@font-face \{([^}]*)\}/g)) {
    if (!SUBSETS.includes(subset)) continue;
    const of = (re) => re.exec(body)[1];
    out.push({ src: `${pkg}/files/${of(/url\(\.\/files\/([^)]+\.woff2)\)/)}`, weight: of(/font-weight: ([^;]+);/), style: of(/font-style: ([^;]+);/), range: of(/unicode-range: ([^;]+);/) });
  }
  return out;
}

export function uiFontsCss() {
  const out = ["/* Written by scripts/ui-fonts.mjs from src/ui-fonts.ts: change those. */\n"];
  for (const f of UI_FONTS) {
    if (!f.from) continue;
    const family = uiFontFamily(f.id);
    const faces = "file" in f.from ? [{ src: `./fonts/${f.from.file}`, weight: f.from.weights }] : packageFaces(`@fontsource-variable/${f.from.fontsource}`, "wght.css");
    for (const x of faces) out.push(face({ ...x, family, style: "normal", adjust: f.scale }));
    out.push(`:root[data-ui-font="${f.id}"] { --font-ui: "${family}", "Inter Variable", system-ui, sans-serif; }\n`);
  }
  return out.join("\n");
}

export function docFontsCss() {
  const out = ["/* Written by scripts/ui-fonts.mjs from src/doc-fonts.ts: change those. */\n"];
  for (const f of DOC_FONTS) {
    const family = docFontFamily(f.id);
    const from = f.from;
    const faces =
      "family" in from
        ? []
        : "fontsource" in from
          ? ["wght.css", "wght-italic.css"].flatMap((s) => packageFaces(`@fontsource-variable/${from.fontsource}`, s))
          : "static" in from
            ? ["400.css", "400-italic.css", "700.css", "700-italic.css"].flatMap((s) => packageFaces(`@fontsource/${from.static}`, s))
            : "file" in from
              ? [{ src: `./fonts/${from.file}`, weight: from.weights }]
              : from.kept.map((k) => ({ src: `./fonts/${k.file}`, format: "opentype", style: k.style, weight: k.weight }));
    for (const x of faces) out.push(face({ ...x, family }));
    out.push(`:root[data-doc-font="${f.id}"] { --font-doc: "${family}", ${f.kind === "serif" ? "serif" : "sans-serif"}; --doc-size: ${f.size}px; }\n`);
  }
  return out.join("\n");
}

if (import.meta.filename === path.resolve(process.argv[1] ?? "")) {
  fs.writeFileSync(path.join(root, "src/ui-fonts.css"), uiFontsCss());
  fs.writeFileSync(path.join(root, "src/doc-fonts.css"), docFontsCss());
}
