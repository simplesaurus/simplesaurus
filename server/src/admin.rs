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

/// The admin API's version, in its path (`/api/v1/admin/…`) and in the
/// overview, so an app can tell what a server offers.
pub const API_VERSION: u32 = 1;

/// The admin API under `/api/v1/admin`, and under `/api/admin` as it was
/// before it had a version (kept for apps from before 0.3.0).
pub fn routes() -> Router<App> {
    under("/api/v1/admin").merge(under("/api/admin"))
}

fn under(at: &str) -> Router<App> {
    let p = |path: &str| format!("{at}{path}");
    Router::new()
        .route(&p("/overview"), get(overview))
        .route(&p("/orgs"), get(orgs).post(add_org))
        .route(&p("/members"), get(members).post(add_member))
        .route(&p("/members/{name}"), axum::routing::patch(update_member).delete(remove_member))
        .route(&p("/members/{name}/key"), post(new_key))
        .route(&p("/members/{name}/keys"), post(add_key))
        .route(&p("/members/{name}/keys/{id}"), axum::routing::patch(update_key).delete(remove_key))
        .route(&p("/invites"), get(invites).post(invite))
        .route(&p("/invites/{id}"), axum::routing::delete(cancel_invite))
        .route(&p("/activity"), get(activity))
        .route(&p("/backup"), post(backup_now))
        .route(&p("/live"), get(live))
        .route(&p("/live/{id}"), axum::routing::delete(close_live))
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
    // An agent's or script's key administers nothing, whoever's it is.
    if key.agent {
        return Err(refuse(StatusCode::FORBIDDEN, "This is a key for an agent or script: it can't administer the server."));
    }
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
    // Backups are the server admin's to see: where they go says how the server is run.
    let backups = if matches!(scope, Scope::Server) {
        let data = app.data.clone();
        tokio::task::spawn_blocking(move || {
            let (to, outside) = crate::snapshot::place(&data);
            serde_json::json!({ "last": crate::snapshot::last(&to), "kept": crate::snapshot::list(&to).len(), "outside": outside, "where": to.display().to_string() })
        })
        .await
        .ok()
    } else {
        None
    };
    if let Some(b) = &backups {
        if b["last"].is_null() {
            warnings.push("The server's data has never been backed up. Press Back up now, or wait for the daily backup.".to_owned());
        } else if crate::state::now().saturating_sub(b["last"]["at"].as_u64().unwrap_or(0)) > 3 * crate::snapshot::EVERY {
            warnings.push("The last backup of the server's data is more than three days old: the daily backup is failing. Activity says why.".to_owned());
        }
    }
    Json(serde_json::json!({
        "backups": backups,
        "version": env!("CARGO_PKG_VERSION"),
        "api": API_VERSION,
        "invitations": match &scope {
            Scope::Server => app.store.invites(None).len(),
            Scope::Org(o) => app.store.invites(Some(o)).len(),
        },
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
    let (me, scope) = admin_or_return!(app, headers);
    if !matches!(scope, Scope::Server) {
        return refuse(StatusCode::FORBIDDEN, "Only a server admin can add organisations.");
    }
    match app.store.add_org(&req.name) {
        Ok(o) => {
            app.store.note(&me.name, &o.id, format!("added the organisation {}", o.name));
            Json(o).into_response()
        }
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
    /// For an agent or script: never an admin's key.
    agent: bool,
}

impl From<&Key> for KeyInfo {
    fn from(k: &Key) -> KeyInfo {
        KeyInfo { id: k.id.clone(), label: k.label.clone(), enabled: k.enabled, created: k.created, last_used: k.last_used, agent: k.agent }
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
    let org = match &scope {
        Scope::Server => req.org.unwrap_or(me.org),
        Scope::Org(o) => o.clone(),
    };
    match app.store.add_member(&req.name, &org, req.role, req.org_admin, false, req.label.as_deref()) {
        Ok(key) => {
            given(&app, &scope, &key);
            // (Filed under the organisation's id, whichever of id or name was sent.)
            // (Found by name, not by key: a key looked up is noted as used.)
            let m = crate::state::member_name(&req.name).ok().and_then(|n| app.store.member(&n));
            app.store.note(&me.name, m.as_ref().map_or(org.as_str(), |m| m.org.as_str()), format!("added {}", m.as_ref().map_or(req.name.trim(), |m| m.name.as_str())));
            Json(serde_json::json!({ "key": key })).into_response()
        }
        Err(e) => refuse(StatusCode::BAD_REQUEST, &e),
    }
}

/// Note a key just given out, if an organisation admin gave it.
fn given(app: &App, scope: &Scope, key: &str) {
    if matches!(scope, Scope::Org(_)) {
        let _ = app.store.given_by_org_admin(key);
    }
}

/// Some of a member's access has ended or changed: the live documents of
/// their organisation close, since a room's address is all the relay checks.
/// Everyone else's app asks for a new address, and is back in seconds.
fn close_live_of(app: &App, m: &Member) {
    app.relay.close_all(&format!("org:{}:", m.org));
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
    /// Move them to this organisation (its id or name): a server admin only.
    org: Option<String>,
}

async fn update_member(State(app): State<App>, headers: HeaderMap, Path(name): Path<String>, Json(req): Json<Update>) -> Response {
    let (me, scope) = admin_or_return!(app, headers);
    let was = match managed(&app, &scope, &name) {
        Ok(m) => m,
        Err(r) => return r,
    };
    if (req.server_admin.is_some() || req.org.is_some()) && !matches!(scope, Scope::Server) {
        return refuse(StatusCode::FORBIDDEN, "Only a server admin can make server admins or move a member to another organisation.");
    }
    if let Some(org) = &req.org {
        match app.store.move_member(&name, org) {
            Ok(m) if m.org != was.org => {
                let to = app.store.org(&m.org).map(|o| o.name).unwrap_or_default();
                app.store.note(&me.name, &was.org, format!("moved {name} to {to}"));
                app.store.note(&me.name, &m.org, format!("moved {name} here"));
            }
            Ok(_) => {}
            Err(e) => return refuse(StatusCode::BAD_REQUEST, &e),
        }
    }
    match app.store.update_member(&name, req.role, req.org_admin, req.server_admin) {
        Ok(m) => {
            if m.role != was.role || m.org != was.org {
                close_live_of(&app, &was);
            }
            let mut changes = Vec::new();
            let off = m.keys.iter().filter(|k| !k.enabled && was.keys.iter().any(|w| w.id == k.id && w.enabled)).count();
            if off > 0 {
                changes.push(format!("switched off {off} of their keys, given out by an organisation admin"));
            }
            if m.role != was.role {
                changes.push(format!("role to {}", m.role.as_str()));
            }
            if m.org_admin != was.org_admin && req.org.is_none() {
                changes.push(if m.org_admin { "made an organisation admin".to_owned() } else { "no longer an organisation admin".to_owned() });
            }
            if m.server_admin != was.server_admin {
                changes.push(if m.server_admin { "made a server admin".to_owned() } else { "no longer a server admin".to_owned() });
            }
            if !changes.is_empty() {
                app.store.note(&me.name, &m.org, format!("changed {name}: {}", changes.join(", ")));
            }
            Json(serde_json::json!({ "name": m.name, "org": m.org, "role": m.role, "org_admin": m.org_admin, "server_admin": m.server_admin })).into_response()
        }
        Err(e) => refuse(StatusCode::BAD_REQUEST, &e),
    }
}

/// Back up the server's data now (a server admin).
async fn backup_now(State(app): State<App>, headers: HeaderMap) -> Response {
    let (me, scope) = admin_or_return!(app, headers);
    if !matches!(scope, Scope::Server) {
        return refuse(StatusCode::FORBIDDEN, "Only a server admin can back up the server.");
    }
    let data = app.data.clone();
    let made = tokio::task::spawn_blocking(move || crate::snapshot::make(&data, &crate::snapshot::place(&data).0, crate::state::now())).await.unwrap_or_else(|e| Err(e.to_string()));
    match made {
        Ok(m) => {
            app.store.note(&me.name, "", "backed up the server's data".to_owned());
            Json(m).into_response()
        }
        Err(e) => refuse(StatusCode::INTERNAL_SERVER_ERROR, &e),
    }
}

// ------------------------------------------------------------- invitations

#[derive(Deserialize)]
struct NewInvite {
    /// Who it is for: someone new, or a member (for another computer).
    name: String,
    /// The organisation's id (an organisation admin: always their own).
    org: Option<String>,
    #[serde(default)]
    role: Role,
    #[serde(default)]
    org_admin: bool,
}

/// An invitation as admins see it: never its token.
#[derive(Serialize)]
struct InviteInfo {
    id: String,
    name: String,
    org: String,
    role: Role,
    org_admin: bool,
    made_by: String,
    created: u64,
    expires: u64,
    /// Whether it is for a member already there (another computer).
    member: bool,
}

fn invite_info(app: &App, i: crate::state::Invite) -> InviteInfo {
    InviteInfo { member: app.store.member(&i.name).is_some(), id: i.id, name: i.name, org: i.org, role: i.role, org_admin: i.org_admin, made_by: i.made_by, created: i.created, expires: i.expires }
}

/// The link an invitation is sent as. The token is after the "#", which a
/// browser never sends to a server, so it isn't in any proxy's log.
pub fn invite_link(base: &str, token: &str) -> String {
    format!("{base}/join#{token}")
}

/// Invite someone, or give a member a link for another computer. The
/// answer holds the link, which is shown once.
async fn invite(State(app): State<App>, headers: HeaderMap, Json(req): Json<NewInvite>) -> Response {
    let (me, scope) = admin_or_return!(app, headers);
    // The name as the store will read it: what is checked is what is invited.
    let name = match crate::state::member_name(&req.name) {
        Ok(n) => n,
        Err(e) => return refuse(StatusCode::BAD_REQUEST, &e),
    };
    let existing = app.store.member(&name);
    if let Some(m) = &existing {
        // A member's own organisation, whoever asks; and only by an admin who may manage them.
        if let Err(r) = managed(&app, &scope, &m.name) {
            return r;
        }
    }
    let org = match (&existing, scope) {
        (Some(m), _) => m.org.clone(),
        (None, Scope::Server) => req.org.unwrap_or(me.org.clone()),
        (None, Scope::Org(o)) => o,
    };
    match app.store.invite(&name, &org, req.role, req.org_admin, &me.name) {
        Ok((token, i)) => {
            app.store.note(&me.name, &i.org, if existing.is_some() { format!("made a link for another computer for {}", i.name) } else { format!("invited {}", i.name) });
            let link = invite_link(&app.base(&headers), &token);
            let mut out = serde_json::to_value(invite_info(&app, i)).unwrap_or_default();
            out["link"] = link.into();
            Json(out).into_response()
        }
        Err(e) => refuse(StatusCode::BAD_REQUEST, &e),
    }
}

async fn invites(State(app): State<App>, headers: HeaderMap) -> Response {
    let (_, scope) = admin_or_return!(app, headers);
    let list = match &scope {
        Scope::Server => app.store.invites(None),
        Scope::Org(o) => app.store.invites(Some(o)),
    };
    Json(list.into_iter().map(|i| invite_info(&app, i)).collect::<Vec<_>>()).into_response()
}

async fn cancel_invite(State(app): State<App>, headers: HeaderMap, Path(id): Path<String>) -> Response {
    let (me, scope) = admin_or_return!(app, headers);
    let Some(i) = app.store.invite_by_id(&id).filter(|i| scope.covers(&i.org)) else {
        return refuse(StatusCode::NOT_FOUND, "That invitation is no longer waiting.");
    };
    match app.store.cancel_invite(&id) {
        Ok(()) => {
            app.store.note(&me.name, &i.org, format!("cancelled the invitation for {}", i.name));
            StatusCode::NO_CONTENT.into_response()
        }
        Err(e) => refuse(StatusCode::BAD_REQUEST, &e),
    }
}

/// What admins did and who joined, newest first: a server admin sees all
/// of it, an organisation admin their organisation's.
async fn activity(State(app): State<App>, headers: HeaderMap) -> Response {
    let (_, scope) = admin_or_return!(app, headers);
    let list = match &scope {
        Scope::Server => app.store.events(None),
        Scope::Org(o) => app.store.events(Some(o)),
    };
    Json(list).into_response()
}

// -------------------------------------------------------------------- keys

async fn new_key(State(app): State<App>, headers: HeaderMap, Path(name): Path<String>) -> Response {
    let (me, scope) = admin_or_return!(app, headers);
    let m = match managed(&app, &scope, &name) {
        Ok(m) => m,
        Err(r) => return r,
    };
    match app.store.new_member_key(&name, None) {
        Ok(key) => {
            given(&app, &scope, &key);
            close_live_of(&app, &m);
            app.store.note(&me.name, &m.org, format!("replaced all of {name}'s keys with a new one"));
            Json(serde_json::json!({ "key": key })).into_response()
        }
        Err(e) => refuse(StatusCode::BAD_REQUEST, &e),
    }
}

#[derive(Deserialize)]
struct NewKey {
    label: Option<String>,
    /// For an agent or script (never an admin's key).
    #[serde(default)]
    agent: bool,
}

/// Another key for a member: their other keys keep working.
async fn add_key(State(app): State<App>, headers: HeaderMap, Path(name): Path<String>, Json(req): Json<NewKey>) -> Response {
    let (me, scope) = admin_or_return!(app, headers);
    let m = match managed(&app, &scope, &name) {
        Ok(m) => m,
        Err(r) => return r,
    };
    match app.store.add_key_of(&name, req.label.as_deref(), req.agent) {
        Ok((key, k)) => {
            given(&app, &scope, &key);
            app.store.note(&me.name, &m.org, format!("added {} for {name}: {}", if k.agent { "an agent's key" } else { "a key" }, k.label));
            Json(serde_json::json!({ "key": key, "id": k.id, "label": k.label, "agent": k.agent })).into_response()
        }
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
    let (me, scope, mine) = match admin_and_key(&app, &headers) {
        Ok(x) => x,
        Err(r) => return r,
    };
    let m = match managed(&app, &scope, &name) {
        Ok(m) => m,
        Err(r) => return r,
    };
    if req.enabled == Some(false) && mine.id == id {
        return refuse(StatusCode::BAD_REQUEST, "That's the key you're using now: switch it off from another admin key.");
    }
    match app.store.set_key(&name, &id, req.enabled, req.label.as_deref()) {
        Ok(k) => {
            if let Some(on) = req.enabled {
                if !on {
                    close_live_of(&app, &m);
                }
                app.store.note(&me.name, &m.org, format!("switched {name}'s key {} {}", k.label, if on { "on" } else { "off" }));
            }
            Json(KeyInfo::from(&k)).into_response()
        }
        Err(e) => refuse(StatusCode::BAD_REQUEST, &e),
    }
}

async fn remove_key(State(app): State<App>, headers: HeaderMap, Path((name, id)): Path<(String, String)>) -> Response {
    let (me, scope, mine) = match admin_and_key(&app, &headers) {
        Ok(x) => x,
        Err(r) => return r,
    };
    let m = match managed(&app, &scope, &name) {
        Ok(m) => m,
        Err(r) => return r,
    };
    if mine.id == id {
        return refuse(StatusCode::BAD_REQUEST, "That's the key you're using now: remove it from another admin key.");
    }
    let label = m.keys.iter().find(|k| k.id == id).map(|k| k.label.clone()).unwrap_or(id.clone());
    match app.store.remove_key(&name, &id) {
        Ok(()) => {
            close_live_of(&app, &m);
            app.store.note(&me.name, &m.org, format!("removed {name}'s key {label}"));
            StatusCode::NO_CONTENT.into_response()
        }
        Err(e) => refuse(StatusCode::BAD_REQUEST, &e),
    }
}

async fn remove_member(State(app): State<App>, headers: HeaderMap, Path(name): Path<String>) -> Response {
    let (me, scope) = admin_or_return!(app, headers);
    let m = match managed(&app, &scope, &name) {
        Ok(m) => m,
        Err(r) => return r,
    };
    if me.name == name {
        return refuse(StatusCode::BAD_REQUEST, "You can't remove yourself.");
    }
    match app.store.remove_member(&name) {
        Ok(()) => {
            close_live_of(&app, &m);
            // And the documents they shared by link.
            app.relay.close_all(&format!("{}\0", m.id));
            app.store.note(&me.name, &m.org, format!("removed {name}"));
            StatusCode::NO_CONTENT.into_response()
        }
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
    async fn an_admin_invites_and_the_link_gives_a_computer_its_key() {
        let (app, [ollie, ada, sam, _gus]) = app("invites");
        let invite = |name: &str| Some(serde_json::json!({ "name": name, "role": "suggest" }));
        // Only admins invite; the answer holds the link, once.
        assert_eq!(ask(&app, &sam, Method::POST, "/api/v1/admin/invites", invite("Lee")).await.0, StatusCode::FORBIDDEN);
        let (status, made) = ask(&app, &ada, Method::POST, "/api/v1/admin/invites", invite("Lee")).await;
        assert_eq!((status, made["member"].as_bool(), made["made_by"].as_str()), (StatusCode::OK, Some(false), Some("Ada")));
        let link = made["link"].as_str().unwrap();
        let token = link.split_once("/join#").unwrap().1;
        // Waiting, seen by the organisation's admin (not its token), not by a member.
        let (_, waiting) = ask(&app, &ada, Method::GET, "/api/v1/admin/invites", None).await;
        assert_eq!(waiting.as_array().unwrap().len(), 1);
        assert!(!waiting.to_string().contains(token) && !waiting.to_string().contains("token"));
        // The link's token, with the computer's name, gives that computer a key: no key is needed to ask.
        let join = |token: &str, computer: &str| serde_json::json!({ "token": token, "computer": computer });
        let (status, joined) = ask(&app, "", Method::POST, "/api/join", Some(join(token, "Lee's laptop"))).await;
        assert_eq!((status, joined["name"].as_str(), joined["organisation"].as_str(), joined["role"].as_str()), (StatusCode::OK, Some("Lee"), Some("Acme"), Some("suggest")));
        let lee = app.store.member_and_key(joined["key"].as_str().unwrap()).unwrap();
        assert_eq!((lee.0.name.as_str(), lee.1.label.as_str()), ("Lee", "Lee's laptop"));
        // Once only, and a made-up token gets the same answer.
        assert_eq!(ask(&app, "", Method::POST, "/api/join", Some(join(token, "Again"))).await.0, StatusCode::GONE);
        assert_eq!(ask(&app, "", Method::POST, "/api/join", Some(join("psi_nothing", "x"))).await.0, StatusCode::GONE);
        // Another computer for a member is a link too; an organisation's admin can't make one for a server admin.
        let (_, more) = ask(&app, &ada, Method::POST, "/api/v1/admin/invites", invite("Lee")).await;
        assert_eq!(more["member"].as_bool(), Some(true));
        assert_eq!(ask(&app, &ada, Method::POST, "/api/v1/admin/invites", invite("Ollie")).await.0, StatusCode::FORBIDDEN);
        // …however the name is dressed: it is checked as the store reads it.
        assert_eq!(ask(&app, &ada, Method::POST, "/api/v1/admin/invites", invite("Ol\u{1}lie ")).await.0, StatusCode::FORBIDDEN);
        assert!(app.store.invites(None).iter().all(|i| i.name != "Ollie"));
        // Cancelled: the link stops working. Removing a member cancels theirs.
        let id = more["id"].as_str().unwrap();
        assert_eq!(ask(&app, &ada, Method::DELETE, &format!("/api/v1/admin/invites/{id}"), None).await.0, StatusCode::NO_CONTENT);
        assert_eq!(ask(&app, &ada, Method::DELETE, &format!("/api/v1/admin/invites/{id}"), None).await.0, StatusCode::NOT_FOUND);
        let (_, again) = ask(&app, &ada, Method::POST, "/api/v1/admin/invites", invite("Lee")).await;
        assert_eq!(ask(&app, &ada, Method::DELETE, "/api/v1/admin/members/Lee", None).await.0, StatusCode::NO_CONTENT);
        let token = again["link"].as_str().unwrap().split_once("/join#").unwrap().1.to_owned();
        assert_eq!(ask(&app, "", Method::POST, "/api/join", Some(join(&token, "x"))).await.0, StatusCode::GONE);
        assert!(app.store.member("Lee").is_none());
        // What happened is listed, newest first: Acme's admin sees Acme's, and the paths from before the version still answer.
        let (_, log) = ask(&app, &ada, Method::GET, "/api/admin/activity", None).await;
        let lines: Vec<String> = log.as_array().unwrap().iter().map(|e| format!("{} {}", e["who"].as_str().unwrap(), e["what"].as_str().unwrap())).collect();
        assert_eq!(lines, ["Ada removed Lee", "Ada made a link for another computer for Lee", "Ada cancelled the invitation for Lee", "Ada made a link for another computer for Lee", "Lee joined from Lee's laptop", "Ada invited Lee"]);
        // A server admin moves a member to another organisation; its admin can't.
        assert_eq!(ask(&app, &ada, Method::PATCH, "/api/v1/admin/members/Sam", Some(serde_json::json!({ "org": "Globex" }))).await.0, StatusCode::FORBIDDEN);
        assert_eq!(ask(&app, &ollie, Method::PATCH, "/api/v1/admin/members/Sam", Some(serde_json::json!({ "org": "Globex" }))).await.0, StatusCode::OK);
        assert_eq!(app.store.org(&app.store.member("Sam").unwrap().org).unwrap().name, "Globex");
        let (_, overview) = ask(&app, &ollie, Method::GET, "/api/v1/admin/overview", None).await;
        assert_eq!((overview["api"].as_u64(), overview["invitations"].as_u64()), (Some(1), Some(0)));
        // Backups: never made is a warning; a server admin makes one now, an organisation's admin can't and isn't told where they go.
        assert!(overview["backups"]["last"].is_null() && overview["warnings"].to_string().contains("never been backed up"));
        assert_eq!(ask(&app, &ada, Method::POST, "/api/v1/admin/backup", None).await.0, StatusCode::FORBIDDEN);
        assert!(ask(&app, &ada, Method::GET, "/api/v1/admin/overview", None).await.1["backups"].is_null());
        let (status, made) = ask(&app, &ollie, Method::POST, "/api/v1/admin/backup", None).await;
        assert_eq!((status, made["at"].as_u64().is_some()), (StatusCode::OK, true));
        let (_, overview) = ask(&app, &ollie, Method::GET, "/api/v1/admin/overview", None).await;
        assert_eq!((overview["backups"]["kept"].as_u64(), overview["backups"]["outside"].as_bool(), overview["warnings"].to_string().contains("backed up")), (Some(1), Some(false), false));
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
    async fn an_agents_key_works_as_its_member_and_administers_nothing() {
        let (app, [ollie, ..]) = app("agent-keys");
        // The server admin makes a key for a script of their own.
        let (status, made) = ask(&app, &ollie, Method::POST, "/api/v1/admin/members/Ollie/keys", Some(serde_json::json!({ "agent": true }))).await;
        assert_eq!((status, made["label"].as_str(), made["agent"].as_bool()), (StatusCode::OK, Some("Agent 1"), Some(true)));
        let bot = made["key"].as_str().unwrap();
        // It is Ollie to the server (their role, their organisation)…
        let (status, me) = ask(&app, bot, Method::GET, "/api/me", None).await;
        assert_eq!((status, me["name"].as_str(), me["agent"].as_bool()), (StatusCode::OK, Some("Ollie"), Some(true)));
        // …but not an admin: nothing under the admin API, by either path.
        for path in ["/api/v1/admin/members", "/api/admin/overview", "/api/v1/admin/activity"] {
            assert_eq!(ask(&app, bot, Method::GET, path, None).await.0, StatusCode::FORBIDDEN, "{path}");
        }
        assert_eq!(ask(&app, bot, Method::POST, "/api/v1/admin/invites", Some(serde_json::json!({ "name": "Eve" }))).await.0, StatusCode::FORBIDDEN);
        // Admins see which keys are agents' keys.
        let (_, list) = ask(&app, &ollie, Method::GET, "/api/v1/admin/members", None).await;
        let keys = list.as_array().unwrap().iter().find(|m| m["name"] == "Ollie").unwrap()["keys"].as_array().unwrap().clone();
        assert_eq!(keys.iter().map(|k| k["agent"].as_bool().unwrap()).collect::<Vec<_>>(), [false, true]);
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

    #[tokio::test]
    async fn a_key_an_organisation_admin_kept_gains_no_rights() {
        let (app, [ollie, ada, sam, _gus]) = app("kept-key");
        let (_, made) = ask(&app, &ada, Method::POST, "/api/v1/admin/members/Sam/keys", Some(serde_json::json!({ "label": "Kept" }))).await;
        let kept = made["key"].as_str().unwrap().to_owned();
        assert!(app.store.member_by_key(&kept).is_some());
        // Sam becomes a server admin: the key Ada gave out stops, Sam's own doesn't.
        assert_eq!(ask(&app, &ollie, Method::PATCH, "/api/v1/admin/members/Sam", Some(serde_json::json!({ "server_admin": true }))).await.0, StatusCode::OK);
        assert_eq!(ask(&app, &kept, Method::GET, "/api/v1/admin/members", None).await.0, StatusCode::UNAUTHORIZED);
        assert_eq!(ask(&app, &sam, Method::GET, "/api/v1/admin/members", None).await.0, StatusCode::OK);
        // The same for a member moved to another organisation, and for a link an organisation admin made.
        let (_, added) = ask(&app, &ada, Method::POST, "/api/v1/admin/members", Some(serde_json::json!({ "name": "Lee" }))).await;
        let first = added["key"].as_str().unwrap().to_owned();
        let (_, link) = ask(&app, &ada, Method::POST, "/api/v1/admin/invites", Some(serde_json::json!({ "name": "Lee" }))).await;
        let (second, _) = app.store.accept_invite(link["link"].as_str().unwrap().split('#').nth(1).unwrap(), "x").unwrap();
        assert!(app.store.member_by_key(&first).is_some() && app.store.member_by_key(&second).is_some());
        assert_eq!(ask(&app, &ollie, Method::PATCH, "/api/v1/admin/members/Lee", Some(serde_json::json!({ "org": "Globex" }))).await.0, StatusCode::OK);
        assert!(app.store.member_by_key(&first).is_none() && app.store.member_by_key(&second).is_none());
    }

    #[tokio::test]
    async fn live_documents_close_when_someone_loses_access() {
        let (app, [ollie, _ada, _sam, _gus]) = app("live-cut");
        let sam = app.store.member("Sam").unwrap();
        let (doc, other, link) = (format!("org:{}:Plan.md", sam.org), "org:elsewhere:Plan.md", format!("{}\0Notes.md", sam.id));
        let open = || {
            app.relay.open_members(&doc, "");
            app.relay.open_members(other, "");
            app.relay.open(&link, "");
        };
        let is_open = |k: &str| app.relay.room_keys().iter().any(|r| r == k);
        open();
        assert_eq!(ask(&app, &ollie, Method::PATCH, "/api/v1/admin/members/Sam", Some(serde_json::json!({ "org_admin": false }))).await.0, StatusCode::OK);
        assert!(is_open(&doc), "nothing they lost");
        assert_eq!(ask(&app, &ollie, Method::PATCH, "/api/v1/admin/members/Sam", Some(serde_json::json!({ "role": "view" }))).await.0, StatusCode::OK);
        assert!(!is_open(&doc) && is_open(other) && is_open(&link));
        open();
        assert!(ask(&app, &ollie, Method::DELETE, "/api/v1/admin/members/Sam", None).await.0.is_success());
        assert!(!is_open(&doc) && !is_open(&link) && is_open(other));
    }
}
