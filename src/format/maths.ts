// Maths in Markdown, as Obsidian and Pandoc write it: inline `$…$` and
// blocks of `$$` on their own lines. No KaTeX here (that loads only when a
// document has maths: src/maths-render.ts); this is the syntax, shared by
// the editor, the writer, word counts, checks, exports and thumbnails.
//
// Inline maths follows Pandoc's rule, so prices stay text: the opening `$`
// has a non-space character right after it, the closing `$` a non-space
// character right before it and no digit right after it. "It costs $5 and
// $10", "$5–$10" and "USD$20" are text; "$x$", "$5$" and "$a b$" are maths.
// `$$…$$` within a line is displayed maths, with no rule about spaces.
// `\$` is a dollar sign, never maths; inside maths, `\$` doesn't end it.
//
// A block is a line of only `$$` (two or more), the maths, and a line of
// at least as many `$`. Anything after the opening `$$` on its line makes it
// an ordinary paragraph, so "$$$ for the premium tier" never swallows what
// follows; `$$x$$` alone on a line is inline displayed maths.

import type { Code, CompileContext, Construct, Effects, Extension, HtmlExtension, State, Token, TokenizeContext } from "micromark-util-types";
import { math } from "micromark-extension-math";
import { markdownLineEnding, markdownSpace } from "micromark-util-character";

const DOLLAR = 36;
const BACKSLASH = 92;
const isDigit = (code: Code) => code !== null && code >= 48 && code <= 57;
const isSpace = (code: Code) => code === null || markdownLineEnding(code) || markdownSpace(code);

// ------------------------------------------------------------ in micromark

/** Inline maths, with Pandoc's rule. Tokens as micromark-extension-math's
 *  own, so mdast-util-math reads them. */
const mathText: Construct = {
  name: "mathText",
  tokenize: tokenizeMathText,
  resolve: (events) => events,
  // Not right after another `$` (that one would have started it).
  previous(this: TokenizeContext, code: Code) {
    return code !== DOLLAR || this.events[this.events.length - 1][1].type === "characterEscape";
  },
};

function tokenizeMathText(this: TokenizeContext, effects: Effects, ok: State, nok: State): State {
  let sizeOpen = 0;
  let size = 0;
  // The character before the current one was a space (for the closing rule).
  let afterSpace = false;
  let token: ReturnType<Effects["enter"]>;
  const start: State = (code) => {
    effects.enter("mathText");
    effects.enter("mathTextSequence");
    return sequenceOpen(code);
  };
  const sequenceOpen: State = (code) => {
    if (code === DOLLAR) {
      effects.consume(code);
      sizeOpen++;
      return sequenceOpen;
    }
    // A single `$` must be followed by a non-space.
    if (sizeOpen === 1 && isSpace(code)) return nok(code);
    effects.exit("mathTextSequence");
    return between(code);
  };
  const between: State = (code) => {
    if (code === null) return nok(code);
    if (code === DOLLAR) {
      token = effects.enter("mathTextSequence");
      size = 0;
      return sequenceClose(code);
    }
    if (markdownLineEnding(code)) {
      effects.enter("lineEnding");
      effects.consume(code);
      effects.exit("lineEnding");
      afterSpace = true;
      return between;
    }
    effects.enter("mathTextData");
    return data(code);
  };
  const data: State = (code) => {
    if (code === null || code === DOLLAR || markdownLineEnding(code)) {
      effects.exit("mathTextData");
      return between(code);
    }
    afterSpace = markdownSpace(code);
    effects.consume(code);
    // `\$` inside maths is TeX's dollar sign, not the end.
    if (code === BACKSLASH) return escaped;
    return data;
  };
  const escaped: State = (code) => {
    if (code === null || markdownLineEnding(code)) return data(code);
    afterSpace = false;
    effects.consume(code);
    return data;
  };
  const sequenceClose: State = (code) => {
    if (code === DOLLAR) {
      effects.consume(code);
      size++;
      return sequenceClose;
    }
    if (size === sizeOpen && (sizeOpen > 1 || (!afterSpace && !isDigit(code)))) {
      effects.exit("mathTextSequence");
      effects.exit("mathText");
      return ok(code);
    }
    // Not the end: these dollars are part of the maths.
    token.type = "mathTextData";
    afterSpace = false;
    return data(code);
  };
  return start;
}

/** micromark-extension-math's blocks (it doesn't export the construct alone). */
const MATH_FLOW = (math().flow as Record<number, Construct>)[DOLLAR];

/** A block: only when its opening line is nothing but `$$`. */
const exactFence: Construct = {
  partial: true,
  tokenize(effects, ok, nok) {
    let n = 0;
    // (Only looked at: what it consumes is thrown away.)
    const start: State = (code) => {
      effects.enter("mathFlowFence");
      return seq(code);
    };
    const seq: State = (code) => {
      if (code === DOLLAR) {
        effects.consume(code);
        n++;
        return seq;
      }
      return n >= 2 ? rest(code) : nok(code);
    };
    const rest: State = (code) => {
      if (code === null || markdownLineEnding(code)) {
        effects.exit("mathFlowFence");
        return ok(code);
      }
      if (markdownSpace(code)) {
        effects.consume(code);
        return rest;
      }
      return nok(code);
    };
    return start;
  },
};

const mathBlock: Construct = {
  name: "mathFlow",
  concrete: true,
  tokenize(effects, ok, nok) {
    const fenced = MATH_FLOW.tokenize.call(this, effects, ok, nok);
    return (code) => effects.check(exactFence, fenced, nok)(code);
  },
};

/** The micromark extension: maths as this file describes. */
export function mathSyntax(): Extension {
  return { flow: { [DOLLAR]: mathBlock }, text: { [DOLLAR]: mathText } };
}

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** The micromark extension's HTML: maths drawn by `render` (KaTeX, for
 *  exports), or its TeX as code when it can't be or there is no `render`
 *  (thumbnails on the home page, which never load KaTeX). */
export function mathHtml(render: ((tex: string, display: boolean) => string | null) | null): HtmlExtension {
  const out = (tex: string, display: boolean) => {
    const html = render?.(tex, display);
    if (html) return html;
    const code = `<code class="math-source">${escapeHtml(display ? `$$${tex}$$` : `$${tex}$`)}</code>`;
    return display ? `<pre>${code}</pre>` : code;
  };
  // As micromark-extension-math's own (its html.js), which draws with
  // KaTeX imported at the start.
  return {
    enter: {
      mathFlow(this: CompileContext) {
        this.lineEndingIfNeeded();
      },
      mathFlowFenceMeta(this: CompileContext) {
        this.buffer();
      },
      mathText(this: CompileContext) {
        this.buffer();
      },
    },
    exit: {
      mathFlow(this: CompileContext) {
        const value = this.resume();
        this.tag(`<div class="math-display">${out(value.replace(/(?:\r?\n|\r)$/, ""), true)}</div>`);
        this.setData("mathFlowOpen");
        this.setData("slurpOneLineEnding");
      },
      mathFlowFence(this: CompileContext) {
        if (!this.getData("mathFlowOpen")) {
          this.setData("mathFlowOpen", true);
          this.setData("slurpOneLineEnding", true);
          this.buffer();
        }
      },
      mathFlowFenceMeta(this: CompileContext) {
        this.resume();
      },
      mathFlowValue(this: CompileContext, token: Token) {
        this.raw(this.sliceSerialize(token));
      },
      mathText(this: CompileContext, token: Token) {
        const value = this.resume();
        // $$…$$ in a line is displayed.
        this.tag(out(value, this.sliceSerialize(token).startsWith("$$")));
      },
      mathTextData(this: CompileContext, token: Token) {
        this.raw(this.sliceSerialize(token));
      },
    },
  };
}

// ------------------------------------------------------ in the editor's text

export interface MathSpan {
  /** From the opening `$` to after the closing one, in the text. */
  from: number;
  to: number;
  /** `$$…$$`: displayed. */
  display: boolean;
  /** The TeX, without the dollars. */
  tex: string;
}

const spaceChar = (c: string | undefined) => c === undefined || c === " " || c === "\t" || c === "\n" || c === "\r";

/** The maths in a piece of the editor's text (a run of text with the same
 *  formatting), found as the parser finds it in the file. A `$` written
 *  `\$` is a separate run (escaped-dollar), so it never takes part. */
export function mathSpans(s: string): MathSpan[] {
  const out: MathSpan[] = [];
  if (!s.includes("$")) return out;
  let i = s.indexOf("$");
  while (i >= 0 && i < s.length) {
    let n = 0;
    while (s[i + n] === "$") n++;
    const end = closing(s, i, n);
    if (end < 0) {
      i = s.indexOf("$", i + n);
      continue;
    }
    out.push({ from: i, to: end, display: n > 1, tex: s.slice(i + n, end - n) });
    i = s.indexOf("$", end);
  }
  return out;
}

/** Where maths opened by the `n` dollars at `i` ends (after its closing
 *  dollars), or -1 when it doesn't. */
function closing(s: string, i: number, n: number): number {
  if (n === 1 && spaceChar(s[i + 1])) return -1;
  let j = i + n;
  let afterSpace = false;
  while (j < s.length) {
    const c = s[j];
    if (c === "\\") {
      j += 2;
      afterSpace = false;
      continue;
    }
    if (c === "$") {
      let m = 0;
      while (s[j + m] === "$") m++;
      if (m === n && (n > 1 || (!afterSpace && !/[0-9]/.test(s[j + m] ?? "")))) return j + m;
      j += m;
      afterSpace = false;
      continue;
    }
    afterSpace = spaceChar(c);
    j++;
  }
  return -1;
}

/** Whether Markdown text may hold maths (cheap; may say yes when it doesn't). */
export const mayHaveMaths = (md: string) => /\$\$|\$[^\s$]/.test(md);

/** Dollars in `text` (by index) that, written as they are, could be read as
 *  maths with what comes after them in the same paragraph (`rest`: the
 *  paragraph's text after this run). Each is the start of a run of dollars
 *  that isn't maths in the editor; the writer escapes these (`\$`). A
 *  conservative test: an opening dollar with any possible closing one after
 *  it in the paragraph. Also a paragraph line of only `$$`, which would
 *  open a block. */
export function dollarsToEscape(text: string, rest: string, lineStart: boolean): number[] {
  const out: number[] = [];
  if (!text.includes("$")) return out;
  const inMaths = mathSpans(text);
  const all = text + rest;
  let i = text.indexOf("$");
  while (i >= 0) {
    const span = inMaths.find((m) => i >= m.from && i < m.to);
    if (span) {
      i = text.indexOf("$", span.to);
      continue;
    }
    let n = 0;
    while (text[i + n] === "$") n++;
    const atLine = n >= 2 && (i === 0 ? lineStart : text[i - 1] === "\n") && /^\$+[ \t]*(\n|$)/.test(all.slice(i));
    if (atLine || mayClose(all, i, n)) for (let k = 0; k < n; k++) out.push(i + k);
    i = text.indexOf("$", i + n);
  }
  return out;
}

/** Whether `n` dollars at `i` could open maths that closes later in `s`. */
function mayClose(s: string, i: number, n: number): boolean {
  if (i > 0 && s[i - 1] === "$") return false;
  if (n === 1 && spaceChar(s[i + 1])) return false;
  for (let j = s.indexOf("$", i + n); j >= 0; ) {
    let m = 0;
    while (s[j + m] === "$") m++;
    if (m === n && (n > 1 || (!spaceChar(s[j - 1]) && !/[0-9]/.test(s[j + m] ?? "")))) return true;
    j = s.indexOf("$", j + m);
  }
  return false;
}
