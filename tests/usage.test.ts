// scripts/usage.mjs: Cloudflare's request counts as copies in use and downloads.
import { describe, expect, it } from "vitest";
// @ts-expect-error a plain script, no types
import { mergeCsv, report, summarise } from "../scripts/usage.mjs";

describe("usage", () => {
  it("counts update checks and installer downloads, successful ones only", () => {
    expect(
      summarise([
        { path: "/latest.json", status: 200, count: 41 },
        { path: "/latest.json", status: 304, count: 3 },
        { path: "/latest.json", status: 404, count: 9 },
        { path: "/0.1.1/simplesaurus_0.1.1_amd64.deb", status: 200, count: 2 },
        { path: "/0.1.1/Simplesaurus_0.1.1_x64.msi", status: 206, count: 1 },
        { path: "/advert.mp4", status: 200, count: 70 },
      ]),
    ).toEqual({ checks: 44, downloads: 3 });
  });

  it("reports a row a day and the weekly averages", () => {
    const days = [...Array(14).keys()].map((k) => ({ date: `2026-11-${String(k + 10).padStart(2, "0")}`, checks: k < 7 ? 10 : 20, downloads: 1 }));
    const out = report(days);
    expect(out).toContain("Last 7 days: about 20 copies in use a day; 7 downloads.");
    expect(out).toContain("The 7 days before: about 10 a day; 7 downloads.");
  });

  it("keeps the saved history, newest figures for a day replacing older ones", () => {
    const first = mergeCsv("", [{ date: "2026-11-01", checks: 5, downloads: 1 }]);
    const next = mergeCsv(first, [{ date: "2026-11-01", checks: 6, downloads: 1 }, { date: "2026-11-02", checks: 7, downloads: 0 }]);
    expect(next).toBe("date,in_use,downloads\n2026-11-01,6,1\n2026-11-02,7,0\n");
  });
});
