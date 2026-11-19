//! Is a link safe to send to a public service (the Internet Archive, which
//! publishes a copy; Wikipedia's Citoid, which fetches it)?
//!
//! Checked on this machine, so the check itself leaks nothing:
//!  1. the address: credentials, credential-like parameters, internal hosts;
//!  2. DNS through the computer's own resolver: any private address blocks;
//!  3. an anonymous fetch (no cookies, redirects followed one by one and
//!     each re-checked): login required, a sign-in page, or a request not to
//!     be archived blocks;
//!  4. share-link patterns ("anyone with the link"): allowed only after the
//!     person confirms, since reachable is not the same as meant to be public.
//!
//! No check can be certain; this catches the realistic mistakes.

use reqwest::Url;
use serde::Serialize;
use std::net::IpAddr;
use std::time::Duration;

#[derive(Serialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Verdict {
    /// Looks public: archive after the usual confirmation.
    Ok,
    /// Reachable, but probably not meant to be public: needs explicit consent.
    Confirm,
    /// Not public: never sent.
    Blocked,
}

#[derive(Serialize, Debug, Clone)]
pub struct PublicCheck {
    pub verdict: Verdict,
    /// One sentence, for the person.
    pub reason: String,
}

fn blocked(reason: impl Into<String>) -> PublicCheck {
    PublicCheck { verdict: Verdict::Blocked, reason: reason.into() }
}
fn confirm(reason: impl Into<String>) -> PublicCheck {
    PublicCheck { verdict: Verdict::Confirm, reason: reason.into() }
}
fn ok() -> PublicCheck {
    PublicCheck { verdict: Verdict::Ok, reason: "The page loads for anyone, without signing in.".into() }
}

// ------------------------------------------------------------- the address

/// Query parameters that carry credentials or signatures.
const SECRET_PARAMS: &[&str] = &[
    "token", "access_token", "id_token", "refresh_token", "auth", "authorization", "key", "apikey", "api_key",
    "secret", "client_secret", "password", "passwd", "pwd", "sig", "signature", "x-amz-signature",
    "x-amz-credential", "x-amz-security-token", "x-goog-signature", "x-goog-credential", "sv", "sas", "jwt",
    "session", "sessionid", "sid", "code", "ticket", "otp",
];

const INTERNAL_SUFFIXES: &[&str] = &[".local", ".internal", ".intranet", ".lan", ".corp", ".home", ".home.arpa", ".localdomain", ".test", ".invalid"];

/// Problems visible in the address alone.
pub fn check_address(url: &Url) -> Option<PublicCheck> {
    if !matches!(url.scheme(), "http" | "https") {
        return Some(blocked("Only web pages (http and https) can be archived."));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Some(blocked("The address contains a username or password."));
    }
    for (k, _) in url.query_pairs() {
        let k = k.to_ascii_lowercase();
        if SECRET_PARAMS.contains(&k.as_str()) || k.starts_with("x-amz-") || k.starts_with("x-goog-") {
            return Some(blocked(format!("The address contains what looks like a credential (“{k}=”).")));
        }
    }
    let host = url.host_str()?.trim_end_matches('.').to_ascii_lowercase();
    if host == "localhost" || INTERNAL_SUFFIXES.iter().any(|s| host.ends_with(s)) || !host.contains('.') {
        return Some(blocked(format!("{host} is an internal address.")));
    }
    if let Ok(ip) = host.trim_start_matches('[').trim_end_matches(']').parse::<IpAddr>() {
        if is_private(ip) {
            return Some(blocked(format!("{host} is a private network address.")));
        }
    }
    None
}

/// Private, loopback, link-local, carrier-grade NAT and other non-public addresses.
pub fn is_private(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => {
            let o = v4.octets();
            v4.is_private()
                || v4.is_loopback()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_broadcast()
                || o[0] == 0
                || (o[0] == 100 && (64..=127).contains(&o[1])) // carrier-grade NAT, Tailscale
                || (o[0] == 198 && (o[1] == 18 || o[1] == 19)) // benchmarking
                || o[0] >= 224 // multicast, reserved
        }
        IpAddr::V6(v6) => {
            let s = v6.segments();
            v6.is_loopback()
                || v6.is_unspecified()
                || (s[0] & 0xfe00) == 0xfc00 // unique local
                || (s[0] & 0xffc0) == 0xfe80 // link local
                || v6.to_ipv4_mapped().is_some_and(|v4| is_private(IpAddr::V4(v4)))
        }
    }
}

// ------------------------------------------------------------ share links

/// "Anyone with the link" shares: reachable without a login, but rarely
/// meant for the public.
pub fn share_link(url: &Url) -> Option<&'static str> {
    let host = url.host_str()?.to_ascii_lowercase();
    let path = url.path();
    let rules: &[(&str, &str, &str)] = &[
        ("docs.google.com", "/", "a Google Docs share link"),
        ("drive.google.com", "/", "a Google Drive share link"),
        ("dropbox.com", "/s", "a Dropbox share link"),
        ("dropbox.com", "/scl", "a Dropbox share link"),
        ("1drv.ms", "/", "a OneDrive share link"),
        ("onedrive.live.com", "/", "a OneDrive share link"),
        ("sharepoint.com", "/", "a SharePoint link"),
        ("box.com", "/s/", "a Box share link"),
        ("notion.site", "/", "a published Notion page"),
        ("gist.github.com", "/", "a GitHub gist (secret gists are unlisted)"),
        ("hackmd.io", "/", "a HackMD note"),
        ("loom.com", "/share", "a Loom share link"),
        ("wetransfer.com", "/", "a WeTransfer link"),
        ("we.tl", "/", "a WeTransfer link"),
        ("pastebin.com", "/", "a Pastebin paste"),
        ("figma.com", "/", "a Figma link"),
        ("miro.com", "/", "a Miro board"),
    ];
    rules
        .iter()
        .find(|(h, p, _)| (host == *h || host.ends_with(&format!(".{h}"))) && path.starts_with(p))
        .map(|(_, _, what)| *what)
}

// ----------------------------------------------------- workspace apps

/// Company workspace apps: their pages are private by default and sign the
/// visitor in from inside the page (a 200 with an app shell), so the fetch
/// can't tell. Even the address leaks project keys and titles.
const WORKSPACES: &[(&str, &str)] = &[
    ("atlassian.net", "Jira or Confluence"), ("jira.com", "Jira"), ("slack.com", "Slack"), ("notion.so", "Notion"),
    ("linear.app", "Linear"), ("monday.com", "monday.com"), ("asana.com", "Asana"), ("app.clickup.com", "ClickUp"),
    ("trello.com", "Trello"), ("airtable.com", "Airtable"), ("coda.io", "Coda"), ("zendesk.com", "Zendesk"),
    ("service-now.com", "ServiceNow"), ("force.com", "Salesforce"), ("salesforce.com", "Salesforce"),
    ("app.hubspot.com", "HubSpot"), ("teams.microsoft.com", "Microsoft Teams"), ("outlook.office.com", "Outlook"),
    ("mail.google.com", "Gmail"), ("calendar.google.com", "Google Calendar"), ("console.aws.amazon.com", "the AWS console"),
    ("portal.azure.com", "the Azure portal"), ("console.cloud.google.com", "the Google Cloud console"),
    ("app.datadoghq.com", "Datadog"), ("sentry.io", "Sentry"), ("grafana.net", "Grafana"), ("app.slack.com", "Slack"),
];

pub fn workspace(url: &Url) -> Option<&'static str> {
    let host = url.host_str()?.to_ascii_lowercase();
    WORKSPACES.iter().find(|(h, _)| host == *h || host.ends_with(&format!(".{h}"))).map(|(_, w)| *w)
}

/// A page with a password box is probably a sign-in page or behind one.
pub fn has_password_field(html: &str) -> bool {
    let l = html.to_ascii_lowercase();
    l.contains("type=\"password\"") || l.contains("type='password'") || l.contains("type=password")
}

// --------------------------------------------------------- the page itself

const SSO_HOSTS: &[&str] = &[
    "login.microsoftonline.com", "login.live.com", "accounts.google.com", "id.atlassian.com", "github.com/login",
    "okta.com", "oktapreview.com", "auth0.com", "onelogin.com", "duosecurity.com", "pingone.com", "jumpcloud.com",
];

/// Where a redirect lands that means "sign in first".
pub fn is_sign_in(url: &Url) -> bool {
    let host = url.host_str().unwrap_or("").to_ascii_lowercase();
    let full = format!("{host}{}", url.path()).to_ascii_lowercase();
    SSO_HOSTS.iter().any(|h| host == *h || host.ends_with(&format!(".{h}")) || full.starts_with(h))
        || ["/login", "/signin", "/sign-in", "/sso", "/saml", "/oauth", "/auth/", "/users/sign_in", "/account/login"]
            .iter()
            .any(|p| url.path().to_ascii_lowercase().starts_with(p))
}

/// A page asking not to be archived or indexed (header or <meta>).
pub fn asks_not_to_archive(header: Option<&str>, html: &str) -> bool {
    let says = |s: &str| {
        let s = s.to_ascii_lowercase();
        s.contains("noarchive") || s.contains("noindex") || s.contains("none")
    };
    if header.is_some_and(says) {
        return true;
    }
    let lower = html.to_ascii_lowercase();
    lower.match_indices("<meta").any(|(i, _)| {
        let tag = &lower[i..lower[i..].find('>').map_or(lower.len(), |e| i + e)];
        (tag.contains("name=\"robots\"") || tag.contains("name='robots'") || tag.contains("name=\"googlebot\"")) && says(tag)
    })
}

async fn resolves_publicly(host: &str, port: u16) -> Result<(), PublicCheck> {
    let addrs: Vec<_> = tokio::net::lookup_host((host, port))
        .await
        .map_err(|_| blocked(format!("{host} doesn't resolve from here, so it isn't a public address.")))?
        .collect();
    if addrs.is_empty() {
        return Err(blocked(format!("{host} doesn't resolve.")));
    }
    if let Some(a) = addrs.iter().find(|a| is_private(a.ip())) {
        return Err(blocked(format!("{host} points to a private network address ({}).", a.ip())));
    }
    Ok(())
}

/// The whole check. Network problems err on the side of not sending.
pub async fn check(raw: &str) -> PublicCheck {
    let Ok(mut url) = Url::parse(raw.trim()) else { return blocked("That isn't a web address.") };
    let client = match reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(12))
        .user_agent("Simplesaurus/0.1 (public-link check)")
        .build()
    {
        Ok(c) => c,
        Err(_) => return blocked("Couldn't check the link."),
    };
    for _hop in 0..6 {
        if let Some(problem) = check_address(&url) {
            return problem;
        }
        if let Some(app) = workspace(&url) {
            return blocked(format!("This is a {app} link: company workspace pages are private, and even the address gives things away."));
        }
        if is_sign_in(&url) {
            return blocked("The link leads to a sign-in page, so the page isn't public.");
        }
        let host = url.host_str().unwrap_or_default().to_owned();
        if let Err(problem) = resolves_publicly(&host, url.port_or_known_default().unwrap_or(443)).await {
            return problem;
        }
        let resp = match client.get(url.clone()).send().await {
            Ok(r) => r,
            Err(_) => return blocked("The page couldn't be loaded from here, so it can't be confirmed as public."),
        };
        let status = resp.status();
        if status.is_redirection() {
            let Some(next) = resp.headers().get("location").and_then(|l| l.to_str().ok()).and_then(|l| url.join(l).ok()) else {
                return blocked("The page redirects somewhere that couldn't be checked.");
            };
            url = next;
            continue;
        }
        if matches!(status.as_u16(), 401 | 403 | 407) {
            return blocked("The page needs a login (it answered “access denied” to an anonymous visitor).");
        }
        if !status.is_success() {
            return blocked(format!("The page answered {status} to an anonymous visitor, so it can't be confirmed as public."));
        }
        let robots = resp.headers().get("x-robots-tag").and_then(|h| h.to_str().ok()).map(str::to_owned);
        let html: String = resp.text().await.unwrap_or_default().chars().take(200_000).collect();
        if asks_not_to_archive(robots.as_deref(), &html) {
            return blocked("The page asks not to be archived or indexed.");
        }
        if has_password_field(&html) {
            return confirm("The page has a password box, so it may be a sign-in page or need one.");
        }
        if let Some(what) = share_link(&url) {
            return confirm(format!("This looks like {what}: anyone with the link can open it, but it's probably not meant to be public."));
        }
        return ok();
    }
    blocked("The link redirects too many times to check.")
}

#[tauri::command]
pub async fn check_public(url: String) -> PublicCheck {
    check(&url).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn addr(u: &str) -> Option<Verdict> {
        check_address(&Url::parse(u).unwrap()).map(|c| c.verdict)
    }

    #[test]
    fn credentials_and_internal_hosts_in_the_address() {
        assert_eq!(addr("https://user:pw@example.com/x"), Some(Verdict::Blocked));
        assert_eq!(addr("https://example.com/f?token=abc"), Some(Verdict::Blocked));
        assert_eq!(addr("https://bucket.s3.amazonaws.com/f?X-Amz-Signature=abc&X-Amz-Expires=60"), Some(Verdict::Blocked));
        assert_eq!(addr("https://acct.blob.core.windows.net/c/f?sv=2022&sig=abc"), Some(Verdict::Blocked));
        assert_eq!(addr("http://localhost:3000/"), Some(Verdict::Blocked));
        assert_eq!(addr("https://wiki.corp/page"), Some(Verdict::Blocked));
        assert_eq!(addr("https://jenkins/job/1"), Some(Verdict::Blocked));
        assert_eq!(addr("http://10.1.2.3/admin"), Some(Verdict::Blocked));
        assert_eq!(addr("http://[fd00::1]/"), Some(Verdict::Blocked));
        assert_eq!(addr("ftp://example.com/"), Some(Verdict::Blocked));
        assert_eq!(addr("https://valkey.io/docs?page=2"), None);
    }

    #[test]
    fn private_address_ranges() {
        for ip in ["10.0.0.1", "172.20.1.1", "192.168.1.1", "127.0.0.1", "169.254.1.1", "100.100.1.1", "0.0.0.0", "::1", "fe80::1", "fd12::1", "::ffff:192.168.1.1"] {
            assert!(is_private(ip.parse().unwrap()), "{ip} should be private");
        }
        for ip in ["1.1.1.1", "142.250.1.1", "2606:4700::1111"] {
            assert!(!is_private(ip.parse().unwrap()), "{ip} should be public");
        }
    }

    #[test]
    fn share_links_need_consent() {
        let s = |u: &str| share_link(&Url::parse(u).unwrap());
        assert!(s("https://docs.google.com/document/d/abc/edit").is_some());
        assert!(s("https://www.dropbox.com/s/abc/f.pdf").is_some());
        assert!(s("https://acme.sharepoint.com/:w:/s/team/abc").is_some());
        assert!(s("https://gist.github.com/someone/abc").is_some());
        assert!(s("https://github.com/rust-lang/rust").is_none());
        assert!(s("https://www.sqlite.org/wal.html").is_none());
    }

    #[test]
    fn workspace_apps_are_private() {
        let w = |u: &str| workspace(&Url::parse(u).unwrap());
        assert_eq!(w("https://acme.atlassian.net/browse/DM-1"), Some("Jira or Confluence"));
        assert_eq!(w("https://acme.slack.com/archives/C1"), Some("Slack"));
        assert_eq!(w("https://www.notion.so/acme/Plan-abc"), Some("Notion"));
        assert!(w("https://acme.notion.site/Public-abc").is_none());
        assert!(w("https://www.atlassian.com/software/jira").is_none());
        assert!(has_password_field(r#"<form><input type="password" name="p"></form>"#));
        assert!(!has_password_field("<p>Choose a strong password.</p>"));
    }

    #[test]
    fn sign_in_pages() {
        let s = |u: &str| is_sign_in(&Url::parse(u).unwrap());
        assert!(s("https://login.microsoftonline.com/common/oauth2"));
        assert!(s("https://acme.okta.com/app/x"));
        assert!(s("https://jira.example.com/login.jsp?os_destination=x"));
        assert!(s("https://gitlab.example.com/users/sign_in"));
        assert!(!s("https://www.sqlite.org/whentouse.html"));
    }

    #[test]
    fn robots_instructions() {
        assert!(asks_not_to_archive(Some("noindex, nofollow"), ""));
        assert!(asks_not_to_archive(None, r#"<head><meta name="robots" content="noarchive"></head>"#));
        assert!(!asks_not_to_archive(None, r#"<meta name="description" content="none of it">"#));
        assert!(!asks_not_to_archive(Some("all"), "<p>hello</p>"));
    }
}

#[cfg(test)]
mod live {
    /// Needs the network: cargo test live_links -- --ignored --nocapture
    #[tokio::test]
    #[ignore]
    async fn live_links() {
        for u in [
            "https://www.sqlite.org/wal.html",
            "https://git.datamasque.com/datamasque/datamasque",
            "https://datamasque.atlassian.net/browse/DM-1",
            "https://docs.google.com/document/d/1abc/edit",
            "https://github.com/rust-lang/rust",
            "http://192.168.1.1/",
            "https://example.com/report?token=abc",
        ] {
            let c = super::check(u).await;
            println!("{:<55} {:?}: {}", u, c.verdict, c.reason);
        }
    }
}


/// Follow redirects, but never to this computer or the local network by
/// address (a public page mustn't be able to bounce a lookup inward).
pub fn redirects_public_only() -> reqwest::redirect::Policy {
    reqwest::redirect::Policy::custom(|attempt| {
        let url = attempt.url();
        let host = url.host_str().unwrap_or_default().trim_matches(['[', ']']).to_ascii_lowercase();
        let private = host == "localhost" || host.ends_with(".localhost") || host.parse::<IpAddr>().map(is_private).unwrap_or(false);
        if private || attempt.previous().len() >= 10 {
            attempt.stop()
        } else {
            attempt.follow()
        }
    })
}
