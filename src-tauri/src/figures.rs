//! For "Add figure": what a pasted link is. An image's own address, or a
//! page whose images are listed (largest srcset candidate, made absolute,
//! tracking parameters dropped) so one can be picked. Nothing is stored
//! locally: the figure uses the Internet Archive's copy (see archive.rs).

use regex::Regex;
use reqwest::Url;
use serde::Serialize;
use std::time::Duration;

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct PageImage {
    pub url: String,
    pub alt: String,
}

#[derive(Serialize)]
pub struct LinkImages {
    /// The link is itself an image.
    pub is_image: bool,
    /// The page's title (for a new bibliography entry).
    pub title: String,
    pub images: Vec<PageImage>,
}

fn attr(tag: &str, name: &str) -> String {
    let re = Regex::new(&format!(r#"(?i)\s{name}\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))"#)).unwrap();
    re.captures(tag)
        .and_then(|c| c.get(1).or(c.get(2)).or(c.get(3)))
        .map(|m| html_escape(m.as_str()))
        .unwrap_or_default()
}

fn html_escape(s: &str) -> String {
    s.replace("&amp;", "&").replace("&quot;", "\"").replace("&#39;", "'").replace("&lt;", "<").replace("&gt;", ">")
}

fn clean(url: &str, base: &Url) -> Option<String> {
    if url.is_empty() || url.starts_with("data:") {
        return None;
    }
    let mut u = base.join(url).ok()?;
    let kept: Vec<(String, String)> = u
        .query_pairs()
        .filter(|(k, _)| !(k.starts_with("utm_") || k == "fbclid" || k == "gclid"))
        .map(|(k, v)| (k.into_owned(), v.into_owned()))
        .collect();
    if kept.is_empty() {
        u.set_query(None);
    } else {
        u.query_pairs_mut().clear().extend_pairs(kept);
    }
    Some(u.to_string())
}

/// Every image on a page, in order, without repeats.
pub fn images_in(html: &str, base: &Url) -> Vec<PageImage> {
    let img = Regex::new(r"(?is)<img\b[^>]*>").unwrap();
    let mut out: Vec<PageImage> = Vec::new();
    for m in img.find_iter(html) {
        let tag = m.as_str();
        if attr(tag, "width") == "1" || attr(tag, "height") == "1" {
            continue;
        }
        let set = { let s = attr(tag, "srcset"); if s.is_empty() { attr(tag, "data-srcset") } else { s } };
        let mut src = { let s = attr(tag, "src"); if s.is_empty() { attr(tag, "data-src") } else { s } };
        if !set.is_empty() {
            let best = set
                .split(',')
                .filter_map(|c| {
                    let mut p = c.split_whitespace();
                    let u = p.next()?;
                    let w: f64 = p.next().map(|w| w.trim_end_matches(|c: char| c.is_alphabetic()).parse().unwrap_or(1.0)).unwrap_or(1.0);
                    Some((u.to_owned(), w))
                })
                .max_by(|a, b| a.1.partial_cmp(&b.1).unwrap_or(std::cmp::Ordering::Equal));
            if let Some((u, _)) = best {
                src = u;
            }
        }
        if let Some(url) = clean(&src, base) {
            if !out.iter().any(|i| i.url == url) {
                out.push(PageImage { url, alt: attr(tag, "alt").split_whitespace().collect::<Vec<_>>().join(" ") });
            }
        }
    }
    out
}

#[tauri::command]
pub async fn link_images(url: String) -> Result<LinkImages, String> {
    let client = reqwest::Client::builder()
        .redirect(crate::public_check::redirects_public_only())
        .timeout(TIMEOUT)
        .user_agent(USER_AGENT)
        .build()
        .map_err(|e| e.to_string())?;
    images_at(&client, &url).await
}

const TIMEOUT: Duration = Duration::from_secs(20);
const USER_AGENT: &str = "Simplesaurus/0.1 (markdown editor)";

/// `link_images` for a guest of a shared document: public addresses only
/// (`names`: answers for host names instead of DNS, in tests).
pub async fn link_images_for_guest(url: &str, names: &[(&str, std::net::IpAddr)]) -> Result<LinkImages, String> {
    images_at(&crate::public_check::guest_client(USER_AGENT, TIMEOUT, names), url).await
}

async fn images_at(client: &reqwest::Client, url: &str) -> Result<LinkImages, String> {
    let base = Url::parse(url.trim()).map_err(|_| "That isn't a web address.".to_string())?;
    let resp = client.get(base.clone()).send().await.map_err(|e| format!("Couldn't load the link: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("The link answered {}.", resp.status()));
    }
    let final_url = resp.url().clone();
    let is_image = resp.headers().get("content-type").and_then(|v| v.to_str().ok()).is_some_and(|t| t.starts_with("image/"));
    if is_image {
        let url = clean(final_url.as_str(), &final_url).unwrap_or_else(|| final_url.to_string());
        return Ok(LinkImages { is_image: true, title: String::new(), images: vec![PageImage { url, alt: String::new() }] });
    }
    let html = resp.text().await.map_err(|e| e.to_string())?;
    let title = Regex::new(r"(?is)<title[^>]*>(.*?)</title>").unwrap().captures(&html).map(|c| html_escape(c[1].trim())).unwrap_or_default();
    Ok(LinkImages { is_image: false, title, images: images_in(&html, &final_url) })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_images_largest_first_absolute_and_clean() {
        let base = Url::parse("https://example.com/post/").unwrap();
        let html = r#"<img src="a.png" alt="Chart  A"><img src="/b-small.png" srcset="/b-small.png 480w, /b-big.png 1200w"><img src="data:image/png;base64,xx"><img src="t.gif" width="1" height="1"><img src="a.png"><img src="https://cdn.example.com/c.png?utm_source=x&v=2">"#;
        let imgs = images_in(html, &base);
        assert_eq!(
            imgs.iter().map(|i| i.url.as_str()).collect::<Vec<_>>(),
            ["https://example.com/post/a.png", "https://example.com/b-big.png", "https://cdn.example.com/c.png?v=2"]
        );
        assert_eq!(imgs[0].alt, "Chart A");
    }
}
