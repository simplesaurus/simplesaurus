//! Simplesaurus's shared-document rooms, used by the desktop app (sharing on
//! the local network) and by Simplesaurus Server (sharing across networks).
//!
//! Each shared document is a *room* with a random link per role (view,
//! suggest, edit) and one for the host. A guest's browser connects to a
//! link's websocket:
//!
//! - binary messages are the Yjs collaboration protocol (y-websocket
//!   framing: sync and awareness), relayed to everyone in the room. From
//!   view-only guests, document changes are dropped here, so view-only
//!   holds even against a modified browser;
//! - text messages are control messages (JSON). A guest who opens a link is
//!   given a two-digit code ({"type":"waiting","code":"42"}) and waits. The
//!   host isn't told: the guest asks them, and the host types the code in
//!   ({"type":"admit","code":"42"}, answered with {"type":"admit-result"});
//!   the guest then gets {"type":"admitted"} with the role their link
//!   gives. The host can remove people, and when the host leaves the room
//!   ends ({"type":"ended"}).
//!
//! Where the page itself and the guests' lookups come from is up to the
//! program using this (a [`Site`]).

pub mod keep;

use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        Path, Query, State,
    },
    http::{StatusCode, Uri},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use futures_util::{SinkExt, StreamExt};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::future::Future;
use std::pin::Pin;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use tokio::sync::{mpsc, Notify};

/// Lock a mutex, carrying on if a thread panicked while holding it: one
/// room's mishap mustn't stop every room.
fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

pub type BoxFuture<T> = Pin<Box<dyn Future<Output = T> + Send>>;

/// What a program serving rooms provides: the page and its files, and the
/// few lookups guests may ask of it.
pub trait Site: Send + Sync + 'static {
    /// A file of the web app ("index.html", "assets/…").
    fn asset(&self, path: String) -> BoxFuture<Response>;
    /// A guest's request (cite_url, …) from the shared document `room`:
    /// the result, or a status and message.
    fn api(&self, room: String, cmd: String, args: serde_json::Value) -> BoxFuture<Result<serde_json::Value, (StatusCode, String)>>;
}

#[derive(Clone)]
struct Ctx {
    relay: Relay,
    site: Arc<dyn Site>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Host,
    Edit,
    Suggest,
    View,
}

struct Peer {
    name: String,
    role: Role,
    admitted: bool,
    /// The code a waiting guest gives the host.
    code: String,
    /// Their session key, once let in: it goes when they do.
    session: Option<String>,
    /// Their pass to a kept room: it goes if the host removes them.
    pass: Option<String>,
    tx: Out,
}

/// The most that waits to be sent to one person, in bytes. Someone whose
/// connection takes nothing (or who stops reading on purpose) is dropped
/// when more would wait; their app joins again and asks for the document.
const MAX_WAITING: usize = 8 << 20;

/// The biggest cursor-and-name message: they are a few hundred bytes.
const MAX_AWARENESS: usize = 64 << 10;

/// Where messages to one person wait to be sent.
#[derive(Clone)]
struct Out {
    tx: mpsc::UnboundedSender<Message>,
    waiting: Arc<AtomicUsize>,
    /// Told when too much waits: the connection is to end.
    over: Arc<Notify>,
}

fn size(m: &Message) -> usize {
    match m {
        Message::Binary(b) => b.len(),
        Message::Text(t) => t.len(),
        _ => 0,
    }
}

impl Out {
    fn new() -> (Out, mpsc::UnboundedReceiver<Message>) {
        let (tx, rx) = mpsc::unbounded_channel();
        (Out { tx, waiting: Default::default(), over: Default::default() }, rx)
    }

    /// Queue a message; false when it can't be. (One message is always
    /// taken when none waits, however big the document it carries.)
    fn send(&self, m: Message) -> bool {
        let n = size(&m);
        let before = self.waiting.fetch_add(n, Ordering::Relaxed);
        if before > 0 && before + n > MAX_WAITING {
            self.waiting.fetch_sub(n, Ordering::Relaxed);
            self.over.notify_one();
            return false;
        }
        self.tx.send(m).is_ok()
    }

    fn sent(&self, n: usize) {
        self.waiting.fetch_sub(n, Ordering::Relaxed);
    }
}

struct Room {
    title: String,
    created: std::time::Instant,
    tokens: HashMap<String, Role>,
    peers: HashMap<u64, Peer>,
    /// Roles whose guests need the host to enter their code. View links
    /// start open; edit and suggest links start needing a code.
    verify: Vec<Role>,
    /// Kept open while the host is away (keep.rs).
    kept: Option<keep::Kept>,
    /// Session keys of guests who were let in: what the lookups (/api)
    /// require, so a link alone isn't enough to use them.
    sessions: std::collections::HashSet<String>,
    /// A room for members of an organisation (see [`Relay::open_members`]):
    /// no host, its document held in memory only, closed when the last
    /// person leaves.
    members: bool,
    /// Someone has been asked to fill the members' room from their file.
    seeded: bool,
    /// Who that is, until the room has a document.
    seeder: Option<u64>,
}

/// The most people in one document at once.
pub const MAX_PEOPLE: usize = 50;

#[derive(Default)]
struct Inner {
    /// Room key (a document) -> room.
    rooms: HashMap<String, Room>,
    /// Other keys for an open room: a document's new name while it is open
    /// (see [`Relay::alias`]). Gone when the room closes.
    aliases: HashMap<String, String>,
    next_peer: u64,
}

impl Inner {
    /// The room `key` names, directly or by an alias.
    fn key_of(&self, key: &str) -> String {
        self.aliases.get(key).filter(|k| self.rooms.contains_key(*k)).cloned().unwrap_or_else(|| key.to_owned())
    }
}

/// Every shared document's room. Cheap to clone (shared inside).
#[derive(Clone, Default)]
pub struct Relay {
    inner: Arc<Mutex<Inner>>,
    /// Where kept rooms are saved (none: rooms can't be kept).
    store: Arc<Mutex<Option<std::path::PathBuf>>>,
    /// Called (with the room's key) when a room closes: its host left or it
    /// was stopped.
    on_close: Arc<Mutex<Option<Arc<dyn Fn(&str) + Send + Sync>>>>,
}

fn token() -> String {
    let mut b = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut b);
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// Messages a peer may send on to the room, by role. The message type and
/// the sync kind are read as numbers, as every Yjs reader reads them, so a
/// longer spelling of a number is the same number here too.
pub fn allowed(role: Role, msg: &[u8]) -> bool {
    let mut pos = 0;
    match keep::read_var_uint(msg, &mut pos) {
        // Sync: step 1 asks for the document and changes nothing; step 2
        // and updates change it, so a view-only peer may send only step 1.
        Some(0) => match keep::read_var_uint(msg, &mut pos) {
            Some(0) => true,
            Some(1 | 2) => role != Role::View,
            _ => false,
        },
        Some(1) => msg.len() <= MAX_AWARENESS, // awareness: cursors and names
        _ => false,
    }
}

/// A two-digit code no one else waiting in the room has.
fn new_code(room: &Room) -> String {
    use rand::Rng;
    let taken: Vec<&str> = room.peers.values().filter(|p| !p.admitted).map(|p| p.code.as_str()).collect();
    let mut rng = rand::thread_rng();
    for _ in 0..200 {
        let c = format!("{:02}", rng.gen_range(10..100));
        if !taken.contains(&c.as_str()) {
            return c;
        }
    }
    format!("{:02}", rng.gen_range(10..100))
}

fn find(inner: &Inner, tok: &str) -> Option<(String, Role)> {
    inner.rooms.iter().find_map(|(k, r)| r.tokens.get(tok).map(|role| (k.clone(), *role)))
}

fn send_text(tx: &Out, v: serde_json::Value) {
    let _ = tx.send(Message::Text(v.to_string().into()));
}

/// Tell the host who is in (and waiting).
fn announce_peers(room: &Room) {
    let people: Vec<_> = room
        .peers
        .iter()
        // Only people who are in: waiting guests aren't announced.
        .filter(|(_, p)| p.role != Role::Host && p.admitted)
        .map(|(id, p)| serde_json::json!({ "id": id, "name": p.name, "role": p.role, "admitted": p.admitted }))
        .collect();
    for p in room.peers.values().filter(|p| p.role == Role::Host) {
        send_text(&p.tx, serde_json::json!({ "type": "peers", "people": people }));
    }
}

/// A room's links (the tokens; the program makes them into addresses).
#[derive(Serialize, Clone, Debug)]
pub struct RoomTokens {
    pub host: String,
    pub view: String,
    pub suggest: String,
    pub edit: String,
}

impl Relay {
    /// Open a room for document `key` (or return the open one's tokens).
    pub fn open(&self, key: &str, title: &str) -> RoomTokens {
        self.open_kept(key, title, false)
    }

    /// Open a room, kept open while its host is away if `keep` (needs a
    /// store: see [`Relay::keep_in`]). An open room can be switched to kept.
    pub fn open_kept(&self, key: &str, title: &str, keep: bool) -> RoomTokens {
        let tokens = self.open_room(key, title);
        if keep && lock(&self.store).is_some() {
            let mut inner = lock(&self.inner);
            if let Some(room) = inner.rooms.get_mut(key) {
                if room.kept.is_none() {
                    room.kept = Some(keep::Kept { dirty: true, ..Default::default() });
                }
            }
        }
        tokens
    }

    /// Open a room for a document that several members share (an
    /// organisation's folder): everyone in it is an equal, let in without a
    /// code (the program serving it has checked who they are); the room
    /// holds the document while anyone is in it, never on disk, and closes
    /// when the last person leaves. The first person into an empty room is
    /// asked to fill it from their own copy (`"seed": true`).
    pub fn open_members(&self, key: &str, title: &str) -> RoomTokens {
        let key = &lock(&self.inner).key_of(key);
        let tokens = self.open_room(key, title);
        let mut inner = lock(&self.inner);
        if let Some(room) = inner.rooms.get_mut(key) {
            room.members = true;
            room.verify.clear();
            room.kept.get_or_insert_with(Default::default);
        }
        tokens
    }

    /// The document in room `from` has a new name, `to` (its title changed
    /// while it was open): `to` finds the same room from now on, until it
    /// closes. False when no room is open as `from`, or another is open as
    /// `to` (two documents must never share a room).
    pub fn alias(&self, from: &str, to: &str) -> bool {
        let mut inner = lock(&self.inner);
        let room = inner.key_of(from);
        if !inner.rooms.contains_key(&room) {
            return false;
        }
        let there = inner.key_of(to);
        if there == room {
            return true;
        }
        if inner.rooms.contains_key(&there) {
            return false;
        }
        inner.aliases.insert(to.to_owned(), room);
        true
    }

    /// Is this room kept open while its host is away?
    pub fn is_kept(&self, key: &str) -> bool {
        lock(&self.inner).rooms.get(key).is_some_and(|r| r.kept.is_some())
    }

    fn open_room(&self, key: &str, title: &str) -> RoomTokens {
        let mut inner = lock(&self.inner);
        let room = inner.rooms.entry(key.to_owned()).or_insert_with(|| {
            let mut tokens = HashMap::new();
            for role in [Role::Host, Role::View, Role::Suggest, Role::Edit] {
                tokens.insert(token(), role);
            }
            Room { title: title.to_owned(), created: std::time::Instant::now(), tokens, peers: HashMap::new(), verify: vec![Role::Edit, Role::Suggest], kept: None, sessions: Default::default(), members: false, seeded: false, seeder: None }
        });
        room.title = title.to_owned();
        let tok = |want: Role| room.tokens.iter().find(|(_, r)| **r == want).map(|(t, _)| t.clone()).unwrap_or_default();
        RoomTokens { host: tok(Role::Host), view: tok(Role::View), suggest: tok(Role::Suggest), edit: tok(Role::Edit) }
    }

    /// Close a room: everyone in it is told; its links stop working. A kept
    /// room's saved document goes too.
    pub fn close(&self, key: &str) {
        let (key, room) = {
            let mut inner = lock(&self.inner);
            let key = inner.key_of(key);
            inner.aliases.retain(|_, k| *k != key);
            let room = inner.rooms.remove(&key);
            (key, room)
        };
        let key = key.as_str();
        if let Some(room) = room {
            if let Some(dir) = lock(&self.store).as_ref() {
                keep::remove(dir, key);
            }
            for p in room.peers.values() {
                send_text(&p.tx, serde_json::json!({ "type": "ended" }));
                let _ = p.tx.send(Message::Close(None));
            }
            let f = lock(&self.on_close).clone();
            if let Some(f) = f {
                f(key);
            }
        }
    }

    /// Call `f` with a room's key whenever one closes.
    pub fn on_close(&self, f: impl Fn(&str) + Send + Sync + 'static) {
        *lock(&self.on_close) = Some(Arc::new(f));
    }

    /// Close every room whose key starts with `prefix`.
    pub fn close_all(&self, prefix: &str) {
        for key in self.room_keys().into_iter().filter(|k| k.starts_with(prefix)) {
            self.close(&key);
        }
    }

    pub fn is_empty(&self) -> bool {
        lock(&self.inner).rooms.is_empty()
    }

    pub fn room_keys(&self) -> Vec<String> {
        lock(&self.inner).rooms.keys().cloned().collect()
    }

    /// People in a room (host included).
    pub fn people(&self, key: &str) -> usize {
        let inner = lock(&self.inner);
        inner.rooms.get(&inner.key_of(key)).map(|r| r.peers.len()).unwrap_or(0)
    }

    /// Keep rooms in `dir`: load the ones saved there, and allow keeping.
    pub fn keep_in(&self, dir: std::path::PathBuf) {
        let mut inner = lock(&self.inner);
        for (meta, doc) in keep::load(&dir) {
            let kept = keep::Kept { updates: if doc.is_empty() { vec![] } else { vec![doc] }, passes: meta.passes.into_iter().collect(), dirty: false };
            inner.rooms.insert(meta.key, Room { title: meta.title, created: std::time::Instant::now(), tokens: meta.tokens, peers: HashMap::new(), verify: meta.verify, kept: Some(kept), sessions: Default::default(), members: false, seeded: false, seeder: None });
        }
        drop(inner);
        *lock(&self.store) = Some(dir);
    }

    /// Save kept rooms that changed (call every few seconds).
    pub fn save_kept(&self) {
        let Some(dir) = lock(&self.store).clone() else { return };
        let mut inner = lock(&self.inner);
        for (key, room) in inner.rooms.iter_mut().filter(|(_, r)| !r.members) {
            let Some(kept) = room.kept.as_mut() else { continue };
            if !kept.dirty {
                continue;
            }
            let doc = kept.document();
            let meta = keep::Saved { key: key.clone(), title: room.title.clone(), tokens: room.tokens.clone(), verify: room.verify.clone(), passes: kept.passes.iter().cloned().collect() };
            if keep::save(&dir, &meta, doc.as_deref()).is_ok() {
                kept.dirty = false;
            }
        }
    }

    /// Close rooms whose host never came (opened over `wait` ago, no host).
    pub fn reap(&self, wait: std::time::Duration) {
        let stale: Vec<String> = {
            let inner = lock(&self.inner);
            inner
                .rooms
                .iter()
                .filter(|(_, r)| r.created.elapsed() > wait)
                // A host's room its host never reached; a members' room nobody came to.
                .filter(|(_, r)| if r.members { r.peers.is_empty() } else { r.kept.is_none() && !r.peers.values().any(|p| p.role == Role::Host) })
                .map(|(k, _)| k.clone())
                .collect()
        };
        for k in stale {
            self.close(&k);
        }
    }

    /// The routes for rooms: /s/<token> (the page), /s/<token>/info,
    /// /s/<token>/ws, /s/<token>/api/<cmd>, and the app's files.
    pub fn router(&self, site: Arc<dyn Site>) -> Router {
        Router::new()
            .route("/s/{token}", get(guest_page))
            .route("/s/{token}/", get(guest_page))
            .route("/s/{token}/ws", get(ws_upgrade))
            .route("/s/{token}/info", get(info))
            .route("/s/{token}/api/{cmd}", post(api))
            .fallback(asset)
            .with_state(Ctx { relay: self.clone(), site })
    }
}

// ------------------------------------------------------------------ pages

/// What an old link shows: the document isn't shared (any more).
const NOT_SHARED: &str = r#"<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Not shared · Simplesaurus</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;font:15px/1.5 system-ui,sans-serif;background:#f4f8f7;color:#202124}
.card{max-width:420px;margin:16px;padding:28px;background:#fff;border-radius:12px;box-shadow:0 1px 3px rgba(0,0,0,.12)}
.brand{font-size:12px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:#0f4c5c}h1{font-size:20px;font-weight:500;margin:10px 0 6px}p{margin:0;color:#5f6368}
@media (prefers-color-scheme:dark){body{background:#202124;color:#e8eaed}.card{background:#2d2e31}.brand{color:#5fb3b3}p{color:#9aa0a6}}</style></head>
<body><div class="card"><div class="brand">Simplesaurus</div><h1>This document isn't shared any more</h1><p>The person who shared it has stopped sharing, so this link no longer works. Ask them for a new link if you still need it.</p></div></body></html>"#;

async fn guest_page(State(ctx): State<Ctx>, Path(tok): Path<String>) -> Response {
    let role = find(&lock(&ctx.relay.inner), &tok).map(|(_, r)| r);
    if matches!(role, None | Some(Role::Host)) {
        return (StatusCode::NOT_FOUND, axum::response::Html(NOT_SHARED)).into_response();
    }
    // The app's own page: it sees the /s/<token> address and runs as a guest.
    ctx.site.asset("index.html".into()).await
}

#[derive(Serialize)]
struct Info {
    title: String,
    role: Role,
}

async fn info(State(ctx): State<Ctx>, Path(tok): Path<String>) -> Response {
    let inner = lock(&ctx.relay.inner);
    match find(&inner, &tok) {
        Some((key, role)) => Json(Info { title: inner.rooms[&key].title.clone(), role }).into_response(),
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

async fn asset(State(ctx): State<Ctx>, uri: Uri) -> Response {
    let path = uri.path().trim_start_matches('/');
    let path = uri.query().map(|q| format!("{path}?{q}")).unwrap_or_else(|| path.to_owned());
    ctx.site.asset(path).await
}

async fn api(State(ctx): State<Ctx>, Path((tok, cmd)): Path<(String, String)>, headers: axum::http::HeaderMap, Json(args): Json<serde_json::Value>) -> Response {
    // Only for someone let in: their session key, from when they were.
    let session = headers.get("x-simplesaurus-session").and_then(|v| v.to_str().ok()).unwrap_or("");
    let room = {
        let inner = lock(&ctx.relay.inner);
        match find(&inner, &tok) {
            Some((key, r)) if r != Role::Host && !session.is_empty() && inner.rooms[&key].sessions.contains(session) => Some(key),
            _ => None,
        }
    };
    let Some(room) = room else {
        return StatusCode::NOT_FOUND.into_response();
    };
    match ctx.site.api(room, cmd, args).await {
        Ok(v) => Json(v).into_response(),
        Err((status, e)) => (status, e).into_response(),
    }
}

// -------------------------------------------------------------- websocket

#[derive(Deserialize)]
struct Join {
    name: Option<String>,
    /// From an earlier visit to a kept room: in without a code.
    pass: Option<String>,
}

async fn ws_upgrade(State(ctx): State<Ctx>, Path(tok): Path<String>, Query(join): Query<Join>, ws: WebSocketUpgrade) -> Response {
    let found = find(&lock(&ctx.relay.inner), &tok);
    let Some((key, role)) = found else { return StatusCode::NOT_FOUND.into_response() };
    let name: String = join.name.unwrap_or_default().chars().filter(|c| !c.is_control()).take(40).collect();
    let name = if name.trim().is_empty() { "Guest".into() } else { name.trim().to_owned() };
    // Documents are small; a message this big is a mistake or an attack.
    let pass = join.pass.unwrap_or_default();
    ws.max_message_size(4 << 20).on_upgrade(move |socket| peer(ctx.relay, key, role, name, pass, socket))
}

/// The "you're in" message; in a kept room, a guest also gets a pass.
fn admitted(room: &mut Room, role: Role, id: u64) -> serde_json::Value {
    let pass = if role != Role::Host && !room.members { room.kept.as_mut().map(|k| k.new_pass()) } else { None };
    if let Some(p) = room.peers.get_mut(&id) {
        p.pass = pass.clone();
    }
    let session = new_session(room, id);
    // A members' room starts empty: the first person in who may change it
    // fills it. Anyone else let in while it is empty is told so ("empty"),
    // and waits for the document instead of filling it a second time (a
    // viewer never fills it: its changes would go nowhere).
    let empty = room.members && room.kept.as_mut().is_none_or(|k| k.document().is_none());
    let seed = empty && !room.seeded && role != Role::View;
    if seed {
        room.seeded = true;
        room.seeder = Some(id);
    }
    serde_json::json!({ "type": "admitted", "role": role, "title": room.title, "id": id, "pass": pass, "kept": room.kept.is_some() && !room.members, "session": session, "seed": seed, "empty": room.members.then_some(empty) })
}

/// A session key for peer `id`, just let in (see `Room::sessions`). It is
/// theirs: `leave` takes it away with them.
fn new_session(room: &mut Room, id: u64) -> String {
    let s = token();
    room.sessions.insert(s.clone());
    if let Some(old) = room.peers.get_mut(&id).and_then(|p| p.session.replace(s.clone())) {
        room.sessions.remove(&old);
    }
    s
}

/// Peer `id` is out of the room (removed by the host, or its connection
/// closed), and its session key with it: the lookups and attachments the
/// key opened stop there, not when sharing does.
fn leave(room: &mut Room, id: u64) -> Option<Peer> {
    let peer = room.peers.remove(&id)?;
    if let Some(s) = &peer.session {
        room.sessions.remove(s);
    }
    Some(peer)
}

async fn peer(share: Relay, key: String, role: Role, name: String, pass: String, socket: WebSocket) {
    let (mut sink, mut stream) = socket.split();
    // A full document: say so, and that's all.
    let full = {
        let inner = lock(&share.inner);
        role != Role::Host && inner.rooms.get(&key).is_some_and(|r| r.peers.len() >= MAX_PEOPLE)
    };
    if full {
        let _ = sink.send(Message::Text(serde_json::json!({ "type": "full" }).to_string().into())).await;
        return;
    }
    let (tx, mut rx) = Out::new();
    let id = {
        let mut inner = lock(&share.inner);
        inner.next_peer += 1;
        let id = inner.next_peer;
        let Some(room) = inner.rooms.get_mut(&key) else { return };
        let host = role == Role::Host;
        // In straight away: the host, links that don't need a code, and
        // people back in a kept room with their pass.
        let returning = !pass.is_empty() && room.kept.as_ref().is_some_and(|k| k.passes.contains(&pass));
        let open = host || returning || !room.verify.contains(&role);
        let code = if open { String::new() } else { new_code(room) };
        room.peers.insert(id, Peer { name: name.clone(), role, admitted: open, code: code.clone(), session: None, pass: returning.then(|| pass.clone()), tx: tx.clone() });
        if open {
            let msg = if returning {
                let session = new_session(room, id);
                serde_json::json!({ "type": "admitted", "role": role, "title": room.title, "id": id, "pass": pass, "kept": true, "session": session })
            } else {
                admitted(room, role, id)
            };
            send_text(&tx, msg);
            // A kept room learns the host's whole document as they arrive.
            if host && room.kept.is_some() {
                let _ = tx.send(Message::Binary(keep::ask_for_everything().into()));
            }
        } else {
            // Waits for the host to enter their code (the host isn't told).
            send_text(&tx, serde_json::json!({ "type": "waiting", "code": code }));
        }
        announce_peers(room);
        id
    };
    let over = tx.over.clone();
    let writer = tokio::spawn(async move {
        while let Some(m) = rx.recv().await {
            let (close, n) = (matches!(m, Message::Close(_)), size(&m));
            if sink.send(m).await.is_err() || close {
                break;
            }
            tx.sent(n);
        }
    });
    loop {
        let msg = tokio::select! {
            m = stream.next() => m,
            // Too much waits for them: they are dropped.
            _ = over.notified() => break,
        };
        let Some(Ok(msg)) = msg else { break };
        match msg {
            Message::Binary(bytes) => {
                let mut inner = lock(&share.inner);
                let Some(room) = inner.rooms.get_mut(&key) else { break };
                let Some(me) = room.peers.get(&id) else { break };
                if !me.admitted || !allowed(me.role, &bytes) {
                    continue;
                }
                // A kept room keeps the changes, and answers requests for
                // the document itself.
                let me_tx = me.tx.clone();
                if let Some(kept) = room.kept.as_mut() {
                    if let Some(reply) = kept.on_message(&bytes) {
                        let _ = me_tx.send(Message::Binary(reply.into()));
                    }
                }
                for (pid, p) in &room.peers {
                    if *pid != id && p.admitted {
                        let _ = p.tx.send(Message::Binary(bytes.clone()));
                    }
                }
            }
            Message::Text(text) if role == Role::Host => host_command(&share, &key, &text),
            Message::Close(_) => break,
            _ => {}
        }
    }
    // Gone: the host leaving ends the room, unless it is kept open; the
    // last member leaving ends a members' room.
    let mut inner = lock(&share.inner);
    let kept = inner.rooms.get(&key).is_some_and(|r| r.kept.is_some() && !r.members);
    if role == Role::Host && !kept {
        drop(inner);
        share.close(&key);
    } else if let Some(room) = inner.rooms.get_mut(&key) {
        leave(room, id);
        if room.members && room.peers.is_empty() {
            drop(inner);
            share.close(&key);
        } else {
            // Whoever was to fill it left before they did: someone waiting
            // who may change it is asked instead, or else the next one in.
            if room.members && room.seeder == Some(id) && room.kept.as_mut().is_some_and(|k| k.document().is_none()) {
                let next = room.peers.iter().find(|(_, p)| p.admitted && p.role != Role::View).map(|(pid, p)| (*pid, p.tx.clone()));
                room.seeder = next.as_ref().map(|(pid, _)| *pid);
                room.seeded = next.is_some();
                if let Some((_, tx)) = next {
                    send_text(&tx, serde_json::json!({ "type": "seed" }));
                }
            }
            announce_peers(room);
        }
    }
    writer.abort();
}

/// The host answers a request, or removes someone.
fn host_command(share: &Relay, key: &str, text: &str) {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(text) else { return };
    let id = v.get("id").and_then(|x| x.as_u64()).unwrap_or(0);
    let mut inner = lock(&share.inner);
    let Some(room) = inner.rooms.get_mut(key) else { return };
    match v.get("type").and_then(|t| t.as_str()) {
        Some("admit") => {
            let code = v.get("code").and_then(|c| c.as_str()).unwrap_or_default().trim().to_owned();
            let found = room.peers.iter_mut().find(|(_, p)| !p.admitted && !p.code.is_empty() && p.code == code);
            let reply = match found {
                Some((pid, p)) => {
                    p.admitted = true;
                    let (pid, prole, pname, ptx) = (*pid, p.role, p.name.clone(), p.tx.clone());
                    send_text(&ptx, admitted(room, prole, pid));
                    serde_json::json!({ "type": "admit-result", "code": code, "ok": true, "name": pname, "role": prole })
                }
                None => serde_json::json!({ "type": "admit-result", "code": code, "ok": false }),
            };
            for p in room.peers.values().filter(|p| p.role == Role::Host) {
                send_text(&p.tx, reply.clone());
            }
        }
        Some("verify") => {
            let Ok(r) = serde_json::from_value::<Role>(v.get("role").cloned().unwrap_or_default()) else { return };
            let on = v.get("on").and_then(|o| o.as_bool()).unwrap_or(true);
            room.verify.retain(|x| *x != r);
            if on {
                room.verify.push(r);
            } else {
                // No code needed any more: whoever is waiting on that link is in.
                let waiting: Vec<u64> = room.peers.iter().filter(|(_, p)| !p.admitted && p.role == r).map(|(id, _)| *id).collect();
                for pid in waiting {
                    let p = room.peers.get_mut(&pid).unwrap();
                    p.admitted = true;
                    let (prole, ptx) = (p.role, p.tx.clone());
                    send_text(&ptx, admitted(room, prole, pid));
                }
            }
        }
        Some("remove") => {
            if let Some(p) = leave(room, id) {
                // Their pass would let them straight back in.
                if let (Some(pass), Some(kept)) = (&p.pass, room.kept.as_mut()) {
                    kept.passes.remove(pass);
                    kept.dirty = true;
                }
                send_text(&p.tx, serde_json::json!({ "type": "removed" }));
                let _ = p.tx.send(Message::Close(None));
            }
        }
        _ => {}
    }
    announce_peers(room);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn view_only_guests_cannot_change_the_document() {
        let step1 = [0u8, 0, 1, 0];
        let step2 = [0u8, 1, 3, 1, 2, 3];
        let update = [0u8, 2, 3, 1, 2, 3];
        let awareness = [1u8, 5, 1, 2];
        assert!(allowed(Role::View, &step1));
        assert!(!allowed(Role::View, &step2));
        assert!(!allowed(Role::View, &update));
        assert!(allowed(Role::View, &awareness));
        // The same kinds in a longer spelling of the number, which every
        // reader takes as 1 or 2.
        let step2_long = [0u8, 0x81, 0x00, 3, 1, 2, 3];
        let update_long = [0u8, 0x82, 0x80, 0x00, 3, 1, 2, 3];
        let type_long = [0x80u8, 0x00, 2, 3, 1, 2, 3];
        assert!(!allowed(Role::View, &step2_long));
        assert!(!allowed(Role::View, &update_long));
        assert!(!allowed(Role::View, &type_long));
        // A kind no one knows, or one that doesn't parse, is refused too.
        assert!(!allowed(Role::View, &[0u8, 9, 0]));
        assert!(!allowed(Role::View, &[0u8, 0x80]));
        assert!(!allowed(Role::View, &[0u8]));
        assert!(allowed(Role::Edit, &update_long));
        for r in [Role::Edit, Role::Suggest, Role::Host] {
            assert!(allowed(r, &update) && allowed(r, &step2));
        }
        assert!(!allowed(Role::Edit, &[7, 1, 2]));
        assert!(!allowed(Role::Edit, &[]));
    }

    #[test]
    fn waiting_guests_get_distinct_two_digit_codes() {
        let mut room = Room { title: String::new(), created: std::time::Instant::now(), tokens: HashMap::new(), peers: HashMap::new(), verify: vec![], kept: None, sessions: Default::default(), members: false, seeded: false, seeder: None };
        for i in 0..80 {
            let code = new_code(&room);
            assert_eq!(code.len(), 2);
            assert!(room.peers.values().all(|p| p.code != code));
            let (tx, _rx) = Out::new();
            room.peers.insert(i, Peer { name: String::new(), role: Role::Edit, admitted: false, code, session: None, pass: None, tx });
        }
    }

    #[test]
    fn a_guests_session_goes_when_they_do() {
        let mut room = Room { title: String::new(), created: std::time::Instant::now(), tokens: HashMap::new(), peers: HashMap::new(), verify: vec![], kept: None, sessions: Default::default(), members: false, seeded: false, seeder: None };
        let (tx, _rx) = Out::new();
        for id in [1, 2] {
            room.peers.insert(id, Peer { name: String::new(), role: Role::Edit, admitted: true, code: String::new(), session: None, pass: None, tx: tx.clone() });
        }
        let session = |m: serde_json::Value| m["session"].as_str().unwrap().to_owned();
        let (one, two) = (session(admitted(&mut room, Role::Edit, 1)), session(admitted(&mut room, Role::Edit, 2)));
        assert!(room.sessions.contains(&one) && room.sessions.contains(&two));
        // Removed by the host, or gone: that key opens nothing more; the
        // other guest's still does.
        assert!(leave(&mut room, 1).is_some());
        assert!(!room.sessions.contains(&one));
        assert!(room.sessions.contains(&two));
        // Let in again (a new connection): one key each, never two.
        let again = session(admitted(&mut room, Role::Edit, 2));
        assert!(!room.sessions.contains(&two) && room.sessions.contains(&again));
        assert_eq!(room.sessions.len(), 1);
    }

    #[test]
    fn tokens_are_long_and_distinct() {
        let a = token();
        assert_eq!(a.len(), 32);
        assert_ne!(a, token());
    }

    #[tokio::test]
    async fn someone_who_reads_nothing_is_dropped_before_much_waits() {
        let (tx, mut rx) = Out::new();
        // One message is taken however big, and then no more than the most.
        assert!(tx.send(Message::Binary(vec![0; MAX_WAITING + 1].into())));
        assert!(!tx.send(Message::Binary(vec![0; 10].into())));
        tokio::time::timeout(std::time::Duration::from_secs(1), tx.over.notified()).await.expect("told to end");
        assert_eq!(tx.waiting.load(Ordering::Relaxed), MAX_WAITING + 1);
        // Sent: there is room again.
        tx.sent(size(&rx.recv().await.unwrap()));
        assert!(tx.send(Message::Binary(vec![0; 10].into())));
    }

    #[test]
    fn a_cursor_message_has_a_size_limit() {
        let mut msg = vec![1u8; MAX_AWARENESS];
        assert!(allowed(Role::View, &msg));
        msg.push(1);
        assert!(!allowed(Role::View, &msg) && !allowed(Role::Host, &msg));
    }

    #[test]
    fn a_removed_guests_pass_goes_with_them() {
        let relay = Relay::default();
        relay.open("doc", "Doc");
        let pass = {
            let mut inner = lock(&relay.inner);
            let room = inner.rooms.get_mut("doc").unwrap();
            room.kept = Some(Default::default());
            for id in [1, 2] {
                room.peers.insert(id, Peer { name: String::new(), role: Role::Edit, admitted: true, code: String::new(), session: None, pass: None, tx: Out::new().0 });
            }
            admitted(room, Role::Edit, 2);
            admitted(room, Role::Edit, 1)["pass"].as_str().unwrap().to_owned()
        };
        host_command(&relay, "doc", r#"{"type":"remove","id":1}"#);
        let inner = lock(&relay.inner);
        let passes = &inner.rooms["doc"].kept.as_ref().unwrap().passes;
        assert!(!passes.contains(&pass) && passes.len() == 1);
    }
}
