//! Watch the library folder so changes made outside the app — by an agent
//! using the `simplesaurus` command, a text editor, a sync tool — show up
//! straight away.
//!
//! Events sent to the window:
//!  - "library-changed" with the ids of changed documents ("x.md",
//!    "2026/jan/x.md", "Templates/x.md") and folders ("2026/jan/"): the home page refreshes, an open document reloads.
//!  - "open-doc" with an id: written by `simplesaurus open` as the file
//!    `.simplesaurus-open` in the library folder; the window opens that document.

use notify::{RecursiveMode, Watcher};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter};

pub const OPEN_REQUEST: &str = ".simplesaurus-open";

static WATCHER: Mutex<Option<notify::RecommendedWatcher>> = Mutex::new(None);

/// The id of a document path inside `root`, if it is one.
fn id_of(root: &Path, path: &Path) -> Option<String> {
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
