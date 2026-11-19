//! Simplesaurus Server: shares Simplesaurus documents with people on any network.
//!
//! The desktop app, signed in with a member's access key, asks the server
//! to open a room for a document and connects to it as the host; anyone
//! with one of the room's links opens Simplesaurus in their browser and edits,
//! suggests or views, after the host lets them in by their code, exactly
//! as on the local network (the rooms are the same `simplesaurus-relay`
//! library). The server keeps no documents: a room ends when its host
//! leaves.
//!
//! Usage:
//!   simplesaurus-server serve [--listen 0.0.0.0:8080] [--data ./data] [--public-url https://simplesaurus.example.nz]
//!   simplesaurus-server add-member "Name"      prints the new member's access key (shown once)
//!   simplesaurus-server remove-member "Name"
//!   simplesaurus-server members
//!
//! HTTPS: run it behind something that provides it (Cloudflare Tunnel,
//! Caddy, nginx); `--public-url` is the address people use.

use axum::{
    body::Body,
    extract::State,
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use include_dir::{include_dir, Dir};

mod backup;
use simplesaurus_relay::{BoxFuture, Relay, Site};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// The web app (the same page the desktop app shows), built in.
static WEB: Dir = include_dir!("$CARGO_MANIFEST_DIR/../dist");

/// Rooms one member may have open at once.
const ROOMS_PER_MEMBER: usize = 50;

#[derive(Serialize, Deserialize, Clone)]
struct Member {
    name: String,
    /// SHA-256 of the access key: the key itself is never stored.
    key_sha256: String,
    created: u64,
}

fn members_file(data: &Path) -> PathBuf {
    data.join("members.json")
}

fn load_members(data: &Path) -> Vec<Member> {
    std::fs::read_to_string(members_file(data)).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

fn save_members(data: &Path, members: &[Member]) -> std::io::Result<()> {
    std::fs::create_dir_all(data)?;
    // Written beside, then moved into place: a crash never loses the list.
    let file = members_file(data);
    let tmp = file.with_extension("tmp");
    std::fs::write(&tmp, serde_json::to_string_pretty(members).unwrap())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600))?;
    }
    std::fs::rename(&tmp, &file)
}

fn sha256(s: &str) -> String {
    Sha256::digest(s.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

fn new_key() -> String {
    let mut b = [0u8; 24];
    rand::thread_rng().fill_bytes(&mut b);
    format!("plk_{}", b.iter().map(|x| format!("{x:02x}")).collect::<String>())
}

// ---------------------------------------------------------------- the site

struct WebSite;

impl Site for WebSite {
    fn asset(&self, path: String) -> BoxFuture<Response> {
        Box::pin(async move {
            let clean = path.split('?').next().unwrap_or(&path).trim_start_matches('/');
            let clean = if clean.is_empty() { "index.html" } else { clean };
            match WEB.get_file(clean) {
                Some(f) => {
                    let mime = mime_guess::from_path(clean).first_or_octet_stream();
                    let cache = if clean.starts_with("assets/") { "public, max-age=31536000, immutable" } else { "no-cache" };
                    Response::builder().header(header::CONTENT_TYPE, mime.as_ref()).header(header::CACHE_CONTROL, cache).body(Body::from(f.contents())).unwrap()
                }
                None => StatusCode::NOT_FOUND.into_response(),
            }
        })
    }

    fn api(&self, _room: String, cmd: String, _args: serde_json::Value) -> BoxFuture<Result<serde_json::Value, (StatusCode, String)>> {
        // Lookups (citations from a web address, …) run on the host's
        // computer on the local network; this server doesn't fetch pages.
        Box::pin(async move { Err((StatusCode::NOT_IMPLEMENTED, format!("{} isn't available through this server", cmd.replace('_', " ")))) })
    }
}

// ------------------------------------------------------------- the rooms api

#[derive(Clone)]
struct App {
    relay: Relay,
    data: PathBuf,
    public_url: Arc<Mutex<Option<String>>>,
}

impl App {
    /// The member whose key this request carries.
    fn member(&self, headers: &HeaderMap) -> Result<Member, Response> {
        let auth = headers.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()).unwrap_or("");
        // "Bearer <key>", as the app sends it.
        let key = auth.strip_prefix("Bearer ").unwrap_or("").trim();
        let hash = sha256(key);
        load_members(&self.data)
            .into_iter()
            .find(|m| !key.is_empty() && m.key_sha256 == hash)
            .ok_or_else(|| (StatusCode::UNAUTHORIZED, "That access key isn't one this server knows. Ask its administrator for one.").into_response())
    }

    /// The address links are made from: --public-url, else the request's own.
    fn base(&self, headers: &HeaderMap) -> String {
        if let Some(u) = self.public_url.lock().unwrap().clone() {
            return u.trim_end_matches('/').to_owned();
        }
        let host = headers.get("x-forwarded-host").or_else(|| headers.get(header::HOST)).and_then(|v| v.to_str().ok()).unwrap_or("localhost");
        let proto = headers.get("x-forwarded-proto").and_then(|v| v.to_str().ok()).unwrap_or("http");
        format!("{proto}://{host}")
    }
}

#[derive(Deserialize)]
struct OpenRoom {
    /// The document's id in the member's library.
    doc: String,
    title: String,
    /// Keep it open (and its document on the server) while the host is away.
    #[serde(default)]
    keep: bool,
}

#[derive(Serialize)]
struct RoomLinks {
    /// Kept open while the host is away.
    kept: bool,
    host: String,
    /// The host's websocket address (wss:// behind HTTPS).
    host_socket: String,
    view: String,
    suggest: String,
    edit: String,
}

fn room_key(member: &Member, doc: &str) -> String {
    format!("{}\u{0}{doc}", member.key_sha256)
}

async fn me(State(app): State<App>, headers: HeaderMap) -> Response {
    match app.member(&headers) {
        Ok(m) => Json(serde_json::json!({ "name": m.name, "server": env!("CARGO_PKG_VERSION") })).into_response(),
        Err(r) => r,
    }
}

async fn open_room(State(app): State<App>, headers: HeaderMap, Json(req): Json<OpenRoom>) -> Response {
    let member = match app.member(&headers) {
        Ok(m) => m,
        Err(r) => return r,
    };
    let key = room_key(&member, &req.doc);
    let mine = app.relay.room_keys().iter().filter(|k| k.starts_with(&format!("{}\u{0}", member.key_sha256))).count();
    if mine >= ROOMS_PER_MEMBER && !app.relay.room_keys().contains(&key) {
        return (StatusCode::TOO_MANY_REQUESTS, "Too many documents shared at once: stop sharing one first.").into_response();
    }
    let title: String = req.title.chars().filter(|c| !c.is_control()).take(200).collect();
    let t = app.relay.open_kept(&key, &title, req.keep);
    let base = app.base(&headers);
    let socket = format!("{}/s/{}/ws", base.replacen("https://", "wss://", 1).replacen("http://", "ws://", 1), t.host);
    let url = |tok: &str| format!("{base}/s/{tok}");
    Json(RoomLinks { kept: app.relay.is_kept(&key), host_socket: socket, view: url(&t.view), suggest: url(&t.suggest), edit: url(&t.edit), host: t.host }).into_response()
}

async fn close_room(State(app): State<App>, headers: HeaderMap, Json(req): Json<OpenRoom>) -> Response {
    match app.member(&headers) {
        Ok(m) => {
            app.relay.close(&room_key(&m, &req.doc));
            StatusCode::NO_CONTENT.into_response()
        }
        Err(r) => r,
    }
}

/// The member's library repository (git's smart HTTP), for backup and sync.
async fn git(State(app): State<App>, method: axum::http::Method, uri: axum::http::Uri, headers: HeaderMap, body: Body) -> Response {
    let member = match app.member(&headers) {
        Ok(m) => m,
        Err(mut r) => {
            // Lets plain git clients know to send credentials.
            r.headers_mut().insert(header::WWW_AUTHENTICATE, "Bearer realm=\"Simplesaurus\"".parse().unwrap());
            return r;
        }
    };
    backup::serve(backup::repo_root(&app.data, &member.key_sha256), &member.name, method, uri, headers, body).await
}

fn router(app: App) -> Router {
    let api = Router::new()
        .route("/api/me", get(me))
        .route("/api/rooms", post(open_room).delete(close_room))
        .route("/git/{*path}", axum::routing::any(git).layer(axum::extract::DefaultBodyLimit::max(backup::MAX_PUSH)))
        .route("/healthz", get(|| async { "ok" }))
        .with_state(app.clone());
    api.merge(app.relay.router(Arc::new(WebSite)))
}

// ---------------------------------------------------------------- commands

fn arg(args: &[String], name: &str) -> Option<String> {
    args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned()
}

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let data = PathBuf::from(arg(&args, "--data").or_else(|| std::env::var("SIMPLESAURUS_DATA").ok()).unwrap_or_else(|| "data".into()));
    match args.first().map(String::as_str) {
        Some("add-member") => {
            let Some(name) = args.get(1).filter(|n| !n.starts_with("--")) else { return eprintln!("add-member needs a name: simplesaurus-server add-member \"Ollie\"") };
            let mut members = load_members(&data);
            if members.iter().any(|m| &m.name == name) {
                return eprintln!("There is already a member called {name}. Remove them first to give a new key.");
            }
            let key = new_key();
            let created = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
            members.push(Member { name: name.clone(), key_sha256: sha256(&key), created });
            save_members(&data, &members).expect("couldn't save the members file");
            println!("Added {name}. Their access key (shown only now; enter it in Simplesaurus → Settings → Sharing server):\n\n  {key}\n");
        }
        Some("remove-member") => {
            let Some(name) = args.get(1) else { return eprintln!("remove-member needs a name") };
            let mut members = load_members(&data);
            let before = members.len();
            members.retain(|m| &m.name != name);
            save_members(&data, &members).expect("couldn't save the members file");
            println!("{}", if members.len() < before { format!("Removed {name}: their key no longer works.") } else { format!("No member called {name}.") });
        }
        Some("members") => {
            for m in load_members(&data) {
                println!("{}", m.name);
            }
        }
        Some("serve") | None => {
            let listen = arg(&args, "--listen").or_else(|| std::env::var("SIMPLESAURUS_LISTEN").ok()).unwrap_or_else(|| "0.0.0.0:8080".into());
            let public_url = arg(&args, "--public-url").or_else(|| std::env::var("SIMPLESAURUS_PUBLIC_URL").ok());
            if load_members(&data).is_empty() {
                eprintln!("No members yet: add one with  simplesaurus-server add-member \"Your name\" --data {}", data.display());
            }
            let app = App { relay: Relay::default(), data: data.clone(), public_url: Arc::new(Mutex::new(public_url)) };
            // Kept documents: loaded now, saved every few seconds.
            app.relay.keep_in(data.join("rooms"));
            let saver = app.relay.clone();
            tokio::spawn(async move {
                loop {
                    tokio::time::sleep(Duration::from_secs(3)).await;
                    saver.save_kept();
                }
            });
            // Rooms whose host never connected close after two minutes.
            let relay = app.relay.clone();
            tokio::spawn(async move {
                loop {
                    tokio::time::sleep(Duration::from_secs(30)).await;
                    relay.reap(Duration::from_secs(120));
                }
            });
            let final_save = app.relay.clone();
            let listener = tokio::net::TcpListener::bind(&listen).await.unwrap_or_else(|e| panic!("couldn't listen on {listen}: {e}"));
            println!("Simplesaurus Server {} listening on {listen}", env!("CARGO_PKG_VERSION"));
            axum::serve(listener, router(app))
                .with_graceful_shutdown(async {
                    // Ctrl+C, or a stop from Docker or systemd (SIGTERM).
                    #[cfg(unix)]
                    {
                        let mut term = tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()).expect("signals");
                        tokio::select! { _ = tokio::signal::ctrl_c() => {}, _ = term.recv() => {} }
                    }
                    #[cfg(not(unix))]
                    let _ = tokio::signal::ctrl_c().await;
                })
                .await
                .unwrap();
            final_save.save_kept();
        }
        Some(other) => eprintln!("Unknown command {other}. Commands: serve, add-member, remove-member, members"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keys_are_long_random_and_stored_only_as_hashes() {
        let (a, b) = (new_key(), new_key());
        assert!(a.starts_with("plk_") && a.len() == 52 && a != b);
        let dir = std::env::temp_dir().join(format!("simplesaurus-server-{}", std::process::id()));
        save_members(&dir, &[Member { name: "A".into(), key_sha256: sha256(&a), created: 0 }]).unwrap();
        let text = std::fs::read_to_string(members_file(&dir)).unwrap();
        assert!(!text.contains(&a) && text.contains(&sha256(&a)));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_web_app_is_built_in() {
        assert!(WEB.get_file("index.html").is_some(), "build the web app first: npm run build");
    }
}
