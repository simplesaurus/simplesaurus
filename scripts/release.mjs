// Build a signed release that installed copies update to (RELEASING.md).
//
//   SIMPLESAURUS_UPDATE_URL=https://example.org/simplesaurus/latest.json \
//     npm run release -- --notes "What's new"
//
// Builds the AppImage and .deb with the update address built in, signs them
// with the release key, and writes release/<version>/: the packages, their
// signatures and latest.json. Upload that folder's files to the place the
// address points to (latest.json last, so nobody is offered a file that
// isn't there yet).
//
// The key: TAURI_SIGNING_PRIVATE_KEY (the key or its path), else
// ~/.tauri/simplesaurus-updater.key. Its public half is in tauri.conf.json.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const fail = (m) => (console.error(`release: ${m}`), process.exit(1));
const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};

const url = process.env.SIMPLESAURUS_UPDATE_URL?.trim() ?? "";
if (!url) fail("set SIMPLESAURUS_UPDATE_URL to where latest.json will be, e.g. https://example.org/simplesaurus/latest.json");
let parsed;
try {
  parsed = new URL(url);
} catch {
  fail(`not a web address: ${url}`);
}
// Released copies only accept https (the updater refuses anything else).
const insecure = process.argv.includes("--insecure-for-testing");
if (parsed.protocol !== "https:" && !insecure) fail("the address must start with https://");
const base = new URL(".", parsed).href;

const conf = JSON.parse(fs.readFileSync(path.join(root, "src-tauri/tauri.conf.json"), "utf8"));
const version = conf.version;
const out = path.join(root, "release", version);
if (fs.existsSync(path.join(out, "latest.json")) && !process.argv.includes("--again"))
  fail(`release/${version} exists: raise "version" in src-tauri/tauri.conf.json first (or pass --again to rebuild it)`);

const env = { ...process.env, SIMPLESAURUS_UPDATE_URL: url };
if (!env.TAURI_SIGNING_PRIVATE_KEY) {
  const key = path.join(os.homedir(), ".tauri/simplesaurus-updater.key");
  if (!fs.existsSync(key)) fail(`no signing key: set TAURI_SIGNING_PRIVATE_KEY or put it at ${key}`);
  env.TAURI_SIGNING_PRIVATE_KEY = key;
}
env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ??= "";

const config = { bundle: { createUpdaterArtifacts: true } };
if (insecure) config.plugins = { updater: { dangerousInsecureTransportProtocol: true } };
console.log(`Building Simplesaurus ${version}, updating from ${url}`);
execFileSync("npx", ["tauri", "build", "--config", JSON.stringify(config)], { cwd: root, env, stdio: "inherit" });

// The packages and their signatures, from wherever Cargo put the build.
const target = process.env.CARGO_TARGET_DIR ? path.resolve(process.env.CARGO_TARGET_DIR) : path.join(root, "src-tauri/target");
const bundles = path.join(target, "release/bundle");
const arch = { x64: "x86_64", arm64: "aarch64" }[process.arch] ?? process.arch;
fs.mkdirSync(out, { recursive: true });
const platforms = {};
for (const [dir, ext, kind] of [["appimage", ".AppImage", "appimage"], ["deb", ".deb", "deb"]]) {
  const file = fs.readdirSync(path.join(bundles, dir)).find((f) => f.endsWith(ext) && f.includes(version));
  if (!file) fail(`no ${ext} for ${version} in ${bundles}/${dir}`);
  const sig = path.join(bundles, dir, `${file}.sig`);
  if (!fs.existsSync(sig)) fail(`${file} wasn't signed`);
  fs.copyFileSync(path.join(bundles, dir, file), path.join(out, file));
  fs.copyFileSync(sig, path.join(out, `${file}.sig`));
  platforms[`linux-${arch}-${kind}`] = { signature: fs.readFileSync(sig, "utf8").trim(), url: new URL(encodeURIComponent(file), base).href };
}
// A copy that can't tell how it was installed gets the AppImage.
platforms[`linux-${arch}`] = platforms[`linux-${arch}-appimage`];
const manifest = { version, notes: arg("notes") ?? "", pub_date: new Date().toISOString(), platforms };
fs.writeFileSync(path.join(out, "latest.json"), JSON.stringify(manifest, null, 2) + "\n");
// The install script (curl -fsSL <base>install.sh | sh), reading this latest.json.
const install = fs.readFileSync(path.join(root, "scripts/install.sh"), "utf8").replace("@LATEST_URL@", url);
fs.writeFileSync(path.join(out, "install.sh"), install, { mode: 0o755 });
console.log(`\nrelease/${version}:`);
for (const f of fs.readdirSync(out)) console.log(`  ${f}`);
console.log(`\nUpload these to ${base} (latest.json last).`);
console.log(`People without Simplesaurus install it with:\n  curl -fsSL ${base}install.sh | sh`);
