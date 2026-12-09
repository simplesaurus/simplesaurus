// A character canvas for box-drawing diagrams.
//
// Lines are recorded as connection bits per cell (up/down/left/right) and only
// turned into glyphs at render time, so a branch, crossing or box edge that a
// line attaches to automatically gets the right junction (├ ┬ ┼ ...).

export const U = 1, D = 2, L = 4, R = 8;

const GLYPH: Record<number, string> = {
  [U]: "│", [D]: "│", [U | D]: "│",
  [L]: "─", [R]: "─", [L | R]: "─",
  [D | R]: "┌", [D | L]: "┐", [U | R]: "└", [U | L]: "┘",
  [U | D | R]: "├", [U | D | L]: "┤", [D | L | R]: "┬", [U | L | R]: "┴",
  [U | D | L | R]: "┼",
};

/** Display width in a monospace font: CJK and most emoji take two cells. */
export function charWidth(ch: string): number {
  const cp = ch.codePointAt(0)!;
  if (cp === 0x200d || (cp >= 0xfe00 && cp <= 0xfe0f) || (cp >= 0x300 && cp <= 0x36f)) return 0;
  const wide =
    (cp >= 0x1100 && cp <= 0x115f) ||
    (cp >= 0x2e80 && cp <= 0xa4cf) ||
    (cp >= 0xac00 && cp <= 0xd7a3) ||
    (cp >= 0xf900 && cp <= 0xfaff) ||
    (cp >= 0xfe30 && cp <= 0xfe4f) ||
    (cp >= 0xff00 && cp <= 0xff60) ||
    (cp >= 0xffe0 && cp <= 0xffe6) ||
    (cp >= 0x1f300 && cp <= 0x1faff) ||
    (cp >= 0x20000 && cp <= 0x3fffd);
  return wide ? 2 : 1;
}

export function strWidth(s: string): number {
  let w = 0;
  for (const ch of s) w += charWidth(ch);
  return w;
}

/** A double border's characters, where a single line may meet it. */
const DOUBLE: Record<number, string> = {
  [L | R]: "═", [U | D]: "║",
  [D | R]: "╔", [D | L]: "╗", [U | R]: "╚", [U | L]: "╝",
  [L | R | U]: "╧", [L | R | D]: "╤", [U | D | R]: "╟", [U | D | L]: "╢",
};

/** A dashed border's characters; where lines meet it, they join as usual. */
const DASHED: Record<number, string> = { [L | R]: "╌", [U | D]: "╎" };
const STYLES = { double: DOUBLE, dashed: DASHED };

export class Canvas {
  private bits = new Map<string, number>();
  /** Cells of borders drawn double or dashed. */
  private styled = new Map<string, keyof typeof STYLES>();
  private text = new Map<string, string>();
  width = 0;
  height = 0;

  private grow(r: number, c: number) {
    this.width = Math.max(this.width, c + 1);
    this.height = Math.max(this.height, r + 1);
  }

  private mark(r: number, c: number, b: number) {
    const k = `${r},${c}`;
    this.bits.set(k, (this.bits.get(k) ?? 0) | b);
    this.grow(r, c);
  }

  hline(r: number, c1: number, c2: number) {
    if (c1 > c2) [c1, c2] = [c2, c1];
    for (let c = c1; c <= c2; c++) this.mark(r, c, (c > c1 ? L : 0) | (c < c2 ? R : 0));
  }

  vline(c: number, r1: number, r2: number) {
    if (r1 > r2) [r1, r2] = [r2, r1];
    for (let r = r1; r <= r2; r++) this.mark(r, c, (r > r1 ? U : 0) | (r < r2 ? D : 0));
  }

  box(r: number, c: number, w: number, h: number) {
    this.hline(r, c, c + w - 1);
    this.hline(r + h - 1, c, c + w - 1);
    this.vline(c, r, r + h - 1);
    this.vline(c + w - 1, r, r + h - 1);
  }

  /** A box with `label` centred on its second row (the middle one when it's
   *  three rows high). Returns the box width. */
  labelBox(r: number, c: number, label: string, w = strWidth(label) + 4, h = 3): number {
    this.box(r, c, w, h);
    this.put(r + 1, c + Math.floor((w - strWidth(label)) / 2), label);
    return w;
  }

  /** Draw a box's border double (╔═╗, the one that stands out; lines that
   *  meet it stay single: ╤ ╧ ╟ ╢) or dashed (╌ ╎, something gone). */
  styleBox(r: number, c: number, w: number, h: number, style: keyof typeof STYLES) {
    for (let x = c; x < c + w; x++) this.styled.set(`${r},${x}`, style).set(`${r + h - 1},${x}`, style);
    for (let y = r; y < r + h; y++) this.styled.set(`${y},${c}`, style).set(`${y},${c + w - 1}`, style);
  }

  /** Write text; it takes precedence over any line in the same cells. */
  put(r: number, c: number, s: string) {
    for (const ch of s) {
      const w = charWidth(ch);
      if (w === 0) {
        // Combining mark: attach to the previous character.
        const k = `${r},${c - 1}`;
        this.text.set(k, (this.text.get(k) ?? "") + ch);
        continue;
      }
      this.text.set(`${r},${c}`, ch);
      if (w === 2) this.text.set(`${r},${c + 1}`, "");
      this.grow(r, c + w - 1);
      c += w;
    }
  }

  has(r: number, c: number): boolean {
    return this.bits.has(`${r},${c}`) || this.text.has(`${r},${c}`);
  }

  render(): string {
    const rows: string[] = [];
    for (let r = 0; r < this.height; r++) {
      let line = "";
      for (let c = 0; c < this.width; c++) {
        const k = `${r},${c}`;
        const t = this.text.get(k);
        if (t !== undefined) line += t;
        else {
          const b = this.bits.get(k);
          const style = this.styled.get(k);
          line += b ? ((style && STYLES[style][b]) || GLYPH[b]) : " ";
        }
      }
      rows.push(line.trimEnd());
    }
    while (rows.length && rows[rows.length - 1] === "") rows.pop();
    return rows.join("\n");
  }
}
