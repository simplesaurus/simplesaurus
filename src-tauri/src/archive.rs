//! Internet Archive (Wayback Machine) links for sources.
//!
//! "Save Page Now" asks the archive to capture the page now and answers with
//! the snapshot's address. It is slow (often 10–60 s) and rate-limited, so if
//! it fails we fall back to the most recent existing snapshot.
//!
//! Note: archiving makes a public copy of the page on web.archive.org.

use serde::Serialize;
use std::time::Duration;

#[derive(Serialize)]
pub struct Archived {
    pub url: String,
    /// true: captured just now; false: an earlier snapshot.
    pub fresh: bool,
}

const UA: &str = "Simplesaurus/0.1 (desktop markdown editor; archive link)";

fn snapshot_from(final_url: &str) -> Option<String> {
    let i = final_url.find("web.archive.org/web/")?;
    Some(format!("https://{}", &final_url[i..]))
}

async fn save_now(client: &reqwest::Client, url: &str) -> Option<String> {
    let resp = client.get(format!("https://web.archive.org/save/{url}")).send().await.ok()?;
    if let Some(s) = snapshot_from(resp.url().as_str()) {
        return Some(s);
    }
    let loc = resp.headers().get("content-location")?.to_str().ok()?;
    loc.starts_with("/web/").then(|| format!("https://web.archive.org{loc}"))
}

async fn latest(client: &reqwest::Client, url: &str) -> Option<String> {
    let v: serde_json::Value = client
        .get("https://archive.org/wayback/available")
        .query(&[("url", url)])
        .send()
        .await
        .ok()?
        .json()
        .await
        .ok()?;
    let snap = &v["archived_snapshots"]["closest"];
    if snap["available"].as_bool() != Some(true) {
        return None;
    }
    snap["url"].as_str().map(|u| u.replacen("http://", "https://", 1))
}

#[tauri::command]
pub async fn archive_url(url: String, consent: Option<bool>) -> Result<Archived, String> {
    // Checked here as well as before asking, so nothing reaches the archive
    // without passing: a copy there is public and effectively permanent.
    let check = crate::public_check::check(&url).await;
    match check.verdict {
        crate::public_check::Verdict::Blocked => return Err(format!("Not archived: {}", check.reason)),
        crate::public_check::Verdict::Confirm if consent != Some(true) => return Err(format!("Not archived without confirmation: {}", check.reason)),
        _ => {}
    }
    let client = reqwest::Client::builder()
        .user_agent(UA)
        .timeout(Duration::from_secs(90))
        .build()
        .map_err(|e| e.to_string())?;
    if let Some(s) = save_now(&client, &url).await {
        return Ok(Archived { url: s, fresh: true });
    }
    if let Some(s) = latest(&client, &url).await {
        return Ok(Archived { url: s, fresh: false });
    }
    Err("The Internet Archive couldn't save this page, and has no earlier copy of it.".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_snapshot_address_from_redirect() {
        assert_eq!(
            snapshot_from("https://web.archive.org/web/20261116120000/https://redis.io/docs").as_deref(),
            Some("https://web.archive.org/web/20261116120000/https://redis.io/docs")
        );
        assert_eq!(snapshot_from("https://web.archive.org/save/https://x"), None);
    }
}

#[cfg(test)]
mod live {
    #[tokio::test]
    #[ignore]
    async fn archives_example_com() {
        let a = super::archive_url("https://example.com/".into(), None).await;
        println!("{:?}", a.as_ref().map(|a| (&a.url, a.fresh)));
        assert!(a.unwrap().url.starts_with("https://web.archive.org/web/"));
    }
}
