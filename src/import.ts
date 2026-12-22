// Import: Markdown, text and Word files (or a folder of them) from outside
// the library become documents in it. Markdown and text come in as they
// are; a Word file goes through mammoth to simple HTML, and from there to
// Markdown here (htmlToMarkdown), its images saved beside the document.
// The backend reads only those kinds of file (src-tauri/src/import.rs),
// and those Pandoc adds where it is installed (pandoc.ts): each is made
// Markdown by it, and tidied here for the editor (pandocMarkdown).

import { invoke } from "@tauri-apps/api/core";
import { nestHeadings } from "./format/insert";
import { mapProse } from "./format/prose";
import { lookForPandoc, pandocNow } from "./pandoc";

export type Picked = { name: string; folder: string; bytes: Uint8Array };
export type Imported = { ids: string[]; failed: { name: string; why: string }[]; word: boolean; /** Images that weren't in the files, only named by them. */ missing?: number };

// ------------------------------------------------------- HTML to Markdown

/** Text as Markdown would read it: characters that would mean something
 *  else escaped, runs of white space as one. */
function escapeText(s: string): string {
  return s.replace(/\s+/g, " ").replace(/([\\`*_[\]<])/g, "\\$1");
}

/** Start-of-line text that would turn into a heading, list or quote. */
const escapeStart = (s: string) => s.replace(/^(#{1,6}\s|[-+>]\s|\d+[.)]\s)/, "\\$1");

function inline(node: Node): string {
  let out = "";
  for (const c of Array.from(node.childNodes)) {
    if (c.nodeType === 3) {
      out += escapeText(c.textContent ?? "");
      continue;
    }
    if (c.nodeType !== 1) continue;
    const el = c as Element;
    const inner = () => inline(el);
    // Bold, italic and struck text keep their spaces outside the marks
    // ("** x**" isn't bold in Markdown).
    const wrap = (mark: string) => {
      const t = inner();
      const m = /^(\s*)(.*?)(\s*)$/s.exec(t)!;
      return m[2] ? `${m[1]}${mark}${m[2]}${mark}${m[3]}` : t;
    };
    switch (el.tagName.toLowerCase()) {
      case "strong":
      case "b":
        out += wrap("**");
        break;
      case "em":
      case "i":
        out += wrap("*");
        break;
      case "s":
      case "del":
        out += wrap("~~");
        break;
      case "code":
        out += `\`${el.textContent ?? ""}\``;
        break;
      case "br":
        out += "\\\n";
        break;
      case "img": {
        const alt = (el.getAttribute("alt") ?? "").replace(/[[\]]/g, "");
        const src = el.getAttribute("src") ?? "";
        if (src) out += `![${alt}](${src})`;
        break;
      }
      case "a": {
        const href = el.getAttribute("href") ?? "";
        // A footnote or endnote marker (mammoth: <a href="#footnote-1">[1]</a>).
        const note = /^#(footnote|endnote)-(\d+)$/.exec(href);
        if (note) out += `[^${note[1] === "endnote" ? "e" : ""}${note[2]}]`;
        // The way back from a note to its marker.
        else if (/^#(footnote|endnote)-ref-/.test(href)) out += "";
        else if (!href || href.startsWith("#")) out += inner();
        else out += `[${inner()}](${href.replace(/[()\s]/g, (ch) => encodeURIComponent(ch))})`;
        break;
      }
      case "sup":
      case "sub":
      case "span":
      case "u":
      default:
        out += inner();
    }
  }
  return out;
}

function list(el: Element, depth: number): string[] {
  const ordered = el.tagName.toLowerCase() === "ol";
  const lines: string[] = [];
  let n = Number(el.getAttribute("start") ?? 1) || 1;
  for (const li of Array.from(el.children)) {
    if (li.tagName.toLowerCase() !== "li") continue;
    const marker = ordered ? `${n++}. ` : "- ";
    const pad = " ".repeat(marker.length);
    const own: string[] = [];
    const nested: string[] = [];
    // An item's text: its own text and paragraphs; its lists go under it.
    const text = document.createElement("div");
    for (const c of Array.from(li.childNodes)) {
      if (c.nodeType === 1 && /^(ul|ol)$/i.test((c as Element).tagName)) nested.push(...list(c as Element, depth + 1).map((l) => pad + l));
      else if (c.nodeType === 1 && (c as Element).tagName.toLowerCase() === "p") own.push(inline(c).trim());
      else text.append(c.cloneNode(true));
    }
    const loose = inline(text).trim();
    if (loose) own.unshift(loose);
    lines.push(marker + (own.shift() ?? ""), ...own.map((p) => `${pad}${p}`), ...nested);
  }
  return lines;
}

function table(el: Element): string {
  const rows = Array.from(el.querySelectorAll("tr")).map((tr) => Array.from(tr.children).map((td) => inline(td).trim().replace(/\|/g, "\\|").replace(/\\\n/g, " ")));
  if (!rows.length) return "";
  const width = Math.max(...rows.map((r) => r.length));
  const line = (r: string[]) => `| ${Array.from({ length: width }, (_, i) => r[i] ?? "").join(" | ")} |`;
  return [line(rows[0]), `| ${Array(width).fill("---").join(" | ")} |`, ...rows.slice(1).map(line)].join("\n");
}

function blocks(root: Element, notes: string[]): string[] {
  const out: string[] = [];
  for (const el of Array.from(root.children)) {
    const tag = el.tagName.toLowerCase();
    const heading = /^h([1-6])$/.exec(tag);
    if (heading) {
      const t = inline(el).trim();
      if (t) out.push(`${"#".repeat(Number(heading[1]))} ${t}`);
    } else if (tag === "p") {
      const t = inline(el).trim();
      if (t) out.push(escapeStart(t));
    } else if (tag === "ul" || tag === "ol") {
      // mammoth puts footnotes and endnotes in a list of their own at the end.
      const items = Array.from(el.children).filter((li) => /^(footnote|endnote)-\d+$/.test(li.id));
      if (items.length) {
        for (const li of items) {
          const [, kind, n] = /^(footnote|endnote)-(\d+)$/.exec(li.id)!;
          notes.push(`[^${kind === "endnote" ? "e" : ""}${n}]: ${inline(li).trim()}`);
        }
      } else out.push(list(el, 0).join("\n"));
    } else if (tag === "table") {
      out.push(table(el));
    } else if (tag === "blockquote") {
      out.push(blocks(el, notes).map((b) => b.replace(/^/gm, "> ")).join("\n>\n"));
    } else if (tag === "pre") {
      out.push(`\`\`\`\n${el.textContent ?? ""}\n\`\`\``);
    } else {
      out.push(...blocks(el, notes));
    }
  }
  return out;
}

/** Simple HTML (as mammoth makes from a Word file) as Markdown. */
export function htmlToMarkdown(html: string): string {
  const root = document.createElement("div");
  root.innerHTML = html;
  const notes: string[] = [];
  const body = blocks(root, notes).filter(Boolean);
  return [...body, ...notes].join("\n\n") + "\n";
}

// ------------------------------------------------------- Word files

/** A Word file as Markdown, with its images (each `src` a placeholder in the text). */
export async function wordToMarkdown(bytes: Uint8Array, name: string): Promise<{ markdown: string; images: { src: string; bytes: Uint8Array; ext: string }[] }> {
  const mammoth = await import("mammoth");
  const images: { src: string; bytes: Uint8Array; ext: string }[] = [];
  const r = await mammoth.convertToHtml(
    // The browser build takes an ArrayBuffer; Node's (tests) a Buffer.
    typeof Buffer !== "undefined" ? { buffer: Buffer.from(bytes) } : { arrayBuffer: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer },
    {
      styleMap: ["p[style-name='Title'] => h1:fresh", "p[style-name='Subtitle'] => p:fresh"],
      convertImage: mammoth.images.imgElement(async (image) => {
        const data = await image.read("base64");
        const ext = (image.contentType.split("/")[1] ?? "png").replace("jpeg", "jpg").replace(/\+.*/, "");
        const src = `simplesaurus-import-${images.length + 1}.${ext}`;
        images.push({ src, bytes: Uint8Array.from(atob(data), (c) => c.charCodeAt(0)), ext });
        return { src };
      }),
    },
  );
  let markdown = htmlToMarkdown(r.value);
  // A document's title is its first heading: the file's name when it has none.
  if (!/^# /m.test(markdown)) markdown = `# ${name.replace(/\.[^.]+$/, "")}\n\n${markdown}`;
  return { markdown, images };
}

// ------------------------------------------------ files Pandoc reads

/** What Pandoc made of a file (src-tauri/src/pandoc.rs). */
export interface Converted {
  title: string;
  text: string;
  images: { src: string; ext: string; base64: string }[];
}

/** An address as a file's name: "./media/a%20b.png" is "media/a b.png". */
function plainPath(src: string): string {
  let s = src;
  try {
    s = decodeURIComponent(src);
  } catch {
    /* a % of its own */
  }
  return s.replace(/^(?:\.\/)+/, "");
}

/** Pandoc's Markdown as the editor writes it: its title the first heading,
 *  with the file's own headings under it; the HTML it falls back on
 *  (tables with lists in them, figures) as Markdown; maths blocks on lines
 *  of their own; and no link to a place in the old file. Images that were
 *  in the file are `images`; any other it only names, by a path that means
 *  nothing here, and its words are kept (`missing` counts them). */
export function pandocMarkdown(c: Converted, name: string): { markdown: string; images: { src: string; bytes: Uint8Array; ext: string }[]; missing: number } {
  let text = c.text
    // Whole blocks of HTML, up to the end of the last one's line.
    .replace(/^<(table|figure)\b[\s\S]*?^<\/\1>[ \t]*$/gm, (html, tag: string) => (tag === "figure" ? figureMarkdown(html) : htmlToMarkdown(html).trim()))
    .replace(/^[ \t]*\$\$(?!\$)([\s\S]+?)\$\$[ \t]*$/gm, (_all, tex: string) => `$$\n${tex.trim()}\n$$`);
  text = mapProse(text, (t) =>
    t
      .replace(/<!--[\s\S]*?-->\n?/g, "")
      .replace(/<br\s*\/?>/gi, " ")
      // An image with a size, as OpenDocument and rich text files have them.
      .replace(/<img\b[^>]*>/gi, (html) => imageMarkdown(html))
      .replace(/<\/?(?:span|div|u|sup|sub|small|mark|kbd|section|a|cite|abbr|center|font)\b[^>]*>/gi, "")
      .replace(/(?<!!)\[((?:\\.|[^\]\\])*)\]\(#[^)\s]*\)/g, "$1"),
  ).replace(/\n{3,}/g, "\n\n");

  const held = new Map(c.images.map((i) => [plainPath(i.src), i]));
  const images: { src: string; bytes: Uint8Array; ext: string }[] = [];
  let missing = 0;
  text = mapProse(text, (t) =>
    t.replace(/!\[((?:\\.|[^\]\\])*)\]\(<?([^)\s>]+)>?(?:\s+"[^"]*")?\)/g, (all, alt: string, src: string) => {
      if (/^https?:\/\//i.test(src)) return all;
      const image = held.get(plainPath(src));
      if (!image) {
        missing++;
        return `(Image: ${alt || plainPath(src)})`;
      }
      const put = `simplesaurus-import-${images.length + 1}.${image.ext}`;
      images.push({ src: put, ext: image.ext, bytes: Uint8Array.from(atob(image.base64), (ch) => ch.charCodeAt(0)) });
      return `![${alt}](${put})`;
    }),
  );
  text = text.trim();
  // As a Word file: titled by its title, else its first heading, else its name.
  // (Pandoc gives an OpenDocument or rich text file's title as a bold first line.)
  const bold = /^\*\*([^*\n]+)\*\*\n+(?=# )/.exec(text);
  if (!c.title.trim() && bold) text = text.slice(bold[0].length);
  const title = c.title.trim() || bold?.[1]?.trim() || "";
  if (title && !text.startsWith(`# ${title}\n`)) text = `# ${title}\n\n${/^# /m.test(text) ? nestHeadings(text, 2) : text}`;
  else if (!/^# /m.test(text)) text = `# ${name.replace(/\.[^.]+$/, "")}\n\n${text}`;
  return { markdown: `${text.trimEnd()}\n`, images, missing };
}

/** An `<img>` as a Markdown image; `words` when it has no description. */
function imageMarkdown(html: string, words = ""): string {
  const root = document.createElement("template");
  root.innerHTML = html;
  const img = root.content.querySelector("img");
  const src = img?.getAttribute("src");
  if (!src) return "";
  // (Its address may be percent-encoded already.)
  return `![${(img?.getAttribute("alt") || words).replace(/[[\]]/g, "")}](${encodeURI(plainPath(src))})`;
}

/** A figure's images, each on a line, and its caption under them. */
function figureMarkdown(html: string): string {
  const root = document.createElement("div");
  root.innerHTML = html;
  const caption = root.querySelector("figcaption");
  const words = caption ? inline(caption).replace(/\s+/g, " ").trim() : "";
  caption?.remove();
  const images = [...root.querySelectorAll("img")].map((i) => imageMarkdown(i.outerHTML, words));
  return [...(images.length ? images : [htmlToMarkdown(root.innerHTML).trim()]), ...(words ? [`*${words.replace(/(?<!\\)\*/g, "")}*`] : [])].join("\n\n");
}

/** Whether Pandoc reads this file: not one Simplesaurus reads itself. */
const forPandoc = (name: string) => pandocNow().imports.includes(/\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? "");

// ------------------------------------------------------- importing

/** Bring `files` into the library under `into` ("" for no folder), each in
 *  its own folder below that. */
export async function importFiles(files: Picked[], into: string): Promise<Imported> {
  const done: Imported = { ids: [], failed: [], word: false };
  for (const f of files) {
    try {
      const folder = [into, f.folder].filter(Boolean).join("/");
      const word = /\.docx$/i.test(f.name);
      if (word || forPandoc(f.name)) {
        let markdown: string;
        let images: { src: string; bytes: Uint8Array; ext: string }[];
        if (word) {
          done.word = true;
          ({ markdown, images } = await wordToMarkdown(f.bytes, f.name));
        } else {
          const made = pandocMarkdown(await invoke<Converted>("pandoc_import", f.bytes, { headers: { name: encodeURIComponent(f.name) } }), f.name);
          ({ markdown, images } = made);
          done.missing = (done.missing ?? 0) + made.missing;
        }
        let id = await invoke<string>("import_doc", { folder, name: f.name, text: markdown });
        if (images.length) {
          let text = markdown;
          for (const img of images) {
            const saved = invoke<string>("image_save", img.bytes, { headers: { doc: encodeURIComponent(id), ext: img.ext, name: encodeURIComponent(`${f.name.replace(/\.[^.]+$/, "")} image`) } });
            // Pandoc finds kinds of image a document can't show (a Windows
            // metafile): those are left out, not the whole document.
            const src = word ? await saved : await saved.catch(() => null);
            if (src === null) {
              text = text.replace(new RegExp(`!\\[([^\\]]*)\\]\\(${img.src.replace(".", "\\.")}\\)`, "g"), (_all, alt: string) => `(Image: ${alt || "not brought in"})`);
              done.missing = (done.missing ?? 0) + 1;
            } else text = text.split(`](${img.src})`).join(`](${src})`);
          }
          id = (await invoke<{ id: string }>("save_doc", { id, content: text, base: markdown })).id;
        }
        done.ids.push(id);
      } else {
        const text = new TextDecoder().decode(f.bytes);
        done.ids.push(await invoke<string>("import_doc", { folder, name: f.name, text }));
      }
    } catch (e) {
      done.failed.push({ name: f.name, why: String(e) });
    }
  }
  return done;
}

/** What can't be imported, for files dropped that aren't any kind that can. */
export const cantImport = () =>
  pandocNow().imports.length ? "Those kinds of file can't be imported." : "Only Markdown, text and Word (.docx) files can be imported. Pandoc adds more kinds: see Settings → Import & export.";

/** What an import did, in a sentence or two. */
export function importSummary(r: Imported): string {
  const n = r.ids.length;
  let s = n ? `Imported ${n === 1 ? "1 document" : `${n} documents`}.` : "Nothing was imported.";
  if (r.failed.length) s += ` ${r.failed.length === 1 ? `${r.failed[0].name} couldn't be imported` : `${r.failed.length} files couldn't be imported`}.`;
  // As Notion's import says: what a Word file had that a document can't.
  if (r.missing && n) s += ` ${r.missing === 1 ? "1 image wasn't" : `${r.missing} images weren't`} brought in: ${r.missing === 1 ? "it isn't" : "they aren't"} in the file, or can't be shown here.`;
  if (r.word && n) s += " From Word files, comments, tracked changes, text boxes and page layout aren't brought in.";
  return s;
}

/** The kinds of file Simplesaurus reads itself. */
const OWN_KINDS = ["md", "markdown", "txt", "docx"];

/** Files and folders the person picks, read for import. */
export async function pickForImport(folder: boolean): Promise<Picked[]> {
  const { imports } = await lookForPandoc();
  const { open } = await import("@tauri-apps/plugin-dialog");
  const chosen = await open(folder ? { directory: true } : { multiple: true, filters: [{ name: imports.length ? "Documents" : "Markdown, text and Word files", extensions: [...OWN_KINDS, ...imports] }] });
  if (!chosen) return [];
  const read = async (path: string) => new Uint8Array(await invoke<ArrayBuffer>("import_read", { path }));
  if (folder) {
    const dir = chosen as string;
    const base = dir.split(/[\\/]/).filter(Boolean).pop() ?? "Imported";
    const rels = await invoke<string[]>("import_list", { dir });
    const out: Picked[] = [];
    for (const rel of rels) {
      const parts = rel.split("/");
      const name = parts.pop()!;
      // The folder keeps its structure, under its own name.
      out.push({ name, folder: [base, ...parts].join("/"), bytes: await read(`${dir}/${rel}`) });
    }
    return out;
  }
  const paths = Array.isArray(chosen) ? chosen : [chosen];
  return Promise.all(paths.map(async (p) => ({ name: p.split(/[\\/]/).pop() ?? p, folder: "", bytes: await read(p) })));
}

/** Files dropped from outside the app, read for import (others left out). */
export async function droppedForImport(list: FileList): Promise<Picked[]> {
  // (Read before anything is waited for: a drop's files go when it ends.)
  const all = Array.from(list);
  await lookForPandoc();
  const files = all.filter((f) => /\.(md|markdown|txt|docx)$/i.test(f.name) || forPandoc(f.name));
  return Promise.all(files.map(async (f) => ({ name: f.name, folder: "", bytes: new Uint8Array(await f.arrayBuffer()) })));
}
