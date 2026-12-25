// Find and replace (Ctrl+F, Ctrl+H): a bar over the document, every match
// highlighted, and options for case, whole words, regular expressions and
// fuzzy matching (typos, accents and curly quotes don't stop a match).
// Citations and hidden metadata are never part of a match, so replacing
// can't delete them.

import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey, TextSelection, type EditorState } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet, type EditorView } from "@milkdown/kit/prose/view";
import { drawnOf } from "./culling";
import { syncCodeFind } from "./code-find";
import type { Node as PMNode } from "@milkdown/kit/prose/model";

export interface FindOptions {
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
  fuzzy: boolean;
}

export interface Match {
  from: number;
  to: number;
  /** For a regular expression: its groups, for $1 in the replacement. */
  groups?: string[];
}

interface FindState {
  query: string;
  options: FindOptions;
  current: number;
}

const key = new PluginKey<FindState>("find-replace");
const ATOM = "￼";

/** One character for one character: the same letter whatever its accent,
 *  and straight quotes for curly ones. Keeps lengths, so positions hold. */
export function fold(ch: string): string {
  const base = ch.normalize("NFD")[0] ?? ch;
  if (/[‘’‚‛′]/.test(base)) return "'";
  if (/[“”„‟″]/.test(base)) return '"';
  if (/[‐‑‒–—―]/.test(base)) return "-";
  if (/\s/.test(base)) return " ";
  return base;
}

/** Text with typos allowed: up to one edit per five characters. */
const allowedEdits = (n: number) => (n < 4 ? 0 : Math.min(3, Math.floor(n / 5) || 1));

/** Where `query` appears in `text` with at most `k` edits (Sellers'
 *  approximate matching), best match first where they overlap. */
export function fuzzyMatches(text: string, query: string, k = allowedEdits(query.length)): [number, number][] {
  const m = query.length;
  if (!m) return [];
  let prev = new Array<number>(m + 1);
  let prevStart = new Array<number>(m + 1);
  for (let i = 0; i <= m; i++) {
    prev[i] = i;
    prevStart[i] = 0;
  }
  // The row before the previous one: two letters swapped ("recieve") is
  // one edit, not two.
  let prev2: number[] | null = null;
  let prev2Start: number[] | null = null;
  const found: { from: number; to: number; d: number }[] = [];
  for (let j = 1; j <= text.length; j++) {
    const cur = new Array<number>(m + 1);
    const start = new Array<number>(m + 1);
    cur[0] = 0;
    start[0] = j;
    const c = text[j - 1];
    for (let i = 1; i <= m; i++) {
      const sub = prev[i - 1] + (query[i - 1] === c ? 0 : 1);
      const del = prev[i] + 1;
      const ins = cur[i - 1] + 1;
      if (sub <= del && sub <= ins) {
        cur[i] = sub;
        start[i] = prevStart[i - 1];
      } else if (del <= ins) {
        cur[i] = del;
        start[i] = prevStart[i];
      } else {
        cur[i] = ins;
        start[i] = start[i - 1];
      }
      if (prev2 && i > 1 && query[i - 1] === text[j - 2] && query[i - 2] === c && query[i - 1] !== c && prev2[i - 2] + 1 < cur[i]) {
        cur[i] = prev2[i - 2] + 1;
        start[i] = prev2Start![i - 2];
      }
    }
    if (cur[m] <= k && c !== " ") found.push({ from: start[m], to: j, d: cur[m] });
    prev2 = prev;
    prev2Start = prevStart;
    prev = cur;
    prevStart = start;
  }
  // Of overlapping matches, the closest (then the longest) wins.
  found.sort((a, b) => a.d - b.d || b.to - b.from - (a.to - a.from) || a.from - b.from);
  const taken: [number, number][] = [];
  for (const f of found) {
    let { from, to } = f;
    while (text[from] === " " && from < to) from++;
    if (taken.some(([a, b]) => from < b && to > a)) continue;
    taken.push([from, to]);
  }
  return taken.sort((a, b) => a[0] - b[0]);
}

const isWordChar = (c: string | undefined) => !!c && /[\p{L}\p{N}_'’]/u.test(c);

/** Matches of `query` in one block's text. */
export function matchText(text: string, query: string, o: FindOptions): { from: number; to: number; groups?: string[] }[] {
  if (!query) return [];
  const out: { from: number; to: number; groups?: string[] }[] = [];
  if (o.regex) {
    let re: RegExp;
    try {
      re = new RegExp(query, o.caseSensitive ? "gu" : "giu");
    } catch {
      return [];
    }
    for (const m of text.matchAll(re)) {
      if (!m[0].length || m[0].includes(ATOM)) continue;
      out.push({ from: m.index!, to: m.index! + m[0].length, groups: [...m] });
    }
  } else if (o.fuzzy) {
    const f = (s: string) => [...s].map(fold).join("").toLowerCase();
    let found = fuzzyMatches(f(text), f(query));
    // Whole words, so a typo-tolerant match doesn't stop mid-word.
    if (/^[\p{L}\p{N}]/u.test(query) && /[\p{L}\p{N}]$/u.test(query)) {
      found = found.map(([a, b]) => {
        while (a > 0 && isWordChar(text[a - 1])) a--;
        while (b < text.length && isWordChar(text[b])) b++;
        return [a, b] as [number, number];
      });
    }
    for (const [a, b] of found) if (!text.slice(a, b).includes(ATOM)) out.push({ from: a, to: b });
  } else {
    // Curly and straight quotes, and dashes, match each other.
    const f = (s: string) => {
      const t = s.replace(/[‘’“”–—]/g, (c) => fold(c));
      return o.caseSensitive ? t : t.toLowerCase();
    };
    const hay = f(text);
    const needle = f(query);
    for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + needle.length)) out.push({ from: i, to: i + needle.length });
  }
  return o.wholeWord && !o.fuzzy ? out.filter((m) => !isWordChar(text[m.from - 1]) && !isWordChar(text[m.to])) : out;
}

const cache = new WeakMap<PMNode, Map<string, Match[]>>();

/** What there is to search in a paragraph, and where each character of it
 *  is, from the paragraph's start. Kept until the paragraph changes: each
 *  letter typed in find searches the whole document again, and putting the
 *  text together was most of that in a long one. */
interface Readable {
  text: string;
  offsetOf: (i: number) => number;
}
const readables = new WeakMap<PMNode, Readable>();
function readable(block: PMNode): Readable {
  const hit = readables.get(block);
  if (hit) return hit;
  let text = "";
  // Where characters and places in the document part: after a node that is
  // one character here and longer there.
  const shifts: { after: number; by: number }[] = [];
  block.forEach((child, off) => {
    const by = off - text.length;
    if (by !== (shifts.at(-1)?.by ?? 0)) shifts.push({ after: text.length, by });
    // A citation or other inline node: one character no match can include.
    text += child.isText ? child.text! : ATOM;
  });
  const found = { text, offsetOf: (i: number) => i + (shifts.findLast((s) => s.after <= i)?.by ?? 0) };
  readables.set(block, found);
  return found;
}

/** Every match in the document, in order. */
export function findAll(doc: PMNode, query: string, o: FindOptions): Match[] {
  if (!query) return [];
  const id = `${o.caseSensitive}${o.wholeWord}${o.regex}${o.fuzzy}\u0000${query}`;
  let byQuery = cache.get(doc);
  const hit = byQuery?.get(id);
  if (hit) return hit;
  const out: Match[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    // A drawing made by hand is dots and the pen's places: nothing to find
    // by its words, and a number replaced there would spoil it.
    if (node.type.name === "code_block" && node.attrs.language === "drawing") return false;
    const { text, offsetOf } = readable(node);
    for (const m of matchText(text, query, o)) out.push({ from: pos + 1 + offsetOf(m.from), to: pos + 2 + offsetOf(m.to - 1), groups: m.groups });
    return false;
  });
  if (!byQuery) cache.set(doc, (byQuery = new Map()));
  byQuery.set(id, out);
  return out;
}

/** The replacement for a match: $1, $2… and $& from a regular expression. */
export function replacementFor(m: Match, replacement: string, o: FindOptions): string {
  if (!o.regex || !m.groups) return replacement;
  return replacement.replace(/\$(\d+|&|\$)/g, (all, g) => (g === "$" ? "$" : g === "&" ? m.groups![0] : (m.groups![Number(g)] ?? all)));
}

const OPTIONS_KEY = "simplesaurus:find-options";
function savedOptions(): FindOptions {
  try {
    return { caseSensitive: false, wholeWord: false, regex: false, fuzzy: false, ...JSON.parse(localStorage.getItem(OPTIONS_KEY) ?? "{}") };
  } catch {
    return { caseSensitive: false, wholeWord: false, regex: false, fuzzy: false };
  }
}

/** Which matches to mark (their places in `all`): those in blocks that
 *  are drawn, and the current one. In a long document the blocks far from
 *  the screen aren't drawn (culling.ts), and marking every match in them
 *  rebuilt the whole document's page at each letter searched for: a second
 *  for one letter in 60,000 words. `drawn`: null when every block is. */
export function matchesToMark(doc: PMNode, all: Match[], current: number, drawn: ((block: number) => boolean) | null): number[] {
  const out: number[] = [];
  let i = 0;
  doc.forEach((node, pos, block) => {
    const end = pos + node.nodeSize;
    const on = !drawn || drawn(block);
    for (; i < all.length && all[i]!.from < end; i++) if (on || i === current) out.push(i);
  });
  return out;
}

const getState = (state: EditorState) => key.getState(state);

/** The find bar's matches, for the minimap: none while nothing is searched. */
export function findMatches(state: EditorState): Match[] {
  const s = getState(state);
  return s?.query ? findAll(state.doc, s.query, s.options) : [];
}

/** Changes whenever what's searched for does. */
export const findQueryOf = (state: EditorState) => getState(state);

let openBar: ((replace: boolean) => void) | null = null;
let openAt: ((words: string, nth: number) => void) | null = null;

/** Open the bar on the current editor: Ctrl+F (find) or Ctrl+H (replace). */
export function openFind(replace: boolean) {
  openBar?.(replace);
}

/** Open the bar on the `nth` place the document has `words` (a result of
 *  the home page's search), or the last when it has fewer. The bar stays
 *  shut if they aren't there. */
export function openFindAt(words: string, nth: number) {
  openAt?.(words, nth);
}

export const findReplace = $prose(() => {
  /** The editor, for which of its blocks are drawn. */
  let shownIn: EditorView | null = null;
  /** What was last marked, in brief: to tell when other blocks are drawn. */
  let marked = "";
  const brief = (m: number[]) => `${m.length}:${m[0]}:${m[m.length - 1]}`;
  const toMark = (state: EditorState, s: FindState, all: Match[]) => matchesToMark(state.doc, all, s.current, shownIn && !shownIn.isDestroyed ? drawnOf(shownIn) : null);
  return new Plugin<FindState>({
      key,
      state: {
        init: () => ({ query: "", options: savedOptions(), current: 0 }),
        apply: (tr, s) => (tr.getMeta(key) as FindState | undefined) ?? s,
      },
      props: {
        decorations(state) {
          const s = getState(state);
          marked = "";
          if (!s?.query) return null;
          const all = findAll(state.doc, s.query, s.options);
          if (!all.length) return null;
          const mark = toMark(state, s, all);
          marked = brief(mark);
          return DecorationSet.create(
            state.doc,
            mark.map((i) => Decoration.inline(all[i]!.from, all[i]!.to, { class: i === s.current ? "find-match find-current" : "find-match" })),
          );
        },
      },
      view(view) {
        shownIn = view;
        // Other blocks are drawn as the page scrolls, or the cursor goes to
        // a far match: their matches are marked then. (Asked once a frame,
        // and only while something is searched for.)
        let asked = 0;
        const signature = () => {
          const s = getState(view.state);
          if (!s?.query) return "";
          const all = findAll(view.state.doc, s.query, s.options);
          return all.length ? brief(toMark(view.state, s, all)) : "";
        };
        const remark = () => {
          if (asked || !getState(view.state)?.query) return;
          asked = requestAnimationFrame(() => {
            asked = 0;
            if (view.isDestroyed) return;
            // Code blocks whose editors were made as the page scrolled.
            markCode();
            const now = signature();
            if (now === marked) return;
            // (The same state: only the marks are made again.)
            view.dispatch(view.state.tr.setMeta(key, getState(view.state)));
          });
        };
        /** The matches in code blocks, given to their editors (code-find.ts). */
        const markCode = () => {
          const s = getState(view.state);
          syncCodeFind(view, s?.query ? findAll(view.state.doc, s.query, s.options) : [], s?.current ?? -1);
        };
        const scroller = view.dom.closest(".editor-root");
        scroller?.addEventListener("scroll", remark, { passive: true });
        const bar = document.createElement("div");
        bar.className = "find-bar";
        bar.hidden = true;
        bar.setAttribute("role", "search");
        bar.innerHTML = `
          <div class="find-row">
            <input class="find-input" type="text" placeholder="Find" spellcheck="false" aria-label="Find">
            <span class="find-count" aria-live="polite"></span>
            <button class="find-opt" data-opt="caseSensitive" title="Match case">Aa</button>
            <button class="find-opt" data-opt="wholeWord" title="Whole words only"><u>ab</u></button>
            <button class="find-opt" data-opt="regex" title="Regular expression">.*</button>
            <button class="find-opt" data-opt="fuzzy" title="Fuzzy: find it despite typos, accents and curly quotes">≈</button>
            <button class="find-nav" data-dir="-1" title="Previous (Shift+Enter)">↑</button>
            <button class="find-nav" data-dir="1" title="Next (Enter)">↓</button>
            <button class="find-toggle" title="Replace (Ctrl+H)">⇄</button>
            <button class="find-close" title="Close (Esc)">✕</button>
          </div>
          <div class="find-row find-replace-row">
            <input class="find-replace" type="text" placeholder="Replace with" spellcheck="false" aria-label="Replace with">
            <button class="find-one">Replace</button>
            <button class="find-all">Replace all</button>
          </div>`;
        const host = view.dom.closest(".editor-page") ?? document.body;
        host.append(bar);
        const input = bar.querySelector<HTMLInputElement>(".find-input")!;
        const rep = bar.querySelector<HTMLInputElement>(".find-replace")!;
        const count = bar.querySelector<HTMLElement>(".find-count")!;
        const replaceRow = bar.querySelector<HTMLElement>(".find-replace-row")!;

        const set = (patch: Partial<FindState>) => {
          const s = { ...getState(view.state)!, ...patch };
          view.dispatch(view.state.tr.setMeta(key, s));
        };
        const matches = () => {
          const s = getState(view.state)!;
          return findAll(view.state.doc, s.query, s.options);
        };
        const reveal = (i: number) => {
          const all = matches();
          if (!all.length) return;
          const n = ((i % all.length) + all.length) % all.length;
          set({ current: n });
          const m = all[n];
          view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, m.from, m.to)).scrollIntoView());
          // Mid-page rather than at the very edge.
          requestAnimationFrame(() => view.dom.querySelector(".find-current")?.scrollIntoView({ block: "center" }));
        };
        const draw = () => {
          const s = getState(view.state)!;
          for (const b of bar.querySelectorAll<HTMLButtonElement>(".find-opt")) b.setAttribute("aria-pressed", String(s.options[b.dataset.opt as keyof FindOptions]));
          const all = matches();
          let bad = false;
          if (s.options.regex && s.query) {
            try {
              new RegExp(s.query, "u");
            } catch {
              bad = true;
            }
          }
          input.classList.toggle("bad", bad || (!!s.query && !all.length));
          count.textContent = !s.query ? "" : bad ? "Invalid pattern" : all.length ? `${Math.min(s.current, all.length - 1) + 1} of ${all.length}` : "No results";
          const editable = view.editable;
          bar.querySelector<HTMLButtonElement>(".find-toggle")!.hidden = !editable;
          if (!editable) replaceRow.hidden = true;
          for (const b of replaceRow.querySelectorAll("button")) b.disabled = !all.length;
        };

        // The replace row shows unless it was put away with ⇄ (remembered).
        const REPLACE_HIDDEN = "simplesaurus:find-replace-hidden";
        const replaceWanted = () => {
          try {
            return localStorage.getItem(REPLACE_HIDDEN) !== "1";
          } catch {
            return true;
          }
        };
        const showReplace = (on: boolean) => {
          replaceRow.hidden = !on || !view.editable;
          bar.querySelector(".find-toggle")!.setAttribute("aria-pressed", String(!replaceRow.hidden));
        };
        const show = (replace: boolean) => {
          bar.hidden = false;
          showReplace(replace || replaceWanted());
          // What's selected (one line) is what you're looking for.
          const { from, to } = view.state.selection;
          const sel = view.state.doc.textBetween(from, to, "\n");
          if (sel && !sel.includes("\n") && sel.length < 200) {
            input.value = sel;
            set({ query: sel, current: 0 });
          }
          draw();
          (replace && input.value ? rep : input).focus();
          (replace && input.value ? rep : input).select();
        };
        const hide = () => {
          bar.hidden = true;
          set({ query: "", current: 0, options: savedOptions() });
          view.focus();
        };
        openAt = (words, nth) => {
          if (view.isDestroyed) return;
          // As they were written: not by the options last used here, which
          // are back the next time the bar is opened.
          const options = { caseSensitive: false, wholeWord: false, regex: false, fuzzy: false };
          const n = findAll(view.state.doc, words, options).length;
          if (!n) return;
          input.value = words;
          bar.hidden = false;
          showReplace(replaceWanted());
          set({ query: words, options, current: 0 });
          reveal(Math.min(nth, n - 1));
          draw();
          input.focus();
        };
        openBar = (replace) => (view.isDestroyed ? null : show(replace));

        input.addEventListener("input", () => {
          set({ query: input.value, current: 0 });
          // The first match at or after the cursor.
          const all = matches();
          const head = view.state.selection.from;
          const i = all.findIndex((m) => m.from >= head);
          if (all.length) reveal(i < 0 ? 0 : i);
          draw();
        });
        const keys = (e: KeyboardEvent) => {
          if (e.key === "Escape") {
            e.preventDefault();
            hide();
          } else if (e.key === "Enter" && e.target === input) {
            e.preventDefault();
            reveal(getState(view.state)!.current + (e.shiftKey ? -1 : 1));
            draw();
          } else if (e.key === "Enter" && e.target === rep) {
            e.preventDefault();
            (e.ctrlKey || e.metaKey ? replaceAll : replaceOne)();
          }
        };
        bar.addEventListener("keydown", keys);
        for (const b of bar.querySelectorAll<HTMLButtonElement>(".find-opt")) {
          b.addEventListener("click", () => {
            const s = getState(view.state)!;
            const opt = b.dataset.opt as keyof FindOptions;
            const options = { ...s.options, [opt]: !s.options[opt] };
            // Fuzzy and a regular expression are different kinds of search.
            if (opt === "fuzzy" && options.fuzzy) options.regex = false;
            if (opt === "regex" && options.regex) options.fuzzy = false;
            try {
              localStorage.setItem(OPTIONS_KEY, JSON.stringify(options));
            } catch {
              /* not remembered */
            }
            set({ options, current: 0 });
            draw();
            input.focus();
          });
        }
        for (const b of bar.querySelectorAll<HTMLButtonElement>(".find-nav")) {
          b.addEventListener("click", () => {
            reveal(getState(view.state)!.current + Number(b.dataset.dir));
            draw();
          });
        }
        bar.querySelector(".find-toggle")!.addEventListener("click", () => {
          showReplace(replaceRow.hidden);
          try {
            localStorage.setItem(REPLACE_HIDDEN, replaceRow.hidden ? "1" : "0");
          } catch {
            /* not remembered */
          }
          if (!replaceRow.hidden) rep.focus();
        });
        bar.querySelector(".find-close")!.addEventListener("click", hide);

        function replaceOne() {
          const s = getState(view.state)!;
          const all = matches();
          if (!all.length || !view.editable) return;
          const i = Math.min(s.current, all.length - 1);
          const m = all[i];
          view.dispatch(view.state.tr.insertText(replacementFor(m, rep.value, s.options), m.from, m.to));
          // The next one moves into its place.
          const after = matches();
          if (after.length) reveal(after.findIndex((x) => x.from >= m.from) >= 0 ? after.findIndex((x) => x.from >= m.from) : 0);
          draw();
        }
        function replaceAll() {
          const s = getState(view.state)!;
          const all = matches();
          if (!all.length || !view.editable) return;
          let tr = view.state.tr;
          // From the end, so earlier positions stay put.
          for (const m of [...all].reverse()) tr = tr.insertText(replacementFor(m, rep.value, s.options), m.from, m.to);
          view.dispatch(tr);
          count.textContent = `Replaced ${all.length}`;
          set({ current: 0 });
          setTimeout(draw, 1500);
        }
        // Replacing can disable the buttons (nothing left to replace), which
        // drops focus: keep it in the replacement field.
        bar.querySelector(".find-one")!.addEventListener("click", () => {
          replaceOne();
          rep.focus();
        });
        bar.querySelector(".find-all")!.addEventListener("click", () => {
          replaceAll();
          rep.focus();
        });
        // Esc closes the bar when nothing else has the keyboard.
        const onDocKey = (e: KeyboardEvent) => {
          if (e.key === "Escape" && !bar.hidden && (document.activeElement === document.body || !document.activeElement)) hide();
        };
        document.addEventListener("keydown", onDocKey);

        return {
          update(v, prev) {
            if (!bar.hidden && (v.state.doc !== prev.doc || getState(v.state) !== getState(prev))) draw();
            if (v.state.doc !== prev.doc || getState(v.state) !== getState(prev)) markCode();
            remark();
          },
          destroy() {
            if (shownIn === view) shownIn = null;
            cancelAnimationFrame(asked);
            scroller?.removeEventListener("scroll", remark);
            if (openBar) openBar = null;
            openAt = null;
            document.removeEventListener("keydown", onDocKey);
            bar.remove();
          },
        };
      },
    });
});
