// Writes src/ui-fonts.css, the interface fonts' @font-face rules, from the
// list in src/ui-fonts.ts and the font packages' own rules. Run it after
// changing the list or updating a font package (tests/ui-fonts.test.ts
// says when it's out of date):
//
//   node scripts/ui-fonts.mjs

import fs from "node:fs";
import path from "node:path";
import { UI_FONTS, uiFontFamily } from "../src/ui-fonts.ts";

const root = path.resolve(import.meta.dirname, "..");

/** The characters taken from each font. Not its maths and symbols: only
 *  some have them, and Inter's do for all. */
const SUBSETS = ["latin", "latin-ext", "vietnamese", "cyrillic", "cyrillic-ext", "greek", "greek-ext"];

const face = (f, src, weights, range) =>
  `@font-face {\n  font-family: "${uiFontFamily(f.id)}";\n  font-style: normal;\n  font-display: swap;\n  font-weight: ${weights};\n  size-adjust: ${f.scale}%;\n  src: url("${src}") format("woff2");\n${range ? `  unicode-range: ${range};\n` : ""}}\n`;

export function uiFontsCss() {
  const out = ["/* Written by scripts/ui-fonts.mjs from src/ui-fonts.ts: change those. */\n"];
  for (const f of UI_FONTS) {
    if (!f.from) continue;
    if ("file" in f.from) out.push(face(f, `./fonts/${f.from.file}`, f.from.weights));
    else {
      const pkg = `@fontsource-variable/${f.from.fontsource}`;
      const css = fs.readFileSync(path.join(root, "node_modules", pkg, "wght.css"), "utf8");
      for (const [, subset, body] of css.matchAll(/\/\* \S+?-((?:latin|vietnamese|cyrillic|greek|hebrew|math|symbols)(?:-ext)?)-wght-normal \*\/\s*@font-face \{([^}]*)\}/g)) {
        if (!SUBSETS.includes(subset)) continue;
        const of = (re) => re.exec(body)[1];
        out.push(face(f, `${pkg}/files/${of(/url\(\.\/files\/([^)]+)\)/)}`, of(/font-weight: ([^;]+);/), of(/unicode-range: ([^;]+);/)));
      }
    }
    out.push(`:root[data-ui-font="${f.id}"] { --font-ui: "${uiFontFamily(f.id)}", "Inter Variable", system-ui, sans-serif; }\n`);
  }
  return out.join("\n");
}

if (import.meta.filename === path.resolve(process.argv[1] ?? "")) fs.writeFileSync(path.join(root, "src/ui-fonts.css"), uiFontsCss());
