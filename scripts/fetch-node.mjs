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

const VERSION = "24.18.0";
const SHA256 = {
  "linux-x64": "55aa7153f9d88f28d765fcdad5ae6945b5c0f98a36881703817e4c450fa76742",
  "linux-arm64": "58c9520501f6ae2b52d5b210444e24b9d0c029a58c5011b797bc1fe7105886f6",
  "darwin-x64": "4a3b6bc81542154430825128d9a279e8b364e8d90581544e506ef7579fd1ab6f",
  "darwin-arm64": "4477b9f78efb77744cf5eb57a0e9594dba66466b38b4e93fa9f35cb907a095a6",
  "win-x64": "0ae68406b42d7725661da979b1403ec9926da205c6770827f33aac9d8f26e821",
  "win-arm64": "f274669adb93b1fd0fbf8f21fd078609e9dcc84333d4f2718d2dde3f9a161a01",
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
