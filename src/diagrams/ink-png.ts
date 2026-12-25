// A drawing (ink.ts) as a PNG picture, for Word files. Made here, a pixel
// at a time, because the command makes Word files too and has no canvas.
// The picture isn't compressed: the Word file it goes in is.

import { HIGHLIGHT_OPACITY, inOrder, inkCurves, lightInk, readInk, type InkStroke } from "./ink";

interface Segment {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  r: number;
}

/** Straight pieces of each curve: short enough to look round. */
const PIECES = 6;

function segments(stroke: InkStroke, scale: number): Segment[] {
  return inkCurves(stroke).flatMap(({ from, by, to, width }) => {
    const on = (t: number) => {
      const u = 1 - t;
      return { x: (u * u * from.x + 2 * u * t * by.x + t * t * to.x) * scale, y: (u * u * from.y + 2 * u * t * by.y + t * t * to.y) * scale };
    };
    return Array.from({ length: PIECES }, (_, i) => {
      const a = on(i / PIECES);
      const b = on((i + 1) / PIECES);
      return { ax: a.x, ay: a.y, bx: b.x, by: b.y, r: Math.max(0.5, (width * scale) / 2) };
    });
  });
}

/** Draw one stroke on the picture (`rgb`, three bytes a pixel). */
function paint(rgb: Uint8Array, w: number, h: number, stroke: InkStroke, scale: number) {
  const hex = lightInk(stroke.colour);
  const ink = [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16));
  const strength = stroke.tool === "highlighter" ? HIGHLIGHT_OPACITY : 1;
  // How much of each pixel the stroke covers, its most over all its pieces:
  // where a stroke crosses itself it is no darker.
  const cover = new Map<number, number>();
  for (const { ax, ay, bx, by, r } of segments(stroke, scale)) {
    const dx = bx - ax;
    const dy = by - ay;
    const long = dx * dx + dy * dy;
    const x1 = Math.min(w - 1, Math.ceil(Math.max(ax, bx) + r));
    const y1 = Math.min(h - 1, Math.ceil(Math.max(ay, by) + r));
    for (let y = Math.max(0, Math.floor(Math.min(ay, by) - r)); y <= y1; y++)
      for (let x = Math.max(0, Math.floor(Math.min(ax, bx) - r)); x <= x1; x++) {
        const px = x + 0.5 - ax;
        const py = y + 0.5 - ay;
        const t = long ? Math.min(1, Math.max(0, (px * dx + py * dy) / long)) : 0;
        const c = Math.min(1, r + 0.5 - Math.hypot(px - dx * t, py - dy * t));
        const i = y * w + x;
        if (c > 0 && c > (cover.get(i) ?? 0)) cover.set(i, c);
      }
  }
  for (const [i, c] of cover)
    ink.forEach((to, k) => {
      const was = rgb[i * 3 + k] ?? 255;
      rgb[i * 3 + k] = Math.round(was + (to - was) * c * strength);
    });
}

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (const v of b) c = (CRC[(c ^ v) & 255] ?? 0) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function adler32(b: Uint8Array): number {
  let a = 1;
  let s = 0;
  for (const v of b) {
    a = (a + v) % 65521;
    s = (s + a) % 65521;
  }
  return ((s << 16) | a) >>> 0;
}

const u32 = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
function join(parts: (Uint8Array | number[])[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
function chunk(type: string, data: Uint8Array): Uint8Array {
  const body = join([[...type].map((c) => c.charCodeAt(0)), data]);
  return join([u32(data.length), body, u32(crc32(body))]);
}

/** Bytes in the form a PNG wants, stored as they are. */
function stored(raw: Uint8Array): Uint8Array {
  const parts: (Uint8Array | number[])[] = [[0x78, 0x01]];
  const MOST = 65535;
  for (let at = 0; at < raw.length; at += MOST) {
    const part = raw.subarray(at, at + MOST);
    const n = part.length;
    parts.push([at + MOST >= raw.length ? 1 : 0, n & 255, n >> 8, ~n & 255, (~n >> 8) & 255], part);
  }
  parts.push(u32(adler32(raw)));
  return join(parts);
}

/** The drawing as a PNG on white, `width` pixels wide at most. */
export function inkPng(source: string, width = 1600): Uint8Array {
  const ink = readInk(source);
  const scale = Math.min(1, width / ink.width, 4000 / ink.height);
  const w = Math.max(1, Math.round(ink.width * scale));
  const h = Math.max(1, Math.round(ink.height * scale));
  const rgb = new Uint8Array(w * h * 3).fill(255);
  for (const s of inOrder(ink.strokes)) paint(rgb, w, h, s, scale);
  // Each row of a PNG starts with how it is filtered: 0, not at all.
  const rows = new Uint8Array(h * (w * 3 + 1));
  for (let y = 0; y < h; y++) rows.set(rgb.subarray(y * w * 3, (y + 1) * w * 3), y * (w * 3 + 1) + 1);
  return join([[137, 80, 78, 71, 13, 10, 26, 10], chunk("IHDR", join([u32(w), u32(h), [8, 2, 0, 0, 0]])), chunk("IDAT", stored(rows)), chunk("IEND", new Uint8Array())]);
}
