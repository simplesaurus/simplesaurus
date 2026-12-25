// Pen strokes as the model that reads equations (ink2latex) takes them:
// points a twentieth of the writing's height apart, eight numbers each.
//
// From ink2latex's demo/features.js, Copyright (c) 2026 Kazi Abu Rousan,
// under the MIT licence:
//
//   Permission is hereby granted, free of charge, to any person obtaining a
//   copy of this software and associated documentation files (the
//   "Software"), to deal in the Software without restriction, including
//   without limitation the rights to use, copy, modify, merge, publish,
//   distribute, sublicense, and/or sell copies of the Software, and to permit
//   persons to whom the Software is furnished to do so, subject to the
//   following conditions: The above copyright notice and this permission
//   notice shall be included in all copies or substantial portions of the
//   Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
//   EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
//   MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN
//   NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM,
//   DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR
//   OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE
//   USE OR OTHER DEALINGS IN THE SOFTWARE.

export type Spot = { x: number; y: number };

/** Numbers for each point: its place, the way to the next, whether it starts
 *  or ends its stroke, and the way to the stroke's middle. */
export const PER_POINT = 8;
export const MOST_POINTS = 1600;
const STEP = 0.05;

/** The value a share `q` of the way through them, in order. */
function quantile(values: number[], q: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (sorted.length - 1) * q;
  const low = sorted[Math.floor(at)] ?? 0;
  return low + ((sorted[Math.ceil(at)] ?? low) - low) * (at - Math.floor(at));
}

/** A stroke's points `STEP` apart along it, and its end. */
function spaced(points: Spot[]): Spot[] {
  const first = points[0];
  if (!first) return [];
  const kept = [{ ...first, along: 0 }];
  let along = 0;
  for (const [i, p] of points.entries()) {
    const before = points[i - 1];
    const d = before ? Math.hypot(p.x - before.x, p.y - before.y) : 0;
    along += d;
    if (d > 0) kept.push({ ...p, along });
  }
  if (along < STEP) return [first];
  const out: Spot[] = [];
  let i = 1;
  const at = (target: number) => {
    while (i < kept.length - 1 && (kept[i]?.along ?? 0) < target) i++;
    const [a, b] = [kept[i - 1] ?? first, kept[i] ?? first] as typeof kept;
    const share = (target - a!.along) / (b!.along - a!.along);
    out.push({ x: a!.x + share * (b!.x - a!.x), y: a!.y + share * (b!.y - a!.y) });
  };
  for (let n = 0; n * STEP < along; n++) at(n * STEP);
  at(along);
  return out;
}

/** What the model reads: `PER_POINT` numbers a point (none: nothing drawn). */
export function modelInput(strokes: Spot[][]): Float32Array {
  const drawn = strokes.filter((s) => s.length);
  const all = drawn.flat();
  if (!all.length) return new Float32Array();
  const xs = all.map((p) => p.x);
  const ys = all.map((p) => p.y);
  const left = xs.reduce((a, b) => Math.min(a, b), Infinity);
  const top = ys.reduce((a, b) => Math.min(a, b), Infinity);
  const height = quantile(ys, 0.95) - quantile(ys, 0.05);
  const width = quantile(xs, 0.95) - quantile(xs, 0.05);
  const scale = Math.max(height >= 1e-6 ? height : width, 1e-6);
  const rows: number[][] = [];
  for (const stroke of drawn) {
    const points = spaced(stroke.map((p) => ({ x: (p.x - left) / scale, y: (p.y - top) / scale })));
    const middle = { x: points.reduce((n, p) => n + p.x, 0) / points.length, y: points.reduce((n, p) => n + p.y, 0) / points.length };
    for (const [i, p] of points.entries()) {
      const next = points[i + 1] ?? p;
      rows.push([p.x, p.y, next.x - p.x, next.y - p.y, i === 0 ? 1 : 0, i === points.length - 1 ? 1 : 0, middle.x - p.x, middle.y - p.y]);
    }
  }
  if (rows.length <= MOST_POINTS) return Float32Array.from(rows.flat());
  return Float32Array.from(Array.from({ length: MOST_POINTS }, (_, i) => rows[Math.floor((i * (rows.length - 1)) / (MOST_POINTS - 1) + 0.5)] ?? []).flat());
}
