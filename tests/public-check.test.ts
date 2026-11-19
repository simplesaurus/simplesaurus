import { describe, expect, it } from "vitest";
import { asksNotToArchive, checkAddress, hasPasswordField, isPrivate, isSignIn, shareLink, workspace } from "../cli/public-check";

const v = (u: string) => checkAddress(new URL(u))?.verdict ?? null;

describe("public-link check (CLI copy of the app's rules)", () => {
  it("blocks credentials and internal hosts in the address", () => {
    for (const u of ["https://u:p@example.com/", "https://example.com/f?token=a", "https://b.s3.amazonaws.com/f?X-Amz-Signature=a", "http://localhost:3000/", "https://wiki.corp/x", "https://jenkins/job/1", "http://10.1.2.3/", "http://[fd00::1]/", "ftp://example.com/"])
      expect(v(u), u).toBe("blocked");
    expect(v("https://valkey.io/docs?page=2")).toBeNull();
  });
  it("knows private address ranges", () => {
    for (const ip of ["10.0.0.1", "172.20.1.1", "192.168.1.1", "127.0.0.1", "169.254.1.1", "100.100.1.1", "::1", "fe80::1", "fd12::1", "::ffff:192.168.1.1"]) expect(isPrivate(ip), ip).toBe(true);
    for (const ip of ["1.1.1.1", "142.250.1.1", "2606:4700::1111", "172.32.0.1"]) expect(isPrivate(ip), ip).toBe(false);
  });
  it("workspace apps, share links, sign-in pages, robots, password boxes", () => {
    expect(workspace(new URL("https://acme.atlassian.net/browse/DM-1"))).toBe("Jira or Confluence");
    expect(workspace(new URL("https://www.atlassian.com/software"))).toBeNull();
    expect(shareLink(new URL("https://docs.google.com/document/d/x/edit"))).toMatch(/Google Docs/);
    expect(shareLink(new URL("https://github.com/rust-lang/rust"))).toBeNull();
    expect(isSignIn(new URL("https://acme.okta.com/app"))).toBe(true);
    expect(isSignIn(new URL("https://gitlab.example.com/users/sign_in"))).toBe(true);
    expect(isSignIn(new URL("https://www.sqlite.org/wal.html"))).toBe(false);
    expect(asksNotToArchive(null, '<meta name="robots" content="noarchive">')).toBe(true);
    expect(asksNotToArchive(null, '<meta name="description" content="none">')).toBe(false);
    expect(hasPasswordField('<input type="password">')).toBe(true);
    expect(hasPasswordField("<p>a strong password</p>")).toBe(false);
  });
});
