// The citations list, on the right (sharing that side with a source and
// version history): every source in the references, and the figures, with
// what can be done with each: cite it at the cursor, open it beside the
// document, see its AI-writing check, edit or remove it. Sources nothing
// cites yet are marked.

import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey, TextSelection } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { analyze, entryUrl, insertCitation, referToFigure, removeCitation, flash } from "./references";
import { figuresOf } from "./figure-plugin";
import { openSourcePanel } from "./source-panel";
import { closePanel, openPanel, panelOn } from "./side-panel";
import { evaluateSource, evaluatorReady, notReady, rememberedEvaluation } from "./source-evaluator";
import { isChecking, setChecking } from "./claims-check";

/** "Check all sources for AI": one source after another, in the background, so the
 *  list can be closed and opened again while it runs. */
const run = { active: false, stop: false, done: 0, total: 0, current: "" as string, failed: new Map<string, string>() };
import { archivedCopy } from "./archive-store";
import { confirm, el, scrolling } from "./ui";
import { settings } from "./settings";


/** Told when the document changes (so the list keeps up). */
const watchers = new Set<() => void>();
export const docWatch = $prose(
  () =>
    new Plugin({
      key: new PluginKey("citations-panel-watch"),
      view: () => ({
        update(v, prev) {
          if (v.state.doc !== prev.doc) for (const f of watchers) f();
        },
      }),
    }),
);

export const onDocChange = (f: () => void) => (watchers.add(f), () => watchers.delete(f));
export const isCitationsOpen = () => !!panelOn("right", "citations-panel");

export function closeCitations() {
  if (isCitationsOpen()) closePanel("right");
}

const VERDICT = { human: "Reads human", some: "Some AI-like text", much: "Reads like AI" } as const;

/** Open the list. `newCitation()` opens the citation window. */
export function openCitations(view: EditorView, newCitation: () => void) {
  const p = el("aside", "source-panel citations-panel");
  if (!openPanel("right", p, { onClose: () => watchers.delete(draw) })) return;

  const head = el("header", "source-head");
  const titles = el("div", "source-titles");
  const title = el("div", "source-title", "Citations");
  const sub = el("div", "source-where");
  titles.append(title, sub);
  const add = el("button", "primary citations-new", "+ New");
  add.title = "Add a citation at the cursor";
  add.hidden = !view.editable;
  add.addEventListener("click", newCitation);
  const close = el("button", "source-icon", "✕");
  close.title = "Close";
  close.setAttribute("aria-label", close.title);
  close.addEventListener("click", closeCitations);
  head.append(titles, add, close);
  // Every web source checked for AI writing (Settings → Local AI → Source evaluator).
  const checkBar = el("div", "citations-check");
  const checkAll = el("button", "secondary", "Check all sources for AI");
  checkAll.title = "Estimate how much of each source reads like AI-generated text, one after another, on this computer. Sources already checked are skipped.";
  const checkNote = el("span", "citations-check-note");
  // Sentences that may need a source (claims-check.ts), as in the ⋮ menu.
  const claims = el("button", "secondary", "Check for uncited claims");
  claims.title = "Underline sentences that look like claims but cite nothing";
  const claimsLabel = () => (claims.textContent = isChecking(view.state) ? "Stop checking claims" : "Check for uncited claims");
  claims.addEventListener("click", () => {
    setChecking(view, !isChecking(view.state));
    claimsLabel();
  });
  claims.hidden = !view.editable;
  const onClaims = () => (p.isConnected ? claimsLabel() : window.removeEventListener("simplesaurus:claims", onClaims));
  window.addEventListener("simplesaurus:claims", onClaims);
  // An AI feature: shown only when it is switched on (Settings → Local AI →
  // Source evaluator), and following the setting while the panel is open.
  const aiShown = () => {
    checkAll.hidden = !settings.aiSourceEvaluator || document.documentElement.classList.contains("guest");
    if (checkAll.hidden && run.active) run.stop = true;
  };
  aiShown();
  const onSettings = () => (p.isConnected ? aiShown() : window.removeEventListener("simplesaurus:settings", onSettings));
  window.addEventListener("simplesaurus:settings", onSettings);
  checkBar.append(checkAll, claims, checkNote);
  checkAll.addEventListener("click", async () => {
    if (run.active) {
      run.stop = true;
      return;
    }
    const ready = await evaluatorReady();
    if (ready !== true) return void checkNote.replaceChildren(notReady(ready));
    const { defs } = analyze(view.state.doc);
    const todo = [...defs].map(([label, d]) => ({ label, url: entryUrl(d.node) })).filter((s): s is { label: string; url: string } => !!s.url && /^https?:/.test(s.url) && !rememberedEvaluation(s.url));
    if (!todo.length) return void (checkNote.textContent = "Every web source has been checked.");
    Object.assign(run, { active: true, stop: false, done: 0, total: todo.length, current: "" });
    run.failed.clear();
    for (const s of todo) {
      if (run.stop) break;
      run.current = s.label;
      draw();
      try {
        await evaluateSource(s.url);
      } catch (e) {
        run.failed.set(s.label, String(e).replace(/^Error: /, ""));
      }
      run.done++;
    }
    run.active = false;
    run.current = "";
    draw();
  });
  const search = el("input", "citations-search");
  search.placeholder = "Filter";
  search.setAttribute("aria-label", "Filter sources");
  search.type = "search";
  const list = el("div", "citations-list");
  p.append(head, checkBar, search, list);

  // Where the cursor was when the list was used: clicking in the panel
  // doesn't move it, but make sure a click lands there.
  const atCursor = (run: () => void) => {
    view.focus();
    run();
  };

  const draw = () => {
    if (!p.isConnected) return void watchers.delete(draw);
    const { defs, order, refs } = analyze(view.state.doc);
    const q = search.value.trim().toLowerCase();
    const uses = new Map<string, number>();
    for (const r of refs) uses.set(r.label, (uses.get(r.label) ?? 0) + 1);
    const sources = [...defs].sort((a, b) => (order.get(a[0]) ?? 1e9) - (order.get(b[0]) ?? 1e9) || a[1].pos - b[1].pos);
    const figs = figuresOf(view.state.doc);
    claimsLabel();
    // The check's progress.
    checkAll.textContent = run.active ? "Stop checking" : "Check all sources for AI";
    checkNote.textContent = run.active ? `Checking ${run.done + 1} of ${run.total}…` : run.total ? `Checked ${run.done - run.failed.size} of ${run.total}${run.failed.size ? `; ${run.failed.size} couldn't be` : ""}.` : "";
    sub.textContent = `${sources.length} ${sources.length === 1 ? "source" : "sources"}${figs.length ? ` · ${figs.length} ${figs.length === 1 ? "figure" : "figures"}` : ""}`;
    list.replaceChildren();

    const shown = sources.filter(([label, d]) => !q || label.toLowerCase().includes(q) || d.text.toLowerCase().includes(q));
    if (!sources.length) list.append(el("p", "citations-empty", "No sources yet. + New adds one at the cursor; so does typing [^ in the text."));
    for (const [label, d] of shown) {
      const n = order.get(label);
      const used = uses.get(label) ?? 0;
      const url = entryUrl(d.node);
      const row = el("div", `citation-row${used ? "" : " unused"}`);
      const num = el("span", "citation-num", n ? `[${n}]` : "–");
      const main = el("div", "citation-main");
      const text = el("div", "citation-text", d.text || `[^${label}] (empty entry)`);
      text.title = d.text;
      const meta = el("div", "citation-meta");
      meta.append(el("span", used ? "citation-uses" : "citation-unused", used ? `Cited ${used}×` : "Not cited yet"));
      // The AI-writing check, if this source had one (source-evaluator.ts).
      const ev = url ? rememberedEvaluation(url) : null;
      if (run.current === label) meta.append(el("span", "citation-ai checking", "Checking for AI…"));
      else if (run.failed.has(label) && !ev) {
        const chip = el("span", "citation-ai failed", "Couldn't check");
        chip.title = run.failed.get(label)!;
        meta.append(chip);
      }
      if (ev) {
        const chip = el("span", `citation-ai ${ev.verdict}`, VERDICT[ev.verdict]);
        chip.title = `AI-writing check: score ${ev.score.toFixed(2)} (below 0 is typical of human writing), ${ev.words} words, ${ev.model}. A warning sign, not proof.`;
        meta.append(chip);
      }
      main.append(text, meta);
      const actions = el("div", "citation-actions");
      const btn = (label_: string, title: string, run: () => void, show = true) => {
        if (!show) return;
        const b = el("button", undefined, label_);
        b.title = title;
        b.addEventListener("mousedown", (e) => e.preventDefault());
        b.addEventListener("click", run);
        actions.append(b);
      };
      btn("Cite", "Cite this source at the cursor", () =>
        atCursor(() => {
          const { from, to } = view.state.selection;
          insertCitation(view, from, to, label, false);
        }), view.editable);
      btn("Open", "Open the source here (the list comes back with ‹ Citations)", () =>
        void openSourcePanel({ url: url!, title: d.text.slice(0, 140), archived: archivedCopy(view.state.doc, url!), label, back: { label: "Citations", run: () => openCitations(view, newCitation) } }), !!url);
      btn("Remove", "Remove this source and its citations", () => {
        const body = used ? `It's cited ${used} ${used === 1 ? "time" : "times"}; those citations go too (Ctrl+Z brings them back).` : "Nothing cites it.";
        void confirm({ title: "Remove this source?", body: [`“${d.text.slice(0, 80)}”`, body], ok: "Remove" }).then((yes) => yes && removeCitation(view, label));
      }, view.editable);
      // A click opens its details to edit (read-only: shows it in the references).
      main.addEventListener("click", () => (view.editable ? void import("./cite-dialog").then((m) => m.openCiteDialog(view, { label })) : flash(view, d.pos)));
      main.title = view.editable ? "Edit this source" : "Show it in the references";
      row.append(num, main, actions);
      list.append(row);
    }

    const figShown = figs.filter((f) => !q || `figure ${f.number} ${f.caption}`.toLowerCase().includes(q));
    if (figShown.length) {
      list.append(el("h4", "citations-section", "Figures"));
      for (const f of figShown) {
        const row = el("div", "citation-row figure-row");
        row.append(el("span", "citation-num", `Fig. ${f.number}`));
        const main = el("div", "citation-main");
        main.append(el("div", "citation-text", f.caption || "(no caption)"));
        main.title = "Show the figure";
        main.addEventListener("click", () => {
          const at = f.imagePos ?? f.captionPos ?? f.commentPos;
          view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(at))).scrollIntoView());
          (view.nodeDOM(at) as HTMLElement | null)?.scrollIntoView({ block: "center", behavior: scrolling() });
        });
        const actions = el("div", "citation-actions");
        if (view.editable) {
          const b = el("button", undefined, "Refer");
          b.title = `Write “Figure ${f.number}” at the cursor (it updates if figures move)`;
          b.addEventListener("mousedown", (e) => e.preventDefault());
          b.addEventListener("click", () => atCursor(() => referToFigure(view, f.id, f.number)));
          actions.append(b);
        }
        row.append(main, actions);
        list.append(row);
      }
    }
  };

  search.addEventListener("input", draw);
  watchers.add(draw);
  draw();
}
