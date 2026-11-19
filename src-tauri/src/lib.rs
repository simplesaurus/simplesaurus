//! Simplesaurus's backend: a flat folder of Markdown files.
//!
//! Every document is `<slug>.md` directly inside the library folder
//! (`~/Documents/Simplesaurus`); its id is its file name. Templates live one level
//! down in `Templates/`, with ids `Templates/<slug>.md`. Deleted files are
//! moved to `.trash/` rather than removed.

mod archive;
mod cite;
mod claude;
mod share;
mod trash;
mod history;
mod merge;
mod code_cite;
mod local_ai;
mod attachments;
mod pdf;
mod sync;
mod source_view;
mod figures;
mod public_check;
mod tree;
mod watch;

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::Emitter;
use std::sync::RwLock;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Serialize)]
struct DocSummary {
    id: String,
    title: String,
    preview: String,
    /// The start of the file, for the page thumbnail on the home screen.
    head: String,
    modified: u64,
    /// When the file was created (its modified time where the filesystem
    /// doesn't record creation).
    created: u64,
}

const TEMPLATES: &str = "Templates";

/// The built-in templates, added to every library (once each: a removed
/// template stays removed).
const STARTER_TEMPLATES: &[(&str, &str)] = &[
    ("case-study.md", include_str!("../templates/case-study.md")),
    ("decision-record.md", include_str!("../templates/decision-record.md")),
    ("essay.md", include_str!("../templates/essay.md")),
    ("explainer.md", include_str!("../templates/explainer.md")),
    ("how-to.md", include_str!("../templates/how-to.md")),
    ("investigation.md", include_str!("../templates/investigation.md")),
    ("lab-report.md", include_str!("../templates/lab-report.md")),
    ("lecture-notes.md", include_str!("../templates/lecture-notes.md")),
    ("literature-review.md", include_str!("../templates/literature-review.md")),
    ("meeting-notes.md", include_str!("../templates/meeting-notes.md")),
    ("memo.md", include_str!("../templates/memo.md")),
    ("options-shortlist.md", include_str!("../templates/options-shortlist.md")),
    ("postmortem.md", include_str!("../templates/postmortem.md")),
    ("product-requirements.md", include_str!("../templates/product-requirements.md")),
    ("project-plan.md", include_str!("../templates/project-plan.md")),
    ("proposal.md", include_str!("../templates/proposal.md")),
    ("reading-notes.md", include_str!("../templates/reading-notes.md")),
    ("reflection.md", include_str!("../templates/reflection.md")),
    ("research-proposal.md", include_str!("../templates/research-proposal.md")),
    ("retrospective.md", include_str!("../templates/retrospective.md")),
    ("review.md", include_str!("../templates/review.md")),
    ("spike-report.md", include_str!("../templates/spike-report.md")),
    ("status-report.md", include_str!("../templates/status-report.md")),
];

/// Earlier versions of built-in templates. A library copy still identical
/// to one of these was never edited, so it is upgraded (or, for a template
/// that was renamed, replaced by its successor).
const OLD_TEMPLATES: &[(&str, &str, Option<&str>)] = &[
    ("code-review.md", include_str!("../templates/old/code-review.md"), Some("review.md")),
    ("decision-record.md", include_str!("../templates/old/decision-record.md"), None),
    ("meeting-notes.md", include_str!("../templates/old/meeting-notes.md"), None),
    ("spike-report.md", include_str!("../templates/old/spike-report.md"), None),
    ("status-report.md", include_str!("../templates/old/status-report.md"), None),
];

/// Bring a library's templates up to date with this version's built-ins.
/// `Templates/.builtin` lists the built-ins already offered, so a template
/// the user removed isn't brought back; unedited old versions are upgraded.
fn update_templates(templates: &Path) -> Result<(), String> {
    let existed = templates.exists();
    fs::create_dir_all(templates).map_err(|e| e.to_string())?;
    let record = templates.join(".builtin");
    let mut offered: Vec<String> = match fs::read_to_string(&record) {
        Ok(t) => t.lines().map(str::to_owned).filter(|l| !l.is_empty()).collect(),
        // A library from before the record was given the whole old set when
        // its Templates folder was made; a new library, nothing yet.
        Err(_) if existed => OLD_TEMPLATES.iter().map(|(n, _, _)| (*n).to_owned()).collect(),
        Err(_) => Vec::new(),
    };
    for (name, old, renamed) in OLD_TEMPLATES {
        let path = templates.join(name);
        if fs::read_to_string(&path).is_ok_and(|t| t == *old) {
            match renamed {
                Some(_) => fs::remove_file(&path).map_err(|e| e.to_string())?,
                None => offered.retain(|n| n != name),
            }
        }
    }
    for (name, body) in STARTER_TEMPLATES {
        if offered.iter().any(|n| n == name) {
            continue;
        }
        let path = templates.join(name);
        if !path.exists() || OLD_TEMPLATES.iter().any(|(n, old, _)| n == name && fs::read_to_string(&path).is_ok_and(|t| t == *old)) {
            fs::write(&path, body).map_err(|e| e.to_string())?;
        }
        offered.push((*name).to_owned());
    }
    let text = offered.join("\n") + "\n";
    if fs::read_to_string(&record).ok().as_deref() != Some(text.as_str()) {
        fs::write(&record, text).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// The user's chosen library folder, once loaded from the config file.
static LIBRARY: RwLock<Option<PathBuf>> = RwLock::new(None);

fn config_file() -> Option<PathBuf> {
    dirs::config_dir().map(|d| d.join("simplesaurus").join("config.json"))
}

fn default_library() -> Result<PathBuf, String> {
    let base = dirs::document_dir()
        .or_else(dirs::home_dir)
        .ok_or("could not find a home directory")?;
    Ok(base.join("Simplesaurus"))
}

fn configured_library() -> Result<PathBuf, String> {
    if let Some(dir) = LIBRARY.read().map_err(|e| e.to_string())?.clone() {
        return Ok(dir);
    }
    let from_config = read_config()["library"].as_str().map(PathBuf::from).filter(|p| p.is_absolute());
    let dir = match from_config {
        Some(d) => d,
        None => default_library()?,
    };
    *LIBRARY.write().map_err(|e| e.to_string())? = Some(dir.clone());
    Ok(dir)
}

pub(crate) fn library_dir() -> Result<PathBuf, String> {
    let dir = configured_library()?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    // Built-in templates: new ones added, unedited old ones upgraded;
    // edits and removals stick.
    update_templates(&dir.join(TEMPLATES))?;
    Ok(dir)
}

fn is_plain_md_name(name: &str) -> bool {
    name.ends_with(".md") && name.len() > 3 && !name.starts_with('.') && !name.contains(['/', '\\'])
}

/// A folder inside the library, as a path relative to it ("2026/jan"), or
/// "" for the library itself. Every part is a plain name: nothing hidden,
/// no "..", so a folder can never lead outside the library; Templates is the
/// templates' own folder, not one for documents.
pub(crate) fn valid_folder(folder: &str) -> bool {
    folder.is_empty()
        || (folder.split('/').count() <= 8
            && folder.split('/').enumerate().all(|(i, part)| {
                !part.is_empty() && !part.starts_with('.') && !part.contains(['\\', ':']) && part.trim() == part && part.len() <= 80 && !(i == 0 && part == TEMPLATES)
            }))
}

/// Resolve an id (`x.md`, `2026/jan/x.md` or `Templates/x.md`) to a path,
/// refusing anything else so ids can never escape the library folder.
fn valid_id(id: &str) -> bool {
    if let Some(name) = id.strip_prefix("Templates/") {
        return is_plain_md_name(name);
    }
    let (folder, name) = id.rsplit_once('/').unwrap_or(("", id));
    valid_folder(folder) && is_plain_md_name(name)
}

fn doc_path(id: &str) -> Result<PathBuf, String> {
    if !valid_id(id) {
        return Err(format!("invalid document id: {id}"));
    }
    Ok(library_dir()?.join(id))
}

/// The folder an id lives in, with a trailing slash ("", "2026/jan/" or
/// "Templates/"), for building sibling ids.
fn folder_of(id: &str) -> String {
    id.rsplit_once('/').map(|(f, _)| format!("{f}/")).unwrap_or_default()
}

/// Every document under `dir` (an id prefix `prefix`), in subfolders too,
/// leaving out hidden folders and, at the top, Templates.
fn collect_docs(dir: &Path, prefix: &str, depth: usize, out: &mut Vec<DocSummary>) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()).map(str::to_owned) else { continue };
        if name.starts_with('.') {
            continue;
        }
        if path.is_dir() {
            if depth < 8 && !(prefix.is_empty() && name == TEMPLATES) && valid_folder(&format!("{prefix}{name}")) {
                collect_docs(&path, &format!("{prefix}{name}/"), depth + 1, out);
            }
            continue;
        }
        if !name.ends_with(".md") {
            continue;
        }
        let text = fs::read_to_string(&path).unwrap_or_default();
        out.push(DocSummary {
            id: format!("{prefix}{name}"),
            title: title_of(&text).unwrap_or_else(|| name.trim_end_matches(".md").to_owned()),
            preview: preview_of(&text),
            head: text.chars().take(1500).collect(),
            modified: modified_ms(&path),
            created: created_ms(&path),
        });
    }
}

/// The words of the whole library with how often each is used, most used
/// first: what word completion suggests from. Words of five letters or more
/// (shorter ones aren't worth completing), outside hidden comments and links.
#[tauri::command]
fn library_words() -> Result<Vec<(String, u32)>, String> {
    let mut docs = Vec::new();
    collect_docs(&library_dir()?, "", 0, &mut docs);
    let dir = library_dir()?;
    let comments = regex::Regex::new(r"(?s)<!--.*?-->|\]\([^)]*\)|<https?://[^>]*>|https?://\S+|`[^`\n]*`").unwrap();
    let word = regex::Regex::new(r"\p{L}[\p{L}\p{M}'’-]*\p{L}").unwrap();
    let mut counts: std::collections::HashMap<String, u32> = Default::default();
    for d in docs {
        let text = fs::read_to_string(dir.join(&d.id)).unwrap_or_default();
        let text = comments.replace_all(&text, " ");
        for w in word.find_iter(&text) {
            let w = w.as_str();
            if w.chars().count() >= 5 && w.chars().count() <= 40 {
                *counts.entry(w.to_owned()).or_default() += 1;
            }
        }
    }
    let mut out: Vec<_> = counts.into_iter().collect();
    out.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
    out.truncate(20_000);
    Ok(out)
}

/// Every folder in the library (relative paths, parents before children),
/// including empty ones.
fn collect_folders(dir: &Path, prefix: &str, depth: usize, out: &mut Vec<String>) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    let mut names: Vec<String> = entries.flatten().filter(|e| e.path().is_dir()).filter_map(|e| e.file_name().to_str().map(str::to_owned)).collect();
    names.sort_by_key(|n| n.to_lowercase());
    for name in names {
        let folder = format!("{prefix}{name}");
        if name.starts_with('.') || !valid_folder(&folder) || depth >= 8 {
            continue;
        }
        out.push(folder.clone());
        collect_folders(&dir.join(&name), &format!("{folder}/"), depth + 1, out);
    }
}

#[tauri::command]
fn list_folders() -> Result<Vec<String>, String> {
    let mut out = Vec::new();
    collect_folders(&library_dir()?, "", 0, &mut out);
    Ok(out)
}

/// Make a folder (and its parents) in the library; returns its path.
#[tauri::command]
fn create_folder(path: String) -> Result<String, String> {
    let path = path.trim().trim_matches('/').to_owned();
    if path.is_empty() || !valid_folder(&path) {
        return Err("A folder name can't be empty, start with a dot, or be Templates.".into());
    }
    fs::create_dir_all(library_dir()?.join(&path)).map_err(|e| e.to_string())?;
    Ok(path)
}

/// Notes changes for version history (see history.rs).
pub(crate) static COMMITTER: std::sync::LazyLock<history::Committer> = std::sync::LazyLock::new(history::Committer::new);

/// Commit the library's changes now, if version history is on.
fn commit_history() -> Result<Option<String>, String> {
    let config = read_config();
    if config["history"].as_bool() == Some(false) {
        return Ok(None);
    }
    let author = config["shareName"].as_str().unwrap_or("").to_owned();
    history::commit(&library_dir()?, &author)
}

static SYNCING: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// Sync the history with its remote (one sync at a time).
fn run_sync() -> Result<sync::Outcome, String> {
    let _one = SYNCING.lock().map_err(|e| e.to_string())?;
    let config = read_config();
    if config["history"].as_bool() == Some(false) {
        return Err("Version history is off, so there is nothing to sync.".into());
    }
    // The remote is the sharing server: sign in with the access key.
    let remote = config["historyRemote"].as_str().unwrap_or("");
    let server = config["serverUrl"].as_str().unwrap_or("").trim().trim_end_matches('/');
    let key = config["serverKey"].as_str().filter(|_| !server.is_empty() && remote.starts_with(server));
    sync::sync_with_key(&library_dir()?, config["shareName"].as_str().unwrap_or(""), key)
}

#[tauri::command]
async fn history_sync() -> Result<sync::Outcome, String> {
    tauri::async_runtime::spawn_blocking(run_sync).await.map_err(|e| e.to_string())?
}

/// Point the history at a remote ("" to stop syncing).
#[tauri::command]
fn history_set_remote(url: String) -> Result<(), String> {
    sync::set_remote(&library_dir()?, &url)
}

/// Commit now: when a document is closed, and before the app quits.
#[tauri::command]
fn history_commit() -> Result<Option<String>, String> {
    commit_history()
}

/// A document's versions, newest first (following renames and moves).
#[tauri::command]
fn history_versions(id: String) -> Result<Vec<history::Version>, String> {
    doc_path(&id)?;
    history::versions(&library_dir()?, &id, 200)
}

/// A document's text in one version (`path`: its path in that version).
#[tauri::command]
fn history_read(version: String, path: String) -> Result<String, String> {
    if !valid_id(&path) {
        return Err("invalid document path".into());
    }
    history::read(&library_dir()?, &version, &path)
}

/// Merge two versions of a document from a common one (merge.rs): for a
/// kept document whose file changed while its owner was away.
#[tauri::command]
fn merge_text(base: String, ours: String, theirs: String) -> serde_json::Value {
    let m = merge::merge3(&base, &ours, &theirs);
    serde_json::json!({ "text": m.text, "conflicts": m.conflicts })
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

/// Check a server address and key (Settings): the member's name.
#[tauri::command]
async fn server_check(url: String, key: String) -> Result<String, String> {
    let v = server_call(reqwest::Method::GET, "/api/me", None, url.trim().trim_end_matches('/'), key.trim()).await?;
    Ok(v["name"].as_str().unwrap_or("").to_owned())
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

/// Rename a folder (the last part of its path); returns its new path.
#[tauri::command]
fn rename_folder(path: String, name: String) -> Result<String, String> {
    let path = path.trim_matches('/').to_owned();
    let name = name.trim().replace('/', "-");
    let parent = path.rsplit_once('/').map(|(p, _)| p.to_owned()).unwrap_or_default();
    let to = if parent.is_empty() { name.clone() } else { format!("{parent}/{name}") };
    if path.is_empty() || !valid_folder(&path) || name.is_empty() || !valid_folder(&to) {
        return Err("A folder name can't be empty, start with a dot, or be Templates.".into());
    }
    let root = library_dir()?;
    if to != path && root.join(&to).exists() {
        return Err(format!("There is already a folder called {name} there."));
    }
    fs::rename(root.join(&path), root.join(&to)).map_err(|e| e.to_string())?;
    Ok(to)
}

/// Delete a folder: it moves, with everything in it, to the library's
/// .trash folder (never erased), like a deleted document.
#[tauri::command]
fn delete_folder(path: String) -> Result<(), String> {
    let path = path.trim_matches('/').to_owned();
    if path.is_empty() || !valid_folder(&path) {
        return Err("That isn't a folder in the library.".into());
    }
    trash::put(&library_dir()?, &path)
}

/// Move a document into another folder ("" for the library itself); returns
/// its new id. A document of the same name there is never overwritten.
#[tauri::command]
fn move_doc(id: String, folder: String) -> Result<String, String> {
    let from = doc_path(&id)?;
    let folder = folder.trim_matches('/').to_owned();
    if id.starts_with("Templates/") || !valid_folder(&folder) {
        return Err("That can't be moved there.".into());
    }
    let root = library_dir()?;
    let dir = root.join(&folder);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let name = from.file_name().and_then(|n| n.to_str()).unwrap_or_default().to_owned();
    let new_name = free_name(&dir, name.trim_end_matches(".md"), None);
    fs::rename(&from, dir.join(&new_name)).map_err(|e| e.to_string())?;
    Ok(if folder.is_empty() { new_name } else { format!("{folder}/{new_name}") })
}

fn today() -> String {
    // Days since epoch -> civil date (Howard Hinnant's algorithm), to avoid a
    // date crate for one string.
    let days = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() / 86400).unwrap_or(0) as i64;
    let z = days + 719468;
    let era = z.div_euclid(146097);
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}")
}

fn created_ms(path: &Path) -> u64 {
    fs::metadata(path)
        .and_then(|m| m.created())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or_else(|| modified_ms(path))
}

fn modified_ms(path: &Path) -> u64 {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Remove inline HTML comments (suggestions, notes) and the invisible U+200B
/// that can precede them, leaving the text other viewers would show.
fn strip_inline_comments(line: &str) -> String {
    static RE: std::sync::LazyLock<regex::Regex> =
        std::sync::LazyLock::new(|| regex::Regex::new(r"\u{200b}?<!--.*?-->").unwrap());
    RE.replace_all(line, "").into_owned()
}

/// The first `# Heading`, or failing that the first non-empty line.
pub(crate) fn title_of(markdown: &str) -> Option<String> {
    let markdown = &markdown.lines().map(strip_inline_comments).collect::<Vec<_>>().join("\n");
    let lines = || markdown.lines().map(str::trim).filter(|l| !l.is_empty());
    lines()
        .find_map(|l| l.strip_prefix("# ").map(str::to_owned))
        .or_else(|| lines().next().map(|l| l.trim_start_matches('#').trim().to_owned()))
        .filter(|t| !t.is_empty())
}

/// A short plain-text excerpt of the body, skipping the title line.
fn preview_of(markdown: &str) -> String {
    let mut out = String::new();
    let mut skipped_title = false;
    let mut in_fence = false;
    let mut in_comment = false;
    for line in markdown.lines() {
        let stripped = if line.trim_start().starts_with("<!--") && !line.contains("-->") { line.to_owned() } else { strip_inline_comments(line) };
        let line = stripped.trim();
        if line.is_empty() {
            continue;
        }
        // Code blocks (including diagrams) and HTML comments (diagram
        // sources) don't make useful previews.
        if line.starts_with("```") || line.starts_with("~~~") {
            in_fence = !in_fence;
            continue;
        }
        if in_comment || line.starts_with("<!--") {
            in_comment = !line.ends_with("-->");
            continue;
        }
        if in_fence || line.starts_with("[^") {
            continue;
        }
        if !skipped_title && line.starts_with("# ") {
            skipped_title = true;
            continue;
        }
        let clean: String = line
            .trim_start_matches(['#', '>', '-', '*', '+', ' '])
            .chars()
            .filter(|c| !matches!(c, '*' | '_' | '`'))
            .collect();
        if clean.is_empty() {
            continue;
        }
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(&clean);
        if out.chars().count() > 180 {
            break;
        }
    }
    out.chars().take(180).collect()
}

fn slugify(title: &str) -> String {
    let mut slug = String::new();
    for c in title.chars() {
        if c.is_alphanumeric() {
            slug.extend(c.to_lowercase());
        } else if !slug.ends_with('-') && !slug.is_empty() {
            slug.push('-');
        }
    }
    let slug: String = slug.trim_end_matches('-').chars().take(60).collect();
    if slug.is_empty() { "untitled".into() } else { slug }
}

/// A free `<slug>.md` name, appending `-2`, `-3`, ... on collision.
/// `current` is treated as free so a document can keep its own name.
pub(crate) fn free_name(dir: &Path, slug: &str, current: Option<&str>) -> String {
    let mut n = 1;
    loop {
        let name = if n == 1 { format!("{slug}.md") } else { format!("{slug}-{n}.md") };
        if Some(name.as_str()) == current || !dir.join(&name).exists() {
            return name;
        }
        n += 1;
    }
}

/// The app's page layout of a document (see main.ts), for `simplesaurus pages`:
/// in the library's hidden .simplesaurus-pages folder.
#[tauri::command]
fn save_page_map(id: String, json: String) -> Result<(), String> {
    doc_path(&id)?; // a valid document id
    let dir = library_dir()?.join(".simplesaurus-pages");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    fs::write(dir.join(format!("{}.json", id.replace('/', "__"))), json).map_err(|e| e.to_string())
}

/// Write an export where the person chose in the Save dialog.
#[tauri::command]
fn write_export(path: String, contents: String) -> Result<(), String> {
    fs::write(&path, contents).map_err(|e| format!("Couldn't save {path}: {e}"))
}

#[tauri::command]
fn library_path() -> Result<String, String> {
    Ok(library_dir()?.display().to_string())
}

fn read_config() -> serde_json::Value {
    config_file()
        .and_then(|f| fs::read_to_string(f).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .filter(serde_json::Value::is_object)
        .unwrap_or_else(|| serde_json::json!({}))
}

fn write_config(v: &serde_json::Value) -> Result<(), String> {
    let file = config_file().ok_or("no config directory")?;
    fs::create_dir_all(file.parent().unwrap()).map_err(|e| e.to_string())?;
    fs::write(&file, serde_json::to_string_pretty(v).unwrap()).map_err(|e| e.to_string())
}

/// App preferences (theme, fonts, ...). Opaque to the backend except for
/// `useCitoid`; the library folder is stored alongside but set separately.
#[tauri::command]
fn get_settings() -> serde_json::Value {
    let mut v = read_config();
    v.as_object_mut().map(|o| o.remove("library"));
    v
}

#[tauri::command]
fn save_settings(settings: serde_json::Value) -> Result<(), String> {
    let mut v = read_config();
    if let (Some(dst), Some(src)) = (v.as_object_mut(), settings.as_object()) {
        for (k, val) in src {
            if k != "library" {
                dst.insert(k.clone(), val.clone());
            }
        }
    }
    write_config(&v)
}

/// Point the library at another folder and remember the choice.
#[tauri::command]
fn set_library_path(app: tauri::AppHandle, path: String) -> Result<String, String> {
    let dir = PathBuf::from(&path);
    if !dir.is_absolute() {
        return Err("choose an absolute folder path".into());
    }
    let mut v = read_config();
    v["library"] = serde_json::json!(dir);
    write_config(&v)?;
    *LIBRARY.write().map_err(|e| e.to_string())? = Some(dir);
    watch::watch(app, library_dir()?);
    library_path()
}

/// A document someone asked to open (`simplesaurus open`) before the window
/// was ready.
#[tauri::command]
fn take_open_request() -> Option<String> {
    watch::take_open_request(&library_dir().ok()?)
}

#[tauri::command]
fn list_docs(templates: bool) -> Result<Vec<DocSummary>, String> {
    let root = library_dir()?;
    if !templates {
        let mut docs = Vec::new();
        collect_docs(&root, "", 0, &mut docs);
        docs.sort_by(|a, b| b.modified.cmp(&a.modified));
        return Ok(docs);
    }
    let (dir, prefix) = (root.join(TEMPLATES), "Templates/");
    let mut docs = Vec::new();
    for entry in fs::read_dir(&dir).map_err(|e| e.to_string())? {
        let path = entry.map_err(|e| e.to_string())?.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else { continue };
        if !path.is_file() || !name.ends_with(".md") || name.starts_with('.') {
            continue;
        }
        let text = fs::read_to_string(&path).unwrap_or_default();
        docs.push(DocSummary {
            id: format!("{prefix}{name}"),
            title: title_of(&text).unwrap_or_else(|| name.trim_end_matches(".md").to_owned()),
            preview: preview_of(&text),
            head: text.chars().take(1500).collect(),
            modified: modified_ms(&path),
            created: created_ms(&path),
        });
    }
    docs.sort_by(|a, b| b.modified.cmp(&a.modified));
    Ok(docs)
}

#[tauri::command]
fn read_doc(id: String) -> Result<String, String> {
    fs::read_to_string(doc_path(&id)?).map_err(|e| e.to_string())
}

/// A new document's text from a template: the date filled in, and the
/// template's own name-and-category line left behind.
fn from_template(body: &str, date: &str) -> String {
    let lines: Vec<&str> = body.lines().filter(|l| !l.trim_start().starts_with("<!-- simplesaurus:template")).collect();
    let mut out = lines.join("\n").replace("{{date}}", date).replace("\n\n\n", "\n\n");
    if body.ends_with('\n') {
        out.push('\n');
    }
    out
}

/// Create a document, optionally from a template (`{{date}}` is filled in),
/// optionally as a new template itself. Returns the new id.
#[tauri::command]
fn create_doc(template: Option<String>, as_template: bool, today: Option<String>, folder: Option<String>) -> Result<String, String> {
    let root = library_dir()?;
    let body = match &template {
        Some(t) => fs::read_to_string(doc_path(t)?).map_err(|e| e.to_string())?,
        None => String::new(),
    };
    // The window passes its local date; the fallback is UTC, which can be a
    // day out (in New Zealand it usually is).
    let date = today.filter(|d| d.len() == 10).unwrap_or_else(self::today);
    let body = if as_template { body } else { from_template(&body, &date) };
    // A new document goes in the folder being looked at.
    let folder = folder.unwrap_or_default().trim_matches('/').to_owned();
    if !valid_folder(&folder) {
        return Err(format!("invalid folder: {folder}"));
    }
    let (dir, prefix) = if as_template {
        (root.join(TEMPLATES), "Templates/".to_owned())
    } else if folder.is_empty() {
        (root, String::new())
    } else {
        (root.join(&folder), format!("{folder}/"))
    };
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let slug = title_of(&body).map(|t| slugify(&t)).unwrap_or_else(|| "untitled".into());
    let name = free_name(&dir, &slug, None);
    fs::write(dir.join(&name), body).map_err(|e| e.to_string())?;
    Ok(format!("{prefix}{name}"))
}

/// Save a document and rename its file to match its title.
/// Returns the (possibly new) id.
#[tauri::command]
fn save_doc(id: String, content: String) -> Result<String, String> {
    let old = doc_path(&id)?;
    let dir = old.parent().ok_or("bad path")?.to_path_buf();
    let current = old.file_name().and_then(|n| n.to_str()).unwrap_or_default().to_owned();
    let slug = title_of(&content).map(|t| slugify(&t)).unwrap_or_else(|| "untitled".into());
    let new_name = free_name(&dir, &slug, Some(&current));
    let new = dir.join(&new_name);
    let new_id = format!("{}{new_name}", folder_of(&id));
    fs::write(&old, content).map_err(|e| e.to_string())?;
    if new != old {
        fs::rename(&old, &new).map_err(|e| e.to_string())?;
    }
    Ok(new_id)
}

#[tauri::command]
fn delete_doc(id: String) -> Result<(), String> {
    doc_path(&id)?; // a valid document id
    trash::put(&library_dir()?, &id)
}

#[tauri::command]
fn list_trash() -> Result<Vec<trash::Item>, String> {
    Ok(trash::list(&library_dir()?))
}

#[tauri::command]
fn restore_trash(name: String) -> Result<String, String> {
    trash::restore(&library_dir()?, &name)
}

/// Delete one item for good.
#[tauri::command]
fn purge_trash(name: String) -> Result<(), String> {
    trash::purge(&library_dir()?, &name)
}

#[tauri::command]
fn empty_trash() -> Result<(), String> {
    trash::empty(&library_dir()?)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(share::Share::default())
        .manage(local_ai::LocalAi::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            if let Ok(root) = library_dir() {
                watch::watch(app.handle().clone(), root);
            }
            // Simplesaurus's own window needs no camera, microphone or location either.
            if let Some(main) = tauri::Manager::get_webview_window(app, "main") {
                source_view::deny_permissions(main.as_ref());
            }
            // Version history: a commit once the library has been quiet, and
            // with a remote, a sync after it and every few minutes.
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                let mut since_sync = std::time::Instant::now();
                loop {
                    std::thread::sleep(std::time::Duration::from_secs(5));
                    let committed = COMMITTER.due() && commit_history().ok().flatten().is_some();
                    let remote = !read_config()["historyRemote"].as_str().unwrap_or("").trim().is_empty();
                    if remote && (committed || since_sync.elapsed() >= std::time::Duration::from_secs(300)) {
                        since_sync = std::time::Instant::now();
                        let outcome = run_sync();
                        let _ = handle.emit("history-synced", outcome.map_err(|e| e.to_string()));
                    }
                }
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            take_open_request,
            write_export,
            save_page_map,
            claude::connect_claude,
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
            library_path,
            set_library_path,
            get_settings,
            save_settings,
            list_docs,
            read_doc,
            create_doc,
            list_folders,
            create_folder,
            move_doc,
            rename_folder,
            history_commit,
            server_check,
            merge_text,
            library_words,
            code_cite::code_file,
            attachments::attach_file,
            attachments::read_attachment,
            attachments::save_attachment_text,
            attachments::open_attachment,
            local_ai::ai_models,
            local_ai::ai_download,
            local_ai::ai_cancel,
            local_ai::ai_delete,
            local_ai::ai_complete,
            local_ai::ai_claims,
            local_ai::ai_evaluate,
            local_ai::ai_warm,
            local_ai::ai_unload,
            pdf::export_pdf,
            server_share_open,
            server_share_close,
            history_sync,
            history_set_remote,
            history_versions,
            history_read,
            delete_folder,
            list_trash,
            restore_trash,
            purge_trash,
            empty_trash,
            save_doc,
            delete_doc,
            cite::cite_url,
            archive::archive_url,
            public_check::check_public,
            figures::link_images,
            tree::folder_tree
        ])
        .run(tauri::generate_context!())
        .expect("error while running Simplesaurus");
}

#[cfg(test)]
mod folder_tests {
    use super::*;

    #[test]
    fn ids_stay_inside_the_library() {
        for ok in ["a.md", "2026/jan/a.md", "Templates/t.md", "Work notes/a.md"] {
            assert!(valid_id(ok), "{ok}");
        }
        for bad in ["../a.md", "2026/../../a.md", ".trash/a.md", "a/.hidden/b.md", "/etc/a.md", "a//b.md", "Templates/x/t.md", "a\\b.md", "a.txt"] {
            assert!(!valid_id(bad), "{bad}");
        }
        assert!(valid_folder("") && valid_folder("2026/jan"));
        assert!(!valid_folder("Templates") && !valid_folder("..") && !valid_folder("a/../b") && !valid_folder(" a"));
    }

    #[test]
    fn sibling_ids_keep_their_folder() {
        assert_eq!(folder_of("2026/jan/a.md"), "2026/jan/");
        assert_eq!(folder_of("a.md"), "");
        assert_eq!(folder_of("Templates/t.md"), "Templates/");
    }

    #[test]
    fn documents_and_folders_are_found_at_any_depth() {
        let d = std::env::temp_dir().join(format!("simplesaurus-folders-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        for f in ["2026/jan", "2026/feb", "Empty", ".trash", "Templates"] {
            fs::create_dir_all(d.join(f)).unwrap();
        }
        for f in ["top.md", "2026/year.md", "2026/jan/a.md", ".trash/old.md", "Templates/t.md"] {
            fs::write(d.join(f), "# T\n").unwrap();
        }
        let mut docs = Vec::new();
        collect_docs(&d, "", 0, &mut docs);
        let mut ids: Vec<_> = docs.iter().map(|x| x.id.clone()).collect();
        ids.sort();
        assert_eq!(ids, ["2026/jan/a.md", "2026/year.md", "top.md"]);
        let mut folders = Vec::new();
        collect_folders(&d, "", 0, &mut folders);
        assert_eq!(folders, ["2026", "2026/feb", "2026/jan", "Empty"]);
        fs::remove_dir_all(&d).unwrap();
    }
}

#[cfg(test)]
mod template_tests {
    use super::*;

    fn dir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("simplesaurus-templates-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn a_new_library_gets_every_template() {
        let d = dir("new");
        update_templates(&d).unwrap();
        for (name, body) in STARTER_TEMPLATES {
            assert_eq!(fs::read_to_string(d.join(name)).unwrap(), *body);
        }
        fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn old_libraries_are_upgraded_keeping_edits_and_removals() {
        let d = dir("old");
        fs::create_dir_all(&d).unwrap();
        // The old set: one edited, one removed, the rest untouched.
        for (name, old, _) in OLD_TEMPLATES {
            fs::write(d.join(name), old).unwrap();
        }
        fs::write(d.join("meeting-notes.md"), "# My own meeting notes\n").unwrap();
        fs::remove_file(d.join("status-report.md")).unwrap();
        update_templates(&d).unwrap();
        assert_eq!(fs::read_to_string(d.join("meeting-notes.md")).unwrap(), "# My own meeting notes\n");
        assert!(!d.join("status-report.md").exists(), "a removed template stays removed");
        assert!(!d.join("code-review.md").exists(), "renamed: the unedited old copy goes");
        assert!(d.join("review.md").exists() && d.join("essay.md").exists());
        let spike = STARTER_TEMPLATES.iter().find(|(n, _)| *n == "spike-report.md").unwrap().1;
        assert_eq!(fs::read_to_string(d.join("spike-report.md")).unwrap(), spike, "unedited: upgraded");
        // Removing a new template after this sticks too.
        fs::remove_file(d.join("essay.md")).unwrap();
        update_templates(&d).unwrap();
        assert!(!d.join("essay.md").exists());
        fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn documents_from_templates_lose_the_template_line() {
        let out = from_template("# Essay\n\n<!-- simplesaurus:template name=\"Essay\" category=\"Study\" -->\n\n**Date:** {{date}}\n", "2026-11-18");
        assert_eq!(out, "# Essay\n\n**Date:** 2026-11-18\n");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn title_prefers_h1() {
        assert_eq!(title_of("intro\n\n# Spike: Redis\nbody").as_deref(), Some("Spike: Redis"));
        assert_eq!(title_of("## Notes\nx").as_deref(), Some("Notes"));
        assert_eq!(title_of("\n\n"), None);
    }

    #[test]
    fn today_is_iso() {
        let t = today();
        assert_eq!(t.len(), 10);
        assert!(t.starts_with("20"));
    }

    #[test]
    fn preview_skips_code_comments_and_footnotes() {
        let md = "# T\n\nIntro text.\n\n```text\n┌─┐\n```\n\nMore[^a].\n\n[^a]: Source\n\n<!-- simplesaurus:diagram flow 00\nA -> B\n-->\n";
        assert_eq!(preview_of(md), "Intro text. More[^a].");
    }

    #[test]
    fn titles_and_previews_ignore_suggestions_and_notes() {
        let md = "# Old<!--add:  new-->\n\n\u{200b}<!--note: hmm-->Body<!--/note--> <!--del-->gone<!--/del-->text.";
        assert_eq!(title_of(md).as_deref(), Some("Old"));
        assert_eq!(preview_of(md), "Body gonetext.");
    }

    #[test]
    fn slugs() {
        assert_eq!(slugify("Spike: Redis vs. Valkey!"), "spike-redis-vs-valkey");
        assert_eq!(slugify("🔥🔥"), "untitled");
    }

    #[test]
    fn rejects_path_escapes() {
        assert!(!valid_id("../x.md"));
        assert!(!valid_id(".trash.md"));
        assert!(!valid_id("notes.txt"));
        assert!(!valid_id("Templates/../x.md"));
        assert!(valid_id("Other/x.md"), "documents can be in folders");
        assert!(valid_id("spike.md"));
        assert!(valid_id("Templates/spike.md"));
    }
}
