// @vitest-environment jsdom
// What the window remembers under a document's id ("last opened", whether
// its attachments panel was open) follows the document when its id changes:
// a new title, a move, its folder renamed; and goes with it to the trash.
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
import { movedKeys } from "../src/doc-moves";
import { docMoved, recordOpened, settings, update } from "../src/settings";
import { wasOpen } from "../src/attachments-panel";

const OPEN = "simplesaurus:attach-open";

describe("keys that follow a document", () => {
  it("moves a document's key, or every key in a folder", () => {
    const keys = { "Work/a.md": 1, "Work/b/c.md": 2, "Workshop/d.md": 3, "e.md": 4 };
    expect(movedKeys(keys, "e.md", "f.md")).toEqual({ "Work/a.md": 1, "Work/b/c.md": 2, "Workshop/d.md": 3, "f.md": 4 });
    expect(movedKeys(keys, "Work", "Office")).toEqual({ "Office/a.md": 1, "Office/b/c.md": 2, "Workshop/d.md": 3, "e.md": 4 });
    expect(movedKeys(keys, "Work/b", null)).toEqual({ "Work/a.md": 1, "Workshop/d.md": 3, "e.md": 4 });
    expect(movedKeys(keys, "nothing.md", "x.md")).toBeNull();
  });
});

describe("what the window remembers for a document", () => {
  beforeEach(async () => {
    localStorage.clear();
    await update({ opened: { "Work/a.md": 10, "Work/b/c.md": 20, "Workshop/d.md": 30, "e.md": 40 } });
    localStorage.setItem(OPEN, JSON.stringify({ "Work/a.md": true, "e.md": true }));
  });

  it("follows a document moved or a folder renamed", async () => {
    await docMoved("e.md", "Work/e.md");
    await docMoved("Work", "Office");
    expect(settings.opened).toEqual({ "Office/a.md": 10, "Office/b/c.md": 20, "Workshop/d.md": 30, "Office/e.md": 40 });
    expect(wasOpen("Office/a.md") && wasOpen("Office/e.md")).toBe(true);
    expect(wasOpen("Work/a.md") || wasOpen("e.md")).toBe(false);
  });

  it("follows a new title", async () => {
    await recordOpened("Work/z.md", "Work/a.md");
    expect(settings.opened["Work/z.md"]).toBe(10);
    expect(wasOpen("Work/z.md")).toBe(true);
    expect(wasOpen("Work/a.md")).toBe(false);
  });

  it("goes with a document or folder to the trash", async () => {
    await docMoved("Work", null);
    await docMoved("e.md", null);
    expect(settings.opened).toEqual({ "Workshop/d.md": 30 });
    expect(localStorage.getItem(OPEN)).toBe("{}");
  });
});
