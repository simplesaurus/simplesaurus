//! Clashes waiting to be resolved: where a merge (a sync, or rejoining a
//! shared document after editing offline) found that two people changed the
//! same lines. The document then holds this side's text with the other
//! side's as suggestions, so nothing is lost; these records let the conflict
//! editor (src/conflicts.ts) show each clash side by side and put the chosen
//! text in its place.
//!
//! One file per document in `.simplesaurus/conflicts/`, keyed by its path.

use crate::history::DIR;
use crate::library::write_atomic;
use crate::merge::Clash;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Record {
    /// The document's path in the library.
    pub path: String,
    /// Whose changes met this side's (a name from their version), if known.
    pub from: String,
    /// When (milliseconds since 1970).
    pub at: i64,
    pub clashes: Vec<Clash>,
}

fn dir(root: &Path) -> PathBuf {
    root.join(DIR).join("conflicts")
}

fn file(root: &Path, path: &str) -> PathBuf {
    let h: String = Sha256::digest(path.as_bytes()).iter().take(12).map(|b| format!("{b:02x}")).collect();
    dir(root).join(format!("{h}.json"))
}

/// Note clashes found in document `path`, added to any already waiting.
pub fn record(root: &Path, path: &str, from: &str, clashes: Vec<Clash>) -> Result<(), String> {
    if clashes.is_empty() {
        return Ok(());
    }
    let mut r = get(root, path).unwrap_or(Record { path: path.to_owned(), from: from.to_owned(), at: 0, clashes: Vec::new() });
    r.clashes.extend(clashes);
    r.at = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0);
    if !from.is_empty() {
        r.from = from.to_owned();
    }
    fs::create_dir_all(dir(root)).map_err(|e| e.to_string())?;
    write_atomic(&file(root, path), serde_json::to_string_pretty(&r).map_err(|e| e.to_string())?)
}

pub fn get(root: &Path, path: &str) -> Option<Record> {
    serde_json::from_str(&fs::read_to_string(file(root, path)).ok()?).ok()
}

/// Every document with clashes waiting.
pub fn list(root: &Path) -> Vec<Record> {
    let Ok(entries) = fs::read_dir(dir(root)) else { return Vec::new() };
    let mut out: Vec<Record> = entries.flatten().filter_map(|e| serde_json::from_str(&fs::read_to_string(e.path()).ok()?).ok()).collect();
    out.sort_by(|a, b| b.at.cmp(&a.at));
    out
}

/// A document's path changed from `from` to `to` (or a folder's: every
/// document inside follows). `to` None: it is gone for good. Best effort:
/// a record that can't be moved stays where it was.
pub fn moved(root: &Path, from: &str, to: Option<&str>) {
    let inside = |p: &str| p == from || p.strip_prefix(from).is_some_and(|rest| rest.starts_with('/'));
    for r in list(root).into_iter().filter(|r| inside(&r.path)) {
        let old = r.path.clone();
        if let Some(to) = to {
            let path = format!("{to}{}", &old[from.len()..]);
            let mut moved = get(root, &path).filter(|_| path != old).unwrap_or(Record { path: path.clone(), clashes: Vec::new(), ..r.clone() });
            moved.clashes.extend(r.clashes);
            let json = serde_json::to_string_pretty(&moved).unwrap_or_default();
            if path == old || write_atomic(&file(root, &path), json).is_err() {
                continue;
            }
        }
        clear(root, &old);
    }
}

/// The clashes in `path` are dealt with.
pub fn clear(root: &Path, path: &str) {
    let _ = fs::remove_file(file(root, path));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn clashes_are_kept_per_document_until_cleared() {
        let root = std::env::temp_dir().join(format!("simplesaurus-conflicts-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        let c = |s: &str| Clash { base: "b".into(), ours: s.into(), theirs: "t".into(), merged: format!("{s}+t") };
        record(&root, "Acme/plan.md", "Sam", vec![c("one")]).unwrap();
        record(&root, "Acme/plan.md", "", vec![c("two")]).unwrap();
        record(&root, "notes.md", "Kim", vec![]).unwrap();
        let all = list(&root);
        assert_eq!(all.len(), 1);
        assert_eq!((all[0].from.as_str(), all[0].clashes.len()), ("Sam", 2));
        clear(&root, "Acme/plan.md");
        assert!(list(&root).is_empty() && get(&root, "Acme/plan.md").is_none());
        fs::remove_dir_all(&root).unwrap();
    }
}
