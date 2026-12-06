//! Administration (the app's Settings → Server → Administer): the server's
//! health and storage, organisations, members, and the documents open live.
//!
//! A server admin sees and manages everything; an organisation admin, their
//! own organisation's members. Admins see names, sizes and dates, never the
//! documents themselves or their titles.

use crate::backup;
use crate::state::{Key, Member, Role};
use crate::App;
use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use serde::{Deserialize, Serialize};
use std::path::Path as FsPath;

pub fn routes() -> Router<App> {
    Router::new()
        .route("/api/admin/overview", get(overview))
        .route("/api/admin/orgs", get(orgs).post(add_org))
        .route("/api/admin/members", get(members).post(add_member))
        .route("/api/admin/members/{name}", axum::routing::patch(update_member).delete(remove_member))
        .route("/api/admin/members/{name}/key", post(new_key))
        .route("/api/admin/members/{name}/keys", post(add_key))
        .route("/api/admin/members/{name}/keys/{id}", axum::routing::patch(update_key).delete(remove_key))
        .route("/api/admin/live", get(live))
        .route("/api/admin/live/{id}", axum::routing::delete(close_live))
}

/// What an admin may reach: everything, or one organisation.
enum Scope {
    Server,
    Org(String),
}

impl Scope {
    fn covers(&self, org: &str) -> bool {
        match self {
            Scope::Server => true,
            Scope::Org(o) => o == org,
        }
    }
}

fn refuse(status: StatusCode, why: &str) -> Response {
    (status, why.to_owned()).into_response()
}

/// The admin making this request, and what they may reach.
fn admin(app: &App, headers: &HeaderMap) -> Result<(Member, Scope), Response> {
    admin_and_key(app, headers).map(|(m, s, _)| (m, s))
}

/// The admin, what they may reach, and the key they're using.
fn admin_and_key(app: &App, headers: &HeaderMap) -> Result<(Member, Scope, Key), Response> {
    let (m, key) = app.member_and_key(headers)?;
    let scope = if m.server_admin {
        Scope::Server
    } else if m.org_admin {
        Scope::Org(m.org.clone())
    } else {
        return Err(refuse(StatusCode::FORBIDDEN, "Only admins can do that."));
    };
    Ok((m, scope, key))
}

macro_rules! admin_or_return {
    ($app:expr, $headers:expr) => {
        match admin(&$app, &$headers) {
            Ok(x) => x,
            Err(r) => return r,
        }
    };
}

// ------------------------------------------------------------------ storage

/// Bytes under `dir` (0 if it isn't there).
fn dir_size(dir: &FsPath) -> u64 {
    let Ok(entries) = std::fs::read_dir(dir) else { return 0 };
    entries
        .flatten()
        .map(|e| match e.file_type() {
            Ok(t) if t.is_dir() => dir_size(&e.path()),
            Ok(_) => e.metadata().map(|m| m.len()).unwrap_or(0),
            Err(_) => 0,
        })
        .sum()
}

/// When a repository last received a push (seconds since 1970; 0: never).
fn last_change(repo: &FsPath) -> u64 {
    std::fs::metadata(repo.join("logs").join("refs").join("heads").join("main"))
        .or_else(|_| std::fs::metadata(repo.join("refs").join("heads").join("main")))
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Free bytes on the disk holding `dir`.
fn free_space(dir: &FsPath) -> Option<u64> {
    #[cfg(unix)]
    {
        use std::os::unix::ffi::OsStrExt;
        let path = std::ffi::CString::new(dir.as_os_str().as_bytes()).ok()?;
        let mut s: libc::statvfs = unsafe { std::mem::zeroed() };
        // SAFETY: a valid C string and a zeroed struct for statvfs to fill.
        if unsafe { libc::statvfs(path.as_ptr(), &mut s) } != 0 {
            return None;
        }
        Some(s.f_bavail as u64 * s.f_frsize as u64)
    }
    #[cfg(not(unix))]
    {
        let _ = dir;
        None
    }
}

fn git_installed() -> bool {
    std::process::Command::new("git").arg("--version").output().is_ok_and(|o| o.status.success())
}

/// Below this much free space, the overview warns.
const LOW_SPACE: u64 = 1 << 30;

// ------------------------------------------------------------------ routes

async fn overview(State(app): State<App>, headers: HeaderMap) -> Response {
    let (_, scope) = admin_or_return!(app, headers);
    let data = app.data.clone();
    let (used, free, git) = tokio::task::spawn_blocking(move || (dir_size(&data), free_space(&data), git_installed())).await.unwrap_or((0, None, false));
    let members = app.store.members(None).into_iter().filter(|m| scope.covers(&m.org)).count();
    let orgs = app.store.orgs().into_iter().filter(|o| scope.covers(&o.id)).count();
    let live = live_rooms(&app, &scope);
    let mut warnings = Vec::new();
    if !git {
        warnings.push("git isn't installed on the server, so documents can't sync. Install git (the Docker image has it).".to_owned());
    }
    if free.is_some_and(|f| f < LOW_SPACE) {
        warnings.push("Less than 1 GB of disk space is left for the server's data.".to_owned());
    }
    Json(serde_json::json!({
        "version": env!("CARGO_PKG_VERSION"),
        "uptime": app.started.elapsed().as_secs(),
        "server_admin": matches!(scope, Scope::Server),
        "data_bytes": used,
        "free_bytes": free,
        "organisations": orgs,
        "members": members,
        "live_documents": live.len(),
        "people_live": live.iter().map(|r| r.people).sum::<usize>(),
        "warnings": warnings,
    }))
    .into_response()
}

#[derive(Serialize)]
struct OrgInfo {
    id: String,
    name: String,
    created: u64,
    members: usize,
    folder_bytes: u64,
    last_change: u64,
}

async fn orgs(State(app): State<App>, headers: HeaderMap) -> Response {
    let (_, scope) = admin_or_return!(app, headers);
    let all = app.store.members(None);
    let list: Vec<_> = app.store.orgs().into_iter().filter(|o| scope.covers(&o.id)).collect();
    let data = app.data.clone();
    let out = tokio::task::spawn_blocking(move || {
        list.into_iter()
            .map(|o| {
                let repo = backup::org_root(&data, &o.id).join("org.git");
                OrgInfo { members: all.iter().filter(|m| m.org == o.id).count(), folder_bytes: dir_size(&repo), last_change: last_change(&repo), id: o.id, name: o.name, created: o.created }
            })
            .collect::<Vec<_>>()
    })
    .await
    .unwrap_or_default();
    Json(out).into_response()
}

#[derive(Deserialize)]
struct NewOrg {
    name: String,
}

async fn add_org(State(app): State<App>, headers: HeaderMap, Json(req): Json<NewOrg>) -> Response {
    let (_, scope) = admin_or_return!(app, headers);
    if !matches!(scope, Scope::Server) {
        return refuse(StatusCode::FORBIDDEN, "Only a server admin can add organisations.");
    }
    match app.store.add_org(&req.name) {
        Ok(o) => Json(o).into_response(),
        Err(e) => refuse(StatusCode::BAD_REQUEST, &e),
    }
}

/// A key as admins see it: never the key or its hash.
#[derive(Serialize)]
struct KeyInfo {
    id: String,
    label: String,
    enabled: bool,
    created: u64,
    last_used: u64,
}

impl From<&Key> for KeyInfo {
    fn from(k: &Key) -> KeyInfo {
        KeyInfo { id: k.id.clone(), label: k.label.clone(), enabled: k.enabled, created: k.created, last_used: k.last_used }
    }
}

#[derive(Serialize)]
struct MemberInfo {
    name: String,
    org: String,
    organisation: String,
    role: Role,
    org_admin: bool,
    server_admin: bool,
    created: u64,
    last_seen: u64,
    library_bytes: u64,
    library_last_sync: u64,
    keys: Vec<KeyInfo>,
}

async fn members(State(app): State<App>, headers: HeaderMap) -> Response {
    let (_, scope) = admin_or_return!(app, headers);
    let orgs = app.store.orgs();
    let list: Vec<Member> = app.store.members(None).into_iter().filter(|m| scope.covers(&m.org)).collect();
    let data = app.data.clone();
    let out = tokio::task::spawn_blocking(move || {
        list.into_iter()
            .map(|m| {
                let repo = backup::repo_root(&data, &m.id).join("library.git");
                MemberInfo {
                    organisation: orgs.iter().find(|o| o.id == m.org).map(|o| o.name.clone()).unwrap_or_default(),
                    library_bytes: dir_size(&repo),
                    library_last_sync: last_change(&repo),
                    keys: m.keys.iter().map(KeyInfo::from).collect(),
                    name: m.name,
                    org: m.org,
                    role: m.role,
                    org_admin: m.org_admin,
                    server_admin: m.server_admin,
                    created: m.created,
                    last_seen: m.last_seen,
                }
            })
            .collect::<Vec<_>>()
    })
    .await
    .unwrap_or_default();
    Json(out).into_response()
}

#[derive(Deserialize)]
struct NewMember {
    name: String,
    /// The organisation's id (an organisation admin: always their own).
    org: Option<String>,
    #[serde(default)]
    role: Role,
    #[serde(default)]
    org_admin: bool,
    /// Their first key's label (default "Key 1").
    label: Option<String>,
}

async fn add_member(State(app): State<App>, headers: HeaderMap, Json(req): Json<NewMember>) -> Response {
    let (me, scope) = admin_or_return!(app, headers);
    let org = match scope {
        Scope::Server => req.org.unwrap_or(me.org),
        Scope::Org(o) => o,
    };
    match app.store.add_member(&req.name, &org, req.role, req.org_admin, false, req.label.as_deref()) {
        Ok(key) => Json(serde_json::json!({ "key": key })).into_response(),
        Err(e) => refuse(StatusCode::BAD_REQUEST, &e),
    }
}

/// The member `name`, if this admin may manage them. An organisation admin
/// can't manage a server admin.
fn managed(app: &App, scope: &Scope, name: &str) -> Result<Member, Response> {
    let m = app.store.member(name).filter(|m| scope.covers(&m.org)).ok_or_else(|| refuse(StatusCode::NOT_FOUND, "No such member."))?;
    if m.server_admin && !matches!(scope, Scope::Server) {
        return Err(refuse(StatusCode::FORBIDDEN, "Only a server admin can change a server admin."));
    }
    Ok(m)
}

#[derive(Deserialize)]
struct Update {
    role: Option<Role>,
    org_admin: Option<bool>,
    server_admin: Option<bool>,
}

async fn update_member(State(app): State<App>, headers: HeaderMap, Path(name): Path<String>, Json(req): Json<Update>) -> Response {
    let (_, scope) = admin_or_return!(app, headers);
    if let Err(r) = managed(&app, &scope, &name) {
        return r;
    }
    if req.server_admin.is_some() && !matches!(scope, Scope::Server) {
        return refuse(StatusCode::FORBIDDEN, "Only a server admin can make server admins.");
    }
    match app.store.update_member(&name, req.role, req.org_admin, req.server_admin) {
        Ok(m) => Json(serde_json::json!({ "name": m.name, "role": m.role, "org_admin": m.org_admin, "server_admin": m.server_admin })).into_response(),
        Err(e) => refuse(StatusCode::BAD_REQUEST, &e),
    }
}

async fn new_key(State(app): State<App>, headers: HeaderMap, Path(name): Path<String>) -> Response {
    let (_, scope) = admin_or_return!(app, headers);
    if let Err(r) = managed(&app, &scope, &name) {
        return r;
    }
    match app.store.new_member_key(&name, None) {
        Ok(key) => Json(serde_json::json!({ "key": key })).into_response(),
        Err(e) => refuse(StatusCode::BAD_REQUEST, &e),
    }
}

#[derive(Deserialize)]
struct NewKey {
    label: Option<String>,
}

/// Another key for a member: their other keys keep working.
async fn add_key(State(app): State<App>, headers: HeaderMap, Path(name): Path<String>, Json(req): Json<NewKey>) -> Response {
    let (_, scope) = admin_or_return!(app, headers);
    if let Err(r) = managed(&app, &scope, &name) {
        return r;
    }
    match app.store.add_key(&name, req.label.as_deref()) {
        Ok((key, k)) => Json(serde_json::json!({ "key": key, "id": k.id, "label": k.label })).into_response(),
        Err(e) => refuse(StatusCode::BAD_REQUEST, &e),
    }
}

#[derive(Deserialize)]
struct KeyUpdate {
    enabled: Option<bool>,
    label: Option<String>,
}

/// Switch a key off or on, or relabel it. Not the key making the request:
/// an admin can't lock themselves out.
async fn update_key(State(app): State<App>, headers: HeaderMap, Path((name, id)): Path<(String, String)>, Json(req): Json<KeyUpdate>) -> Response {
    let (_, scope, mine) = match admin_and_key(&app, &headers) {
        Ok(x) => x,
        Err(r) => return r,
    };
    if let Err(r) = managed(&app, &scope, &name) {
        return r;
    }
    if req.enabled == Some(false) && mine.id == id {
        return refuse(StatusCode::BAD_REQUEST, "That's the key you're using now: switch it off from another admin key.");
    }
    match app.store.set_key(&name, &id, req.enabled, req.label.as_deref()) {
        Ok(k) => Json(KeyInfo::from(&k)).into_response(),
        Err(e) => refuse(StatusCode::BAD_REQUEST, &e),
    }
}

async fn remove_key(State(app): State<App>, headers: HeaderMap, Path((name, id)): Path<(String, String)>) -> Response {
    let (_, scope, mine) = match admin_and_key(&app, &headers) {
        Ok(x) => x,
        Err(r) => return r,
    };
    if let Err(r) = managed(&app, &scope, &name) {
        return r;
    }
    if mine.id == id {
        return refuse(StatusCode::BAD_REQUEST, "That's the key you're using now: remove it from another admin key.");
    }
    match app.store.remove_key(&name, &id) {
        Ok(()) => StatusCode::NO_CONTENT.into_response(),
        Err(e) => refuse(StatusCode::BAD_REQUEST, &e),
    }
}

async fn remove_member(State(app): State<App>, headers: HeaderMap, Path(name): Path<String>) -> Response {
    let (me, scope) = admin_or_return!(app, headers);
    if let Err(r) = managed(&app, &scope, &name) {
        return r;
    }
    if me.name == name {
        return refuse(StatusCode::BAD_REQUEST, "You can't remove yourself.");
    }
    match app.store.remove_member(&name) {
        Ok(()) => StatusCode::NO_CONTENT.into_response(),
        Err(e) => refuse(StatusCode::BAD_REQUEST, &e),
    }
}

// --------------------------------------------------------------- live rooms

#[derive(Serialize)]
struct LiveRoom {
    /// A stand-in for the room's key (which carries a member's key hash).
    id: String,
    /// "organisation": a document in an organisation's folder; "link": a
    /// document a member shared by link.
    kind: &'static str,
    organisation: String,
    /// The member who shared it (links only).
    member: String,
    people: usize,
    kept: bool,
}

/// The rooms open now that this admin may see: never their titles.
fn live_rooms(app: &App, scope: &Scope) -> Vec<LiveRoom> {
    let members = app.store.members(None);
    let orgs = app.store.orgs();
    let org_name = |id: &str| orgs.iter().find(|o| o.id == id).map(|o| o.name.clone()).unwrap_or_default();
    app.relay
        .room_keys()
        .into_iter()
        .filter_map(|key| {
            let (kind, org, member) = if let Some(rest) = key.strip_prefix("org:") {
                ("organisation", rest.split(':').next().unwrap_or("").to_owned(), String::new())
            } else {
                // A link room's key starts with its member's id.
                let hash = key.split('\u{0}').next().unwrap_or("");
                let m = members.iter().find(|m| m.id == hash)?;
                ("link", m.org.clone(), m.name.clone())
            };
            if !scope.covers(&org) {
                return None;
            }
            Some(LiveRoom { id: crate::state::sha256(&key)[..16].to_owned(), kind, organisation: org_name(&org), member, people: app.relay.people(&key), kept: app.relay.is_kept(&key) })
        })
        .collect()
}

async fn live(State(app): State<App>, headers: HeaderMap) -> Response {
    let (_, scope) = admin_or_return!(app, headers);
    Json(live_rooms(&app, &scope)).into_response()
}

async fn close_live(State(app): State<App>, headers: HeaderMap, Path(id): Path<String>) -> Response {
    let (_, scope) = admin_or_return!(app, headers);
    let ids: Vec<String> = live_rooms(&app, &scope).into_iter().map(|r| r.id).collect();
    let Some(key) = app.relay.room_keys().into_iter().find(|k| crate::state::sha256(k)[..16] == id && ids.contains(&id)) else {
        return refuse(StatusCode::NOT_FOUND, "That document isn't open.");
    };
    app.relay.close(&key);
    StatusCode::NO_CONTENT.into_response()
}

#[cfg(test)]
mod tests {
    use crate::state::{Role, Store};
    use crate::{router, App};
    use axum::body::{to_bytes, Body};
    use axum::http::{Method, Request, StatusCode};
    use std::sync::{Arc, Mutex};
    use tower::ServiceExt;

    /// Acme (Ollie: server admin; Ada: Acme's admin; Sam: a member) and Globex (Gus).
    fn app(tag: &str) -> (App, [String; 4]) {
        let data = std::env::temp_dir().join(format!("simplesaurus-admin-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&data);
        let store = Store::open(&data).unwrap();
        let ollie = store.setup("Acme", "Ollie").unwrap();
        let ada = store.add_member("Ada", "Acme", Role::Edit, true, false, None).unwrap();
        let sam = store.add_member("Sam", "Acme", Role::Suggest, false, false, None).unwrap();
        store.add_org("Globex").unwrap();
        let gus = store.add_member("Gus", "Globex", Role::Edit, false, false, None).unwrap();
        let app = App { relay: Default::default(), data, store: Arc::new(store), public_url: Arc::new(Mutex::new(None)), started: std::time::Instant::now() };
        (app, [ollie, ada, sam, gus])
    }

    /// A request as `key`: the status and the JSON answer.
    async fn ask(app: &App, key: &str, method: Method, path: &str, body: Option<serde_json::Value>) -> (StatusCode, serde_json::Value) {
        let req = Request::builder().method(method).uri(path).header("authorization", format!("Bearer {key}")).header("content-type", "application/json");
        let req = req.body(body.map_or(Body::empty(), |b| Body::from(b.to_string()))).unwrap();
        let res = router(app.clone()).oneshot(req).await.unwrap();
        let status = res.status();
        let bytes = to_bytes(res.into_body(), 1 << 20).await.unwrap();
        (status, serde_json::from_slice(&bytes).unwrap_or(serde_json::Value::String(String::from_utf8_lossy(&bytes).into_owned())))
    }

    #[tokio::test]
    async fn admins_manage_what_their_role_covers() {
        let (app, [ollie, ada, sam, _gus]) = app("roles");
        // A member who isn't an admin gets nothing.
        assert_eq!(ask(&app, &sam, Method::GET, "/api/admin/members", None).await.0, StatusCode::FORBIDDEN);
        // Acme's admin sees Acme only.
        let (_, list) = ask(&app, &ada, Method::GET, "/api/admin/members", None).await;
        let names: Vec<&str> = list.as_array().unwrap().iter().map(|m| m["name"].as_str().unwrap()).collect();
        assert_eq!(names, ["Ollie", "Ada", "Sam"]);
        let (_, orgs) = ask(&app, &ada, Method::GET, "/api/admin/orgs", None).await;
        assert_eq!(orgs.as_array().unwrap().len(), 1);
        // …can't add organisations, change a server admin, or reach Globex.
        assert_eq!(ask(&app, &ada, Method::POST, "/api/admin/orgs", Some(serde_json::json!({ "name": "Initech" }))).await.0, StatusCode::FORBIDDEN);
        assert_eq!(ask(&app, &ada, Method::POST, "/api/admin/members/Ollie/key", None).await.0, StatusCode::FORBIDDEN);
        assert_eq!(ask(&app, &ada, Method::DELETE, "/api/admin/members/Gus", None).await.0, StatusCode::NOT_FOUND);
        // …but adds a member to Acme (whatever organisation is asked for), and changes a role.
        let (status, added) = ask(&app, &ada, Method::POST, "/api/admin/members", Some(serde_json::json!({ "name": "Lee", "org": "elsewhere", "role": "view" }))).await;
        assert_eq!(status, StatusCode::OK);
        let lee = app.store.member_by_key(added["key"].as_str().unwrap()).unwrap();
        assert_eq!((lee.name.as_str(), lee.role, lee.org == app.store.member("Ada").unwrap().org), ("Lee", Role::View, true));
        assert_eq!(ask(&app, &ada, Method::PATCH, "/api/admin/members/Sam", Some(serde_json::json!({ "role": "edit" }))).await.0, StatusCode::OK);
        assert_eq!(app.store.member("Sam").unwrap().role, Role::Edit);
        assert_eq!(ask(&app, &ada, Method::PATCH, "/api/admin/members/Sam", Some(serde_json::json!({ "server_admin": true }))).await.0, StatusCode::FORBIDDEN);
        // The server admin sees everything and adds organisations.
        let (_, all) = ask(&app, &ollie, Method::GET, "/api/admin/members", None).await;
        assert_eq!(all.as_array().unwrap().len(), 5);
        assert_eq!(ask(&app, &ollie, Method::POST, "/api/admin/orgs", Some(serde_json::json!({ "name": "Initech" }))).await.0, StatusCode::OK);
        let (_, overview) = ask(&app, &ollie, Method::GET, "/api/admin/overview", None).await;
        assert_eq!((overview["organisations"].as_u64(), overview["members"].as_u64()), (Some(3), Some(5)));
        // A new key replaces the old one; nobody removes themselves.
        let (_, k) = ask(&app, &ollie, Method::POST, "/api/admin/members/Sam/key", None).await;
        assert!(app.store.member_by_key(&sam).is_none() && app.store.member_by_key(k["key"].as_str().unwrap()).is_some());
        assert_eq!(ask(&app, &ollie, Method::DELETE, "/api/admin/members/Ollie", None).await.0, StatusCode::BAD_REQUEST);
        assert_eq!(ask(&app, &ollie, Method::DELETE, "/api/admin/members/Lee", None).await.0, StatusCode::NO_CONTENT);
        std::fs::remove_dir_all(&app.data).unwrap();
    }

    #[tokio::test]
    async fn admins_manage_each_members_keys() {
        let (app, [ollie, ada, sam, gus]) = app("keys");
        // Listed by label, never by key or hash.
        let (_, list) = ask(&app, &ollie, Method::GET, "/api/admin/members", None).await;
        let text = list.to_string();
        assert!(!text.contains(&crate::state::sha256(&sam)) && !text.contains(&sam));
        assert_eq!(list[0]["keys"][0]["label"], "Admin key");
        // Another key for Sam; both work.
        let (status, added) = ask(&app, &ada, Method::POST, "/api/admin/members/Sam/keys", Some(serde_json::json!({ "label": "Phone" }))).await;
        assert_eq!(status, StatusCode::OK);
        let phone = added["key"].as_str().unwrap().to_owned();
        let id = added["id"].as_str().unwrap().to_owned();
        assert_eq!(ask(&app, &phone, Method::GET, "/api/me", None).await.1["key"], "Phone");
        // Switched off: refused until switched on.
        assert_eq!(ask(&app, &ada, Method::PATCH, &format!("/api/admin/members/Sam/keys/{id}"), Some(serde_json::json!({ "enabled": false }))).await.0, StatusCode::OK);
        assert_eq!(ask(&app, &phone, Method::GET, "/api/me", None).await.0, StatusCode::UNAUTHORIZED);
        assert_eq!(ask(&app, &sam, Method::GET, "/api/me", None).await.0, StatusCode::OK);
        assert_eq!(ask(&app, &ada, Method::PATCH, &format!("/api/admin/members/Sam/keys/{id}"), Some(serde_json::json!({ "enabled": true }))).await.0, StatusCode::OK);
        assert_eq!(ask(&app, &phone, Method::GET, "/api/me", None).await.0, StatusCode::OK);
        // Nobody switches off or removes the key they're using.
        let (_, me) = ask(&app, &ollie, Method::GET, "/api/admin/members", None).await;
        let mine = me[0]["keys"][0]["id"].as_str().unwrap().to_owned();
        assert_eq!(ask(&app, &ollie, Method::PATCH, &format!("/api/admin/members/Ollie/keys/{mine}"), Some(serde_json::json!({ "enabled": false }))).await.0, StatusCode::BAD_REQUEST);
        assert_eq!(ask(&app, &ollie, Method::DELETE, &format!("/api/admin/members/Ollie/keys/{mine}"), None).await.0, StatusCode::BAD_REQUEST);
        // An organisation admin can't touch a server admin's keys or another organisation's.
        assert_eq!(ask(&app, &ada, Method::POST, "/api/admin/members/Ollie/keys", Some(serde_json::json!({}))).await.0, StatusCode::FORBIDDEN);
        assert_eq!(ask(&app, &ada, Method::POST, "/api/admin/members/Gus/keys", Some(serde_json::json!({}))).await.0, StatusCode::NOT_FOUND);
        // Members who aren't admins manage nothing, their own keys included.
        assert_eq!(ask(&app, &gus, Method::POST, "/api/admin/members/Gus/keys", Some(serde_json::json!({}))).await.0, StatusCode::FORBIDDEN);
        // Removed for good.
        assert_eq!(ask(&app, &ollie, Method::DELETE, &format!("/api/admin/members/Sam/keys/{id}"), None).await.0, StatusCode::NO_CONTENT);
        assert_eq!(ask(&app, &phone, Method::GET, "/api/me", None).await.0, StatusCode::UNAUTHORIZED);
        std::fs::remove_dir_all(&app.data).unwrap();
    }

    #[tokio::test]
    async fn live_documents_show_no_titles() {
        let (app, [ollie, ada, ..]) = app("live");
        let _ = &ada;
        let id = app.store.member("Ada").unwrap().id;
        app.relay.open(&format!("{id}\u{0}secret-plans.md"), "Secret plans");
        let (_, live) = ask(&app, &ollie, Method::GET, "/api/admin/live", None).await;
        let text = live.to_string();
        assert!(!text.contains("Secret") && !text.contains("secret"), "{text}");
        assert_eq!(live[0]["member"], "Ada");
        let id = live[0]["id"].as_str().unwrap().to_owned();
        assert_eq!(ask(&app, &ollie, Method::DELETE, &format!("/api/admin/live/{id}"), None).await.0, StatusCode::NO_CONTENT);
        assert!(app.relay.room_keys().is_empty());
        std::fs::remove_dir_all(&app.data).unwrap();
    }
}
