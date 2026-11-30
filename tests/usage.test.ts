// scripts/usage.mjs: Cloudflare's request counts as copies in use and downloads.
import { describe, expect, it } from "vitest";
// @ts-expect-error a plain script, no types
import { mergeCsv, report, summarise } from "../scripts/usage.mjs";

describe("usage", () => {
  it("counts the updater's checks as copies in use, browsers' as site visits, and installer downloads, successful ones only", () => {
    const app = "tauri-plugin-updater/2.14.1";
    const firefox = "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0";
    expect(
      summarise([
        { path: "/latest.json", ua: app, status: 200, count: 41 },
        { path: "/latest.json", ua: app, status: 304, count: 3 },
        { path: "/latest.json", ua: app, status: 404, count: 9 },
        { path: "/latest.json", ua: firefox, status: 200, count: 30 },
        { path: "/latest.json", ua: "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Googlebot/2.1; +http://www.google.com/bot.html)", status: 200, count: 5 },
        { path: "/latest.json", ua: "Mozilla/5.0 (compatible; FossickBot/1.0; +https://fossick.bot)", status: 200, count: 1 },
        { path: "/latest.json", ua: "node", status: 200, count: 2 },
        { path: "/latest.json", ua: "curl/8.5.0", status: 200, count: 4 },
        { path: "/latest.json", ua: "", status: 200, count: 1 },
        { path: "/0.1.1/simplesaurus_0.1.1_amd64.deb", ua: "curl/8.5.0", status: 200, count: 2 },
        { path: "/0.1.1/Simplesaurus_0.1.1_x64.msi", ua: firefox, status: 206, count: 1 },
        { path: "/advert.mp4", ua: firefox, status: 200, count: 70 },
      ]),
    ).toEqual({ checks: 44, visits: 30, downloads: 3 });
  });

  it("reports a row a day and the weekly averages", () => {
    const days = [...Array(14).keys()].map((k) => ({ date: `2026-11-${String(k + 10).padStart(2, "0")}`, checks: k < 7 ? 10 : 20, visits: 2, downloads: 1 }));
    const out = report(days);
    expect(out).toContain("Last 7 days: about 20 copies in use a day; 14 site visits; 7 downloads.");
    expect(out).toContain("The 7 days before: about 10 a day; 14 site visits; 7 downloads.");
  });

  it("keeps the saved history, newest figures for a day replacing older ones", () => {
    const first = mergeCsv("", [{ date: "2026-11-01", checks: 5, visits: 3, downloads: 1 }]);
    const next = mergeCsv(first, [{ date: "2026-11-01", checks: 6, visits: 4, downloads: 1 }, { date: "2026-11-02", checks: 7, visits: 0, downloads: 0 }]);
    expect(next).toBe("date,in_use,site_visits,downloads\n2026-11-01,6,4,1\n2026-11-02,7,0,0\n");
  });

  it("reads a history saved before site visits were counted", () => {
    const old = "date,in_use,downloads\n2026-11-29,59,9\n";
    expect(mergeCsv(old, [{ date: "2026-11-30", checks: 3, visits: 12, downloads: 2 }])).toBe(
      "date,in_use,site_visits,downloads\n2026-11-29,59,0,9\n2026-11-30,3,12,2\n",
    );
  });
});
