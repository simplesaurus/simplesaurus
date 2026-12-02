// The text of a PDF, for `simplesaurus source add`: each page's lines under
// a "[Page N]" line (as the app keeps an attached PDF's text), and what the
// file says of its title, author and date.
//
// pdf.js is loaded only when a PDF is added. It looks for its worker at an
// address, which a single-file command doesn't have: given the worker's
// module as globalThis.pdfjsWorker, it runs it here instead.

export interface PdfText {
  text: string;
  pages: number;
  title?: string;
  authors: string[];
  /** "2024-01-31", or as much of it as the file gives. */
  date?: string;
}

/** A PDF starts "%PDF-", after at most a few bytes of something else. */
export function isPdf(bytes: Uint8Array): boolean {
  return Buffer.from(bytes.subarray(0, 1024)).toString("latin1").includes("%PDF-");
}

/** Titles that name the file a PDF was made from, not the work. */
const FILE_TITLE = /^(microsoft word - |untitled\b)|\.(docx?|pdf|indd|tex|dvi|pptx?|rtf|odt|qxd)$/i;

/** "D:20240131120000+13'00'" as "2024-01-31". */
function pdfDate(d: unknown): string | undefined {
  const m = typeof d === "string" ? /^(?:D:)?(\d{4})(\d\d)?(\d\d)?/.exec(d) : null;
  return m ? [m[1], m[2], m[2] && m[3]].filter(Boolean).join("-") : undefined;
}

async function pdfjs() {
  // Loading, pdf.js warns on stdout that it can't draw without a canvas:
  // nothing is drawn here, and stdout is the command's output.
  const log = console.log;
  console.log = () => {};
  try {
    const lib = await import("pdfjs-dist/legacy/build/pdf.min.mjs");
    (globalThis as { pdfjsWorker?: unknown }).pdfjsWorker ??= await import("pdfjs-dist/legacy/build/pdf.worker.min.mjs");
    return lib;
  } finally {
    console.log = log;
  }
}

/** Throws with a reason a person can act on when the file can't be read. */
export async function pdfText(bytes: Uint8Array): Promise<PdfText> {
  const lib = await pdfjs();
  let pdf;
  try {
    // (A copy: pdf.js takes the bytes it is given.)
    pdf = await lib.getDocument({ data: new Uint8Array(bytes), verbosity: 0, useSystemFonts: false, isEvalSupported: false }).promise;
  } catch (e) {
    const name = (e as Error).name;
    if (name === "PasswordException") throw new Error("this PDF needs a password to open, so it can't be read");
    throw new Error(`this PDF couldn't be read (${(e as Error).message || name})`);
  }
  try {
    const out: string[] = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const content = await (await pdf.getPage(i)).getTextContent();
      const lines: string[] = [];
      let line = "";
      for (const item of content.items as { str?: string; hasEOL?: boolean }[]) {
        line += item.str ?? "";
        if (item.hasEOL) {
          lines.push(line.trimEnd());
          line = "";
        }
      }
      if (line) lines.push(line.trimEnd());
      // A blank line in a page would end the paragraph that `source read`
      // pages by: a PDF's page stays in one piece where it fits.
      out.push(`[Page ${i}]\n${lines.filter((l) => l.trim()).join("\n")}`);
    }
    const info = ((await pdf.getMetadata().catch(() => null))?.info ?? {}) as Record<string, unknown>;
    const title = typeof info.Title === "string" ? info.Title.trim() : "";
    const author = typeof info.Author === "string" ? info.Author.trim() : "";
    return {
      text: out.join("\n\n"),
      pages: pdf.numPages,
      title: title && !FILE_TITLE.test(title) ? title : undefined,
      // "A. One; B. Two" and "A. One and B. Two"; a comma may be "Last, First".
      authors: author ? author.split(/\s*;\s*|\s+and\s+|\s*&\s*/).map((a) => a.trim()).filter(Boolean) : [],
      date: pdfDate(info.CreationDate) ?? pdfDate(info.ModDate),
    };
  } finally {
    await pdf.destroy();
  }
}

/** The text without its "[Page N]" lines: what there is to read. */
export const pdfWords = (text: string) => text.replace(/^\[Page \d+\]$/gm, "").trim();
