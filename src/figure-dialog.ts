// "Add figure": an image from a cited source, as a numbered figure with a
// caption and a credit line (format: figures.ts). Paste an image's address,
// or a page's (then pick one of its images). The figure always uses the
// Internet Archive's copy of the image: after the public-link check and a
// confirmation, the image is archived, and that copy is what the file
// links to. Nothing is stored locally.

import { invoke } from "@tauri-apps/api/core";
import type { EditorView } from "@milkdown/kit/prose/view";
import { DEF, REF, analyze, entryFor, entryUrl, fillFromUrl, freeKey, keyForUrl } from "./references";
import { NARRATIVE } from "./review/model";
import { confirmArchive } from "./archive-confirm";
import { figureComment, figureId, rawArchived } from "./figures";
import { figuresOf } from "./figure-plugin";

interface PageImage { url: string; alt: string }
interface LinkImages { is_image: boolean; title: string; images: PageImage[] }

const toast = (text: string) => window.dispatchEvent(new CustomEvent("simplesaurus:toast", { detail: text }));
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Open the dialog; the figure goes after the block holding `at`. */
export function openFigureDialog(view: EditorView, link = "", at = view.state.selection.from) {
  const overlay = document.createElement("div");
  overlay.className = "dialog-overlay";
  overlay.innerHTML = `
    <div class="dialog figure-dialog" role="dialog" aria-label="Add figure">
      <header class="dialog-head"><h2>Add figure</h2></header>
      <p class="dialog-help">Paste the address of an image, or of the page it's on. The figure uses the Internet Archive's copy of the image, so it keeps working and can't change; images from pages that aren't public can't be used.</p>
      <div class="figure-body">
        <label class="field">Image or page address
          <span class="figure-link-row"><input class="figure-link" type="url" placeholder="https://…" spellcheck="false"><button class="ghost figure-find">Find images</button></span>
        </label>
        <div class="figure-images" role="listbox" aria-label="Images on the page"></div>
        <label class="field">Caption <input class="figure-caption-input" placeholder="What the figure shows, e.g. Request latency by cache size"></label>
        <label class="field">Source
          <select class="figure-source"></select>
        </label>
        <label class="field figure-page-field" hidden>Page the image comes from <input class="figure-page" type="url" placeholder="https://…" spellcheck="false"></label>
        <label class="check"><input type="checkbox" class="figure-adapted"> Adapted (cropped, redrawn, or showing only part of the original)</label>
      </div>
      <footer class="dialog-foot">
        <span class="dialog-note"></span>
        <span class="spacer"></span>
        <button class="ghost cancel">Cancel</button>
        <button class="primary apply" disabled>Add figure</button>
      </footer>
    </div>`;
  const $ = <T extends HTMLElement>(sel: string) => overlay.querySelector<T>(sel)!;
  const linkIn = $<HTMLInputElement>(".figure-link");
  const grid = $(".figure-images");
  const captionIn = $<HTMLInputElement>(".figure-caption-input");
  const sourceSel = $<HTMLSelectElement>(".figure-source");
  const pageField = $(".figure-page-field");
  const pageIn = $<HTMLInputElement>(".figure-page");
  const adapted = $<HTMLInputElement>(".figure-adapted");
  const note = $(".dialog-note");
  const apply = $<HTMLButtonElement>(".apply");

  let chosen: PageImage | null = null;
  let pageTitle = "";

  // Sources: the document's references, or a new one from the page.
  const defs = analyze(view.state.doc).defs;
  const defUrls = new Map<string, string>();
  view.state.doc.descendants((n) => {
    if (n.type.name !== DEF) return true;
    const u = entryUrl(n);
    if (u) defUrls.set(n.attrs.label, u);
    return false;
  });
  const fillSources = (page: string) => {
    const match = [...defUrls].find(([, u]) => page && u.replace(/\/$/, "") === page.replace(/\/$/, ""))?.[0];
    sourceSel.innerHTML =
      `<option value="new">New reference from the page${page ? `: ${esc(page.replace(/^https?:\/\//, "").slice(0, 60))}` : " (address below)"}</option>` +
      [...defs].map(([label, d]) => `<option value="${esc(label)}">[${esc(label)}] ${esc(d.text.slice(0, 70))}</option>`).join("");
    sourceSel.value = match ?? "new";
    pageIn.value = page;
    sync();
  };
  const sync = () => {
    // Asked for only when the link was an image on its own.
    pageField.hidden = !(sourceSel.value === "new" && pageField.dataset.need === "1");
    apply.disabled = !chosen || !captionIn.value.trim() || (sourceSel.value === "new" && !/^https?:\/\//.test(pageIn.value.trim()));
  };

  const pick = (img: PageImage, el?: HTMLElement) => {
    chosen = img;
    grid.querySelectorAll(".chosen").forEach((x) => x.classList.remove("chosen"));
    el?.classList.add("chosen");
    if (!captionIn.value.trim() && img.alt) captionIn.value = img.alt;
    sync();
  };

  const find = async () => {
    const url = linkIn.value.trim();
    if (!/^https?:\/\//.test(url)) return void (note.textContent = "Paste a web address (https://…).");
    note.textContent = "Looking at the link…";
    grid.replaceChildren();
    chosen = null;
    try {
      const r = await invoke<LinkImages>("link_images", { url });
      note.textContent = "";
      if (r.is_image) {
        // An image on its own: which page it's from is asked for below.
        pageField.dataset.need = "1";
        fillSources("");
        const el = thumb(r.images[0]);
        grid.append(el);
        pick(r.images[0], el);
      } else {
        pageField.dataset.need = "";
        pageTitle = r.title;
        fillSources(url);
        if (!r.images.length) note.textContent = "No images found on that page.";
        for (const img of r.images.slice(0, 60)) grid.append(thumb(img));
        if (r.images.length === 1) pick(r.images[0], grid.firstElementChild as HTMLElement);
      }
    } catch (e) {
      note.textContent = String(e);
    }
    sync();
  };
  const thumb = (img: PageImage) => {
    const b = document.createElement("button");
    b.className = "figure-thumb";
    b.title = img.alt || img.url;
    b.innerHTML = `<img src="${esc(img.url)}" alt="${esc(img.alt)}" loading="lazy" referrerpolicy="no-referrer">`;
    b.addEventListener("click", () => pick(img, b));
    return b;
  };

  const close = () => overlay.remove();
  $(".figure-find").addEventListener("click", () => void find());
  linkIn.addEventListener("keydown", (e) => e.key === "Enter" && void find());
  linkIn.addEventListener("paste", () => setTimeout(() => void find()));
  for (const el of [captionIn, pageIn]) el.addEventListener("input", sync);
  sourceSel.addEventListener("change", sync);
  $(".cancel").addEventListener("click", close);
  overlay.addEventListener("mousedown", (e) => e.target === overlay && close());
  overlay.addEventListener("keydown", (e) => e.key === "Escape" && close());

  apply.addEventListener("click", async () => {
    if (!chosen) return;
    const image = chosen;
    const caption = captionIn.value.trim().replace(/\.$/, "");
    const source = sourceSel.value;
    const page = pageIn.value.trim();
    // The public-link check and the confirmation, then the archive.
    const ok = await confirmArchive(image.url).catch((e) => (note.textContent = String(e), null));
    if (!ok) return;
    apply.disabled = true;
    note.textContent = "Saving the image to the Internet Archive… this can take a minute";
    let archived: string;
    try {
      const res = await invoke<{ url: string }>("archive_url", { url: image.url, consent: ok.consent });
      archived = rawArchived(res.url);
    } catch (e) {
      note.textContent = String(e).replace(/^Error:\s*/, "");
      apply.disabled = false;
      return;
    }
    close();
    insertFigure(view, at, { image: image.url, archived, caption, source, page, pageTitle, adapted: adapted.checked });
  });

  document.body.append(overlay);
  if (link) {
    linkIn.value = link;
    void find();
  }
  linkIn.focus();
}

function insertFigure(
  view: EditorView,
  at: number,
  f: { image: string; archived: string; caption: string; source: string; page: string; pageTitle: string; adapted: boolean },
) {
  const { state } = view;
  const { schema } = state;
  // A page already in the references is credited under its entry.
  const already = f.source === "new" ? entryFor(state.doc, f.page) : null;
  const isNew = f.source === "new" && !already;
  const key = already ?? (isNew ? freeKey(state, keyForUrl(f.page)) : f.source);
  // The credit line names the source's title, as the styles do.
  let title: string | null = isNew ? f.pageTitle.split(/\s+[|·–—-]\s+/)[0]?.trim() || null : null;
  if (!isNew) {
    state.doc.descendants((n) => {
      if (n.type.name === DEF && n.attrs.label === key) {
        let t: string | null = null;
        n.descendants((c) => {
          if (!t && c.isText && c.marks.some((m) => m.type.name === "emphasis")) t = c.text!;
        });
        title = t;
      }
      return n.type.name !== DEF;
    });
  }
  const id = figureId(f.caption, figuresOf(state.doc).map((x) => x.id));
  const em = schema.marks.emphasis;
  const ref = schema.nodes[REF].create({ label: key }, null, [schema.marks[NARRATIVE].create()]);
  const captionPara = schema.nodes.paragraph.create(null, [
    schema.text("Figure 0.", [em.create()]),
    schema.text(` ${f.caption}. ${f.adapted ? "Adapted from" : "From"} `),
    ...(title ? [schema.text(title, [em.create()]), schema.text(", ")] : []),
    ref,
    schema.text("."),
  ]);
  const imagePara = schema.nodes.paragraph.create(null, schema.nodes.image.create({ src: f.archived, alt: f.caption, title: "" }));
  const comment = schema.nodes.paragraph.create(null, schema.nodes.html.create({ value: figureComment({ id, source: key, adapted: f.adapted, original: f.image }) }));

  // After the top-level block that holds `at`.
  const $at = state.doc.resolve(Math.min(at, state.doc.content.size));
  const after = $at.depth > 0 ? $at.after(1) : $at.pos;
  let tr = state.tr.insert(after, [imagePara, captionPara, comment]);
  if (isNew && !analyze(state.doc).defs.has(key)) tr = tr.insert(tr.doc.content.size, schema.nodes[DEF].create({ label: key }, schema.nodes.paragraph.create()));
  view.dispatch(tr.scrollIntoView());
  if (isNew) void fillFromUrl(view, key, f.page);
  toast("Figure added. Type [^ to refer to it in the text.");
}

