//! Turn a URL (or DOI) into bibliography metadata.
//!
//! 1. Citoid, Wikipedia's citation service (Zotero translators under the hood):
//!    understands DOIs, journals, news sites, GitHub, YouTube, books, etc.
//! 2. Failing that, fetch the page directly and read its `citation_*`,
//!    OpenGraph and `<title>` metadata.
//! 3. Failing that, return just the URL so the user can fill the rest in.

use regex::Regex;
use serde::Serialize;
use serde_json::Value;
use std::sync::LazyLock;
use std::time::Duration;

#[derive(Serialize, Default, Debug, specta::Type)]
pub struct Citation {
    pub title: Option<String>,
    /// Display names, e.g. "Ada Lovelace" or an organisation name.
    pub authors: Vec<String>,
    /// Journal, website or publication the item appeared in.
    pub container: Option<String>,
    pub publisher: Option<String>,
    /// As published: "2024", "2024-03-01", ...
    pub date: Option<String>,
    pub url: String,
    pub doi: Option<String>,
    // What an entry doesn't show, for exports that write sources as data
    // (src/format/source-details.ts).
    /// The kind of work, as Zotero names it ("journalArticle", "book").
    #[serde(rename = "type")]
    pub item_type: Option<String>,
    pub volume: Option<String>,
    pub issue: Option<String>,
    pub pages: Option<String>,
    pub isbn: Option<String>,
    pub issn: Option<String>,
    /// Where it was published ("Cambridge, MA").
    pub place: Option<String>,
    /// "citoid", "page" or "none" — which source produced this.
    pub source: &'static str,
}

const USER_AGENT: &str = "Simplesaurus/0.1 (desktop markdown editor; citation lookup)";

fn client() -> reqwest::Client {
    reqwest::Client::builder()
        .redirect(crate::public_check::redirects_public_only())
        .user_agent(USER_AGENT)
        .timeout(Duration::from_secs(12))
        .build()
        .expect("http client")
}

fn s(v: &Value) -> Option<String> {
    v.as_str().map(str::trim).filter(|s| !s.is_empty()).map(str::to_owned)
}

/// A field Citoid gives as text, or as a list of which the first will do
/// (a book's ISBNs).
fn first_of(v: &Value) -> Option<String> {
    s(v).or_else(|| v.as_array()?.iter().find_map(s))
}

async fn from_citoid(client: &reqwest::Client, url: &str) -> Option<Citation> {
    let endpoint = format!(
        "https://en.wikipedia.org/api/rest_v1/data/citation/mediawiki/{}",
        urlencoding::encode(url)
    );
    let resp = client.get(endpoint).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let items: Value = resp.json().await.ok()?;
    let item = items.get(0)?;
    let title = s(&item["title"])?;
    // Citoid "succeeds" on dead pages with a title equal to the URL.
    if title == url {
        return None;
    }
    let mut authors: Vec<String> = item["author"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|a| {
            // Citoid gives [given, family]; "Family, Given" keeps the surname
            // unambiguous for in-text citations.
            let parts: Vec<String> = a.as_array()?.iter().filter_map(s).collect();
            match parts.as_slice() {
                [] => None,
                // "A B & C D" arrives as given "A B & C", family "D": keep it
                // whole; the names are split on "&" when the entry is written.
                [given, family] if !given.contains(" & ") && !given.contains(" and ") => Some(format!("{family}, {given}")),
                _ => Some(parts.join(" ")),
            }
        })
        .collect();
    if authors.is_empty() {
        authors.extend(s(&item["contributor"]));
    }
    let container = ["publicationTitle", "websiteTitle", "blogTitle", "bookTitle", "repository"]
        .iter()
        .find_map(|k| s(&item[*k]));
    Some(Citation {
        title: Some(title),
        authors,
        container,
        publisher: s(&item["publisher"]).or_else(|| s(&item["institution"])).or_else(|| s(&item["university"])),
        date: s(&item["date"]),
        // The address given, not Citoid's canonical one, which may drop a
        // version ("/3.12/" -> "/3/") and so cite a different page.
        url: if url.starts_with("http") { url.to_owned() } else { s(&item["url"]).unwrap_or_else(|| url.to_owned()) },
        doi: s(&item["DOI"]),
        item_type: s(&item["itemType"]),
        volume: s(&item["volume"]),
        issue: s(&item["issue"]),
        pages: s(&item["pages"]),
        isbn: first_of(&item["ISBN"]),
        issn: first_of(&item["ISSN"]),
        place: s(&item["place"]),
        source: "citoid",
    })
}

static META: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?is)<meta\s[^>]*>").unwrap());
static ATTR: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?is)([a-z:_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')"#).unwrap());
static TITLE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?is)<title[^>]*>(.*?)</title>").unwrap());

fn unescape(s: &str) -> String {
    s.replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&#x27;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&nbsp;", " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// Parse `<meta>` tags out of an HTML page. Pure, so it is unit-tested.
pub fn from_html(url: &str, html: &str) -> Citation {
    let mut metas: Vec<(String, String)> = Vec::new();
    for tag in META.find_iter(html) {
        let mut key = None;
        let mut content = None;
        for c in ATTR.captures_iter(tag.as_str()) {
            let val = c.get(2).or(c.get(3)).map(|m| m.as_str()).unwrap_or("");
            match c[1].to_ascii_lowercase().as_str() {
                "name" | "property" | "itemprop" => key = Some(val.to_ascii_lowercase()),
                "content" => content = Some(unescape(val)),
                _ => {}
            }
        }
        if let (Some(k), Some(v)) = (key, content) {
            if !v.is_empty() {
                metas.push((k, v));
            }
        }
    }
    let first = |keys: &[&str]| {
        keys.iter()
            .find_map(|k| metas.iter().find(|(mk, _)| mk == k).map(|(_, v)| v.clone()))
    };
    let mut authors: Vec<String> = metas
        .iter()
        .filter(|(k, _)| k == "citation_author" || k == "dc.creator")
        .map(|(_, v)| v.clone())
        .collect();
    if authors.is_empty() {
        authors.extend(first(&["author", "article:author", "twitter:creator"]).filter(|a| !a.starts_with("http")));
    }
    let title = first(&["citation_title", "dc.title", "og:title", "twitter:title"])
        .or_else(|| TITLE.captures(html).map(|c| unescape(&c[1])))
        .filter(|t| !t.is_empty());
    let date = first(&[
        "citation_publication_date",
        "citation_date",
        "dc.date",
        "article:published_time",
        "datepublished",
        "date",
    ])
    .map(|d| d.chars().take(10).collect());
    let pages = match (first(&["citation_firstpage"]), first(&["citation_lastpage"])) {
        (Some(a), Some(b)) if a != b => Some(format!("{a}-{b}")),
        (a, _) => a,
    };
    Citation {
        title,
        authors,
        item_type: first(&["citation_journal_title"]).map(|_| "journalArticle".to_owned()),
        volume: first(&["citation_volume"]),
        issue: first(&["citation_issue"]),
        pages,
        isbn: first(&["citation_isbn"]),
        issn: first(&["citation_issn"]),
        place: None,
        container: first(&["citation_journal_title", "og:site_name", "application-name"]),
        publisher: first(&["citation_publisher", "dc.publisher"]),
        date,
        url: url.to_owned(),
        doi: first(&["citation_doi", "dc.identifier"]).filter(|d| d.starts_with("10.")),
        source: "page",
    }
}

async fn from_page(client: &reqwest::Client, url: &str) -> Option<Citation> {
    let resp = client.get(url).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let html = resp.text().await.ok()?;
    let c = from_html(url, &html);
    c.title.is_some().then_some(c)
}

/// An internal address, judged from the address and local DNS only.
async fn internal(url: &str) -> Option<Citation> {
    use crate::public_check::{check_address, is_private, workspace};
    let u = reqwest::Url::parse(url).ok()?;
    let host = u.host_str()?.to_owned();
    let private_dns = tokio::net::lookup_host((host.as_str(), 443))
        .await
        .map(|mut a| a.any(|a| is_private(a.ip())))
        .unwrap_or(false);
    if workspace(&u).is_none() && check_address(&u).is_none() && !private_dns {
        return None;
    }
    let owner = host.split('.').next().map(|s| {
        let mut c = s.chars();
        c.next().map(|f| f.to_uppercase().collect::<String>() + c.as_str()).unwrap_or_default()
    });
    let key = regex::Regex::new(r"/browse/([A-Z][A-Z0-9]+-\d+)").unwrap().captures(u.path()).map(|c| c[1].to_owned());
    let kind = if key.is_some() {
        "Jira issue"
    } else if u.path().contains("/wiki/") || host.contains("confluence") {
        "Confluence page"
    } else if u.path().contains("/-/merge_requests/") {
        "Merge request"
    } else {
        "Internal document"
    };
    let year = {
        let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).ok()?.as_secs() as i64;
        1970 + (secs / 31_556_952)
    };
    Some(Citation {
        title: Some(key.unwrap_or_else(|| u.path().trim_matches('/').rsplit('/').next().unwrap_or("").replace(['-', '_', '+'], " "))).filter(|t| !t.is_empty()),
        authors: vec![],
        container: Some(kind.to_owned()),
        publisher: owner,
        date: Some(year.to_string()),
        url: url.to_owned(),
        source: "internal",
        ..Default::default()
    })
}

/// The DOI in a DOI's link (https://doi.org/10…, dx.doi.org), so it's
/// looked up as a DOI: as a page, the resolver sends it on to the
/// publisher, which often refuses robots, and the public check with it.
fn doi_of_link(url: &str) -> Option<String> {
    let lower = url.to_ascii_lowercase();
    let rest = ["https://doi.org/", "http://doi.org/", "https://dx.doi.org/", "http://dx.doi.org/", "doi.org/"]
        .iter()
        .find(|p| lower.starts_with(*p))
        .map(|p| &url[p.len()..])?;
    let doi = urlencoding::decode(rest).map(|d| d.into_owned()).unwrap_or_else(|_| rest.to_owned());
    (doi.starts_with("10.") && doi.contains('/')).then_some(doi)
}

#[tauri::command]
#[specta::specta]
pub async fn cite_url(url: String, use_citoid: bool) -> Result<Citation, String> {
    cite_with(&client(), url, use_citoid).await
}

/// `cite_url` for a guest of a shared document: public addresses only.
pub async fn cite_url_for_guest(url: String, use_citoid: bool) -> Result<Citation, String> {
    cite_with(&crate::public_check::guest_client(USER_AGENT, Duration::from_secs(12), &[]), url, use_citoid).await
}

async fn cite_with(client: &reqwest::Client, url: String, use_citoid: bool) -> Result<Citation, String> {
    let url = doi_of_link(url.trim()).unwrap_or_else(|| url.trim().to_owned());
    let is_doi = url.starts_with("10.") && url.contains('/');
    if !(url.starts_with("http://") || url.starts_with("https://") || is_doi) {
        return Err("not a URL or DOI".into());
    }
    // Internal records (Jira, a private wiki, an intranet page): the address
    // never leaves this machine, not even to fetch the page. The entry is
    // made from the address alone; the author can fill in the rest.
    if !is_doi {
        if let Some(c) = internal(&url).await {
            return Ok(c);
        }
    }
    // Citoid (Wikipedia) fetches the address itself: only send it public
    // pages. DOIs are public identifiers.
    let public = is_doi || crate::public_check::check(&url).await.verdict == crate::public_check::Verdict::Ok;
    if use_citoid && public {
        if let Some(c) = from_citoid(client, &url).await {
            return Ok(c);
        }
    }
    // Without Citoid, a DOI can still be read from its resolver page.
    let url = if is_doi { format!("https://doi.org/{url}") } else { url };
    if let Some(c) = from_page(client, &url).await {
        return Ok(c);
    }
    Ok(Citation { url, source: "none", ..Default::default() })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_scholarly_meta() {
        let html = r#"<html><head><title>ignored</title>
            <meta name="citation_title" content="Attention Is All You Need">
            <meta name="citation_author" content="Vaswani, Ashish">
            <meta name="citation_author" content="Shazeer, Noam">
            <meta name="citation_publication_date" content="2017/06/12">
            <meta name="citation_journal_title" content="arXiv">
            <meta name="citation_volume" content="30">
            <meta name="citation_firstpage" content="5998">
            <meta name="citation_lastpage" content="6008">
            </head></html>"#;
        let c = from_html("https://arxiv.org/abs/1706.03762", html);
        assert_eq!(c.title.as_deref(), Some("Attention Is All You Need"));
        assert_eq!(c.authors, ["Vaswani, Ashish", "Shazeer, Noam"]);
        assert_eq!(c.date.as_deref(), Some("2017/06/12"));
        assert_eq!(c.container.as_deref(), Some("arXiv"));
        assert_eq!((c.item_type.as_deref(), c.volume.as_deref(), c.pages.as_deref()), (Some("journalArticle"), Some("30"), Some("5998-6008")));
    }

    #[test]
    fn a_doi_link_is_looked_up_as_its_doi() {
        assert_eq!(doi_of_link("https://doi.org/10.1093/comjnl/27.2.97").as_deref(), Some("10.1093/comjnl/27.2.97"));
        assert_eq!(doi_of_link("http://dx.doi.org/10.1145/361604.361612").as_deref(), Some("10.1145/361604.361612"));
        assert_eq!(doi_of_link("https://DOI.org/10.1000%2Fxyz").as_deref(), Some("10.1000/xyz"));
        assert_eq!(doi_of_link("https://doi.org/"), None);
        assert_eq!(doi_of_link("https://example.org/10.1/x"), None);
    }

    #[test]
    fn falls_back_to_opengraph_and_title_tag() {
        let html = r#"<title> Redis &amp; friends </title>
            <meta property='og:site_name' content='Redis'>"#;
        let c = from_html("https://redis.io/docs", html);
        assert_eq!(c.title.as_deref(), Some("Redis & friends"));
        assert_eq!(c.container.as_deref(), Some("Redis"));
        assert!(c.authors.is_empty());
    }

    #[tokio::test]
    async fn internal_records_are_never_fetched_or_looked_up() {
        let c = super::cite_url("https://acme.atlassian.net/browse/DM-5068".into(), true).await.unwrap();
        assert_eq!(c.source, "internal");
        assert_eq!(c.title.as_deref(), Some("DM-5068"));
        assert_eq!(c.container.as_deref(), Some("Jira issue"));
        assert_eq!(c.publisher.as_deref(), Some("Acme"));
        let c = super::cite_url("http://wiki.corp/pages/Release-plan".into(), true).await.unwrap();
        assert_eq!((c.source, c.title.as_deref()), ("internal", Some("Release plan")));
    }
}
