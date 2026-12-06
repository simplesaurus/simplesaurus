// The Administer screen's summary of a member's access keys (src/admin.ts).
import { describe, expect, it } from "vitest";
import { keysSummary } from "../src/admin";

describe("a member's keys at a glance", () => {
  it("names one or two keys, says which are off, and counts more", () => {
    expect(keysSummary([])).toBe("No keys");
    expect(keysSummary([{ label: "Admin key", enabled: true }])).toBe("Admin key");
    expect(keysSummary([{ label: "Laptop", enabled: true }, { label: "Phone", enabled: false }])).toBe("Laptop, Phone (off)");
    expect(keysSummary([{ label: "A", enabled: true }, { label: "B", enabled: false }, { label: "C", enabled: false }])).toBe("3 keys, 2 off");
    expect(keysSummary([{ label: "A", enabled: true }, { label: "B", enabled: true }, { label: "C", enabled: true }])).toBe("3 keys");
  });
});
