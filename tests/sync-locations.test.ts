import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));

import { locationOf, shortAddress, statusText, withChange, type SyncLocation } from "../src/sync-locations";

const at = (folder: string, url = "git@host:a/b.git"): SyncLocation => ({ folder, url, at: null, result: null, error: null });

describe("a git address, shortened for a menu", () => {
  it("drops the sign-in name, the scheme and .git", () => {
    expect(shortAddress("git@github.com:acme/notes.git")).toBe("github.com/acme/notes");
    expect(shortAddress("https://gitlab.com/acme/handbook.git")).toBe("gitlab.com/acme/handbook");
    expect(shortAddress("ssh://git@example.org:2222/team/docs.git")).toBe("example.org:2222/team/docs");
    expect(shortAddress("/media/drive/notes.git")).toBe("/media/drive/notes");
    expect(shortAddress("  ")).toBe("");
  });
});

describe("the location a folder syncs with", () => {
  const all = [at(""), at("Work"), at("Clients/Acme")];
  it("is its own, or that of a folder it is in", () => {
    expect(locationOf(all, "Work")?.folder).toBe("Work");
    expect(locationOf(all, "Work/2026/q1")?.folder).toBe("Work");
    expect(locationOf(all, "Clients/Acme/notes")?.folder).toBe("Clients/Acme");
  });
  it("is the library's for every other folder", () => {
    expect(locationOf(all, "Workshop")).toBeUndefined();
    expect(locationOf(all, "Clients")).toBeUndefined();
    expect(locationOf(all, "Private")).toBeUndefined();
  });
});

describe("how a location's last sync went", () => {
  it("says there is no address, an error, or the outcome", () => {
    expect(statusText(at("", ""))).toBe("Not syncing.");
    expect(statusText(at("Work", ""))).toBe("No address yet.");
    expect(statusText({ ...at("Work"), at: 1, error: "no sign-in" })).toBe("Couldn't sync: no sign-in");
    expect(statusText(at("Work"))).toMatch(/^Syncs a minute after changes/);
    expect(statusText({ ...at("Work"), at: 1796200000000, result: { result: "pushed", changed: [], with_suggestions: [] } })).toMatch(/^Synced: this computer's changes are on the remote\. \(/);
  });
});

describe("the locations as a press says, before the backend has answered", () => {
  const all = [at(""), at("Work", "old")];
  it("adds a folder's, changes it, or takes it away", () => {
    expect(withChange(all, "Clients", "new").map((l) => l.folder)).toEqual(["", "Clients", "Work"]);
    expect(withChange(all, "Work", "new").find((l) => l.folder === "Work")?.url).toBe("new");
    expect(withChange(all, "Work", null).map((l) => l.folder)).toEqual([""]);
    expect(all).toHaveLength(2);
  });
});
