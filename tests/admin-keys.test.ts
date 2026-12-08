// The Administer screen's summary of a member's access keys (src/admin.ts).
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { gone, keysSummary, notThere, older, SERVER_VERSION, until } from "../src/admin";

describe("a member's keys at a glance", () => {
  it("names one or two keys, says which are off, and counts more", () => {
    expect(keysSummary([])).toBe("No keys");
    expect(keysSummary([{ label: "Admin key", enabled: true }])).toBe("Admin key");
    expect(keysSummary([{ label: "Laptop", enabled: true }, { label: "Phone", enabled: false }])).toBe("Laptop, Phone (off)");
    expect(keysSummary([{ label: "A", enabled: true }, { label: "B", enabled: false }, { label: "C", enabled: false }])).toBe("3 keys, 2 off");
    expect(keysSummary([{ label: "A", enabled: true }, { label: "B", enabled: true }, { label: "C", enabled: true }])).toBe("3 keys");
  });
});

describe("the admin screen's invitations and members", () => {
  const now = Date.UTC(2026, 11, 8);
  const at = (days: number) => now / 1000 + days * 86400;

  it("says when an invitation stops working", () => {
    expect([until(at(7), now), until(at(1.2), now), until(at(0.125), now), until(at(0.01), now)]).toEqual(["in 7 days", "in 29 hours", "in 3 hours", "in a few minutes"]);
  });

  it("marks a member who never connected or hasn't for 90 days", () => {
    expect([gone(0, now), gone(at(-91), now), gone(at(-89), now), gone(at(0), now)]).toEqual([true, true, false, false]);
  });

  it("tells a server that lacks a path from one that refused", () => {
    expect([notThere("The server answered 404 Not Found"), notThere("Only admins can do that."), notThere(new Error("The server answered 404 Not Found"))]).toEqual([true, false, true]);
  });

  it("knows the server version it was made alongside, and an older one", () => {
    expect(SERVER_VERSION).toBe(/^version = "([^"]+)"/m.exec(fs.readFileSync("server/Cargo.toml", "utf8"))![1]);
    expect([older("0.1.0", "0.2.0"), older("0.2.0", "0.2.0"), older("0.10.0", "0.2.0"), older("0.2", "0.2.1")]).toEqual([true, false, false, true]);
  });
});
