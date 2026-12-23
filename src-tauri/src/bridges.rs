//! Folders that sync with somewhere that isn't git, through an add-on
//! (Confluence, say). The folder is a place (places.rs) whose remote is a
//! git repository on this computer, `.simplesaurus/bridges/<id>.git`; the
//! add-on carries changes between that and the other side. So merging,
//! suggestions and the conflict editor are sync.rs's, as for any location.
//!
//! The add-on never touches the library or the repository. The window asks
//! it for what changed there (`location/pull`), hands that to [`pulled`],
//! syncs the folder, takes [`changes`] to the add-on (`location/push`), and
//! records what it says went out with [`sent`] (src/addons/locations.ts).
//!
//! The repository holds three versions of the folder:
//! - `main`: what the folder syncs with;
//! - `sent`: each document as it was when the two sides last agreed;
//! - `shown`: the same moment, as the other side has it. It differs from
//!   `sent` where that side can't hold something (a figure's details), and
//!   its later changes are merged into `sent` by comparing with `shown`, so
//!   what it can't hold isn't lost.

use crate::history::{Hist, DIR};
use crate::library::write_private;
use crate::merge::{merge3, merge3_ours};
use crate::places::{self, Place};
use crate::sync::{blob, safe_path, set_remote_at};
use git2::build::TreeUpdateBuilder;
use git2::{DiffFindOptions, FileMode, Oid, Repository, RepositoryInitOptions, Signature};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};

const DIRS: &str = "bridges";
const MAIN: &str = "refs/heads/main";
const SENT: &str = "refs/bridge/sent";
const SHOWN: &str = "refs/bridge/shown";

/// What a folder is connected to. Never holds a secret.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Bridge {
    /// The place's id.
    #[serde(default)]
    pub id: String,
    /// The add-on, and which of its kinds of location.
    pub addon: String,
    pub location: String,
    /// What it is called in lists: "Confluence: Engineering".
    pub title: String,
    /// The add-on's own details of it.
    #[serde(default)]
    pub config: Value,
}

/// A document as the other side has it now (`text` None: deleted there).
#[derive(Debug, Clone, Deserialize)]
pub struct Pulled {
    pub path: String,
    pub text: Option<String>,
}

/// A document changed here since the two sides agreed.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Change {
    pub path: String,
    /// Its path then, if it had another.
    pub from: Option<String>,
    /// None: deleted here.
    pub text: Option<String>,
    /// Its text then; None: it is new.
    pub was: Option<String>,
}

/// A change the other side has taken.
#[derive(Debug, Clone, Deserialize)]
pub struct Sent {
    pub path: String,
    pub from: Option<String>,
    /// The document as it was handed over.
    pub text: Option<String>,
    /// How the other side shows it.
    pub shown: Option<String>,
}

fn e(e: impl std::fmt::Display) -> String {
    e.to_string()
}

fn dir(root: &Path) -> PathBuf {
    root.join(DIR).join(DIRS)
}
fn git_dir(root: &Path, id: &str) -> PathBuf {
    dir(root).join(format!("{id}.git"))
}
fn file(root: &Path, id: &str) -> PathBuf {
    dir(root).join(format!("{id}.json"))
}

/// What `place` is connected to, if it goes through an add-on.
pub fn of(root: &Path, place: &Place) -> Option<Bridge> {
    let mut b: Bridge = serde_json::from_str(&fs::read_to_string(file(root, &place.id)).ok()?).ok()?;
    b.id.clone_from(&place.id);
    Some(b)
}

/// The folder with this id, and what it is connected to.
fn find(root: &Path, id: &str) -> Result<(Place, Bridge), String> {
    places::all(root).into_iter().find(|p| p.id == id).and_then(|p| of(root, &p).map(|b| (p, b))).ok_or_else(|| "That folder isn't connected any more.".into())
}

/// Connect a new or empty folder. (Not one with documents: they would all
/// be sent to the other side.)
pub fn add(root: &Path, folder: &str, mut bridge: Bridge) -> Result<Bridge, String> {
    let folder = folder.trim_matches('/');
    let at = root.join(folder);
    if at.is_dir() && fs::read_dir(&at).map_err(e)?.flatten().any(|f| !f.file_name().to_string_lossy().starts_with('.')) {
        return Err(format!("“{folder}” has documents in it. Choose a new name, or an empty folder."));
    }
    if places::at(root, folder).is_some() {
        return Err(format!("“{folder}” already has a sync location."));
    }
    // The address needs the place's id, which `set` makes.
    let place = places::set(root, folder, &dir(root).join("new").to_string_lossy())?;
    let made = (|| {
        let gd = git_dir(root, &place.id);
        fs::create_dir_all(&gd).map_err(e)?;
        Repository::init_opts(&gd, RepositoryInitOptions::new().bare(true).initial_head("main")).map_err(e)?;
        bridge.id.clone_from(&place.id);
        write_private(&file(root, &place.id), serde_json::to_string_pretty(&bridge).map_err(e)?)?;
        point(root, &place)
    })();
    if let Err(why) = made {
        let _ = remove(root, &place);
        return Err(why);
    }
    Ok(bridge)
}

/// Point the folder's history at its repository here: the library may have
/// been moved since. Nothing for a folder that doesn't go through an add-on.
pub fn point(root: &Path, place: &Place) -> Result<(), String> {
    if !file(root, &place.id).is_file() {
        return Ok(());
    }
    let here = git_dir(root, &place.id).to_string_lossy().into_owned();
    if places::url(root, place) == here {
        return Ok(());
    }
    set_remote_at(&Hist::place(root, place), &here)
}

/// Disconnect: the documents stay, on both sides.
pub fn remove(root: &Path, place: &Place) -> Result<(), String> {
    places::remove(root, &place.folder)?;
    let _ = fs::remove_file(file(root, &place.id));
    let _ = fs::remove_dir_all(git_dir(root, &place.id));
    Ok(())
}

fn open(root: &Path, id: &str) -> Result<Repository, String> {
    find(root, id)?;
    Repository::open_bare(git_dir(root, id)).map_err(e)
}

fn tree_at<'r>(repo: &'r Repository, name: &str) -> Result<git2::Tree<'r>, String> {
    match repo.find_reference(name) {
        Ok(r) => r.peel_to_tree().map_err(e),
        Err(_) => repo.find_tree(repo.treebuilder(None).and_then(|b| b.write()).map_err(e)?).map_err(e),
    }
}

fn text_in(repo: &Repository, tree: &git2::Tree, path: &str) -> Option<String> {
    blob(repo, tree, path).map(|b| String::from_utf8_lossy(&b).into_owned())
}

/// A version with some documents changed (None: taken out).
fn with(repo: &Repository, tree: &git2::Tree, edits: &[(String, Option<String>)]) -> Result<Oid, String> {
    let mut b = TreeUpdateBuilder::new();
    let mut any = false;
    for (path, text) in edits {
        match text {
            Some(t) => {
                b.upsert(path.as_str(), repo.blob(t.as_bytes()).map_err(e)?, FileMode::Blob);
                any = true;
            }
            None if tree.get_path(Path::new(path)).is_ok() => {
                b.remove(path.as_str());
                any = true;
            }
            None => {}
        }
    }
    if any { b.create_updated(repo, tree).map_err(e) } else { Ok(tree.id()) }
}

/// Record a version, unless it is the one already there.
fn commit(repo: &Repository, name: &str, tree: Oid, message: &str) -> Result<(), String> {
    let parent = repo.find_reference(name).ok().and_then(|r| r.peel_to_commit().ok());
    if parent.as_ref().is_some_and(|p| p.tree_id() == tree) {
        return Ok(());
    }
    let tree = repo.find_tree(tree).map_err(e)?;
    if parent.is_none() && tree.is_empty() {
        return Ok(());
    }
    let who = Signature::now("Simplesaurus", "simplesaurus@localhost").map_err(e)?;
    repo.commit(Some(name), &who, &who, message, &tree, &parent.iter().collect::<Vec<_>>()).map_err(e)?;
    Ok(())
}

fn document(path: &str) -> Result<(), String> {
    if safe_path(path) && path.ends_with(".md") { Ok(()) } else { Err(format!("“{path}” isn't a name a document here can have.")) }
}

/// Take in what changed on the other side. The folder has it at its next sync.
pub fn pulled(root: &Path, id: &str, files: &[Pulled]) -> Result<(), String> {
    for f in files {
        document(&f.path)?;
    }
    let repo = open(root, id)?;
    let title = find(root, id)?.1.title;
    let (main, sent, shown) = (tree_at(&repo, MAIN)?, tree_at(&repo, SENT)?, tree_at(&repo, SHOWN)?);
    let (mut to_main, mut to_sent, mut to_shown) = (vec![], vec![], vec![]);
    for f in files {
        let (m, s, was) = (text_in(&repo, &main, &f.path), text_in(&repo, &sent, &f.path), text_in(&repo, &shown, &f.path));
        if f.text == was {
            continue;
        }
        // Their change, made to the document as it is here.
        let theirs = match (&was, &s, &f.text) {
            (Some(was), Some(s), Some(t)) if was != s => Some(merge3(was, s, t).text),
            _ => f.text.clone(),
        };
        // What the folder synced and the other side never took (a push that
        // failed) is merged with it.
        let now = match (&m, &theirs) {
            _ if m == s => theirs.clone(),
            (Some(m), Some(t)) => Some(merge3(s.as_deref().unwrap_or(""), m, t).text),
            (Some(m), None) => Some(m.clone()), // deleted there, edited here: kept
            (None, t) => t.clone(),             // deleted here, edited there: kept
        };
        to_main.push((f.path.clone(), now));
        to_sent.push((f.path.clone(), theirs));
        to_shown.push((f.path.clone(), f.text.clone()));
    }
    let message = format!("Changes from {title}\n");
    // `main` first: stopped after it, the next pull finds the same changes
    // and makes the same versions.
    commit(&repo, MAIN, with(&repo, &main, &to_main)?, &message)?;
    commit(&repo, SENT, with(&repo, &sent, &to_sent)?, &message)?;
    commit(&repo, SHOWN, with(&repo, &shown, &to_shown)?, &message)
}

/// The documents that changed here since the two sides agreed.
pub fn changes(root: &Path, id: &str) -> Result<Vec<Change>, String> {
    let repo = open(root, id)?;
    let (main, sent) = (tree_at(&repo, MAIN)?, tree_at(&repo, SENT)?);
    let mut diff = repo.diff_tree_to_tree(Some(&sent), Some(&main), None).map_err(e)?;
    diff.find_similar(Some(DiffFindOptions::new().renames(true))).map_err(e)?;
    let mut out = Vec::new();
    for d in diff.deltas() {
        let path = |f: git2::DiffFile| f.path().map(|p| p.to_string_lossy().replace('\\', "/"));
        let (Some(old), Some(new)) = (path(d.old_file()), path(d.new_file())) else { continue };
        if !new.ends_with(".md") {
            continue; // attachments stay here
        }
        out.push(match d.status() {
            git2::Delta::Deleted => Change { was: text_in(&repo, &sent, &old), path: old, from: None, text: None },
            _ => Change { text: text_in(&repo, &main, &new), was: text_in(&repo, &sent, &old).filter(|_| d.status() != git2::Delta::Added), from: (old != new).then_some(old), path: new },
        });
    }
    Ok(out)
}

/// A document that differs from what the other side has.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Draft {
    pub folder: String,
    pub bridge: Bridge,
    /// Its path in the folder.
    pub path: String,
    /// The other side doesn't have it yet.
    pub new: bool,
}

/// Whether a document (its path in the library) has changes the other side
/// hasn't, as its file is now: asked after each save, before any sync.
pub fn draft(root: &Path, doc: &str) -> Result<Option<Draft>, String> {
    let Some((place, bridge)) = places::of(root, doc).and_then(|p| of(root, &p).map(|b| (p, b))) else { return Ok(None) };
    let path = doc[place.folder.len() + 1..].to_owned();
    let text = fs::read_to_string(root.join(doc)).map_err(e)?;
    let was = {
        let repo = open(root, &place.id)?;
        let sent = tree_at(&repo, SENT)?;
        text_in(&repo, &sent, &path)
    };
    let new = match was {
        Some(was) if was == text => return Ok(None),
        Some(_) => false,
        // It may have been moved from where the other side has it.
        None => match changes(root, &place.id)?.into_iter().find(|c| c.path == path) {
            Some(c) if c.from.is_some() && c.was.as_deref() == Some(text.as_str()) => return Ok(None),
            Some(c) => c.from.is_none(),
            None => true,
        },
    };
    Ok(Some(Draft { folder: place.folder, bridge, path, new }))
}

/// A changed document as it goes to the other side. `was` and `text` are
/// the document then and now, both written the way that side needs; what
/// differs between them is put into what that side shows. So where only the
/// writing would change something (a "$" taken for maths), it stays as it is.
pub fn outgoing(root: &Path, id: &str, path: &str, was: &str, text: &str) -> Result<String, String> {
    let repo = open(root, id)?;
    let shown = tree_at(&repo, SHOWN)?;
    Ok(text_in(&repo, &shown, path).map_or_else(|| text.to_owned(), |s| merge3_ours(was, text, &s)))
}

/// Record what the other side took. A document changed here meanwhile is
/// still a change: `sent` is the text that was handed over.
pub fn sent(root: &Path, id: &str, files: &[Sent]) -> Result<(), String> {
    let repo = open(root, id)?;
    let title = find(root, id)?.1.title;
    let edits = |text: fn(&Sent) -> Option<String>| -> Vec<(String, Option<String>)> {
        // The old names go first: one document may take another's.
        let gone = files.iter().filter_map(|f| f.from.clone()).filter(|p| !files.iter().any(|f| f.path == *p)).map(|p| (p, None));
        gone.chain(files.iter().map(|f| (f.path.clone(), text(f)))).collect()
    };
    for f in files {
        document(&f.path)?;
    }
    let message = format!("Sent to {title}\n");
    let (sent, shown) = (tree_at(&repo, SENT)?, tree_at(&repo, SHOWN)?);
    commit(&repo, SHOWN, with(&repo, &shown, &edits(|f| f.shown.clone().or_else(|| f.text.clone())))?, &message)?;
    commit(&repo, SENT, with(&repo, &sent, &edits(|f| f.text.clone()))?, &message)
}

/// Secrets (an API token), by location: in the computer's keychain, or
/// where there is none, a file beside the settings only this user can read.
/// Never in the library, which syncs.
pub mod secrets {
    use super::*;

    fn fallback() -> Result<PathBuf, String> {
        Ok(dirs::config_dir().ok_or("No configuration directory")?.join("simplesaurus/location-secrets.json"))
    }
    #[cfg(not(test))]
    fn entry(id: &str) -> Option<keyring::Entry> {
        keyring::Entry::new("Simplesaurus", &format!("sync location {id}")).ok()
    }
    /// Tests never touch the computer's keychain.
    #[cfg(test)]
    fn entry(_: &str) -> Option<keyring::Entry> {
        None
    }
    fn read(at: &Path) -> serde_json::Map<String, Value> {
        fs::read_to_string(at).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_default()
    }

    pub fn get(id: &str) -> Value {
        get_at(id, fallback().ok().as_deref())
    }
    pub fn set(id: &str, v: &Value) -> Result<(), String> {
        set_at(id, v, &fallback()?)
    }
    pub fn delete(id: &str) {
        if let Some(k) = entry(id) {
            let _ = k.delete_credential();
        }
        if let Ok(at) = fallback() {
            let _ = forget(id, &at);
        }
    }

    pub(super) fn get_at(id: &str, at: Option<&Path>) -> Value {
        let kept = entry(id).and_then(|k| k.get_password().ok()).and_then(|t| serde_json::from_str(&t).ok());
        kept.or_else(|| at.and_then(|f| read(f).remove(id))).unwrap_or_else(|| serde_json::json!({}))
    }
    pub(super) fn set_at(id: &str, v: &Value, at: &Path) -> Result<(), String> {
        let text = v.to_string();
        // Read back: a store that can't give it again doesn't hold it.
        if entry(id).is_some_and(|k| k.set_password(&text).is_ok() && k.get_password().is_ok_and(|t| t == text)) {
            return forget(id, at);
        }
        let mut all = read(at);
        all.insert(id.to_owned(), v.clone());
        write_private(at, Value::Object(all).to_string())
    }
    fn forget(id: &str, at: &Path) -> Result<(), String> {
        let mut all = read(at);
        if all.remove(id).is_none() {
            return Ok(());
        }
        write_private(at, Value::Object(all).to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sync::sync_at;

    fn lib(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("simplesaurus-bridges-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }
    fn wiki(root: &Path) -> Bridge {
        add(root, "Wiki", Bridge { id: String::new(), addon: "confluence".into(), location: "space".into(), title: "Confluence: Eng".into(), config: serde_json::json!({ "space": "ENG" }) }).unwrap()
    }
    fn sync(root: &Path) -> crate::sync::Outcome {
        let p = places::at(root, "Wiki").unwrap();
        point(root, &p).unwrap();
        sync_at(&Hist::place(root, &p), "A", None).unwrap()
    }
    fn pull(root: &Path, id: &str, path: &str, text: Option<&str>) {
        pulled(root, id, &[Pulled { path: path.into(), text: text.map(Into::into) }]).unwrap();
    }
    fn take(root: &Path, id: &str, c: &Change, shown: Option<&str>) {
        sent(root, id, &[Sent { path: c.path.clone(), from: c.from.clone(), text: c.text.clone(), shown: shown.map(Into::into).or(c.text.clone()) }]).unwrap();
    }
    fn read(root: &Path, path: &str) -> String {
        fs::read_to_string(root.join("Wiki").join(path)).unwrap()
    }

    #[test]
    fn pages_come_in_and_edits_go_out_once() {
        let root = lib("both");
        let b = wiki(&root);
        assert_eq!(of(&root, &places::at(&root, "Wiki").unwrap()), Some(b.clone()));
        pull(&root, &b.id, "Plan.md", Some("# Plan\n\nOne.\n\nTwo.\n"));
        assert_eq!(sync(&root).result, "pulled");
        assert_eq!(changes(&root, &b.id).unwrap(), vec![]);
        fs::write(root.join("Wiki/Plan.md"), "# Plan\n\nOne!\n\nTwo.\n").unwrap();
        assert_eq!(sync(&root).result, "pushed");
        let c = changes(&root, &b.id).unwrap();
        assert_eq!(c, vec![Change { path: "Plan.md".into(), from: None, text: Some("# Plan\n\nOne!\n\nTwo.\n".into()), was: Some("# Plan\n\nOne.\n\nTwo.\n".into()) }]);
        take(&root, &b.id, &c[0], None);
        assert_eq!(changes(&root, &b.id).unwrap(), vec![]);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_change_there_joins_one_here_that_was_never_sent() {
        let root = lib("unsent");
        let b = wiki(&root);
        pull(&root, &b.id, "Plan.md", Some("# Plan\n\nOne.\n\nTwo.\n"));
        sync(&root);
        fs::write(root.join("Wiki/Plan.md"), "# Plan\n\nOne!\n\nTwo.\n").unwrap();
        sync(&root);
        pull(&root, &b.id, "Plan.md", Some("# Plan\n\nOne.\n\nTwo?\n"));
        sync(&root);
        assert_eq!(read(&root, "Plan.md"), "# Plan\n\nOne!\n\nTwo?\n");
        assert_eq!(changes(&root, &b.id).unwrap().len(), 1, "One! is still to send");
        // Deleted there: kept, because of the edit here.
        pull(&root, &b.id, "Plan.md", None);
        sync(&root);
        assert_eq!(read(&root, "Plan.md"), "# Plan\n\nOne!\n\nTwo?\n");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn what_the_other_side_cant_hold_stays_in_the_document() {
        let root = lib("shown");
        let b = wiki(&root);
        fs::write(root.join("Wiki/A.md"), "# A\n\nText[^x].\n\n[^x]: Source\n").unwrap();
        sync(&root);
        let c = changes(&root, &b.id).unwrap();
        take(&root, &b.id, &c[0], Some("# A\n\nText [1].\n\n1. Source\n"));
        // Read back as it was shown: no change.
        pull(&root, &b.id, "A.md", Some("# A\n\nText [1].\n\n1. Source\n"));
        assert_eq!(sync(&root).result, "up to date");
        pull(&root, &b.id, "A.md", Some("# A, new\n\nText [1].\n\n1. Source\n"));
        sync(&root);
        assert_eq!(read(&root, "A.md"), "# A, new\n\nText[^x].\n\n[^x]: Source\n");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn only_what_was_edited_goes_out() {
        let root = lib("outgoing");
        let b = wiki(&root);
        pull(&root, &b.id, "A.md", Some("From $5 to $6.\n\nTwo.\n\n$x$ is\n"));
        // Written for the other side, "$…$" becomes code.
        let out = outgoing(&root, &b.id, "A.md", "From `5 to `6.\n\nTwo.\n\n`x` is\n", "From `5 to `6.\n\nThree.\n\n`x` was\n").unwrap();
        assert_eq!(out, "From $5 to $6.\n\nThree.\n\n`x` was\n");
        assert_eq!(outgoing(&root, &b.id, "New.md", "", "n\n").unwrap(), "n\n");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_renamed_document_is_the_same_one_and_a_deleted_one_is_said() {
        let root = lib("rename");
        let b = wiki(&root);
        let text = "# Plan\n\nA paragraph long enough to know it by.\n\nAnd another one.\n";
        pull(&root, &b.id, "Plan.md", Some(text));
        sync(&root);
        fs::rename(root.join("Wiki/Plan.md"), root.join("Wiki/The plan.md")).unwrap();
        sync(&root);
        let c = changes(&root, &b.id).unwrap();
        assert_eq!(c, vec![Change { path: "The plan.md".into(), from: Some("Plan.md".into()), text: Some(text.into()), was: Some(text.into()) }]);
        take(&root, &b.id, &c[0], None);
        assert_eq!(changes(&root, &b.id).unwrap(), vec![]);
        fs::remove_file(root.join("Wiki/The plan.md")).unwrap();
        sync(&root);
        assert_eq!(changes(&root, &b.id).unwrap(), vec![Change { path: "The plan.md".into(), from: None, text: None, was: Some(text.into()) }]);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_draft_is_what_the_other_side_hasnt_got() {
        let root = lib("draft");
        let b = wiki(&root);
        let text = "# Plan\n\nA paragraph long enough to know it by.\n\nAnd another one.\n";
        pull(&root, &b.id, "Plan.md", Some(text));
        sync(&root);
        let is = |doc: &str| draft(&root, doc).unwrap().map(|d| (d.path, d.new));
        assert_eq!(is("Wiki/Plan.md"), None);
        // Said from the file, before any sync.
        fs::write(root.join("Wiki/Plan.md"), format!("{text}\nMore.\n")).unwrap();
        fs::write(root.join("Wiki/New.md"), "n\n").unwrap();
        fs::write(root.join("Other.md"), "o\n").unwrap();
        assert_eq!(is("Wiki/Plan.md"), Some(("Plan.md".into(), false)));
        assert_eq!(is("Wiki/New.md"), Some(("New.md".into(), true)));
        assert_eq!(is("Other.md"), None);
        // Put back as it was, and moved: nothing to publish. Then edited there.
        fs::write(root.join("Wiki/Plan.md"), text).unwrap();
        assert_eq!(is("Wiki/Plan.md"), None);
        fs::rename(root.join("Wiki/Plan.md"), root.join("Wiki/Moved.md")).unwrap();
        sync(&root);
        assert_eq!(is("Wiki/Moved.md"), None);
        fs::write(root.join("Wiki/Moved.md"), format!("{text}\nMore.\n")).unwrap();
        assert_eq!(is("Wiki/Moved.md"), Some(("Moved.md".into(), false)));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_moved_library_still_syncs_and_a_full_folder_or_odd_name_is_refused() {
        let root = lib("move");
        fs::create_dir_all(root.join("Full")).unwrap();
        fs::write(root.join("Full/a.md"), "a").unwrap();
        let b = wiki(&root);
        assert!(add(&root, "Full", b.clone()).unwrap_err().contains("has documents"));
        assert!(add(&root, "Wiki", b.clone()).is_err());
        for path in ["../a.md", ".simplesaurus/a.md", "a.txt", "/a.md", ""] {
            assert!(pulled(&root, &b.id, &[Pulled { path: path.into(), text: Some("x".into()) }]).is_err(), "{path}");
        }
        pull(&root, &b.id, "A.md", Some("a\n"));
        let to = lib("moved");
        fs::remove_dir_all(&to).unwrap();
        fs::rename(&root, &to).unwrap();
        assert_eq!(sync(&to).result, "pulled");
        remove(&to, &places::at(&to, "Wiki").unwrap()).unwrap();
        assert_eq!(read(&to, "A.md"), "a\n");
        assert!(changes(&to, &b.id).is_err());
        fs::remove_dir_all(to).unwrap();
    }

    #[test]
    fn a_secret_with_no_keychain_is_in_a_file_of_its_own() {
        let dir = lib("secrets");
        let at = dir.join("s.json");
        secrets::set_at("one", &serde_json::json!({ "token": "t" }), &at).unwrap();
        secrets::set_at("two", &serde_json::json!({ "token": "u" }), &at).unwrap();
        assert_eq!(secrets::get_at("one", Some(&at))["token"], "t");
        assert_eq!(secrets::get_at("none", Some(&at)), serde_json::json!({}));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&at).unwrap().permissions().mode() & 0o777, 0o600);
        }
        fs::remove_dir_all(dir).unwrap();
    }
}
