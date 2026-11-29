// A screen made ahead of opening a document is used only when it was built
// for the role the person has in that document (src/screens.ts).
import { describe, expect, it } from "vitest";
import { screenFits } from "../src/screens";

describe("a screen made ahead", () => {
  const own = { id: "notes.md", builtIn: false, role: "host" as const, guest: false };

  it("is the screen of the document it was made for", () => {
    expect(screenFits({ id: "notes.md", builtIn: false, role: "host" }, own)).toBe(true);
    expect(screenFits({ id: "other.md", builtIn: false, role: "host" }, own)).toBe(false);
    expect(screenFits({ id: "notes.md", builtIn: true, role: "host" }, own)).toBe(false);
    expect(screenFits(null, own)).toBe(false);
  });

  it("made for a new document, is taken on by whatever document that turns out to be", () => {
    expect(screenFits({ id: "*", builtIn: false, role: "host" }, own)).toBe(true);
  });

  it("made as an owner's, isn't used for a new document in the shared folder by a member who may only suggest or view", () => {
    for (const role of ["suggest", "view"] as const) {
      expect(screenFits({ id: "*", builtIn: false, role: "host" }, { id: "Acme/untitled.md", builtIn: false, role, guest: false })).toBe(false);
    }
  });

  it("is never a guest's", () => {
    expect(screenFits({ id: "*", builtIn: false, role: "host" }, { ...own, guest: true })).toBe(false);
  });
});
