//! Simplesaurus's backend: a folder of Markdown files (library.rs), its
//! history and sync, and the app's commands.

mod equation_model;
mod tls;
mod addon_packages;
mod addon_programs;
mod addon_skills;
mod addons;
mod archive;
mod calendar;
mod cite;
mod agent_targets;
mod agents;
mod agent_here;
mod kiro_agent;
mod claude;
mod config;
mod file_cache;
mod library;
mod linked;
mod links;
mod share;
mod trash;
mod history;
mod kept;
mod places;
mod merge;
mod conflicts;
mod code_cite;
mod local_ai;
mod freeze_log;
mod launch_log;
mod attachments;
mod bindings;
mod bridges;
mod images;
mod import;
mod outside;
mod pandoc;
mod synced_folders;
mod problems;
mod pdf;
#[cfg(target_os = "linux")]
mod pdf_links;
mod sync;
mod source_view;
mod figures;
mod table_import;
mod touch;
mod touch_delete;
mod public_check;
mod quiet;
mod search;
mod tree;
mod updates;
mod watch;
mod web_process;

use config::{read_config, update_config};
use library::{doc_path, library_dir, valid_id};
use std::fs;
use std::sync::{Mutex, MutexGuard, PoisonError};
use tauri::Emitter;

/// Lock a mutex, carrying on if a thread panicked while holding it (what it
/// guards is never left half changed).
pub(crate) fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// One at a time: commits and syncs of the library's history.
static HISTORY: Mutex<()> = Mutex::new(());

/// Lock a mutex if that can be done within `wait`: for something that may be
/// skipped rather than wait for ever behind a sync stuck on the network.
pub(crate) fn lock_within<T>(m: &Mutex<T>, wait: std::time::Duration) -> Option<MutexGuard<'_, T>> {
    let until = std::time::Instant::now() + wait;
    loop {
        match m.try_lock() {
            Ok(g) => return Some(g),
            Err(std::sync::TryLockError::Poisoned(p)) => return Some(p.into_inner()),
            Err(std::sync::TryLockError::WouldBlock) if std::time::Instant::now() < until => std::thread::sleep(std::time::Duration::from_millis(25)),
            Err(std::sync::TryLockError::WouldBlock) => return None,
        }
    }
}

/// The document open live in the organisation's folder, if any (sync.rs
/// `Live`): set and cleared by the window (`org_live_mark`), added to by
/// each save. In memory only, so it never outlives the app.
pub(crate) static LIVE: Mutex<Option<sync::Live>> = Mutex::new(None);

/// Notes changes for version history (see history.rs).
pub(crate) static COMMITTER: std::sync::LazyLock<history::Committer> = std::sync::LazyLock::new(history::Committer::new);

/// Commit the library's changes now, if version history is on.
fn commit_history() -> Result<Option<String>, String> {
    commit_history_if(false)
}

/// Commit the library's changes now; `force`: even with version history
/// off (Restore keeps the text it replaces).
fn commit_history_if(force: bool) -> Result<Option<String>, String> {
    let _one = lock(&HISTORY);
    commit_library(&read_config(), &library_dir()?, force)
}

fn commit_library(config: &serde_json::Value, root: &std::path::Path, force: bool) -> Result<Option<String>, String> {
    if !force && config["history"].as_bool() == Some(false) {
        return Ok(None);
    }
    let author = config["shareName"].as_str().unwrap_or("").to_owned();
    // The organisation's folder has its own history (history.rs); the
    // library's is committed even when that one can't be.
    let org = match history::Hist::org(root) {
        Some(h) => history::commit_at(&h, &author),
        None => Ok(None),
    };
    let library = history::commit(root, &author)?;
    Ok(library.or(org?))
}

/// Sync the organisation's shared folder with the server, if this library
/// has one. None: no organisation.
fn run_org_sync() -> Option<Result<sync::Outcome, String>> {
    let root = library_dir().ok()?;
    let org = history::Hist::org(&root)?;
    let (url, key) = server().ok()?;
    let _one = lock(&HISTORY);
    let remote = places::origin(&org.git_dir);
    if !remote.is_empty() && !sync::on_server(&url, &remote) {
        return Some(Err(format!("The organisation's folder in this library syncs with {remote}, not with your server ({url}), so nothing was sent. Connect again in Settings → Organisation.")));
    }
    let config = read_config();
    let author = config["shareName"].as_str().unwrap_or("").to_owned();
    // (Sync's paths are inside the organisation's folder; the live
    // document's are ids in the library.)
    let folder = history::org_folder(&root).unwrap_or_default();
    let earlier = |path: &str, text: &[u8]| lock(&LIVE).as_ref().is_some_and(|l| l.had(&format!("{folder}/{path}"), text));
    // A view member's pushes are refused: it only takes everyone's changes.
    let may_push = config["org"]["role"].as_str() != Some("view");
    Some(sync::sync_member(&org, &author, Some(&key), &sync::Member { may_push, earlier: &earlier }))
}

/// The document open live in the organisation's folder (`path`, its id in
/// the library, with `text`, what the window has now), or none: so sync
/// doesn't merge another member's earlier copy of the same room with this
/// one (sync.rs `Live`).
#[tauri::command(async)]
fn org_live_mark(path: Option<String>, text: Option<String>) {
    let mut live = lock(&LIVE);
    match path {
        None => *live = None,
        Some(p) => {
            if live.as_ref().is_none_or(|l| l.path != p) {
                *live = Some(sync::Live::new(&p));
            }
            if let (Some(l), Some(t)) = (live.as_mut(), text) {
                l.saw(t.as_bytes());
            }
        }
    }
}

/// The settings' record of the addresses folders were given in this app, by
/// the folder's id (places.rs). What a library folder itself says isn't
/// enough to sync: it may have come from someone else, and git sends
/// documents to that address, and runs a local one's programs.
const PLACE_REMOTES: &str = "placeRemotes";

/// Libraries from before the record: the addresses they already sync with.
/// Once, at start, so before another folder can be chosen.
fn record_place_remotes() {
    if read_config()[PLACE_REMOTES].is_object() {
        return;
    }
    let known: serde_json::Map<String, serde_json::Value> = library_dir().map(|root| places::all(&root).into_iter().map(|p| (p.id.clone(), if bridges::of(&root, &p).is_some() { THROUGH_ADDON.into() } else { places::url(&root, &p).into() })).collect()).unwrap_or_default();
    let _ = update_config(|v| v[PLACE_REMOTES] = known.into());
}

/// What is kept in place of an address for a folder connected through an
/// add-on: its repository is in the library folder, which may be moved.
const THROUGH_ADDON: &str = "through an add-on";

/// Whether a folder may sync: with the address chosen for it on this
/// computer, or through the add-on it was connected with on this computer.
/// (An add-on's repository is inside the library, and a push to it runs the
/// hooks it has: one that came with someone else's folder is left alone.)
fn place_chosen(chosen: &str, through_addon: bool, found: &str) -> Result<(), String> {
    if !through_addon {
        return not_chosen(chosen, found);
    }
    if chosen == THROUGH_ADDON {
        return Ok(());
    }
    Err("This folder says it syncs through an add-on, but it wasn't connected on this computer, so nothing was sent. To sync it here, remove its location in Settings → History & sync, then connect a new folder.".into())
}

/// An address in the library folder that isn't the one chosen in this app.
fn not_chosen(chosen: &str, found: &str) -> Result<(), String> {
    if found.is_empty() || places::bare(chosen) == places::bare(found) {
        return Ok(());
    }
    Err(format!("This folder says it syncs with {found}, which wasn't chosen on this computer, so nothing was sent. If you trust that address, give it again in Settings → History & sync."))
}

/// Sync the history with its remote.
fn run_sync() -> Result<sync::Outcome, String> {
    let _one = lock(&HISTORY);
    let config = read_config();
    if config["history"].as_bool() == Some(false) {
        return Err("Version history is off, so there is nothing to sync.".into());
    }
    // The remote is the sharing server: sign in with the access key.
    let root = library_dir()?;
    let remote = places::origin(&history::Hist::library(&root).git_dir);
    not_chosen(config["historyRemote"].as_str().unwrap_or(""), &remote)?;
    let key = config["serverKey"].as_str().filter(|_| sync::on_server(config["serverUrl"].as_str().unwrap_or(""), &remote));
    sync::sync(&root, config["shareName"].as_str().unwrap_or(""), key)
}

/// Point the history at a remote ("" to stop syncing).
#[tauri::command(async)]
fn history_set_remote(url: String) -> Result<(), String> {
    sync::set_remote(&library_dir()?, &url)
}

/// How each location's last sync in this session went, by folder ("" for
/// the library's): when (milliseconds since 1970), and its outcome.
static LAST_SYNC: Mutex<Option<std::collections::HashMap<String, (i64, Result<sync::Outcome, String>)>>> = Mutex::new(None);

fn noted(folder: &str, outcome: Result<sync::Outcome, String>) -> Result<sync::Outcome, String> {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64);
    lock(&LAST_SYNC).get_or_insert_with(Default::default).insert(folder.to_owned(), (now, outcome.clone()));
    outcome
}

/// Sync every location now: the library's own (when it has a remote),
/// then each folder with one of its own. The window is told of each, as
/// it is of a background sync. Returns how each went, by folder ("" for
/// the library's).
fn sync_all(handle: &tauri::AppHandle, remote: bool) -> Vec<(String, Result<sync::Outcome, String>)> {
    let mut all = Vec::new();
    if remote {
        let outcome = noted("", run_sync());
        let _ = handle.emit("history-synced", outcome.clone());
        all.push((String::new(), outcome));
    }
    for place in library_dir().map(|root| places::all(&root).into_iter().filter(|p| !places::url(&root, p).is_empty()).collect::<Vec<_>>()).unwrap_or_default() {
        let outcome = noted(&place.folder, run_place_sync(&place));
        let _ = handle.emit("place-synced", serde_json::json!({ "folder": place.folder, "outcome": outcome }));
        all.push((place.folder, outcome));
    }
    all
}

/// The command asked for something (watch.rs `Ask`): do it, and write the
/// answer it is waiting for.
pub(crate) fn asked(app: &tauri::AppHandle, root: &std::path::Path, asked: watch::Asked) {
    match asked.ask {
        // The window opens the document and its Share window; sharing
        // starts when the person presses Share there.
        watch::Ask::Share { doc } => {
            let outcome = if valid_id(&doc) && root.join(&doc).is_file() {
                app.emit("ask-share", &doc).map(|()| serde_json::json!(doc)).map_err(|e| e.to_string())
            } else {
                Err(format!("no document “{doc}” in the library"))
            };
            watch::answer(root, &asked.id, outcome);
        }
        // On a thread of its own: a sync waits on the network, and the
        // folder watcher must keep noticing changes meanwhile.
        watch::Ask::Sync => {
            let (app, root) = (app.clone(), root.to_path_buf());
            std::thread::spawn(move || {
                let remote = !read_config()["historyRemote"].as_str().unwrap_or("").trim().is_empty();
                let all = sync_all(&app, remote);
                let outcome = if all.is_empty() {
                    Err("This library doesn't sync anywhere yet: choose where in Settings → History & sync.".into())
                } else {
                    Ok(serde_json::json!(all.into_iter().map(|(folder, outcome)| serde_json::json!({ "folder": folder, "outcome": outcome })).collect::<Vec<_>>()))
                };
                watch::answer(&root, &asked.id, outcome);
            });
        }
    }
}

/// Sync one folder that has a location of its own (places.rs). Its paths
/// in the outcome are the library's.
fn run_place_sync(place: &places::Place) -> Result<sync::Outcome, String> {
    let _one = lock(&HISTORY);
    let config = read_config();
    if config["history"].as_bool() == Some(false) {
        return Err("Version history is off, so there is nothing to sync.".into());
    }
    let root = library_dir()?;
    bridges::point(&root, place)?;
    let remote = places::url(&root, place);
    place_chosen(config[PLACE_REMOTES][&place.id].as_str().unwrap_or(""), bridges::of(&root, place).is_some(), &remote)?;
    let key = config["serverKey"].as_str().filter(|_| sync::on_server(config["serverUrl"].as_str().unwrap_or(""), &remote));
    let h = history::Hist::place(&root, place);
    let mut outcome = sync::sync_at(&h, config["shareName"].as_str().unwrap_or(""), key)?;
    for path in outcome.changed.iter_mut().chain(outcome.with_suggestions.iter_mut()) {
        *path = format!("{}{path}", h.prefix);
    }
    Ok(outcome)
}

/// Where the library syncs: the library's own location first (folder ""),
/// then each folder with one of its own.
#[derive(serde::Serialize)]
struct Location {
    folder: String,
    url: String,
    /// The last sync in this session: when, and "pushed", "pulled", … or
    /// the error.
    at: Option<i64>,
    result: Option<sync::Outcome>,
    error: Option<String>,
    /// What it is connected to, when it syncs through an add-on.
    bridge: Option<bridges::Bridge>,
}

#[tauri::command(async)]
fn sync_locations() -> Result<Vec<Location>, String> {
    let root = library_dir()?;
    let last = lock(&LAST_SYNC).clone().unwrap_or_default();
    let location = |folder: String, url: String| {
        let (at, result, error) = match last.get(&folder) {
            Some((at, Ok(o))) => (Some(*at), Some(o.clone()), None),
            Some((at, Err(e))) => (Some(*at), None, Some(e.clone())),
            None => (None, None, None),
        };
        Location { folder, url, at, result, error, bridge: None }
    };
    let mut all = vec![location(String::new(), read_config()["historyRemote"].as_str().unwrap_or("").trim().to_owned())];
    all.extend(places::all(&root).into_iter().map(|p| Location { bridge: bridges::of(&root, &p), ..location(p.folder.clone(), places::url(&root, &p)) }));
    Ok(all)
}

/// Give a folder a sync location of its own, or change it. The folder is
/// made if it isn't there (to bring one in from its location).
#[tauri::command(async)]
fn sync_location_set(folder: String, url: String) -> Result<(), String> {
    let root = library_dir()?;
    let _one = lock(&HISTORY);
    if places::at(&root, &folder).is_some_and(|p| bridges::of(&root, &p).is_some()) {
        return Err("That folder syncs through an add-on. Remove its location first.".into());
    }
    let place = places::set(&root, &folder, &url)?;
    update_config(|v| v[PLACE_REMOTES][&place.id] = url.trim().into())?;
    COMMITTER.touch();
    Ok(())
}

/// The folder syncs with the rest of the library again.
#[tauri::command(async)]
fn sync_location_remove(folder: String) -> Result<(), String> {
    let root = library_dir()?;
    let _one = lock(&HISTORY);
    match places::at(&root, &folder).filter(|p| bridges::of(&root, p).is_some()) {
        Some(p) => {
            bridges::remove(&root, &p)?;
            bridges::secrets::delete(&p.id);
        }
        None => places::remove(&root, &folder)?,
    }
    lock(&LAST_SYNC).get_or_insert_with(Default::default).remove(folder.trim_matches('/'));
    COMMITTER.touch();
    Ok(())
}

/// Connect a folder through an add-on (bridges.rs). `secrets` go to the
/// keychain and are in no file of the library.
#[tauri::command(async)]
fn bridge_add(folder: String, bridge: bridges::Bridge, secrets: serde_json::Value) -> Result<bridges::Bridge, String> {
    let root = library_dir()?;
    let _one = lock(&HISTORY);
    let made = bridges::add(&root, &folder, bridge)?;
    let kept = bridges::secrets::set(&made.id, &secrets).and_then(|()| update_config(|v| v[PLACE_REMOTES][&made.id] = THROUGH_ADDON.into()));
    if let Err(e) = kept {
        if let Some(p) = places::at(&root, &folder) {
            let _ = bridges::remove(&root, &p);
        }
        return Err(e);
    }
    COMMITTER.touch();
    Ok(made)
}

/// A location's secrets, for its add-on.
#[tauri::command(async)]
fn bridge_secrets(id: String) -> serde_json::Value {
    bridges::secrets::get(&id)
}

#[tauri::command(async)]
fn bridge_pulled(id: String, files: Vec<bridges::Pulled>) -> Result<(), String> {
    let _one = lock(&HISTORY);
    bridges::pulled(&library_dir()?, &id, &files)
}

#[tauri::command(async)]
fn bridge_changes(id: String) -> Result<Vec<bridges::Change>, String> {
    let _one = lock(&HISTORY);
    bridges::changes(&library_dir()?, &id)
}

/// The document's changes that aren't on the other side of its folder's
/// add-on; none for any other document.
#[tauri::command(async)]
fn bridge_draft(id: String) -> Result<Option<bridges::Draft>, String> {
    library::doc_path(&id)?;
    bridges::draft(&library_dir()?, &id)
}

#[tauri::command(async)]
fn bridge_outgoing(id: String, path: String, was: String, text: String) -> Result<String, String> {
    let _one = lock(&HISTORY);
    bridges::outgoing(&library_dir()?, &id, &path, &was, &text)
}

#[tauri::command(async)]
fn bridge_sent(id: String, files: Vec<bridges::Sent>) -> Result<(), String> {
    let _one = lock(&HISTORY);
    bridges::sent(&library_dir()?, &id, &files)
}

/// Sync one location now: a folder's own, or the library's (folder "").
#[tauri::command]
async fn sync_location_now(folder: String) -> Result<sync::Outcome, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let folder = folder.trim_matches('/').to_owned();
        if folder.is_empty() {
            return noted("", run_sync());
        }
        let place = places::at(&library_dir()?, &folder).ok_or("That folder has no sync location of its own.")?;
        noted(&folder, run_place_sync(&place))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Commit now: when a document is closed, and before the app quits; with
/// `force`, before Restore, even with version history off.
///
/// Without `force` it waits at most 10 seconds for a sync to finish, then
/// skips: closing a document or the app must never wait for ever behind a
/// sync stuck on the network, and nothing is lost (the files are saved; the
/// next commit takes the change in). Never cut short once started: a commit
/// stopped halfway can leave git's lock file behind.
#[tauri::command(async)]
fn history_commit(force: Option<bool>) -> Result<Option<String>, String> {
    if force.unwrap_or(false) {
        return commit_history_if(true);
    }
    let Some(_one) = lock_within(&HISTORY, std::time::Duration::from_secs(10)) else {
        return Ok(None);
    };
    commit_library(&read_config(), &library_dir()?, false)
}

/// Whether an agent (the `simplesaurus` command) wrote document `id` since
/// the last commit.
#[tauri::command(async)]
fn agent_wrote(id: String) -> bool {
    library_dir().is_ok_and(|root| history::agent_wrote(&root, &id))
}

/// A document's versions, newest first (following renames and moves).
#[tauri::command(async)]
fn history_versions(id: String) -> Result<Vec<history::Version>, String> {
    doc_path(&id)?;
    let root = library_dir()?;
    let (h, inner) = history::for_path(&root, &id);
    // Paths in the library's terms, whichever history the document is in.
    let prefix = id.strip_suffix(&inner).unwrap_or("").to_owned();
    Ok(history::versions(&h, &inner, 200)?.into_iter().map(|v| history::Version { path: format!("{prefix}{}", v.path), ..v }).collect())
}

/// A document's text in one version (`path`: its path in that version).
#[tauri::command(async)]
fn history_read(version: String, path: String) -> Result<String, String> {
    if !valid_id(&path) {
        return Err("invalid document path".into());
    }
    let (h, inner) = history::for_path(&library_dir()?, &path);
    history::read(&h, &version, &inner)
}

/// Merge two versions of a document from a common one (merge.rs): for a
/// kept document whose file changed while its owner was away.
#[tauri::command(async)]
fn merge_text(base: String, ours: String, theirs: String, path: Option<String>, from: Option<String>) -> Result<serde_json::Value, String> {
    let m = merge::merge3(&base, &ours, &theirs);
    // Clashes in a document are kept for the conflict editor.
    if let Some(p) = path.filter(|p| valid_id(p)) {
        conflicts::record(&library_dir()?, &p, from.as_deref().unwrap_or(""), m.clashes)?;
    }
    Ok(serde_json::json!({ "text": m.text, "conflicts": m.conflicts }))
}

/// A document's clashes waiting, if any.
#[tauri::command(async)]
fn conflict_get(path: String) -> Result<Option<conflicts::Record>, String> {
    Ok(conflicts::get(&library_dir()?, &path))
}

/// A document's clashes are dealt with.
#[tauri::command(async)]
fn conflict_clear(path: String) -> Result<(), String> {
    conflicts::clear(&library_dir()?, &path);
    Ok(())
}

// ----------------------------------------------------------- sharing server

/// The sharing server in Settings, and the access key for it.
fn server() -> Result<(String, String), String> {
    let c = read_config();
    let url = c["serverUrl"].as_str().unwrap_or("").trim().trim_end_matches('/').to_owned();
    let key = c["serverKey"].as_str().unwrap_or("").trim().to_owned();
    if url.is_empty() || key.is_empty() {
        return Err("No sharing server set: add one in Settings.".into());
    }
    Ok((url, key))
}

async fn server_call(method: reqwest::Method, path: &str, body: Option<serde_json::Value>, url: &str, key: &str) -> Result<serde_json::Value, String> {
    let client = reqwest::Client::builder().timeout(std::time::Duration::from_secs(15)).build().map_err(|e| e.to_string())?;
    let mut req = client.request(method, format!("{url}{path}")).bearer_auth(key);
    if let Some(b) = body {
        req = req.json(&b);
    }
    let r = req.send().await.map_err(|e| format!("Couldn't reach {url}: {e}"))?;
    let status = r.status();
    if !status.is_success() {
        let text = r.text().await.unwrap_or_default();
        return Err(if text.is_empty() { format!("The server answered {status}") } else { text });
    }
    Ok(r.json().await.unwrap_or(serde_json::Value::Null))
}

/// Check a server address and key (Settings): who the key belongs to
/// (name, organisation, role, org_admin, server_admin).
#[tauri::command]
async fn server_check(url: String, key: String) -> Result<serde_json::Value, String> {
    server_call(reqwest::Method::GET, "/api/me", None, url.trim().trim_end_matches('/'), key.trim()).await
}

/// An invitation link's server address and token: the link is the
/// server's address, "/join#", and the token (server/src/admin.rs).
fn invite_parts(link: &str) -> Option<(String, String)> {
    let (base, token) = link.trim().split_once("/join#")?;
    let base = base.trim_end_matches('/');
    let ok = (base.starts_with("https://") || base.starts_with("http://")) && token.starts_with("psi_") && token.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
    ok.then(|| (base.to_owned(), token.to_owned()))
}

/// An invitation link that opened the app (`simplesaurus://join?link=…`,
/// from the button on the server's join page): the link itself, if it is
/// one. Nothing else is taken from such an address.
fn join_link_in(url: &str) -> Option<String> {
    let rest = url.strip_prefix("simplesaurus://join")?;
    let query = rest.trim_start_matches('/').strip_prefix('?')?;
    let link = query.split('&').find_map(|p| p.strip_prefix("link="))?;
    let link = urlencoding::decode(link).ok()?.into_owned();
    invite_parts(&link).map(|_| link)
}

/// The invitation link the app was opened with, until Settings has taken it.
static JOIN_LINK: Mutex<Option<String>> = Mutex::new(None);

/// Note an invitation link among the addresses the app was opened with,
/// and tell the window (it opens Settings → Organisation with it filled in).
fn opened_with<R: tauri::Runtime>(app: &tauri::AppHandle<R>, urls: impl IntoIterator<Item = String>) {
    if let Some(link) = urls.into_iter().find_map(|u| join_link_in(&u)) {
        *lock(&JOIN_LINK) = Some(link);
        let _ = app.emit("join-link", ());
    }
}

/// The invitation link the app was opened with. Settings takes it (once);
/// the window, starting, only looks (`peek`) to know to open Settings.
#[tauri::command(async)]
fn take_join_link(peek: bool) -> Option<String> {
    let mut link = lock(&JOIN_LINK);
    if peek { link.clone() } else { link.take() }
}

/// Use an invitation link (Settings → Organisation): the server gives this
/// computer a key of its own, labelled `computer`, and the link is spent.
/// The answer has the server's address ("url"), the key, and who the
/// member is. Each way it can fail is said in words.
#[tauri::command]
async fn server_join(link: String, computer: String) -> Result<serde_json::Value, String> {
    let (url, token) = invite_parts(&link).ok_or("That isn't an invitation link. It looks like https://…/join#psi_… : copy the whole of it.")?;
    let client = reqwest::Client::builder().timeout(std::time::Duration::from_secs(15)).build().map_err(|e| e.to_string())?;
    let r = client
        .post(format!("{url}/api/join"))
        .json(&serde_json::json!({ "token": token, "computer": computer.trim() }))
        .send()
        .await
        .map_err(|_| format!("Couldn't reach {url}. Check your connection, and ask your admin whether the server is running."))?;
    let status = r.status();
    if status == reqwest::StatusCode::GONE {
        return Err(r.text().await.unwrap_or_default());
    }
    let mut me: serde_json::Value = match r.json().await {
        Ok(v) if status.is_success() => v,
        _ => return Err(format!("{url} answered, but not as a Simplesaurus Server that takes invitation links (0.2 or later). Ask your admin to check the address and update the server.")),
    };
    if me["key"].as_str().is_none_or(str::is_empty) {
        return Err(format!("{url} answered, but gave no key. Ask your admin for a new link."));
    }
    me["url"] = url.into();
    Ok(me)
}

/// The program on this computer that says text aloud, for a window whose
/// own voice is missing (Linux's, mostly): the first of these there is.
fn speech_program() -> Option<(&'static str, &'static [&'static str])> {
    // (spd-say -w: wait until it has been said, so its end is the reading's end.)
    let known: [(&str, &[&str]); 4] = [("spd-say", &["-w", "--"]), ("say", &["--"]), ("espeak-ng", &["--"]), ("espeak", &["--"])];
    known.into_iter().find(|(p, _)| std::env::var_os("PATH").is_some_and(|path| std::env::split_paths(&path).any(|d| d.join(p).is_file())))
}

/// What is being said aloud now, to stop it.
static SPEAKING: Mutex<Option<(u64, std::process::Child)>> = Mutex::new(None);
static SPOKEN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// Say `text` aloud with the computer's speech program (a11y/speech.ts).
/// Returns when it has been said (true) or was stopped (false).
#[tauri::command(async)]
fn speak(text: String) -> Result<bool, String> {
    speak_stop();
    let (program, args) = speech_program().ok_or("this computer has no speech voice the app can use. On Linux, install speech-dispatcher (spd-say) or espeak-ng.")?;
    let text: String = text.chars().filter(|c| !c.is_control()).take(20_000).collect();
    let mut cmd = quiet::quiet(std::process::Command::new(program));
    cmd.args(args).arg(text).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
    let child = cmd.spawn().map_err(|e| format!("couldn't start {program}: {e}"))?;
    let id = SPOKEN.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
    *lock(&SPEAKING) = Some((id, child));
    loop {
        std::thread::sleep(std::time::Duration::from_millis(60));
        let mut now = lock(&SPEAKING);
        match now.as_mut() {
            // Stopped, or another reading took its place.
            Some((n, _)) if *n != id => return Ok(false),
            None => return Ok(false),
            Some((_, child)) => {
                if let Ok(Some(_)) = child.try_wait() {
                    *now = None;
                    return Ok(true);
                }
            }
        }
    }
}

/// Stop what is being said aloud.
#[tauri::command(async)]
fn speak_stop() {
    if let Some((_, mut child)) = lock(&SPEAKING).take() {
        let _ = child.kill();
        let _ = child.wait();
        // speech-dispatcher goes on speaking after its client is gone: tell it to stop.
        if speech_program().is_some_and(|(p, _)| p == "spd-say") {
            let _ = quiet::quiet(std::process::Command::new("spd-say")).arg("-C").status();
        }
    }
}

/// This computer's name, to label its key with ("Sam's laptop" is better:
/// the member can change it before joining).
#[tauri::command(async)]
fn computer_name() -> String {
    let from_file = std::fs::read_to_string("/etc/hostname").ok();
    let name = from_file.or_else(|| std::env::var("COMPUTERNAME").ok()).or_else(|| std::env::var("HOSTNAME").ok()).unwrap_or_default();
    let name: String = name.trim().chars().filter(|c| !c.is_control()).take(60).collect();
    if name.is_empty() { "This computer".into() } else { name }
}

/// A folder name from an organisation's name: no path separators, no
/// leading dots (hidden), at most 80 characters.
fn folder_name(org: &str) -> String {
    let n: String = org.chars().map(|c| if matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || c.is_control() { '-' } else { c }).take(80).collect();
    let n = n.trim().trim_start_matches('.').trim().to_owned();
    if n.is_empty() { "Shared".into() } else { n }
}

/// Join the server's organisation (Settings, once the key checks out): its
/// shared folder appears in the library, synced with the server. A folder
/// of private documents that happens to have the organisation's name is
/// left alone: the shared one is then "<name> (shared)".
#[tauri::command]
async fn org_join() -> Result<serde_json::Value, String> {
    let (url, key) = server()?;
    let me = server_call(reqwest::Method::GET, "/api/me", None, &url, &key).await?;
    let org = me["organisation"].as_str().filter(|o| !o.is_empty()).ok_or("This server has no organisation for that key.")?.to_owned();
    let root = library_dir()?;
    let _one = lock(&HISTORY);
    let folder = match history::org_folder(&root) {
        Some(f) => f,
        None => {
            let name = folder_name(&org);
            let taken = root.join(&name).read_dir().is_ok_and(|mut d| d.next().is_some());
            if taken { format!("{name} (shared)") } else { name }
        }
    };
    history::set_org_folder(&root, Some(&folder))?;
    let org_hist = history::Hist::org(&root).ok_or("no organisation folder")?;
    sync::set_remote_at(&org_hist, &format!("{url}/git/org.git"))?;
    Ok(serde_json::json!({ "organisation": org, "folder": folder, "role": me["role"], "org_admin": me["org_admin"], "server_admin": me["server_admin"], "key": me["key"] }))
}

/// Stop syncing the organisation's folder (the server was removed from
/// Settings). Its documents stay in the library, as ordinary documents.
#[tauri::command(async)]
fn org_leave() -> Result<(), String> {
    let root = library_dir()?;
    let _one = lock(&HISTORY);
    if let Some(org) = history::Hist::org(&root) {
        sync::set_remote_at(&org, "")?;
    }
    history::set_org_folder(&root, None)
}

/// The version of a document in the organisation's folder to cite (the
/// citation window's "Organisation document"): its changes committed first
/// if it has any, then the commit that last changed it (history.rs `pin`).
/// A document anywhere else in the library is refused: people reading the
/// citing document couldn't open it.
#[tauri::command(async)]
fn org_cite_version(id: String) -> Result<serde_json::Value, String> {
    let root = library_dir()?;
    let p = org_cite_pin(&root, &id, read_config()["shareName"].as_str().unwrap_or(""))?;
    Ok(serde_json::json!({ "id": id, "commit": p.commit, "author": p.author, "time": p.time, "title": p.title }))
}

fn org_cite_pin(root: &std::path::Path, id: &str, author: &str) -> Result<history::Pinned, String> {
    let folder = history::org_folder(root).ok_or("This library has no organisation, so there is no shared folder to cite from.")?;
    let rel = id
        .strip_prefix(&format!("{folder}/"))
        .filter(|r| r.split('/').all(|p| !p.is_empty() && !p.starts_with('.')))
        .ok_or("Only documents in the organisation's folder can be cited: people reading your document couldn't open one of your own.")?;
    let h = history::Hist::org(root).ok_or("no organisation folder")?;
    let _one = lock(&HISTORY);
    history::pin(&h, rel, author)
}

/// The server's admin API (Settings → Organisation → Administer), with
/// this member's key: only paths under /api/admin/.
#[tauri::command]
async fn server_admin(method: String, path: String, body: Option<serde_json::Value>) -> Result<serde_json::Value, String> {
    if !(path.starts_with("/api/admin/") || path.starts_with("/api/v1/admin/")) || path.contains("..") {
        return Err("not an admin request".into());
    }
    let method = match method.as_str() {
        "GET" => reqwest::Method::GET,
        "POST" => reqwest::Method::POST,
        "PATCH" => reqwest::Method::PATCH,
        "DELETE" => reqwest::Method::DELETE,
        _ => return Err("not an admin request".into()),
    };
    let (url, key) = server()?;
    server_call(method, &path, body, &url, &key).await
}

/// A document in the organisation's folder (`path`: inside the folder),
/// open in this app: the server's address for its room, where everyone with
/// it open edits together.
#[tauri::command]
async fn org_live(path: String) -> Result<serde_json::Value, String> {
    let (url, key) = server()?;
    server_call(reqwest::Method::POST, "/api/org/live", Some(serde_json::json!({ "path": path })), &url, &key).await
}

/// A document open live in the organisation's folder was renamed (`from`
/// and `to`: inside the folder): its room follows it on the server.
#[tauri::command]
async fn org_live_rename(from: String, to: String) -> Result<(), String> {
    let (url, key) = server()?;
    server_call(reqwest::Method::POST, "/api/org/live/rename", Some(serde_json::json!({ "from": from, "to": to })), &url, &key).await.map(|_| ())
}

/// A document in the organisation's folder as it was when last synced with
/// the server (None: not there then): what offline edits are merged from.
#[tauri::command(async)]
fn org_base(path: String) -> Result<Option<String>, String> {
    let root = library_dir()?;
    let org = history::Hist::org(&root).ok_or("This library isn't in an organisation.")?;
    sync::remote_text(&org, &path)
}

/// Sync the organisation's folder now.
#[tauri::command]
async fn org_sync() -> Result<sync::Outcome, String> {
    tauri::async_runtime::spawn_blocking(|| run_org_sync().unwrap_or_else(|| Err("This library isn't in an organisation.".into()))).await.map_err(|e| e.to_string())?
}

/// Open a room on the sharing server for a document: its links.
#[tauri::command]
async fn server_share_open(id: String, title: String, keep: Option<bool>) -> Result<serde_json::Value, String> {
    let (url, key) = server()?;
    server_call(reqwest::Method::POST, "/api/rooms", Some(serde_json::json!({ "doc": id, "title": title, "keep": keep.unwrap_or(false) })), &url, &key).await
}

#[tauri::command]
async fn server_share_close(id: String) -> Result<(), String> {
    let (url, key) = server()?;
    server_call(reqwest::Method::DELETE, "/api/rooms", Some(serde_json::json!({ "doc": id, "title": "" })), &url, &key).await.map(|_| ())
}

/// Ask where to save an export (the Save dialog, shown from here so the
/// window can't write anywhere else) and write it there. Returns the path,
/// or None if the person cancelled. `beside`: a second file that goes with
/// it (a Markdown export's sources, src/format/csl.ts), saved next to it.
#[tauri::command(async)]
fn save_export(app: tauri::AppHandle, name: String, filter: String, extension: String, contents: String, base64: Option<bool>, beside: Option<Beside>) -> Result<Option<String>, String> {
    use base64::Engine;
    use tauri_plugin_dialog::DialogExt;
    // A file that isn't text (Word) comes as base64.
    let bytes = if base64.unwrap_or(false) { base64::engine::general_purpose::STANDARD.decode(contents).map_err(|e| e.to_string())? } else { contents.into_bytes() };
    let Some(path) = app.dialog().file().set_file_name(&name).add_filter(&filter, &[extension.as_str()]).blocking_save_file() else { return Ok(None) };
    let path = path.into_path().map_err(|e| e.to_string())?;
    let write = |path: &std::path::Path, bytes: &[u8]| fs::write(path, bytes).map_err(|e| format!("Couldn't save {}: {e}", path.display()));
    match beside {
        None => write(&path, &bytes)?,
        Some(b) => {
            let (second, text) = b.placed(&path, &String::from_utf8_lossy(&bytes));
            write(&second, b.contents.as_bytes())?;
            write(&path, text.as_bytes())?;
        }
    }
    Ok(Some(path.display().to_string()))
}

/// A file saved beside an export, which names it.
#[derive(serde::Deserialize)]
struct Beside {
    /// The name the export gives it, in quotes.
    name: String,
    contents: String,
    /// The first line of every such file: one that starts with it was
    /// written by an export and may be replaced; any other is someone's own
    /// (a library kept in Zotero), which the Save dialog never asked about.
    mark: String,
}

impl Beside {
    /// Where it goes, named after the export at `path`, and the export's
    /// text with that name in it.
    fn placed(&self, path: &std::path::Path, text: &str) -> (std::path::PathBuf, String) {
        let stem = path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
        let ext = std::path::Path::new(&self.name).extension().map(|e| e.to_string_lossy().into_owned()).unwrap_or_default();
        let free = |p: &std::path::Path| !p.exists() || fs::read(p).is_ok_and(|b| b.starts_with(self.mark.as_bytes()));
        let name = (1..)
            .map(|n| match n {
                1 => format!("{stem}.{ext}"),
                2 => format!("{stem}-sources.{ext}"),
                n => format!("{stem}-sources-{}.{ext}", n - 1),
            })
            .find(|n| free(&path.with_file_name(n)))
            .unwrap_or_default();
        let quoted = |s: &str| serde_json::Value::from(s).to_string();
        (path.with_file_name(&name), text.replacen(&quoted(&self.name), &quoted(&name), 1))
    }
}

/// Whether the app's own window may load `url`: only the app itself.
/// (The built app is `tauri://localhost`, or `http://tauri.localhost` on
/// Windows; in development, `dev`, it is the dev server on localhost.
/// "about:" is the frames the app fills itself.)
fn is_the_app(url: &tauri::Url, dev: bool) -> bool {
    match url.scheme() {
        "tauri" | "about" => true,
        "http" | "https" => match url.host_str() {
            Some("tauri.localhost") => url.port().is_none(),
            Some("localhost" | "127.0.0.1") => dev,
            _ => false,
        },
        _ => false,
    }
}

/// The main window never loads another site in place of the app: a link
/// that got past the page's own guard (src/link-guard.ts) is refused
/// here. Other windows (a source's page, a PDF) load what they are for.
fn stay_in_the_app<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("stay-in-the-app")
        .on_navigation(|webview, url| webview.label() != "main" || is_the_app(url, cfg!(debug_assertions)))
        .build()
}

/// A check of the navigation guard in the real window (debug builds, with
/// SIMPLESAURUS_SELFTEST=navigation): once the app has loaded, its page is
/// told to go to a web address, as a link that got past every guard in
/// the page would; the window must still be showing the app afterwards.
/// Prints the outcome and ends the app (0: it stayed).
#[cfg(debug_assertions)]
fn selftest_navigation(main: tauri::WebviewWindow) {
    // (SIMPLESAURUS_SELFTEST=join, started with an invitation address: the
    // window must have opened Settings and taken the link from here.)
    if std::env::var("SIMPLESAURUS_SELFTEST").as_deref() == Ok("join") {
        std::thread::spawn(|| {
            let had = lock(&JOIN_LINK).is_some();
            std::thread::sleep(std::time::Duration::from_secs(12));
            let taken = had && lock(&JOIN_LINK).is_none();
            println!("selftest join: link noted at start {had}, taken by Settings {taken}");
            std::process::exit(if taken { 0 } else { 1 });
        });
        return;
    }
    if std::env::var("SIMPLESAURUS_SELFTEST").as_deref() != Ok("navigation") {
        return;
    }
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(8));
        let before = main.url().map(|u| u.to_string()).unwrap_or_default();
        let _ = main.eval("window.location.href = 'https://example.com/'");
        std::thread::sleep(std::time::Duration::from_secs(4));
        let after = main.url().map(|u| u.to_string()).unwrap_or_default();
        let stayed = !before.is_empty() && after == before;
        println!("selftest navigation: before {before} after {after}: {}", if stayed { "stayed in the app" } else { "LEFT THE APP" });
        std::process::exit(if stayed { 0 } else { 1 });
    });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Post-quantum key agreement for every HTTPS request (before any client).
    tls::install();
    // A panic is logged where it can be found (freeze.log), as well as on
    // standard error, which nobody sees in an installed app.
    let default = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        freeze_log::panicked(&info.to_string());
        problems::crashed(&info.to_string());
        default(info);
    }));
    // History works in a library on a drive that records no owner (exFAT:
    // most USB sticks, SD cards and drives shared with a Mac) or one an
    // NTFS drive from another computer owns: libgit2 otherwise refuses the
    // repository as "not owned by current user". The check guards against
    // a planted repository's config running commands, which libgit2 never
    // does (no hooks, no fsmonitor). System git: sync.rs `git`.
    // SAFETY: set once, before any repository is opened.
    unsafe {
        let _ = git2::opts::set_verify_owner_validation(false);
    }
    config::note_first_run();
    launch_log::start();
    launch_log::mark("process");
    let typed = bindings::builder();
    // Debug builds write src/bindings.ts again when the commands changed.
    #[cfg(debug_assertions)]
    if let Err(e) = bindings::export(&typed) {
        eprintln!("bindings.ts: {e}");
    }
    tauri::Builder::default()
        .manage(share::Share::default())
        .manage(local_ai::LocalAi::default())
        .manage(equation_model::EquationModel::default())
        // One copy of the app: opening a file while it runs (a double
        // click, Open with) opens it in the window already there.
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            use tauri::Manager;
            // An invitation link pressed while the app runs.
            opened_with(app, argv.iter().cloned());
            if let Some((id, _)) = import::launch_file(&argv, std::path::Path::new(&cwd)) {
                let _ = app.emit("open-doc", id);
            }
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        // No page shown in Simplesaurus gets the camera, the microphone,
        // the location or notifications, and none may ask: the app's own
        // window, the source window and the live view alike, on every
        // engine. (With no handler, WebView2 shows its own prompt and
        // WKWebView grants a media request; source_view::deny_permissions
        // also refuses everything else WebKitGTK can be asked for.)
        .on_permission_request(|_, _| tauri::webview::PermissionResponse::Deny)
        .plugin(stay_in_the_app())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(addons::Running::default())
        .manage(addon_programs::Programs::default())
        .manage(updates::Pending::default())
        .manage(updates::Downloaded::default())
        .on_page_load(|_, p| {
            if matches!(p.event(), tauri::webview::PageLoadEvent::Finished) {
                launch_log::mark("page-loaded");
            }
        })
        .setup(|app| {
            record_place_remotes();
            if let Ok(root) = library_dir() {
                watch::watch(app.handle().clone(), root);
            }
            // Simplesaurus's own window needs no camera, microphone or location either.
            // An invitation link that opens the app (simplesaurus://join…):
            // the one it was started with, and any pressed later (macOS
            // sends those as events). An installed app is the handler for
            // such links; a development build doesn't take them over.
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                #[cfg(all(not(debug_assertions), any(target_os = "linux", windows)))]
                let _ = app.deep_link().register_all();
                let handle = app.handle().clone();
                app.deep_link().on_open_url(move |event| opened_with(&handle, event.urls().into_iter().map(|u| u.to_string())));
                opened_with(app.handle(), std::env::args().skip(1));
            }
            if let Some(main) = tauri::Manager::get_webview_window(app, "main") {
                #[cfg(debug_assertions)]
                selftest_navigation(main.clone());
                source_view::deny_permissions(main.as_ref());
                // Its web process, lost, is started again (the window is
                // drawn by its page: without it there is nothing to close).
                web_process::recover(&main);
                touch::ask_only(&main);
                touch::no_pinch_zoom(&main);
                touch_delete::press_backspace(&main);
            }
            // Version history: a commit once the library has been quiet, and
            // with a remote, a sync after it and every few minutes.
            // The organisation's shared folder: after a commit, and every
            // minute, so colleagues' changes arrive soon.
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                let mut since_sync = std::time::Instant::now();
                let mut since_org = std::time::Instant::now();
                loop {
                    std::thread::sleep(std::time::Duration::from_secs(5));
                    let committed = COMMITTER.due()
                        && match commit_history() {
                            Ok(c) => c.is_some(),
                            // Said (the window shows it once), and tried
                            // again: `due` has forgotten the change, and a
                            // history that has stopped keeping versions is
                            // found out on the day one is needed.
                            Err(e) => {
                                COMMITTER.touch();
                                let _ = handle.emit("history-failed", e);
                                false
                            }
                        };
                    let remote = !read_config()["historyRemote"].as_str().unwrap_or("").trim().is_empty();
                    let now = committed || since_sync.elapsed() >= std::time::Duration::from_secs(300);
                    if now {
                        since_sync = std::time::Instant::now();
                        sync_all(&handle, remote);
                    }
                    if committed || since_org.elapsed() >= std::time::Duration::from_secs(60) {
                        since_org = std::time::Instant::now();
                        if let Some(outcome) = run_org_sync() {
                            let _ = handle.emit("org-synced", outcome.map_err(|e| e.to_string()));
                        }
                    }
                }
            });
            launch_log::mark("setup-done");
            Ok(())
        })
        // The commands with generated bindings (bindings.rs) are answered
        // by `typed`; the rest are matched by name, as before.
        .invoke_handler(bindings::handler(&typed, tauri::generate_handler![
            org_cite_version,
            launch_log::launch_mark,
            freeze_log::freeze_watch,
            freeze_log::freeze_note,
            freeze_log::record_watch,
            freeze_log::record_note,
            touch::show_touch_keyboard,
            updates::update_status,
            updates::update_check,
            updates::update_install,
            updates::update_restart,
            library::take_open_request,
            links::find_link,
            watch::watch_problem,
            save_export,
            library::save_page_map,
            library::kept_baseline,
            library::set_kept,
            agent_targets::list_agents,
            agent_targets::connect_agent,
            share::share_start,
            source_view::fetch_page,
            source_view::saved_source,
            source_view::open_source_window,
            source_view::live_open,
            source_view::live_bounds,
            source_view::live_hide,
            source_view::live_url,
            share::share_stop,
            claude::skill_text,
            claude::keep_diagram_skill,
            claude::diagram_skill_on,
            claude::set_diagram_skill,
            library::library_path,
            library::set_library_path,
            config::get_settings,
            config::save_settings,
            library::list_docs,
            library::read_doc,
            library::create_doc,
            calendar::fetch_calendar,
            calendar::create_quick_note,
            library::list_folders,
            library::keep_here,
            library::kept_folders,
            library::doc_kept,
            library::create_folder,
            library::move_doc,
            library::rename_folder,
            library::move_folder,
            library::rename_doc,
            library::duplicate_doc,
            agent_here::start_agent_here,
            history_commit,
            agent_wrote,
            import::import_read,
            import::import_list,
            import::import_doc,
            pandoc::pandoc_status,
            pandoc::pandoc_import,
            pandoc::pandoc_export,
            import::take_launch_file,
            synced_folders::synced_folder_choices,
            synced_folders::choose_synced_folder,
            synced_folders::forget_synced_folder,
            synced_folders::open_synced_markdown,
            synced_folders::save_vault_note,
            synced_folders::close_vault_note,
            linked::list_linked,
            outside::list_other_docs,
            outside::forget_other_doc,
            config::first_run,
            problems::problem_note,
            problems::take_crash,
            agents::runnable_agents,
            agents::start_agent,
            agents::agent_state,
            agents::session_in_use,
            agents::stop_agent,
            server_check,
            server_join,
            take_join_link,
            speak,
            speak_stop,
            computer_name,
            merge_text,
            library::library_words,
            code_cite::code_file,
            attachments::attach_file,
            attachments::read_attachment,
            images::image_save,
            images::image_import,
            images::image_read,
            images::image_find,
            attachments::save_attachment_text,
            attachments::open_attachment,
            equation_model::equation_model,
            equation_model::equation_model_download,
            equation_model::equation_model_stop,
            equation_model::equation_model_delete,
            equation_model::equation_model_file,
            local_ai::ai_models,
            local_ai::ai_download,
            local_ai::ai_cancel,
            local_ai::ai_delete,
            local_ai::ai_complete,
            local_ai::ai_supported,
            local_ai::ai_claims,
            local_ai::ai_evaluate,
            local_ai::ai_warm,
            local_ai::ai_unload,
            pdf::export_pdf,
            server_share_open,
            server_share_close,
            org_join,
            org_leave,
            org_sync,
            server_admin,
            org_live,
            org_live_mark,
            org_live_rename,
            conflict_get,
            conflict_clear,
            org_base,
            history_set_remote,
            sync_locations,
            sync_location_set,
            sync_location_remove,
            sync_location_now,
            bridge_add,
            bridge_secrets,
            bridge_pulled,
            bridge_changes,
            bridge_draft,
            bridge_outgoing,
            bridge_sent,
            history_versions,
            history_read,
            library::delete_folder,
            library::restore_trash,
            library::purge_trash,
            library::empty_trash,
            library::save_doc,
            library::heading_links,
            library::delete_doc,
            library::discard_new_doc,
            archive::archive_url,
            public_check::check_public,
            figures::link_images,
            table_import::fetch_table,
            tree::folder_tree,
            addons::addons_list,
            addons::addons_folder,
            addons::addon_start,
            addons::addon_send,
            addons::addon_stop,
            addons::addon_panel_page,
            addon_programs::addon_program_start,
            addon_programs::addon_program_write,
            addon_programs::addon_program_close,
            addon_programs::addon_program_kill,
            addon_packages::addon_inspect_file,
            addon_packages::addon_install_file,
            addon_packages::addon_uninstall,
            addon_packages::addons_examples,
            addon_skills::addon_skill_on,
            addon_skills::set_addon_skill,
            addon_skills::keep_addon_skills,
            addon_packages::addons_catalogue,
            addon_packages::addon_download
        ]))
        .build(tauri::generate_context!())
        .expect("error while running Simplesaurus")
        .run(|app, event| {
            // Add-ons are programs of their own: none outlives the app.
            if let tauri::RunEvent::Exit = event {
                use tauri::Manager;
                app.state::<addons::Running>().stop_all();
                app.state::<addon_programs::Programs>().stop_all();
            }
            // macOS gives a file opened with the app (Finder's Open With, a
            // double click) as an event, never as a program argument.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = event {
                import::opened(app, &urls);
            }
            #[cfg(not(target_os = "macos"))]
            let _ = event;
        });
}


#[cfg(test)]
mod tests {
    #[test]
    fn a_folder_syncs_only_as_it_was_connected_on_this_computer() {
        use super::{THROUGH_ADDON, place_chosen};
        let repo = "/library/.simplesaurus/bridges/ab.git";
        assert!(place_chosen(THROUGH_ADDON, true, repo).is_ok(), "wherever the library is now");
        assert!(place_chosen("", true, repo).is_err(), "it came with the folder");
        assert!(place_chosen(repo, true, repo).is_err());
        assert!(place_chosen("https://git.example/a", false, "https://git.example/a").is_ok());
        assert!(place_chosen(THROUGH_ADDON, false, "https://git.example/a").is_err(), "not an add-on's any more");
    }

    #[test]
    fn an_address_that_opens_the_app_carries_only_an_invitation_link() {
        let link = "https://docs.example.nz/join#psi_ab12";
        let opened = format!("simplesaurus://join?link={}", urlencoding::encode(link));
        assert_eq!(join_link_in(&opened).as_deref(), Some(link));
        assert_eq!(join_link_in(&format!("simplesaurus://join/?x=1&link={}", urlencoding::encode(link))).as_deref(), Some(link));
        // Not another action, not a link that isn't an invitation, not a file path.
        for bad in ["simplesaurus://open?link=https%3A%2F%2Fx%2Fjoin%23psi_ab", "simplesaurus://join?link=https%3A%2F%2Fevil.example%2F", "simplesaurus://join", "/home/me/notes.md", "https://docs.example.nz/join#psi_ab12"] {
            assert_eq!(join_link_in(bad), None, "{bad}");
        }
    }

    #[test]
    fn an_invitation_link_is_a_server_address_and_a_token() {
        assert_eq!(invite_parts(" https://docs.example.nz/join#psi_ab12 \n"), Some(("https://docs.example.nz".into(), "psi_ab12".into())));
        assert_eq!(invite_parts("http://127.0.0.1:8080/join#psi_ff"), Some(("http://127.0.0.1:8080".into(), "psi_ff".into())));
        // Not a key, not another page, nothing after the token, not another scheme.
        for bad in ["https://docs.example.nz/join#plk_ab12", "https://docs.example.nz/join", "https://docs.example.nz/join#psi_ab/../x", "ftp://x/join#psi_ab", "psi_ab12"] {
            assert_eq!(invite_parts(bad), None, "{bad}");
        }
    }

    #[test]
    fn the_main_window_loads_only_the_app() {
        let ok = |u: &str| super::is_the_app(&u.parse().unwrap(), false);
        assert!(ok("tauri://localhost/index.html") && ok("http://tauri.localhost/") && super::is_the_app(&"http://localhost:1420/".parse().unwrap(), true));
        assert!(!ok("https://example.com/") && !ok("https://localhost.example.com/") && !ok("file:///etc/passwd") && !ok("http://localhost:8080/") && !ok("http://tauri.localhost:81/"));
    }

    use super::*;

    #[test]
    fn a_lock_held_elsewhere_is_given_up_on_after_the_wait() {
        static M: Mutex<()> = Mutex::new(());
        let held = lock(&M);
        let t = std::time::Instant::now();
        assert!(lock_within(&M, std::time::Duration::from_millis(100)).is_none());
        assert!(t.elapsed() >= std::time::Duration::from_millis(100));
        drop(held);
        assert!(lock_within(&M, std::time::Duration::from_millis(100)).is_some());
    }

    #[test]
    fn only_the_organisations_documents_can_be_cited() {
        let root = std::env::temp_dir().join(format!("simplesaurus-org-cite-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("Acme")).unwrap();
        fs::create_dir_all(root.join("Mine")).unwrap();
        fs::write(root.join("Acme/plan.md"), "# Launch plan\n\nMarch.\n").unwrap();
        fs::write(root.join("Mine/diary.md"), "# Diary\n").unwrap();
        // No organisation: nothing can be cited.
        assert!(org_cite_pin(&root, "Acme/plan.md", "Ada").unwrap_err().contains("no organisation"));
        history::set_org_folder(&root, Some("Acme")).unwrap();
        for private in ["Mine/diary.md", "Acme/../Mine/diary.md", "Acme/.hidden.md", "Acme"] {
            assert!(org_cite_pin(&root, private, "Ada").unwrap_err().contains("couldn't open"), "{private}");
        }
        let p = org_cite_pin(&root, "Acme/plan.md", "Ada Lovelace").unwrap();
        assert_eq!((p.author.as_str(), p.title.as_str()), ("Ada Lovelace", "Launch plan"));
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn restore_keeps_a_version_even_with_history_off() {
        let root = std::env::temp_dir().join(format!("simplesaurus-restore-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("notes.md"), "# Notes\n\nToday's text.\n").unwrap();
        let off = serde_json::json!({ "history": false });
        assert_eq!(commit_library(&off, &root, false).unwrap(), None, "off: nothing kept");
        assert!(commit_library(&off, &root, true).unwrap().is_some(), "forced: a version kept");
        let versions = history::versions(&history::Hist::library(&root), "notes.md", 10).unwrap();
        assert_eq!(versions.len(), 1);
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn the_library_keeps_versions_while_the_organisations_folder_is_missing() {
        let root = std::env::temp_dir().join(format!("simplesaurus-org-missing-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("Acme")).unwrap();
        history::set_org_folder(&root, Some("Acme")).unwrap();
        fs::write(root.join("Acme/a.md"), "# A\n").unwrap();
        fs::write(root.join("notes.md"), "# Notes\n").unwrap();
        let on = serde_json::json!({});
        commit_library(&on, &root, false).unwrap();
        fs::remove_dir_all(root.join("Acme")).unwrap();
        fs::write(root.join("notes.md"), "# Notes\n\nMore.\n").unwrap();
        // The shared folder's problem is reported, and the library's version is kept.
        assert!(commit_library(&on, &root, false).is_err());
        let versions = history::versions(&history::Hist::library(&root), "notes.md", 10).unwrap();
        assert_eq!(versions.len(), 2);
        fs::remove_dir_all(&root).unwrap();
    }

    /// Commands that may run on the main thread. A command that isn't
    /// `async` runs there, and a file or a program it waits for freezes the
    /// window (MAINTENANCE.md, "Commands that use the disk are async"). A
    /// new command is async unless it is added here, with its reason.
    const MAIN_THREAD: &[&str] = &[
        // Quick calls on views that exist already. (Making a view or a
        // window is async: `commands_that_make_a_view_or_window_are_async`.)
        "live_bounds", "live_hide", "live_url", "update_restart",
        // State in memory only. Nothing that reads a file is quick enough:
        // on a busy disk any read can take seconds. Nor is
        // a lock that is held while a file is written, as the settings' is.
        // (launch_mark hands its one write to a thread.)
        "skill_text", "update_status", "launch_mark", "share_stop", "ai_supported", "first_run",
    ];

    /// The names of `#[tauri::command]`s that are neither `async fn` nor
    /// `#[tauri::command(async)]`, in every source file of the crate.
    /// Every source file of the crate.
    fn sources() -> Vec<String> {
        fn walk(dir: &std::path::Path, out: &mut Vec<String>) {
            for e in fs::read_dir(dir).unwrap().flatten() {
                let p = e.path();
                if p.is_dir() {
                    walk(&p, out);
                } else if p.extension().is_some_and(|x| x == "rs") {
                    out.push(fs::read_to_string(&p).unwrap());
                }
            }
        }
        let mut files = Vec::new();
        walk(&std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src"), &mut files);
        files
    }

    fn main_thread_commands() -> Vec<String> {
        let mut out = Vec::new();
        for text in sources() {
            let lines: Vec<&str> = text.lines().map(str::trim).collect();
            for (i, l) in lines.iter().enumerate() {
                if *l != "#[tauri::command]" {
                    continue;
                }
                let Some(f) = lines[i + 1..].iter().find(|l| l.contains("fn ") && !l.starts_with("//") && !l.starts_with('#')) else { continue };
                if f.contains("async fn") {
                    continue;
                }
                let name = f.split("fn ").nth(1).unwrap_or("").split(['(', '<']).next().unwrap_or("").trim();
                out.push(name.to_owned());
            }
        }
        out.sort();
        out
    }

    /// Making a browser view or a window from a command that isn't async
    /// deadlocks on Windows (Tauri's own note on `Window::add_child` and
    /// `WebviewWindowBuilder::new`): the command holds the main thread,
    /// which the new view needs. So no main-thread command makes one.
    #[test]
    fn commands_that_make_a_view_or_window_are_async() {
        let mut found = Vec::new();
        for text in sources() {
            for (i, part) in text.split("#[tauri::command]\n").enumerate().skip(1) {
                let body = part.split("\n}\n").next().unwrap_or("");
                let head = body.lines().find(|l| l.contains("fn ")).unwrap_or("");
                if !head.contains("async fn") && (body.contains(".add_child(") || body.contains("WebviewWindowBuilder::new(")) {
                    found.push(format!("{} (command {i} of its file)", head.trim()));
                }
            }
        }
        assert!(found.is_empty(), "make these #[tauri::command(async)]: {found:?}");
    }

    /// Every program the app starts goes through quiet.rs, so none opens a
    /// console window on Windows.
    #[test]
    fn programs_are_started_without_a_console_window() {
        let mut found = Vec::new();
        for text in sources() {
            // (Tests start git themselves; quiet.rs is the helper.)
            let code = text.split("#[cfg(test)]").next().unwrap_or("");
            if code.contains("pub fn quiet(") {
                continue;
            }
            found.extend(code.lines().filter(|l| l.contains("Command::new(") && !l.contains("quiet(") && !l.contains("background(")).map(|l| l.trim().to_owned()));
        }
        assert!(found.is_empty(), "start these through quiet::quiet (or quiet::background): {found:?}");
    }

    #[test]
    fn an_exports_sources_go_beside_it_and_never_over_someone_elses_file() {
        let dir = tempfile::tempdir().unwrap();
        let b = Beside { name: "report.bib".into(), contents: "% ours\n@misc{a}".into(), mark: "% ours".into() };
        let md = "---\nbibliography: \"report.bib\"\n---\n";
        let at = dir.path().join("Final.md");
        assert_eq!(b.placed(&at, md), (dir.path().join("Final.bib"), md.replace("report", "Final")));
        // One an earlier export wrote is replaced; the writer's own is not.
        fs::write(dir.path().join("Final.bib"), "% ours\n").unwrap();
        assert_eq!(b.placed(&at, md).0, dir.path().join("Final.bib"));
        fs::write(dir.path().join("Final.bib"), "@book{mine}").unwrap();
        assert_eq!(b.placed(&at, md), (dir.path().join("Final-sources.bib"), md.replace("report", "Final-sources")));
        fs::write(dir.path().join("Final-sources.bib"), "@book{mine}").unwrap();
        assert_eq!(b.placed(&at, md).0, dir.path().join("Final-sources-2.bib"));
    }

    #[test]
    fn commands_that_write_or_wait_run_off_the_main_thread() {
        let found: Vec<String> = main_thread_commands().into_iter().filter(|c| !MAIN_THREAD.contains(&c.as_str())).collect();
        assert!(found.is_empty(), "make these #[tauri::command(async)], or say in MAIN_THREAD why not: {found:?}");
    }
}
