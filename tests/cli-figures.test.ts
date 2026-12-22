// Figures from the command line, run as agents run it, against a library in
// a temporary folder: an old file (details in the body) is read and saved in
// the new form (details at the end, tied to captions by key); captions
// edited by the command keep their figure; check, list and tie; the
// Pandoc/Quarto export; and a diagram drawn alone (--art).
import { beforeAll, describe, expect, it } from "vitest";
import { copyBundle } from "./cli-bundle";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { captionKey, plainCaption } from "../src/figures";
import { homeFor } from "./cli-home";

let bundle = "";
beforeAll(() => {
  bundle = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ss-cli-")), "simplesaurus.mjs");
  copyBundle(bundle);
});

function library(files: Record<string, string>) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ss-home-"));
  const lib = path.join(home, "lib");
  fs.mkdirSync(homeFor(home).config, { recursive: true });
  fs.writeFileSync(path.join(homeFor(home).config, "config.json"), JSON.stringify({ library: lib }));
  fs.mkdirSync(lib, { recursive: true });
  for (const [id, text] of Object.entries(files)) fs.writeFileSync(path.join(lib, id), text);
  const run = (input: string, ...args: string[]) => {
    const r = spawnSync(process.execPath, [bundle, ...args], { env: homeFor(home).env, encoding: "utf8", input });
    return { out: r.stdout, err: r.stderr, code: r.status };
  };
  const read = (id: string) => fs.readFileSync(path.join(lib, id), "utf8");
  const write = (id: string, text: string) => fs.writeFileSync(path.join(lib, id), text);
  return { run, read, write, home };
}

const key = (caption: string) => captionKey(plainCaption(caption));
const IMG = "https://web.archive.org/web/20261117093000id_/https://example.com/a.png";
const CAP = "Latency by size. From *Valkey*, [^valkey]<!--cite: narrative-->.";
const DETAILS = (k = key(CAP)) => `<!-- simplesaurus:figure fig-a ${k} source=valkey original=https://example.com/a.png -->`;
const REFS = "[^valkey]: Linux Foundation (2024). *Valkey*. <https://valkey.io>";
const BODY = `# Report\n\n## Results\n\nAs Figure 1<!--fig: fig-a--> shows.\n\n![Latency](${IMG})\n\n*Figure 1.* ${CAP}`;
const OLD = `${BODY}\n\n<!-- simplesaurus:figure fig-a source=valkey original=https://example.com/a.png -->\n\n## End\n\nDone.\n\n${REFS}\n`;
// Saved, references to figures are links.
const NEW = `${BODY}\n\n## End\n\nDone.\n\n${REFS}\n\n${DETAILS()}\n`.replace(/Figure (\d+|\?)<!--fig: ([a-z0-9-]+)-->/g, "[Figure $1](#$2)");
const ART = "```text\n┌───┐\n│ A │\n└─┬─┘\n  │\n  ▼\n┌───┐\n│ B │\n└───┘\n```";
// In the file: the drawing, and its source under it (diagrams/source-line.ts).
const FILE_ART = "```flow\n┌───┐\n│ A │\n└─┬─┘\n  │\n  ▼\n┌───┐\n│ B │\n└───┘\n── source ──\nA -> B\n```";

describe("figures from the command line", () => {
  it("an old file is listed as before and saved in the new form by any write", () => {
    const { run, read } = library({ "report.md": OLD });
    expect(run("", "figure", "list", "report").out).toBe("Figure 1\tfig-a\t[^valkey]\thttps://example.com/a.png\n");
    expect(run("", "check", "report").out).toBe("OK: report.md has no problems.\n");
    expect(run("More.", "section", "report", "End", "--append").code).toBe(0);
    expect(read("report.md")).toBe(NEW.replace("Done.", "Done.\n\nMore."));
  });

  it("a captioned diagram goes in with its details at the end, numbered after the image", () => {
    const { run, read } = library({ "report.md": NEW });
    const r = run("A -> B", "diagram", "flow", "--caption", "The steps", "--into", "report", "--section", "Results");
    expect(r.code).toBe(0);
    const md = read("report.md");
    expect(md).toContain(`*Figure 1.* ${CAP}\n\n${FILE_ART}\n\n*Figure 2.* The steps.\n\n## End`);
    expect(md.endsWith(`${DETAILS()}\n\n<!-- simplesaurus:figure fig-the-steps ${key("The steps.")} diagram -->\n`)).toBe(true);
    expect(run("", "figure", "list", "report").out).toBe("Figure 1\tfig-a\t[^valkey]\thttps://example.com/a.png\nFigure 2\tfig-the-steps\tdiagram or chart\n");
    expect(run("", "check", "report").out).toBe("OK: report.md has no problems.\n");
  });

  it("a caption changed with replace keeps its figure, with a new key", () => {
    const { run, read } = library({ "report.md": NEW });
    expect(run("", "replace", "report", "--old", "Latency by size", "--new", "Request latency by cache size").code).toBe(0);
    expect(read("report.md")).toContain(DETAILS(key(CAP.replace("Latency by size", "Request latency by cache size"))));
    expect(run("", "figure", "list", "report").out).toMatch(/^Figure 1\tfig-a\t/);
  });

  it("a figure deleted by the command takes its details with it", () => {
    const { run, read } = library({ "report.md": NEW });
    expect(run("Nothing to show.", "section", "report", "Results", "--write").code).toBe(0);
    expect(read("report.md")).toBe(`# Report\n\n## Results\n\nNothing to show.\n\n## End\n\nDone.\n\n${REFS}\n`);
  });

  it("a caption moved and changed elsewhere loses its number until tied again", () => {
    const { run, read, write } = library({ "report.md": NEW });
    // Another editor moves the figure to the end and rewrites its caption.
    const fig = `![Latency](${IMG})\n\n*Figure 1.* ${CAP}`;
    write("report.md", NEW.replace(`${fig}\n\n`, "").replace("Done.", `Done.\n\n![Other](https://web.archive.org/web/20261117093000id_/https://example.com/other.png)\n\n*Figure 1.* Something new.\n\n${fig.replace("Latency by size", "Latency, by size of cache")}`));
    expect(run("", "figure", "list", "report").out).toBe(
      "no caption\tfig-a\t[^valkey]\thttps://example.com/a.png\t(tie it again: simplesaurus figure tie report.md fig-a --caption \"…\")\n",
    );
    const check = run("", "check", "report").out;
    expect(check).toContain("Figure “fig-a” has lost its caption");
    // Kept through a save by the command.
    expect(run("More.", "section", "report", "End", "--append").code).toBe(0);
    expect(read("report.md")).toContain(DETAILS());
    expect(run("", "figure", "tie", "report", "fig-a", "--caption", "of cache").code).toBe(0);
    expect(read("report.md")).toContain(DETAILS(key(CAP.replace("Latency by size", "Latency, by size of cache"))));
    expect(read("report.md")).toContain("*Figure 1.* Latency, by size of cache.");
    expect(run("", "figure", "list", "report").out).toMatch(/^Figure 1\tfig-a\t/);
  });

  it("export --pandoc writes figures and references as Pandoc and Quarto read them", () => {
    const { run } = library({ "report.md": NEW });
    expect(run("A -> B", "diagram", "flow", "--caption", "The steps", "--into", "report", "--section", "End").code).toBe(0);
    expect(run("", "replace", "report", "--old", "Done.", "--new", "Done, see [[fig:fig-the-steps]].").code).toBe(0);
    expect(run("", "export", "report", "--pandoc", "--style", "apa").out).toBe(
      [
        // The source as data, which the caption cites by its key.
        '---\nreferences:\n  - {"id":"valkey","type":"webpage","title":"Valkey","author":[{"literal":"Linux Foundation"}],"issued":{"date-parts":[[2024]]},"URL":"https://valkey.io"}\nreference-section-title: References\n---',
        "# Report",
        "## Results",
        "As @fig-a shows.",
        `![Latency by size. From *Valkey*, @valkey.](${IMG}){#fig-a}`,
        "## End",
        "Done, see @fig-the-steps.",
        "::: {#fig-the-steps}",
        ART,
        "The steps.",
        ":::",
      ].join("\n\n") + "\n",
    );
    // Without --pandoc, as before.
    expect(run("", "export", "report", "--style", "apa").out).toContain(`![Latency](${IMG})\n\n*Figure 1.* Latency by size. From *Valkey*, Linux Foundation (2024)[^valkey].`);
  });
});

describe("an add-on's command line", () => {
  it("refuses an option the command doesn't take, before running anything, and passes words after a lone --", () => {
    const { run, home } = library({ "plan.md": "# Plan\n" });
    fs.cpSync(new URL("../addons/gantt", import.meta.url), path.join(homeFor(home).config, "addons", "gantt"), { recursive: true });
    const r = run("", "addon", "gantt", "add-task", "--doc", "plan", "--section", "Later", "Review");
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/doesn't take --section \(it takes --doc\)\. Nothing was run\./);
    // After a lone --, "--x" is the task's name: it reaches the add-on, which
    // then finds no chart to add it to.
    const passed = run("", "addon", "gantt", "add-task", "--doc", "plan", "--", "--x", "2027-01-01", "2027-01-02");
    expect(passed.err).toMatch(/no gantt chart/);
  });
});

describe("section --delete and --nth", () => {
  it("takes out the second of two sections with the same heading", () => {
    const { run, read } = library({ "d.md": "# D\n\n## Liabilities\n\nOne.\n\n## Liabilities\n\nTwo.\n" });
    expect(run("", "section", "d", "Liabilities").err).toMatch(/matches 2 headings/);
    expect(run("", "section", "d", "Liabilities", "--delete", "--nth", "2").code).toBe(0);
    expect(read("d.md")).toBe("# D\n\n## Liabilities\n\nOne.\n");
  });
});

describe("check --file", () => {
  it("checks a Markdown file outside the library, or standard input, as it would be saved", () => {
    const { run } = library({});
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ss-out-")), "out.md");
    fs.writeFileSync(file, NEW);
    expect(run("", "check", "--file", file)).toMatchObject({ code: 0, out: `OK: ${file} has no problems.\n` });
    const bad = run("# T\n\nSee [[fig:nope]].\n", "check", "--file", "-");
    expect(bad.code).toBe(1);
    expect(bad.out).toMatch(/^- figure: .*Figure \?/m);
  });
});

describe("diagram --art", () => {
  it("prints the drawing alone, for a chat or a terminal, with plain characters on asking", () => {
    const { run } = library({});
    const r = run("A -> B", "diagram", "flow", "--art");
    expect(r.code).toBe(0);
    expect(r.out).toBe("┌───┐\n│ A │\n└─┬─┘\n  │\n  ▼\n┌───┐\n│ B │\n└───┘\n");
    expect(run("A -> B", "diagram", "flow", "--art", "--ascii").out).toBe(".---.\n| A |\n'-.-'\n  |\n  v\n.---.\n| B |\n'---'\n");
  });

  it("refuses to go into a document, which needs the hidden source", () => {
    const { run } = library({ "report.md": "# Report\n" });
    const r = run("A -> B", "diagram", "flow", "--art", "--into", "report");
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("--art prints the drawing alone");
  });
});

describe("skill diagrams", () => {
  it("is on until turned off, and off takes the skill out and keeps a note", () => {
    const { run } = library({});
    const home = path.dirname(run("", "path").out.trim());
    const dir = path.join(home, ".claude", "skills", "simplesaurus-diagrams");
    expect(run("", "skill", "diagrams").out).toBe("Diagrams in chat is on.\n");
    expect(run("", "skill", "diagrams", "on").code).toBe(0);
    expect(fs.readFileSync(path.join(dir, "SKILL.md"), "utf8")).toMatch(/^---\nname: simplesaurus-diagrams\n/);
    expect(run("", "skill", "diagrams", "off").out).toContain("Diagrams in chat is off");
    expect(fs.existsSync(path.join(dir, "SKILL.md"))).toBe(false);
    expect(fs.existsSync(path.join(dir, "turned-off"))).toBe(true);
    expect(run("", "skill", "diagrams").out).toBe("Diagrams in chat is off.\n");
    run("", "skill", "diagrams", "on");
    expect(fs.existsSync(path.join(dir, "turned-off"))).toBe(false);
    expect(run("", "skill", "nope").code).not.toBe(0);
  });

  it("also follows every other agent that has the Simplesaurus skill, and leaves the rest alone", () => {
    const { run } = library({});
    const home = path.dirname(run("", "path").out.trim());
    // Kiro and Codex are connected; Cursor isn't (so nothing is made in its folder).
    for (const skills of [path.join(".kiro", "skills"), path.join(".agents", "skills")]) {
      fs.mkdirSync(path.join(home, skills, "simplesaurus"), { recursive: true });
      fs.writeFileSync(path.join(home, skills, "simplesaurus", "SKILL.md"), "---\nname: simplesaurus\n---\n");
    }
    const kiro = path.join(home, ".kiro", "skills", "simplesaurus-diagrams");
    const codex = path.join(home, ".agents", "skills", "simplesaurus-diagrams");
    const claude = path.join(home, ".claude", "skills", "simplesaurus-diagrams");
    expect(run("", "skill", "diagrams", "on").out).toMatch(/Kiro.*Codex/);
    for (const d of [kiro, codex, claude]) expect(fs.readFileSync(path.join(d, "SKILL.md"), "utf8")).toMatch(/^---\nname: simplesaurus-diagrams\n/);
    run("", "skill", "diagrams", "off");
    for (const d of [kiro, codex, claude]) {
      expect(fs.existsSync(path.join(d, "SKILL.md"))).toBe(false);
      expect(fs.existsSync(path.join(d, "turned-off"))).toBe(true);
    }
    expect(fs.existsSync(path.join(home, ".cursor"))).toBe(false);
    run("", "skill", "diagrams", "on");
    expect(fs.existsSync(path.join(kiro, "turned-off"))).toBe(false);
  });
});
