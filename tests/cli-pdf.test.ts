// Citing a PDF from the command line, as agents do: a file on this computer
// is read as its text, page by page, and cited like any other source, with
// an entry that names the file and pins its contents.
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { buildSync } from "esbuild";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { homeFor } from "./cli-home";

let bundle = "";
beforeAll(() => {
  bundle = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ss-cli-")), "simplesaurus.mjs");
  buildSync({ entryPoints: [fileURLToPath(new URL("../cli/simplesaurus.ts", import.meta.url))], bundle: true, platform: "node", format: "esm", target: "node20", outfile: bundle, loader: { ".md": "text" }, logLevel: "warning" });
});

/** A PDF with one page per list of lines, and what it says of itself. */
function pdf(pages: string[][], info: Record<string, string> = {}): Buffer {
  const esc = (s: string) => s.replace(/[\\()]/g, "\\$&");
  const objects: string[] = [];
  const kids = pages.map((_, i) => `${4 + i * 2} 0 R`).join(" ");
  objects[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objects[2] = `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`;
  objects[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
  pages.forEach((lines, i) => {
    const stream = `BT /F1 11 Tf 72 760 Td 14 TL ${lines.map((l) => `(${esc(l)}) Tj T*`).join(" ")} ET`;
    objects[4 + i * 2] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`;
    objects[5 + i * 2] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  });
  const infoAt = objects.length;
  objects[infoAt] = `<< ${Object.entries(info).map(([k, v]) => `/${k} (${esc(v)})`).join(" ")} >>`;
  let out = "%PDF-1.4\n";
  const at: number[] = [];
  for (let n = 1; n < objects.length; n++) {
    at[n] = out.length;
    out += `${n} 0 obj\n${objects[n]}\nendobj\n`;
  }
  const xref = out.length;
  out += `xref\n0 ${objects.length}\n0000000000 65535 f \n${at.slice(1).map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objects.length} /Root 1 0 R /Info ${infoAt} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

const PAGE_1 = [
  "Homework and attainment in primary schools",
  "This report looks at whether homework set in the last two years of primary",
  "school changes how well pupils do in reading and in mathematics, using the",
  "records of forty schools over six years.",
];
const PAGE_2 = [
  "Pupils set regular homework did slightly better in mathematics, and no",
  "better in reading, than pupils set none. The difference was largest where",
  "teachers marked the work and went over it with the class the next day.",
];

function library() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ss-home-"));
  const lib = path.join(home, "lib");
  fs.mkdirSync(homeFor(home).config, { recursive: true });
  fs.mkdirSync(lib, { recursive: true });
  fs.writeFileSync(path.join(homeFor(home).config, "config.json"), JSON.stringify({ library: lib }));
  fs.writeFileSync(path.join(lib, "essay.md"), "# Essay\n\nHomework helps most when teachers go over it.\n");
  const run = (...args: string[]) => {
    const r = spawnSync(process.execPath, [bundle, ...args], { env: homeFor(home).env, encoding: "utf8" });
    return { out: r.stdout, err: r.stderr, code: r.status };
  };
  const file = (name: string, bytes: Buffer) => {
    const f = path.join(home, name);
    fs.writeFileSync(f, bytes);
    return f;
  };
  return { home, lib, run, file, read: (id: string) => fs.readFileSync(path.join(lib, id), "utf8") };
}

describe("citing a PDF on this computer", () => {
  it("is read page by page and cited by what the file says of itself", () => {
    const { run, file, read } = library();
    const report = file("homework-report.pdf", pdf([PAGE_1, PAGE_2], { Title: "Homework and attainment", Author: "Mary Somerville; Ada Lovelace", CreationDate: "D:20240131120000Z" }));
    const add = run("source", "add", report);
    expect(add.code, add.err).toBe(0);
    const [id, title] = add.out.split("\t");
    expect(title).toBe("Homework and attainment");
    // Only the source's line: pdf.js's warnings stay out of the output.
    expect(add.out.trim().split("\n")).toHaveLength(1);

    const text = run("source", "read", id).out;
    expect(text).toContain("[Page 1]\nHomework and attainment in primary schools");
    expect(text).toContain("[Page 2]");
    const receipt = [...text.matchAll(/⟦receipt part \d+ of \d+: ([0-9a-f]{4})⟧/g)].map((m) => m[1]).join("-");

    // A quote that runs over the end of a line in the PDF.
    const cite = run("cite", id, "--into", "essay.md", "--after", "go over it", "--quote", "largest where teachers marked the work", "--receipt", receipt);
    expect(cite.code, cite.err).toBe(0);
    const md = read("essay.md");
    expect(md).toContain("go over it[^homework-report].");
    expect(md).toMatch(/\[\^homework-report\]: Mary Somerville, Ada Lovelace \(2024\)\. \*Homework and attainment\* \[PDF\]\. Local file .*homework-report\.pdf, modified \d{4}-\d\d-\d\d, SHA-256 `[0-9a-f]{12}`\./);
  });

  it("is named after its file when it has no title of its own, or as told", () => {
    const { run, file } = library();
    const report = file("Homework report.pdf", pdf([PAGE_1, PAGE_2], { Title: "Microsoft Word - report-final.docx" }));
    expect(run("source", "add", report).out.split("\t")[1]).toBe("Homework report");
    expect(run("source", "add", report, "--title", "Homework in primary schools").out.split("\t")[1]).toBe("Homework in primary schools");
  });

  it("is told from a text file by its contents, not its name", () => {
    const { run, file } = library();
    const add = run("source", "add", file("download", pdf([PAGE_1, PAGE_2])));
    expect(add.code, add.err).toBe(0);
    expect(run("source", "read", add.out.split("\t")[0]).out).toContain("[Page 2]\nPupils set regular homework");
  });

  it("says so when the pages are pictures, with no text to read", () => {
    const { run, file } = library();
    const r = run("source", "add", file("scan.pdf", pdf([[], []])));
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("scan.pdf has almost no text that can be read (0 characters in 2 pages)");
  });

  it("is read whole: lines are for text files", () => {
    const { run, file } = library();
    const r = run("source", "add", file("homework-report.pdf", pdf([PAGE_1, PAGE_2])), "--lines", "1-3");
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("is a PDF, which is read whole");
  });

  it("says so when the file is damaged", () => {
    const { run, file } = library();
    const r = run("source", "add", file("broken.pdf", Buffer.from("%PDF-1.4\nnothing that follows is a PDF\n")));
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("broken.pdf: this PDF couldn't be read");
  });
});
