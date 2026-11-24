// The `simplesaurus` command's copy of the app's public-link check
// (src-tauri/src/public_check.rs): the same rules, so agents get the same
// protection. The lists are shared (public-check.json), and both copies run
// the cases in tests/public-check-vectors.json; keep the code in step.

import dns from "node:dns/promises";
import net from "node:net";
import lists from "./public-check.json";

export type Verdict = "ok" | "confirm" | "blocked";
export interface PublicCheck { verdict: Verdict; reason: string }

const blocked = (reason: string): PublicCheck => ({ verdict: "blocked", reason });
const confirm = (reason: string): PublicCheck => ({ verdict: "confirm", reason });

const SECRET_PARAMS = new Set(lists.secretParams);

const hostIs = (host: string, h: string) => host === h || host.endsWith(`.${h}`);

export function checkAddress(url: URL): PublicCheck | null {
  if (url.protocol !== "http:" && url.protocol !== "https:") return blocked("Only web pages (http and https) can be archived.");
  if (url.username || url.password) return blocked("The address contains a username or password.");
  for (const k of url.searchParams.keys()) {
    const l = k.toLowerCase();
    if (SECRET_PARAMS.has(l) || l.startsWith("x-amz-") || l.startsWith("x-goog-")) return blocked(`The address contains what looks like a credential (“${l}=”).`);
  }
  const host = url.hostname.replace(/\.$/, "").toLowerCase();
  const bare = host.replace(/^\[|\]$/g, "");
  if (net.isIP(bare)) return isPrivate(bare) ? blocked(`${host} is a private network address.`) : null;
  if (host === "localhost" || lists.internalSuffixes.some((s) => host.endsWith(s)) || !host.includes(".")) return blocked(`${host} is an internal address.`);
  return null;
}

export function isPrivate(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || a >= 224 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
      (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19)) || ip === "255.255.255.255";
  }
  const l = ip.toLowerCase();
  // An IPv4 address in IPv6 clothes: "::ffff:127.0.0.1", which a URL
  // writes as "::ffff:7f00:1".
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(l);
  if (mapped) return isPrivate(mapped[1]);
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(l);
  if (hex) {
    const [hi, lo] = [parseInt(hex[1], 16), parseInt(hex[2], 16)];
    return isPrivate([hi >> 8, hi & 255, lo >> 8, lo & 255].join("."));
  }
  return l === "::1" || l === "::" || /^f[cd][0-9a-f]{2}:/.test(l) || /^fe[89ab][0-9a-f]:/.test(l);
}

export const shareLink = (url: URL) => lists.shares.find(([h, p]) => hostIs(url.hostname.toLowerCase(), h) && url.pathname.startsWith(p))?.[2] ?? null;

export const workspace = (url: URL) => lists.workspaces.find(([h]) => hostIs(url.hostname.toLowerCase(), h))?.[1] ?? null;

export function isSignIn(url: URL): boolean {
  const host = url.hostname.toLowerCase();
  const p = url.pathname.toLowerCase();
  return lists.signInHosts.some((h) => hostIs(host, h)) || lists.signInPaths.some((s) => p.startsWith(s));
}

export function asksNotToArchive(header: string | null, html: string): boolean {
  const says = (s: string) => /noarchive|noindex|none/i.test(s);
  if (header && says(header)) return true;
  return [...html.matchAll(/<meta\b[^>]*>/gi)].some(([tag]) => /name=["'](?:robots|googlebot)["']/i.test(tag) && says(tag));
}

export const hasPasswordField = (html: string) => /type=["']?password\b/i.test(html);

/** A link to a document in the library (a relative link to a .md file,
 *  as an organisation document's entry has), not a web address. */
export function isDocumentLink(raw: string): boolean {
  const t = raw.trim();
  return !/^[a-z][a-z0-9+.-]*:/i.test(t) && !/\s/.test(t) && /\.md(?:#.*)?$/i.test(t);
}

export async function checkPublic(raw: string): Promise<PublicCheck> {
  if (isDocumentLink(raw)) return blocked("This links to a document in the library (an organisation document, say): only people with the library can open it.");
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return blocked("That isn't a web address.");
  }
  for (let hop = 0; hop < 6; hop++) {
    const problem = checkAddress(url);
    if (problem) return problem;
    const app = workspace(url);
    if (app) return blocked(`This is a ${app} link: company workspace pages are private, and the address itself can show what they are about.`);
    if (isSignIn(url)) return blocked("The link leads to a sign-in page, so the page isn't public.");
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (!net.isIP(host)) {
      const addrs = await dns.lookup(host, { all: true }).catch(() => []);
      if (!addrs.length) return blocked(`${host} doesn't resolve from here, so it isn't a public address.`);
      const priv = addrs.find((a) => isPrivate(a.address));
      if (priv) return blocked(`${host} points to a private network address (${priv.address}).`);
    }
    let r: Response;
    try {
      r = await fetch(url, { redirect: "manual", headers: { "user-agent": "Simplesaurus/0.1 (public-link check)" }, signal: AbortSignal.timeout(12000) });
    } catch {
      return blocked("The page couldn't be loaded from here, so it can't be confirmed as public.");
    }
    if (r.status >= 300 && r.status < 400) {
      const loc = r.headers.get("location");
      if (!loc) return blocked("The page redirects somewhere that couldn't be checked.");
      url = new URL(loc, url);
      continue;
    }
    if ([401, 403, 407].includes(r.status)) return blocked("The page needs a login (it answered “access denied” to an anonymous visitor).");
    if (!r.ok) return blocked(`The page answered ${r.status} to an anonymous visitor, so it can't be confirmed as public.`);
    const html = (await r.text().catch(() => "")).slice(0, 200_000);
    if (asksNotToArchive(r.headers.get("x-robots-tag"), html)) return blocked("The page asks not to be archived or indexed.");
    if (hasPasswordField(html)) return confirm("The page has a password box, so it may be a sign-in page or need one.");
    const share = shareLink(url);
    if (share) return confirm(`This looks like ${share}: anyone with the link can open it, but it's probably not meant to be public.`);
    return { verdict: "ok", reason: "The page loads for anyone, without signing in." };
  }
  return blocked("The link redirects too many times to check.");
}
