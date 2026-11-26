//! Version history: a git repository kept beside the library.
//!
//! The library stays a plain folder of Markdown files. Its history is a git
//! repository whose data lives in `.simplesaurus/history.git` (not `.git`, so
//! it never clashes with a library that is itself inside someone's own git
//! repository), with the library as its working folder.
//!
//! Simplesaurus commits by itself: after the library has been quiet for a
//! little while, when a document is closed, and before the app quits. A
//! commit's message names what changed ("Edited Caching notes", "Moved
//! January report to 2026"). Changes made by the `simplesaurus` command (an
//! agent) are marked as such: the command lists the files it wrote in
//! `.simplesaurus/agent-writes`.
//!
//! Left out of history: the trash, Simplesaurus's own hidden files, and
//! anything else hidden.
//!
//! The organisation's shared folder (a Simplesaurus Server) has a history
//! of its own, `.simplesaurus/org.git` with that folder as its working
//! folder, which all the organisation's members sync with; the library's
//! history leaves the folder out. [`Hist`] says which one.

use git2::{DiffFindOptions, DiffOptions, IndexAddOption, Oid, Repository, RepositoryInitOptions, Signature, Sort};
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use crate::lock;
use std::sync::Mutex;
use std::time::{Duration, Instant};

pub const DIR: &str = ".simplesaurus";
const GIT_DIR: &str = "history.git";
pub const AGENT_WRITES: &str = "agent-writes";

/// What git leaves out: everything hidden, and the trash.
const EXCLUDE: &str = "# Simplesaurus: not part of the library's history\n.*\n!.attachments/\n.trash/\n";
/// Where the name of the organisation's folder is kept, once the app knows it.
const ORG_FOLDER: &str = "org";

/// The organisation's shared folder in this library, if there is one.
pub fn org_folder(root: &Path) -> Option<String> {
    fs::read_to_string(root.join(DIR).join(ORG_FOLDER)).ok().map(|t| t.trim().to_owned()).filter(|t| !t.is_empty())
}

/// Record the organisation's folder (`None`: no organisation).
pub fn set_org_folder(root: &Path, folder: Option<&str>) -> Result<(), String> {
    let file = root.join(DIR).join(ORG_FOLDER);
    match folder {
        Some(f) => {
            fs::create_dir_all(root.join(DIR)).map_err(|e| e.to_string())?;
            fs::write(file, f).map_err(|e| e.to_string())
        }
        None => {
            let _ = fs::remove_file(file);
            Ok(())
        }
    }
}

/// A history: a git repository whose data is in `git_dir`, for the files in
/// `work`, leaving out what `exclude` lists.
#[derive(Clone, Debug)]
pub struct Hist {
    pub work: PathBuf,
    pub git_dir: PathBuf,
    exclude: String,
    /// The library folder, and what a path in this history has in front of
    /// it there ("" for the library's own; "Acme/" for the organisation's).
    pub root: PathBuf,
    pub prefix: String,
}

impl Hist {
    /// The library's, which leaves out the organisation's folder.
    pub fn library(root: &Path) -> Hist {
        let mut exclude = EXCLUDE.to_owned();
        if let Some(f) = org_folder(root) {
            exclude.push_str(&format!("/{f}/\n"));
        }
        Hist { work: root.to_path_buf(), git_dir: root.join(DIR).join(GIT_DIR), exclude, root: root.to_path_buf(), prefix: String::new() }
    }

    /// The organisation's shared folder's, if the library has one.
    pub fn org(root: &Path) -> Option<Hist> {
        let f = org_folder(root)?;
        Some(Hist { work: root.join(&f), git_dir: root.join(DIR).join("org.git"), exclude: EXCLUDE.to_owned(), root: root.to_path_buf(), prefix: format!("{f}/") })
    }
}

/// The history a library path belongs to, and the path within it: a
/// document in the organisation's folder is in that folder's history.
pub fn for_path(root: &Path, path: &str) -> (Hist, String) {
    if let (Some(f), Some(org)) = (org_folder(root), Hist::org(root)) {
        if let Some(rest) = path.strip_prefix(&format!("{f}/")) {
            return (org, rest.to_owned());
        }
    }
    (Hist::library(root), path.to_owned())
}

/// A history's repository, made on first use.
pub fn open_at(h: &Hist) -> Result<Repository, String> {
    let (gd, root) = (&h.git_dir, &h.work);
    fs::create_dir_all(root).map_err(|e| e.to_string())?;
    let repo = if gd.join("HEAD").exists() {
        Repository::open_bare(&gd).map_err(|e| e.to_string())?
    } else {
        fs::create_dir_all(gd).map_err(|e| e.to_string())?;
        let mut opts = RepositoryInitOptions::new();
        opts.bare(false).no_dotgit_dir(true).workdir_path(root).initial_head("main");
        Repository::init_opts(gd, &opts).map_err(|e| e.to_string())?
    };
    // Kept up to date (a library made before a change to the list, or one
    // that has just joined an organisation).
    let exclude = gd.join("info").join("exclude");
    if fs::read_to_string(&exclude).ok().as_deref() != Some(h.exclude.as_str()) {
        fs::create_dir_all(gd.join("info")).map_err(|e| e.to_string())?;
        fs::write(&exclude, &h.exclude).map_err(|e| e.to_string())?;
    }
    repo.set_workdir(root, false).map_err(|e| e.to_string())?;
    Ok(repo)
}

/// How many files a version holds.
fn file_count(tree: &git2::Tree) -> usize {
    let mut n = 0;
    let _ = tree.walk(git2::TreeWalkMode::PreOrder, |_, e| {
        n += usize::from(e.kind() == Some(git2::ObjectType::Blob));
        git2::TreeWalkResult::Ok
    });
    n
}

/// A document's title from its text (its first heading), for messages.
fn title(root: &Path, path: &str) -> String {
    fs::read_to_string(root.join(path)).ok().and_then(|t| crate::library::title_of(&t)).unwrap_or_else(|| path.rsplit('/').next().unwrap_or(path).trim_end_matches(".md").to_owned())
}

fn old_title(repo: &Repository, tree: &git2::Tree, path: &str) -> String {
    tree.get_path(Path::new(path))
        .ok()
        .and_then(|e| repo.find_blob(e.id()).ok())
        .and_then(|b| crate::library::title_of(&String::from_utf8_lossy(b.content())))
        .unwrap_or_else(|| path.rsplit('/').next().unwrap_or(path).trim_end_matches(".md").to_owned())
}

fn folder_of(path: &str) -> &str {
    path.rsplit_once('/').map(|(f, _)| f).unwrap_or("")
}

/// Whether the `simplesaurus` command (an agent) wrote document `id` since
/// the last commit: the open document shows the agent editing it.
pub fn agent_wrote(root: &Path, id: &str) -> bool {
    fs::read_to_string(root.join(DIR).join(AGENT_WRITES)).is_ok_and(|t| t.lines().any(|l| l.trim() == id))
}

/// Commit whatever has changed in the library since the last commit.
/// Returns the new commit's id, or None when nothing changed.
pub fn commit(root: &Path, author: &str) -> Result<Option<String>, String> {
    commit_at(&Hist::library(root), author)
}

/// Commit whatever has changed in a history's files since its last commit.
pub fn commit_at(h: &Hist, author: &str) -> Result<Option<String>, String> {
    // The organisation's folder gone from here (renamed, moved or deleted
    // outside the app), or emptied at once: never committed, which would
    // take every document out of everyone's folder at their next sync.
    let missing = || {
        let folder = h.prefix.trim_end_matches('/');
        Err(format!("the organisation's folder “{folder}” is missing from the library; put it back to sync it again"))
    };
    let shared = !h.prefix.is_empty();
    let had = |repo: &Repository| repo.head().ok().and_then(|c| c.peel_to_tree().ok()).map_or(0, |t| file_count(&t));
    if shared && !h.work.is_dir() && h.git_dir.join("HEAD").exists() && Repository::open_bare(&h.git_dir).is_ok_and(|r| had(&r) > 0) {
        return missing();
    }
    let repo = open_at(h)?;
    let root = h.work.as_path();
    let mut index = repo.index().map_err(|e| e.to_string())?;
    // Everything in the library, as it is now (deleted files drop out).
    index.add_all(["*"].iter(), IndexAddOption::DEFAULT, None).map_err(|e| e.to_string())?;
    index.update_all(["*"].iter(), None).map_err(|e| e.to_string())?;
    index.write().map_err(|e| e.to_string())?;
    let tree_id = index.write_tree().map_err(|e| e.to_string())?;
    let tree = repo.find_tree(tree_id).map_err(|e| e.to_string())?;
    let parent = repo.head().ok().and_then(|h| h.peel_to_commit().ok());
    if parent.as_ref().is_some_and(|p| p.tree_id() == tree_id) {
        return Ok(None);
    }
    // An empty library has no history to start (a new computer about to
    // take the library from a remote, say).
    if parent.is_none() && tree.is_empty() {
        return Ok(None);
    }
    // The last document removed from the shared folder is a deletion; all
    // of several at once is the folder gone.
    if shared && tree.is_empty() && had(&repo) > 1 {
        return missing();
    }
    // What changed, for the message.
    let old_tree = parent.as_ref().and_then(|p| p.tree().ok());
    let mut diff = repo.diff_tree_to_tree(old_tree.as_ref(), Some(&tree), None).map_err(|e| e.to_string())?;
    diff.find_similar(Some(DiffFindOptions::new().renames(true))).map_err(|e| e.to_string())?;
    let mut lines = Vec::new();
    for d in diff.deltas() {
        let new = d.new_file().path().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
        let old = d.old_file().path().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
        let line = match d.status() {
            git2::Delta::Added => format!("Created {}", title(root, &new)),
            git2::Delta::Deleted => format!("Deleted {}", old_tree.as_ref().map(|t| old_title(&repo, t, &old)).unwrap_or(old)),
            git2::Delta::Renamed if folder_of(&old) != folder_of(&new) => {
                let to = folder_of(&new);
                format!("Moved {} to {}", title(root, &new), if to.is_empty() { "New".into() } else { to.replace('/', " › ") })
            }
            git2::Delta::Renamed => format!("Renamed {}", title(root, &new)),
            _ => format!("Edited {}", title(root, &new)),
        };
        if !lines.contains(&line) {
            lines.push(line);
        }
    }
    if parent.is_none() {
        lines = vec![format!("Started the history ({} documents)", diff.deltas().len())];
    }
    // Written by the simplesaurus command since the last commit: an agent.
    let agent_file = root.join(DIR).join(AGENT_WRITES);
    let by_agent = fs::read_to_string(&agent_file).map(|t| !t.trim().is_empty()).unwrap_or(false);
    let _ = fs::remove_file(&agent_file);
    let summary = match lines.len() {
        0 => "Changed the library".to_owned(),
        1 => lines[0].clone(),
        n => format!("{} and {} more", lines[0], n - 1),
    };
    let message = format!("{summary}{}\n\n{}\n", if by_agent { " (with an agent)" } else { "" }, lines.join("\n"));
    let name = if author.trim().is_empty() { "Simplesaurus" } else { author.trim() };
    let sig = Signature::now(name, "simplesaurus@localhost").map_err(|e| e.to_string())?;
    let parents: Vec<&git2::Commit> = parent.iter().collect();
    let id = repo.commit(Some("HEAD"), &sig, &sig, &message, &tree, &parents).map_err(|e| e.to_string())?;
    Ok(Some(id.to_string()))
}

#[derive(Serialize, Debug)]
pub struct Version {
    pub id: String,
    /// Milliseconds since 1970.
    pub time: i64,
    pub summary: String,
    pub author: String,
    /// The document's path in that version (it changes when it was renamed).
    pub path: String,
    pub agent: bool,
}

/// The versions of the document now at `path`, newest first, following it
/// back through renames and moves. Only versions where it changed.
pub fn versions(h: &Hist, path: &str, limit: usize) -> Result<Vec<Version>, String> {
    let repo = open_at(h)?;
    let Ok(head) = repo.head().and_then(|h| h.peel_to_commit()) else { return Ok(Vec::new()) };
    let mut walk = repo.revwalk().map_err(|e| e.to_string())?;
    walk.push(head.id()).map_err(|e| e.to_string())?;
    walk.set_sorting(Sort::TIME | Sort::TOPOLOGICAL).map_err(|e| e.to_string())?;
    let mut current = path.to_owned();
    let mut out = Vec::new();
    for oid in walk.flatten() {
        let c = repo.find_commit(oid).map_err(|e| e.to_string())?;
        let tree = c.tree().map_err(|e| e.to_string())?;
        let parent_tree = c.parent(0).ok().and_then(|p| p.tree().ok());
        let mut opts = DiffOptions::new();
        let mut diff = repo.diff_tree_to_tree(parent_tree.as_ref(), Some(&tree), Some(&mut opts)).map_err(|e| e.to_string())?;
        diff.find_similar(Some(DiffFindOptions::new().renames(true))).map_err(|e| e.to_string())?;
        let mut touched = false;
        let mut earlier = None;
        for d in diff.deltas() {
            let new = d.new_file().path().map(|p| p.to_string_lossy().into_owned());
            if new.as_deref() == Some(current.as_str()) {
                touched = true;
                if d.status() == git2::Delta::Renamed {
                    earlier = d.old_file().path().map(|p| p.to_string_lossy().into_owned());
                }
            }
        }
        if touched {
            let msg = c.message().unwrap_or("");
            out.push(Version {
                id: oid.to_string(),
                time: c.time().seconds() * 1000,
                summary: msg.lines().next().unwrap_or("").replace(" (with an agent)", ""),
                author: c.author().name().unwrap_or("").to_owned(),
                path: current.clone(),
                agent: msg.lines().next().unwrap_or("").ends_with("(with an agent)"),
            });
            if out.len() >= limit {
                break;
            }
        }
        if let Some(e) = earlier {
            current = e;
        }
    }
    Ok(out)
}

/// A document's text in one version.
pub fn read(h: &Hist, id: &str, path: &str) -> Result<String, String> {
    let repo = open_at(h)?;
    let c = repo.find_commit(Oid::from_str(id).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    let entry = c.tree().map_err(|e| e.to_string())?.get_path(Path::new(path)).map_err(|_| "That version doesn't have this document.".to_string())?;
    let blob = repo.find_blob(entry.id()).map_err(|e| e.to_string())?;
    Ok(String::from_utf8_lossy(blob.content()).into_owned())
}

/// A version of a document to cite (a document in the organisation's
/// folder): the commit that made it, who made it and when, its title and
/// its text.
#[derive(Serialize, Debug)]
pub struct Pinned {
    pub commit: String,
    pub author: String,
    /// Milliseconds since 1970.
    pub time: i64,
    pub title: String,
    pub text: String,
}

/// The version of the document at `path` to cite: if the file has changes
/// not yet committed, the history is committed first (as the committer
/// would a little later), so the version is one every member can open in
/// the history once it syncs; then the commit that last changed it. The
/// command line does the same with git (cli/org-source.ts).
pub fn pin(h: &Hist, path: &str, author: &str) -> Result<Pinned, String> {
    let now = fs::read(h.work.join(path)).map_err(|_| "That document isn't in the organisation's folder any more.".to_string())?;
    let repo = open_at(h)?;
    let committed = repo
        .head()
        .ok()
        .and_then(|c| c.peel_to_tree().ok())
        .and_then(|t| t.get_path(Path::new(path)).ok())
        .and_then(|e| repo.find_blob(e.id()).ok())
        .map(|b| b.content().to_vec());
    if committed.as_deref() != Some(now.as_slice()) {
        commit_at(h, author)?;
    }
    let v = versions(h, path, 1)?.into_iter().next().ok_or("That document isn't in the organisation's history yet.")?;
    let text = read(h, &v.id, path)?;
    let title = crate::library::title_of(&text).unwrap_or_else(|| path.rsplit('/').next().unwrap_or(path).trim_end_matches(".md").to_owned());
    Ok(Pinned { commit: v.id, author: v.author, time: v.time, title, text })
}

// ------------------------------------------------------------ committer

/// Commits once the library has been quiet for a while (and at least every
/// few minutes while it keeps changing), on a thread of its own.
pub struct Committer {
    state: Mutex<(Option<Instant>, Option<Instant>)>, // (last change, first change since the last commit)
}

pub const QUIET: Duration = Duration::from_secs(60);
pub const AT_LEAST: Duration = Duration::from_secs(600);

impl Committer {
    pub fn new() -> Self {
        Self { state: Mutex::new((None, None)) }
    }

    /// Something in the library changed.
    pub fn touch(&self) {
        let mut s = lock(&self.state);
        let now = Instant::now();
        s.0 = Some(now);
        s.1.get_or_insert(now);
    }

    /// Is a commit due now? (Clears the pending change if so.)
    pub fn due(&self) -> bool {
        let mut s = lock(&self.state);
        let due = match *s {
            (Some(last), Some(first)) => last.elapsed() >= QUIET || first.elapsed() >= AT_LEAST,
            _ => false,
        };
        if due {
            *s = (None, None);
        }
        due
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lib(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("simplesaurus-history-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn agent_writes_are_per_document() {
        let root = lib("agent");
        assert!(!agent_wrote(&root, "a.md"));
        fs::create_dir_all(root.join(DIR)).unwrap();
        fs::write(root.join(DIR).join(AGENT_WRITES), "a.md\nnotes/b.md\n").unwrap();
        assert!(agent_wrote(&root, "a.md") && agent_wrote(&root, "notes/b.md"));
        assert!(!agent_wrote(&root, "b.md"));
    }

    #[test]
    fn commits_changes_and_follows_renames() {
        let root = lib("follow");
        fs::write(root.join("a.md"), "# Caching notes\n\nOne.\n").unwrap();
        fs::create_dir_all(root.join(".trash")).unwrap();
        fs::write(root.join(".trash/old.md"), "# Old\n").unwrap();
        assert!(commit(&root, "Ollie").unwrap().is_some());
        assert!(commit(&root, "Ollie").unwrap().is_none(), "nothing changed");
        fs::write(root.join("a.md"), "# Caching notes\n\nOne. Two.\n").unwrap();
        commit(&root, "Ollie").unwrap();
        // A new title renames the file; then it moves to a folder.
        fs::write(root.join("a.md"), "# Caching notes, revised\n\nOne. Two.\n").unwrap();
        fs::rename(root.join("a.md"), root.join("caching-notes-revised.md")).unwrap();
        commit(&root, "Ollie").unwrap();
        fs::create_dir_all(root.join("2026")).unwrap();
        fs::rename(root.join("caching-notes-revised.md"), root.join("2026/caching-notes-revised.md")).unwrap();
        fs::write(root.join(DIR).join(AGENT_WRITES), "2026/caching-notes-revised.md\n").unwrap();
        commit(&root, "Ollie").unwrap();

        let v = versions(&Hist::library(&root), "2026/caching-notes-revised.md", 50).unwrap();
        let summaries: Vec<_> = v.iter().map(|x| x.summary.as_str()).collect();
        assert_eq!(summaries, ["Moved Caching notes, revised to 2026", "Renamed Caching notes, revised", "Edited Caching notes", "Started the history (1 documents)"]);
        assert!(v[0].agent && !v[1].agent);
        assert_eq!(v[3].path, "a.md");
        assert_eq!(read(&Hist::library(&root), &v[2].id, &v[2].path).unwrap(), "# Caching notes\n\nOne. Two.\n");
        // The trash isn't history.
        assert!(read(&Hist::library(&root), &v[3].id, ".trash/old.md").is_err());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn a_cited_version_is_committed_first_and_pinned() {
        let root = lib("pin");
        set_org_folder(&root, Some("Acme")).unwrap();
        fs::create_dir_all(root.join("Acme")).unwrap();
        fs::write(root.join("Acme/plan.md"), "# Launch plan\n\nMarch.\n").unwrap();
        fs::write(root.join("Acme/other.md"), "# Other\n").unwrap();
        let org = Hist::org(&root).unwrap();
        let first = commit_at(&org, "Ada Lovelace").unwrap().unwrap();
        // Nothing changed: the version is the commit that last changed it.
        fs::write(root.join("Acme/other.md"), "# Other\n\nMore.\n").unwrap();
        commit_at(&org, "Grace Hopper").unwrap();
        let p = pin(&org, "plan.md", "Grace Hopper").unwrap();
        assert_eq!((p.commit.as_str(), p.author.as_str(), p.title.as_str()), (first.as_str(), "Ada Lovelace", "Launch plan"));
        // Changes not yet committed are committed first, by this person.
        fs::write(root.join("Acme/plan.md"), "# Launch plan\n\nApril.\n").unwrap();
        let p = pin(&org, "plan.md", "Grace Hopper").unwrap();
        assert_ne!(p.commit, first);
        assert_eq!(p.author, "Grace Hopper");
        assert_eq!(p.text, "# Launch plan\n\nApril.\n");
        assert_eq!(read(&org, &p.commit, "plan.md").unwrap(), p.text);
        assert!(pin(&org, "gone.md", "Grace Hopper").is_err());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn deletions_are_recorded() {
        let root = lib("delete");
        fs::write(root.join("b.md"), "# Bee\n").unwrap();
        commit(&root, "").unwrap();
        fs::remove_file(root.join("b.md")).unwrap();
        let id = commit(&root, "").unwrap().unwrap();
        let repo = open_at(&Hist::library(&root)).unwrap();
        let msg = repo.find_commit(Oid::from_str(&id).unwrap()).unwrap().message().unwrap().to_owned();
        assert!(msg.starts_with("Deleted Bee"), "{msg}");
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn attachments_are_kept_in_history_and_other_hidden_folders_are_not() {
        let root = std::env::temp_dir().join(format!("simplesaurus-hist-attach-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join(".attachments")).unwrap();
        fs::create_dir_all(root.join(".scratch")).unwrap();
        fs::write(root.join("essay.md"), "# Essay\n").unwrap();
        fs::write(root.join(".attachments/brief-1.pdf"), b"%PDF").unwrap();
        fs::write(root.join(".scratch/x.md"), "# X\n").unwrap();
        // A library made before attachments: the old list, which skipped them.
        let gd = Hist::library(&root).git_dir;
        fs::create_dir_all(gd.join("info")).unwrap();
        commit(&root, "Test").unwrap();
        let repo = Repository::open_bare(&gd).unwrap();
        let tree = repo.head().unwrap().peel_to_tree().unwrap();
        assert!(tree.get_path(Path::new(".attachments/brief-1.pdf")).is_ok());
        assert!(tree.get_path(Path::new(".scratch/x.md")).is_err());
        assert!(tree.get_path(Path::new("essay.md")).is_ok());
        let _ = fs::remove_dir_all(&root);
    }
}