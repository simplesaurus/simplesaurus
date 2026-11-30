// How many people use Simplesaurus, from Cloudflare's analytics for the
// download domain, without any telemetry in the app:
//
//   - update checks: every copy asks for latest.json once a day
//     (src-tauri/src/updates.rs), so requests a day ≈ copies in use that day.
//     Only the updater's requests count (its User-Agent is
//     tauri-plugin-updater/x.y.z): the website fetches latest.json in every
//     visitor's browser for its download buttons, and publish-release, the
//     install script and curl read it too;
//   - website visits: browsers' requests for latest.json (the home page's),
//     leaving out crawlers;
//   - downloads: requests for the installers (tried it, not kept it).
//
//   CLOUDFLARE_API_TOKEN=… CLOUDFLARE_ZONE_ID=… node scripts/usage.mjs [--days 30] [--save] [--json]
//
// The token needs only Zone → Analytics → Read, for the zone holding the
// download domain (scripts/publish.config.json "downloads"); the zone id is
// on the zone's overview page in the dashboard. Counted at Cloudflare's edge,
// so copies answered from its cache count too (R2's own counts miss them).
//
// Cloudflare keeps about 30 days. --save adds each day to
// ~/.local/share/simplesaurus/usage.csv, so the trend can go back further.
// Your own machines are counted too: subtract them.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const API = "https://api.cloudflare.com/client/v4/graphql";
const UPDATER = /^tauri-plugin-updater\//;
const BROWSER = /^Mozilla\//;
// Crawlers that call themselves Mozilla too (Googlebot, GPTBot…) aren't visits.
const CRAWLER = /bot\b|crawler|spider/i;
const INSTALLER = /\.(?:deb|rpm|AppImage|msi|exe|dmg|pkg)$/i;
const CSV = path.join(os.homedir(), ".local", "share", "simplesaurus", "usage.csv");

/** One day's requests (path, user agent, status and count; successful ones) as what they mean. */
export function summarise(rows) {
  let checks = 0;
  let visits = 0;
  let downloads = 0;
  for (const r of rows) {
    if (r.status >= 400) continue;
    if (/\/latest\.json$/.test(r.path)) {
      if (UPDATER.test(r.ua ?? "")) checks += r.count;
      else if (BROWSER.test(r.ua ?? "") && !CRAWLER.test(r.ua)) visits += r.count;
    } else if (INSTALLER.test(r.path)) downloads += r.count;
  }
  return { checks, visits, downloads };
}

/** The table people read: a row a day, then the weekly averages. */
export function report(days) {
  const lines = ["date        in use  site visits  downloads"];
  for (const d of days) lines.push(`${d.date}  ${String(d.checks).padStart(6)}  ${String(d.visits ?? 0).padStart(11)}  ${String(d.downloads).padStart(9)}`);
  const last = (n) => days.slice(-n);
  const avg = (xs, k) => (xs.length ? Math.round(xs.reduce((s, d) => s + d[k], 0) / xs.length) : 0);
  const week = last(7);
  const before = days.slice(-14, -7);
  const sum = (xs, k) => xs.reduce((s, d) => s + (d[k] ?? 0), 0);
  lines.push("", `Last 7 days: about ${avg(week, "checks")} copies in use a day; ${sum(week, "visits")} site visits; ${sum(week, "downloads")} downloads.`);
  if (before.length) lines.push(`The 7 days before: about ${avg(before, "checks")} a day; ${sum(before, "visits")} site visits; ${sum(before, "downloads")} downloads.`);
  return lines.join("\n");
}

/** Merge days into the saved file (one row a date, newest kept). */
export function mergeCsv(text, days) {
  const byDate = new Map();
  for (const line of text.split("\n").slice(1)) {
    const cells = line.split(",");
    const [date, checks] = cells;
    // Rows saved before site visits were counted have three columns.
    const [visits, downloads] = cells.length >= 4 ? [cells[2], cells[3]] : [0, cells[2]];
    if (/^\d{4}-\d{2}-\d{2}$/.test(date ?? "")) byDate.set(date, { date, checks: Number(checks), visits: Number(visits), downloads: Number(downloads) });
  }
  for (const d of days) byDate.set(d.date, d);
  const all = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  return ["date,in_use,site_visits,downloads", ...all.map((d) => `${d.date},${d.checks},${d.visits ?? 0},${d.downloads}`)].join("\n") + "\n";
}

async function day(token, zone, host, date) {
  const start = `${date}T00:00:00Z`;
  const end = new Date(Date.parse(start) + 86400000).toISOString().replace(/\.\d+Z$/, "Z");
  const query = `query ($zone: String!, $host: String!, $start: Time!, $end: Time!) {
    viewer { zones(filter: { zoneTag: $zone }) {
      httpRequestsAdaptiveGroups(limit: 10000, filter: { datetime_geq: $start, datetime_lt: $end, clientRequestHTTPHost: $host }) {
        count
        dimensions { clientRequestPath edgeResponseStatus userAgent }
      }
    } }
  }`;
  const res = await fetch(API, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ query, variables: { zone, host, start, end } }),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body || body.errors?.length) throw new Error(`Cloudflare said: ${body?.errors?.map((e) => e.message).join("; ") || `${res.status} ${res.statusText}`}`);
  const groups = body.data?.viewer?.zones?.[0]?.httpRequestsAdaptiveGroups ?? [];
  return { date, ...summarise(groups.map((g) => ({ path: g.dimensions.clientRequestPath, status: g.dimensions.edgeResponseStatus, ua: g.dimensions.userAgent, count: g.count }))) };
}

async function main() {
  const args = process.argv.slice(2);
  const flag = (k) => {
    const i = args.indexOf(`--${k}`);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const token = process.env.CLOUDFLARE_API_TOKEN;
  const zone = process.env.CLOUDFLARE_ZONE_ID;
  if (!token || !zone) {
    console.error("Set CLOUDFLARE_API_TOKEN (Zone → Analytics → Read, for the download domain's zone) and CLOUDFLARE_ZONE_ID (on the zone's overview page).");
    process.exit(2);
  }
  const config = JSON.parse(fs.readFileSync(path.join(root, "scripts", "publish.config.json"), "utf8"));
  const host = new URL(config.downloads).host;
  const n = Math.min(30, Math.max(1, Number(flag("days") ?? 30)));
  // Whole days up to yesterday (today's is still filling in).
  const dates = [...Array(n).keys()].map((k) => new Date(Date.now() - (n - k) * 86400000).toISOString().slice(0, 10));
  const days = [];
  for (const d of dates) days.push(await day(token, zone, host, d));
  if (args.includes("--json")) console.log(JSON.stringify(days, null, 2));
  else console.log(`${host}\n\n${report(days)}`);
  if (args.includes("--save")) {
    fs.mkdirSync(path.dirname(CSV), { recursive: true });
    fs.writeFileSync(CSV, mergeCsv(fs.existsSync(CSV) ? fs.readFileSync(CSV, "utf8") : "", days));
    console.error(`Saved to ${CSV}`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  main().catch((e) => {
    console.error(String(e.message ?? e));
    process.exit(1);
  });
}
