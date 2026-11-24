// "Check for uncited claims": sentences that may need a source (claims.ts) get a dotted
// underline while the check is on, and a card with why, Cite… and Not a
// claim. The check stays on while you edit, so citing a sentence clears it.
// "Not a claim" goes in a hidden block at the end of the file.

import { mathSpans } from "./format/maths";
import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey, TextSelection, type EditorState } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet, type EditorView } from "@milkdown/kit/prose/view";
import type { Node as PMNode } from "@milkdown/kit/prose/model";
import { askModel, claimKey, MODEL_FLAG, MODEL_REASON, uncitedClaims, type ClaimReason } from "./claims";
import { notClaimsBlock, parseNotClaims } from "./format/meta";
import { findMeta, replaceMeta } from "./meta-blocks";
import { errorText } from "./ui";
import { invoke } from "@tauri-apps/api/core";
import { settings } from "./settings";

/** The local model's answers (Settings → Local AI → Citation prediction):
 *  sentence fingerprint → chance it needs a source. */
const SCORES_KEY = "simplesaurus:claim-scores";
const modelScores: Map<string, number> = (() => {
  try {
    return new Map(Object.entries(JSON.parse(localStorage.getItem(SCORES_KEY) ?? "{}")) as [string, number][]);
  } catch {
    return new Map();
  }
})();
/** The answers, kept on this computer so sentences aren't asked twice. */
function saveScores() {
  try {
    const recent = [...modelScores].slice(-5000);
    localStorage.setItem(SCORES_KEY, JSON.stringify(Object.fromEntries(recent)));
  } catch {
    /* not kept */
  }
}
/** Bumped when answers arrive, so the flags are worked out again. */
let modelVersion = 0;

export interface Flag {
  from: number;
  to: number;
  text: string;
  reasons: ClaimReason[];
}

const key = new PluginKey<boolean>("claims-check");

/** Prose a claim can be in: not headings, code, tables, quotes, captions
 *  or the reference list. */
function isProse(doc: PMNode, pos: number, node: PMNode): boolean {
  if (node.type.name !== "paragraph") return false;
  const $p = doc.resolve(pos);
  for (let d = $p.depth; d > 0; d--) {
    if (/^(?:blockquote|table|table_row|table_cell|table_header|footnote_definition|figure)$/.test($p.node(d).type.name)) return false;
  }
  return true;
}

const cache = new WeakMap<PMNode, { version: number; flags: Flag[]; pending: string[] }>();

/** Every flagged sentence in the document. */
export function findFlags(doc: PMNode): Flag[] {
  return scan(doc).flags;
}

/** Sentences waiting for the local model's judgement. */
export const pendingForModel = (doc: PMNode) => scan(doc).pending;

function scan(doc: PMNode): { flags: Flag[]; pending: string[] } {
  const useModel = !!settings.aiCitationPrediction;
  const version = useModel ? modelVersion : -1;
  const hit = cache.get(doc);
  if (hit && hit.version === version) return hit;
  const pending: string[] = [];
  const dismissed = new Set(findMeta(doc, "not-claims").flatMap((f) => [...parseNotClaims(f.meta)]));
  const flags: Flag[] = [];
  doc.descendants((node, pos) => {
    if (node.isTextblock) {
      if (!isProse(doc, pos, node)) return false;
      // The paragraph's text with a document position for each character.
      // Detection reads code and maths as blanks; the sentence is
      // fingerprinted as written.
      let text = "";
      let said = "";
      const at: number[] = [];
      const cited: boolean[] = [];
      node.forEach((child, off) => {
        const start = pos + 1 + off;
        if (child.isText) {
          const code = child.marks.some((m) => m.type.name === "inlineCode");
          const maths = code ? [] : mathSpans(child.text!);
          const link = child.marks.some((m) => m.type.name === "link");
          for (let i = 0; i < child.text!.length; i++) {
            text += code || maths.some((m) => i >= m.from && i < m.to) ? " " : child.text![i];
            said += child.text![i];
            at.push(start + i);
            cited.push(link);
          }
        } else if (child.type.name === "footnote_reference") {
          text += "￼";
          said += "￼";
          at.push(start);
          cited.push(true);
        }
        // Hidden comments (note markers and the like) aren't text.
      });
      if (text.length < 20) return false;
      const isCited = (a: number, b: number) => cited.slice(a, Math.min(cited.length, b + 2)).some(Boolean);
      const written = (a: number, b: number) => said.slice(a, b).replace(/￼/g, "").replace(/\s+/g, " ").trim();
      const model = (s: { from: number; to: number }): ClaimReason[] => {
        if (!useModel) return [];
        const w = written(s.from, s.to);
        if (!askModel(w)) return [];
        const p = modelScores.get(claimKey(w));
        if (p === undefined) {
          pending.push(w);
          return [];
        }
        return p >= MODEL_FLAG ? [MODEL_REASON] : [];
      };
      for (const c of uncitedClaims(text, isCited, (s) => dismissed.has(claimKey(written(s.from, s.to))), model)) {
        flags.push({ from: at[c.from], to: at[c.to - 1] + 1, text: written(c.from, c.to), reasons: c.reasons });
      }
      return false;
    }
    return true;
  });
  const r = { version, flags, pending: pending.filter((w) => !dismissed.has(claimKey(w))) };
  cache.set(doc, r);
  return r;
}

export const isChecking = (state: EditorState) => !!key.getState(state);

export function setChecking(view: EditorView, on: boolean) {
  view.dispatch(view.state.tr.setMeta(key, on));
  // The citations list's button follows.
  window.dispatchEvent(new Event("simplesaurus:claims"));
}

/** Remember that `text` isn't a claim, in the file's hidden block. */
export function markNotClaim(view: EditorView, text: string) {
  const keys = new Set(findMeta(view.state.doc, "not-claims").flatMap((f) => [...parseNotClaims(f.meta)])).add(claimKey(text));
  view.dispatch(replaceMeta(view.state.tr, "not-claims", notClaimsBlock(keys)));
}

/** `onCite(view)`: open the citation window at the selection. */
export function claimsCheck(onCite: (view: EditorView) => void) {
  return $prose(
    () =>
      new Plugin<boolean>({
        key,
        state: {
          init: () => false,
          apply: (tr, on) => (tr.getMeta(key) !== undefined ? !!tr.getMeta(key) : on),
        },
        props: {
          decorations(state) {
            const decos: Decoration[] = [];
            if (key.getState(state)) {
              for (const f of findFlags(state.doc)) decos.push(Decoration.inline(f.from, f.to, { class: "claim-flag", title: f.reasons.map((r) => r.why).join(" ") }));
            }
            return decos.length ? DecorationSet.create(state.doc, decos) : null;
          },
        },
        view(view) {
          const card = document.createElement("div");
          card.className = "claim-card";
          card.hidden = true;
          document.body.append(card);
          const bar = document.createElement("div");
          bar.className = "claim-bar";
          bar.hidden = true;
          document.body.append(bar);
          let shown: Flag | null = null;

          const hide = () => {
            card.hidden = true;
            shown = null;
          };
          const show = (f: Flag) => {
            shown = f;
            card.replaceChildren();
            const head = document.createElement("div");
            head.className = "claim-card-head";
            head.textContent = "May need a source";
            card.append(head);
            for (const r of f.reasons) {
              const p = document.createElement("p");
              p.textContent = r.why;
              card.append(p);
            }
            const actions = document.createElement("div");
            actions.className = "claim-card-actions";
            const cite = document.createElement("button");
            cite.className = "primary";
            cite.textContent = "Cite…";
            cite.addEventListener("mousedown", (e) => e.preventDefault());
            cite.addEventListener("click", () => {
              hide();
              // The citation goes at the end of the sentence, before its full stop.
              const end = f.to - (/[.!?…]+["'”’)\]]*$/.exec(view.state.doc.textBetween(f.from, f.to))?.[0].length ?? 0);
              view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, end)));
              view.focus();
              onCite(view);
            });
            const not = document.createElement("button");
            not.className = "ghost";
            not.textContent = "Not a claim";
            not.title = "Stop flagging this sentence (remembered in the file)";
            not.addEventListener("mousedown", (e) => e.preventDefault());
            not.addEventListener("click", () => {
              hide();
              markNotClaim(view, f.text);
            });
            actions.append(cite, not);
            card.append(actions);
            card.hidden = false;
            const rect = view.coordsAtPos(f.to);
            const w = card.offsetWidth;
            card.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, rect.left - w / 2))}px`;
            card.style.top = `${rect.bottom + 6}px`;
          };

          const onClick = (e: MouseEvent) => {
            if (!key.getState(view.state)) return;
            const flag = (e.target as HTMLElement).closest(".claim-flag");
            if (!flag) return hide();
            const pos = view.posAtDOM(flag, 0);
            const f = findFlags(view.state.doc).find((x) => pos >= x.from && pos <= x.to);
            if (f) show(f);
          };
          view.dom.addEventListener("click", onClick);
          const onDocDown = (e: MouseEvent) => !card.contains(e.target as Node) && !(e.target as HTMLElement).closest?.(".claim-flag") && hide();
          document.addEventListener("mousedown", onDocDown);
          const onScroll = () => hide();
          const scroller = view.dom.closest(".editor-root");
          scroller?.addEventListener("scroll", onScroll, { passive: true });

          // The local model, a few sentences at a time while the check is on.
          let asking = false;
          const askNext = async () => {
            if (asking || modelError || view.isDestroyed || !key.getState(view.state) || !settings.aiCitationPrediction) return;
            // A few at a time, so the progress moves steadily.
            const batch = pendingForModel(view.state.doc).slice(0, 3);
            if (!batch.length) return;
            asking = true;
            drawBar();
            try {
              const scores = await invoke<number[]>("ai_claims", { sentences: batch });
              batch.forEach((w, i) => modelScores.set(claimKey(w), Math.round((scores[i] ?? 0) * 100) / 100));
              saveScores();
            } catch (e) {
              // The model failed: stop, and say so. Nothing is recorded, so
              // these sentences are read again next time.
              modelError = errorText(e);
              asking = false;
              drawBar();
              return;
            }
            modelVersion++;
            modelDone += batch.length;
            asking = false;
            if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta("simplesaurus:claims-model", true));
            void askNext();
          };

          let drawnVersion = modelVersion;
          // This check's progress through the local model's sentences.
          let modelDone = 0;
          let modelError = "";
          let index = -1;
          const drawBar = () => {
            const on = key.getState(view.state);
            bar.hidden = !on;
            if (!on) return hide();
            const flags = findFlags(view.state.doc);
            bar.replaceChildren();
            const label = document.createElement("span");
            const left = settings.aiCitationPrediction ? pendingForModel(view.state.doc).length : 0;
            if (left && modelError) {
              label.textContent = `${flags.length ? `${flags.length} found by the rules` : "Only the rules could check"}: the local model failed (${modelError})`;
              bar.append(label);
            } else if (left) {
              // Still reading: say so, with how far it has got, rather than
              // "none found" before it has finished.
              const total = modelDone + left;
              label.textContent = `Checking ${modelDone} of ${total} sentences${flags.length ? ` · ${flags.length} found` : ""}`;
              label.title = "The local model (Settings → Local AI → Citation prediction) is reading each sentence the rules didn't flag";
              const track = document.createElement("span");
              track.className = "claim-progress";
              const fill = document.createElement("span");
              fill.style.width = `${Math.round((modelDone / total) * 100)}%`;
              track.append(fill);
              bar.append(track, label);
            } else {
              label.textContent = flags.length ? `${flags.length} ${flags.length === 1 ? "claim" : "claims"} may need a source` : "No claims without a source found";
              bar.append(label);
            }
            if (flags.length) {
              const next = document.createElement("button");
              next.textContent = "Next";
              next.addEventListener("click", () => {
                const all = findFlags(view.state.doc);
                if (!all.length) return;
                // The next one after where you are (the card shown, else the
                // cursor), round to the first after the last: never the one
                // already in front of you, unless it's the only one.
                const here = shown?.from ?? view.state.selection.from;
                const after = all.findIndex((x) => x.from > here);
                index = after === -1 ? 0 : after;
                const f = all[index];
                view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, f.from)).scrollIntoView());
                requestAnimationFrame(() => show(f));
              });
              bar.append(next);
            }
            const done = document.createElement("button");
            done.textContent = "Done";
            done.addEventListener("click", () => setChecking(view, false));
            bar.append(done);
          };
          drawBar();
          return {
            update(v, prev) {
              if (key.getState(v.state) && !key.getState(prev)) (modelDone = 0), (modelError = "");
              if (v.state.doc !== prev.doc || key.getState(v.state) !== key.getState(prev) || drawnVersion !== modelVersion) {
                drawnVersion = modelVersion;
                drawBar();
              }
              if (key.getState(v.state)) void askNext();
              if (shown && v.state.doc !== prev.doc) hide();
            },
            destroy() {
              view.dom.removeEventListener("click", onClick);
              document.removeEventListener("mousedown", onDocDown);
              scroller?.removeEventListener("scroll", onScroll);
              card.remove();
              bar.remove();
            },
          };
        },
      }),
  );
}
