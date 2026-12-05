// The Gantt add-on's drawing and editing, with no protocol in it (main.mjs
// has that), so it can be tested on its own.

const DAY = 86_400_000;
const LINE = /^(.+?):\s*(\d{4}-\d{2}-\d{2})\s*->\s*(\d{4}-\d{2}-\d{2})\s*$/;

/** The tasks in a block's source, or the first line that isn't one. */
export function parse(source) {
  const tasks = [];
  const lines = source.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith("#")) continue;
    const m = LINE.exec(line);
    const start = m && Date.parse(m[2] + "T00:00:00Z");
    const end = m && Date.parse(m[3] + "T00:00:00Z");
    if (!m || Number.isNaN(start) || Number.isNaN(end)) return { error: `Line ${i + 1} isn't "Name: YYYY-MM-DD -> YYYY-MM-DD": ${line}` };
    if (end < start) return { error: `Line ${i + 1} ends before it starts: ${line}` };
    tasks.push({ name: m[1].trim(), start, end: end + DAY, from: m[2], to: m[3] });
  }
  if (!tasks.length) return { error: "No tasks yet: write one a line, Name: 2027-01-04 -> 2027-01-15" };
  return { tasks };
}

const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const COLOURS = {
  light: { text: "#1f2328", muted: "#6e7781", grid: "#d8dee4", bar: "#4c78a8" },
  dark: { text: "#e6edf3", muted: "#8b949e", grid: "#30363d", bar: "#6ea8e0" },
};

export function svg(tasks, theme) {
  const c = COLOURS[theme] ?? COLOURS.light;
  const first = Math.min(...tasks.map((t) => t.start));
  const last = Math.max(...tasks.map((t) => t.end));
  const labelW = Math.min(220, 16 + 7.5 * Math.max(...tasks.map((t) => t.name.length)));
  const W = 680;
  const row = 28;
  const top = 28;
  const H = top + row * tasks.length + 8;
  const x = (ms) => labelW + ((ms - first) / Math.max(DAY, last - first)) * (W - labelW - 12);
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="system-ui, sans-serif" font-size="13">`];
  // A line each week (or month, for a long plan), with its date.
  const span = (last - first) / DAY;
  const step = span > 120 ? 30 : span > 35 ? 14 : 7;
  for (let d = first; d <= last; d += step * DAY) {
    const X = x(d).toFixed(1);
    out.push(`<line x1="${X}" y1="${top - 6}" x2="${X}" y2="${H - 4}" stroke="${c.grid}"/>`);
    out.push(`<text x="${X}" y="${top - 12}" fill="${c.muted}" font-size="11" text-anchor="middle">${new Date(d).toISOString().slice(5, 10)}</text>`);
  }
  tasks.forEach((t, i) => {
    const y = top + i * row;
    out.push(`<text x="8" y="${y + 18}" fill="${c.text}">${esc(t.name)}</text>`);
    out.push(`<rect x="${x(t.start).toFixed(1)}" y="${y + 6}" width="${Math.max(3, x(t.end) - x(t.start)).toFixed(1)}" height="16" rx="4" fill="${c.bar}"><title>${esc(`${t.name}: ${t.from} to ${t.to}`)}</title></rect>`);
  });
  out.push("</svg>");
  return out.join("");
}

/** The chart as text, for where there is no picture. */
export function text(tasks) {
  const first = Math.min(...tasks.map((t) => t.start));
  const last = Math.max(...tasks.map((t) => t.end));
  const cols = 40;
  const w = Math.max(...tasks.map((t) => t.name.length));
  const col = (ms) => Math.round(((ms - first) / Math.max(DAY, last - first)) * cols);
  const day = (ms) => new Date(ms).toISOString().slice(0, 10);
  // The first and last dates, over the bars' ends.
  const head = `${" ".repeat(w + 2)}${day(first).padEnd(cols - 10)}${day(last - DAY)}`;
  const bars = tasks.map((t) => `${t.name.padEnd(w)}  ${" ".repeat(col(t.start))}${"█".repeat(Math.max(1, col(t.end) - col(t.start)))}`.trimEnd());
  return [head, ...bars].join("\n");
}

/** Where each ```gantt block's lines are in a document's text. */
export function blocks(doc) {
  const found = [];
  const re = /^```gantt[ \t]*\n([\s\S]*?)^```[ \t]*$/gm;
  for (let m; (m = re.exec(doc)); ) {
    const from = m.index + m[0].indexOf("\n") + 1;
    found.push({ from, to: from + m[1].length, body: m[1] });
  }
  return found;
}

/** A block's body with its task lines in order of start, comments and
 *  blank lines kept where they were. */
export function sorted(body) {
  const lines = body.split("\n");
  const tasks = lines
    .map((l, i) => ({ l, i, m: LINE.exec(l.trim()) }))
    .filter((t) => t.m);
  const order = [...tasks].sort((a, b) => a.m[2].localeCompare(b.m[2]) || a.i - b.i);
  tasks.forEach((t, k) => (lines[t.i] = order[k].l));
  return lines.join("\n");
}

export const ISO = /^\d{4}-\d{2}-\d{2}$/;

