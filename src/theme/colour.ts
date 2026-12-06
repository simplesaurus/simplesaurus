// Colour arithmetic for themes (palette.ts): hex in, hex out.

export type Rgb = [number, number, number];

/** "#rrggbb", "rrggbb" or "#rgb" as numbers; null if it isn't a colour. */
export function parseHex(s: string): Rgb | null {
  const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(s.trim());
  if (!m) return null;
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join("") : m[1];
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as Rgb;
}

export const toHex = (c: Rgb): string => `#${c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, "0")).join("")}`;

/** `a` with `share` (0 to 1) of `b` mixed in. */
export function mix(a: string, b: string, share: number): string {
  const x = parseHex(a)!;
  const y = parseHex(b)!;
  return toHex(x.map((v, i) => v + (y[i] - v) * share) as Rgb);
}

/** A colour at an opacity, as CSS. */
export const alpha = (c: string, a: number): string => `rgb(${parseHex(c)!.join(" ")} / ${a})`;

/** WCAG relative luminance, 0 (black) to 1 (white). */
export function luminance(c: string): number {
  const [r, g, b] = parseHex(c)!.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio of two colours, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/** `fg`, moved towards black or white (whichever is further from `bg`)
 *  until it reads on `bg` at `min` contrast. A colour that already does
 *  is returned as it is. */
export function readable(fg: string, bg: string, min: number): string {
  if (contrast(fg, bg) >= min) return fg;
  const end = luminance(bg) > 0.4 ? "#000000" : "#ffffff";
  for (let share = 0.1; share < 1; share += 0.1) {
    const c = mix(fg, end, share);
    if (contrast(c, bg) >= min) return c;
  }
  return end;
}
