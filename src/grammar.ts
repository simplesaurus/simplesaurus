// Spelling, grammar and style checking, like Grammarly but local and free:
// Harper (Automattic's open-source checker, Apache-2.0) runs on this
// machine in WebAssembly, so no text leaves the computer.
//
// Each paragraph, heading, list item and table cell is checked once and the
// result cached until its text changes. Code, diagrams, bibliography
// entries, web addresses and struck-out suggested text are skipped.
// Problems are underlined (red: correctness, blue: clarity); resting on one
// opens a card with the explanation, fixes, Ignore and Add to dictionary.

import { toast } from "./ui";
import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet, type EditorView } from "@milkdown/kit/prose/view";
import type { Node as PMNode } from "@milkdown/kit/prose/model";
import { Dialect, LocalLinter, WorkerLinter, type Linter } from "harper.js";
import { binary } from "harper.js/binary";
import { DEL } from "./review/model";

export interface Issue {
  start: number;
  end: number;
  kind: string;
  message: string;
  fixes: string[];
}

export interface GrammarOptions {
  enabled: boolean;
  dialect: "british" | "american" | "australian" | "canadian";
  dictionary: string[];
}

const DIALECTS = { british: Dialect.British, american: Dialect.American, australian: Dialect.Australian, canadian: Dialect.Canadian };

/** Correctness problems are red; clarity and style suggestions blue. */
const CORRECTNESS = new Set(["Spelling", "Typo", "Grammar", "Agreement", "Punctuation", "Capitalization", "BoundaryError", "WordOrder", "Malapropism", "Eggcorn", "Usage", "Nonstandard", "Formatting"]);
export const severity = (kind: string) => (CORRECTNESS.has(kind) ? "correctness" : "clarity");

// --------------------------------------------------------------- linting

let linter: Linter | null = null;
let ready: Promise<Linter> | null = null;
let currentDialect: Dialect | null = null;
let dictionaryKey: string | null = null;
let warned = false;

async function getLinter(opts: GrammarOptions): Promise<Linter> {
  const dialect = DIALECTS[opts.dialect];
  if (!ready || currentDialect !== dialect) {
    currentDialect = dialect;
    ready = (async () => {
      // A background worker keeps typing smooth; if it can't start, the
      // checker runs on the page itself (each paragraph takes milliseconds).
      // A worker that never answers is as bad as one that fails: give it
      // ten seconds, then check on the page instead.
      const within = <T,>(p: Promise<T>, ms: number) =>
        Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error("timed out")), ms))]);
      try {
        const l = new WorkerLinter({ binary, dialect });
        await within(l.setup(), 10000);
        await within(l.lint("Simplesaurus", { language: "plaintext" }), 10000);
        return l;
      } catch {
        const l = new LocalLinter({ binary, dialect });
        await l.setup();
        return l;
      }
    })();
    linter = await ready;
    dictionaryKey = null;
  }
  linter = await ready;
  // Reloaded whenever the words change (not only their number: removing one
  // word and adding another must count).
  if (opts.dictionary.join("\n") !== dictionaryKey) {
    await linter.clearWords();
    if (opts.dictionary.length) await linter.importWords(opts.dictionary);
    dictionaryKey = opts.dictionary.join("\n");
  }
  return linter;
}

/** A block's text as the checker should see it, offset for offset the same
 *  as the document: code, struck-out text, atoms and web addresses become
 *  spaces so they are neither checked nor shift anything. */
export function checkableText(block: PMNode): string {
  return checkable(block).text;
}

/** The checkable text, and the ranges blanked out of it (code, links,
 *  struck-out text): issues touching those are about the blanks, not words. */
export function checkable(block: PMNode): { text: string; skipped: [number, number][] } {
  let text = "";
  const skipped: [number, number][] = [];
  block.forEach((c) => {
    const skip = !c.isText || c.marks.some((m) => m.type.name === "inlineCode" || m.type.name === DEL);
    if (skip) skipped.push([text.length, text.length + c.nodeSize]);
    text += skip ? " ".repeat(c.nodeSize) : c.text!;
  });
  text = text.replace(/\b(?:https?:\/\/|www\.)\S+/g, (u, at: number) => {
    skipped.push([at, at + u.length]);
    return " ".repeat(u.length);
  });
  return { text, skipped };
}

/** An issue that touches blanked-out text (or the spaces right next to it). */
export function touchesSkipped(i: { start: number; end: number }, skipped: [number, number][]): boolean {
  return skipped.some(([a, b]) => i.start <= b && i.end >= a);
}

/** Names aren't misspellings. A word is taken as a name when it has
 *  capitals inside it (DataMasque, PostgreSQL), is all capitals or has
 *  digits or underscores (SQL, utf8), is capitalised in mid-sentence
 *  (Infomix), or is capitalised at the start of a sentence and appears
 *  capitalised in mid-sentence elsewhere in the document (`names`). */
export function isLikelyName(text: string, start: number, end: number, names: Set<string>): boolean {
  const word = text.slice(start, end);
  if (!/^\p{Lu}/u.test(word)) return false;
  if (/\p{Ll}\p{Lu}/u.test(word) || /^[\p{Lu}\d_-]{2,}$/u.test(word) || /[\d_]/.test(word)) return true;
  if (!sentenceStart(text, start)) return true;
  return names.has(word);
}

const sentenceStart = (text: string, at: number) => /(^|[.!?:;]["'”’)\]]*)\s*[-*•(\["'“‘]*\s*$/.test(text.slice(0, at));

/** Capitalised words that appear in mid-sentence: names the document uses. */
export function namesIn(texts: string[]): Set<string> {
  const names = new Set<string>();
  for (const t of texts) {
    for (const m of t.matchAll(/\p{Lu}[\p{L}\p{N}_-]*/gu)) if (!sentenceStart(t, m.index!)) names.add(m[0]);
  }
  return names;
}

/** Blocks worth checking, with the position their text starts at. */
export function checkableBlocks(doc: PMNode): { pos: number; text: string; skipped: [number, number][] }[] {
  const out: { pos: number; text: string; skipped: [number, number][] }[] = [];
  doc.descendants((node, pos) => {
    if (node.type.spec.code || node.type.name === "footnote_definition") return false;
    if (!node.isTextblock) return true;
    const { text, skipped } = checkable(node);
    if (/\p{L}/u.test(text)) out.push({ pos: pos + 1, text, skipped });
    return false;
  });
  return out;
}

/** A spelling issue whose word could be a real word the checker doesn't
 *  know: letters, digits, apostrophes, hyphens, underscores, dots. */
export function canAddToDictionary(issue: { kind: string }, word: string): boolean {
  const w = word.trim();
  return issue.kind === "Spelling" && w.length > 1 && /^[\p{L}\p{N}'’_.-]+$/u.test(w);
}

/** The right-click menu's spelling items for an underlined issue. */
let menuFor: ((el: HTMLElement) => { label: string; run: () => void }[] | null) | null = null;
export function spellingMenu(target: HTMLElement): { label: string; run: () => void }[] | null {
  const el = target.closest<HTMLElement>(".grammar-issue");
  return el && menuFor ? menuFor(el) : null;
}

// ------------------------------------------------------------------ plugin

interface State { version: number }
const key = new PluginKey<State>("grammar");

export function grammar(options: () => GrammarOptions, addWord: (word: string) => void) {
  const cache = new Map<string, Issue[]>();
  const ignored = new Set<string>();
  const ignoreKey = (text: string, i: Issue) => `${i.kind}|${i.message}|${text.slice(i.start, i.end)}`;

  let drawn: { doc: PMNode; version: number; set: DecorationSet | null } | null = null;
  const issuesFor = (text: string) =>
    (cache.get(text) ?? []).filter((i) => !ignored.has(ignoreKey(text, i)));

  return $prose(
    () =>
      new Plugin<State>({
        key,
        state: {
          init: () => ({ version: 0 }),
          apply: (tr, prev) => (tr.getMeta(key) ? { version: prev.version + 1 } : prev),
        },
        props: {
          decorations(state) {
            if (!options().enabled) return null;
            // The same text and the same results: the same underlines (the
            // cursor moving, a selection), without going over the document again.
            const version = key.getState(state)!.version;
            if (drawn && drawn.doc === state.doc && drawn.version === version) return drawn.set;
            const decos: Decoration[] = [];
            const blocks = checkableBlocks(state.doc);
            const names = namesIn(blocks.map((b) => b.text));
            for (const { pos, text, skipped } of blocks) {
              for (const i of issuesFor(text)) {
                if (touchesSkipped(i, skipped)) continue;
                if (severity(i.kind) === "correctness" && i.kind === "Spelling" && isLikelyName(text, i.start, i.end, names)) continue;
                decos.push(
                  Decoration.inline(pos + i.start, pos + i.end, {
                    class: `grammar-issue ${severity(i.kind)}`,
                    "data-issue": JSON.stringify(i),
                    "data-block": String(pos),
                  }),
                );
              }
            }
            drawn = { doc: state.doc, version, set: decos.length ? DecorationSet.create(state.doc, decos) : null };
            return drawn.set;
          },
        },
        view(view: EditorView) {
          let timer = 0;
          let running = false;
          let again = false;

          const refresh = () => view.dispatch(view.state.tr.setMeta(key, true).setMeta("addToHistory", false));

          const check = async () => {
            if (running) return void (again = true);
            const opts = options();
            view.dom.spellcheck = !opts.enabled; // the webview's own checker only when ours is off
            if (!opts.enabled) return refresh();
            running = true;
            try {
              const l = await getLinter(opts);
              const todo = checkableBlocks(view.state.doc).filter((b) => !cache.has(b.text));
              let done = 0;
              for (const b of todo) {
                if (view.isDestroyed) return;
                const lints = await l.lint(b.text, { language: "plaintext" });
                cache.set(
                  b.text,
                  lints.map((x) => {
                    const span = x.span();
                    return { start: span.start, end: span.end, kind: x.lint_kind(), message: x.message(), fixes: x.suggestions().slice(0, 4).map((sg) => sg.get_replacement_text()) };
                  }),
                );
                // Show results as they come, a few paragraphs at a time.
                if (++done % 8 === 0) refresh();
              }
              if (cache.size > 2000) [...cache.keys()].slice(0, 500).forEach((k) => cache.delete(k));
              refresh();
            } catch (e) {
              console.warn("Spelling and grammar checking unavailable:", e);
              // Say so (once), and let the system's spell checker underline
              // spelling meanwhile.
              view.dom.spellcheck = true;
              if (!warned) {
                warned = true;
                toast("Spelling and grammar checking couldn't start, so the system spell checker is used instead.");
              }
              ready = null;
            } finally {
              running = false;
              if (again) {
                again = false;
                schedule();
              }
            }
          };
          const schedule = () => {
            clearTimeout(timer);
            timer = window.setTimeout(() => void check(), 500);
          };

          // ------------------------------------------------- the card
          const card = document.createElement("div");
          card.className = "cite-card grammar-card";
          card.hidden = true;
          document.body.append(card);
          let showTimer = 0;
          let hideTimer = 0;
          let current: HTMLElement | null = null;
          const hide = () => {
            card.hidden = true;
            current = null;
          };
          const hideSoon = () => {
            clearTimeout(hideTimer);
            hideTimer = window.setTimeout(hide, 220);
          };

          // What can be done about an underlined issue: shared by the card
          // and the right-click menu.
          const actionsFor = (el: HTMLElement) => {
            const issue = JSON.parse(el.dataset.issue!) as Issue;
            const blockPos = Number(el.dataset.block);
            const block = checkableBlocks(view.state.doc).find((b) => b.pos === blockPos);
            if (!block) return null;
            const word = block.text.slice(issue.start, issue.end);
            const apply = (text: string) => {
              hide();
              const from = blockPos + issue.start;
              const to = blockPos + issue.end;
              if (view.state.doc.textBetween(from, to) !== word) return; // text moved on
              view.dispatch(text ? view.state.tr.insertText(text, from, to) : view.state.tr.delete(from, to));
              view.focus();
            };
            const ignore = () => {
              ignored.add(ignoreKey(block.text, issue));
              refresh();
            };
            // Any word-like spelling issue can be added: names, identifiers (utf8, jsonb).
            const add = canAddToDictionary(issue, word)
              ? () => {
                  addWord(word.trim());
                  cache.clear();
                  dictionaryKey = null;
                  schedule();
                }
              : null;
            return { issue, word, apply, ignore, add };
          };
          menuFor = (el) => {
            const a = actionsFor(el);
            if (!a) return null;
            return [
              ...a.issue.fixes.slice(0, 3).map((f) => ({ label: f ? `Change to “${f}”` : `Remove “${a.word}”`, run: () => a.apply(f) })),
              ...(a.add ? [{ label: `Add “${a.word.trim()}” to dictionary`, run: a.add }] : []),
              { label: "Ignore", run: a.ignore },
            ];
          };

          const show = (el: HTMLElement) => {
            current = el;
            const acts = actionsFor(el);
            if (!acts) return;
            const { issue, word } = acts;
            const head = document.createElement("div");
            head.className = `grammar-kind ${severity(issue.kind)}`;
            head.textContent = issue.kind.replace(/([a-z])([A-Z])/g, "$1 $2");
            const msg = document.createElement("div");
            msg.className = "grammar-message";
            msg.textContent = issue.message.replace(/`([^`]+)`/g, "“$1”");
            const fixes = document.createElement("div");
            fixes.className = "grammar-fixes";
            const apply = acts.apply;
            for (const f of issue.fixes) {
              const b = document.createElement("button");
              b.className = "grammar-fix";
              b.textContent = f || "Remove";
              b.title = f ? `Replace “${word}” with “${f}”` : `Remove “${word}”`;
              b.addEventListener("mousedown", (e) => e.preventDefault());
              b.addEventListener("click", () => apply(f));
              fixes.append(b);
            }
            const actions = document.createElement("div");
            actions.className = "cite-card-actions";
            const action = (label: string, run: () => void) => {
              const b = document.createElement("button");
              b.className = "cite-card-go";
              b.textContent = label;
              b.addEventListener("mousedown", (e) => e.preventDefault());
              b.addEventListener("click", () => {
                hide();
                run();
              });
              actions.append(b);
            };
            action("Ignore", acts.ignore);
            if (acts.add) action(`Add “${word.trim()}” to dictionary`, acts.add);
            card.replaceChildren(head, msg, ...(issue.fixes.length ? [fixes] : []), actions);
            card.hidden = false;
            place();
          };

          // Next to the underlined word, and with it as the page scrolls; it
          // goes once the word leaves the visible part of the document.
          const scroller = view.dom.closest<HTMLElement>(".editor-root");
          const place = () => {
            if (card.hidden || !current) return;
            if (!current.isConnected) return hide();
            const r = current.getBoundingClientRect();
            const box = scroller?.getBoundingClientRect() ?? { top: 0, bottom: window.innerHeight };
            if (r.bottom < box.top || r.top > box.bottom) return hide();
            const h = card.offsetHeight;
            card.style.top = `${r.bottom + 6 + h > window.innerHeight - 8 ? r.top - h - 6 : r.bottom + 6}px`;
            card.style.left = `${Math.max(8, Math.min(r.left - 16, window.innerWidth - card.offsetWidth - 8))}px`;
          };
          scroller?.addEventListener("scroll", place, { passive: true });
          window.addEventListener("resize", place);

          // Same rhythm as citation cards: open after a rest, not in passing.
          const onOver = (e: MouseEvent) => {
            const el = (e.target as HTMLElement).closest<HTMLElement>(".grammar-issue");
            if (!el) return;
            clearTimeout(showTimer);
            clearTimeout(hideTimer);
            if (current === el && !card.hidden) return;
            showTimer = window.setTimeout(() => show(el), card.hidden ? 450 : 150);
          };
          const onOut = (e: MouseEvent) => {
            const el = (e.target as HTMLElement).closest(".grammar-issue");
            if (!el || el.contains(e.relatedTarget as Node)) return;
            clearTimeout(showTimer);
            if (!card.contains(e.relatedTarget as Node)) hideSoon();
          };
          card.addEventListener("mouseenter", () => clearTimeout(hideTimer));
          card.addEventListener("mouseleave", hideSoon);
          view.dom.addEventListener("mouseover", onOver);
          // Touch screens have no hover: a tap on an underlined word opens
          // its card at once, and a tap anywhere else closes it.
          const onTap = (e: PointerEvent) => {
            if (e.pointerType === "mouse") return;
            const el = (e.target as HTMLElement).closest<HTMLElement>(".grammar-issue");
            if (el && view.dom.contains(el)) {
              clearTimeout(showTimer);
              clearTimeout(hideTimer);
              show(el);
            } else if (!card.contains(e.target as Node)) hide();
          };
          document.addEventListener("pointerup", onTap);
          view.dom.addEventListener("mouseout", onOut);
          const onSettings = () => {
            cache.clear();
            schedule();
          };
          window.addEventListener("simplesaurus:settings", onSettings);

          schedule();
          return {
            update(v, prev) {
              if (v.state.doc !== prev.doc) schedule();
            },
            destroy() {
              clearTimeout(timer);
              clearTimeout(showTimer);
              clearTimeout(hideTimer);
              view.dom.removeEventListener("mouseover", onOver);
              document.removeEventListener("pointerup", onTap);
              view.dom.removeEventListener("mouseout", onOut);
              window.removeEventListener("simplesaurus:settings", onSettings);
              scroller?.removeEventListener("scroll", place);
              window.removeEventListener("resize", place);
              menuFor = null;
              scroller?.removeEventListener("scroll", place);
              window.removeEventListener("resize", place);
              card.remove();
            },
          };
        },
      }),
  );
}
