//! The trash: deleted documents and folders wait in the library's `.trash`
//! folder until they are restored or deleted for good.
//!
//! Each item is named `<seconds>-<original path with / as ->`, and
//! `.trash/.index.json` records where it came from, so restoring puts it
//! back in its folder. (Items from before the index restore to the top of
//! the library.) The `simplesaurus delete` command writes the same index.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

const DIR: &str = ".trash";
const INDEX: &str = ".index.json";

#[derive(Serialize, Deserialize, Clone)]
pub struct Entry {
    /// Its path in the library before it was deleted ("2026/jan/a.md", "2026").
    pub original: String,
    /// When it was deleted (ms).
    pub deleted: u64,
}

#[derive(Serialize, specta::Type)]
// The name of its type in src/bindings.ts (JSON has no use for it).
#[serde(rename = "TrashItem")]
pub struct Item {
    /// Its name in the trash (what restore and delete take).
    pub name: String,
    pub original: String,
    pub folder: bool,
    pub deleted: u64,
    /// A document's title; for a folder, its name.
    pub title: String,
    /// A document's first part, for the thumbnail.
    pub head: String,
    /// Documents inside a folder.
    pub documents: usize,
}

fn index_path(root: &Path) -> PathBuf {
    root.join(DIR).join(INDEX)
}

fn read_index(root: &Path) -> BTreeMap<String, Entry> {
    fs::read_to_string(index_path(root)).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
}

fn write_index(root: &Path, index: &BTreeMap<String, Entry>) -> Result<(), String> {
    crate::library::write_atomic(&index_path(root), serde_json::to_string_pretty(index).unwrap())
}

fn now() -> SystemTime {
    SystemTime::now()
}

/// Move `original` (a path relative to the library) into the trash.
pub fn put(root: &Path, original: &str) -> Result<(), String> {
    let trash = root.join(DIR);
    fs::create_dir_all(&trash).map_err(|e| e.to_string())?;
    let secs = now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let mut name = format!("{secs}-{}", original.replace('/', "-"));
    let mut n = 2;
    while trash.join(&name).exists() {
        name = format!("{secs}-{n}-{}", original.replace('/', "-"));
        n += 1;
    }
    fs::rename(root.join(original), trash.join(&name)).map_err(|e| e.to_string())?;
    crate::library::side_files_moved(root, original, Some(&in_trash(&name)));
    let mut index = read_index(root);
    index.insert(name, Entry { original: original.to_owned(), deleted: secs * 1000 });
    write_index(root, &index)
}

/// An item's path in the library, which its side files follow it to
/// (`library::side_files_moved`).
fn in_trash(name: &str) -> String {
    format!("{DIR}/{name}")
}

fn count_docs(dir: &Path) -> usize {
    fs::read_dir(dir).map(|it| it.flatten().map(|e| if e.path().is_dir() { count_docs(&e.path()) } else { usize::from(e.file_name().to_string_lossy().ends_with(".md")) }).sum()).unwrap_or(0)
}

/// What is in the trash, most recently deleted first.
pub fn list(root: &Path) -> Vec<Item> {
    let index = read_index(root);
    let Ok(entries) = fs::read_dir(root.join(DIR)) else { return Vec::new() };
    let mut items: Vec<Item> = entries
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') {
                return None;
            }
            let path = e.path();
            let folder = path.is_dir();
            if !folder && !name.ends_with(".md") {
                return None;
            }
            // From before the index: "<seconds>-<name>", restored to the top.
            let (stamp, rest) = name.split_once('-').unwrap_or(("0", &name));
            let entry = index.get(&name).cloned().unwrap_or(Entry { original: rest.to_owned(), deleted: stamp.parse::<u64>().unwrap_or(0) * 1000 });
            let text = if folder { String::new() } else { fs::read_to_string(&path).unwrap_or_default() };
            let leaf = entry.original.rsplit('/').next().unwrap_or(&entry.original).to_owned();
            let title = if folder { leaf } else { crate::library::title_of(&text).unwrap_or_else(|| leaf.trim_end_matches(".md").to_owned()) };
            Some(Item { name, original: entry.original, folder, deleted: entry.deleted, title, head: text.chars().take(1500).collect(), documents: if folder { count_docs(&path) } else { 0 } })
        })
        .collect();
    items.sort_by_key(|i| std::cmp::Reverse(i.deleted));
    items
}

/// A trash item's name, checked: nothing that leads out of the trash.
fn item(root: &Path, name: &str) -> Result<PathBuf, String> {
    if name.is_empty() || name.starts_with('.') || name.contains(['/', '\\']) {
        return Err("That isn't in the trash.".into());
    }
    let path = root.join(DIR).join(name);
    if !path.exists() {
        return Err("That isn't in the trash any more.".into());
    }
    Ok(path)
}

/// Put an item back where it was (its folder made again if need be, and a
/// new name if something has taken its place). Returns where it went.
pub fn restore(root: &Path, name: &str) -> Result<String, String> {
    let from = item(root, name)?;
    let mut index = read_index(root);
    let (stamp, rest) = name.split_once('-').unwrap_or(("0", name));
    let original = index.get(name).map(|e| e.original.clone()).unwrap_or_else(|| rest.to_owned());
    let _ = stamp;
    let (parent, leaf) = original.rsplit_once('/').map(|(p, l)| (p.to_owned(), l.to_owned())).unwrap_or((String::new(), original.clone()));
    // A folder it lived in that can't be made any more goes to the top.
    let parent = if crate::library::valid_folder(&parent) || parent == "Templates" { parent } else { String::new() };
    let dir = root.join(&parent);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let target = if from.is_dir() {
        let mut t = leaf.clone();
        let mut n = 2;
        while dir.join(&t).exists() {
            t = format!("{leaf} ({n})");
            n += 1;
        }
        t
    } else {
        crate::library::free_name(&dir, leaf.trim_end_matches(".md"), None)
    };
    fs::rename(&from, dir.join(&target)).map_err(|e| e.to_string())?;
    let to = if parent.is_empty() { target } else { format!("{parent}/{target}") };
    crate::library::side_files_moved(root, &in_trash(name), Some(&to));
    index.remove(name);
    write_index(root, &index)?;
    Ok(to)
}

/// Delete an item for good.
pub fn purge(root: &Path, name: &str) -> Result<(), String> {
    let path = item(root, name)?;
    if path.is_dir() { fs::remove_dir_all(&path) } else { fs::remove_file(&path) }.map_err(|e| e.to_string())?;
    crate::library::side_files_moved(root, &in_trash(name), None);
    let mut index = read_index(root);
    index.remove(name);
    write_index(root, &index)
}

/// Delete everything in the trash for good.
pub fn empty(root: &Path) -> Result<(), String> {
    for i in list(root) {
        purge(root, &i.name)?;
    }
    let _ = fs::remove_file(index_path(root));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn delete_restore_and_purge() {
        let root = std::env::temp_dir().join(format!("simplesaurus-trash-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("2026/jan")).unwrap();
        fs::write(root.join("2026/jan/a.md"), "# January\n").unwrap();
        fs::write(root.join("b.md"), "# B\n").unwrap();
        put(&root, "2026/jan/a.md").unwrap();
        put(&root, "2026").unwrap();
        let items = list(&root);
        assert_eq!(items.len(), 2);
        let doc = items.iter().find(|i| !i.folder).unwrap();
        assert_eq!((doc.title.as_str(), doc.original.as_str()), ("January", "2026/jan/a.md"));
        let folder = items.iter().find(|i| i.folder).unwrap();
        assert_eq!(folder.original, "2026");
        // The document goes back to its folder, made again.
        assert_eq!(restore(&root, &doc.name).unwrap(), "2026/jan/a.md");
        assert!(root.join("2026/jan/a.md").exists());
        // The folder can't take its old name (it exists again): a new one.
        assert_eq!(restore(&root, &folder.name).unwrap(), "2026 (2)");
        put(&root, "b.md").unwrap();
        let b = list(&root).remove(0);
        assert!(item(&root, "../b.md").is_err());
        // A removed template goes back among the templates.
        fs::create_dir_all(root.join("Templates")).unwrap();
        fs::write(root.join("Templates/t.md"), "# T\n").unwrap();
        put(&root, "Templates/t.md").unwrap();
        let t = list(&root).into_iter().find(|i| i.original == "Templates/t.md").unwrap();
        assert_eq!(restore(&root, &t.name).unwrap(), "Templates/t.md");
        purge(&root, &b.name).unwrap();
        assert!(list(&root).is_empty());
        fs::remove_dir_all(&root).unwrap();
    }
    #[test]
    fn the_trash_never_writes_over_a_document() {
        let root = std::env::temp_dir().join(format!("simplesaurus-trash-safe-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        // Two deletions in one second (the same name both times): both kept.
        fs::write(root.join("b.md"), "# First\n").unwrap();
        put(&root, "b.md").unwrap();
        fs::write(root.join("b.md"), "# Second\n").unwrap();
        put(&root, "b.md").unwrap();
        let items = list(&root);
        assert_eq!(items.len(), 2, "{:?}", items.iter().map(|i| &i.name).collect::<Vec<_>>());
        let texts: std::collections::BTreeSet<String> = items.iter().map(|i| fs::read_to_string(root.join(DIR).join(&i.name)).unwrap()).collect();
        assert_eq!(texts.into_iter().collect::<Vec<_>>(), ["# First\n", "# Second\n"]);
        // Restored onto a name a newer document has taken: beside it.
        fs::write(root.join("b.md"), "# Written since\n").unwrap();
        let restored = restore(&root, &items[0].name).unwrap();
        assert_ne!(restored, "b.md");
        assert_eq!(fs::read_to_string(root.join("b.md")).unwrap(), "# Written since\n");
        assert!(root.join(&restored).exists());
        // Emptying the trash takes what is in it, and nothing else.
        empty(&root).unwrap();
        assert!(list(&root).is_empty());
        assert_eq!(fs::read_to_string(root.join("b.md")).unwrap(), "# Written since\n");
        assert!(root.join(&restored).exists());
        fs::remove_dir_all(&root).unwrap();
    }
}
