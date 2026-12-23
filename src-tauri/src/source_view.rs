//! The source panel: a cited page shown beside the document.
//!
//! `fetch_page` loads the page from this computer (as a browser opening the
//! link would) and hands its HTML to the panel, which shows it with scripts
//! off. `saved_source` finds the text `simplesaurus source add` kept for an
//! address, which is all the panel shows for private sources: their
//! addresses are never fetched.

use serde::Serialize;
use std::time::Duration;

const MAX_BYTES: usize = 8 * 1024 * 1024;

#[derive(Serialize)]
pub struct Page {
    /// Where the page ended up (after redirects): links resolve against it.
    pub url: String,
    pub content_type: String,
    /// The HTML (or text); empty for other kinds (PDFs, images).
    pub html: String,
}

/// The cookies Simplesaurus's windows hold for `url` (from signing in to a
/// site in a Simplesaurus window), as a Cookie header.
fn cookies_for(app: &tauri::AppHandle, url: &reqwest::Url) -> Option<String> {
    use tauri::Manager;
    let window = app.get_webview_window("source").or_else(|| app.get_webview_window("main"))?;
    let cookies = window.cookies_for_url(url.clone()).ok()?;
    let header = cookies.iter().map(|c| format!("{}={}", c.name(), c.value())).collect::<Vec<_>>().join("; ");
    (!header.is_empty()).then_some(header)
}

#[tauri::command]
pub async fn fetch_page(app: tauri::AppHandle, url: String) -> Result<Page, String> {
    let parsed = reqwest::Url::parse(url.trim()).map_err(|_| "That isn't a web address.".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("Only web pages can be shown here.".into());
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(25))
        // A browser's: some sites serve a bare page (or nothing) to tools.
        .user_agent("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Simplesaurus/0.1 Safari/605.1.15")
        .build()
        .map_err(|e| e.to_string())?;
    // Signed in to the site in a Simplesaurus window: the page as you see it.
    let mut req = client.get(parsed.clone());
    if let Some(c) = cookies_for(&app, &parsed) {
        req = req.header(reqwest::header::COOKIE, c);
    }
    let resp = req.send().await.map_err(|e| format!("Couldn't load the page: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("The page answered {}.", resp.status()));
    }
    let final_url = resp.url().to_string();
    let content_type = resp.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("").to_lowercase();
    let readable = content_type.is_empty() || content_type.contains("html") || content_type.starts_with("text/");
    if !readable {
        return Ok(Page { url: final_url, content_type, html: String::new() });
    }
    let bytes = resp.bytes().await.map_err(|e| e.to_string())?;
    let bytes = &bytes[..bytes.len().min(MAX_BYTES)];
    Ok(Page { url: final_url, content_type, html: String::from_utf8_lossy(bytes).into_owned() })
}

/// A source in a real browser window inside Simplesaurus: for pages that need
/// signing in (GitLab, Jira, …), which the panel's fetched copy can't show.
/// Sign-ins are remembered between windows. The window can't use any of
/// Simplesaurus's functions (capabilities cover the main window only).
/// Async: made from a command that holds the main thread, a window
/// deadlocks on Windows (Tauri's note on `WebviewWindowBuilder::new`).
#[tauri::command(async)]
pub fn open_source_window(app: tauri::AppHandle, url: String) -> Result<(), String> {
    use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
    let parsed = reqwest::Url::parse(url.trim()).map_err(|_| "That isn't a web address.".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("Only web pages open in a window.".into());
    }
    if let Some(w) = app.get_webview_window("source") {
        w.navigate(parsed).map_err(|e| e.to_string())?;
        let _ = w.unminimize();
        return w.set_focus().map_err(|e| e.to_string());
    }
    let w = WebviewWindowBuilder::new(&app, "source", WebviewUrl::External(parsed))
        .title("Source · Simplesaurus")
        .inner_size(1100.0, 820.0)
        .decorations(true)
        .build()
        .map_err(|e| e.to_string())?;
    deny_permissions(w.as_ref());
    Ok(())
}

// ------------------------------------------------------------ permissions

/// Refuse every permission a web page asks for (camera, microphone,
/// location, notifications, …), without asking: Simplesaurus shows pages to
/// read, and never needs any of them. The kinds Tauri knows are refused
/// on every system by `on_permission_request` in lib.rs; this adds, in
/// WebKitGTK, every other kind of request (pointer lock, device lists).
pub fn deny_permissions(view: &tauri::Webview) {
    #[cfg(target_os = "linux")]
    let _ = view.with_webview(|wv| {
        use webkit2gtk::{PermissionRequestExt, WebViewExt};
        wv.inner().connect_permission_request(|_, request| {
            request.deny();
            true
        });
    });
    #[cfg(not(target_os = "linux"))]
    let _ = view;
}

// ------------------------------------------------- the live page, in the panel

/// The source panel's Live view: the site itself (scripts, sign-ins and
/// all) in a browser view placed over the panel's area of the main window.
/// Sites that refuse to be framed still show, since it isn't a frame. Like
/// the source window, it can't use Simplesaurus's functions (permissions don't
/// extend to remote sites).
///
/// Uses Tauri's "unstable" child webviews. On Linux they are packed into
/// the window's vertical box (below the editor), so the first time, the
/// window's contents are rearranged: the editor goes into an overlay with a
/// free-placement layer over it, and the live view is placed on that layer.
/// Async: made from a command that holds the main thread, a child view
/// deadlocks on Windows (Tauri's note on `Window::add_child`); Tauri makes
/// the view on the main thread itself, and `place` goes there through
/// `with_webview`.
#[tauri::command(async)]
pub fn live_open(app: tauri::AppHandle, url: String, x: f64, y: f64, width: f64, height: f64) -> Result<(), String> {
    use tauri::{LogicalPosition, LogicalSize, Manager, WebviewBuilder, WebviewUrl};
    let parsed = reqwest::Url::parse(url.trim()).map_err(|_| "That isn't a web address.".to_string())?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err("Only web pages show live.".into());
    }
    let view = match app.get_webview("live") {
        Some(v) => {
            if v.url().map(|u| u != parsed).unwrap_or(true) {
                v.navigate(parsed).map_err(|e| e.to_string())?;
            }
            v
        }
        None => {
            let window = app.get_window("main").ok_or("no main window")?;
            let v = window
                .add_child(WebviewBuilder::new("live", WebviewUrl::External(parsed)), LogicalPosition::new(x, y), LogicalSize::new(width, height))
                .map_err(|e| e.to_string())?;
            deny_permissions(&v);
            v
        }
    };
    place(&view, x, y, width, height, true)
}

/// Put the live view at (x, y), width × height, shown or hidden.
fn place(view: &tauri::Webview, x: f64, y: f64, width: f64, height: f64, visible: bool) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        let (x, y, w, h) = (x.round() as i32, y.round() as i32, width.round().max(1.0) as i32, height.round().max(1.0) as i32);
        return view.with_webview(move |wv| linux::place(wv.inner(), x, y, w, h, visible)).map_err(|e| e.to_string());
    }
    #[cfg(not(target_os = "linux"))]
    {
        use tauri::{LogicalPosition, LogicalSize};
        view.set_position(LogicalPosition::new(x, y)).map_err(|e| e.to_string())?;
        view.set_size(LogicalSize::new(width, height)).map_err(|e| e.to_string())?;
        if visible { view.show() } else { view.hide() }.map_err(|e| e.to_string())
    }
}

#[cfg(target_os = "linux")]
mod linux {
    use gtk::prelude::*;

    /// Place the live view; the first time, move it out of the window's
    /// box into a free-placement layer over the editor.
    pub fn place(live: webkit2gtk::WebView, x: i32, y: i32, w: i32, h: i32, visible: bool) {
        let live: gtk::Widget = live.upcast();
        let Some(parent) = live.parent() else { return };
        let fixed = if let Ok(fixed) = parent.clone().downcast::<gtk::Fixed>() {
            fixed.move_(&live, x, y);
            fixed
        } else if let Ok(vbox) = parent.downcast::<gtk::Box>() {
            // The editor: the box's other child.
            let Some(main) = vbox.children().into_iter().find(|c| c != &live) else { return };
            vbox.remove(&live);
            vbox.remove(&main);
            let overlay = gtk::Overlay::new();
            overlay.add(&main);
            let fixed = gtk::Fixed::new();
            overlay.add_overlay(&fixed);
            // Clicks go to the editor wherever the live view isn't.
            overlay.set_overlay_pass_through(&fixed, true);
            fixed.put(&live, x, y);
            vbox.pack_start(&overlay, true, true, 0);
            overlay.show_all();
            fixed
        } else {
            return;
        };
        live.set_size_request(w, h);
        if visible {
            live.show();
        } else {
            live.hide();
        }
        fixed.queue_resize();
    }
}

/// Move the live view with the panel (resizing), and show it again (after a
/// menu over it closed) where it was, without going back to the start.
#[tauri::command]
pub fn live_bounds(app: tauri::AppHandle, x: f64, y: f64, width: f64, height: f64) {
    use tauri::Manager;
    if let Some(v) = app.get_webview("live") {
        let _ = place(&v, x, y, width, height, true);
    }
}

/// Hide it (a menu or dialog over the panel, another view chosen) or close it.
#[tauri::command]
pub fn live_hide(app: tauri::AppHandle, close: bool) {
    use tauri::Manager;
    if let Some(v) = app.get_webview("live") {
        // Hidden first, also when closing: on Linux the view was moved into
        // our own layer over the editor (place), and closing it alone can
        // leave it on screen with no way left to reach it.
        #[cfg(target_os = "linux")]
        let _ = v.with_webview(|wv| {
            use gtk::prelude::*;
            wv.inner().hide();
        });
        #[cfg(not(target_os = "linux"))]
        let _ = v.hide();
        if close {
            let _ = v.close();
        }
    }
}

/// Where the live view is now (after following links in it).
#[tauri::command]
pub fn live_url(app: tauri::AppHandle) -> Option<String> {
    use tauri::Manager;
    app.get_webview("live").and_then(|v| v.url().ok()).map(|u| u.to_string())
}

#[derive(Serialize)]
pub struct Saved {
    pub title: String,
    pub text: String,
    pub fetched: String,
    pub private: bool,
}

fn same_address(a: &str, b: &str) -> bool {
    let norm = |s: &str| s.trim().trim_end_matches('/').trim_start_matches("https://").trim_start_matches("http://").trim_start_matches("www.").to_lowercase();
    norm(a) == norm(b)
}

/// The newest text kept by `simplesaurus source add` for this address.
#[tauri::command(async)]
pub fn saved_source(url: String) -> Option<Saved> {
    let dir = dirs::cache_dir()?.join("simplesaurus/sources");
    let mut best: Option<Saved> = None;
    for entry in std::fs::read_dir(dir).ok()?.flatten() {
        let Ok(text) = std::fs::read_to_string(entry.path()) else { continue };
        let Ok(v) = serde_json::from_str::<serde_json::Value>(&text) else { continue };
        let s = |k: &str| v.get(k).and_then(|x| x.as_str()).unwrap_or_default().to_owned();
        // Code sources are line ranges of local files, not pages.
        if v.get("code").is_some_and(|c| !c.is_null()) || !same_address(&s("url"), &url) {
            continue;
        }
        let found = Saved { title: s("title"), text: s("text"), fetched: s("fetched"), private: v.get("private").and_then(|p| p.as_bool()).unwrap_or(false) };
        if best.as_ref().is_none_or(|b| found.fetched > b.fetched) {
            best = Some(found);
        }
    }
    best
}

#[cfg(test)]
mod tests {
    #[test]
    fn addresses_match_loosely() {
        assert!(super::same_address("https://www.example.com/a/", "http://example.com/a"));
        assert!(!super::same_address("https://example.com/a", "https://example.com/b"));
    }
}
