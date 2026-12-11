// The parts of publishing a release (scripts/publish.mjs) that decide
// something and can be tested without publishing: tests/publish.test.ts.
// Uses only types Node can strip, so publish.mjs runs it as it is.

import crypto from "node:crypto";

/** The commands other than publishing. Anything else is refused. */
export const WORDS = ["status", "login", "site", "plugin", "builds"];

/** What to do about the Linux packages, which are built on this computer
 *  from whatever is checked out (main's newest commit), when the version's
 *  tag may have been kept at an older commit (`behind`): the other systems
 *  are built on GitHub from the tag, and one version must be one commit on
 *  every system.
 *  - "build": the usual (offered again if already built).
 *  - "keep": built already, from the tag's commit: used as they are, with
 *    no way to build them again from main.
 *  - "refuse": not built, and the tag is behind: nothing can be built
 *    here that matches it. */
export function linuxBuild(o: { behind: boolean; built: boolean }): "build" | "keep" | "refuse" {
  if (!o.behind) return "build";
  return o.built ? "keep" : "refuse";
}

/** Why an installed copy would refuse `sig` (a Tauri .sig: a minisign
 *  signature, in base64) for a package whose bytes are `file`, at
 *  `version`, or "" if it wouldn't.
 *  `pubkey` is tauri.conf.json's (a minisign public key, in base64). What
 *  the updater checks: the file's signature (minisign's prehashed form,
 *  Ed25519 over the file's BLAKE2b-512), the trusted comment's own
 *  signature, and that the comment names this version. */
export function signedBy(file: Uint8Array, sig: string, pubkey: string, version: string): string {
  const text = (b64: string) => Buffer.from(b64.trim(), "base64").toString("utf8").split("\n");
  const key = Buffer.from(text(pubkey)[1] ?? "", "base64"); // "Ed", an 8-byte key id, the 32-byte key
  const [, sigLine, commentLine, globalLine] = text(sig);
  const signature = Buffer.from(sigLine ?? "", "base64"); // "ED", the key id, the 64-byte signature
  if (key.length !== 42 || signature.length !== 74 || signature.subarray(0, 2).toString() !== "ED") return "it isn't a signature of the kind the updater reads";
  if (!key.subarray(2, 10).equals(signature.subarray(2, 10))) return "it was made with another key than the release key in tauri.conf.json (the key on this computer isn't the one installed copies trust)";
  const publicKey = crypto.createPublicKey({ key: Buffer.concat([Buffer.from("302a300506032b6570032100", "hex"), key.subarray(10)]), format: "der", type: "spki" });
  const digest = crypto.createHash("blake2b512").update(file).digest();
  if (!crypto.verify(null, digest, publicKey, signature.subarray(10))) return "it doesn't match the file";
  const comment = (commentLine ?? "").replace(/^trusted comment: /, "");
  if (!crypto.verify(null, Buffer.concat([signature.subarray(10), Buffer.from(comment, "utf8")]), publicKey, Buffer.from(globalLine ?? "", "base64"))) return "its comment (which carries the version) isn't signed";
  if (!comment.split("\t").includes(`version:${version}`)) return `it isn't bound to version ${version} (its comment says: ${comment.replace(/\t/g, ", ")})`;
  return "";
}
