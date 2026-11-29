// The app's local AI tools (Settings → Local AI) for the command line. The
// models run in Rust, in the helper program the app uses too
// (`simplesaurus-ai`, ai/), which `npm run install:cli` builds and puts next
// to the bundled command (cli/dist/). The app needn't be running. Nothing
// leaves this computer.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CAVEAT, VERDICT, scoreLine, type Evaluation } from "../src/evaluation-text";

/** Why a tool can't run (no helper, no model): exit status 2, not 1. */
export class Unavailable extends Error {}

/** The helper: $SIMPLESAURUS_AI, else next to this bundle. */
export function helperPath(): string {
  if (process.env.SIMPLESAURUS_AI) return process.env.SIMPLESAURUS_AI;
  return path.join(path.dirname(fileURLToPath(import.meta.url)), process.platform === "win32" ? "simplesaurus-ai.exe" : "simplesaurus-ai");
}

function ask(args: string[], input: string): unknown {
  const bin = helperPath();
  if (!fs.existsSync(bin)) {
    // Run from a checkout: how to build it. Installed by the app: the app
    // puts it there (an older copy of the app didn't).
    const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
    const how = fs.existsSync(path.join(repo, "ai", "Cargo.toml")) ? `Build it with: cd ${repo} && npm run install:cli (needs Rust's cargo).` : "In Simplesaurus, press Settings → Claude → Connect to Claude again: it installs it with the command.";
    throw new Unavailable(`the local AI helper isn't installed (${bin}). ${how}`);
  }
  const r = spawnSync(bin, args, { input, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw new Unavailable(`the local AI helper didn't run: ${r.error.message}`);
  // Built for processors with AVX2 (ai/build.mjs): an older one can't run it.
  if (r.signal === "SIGILL") throw new Unavailable("this computer's processor is too old for the local AI tools (they need AVX2, which most processors since 2013 have).");
  if (r.status !== 0) {
    const msg = r.stderr.trim() || `the local AI helper failed (exit ${r.status})`;
    // "Qwen2.5 1.5B isn't downloaded (Settings → Local AI)."
    if (/isn't downloaded/.test(msg)) throw new Unavailable(`${msg.replace(/ \(Settings → Local AI\)\.?$/, "")}: download it in the Simplesaurus app, in Settings → Local AI, then run this again.`);
    throw new Error(msg);
  }
  return JSON.parse(r.stdout);
}

/** How much of `text` reads like AI writing (Fast-DetectGPT). `accurate`:
 *  the 7B model, slower. Needs 150 words or more. */
export const evaluateText = (text: string, accurate: boolean) => ask(["evaluate", ...(accurate ? ["--accurate"] : [])], text) as Evaluation;

/** For each sentence, the local model's chance (0–1) that it needs a source. */
export const claimChances = (sentences: string[]) => (sentences.length ? (ask(["claims"], JSON.stringify(sentences)) as number[]) : []);

/** The evaluation as the app shows it, as plain text. */
export function evaluationText(e: Evaluation): string {
  const out = [VERDICT[e.verdict].head, scoreLine(e)];
  if (e.verdict !== "human" && e.passages.length) {
    out.push("", "Passages that read most like AI:");
    for (const p of e.passages) out.push(`- (score ${p.score.toFixed(2)}) “${p.text.length > 400 ? `${p.text.slice(0, 400)}…` : p.text}”`);
  }
  out.push("", CAVEAT);
  return out.join("\n");
}
