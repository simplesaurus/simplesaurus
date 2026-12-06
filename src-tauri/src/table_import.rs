//! A chart's data from a link (the window's diagrams/import-data.ts): the
//! text of a CSV file on the web, or of a Google Sheets tab as CSV. The
//! window works out the address and reads the cells; this only fetches it,
//! since a page in the window may not read another site's files.

use std::time::Duration;

const USER_AGENT: &str = "Simplesaurus/0.1 (desktop markdown editor; chart data)";

/// More than any chart drawn in text can show.
const MAX_BYTES: usize = 2 * 1024 * 1024;

const NOT_SHARED: &str = "This sheet isn't shared by link, so it can't be read. In Google Sheets, choose Share, then “Anyone with the link”; or File, Download, Comma-separated values, and import that file.";
const NO_SUCH_SHEET: &str = "Google Sheets has no sheet at that link, or no such tab or range of cells in it.";
const A_PAGE: &str = "That link is a web page, not a table. Use a link to a CSV file, or a Google Sheets link.";

/// Why what a link answered with can't be a table, if it can't. `host` is
/// where the answer came from, after any redirects: a sheet that isn't
/// shared sends its reader to Google's sign-in page.
fn refusal(google: bool, status: u16, content_type: &str, host: &str) -> Option<String> {
    let html = content_type.trim_start().to_ascii_lowercase().starts_with("text/html");
    if google {
        if host == "accounts.google.com" || matches!(status, 401 | 403) || (status < 400 && html) {
            return Some(NOT_SHARED.into());
        }
        if matches!(status, 400 | 404 | 410) {
            return Some(NO_SUCH_SHEET.into());
        }
    }
    if status >= 400 {
        return Some(format!("That link answered with an error ({status})."));
    }
    html.then(|| A_PAGE.into())
}

/// The text at `url`, which is a table as CSV. `google`: it is a Google
/// Sheets export, whose refusals are worth explaining.
#[tauri::command]
pub async fn fetch_table(url: String, google: bool) -> Result<String, String> {
    let url = url.trim();
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("That isn't a web address.".into());
    }
    let client = reqwest::Client::builder()
        .redirect(crate::public_check::redirects_public_only())
        .user_agent(USER_AGENT)
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;
    let answer = client.get(url).send().await.map_err(|_| "Couldn't reach that link. Check the address, and that this computer is online.".to_string())?;
    let content_type = answer.headers().get(reqwest::header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("").to_owned();
    let host = answer.url().host_str().unwrap_or("").to_owned();
    if let Some(why) = refusal(google, answer.status().as_u16(), &content_type, &host) {
        return Err(why);
    }
    let bytes = answer.bytes().await.map_err(|_| "The link stopped answering part way through.".to_string())?;
    if bytes.len() > MAX_BYTES {
        return Err("That table is too large to draw as a chart (over 2 MB). Import a range of its cells, or a smaller file.".into());
    }
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_table_is_let_through() {
        assert_eq!(refusal(true, 200, "text/csv; charset=utf-8", "doc-0k-docs.googleusercontent.com"), None);
        assert_eq!(refusal(false, 200, "text/plain", "example.org"), None);
        assert_eq!(refusal(false, 200, "", "example.org"), None);
    }

    #[test]
    fn a_sheet_that_is_not_shared_says_how_to_share_it() {
        // Google sends the reader to its sign-in page, or refuses outright.
        for (status, kind, host) in [(200, "text/html; charset=utf-8", "accounts.google.com"), (401, "text/html", "docs.google.com"), (403, "", "docs.google.com"), (200, "TEXT/HTML", "docs.google.com")] {
            assert_eq!(refusal(true, status, kind, host).as_deref(), Some(NOT_SHARED), "{status} {kind} {host}");
        }
    }

    #[test]
    fn a_missing_sheet_tab_or_range_is_said_as_that() {
        for status in [400, 404, 410] {
            assert_eq!(refusal(true, status, "text/html", "docs.google.com").as_deref(), Some(NO_SUCH_SHEET));
        }
    }

    #[test]
    fn a_web_page_or_an_error_from_another_site_is_refused() {
        assert_eq!(refusal(false, 200, "text/html", "example.org").as_deref(), Some(A_PAGE));
        assert_eq!(refusal(false, 404, "text/html", "example.org").as_deref(), Some("That link answered with an error (404)."));
        assert_eq!(refusal(true, 500, "text/html", "docs.google.com").as_deref(), Some("That link answered with an error (500)."));
    }
}
