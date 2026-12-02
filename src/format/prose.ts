// The parts of a Markdown file that are prose: everything but code blocks
// (fenced with ``` or ~~~) and inline code spans (between runs of
// backticks). What rewrites text by pattern (a figure's number, a
// reference) goes through here, so an example written in code is left
// exactly as it was typed.

/** The spans of `md` that are code: [from, to) pairs, in order. */
export function codeSpans(md: string): [number, number][] {
  const out: [number, number][] = [];
  let at = 0;
  let fence: { mark: string; from: number } | null = null;
  const lines = md.split("\n");
  const prose: [number, number][] = [];
  for (const line of lines) {
    const end = at + line.length;
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (fence) {
      if (f && f[1][0] === fence.mark[0] && f[1].length >= fence.mark.length && !line.slice(f[0].length).trim()) {
        out.push([fence.from, end]);
        fence = null;
      }
    } else if (f && !(f[1][0] === "`" && line.slice(f[0].length).includes("`"))) {
      fence = { mark: f[1], from: at };
    } else prose.push([at, end]);
    at = end + 1;
  }
  if (fence) out.push([fence.from, md.length]);
  // Inline code: a run of backticks to the next run of the same length,
  // within one paragraph (a blank line ends the search, as in CommonMark).
  let para: [number, number] | null = null;
  const paras: [number, number][] = [];
  for (const [from, to] of prose) {
    if (from === to || !md.slice(from, to).trim()) {
      if (para) paras.push(para);
      para = null;
    } else if (para && para[1] + 1 === from) para[1] = to;
    else {
      if (para) paras.push(para);
      para = [from, to];
    }
  }
  if (para) paras.push(para);
  for (const [from, to] of paras) {
    const text = md.slice(from, to);
    const runs = [...text.matchAll(/`+/g)];
    for (let i = 0; i < runs.length; i++) {
      const close = runs.findIndex((r, j) => j > i && r[0].length === runs[i][0].length);
      if (close < 0) continue;
      out.push([from + runs[i].index, from + runs[close].index + runs[close][0].length]);
      i = close;
    }
  }
  return out.sort((a, b) => a[0] - b[0]);
}

/** `md` with `change` applied to each stretch of prose, code left as it is. */
export function mapProse(md: string, change: (prose: string) => string): string {
  if (!md.includes("`") && !md.includes("~~~")) return change(md);
  let out = "";
  let at = 0;
  for (const [from, to] of codeSpans(md)) {
    if (from < at) continue;
    out += change(md.slice(at, from)) + md.slice(from, to);
    at = to;
  }
  return out + change(md.slice(at));
}

/** Every match of `re` (a global pattern) in the prose of `md`, with its
 *  place in the whole file as `index`. */
export function matchProse(md: string, re: RegExp): RegExpMatchArray[] {
  const code = md.includes("`") || md.includes("~~~") ? codeSpans(md) : [];
  return [...md.matchAll(re)].filter((m) => !code.some(([from, to]) => m.index >= from && m.index < to));
}
