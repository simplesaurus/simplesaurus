// Fetch the Node.js that ships with the app, so the `simplesaurus` command
// (a script for Node.js) runs on a computer that has no Node.js of its own.
// Connect to Claude copies it next to the command (src-tauri/src/claude.rs);
// the packages carry it in /usr/lib/simplesaurus (tauri.conf.json).
//
// Downloaded once from nodejs.org into node-runtime/ (not in git), checked
// against the checksums below, and only `bin/node` and Node.js's LICENSE
// (which ships with it: scripts/notices.mjs) kept. To move to a newer
// Node.js: change VERSION and copy the lines for these archives from
// https://nodejs.org/dist/v<VERSION>/SHASUMS256.txt.
// Used by `npm run fetch:node`, which the app's builds run first.

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// 25 or newer: add-ons are kept off the network with it (cli/sandbox.ts).
const VERSION = "26.15.1";
const SHA256 = {
  "linux-x64": "382e7f8a496c242fcfa2063d23d7904cb5b0629a6cb059e26548f047511e41ae",
  "linux-arm64": "47740c479c839dec174bfffccda8207540211c4d33031759fa168472f2fa6420",
  "darwin-x64": "ebe87985d5839d0a8e44eadaab59b7beb8c06e5f76edd492c3f00c4859311fc9",
  "darwin-arm64": "6c0bb15defe2f5ce840456c1fbb47a9e53a5783ae6a6da0014b73bb81f0d2d20",
  "win-x64": "d2547f11d5f9b9d227c73ae32ce7c47ea9acfdf1fe77421268909c5e0c37de1e",
  "win-arm64": "41319cc1ed09ff2ec785fcc23343867d03e9479c5ebed3546a7fa50fb220729a",
};

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dir = path.join(root, "node-runtime");
const exe = path.join(dir, process.platform === "win32" ? "node.exe" : "node");
const stamp = path.join(dir, "version");
const licence = path.join(dir, "LICENSE");
const fail = (m) => (console.error(`fetch-node: ${m}`), process.exit(1));

// nodejs.org's names: linux, darwin and win; Windows's comes as a .zip.
const windows = process.platform === "win32";
const platform = `${windows ? "win" : process.platform}-${process.arch}`;
const archive = `node-v${VERSION}-${platform}.${windows ? "zip" : "tar.xz"}`;
const want = `${VERSION} ${platform}`;

if (fs.existsSync(exe) && fs.existsSync(licence) && fs.existsSync(stamp) && fs.readFileSync(stamp, "utf8").trim() === want) process.exit(0);
if (!SHA256[platform]) fail(`no Node.js for ${platform} yet: add its checksum to scripts/fetch-node.mjs`);

console.log(`Fetching Node.js ${VERSION} (${platform}) to ship with the app…`);
const res = await fetch(`https://nodejs.org/dist/v${VERSION}/${archive}`);
if (!res.ok) fail(`couldn't download ${archive}: ${res.status} ${res.statusText}`);
const bytes = Buffer.from(await res.arrayBuffer());
const sum = crypto.createHash("sha256").update(bytes).digest("hex");
if (sum !== SHA256[platform]) fail(`${archive} doesn't match its checksum (got ${sum})`);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "simplesaurus-node-"));
try {
  fs.writeFileSync(path.join(tmp, archive), bytes);
  const member = `node-v${VERSION}-${platform}/${windows ? "node.exe" : "bin/node"}`;
  const licenceMember = `node-v${VERSION}-${platform}/LICENSE`;
  // Windows's own tar (bsdtar) reads .zip files too. By its full path: a
  // GNU tar earlier on the PATH (Git's, on GitHub's runners) can't.
  const tar = windows ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
  execFileSync(tar, [windows ? "-xf" : "-xJf", archive, member, licenceMember], { cwd: tmp, stdio: "inherit" });
  fs.mkdirSync(dir, { recursive: true });
  // In under a new name, then swapped: a build reading the old one is untouched.
  fs.copyFileSync(path.join(tmp, member), `${exe}.new`);
  fs.chmodSync(`${exe}.new`, 0o755);
  fs.renameSync(`${exe}.new`, exe);
  fs.copyFileSync(path.join(tmp, licenceMember), licence);
  fs.writeFileSync(stamp, `${want}\n`);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(exe);
