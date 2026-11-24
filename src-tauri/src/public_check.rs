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
use serde::{Deserialize, Serialize};
use std::net::IpAddr;
use std::sync::LazyLock;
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

/// The check's lists, shared with the `simplesaurus` command's copy of it
/// (cli/public-check.ts).
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Lists {
    /// Query parameters that carry credentials or signatures.
    secret_params: Vec<String>,
    internal_suffixes: Vec<String>,
    /// "Anyone with the link" shares: (host, path prefix, what it is).
    shares: Vec<(String, String, String)>,
    /// Company workspace apps: (host, name).
    workspaces: Vec<(String, String)>,
    /// Where a redirect lands that means "sign in first".
    sign_in_hosts: Vec<String>,
    sign_in_paths: Vec<String>,
}

static LISTS: LazyLock<Lists> = LazyLock::new(|| serde_json::from_str(include_str!("../../cli/public-check.json")).expect("cli/public-check.json"));

/// `host` is `h` or one of its subdomains.
fn host_is(host: &str, h: &str) -> bool {
    host == h || host.strip_suffix(h).is_some_and(|rest| rest.ends_with('.'))
}

// ------------------------------------------------------------- the address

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
        if LISTS.secret_params.contains(&k) || k.starts_with("x-amz-") || k.starts_with("x-goog-") {
            return Some(blocked(format!("The address contains what looks like a credential (“{k}=”).")));
        }
    }
    let host = url.host_str()?.trim_end_matches('.').to_ascii_lowercase();
    if let Ok(ip) = host.trim_matches(['[', ']']).parse::<IpAddr>() {
        return is_private(ip).then(|| blocked(format!("{host} is a private network address.")));
    }
    if host == "localhost" || LISTS.internal_suffixes.iter().any(|s| host.ends_with(s.as_str())) || !host.contains('.') {
        return Some(blocked(format!("{host} is an internal address.")));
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
    LISTS.shares.iter().find(|(h, p, _)| host_is(&host, h) && url.path().starts_with(p.as_str())).map(|(_, _, what)| what.as_str())
}

// ----------------------------------------------------- workspace apps

/// Company workspace apps: their pages are private by default and sign the
/// visitor in from inside the page (a 200 with an app shell), so the fetch
/// can't tell. Even the address leaks project keys and titles.
pub fn workspace(url: &Url) -> Option<&'static str> {
    let host = url.host_str()?.to_ascii_lowercase();
    LISTS.workspaces.iter().find(|(h, _)| host_is(&host, h)).map(|(_, w)| w.as_str())
}

/// A page with a password box is probably a sign-in page or behind one.
pub fn has_password_field(html: &str) -> bool {
    let l = html.to_ascii_lowercase();
    l.contains("type=\"password\"") || l.contains("type='password'") || l.contains("type=password")
}

// --------------------------------------------------------- the page itself

/// Where a redirect lands that means "sign in first".
pub fn is_sign_in(url: &Url) -> bool {
    let host = url.host_str().unwrap_or("").to_ascii_lowercase();
    let path = url.path().to_ascii_lowercase();
    LISTS.sign_in_hosts.iter().any(|h| host_is(&host, h)) || LISTS.sign_in_paths.iter().any(|p| path.starts_with(p.as_str()))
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

/// A link to a document in the library (a relative link to a .md file, as
/// an organisation document's entry has), not a web address.
pub fn is_document_link(raw: &str) -> bool {
    let t = raw.trim();
    let scheme = t.split_once(':').is_some_and(|(s, _)| !s.is_empty() && s.chars().next().is_some_and(|c| c.is_ascii_alphabetic()) && s.chars().all(|c| c.is_ascii_alphanumeric() || "+.-".contains(c)));
    let path = t.split_once('#').map_or(t, |(p, _)| p);
    !scheme && !t.chars().any(char::is_whitespace) && path.to_ascii_lowercase().ends_with(".md")
}

/// The whole check. Network problems err on the side of not sending.
pub async fn check(raw: &str) -> PublicCheck {
    if is_document_link(raw) {
        return blocked("This links to a document in the library (an organisation document, say): only people with the library can open it.");
    }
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
            return blocked(format!("This is a {app} link: company workspace pages are private, and the address itself can show what they are about."));
        }
        if is_sign_in(&url) {
            return blocked("The link leads to a sign-in page, so the page isn't public.");
        }
        let host = url.host_str().unwrap_or_default().trim_matches(['[', ']']).to_owned();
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
    use serde_json::Value;

    /// The cases both copies of the check run (the CLI's in vitest).
    #[test]
    fn shared_cases() {
        let v: Value = serde_json::from_str(include_str!("../../tests/public-check-vectors.json")).unwrap();
        let cases = |name: &str| v[name].as_array().unwrap().iter().map(|c| c.as_array().unwrap().clone()).collect::<Vec<_>>();
        let url = |c: &Value| Url::parse(c.as_str().unwrap()).unwrap();
        for c in cases("address") {
            let got = check_address(&url(&c[0])).map(|r| serde_json::to_value(r.verdict).unwrap());
            assert_eq!(got.unwrap_or(Value::Null), c[1], "address {}", c[0]);
        }
        for c in cases("private") {
            assert_eq!(Value::Bool(is_private(c[0].as_str().unwrap().parse().unwrap())), c[1], "private {}", c[0]);
        }
        for c in cases("workspace") {
            assert_eq!(workspace(&url(&c[0])).map_or(Value::Null, Value::from), c[1], "workspace {}", c[0]);
        }
        for c in cases("share") {
            assert_eq!(Value::Bool(share_link(&url(&c[0])).is_some()), c[1], "share {}", c[0]);
        }
        for c in cases("signIn") {
            assert_eq!(Value::Bool(is_sign_in(&url(&c[0]))), c[1], "sign-in {}", c[0]);
        }
        for c in cases("robots") {
            assert_eq!(Value::Bool(asks_not_to_archive(c[0].as_str(), c[1].as_str().unwrap())), c[2], "robots {c:?}");
        }
        for c in cases("password") {
            assert_eq!(Value::Bool(has_password_field(c[0].as_str().unwrap())), c[1], "password {}", c[0]);
        }
        for c in cases("document") {
            assert_eq!(Value::Bool(is_document_link(c[0].as_str().unwrap())), c[1], "document {}", c[0]);
        }
    }

    /// A link to a document in the library (an organisation document's entry)
    /// is private, and nothing is loaded to say so.
    #[tokio::test]
    async fn document_links_stay_private() {
        let v: Value = serde_json::from_str(include_str!("../../tests/public-check-vectors.json")).unwrap();
        for c in v["document"].as_array().unwrap().iter().filter(|c| c[1] == Value::Bool(true)) {
            let r = check(c[0].as_str().unwrap()).await;
            assert_eq!(serde_json::to_value(r.verdict).unwrap(), "blocked", "{}", c[0]);
            assert!(r.reason.contains("library"), "{}", r.reason);
        }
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
/// The client for a guest's lookups (share.rs): it connects only to public
/// addresses, at every hop. Its DNS answers drop private addresses, so a
/// redirect to a name on the local network, or a name that answers
/// differently than when it was checked, finds nothing to connect to.
/// `names` answers for host names instead of DNS (tests).
pub fn guest_client(user_agent: &str, timeout: Duration, names: &[(&str, IpAddr)]) -> reqwest::Client {
    let names = names.iter().map(|(n, ip)| (n.to_ascii_lowercase(), *ip)).collect();
    reqwest::Client::builder()
        .redirect(redirects_public_only())
        .dns_resolver(std::sync::Arc::new(PublicOnly { names }))
        .user_agent(user_agent)
        .timeout(timeout)
        .build()
        .expect("http client")
}

/// DNS that answers only with public addresses (`guest_client`).
struct PublicOnly {
    names: Vec<(String, IpAddr)>,
}

impl reqwest::dns::Resolve for PublicOnly {
    fn resolve(&self, name: reqwest::dns::Name) -> reqwest::dns::Resolving {
        let host = name.as_str().to_ascii_lowercase();
        let given: Vec<IpAddr> = self.names.iter().filter(|(n, _)| *n == host).map(|(_, ip)| *ip).collect();
        Box::pin(async move {
            let found: Vec<std::net::SocketAddr> = if given.is_empty() {
                tokio::net::lookup_host((host.as_str(), 0)).await?.collect()
            } else {
                given.into_iter().map(|ip| std::net::SocketAddr::new(ip, 0)).collect()
            };
            let public: Vec<_> = found.into_iter().filter(|a| !is_private(a.ip())).collect();
            if public.is_empty() {
                return Err(format!("{host} isn't a public address.").into());
            }
            Ok(Box::new(public.into_iter()) as reqwest::dns::Addrs)
        })
    }
}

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
