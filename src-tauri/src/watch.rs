//! Watch the library folder so changes made outside the app — by an agent
//! using the `simplesaurus` command, a text editor, a sync tool — show up
//! straight away.
//!
//! Events sent to the window:
//!  - "library-changed" with the ids of changed documents ("x.md",
//!    "2026/jan/x.md", "Templates/x.md") and folders ("2026/jan/"): the home page refreshes, an open document reloads.
//!  - "open-doc" with an id: written by `simplesaurus open` as the file
//!    `.simplesaurus-open` in the library folder; the window opens that document.
//!
//! The command can ask the running app for two more things, by writing
//! `.simplesaurus-ask` ([`Ask`]): to open a document's Share window, and
//! to sync now. The app writes how it went to `.simplesaurus-answer`,
//! which the command waits for. Neither starts anything a person hasn't
//! chosen: sharing still begins with a press in the Share window, and a
//! sync is what the app does every few minutes anyway.

use notify::{RecursiveMode, Watcher};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter};

pub const OPEN_REQUEST: &str = ".simplesaurus-open";
pub const ASK_REQUEST: &str = ".simplesaurus-ask";
pub const ASK_ANSWER: &str = ".simplesaurus-answer";

/// What the command asks the running app to do (cli/ask.ts writes these).
#[derive(Debug, PartialEq, serde::Deserialize)]
#[serde(tag = "ask", rename_all = "lowercase")]
pub enum Ask {
    /// Open the document and its Share window.
    Share { doc: String },
    /// Sync the library, and each folder with a location of its own, now.
    Sync,
}

/// A request as the file holds it: `{"id": "…", "ask": "sync"}`. The id
/// is the asker's, so it takes only its own answer.
#[derive(Debug, PartialEq, serde::Deserialize)]
pub struct Asked {
    pub id: String,
    #[serde(flatten)]
    pub ask: Ask,
}

/// Take (read and remove) a pending request, if there is one this app
/// understands. One it doesn't (from a newer command) is removed and
/// answered, so the command can say so instead of waiting.
pub fn take_ask(root: &Path) -> Option<Asked> {
    let file = root.join(ASK_REQUEST);
    let text = fs::read_to_string(&file).ok()?;
    let _ = fs::remove_file(&file);
    match serde_json::from_str::<Asked>(&text) {
        Ok(asked) => Some(asked),
        Err(_) => {
            if let Some(id) = serde_json::from_str::<serde_json::Value>(&text).ok().and_then(|v| v["id"].as_str().map(str::to_owned)) {
                answer(root, &id, Err("This version of Simplesaurus can't do that: update it (Settings → Updates).".into()));
            }
            None
        }
    }
}

/// Write the answer to request `id`: what was done, or why it wasn't. In
/// one step (a rename), so the command never reads half of it.
pub fn answer(root: &Path, id: &str, outcome: Result<serde_json::Value, String>) {
    let value = match outcome {
        Ok(done) => serde_json::json!({ "id": id, "done": done }),
        Err(why) => serde_json::json!({ "id": id, "error": why }),
    };
    let part = root.join(format!("{ASK_ANSWER}.part"));
    if fs::write(&part, value.to_string()).is_ok() {
        let _ = fs::rename(&part, root.join(ASK_ANSWER));
    }
}

static WATCHER: Mutex<Option<notify::RecommendedWatcher>> = Mutex::new(None);

/// The id of a document path inside `root`, if it is one.
pub(crate) fn id_of(root: &Path, path: &Path) -> Option<String> {
    let rel = path.strip_prefix(root).ok()?;
    let parts: Vec<_> = rel.components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect();
    // Nothing hidden (.trash, .git, the open request).
    if parts.is_empty() || parts.iter().any(|p| p.starts_with('.')) {
        return None;
    }
    let last = parts.last()?;
    if last.ends_with(".md") {
        return Some(parts.join("/"));
    }
    // A folder made, renamed or removed: the home page's tabs change. (A
    // removed folder can't be checked, so a name without an extension is
    // taken as one.)
    (!last.contains('.')).then(|| format!("{}/", parts.join("/")))
}

/// Take (read and remove) a pending open request, if any.
pub fn take_open_request(root: &Path) -> Option<String> {
    let file = root.join(OPEN_REQUEST);
    let id = fs::read_to_string(&file).ok()?.trim().to_owned();
    let _ = fs::remove_file(&file);
    (!id.is_empty()).then_some(id)
}

/// (Re)start watching `root`. Called at startup and when the library moves.
pub fn watch(app: AppHandle, root: PathBuf) {
    // A request left from before this app started is too old to act on
    // (the command that wrote it has stopped waiting).
    let _ = fs::remove_file(root.join(ASK_REQUEST));
    let handler_root = root.clone();
    let watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        let Ok(event) = res else { return };
        if matches!(event.kind, notify::EventKind::Access(_)) {
            return;
        }
        if event.paths.iter().any(|p| p.file_name().is_some_and(|n| n == OPEN_REQUEST)) {
            if let Some(id) = take_open_request(&handler_root) {
                let _ = app.emit("open-doc", id);
            }
            return;
        }
        if event.paths.iter().any(|p| p.file_name().is_some_and(|n| n == ASK_REQUEST)) {
            if let Some(asked) = take_ask(&handler_root) {
                crate::asked(&app, &handler_root, asked);
            }
            return;
        }
        let ids: Vec<String> = event.paths.iter().filter_map(|p| id_of(&handler_root, p)).collect();
        if !ids.is_empty() {
            crate::COMMITTER.touch();
            let _ = app.emit("library-changed", ids);
        }
    });
    // A watcher that can't start says so (`watch_problem`, asked for by the
    // window as it starts): without it, what an agent writes doesn't show
    // in the open document and the home page doesn't follow the folder.
    // The usual cause on Linux is the system's limit on watched folders,
    // used up by other programs.
    let started = watcher.and_then(|mut w| w.watch(&root, RecursiveMode::Recursive).map(|()| w));
    match started {
        Ok(w) => {
            *crate::lock(&WATCHER) = Some(w); // dropping the old watcher stops it
            *crate::lock(&PROBLEM) = None;
        }
        Err(e) => {
            crate::problems::note(&format!("the library's folder can't be watched: {e}"));
            *crate::lock(&PROBLEM) = Some(e.to_string());
        }
    }
}

/// Why the library's folder isn't being watched, if it isn't.
static PROBLEM: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

/// Why changes made outside the app aren't being noticed, if they aren't.
#[tauri::command(async)]
pub fn watch_problem() -> Option<String> {
    crate::lock(&PROBLEM).clone()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn asks_are_taken_once_and_answered() {
        let dir = std::env::temp_dir().join(format!("simplesaurus-ask-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let root = dir.as_path();
        assert_eq!(take_ask(root), None);
        fs::write(root.join(ASK_REQUEST), r#"{"id":"a1","ask":"share","doc":"2026/plan.md"}"#).unwrap();
        assert_eq!(take_ask(root), Some(Asked { id: "a1".into(), ask: Ask::Share { doc: "2026/plan.md".into() } }));
        assert_eq!(take_ask(root), None, "taken once");
        fs::write(root.join(ASK_REQUEST), r#"{"id":"a2","ask":"sync"}"#).unwrap();
        assert_eq!(take_ask(root), Some(Asked { id: "a2".into(), ask: Ask::Sync }));

        answer(root, "a2", Ok(serde_json::json!([])));
        let said: serde_json::Value = serde_json::from_str(&fs::read_to_string(root.join(ASK_ANSWER)).unwrap()).unwrap();
        assert_eq!(said, serde_json::json!({ "id": "a2", "done": [] }));

        // One a newer command wrote: not acted on, and told so.
        fs::write(root.join(ASK_REQUEST), r#"{"id":"a3","ask":"fly"}"#).unwrap();
        assert_eq!(take_ask(root), None);
        let said: serde_json::Value = serde_json::from_str(&fs::read_to_string(root.join(ASK_ANSWER)).unwrap()).unwrap();
        assert_eq!(said["id"], "a3");
        assert!(said["error"].as_str().unwrap().contains("update"));
        assert!(!root.join(ASK_REQUEST).exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn ids_of_library_paths() {
        let root = Path::new("/lib");
        assert_eq!(id_of(root, Path::new("/lib/a.md")).as_deref(), Some("a.md"));
        assert_eq!(id_of(root, Path::new("/lib/Templates/t.md")).as_deref(), Some("Templates/t.md"));
        assert_eq!(id_of(root, Path::new("/lib/.trash/a.md")), None);
        assert_eq!(id_of(root, Path::new("/lib/.simplesaurus-open")), None);
        assert_eq!(id_of(root, Path::new("/lib/notes.txt")), None);
        assert_eq!(id_of(root, Path::new("/lib/2026/jan/a.md")).as_deref(), Some("2026/jan/a.md"));
        assert_eq!(id_of(root, Path::new("/lib/2026/jan")).as_deref(), Some("2026/jan/"));
        assert_eq!(id_of(root, Path::new("/lib/.git/HEAD")), None);
    }
}
