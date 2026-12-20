// The open-source licences list: public/licences.txt, which the app shows
// in Settings → Help → Open-source licences and every build carries (Vite
// copies public/ into the app). MIT, BSD, Apache-2.0, OFL and the LGPL all
// require their notices to go with copies of the software, binaries too.
//
//   node scripts/notices.mjs     (npm run build runs it first)
//
// What ships, and so what's listed:
//   - the npm packages in the window and the simplesaurus command: the
//     production tree, plus the dev packages the command bundles (BUNDLED);
//   - the Rust crates in the app and in the AI helper (normal dependencies,
//     for this computer's platform; our own path crates aren't listed);
//   - Node.js, which ships with the app (node-runtime/, scripts/fetch-node.mjs);
//   - the colour schemes in Settings → General (src/theme/schemes/);
//   - the system libraries inside the AppImage (GTK, WebKitGTK and others).
// The AI models aren't shipped (people download them in Settings → Local AI).

import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { licenceFiles, noticesText } from "./notices-lib.ts";

const root = path.resolve(import.meta.dirname, "..");
const out = path.join(root, "public/licences.txt");
/** Dev dependencies that esbuild bundles into the simplesaurus command. */
const BUNDLED = ["ignore"];

const read = (dir, licence) => {
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => fs.statSync(path.join(dir, f)).isFile());
  } catch {
    /* gone */
  }
  return licenceFiles(files, licence).map((f) => fs.readFileSync(path.join(dir, f), "utf8"));
};
const npmLicence = (l) => (typeof l === "string" ? l : Array.isArray(l) ? l.map((x) => x.type ?? x).join(" OR ") : (l?.type ?? null));

const entries = [];
const seen = new Set();
const add = (e) => {
  const key = `${e.kind} ${e.name} ${e.version}`;
  if (!seen.has(key)) seen.add(key), entries.push(e);
};

// npm: what `npm ls` lists for production (it exits non-zero over peer
// warnings, so its output is read either way), and the bundled dev ones.
// (On Windows npm is npm.cmd, which only a shell can start.)
const npmLs = spawnSync("npm", ["ls", "--omit=dev", "--all", "--parseable"], { cwd: root, encoding: "utf8", shell: process.platform === "win32" });
if (npmLs.error || !npmLs.stdout) throw new Error(`notices: npm ls didn't run${npmLs.error ? ` (${npmLs.error.message})` : ""}`);
const prod = npmLs.stdout.trim().split(/\r?\n/).slice(1);
for (const dir of [...prod, ...BUNDLED.map((n) => path.join(root, "node_modules", n))]) {
  let pkg;
  try {
    pkg = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
  } catch {
    continue;
  }
  const licence = npmLicence(pkg.license ?? pkg.licenses);
  add({ name: pkg.name, version: pkg.version, kind: "npm", licence, texts: read(dir, licence) });
}

// Rust: each crate the app or the AI helper builds in.
const host = /host: (\S+)/.exec(execFileSync("rustc", ["-vV"], { encoding: "utf8" }))[1];
for (const crate of ["src-tauri", "ai"]) {
  const meta = JSON.parse(
    execFileSync("cargo", ["metadata", "--format-version", "1", "--filter-platform", host], { cwd: path.join(root, crate), encoding: "utf8", maxBuffer: 1 << 28 }),
  );
  const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]));
  const packages = new Map(meta.packages.map((p) => [p.id, p]));
  const todo = [...meta.workspace_members];
  const reached = new Set();
  while (todo.length) {
    const id = todo.pop();
    if (reached.has(id)) continue;
    reached.add(id);
    for (const d of nodes.get(id)?.deps ?? []) if (d.dep_kinds.some((k) => k.kind === null)) todo.push(d.pkg);
  }
  for (const id of reached) {
    const p = packages.get(id);
    if (!p.source) continue; // Ours (the app, simplesaurus-ai, simplesaurus-relay).
    const dir = path.dirname(p.manifest_path);
    const texts = read(dir, p.license);
    if (!texts.length && p.license_file) texts.push(fs.readFileSync(path.resolve(dir, p.license_file), "utf8"));
    add({ name: p.name, version: p.version, kind: "Rust", licence: p.license ?? (p.license_file ? "see its licence file" : null), texts });
  }
}

// Node.js, shipped with the app.
const nodeLicence = path.join(root, "node-runtime/LICENSE");
if (fs.existsSync(nodeLicence)) {
  const version = fs.readFileSync(path.join(root, "node-runtime/version"), "utf8").split(" ")[0];
  add({ name: "Node.js", version, kind: "Shipped with the app", licence: "MIT, with its bundled parts' licences", texts: [fs.readFileSync(nodeLicence, "utf8")] });
} else console.warn("notices: no node-runtime/LICENSE (run npm run fetch:node): Node.js isn't listed");

// The colour schemes that come with the app (src/theme/builtin.ts).
const schemes = path.join(root, "src/theme/schemes");
add({
  name: `Base16 colour schemes (${fs.readdirSync(schemes).filter((f) => f.endsWith(".yaml")).length}, from https://github.com/tinted-theming/schemes)`,
  version: "",
  kind: "Shipped with the app",
  licence: "MIT",
  texts: [fs.readFileSync(path.join(schemes, "LICENSE"), "utf8")],
});
// The interface fonts kept here as their makers publish them (src/ui-fonts.ts).
for (const [dir, name, version] of [["ibm-plex-sans", "IBM Plex Sans", "variable 1.0.0"], ["source-sans-3", "Source Sans 3", "3.52.0"]])
  add({ name, version, kind: "Shipped with the app", licence: "OFL-1.1", texts: read(path.join(root, "src/fonts", dir), "OFL-1.1") });
// The Medicine word pack's list of medical terms (src/word-packs/medical-terms).
const medical = path.join(root, "src/word-packs/medical-terms");
add({ name: "List of English Medical Terms", version: "from @cspell/dict-medicalterms 4.1.9", kind: "Word list", licence: "GPL-3.0", texts: [fs.readFileSync(path.join(medical, "README.md"), "utf8"), fs.readFileSync(path.join(medical, "LICENSE"), "utf8")] });

// The AppImage carries the system's GTK and WebKitGTK libraries (Linux builds only).
const lgpl = "/usr/share/common-licenses/LGPL-2.1";
if (process.platform === "linux") add({
  name: "GTK 3, WebKitGTK, libsoup and other system libraries",
  version: "(the AppImage only)",
  kind: "Shipped with the app",
  licence: "LGPL-2.1-or-later and others",
  texts: [
    "The AppImage includes shared libraries from the Linux distribution it was built on, among them GTK 3, WebKitGTK, JavaScriptCore and libsoup, under the GNU Lesser General Public License version 2.1 or later and other licences. Their source code is available from that distribution (for Ubuntu: https://packages.ubuntu.com, each package's source link) and from each project: https://gitlab.gnome.org/GNOME/gtk, https://webkitgtk.org, https://gitlab.gnome.org/GNOME/libsoup. The .deb uses the computer's own copies instead.",
    ...(fs.existsSync(lgpl) ? [fs.readFileSync(lgpl, "utf8")] : []),
  ],
});

const conf = JSON.parse(fs.readFileSync(path.join(root, "src-tauri/tauri.conf.json"), "utf8"));
const head = `Simplesaurus ${conf.version}
${conf.bundle?.copyright ?? ""}

Simplesaurus is free software: you can redistribute it and/or modify it under
the terms of the GNU General Public License as published by the Free Software
Foundation, either version 3 of the License, or (at your option) any later
version. It is distributed in the hope that it will be useful, but WITHOUT ANY
WARRANTY; see the licence at the end of this file.

Source code: https://github.com/simplesaurus/simplesaurus

The local AI models (Settings → Local AI) aren't part of Simplesaurus: they're
downloaded from Hugging Face when you choose, under their own licences
(Qwen2.5, Apache-2.0).`;
const tail = `SIMPLESAURUS'S LICENCE\n\n${fs.readFileSync(path.join(root, "LICENSE"), "utf8")}`;

fs.mkdirSync(path.dirname(out), { recursive: true });
const text = noticesText(head, entries, tail);
fs.writeFileSync(out, text);
const without = entries.filter((e) => !e.texts.length);
console.log(
  `notices: ${entries.length} packages, ${(text.length / 1024).toFixed(0)} kB → public/licences.txt` +
    (without.length ? ` (${without.length} published without a licence text: listed by name)` : ""),
);
