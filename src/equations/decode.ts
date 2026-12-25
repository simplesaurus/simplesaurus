// From what the model thinks comes next to the likeliest LaTeX. No model
// here (`next` asks it), so it can be tested alone.

const START = 1;
const END = 2;
const MOST_TOKENS = 160;

/** How likely each token is next, after each of `written` (all one length),
 *  one row after another. */
export type Next = (written: number[][]) => Promise<Float32Array>;

interface Try {
  tokens: number[];
  /** The log of how likely it is. */
  score: number;
}

/** The likeliest run of tokens, following the best `tries` at once: one
 *  that starts well can end badly. */
export async function likeliest(next: Next, tries: number, stopped = () => false): Promise<number[]> {
  let open: Try[] = [{ tokens: [START], score: 0 }];
  let best: Try | null = null;
  while (open.length && (open[0]?.tokens.length ?? 0) <= MOST_TOKENS && !stopped()) {
    const said = await next(open.map((t) => t.tokens));
    const size = said.length / open.length;
    const found: Try[] = [];
    for (const [row, t] of open.entries()) {
      const logits = said.subarray(row * size, (row + 1) * size);
      const top = logits.reduce((a, b) => Math.max(a, b), -Infinity);
      const all = Math.log(logits.reduce((n, v) => n + Math.exp(v - top), 0)) + top;
      const order = Array.from(logits.keys()).filter((i) => i >= END).sort((a, b) => (logits[b] ?? 0) - (logits[a] ?? 0));
      for (const token of order.slice(0, tries)) found.push({ tokens: [...t.tokens, token], score: t.score + (logits[token] ?? 0) - all });
    }
    found.sort((a, b) => b.score - a.score);
    open = [];
    for (const t of found.slice(0, tries)) {
      if (t.tokens.at(-1) !== END) open.push(t);
      else if (!best || t.score > best.score) best = t;
    }
    // A longer one is only ever less likely than it is now.
    const ended = best;
    if (ended) open = open.filter((t) => t.score > ended.score);
  }
  return (best ?? open[0])?.tokens.filter((t) => t > END) ?? [];
}

const FUNCTIONS = ["arcsin", "arccos", "arctan", "sinh", "cosh", "tanh", "sin", "cos", "tan", "cot", "sec", "csc", "log", "exp", "lim", "max", "min", "det", "sup", "inf", "ln"];

/** Tokens as LaTeX to read and change: names of functions written letter by
 *  letter made commands (`s i n x`: `\sin x`), and a space only where a
 *  command would run into a letter. */
export function latexOf(tokens: string[]): string {
  const letter = (t: string | undefined) => !!t && /^[a-z]$/i.test(t);
  const out: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const name = letter(tokens[i - 1]) ? undefined : FUNCTIONS.find((f) => tokens.slice(i, i + f.length).join("") === f && tokens.slice(i, i + f.length).length === f.length);
    if (name) {
      out.push(`\\${name}`);
      i += name.length - 1;
    } else out.push(tokens[i] ?? "");
  }
  return out.reduce((tex, t) => (/\\[a-z]+$/i.test(tex) && /^[a-z]/i.test(t) ? `${tex} ${t}` : tex + t), "");
}
