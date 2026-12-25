//! Folders outside the library shown with its own ("Add local folder…":
//! synced_folders.rs keeps the list): their documents are on the
//! home page, in the files tree and in searches, and new ones are made in
//! them.
//!
//! A document in one has its whole path as its id, as any file outside the
//! library does (outside.rs), written with "/" on every system, and so has a
//! folder. It is saved as a library document is: where it is, never over a
//! change the window hasn't seen, and named after its title only if its
//! name was made from one.
//!
//! What belongs to the library stays with the library: these documents have
//! no history, trash or sync here (the folder is another program's to
//! sync), and nothing moves between the two.
//!
//! What can be reached is what is listed: Markdown inside a folder the
//! person chose, by plain names, and nothing a link in it leads to. An
//! Obsidian vault isn't shown here, because opening its notes as documents
//! would rewrite its own syntax (synced_folders.rs has its editor).

use crate::library::{valid_folder, valid_id, DocSummary};
use notify::{RecursiveMode, Watcher};
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::Emitter;

/// Folders of a program's own files: never documents, and there can be tens
/// of thousands of files in one.
const SKIP: [&str; 7] = ["node_modules", "target", "__pycache__", "venv", "dist", "build", "$RECYCLE.BIN"];

/// At most this many of each are listed, from all the folders together. A
/// folder chosen by mistake (a whole disk) must not hold the app up.
const MOST_DOCS: usize = 5000;
const MOST_FOLDERS: usize = 5000;
/// And at most this many files looked at on the way to them.
const MOST_SEEN: usize = 100_000;

#[derive(Serialize)]
pub struct Linked {
    /// The folders chosen that are there now.
    roots: Vec<String>,
    /// Those that aren't: on a drive that isn't connected, say.
    missing: Vec<String>,
    /// Every folder inside them.
    folders: Vec<String>,
    docs: Vec<DocSummary>,
    /// There was more than is listed.
    cut: bool,
}

/// A folder's path as the window writes it: "/" between its parts, and
/// without the `\\?\` that Windows' own full paths begin with.
pub(crate) fn written(folder: &Path) -> String {
    let path = folder.to_string_lossy();
    if cfg!(windows) {
        path.strip_prefix(r"\\?\").unwrap_or(&path).replace('\\', "/")
    } else {
        path.into_owned()
    }
}

/// `path` inside `root`, with no "/" at either end ("" is the root itself).
fn inside(root: &Path, path: &str) -> Option<String> {
    let rest = path.strip_prefix(written(root).trim_end_matches('/'))?;
    if rest.is_empty() { Some(String::new()) } else { rest.strip_prefix('/').map(str::to_owned) }
}

/// Is any part of `rel` a folder that isn't listed?
fn skipped(rel: &str) -> bool {
    rel.split('/').any(|p| SKIP.contains(&p))
}

/// Whether `at`, or the nearest thing holding it that is there, really is
/// in `root`: not somewhere a link leads.
fn stays_in(root: &Path, at: &Path) -> bool {
    let there = at.ancestors().find(|p| p.symlink_metadata().is_ok());
    let Ok(rel) = there.unwrap_or(root).strip_prefix(root) else { return false };
    matches!((root.canonicalize(), root.join(rel).canonicalize()), (Ok(r), Ok(p)) if p == r.join(rel))
}

/// The linked folder a document is in, and its id there.
fn doc_in(roots: &[PathBuf], id: &str) -> Option<(PathBuf, String)> {
    roots.iter().find_map(|root| {
        let rel = inside(root, id)?;
        (valid_id(&rel) && !skipped(&rel) && stays_in(root, &root.join(&rel))).then(|| (root.clone(), rel))
    })
}

/// The linked folder that `folder` is, or is in, and its path there.
fn folder_in(roots: &[PathBuf], folder: &str) -> Option<(PathBuf, String)> {
    roots.iter().find_map(|root| {
        let rel = inside(root, folder)?;
        (valid_folder(&rel) && !skipped(&rel) && stays_in(root, &root.join(&rel))).then(|| (root.clone(), rel))
    })
}

/// The linked folder a document is in, and its id there; none if it is in
/// none of them, or the folder isn't there now.
pub(crate) fn doc(id: &str) -> Option<(PathBuf, String)> {
    doc_in(&crate::synced_folders::shown(), id)
}

/// The linked folder that `folder` is, or is in, and its path there.
pub(crate) fn folder(folder: &str) -> Result<(PathBuf, String), String> {
    folder_in(&crate::synced_folders::shown(), folder).ok_or_else(|| format!("This folder isn't one Simplesaurus can use now: {folder}"))
}

/// The id, in the window, of `rel` in `root`.
pub(crate) fn id_of(root: &Path, rel: &str) -> String {
    format!("{}/{rel}", written(root).trim_end_matches('/'))
}

/// What a walk of the folders found.
#[derive(Default)]
struct Walk {
    folders: Vec<String>,
    docs: Vec<(String, PathBuf)>,
    seen: usize,
    cut: bool,
}

impl Walk {
    fn of(roots: &[PathBuf]) -> Walk {
        let mut w = Walk::default();
        for root in roots {
            w.folder(root, root, "", 0);
        }
        w
    }

    fn folder(&mut self, root: &Path, dir: &Path, prefix: &str, depth: usize) {
        let Ok(entries) = fs::read_dir(dir) else { return };
        let mut inner = Vec::new();
        for entry in entries.flatten() {
            self.seen += 1;
            if self.seen > MOST_SEEN {
                self.cut = true;
                return;
            }
            // (What a link leads to is not followed: it may be outside.)
            let (Ok(kind), Some(name)) = (entry.file_type(), entry.file_name().to_str().map(str::to_owned)) else { continue };
            let rel = format!("{prefix}{name}");
            if kind.is_dir() && depth < 8 && valid_folder(&rel) && !SKIP.contains(&name.as_str()) && !crate::images::only_images(&entry.path()) {
                inner.push((rel, entry.path()));
            } else if kind.is_file() && valid_id(&rel) {
                if self.docs.len() < MOST_DOCS {
                    self.docs.push((id_of(root, &rel), entry.path()));
                } else {
                    self.cut = true;
                }
            }
        }
        inner.sort_by_key(|(rel, _)| rel.to_lowercase());
        for (rel, path) in inner {
            if self.folders.len() >= MOST_FOLDERS {
                self.cut = true;
                return;
            }
            self.folders.push(id_of(root, &rel));
            self.folder(root, &path, &format!("{rel}/"), depth + 1);
        }
    }
}

/// A folder inside another linked one is listed as part of that one.
fn outermost(roots: Vec<PathBuf>) -> Vec<PathBuf> {
    let all = roots.clone();
    roots.into_iter().filter(|r| !all.iter().any(|o| o != r && r.starts_with(o))).collect()
}

/// The linked folders that are there, and what is in them. Not part of the
/// library's own lists: a folder on a slow or sleeping drive must not hold
/// those up.
#[tauri::command(async)]
pub fn list_linked(app: tauri::AppHandle) -> Linked {
    let (there, missing) = crate::synced_folders::there_or_not();
    let roots = outermost(there);
    watch(&app, &roots);
    let w = Walk::of(&roots);
    Linked { missing: missing.iter().map(|r| written(r)).collect(), roots: roots.iter().map(|r| written(r)).collect(), folders: w.folders, docs: w.docs.iter().map(|(id, path)| crate::library::summary_of(id, path)).collect(), cut: w.cut }
}

/// Each document in them: its id and where it is, for searching (search.rs).
pub(crate) fn files() -> Vec<(String, PathBuf)> {
    Walk::of(&outermost(crate::synced_folders::shown())).docs
}

// ---------------------------------------------------------------- watching

static WATCHED: Mutex<Vec<(PathBuf, Option<notify::RecommendedWatcher>)>> = Mutex::new(Vec::new());

/// What changed in `root`, as the window knows it: nothing for the files of
/// a program at work in it.
fn changed(root: &Path, path: &Path) -> Option<String> {
    let rel = crate::watch::id_of(root, path)?;
    (!skipped(rel.trim_end_matches('/'))).then(|| id_of(root, &rel))
}

/// Watch the folders that are there, so that what a sync brings in shows
/// (the same event as for the library: watch.rs). Asked each time they are
/// listed: a drive may have come back, or a folder been linked since.
fn watch(app: &tauri::AppHandle, roots: &[PathBuf]) {
    let mut watched = crate::lock(&WATCHED);
    watched.retain(|(r, _)| roots.contains(r));
    for root in roots {
        if watched.iter().any(|(r, _)| r == root) {
            continue;
        }
        let (app, at) = (app.clone(), root.clone());
        let started = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
            let Ok(event) = res else { return };
            if matches!(event.kind, notify::EventKind::Access(_)) {
                return;
            }
            let ids: Vec<String> = event.paths.iter().filter_map(|p| changed(&at, p)).collect();
            if !ids.is_empty() {
                let _ = app.emit("library-changed", ids);
            }
        })
        .and_then(|mut w| w.watch(root, RecursiveMode::Recursive).map(|()| w));
        if let Err(e) = &started {
            crate::problems::note(&format!("a linked folder can't be watched: {e}"));
        }
        // (One that can't be watched isn't tried again at each listing.)
        watched.push((root.clone(), started.ok()));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A linked folder as a student has one: courses, notes, and a program
    /// built in one of them.
    fn uni() -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap().join("uni");
        for f in ["2026/se364/notes", "2026/se364/build/docs", "2026/empty", ".git"] {
            fs::create_dir_all(root.join(f)).unwrap();
        }
        for f in ["2026/se364/notes/2026-12-25 Lecture.md", "2026/se364/build/docs/made.md", "2026/se364/brief.pdf", ".git/x.md", "top.md"] {
            fs::write(root.join(f), "# A title\n\nWords.\n").unwrap();
        }
        (dir, root)
    }

    #[test]
    fn documents_and_folders_are_listed_by_their_whole_paths() {
        let (_dir, root) = uni();
        let at = |rel: &str| id_of(&root, rel);
        let w = Walk::of(&[root.clone()]);
        // (A folder with no documents is listed: notes can be started in it.)
        assert_eq!(w.folders, [at("2026"), at("2026/empty"), at("2026/se364"), at("2026/se364/notes")]);
        let mut docs: Vec<_> = w.docs.iter().map(|d| d.0.clone()).collect();
        docs.sort();
        assert_eq!(docs, [at("2026/se364/notes/2026-12-25 Lecture.md"), at("top.md")]);
        assert!(!w.cut);
    }

    #[test]
    fn only_what_is_listed_can_be_reached() {
        let (_dir, root) = uni();
        let roots = [root.clone()];
        let reach = |rel: &str| doc_in(&roots, &id_of(&root, rel)).map(|(_, rel)| rel);
        assert_eq!(reach("2026/se364/notes/2026-12-25 Lecture.md").as_deref(), Some("2026/se364/notes/2026-12-25 Lecture.md"));
        // A new one can be made where there is none yet.
        assert_eq!(reach("2026/empty/untitled.md").as_deref(), Some("2026/empty/untitled.md"));
        for no in ["../secret.md", "2026/../../secret.md", ".git/x.md", "2026/se364/build/docs/made.md", "2026/se364/brief.pdf", ""] {
            assert_eq!(reach(no), None, "{no}");
        }
        // A folder whose name only begins the same is another folder.
        assert!(doc_in(&roots, &format!("{}-old/top.md", written(&root))).is_none());
        assert!(doc_in(&[], &id_of(&root, "top.md")).is_none());
        assert_eq!(folder_in(&roots, &written(&root)).unwrap().1, "");
        assert_eq!(folder_in(&roots, &id_of(&root, "2026/empty")).unwrap().1, "2026/empty");
        assert!(folder_in(&roots, &id_of(&root, "..")).is_none());
    }

    #[cfg(unix)]
    #[test]
    fn a_link_out_of_the_folder_is_not_listed_or_followed() {
        let (dir, root) = uni();
        let out = dir.path().canonicalize().unwrap().join("private");
        fs::create_dir_all(&out).unwrap();
        fs::write(out.join("diary.md"), "# Diary\n").unwrap();
        std::os::unix::fs::symlink(&out, root.join("2026/link")).unwrap();
        std::os::unix::fs::symlink(out.join("diary.md"), root.join("2026/diary.md")).unwrap();
        let w = Walk::of(&[root.clone()]);
        assert!(!w.folders.iter().any(|f| f.contains("link")) && !w.docs.iter().any(|d| d.0.contains("diary")));
        for no in ["2026/link/diary.md", "2026/link/new.md", "2026/diary.md"] {
            assert!(doc_in(&[root.clone()], &id_of(&root, no)).is_none(), "{no}");
        }
        assert!(folder_in(&[root.clone()], &id_of(&root, "2026/link")).is_none());
    }

    #[test]
    fn a_folder_inside_a_linked_one_is_listed_once() {
        let (_dir, root) = uni();
        assert_eq!(outermost(vec![root.join("2026"), root.clone()]), [root.clone()]);
        let beside = root.with_file_name("uni-old");
        assert_eq!(outermost(vec![root.clone(), beside.clone()]), [root, beside]);
    }

    #[test]
    fn a_build_in_the_folder_is_not_news() {
        let root = Path::new("/data/uni");
        assert_eq!(changed(root, Path::new("/data/uni/2026/a.md")).as_deref(), Some("/data/uni/2026/a.md"));
        assert_eq!(changed(root, Path::new("/data/uni/2026/new")).as_deref(), Some("/data/uni/2026/new/"));
        for quiet in ["/data/uni/2026/build/x.md", "/data/uni/2026/build", "/data/uni/.data-hub-sync", "/data/uni/2026/brief.pdf"] {
            assert_eq!(changed(root, Path::new(quiet)), None, "{quiet}");
        }
    }
}
