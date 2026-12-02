//! Documents and folders kept on this computer: never sent to the library's
//! git remote by a sync.
//!
//! What says so travels with the thing itself, so a new title, a move or a
//! rename (in the app, by the command, or in a file manager) can't put it
//! back into sync:
//! - a document holds the hidden line `<!-- simplesaurus:sync off -->`
//!   (src/format/meta.ts);
//! - a folder holds an empty file named `.keep-here`, which covers
//!   everything in it, subfolders too.
//!
//! The files a kept document shows (its images and attachments) are kept
//! with it, even when a synced document shows them too.
//!
//! Kept files are left out of the library's history (history.rs), which is
//! what a sync sends, and have a history of their own beside it with no
//! remote, so they still have versions. A sync never writes over or deletes
//! one (sync.rs).
//!
//! Not for the organisation's shared folder, which exists to be shared.

use crate::history::org_folder;
use crate::library::read_text;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::SystemTime;

/// The file that keeps a folder here.
pub const FOLDER_MARK: &str = ".keep-here";
/// The line that keeps a document here.
pub const DOC_MARK: &str = "<!-- simplesaurus:sync off -->";

/// Does a document's text say to keep it here?
pub fn marked(text: &str) -> bool {
    text.lines().any(|l| {
        let l = l.trim();
        l.strip_prefix("<!--").and_then(|l| l.strip_suffix("-->")).is_some_and(|inner| inner.split_whitespace().eq(["simplesaurus:sync", "off"]))
    })
}

/// A document's text, kept here or not. The line goes at the end, with the
/// other hidden blocks.
pub fn mark(text: &str, on: bool) -> String {
    let mut lines: Vec<&str> = text.lines().filter(|l| !marked(l)).collect();
    while lines.last().is_some_and(|l| l.trim().is_empty()) {
        lines.pop();
    }
    let mut out = lines.join("\n");
    if on {
        out.push_str(if out.is_empty() { "" } else { "\n\n" });
        out.push_str(DOC_MARK);
    }
    out.push('\n');
    out
}

/// What a kept document shows from the library: the targets of its links
/// and images that aren't documents, and its attachments. Paths in the
/// library, whether or not a file is there.
fn shown(text: &str, folder: &str) -> Vec<String> {
    let mut out = Vec::new();
    // [text](target) and ![alt](target "title").
    for (at, _) in text.match_indices("](") {
        let rest = &text[at + 2..];
        let Some(end) = rest.find([')', '\n']) else { continue };
        let target = rest[..end].trim().trim_start_matches('<');
        let target = target.split(['>', ' ', '#', '?']).next().unwrap_or("");
        if target.is_empty() || target.contains(':') || target.starts_with('/') || target.ends_with(".md") {
            continue;
        }
        if let Some(p) = join(folder, &target.replace("%20", " ")) {
            out.push(p);
        }
    }
    // Attachments are named from the library folder.
    for (at, _) in text.match_indices(".attachments/") {
        let rest = &text[at..];
        let end = rest.find(|c: char| c.is_whitespace() || matches!(c, ')' | '|' | '"' | '>')).unwrap_or(rest.len());
        out.push(rest[..end].to_owned());
    }
    out
}

/// `target` as a path in the library, from a document in `folder`. None if
/// it leads out of the library.
fn join(folder: &str, target: &str) -> Option<String> {
    let mut parts: Vec<&str> = folder.split('/').filter(|p| !p.is_empty()).collect();
    for p in target.split('/') {
        match p {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            p => parts.push(p),
        }
    }
    Some(parts.join("/"))
}

/// What one document file says, remembered until the file changes: reading
/// every document at every commit would be slow in a large library.
type Seen = (SystemTime, u64, bool, Vec<String>);
static SEEN: Mutex<Option<HashMap<PathBuf, Seen>>> = Mutex::new(None);

fn look(file: &Path, folder: &str) -> (bool, Vec<String>) {
    let Ok(meta) = fs::metadata(file) else { return (false, Vec::new()) };
    let stamp = (meta.modified().unwrap_or(SystemTime::UNIX_EPOCH), meta.len());
    if let Some((m, len, kept, shows)) = crate::lock(&SEEN).get_or_insert_with(HashMap::new).get(file) {
        if (*m, *len) == stamp {
            return (*kept, shows.clone());
        }
    }
    let text = read_text(file).unwrap_or_default();
    let kept = marked(&text);
    let shows = if kept { shown(&text, folder) } else { Vec::new() };
    crate::lock(&SEEN).get_or_insert_with(HashMap::new).insert(file.to_path_buf(), (stamp.0, stamp.1, kept, shows.clone()));
    (kept, shows)
}

/// Everything in a library that is kept on this computer.
#[derive(Debug, Default, Clone)]
pub struct Kept {
    /// Kept folders, each ending in "/".
    pub folders: Vec<String>,
    /// Kept documents outside those folders.
    pub docs: Vec<String>,
    /// What those documents show.
    shown: HashSet<String>,
}

impl Kept {
    pub fn of(root: &Path) -> Kept {
        let mut k = Kept::default();
        let org = org_folder(root);
        walk(root, "", 0, org.as_deref(), &mut k);
        k.folders.sort();
        k.docs.sort();
        k
    }

    /// Is this library path kept here?
    pub fn has(&self, path: &str) -> bool {
        self.folders.iter().any(|f| path.starts_with(f.as_str())) || self.docs.iter().any(|d| d == path) || self.shown.contains(path)
    }

    pub fn is_empty(&self) -> bool {
        self.folders.is_empty() && self.docs.is_empty()
    }

    /// Is this folder kept, itself or by a folder it is in?
    pub fn has_folder(&self, folder: &str) -> bool {
        self.has(&format!("{}/", folder.trim_matches('/')))
    }
}

fn walk(dir: &Path, prefix: &str, depth: usize, org: Option<&str>, k: &mut Kept) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()).map(str::to_owned) else { continue };
        if name.starts_with('.') {
            continue;
        }
        if path.is_dir() {
            if prefix.is_empty() && org == Some(name.as_str()) {
                continue;
            }
            if path.join(FOLDER_MARK).exists() {
                k.folders.push(format!("{prefix}{name}/"));
            } else if depth < 8 {
                walk(&path, &format!("{prefix}{name}/"), depth + 1, org, k);
            }
        } else if name.ends_with(".md") {
            let (kept, shows) = look(&path, prefix);
            if kept {
                k.docs.push(format!("{prefix}{name}"));
                k.shown.extend(shows);
            }
        }
    }
}

/// Is this one document kept here? (Cheaper than [`Kept::of`]: its folders
/// and itself.)
pub fn doc_is(root: &Path, id: &str) -> bool {
    if org_folder(root).is_some_and(|f| id.starts_with(&format!("{f}/"))) {
        return false;
    }
    let mut dir = root.to_path_buf();
    let mut parts: Vec<&str> = id.split('/').collect();
    parts.pop();
    for p in parts {
        dir.push(p);
        if dir.join(FOLDER_MARK).exists() {
            return true;
        }
    }
    look(&root.join(id), id.rfind('/').map_or("", |at| &id[..=at])).0
}

/// Keep a folder here, or sync it again.
pub fn set_folder(root: &Path, folder: &str, on: bool) -> Result<(), String> {
    let folder = folder.trim_matches('/');
    let dir = root.join(folder);
    if folder.is_empty() || !crate::library::valid_folder(folder) || !dir.is_dir() {
        return Err("That isn't a folder in the library.".into());
    }
    if org_folder(root).is_some_and(|f| folder == f || folder.starts_with(&format!("{f}/"))) {
        return Err("The organisation's folder is shared with its members: it can't be kept on this computer.".into());
    }
    let mark = dir.join(FOLDER_MARK);
    if on {
        fs::write(mark, "Simplesaurus keeps this folder on this computer: it is left out of sync.\n").map_err(|e| e.to_string())
    } else if mark.exists() {
        fs::remove_file(mark).map_err(|e| e.to_string())
    } else if Kept::of(root).has_folder(folder) {
        Err("This folder is kept here because the folder it is in is: sync that one again.".into())
    } else {
        Ok(())
    }
}

/// Keep a document here, or sync it again.
pub fn set_doc(root: &Path, id: &str, on: bool) -> Result<(), String> {
    if org_folder(root).is_some_and(|f| id.starts_with(&format!("{f}/"))) {
        return Err("Documents in the organisation's folder are shared with its members: they can't be kept on this computer.".into());
    }
    let file = root.join(id);
    let _one = crate::lock(&crate::library::DOC_WRITES);
    let text = read_text(&file).map_err(|e| e.to_string())?;
    if marked(&text) == on {
        return if !on && doc_is(root, id) { Err("This document is kept here because its folder is: sync the folder again.".into()) } else { Ok(()) };
    }
    crate::library::write_atomic(&file, mark(&text, on))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lib(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("simplesaurus-kept-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn a_document_says_so_itself() {
        assert!(marked("# A\n\nText.\n\n<!-- simplesaurus:sync off -->\n"));
        assert!(marked("<!--simplesaurus:sync   off-->"));
        assert!(!marked("# A\n\nWrite `<!-- simplesaurus:sync off -->` to keep it.\n"));
        assert!(!marked("<!-- simplesaurus:sync on -->"));
        let on = mark("# A\n\nText.\n", true);
        assert_eq!(on, "# A\n\nText.\n\n<!-- simplesaurus:sync off -->\n");
        assert_eq!(mark(&on, true), on);
        assert_eq!(mark(&on, false), "# A\n\nText.\n");
    }

    #[test]
    fn folders_documents_and_what_they_show() {
        let root = lib("all");
        fs::create_dir_all(root.join("Work/Clients/images")).unwrap();
        fs::create_dir_all(root.join("Home/images")).unwrap();
        fs::write(root.join("Work/Clients/.keep-here"), "").unwrap();
        fs::write(root.join("Work/Clients/acme.md"), "# Acme\n").unwrap();
        fs::write(root.join("Work/plan.md"), "# Plan\n").unwrap();
        fs::write(root.join("Home/diary.md"), "# Diary\n\n![me](images/me.png) [a](../Work/plan.md) [w](https://example.com/x.png)\n\n<!-- simplesaurus:attachments\n.attachments/scan-1a2b3c4d.pdf | Scan | scan\n-->\n\n<!-- simplesaurus:sync off -->\n").unwrap();
        fs::write(root.join("Home/list.md"), "# List\n").unwrap();
        let k = Kept::of(&root);
        assert_eq!(k.folders, ["Work/Clients/"]);
        assert_eq!(k.docs, ["Home/diary.md"]);
        for p in ["Work/Clients/acme.md", "Work/Clients/images/logo.png", "Home/diary.md", "Home/images/me.png", ".attachments/scan-1a2b3c4d.pdf"] {
            assert!(k.has(p), "{p}");
        }
        for p in ["Work/plan.md", "Home/list.md", "Work/Clients.md", "x.png"] {
            assert!(!k.has(p), "{p}");
        }
        assert!(k.has_folder("Work/Clients") && k.has_folder("Work/Clients/2026") && !k.has_folder("Work"));
        assert!(doc_is(&root, "Work/Clients/acme.md") && doc_is(&root, "Home/diary.md") && !doc_is(&root, "Home/list.md"));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn keeping_and_syncing_again() {
        let root = lib("set");
        fs::create_dir_all(root.join("Notes/Old")).unwrap();
        fs::write(root.join("Notes/a.md"), "# A\n").unwrap();
        set_folder(&root, "Notes", true).unwrap();
        assert!(Kept::of(&root).has("Notes/a.md"));
        // A folder inside a kept one can't be synced by itself.
        assert!(set_folder(&root, "Notes/Old", false).is_err());
        assert!(set_doc(&root, "Notes/a.md", false).is_err());
        set_folder(&root, "Notes", false).unwrap();
        assert!(Kept::of(&root).is_empty());
        set_doc(&root, "Notes/a.md", true).unwrap();
        assert_eq!(Kept::of(&root).docs, ["Notes/a.md"]);
        set_doc(&root, "Notes/a.md", false).unwrap();
        assert_eq!(fs::read_to_string(root.join("Notes/a.md")).unwrap(), "# A\n");
        assert!(set_folder(&root, "Nowhere", true).is_err());
        fs::remove_dir_all(root).unwrap();
    }
}
