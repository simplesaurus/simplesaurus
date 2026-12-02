// Everything that must hold before a change reaches main, in one go: the
// types, the ratchet on stricter types, every test with the laws trying
// many more cases than they do while working, and the Rust tests of each
// crate the change touches. The pre-push hook (.githooks/pre-push) and
// GitHub (.github/workflows/check.yml) both run this, so "it passed here"
// and "it passed there" mean the same.
//
//   npm run gate                 as the hook runs it
//   npm run gate -- --all-rust   every crate's tests, changed or not (GitHub)
//   npm run gate -- --no-rust    none of them
import { spawnSync } from "node:child_process";
import path from "node:path";

const root = path.join(import.meta.dirname, "..");
const args = new Set(process.argv.slice(2));
const CRATES = ["src-tauri", "relay", "server", "ai"];
/** How many cases each law tries here (tests/gen/runs.ts). */
const LAW_RUNS = process.env.LAW_RUNS ?? "10000";

const git = (...a) => spawnSync("git", a, { cwd: root, encoding: "utf8" });

/** The crates with changes since this branch left main (all of them when
 *  that can't be told: no origin/main here). relay and server share code,
 *  so a change to either tests both (CONTRIBUTING.md). */
export function cratesToTest(changed, all = CRATES) {
  if (changed === null) return all;
  const hit = new Set(all.filter((c) => changed.some((f) => f.startsWith(c + "/"))));
  if (hit.has("relay") || hit.has("server")) for (const c of ["relay", "server"]) if (all.includes(c)) hit.add(c);
  return all.filter((c) => hit.has(c));
}

function changedFiles() {
  const base = git("merge-base", "HEAD", "origin/main");
  if (base.status !== 0) return null;
  const diff = git("diff", "--name-only", base.stdout.trim());
  return diff.status === 0 ? diff.stdout.split("\n").filter(Boolean) : null;
}

if (import.meta.filename === path.resolve(process.argv[1] ?? "")) {
  const node = process.execPath;
  const bin = (p) => path.join(root, "node_modules", p);
  const steps = [
    ["Types", node, [bin("typescript/bin/tsc")]],
    ["Stricter types", node, ["scripts/strict-ratchet.mjs"]],
    ["Tests and laws", node, [bin("vitest/vitest.mjs"), "run"], { LAW_RUNS }],
  ];
  const crates = args.has("--no-rust") ? [] : cratesToTest(args.has("--all-rust") ? null : changedFiles());
  for (const c of crates) steps.push([`Rust tests: ${c}`, "cargo", ["test", "--manifest-path", `${c}/Cargo.toml`]]);

  const began = Date.now();
  for (const [name, cmd, a, env] of steps) {
    const at = Date.now();
    console.log(`\n── ${name}`);
    const run = spawnSync(cmd, a, { cwd: root, stdio: "inherit", env: { ...process.env, ...env } });
    if (run.status !== 0) {
      console.error(`\nThe gate stopped at: ${name}`);
      process.exit(run.status ?? 1);
    }
    console.log(`   ${((Date.now() - at) / 1000).toFixed(1)} s`);
  }
  console.log(`\nThe gate passed in ${((Date.now() - began) / 1000).toFixed(0)} s${crates.length ? "" : " (no Rust tests: no crate changed)"}`);
}
