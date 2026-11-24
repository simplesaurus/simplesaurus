// KaTeX, loaded the first time a document with maths needs it: its code,
// its styles and (as the styles ask for them) its fonts, all files of the
// app, so it works offline. Nothing here runs for a document without maths.

import type { PrintMaths } from "./print";

type Katex = typeof import("katex").default;

let katex: Katex | null = null;
let loading: Promise<Katex> | null = null;

/** Load KaTeX and its styles (once). */
export function loadKatex(): Promise<Katex> {
  return (loading ??= Promise.all([import("katex"), import("katex/dist/katex.min.css")]).then(([m]) => (katex = m.default)));
}

/** KaTeX has loaded: maths can be drawn now. */
export const katexReady = () => katex !== null;

export type Rendered = { html: string; error?: undefined } | { html?: undefined; error: string };

/** Drawn maths, by TeX: a document's formulas are drawn again as it changes. */
const drawn = new Map<string, Rendered>();
const KEEP = 2000;

/** Whether `renderTex` has this TeX already (so it costs nothing). */
export const alreadyDrawn = (tex: string, display: boolean) => drawn.has(`${display ? "D" : "I"}H${tex}`);

/** TeX as HTML, or why it can't be drawn. `mathml`: with MathML for
 *  screen readers (exports). Not in the editor: in Chromium, the first
 *  MathML element switches on its built-in MathML styles for good, whose
 *  `:nth-child` rules make every later change of the page's structure
 *  restyle whole subtrees (opening the guide took twice as long); the
 *  editor names each formula by its TeX instead (maths.ts `drawn`).
 *  KaTeX must have loaded (`loadKatex`). Never throws. */
export function renderTex(tex: string, display: boolean, mathml = false): Rendered {
  const key = `${display ? "D" : "I"}${mathml ? "M" : "H"}${tex}`;
  let out = drawn.get(key);
  if (out) return out;
  if (!katex) return { error: "Maths isn't ready yet" };
  try {
    out = { html: katex.renderToString(tex, { displayMode: display, output: mathml ? "htmlAndMathml" : "html", throwOnError: true, strict: "ignore", maxExpand: 1000, maxSize: 50 }) };
  } catch (e) {
    out = { error: e instanceof Error ? e.message.replace(/^KaTeX parse error: /, "") : String(e) };
  }
  if (drawn.size >= KEEP) drawn.delete(drawn.keys().next().value!);
  drawn.set(key, out);
  return out;
}

/** KaTeX's styles with the fonts in them (as data), for an exported page,
 *  which has nowhere else to find them. Only the WOFF2 fonts: every engine
 *  that shows the page reads them. */
export async function katexStylesInline(): Promise<string> {
  const css = (await import("katex/dist/katex.min.css?inline")).default as string;
  const fonts = new Map<string, string>();
  const urls = [...css.matchAll(/url\(([^)]+\.woff2)\)/g)].map((m) => m[1].replace(/^["']|["']$/g, ""));
  await Promise.all(
    [...new Set(urls)].map(async (u) => {
      if (u.startsWith("data:")) return void fonts.set(u, u);
      const buf = await (await fetch(u)).arrayBuffer();
      let bin = "";
      const bytes = new Uint8Array(buf);
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      fonts.set(u, `data:font/woff2;base64,${btoa(bin)}`);
    }),
  );
  // Each font's sources: its WOFF2, as data; the WOFF and TTF copies go.
  return css.replace(/src:([^;}]+)/g, (all, list: string) => {
    const m = /url\(([^)]+\.woff2)\)/.exec(list);
    if (!m) return all;
    const data = fonts.get(m[1].replace(/^["']|["']$/g, ""));
    return data ? `src:url(${data}) format("woff2")` : all;
  });
}

/** Maths for an exported page (print.ts): KaTeX loaded, its styles with
 *  their fonts. */
export async function exportMaths(): Promise<PrintMaths> {
  const [css] = await Promise.all([katexStylesInline(), loadKatex()]);
  return { css, render: (tex, display) => renderTex(tex, display, true).html ?? null };
}
