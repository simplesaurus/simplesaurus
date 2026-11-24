import { describe, expect, it } from "vitest";
import { asksNotToArchive, checkAddress, checkPublic, isDocumentLink, hasPasswordField, isPrivate, isSignIn, shareLink, workspace } from "../cli/public-check";
import cases from "./public-check-vectors.json";

// The same cases as the app's copy of the check (cargo test, public_check.rs).
describe("public-link check (CLI copy of the app's rules)", () => {
  it("checks the address", () => {
    for (const [u, want] of cases.address) expect(checkAddress(new URL(u as string))?.verdict ?? null, u as string).toBe(want);
  });
  it("knows private address ranges", () => {
    for (const [ip, want] of cases.private) expect(isPrivate(ip as string), ip as string).toBe(want);
  });
  it("knows workspace apps, share links and sign-in pages", () => {
    for (const [u, want] of cases.workspace) expect(workspace(new URL(u as string)), u as string).toBe(want);
    for (const [u, want] of cases.share) expect(shareLink(new URL(u as string)) !== null, u as string).toBe(want);
    for (const [u, want] of cases.signIn) expect(isSignIn(new URL(u as string)), u as string).toBe(want);
  });
  it("reads robots instructions and password boxes", () => {
    for (const [header, html, want] of cases.robots) expect(asksNotToArchive(header as string | null, html as string), html as string).toBe(want);
    for (const [html, want] of cases.password) expect(hasPasswordField(html as string), html as string).toBe(want);
  });
  it("keeps links to documents in the library private, without loading anything", async () => {
    for (const [u, want] of cases.document) {
      expect(isDocumentLink(u as string), u as string).toBe(want);
      if (want) expect(await checkPublic(u as string), u as string).toMatchObject({ verdict: "blocked", reason: expect.stringContaining("library") });
    }
  });
});
