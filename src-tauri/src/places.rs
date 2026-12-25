//! Folders that sync with a git location of their own: a work folder with
//! the company's repository, the rest of the library with a personal one.
//!
//! Such a folder holds a hidden file, `.sync-here`, with an id. Its history
//! is `.simplesaurus/places/<id>.git`, whose remote is the location; the
//! library's own history leaves the folder out (history.rs), so its
//! documents never reach the library's remote. The mark is in the folder,
//! so a rename or a move, in Simplesaurus or the file manager, changes
//! nothing: a list of folder names would send a renamed folder's documents
//! to the library's remote.
//!
//! One folder is in one place: a folder with a location can't be inside
//! another one, nor in the organisation's folder. What has cloud sync
//! disabled inside it (kept.rs) stays out, as anywhere else.

use crate::history::{org_folder, Hist, DIR};
use serde::Serialize;
use std::fs;
use std::path::Path;

pub const MARK: &str = ".sync-here";
const DIRS: &str = "places";

/// A folder with a sync location of its own.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Place {
    /// Its path in the library, with no "/" at either end.
    pub folder: String,
    pub id: String,
}

impl Place {
    pub fn git_dir(&self, root: &Path) -> std::path::PathBuf {
        root.join(DIR).join(DIRS).join(format!("{}.git", self.id))
    }
}

fn id_in(dir: &Path) -> Option<String> {
    let text = fs::read_to_string(dir.join(MARK)).ok()?;
    let id = text.lines().next().unwrap_or("").trim();
    (!id.is_empty() && id.len() <= 40 && id.chars().all(|c| c.is_ascii_alphanumeric())).then(|| id.to_owned())
}

/// Every folder in the library with a location of its own, by path. Two
/// folders with one id (a folder copied in the file manager): the first by
/// path has it, and the copy syncs with the library.
pub fn all(root: &Path) -> Vec<Place> {
    let mut found = Vec::new();
    walk(root, "", 0, org_folder(root).as_deref(), &mut found);
    found.sort_by(|a: &Place, b: &Place| a.folder.cmp(&b.folder));
    let mut seen = std::collections::HashSet::new();
    found.retain(|p| seen.insert(p.id.clone()));
    found
}

fn walk(dir: &Path, prefix: &str, depth: usize, org: Option<&str>, found: &mut Vec<Place>) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let Ok(name) = entry.file_name().into_string() else { continue };
        if name.starts_with('.') || !entry.file_type().is_ok_and(|t| t.is_dir()) {
            continue;
        }
        if prefix.is_empty() && org == Some(name.as_str()) {
            continue;
        }
        let path = entry.path();
        match id_in(&path) {
            Some(id) => found.push(Place { folder: format!("{prefix}{name}"), id }),
            None if depth < 8 => walk(&path, &format!("{prefix}{name}/"), depth + 1, org, found),
            None => {}
        }
    }
}

/// The place a library path is in, if any.
pub fn of(root: &Path, path: &str) -> Option<Place> {
    all(root).into_iter().find(|p| path.starts_with(&format!("{}/", p.folder)))
}

/// The place that is this folder.
pub fn at(root: &Path, folder: &str) -> Option<Place> {
    let folder = folder.trim_matches('/');
    all(root).into_iter().find(|p| p.folder == folder)
}

/// A location's address, checked: nothing git would read as an option or
/// as a command to run.
pub fn checked(url: &str) -> Result<&str, String> {
    let url = url.trim();
    if url.starts_with('-') || url.contains("::") || url.chars().any(char::is_control) {
        return Err("That isn't an address git can sync with.".into());
    }
    Ok(url)
}

/// An address as it is compared: "…/notes.git/" and "…/notes" are one
/// location.
pub fn bare(url: &str) -> &str {
    let url = url.trim().trim_end_matches('/');
    url.strip_suffix(".git").unwrap_or(url)
}

pub fn origin(git_dir: &Path) -> String {
    git2::Repository::open_bare(git_dir).ok().and_then(|r| r.find_remote("origin").ok().and_then(|o| o.url().ok().map(str::to_owned))).unwrap_or_default()
}

/// What already syncs with this address, in words: the library, or a
/// folder other than `but`.
pub fn holder(root: &Path, url: &str, but: Option<&str>) -> Option<String> {
    let url = bare(url);
    if url.is_empty() {
        return None;
    }
    if but.is_some() && bare(&origin(&Hist::library(root).git_dir)) == url {
        return Some("The library".into());
    }
    all(root).into_iter().find(|p| Some(p.folder.as_str()) != but && bare(&origin(&p.git_dir(root))) == url).map(|p| format!("The folder “{}”", p.folder))
}

/// Give a folder a location of its own (made if it isn't there: a folder
/// to bring in from the location), or change it.
pub fn set(root: &Path, folder: &str, url: &str) -> Result<Place, String> {
    let folder = folder.trim_matches('/');
    let url = checked(url)?;
    if url.is_empty() {
        return Err("Give the address of a git location.".into());
    }
    if folder.is_empty() || !crate::library::valid_folder(folder) {
        return Err("That isn't a folder in the library.".into());
    }
    if org_folder(root).is_some_and(|f| folder == f || folder.starts_with(&format!("{f}/"))) {
        return Err("The organisation's folder syncs with its server.".into());
    }
    let places = all(root);
    if let Some(what) = holder(root, url, Some(folder)) {
        return Err(format!("{what} already syncs with that address. Two folders can't share a location: each would be written into the other."));
    }
    let place = match places.iter().find(|p| p.folder == folder) {
        Some(p) => p.clone(),
        None => {
            if let Some(p) = places.iter().find(|p| folder.starts_with(&format!("{}/", p.folder))) {
                return Err(format!("The folder “{}” it is in has a sync location of its own: a folder inside it syncs there too.", p.folder));
            }
            if let Some(p) = places.iter().find(|p| p.folder.starts_with(&format!("{folder}/"))) {
                return Err(format!("The folder “{}” inside it has a sync location of its own. Remove that one first.", p.folder));
            }
            let dir = root.join(folder);
            fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
            let id = format!("{:032x}", rand_id());
            fs::write(dir.join(MARK), format!("{id}\nSimplesaurus syncs this folder with a git location of its own.\n")).map_err(|e| e.to_string())?;
            Place { folder: folder.to_owned(), id }
        }
    };
    crate::sync::set_remote_at(&Hist::place(root, &place), url)?;
    Ok(place)
}

/// The folder syncs with the rest of the library again. Its own history
/// stays on this computer; its location is left as it is.
pub fn remove(root: &Path, folder: &str) -> Result<(), String> {
    let Some(place) = at(root, folder) else { return Ok(()) };
    fs::remove_file(root.join(&place.folder).join(MARK)).map_err(|e| e.to_string())?;
    let _ = crate::sync::set_remote_at(&Hist::place(root, &place), "");
    Ok(())
}

/// A place's address ("" when it has none yet).
pub fn url(root: &Path, place: &Place) -> String {
    origin(&place.git_dir(root))
}

fn rand_id() -> u128 {
    use std::hash::{BuildHasher, Hasher};
    let part = || std::collections::hash_map::RandomState::new().build_hasher().finish() as u128;
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_nanos());
    (part() << 64 | part()) ^ now
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn lib(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("simplesaurus-places-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn a_folder_keeps_its_location_when_renamed_and_places_dont_nest() {
        let root = lib("rename");
        fs::create_dir_all(root.join("Work/2026")).unwrap();
        let p = set(&root, "Work", "/tmp/somewhere.git").unwrap();
        assert_eq!(all(&root), vec![p.clone()]);
        assert_eq!(url(&root, &p), "/tmp/somewhere.git");
        assert_eq!(of(&root, "Work/2026/a.md"), Some(p.clone()));
        assert_eq!(of(&root, "Workshop/a.md"), None);
        // Inside it, or around it: one folder, one place.
        assert!(set(&root, "Work/2026", "/tmp/else.git").is_err());
        fs::create_dir_all(root.join("Outer/Inner")).unwrap();
        set(&root, "Outer/Inner", "/tmp/inner.git").unwrap();
        assert!(set(&root, "Outer", "/tmp/outer.git").is_err());
        // Renamed in the file manager: the same place, the same address.
        fs::rename(root.join("Work"), root.join("Job")).unwrap();
        let renamed = at(&root, "Job").unwrap();
        assert_eq!((renamed.id.as_str(), url(&root, &renamed).as_str()), (p.id.as_str(), "/tmp/somewhere.git"));
        // A new address for it; then none.
        set(&root, "Job", "/tmp/moved.git").unwrap();
        assert_eq!(url(&root, &renamed), "/tmp/moved.git");
        // An address something else syncs with is refused, however written.
        crate::sync::set_remote(&root, "/tmp/library.git").unwrap();
        fs::create_dir_all(root.join("Side")).unwrap();
        for taken in ["/tmp/library.git", "/tmp/library", "/tmp/moved.git/", "/tmp/inner"] {
            assert!(set(&root, "Side", taken).is_err(), "{taken}");
        }
        assert_eq!(at(&root, "Side"), None);
        assert!(crate::sync::set_remote(&root, "/tmp/moved").unwrap_err().contains("“Job”"));
        set(&root, "Job", "/tmp/moved.git").unwrap();
        remove(&root, "Job").unwrap();
        assert_eq!(at(&root, "Job"), None);
        assert!(root.join("Job/2026").is_dir());
    }

    #[test]
    fn an_address_git_would_run_is_refused() {
        let root = lib("address");
        for bad in ["--upload-pack=touch /tmp/x", "ext::sh -c 'touch /tmp/x'", ""] {
            assert!(set(&root, "Work", bad).is_err(), "{bad}");
        }
        assert!(all(&root).is_empty());
    }
}
