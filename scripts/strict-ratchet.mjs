// Stricter type checks than tsconfig.json has on yet, held by a ratchet.
//
// Four compiler flags catch real mistakes (a list item used as if it is
// always there; undefined passed for a field that should be left out; a
// switch case that runs into the next; a path that returns nothing) but
// the code written before them has over a thousand places they object to.
// So they run here, and each file's count of objections is kept in
// scripts/strict-baseline.txt. A file may have fewer than its line there,
// never more; a new file has none. When every count is 0 the flags move
// to tsconfig.json and this goes.
//
//   node scripts/strict-ratchet.mjs            check (npm run gate does)
//   node scripts/strict-ratchet.mjs --update   write the counts as they are now,
//                                              after cleaning a file
//   node scripts/strict-ratchet.mjs <file>…    list the objections in those files
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = path.join(import.meta.dirname, "..");
const baselineFile = path.join(root, "scripts/strict-baseline.txt");
export const FLAGS = ["--noUncheckedIndexedAccess", "--exactOptionalPropertyTypes", "--noFallthroughCasesInSwitch", "--noImplicitReturns"];

/** Each file's objections: the compiler's lines for it. */
export function objections(output) {
  const byFile = new Map();
  for (const line of output.split("\n")) {
    const m = /^(.+?)\(\d+,\d+\): error TS\d+: /.exec(line);
    if (!m) continue;
    const file = m[1].replaceAll("\\", "/");
    byFile.set(file, [...(byFile.get(file) ?? []), line]);
  }
  return byFile;
}

/** The baseline's text as counts, and counts as its text ("12 src/app.ts"). */
export const readBaseline = (text) => new Map(text.split("\n").filter((l) => /^\d+ /.test(l)).map((l) => [l.slice(l.indexOf(" ") + 1), Number(l.split(" ")[0])]));
export const writeBaseline = (counts) =>
  [...counts].filter(([, n]) => n > 0).sort(([a], [b]) => (a < b ? -1 : 1)).map(([file, n]) => `${n} ${file}\n`).join("");

/** The files with more objections than the baseline allows. */
export function risen(counts, baseline) {
  return [...counts].filter(([file, n]) => n > (baseline.get(file) ?? 0)).map(([file, n]) => ({ file, now: n, allowed: baseline.get(file) ?? 0 }));
}

if (import.meta.filename === path.resolve(process.argv[1] ?? "")) {
  const args = process.argv.slice(2);
  const tsc = path.join(root, "node_modules/typescript/bin/tsc");
  const run = spawnSync(process.execPath, [tsc, "--noEmit", "--pretty", "false", ...FLAGS], { cwd: root, encoding: "utf8", maxBuffer: 64 << 20 });
  const found = objections(run.stdout);
  const counts = new Map([...found].map(([file, lines]) => [file, lines.length]));
  const total = [...counts.values()].reduce((a, b) => a + b, 0);

  if (args[0] === "--update") {
    fs.writeFileSync(baselineFile, writeBaseline(counts));
    console.log(`strict-baseline.txt: ${total} in ${counts.size} files`);
  } else if (args.length) {
    for (const file of args) console.log((found.get(file.replaceAll("\\", "/")) ?? [`${file}: none`]).join("\n"));
  } else {
    const baseline = readBaseline(fs.existsSync(baselineFile) ? fs.readFileSync(baselineFile, "utf8") : "");
    const up = risen(counts, baseline);
    if (up.length) {
      console.error("Stricter type checks: these files have more objections than before (scripts/strict-ratchet.mjs says what this is).\n");
      for (const { file, now, allowed } of up) console.error(`  ${file}: ${now}, was ${allowed}`);
      console.error(`\nList them:  node scripts/strict-ratchet.mjs ${up.map((u) => u.file).join(" ")}`);
      process.exit(1);
    }
    const allowed = [...baseline.values()].reduce((a, b) => a + b, 0);
    console.log(`Stricter type checks: ${total} left in ${counts.size} files${total < allowed ? ` (the baseline allows ${allowed}: node scripts/strict-ratchet.mjs --update)` : ""}`);
  }
}
