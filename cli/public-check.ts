// The `simplesaurus` command's copy of the app's public-link check
// (src-tauri/src/public_check.rs): the same rules, so agents get the same
// protection. Keep the two in step.

import dns from "node:dns/promises";
import net from "node:net";

export type Verdict = "ok" | "confirm" | "blocked";
export interface PublicCheck { verdict: Verdict; reason: string }

const blocked = (reason: string): PublicCheck => ({ verdict: "blocked", reason });
const confirm = (reason: string): PublicCheck => ({ verdict: "confirm", reason });

const SECRET_PARAMS = new Set(["token", "access_token", "id_token", "refresh_token", "auth", "authorization", "key", "apikey", "api_key", "secret", "client_secret", "password", "passwd", "pwd", "sig", "signature", "x-amz-signature", "x-amz-credential", "x-amz-security-token", "x-goog-signature", "x-goog-credential", "sv", "sas", "jwt", "session", "sessionid", "sid", "code", "ticket", "otp"]);
const INTERNAL_SUFFIXES = [".local", ".internal", ".intranet", ".lan", ".corp", ".home", ".home.arpa", ".localdomain", ".test", ".invalid"];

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
  if (host === "localhost" || INTERNAL_SUFFIXES.some((s) => host.endsWith(s)) || !host.includes(".")) return blocked(`${host} is an internal address.`);
  return null;
}

export function isPrivate(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || a >= 224 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
      (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127) || (a === 198 && (b === 18 || b === 19)) || ip === "255.255.255.255";
  }
  const l = ip.toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(l);
  if (mapped) return isPrivate(mapped[1]);
  return l === "::1" || l === "::" || /^f[cd][0-9a-f]{2}:/.test(l) || /^fe[89ab][0-9a-f]:/.test(l);
}

const SHARES: [string, string, string][] = [
  ["docs.google.com", "/", "a Google Docs share link"], ["drive.google.com", "/", "a Google Drive share link"],
  ["dropbox.com", "/s", "a Dropbox share link"], ["dropbox.com", "/scl", "a Dropbox share link"],
  ["1drv.ms", "/", "a OneDrive share link"], ["onedrive.live.com", "/", "a OneDrive share link"],
  ["sharepoint.com", "/", "a SharePoint link"], ["box.com", "/s/", "a Box share link"],
  ["notion.site", "/", "a published Notion page"], ["gist.github.com", "/", "a GitHub gist (secret gists are unlisted)"],
  ["hackmd.io", "/", "a HackMD note"], ["loom.com", "/share", "a Loom share link"], ["wetransfer.com", "/", "a WeTransfer link"],
  ["we.tl", "/", "a WeTransfer link"], ["pastebin.com", "/", "a Pastebin paste"], ["figma.com", "/", "a Figma link"], ["miro.com", "/", "a Miro board"],
];
export const shareLink = (url: URL) => SHARES.find(([h, p]) => hostIs(url.hostname.toLowerCase(), h) && url.pathname.startsWith(p))?.[2] ?? null;

const WORKSPACES: [string, string][] = [
  ["atlassian.net", "Jira or Confluence"], ["jira.com", "Jira"], ["slack.com", "Slack"], ["notion.so", "Notion"], ["linear.app", "Linear"],
  ["monday.com", "monday.com"], ["asana.com", "Asana"], ["app.clickup.com", "ClickUp"], ["trello.com", "Trello"], ["airtable.com", "Airtable"],
  ["coda.io", "Coda"], ["zendesk.com", "Zendesk"], ["service-now.com", "ServiceNow"], ["force.com", "Salesforce"], ["salesforce.com", "Salesforce"],
  ["app.hubspot.com", "HubSpot"], ["teams.microsoft.com", "Microsoft Teams"], ["outlook.office.com", "Outlook"], ["mail.google.com", "Gmail"],
  ["calendar.google.com", "Google Calendar"], ["console.aws.amazon.com", "the AWS console"], ["portal.azure.com", "the Azure portal"],
  ["console.cloud.google.com", "the Google Cloud console"], ["app.datadoghq.com", "Datadog"], ["sentry.io", "Sentry"], ["grafana.net", "Grafana"],
];
export const workspace = (url: URL) => WORKSPACES.find(([h]) => hostIs(url.hostname.toLowerCase(), h))?.[1] ?? null;

const SSO_HOSTS = ["login.microsoftonline.com", "login.live.com", "accounts.google.com", "id.atlassian.com", "okta.com", "oktapreview.com", "auth0.com", "onelogin.com", "duosecurity.com", "pingone.com", "jumpcloud.com"];
const SIGN_IN_PATHS = ["/login", "/signin", "/sign-in", "/sso", "/saml", "/oauth", "/auth/", "/users/sign_in", "/account/login"];
export function isSignIn(url: URL): boolean {
  const host = url.hostname.toLowerCase();
  const p = url.pathname.toLowerCase();
  return SSO_HOSTS.some((h) => hostIs(host, h)) || (host === "github.com" && p.startsWith("/login")) || SIGN_IN_PATHS.some((s) => p.startsWith(s));
}

export function asksNotToArchive(header: string | null, html: string): boolean {
  const says = (s: string) => /noarchive|noindex|none/i.test(s);
  if (header && says(header)) return true;
  return [...html.matchAll(/<meta\b[^>]*>/gi)].some(([tag]) => /name=["'](?:robots|googlebot)["']/i.test(tag) && says(tag));
}

export const hasPasswordField = (html: string) => /type=["']?password\b/i.test(html);

export async function checkPublic(raw: string): Promise<PublicCheck> {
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
    if (app) return blocked(`This is a ${app} link: company workspace pages are private, and even the address gives things away.`);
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
