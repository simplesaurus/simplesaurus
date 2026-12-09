// Stacked bars: each bar split into its parts, every bar on one scale, the
// parts shaded alike wherever they appear and named underneath. For the
// parts of a total, and totals side by side: a disk by what fills it, a
// day by ticket and no ticket, mistakes by where they come from. With
// `target: 0.954`, a line where the bars are meant to reach.
//
//   Disk  │█████████████████████████▓▓▓▓▓▓▓▓▓▓▓▓▓▓▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒▒░░░░ 96 GB
//
//   █ Docker 40   ▓ cargo 23   ▒ /home 26   ░ free 7
//
// A bar is "Label: part value, part value, … unit"; a part's name is the
// words before its number, and a bar of one number has no parts.

import { strWidth } from "./canvas";
import { fmt, lines } from "./charts";

export const STACK_WIDTH = 48;
/** Shades for the parts, darkest first: more parts than this can't be told apart. */
export const SHADES = ["█", "▓", "▒", "░", "▞"];

interface Part { name: string; value: number; written: string }

/** A bar's total as written: a single number as it was typed (0.892 stays
 *  0.892), a sum worked out. */
const totalText = (b: StackBar) => `${b.parts.length === 1 ? b.parts[0]!.written : fmt(b.total)}${b.unit ? ` ${b.unit}` : ""}`;
export interface StackBar { label: string; parts: Part[]; unit: string; total: number }

const NUMBER = /(-?\d[\d,_]*(?:\.\d+)?(?:e-?\d+)?)/i;

/** "Docker 40" → name Docker, 40; "40 GB" → no name, 40, unit GB. */
function readPart(text: string): (Part & { unit: string }) | null {
  const m = new RegExp(`^(.*?)\\s*${NUMBER.source}\\s*(\\S*)$`, "i").exec(text.trim());
  if (!m) return null;
  const value = Number(m[2]!.replace(/[,_]/g, ""));
  return Number.isFinite(value) ? { name: m[1]!.trim(), value, written: m[2]!, unit: m[3]! } : null;
}

export function readStack(src: string): { bars: StackBar[]; target: number | null; targetText: string; problems: string[] } {
  const bars: StackBar[] = [];
  const problems: string[] = [];
  let target: number | null = null;
  let targetText = "";
  for (const line of lines(src)) {
    const i = line.indexOf(":");
    if (i < 0) {
      problems.push(`“${line}” has no colon: write it as “Disk: Docker 40, cargo 23 GB”.`);
      continue;
    }
    const label = line.slice(0, i).trim();
    const rest = line.slice(i + 1).trim();
    if (/^target$/i.test(label)) {
      const p = readPart(rest);
      if (p && !p.name) [target, targetText] = [p.value, p.written];
      else problems.push(`target should be a number: “${rest}”.`);
      continue;
    }
    const parts: Part[] = [];
    let unit = "";
    for (const text of rest.split(/,\s+|,(?=\D)/).filter((t) => t.trim())) {
      const p = readPart(text);
      if (!p) problems.push(`“${text.trim()}” in “${label}” has no number.`);
      else if (p.value < 0) problems.push(`“${text.trim()}” in “${label}” is negative, and is left out.`);
      else {
        parts.push({ name: p.name, value: p.value, written: p.written });
        if (p.unit) unit = p.unit;
      }
    }
    bars.push({ label, parts, unit, total: parts.reduce((s, p) => s + p.value, 0) });
  }
  return { bars, target, targetText, problems };
}

/** Every part name, in the order first met: each keeps one shade. */
const partNames = (bars: StackBar[]) => [...new Set(bars.flatMap((b) => b.parts.map((p) => p.name)).filter(Boolean))];

export function stackChart(src: string): string {
  const { bars, target, targetText } = readStack(src);
  if (!bars.length) return "";
  const names = partNames(bars);
  const shade = (name: string) => SHADES[Math.min(names.indexOf(name), SHADES.length - 1)] ?? SHADES[0]!;
  const max = Math.max(...bars.map((b) => b.total), target ?? 0);
  const labelW = Math.max(...bars.map((b) => strWidth(b.label)));
  const cols = (v: number) => (max > 0 ? Math.round((v / max) * STACK_WIDTH) : 0);
  const out = bars.map((b) => {
    let used = 0;
    let acc = 0;
    let bar = "";
    for (const p of b.parts) {
      acc += p.value;
      const end = cols(acc);
      bar += (p.name ? shade(p.name) : "█").repeat(end - used);
      used = end;
    }
    const cells = [...bar.padEnd(STACK_WIDTH, " ")];
    if (target !== null) cells[Math.min(STACK_WIDTH - 1, cols(target))] = "┃";
    const total = totalText(b);
    return `${b.label}${" ".repeat(labelW - strWidth(b.label))} │${cells.join("")} ${total}`.trimEnd();
  });
  if (target !== null) {
    const at = labelW + 2 + Math.min(STACK_WIDTH - 1, cols(target));
    const words = `target ${targetText}`;
    out.push(at + 2 + strWidth(words) <= labelW + 2 + STACK_WIDTH + 8 ? `${" ".repeat(at)}▲ ${words}` : `${" ".repeat(Math.max(0, at - strWidth(words) - 1))}${words} ▲`);
  }
  if (names.length) {
    const sums = names.map((n) => bars.reduce((s, b) => s + b.parts.filter((p) => p.name === n).reduce((t, p) => t + p.value, 0), 0));
    // With one bar, each part's value; with several, just the names.
    out.push("", names.map((n, i) => `${shade(n)} ${n}${bars.length === 1 ? ` ${fmt(sums[i]!)}` : ""}`).join("   "));
  }
  return out.join("\n");
}

export function stackWarnings(src: string): string[] {
  const { bars, problems } = readStack(src);
  const out = [...problems];
  if (!bars.length) out.push("No bars: add a line like “Disk: Docker 40, cargo 23, free 7 GB”.");
  const names = partNames(bars);
  if (names.length > SHADES.length) out.push(`${names.length} parts, more than the ${SHADES.length} shades that can be told apart: the last ones share a shade. Put the small ones together as “other”.`);
  const units = [...new Set(bars.map((b) => b.unit))];
  if (units.length > 1) out.push(`The bars have different units (${units.map((u) => u || "none").join(", ")}), and are drawn by their numbers alone.`);
  return out;
}

/** In plain English: each bar's total and its parts with their shares. */
export function stackInWords(src: string): string {
  const { bars, target, targetText } = readStack(src);
  if (!bars.length) return "Stacked bars with nothing in them.";
  const says = bars.map((b) => {
    const total = totalText(b);
    const parts = b.parts.filter((p) => p.name).map((p) => `${p.name} ${p.written} (${b.total ? Math.round((p.value / b.total) * 100) : 0}%)`);
    return parts.length ? `${b.label}: ${total} in all, ${parts.join(", ")}.` : `${b.label}: ${total}.`;
  });
  const goal = target !== null ? ` The target is ${targetText}.` : "";
  return [`Stacked bars, ${bars.length} bar${bars.length === 1 ? "" : "s"}.`, ...says].join(" ") + goal;
}
