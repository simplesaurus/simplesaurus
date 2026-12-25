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
//! Members belong to an organisation (state.rs), whose shared folder they
//! all have in their apps. The server serves no web pages: only the
//! Simplesaurus app talks to it.
//!
//! Usage:
//!   simplesaurus-server setup "Organisation" "Your name"   the first organisation and its admin
//!   simplesaurus-server serve [--listen 0.0.0.0:8080] [--data ./data] [--public-url https://simplesaurus.example.nz]
//!   simplesaurus-server add-org "Name"
//!   simplesaurus-server add-member "Name" [--org "Organisation"] [--role edit|suggest|view] [--admin] [--label "Laptop"]
//!   simplesaurus-server add-key "Name" [--label "Phone"]      another key for a member
//!   simplesaurus-server disable-key "Name" "Label"            switch a key off (enable-key: on again)
//!   simplesaurus-server remove-key "Name" "Label"
//!   simplesaurus-server new-key "Name" [--label "Laptop"]     one new key in place of all of theirs
//!   simplesaurus-server remove-member "Name"
//!   simplesaurus-server members                               organisations, members and their keys
//!
//! Access keys are printed once and stored only as their SHA-256.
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

mod admin;
mod backup;
mod snapshot;
mod state;
use state::{Member, Role, Store};
use simplesaurus_relay::{BoxFuture, Relay, Site};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// Rooms one member may have open at once.
const ROOMS_PER_MEMBER: usize = 50;

// ---------------------------------------------------------------- the site

/// No web pages: a browser that opens a link is told to use the app.
struct NoSite;

const USE_THE_APP: &str = r#"<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Simplesaurus</title>
<style>body{font:16px/1.5 system-ui,sans-serif;margin:0;display:grid;place-items:center;min-height:100vh;background:#f5f6f8;color:#1f2328}main{max-width:28rem;padding:2rem}</style></head>
<body><main><h1>Open this in Simplesaurus</h1><p>This server works with the Simplesaurus app, not in a browser. Ask the person who shared it to invite you to their organisation, or to share it on their local network.</p></main></body></html>"#;

impl Site for NoSite {
    fn asset(&self, _path: String) -> BoxFuture<Response> {
        Box::pin(async { (StatusCode::NOT_FOUND, axum::response::Html(USE_THE_APP)).into_response() })
    }

    fn api(&self, _room: String, cmd: String, _args: serde_json::Value) -> BoxFuture<Result<serde_json::Value, (StatusCode, String)>> {
        Box::pin(async move { Err((StatusCode::NOT_IMPLEMENTED, format!("{} isn't available through this server", cmd.replace('_', " ")))) })
    }
}

// ------------------------------------------------------------- the rooms api

#[derive(Clone)]
struct App {
    relay: Relay,
    data: PathBuf,
    store: Arc<Store>,
    public_url: Arc<Mutex<Option<String>>>,
    started: std::time::Instant,
}

impl App {
    /// The member whose key this request carries.
    fn member(&self, headers: &HeaderMap) -> Result<Member, Response> {
        self.member_and_key(headers).map(|(m, _)| m)
    }

    /// The member making this request, and which of their keys they used.
    fn member_and_key(&self, headers: &HeaderMap) -> Result<(Member, state::Key), Response> {
        let auth = headers.get(header::AUTHORIZATION).and_then(|v| v.to_str().ok()).unwrap_or("");
        // "Bearer <key>", as the app sends it.
        let key = auth.strip_prefix("Bearer ").unwrap_or("").trim();
        self.store
            .member_and_key(key)
            .ok_or_else(|| (StatusCode::UNAUTHORIZED, "That access key isn't one this server knows, or it has been switched off. Ask its administrator.").into_response())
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
    format!("{}\u{0}{doc}", member.id)
}

async fn me(State(app): State<App>, headers: HeaderMap) -> Response {
    match app.member_and_key(&headers) {
        Ok((m, k)) => {
            let org = app.store.org(&m.org).map(|o| o.name).unwrap_or_default();
            Json(serde_json::json!({ "name": m.name, "organisation": org, "role": m.role, "org_admin": m.org_admin, "server_admin": m.server_admin, "key": k.label, "agent": k.agent, "server": env!("CARGO_PKG_VERSION") })).into_response()
        }
        Err(r) => r,
    }
}

#[derive(Deserialize)]
struct Join {
    /// The invitation link's token (what is after its "#").
    token: String,
    /// What to call this computer among the member's keys.
    #[serde(default)]
    computer: String,
}

/// Use an invitation: this computer's key, and who it now is. No key is
/// needed to ask: the token is the right to. Every refusal reads the same,
/// so nothing is learnt about tokens by guessing.
async fn join(State(app): State<App>, Json(req): Json<Join>) -> Response {
    match app.store.accept_invite(&req.token, &req.computer) {
        Ok((key, m)) => {
            let org = app.store.org(&m.org).map(|o| o.name).unwrap_or_default();
            Json(serde_json::json!({ "key": key, "name": m.name, "organisation": org, "role": m.role, "org_admin": m.org_admin })).into_response()
        }
        Err(e) => (StatusCode::GONE, e).into_response(),
    }
}

/// What an invitation link shows in a browser: how to use it in the app.
/// (The token is after the "#": the browser doesn't send it here.)
const JOIN_PAGE: &str = r#"<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Join in Simplesaurus</title>
<body style="font: 17px/1.5 system-ui, sans-serif; max-width: 34em; margin: 12vh auto; padding: 0 1.2em">
<h1 style="font-size: 1.4em">You've been invited to an organisation in Simplesaurus</h1>
<p>Press <b>Open in Simplesaurus</b>. Or copy this page's whole address, then in Simplesaurus open <b>Settings → Organisation</b> and paste it.</p>
<p>The link works once, for 7 days after it was made.</p>
<p><button onclick="location.href = 'simplesaurus://join?link=' + encodeURIComponent(location.href)" style="font: inherit; padding: .4em 1em">Open in Simplesaurus</button>
<button onclick="navigator.clipboard.writeText(location.href).then(() => this.textContent = 'Copied')" style="font: inherit; padding: .4em 1em">Copy the link</button></p>
<p style="color: #666; font-size: .9em">If <b>Open in Simplesaurus</b> does nothing, the app isn't installed here or is older than 0.3.0: copy the link and paste it instead.</p>"#;

async fn open_room(State(app): State<App>, headers: HeaderMap, Json(req): Json<OpenRoom>) -> Response {
    let member = match app.member(&headers) {
        Ok(m) => m,
        Err(r) => return r,
    };
    let key = room_key(&member, &req.doc);
    let mine = app.relay.room_keys().iter().filter(|k| k.starts_with(&format!("{}\u{0}", member.id))).count();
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

#[derive(Deserialize)]
struct Live {
    /// The document's path in the organisation's folder.
    path: String,
}

/// A path the app may name in the organisation's folder: a document, with
/// no step out of the folder.
fn org_doc_path(path: &str) -> Option<&str> {
    let path = path.trim().trim_start_matches('/');
    let ok = !path.is_empty() && path.len() <= 500 && path.split('/').all(|p| !p.is_empty() && p != "." && p != "..") && path.ends_with(".md");
    ok.then_some(path)
}

/// A document in the organisation's folder, open in a member's app: the
/// room everyone with it open shares (members' rooms, relay), and the
/// address this member connects to, with their role in the folder.
async fn org_live(State(app): State<App>, headers: HeaderMap, Json(req): Json<Live>) -> Response {
    let member = match app.member(&headers) {
        Ok(m) => m,
        Err(r) => return r,
    };
    let Some(path) = org_doc_path(&req.path) else {
        return (StatusCode::BAD_REQUEST, "That isn't a document in the organisation's folder.").into_response();
    };
    let t = app.relay.open_members(&format!("org:{}:{path}", member.org), "");
    let token = match member.role {
        Role::Edit => t.edit,
        Role::Suggest => t.suggest,
        Role::View => t.view,
    };
    let base = app.base(&headers);
    let socket = format!("{}/s/{token}/ws", base.replacen("https://", "wss://", 1).replacen("http://", "ws://", 1));
    Json(serde_json::json!({ "socket": socket, "role": member.role })).into_response()
}

#[derive(Deserialize)]
struct LiveRename {
    from: String,
    to: String,
}

/// A document open live got a new name (its title changed, and each app
/// renamed its file): its room is found under the new name too, so people
/// opening it now join the people already in it.
async fn org_live_rename(State(app): State<App>, headers: HeaderMap, Json(req): Json<LiveRename>) -> Response {
    let member = match app.member(&headers) {
        Ok(m) => m,
        Err(r) => return r,
    };
    if member.role == Role::View {
        return (StatusCode::FORBIDDEN, "Viewers can't rename documents.").into_response();
    }
    let (Some(from), Some(to)) = (org_doc_path(&req.from), org_doc_path(&req.to)) else {
        return (StatusCode::BAD_REQUEST, "That isn't a document in the organisation's folder.").into_response();
    };
    let room = |p: &str| format!("org:{}:{p}", member.org);
    if app.relay.alias(&room(from), &room(to)) {
        Json(serde_json::json!({ "renamed": true })).into_response()
    } else {
        (StatusCode::CONFLICT, Json(serde_json::json!({ "renamed": false }))).into_response()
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
    // /git/library.git: the member's own library; /git/org.git: their organisation's folder.
    let repo = if uri.path().starts_with("/git/org.git/") {
        backup::Repo { root: backup::org_root(&app.data, &member.org), name: "org.git", member: &member.name, may_push: member.role != Role::View }
    } else {
        backup::Repo { root: backup::repo_root(&app.data, &member.id), name: "library.git", member: &member.name, may_push: true }
    };
    backup::serve(repo, method, uri, headers, body).await
}

fn router(app: App) -> Router {
    let api = Router::new()
        .route("/api/me", get(me))
        .route("/api/rooms", post(open_room).delete(close_room))
        .route("/api/org/live", post(org_live))
        .route("/api/org/live/rename", post(org_live_rename))
        .route("/git/{*path}", axum::routing::any(git).layer(axum::extract::DefaultBodyLimit::max(backup::MAX_PUSH)))
        .route("/api/join", post(join))
        .route("/api/version", get(|| async { Json(serde_json::json!({ "server": "simplesaurus", "version": env!("CARGO_PKG_VERSION"), "api": admin::API_VERSION })) }))
        .route("/join", get(|| async { axum::response::Html(JOIN_PAGE) }))
        .route("/healthz", get(|| async { "ok" }))
        .merge(admin::routes())
        .with_state(app.clone());
    api.merge(app.relay.router(Arc::new(NoSite)))
}

// ---------------------------------------------------------------- commands

fn arg(args: &[String], name: &str) -> Option<String> {
    args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned()
}

/// The access key, with where it goes.
fn show_key(name: &str, key: &str) {
    println!("{name}'s access key (shown only now; enter it in Simplesaurus → Settings → Organisation):\n\n  {key}\n");
}

fn open_store(data: &std::path::Path) -> Store {
    Store::open(data).unwrap_or_else(|e| {
        eprintln!("{e}");
        std::process::exit(1)
    })
}

/// "5 minutes ago", "3 days ago": for the command line.
fn ago(secs: u64) -> String {
    let m = state::now().saturating_sub(secs) / 60;
    match m {
        0 => "just now".into(),
        1..=59 => format!("{m} minutes ago"),
        60..=2879 => format!("{} hours ago", m / 60),
        _ => format!("{} days ago", m / 1440),
    }
}

/// Run a command's result: print it, or the error and exit 1.
fn done(r: Result<(), String>) {
    if let Err(e) = r {
        eprintln!("{e}");
        std::process::exit(1);
    }
}

#[tokio::main]
async fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let data = PathBuf::from(arg(&args, "--data").or_else(|| std::env::var("SIMPLESAURUS_DATA").ok()).unwrap_or_else(|| "data".into()));
    let name = || args.get(1).filter(|n| !n.starts_with("--")).cloned();
    match args.first().map(String::as_str) {
        Some("setup") => done((|| {
            let (Some(org), Some(person)) = (name(), args.get(2).filter(|n| !n.starts_with("--"))) else {
                return Err("setup needs an organisation and your name: simplesaurus-server setup \"Acme\" \"Ollie\"".into());
            };
            let key = open_store(&data).setup(&org, person)?;
            println!("Set up {org}, with {person} as its admin and the server's.");
            show_key(person, &key);
            Ok(())
        })()),
        Some("add-org") => done((|| {
            let org = open_store(&data).add_org(&name().ok_or("add-org needs a name")?)?;
            println!("Added the organisation {}.", org.name);
            Ok(())
        })()),
        Some("add-member") => done((|| {
            let person = name().ok_or("add-member needs a name: simplesaurus-server add-member \"Sam\" --org \"Acme\"")?;
            let store = open_store(&data);
            // The organisation: as given, or the only one there is.
            let org = match arg(&args, "--org") {
                Some(o) => o,
                None => match store.orgs().as_slice() {
                    [only] => only.id.clone(),
                    [] => return Err("Set the server up first: simplesaurus-server setup \"Organisation\" \"Your name\"".into()),
                    _ => return Err("Which organisation? Add --org \"Name\".".into()),
                },
            };
            let role = arg(&args, "--role").map(|r| Role::parse(&r)).transpose()?.unwrap_or_default();
            let admin = args.iter().any(|a| a == "--admin");
            let label = arg(&args, "--label");
            let key = store.add_member(&person, &org, role, admin, false, label.as_deref())?;
            println!("Added {person}.");
            show_key(&person, &key);
            Ok(())
        })()),
        Some("add-key") => done((|| {
            let person = name().ok_or("add-key needs a name: simplesaurus-server add-key \"Sam\" --label \"Phone\"")?;
            let (key, k) = open_store(&data).add_key_of(&person, arg(&args, "--label").as_deref(), args.iter().any(|a| a == "--agent"))?;
            println!("Added the {} \"{}\" for {person}; their other keys still work.", if k.agent { "agent's key" } else { "key" }, k.label);
            show_key(&person, &key);
            Ok(())
        })()),
        Some(cmd @ ("disable-key" | "enable-key" | "remove-key")) => done((|| {
            let (Some(person), Some(which)) = (name(), args.get(2).filter(|n| !n.starts_with("--"))) else {
                return Err(format!("{cmd} needs a name and the key's label: simplesaurus-server {cmd} \"Sam\" \"Phone\""));
            };
            let store = open_store(&data);
            if cmd == "remove-key" {
                store.remove_key(&person, which)?;
                println!("Removed {person}'s key \"{which}\".");
            } else {
                let k = store.set_key(&person, which, Some(cmd == "enable-key"), None)?;
                println!("{person}'s key \"{}\" is {}.", k.label, if k.enabled { "switched on" } else { "switched off" });
            }
            Ok(())
        })()),
        Some("backup") => done((|| {
            let to = arg(&args, "--to").map(PathBuf::from).unwrap_or_else(|| snapshot::place(&data).0);
            let made = snapshot::make(&data, &to, state::now())?;
            println!("Backed up to {} ({} repositories, {} bytes). The newest {} backups are kept there.", made.dir.display(), made.repositories, made.bytes, snapshot::KEPT);
            Ok(())
        })()),
        Some("restore") => done((|| {
            let from = name().map(PathBuf::from).ok_or("restore needs a backup's folder: simplesaurus-server restore /backups/backup-1765000000 --data ./new-data")?;
            let n = snapshot::restore(&from, &data)?;
            println!("Restored {} into {} ({n} repositories). Start the server on it: simplesaurus-server serve --data {}", from.display(), data.display(), data.display());
            Ok(())
        })()),
        Some("invite") => done((|| {
            let person = name().ok_or("invite needs a name: simplesaurus-server invite \"Sam\" [--org \"Acme\"] [--role edit|suggest|view] [--admin]")?;
            let store = open_store(&data);
            let org = match arg(&args, "--org") {
                Some(o) => o,
                // A member's own; else the only one there is.
                None => match (store.member(&person), store.orgs().as_slice()) {
                    (Some(m), _) => m.org,
                    (None, [only]) => only.id.clone(),
                    (None, []) => return Err("Set the server up first: simplesaurus-server setup \"Organisation\" \"Your name\"".into()),
                    (None, _) => return Err("Which organisation? Add --org \"Name\".".into()),
                },
            };
            let role = arg(&args, "--role").map(|r| Role::parse(&r)).transpose()?.unwrap_or_default();
            let another = store.member(&person).is_some();
            let (token, _) = store.invite(&person, &org, role, args.iter().any(|a| a == "--admin"), "the server's console")?;
            println!("{}", if another { format!("A link for another of {person}'s computers:") } else { format!("An invitation for {person}:") });
            match arg(&args, "--public-url").or_else(|| std::env::var("SIMPLESAURUS_PUBLIC_URL").ok()) {
                Some(base) => println!("\n  {}\n", admin::invite_link(base.trim_end_matches('/'), &token)),
                None => println!("\n  <the server's address>/join#{token}\n\n(Put the server's address at the front, as members reach it: https://…)"),
            }
            println!("They paste it in Settings → Organisation in Simplesaurus. It works once, for 7 days, and is shown only now.");
            Ok(())
        })()),
        Some("new-key") => done((|| {
            let person = name().ok_or("new-key needs a name")?;
            let key = open_store(&data).new_member_key(&person, arg(&args, "--label").as_deref())?;
            println!("{person}'s old keys no longer work.");
            show_key(&person, &key);
            Ok(())
        })()),
        Some("remove-member") => done((|| {
            let person = name().ok_or("remove-member needs a name")?;
            open_store(&data).remove_member(&person)?;
            println!("Removed {person}: their key no longer works.");
            Ok(())
        })()),
        Some("members") => {
            let store = open_store(&data);
            for o in store.orgs() {
                println!("{}", o.name);
                for m in store.members(Some(&o.id)) {
                    let roles = [m.server_admin.then_some("server admin"), m.org_admin.then_some("admin")].into_iter().flatten().collect::<Vec<_>>();
                    println!("  {}  ({}{}{})", m.name, m.role.as_str(), if roles.is_empty() { "" } else { ", " }, roles.join(", "));
                    for k in &m.keys {
                        let used = if k.last_used == 0 { "never used".to_owned() } else { format!("last used {}", ago(k.last_used)) };
                        println!("    key \"{}\": {}, {used}", k.label, if k.enabled { "on" } else { "OFF" });
                    }
                }
            }
        }
        Some("serve") | None => serve(&args, data).await,
        Some(other) => eprintln!("Unknown command {other}. Commands: setup, serve, add-org, add-member, add-key, disable-key, enable-key, remove-key, new-key, remove-member, members"),
    }
}

async fn serve(args: &[String], data: PathBuf) {
    let listen = arg(args, "--listen").or_else(|| std::env::var("SIMPLESAURUS_LISTEN").ok()).unwrap_or_else(|| "0.0.0.0:8080".into());
    let public_url = arg(args, "--public-url").or_else(|| std::env::var("SIMPLESAURUS_PUBLIC_URL").ok());
    let store = Arc::new(open_store(&data));
    if store.orgs().is_empty() {
        eprintln!("Not set up yet: simplesaurus-server setup \"Organisation\" \"Your name\" --data {}", data.display());
    }
    let app = App { relay: Relay::default(), data: data.clone(), store: store.clone(), public_url: Arc::new(Mutex::new(public_url)), started: std::time::Instant::now() };
    // Kept documents: loaded now, saved every few seconds.
    app.relay.keep_in(data.join("rooms"));
    let saver = app.relay.clone();
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(3)).await;
            saver.save_kept();
        }
    });
    // When members were last seen: saved once a minute.
    let seen = store.clone();
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(60)).await;
            seen.save_seen();
        }
    });
    // A backup of the server's data once a day (checked every ten minutes,
    // so a server restarted often still makes its backups).
    let (backups_of, backups_log) = (data.clone(), store.clone());
    tokio::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_secs(600)).await;
            let data = backups_of.clone();
            let made = tokio::task::spawn_blocking(move || {
                let (to, _) = snapshot::place(&data);
                let due = snapshot::last(&to).is_none_or(|l| state::now().saturating_sub(l.at) >= snapshot::EVERY);
                due.then(|| snapshot::make(&data, &to, state::now()))
            })
            .await
            .ok()
            .flatten();
            if let Some(Err(e)) = made {
                eprintln!("The daily backup failed: {e}");
                backups_log.note("the server", "", format!("couldn't make the daily backup: {e}"));
            }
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
    let here_only = listener.local_addr().is_ok_and(|a| a.ip().is_loopback());
    if !here_only {
        eprintln!("Other computers can reach this address over plain HTTP, which shows access keys and documents to anyone on the way. Put HTTPS in front, and let only that reach the server: --listen 127.0.0.1:8080, or with Docker -p 127.0.0.1:8080:8080 (README.md, HTTPS).");
    }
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
    store.save_seen();
}

// The state's own tests are in state.rs.

#[cfg(test)]
mod tests {
    use super::*;
    use std::process::Command;

    /// A server on a free port, with Acme (Ollie edits, Vic views) and
    /// Globex (Gus edits). Returns the address and each member's key.
    async fn server(tag: &str) -> (String, PathBuf, [String; 3]) {
        let (addr, data, keys, _) = server_app(tag).await;
        (addr, data, keys)
    }

    async fn server_app(tag: &str) -> (String, PathBuf, [String; 3], App) {
        let data = std::env::temp_dir().join(format!("simplesaurus-server-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&data);
        let store = Store::open(&data).unwrap();
        let ollie = store.setup("Acme", "Ollie").unwrap();
        let vic = store.add_member("Vic", "Acme", Role::View, false, false, None).unwrap();
        store.add_org("Globex").unwrap();
        let gus = store.add_member("Gus", "Globex", Role::Edit, false, false, None).unwrap();
        let app = App { relay: Relay::default(), data: data.clone(), store: Arc::new(store), public_url: Arc::new(Mutex::new(None)), started: std::time::Instant::now() };
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = format!("http://{}", listener.local_addr().unwrap());
        let kept = app.clone();
        tokio::spawn(async move { axum::serve(listener, router(app)).await.unwrap() });
        (addr, data, [ollie, vic, gus], kept)
    }

    /// `git` as a member (their key in the Authorization header), in `dir`.
    fn git(dir: &std::path::Path, key: &str, args: &[&str]) -> std::process::Output {
        Command::new("git")
            .current_dir(dir)
            .args(["-c", &format!("http.extraHeader=Authorization: Bearer {key}"), "-c", "user.name=T", "-c", "user.email=t@example.com", "-c", "init.defaultBranch=main"])
            .args(args)
            .output()
            .unwrap()
    }

    /// POST JSON as a member over plain HTTP/1.1: the answer's JSON.
    async fn post(addr: &str, key: &str, path: &str, body: serde_json::Value) -> serde_json::Value {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let host = addr.trim_start_matches("http://");
        let mut tcp = tokio::net::TcpStream::connect(host).await.unwrap();
        let body = body.to_string();
        let req = format!("POST {path} HTTP/1.1\r\nHost: {host}\r\nAuthorization: Bearer {key}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
        tcp.write_all(req.as_bytes()).await.unwrap();
        let mut out = String::new();
        tcp.read_to_string(&mut out).await.unwrap();
        serde_json::from_str(out.split("\r\n\r\n").nth(1).unwrap_or("")).unwrap_or(serde_json::Value::Null)
    }

    /// A Yjs sync message: `kind` 0 (step 1), 1 (step 2) or 2 (update).
    fn sync_msg(kind: u8, payload: &[u8]) -> Vec<u8> {
        let mut m = vec![0, kind];
        simplesaurus_relay::keep::write_var_uint(&mut m, payload.len() as u64);
        m.extend_from_slice(payload);
        m
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn members_edit_a_shared_document_together() {
        use futures_util::{SinkExt, StreamExt};
        use tokio_tungstenite::tungstenite::Message;
        use yrs::{updates::decoder::Decode, updates::encoder::Encode, GetString, ReadTxn, Text, Transact};
        let (addr, data, [ollie, vic, _], app) = server_app("live").await;
        type Ws = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;
        async fn join(addr: &str, key: &str) -> (Ws, serde_json::Value) {
            let live = post(addr, key, "/api/org/live", serde_json::json!({ "path": "notes/plan.md" })).await;
            let (mut ws, _) = tokio_tungstenite::connect_async(format!("{}?name=T", live["socket"].as_str().unwrap())).await.unwrap();
            loop {
                if let Some(Ok(Message::Text(t))) = ws.next().await {
                    let v: serde_json::Value = serde_json::from_str(&t).unwrap();
                    if v["type"] == "admitted" {
                        return (ws, v);
                    }
                }
            }
        }
        // Ollie (edit) is first in: asked to fill the room, and does.
        let (mut a, admitted) = join(&addr, &ollie).await;
        assert_eq!((admitted["seed"].as_bool(), admitted["role"].as_str()), (Some(true), Some("edit")));
        let doc = yrs::Doc::new();
        let text = doc.get_or_insert_text("t");
        text.insert(&mut doc.transact_mut(), 0, "# Plan");
        let update = doc.transact().encode_state_as_update_v1(&yrs::StateVector::default());
        a.send(Message::Binary(sync_msg(2, &update).into())).await.unwrap();
        tokio::time::sleep(Duration::from_millis(100)).await;
        // Vic (view) joins after: not asked to fill it; gets the document when asking.
        let (mut b, admitted) = join(&addr, &vic).await;
        assert_eq!((admitted["seed"].as_bool(), admitted["role"].as_str()), (Some(false), Some("view")));
        b.send(Message::Binary(sync_msg(0, &yrs::StateVector::default().encode_v1()).into())).await.unwrap();
        let reply = loop {
            if let Some(Ok(Message::Binary(m))) = b.next().await {
                break m;
            }
        };
        assert_eq!(reply[..2], [0, 1], "step 2: the document");
        let got = yrs::Doc::new();
        let mut pos = 2;
        let len = simplesaurus_relay::keep::read_var_uint(&reply, &mut pos).unwrap() as usize;
        got.transact_mut().apply_update(yrs::Update::decode_v1(&reply[pos..pos + len]).unwrap()).unwrap();
        assert_eq!(got.get_or_insert_text("t").get_string(&got.transact()), "# Plan");
        // A viewer's change goes nowhere.
        b.send(Message::Binary(sync_msg(2, &update).into())).await.unwrap();
        let heard = tokio::time::timeout(Duration::from_millis(300), async {
            loop {
                // (Their request for the document is passed on; a change isn't.)
                if let Some(Ok(Message::Binary(m))) = a.next().await {
                    if m[..2] == [0, 2] {
                        return;
                    }
                }
            }
        })
        .await;
        assert!(heard.is_err(), "the viewer's update reached the editor");
        // Everyone gone: the room is too, and nothing was written to disk.
        a.close(None).await.unwrap();
        b.close(None).await.unwrap();
        tokio::time::sleep(Duration::from_millis(200)).await;
        assert!(app.relay.room_keys().is_empty());
        assert!(!data.join("rooms").exists() || std::fs::read_dir(data.join("rooms")).unwrap().next().is_none());
        std::fs::remove_dir_all(&data).unwrap();
    }

    type Ws = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

    /// Open `path` live as a member: the socket and its "admitted" message.
    async fn live_join(addr: &str, key: &str, path: &str) -> (Ws, serde_json::Value) {
        let live = post(addr, key, "/api/org/live", serde_json::json!({ "path": path })).await;
        let mut ws = connect(&format!("{}?name=T", live["socket"].as_str().unwrap())).await;
        loop {
            let m = next_msg(&mut ws).await;
            if m["type"] == "admitted" {
                return (ws, m);
            }
        }
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_viewer_alone_is_told_the_room_is_empty_and_never_fills_it() {
        let (addr, data, [ollie, vic, _]) = server("live-view-first").await;
        // Vic (view) is first in: not asked to fill it, and told at once
        // that there is nothing to wait for yet.
        let (_v, admitted) = live_join(&addr, &vic, "notes/plan.md").await;
        assert_eq!((admitted["seed"].as_bool(), admitted["empty"].as_bool()), (Some(false), Some(true)), "{admitted}");
        // Ollie (edit) comes next and is the one asked to fill it.
        let (_o, admitted) = live_join(&addr, &ollie, "notes/plan.md").await;
        assert_eq!((admitted["seed"].as_bool(), admitted["empty"].as_bool()), (Some(true), Some(true)), "{admitted}");
        std::fs::remove_dir_all(&data).unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_live_document_given_a_new_title_keeps_its_room() {
        let (addr, data, [ollie, vic, gus], app) = server_app("live-rename").await;
        let (_a, _) = live_join(&addr, &ollie, "notes/plan.md").await;
        let (_b, _) = live_join(&addr, &ollie, "notes/plan.md").await;
        // The title changes: each app renames its file, and says so.
        let renamed = post(&addr, &ollie, "/api/org/live/rename", serde_json::json!({ "from": "notes/plan.md", "to": "notes/budget.md" })).await;
        assert_eq!(renamed["renamed"], true, "{renamed}");
        // Someone opening it under its new name is in the same room.
        let (_c, admitted) = live_join(&addr, &ollie, "notes/budget.md").await;
        assert_eq!(admitted["seed"].as_bool(), Some(false), "{admitted}");
        let keys = app.relay.room_keys();
        assert_eq!((keys.len(), app.relay.people(&keys[0])), (1, 3), "{keys:?}");
        // A second app saying the same is fine; a viewer, someone in
        // another organisation, or a name another open document has, isn't.
        assert_eq!(post(&addr, &ollie, "/api/org/live/rename", serde_json::json!({ "from": "notes/plan.md", "to": "notes/budget.md" })).await["renamed"], true);
        assert_ne!(post(&addr, &vic, "/api/org/live/rename", serde_json::json!({ "from": "notes/budget.md", "to": "notes/x.md" })).await["renamed"], true);
        assert_ne!(post(&addr, &gus, "/api/org/live/rename", serde_json::json!({ "from": "notes/budget.md", "to": "notes/y.md" })).await["renamed"], true);
        let (_d, _) = live_join(&addr, &ollie, "notes/other.md").await;
        assert_ne!(post(&addr, &ollie, "/api/org/live/rename", serde_json::json!({ "from": "notes/budget.md", "to": "notes/other.md" })).await["renamed"], true);
        assert_eq!(app.relay.room_keys().len(), 2, "two documents stay two rooms");
        std::fs::remove_dir_all(&data).unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_second_editor_waits_while_the_room_is_filled_and_fills_it_if_the_first_leaves() {
        use futures_util::SinkExt;
        use tokio_tungstenite::tungstenite::Message;
        use yrs::{ReadTxn, Text, Transact};
        let (addr, data, [ollie, _, _]) = server("live-second-editor").await;
        // Two of Ollie's computers open the same document at once.
        let (mut first, admitted) = live_join(&addr, &ollie, "notes/plan.md").await;
        assert_eq!(admitted["seed"].as_bool(), Some(true));
        let (mut second, admitted) = live_join(&addr, &ollie, "notes/plan.md").await;
        // Not asked to fill it too (that doubled the text): told it is
        // being filled.
        assert_eq!((admitted["seed"].as_bool(), admitted["empty"].as_bool()), (Some(false), Some(true)), "{admitted}");
        // The first leaves before filling it: the second is asked to.
        first.close(None).await.unwrap();
        let asked = loop {
            let m = next_msg(&mut second).await;
            if m.get("binary").is_none() && m["type"] != "peers" {
                break m;
            }
        };
        assert_eq!(asked, serde_json::json!({ "type": "seed" }));
        // Once it has a document, someone new is told it isn't empty.
        let doc = yrs::Doc::new();
        doc.get_or_insert_text("t").insert(&mut doc.transact_mut(), 0, "# Plan");
        let update = doc.transact().encode_state_as_update_v1(&yrs::StateVector::default());
        second.send(Message::Binary(sync_msg(2, &update).into())).await.unwrap();
        tokio::time::sleep(Duration::from_millis(100)).await;
        let (_third, admitted) = live_join(&addr, &ollie, "notes/plan.md").await;
        assert_eq!((admitted["seed"].as_bool(), admitted["empty"].as_bool()), (Some(false), Some(false)), "{admitted}");
        std::fs::remove_dir_all(&data).unwrap();
    }

    /// The next message on a socket: text as JSON, a binary one as
    /// `{"binary": true}`, the socket closing as `{"closed": true}`.
    async fn next_msg(ws: &mut Ws) -> serde_json::Value {
        use futures_util::StreamExt;
        use tokio_tungstenite::tungstenite::Message;
        loop {
            match tokio::time::timeout(Duration::from_secs(10), ws.next()).await.expect("no message in 10 s") {
                Some(Ok(Message::Text(t))) => return serde_json::from_str(&t).unwrap(),
                Some(Ok(Message::Binary(_))) => return serde_json::json!({ "binary": true }),
                Some(Ok(Message::Close(_))) | None | Some(Err(_)) => return serde_json::json!({ "closed": true }),
                Some(Ok(_)) => {}
            }
        }
    }

    /// A host's room on a relay served on a free port: the relay, the
    /// address of each link's socket by role.
    async fn host_room() -> (Relay, impl Fn(&str) -> String) {
        let relay = Relay::default();
        let tokens = relay.open("notes.md", "Notes");
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let router = relay.router(Arc::new(NoSite));
        tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        let socket = move |role: &str| {
            let tok = match role {
                "host" => &tokens.host,
                "edit" => &tokens.edit,
                "suggest" => &tokens.suggest,
                _ => &tokens.view,
            };
            format!("ws://{addr}/s/{tok}/ws?name={role}")
        };
        (relay, socket)
    }

    async fn connect(url: &str) -> Ws {
        tokio_tungstenite::connect_async(url).await.unwrap().0
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_guest_on_a_link_that_needs_a_code_sees_and_changes_nothing_until_let_in() {
        use futures_util::SinkExt;
        use tokio_tungstenite::tungstenite::Message;
        let (_relay, socket) = host_room().await;
        let update = || Message::Binary(sync_msg(2, b"change").into());
        let mut host = connect(&socket("host")).await;
        assert_eq!(next_msg(&mut host).await["type"], "admitted");
        assert_eq!(next_msg(&mut host).await["type"], "peers");

        // A guest on the edit link waits, with a code; the host hears only
        // that the people in the room changed (no one new is in).
        let mut early = connect(&socket("edit")).await;
        let waiting = next_msg(&mut early).await;
        assert_eq!(waiting["type"], "waiting", "{waiting}");
        assert_eq!(next_msg(&mut host).await, serde_json::json!({ "type": "peers", "people": [] }));
        // A change sent while waiting goes nowhere: the next thing the host
        // hears is the guest leaving.
        early.send(update()).await.unwrap();
        early.close(None).await.unwrap();
        assert_eq!(next_msg(&mut host).await["type"], "peers", "a waiting guest's change reached the host");

        let mut guest = connect(&socket("edit")).await;
        let code = next_msg(&mut guest).await["code"].as_str().unwrap().to_owned();
        assert_eq!(next_msg(&mut host).await["type"], "peers");
        // The host's change doesn't reach a guest still waiting.
        host.send(update()).await.unwrap();
        // A wrong code lets no one in.
        let wrong = if code == "10" { "11" } else { "10" };
        host.send(Message::Text(serde_json::json!({ "type": "admit", "code": wrong }).to_string().into())).await.unwrap();
        let r = next_msg(&mut host).await;
        assert_eq!((r["type"].as_str(), r["ok"].as_bool()), (Some("admit-result"), Some(false)), "{r}");
        assert_eq!(next_msg(&mut host).await["type"], "peers");
        // The right one does: the guest's next message is that they're in.
        host.send(Message::Text(serde_json::json!({ "type": "admit", "code": code }).to_string().into())).await.unwrap();
        let r = next_msg(&mut host).await;
        assert_eq!((r["type"].as_str(), r["ok"].as_bool(), r["role"].as_str()), (Some("admit-result"), Some(true), Some("edit")), "{r}");
        let people = next_msg(&mut host).await;
        assert_eq!(people["people"].as_array().map(Vec::len), Some(1), "{people}");
        let admitted = next_msg(&mut guest).await;
        assert_eq!(admitted["type"], "admitted", "the host's change reached a waiting guest: {admitted}");
        // Now changes go both ways.
        host.send(update()).await.unwrap();
        assert_eq!(next_msg(&mut guest).await, serde_json::json!({ "binary": true }));
        guest.send(update()).await.unwrap();
        assert_eq!(next_msg(&mut host).await, serde_json::json!({ "binary": true }));

        // Removed: told so, and the socket closes.
        host.send(Message::Text(serde_json::json!({ "type": "remove", "id": admitted["id"] }).to_string().into())).await.unwrap();
        assert_eq!(next_msg(&mut guest).await["type"], "removed");
        assert_eq!(next_msg(&mut guest).await, serde_json::json!({ "closed": true }));
        assert_eq!(next_msg(&mut host).await["people"], serde_json::json!([]));
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_full_document_turns_the_next_guest_away() {
        let (relay, socket) = host_room().await;
        let mut host = connect(&socket("host")).await;
        assert_eq!(next_msg(&mut host).await["type"], "admitted");
        // View links let people in at once.
        let mut guests = Vec::new();
        for _ in 1..simplesaurus_relay::MAX_PEOPLE {
            let mut g = connect(&socket("view")).await;
            assert_eq!(next_msg(&mut g).await["type"], "admitted");
            guests.push(g);
        }
        assert_eq!(relay.people("notes.md"), simplesaurus_relay::MAX_PEOPLE);
        let mut one_more = connect(&socket("view")).await;
        assert_eq!(next_msg(&mut one_more).await, serde_json::json!({ "type": "full" }));
        assert_eq!(next_msg(&mut one_more).await, serde_json::json!({ "closed": true }));
        assert_eq!(relay.people("notes.md"), simplesaurus_relay::MAX_PEOPLE);
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn an_organisation_shares_one_folder_by_role() {
        let (addr, data, [ollie, vic, gus]) = server("org-git").await;
        let url = format!("{addr}/git/org.git");
        let work = data.join("work");
        std::fs::create_dir_all(&work).unwrap();
        let w = |name: &str| work.join(name);
        // Ollie (edit) pushes a document to Acme's folder.
        assert!(git(&work, &ollie, &["clone", "-q", &url, "ollie"]).status.success());
        std::fs::write(w("ollie").join("plan.md"), "# Plan\n").unwrap();
        git(&w("ollie"), &ollie, &["add", "."]);
        git(&w("ollie"), &ollie, &["commit", "-qm", "plan"]);
        let push = git(&w("ollie"), &ollie, &["push", "-q", "origin", "HEAD:main"]);
        assert!(push.status.success(), "{}", String::from_utf8_lossy(&push.stderr));
        // Vic (view) reads it, but can't push.
        assert!(git(&work, &vic, &["clone", "-q", &url, "vic"]).status.success());
        assert_eq!(std::fs::read_to_string(w("vic").join("plan.md")).unwrap(), "# Plan\n");
        std::fs::write(w("vic").join("plan.md"), "# Changed\n").unwrap();
        git(&w("vic"), &vic, &["commit", "-qam", "change"]);
        let refused = git(&w("vic"), &vic, &["push", "-q", "origin", "HEAD:main"]);
        assert!(!refused.status.success());
        // Gus, in another organisation, gets his own (empty) folder, never Acme's.
        assert!(git(&work, &gus, &["clone", "-q", &url, "gus"]).status.success());
        assert!(!w("gus").join("plan.md").exists());
        // And a wrong key gets nowhere.
        assert!(!git(&work, "plk_wrong", &["clone", "-q", &url, "nobody"]).status.success());
        // The repositories are where the admin pages will measure them.
        let acme = Store::open(&data).unwrap().orgs()[0].id.clone();
        assert!(backup::org_root(&data, &acme).join("org.git/HEAD").exists());
        std::fs::remove_dir_all(&data).unwrap();
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn a_members_own_library_is_theirs_alone() {
        let (addr, data, [ollie, vic, gus]) = server("library-git").await;
        let url = format!("{addr}/git/library.git");
        let work = data.join("work");
        std::fs::create_dir_all(&work).unwrap();
        let w = |name: &str| work.join(name);
        // Ollie backs up a private document.
        assert!(git(&work, &ollie, &["clone", "-q", &url, "ollie"]).status.success());
        std::fs::write(w("ollie").join("diary.md"), "# Diary\n").unwrap();
        git(&w("ollie"), &ollie, &["add", "."]);
        git(&w("ollie"), &ollie, &["commit", "-qm", "diary"]);
        let push = git(&w("ollie"), &ollie, &["push", "-q", "origin", "HEAD:main"]);
        assert!(push.status.success(), "{}", String::from_utf8_lossy(&push.stderr));
        // A colleague in the same organisation, and a member of another,
        // each reach a library of their own: never Ollie's.
        for (who, key) in [("vic", &vic), ("gus", &gus)] {
            assert!(git(&work, key, &["clone", "-q", &url, who]).status.success());
            assert!(!w(who).join("diary.md").exists(), "{who} can read another member's library");
        }
        // Ollie, on another computer, gets it back.
        assert!(git(&work, &ollie, &["clone", "-q", &url, "ollie-again"]).status.success());
        assert_eq!(std::fs::read_to_string(w("ollie-again").join("diary.md")).unwrap(), "# Diary\n");
        std::fs::remove_dir_all(&data).unwrap();
    }
}
