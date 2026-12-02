//! Sharing a document on the local network: the rooms themselves (links,
//! codes, roles, the Yjs relay) are the `simplesaurus-relay` library, shared
//! with Simplesaurus Server. This is the app's side: a server on this
//! computer, the page from the app itself, and the lookups guests may use.
//!
//! (What follows is the relay's design, kept here for reference.)
//!
//!
//! While a document is shared, a small web server runs in the app (on all
//! network interfaces, a random port). Each shared document is a *room* with
//! a random link per role (view, suggest, edit) and one for the host, the
//! app's own editor. A link opens the Simplesaurus editor in the guest's browser
//! (the app's own page, which sees the share address and runs as a guest), which connects over a websocket:
//!
//! - binary messages are the Yjs collaboration protocol (y-websocket framing:
//!   sync and awareness), relayed to everyone in the room. From view-only
//!   guests, document changes are dropped here, so view-only holds even
//!   against a modified browser;
//! - text messages are control messages (JSON). A guest who opens a link is
//!   given a two-digit code ({"type":"waiting","code":"42"}) and waits. The
//!   host isn't told: the guest asks them, and the host types the code into
//!   the Share dialog ({"type":"admit","code":"42"}, answered with
//!   {"type":"admit-result"}); the guest then gets {"type":"admitted"} with
//!   the role their link gives. The host can remove people, and when the
//!   host leaves the room ends ({"type":"ended"}).
//!
//! Guests may use a few of the app's commands through the server
//! (`/s/<token>/api/<cmd>`): citation lookup and the public-link check. The
//! page itself comes from the app's built-in frontend, or under `tauri dev`
//! from the Vite dev server.

use axum::{
    body::Body,
    http::{header, StatusCode},
    response::{IntoResponse, Response},
};
use simplesaurus_relay::{BoxFuture, Relay, Site};
use serde::Serialize;
use std::net::{SocketAddr, UdpSocket};
use crate::lock;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Manager};
use tokio::sync::oneshot;

/// Where the page and its files come from.
#[derive(Clone)]
pub enum Assets {
    /// Built into the app.
    App(AppHandle),
    /// A dev server (`tauri dev`), by its address.
    Proxy(String),
}

/// The local-network sharing: the rooms, and the server they're served on
/// while any document is shared.
#[derive(Clone, Default)]
pub struct Share {
    relay: Relay,
    server: Arc<Mutex<Option<(u16, oneshot::Sender<()>)>>>,
    /// The port last used, tried first next time so old links still reach
    /// this computer (and get "not shared any more", not silence).
    last_port: Arc<Mutex<u16>>,
    /// Counts shutdowns scheduled; a newer share cancels an older one.
    idle: Arc<std::sync::atomic::AtomicU64>,
}

/// How long the server stays up after the last document stops being shared,
/// so people opening an old link are told it isn't shared any more.
const LINGER: std::time::Duration = std::time::Duration::from_secs(30 * 60);

/// This computer's address on the local network: the interface the default
/// route uses. (Connecting a UDP socket sends nothing.)
pub fn lan_ip() -> String {
    UdpSocket::bind("0.0.0.0:0")
        .and_then(|s| s.connect("192.0.2.1:9").map(|_| s))
        .and_then(|s| s.local_addr())
        .map(|a| a.ip().to_string())
        .unwrap_or_else(|_| "127.0.0.1".into())
}

#[derive(Serialize)]
pub struct Links {
    pub address: String,
    pub port: u16,
    pub host: String,
    pub view: String,
    pub suggest: String,
    pub edit: String,
}

impl Share {
    /// Start sharing a document (starting the server if needed).
    pub async fn start(&self, assets: Assets, id: String, title: String) -> Result<Links, String> {
        let port = self.ensure_server(assets).await?;
        let t = self.relay.open(&id, &title);
        let address = lan_ip();
        let url = |tok: &str| format!("http://{address}:{port}/s/{tok}");
        Ok(Links { view: url(&t.view), suggest: url(&t.suggest), edit: url(&t.edit), host: t.host, address: address.clone(), port })
    }

    /// Stop sharing a document: everyone in it is told; the links stop working.
    pub fn stop(&self, id: &str) {
        self.relay.close(id);
    }

    async fn ensure_server(&self, assets: Assets) -> Result<u16, String> {
        // Sharing again: a pending shutdown is off.
        self.idle.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        if let Some((p, _)) = lock(&self.server).as_ref() {
            return Ok(*p);
        }
        // The same port as last time if it's free, so old links still work.
        let last = *lock(&self.last_port);
        let listener = match (last != 0).then(|| std::net::TcpListener::bind(("0.0.0.0", last))) {
            Some(Ok(l)) => {
                l.set_nonblocking(true).map_err(|e| e.to_string())?;
                tokio::net::TcpListener::from_std(l).map_err(|e| e.to_string())?
            }
            _ => tokio::net::TcpListener::bind("0.0.0.0:0").await.map_err(|e| format!("couldn't start sharing: {e}"))?,
        };
        let port = listener.local_addr().map_err(|e| e.to_string())?.port();
        *lock(&self.last_port) = port;
        let router = self.relay.router(Arc::new(AppSite { assets }));
        // No document shared any more: the server stops, after a while, so
        // anyone opening an old link meanwhile is told it isn't shared.
        let (relay, server, idle) = (self.relay.clone(), self.server.clone(), self.idle.clone());
        self.relay.on_close(move |_| {
            if !relay.is_empty() {
                return;
            }
            let ticket = idle.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
            let (relay, server, idle) = (relay.clone(), server.clone(), idle.clone());
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(LINGER).await;
                if idle.load(std::sync::atomic::Ordering::SeqCst) == ticket && relay.is_empty() {
                    if let Some((_, stop)) = lock(&server).take() {
                        let _ = stop.send(());
                    }
                }
            });
        });
        let (tx, rx) = oneshot::channel::<()>();
        tauri::async_runtime::spawn(async move {
            let _ = axum::serve(listener, router.into_make_service_with_connect_info::<SocketAddr>())
                .with_graceful_shutdown(async {
                    let _ = rx.await;
                })
                .await;
        });
        *lock(&self.server) = Some((port, tx));
        Ok(port)
    }
}

// ------------------------------------------------------------------ site

struct AppSite {
    assets: Assets,
}

impl Site for AppSite {
    fn asset(&self, path: String) -> BoxFuture<Response> {
        let assets = self.assets.clone();
        Box::pin(async move { serve_asset(&assets, &path).await })
    }

    fn api(&self, room: String, cmd: String, args: serde_json::Value) -> BoxFuture<Result<serde_json::Value, (StatusCode, String)>> {
        Box::pin(async move {
            if cmd == "read_attachment" {
                let library = crate::library::library_dir().map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e))?;
                return guest_attachment(&library, &room, args);
            }
            guest_api(&cmd, args).await
        })
    }
}

/// The frontend's files: built into the app, or from the Vite dev server.
async fn serve_asset(assets: &Assets, path: &str) -> Response {
    let app = match assets {
        Assets::App(app) => app,
        Assets::Proxy(base) => {
            let url = format!("{}/{}", base.trim_end_matches('/'), path);
            return match reqwest::get(&url).await {
                Ok(r) => {
                    let status = StatusCode::from_u16(r.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
                    let ct = r.headers().get(reqwest::header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("application/octet-stream").to_owned();
                    let bytes = r.bytes().await.unwrap_or_default();
                    Response::builder().status(status).header(header::CONTENT_TYPE, ct).body(Body::from(bytes)).unwrap()
                }
                Err(e) => (StatusCode::BAD_GATEWAY, e.to_string()).into_response(),
            };
        }
    };
    let clean = path.split('?').next().unwrap_or(path);
    match app.asset_resolver().get(clean.to_owned()) {
        Some(a) => Response::builder().header(header::CONTENT_TYPE, a.mime_type).body(Body::from(a.bytes)).unwrap(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

/// Commands guests may use, run here as the host would.
/// (Not the public-link check: guests can't archive, and its answers would
/// tell a guest which internal addresses respond.)
pub const GUEST_COMMANDS: &[&str] = &["cite_url", "link_images"];

/// A guest's lookup may only reach public addresses: never this computer,
/// the local network, or anything whose name resolves to a private address
/// (a guest mustn't be able to look around the host's network through it).
async fn public_only(url: &str) -> Result<(), String> {
    use crate::public_check::{check_address, is_private};
    let u = reqwest::Url::parse(url.trim()).map_err(|_| "That isn't a web address.".to_string())?;
    if !matches!(u.scheme(), "http" | "https") || check_address(&u).is_some() {
        return Err("Guests can only look up public web pages.".into());
    }
    let host = u.host_str().unwrap_or_default().to_owned();
    let port = u.port_or_known_default().unwrap_or(443);
    let addrs: Vec<_> = tokio::net::lookup_host((host.as_str(), port)).await.map_err(|_| "That address doesn't resolve.".to_string())?.collect();
    if addrs.is_empty() || addrs.iter().any(|a| is_private(a.ip())) {
        return Err("Guests can only look up public web pages.".into());
    }
    Ok(())
}

/// A guest may read the attachments the shared document lists, and no other
/// file. The bytes come as base64 (the guest API speaks JSON).
fn guest_attachment(library: &std::path::Path, room: &str, args: serde_json::Value) -> Result<serde_json::Value, (StatusCode, String)> {
    use base64::Engine;
    let path = args.get("path").and_then(|v| v.as_str()).unwrap_or_default();
    let doc = std::fs::read_to_string(library.join(room)).map_err(|_| (StatusCode::NOT_FOUND, "no such document".to_string()))?;
    if !crate::attachments::listed(&doc).iter().any(|p| p == path) {
        return Err((StatusCode::FORBIDDEN, "That file isn't attached to this document.".into()));
    }
    let file = crate::attachments::resolve(library, path).map_err(|e| (StatusCode::FORBIDDEN, e))?;
    let bytes = std::fs::read(file).map_err(|_| (StatusCode::NOT_FOUND, "The file is missing.".to_string()))?;
    Ok(serde_json::json!({ "base64": base64::engine::general_purpose::STANDARD.encode(bytes) }))
}

async fn guest_api(cmd: &str, args: serde_json::Value) -> Result<serde_json::Value, (StatusCode, String)> {
    if !GUEST_COMMANDS.contains(&cmd) {
        return Err((StatusCode::FORBIDDEN, format!("{cmd} isn't available to guests")));
    }
    let s = |k: &str| args.get(k).and_then(|v| v.as_str()).unwrap_or_default().to_owned();
    let url = s("url");
    let is_doi = url.trim().starts_with("10.") && url.contains('/');
    if !is_doi {
        public_only(&url).await.map_err(|e| (StatusCode::FORBIDDEN, e))?;
    }
    let out = match cmd {
        // Public addresses only, at every hop: the client's DNS drops
        // private answers (a redirect, or a name that answers differently now).
        "cite_url" => crate::cite::cite_url_for_guest(s("url"), args.get("useCitoid").and_then(|v| v.as_bool()).unwrap_or(true)).await.map(|c| serde_json::to_value(c).unwrap()),
        "link_images" => crate::figures::link_images_for_guest(&s("url"), &[]).await.map(|c| serde_json::to_value(c).unwrap()),
        _ => unreachable!(),
    };
    out.map_err(|e| (StatusCode::BAD_REQUEST, e))
}

// --------------------------------------------------------------- commands

#[tauri::command]
pub async fn share_start(app: AppHandle, id: String, title: String) -> Result<Links, String> {
    let share = app.state::<Share>().inner().clone();
    let assets = match app.config().build.dev_url.clone() {
        Some(url) if tauri::is_dev() => Assets::Proxy(url.to_string()),
        _ => Assets::App(app.clone()),
    };
    share.start(assets, id, title).await
}

#[tauri::command]
pub fn share_stop(app: AppHandle, id: String) {
    app.state::<Share>().stop(&id);
}

#[cfg(test)]
mod live {
    /// A share server for trying sharing in browsers, serving the Vite dev
    /// server's page. Writes the links to $SHARE_LINKS (JSON) and runs until
    /// that file is deleted:
    /// SHARE_LINKS=/tmp/links.json DEV_URL=http://localhost:5199 cargo test share_live -- --ignored --nocapture
    #[tokio::test(flavor = "multi_thread")]
    #[ignore]
    async fn share_live() {
        let out = std::env::var("SHARE_LINKS").unwrap();
        let dev = std::env::var("DEV_URL").unwrap_or_else(|_| "http://localhost:1420".into());
        let share = super::Share::default();
        let links = share.start(super::Assets::Proxy(dev), "Shared.md".into(), "Shared".into()).await.unwrap();
        std::fs::write(&out, serde_json::to_string(&links).unwrap()).unwrap();
        println!("{}", serde_json::to_string_pretty(&links).unwrap());
        while std::path::Path::new(&out).exists() {
            tokio::time::sleep(std::time::Duration::from_millis(300)).await;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn guests_read_only_the_shared_documents_attachments() {
        let lib = std::env::temp_dir().join(format!("simplesaurus-guest-attach-{}", std::process::id()));
        std::fs::create_dir_all(lib.join(".attachments")).unwrap();
        std::fs::write(lib.join(".attachments/brief-1.pdf"), b"%PDF brief").unwrap();
        std::fs::write(lib.join(".attachments/other-2.pdf"), b"%PDF other").unwrap();
        std::fs::write(lib.join("essay.md"), "# Essay\n\n<!-- simplesaurus:attachments\n.attachments/brief-1.pdf | Brief | brief\n-->\n").unwrap();
        std::fs::write(lib.join("private.md"), "# Private\n").unwrap();
        let ask = |p: &str| guest_attachment(&lib, "essay.md", serde_json::json!({ "path": p }));
        assert_eq!(ask(".attachments/brief-1.pdf").unwrap()["base64"], "JVBERiBicmllZg==");
        for p in [".attachments/other-2.pdf", "private.md", "../etc/passwd", ".attachments/../private.md"] {
            assert!(ask(p).is_err(), "{p}");
        }
        std::fs::remove_dir_all(&lib).ok();
    }

    #[tokio::test]
    async fn guests_cannot_reach_internal_addresses() {
        for u in ["http://127.0.0.1:8080/", "http://localhost/admin", "http://192.168.1.1/", "http://10.0.0.5/x", "http://[::1]/", "file:///etc/passwd", "http://169.254.169.254/latest/meta-data/"] {
            assert!(public_only(u).await.is_err(), "{u}");
        }
    }

    /// A page on this computer that redirects to `to` (a request for "/") or
    /// says "secret" (any other).
    async fn local_page(to: String) -> u16 {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let port = listener.local_addr().unwrap().port();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let mut buf = [0u8; 2048];
                let n = s.read(&mut buf).await.unwrap_or(0);
                let first = String::from_utf8_lossy(&buf[..n]).lines().next().unwrap_or_default().to_owned();
                let reply = if first.starts_with("GET / ") {
                    format!("HTTP/1.1 302 Found\r\nLocation: {to}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                } else {
                    "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: 35\r\nConnection: close\r\n\r\n<html><title>secret</title></html>\n".to_owned()
                };
                let _ = s.write_all(reply.as_bytes()).await;
            }
        });
        port
    }

    #[tokio::test]
    async fn guests_cannot_reach_internal_addresses_through_a_name() {
        let local: std::net::IpAddr = "127.0.0.1".parse().unwrap();
        // A name that answers with this computer's address: asked directly
        // (a DNS answer that changed since the check), or reached through a
        // redirect from a page (here the first hop, which `public_only` has
        // already passed).
        let port = local_page(String::new()).await;
        let names = [("inside.example", local)];
        let direct = crate::figures::link_images_for_guest(&format!("http://inside.example:{port}/secret"), &names).await;
        assert!(direct.is_err(), "{:?}", direct.map(|l| l.title));
        let to = local_page(String::new()).await;
        let from = local_page(format!("http://inside.example:{to}/secret")).await;
        let redirected = crate::figures::link_images_for_guest(&format!("http://127.0.0.1:{from}/"), &names).await;
        assert!(redirected.is_err(), "{:?}", redirected.map(|l| l.title));
        // The redirect check alone lets it through (the page is really there).
        let plain = reqwest::Client::builder().redirect(crate::public_check::redirects_public_only()).resolve("inside.example", std::net::SocketAddr::new(local, 0)).build().unwrap();
        let page = plain.get(format!("http://127.0.0.1:{from}/")).send().await.unwrap().text().await.unwrap();
        assert!(page.contains("secret"));
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn old_links_are_told_the_document_is_not_shared() {
        let share = Share::default();
        let assets = Assets::Proxy("http://127.0.0.1:9".into());
        let first = share.start(assets.clone(), "a.md".into(), "A".into()).await.unwrap();
        share.stop("a.md");
        // The server is still there: the old link gets a page saying so.
        let local = first.edit.replace(&first.address, "127.0.0.1");
        let r = reqwest::get(&local).await.expect("the server still answers");
        assert_eq!(r.status(), 404);
        assert!(r.text().await.unwrap().contains("isn't shared any more"));
        // Sharing again uses the same port.
        let again = share.start(assets, "b.md".into(), "B".into()).await.unwrap();
        assert_eq!(again.port, first.port);
        share.stop("b.md");
    }

    #[test]
    fn only_lookups_are_open_to_guests() {
        for c in ["archive_url", "save_doc", "read_doc", "folder_tree", "delete_doc", "connect_agent", "start_agent", "check_public"] {
            assert!(!GUEST_COMMANDS.contains(&c), "{c}");
        }
    }
}
