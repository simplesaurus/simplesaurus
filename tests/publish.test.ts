// The decisions in publishing a release (scripts/publish-lib.ts): whether a
// package's signature is one an installed copy will take, and what happens
// to the Linux build when the version's tag is kept behind main.
import { describe, expect, it } from "vitest";
import crypto from "node:crypto";
import { WORDS, linuxBuild, signedBy } from "../scripts/publish-lib";

/** A throwaway key, and signatures in the form `tauri signer sign` writes
 *  (minisign's, prehashed, each file wrapped in base64). */
function signer(id = "12345678") {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const raw = publicKey.export({ format: "der", type: "spki" }).subarray(-32);
  const b64 = (text: string) => Buffer.from(text, "utf8").toString("base64");
  const pubkey = b64(`untrusted comment: minisign public key\n${Buffer.concat([Buffer.from("Ed"), Buffer.from(id), raw]).toString("base64")}\n`);
  const sign = (file: Uint8Array, comment: string, o: { signComment?: boolean } = {}) => {
    const sig = crypto.sign(null, crypto.createHash("blake2b512").update(file).digest(), privateKey);
    const global = o.signComment === false ? Buffer.alloc(64) : crypto.sign(null, Buffer.concat([sig, Buffer.from(comment, "utf8")]), privateKey);
    return b64(`untrusted comment: signature\n${Buffer.concat([Buffer.from("ED"), Buffer.from(id), sig]).toString("base64")}\ntrusted comment: ${comment}\n${global.toString("base64")}\n`);
  };
  return { pubkey, sign };
}

describe("a package's signature, checked as an installed copy checks it", () => {
  const file = Buffer.from("the package");
  const comment = "timestamp:1764400000\tfile:Simplesaurus_0.2.0_amd64.AppImage\tversion:0.2.0";
  const release = signer();

  it("is taken when the release key signed this file for this version", () => {
    expect(signedBy(file, release.sign(file, comment), release.pubkey, "0.2.0")).toBe("");
  });

  it("is refused when another key made it", () => {
    expect(signedBy(file, signer("87654321").sign(file, comment), release.pubkey, "0.2.0")).toContain("another key");
    // (The same key id, another key: the signature itself doesn't match.)
    expect(signedBy(file, signer().sign(file, comment), release.pubkey, "0.2.0")).toContain("doesn't match the file");
  });

  it("is refused for another file: a package built again after it was signed", () => {
    expect(signedBy(Buffer.from("built again"), release.sign(file, comment), release.pubkey, "0.2.0")).toContain("doesn't match the file");
  });

  it("is refused when its comment isn't signed, or names another version", () => {
    expect(signedBy(file, release.sign(file, comment, { signComment: false }), release.pubkey, "0.2.0")).toContain("isn't signed");
    expect(signedBy(file, release.sign(file, comment), release.pubkey, "0.3.0")).toContain("isn't bound to version 0.3.0");
  });

  it("is refused when it isn't a signature at all", () => {
    expect(signedBy(file, "", release.pubkey, "0.2.0")).toContain("isn't a signature");
  });
});

describe("the Linux packages, built here from main", () => {
  it("are built as usual when the tag is at main's newest commit", () => {
    expect(linuxBuild({ behind: false, built: false })).toBe("build");
    expect(linuxBuild({ behind: false, built: true })).toBe("build");
  });

  it("are never built from main while the tag, and so Windows and macOS, stay at an older commit", () => {
    // Not built: nothing built here would match the tag.
    expect(linuxBuild({ behind: true, built: false })).toBe("refuse");
    // Built already (from the tag's commit): kept, with no building again.
    expect(linuxBuild({ behind: true, built: true })).toBe("keep");
  });
});

describe("the commands of publish-release", () => {
  it("are four, none of which publishes; the old per-system ones are not among them", () => {
    expect(WORDS).toEqual(["status", "login", "site", "plugin", "builds"]);
    for (const gone of ["windows", "macos"]) expect(WORDS).not.toContain(gone);
  });
});
