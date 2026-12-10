// The citations list, on the right (sharing that side with a source and
// version history): every source in the references, and the figures, with
// what can be done with each: cite it at the cursor, open it beside the
// document, see its AI-writing check, edit or remove it. Sources nothing
// cites yet are marked.

import { reveal } from "./culling";
import { numberedOf, referToNumbered } from "./numbered-plugin";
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
import { archivedCopy, archiveDate, setArchive } from "./archive-store";
import { archivable, checkAll as checkPublic, confirmArchiveAll } from "./archive-all";
import { invoke } from "@tauri-apps/api/core";
import { confirm, el, scrolling } from "./ui";

/** "Archive all sources": checked, confirmed, then one after another in
 *  the background like the AI check (archive-all.ts). */
const arch = { active: false, stop: false, done: 0, total: 0, current: "", note: "", failed: new Map<string, string>() };
/** A source's address is an archived copy, or has one. */
const copyOf = (view: EditorView, url: string) => (url.includes("web.archive.org/web/") ? url : archivedCopy(view.state.doc, url));
/** Remembered width, as the source panel's is. */
const WIDTH_KEY = "simplesaurus.citations.width";
import { citationStyleSelect, settings } from "./settings";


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
  if (!openPanel("right", p, { kind: "citations" }, { onClose: () => watchers.delete(draw), width: { key: WIDTH_KEY, min: 300 } })) return;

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
  const styleRow = el("label", "citations-style", "Citation style (all documents)");
  const style = citationStyleSelect();
  styleRow.append(style);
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
  const onSettings = () => {
    if (!p.isConnected) return window.removeEventListener("simplesaurus:settings", onSettings);
    style.value = settings.citationStyle;
    aiShown();
  };
  window.addEventListener("simplesaurus:settings", onSettings);
  // A public copy of every source on the Internet Archive (archive-all.ts).
  const archiveAll = el("button", "secondary", "Archive all sources");
  archiveAll.title = "Save a public copy of every web source on the Internet Archive, so each link keeps working if its page changes or goes. You see the list before anything is sent.";
  archiveAll.hidden = !view.editable;
  const archNote = el("span", "citations-check-note");
  archiveAll.addEventListener("click", async () => {
    if (arch.active) {
      arch.stop = true;
      return;
    }
    const sources = [...analyze(view.state.doc).defs.values()].map((d) => entryUrl(d.node));
    const todo = archivable(sources, (u) => archivedCopy(view.state.doc, u));
    if (!todo.length) {
      arch.note = sources.some((u) => u && /^https?:/.test(u)) ? "Every web source has an archived copy." : "No web sources to archive.";
      return draw();
    }
    Object.assign(arch, { active: true, stop: false, done: 0, total: todo.length, current: "", note: `Checking ${todo.length === 1 ? "the link" : `${todo.length} links`}…` });
    arch.failed.clear();
    draw();
    const checked = await checkPublic(todo, (done) => ((arch.note = `Checking link ${Math.min(done + 1, todo.length)} of ${todo.length}…`), draw()), () => arch.stop);
    const go = !arch.stop && (await confirmArchiveAll(checked));
    if (!go) {
      Object.assign(arch, { active: false, total: 0, note: "" });
      return draw();
    }
    Object.assign(arch, { done: 0, total: checked.ok.length });
    for (const url of checked.ok) {
      if (arch.stop || view.isDestroyed) break;
      arch.current = url;
      arch.note = `Archiving ${arch.done + 1} of ${arch.total}…`;
      draw();
      try {
        const res = await invoke<{ url: string }>("archive_url", { url, consent: false });
        if (!view.isDestroyed) setArchive(view, url, res.url);
      } catch (e) {
        arch.failed.set(url, String(e).replace(/^Error:\s*/, ""));
      }
      arch.done++;
    }
    const saved = arch.done - arch.failed.size;
    const left = checked.left.length + (arch.total - arch.done);
    arch.note = `Archived ${saved} of ${arch.total}${arch.failed.size ? `; ${arch.failed.size} couldn't be` : ""}${left ? `; ${left} left out` : ""}.`;
    Object.assign(arch, { active: false, current: "" });
    draw();
  });
  checkBar.append(checkAll, claims, archiveAll, checkNote, archNote);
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
  p.append(head, styleRow, checkBar, search, list);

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
    archiveAll.textContent = arch.active ? "Stop archiving" : "Archive all sources";
    archNote.textContent = arch.note;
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
      // Its archived copy, or how archiving it is going.
      const copy = url ? copyOf(view, url) : null;
      if (copy) {
        const chip = el("span", "citation-ai archived", archiveDate(copy) ? `Archived ${archiveDate(copy)}` : "Archived");
        chip.title = `A public copy is kept on the Internet Archive: ${copy}`;
        meta.append(chip);
      } else if (url && arch.current === url) meta.append(el("span", "citation-ai checking", "Archiving…"));
      else if (url && arch.failed.has(url)) {
        const chip = el("span", "citation-ai failed", "Couldn't archive");
        chip.title = arch.failed.get(url)!;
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
        void confirm({ title: "Remove this source?", body: [`“${d.text.slice(0, 80)}”`, body], ok: "Remove", about: "removeSource" }).then((yes) => yes && removeCitation(view, label));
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
          // (Drawn first, if it is far from the screen: culling.ts.)
          reveal(view, at);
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
    // Tables, equations and theorems (numbered-plugin.ts), the same way.
    const numbered = numberedOf(view.state.doc).filter((x) => !q || `${x.word} ${x.number} ${x.text}`.toLowerCase().includes(q));
    for (const [kind, title] of [["table", "Tables"], ["equation", "Equations"], ["theorem", "Theorems and definitions"]] as const) {
      const shown = numbered.filter((x) => x.kind === kind);
      if (!shown.length) continue;
      list.append(el("h4", "citations-section", title));
      for (const x of shown) {
        const row = el("div", "citation-row figure-row");
        row.append(el("span", "citation-num", kind === "table" ? `Tbl. ${x.number}` : kind === "equation" ? `(${x.number})` : `${x.word.slice(0, 3)}. ${x.number}`));
        const main = el("div", "citation-main");
        main.append(el("div", "citation-text", x.text || `${x.word} ${x.number}`));
        main.title = `Show ${x.word} ${x.number}`;
        main.addEventListener("click", () => {
          view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(x.pos))).scrollIntoView());
          reveal(view, x.pos);
          (view.nodeDOM(x.pos) as HTMLElement | null)?.scrollIntoView({ block: "center", behavior: scrolling() });
        });
        const actions = el("div", "citation-actions");
        if (view.editable) {
          const b = el("button", undefined, "Refer");
          b.title = `Write “${x.word} ${x.number}” at the cursor (it updates if things move)`;
          b.addEventListener("mousedown", (e) => e.preventDefault());
          b.addEventListener("click", () => atCursor(() => referToNumbered(view, x)));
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
