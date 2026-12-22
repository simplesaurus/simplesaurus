// Word completion: as you type a word, the rest of a likely word shows in
// grey after the cursor; Tab takes it, anything else carries on. Words come
// from this document, the rest of the library and the dictionary, all on
// this computer. The grey text is a decoration: it's never in the document
// (or the file, or what people sharing it see) until it's taken.

import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey, type EditorState } from "@milkdown/kit/prose/state";
import { DecorationSet } from "@milkdown/kit/prose/view";
import type { Node as PMNode } from "@milkdown/kit/prose/model";
import { invoke } from "@tauri-apps/api/core";
import { widget } from "./a11y/widgets";

type Suggestion = { pos: number; rest: string } | null;

const key = new PluginKey<Suggestion>("word-completion");

/** Shortest beginning that gets a suggestion, and the shortest word worth it. */
const MIN_TYPED = 3;
const MIN_WORD = 5;
/** The fewest letters a suggestion adds: finishing "databas" with "e" isn't help. */
const MIN_REST = 2;

const WORD = /\p{L}[\p{L}\p{M}'’-]*\p{L}/gu;
const TYPED = /\p{L}[\p{L}\p{M}'’-]*$/u;

/** A block's words worth suggesting, with how often it has each. */
const wordsOf = (() => {
  const seen = new WeakMap<PMNode, Map<string, number>>();
  return (block: PMNode): Map<string, number> => {
    let counts = seen.get(block);
    if (!counts) {
      seen.set(block, (counts = new Map()));
      for (const [w] of block.textBetween(0, block.content.size, "\n", " ").matchAll(WORD)) if ([...w].length >= MIN_WORD) counts.set(w, (counts.get(w) ?? 0) + 1);
    }
    return counts;
  };
})();

/** Words and how much weight each has. */
export class Vocabulary {
  private library = new Map<string, number>();
  private extra = new Map<string, number>();
  private doc = new Map<string, number>();
  /** This document's words counted whatever their case ("Data", "data"). */
  private docAnyCase = new Map<string, number>();
  private sorted: string[] = [];
  private dirty = true;

  setLibrary(words: [string, number][]) {
    this.library = new Map(words);
    this.dirty = true;
  }
  /** Words always worth suggesting (the dictionary: names, product terms). */
  setExtra(words: string[]) {
    this.extra = new Map(words.filter((w) => [...w].length >= MIN_WORD).map((w) => [w, 3]));
    this.dirty = true;
  }
  /** The document's top-level blocks as last counted. */
  private blocks: readonly PMNode[] = [];

  /** This document's words now. Only the blocks that aren't the ones
   *  counted last time are read: it runs at each pause in typing, and all
   *  of a long document (or sorting every word again) held the window up. */
  setDocument(doc: PMNode) {
    const [was, now] = [this.blocks, doc.children];
    let from = 0;
    while (from < was.length && from < now.length && was[from] === now[from]) from++;
    let end = 0;
    while (end < was.length - from && end < now.length - from && was[was.length - 1 - end] === now[now.length - 1 - end]) end++;
    this.blocks = now;
    // (Added first, so a word that stays never leaves the sorted list.)
    for (const b of now.slice(from, now.length - end)) for (const [w, n] of wordsOf(b)) this.count(w, n);
    for (const b of was.slice(from, was.length - end)) for (const [w, n] of wordsOf(b)) this.count(w, -n);
  }

  private count(w: string, by: number) {
    const before = this.doc.get(w) ?? 0;
    const add = (to: Map<string, number>, k: string) => {
      const n = (to.get(k) ?? 0) + by;
      if (n > 0) to.set(k, n);
      else to.delete(k);
    };
    add(this.doc, w);
    add(this.docAnyCase, w.toLowerCase());
    // A word that comes or goes: its place in the sorted list. (Many at
    // once, as a document opens: sorted together, when next asked.)
    if (this.dirty || this.library.has(w) || this.extra.has(w) || before > 0 === this.doc.has(w)) return;
    let at = this.from(w.toLowerCase());
    if (before === 0) return void this.sorted.splice(at, 0, w);
    while (at < this.sorted.length && this.sorted[at] !== w) at++;
    this.sorted.splice(at, 1);
  }

  /** Where the first word at or after `lower` is in the sorted list. */
  private from(lower: string): number {
    let lo = 0;
    let hi = this.sorted.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.sorted[mid]!.toLowerCase() < lower) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  private score(w: string) {
    // This document's words count most: they're its subject.
    return (this.doc.get(w) ?? 0) * 6 + (this.library.get(w) ?? 0) + (this.extra.get(w) ?? 0);
  }

  /** The rest of the best word starting with `typed`, or null. */
  complete(typed: string): string | null {
    if ([...typed].length < MIN_TYPED) return null;
    // ALL CAPS while typing is an abbreviation or shouting: leave it.
    if (typed.length > 1 && typed === typed.toUpperCase() && typed !== typed.toLowerCase()) return null;
    if (this.dirty) {
      this.sorted = [...new Set([...this.library.keys(), ...this.extra.keys(), ...this.doc.keys()])].sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : a.toLowerCase() > b.toLowerCase() ? 1 : 0));
      this.dirty = false;
    }
    const lower = typed.toLowerCase();
    // The first word at or after `typed`, then every word that starts with it.
    const lo = this.from(lower);
    let best: string | null = null;
    let bestScore = 0;
    // A likelier word that's nearly typed already ("databas" → "database")
    // means the longer ones are probably not what's meant.
    let nearlyDone = 0;
    for (let i = lo; i < this.sorted.length; i++) {
      const w = this.sorted[i];
      if (!w.toLowerCase().startsWith(lower)) break;
      // Case as typed: "Data" finishes "DataMasque"; "Anon" at the start of
      // a sentence finishes "anonymisation" (as "Anonymisation").
      const fits = w.startsWith(typed) || (typed[0] !== typed[0].toLowerCase() && w[0] === w[0].toLowerCase() && w.slice(1).startsWith(typed.slice(1)));
      if (!fits) continue;
      // A word used once, in this document only, may be the word being
      // typed right now, half finished: it must be somewhere else as well.
      if ((this.docAnyCase.get(w.toLowerCase()) ?? 0) <= 1 && !this.library.has(w) && !this.extra.has(w)) continue;
      const s = this.score(w);
      if (w.length - typed.length < MIN_REST) {
        nearlyDone = Math.max(nearlyDone, s);
        continue;
      }
      if (s > bestScore) {
        best = w;
        bestScore = s;
      }
    }
    if (best && nearlyDone >= bestScore) return null;
    return best ? best.slice(typed.length) : null;
  }
}

/** The word being typed at the cursor, if the cursor is at its end. */
export function typedWord(state: EditorState): { word: string; pos: number } | null {
  const { selection } = state;
  if (!selection.empty) return null;
  const $pos = selection.$head;
  const parent = $pos.parent;
  if (!parent.isTextblock || parent.type.spec.code) return null;
  // Not in code or a link's text.
  if ($pos.marks().some((m) => m.type.name === "inlineCode" || m.type.name === "link")) return null;
  const before = parent.textBetween(Math.max(0, $pos.parentOffset - 60), $pos.parentOffset, undefined, "￼");
  const after = parent.textBetween($pos.parentOffset, Math.min(parent.content.size, $pos.parentOffset + 1), undefined, "￼");
  if (/[\p{L}\p{M}\p{N}'’-]/u.test(after)) return null;
  const m = TYPED.exec(before);
  if (!m) return null;
  // Part of something that isn't prose: a path, an address, an identifier.
  const prev = before[m.index - 1];
  if (prev && /[\p{N}_/.@#:\\]/u.test(prev)) return null;
  return { word: m[0], pos: $pos.pos };
}

/** Where a phrase could be predicted: an empty selection at the end of a
 *  line of prose, or before a space, after some text. */
export function phraseSpot(state: EditorState): number | null {
  const { selection } = state;
  if (!selection.empty) return null;
  const $pos = selection.$head;
  const parent = $pos.parent;
  if (!parent.isTextblock || parent.type.spec.code || parent.type.name === "heading") return null;
  if ($pos.marks().some((m) => m.type.name === "inlineCode" || m.type.name === "link")) return null;
  const after = parent.textBetween($pos.parentOffset, Math.min(parent.content.size, $pos.parentOffset + 1), undefined, "\ufffc");
  if (after && !/^\s/.test(after)) return null;
  // A few words in, so there's something to go on.
  const before = parent.textBetween(0, $pos.parentOffset, undefined, " ");
  if (before.trim().split(/\s+/).length < 3) return null;
  return $pos.pos;
}

/** The plugin. `options()` reads the settings each time: `enabled` is word
 *  completion (no model), `phrases` text prediction (Settings → Local AI). */
export function wordCompletion(options: () => { enabled: boolean; phrases: boolean; dictionary: string[] }) {
  const enabled = () => options().enabled;
  // Text prediction: asked for after a pause in typing, shown if the
  // cursor hasn't moved since.
  let typedAny = false;
  let phraseTimer = 0;
  let asked = 0;
  const vocab = new Vocabulary();
  // Set when a letter was just typed: only typing gets suggestions, not
  // pasting, undo, someone else's edit or moving the cursor.
  let typed = false;
  let docSeen: unknown = null;
  let docTimer = 0;

  return $prose(
    () =>
      new Plugin<Suggestion>({
        key,
        state: {
          init: () => null,
          apply(tr, prev, _old, state) {
            const meta = tr.getMeta(key);
            if (meta !== undefined) return meta as Suggestion;
            if (!tr.docChanged) return tr.selectionSet ? null : prev;
            if (!typed) return null;
            typed = false;
            if (!enabled()) return null;
            const at = typedWord(state);
            if (!at) return null;
            const rest = vocab.complete(at.word);
            return rest ? { pos: at.pos, rest } : null;
          },
        },
        props: {
          handleTextInput(view, _from, _to, text) {
            typed = view.editable && /\p{L}$/u.test(text) && !view.composing;
            typedAny = view.editable && !view.composing;
            return false;
          },
          decorations(state) {
            const s = key.getState(state);
            if (!s) return null;
            return DecorationSet.create(state.doc, [
              widget("word-ending", s.pos,
                () => {
                  const g = document.createElement("span");
                  g.className = "word-ghost";
                  g.textContent = s.rest;
                  g.setAttribute("aria-hidden", "true");
                  const hint = document.createElement("span");
                  hint.className = "word-ghost-key";
                  hint.textContent = "Tab";
                  g.append(hint);
                  return g;
                },
                { side: 1, key: `ghost-${s.rest}`, ignoreSelection: true },
              ),
            ]);
          },
        },
        view(view) {
          // The library's words, once per opened document (and the
          // dictionary). Guests have no library: their document is enough.
          const load = () => {
            vocab.setExtra(options().dictionary);
            vocab.setDocument(view.state.doc);
            docSeen = view.state.doc;
            invoke<[string, number][]>("library_words")
              .then((w) => vocab.setLibrary(w ?? []))
              .catch(() => {});
          };
          load();
          // Before the editor's own keys (Tab in a list moves the item).
          const onKey = (e: KeyboardEvent) => {
            const s = key.getState(view.state);
            if (!s) return;
            if (e.key === "Tab" && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey) {
              e.preventDefault();
              e.stopPropagation();
              const { pos, rest } = s;
              // A finished word may be followed by a predicted phrase.
              typedAny = true;
              view.dispatch(view.state.tr.insertText(rest, pos).setMeta(key, null).scrollIntoView());
            } else if (e.key === "ArrowRight" && (e.ctrlKey || e.altKey) && !e.shiftKey) {
              // One word of the suggestion at a time.
              e.preventDefault();
              e.stopPropagation();
              const { pos, rest } = s;
              const word = /^\s*\S+/.exec(rest)?.[0] ?? rest;
              const left = rest.slice(word.length);
              view.dispatch(view.state.tr.insertText(word, pos).setMeta(key, left.trim() ? { pos: pos + word.length, rest: left } : null).scrollIntoView());
            } else if (e.key === "Escape") {
              e.stopPropagation();
              view.dispatch(view.state.tr.setMeta(key, null));
            }
          };
          view.dom.addEventListener("keydown", onKey, true);
          const onBlur = () => key.getState(view.state) && view.dispatch(view.state.tr.setMeta(key, null));
          view.dom.addEventListener("blur", onBlur);
          return {
            update(v, prev) {
              // Text prediction, a moment after typing stops.
              if (v.state.doc !== prev.doc || v.state.selection !== prev.selection) clearTimeout(phraseTimer);
              if (v.state.doc !== prev.doc && typedAny) {
                typedAny = false;
                if (options().phrases && !key.getState(v.state)) {
                  const doc = v.state.doc;
                  phraseTimer = window.setTimeout(async () => {
                    if (v.isDestroyed || v.state.doc !== doc || key.getState(v.state)) return;
                    const pos = phraseSpot(v.state);
                    if (pos === null) return;
                    const n = ++asked;
                    // (The model reads the last few hundred characters: local_ai CONTEXT_CHARS.)
                    const context = v.state.doc.textBetween(Math.max(0, pos - 800), pos, "\n", " ");
                    let rest = await invoke<string>("ai_complete", { context, maxTokens: 6 }).catch(() => "");
                    // Still where it was asked, and nothing else asked since.
                    if (n !== asked || v.isDestroyed || v.state.doc !== doc || v.state.selection.head !== pos || key.getState(v.state)) return;
                    if (/\s$/.test(context)) rest = rest.replace(/^\s+/, "");
                    if (!rest.trim()) return;
                    v.dispatch(v.state.tr.setMeta(key, { pos, rest }));
                  }, 450);
                }
              }
              // This document's words, a moment after typing stops.
              if (v.state.doc === docSeen) return;
              docSeen = v.state.doc;
              clearTimeout(docTimer);
              docTimer = window.setTimeout(() => !v.isDestroyed && vocab.setDocument(v.state.doc), 800);
            },
            destroy() {
              clearTimeout(docTimer);
              clearTimeout(phraseTimer);
              view.dom.removeEventListener("keydown", onKey, true);
              view.dom.removeEventListener("blur", onBlur);
            },
          };
        },
      }),
  );
}
