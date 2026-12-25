// The citation window: add a citation (from a link or DOI, from lines of
// code on this computer, from a document in the organisation's shared
// folder, or by hand) or edit one, with its details as fields and a preview
// of how it will read in the text and the references.

import { invoke } from "@tauri-apps/api/core";
import type { EditorView } from "@milkdown/kit/prose/view";
import type { Node as PMNode } from "@milkdown/kit/prose/model";
import { analyze, applyCitation, citationNodes, entryFields, entryFor, freeKey, keyForUrl, isUrl, keepSourceDetails, lookUp, type Citation } from "./references";
import { inText, isAuthorDate, sourceInfo, STYLES, dayMonthYear } from "./citestyle";
import { settings } from "./settings";
import { evaluatorBox } from "./source-evaluator";
import { ORG_KIND, orgCitation, orgDocChoices, type OrgVersion } from "./org-cite";
import { el, openOverlay, closeAllOverlays, placeholder } from "./ui";

/** The open document's id (app.ts sets it): an organisation document's
 *  entry links to it from there. */
let citingDoc: () => string | null = () => null;
export const setCitingDoc = (get: () => string | null) => void (citingDoc = get);

type CodeFile = { text: string; file_name: string; path: string; web: string | null; host_kind: string; host_name: string; owner: string; commit: string; date: string; dirty: boolean; unpushed: boolean };



/** The link to lines `a`–`b` of a file at a commit, as its host writes them. */
export function lineLink(f: Pick<CodeFile, "web" | "host_kind" | "commit" | "path">, a: number, b: number): string {
  if (!f.web || !f.commit || !f.path) return "";
  const path = f.path.split("/").map(encodeURIComponent).join("/");
  if (f.host_kind === "github") return `${f.web}/blob/${f.commit}/${path}#L${a}${b > a ? `-L${b}` : ""}`;
  if (f.host_kind === "gitlab") return `${f.web}/-/blob/${f.commit}/${path}#L${a}${b > a ? `-${b}` : ""}`;
  return `${f.web}/src/${f.commit}/${path}#lines-${a}${b > a ? `:${b}` : ""}`;
}

/** Open the citation window. `label`: edit that citation; otherwise add one
 *  at the selection (with `url`, looked up straight away). */
export function openCiteDialog(view: EditorView, opts: { label?: string; url?: string } = {}) {
  closeAllOverlays("cite-dialog-overlay");
  const editing = opts.label ? analyze(view.state.doc).defs.get(opts.label) : undefined;
  const insertAt = editing ? undefined : { from: view.state.selection.from, to: view.state.selection.to };
  // A citation belongs in the text, never in a title or heading (it would
  // rename the document): say so rather than insert it there.
  const inHeading = !editing && view.state.selection.$from.parent.type.name === "heading";
  const schema = view.state.schema;

  const dialog = el("div", "dialog cite-dialog");
  dialog.setAttribute("role", "dialog");
  let close = () => {};

  // ------------------------------------------------------------- the fields
  const f = {
    key: el("input"),
    authors: el("textarea"),
    year: el("input"),
    title: el("input"),
    site: el("input"),
    url: el("input"),
    accessed: el("input"),
  };
  f.authors.rows = 3;
  f.authors.placeholder = "One per line: Ada Lovelace, or Lovelace, A., or an organisation";
  f.year.placeholder = "2024, or blank for n.d.";
  f.site.placeholder = "Website, journal or publisher";
  f.url.placeholder = "https://… or 10.xxxx/…";
  f.accessed.placeholder = dayMonthYear();
  f.key.spellcheck = f.url.spellcheck = false;
  const raw = el("textarea", "cite-raw");
  raw.rows = 4;
  let rawMode = false;

  // What the fields don't show: an internal record's kind, and an
  // organisation document's link text and version.
  let pinned: Pick<Citation, "kind" | "label" | "version"> = {};
  // All a lookup found, kept with the document for exports that want it.
  let found: Citation | null = null;
  const fill = (c: Citation) => {
    pinned = { ...(c.kind ? { kind: c.kind } : {}), ...(c.label ? { label: c.label } : {}), ...(c.version ? { version: c.version } : {}) };
    f.authors.value = c.authors.join("\n");
    f.year.value = c.date?.match(/\d{4}/)?.[0] ?? "";
    f.title.value = c.title ?? "";
    f.site.value = c.container ?? c.publisher ?? "";
    f.url.value = c.doi ? c.doi : c.url;
    f.accessed.value = c.accessed ?? "";
    if (!editing && (!f.key.value || f.key.dataset.auto === "1")) {
      const base = c.kind === ORG_KIND && c.label ? c.label.split("/").pop()!.replace(/\.md$/i, "") : keyForUrl(c.doi ? `https://doi.org/${c.doi}` : c.url || c.title || "source");
      f.key.value = freeKey(view.state, base);
      f.key.dataset.auto = "1";
    }
    refresh();
  };
  const citation = (): Citation => {
    const u = f.url.value.trim();
    const doi = /^10\.\d{4,}\//.test(u) ? u : undefined;
    return {
      authors: f.authors.value.split("\n").map((a) => a.trim()).filter(Boolean),
      date: f.year.value.trim() || undefined,
      title: f.title.value.trim() || undefined,
      container: f.site.value.trim() || undefined,
      url: doi ? "" : u,
      doi,
      accessed: f.accessed.value.trim() || undefined,
      ...pinned,
      source: "none",
    };
  };
  /** The entry as editor content: from the fields, or the text as written. */
  const entryNodes = (): PMNode[] => {
    if (!rawMode) return citationNodes(schema, citation());
    const t = raw.value.trim();
    return t ? [schema.text(t)] : [];
  };
  // The entry's text with its title marked, as the in-text reader wants it.
  const entryText = (nodes: PMNode[]) => nodes.map((n) => (n.marks.some((m) => m.type.name === "emphasis") ? `*${n.text}*` : n.text)).join("");

  // -------------------------------------------------------------- preview
  const previewText = el("div", "cite-preview-intext");
  const previewRef = el("div", "cite-preview-ref");
  // The same source already in the references: cite that entry again.
  let duplicate: string | null = null;
  const dupNote = el("div", "cite-dup-note");
  dupNote.hidden = true;
  const refresh = () => {
    const nodes = entryNodes();
    const u = f.url.value.trim();
    let dup = u ? entryFor(view.state.doc, /^10\./.test(u) ? `https://doi.org/${u}` : u) : null;
    // Another version of the same organisation document is another source.
    if (dup && pinned.version && !analyze(view.state.doc).defs.get(dup)?.node.textContent.includes(`(version ${pinned.version})`)) dup = null;
    duplicate = dup && dup !== opts.label ? dup : null;
    dupNote.hidden = !duplicate;
    if (duplicate) dupNote.textContent = editing ? `Another entry, [^${duplicate}], has this address: the same source would be listed twice.` : `This source is already in the references as [^${duplicate}]. Insert cites that entry again.`;
    const info = sourceInfo(entryText(nodes));
    const style = settings.citationStyle;
    const name = STYLES.find((s) => s.id === style)?.name ?? style;
    previewText.replaceChildren();
    if (isAuthorDate(style)) {
      previewText.append(el("span", "cite-preview-label", `In the text (${name}): `), el("strong", undefined, inText(style, info, false, `“${f.key.value}”`) ?? ""), "  ·  ", el("strong", undefined, inText(style, info, true, `“${f.key.value}”`) ?? ""));
    } else previewText.append(el("span", "cite-preview-label", `In the text (${name}): `), el("strong", undefined, "a number, such as [1]"));
    previewRef.replaceChildren(el("span", "cite-preview-label", "In the references: "));
    for (const n of nodes) {
      const link = n.marks.find((m) => m.type.name === "link");
      const em = n.marks.some((m) => m.type.name === "emphasis");
      let node: Node = document.createTextNode(n.text ?? "");
      if (em) {
        const i = el("em");
        i.append(node);
        node = i;
      }
      if (link) {
        const a = el("a");
        a.href = link.attrs.href;
        a.append(node);
        node = a;
      }
      previewRef.append(node);
    }
    go.disabled = !duplicate && (!f.key.value.trim() || !nodes.length || (!editing && analyze(view.state.doc).defs.has(f.key.value.trim()) && f.key.value.trim() !== opts.label));
    if (!editing) go.textContent = duplicate ? `Cite [^${duplicate}] again` : "Insert citation";
    keyNote.textContent = !editing && !duplicate && analyze(view.state.doc).defs.has(f.key.value.trim()) ? "That key is taken: choose another." : "";
    if (inHeading) {
      go.disabled = true;
      go.title = "The cursor is in a heading. Close this, put the cursor where the citation goes in the text, and press Cite again.";
    }
  };

  // ------------------------------------------------------- where from (new)
  const sourceBox = el("div", "cite-source");
  const tabs = el("div", "segmented cite-tabs");
  const tabLink = el("button", undefined, "Link or DOI");
  const tabCode = el("button", undefined, "Code on this computer");
  const tabOrg = el("button", undefined, "Organisation");
  tabOrg.title = "Cite a document in the organisation's shared folder, as it is now";
  const tabHand = el("button", undefined, "By hand");
  tabs.append(tabLink, tabCode, tabOrg, tabHand);
  const pane = el("div", "cite-source-pane");
  const status = el("div", "cite-status");
  const setTab = (t: "link" | "code" | "org" | "hand") => {
    for (const [b, k] of [[tabLink, "link"], [tabCode, "code"], [tabOrg, "org"], [tabHand, "hand"]] as const) b.setAttribute("aria-checked", String(t === k));
    status.textContent = "";
    if (t === "link") showLink();
    else if (t === "code") showCode();
    else if (t === "org") showOrg();
    else {
      pane.replaceChildren(el("p", "cite-hint", "Fill in the details below."));
      f.authors.focus();
    }
  };

  const showLink = () => {
    const input = el("input", "cite-url-input");
    input.placeholder = "Paste a web address or DOI";
    input.setAttribute("aria-label", "A web address or DOI to look up");
    input.value = opts.url ?? "";
    const look = el("button", "primary", "Look up");
    const lookup = async () => {
      const u = input.value.trim();
      if (!isUrl(u)) return void (status.textContent = "That isn't a web address or DOI.");
      look.disabled = true;
      status.textContent = "Looking it up…";
      try {
        const c = await lookUp(u);
        found = c;
        fill(c);
        status.textContent = c.source === "none" ? "Couldn't find details for it: fill them in below." : "Found. Check the details below.";
      } catch (e) {
        fill({ url: u, authors: [], source: "none" });
        status.textContent = `Couldn't look it up (${e}): fill in the details below.`;
      }
      look.disabled = false;
    };
    look.addEventListener("click", () => void lookup());
    input.addEventListener("keydown", (e) => e.key === "Enter" && void lookup());
    const row = el("div", "cite-row");
    row.append(input, look);
    pane.replaceChildren(row);
    input.focus();
    if (opts.url) {
      opts.url = undefined;
      void lookup();
    }
  };

  const showCode = () => {
    const pick = el("button", "secondary", "Choose a file…");
    const view_ = el("div", "cite-code");
    let file: CodeFile | null = null;
    let a = 0;
    let b = 0;
    const lines = () => (file ? file.text.replace(/\n$/, "").split("\n") : []);
    const choose = () => {
      if (!file) return;
      const from = Math.min(a, b);
      const to = Math.max(a, b);
      view_.querySelectorAll<HTMLElement>(".cite-code-line").forEach((l, i) => l.classList.toggle("chosen", i + 1 >= from && i + 1 <= to));
      const link = lineLink(file, from, to);
      const where = from === to ? `line ${from}` : `lines ${from}–${to}`;
      fill({
        authors: file.owner ? [file.owner] : [],
        date: file.date || undefined,
        title: `${file.web ? `${file.web.split("/").pop()}: ` : ""}${file.path || file.file_name}, ${where}`,
        container: file.host_name || undefined,
        url: link,
        source: "none",
      });
      const notes = [];
      if (!file.web) notes.push("This file isn't in a git repository with a remote, so there's no link to it.");
      if (file.dirty) notes.push("These lines have changes not yet committed: the link shows the committed version.");
      if (file.web && file.unpushed) notes.push("This commit isn't on the remote yet: the link works once you push it.");
      status.textContent = notes.join(" ") || `Linked to ${where} at commit ${file.commit.slice(0, 8)}.`;
    };
    const draw = () => {
      view_.replaceChildren();
      lines().forEach((text, i) => {
        const line = el("div", "cite-code-line");
        line.append(el("span", "cite-code-n", String(i + 1)), el("span", "cite-code-t", text || " "));
        line.addEventListener("mousedown", (e) => {
          e.preventDefault();
          if (e.shiftKey && a) b = i + 1;
          else a = b = i + 1;
          choose();
        });
        view_.append(line);
      });
    };
    pick.addEventListener("click", async () => {
      const { open } = await import("@tauri-apps/plugin-dialog");
      const path = await open({ title: "Choose the file to cite" }).catch(() => null);
      if (typeof path !== "string") return;
      try {
        file = await invoke<CodeFile>("code_file", { path });
      } catch (e) {
        status.textContent = String(e);
        return;
      }
      a = b = 0;
      draw();
      status.textContent = `${file.path || file.file_name}: click a line, then shift-click another to choose a range.`;
    });
    const top = el("div", "cite-row");
    top.append(pick, el("span", "cite-hint", "Click a line; shift-click to make it a range."));
    pane.replaceChildren(top, view_);
  };

  // A document in the organisation's shared folder, at the version it is
  // now (committed first if it has changes: org_cite_version). Nothing is
  // looked up or sent anywhere; others in the organisation can open it.
  const showOrg = () => {
    const org = settings.org!;
    const citing = citingDoc();
    const search = el("input", "cite-url-input");
    search.placeholder = `Search ${org.organisation}'s documents`;
    search.setAttribute("aria-label", search.placeholder);
    search.spellcheck = false;
    const list = el("div", "cite-org-list");
    list.setAttribute("role", "listbox");
    list.append(placeholder("cite-org-loading", [60, 45, 70]));
    let docs: { id: string; title: string; modified: number }[] | null = null;
    let first: (() => void) | null = null;
    const pick = async (d: { id: string; title: string }, row: HTMLElement) => {
      list.querySelectorAll(".cite-org-doc").forEach((r) => r.setAttribute("aria-selected", String(r === row)));
      status.textContent = `Finding the version of “${d.title}” to cite…`;
      try {
        const v = await invoke<OrgVersion>("org_cite_version", { id: d.id });
        fill(orgCitation(v, citingDoc() ?? citing ?? ""));
        const when = new Date(v.time);
        status.textContent = `Cites the version of ${dayMonthYear(when)} by ${v.author || "an unnamed member"}. Everyone in ${org.organisation} can open it; nothing is sent anywhere.`;
      } catch (e) {
        status.textContent = String(e).replace(/^Error:\s*/, "");
      }
    };
    const draw = () => {
      if (!docs) return;
      const shown = orgDocChoices(docs, org.folder, search.value, citing);
      list.replaceChildren();
      first = null;
      if (!shown.length) list.append(el("p", "cite-hint cite-org-none", docs.some((d) => d.id.startsWith(`${org.folder}/`)) ? "No document matches." : `“${org.folder}” has no documents yet.`));
      for (const d of shown) {
        const row = el("button", "cite-org-doc");
        row.setAttribute("role", "option");
        row.title = d.id;
        row.append(el("span", "cite-org-title", d.title), el("span", "cite-org-path", d.id.slice(org.folder.length + 1)));
        const go = () => void pick(d, row);
        row.addEventListener("click", go);
        first ??= go;
        list.append(row);
      }
    };
    search.addEventListener("input", draw);
    search.addEventListener("keydown", (e) => e.key === "Enter" && first?.());
    const row = el("div", "cite-row");
    row.append(search);
    pane.replaceChildren(row, list);
    search.focus();
    void invoke<{ id: string; title: string; modified: number }[]>("list_docs", { templates: false })
      .then((d) => {
        docs = d;
        draw();
      })
      .catch((e) => {
        list.replaceChildren();
        status.textContent = `Couldn't list the documents: ${e}`;
      });
  };

  tabLink.addEventListener("click", () => setTab("link"));
  tabCode.addEventListener("click", () => setTab("code"));
  tabOrg.addEventListener("click", () => setTab("org"));
  tabHand.addEventListener("click", () => setTab("hand"));
  // Code comes from this computer: not in a shared document's browser view.
  tabCode.hidden = document.documentElement.classList.contains("guest");
  // The organisation's documents: only in a library that has one.
  tabOrg.hidden = tabCode.hidden || !settings.org || !citingDoc();
  sourceBox.append(tabs, pane, status);

  // -------------------------------------------------------------- the form
  const form = el("div", "cite-form");
  const field = (label: string, input: HTMLElement, wide = false) => {
    const l = el("label", `cite-field${wide ? " wide" : ""}`);
    l.append(el("span", undefined, label), input);
    form.append(l);
  };
  const keyNote = el("span", "cite-key-note");
  field("Key", f.key);
  field("Year", f.year);
  field("Authors", f.authors, true);
  field("Title", f.title, true);
  field("Site or publisher", f.site);
  field("Accessed", f.accessed);
  field("Address (web address or DOI)", f.url, true);
  form.append(keyNote);
  for (const i of Object.values(f)) i.addEventListener("input", () => refresh());
  f.key.addEventListener("input", () => (f.key.dataset.auto = "0"));
  // A new address is another source: the old link text and version go.
  f.url.addEventListener("input", () => {
    pinned = pinned.kind ? { kind: pinned.kind } : {};
    refresh();
  });
  raw.addEventListener("input", () => refresh());
  const rawToggle = el("button", "text-button", "Edit as text");
  rawToggle.addEventListener("click", () => {
    rawMode = !rawMode;
    if (rawMode) raw.value = entryText(citationNodes(schema, citation()));
    form.hidden = rawMode;
    raw.hidden = !rawMode;
    rawToggle.textContent = rawMode ? "Edit as fields" : "Edit as text";
    refresh();
  });
  raw.hidden = true;

  // --------------------------------------------------------------- layout
  const go = el("button", "primary", editing ? "Save" : "Insert citation");
  const cancel = el("button", "ghost", "Cancel");
  cancel.addEventListener("click", () => close());
  go.addEventListener("click", () => {
    if (duplicate && insertAt) {
      applyCitation(view, { label: duplicate, nodes: [], insert: insertAt });
      return close();
    }
    const label = f.key.value.trim().replace(/[\s\]^]+/g, "-");
    applyCitation(view, { label, previous: opts.label, nodes: entryNodes(), insert: insertAt });
    if (found) keepSourceDetails(view, found);
    close();
  });
  const head = el("header", "cite-dialog-head");
  head.append(el("h2", undefined, editing ? "Edit citation" : "Add a citation"));
  const details = el("div", "cite-details");
  const detailsHead = el("div", "cite-details-head");
  detailsHead.append(el("h3", undefined, "Details"), rawToggle);
  details.append(detailsHead, form, raw);
  details.append(dupNote);
  const preview = el("div", "cite-preview");
  preview.append(previewText, previewRef);
  const foot = el("footer", "dialog-foot");
  foot.append(el("span", "spacer"), cancel, go);
  if (inHeading) head.append(el("p", "cite-heading-note", "The cursor is in a heading, and a citation can't go there. Close this, click in the text where the citation belongs, and press Cite again."));
  // Settings → Local AI → Source evaluator: is this source AI-written?
  const evaluator = !document.documentElement.classList.contains("guest") && !settings.aiOff ? [evaluatorBox(() => (/^10\./.test(f.url.value.trim()) ? `https://doi.org/${f.url.value.trim()}` : f.url.value))] : [];
  dialog.append(head, ...(editing ? [] : [sourceBox]), details, preview, ...evaluator, foot);
  close = openOverlay(dialog, { window: { kind: "cite" }, cls: "cite-dialog-overlay", onClose: () => view.focus() });

  if (editing) {
    f.key.value = opts.label!;
    const fields = entryFields(editing.node);
    if (fields) fill(fields);
    else {
      // A hand-written entry: edit it as text.
      rawMode = true;
      raw.value = editing.node.textContent;
      form.hidden = true;
      raw.hidden = false;
      rawToggle.textContent = "Edit as fields";
    }
    refresh();
    (rawMode ? raw : f.title).focus();
  } else {
    setTab("link");
    refresh();
  }
}
