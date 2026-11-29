// Maths in a Word file: TeX turned into Word's own equations, so a formula
// is drawn as one (and can be edited in Word's equation editor) instead of
// being shown as its source. Used by word.ts; no browser API, so the
// command can use it too.
//
// What is understood: letters, digits and operators; ^ and _ with groups;
// \frac, \sqrt (with a degree), \sum, \prod and \int with limits; Greek
// letters and the common symbols; \left( … \right) and the other brackets;
// \text and the upright-font commands; the function names (\sin, \log, …);
// spacing commands. Anything else (matrices, alignments, macros) is not:
// `wordMaths` then answers null and the formula's TeX is shown, which is
// honest where a half-converted formula would be wrong.

import { Math as WordMath, MathCurlyBrackets, MathFraction, MathIntegral, MathRadical, MathRoundBrackets, MathRun, MathSquareBrackets, MathSubScript, MathSubSuperScript, MathSum, MathSuperScript, type MathComponent } from "docx";

const SYMBOLS: Record<string, string> = {
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ϵ", varepsilon: "ε", zeta: "ζ", eta: "η", theta: "θ", vartheta: "ϑ", iota: "ι", kappa: "κ", lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", pi: "π", varpi: "ϖ", rho: "ρ", varrho: "ϱ", sigma: "σ", varsigma: "ς", tau: "τ", upsilon: "υ", phi: "ϕ", varphi: "φ", chi: "χ", psi: "ψ", omega: "ω",
  Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π", Sigma: "Σ", Upsilon: "Υ", Phi: "Φ", Psi: "Ψ", Omega: "Ω",
  infty: "∞", partial: "∂", nabla: "∇", forall: "∀", exists: "∃", emptyset: "∅", in: "∈", notin: "∉", subset: "⊂", subseteq: "⊆", supset: "⊃", supseteq: "⊇", cup: "∪", cap: "∩", setminus: "∖",
  le: "≤", leq: "≤", ge: "≥", geq: "≥", ne: "≠", neq: "≠", approx: "≈", equiv: "≡", sim: "∼", simeq: "≃", cong: "≅", propto: "∝", ll: "≪", gg: "≫",
  times: "×", div: "÷", cdot: "⋅", pm: "±", mp: "∓", ast: "∗", star: "⋆", circ: "∘", bullet: "∙", oplus: "⊕", otimes: "⊗",
  to: "→", rightarrow: "→", leftarrow: "←", leftrightarrow: "↔", Rightarrow: "⇒", Leftarrow: "⇐", Leftrightarrow: "⇔", mapsto: "↦", implies: "⟹", iff: "⟺",
  ldots: "…", dots: "…", cdots: "⋯", vdots: "⋮", ddots: "⋱", prime: "′", angle: "∠", perp: "⊥", parallel: "∥", neg: "¬", land: "∧", lor: "∨", wedge: "∧", vee: "∨",
  hbar: "ℏ", ell: "ℓ", Re: "ℜ", Im: "ℑ", aleph: "ℵ", degree: "°", "%": "%", "&": "&", "#": "#", _: "_", "{": "{", "}": "}", $: "$", "|": "‖",
  lbrace: "{", rbrace: "}", langle: "⟨", rangle: "⟩", vert: "|", mid: "|", colon: ":", backslash: "\\",
};
/** Upright names: functions and operators written as words. */
const NAMES = new Set(["sin", "cos", "tan", "cot", "sec", "csc", "arcsin", "arccos", "arctan", "sinh", "cosh", "tanh", "log", "ln", "lg", "exp", "lim", "liminf", "limsup", "max", "min", "sup", "inf", "det", "dim", "ker", "deg", "gcd", "arg", "Pr", "mod"]);
/** Commands that only change how their argument is set: its content is kept. */
const WRAPPERS = new Set(["text", "textrm", "textit", "textbf", "mathrm", "mathit", "mathbf", "mathsf", "mathtt", "mathbb", "mathcal", "operatorname", "boldsymbol", "bm"]);
const SPACES: Record<string, string> = { ",": " ", ":": " ", ";": " ", "!": "", " ": " ", quad: "  ", qquad: "    ", thinspace: " ", enspace: " " };
/** Size and style commands with nothing to show for themselves. */
const IGNORED = new Set(["displaystyle", "textstyle", "scriptstyle", "limits", "nolimits", "big", "Big", "bigg", "Bigg", "bigl", "bigr", "Bigl", "Bigr", "left.", "right."]);

class Unsupported extends Error {}

type Tok = { kind: "cmd" | "char" | "open" | "close" | "sup" | "sub"; value: string };

function tokens(tex: string): Tok[] {
  const out: Tok[] = [];
  for (let i = 0; i < tex.length; ) {
    const c = tex[i];
    if (c === "\\") {
      const word = /^[A-Za-z]+/.exec(tex.slice(i + 1))?.[0];
      const name = word ?? tex[i + 1] ?? "";
      out.push({ kind: "cmd", value: name });
      i += 1 + name.length;
    } else if (c === "{") (out.push({ kind: "open", value: c }), i++);
    else if (c === "}") (out.push({ kind: "close", value: c }), i++);
    else if (c === "^") (out.push({ kind: "sup", value: c }), i++);
    else if (c === "_") (out.push({ kind: "sub", value: c }), i++);
    else if (/\s/.test(c)) i++;
    else if (c === "&" || c === "%" || c === "#" || c === "~") throw new Unsupported(c);
    else (out.push({ kind: "char", value: c === "-" ? "−" : c === "*" ? "∗" : c }), i++);
  }
  return out;
}

class Parser {
  private at = 0;
  constructor(private toks: Tok[]) {}

  private peek = () => this.toks[this.at];
  private next = () => this.toks[this.at++];

  /** Everything up to a closing brace (or `\right`, or the end). */
  sequence(stop: (t: Tok) => boolean = (t) => t.kind === "close"): MathComponent[] {
    const out: MathComponent[] = [];
    let text = "";
    const flush = () => {
      if (text) out.push(new MathRun(text));
      text = "";
    };
    while (this.peek() && !stop(this.peek())) {
      const base = this.atom();
      const scripted = this.scripts(base);
      // Plain characters run together, so "mc" is one piece of text.
      if (scripted === base && typeof base === "string") text += base;
      else {
        flush();
        out.push(...(typeof scripted === "string" ? [new MathRun(scripted)] : scripted));
      }
    }
    flush();
    return out;
  }

  /** `base` with what is raised and lowered on it, if anything is. */
  private scripts(base: string | MathComponent[]): string | MathComponent[] {
    let sup: MathComponent[] | null = null;
    let sub: MathComponent[] | null = null;
    while (this.peek()?.kind === "sup" || this.peek()?.kind === "sub") {
      const kind = this.next().kind;
      const arg = this.argument();
      if (kind === "sup") sup = arg;
      else sub = arg;
    }
    if (!sup && !sub) return base;
    const children = typeof base === "string" ? [new MathRun(base)] : base;
    if (sup && sub) return [new MathSubSuperScript({ children, subScript: sub, superScript: sup })];
    return [sup ? new MathSuperScript({ children, superScript: sup }) : new MathSubScript({ children, subScript: sub! })];
  }

  /** One argument: a group, or the single thing that follows. */
  private argument(): MathComponent[] {
    if (!this.peek()) throw new Unsupported("an argument is missing");
    if (this.peek().kind === "open") {
      this.next();
      const inner = this.sequence();
      this.close();
      return inner;
    }
    const a = this.atom();
    return typeof a === "string" ? [new MathRun(a)] : a;
  }

  private close() {
    if (this.next()?.kind !== "close") throw new Unsupported("a brace isn't closed");
  }

  /** A group's text as written (for \text and its like). */
  private words(): string {
    if (this.peek()?.kind !== "open") return this.next()?.value ?? "";
    this.next();
    let out = "";
    while (this.peek() && this.peek().kind !== "close") {
      const t = this.next();
      if (t.kind === "open" || t.kind === "sup" || t.kind === "sub") throw new Unsupported("markup inside text");
      out += t.kind === "cmd" ? (SPACES[t.value] ?? SYMBOLS[t.value] ?? "") : t.value === "−" ? "-" : t.value;
    }
    this.close();
    return out;
  }

  /** A sum or an integral: its limits, then the term it applies to. */
  private big(make: (o: { children: MathComponent[]; subScript?: MathComponent[]; superScript?: MathComponent[] }) => MathComponent): MathComponent[] {
    let sup: MathComponent[] | undefined;
    let sub: MathComponent[] | undefined;
    while (this.peek()?.kind === "sup" || this.peek()?.kind === "sub" || (this.peek()?.kind === "cmd" && IGNORED.has(this.peek().value))) {
      const t = this.next();
      if (t.kind === "sup") sup = this.argument();
      else if (t.kind === "sub") sub = this.argument();
    }
    // What it sums or integrates: the next term, with its own powers.
    let term: MathComponent[] = [];
    if (this.peek() && this.peek().kind !== "close" && !(this.peek().kind === "cmd" && this.peek().value === "right")) {
      const base = this.atom();
      const scripted = this.scripts(base);
      term = typeof scripted === "string" ? [new MathRun(scripted)] : scripted;
    }
    return [make({ children: term, subScript: sub, superScript: sup })];
  }

  private atom(): string | MathComponent[] {
    const t = this.next();
    if (t.kind === "char") return t.value;
    if (t.kind === "open") {
      const inner = this.sequence();
      this.close();
      return inner;
    }
    if (t.kind !== "cmd") throw new Unsupported(t.value);
    const name = t.value;
    if (name in SPACES) return SPACES[name];
    if (IGNORED.has(name)) return "";
    if (name === "frac" || name === "dfrac" || name === "tfrac") return [new MathFraction({ numerator: this.argument(), denominator: this.argument() })];
    if (name === "sqrt") {
      let degree: MathComponent[] | undefined;
      if (this.peek()?.kind === "char" && this.peek().value === "[") {
        this.next();
        degree = this.sequence((x) => x.kind === "char" && x.value === "]");
        this.next();
      }
      return [new MathRadical({ children: this.argument(), degree })];
    }
    if (name === "sum") return this.big((o) => new MathSum(o));
    if (name === "int") return this.big((o) => new MathIntegral(o));
    if (name === "prod") return this.big((o) => new MathSubSuperScript({ children: [new MathRun("∏")], subScript: o.subScript ?? [], superScript: o.superScript ?? [] })).concat(new MathRun(" "));
    if (name === "left") {
      const open = this.next();
      const bracket = open?.kind === "cmd" ? (SYMBOLS[open.value] ?? "") : (open?.value ?? "");
      if (bracket === ".") throw new Unsupported("a one-sided bracket");
      const inner = this.sequence((x) => x.kind === "cmd" && x.value === "right");
      if (this.next()?.value !== "right") throw new Unsupported("\\left without \\right");
      this.next(); // the closing bracket itself
      if (bracket === "(") return [new MathRoundBrackets({ children: inner })];
      if (bracket === "[") return [new MathSquareBrackets({ children: inner })];
      if (bracket === "{") return [new MathCurlyBrackets({ children: inner })];
      throw new Unsupported(`\\left${bracket}`);
    }
    if (WRAPPERS.has(name)) return [new MathRun(this.words())];
    if (NAMES.has(name)) return [new MathRun(name)];
    if (name in SYMBOLS) return SYMBOLS[name];
    throw new Unsupported(`\\${name}`);
  }

  done = () => this.at >= this.toks.length;
}

/** `tex` as a Word equation, or null when it uses something this doesn't
 *  know (the caller then shows the TeX). */
export function wordMaths(tex: string): WordMath | null {
  try {
    const p = new Parser(tokens(tex));
    const children = p.sequence(() => false);
    if (!p.done() || !children.length) return null;
    return new WordMath({ children });
  } catch (e) {
    if (e instanceof Unsupported) return null;
    throw e;
  }
}
