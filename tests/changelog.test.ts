// @vitest-environment jsdom
// CHANGELOG.md: reading it, releasing its Unreleased section
// (src/changelog.ts, used by scripts/publish.mjs), and showing it
// (src/whats-new.ts: Settings → What's new, the notice after an update).
import { beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import { bump, compareVersions, notesFor, parseChangelog, release, unreleased } from "../src/changelog";
import { noticeAfterUpdate, releases, whatsNewList } from "../src/whats-new";

const LOG = `# What's new in Simplesaurus

Some introduction, which isn't a change.

## Unreleased

- Find and replace across the library.
- Faster opening of long documents, for anything
  over a hundred pages.

## 0.2.0 (2026-12-03)

- Export to Word keeps \`code\` blocks.

## 0.1.0 (2026-11-29)

* The first release.

## Notes for maintainers

- Not a release.
`;

describe("reading the changelog", () => {
  it("finds each version, its date and its changes, carrying long ones over lines", () => {
    expect(parseChangelog(LOG)).toEqual([
      { version: null, date: null, items: ["Find and replace across the library.", "Faster opening of long documents, for anything over a hundred pages."] },
      { version: "0.2.0", date: "2026-12-03", items: ["Export to Word keeps `code` blocks."] },
      { version: "0.1.0", date: "2026-11-29", items: ["The first release."] },
    ]);
  });

  it("gives a version's changes as release notes", () => {
    expect(notesFor(LOG, "0.2.0")).toBe("- Export to Word keeps `code` blocks.");
    expect(notesFor(LOG, "9.9.9")).toBe("");
  });

  it("reads the repository's own CHANGELOG.md", () => {
    expect(() => parseChangelog(fs.readFileSync("CHANGELOG.md", "utf8"))).not.toThrow();
  });
});

describe("releasing", () => {
  it("makes Unreleased the new version's, under an empty Unreleased", () => {
    const out = release(LOG, "0.3.0", "2026-12-20");
    expect(unreleased(out)).toEqual([]);
    expect(parseChangelog(out)[1]).toEqual({ version: "0.3.0", date: "2026-12-20", items: unreleased(LOG) });
    expect(out).toContain("## Unreleased\n\n## 0.3.0 (2026-12-20)\n\n- Find and replace");
    expect(out.startsWith("# What's new in Simplesaurus\n\nSome introduction")).toBe(true);
  });

  it("refuses a version already there, or nothing to release", () => {
    expect(() => release(LOG, "0.2.0", "2026-12-20")).toThrow(/already has 0.2.0/);
    expect(() => release(release(LOG, "0.3.0", "2026-12-20"), "0.4.0", "2026-12-21")).toThrow(/nothing under Unreleased/);
  });

  it("steps and compares versions", () => {
    expect([bump("0.2.9", "patch"), bump("0.2.9", "minor"), bump("0.2.9", "major")]).toEqual(["0.2.10", "0.3.0", "1.0.0"]);
    expect(compareVersions("0.10.0", "0.9.0")).toBeGreaterThan(0);
    expect(compareVersions("1.0.0", "1.0.0")).toBe(0);
  });
});

describe("Settings → What's new", () => {
  it("lists released versions newest first, marks this one, and leaves Unreleased out", () => {
    expect(releases(LOG).map((r) => r.version)).toEqual(["0.2.0", "0.1.0"]);
    const list = whatsNewList("0.1.0", LOG);
    const heads = [...list.querySelectorAll(".changelog-head")].map((h) => h.textContent);
    expect(heads).toEqual(["Simplesaurus 0.2.0", "Simplesaurus 0.1.0This version"]);
    expect(list.textContent).not.toContain("Find and replace");
    expect(list.querySelector("code")?.textContent).toBe("code");
  });

  it("draws a change's Markdown: bold, code, a link's words", () => {
    const list = whatsNewList("0.1.0", "## 0.1.0 (2026-11-01)\n\n- **Zen mode** (`Ctrl+Alt+Z`): see [the guide](https://example.org/guide), and **Settings → `zen`**.\n");
    const li = list.querySelector("li")!;
    expect(li.textContent).toBe("Zen mode (Ctrl+Alt+Z): see the guide, and Settings → zen.");
    expect([...li.querySelectorAll("strong")].map((b) => b.textContent)).toEqual(["Zen mode", "Settings → zen"]);
    expect([...li.querySelectorAll("code")].map((c) => c.textContent)).toEqual(["Ctrl+Alt+Z", "zen"]);
    expect(li.textContent).not.toContain("*");
  });

  it("says so when nothing is released", () => {
    expect(whatsNewList("0.1.0", "## Unreleased\n\n- Soon.\n").textContent).toBe("Nothing has been released yet.");
  });
});

describe("the notice after an update", () => {
  beforeEach(() => {
    localStorage.clear();
    document.body.replaceChildren();
  });
  const notice = () => document.querySelector(".update-notice");

  it("says nothing on the first launch ever, then once after an update", () => {
    let opened = 0;
    noticeAfterUpdate("0.1.0", () => opened++, LOG);
    expect(notice()).toBeNull();
    noticeAfterUpdate("0.2.0", () => opened++, LOG);
    expect(notice()?.textContent).toContain("Simplesaurus is now version 0.2.0.");
    (notice()!.querySelector("button.primary") as HTMLButtonElement).click();
    expect(opened).toBe(1);
    expect(notice()).toBeNull();
    noticeAfterUpdate("0.2.0", () => opened++, LOG);
    expect(notice()).toBeNull();
  });

  it("says nothing for a version the changelog doesn't have, or going back", () => {
    localStorage.setItem("simplesaurus:seen-version", "0.2.0");
    noticeAfterUpdate("0.1.0", () => {}, LOG);
    expect(notice()).toBeNull();
    noticeAfterUpdate("0.3.0", () => {}, LOG);
    expect(notice()).toBeNull();
  });
});
