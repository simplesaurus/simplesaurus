// Import: Markdown, text and Word files (or a folder of them) from outside
// the library become documents in it. Markdown and text come in as they
// are; a Word file goes through mammoth to simple HTML, and from there to
// Markdown here (htmlToMarkdown), its images saved beside the document.
// The backend reads only those kinds of file (src-tauri/src/import.rs).

import { invoke } from "@tauri-apps/api/core";

export type Picked = { name: string; folder: string; bytes: Uint8Array };
export type Imported = { ids: string[]; failed: { name: string; why: string }[]; word: boolean };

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

// ------------------------------------------------------- importing

/** Bring `files` into the library under `into` ("" for no folder), each in
 *  its own folder below that. */
export async function importFiles(files: Picked[], into: string): Promise<Imported> {
  const done: Imported = { ids: [], failed: [], word: false };
  for (const f of files) {
    try {
      const folder = [into, f.folder].filter(Boolean).join("/");
      if (/\.docx$/i.test(f.name)) {
        done.word = true;
        const { markdown, images } = await wordToMarkdown(f.bytes, f.name);
        let id = await invoke<string>("import_doc", { folder, name: f.name, text: markdown });
        if (images.length) {
          let text = markdown;
          for (const img of images) {
            const src = await invoke<string>("image_save", img.bytes, { headers: { doc: encodeURIComponent(id), ext: img.ext, name: encodeURIComponent(`${f.name.replace(/\.[^.]+$/, "")} image`) } });
            text = text.split(`](${img.src})`).join(`](${src})`);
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

/** What an import did, in a sentence or two. */
export function importSummary(r: Imported): string {
  const n = r.ids.length;
  let s = n ? `Imported ${n === 1 ? "1 document" : `${n} documents`}.` : "Nothing was imported.";
  if (r.failed.length) s += ` ${r.failed.length === 1 ? `${r.failed[0].name} couldn't be imported` : `${r.failed.length} files couldn't be imported`}.`;
  // As Notion's import says: what a Word file had that a document can't.
  if (r.word && n) s += " From Word files, comments, tracked changes, text boxes and page layout aren't brought in.";
  return s;
}

/** Files and folders the person picks, read for import. */
export async function pickForImport(folder: boolean): Promise<Picked[]> {
  const { open } = await import("@tauri-apps/plugin-dialog");
  const chosen = await open(folder ? { directory: true } : { multiple: true, filters: [{ name: "Markdown, text and Word files", extensions: ["md", "markdown", "txt", "docx"] }] });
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
  const files = Array.from(list).filter((f) => /\.(md|markdown|txt|docx)$/i.test(f.name));
  return Promise.all(files.map(async (f) => ({ name: f.name, folder: "", bytes: new Uint8Array(await f.arrayBuffer()) })));
}
