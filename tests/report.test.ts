import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { reportBody, reportLink, REPORT_ADDRESS } from "../src/report";

const REPORT = "Simplesaurus 0.1.0\nSystem: Ubuntu (x86_64)\n\nRecent problems (the last 3):\n1 save: one\n2 window: two\n3 window: three\n";

describe("a problem report", () => {
  it("puts what the person said first, then the report", () => {
    expect(reportBody("Pasting a table", REPORT)).toBe(`What I was doing:\nPasting a table\n\n${REPORT}`);
    expect(reportBody("  ", REPORT)).toContain("(not said)");
  });

  it("drops the oldest problems to fit a mail link, keeping the newest", () => {
    const body = reportBody("x", REPORT, 120);
    expect(body.length).toBeLessThanOrEqual(120);
    expect(body).toContain("System: Ubuntu");
    expect(body).not.toContain("1 save: one");
    expect(body).toContain("3 window: three");
  });

  it("is a mail link to the reporting address", () => {
    expect(reportLink("a b&c")).toBe(`mailto:${REPORT_ADDRESS}?subject=Simplesaurus%20problem%20report&body=a%20b%26c`);
  });
});
