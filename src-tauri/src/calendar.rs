//! Quick notes from a calendar: the window gives a calendar's address (an
//! iCalendar `.ics` link, as Google Calendar, Outlook and university
//! timetables share them), this fetches it, and the window decides from it
//! whether an event is on now (calendar.ts). While one is, the home page
//! offers a note for it, made here in the quick-notes folder.
//!
//! The calendar's address is private (it is a key to the calendar): it goes
//! only to the calendar's own server, and nothing else is sent.

use crate::library::{library_dir, slugify, title_of, valid_folder, write_atomic};
use std::time::Duration;

/// Calendars are small text files; a year of a busy one is well under this.
const MAX_BYTES: usize = 8 * 1024 * 1024;

/// The address to fetch: `webcal://` (what "subscribe" links use) is https.
fn calendar_url(url: &str) -> Result<reqwest::Url, String> {
    let url = url.trim();
    let url = match url.strip_prefix("webcal://").or_else(|| url.strip_prefix("webcals://")) {
        Some(rest) => format!("https://{rest}"),
        None => url.to_owned(),
    };
    let parsed = reqwest::Url::parse(&url).map_err(|_| "That isn't a calendar link.".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("A calendar link starts with https://, http:// or webcal://.".into());
    }
    Ok(parsed)
}

/// The calendar at `url`, as iCalendar text.
#[tauri::command]
pub async fn fetch_calendar(url: String) -> Result<String, String> {
    let parsed = calendar_url(&url)?;
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(25))
        .user_agent("Simplesaurus (calendar for quick notes)")
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client.get(parsed).send().await.map_err(|e| format!("Couldn't load the calendar: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("The calendar's server answered {}.", resp.status()));
    }
    let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
    if bytes.len() > MAX_BYTES {
        return Err("That calendar is too big to read.".into());
    }
    let text = String::from_utf8_lossy(&bytes).into_owned();
    if !text.contains("BEGIN:VCALENDAR") {
        return Err("That link isn't a calendar (an .ics or iCal link).".into());
    }
    Ok(text)
}

/// A quick note: `text` in `folder`, named from its title. When that note is
/// already there (the same event, the same day), it is the one opened, so a
/// second click doesn't make a copy. Returns the note's id.
#[tauri::command(async)]
pub fn create_quick_note(folder: String, text: String) -> Result<String, String> {
    let folder = folder.trim().trim_matches('/').to_owned();
    let folder = if folder.is_empty() { "Quick Notes".to_owned() } else { folder };
    if !valid_folder(&folder) {
        return Err(format!("“{folder}” can't be a folder for quick notes."));
    }
    let dir = library_dir()?.join(&folder);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let slug = title_of(&text).map(|t| slugify(&t)).unwrap_or_else(|| "quick-note".into());
    let name = format!("{slug}.md");
    if !dir.join(&name).exists() {
        write_atomic(&dir.join(&name), text)?;
    }
    Ok(format!("{folder}/{name}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn webcal_links_are_fetched_over_https() {
        assert_eq!(calendar_url("webcal://example.com/a.ics").unwrap().as_str(), "https://example.com/a.ics");
        assert_eq!(calendar_url(" https://example.com/a.ics ").unwrap().as_str(), "https://example.com/a.ics");
        assert!(calendar_url("file:///etc/passwd").is_err());
        assert!(calendar_url("not a link").is_err());
    }
}
