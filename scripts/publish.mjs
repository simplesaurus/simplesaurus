// Publish a release to Cloudflare (RELEASING.md: Publishing).
//
//   npm run publish-release              pick the version, then build and upload it
//   npm run publish-release -- status    what's published, built and waiting
//   npm run publish-release -- --dry-run show every step without changing anything
//   npm run publish-release -- site      deploy only the website (site.dir)
//   npm run publish-release -- windows   add the Windows installer to the published
//                                        version (built on GitHub: see below)
//
// Publishing and deploying start by checking each repository is on main,
// as on GitHub, with nothing uncommitted (offering to pull or push).
//   npm run publish-release -- login     sign in to Cloudflare and check the bucket
//                                        (publishing does this itself when needed)
//
// Without a terminal (or to skip the questions): --version patch|minor|major|
// x.y.z (or "this", the checkout's version) and --yes.
//
// What it does, in order:
//   1. Shows the versions: this checkout's, the published one (the live
//      latest.json), the ones built in release/, the git tags, and the
//      changes under Unreleased in CHANGELOG.md.
//   2. Asks for the new version (a patch, minor or major step), and which
//      steps to run.
//   3. Raises the version in tauri.conf.json, package.json (and its lock)
//      and Cargo.toml, and makes CHANGELOG.md's Unreleased section that
//      version's, dated today.
//   4. Builds and signs it (scripts/release.mjs), with that section as the
//      release's notes.
//   5. Uploads the packages and signatures to the R2 bucket, then
//      latest.json last, and reads latest.json back from the live address.
//   6. Uploads the advert video if it changed, and deploys the website.
//   7. Commits the version and changelog and tags it vX.Y.Z (on this
//      computer: it never pushes).
//
// Windows. The installer can only be built on Windows, so GitHub builds it
// (.github/workflows/windows.yml: for a pushed tag vX.Y.Z, or by hand from
// the Actions page). `windows` then, for the version that is published:
// downloads that installer (gh), signs it here with the release key (the
// key never goes to GitHub), uploads it and its signature, adds
// windows-x86_64 to the live latest.json, so Windows copies update to it,
// and writes windows.json, which the website's Windows button reads.
// --run <id> takes a particular Actions run; otherwise the newest that
// succeeded for the tag, or failing that the newest that succeeded.
//
// A run that stopped part way (a failed upload) can be run again: a version
// that is in the changelog and built but not published is offered as
// "Finish publishing".
//
// Settings are in scripts/publish.config.json:
//   downloads   the R2 bucket's custom domain, e.g. "https://dl.simplesaurus.com".
//               latest.json is served from there and that address is built
//               into every copy, so it never changes once a release is out.
//   bucket      the R2 bucket's name.
//   site        dir: the website's folder (relative to the repository; ""
//               for none), project: its Cloudflare Pages project.
//   video       file: the advert to upload ("" for none), name: its name in
//               the bucket, under media/.
// Uploads use wrangler (`npx wrangler login` once on this computer).

import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { bump, compareVersions, notesFor, parseChangelog, release, unreleased } from "../src/changelog.ts";

const root = path.resolve(import.meta.dirname, "..");
const at = (...p) => path.join(root, ...p);
const argv = process.argv.slice(2);
const flag = (name) => argv.includes(`--${name}`);
const opt = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const dry = flag("dry-run");
const tty = process.stdin.isTTY && process.stdout.isTTY;
const WRANGLER = ["--yes", "wrangler@4"];

// --------------------------------------------------------------- output

const paint = (code) => (s) => (process.stdout.isTTY ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const bold = paint("1");
const dim = paint("2");
const green = paint("32");
const red = paint("31");
const blue = paint("34");
const say = (s = "") => console.log(s);
const fail = (m) => {
  console.error(red(`publish: ${m}`));
  process.exit(1);
};

// ------------------------------------------------------ terminal questions

/** Keys from the terminal, one at a time, until `onKey` returns a value. */
function readKeys(onKey) {
  return new Promise((resolve) => {
    const { stdin } = process;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    const done = (v) => {
      stdin.off("data", handler);
      stdin.setRawMode(false);
      stdin.pause();
      resolve(v);
    };
    const handler = (k) => {
      if (k === "\u0003") {
        stdin.setRawMode(false);
        process.stdout.write("\x1b[?25h\n");
        process.exit(130);
      }
      const v = onKey(k);
      if (v !== undefined) done(v);
    };
    stdin.on("data", handler);
  });
}

/** Draw `lines` in place of the last drawing of `height` lines. */
function redraw(lines, height) {
  if (height) process.stdout.write(`\x1b[${height}A`);
  for (const l of lines) process.stdout.write(`\x1b[2K${l}\n`);
  return lines.length;
}

/** Pick one of `options` ({label, detail}) with ↑ ↓ and Enter. */
async function choose(title, options, start = 0) {
  say(bold(title));
  let i = start;
  process.stdout.write("\x1b[?25l");
  const draw = (h) =>
    redraw(
      options.map((o, j) => (j === i ? `${blue("›")} ${bold(o.label)}  ${dim(o.detail ?? "")}` : `  ${o.label}  ${dim(o.detail ?? "")}`)),
      h,
    );
  let h = draw(0);
  const picked = await readKeys((k) => {
    if (k === "\x1b[A" || k === "k") i = (i + options.length - 1) % options.length;
    else if (k === "\x1b[B" || k === "j") i = (i + 1) % options.length;
    else if (k === "\r" || k === "\n") return i;
    else if (k === "q" || k === "\x1b") return -1;
    h = draw(h);
    return undefined;
  });
  process.stdout.write("\x1b[?25h");
  if (picked < 0) fail("stopped");
  return options[picked];
}

/** Tick any of `items` ({label, detail, on, locked}) with Space, then Enter. */
async function tick(title, items) {
  say(bold(title));
  say(dim("  ↑ ↓ to move, Space to tick or untick, Enter to go, q to stop"));
  let i = 0;
  process.stdout.write("\x1b[?25l");
  const draw = (h) =>
    redraw(
      items.map((it, j) => `${j === i ? blue("›") : " "} ${it.on ? green("[x]") : "[ ]"} ${j === i ? bold(it.label) : it.label}  ${dim(it.detail ?? "")}`),
      h,
    );
  let h = draw(0);
  const go = await readKeys((k) => {
    if (k === "\x1b[A" || k === "k") i = (i + items.length - 1) % items.length;
    else if (k === "\x1b[B" || k === "j") i = (i + 1) % items.length;
    else if (k === " " && !items[i].locked) items[i].on = !items[i].on;
    else if (k === "\r" || k === "\n") return true;
    else if (k === "q" || k === "\x1b") return false;
    h = draw(h);
    return undefined;
  });
  process.stdout.write("\x1b[?25h");
  if (!go) fail("stopped");
  return items;
}

async function yes(question) {
  if (!tty) return flag("yes");
  process.stdout.write(`${bold(question)} ${dim("[y/N]")} `);
  const k = await readKeys((k) => k);
  say(k);
  return k.toLowerCase() === "y";
}

// ------------------------------------------------------------ the state

const config = JSON.parse(fs.readFileSync(at("scripts/publish.config.json"), "utf8"));
const downloads = (config.downloads ?? "").replace(/\/+$/, "");
const latestUrl = downloads ? `${downloads}/latest.json` : "";

const checkoutVersion = () => JSON.parse(fs.readFileSync(at("src-tauri/tauri.conf.json"), "utf8")).version;
const changelog = () => fs.readFileSync(at("CHANGELOG.md"), "utf8");
const built = () =>
  fs.existsSync(at("release"))
    ? fs
        .readdirSync(at("release"))
        .filter((v) => fs.existsSync(at("release", v, "latest.json")))
        .sort(compareVersions)
    : [];
const tags = () => {
  try {
    return execFileSync("git", ["tag", "-l", "v*"], { cwd: root, encoding: "utf8" }).split("\n").filter(Boolean);
  } catch {
    return [];
  }
};
const RECORD = at("release/published.json");
const record = () => (fs.existsSync(RECORD) ? JSON.parse(fs.readFileSync(RECORD, "utf8")) : { versions: {}, media: {} });
const saveRecord = (r) => dry || (fs.mkdirSync(at("release"), { recursive: true }), fs.writeFileSync(RECORD, JSON.stringify(r, null, 2) + "\n"));

/** The published latest.json: {version, pub_date}, null if there's none,
 *  or {error} when the address can't be reached. */
async function published() {
  if (!latestUrl) return null;
  try {
    const r = await fetch(`${latestUrl}?t=${Date.now()}`, { signal: AbortSignal.timeout(6000), cache: "no-store" });
    if (r.status === 404) return null;
    if (!r.ok) return { error: `${r.status} ${r.statusText}` };
    return await r.json();
  } catch (e) {
    return { error: e.cause?.code ?? e.message };
  }
}

function dashboard(live) {
  const v = checkoutVersion();
  const items = unreleased(changelog());
  const releases = parseChangelog(changelog()).filter((r) => r.version);
  say();
  say(bold("Simplesaurus releases"));
  const line = (k, val) => say(`  ${k.padEnd(21)}${val}`);
  line("This checkout", bold(v));
  line(
    "Published",
    !latestUrl
      ? dim("no address yet: set downloads in scripts/publish.config.json")
      : live?.error
        ? red(`couldn't read ${latestUrl} (${live.error})`)
        : live
          ? `${bold(live.version)} ${dim(`on ${live.pub_date?.slice(0, 10)}, ${latestUrl}`)}`
          : dim(`nothing yet (${latestUrl})`),
  );
  line("Built here", built().join(", ") || dim("none"));
  line("Tagged", tags().join(", ") || dim("none"));
  line("App repository", repoLine(root));
  const site = config.site?.dir && siteRepo();
  if (site) line("Website repository", repoLine(site));
  line("In the changelog", releases.map((r) => r.version).join(", ") || dim("none"));
  say();
  say(bold(`Unreleased (CHANGELOG.md)${items.length ? "" : ": nothing yet"}`));
  for (const i of items) say(`  - ${i}`);
  say();
}

// ---------------------------------------------------------- doing things

function run(cmd, args, opts = {}) {
  say(dim(`$ ${cmd} ${args.map((a) => (/[\s"']/.test(a) ? JSON.stringify(a) : a)).join(" ")}`));
  if (dry) return "";
  const r = spawnSync(cmd, args, { cwd: root, stdio: opts.capture ? ["inherit", "pipe", "inherit"] : "inherit", encoding: "utf8", env: opts.env ?? process.env });
  if (r.status !== 0) fail(`${cmd} ${args[0] ?? ""} failed${r.status === null ? "" : ` (exit ${r.status})`}`);
  return r.stdout ?? "";
}

const step = (n, total, text) => say(`\n${blue(`[${n}/${total}]`)} ${bold(text)}`);

const TYPES = { ".AppImage": "application/octet-stream", ".deb": "application/vnd.debian.binary-package", ".exe": "application/vnd.microsoft.portable-executable", ".sig": "text/plain", ".json": "application/json", ".mp4": "video/mp4", ".sh": "text/plain; charset=utf-8" };
const typeOf = (f) => TYPES[Object.keys(TYPES).find((ext) => f.endsWith(ext))] ?? "application/octet-stream";

function put(key, file, cacheControl) {
  run("npx", [...WRANGLER, "r2", "object", "put", `${config.bucket}/${key}`, "--file", file, "--remote", "--content-type", typeOf(file), "--cache-control", cacheControl]);
}

/** Write `version` into every file that names the app's version. */
function setVersion(version) {
  const edit = (file, re) => {
    const p = at(file);
    const before = fs.readFileSync(p, "utf8");
    if (!re.test(before)) fail(`couldn't find the version in ${file}`);
    const after = before.replace(re, (_m, a, _v, b) => `${a}${version}${b}`);
    say(dim(`  ${file} → ${version}`));
    if (!dry) fs.writeFileSync(p, after);
  };
  edit("src-tauri/tauri.conf.json", /("version":\s*")([^"]+)(")/);
  edit("src-tauri/Cargo.toml", /^(version\s*=\s*")([^"]+)(")/m);
  // package.json and package-lock.json together.
  run("npm", ["version", version, "--no-git-tag-version", "--allow-same-version"], { capture: true });
}

const wrangler = (...args) => spawnSync("npx", [...WRANGLER, ...args], { cwd: root, encoding: "utf8" });
const signedIn = () => {
  const w = wrangler("whoami");
  return w.status === 0 && !/not authenticated|not logged in/i.test(w.stdout + w.stderr);
};
const seesBucket = () => wrangler("r2", "bucket", "info", config.bucket).status === 0;

/** Sign in in the browser (wrangler login), then check it took. */
async function signIn(question) {
  if (!tty) fail("wrangler isn't signed in to Cloudflare: run npm run publish-release in a terminal once, to sign in");
  if (!(await yes(question))) fail("stopped");
  spawnSync("npx", [...WRANGLER, "login"], { cwd: root, stdio: "inherit" });
  if (!signedIn()) fail("still not signed in to Cloudflare");
}

/** Signed in to Cloudflare, as an account that has the bucket. */
async function ensureWrangler() {
  say(dim("\nChecking the Cloudflare sign-in…"));
  if (!signedIn()) await signIn("Wrangler isn't signed in to Cloudflare on this computer. Sign in now (opens your browser)?");
  if (!seesBucket()) {
    const who = (wrangler("whoami").stdout.match(/associated with the email (\S+)/) ?? [])[1];
    say(red(`  The account signed in${who ? ` (${who})` : ""} has no R2 bucket called ${config.bucket}.`));
    if (!tty) fail(`no bucket ${config.bucket} for this sign-in`);
    wrangler("logout");
    await signIn("Sign in as the account that owns simplesaurus.app?");
    if (!seesBucket()) fail(`this account has no R2 bucket called ${config.bucket} either (bucket in scripts/publish.config.json)`);
  }
  say(green(`  Signed in, and ${config.bucket} is there.`));
}

/** Deploy the website to its Pages project, making the project the first
 *  time (production branch main). */
function deploySite() {
  const dir = path.resolve(root, config.site.dir);
  if (!dry && !fs.existsSync(path.join(dir, "index.html"))) {
    const repo = path.resolve(dir, "..");
    fail(
      fs.existsSync(path.join(repo, ".git"))
        ? `no site in ${dir}: the website is on the media repository's main branch. Run: git -C ${repo} checkout main && git -C ${repo} pull`
        : `no website at ${dir}. The media repository goes next to this one, at ${repo}:\n  git clone https://github.com/simplesaurus/simplesaurus-advert.git ${repo}\n(site.dir in scripts/publish.config.json is relative to ${root})`,
    );
  }
  if (!dry && wrangler("pages", "project", "list").stdout.split("\n").every((l) => !l.includes(` ${config.site.project} `))) {
    say(dim(`  Making the Pages project ${config.site.project}…`));
    run("npx", [...WRANGLER, "pages", "project", "create", config.site.project, "--production-branch", "main"]);
  }
  run("npx", [...WRANGLER, "pages", "deploy", dir, "--project-name", config.site.project, "--branch", "main", "--commit-dirty=true"]);
}

/** The files a release changes (the version and the changelog): the
 *  release commit takes them, and they may be uncommitted between a run that
 *  stopped part way and Finish publishing. */
const RELEASE_FILES = ["CHANGELOG.md", "package.json", "package-lock.json", "src-tauri/tauri.conf.json", "src-tauri/Cargo.toml", "src-tauri/Cargo.lock"];

/** A repository against GitHub's main, after fetching it: its branch,
 *  commits behind and ahead, and changed files (untracked ones aside). */
function repoState(dir) {
  const git = (...args) => spawnSync("git", args, { cwd: dir, encoding: "utf8" });
  const fetched = git("fetch", "--quiet", "origin", "main").status === 0;
  const branch = git("rev-parse", "--abbrev-ref", "HEAD").stdout.trim();
  const [behind, ahead] = git("rev-list", "--left-right", "--count", "origin/main...HEAD").stdout.trim().split(/\s+/).map(Number);
  const changed = git("status", "--porcelain", "--untracked-files=no").stdout.split("\n").filter(Boolean).map((l) => l.slice(3));
  return { fetched, branch, behind: behind || 0, ahead: ahead || 0, changed };
}

/** One line on where a repository stands, for the summary. */
function repoLine(dir) {
  const r = repoState(dir);
  const where = r.branch === "main" ? "main" : red(`${r.branch} (releases come from main)`);
  const sync = !r.fetched ? dim("couldn't reach GitHub") : r.behind || r.ahead ? red(`${r.behind} behind, ${r.ahead} ahead of GitHub`) : "up to date with GitHub";
  return `${where}, ${sync}${r.changed.length ? red(`, ${r.changed.length} file(s) not committed`) : ""}`;
}

/** Releases and the website go out from main as it is on GitHub, so what
 *  people download is the public source (the GPL's promise) and nothing
 *  uncommitted goes live. On another branch, or with changes not committed,
 *  it stops; behind, it offers to pull; ahead, to push. `allowed` are files
 *  that may be changed (a release's own). A dry run only says what it found. */
async function upToDateMain(dir, name, allowed = []) {
  const stop = (m) => (dry ? say(red(`  The ${name}: ${m} (a real run stops here)`)) : fail(`the ${name}: ${m}`));
  say(dim(`Checking the ${name} is main, as on GitHub…`));
  const r = repoState(dir);
  if (!r.fetched) return stop("couldn't reach GitHub to check it's up to date");
  if (r.branch !== "main") return stop(`it's on ${r.branch}; releases come from main. Run: git -C ${dir} switch main`);
  const changed = r.changed.filter((f) => !allowed.includes(f));
  if (changed.length) return stop(`changes not committed would go out without being in git: ${changed.join(", ")}. Commit or stash them first`);
  if (r.behind && r.ahead) return stop(`it and GitHub have each got commits the other hasn't (${r.behind} and ${r.ahead}). Run: git -C ${dir} pull --rebase`);
  if (r.behind) {
    if (dry) return say(red(`  The ${name}: ${r.behind} commit(s) behind GitHub (a real run offers to pull them)`));
    if (!(await yes(`The ${name} is ${r.behind} commit(s) behind GitHub. Pull them now?`))) fail("stopped: releases come from main as it is on GitHub");
    run("git", ["-C", dir, "pull", "--ff-only", "origin", "main"]);
  }
  if (r.ahead) {
    if (dry) return say(red(`  The ${name}: ${r.ahead} commit(s) not on GitHub (a real run offers to push them)`));
    if (!(await yes(`The ${name} has ${r.ahead} commit(s) that aren't on GitHub. Push them now, so the release's source is public?`))) fail("stopped: push main first");
    run("git", ["-C", dir, "push", "origin", "main"]);
  }
  say(green(`  The ${name} is up to date.`));
}

const siteRepo = () => {
  const dir = path.resolve(root, config.site.dir);
  const top = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd: fs.existsSync(dir) ? dir : root, encoding: "utf8" }).stdout.trim();
  return top && top !== root ? top : null;
};

const sha256 = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

// -------------------------------------------------------------- Windows

const WINDOWS_WORKFLOW = "windows.yml";
const WINDOWS_ARTIFACT = "windows-installer";
const WINDOWS_PLATFORM = "windows-x86_64";

/** Add the Windows installer GitHub built to the published version. */
async function publishWindows(live) {
  if (!downloads) fail("set downloads in scripts/publish.config.json first");
  if (!live || live.error) fail(`nothing is published at ${latestUrl} yet${live?.error ? ` (${live.error})` : ""}: publish a version first`);
  const v = live.version;
  if (dry) say(blue("Dry run: nothing is downloaded, signed or uploaded.\n"));
  const gh = (...args) => spawnSync("gh", args, { cwd: root, encoding: "utf8" });
  if (gh("auth", "status").status !== 0) fail("gh isn't signed in to GitHub (gh auth login): the installer is downloaded with it");

  // Which build: the one asked for, the tag's, or the newest that succeeded.
  let runId = opt("run");
  if (!runId) {
    const list = gh("run", "list", "--workflow", WINDOWS_WORKFLOW, "--status", "success", "--limit", "30", "--json", "databaseId,headBranch,headSha,createdAt");
    if (list.status !== 0 && /not found on the default branch/.test(list.stderr)) fail(`GitHub doesn't have the Windows build yet: push .github/workflows/${WINDOWS_WORKFLOW} to main, then run "Windows installer" from the repository's Actions page`);
    if (list.status !== 0) fail(`couldn't list the Windows builds: ${list.stderr.trim()}`);
    const runs = JSON.parse(list.stdout);
    const pick = runs.find((r) => r.headBranch === `v${v}`) ?? runs[0];
    if (!pick) fail(`GitHub has no finished Windows build. Push the tag (git push origin v${v}) or run "Windows installer" from the repository's Actions page, wait for it, and run this again.`);
    runId = String(pick.databaseId);
    say(`Windows build ${bold(runId)} ${dim(`of ${pick.headBranch} at ${pick.headSha.slice(0, 7)}, ${pick.createdAt.slice(0, 10)}`)}`);
  }

  const total = 4;
  let n = 0;
  step(++n, total, "Download the installer");
  const dir = at("release", v, "windows");
  if (!dry) fs.rmSync(dir, { recursive: true, force: true });
  run("gh", ["run", "download", runId, "--name", WINDOWS_ARTIFACT, "--dir", dir]);
  const name = dry ? `Simplesaurus_${v}_x64-setup.exe` : fs.readdirSync(dir).find((f) => f.endsWith("-setup.exe"));
  if (!name) fail(`build ${runId} has no installer (its ${WINDOWS_ARTIFACT} artifact may have expired: run the workflow again)`);
  // Copies only update to the version latest.json names, so it must be this one.
  if (!name.includes(`_${v}_`)) fail(`${name} isn't version ${v}, the published one: build ${runId} was made from another version (pass --run <id> for the right build)`);
  const file = path.join(dir, name);

  step(++n, total, "Sign it with the release key");
  const env = { ...process.env };
  const keyArgs = [];
  if (!env.TAURI_SIGNING_PRIVATE_KEY) {
    const key = path.join(os.homedir(), ".tauri/simplesaurus-updater.key");
    if (!dry && !fs.existsSync(key)) fail(`no signing key: set TAURI_SIGNING_PRIVATE_KEY or put it at ${key}`);
    keyArgs.push("--private-key-path", key);
  }
  env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ??= "";
  if (!dry) fs.rmSync(`${file}.sig`, { force: true });
  run("npx", ["tauri", "signer", "sign", ...keyArgs, file], { env });
  if (!dry && !fs.existsSync(`${file}.sig`)) fail(`${name} wasn't signed`);
  // Checked as an installed copy will check it: a signature that doesn't
  // match the key built into the app must never reach latest.json.
  if (!dry) {
    const pubkey = JSON.parse(fs.readFileSync(at("src-tauri/tauri.conf.json"), "utf8")).plugins.updater.pubkey;
    if (!signedBy(file, fs.readFileSync(`${file}.sig`, "utf8"), pubkey)) fail(`${name}'s signature doesn't match the release key in tauri.conf.json: the key on this computer isn't the one installed copies trust`);
    say(green("  The signature matches the key installed copies trust."));
  }

  step(++n, total, "Upload");
  await ensureWranglerUnlessDry();
  put(name, file, "public, max-age=31536000, immutable");
  put(`${name}.sig`, `${file}.sig`, "public, max-age=31536000, immutable");

  step(++n, total, "Tell installed copies and the website");
  const url = `${downloads}/${encodeURIComponent(name)}`;
  if (!dry) {
    // The live file again: a new version may have gone out meanwhile.
    const now = await published();
    if (now?.version !== v) fail(`${latestUrl} now says ${now?.version ?? now?.error ?? "nothing"}, not ${v}: run this again for that version`);
    now.platforms = { ...now.platforms, [WINDOWS_PLATFORM]: { signature: fs.readFileSync(`${file}.sig`, "utf8").trim(), url } };
    const manifestFile = at("release", v, "latest.json");
    fs.writeFileSync(manifestFile, JSON.stringify(now, null, 2) + "\n");
    fs.writeFileSync(path.join(dir, "windows.json"), JSON.stringify({ version: v, pub_date: new Date().toISOString(), url }, null, 2) + "\n");
  }
  // The website's Windows button reads this: it outlasts a later version
  // that has no Windows installer yet.
  put("windows.json", path.join(dir, "windows.json"), "public, max-age=300");
  put("latest.json", at("release", v, "latest.json"), "public, max-age=300");
  if (!dry) {
    const back = await published();
    if (!back?.platforms?.[WINDOWS_PLATFORM]) fail(`uploaded, but ${latestUrl} doesn't list Windows`);
    const r = record();
    r.versions[v] = { ...r.versions[v], windows: { published: new Date().toISOString(), file: name, run: runId } };
    saveRecord(r);
  }
  say(green(bold(`\n${dry ? "Dry run done" : `Simplesaurus ${v} for Windows is out`}.`)));
  if (!dry) say(`  ${url}`);
}

const ensureWranglerUnlessDry = async () => dry || (await ensureWrangler());

/** Whether `sig` (a Tauri .sig: a minisign signature, in base64) is `file`
 *  signed by `pubkey` (tauri.conf.json's, a minisign public key in base64).
 *  Minisign's prehashed form: Ed25519 over the file's BLAKE2b-512. */
function signedBy(file, sig, pubkey) {
  const line2 = (b64) => Buffer.from(Buffer.from(b64.trim(), "base64").toString("utf8").split("\n")[1], "base64");
  const key = line2(pubkey); // "Ed", an 8-byte key id, the 32-byte key
  const signature = line2(sig); // "ED", the key id, the 64-byte signature
  if (key.length !== 42 || signature.length !== 74 || signature.subarray(0, 2).toString() !== "ED") return false;
  if (!key.subarray(2, 10).equals(signature.subarray(2, 10))) return false;
  const publicKey = crypto.createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), key.subarray(10)]), format: "der", type: "spki" });
  const digest = crypto.createHash("blake2b512").update(fs.readFileSync(file)).digest();
  return crypto.verify(null, digest, publicKey, signature.subarray(10));
}

// ---------------------------------------------------------------- main

// Publishing and deploying start from main as it is on GitHub: checked (and
// pulled, if need be) before the summary, which a pull can change.
// (`windows` builds nothing here: its installer was built on GitHub, from a
// commit there.)
if (argv[0] !== "status" && argv[0] !== "login" && argv[0] !== "windows") {
  if (argv[0] !== "site") await upToDateMain(root, "app repository", RELEASE_FILES);
  const site = config.site?.dir && siteRepo();
  if (site) await upToDateMain(site, "website repository");
}
const live = await published();
dashboard(live);
if (argv[0] === "status") process.exit(0);
if (argv[0] === "login") {
  await ensureWrangler();
  process.exit(0);
}
if (argv[0] === "site") {
  if (!config.site?.dir) fail("set site.dir in scripts/publish.config.json first");
  if (!dry) await ensureWrangler();
  deploySite();
  say(green(bold(`\n${dry ? "Dry run done" : "The website is deployed"}.`)));
  process.exit(0);
}
if (argv[0] === "windows") {
  await publishWindows(live);
  process.exit(0);
}
if (dry) say(blue("Dry run: nothing is changed, built or uploaded.\n"));

if (!downloads) fail("set downloads in scripts/publish.config.json first (the address installed copies update from)");
if (!/^https:\/\//.test(downloads)) fail(`downloads must start with https:// (it's ${downloads})`);
if (live?.error && !(await yes(`Couldn't read the published latest.json (${live.error}). Carry on anyway?`))) fail("stopped");
const liveVersion = live && !live.error ? live.version : null;
if (!tty && !flag("yes") && !dry) fail("not in a terminal: pass --version and --yes");

// Which version, and whether it's new (bump + changelog) or a finish.
const current = checkoutVersion();
const inChangelog = (v) => parseChangelog(changelog()).some((r) => r.version === v);
const notPublished = (v) => !liveVersion || compareVersions(v, liveVersion) > 0;
const options = [];
if (inChangelog(current) && notPublished(current))
  options.push({ label: `Finish publishing ${current}`, detail: "it's in the changelog but not published", version: current, fresh: false });

let pending = unreleased(changelog());
if (!pending.length && !options.length && tty) {
  if (await yes("Nothing under Unreleased in CHANGELOG.md. Open it in your editor now?")) {
    const editor = process.env.VISUAL || process.env.EDITOR || "nano";
    spawnSync(editor, [at("CHANGELOG.md")], { stdio: "inherit", shell: true });
    pending = unreleased(changelog());
    say(pending.length ? green(`\n${pending.length} change(s) under Unreleased.`) : "");
  }
}
if (pending.length) {
  const base = liveVersion && compareVersions(liveVersion, current) > 0 ? liveVersion : current;
  const first = !liveVersion && !inChangelog(current) && !tags().includes(`v${current}`);
  if (first) options.push({ label: current, detail: "this checkout's version, for the first release", version: current, fresh: true });
  options.push(
    { label: bump(base, "patch"), detail: "patch: fixes only", version: bump(base, "patch"), fresh: true },
    { label: bump(base, "minor"), detail: "minor: something new", version: bump(base, "minor"), fresh: true },
    { label: bump(base, "major"), detail: "major: changes that break what people rely on", version: bump(base, "major"), fresh: true },
  );
}
if (!options.length) fail("nothing to publish: add the changes to CHANGELOG.md under ## Unreleased");

let target;
const asked = opt("version");
if (asked) {
  const v = { this: current, patch: bump(current, "patch"), minor: bump(current, "minor"), major: bump(current, "major") }[asked] ?? asked;
  target = options.find((o) => o.version === v) ?? fail(`can't publish ${v} now (the choices are ${options.map((o) => o.version).join(", ")})`);
} else if (tty) target = await choose("Which version?", options);
else target = options[0];
const v = target.version;
if (liveVersion && compareVersions(v, liveVersion) <= 0) fail(`${v} isn't newer than the published ${liveVersion}: installed copies would never take it`);

// Which steps.
const isBuilt = built().includes(v) && !target.fresh;
const video = config.video?.file ? path.resolve(root, config.video.file) : "";
const videoKey = `media/${config.video?.name || "advert.mp4"}`;
const videoChanged = video && fs.existsSync(video) && record().media?.[videoKey] !== sha256(video);
const site = config.site?.dir ? path.resolve(root, config.site.dir) : "";
const steps = [
  ...(target.fresh ? [{ id: "version", label: `Set the version to ${v} and date the changelog`, on: true, locked: true }] : []),
  { id: "build", label: isBuilt ? `Build ${v} again` : `Build and sign ${v}`, detail: isBuilt ? "it's built already, in release/" : "a few minutes", on: !isBuilt, locked: !isBuilt },
  { id: "upload", label: "Upload the packages, then latest.json", detail: `to ${config.bucket}, served at ${downloads}`, on: true },
  ...(video
    ? [{ id: "video", label: `Upload the advert (${path.basename(video)})`, detail: !fs.existsSync(video) ? "the file isn't there" : videoChanged ? "it changed" : "unchanged since the last upload", on: !!videoChanged, locked: !fs.existsSync(video) }]
    : []),
  ...(site ? [{ id: "site", label: "Deploy the website", detail: `${path.relative(root, site)} to Pages project ${config.site.project}`, on: fs.existsSync(site) }] : []),
  { id: "commit", label: `Commit and tag v${v}`, detail: "on this computer; nothing is pushed", on: target.fresh || !tags().includes(`v${v}`) },
];
say();
if (tty && !flag("yes")) await tick(`Publishing Simplesaurus ${v}:`, steps);
const doing = steps.filter((s) => s.on);
const does = (id) => doing.some((s) => s.id === id);

const notes = target.fresh ? pending.map((i) => `- ${i}`).join("\n") : notesFor(changelog(), v);
say(bold("\nRelease notes (shown in the update notice):"));
say(notes.split("\n").map((l) => `  ${l}`).join("\n"));
if (!(await yes(`\n${doing.length} step(s) for ${v}. Go?`)) && !dry) fail("stopped");

// Wrangler signed in, to the account with the bucket, before the build's
// minutes go by. Signing in (once a computer, or when the sign-in has
// expired) happens here, in the browser, so there's nothing to remember.
if (doing.some((s) => ["upload", "video", "site"].includes(s.id)) && !dry) await ensureWrangler();

let n = 0;
const total = doing.length;

if (does("version")) {
  step(++n, total, `Version ${v}`);
  setVersion(v);
  const today = new Date().toISOString().slice(0, 10);
  if (!dry) fs.writeFileSync(at("CHANGELOG.md"), release(changelog(), v, today));
  say(dim(`  CHANGELOG.md: Unreleased → ${v} (${today})`));
}

if (does("build")) {
  step(++n, total, `Build and sign ${v}`);
  run("node", ["scripts/release.mjs", "--notes", notes, ...(built().includes(v) ? ["--again"] : [])], {
    env: { ...process.env, SIMPLESAURUS_UPDATE_URL: latestUrl },
  });
}

if (does("upload")) {
  step(++n, total, "Upload");
  const dir = at("release", v);
  const manifestFile = path.join(dir, "latest.json");
  if (!dry && !fs.existsSync(manifestFile)) fail(`release/${v}/latest.json isn't there: build it first`);
  const manifest = dry && !fs.existsSync(manifestFile) ? { version: v, platforms: {} } : JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  if (manifest.version !== v) fail(`release/${v}/latest.json is for ${manifest.version}`);
  if (dry && !fs.existsSync(manifestFile)) say(dim(`  (not built yet, so the packages latest.json will name aren't listed)`));
  // Every package latest.json names must be where it says, beside it.
  const files = new Set();
  for (const p of Object.values(manifest.platforms)) {
    if (!p.url.startsWith(`${downloads}/`)) fail(`latest.json points to ${p.url}, not ${downloads}: it was built for another address (build it again)`);
    files.add(decodeURIComponent(p.url.slice(downloads.length + 1)));
  }
  for (const f of files) {
    for (const name of [f, `${f}.sig`]) {
      const local = path.join(dir, name);
      if (!dry && !fs.existsSync(local)) fail(`${name} isn't in release/${v}`);
      // The names carry the version, so they never change once up.
      put(name, local, "public, max-age=31536000, immutable");
    }
  }
  // The install script (release.mjs writes it; it reads latest.json, so it
  // can go up before it): no version in its name, so short-lived too.
  const installScript = path.join(dir, "install.sh");
  if (fs.existsSync(installScript) || dry) put("install.sh", installScript, "public, max-age=300");
  // Last, and short-lived, so copies see a new release within minutes.
  put("latest.json", manifestFile, "public, max-age=300");
  if (!dry) {
    const back = await published();
    if (back?.version !== v) fail(`uploaded, but ${latestUrl} still says ${back?.version ?? back?.error ?? "nothing"}`);
    say(green(`  ${latestUrl} says ${v}.`));
    const r = record();
    r.versions[v] = { published: new Date().toISOString(), files: [...files] };
    saveRecord(r);
  }
}

if (does("video")) {
  step(++n, total, "Advert video");
  put(videoKey, video, "public, max-age=86400");
  const r = record();
  r.media = { ...r.media, [videoKey]: sha256(video) };
  saveRecord(r);
  say(dim(`  ${downloads}/${videoKey}`));
}

if (does("site")) {
  step(++n, total, "Website");
  deploySite();
}

if (does("commit")) {
  step(++n, total, `Commit and tag v${v}`);
  const changed = RELEASE_FILES.filter(
    (f) => dry || execFileSync("git", ["status", "--porcelain", "--", f], { cwd: root, encoding: "utf8" }).trim(),
  );
  if (changed.length) {
    run("git", ["add", "--", ...changed]);
    run("git", ["commit", "-m", `Simplesaurus ${v}.\n\n${notes}`]);
  }
  if (!tags().includes(`v${v}`)) run("git", ["tag", "-a", `v${v}`, "-m", `Simplesaurus ${v}`]);
}

say(green(bold(`\n${dry ? "Dry run done" : `Simplesaurus ${v} is out`}.`)));
if (!dry && does("upload")) say(`Installed copies see it at their next daily check, or with Settings → Updates → Check now.`);
if (!dry && does("commit")) say(`The commit and tag are on this computer only. Share them with: ${bold("git push --follow-tags")}`);
