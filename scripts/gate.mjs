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
import fs from "node:fs";
import os from "node:os";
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

/** Whether a run of the tests that ended badly failed no test: what its
 *  JSON report says (null: there is none to read). Then what stopped it was
 *  an error outside any test, which on a busy computer is the test runner
 *  itself: a worker that got no answer from its parent in a minute
 *  ("Timeout calling onTaskUpdate"). */
export function failedNoTest(report) {
  if (!report || typeof report.numTotalTests !== "number" || report.numTotalTests === 0) return false;
  return report.numFailedTests === 0 && report.numFailedTestSuites === 0;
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
  const report = path.join(os.tmpdir(), `simplesaurus-gate-${process.pid}.json`);
  const steps = [
    ["Types", node, [bin("typescript/bin/tsc")]],
    ["Stricter types", node, ["scripts/strict-ratchet.mjs"]],
    ["Tests and laws", node, [bin("vitest/vitest.mjs"), "run", "--reporter=default", "--reporter=json", `--outputFile.json=${report}`], { LAW_RUNS }],
  ];
  const crates = args.has("--no-rust") ? [] : cratesToTest(args.has("--all-rust") ? null : changedFiles());
  for (const c of crates) steps.push([`Rust tests: ${c}`, "cargo", ["test", "--manifest-path", `${c}/Cargo.toml`]]);

  const began = Date.now();
  for (const [name, cmd, a, env] of steps) {
    const at = Date.now();
    console.log(`\n── ${name}`);
    const go = () => spawnSync(cmd, a, { cwd: root, stdio: "inherit", env: { ...process.env, ...env } });
    let run = go();
    if (run.status !== 0 && name === "Tests and laws") {
      // Run once more only when no test failed. A test that failed is
      // never tried again: a law that fails one run in ten has found
      // something, and a second run would hide it.
      let said = null;
      try {
        said = JSON.parse(fs.readFileSync(report, "utf8"));
      } catch {}
      if (failedNoTest(said)) {
        console.log("\n── Tests and laws, once more: no test failed, and an error outside the tests stopped the run (on a busy computer, the test runner's own time limit)");
        run = go();
      }
    }
    fs.rmSync(report, { force: true });
    if (run.status !== 0) {
      console.error(`\nThe gate stopped at: ${name}`);
      process.exit(run.status ?? 1);
    }
    console.log(`   ${((Date.now() - at) / 1000).toFixed(1)} s`);
  }
  console.log(`\nThe gate passed in ${((Date.now() - began) / 1000).toFixed(0)} s${crates.length ? "" : " (no Rust tests: no crate changed)"}`);
}
