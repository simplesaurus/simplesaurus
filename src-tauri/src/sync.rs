//! Syncing the library's history with a git remote (GitHub, GitLab, a
//! company or home server, a folder): so a library can be backed up and
//! used on several computers, working offline in between.
//!
//! A sync: commit what changed here; fetch the remote; then
//! - the remote has nothing new: push;
//! - only the remote has changes: bring them into the library;
//! - both have: merge file by file. In a document (merge.rs), edits to
//!   different places combine; where both computers changed the same lines,
//!   this computer's text stays and the other's is shown as suggestions.
//!   A document open live here (organisations) whose remote text is one
//!   this app had for it in this session is left as it is: see [`Live`].
//!   Any other file both changed (an attachment) keeps this computer's
//!   version, and the other's is saved beside it as a copy. A file deleted
//!   on one side but edited on the other is kept.
//!
//! What is kept on this computer (kept.rs) isn't in the history, so it is
//! never pushed, and a sync never writes over or deletes it.
//!
//! Fetching and pushing use the computer's own `git` command, so the
//! sign-in people already have for their remote (SSH keys, `gh auth
//! login`, a credential helper) just works. Everything else is done here.

use crate::history::{self, Hist};
use crate::library::{write_atomic, Staged, DOC_WRITES};
use crate::merge;
use git2::{ObjectType, Oid, Repository, Signature, Tree};
use serde::Serialize;
use std::collections::{BTreeSet, HashSet};
use std::fs;
use std::path::Path;
use std::process::Command;

const BRANCH: &str = "main";
const REMOTE_REF: &str = "refs/remotes/origin/main";

#[derive(Serialize, Debug, Default, Clone)]
pub struct Outcome {
    /// "pushed", "pulled", "merged", "up to date", "busy", or "offline"
    /// (the remote can't be reached: the changes wait here, committed).
    pub result: String,
    /// Files changed in the library by the sync.
    pub changed: Vec<String>,
    /// Documents where both sides changed the same lines (now suggestions).
    pub with_suggestions: Vec<String>,
    /// This computer has changes the remote doesn't, which it may not send
    /// (a view member's): they stay here.
    pub kept_here: bool,
}

/// What `git` says when the remote can't be reached at all: offline, not a fault.
const OFFLINE: &str = "offline";
fn unreachable(err: &str) -> bool {
    // (The last three: a connection that went quiet, cut by the limits `git` is run with.)
    ["Could not resolve host", "Failed to connect", "Couldn't connect", "Connection refused", "Connection timed out", "Network is unreachable", "Could not resolve hostname", "Operation timed out", "Operation too slow", "not responding", "Broken pipe"]
        .iter()
        .any(|m| err.contains(m))
}

/// Run git on a history. `key` is the access key when the remote is a
/// Simplesaurus Server: sent as a header, passed in git's environment (not
/// its command line, which other programs can see) and never written into
/// the URL or the repository's settings.
/// Syncing runs the system's git: how to get it, on each system.
const NO_GIT: &str = if cfg!(target_os = "macos") {
    "Syncing needs git, which macOS installs with Apple's command line tools: open Terminal and run xcode-select --install, then sync again."
} else if cfg!(windows) {
    "Syncing needs git: install Git for Windows from git-scm.com, then sync again."
} else {
    "Syncing needs git installed on this computer: install it with your system's package manager (the package is called git), then sync again."
};

fn git(h: &Hist, key: Option<&str>, args: &[&str]) -> Result<String, String> {
    let (gd, root) = (&h.git_dir, &h.work);
    plain_config(gd)?;
    let mut cmd = crate::quiet::background(Command::new("git"));
    let mut config = vec![
        // Check what is fetched before taking it, so a malformed tree (a ".."
        // entry, say) is refused by git as well as by `safe_path`.
        ("fetch.fsckObjects".to_owned(), "true".to_owned()),
        // The library's own repository, on a drive that records no owner
        // (exFAT) or owned by another computer's account, which git
        // otherwise refuses as "dubious ownership" (as libgit2 would: lib.rs
        // `run`). Only for this command, on the app's own repository.
        ("safe.directory".to_owned(), "*".to_owned()),
        // A history has no hooks of its own: none is ever run, whatever
        // has got into its folder.
        ("core.hooksPath".to_owned(), if cfg!(windows) { "NUL" } else { "/dev/null" }.to_owned()),
        // A connection that is open but has gone quiet (the lid closed
        // mid-fetch, a network that dropped without saying) is given up
        // after half a minute: git would otherwise wait on it for ever,
        // holding the history's lock, and nothing would be committed or
        // synced until the app was restarted. It then counts as offline.
        ("http.lowSpeedLimit".to_owned(), "1000".to_owned()),
        ("http.lowSpeedTime".to_owned(), "30".to_owned()),
    ];
    if let Some(key) = key {
        config.push(("http.extraHeader".to_owned(), format!("Authorization: Bearer {key}")));
    }
    cmd.env("GIT_CONFIG_COUNT", config.len().to_string());
    for (i, (k, v)) in config.into_iter().enumerate() {
        cmd.env(format!("GIT_CONFIG_KEY_{i}"), k).env(format!("GIT_CONFIG_VALUE_{i}"), v);
    }
    let out = cmd
        .arg("--git-dir")
        .arg(&gd)
        .arg("--work-tree")
        .arg(root)
        .args(args)
        // Never wait for a password prompt nobody will see.
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_SSH_COMMAND", "ssh -o BatchMode=yes -o ServerAliveInterval=15 -o ServerAliveCountMax=2")
        .output()
        .map_err(|_| NO_GIT.to_string())?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        let err = String::from_utf8_lossy(&out.stderr);
        let last = err.lines().rfind(|l| !l.trim().is_empty()).unwrap_or("git failed").trim().to_owned();
        Err(if unreachable(&err) {
            OFFLINE.to_owned()
        } else if err.contains("Authentication failed") || err.contains("could not read Username") || err.contains("Permission denied") {
            format!("The remote didn't accept this computer's sign-in. Set up git's sign-in for it (an SSH key, or `gh auth login` for GitHub), then sync again. ({last})")
        } else {
            last
        })
    }
}

/// Settings of a repository that only describe the disk it is on.
const DISK_SETTINGS: [&str; 5] = ["bare", "filemode", "ignorecase", "precomposeunicode", "symlinks"];

/// Write a history's git settings again with nothing in them but where it
/// syncs and what its disk is like. The repository is inside the library
/// folder, which may have been made by someone else (a copied or shared
/// folder), and the system's git runs programs its settings name
/// (`uploadpack`, `credential.helper`, `core.fsmonitor`…).
/// cli/org-source.ts `plainConfig` does the same for the command.
fn plain_config(gd: &Path) -> Result<(), String> {
    let file = gd.join("config");
    let was = git2::Config::open(&file).map_err(|e| e.to_string())?;
    let mut text = String::from("[core]\n\trepositoryformatversion = 0\n");
    for k in DISK_SETTINGS {
        if let Ok(v) = was.get_bool(&format!("core.{k}")) {
            text.push_str(&format!("\t{k} = {v}\n"));
        }
    }
    if let Ok(url) = was.get_string("remote.origin.url") {
        let url = crate::places::checked(&url)?.replace('\\', "\\\\").replace('"', "\\\"");
        text.push_str(&format!("[remote \"origin\"]\n\turl = \"{url}\"\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n"));
    }
    // (It would send git to another folder for its settings.)
    if gd.join("commondir").exists() {
        fs::remove_file(gd.join("commondir")).map_err(|e| e.to_string())?;
    }
    if fs::read_to_string(&file).ok().as_deref() != Some(text.as_str()) {
        write_atomic(&file, text)?;
    }
    Ok(())
}

/// Whether `remote` is on the Simplesaurus Server at `server`: the only
/// place its access key is ever sent. The same scheme, host and port, and a
/// path under the server's (never "starts with": docs.acme.com.evil.net).
pub fn on_server(server: &str, remote: &str) -> bool {
    let (Ok(s), Ok(r)) = (tauri::Url::parse(server.trim()), tauri::Url::parse(remote.trim())) else { return false };
    matches!(s.scheme(), "http" | "https")
        && s.scheme() == r.scheme()
        && s.host_str().is_some()
        && s.host_str() == r.host_str()
        && s.port_or_known_default() == r.port_or_known_default()
        && r.username().is_empty()
        && r.password().is_none()
        && r.path().strip_prefix(s.path().trim_end_matches('/')).is_some_and(|p| p.starts_with('/'))
}

/// Point the library's history at `url` (empty: stop syncing).
pub fn set_remote(root: &Path, url: &str) -> Result<(), String> {
    if let Some(what) = crate::places::holder(root, url, None) {
        return Err(format!("{what} already syncs with that address, and the library can't share it. Give the library a location of its own."));
    }
    set_remote_at(&Hist::library(root), url)
}

/// Point a history at `url` (empty: stop syncing).
pub fn set_remote_at(h: &Hist, url: &str) -> Result<(), String> {
    let repo = history::open_at(h)?;
    let url = crate::places::checked(url)?;
    if url.is_empty() {
        let _ = repo.remote_delete("origin");
        return Ok(());
    }
    if repo.find_remote("origin").is_ok() {
        repo.remote_set_url("origin", url).map_err(|e| e.to_string())
    } else {
        repo.remote("origin", url).map(|_| ()).map_err(|e| e.to_string())
    }
}

/// A file's text as the remote last had it (after the last sync).
pub fn remote_text(h: &Hist, path: &str) -> Result<Option<String>, String> {
    let repo = history::open_at(h)?;
    let Ok(remote) = repo.find_reference(REMOTE_REF).and_then(|r| r.peel_to_commit()) else { return Ok(None) };
    let tree = remote.tree().map_err(|e| e.to_string())?;
    Ok(blob(&repo, &tree, path).map(|b| String::from_utf8_lossy(&b).into_owned()))
}

/// A file's bytes in a version.
pub(crate) fn blob(repo: &Repository, tree: &Tree, path: &str) -> Option<Vec<u8>> {
    let e = tree.get_path(Path::new(path)).ok()?;
    if e.kind() != Some(ObjectType::Blob) {
        return None;
    }
    repo.find_blob(e.id()).ok().map(|b| b.content().to_vec())
}

/// A path from a remote's tree that stays inside the folder it is synced
/// into: plain names only, no "." or "..", no backslash, and nothing
/// hidden but `.attachments`, which is all a history holds of hidden names
/// (`history::EXCLUDE`). So nothing lands in the app's own `.simplesaurus`
/// folder (its git data, where a file can be a program git runs), under
/// any spelling a disk takes for it: one that ignores capitals (macOS,
/// Windows) reads `.Simplesaurus` as that folder, and Windows drops a
/// name's last dots and spaces. Git's tree reader doesn't check entry
/// names, so a tree made by hand could otherwise climb out.
pub(crate) fn safe_path(path: &str) -> bool {
    let plain = |part: &str| {
        // As the most forgiving disk would read the name. (A last dot or
        // space on an ordinary name is refused only where it changes which
        // file is meant: "Notes." is a fine folder everywhere else.)
        let folded = part.trim_end_matches(['.', ' ']);
        let as_written = folded.len() == part.len();
        !part.is_empty() && part != "." && part != ".." && (!part.starts_with('.') || part == ATTACHMENTS) && (as_written || !cfg!(windows)) && !short_name(part)
    };
    !path.is_empty() && !path.contains('\\') && path.split('/').all(plain) && Path::new(path).components().all(|c| matches!(c, std::path::Component::Normal(_)))
}

/// The one hidden folder a history holds.
const ATTACHMENTS: &str = ".attachments";

/// Windows' short spelling of a long name (`SIMPLE~1` for `.simplesaurus`),
/// which finds the same folder there. Only Windows has them, so names with
/// a `~` stay fine everywhere else.
fn short_name(part: &str) -> bool {
    cfg!(windows) && part.split_once('~').is_some_and(|(_, n)| n.starts_with(|c: char| c.is_ascii_digit()))
}

fn files(tree: &Tree) -> BTreeSet<String> {
    let mut out = BTreeSet::new();
    let _ = tree.walk(git2::TreeWalkMode::PreOrder, |dir, e| {
        if e.kind() == Some(ObjectType::Blob) {
            out.insert(format!("{dir}{}", e.name().unwrap_or("")));
        }
        git2::TreeWalkResult::Ok
    });
    out
}

/// A free name beside `path` for the other computer's version of a file:
/// "brief.pdf" → "brief (other computer).pdf", then "… 2", ….
fn copy_name(root: &Path, path: &str, taken: &BTreeSet<String>) -> String {
    let (dir, name) = path.rsplit_once('/').map(|(d, n)| (format!("{d}/"), n)).unwrap_or((String::new(), path));
    let (stem, ext) = name.rsplit_once('.').filter(|(s, _)| !s.is_empty()).map(|(s, e)| (s, format!(".{e}"))).unwrap_or((name, String::new()));
    (1..)
        .map(|n| format!("{dir}{stem} (other computer{}){ext}", if n == 1 { String::new() } else { format!(" {n}") }))
        .find(|p| !taken.contains(p) && !root.join(p).exists())
        .unwrap()
}

/// Sync the library now. `author` names this computer's person in a merge;
/// `key` is the access key when the remote is a Simplesaurus Server.
pub fn sync(root: &Path, author: &str, key: Option<&str>) -> Result<Outcome, String> {
    sync_at(&Hist::library(root), author, key)
}

/// A document open live in the organisation's folder (org-live.ts): the
/// texts this app has had for it in this session (by git blob id). The app
/// saves the room's text as it goes, in order, so a remote text among these
/// is an earlier state of what the file holds now, never a newer one.
#[derive(Debug, Default, Clone)]
pub struct Live {
    /// Its id in the library (it follows a new title).
    pub path: String,
    /// Every id it has had in this session (a new title renames it).
    paths: HashSet<String>,
    texts: HashSet<Oid>,
}

fn blob_id(bytes: &[u8]) -> Option<Oid> {
    Oid::hash_object(ObjectType::Blob, bytes).ok()
}

impl Live {
    pub fn new(path: &str) -> Live {
        Live { path: path.to_owned(), paths: HashSet::from([path.to_owned()]), texts: HashSet::new() }
    }

    /// This app had `text` for the document (it saved it, or joined with it).
    pub fn saw(&mut self, text: &[u8]) {
        self.texts.extend(blob_id(text));
    }

    /// Whether this app had `text` for the document in this session, and
    /// `path` (an id in the library) is that document, under its name now
    /// or an earlier one. The path matters: another document that happens
    /// to hold one of those texts (two made from one template, one of them
    /// put back to it) is not this room, and its change is taken as usual.
    pub fn had(&self, path: &str, text: &[u8]) -> bool {
        self.paths.contains(path) && blob_id(text).is_some_and(|id| self.texts.contains(&id))
    }

    /// Document `before` was saved with `text`, as `after` (a new title
    /// renames it): kept if it is this document.
    pub fn saved(&mut self, before: &str, after: &str, text: &[u8]) {
        if self.path == before {
            self.saw(text);
            self.path = after.to_owned();
            self.paths.insert(after.to_owned());
        }
    }
}

/// How this computer takes part in a shared history (the organisation's
/// folder).
pub struct Member<'a> {
    /// It may push: a view member's pushes are refused, so its sync only
    /// takes everyone else's changes.
    pub may_push: bool,
    /// Whether a text is one this app had for the document open live (see
    /// [`Live`]): asked when the remote's text is known, so a save made
    /// while the fetch ran counts too.
    pub earlier: &'a dyn Fn(&str, &[u8]) -> bool,
}

/// One computer of several, with nothing open live.
const ANY: Member = Member { may_push: true, earlier: &|_, _| false };

/// Why a folder with documents can't start syncing with a location whose
/// history isn't its own: merging the two would copy everything there into
/// the folder, and send the folder's documents to whoever else uses the
/// location. Nothing to say when the location holds the same documents
/// (the folder was copied from another computer), which merge cleanly.
fn strangers(h: &Hist, ours: &Tree, remote: &git2::Commit) -> Option<String> {
    let theirs = remote.tree().ok()?;
    let there = files(&theirs);
    let id = |tree: &Tree, path: &str| tree.get_path(Path::new(path)).ok().map(|e| e.id());
    if there.is_empty() || files(ours).iter().all(|p| id(ours, p) == id(&theirs, p)) {
        return None;
    }
    let mut names: Vec<String> = theirs.iter().filter_map(|e| e.name().ok().map(str::to_owned)).filter(|n| !n.starts_with('.')).take(4).collect();
    if theirs.len() > names.len() {
        names.push("…".into());
    }
    let holds = format!("{} files: {}", there.len(), names.join(", "));
    let folder = h.prefix.trim_end_matches('/');
    let library = Repository::open_bare(Hist::library(&h.root).git_dir).is_ok_and(|r| r.find_commit(remote.id()).is_ok());
    Some(if library {
        format!("That location holds the whole library's history ({holds}), so “{folder}” can't sync with it too. Nothing was merged. Give the folder an empty location of its own.")
    } else {
        format!("That location already holds documents that didn't come from “{folder}” ({holds}). Nothing was merged. To bring them in, give the address to a new, empty folder; to sync “{folder}”, give it an empty location.")
    })
}

/// Sync a history now. Unreachable remote: committed here, "offline".
pub fn sync_at(h: &Hist, author: &str, key: Option<&str>) -> Result<Outcome, String> {
    sync_member(h, author, key, &ANY)
}

/// Sync a history now, as `me`.
pub fn sync_member(h: &Hist, author: &str, key: Option<&str>, me: &Member) -> Result<Outcome, String> {
    match sync_steps(h, author, key, me, &|| {}) {
        Err(e) if e == OFFLINE => Ok(Outcome { result: OFFLINE.into(), ..Default::default() }),
        r => r,
    }
}

/// The sync, with `between` run once the writes are worked out and before
/// any is checked or made (a test edits a file there, as a save would).
fn sync_steps(h: &Hist, author: &str, key: Option<&str>, me: &Member, between: &dyn Fn()) -> Result<Outcome, String> {
    let earlier = me.earlier;
    let root = h.work.as_path();
    // What is kept on this computer is never the remote's to write or
    // delete, whatever the remote holds at its path (kept.rs).
    let kept = (h.side == history::Side::Synced).then(|| crate::kept::Kept::of(&h.root));
    // Nor is a folder that syncs with a location of its own this history's
    // (places.rs): a computer that hasn't heard yet may still send its files.
    let places: Vec<String> = if h.prefix.is_empty() && h.side == history::Side::Synced { crate::places::all(&h.root).into_iter().map(|p| format!("{}/", p.folder)).collect() } else { Vec::new() };
    let kept_here = |path: &str| kept.as_ref().is_some_and(|k| k.has(&format!("{}{path}", h.prefix))) || places.iter().any(|f| path.starts_with(f.as_str()));
    let push = || git(h, key, &["push", "--quiet", "origin", &format!("HEAD:{BRANCH}")]);
    history::commit_at(h, author)?;
    let repo = history::open_at(h)?;
    if repo.find_remote("origin").is_err() {
        return Err("No sync location yet: add one in Settings → History.".into());
    }
    git(h, key, &["fetch", "--quiet", "origin"])?;
    let local = repo.head().ok().and_then(|h| h.peel_to_commit().ok());
    let remote = repo.find_reference(REMOTE_REF).ok().and_then(|r| r.peel_to_commit().ok());
    let (local, remote) = match (local, remote) {
        (Some(l), Some(r)) => (l, r),
        // Nothing on the remote yet: send what we have (a view member
        // can't: it stays here).
        (Some(_), None) if !me.may_push => return Ok(Outcome { result: "up to date".into(), kept_here: true, ..Default::default() }),
        (Some(_), None) => {
            push()?;
            return Ok(Outcome { result: "pushed".into(), ..Default::default() });
        }
        (None, None) => return Ok(Outcome { result: "up to date".into(), ..Default::default() }),
        // No history here yet (a new computer, an empty library): take the
        // remote's, adding its files beside any already in the folder.
        (None, Some(r)) => {
            let theirs = r.tree().map_err(|e| e.to_string())?;
            let mut changed = Vec::new();
            for path in files(&theirs) {
                let file = root.join(&path);
                if !safe_path(&path) || file.exists() || kept_here(&path) {
                    continue;
                }
                if let Some(dir) = file.parent() {
                    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
                }
                write_atomic(&file, blob(&repo, &theirs, &path).unwrap_or_default())?;
                changed.push(path);
            }
            repo.reference(&format!("refs/heads/{BRANCH}"), r.id(), true, "sync: first").map_err(|e| e.to_string())?;
            repo.set_head(&format!("refs/heads/{BRANCH}")).map_err(|e| e.to_string())?;
            let mut index = repo.index().map_err(|e| e.to_string())?;
            index.read_tree(&theirs).map_err(|e| e.to_string())?;
            index.write().map_err(|e| e.to_string())?;
            return Ok(Outcome { result: "pulled".into(), changed, ..Default::default() });
        }
    };
    if local.id() == remote.id() {
        return Ok(Outcome { result: "up to date".into(), ..Default::default() });
    }
    let base = repo.merge_base(local.id(), remote.id()).ok();
    if base == Some(remote.id()) && !me.may_push {
        return Ok(Outcome { result: "up to date".into(), kept_here: true, ..Default::default() });
    }
    if base == Some(remote.id()) {
        push()?;
        return Ok(Outcome { result: "pushed".into(), ..Default::default() });
    }
    let ours = local.tree().map_err(|e| e.to_string())?;
    let theirs = remote.tree().map_err(|e| e.to_string())?;
    if base.is_none() && !h.prefix.is_empty() && h.side == history::Side::Synced {
        if let Some(why) = strangers(h, &ours, &remote) {
            return Err(why);
        }
    }
    let base_tree = match base {
        Some(b) => Some(repo.find_commit(b).and_then(|c| c.tree()).map_err(|e| e.to_string())?),
        None => None,
    };
    let fast_forward = base == Some(local.id());

    // What each file becomes (None: deleted).
    let mut writes: Vec<(String, Option<Vec<u8>>)> = Vec::new();
    let mut with_suggestions = Vec::new();
    let mut clashes = Vec::new();
    let all: BTreeSet<String> = files(&ours).union(&files(&theirs)).cloned().collect();
    for path in &all {
        // A path that would lead out of the folder is never written.
        if !safe_path(path) || kept_here(path) {
            continue;
        }
        let o = blob(&repo, &ours, path);
        let t = blob(&repo, &theirs, path);
        let b = base_tree.as_ref().and_then(|bt| blob(&repo, bt, path));
        let result = match (&b, &o, &t) {
            _ if o == t || t == b => continue,    // the same, or only we changed it
            // A document open live here, whose remote text is one this app
            // had for it earlier in the session (another member's app saved
            // the same room): the file holds a later state of it already, so
            // it stays as it is, with no merge (two snapshots of one room
            // would clash where someone kept typing). Not for a file that is
            // new from the remote.
            (_, _, Some(t)) if earlier(path, t) && !(o.is_none() && b.is_none()) => continue,
            _ if o == b => t,                     // only they changed it (or deleted it)
            (_, Some(_), None) => continue,       // deleted there, edited here: keep
            (_, None, Some(_)) => t,              // deleted here, edited there: keep
            (b, Some(o), Some(t)) => {
                let text = |x: &[u8]| std::str::from_utf8(x).ok().map(str::to_owned);
                let base_text = b.as_deref().map_or(Some(String::new()), text);
                match (path.ends_with(".md"), base_text, text(o), text(t)) {
                    (true, Some(b), Some(o), Some(t)) => {
                        let m = merge::merge3(&b, &o, &t);
                        if m.conflicts > 0 {
                            with_suggestions.push(path.clone());
                            clashes.push((path.clone(), m.clashes));
                        }
                        Some(m.text.into_bytes())
                    }
                    // Not a document: ours stays, theirs goes beside it.
                    _ => {
                        let taken: BTreeSet<String> = all.iter().chain(writes.iter().map(|(p, _)| p)).cloned().collect();
                        writes.push((copy_name(root, path, &taken), Some(t.clone())));
                        continue;
                    }
                }
            }
            (_, None, None) => continue,
        };
        if result != o {
            writes.push((path.clone(), result));
        }
    }

    between();
    // Edited while we were working it out? Then not now: next time. Checked
    // for every file first, and again for each one just before it's written.
    let unchanged = |path: &str| fs::read(root.join(path)).ok() == blob(&repo, &ours, path);
    let busy = || Ok(Outcome { result: "busy".into(), ..Default::default() });
    if !writes.iter().all(|(path, _)| unchanged(path)) {
        return busy();
    }
    // Each file is written beside its place first (the part that waits for
    // the disk). Then all of them are checked and put in place together,
    // under the lock the window's saves take: all or none. One at a time,
    // a save landing between two of them left the first merged in and the
    // sync given up as busy, with its clashes unrecorded, and the next sync
    // merged that file's suggestions a second time.
    let mut staged = Vec::new();
    for (path, bytes) in &writes {
        if !safe_path(path) {
            continue;
        }
        let file = root.join(path);
        let new = match bytes {
            Some(b) => {
                if let Some(dir) = file.parent() {
                    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
                }
                Some(Staged::new(&file, b, true)?)
            }
            None => None,
        };
        staged.push((path, file, new));
    }
    {
        let _one = crate::lock(&DOC_WRITES);
        if !staged.iter().all(|(path, ..)| unchanged(path)) {
            return busy();
        }
        for (_, file, new) in staged {
            match new {
                Some(s) => s.finish()?,
                None => {
                    let _ = fs::remove_file(&file);
                }
            }
        }
    }
    let changed: Vec<String> = writes.into_iter().map(|(p, _)| p).collect();
    // The clashes, for the conflict editor (by their paths in the library).
    let from = remote.author().name().unwrap_or("").to_owned();
    for (path, c) in clashes {
        crate::conflicts::record(&h.root, &format!("{}{path}", h.prefix), &from, c)?;
    }

    // Record it: the remote's commit moved to, or a merge of both.
    let mut index = repo.index().map_err(|e| e.to_string())?;
    if fast_forward {
        repo.reference(&format!("refs/heads/{BRANCH}"), remote.id(), true, "sync: fast-forward").map_err(|e| e.to_string())?;
        repo.set_head(&format!("refs/heads/{BRANCH}")).map_err(|e| e.to_string())?;
        index.read_tree(&theirs).map_err(|e| e.to_string())?;
        index.write().map_err(|e| e.to_string())?;
        return Ok(Outcome { result: "pulled".into(), changed, with_suggestions, kept_here: false });
    }
    drop(index);
    let mut index = history::stage(h, &repo)?;
    let tree = repo.find_tree(index.write_tree().map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    let name = if author.trim().is_empty() { "Simplesaurus" } else { author.trim() };
    let sig = Signature::now(name, "simplesaurus@localhost").map_err(|e| e.to_string())?;
    let msg = if with_suggestions.is_empty() {
        "Merged changes from another computer\n".to_owned()
    } else {
        format!("Merged changes from another computer (overlapping edits shown as suggestions)\n\n{}\n", with_suggestions.join("\n"))
    };
    repo.commit(Some("HEAD"), &sig, &sig, &msg, &tree, &[&local, &remote]).map_err(|e| e.to_string())?;
    if me.may_push {
        push()?;
    }
    Ok(Outcome { result: "merged".into(), changed, with_suggestions, kept_here: !me.may_push })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn dir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("simplesaurus-sync-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn two_computers_work_apart_and_come_back_together() {
        let remote = dir("remote");
        assert!(Command::new("git").args(["init", "--bare", "-q", "-b", "main"]).arg(&remote).status().unwrap().success());
        let url = remote.to_string_lossy().into_owned();
        let (a, b) = (dir("a"), dir("b"));

        // Computer A starts the library and syncs it up.
        fs::write(a.join("notes.md"), "# Notes\n\nFirst.\n\nSecond.\n\nThird.\n").unwrap();
        set_remote(&a, &url).unwrap();
        assert_eq!(sync(&a, "A", None).unwrap().result, "pushed");
        // Computer B, a new computer, brings it down.
        set_remote(&b, &url).unwrap();
        let first = sync(&b, "B", None).unwrap();
        assert_eq!(first.result, "pulled", "{first:?}");
        assert_eq!(fs::read_to_string(b.join("notes.md")).unwrap(), "# Notes\n\nFirst.\n\nSecond.\n\nThird.\n");

        // Both edit offline: different places, and the same line.
        fs::write(a.join("notes.md"), "# Notes\n\nFirst, from A.\n\nSecond, A's way.\n\nThird.\n").unwrap();
        fs::write(a.join("only-a.md"), "# Only on A\n").unwrap();
        fs::write(b.join("notes.md"), "# Notes\n\nFirst.\n\nSecond, B's way.\n\nThird, from B.\n").unwrap();
        assert_eq!(sync(&a, "A", None).unwrap().result, "pushed");
        let m = sync(&b, "B", None).unwrap();
        assert_eq!(m.result, "merged");
        assert_eq!(m.with_suggestions, ["notes.md"]);
        let merged = fs::read_to_string(b.join("notes.md")).unwrap();
        assert!(merged.contains("First, from A."), "{merged}");
        assert!(merged.contains("Third, from B."), "{merged}");
        assert!(merged.contains("Second, <!--del-->B's <!--/del--><!--add: A's -->way."), "{merged}");
        // The clash is recorded for the conflict editor, with what the file holds there.
        let waiting = crate::conflicts::list(&b);
        assert_eq!((waiting.len(), waiting[0].path.as_str(), waiting[0].from.as_str()), (1, "notes.md", "A"));
        let clash = &waiting[0].clashes[0];
        assert_eq!((clash.ours.as_str(), clash.theirs.as_str(), clash.base.as_str()), ("Second, B's way.", "Second, A's way.", "Second."));
        assert!(merged.contains(&clash.merged));
        assert!(b.join("only-a.md").exists());

        // A gets the merge back.
        let back = sync(&a, "A", None).unwrap();
        assert_eq!(back.result, "pulled");
        assert_eq!(fs::read_to_string(a.join("notes.md")).unwrap(), merged);
        assert_eq!(sync(&a, "A", None).unwrap().result, "up to date");
        for d in [remote, a, b] {
            fs::remove_dir_all(d).unwrap();
        }
    }

    /// What an app had for a document open live: its texts, as the
    /// question sync asks.
    fn had(texts: &[&str]) -> impl Fn(&str, &[u8]) -> bool {
        let mut live = Live::new("plan.md");
        for t in texts {
            live.saw(t.as_bytes());
        }
        move |path, text| live.had(path, text)
    }

    #[test]
    fn another_document_with_a_text_the_live_one_had_is_still_taken() {
        let (remote, a, b) = computers("live-other");
        // Two documents made from one template; B has "plan.md" open live.
        const T0: &str = "# Template

Fill me in.
";
        put(&a, "plan.md", T0.as_bytes());
        put(&a, "other.md", b"# Template

Filled in by mistake.
");
        assert_eq!(sync(&a, "A", None).unwrap().result, "pushed");
        assert_eq!(sync(&b, "B", None).unwrap().result, "pulled");
        // A puts the other document back as the template had it.
        put(&a, "other.md", T0.as_bytes());
        assert_eq!(sync(&a, "A", None).unwrap().result, "pushed");
        // B's sync, with the live document's texts (the template's among
        // them): the other document's change is a real one, and comes in.
        let m = sync_member(&Hist::library(&b), "B", None, &Member { may_push: true, earlier: &had(&[T0]) }).unwrap();
        assert_eq!(m.changed, ["other.md"], "{m:?}");
        assert_eq!(fs::read_to_string(b.join("other.md")).unwrap(), T0);
        for d in [remote, a, b] {
            let _ = fs::remove_dir_all(d);
        }
    }

    #[test]
    fn a_view_member_takes_everyones_changes_and_never_pushes() {
        let (remote, a, v) = computers("view");
        put(&a, "plan.md", b"# Plan\n\nIntro.\n\nBudget.\n");
        assert_eq!(sync(&a, "A", None).unwrap().result, "pushed");
        let viewer = Member { may_push: false, earlier: &|_, _| false };
        assert_eq!(sync_member(&Hist::library(&v), "V", None, &viewer).unwrap().result, "pulled");
        // The viewer's copy changed here (an app from before viewers stopped
        // saving, or an edit outside Simplesaurus); an editor changes
        // another part. Then the server refuses pushes, as it does a view
        // member's.
        put(&v, "plan.md", b"# Plan\n\nIntro, changed here.\n\nBudget.\n");
        put(&a, "plan.md", b"# Plan\n\nIntro.\n\nBudget, from A.\n");
        assert_eq!(sync(&a, "A", None).unwrap().result, "pushed");
        let hook = remote.join("hooks/pre-receive");
        fs::write(&hook, "#!/bin/sh\necho 'error: 403' >&2\nexit 1\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&hook, fs::Permissions::from_mode(0o755)).unwrap();
        }
        // Not an error: the editor's change arrives, the viewer's stays here.
        let m = sync_member(&Hist::library(&v), "V", None, &viewer).unwrap();
        assert_eq!((m.result.as_str(), m.kept_here), ("merged", true), "{m:?}");
        assert_eq!(fs::read_to_string(v.join("plan.md")).unwrap(), "# Plan\n\nIntro, changed here.\n\nBudget, from A.\n");
        let again = sync_member(&Hist::library(&v), "V", None, &viewer).unwrap();
        assert_eq!((again.result.as_str(), again.kept_here), ("up to date", true), "{again:?}");
        for d in [remote, a, v] {
            let _ = fs::remove_dir_all(d);
        }
    }

    #[test]
    fn a_live_documents_record_keeps_its_saves_and_follows_a_new_title() {
        let mut live = Live::new("Acme/plan.md");
        live.saw(b"# Plan\n");
        live.saved("Acme/other.md", "Acme/other.md", b"# Other\n");
        live.saved("Acme/plan.md", "Acme/budget.md", b"# Budget\n");
        live.saved("Acme/budget.md", "Acme/budget.md", b"# Budget\n\nMore.\n");
        assert_eq!(live.path, "Acme/budget.md");
        // Under its name now or the one it had: sync may still meet either.
        assert!(live.had("Acme/budget.md", b"# Plan\n") && live.had("Acme/plan.md", b"# Budget\n") && live.had("Acme/budget.md", b"# Budget\n\nMore.\n"));
        assert!(!live.had("Acme/budget.md", b"# Other\n"), "another document's save isn't this one's");
        assert!(!live.had("Acme/other.md", b"# Plan\n"), "nor is another document that holds one of its texts");
    }

    #[test]
    fn a_live_documents_snapshots_are_not_merged_as_a_clash() {
        const T0: &str = "# Plan\n\nIntro.\n";
        const XA: &str = "# Plan\n\nIntro.\n\nBudget is ten\n";
        const XB: &str = "# Plan\n\nIntro.\n\nBudget is ten thousand.\n";
        for live in [false, true] {
            let (remote, a, b) = computers(if live { "live" } else { "not-live" });
            put(&a, "plan.md", T0.as_bytes());
            assert_eq!(sync(&a, "A", None).unwrap().result, "pushed");
            assert_eq!(sync(&b, "B", None).unwrap().result, "pulled");
            // A and B type in one room. A's sync catches "…ten", which B's
            // app saved too when the typing paused; B's catches more.
            put(&a, "plan.md", XA.as_bytes());
            assert_eq!(sync(&a, "A", None).unwrap().result, "pushed");
            put(&b, "plan.md", XB.as_bytes());
            let earlier = had(&[T0, XA, XB]);
            let not_live = |_: &str, _: &[u8]| false;
            let me = Member { may_push: true, earlier: if live { &earlier } else { &not_live } };
            let m = sync_member(&Hist::library(&b), "B", None, &me).unwrap();
            if !live {
                // Not marked live: two snapshots of one document clash.
                assert_eq!(m.with_suggestions, ["plan.md"], "{m:?}");
            } else {
                assert_eq!((m.result.as_str(), m.with_suggestions.len(), m.changed.len()), ("merged", 0, 0), "{m:?}");
                assert_eq!(fs::read_to_string(b.join("plan.md")).unwrap(), XB, "B's file is left as it is");
                assert!(crate::conflicts::list(&b).is_empty());
                // A's next sync brings B's text, the newer one.
                assert_eq!(sync(&a, "A", None).unwrap().result, "pulled");
                assert_eq!(fs::read_to_string(a.join("plan.md")).unwrap(), XB);
            }
            for d in [remote, a, b] {
                let _ = fs::remove_dir_all(d);
            }
        }
    }

    #[test]
    fn a_change_from_outside_the_room_is_still_merged_into_a_live_document() {
        let (remote, a, b) = computers("live-foreign");
        const T0: &str = "# Plan\n\nIntro.\n\nBudget.\n";
        put(&a, "plan.md", T0.as_bytes());
        assert_eq!(sync(&a, "A", None).unwrap().result, "pushed");
        assert_eq!(sync(&b, "B", None).unwrap().result, "pulled");
        // A, not in the room, changes the intro and syncs; B types live.
        put(&a, "plan.md", b"# Plan\n\nIntro, from A.\n\nBudget.\n");
        assert_eq!(sync(&a, "A", None).unwrap().result, "pushed");
        const XB: &str = "# Plan\n\nIntro.\n\nBudget, typed live.\n";
        put(&b, "plan.md", XB.as_bytes());
        let m = sync_member(&Hist::library(&b), "B", None, &Member { may_push: true, earlier: &had(&[T0, XB]) }).unwrap();
        assert_eq!((m.result.as_str(), m.changed.as_slice(), m.with_suggestions.len()), ("merged", &["plan.md".to_owned()][..], 0), "{m:?}");
        assert_eq!(fs::read_to_string(b.join("plan.md")).unwrap(), "# Plan\n\nIntro, from A.\n\nBudget, typed live.\n");
        for d in [remote, a, b] {
            let _ = fs::remove_dir_all(d);
        }
    }

    #[test]
    fn a_live_document_given_a_new_title_is_not_brought_back_under_its_old_name() {
        let (remote, a, b) = computers("live-renamed");
        const T0: &str = "# Plan\n\nIntro.\n";
        put(&a, "plan.md", T0.as_bytes());
        assert_eq!(sync(&a, "A", None).unwrap().result, "pushed");
        assert_eq!(sync(&b, "B", None).unwrap().result, "pulled");
        // A syncs while the document is still "Plan"; then the title
        // changes in the room, and B's app renames its file.
        const XA: &str = "# Plan\n\nIntro, longer.\n";
        put(&a, "plan.md", XA.as_bytes());
        assert_eq!(sync(&a, "A", None).unwrap().result, "pushed");
        const XB: &str = "# Budget\n\nIntro, longer.\n";
        fs::remove_file(b.join("plan.md")).unwrap();
        put(&b, "budget.md", XB.as_bytes());
        let m = sync_member(&Hist::library(&b), "B", None, &Member { may_push: true, earlier: &had(&[T0, XA, XB]) }).unwrap();
        assert!(m.with_suggestions.is_empty() && m.changed.is_empty(), "{m:?}");
        assert!(!b.join("plan.md").exists(), "the old name isn't brought back");
        assert_eq!(fs::read_to_string(b.join("budget.md")).unwrap(), XB);
        for d in [remote, a, b] {
            let _ = fs::remove_dir_all(d);
        }
    }

    #[test]
    fn an_organisation_folder_syncs_apart_from_the_library() {
        let remote = dir("org-remote");
        assert!(Command::new("git").args(["init", "--bare", "-q", "-b", "main"]).arg(&remote).status().unwrap().success());
        let url = remote.to_string_lossy().into_owned();
        let (a, b) = (dir("org-a"), dir("org-b"));
        for lib in [&a, &b] {
            history::set_org_folder(lib, Some("Acme")).unwrap();
            set_remote_at(&Hist::org(lib).unwrap(), &url).unwrap();
        }
        fs::write(a.join("private.md"), "# Mine\n").unwrap();
        fs::create_dir_all(a.join("Acme")).unwrap();
        fs::write(a.join("Acme/plan.md"), "# Plan\n").unwrap();
        // The library's history leaves the organisation's folder out…
        history::commit(&a, "A").unwrap();
        let lib = history::open_at(&Hist::library(&a)).unwrap();
        let tree = lib.head().unwrap().peel_to_tree().unwrap();
        assert!(tree.get_path(Path::new("private.md")).is_ok() && tree.get_path(Path::new("Acme/plan.md")).is_err());
        // …which syncs on its own, and reaches the other member.
        assert_eq!(sync_at(&Hist::org(&a).unwrap(), "A", None).unwrap().result, "pushed");
        assert_eq!(sync_at(&Hist::org(&b).unwrap(), "B", None).unwrap().result, "pulled");
        assert_eq!(fs::read_to_string(b.join("Acme/plan.md")).unwrap(), "# Plan\n");
        assert!(!b.join("private.md").exists() && !remote.join("private.md").exists());
        for d in [remote, a, b] {
            fs::remove_dir_all(d).unwrap();
        }
    }

    #[test]
    fn the_organisation_folder_gone_from_here_is_not_deleted_for_everyone() {
        let remote = dir("org-gone-remote");
        assert!(Command::new("git").args(["init", "--bare", "-q", "-b", "main"]).arg(&remote).status().unwrap().success());
        let url = remote.to_string_lossy().into_owned();
        let (a, b) = (dir("org-gone-a"), dir("org-gone-b"));
        for lib in [&a, &b] {
            history::set_org_folder(lib, Some("Acme")).unwrap();
            set_remote_at(&Hist::org(lib).unwrap(), &url).unwrap();
        }
        put(&a, "Acme/plan.md", b"# Plan\n");
        put(&a, "Acme/notes/minutes.md", b"# Minutes\n");
        assert_eq!(sync_at(&Hist::org(&a).unwrap(), "A", None).unwrap().result, "pushed");
        assert_eq!(sync_at(&Hist::org(&b).unwrap(), "B", None).unwrap().result, "pulled");
        let pushed = || Repository::open_bare(&remote).unwrap().find_reference("refs/heads/main").unwrap().peel_to_commit().unwrap().id();
        let before = pushed();
        // Moved out of the library in a file manager, then made again
        // empty: neither is a deletion.
        let away = dir("org-gone-away").join("Acme");
        fs::rename(a.join("Acme"), &away).unwrap();
        let r = sync_at(&Hist::org(&a).unwrap(), "A", None);
        assert!(r.as_ref().is_err_and(|e| e.contains("Acme")), "{r:?}");
        assert!(!a.join("Acme").exists(), "not made again, empty");
        fs::create_dir_all(a.join("Acme")).unwrap();
        assert!(sync_at(&Hist::org(&a).unwrap(), "A", None).is_err());
        assert_eq!(pushed(), before, "nothing pushed");
        assert_eq!(sync_at(&Hist::org(&b).unwrap(), "B", None).unwrap().result, "up to date");
        assert!(b.join("Acme/plan.md").exists() && b.join("Acme/notes/minutes.md").exists());
        // Put back, it syncs again; and documents removed one at a time go.
        fs::remove_dir(a.join("Acme")).unwrap();
        fs::rename(&away, a.join("Acme")).unwrap();
        fs::remove_file(a.join("Acme/plan.md")).unwrap();
        assert_eq!(sync_at(&Hist::org(&a).unwrap(), "A", None).unwrap().result, "pushed");
        fs::remove_file(a.join("Acme/notes/minutes.md")).unwrap();
        assert_eq!(sync_at(&Hist::org(&a).unwrap(), "A", None).unwrap().result, "pushed");
        for d in [remote, a, b, away.parent().unwrap().to_path_buf()] {
            let _ = fs::remove_dir_all(d);
        }
    }

    #[test]
    fn an_unreachable_server_is_offline_not_a_fault() {
        let a = dir("offline");
        history::set_org_folder(&a, Some("Acme")).unwrap();
        let org = Hist::org(&a).unwrap();
        // Nothing listens on port 9 here.
        set_remote_at(&org, "http://127.0.0.1:9/git/org.git").unwrap();
        fs::create_dir_all(a.join("Acme")).unwrap();
        fs::write(a.join("Acme/plan.md"), "# Written offline\n").unwrap();
        let r = sync_at(&org, "A", Some("plk_x")).unwrap();
        assert_eq!(r.result, "offline");
        // Committed here all the same, ready for when the server is back.
        let repo = history::open_at(&org).unwrap();
        assert!(repo.head().unwrap().peel_to_tree().unwrap().get_path(Path::new("plan.md")).is_ok());
        fs::remove_dir_all(a).unwrap();
    }

    /// A bare remote, and two empty libraries using it.
    fn computers(tag: &str) -> (PathBuf, PathBuf, PathBuf) {
        let remote = dir(&format!("{tag}-remote"));
        assert!(Command::new("git").args(["init", "--bare", "-q", "-b", "main"]).arg(&remote).status().unwrap().success());
        let (a, b) = (dir(&format!("{tag}-a")), dir(&format!("{tag}-b")));
        for d in [&a, &b] {
            set_remote(d, &remote.to_string_lossy()).unwrap();
        }
        (remote, a, b)
    }

    /// Bytes that aren't UTF-8, as in an image or a PDF.
    const PNG: &[u8] = &[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff, 0xfe, 0x80];

    fn put(root: &Path, path: &str, bytes: &[u8]) {
        let file = root.join(path);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(file, bytes).unwrap();
    }

    #[test]
    fn attachments_sync_byte_for_byte() {
        let (remote, a, b) = computers("binary");
        put(&a, "essay.md", b"# Essay\n");
        for name in ["photo", "edited-both", "deleted-there", "deleted-here"] {
            put(&a, &format!(".attachments/{name}.png"), PNG);
        }
        assert_eq!(sync(&a, "A", None).unwrap().result, "pushed");
        assert_eq!(sync(&b, "B", None).unwrap().result, "pulled");
        assert_eq!(fs::read(b.join(".attachments/photo.png")).unwrap(), PNG, "a new file arrives intact");

        // A changes one file alone; both change another; each deletes one
        // the other edits.
        let edited = |tag: u8| [PNG, &[tag]].concat();
        put(&a, ".attachments/photo.png", &edited(1));
        put(&a, ".attachments/edited-both.png", &edited(2));
        put(&b, ".attachments/edited-both.png", &edited(3));
        put(&a, ".attachments/deleted-here.png", &edited(4));
        fs::remove_file(a.join(".attachments/deleted-there.png")).unwrap();
        put(&b, ".attachments/deleted-there.png", &edited(5));
        fs::remove_file(b.join(".attachments/deleted-here.png")).unwrap();
        assert_eq!(sync(&a, "A", None).unwrap().result, "pushed");
        let m = sync(&b, "B", None).unwrap();
        assert_eq!(m.result, "merged", "{m:?}");
        assert!(m.with_suggestions.is_empty());
        let read = |path: &str| fs::read(b.join(path)).unwrap();
        assert_eq!(read(".attachments/photo.png"), edited(1), "changed on one side: taken");
        assert_eq!(read(".attachments/edited-both.png"), edited(3), "changed on both: ours stays");
        assert_eq!(read(".attachments/edited-both (other computer).png"), edited(2), "and theirs is kept beside it");
        assert_eq!(read(".attachments/deleted-there.png"), edited(5), "edited here: kept");
        assert_eq!(read(".attachments/deleted-here.png"), edited(4), "edited there: back");

        // A gets the same files back.
        assert_eq!(sync(&a, "A", None).unwrap().result, "pulled");
        for path in [".attachments/photo.png", ".attachments/edited-both.png", ".attachments/edited-both (other computer).png", ".attachments/deleted-there.png", ".attachments/deleted-here.png"] {
            assert_eq!(fs::read(a.join(path)).unwrap(), read(path), "{path}");
        }
        for d in [remote, a, b] {
            fs::remove_dir_all(d).unwrap();
        }
    }

    #[test]
    fn a_first_sync_into_a_library_that_already_has_files() {
        let (remote, a, b) = computers("first");
        put(&a, "notes.md", b"# Notes\n\nFrom A.\n");
        put(&a, ".attachments/logo.png", PNG);
        assert_eq!(sync(&a, "A", None).unwrap().result, "pushed");
        // B was used on its own before: a document and a different logo.
        put(&b, "own.md", b"# Own\n");
        put(&b, ".attachments/logo.png", &[PNG, b"B"].concat());
        let m = sync(&b, "B", None).unwrap();
        assert_eq!(m.result, "merged", "{m:?}");
        assert_eq!(fs::read_to_string(b.join("notes.md")).unwrap(), "# Notes\n\nFrom A.\n");
        assert_eq!(fs::read_to_string(b.join("own.md")).unwrap(), "# Own\n");
        assert_eq!(fs::read(b.join(".attachments/logo.png")).unwrap(), [PNG, b"B"].concat());
        assert_eq!(fs::read(b.join(".attachments/logo (other computer).png")).unwrap(), PNG);
        assert_eq!(sync(&a, "A", None).unwrap().result, "pulled");
        assert!(a.join("own.md").exists() && a.join(".attachments/logo (other computer).png").exists());
        for d in [remote, a, b] {
            fs::remove_dir_all(d).unwrap();
        }
    }

    /// A commit on the remote whose tree holds `notes.md` and a folder
    /// named "..", which git's own tree builder refuses to make.
    fn climbing_commit(remote: &Path) {
        let repo = Repository::open_bare(remote).unwrap();
        let parent = repo.find_reference("refs/heads/main").ok().and_then(|r| r.peel_to_commit().ok());
        let note = repo.blob(b"# Notes\n").unwrap();
        let out = repo.blob(b"# Outside\n").unwrap();
        let mut inner = repo.treebuilder(None).unwrap();
        inner.insert("escaped.md", out, 0o100644).unwrap();
        let inner = inner.write().unwrap();
        let mut raw = Vec::new();
        for (mode, name, id) in [("40000", "..", inner), ("100644", "notes.md", note)] {
            raw.extend_from_slice(format!("{mode} {name}\0").as_bytes());
            raw.extend_from_slice(id.as_bytes());
        }
        let tree = repo.odb().unwrap().write(ObjectType::Tree, &raw).unwrap();
        let tree = repo.find_tree(tree).unwrap();
        let sig = Signature::now("M", "m@localhost").unwrap();
        let parents: Vec<&git2::Commit> = parent.iter().collect();
        repo.commit(Some("refs/heads/main"), &sig, &sig, "climb\n", &tree, &parents).unwrap();
    }

    #[test]
    fn a_remote_tree_cannot_write_outside_the_library() {
        let outer = dir("climb");
        let remote = outer.join("remote");
        assert!(Command::new("git").args(["init", "--bare", "-q", "-b", "main"]).arg(&remote).status().unwrap().success());
        let (a, b, c) = (outer.join("a"), outer.join("b"), outer.join("c"));
        for d in [&a, &b, &c] {
            fs::create_dir_all(d).unwrap();
            set_remote(d, &remote.to_string_lossy()).unwrap();
        }
        put(&a, "start.md", b"# Start\n");
        assert_eq!(sync(&a, "A", None).unwrap().result, "pushed");
        assert_eq!(sync(&b, "B", None).unwrap().result, "pulled");
        climbing_commit(&remote);
        let escaped = outer.join("escaped.md");
        // A library that has synced before, and a new one: neither writes
        // the climbing path, and neither reports it as changed.
        for lib in [&b, &c] {
            if let Ok(r) = sync(lib, "B", None) {
                assert!(r.changed.iter().all(|p| !p.contains("..")), "{r:?}");
            }
            assert!(!escaped.exists(), "wrote outside the library from {lib:?}");
        }
        fs::remove_dir_all(outer).unwrap();
    }

    #[test]
    fn git_refuses_to_fetch_a_climbing_tree() {
        let (remote, a, b) = computers("fsck");
        put(&a, "start.md", b"# Start\n");
        assert_eq!(sync(&a, "A", None).unwrap().result, "pushed");
        climbing_commit(&remote);
        assert!(sync(&b, "B", None).is_err(), "the fetch should be refused");
        assert!(!b.join("notes.md").exists());
        for d in [remote, a, b] {
            fs::remove_dir_all(d).unwrap();
        }
    }

    #[test]
    fn a_connection_that_went_quiet_is_offline_not_a_fault() {
        for said in [
            "error: RPC failed; curl 28 Operation too slow. Less than 1000 bytes/sec transferred the last 30 seconds",
            "Timeout, server git.example.org not responding.",
            "fatal: unable to access 'https://x/': Could not resolve host: x",
        ] {
            assert!(unreachable(said), "{said}");
        }
        assert!(!unreachable("remote: error: 403"));
    }

    #[test]
    fn only_plain_paths_come_from_a_remote() {
        for ok in ["notes.md", "2026/jan/notes.md", ".attachments/logo.png", ".attachments/brief-1.pdf", "a b/c (other computer).pdf", "v1.2 notes.md", "~drafts/notes.md"] {
            assert!(safe_path(ok), "{ok}");
        }
        for bad in ["", "..", "../x.md", "a/../../x.md", "a//b.md", "./x.md", "a/./x.md", "/etc/x", "a\\..\\x.md", ".simplesaurus/org", "a/.simplesaurus/x", "a/"] {
            assert!(!safe_path(bad), "{bad}");
        }
        // The app's own folder under any spelling a disk may take for it (one
        // that ignores capitals, or Windows dropping a last dot or space),
        // and any other hidden name: the app's own commits hold none.
        for bad in [".Simplesaurus/org", ".SIMPLESAURUS/history.git/hooks/pre-push", ".simplesaurus./x", ".simplesaurus /x", ".bashrc", "a/.hidden/x", ".Attachments/x.png", ".attachments./x.png", ".git/config"] {
            assert!(!safe_path(bad), "{bad}");
        }
    }

    #[test]
    fn a_file_deleted_on_the_other_computer_goes_here_too() {
        let (remote, a, b) = computers("deleted");
        put(&a, "notes.md", b"# Notes\n");
        put(&a, "plan.md", b"# Plan\n");
        assert_eq!(sync(&a, "A", None).unwrap().result, "pushed");
        assert_eq!(sync(&b, "B", None).unwrap().result, "pulled");
        // A deletes a document B leaves alone; B edits another, so the two merge.
        fs::remove_file(a.join("notes.md")).unwrap();
        assert_eq!(sync(&a, "A", None).unwrap().result, "pushed");
        put(&b, "plan.md", b"# Plan\n\nFrom B.\n");
        let m = sync(&b, "B", None).unwrap();
        assert_eq!(m.result, "merged", "{m:?}");
        assert_eq!(m.changed, ["notes.md"]);
        assert!(!b.join("notes.md").exists(), "gone from the disk");
        let repo = history::open_at(&Hist::library(&b)).unwrap();
        let tree = repo.head().unwrap().peel_to_tree().unwrap();
        assert!(tree.get_path(Path::new("notes.md")).is_err(), "and from the merge");
        assert!(tree.get_path(Path::new("plan.md")).is_ok());
        // And it stays gone on A.
        assert_eq!(sync(&a, "A", None).unwrap().result, "pulled");
        assert!(!a.join("notes.md").exists());
        for d in [remote, a, b] {
            fs::remove_dir_all(d).unwrap();
        }
    }

    #[test]
    fn a_document_both_computers_created_keeps_both_texts() {
        let (remote, a, b) = computers("both-new");
        put(&a, "notes.md", b"# Notes\n\nFrom A.\n");
        assert_eq!(sync(&a, "A", None).unwrap().result, "pushed");
        // B made its own notes.md before it ever synced: no common version.
        put(&b, "notes.md", b"# Notes\n\nFrom B.\n");
        let m = sync(&b, "B", None).unwrap();
        assert_eq!(m.result, "merged", "{m:?}");
        assert_eq!((m.changed.as_slice(), m.with_suggestions.as_slice()), (&["notes.md".to_owned()][..], &["notes.md".to_owned()][..]));
        let merged = fs::read_to_string(b.join("notes.md")).unwrap();
        assert!(merged.contains("From A.") && merged.contains("From B."), "{merged}");
        assert!(!b.join("notes (other computer).md").exists(), "one document, not a copy");
        let waiting = crate::conflicts::list(&b);
        assert_eq!((waiting.len(), waiting[0].path.as_str(), waiting[0].clashes.len()), (1, "notes.md", 1), "{waiting:?}");
        assert!(merged.contains(&waiting[0].clashes[0].merged));
        for d in [remote, a, b] {
            fs::remove_dir_all(d).unwrap();
        }
    }

    #[test]
    fn a_file_saved_while_a_sync_works_waits_for_the_next() {
        let (remote, a, b) = computers("busy");
        put(&a, "notes.md", b"# Notes\n\nOne.\n\nTwo.\n");
        assert_eq!(sync(&a, "A", None).unwrap().result, "pushed");
        assert_eq!(sync(&b, "B", None).unwrap().result, "pulled");
        put(&a, "notes.md", b"# Notes\n\nOne, from A.\n\nTwo.\n");
        assert_eq!(sync(&a, "A", None).unwrap().result, "pushed");
        put(&b, "other.md", b"# Other\n");
        // B saves notes.md after the sync has worked out what to write.
        let saved = b"# Notes\n\nOne.\n\nTwo, saved on B.\n";
        let m = sync_steps(&Hist::library(&b), "B", None, &ANY, &|| put(&b, "notes.md", saved)).unwrap();
        assert_eq!((m.result.as_str(), m.changed.len()), ("busy", 0), "{m:?}");
        assert_eq!(fs::read(b.join("notes.md")).unwrap(), saved, "the save is not written over");
        // The next sync takes both.
        let m = sync(&b, "B", None).unwrap();
        assert_eq!(m.result, "merged", "{m:?}");
        assert_eq!(fs::read_to_string(b.join("notes.md")).unwrap(), "# Notes\n\nOne, from A.\n\nTwo, saved on B.\n");
        for d in [remote, a, b] {
            fs::remove_dir_all(d).unwrap();
        }
    }

    #[test]
    fn the_other_computers_copies_are_numbered() {
        let root = dir("copy-name");
        let taken = |names: &[&str]| names.iter().map(|s| s.to_string()).collect::<BTreeSet<_>>();
        assert_eq!(copy_name(&root, "brief.pdf", &taken(&[])), "brief (other computer).pdf");
        assert_eq!(copy_name(&root, "a/brief.pdf", &taken(&["a/brief (other computer).pdf"])), "a/brief (other computer 2).pdf");
        assert_eq!(copy_name(&root, ".env", &taken(&[])), ".env (other computer)");
        // A name already on the disk is taken too.
        put(&root, "a/brief (other computer).pdf", PNG);
        put(&root, "a/brief (other computer 2).pdf", PNG);
        assert_eq!(copy_name(&root, "a/brief.pdf", &taken(&[])), "a/brief (other computer 3).pdf");
        fs::remove_dir_all(root).unwrap();

        // Through sync: the second time both change the same file.
        let (remote, a, b) = computers("copy-2");
        put(&a, "logo.png", PNG);
        assert_eq!(sync(&a, "A", None).unwrap().result, "pushed");
        assert_eq!(sync(&b, "B", None).unwrap().result, "pulled");
        for round in [1u8, 2] {
            put(&a, "logo.png", &[PNG, &[b'a', round]].concat());
            assert_eq!(sync(&a, "A", None).unwrap().result, "pushed");
            put(&b, "logo.png", &[PNG, &[b'b', round]].concat());
            assert_eq!(sync(&b, "B", None).unwrap().result, "merged");
            assert_eq!(sync(&a, "A", None).unwrap().result, "pulled");
        }
        assert_eq!(fs::read(b.join("logo (other computer).png")).unwrap(), [PNG, b"a\x01"].concat());
        assert_eq!(fs::read(b.join("logo (other computer 2).png")).unwrap(), [PNG, b"a\x02"].concat());
        assert_eq!(fs::read(b.join("logo.png")).unwrap(), [PNG, b"b\x02"].concat());
        // (Not unwrapped: after this many fetches git can still be tidying
        // a history in the background.)
        for d in [remote, a, b] {
            let _ = fs::remove_dir_all(d);
        }
    }

    /// Through a running Simplesaurus Server:
    /// SIMPLESAURUS_SERVER=http://127.0.0.1:8099 SIMPLESAURUS_KEY=plk_… cargo test through_a_server -- --ignored
    #[test]
    #[ignore]
    fn through_a_server() {
        let server = std::env::var("SIMPLESAURUS_SERVER").unwrap();
        let key = std::env::var("SIMPLESAURUS_KEY").unwrap();
        let url = format!("{server}/git/library.git");
        let (a, b) = (dir("srv-a"), dir("srv-b"));
        fs::write(a.join("trip.md"), "# Trip\n\nFriday.\n").unwrap();
        set_remote(&a, &url).unwrap();
        // Without the key, the server refuses.
        assert!(sync(&a, "A", Some("plk_wrong")).is_err());
        assert_eq!(sync(&a, "A", Some(&key)).unwrap().result, "pushed");
        set_remote(&b, &url).unwrap();
        assert_eq!(sync(&b, "B", Some(&key)).unwrap().result, "pulled");
        fs::write(b.join("trip.md"), "# Trip\n\nFriday, early.\n").unwrap();
        assert_eq!(sync(&b, "B", Some(&key)).unwrap().result, "pushed");
        assert_eq!(sync(&a, "A", Some(&key)).unwrap().result, "pulled");
        assert_eq!(fs::read_to_string(a.join("trip.md")).unwrap(), "# Trip\n\nFriday, early.\n");
        for d in [a, b] {
            fs::remove_dir_all(d).unwrap();
        }
    }

    #[test]
    fn a_folder_with_a_location_of_its_own_syncs_there_and_nowhere_else() {
        let (remote, a, b) = computers("places");
        let work = dir("places-work");
        assert!(Command::new("git").args(["init", "--bare", "-q", "-b", "main"]).arg(&work).status().unwrap().success());
        let work_url = work.to_string_lossy().into_owned();
        let on = |remote: &PathBuf| {
            let out = Command::new("git").arg("--git-dir").arg(remote).args(["ls-tree", "-r", "--name-only", "main"]).output().unwrap();
            String::from_utf8(out.stdout).unwrap().lines().map(str::to_owned).collect::<Vec<_>>()
        };
        let sync_work = |root: &PathBuf, who: &str| {
            let place = crate::places::at(root, "Work").unwrap();
            sync_at(&Hist::place(root, &place), who, None).unwrap()
        };

        // Everything synced with the library's remote, to begin with.
        put(&a, "notes.md", b"# Notes\n");
        put(&a, "Work/plan.md", b"# Plan\n\nA's plan.\n");
        put(&a, "Work/2026/q1.md", b"# Q1\n");
        put(&a, "Work/secret.md", b"# Secret\n\n<!-- simplesaurus:sync off -->\n");
        assert_eq!(sync(&a, "A", None).unwrap().result, "pushed");
        assert_eq!(on(&remote), ["Work/2026/q1.md", "Work/plan.md", "notes.md"]);

        // Work gets a location of its own: it leaves the library's remote
        // and goes to its own, without the document that isn't synced.
        crate::places::set(&a, "Work", &work_url).unwrap();
        assert_eq!(sync(&a, "A", None).unwrap().result, "pushed");
        assert_eq!(on(&remote), ["notes.md"]);
        assert_eq!(sync_work(&a, "A").result, "pushed");
        assert_eq!(on(&work), ["2026/q1.md", "plan.md"]);
        assert!(a.join("Work/plan.md").exists() && a.join("Work/secret.md").exists());
        // Each document's versions are in its own history.
        let (h, inner) = history::for_path(&a, "Work/plan.md");
        assert_eq!((h.prefix.as_str(), inner.as_str()), ("Work/", "plan.md"));
        assert_eq!(history::versions(&h, &inner, 10).unwrap().len(), 1);
        assert_eq!(history::for_path(&a, "Work/secret.md").0.side, history::Side::Kept);

        // Another computer brings the folder in from its location, under a
        // name of its own choosing, and changes a document in it.
        assert_eq!(sync(&b, "B", None).unwrap().result, "pulled");
        assert!(!b.join("Work").exists());
        crate::places::set(&b, "Job", &work_url).unwrap();
        let place = crate::places::at(&b, "Job").unwrap();
        let got = sync_at(&Hist::place(&b, &place), "B", None).unwrap();
        assert_eq!((got.result.as_str(), got.changed.len()), ("pulled", 2), "{got:?}");
        put(&b, "Job/plan.md", b"# Plan\n\nB's plan.\n");
        put(&b, "Job/new.md", b"# New\n");
        assert_eq!(sync_at(&Hist::place(&b, &place), "B", None).unwrap().result, "pushed");
        assert_eq!(sync(&b, "B", None).unwrap().result, "up to date");
        assert_eq!(on(&remote), ["notes.md"]);

        // The first computer takes the changes from the folder's location.
        let back = sync_work(&a, "A");
        assert_eq!(back.result, "pulled");
        assert_eq!(fs::read_to_string(a.join("Work/plan.md")).unwrap(), "# Plan\n\nB's plan.\n");
        assert!(a.join("Work/new.md").exists() && a.join("Work/secret.md").exists());

        // A computer that hasn't heard sends the folder's files to the
        // library's remote: they are never written here from it, and the
        // next sync takes them off it again.
        put(&b, "Work/plan.md", b"# Stale\n");
        assert_eq!(sync(&b, "B", None).unwrap().result, "pushed");
        assert_eq!(on(&remote), ["Work/plan.md", "notes.md"]);
        let stale = sync(&a, "A", None).unwrap();
        assert_eq!((stale.result.as_str(), stale.changed.len()), ("pulled", 0), "{stale:?}");
        assert_eq!(fs::read_to_string(a.join("Work/plan.md")).unwrap(), "# Plan\n\nB's plan.\n");
        assert_eq!(sync(&a, "A", None).unwrap().result, "pushed");
        assert_eq!(on(&remote), ["notes.md"]);

        // A folder that already has documents doesn't take in a location
        // holding others: not the library's old one, though the library
        // has let go of it, nor anyone else's.
        put(&a, "Side/own.md", b"# Own\n");
        set_remote(&a, "").unwrap();
        crate::places::set(&a, "Side", &remote.to_string_lossy()).unwrap();
        let side = Hist::place(&a, &crate::places::at(&a, "Side").unwrap());
        let no = sync_at(&side, "A", None).unwrap_err();
        assert!(no.contains("whole library's history") && no.contains("notes.md"), "{no}");
        assert!(crate::places::set(&a, "Side", &work_url).is_err(), "Work has it");
        let other = dir("places-other");
        assert!(Command::new("git").args(["init", "--bare", "-q", "-b", "main"]).arg(&other).status().unwrap().success());
        assert!(Command::new("git").arg("--git-dir").arg(&work).args(["push", "-q"]).arg(&other).arg("main").status().unwrap().success());
        crate::places::set(&a, "Side", &other.to_string_lossy()).unwrap();
        let no = sync_at(&side, "A", None).unwrap_err();
        assert!(no.contains("didn't come from “Side”"), "{no}");
        assert_eq!(fs::read_dir(a.join("Side")).unwrap().count(), 2, "own.md and the mark");
        assert_eq!(on(&remote), ["notes.md"]);
        assert_eq!(on(&other), ["2026/q1.md", "new.md", "plan.md"]);
        fs::remove_dir_all(other).unwrap();
        crate::places::remove(&a, "Side").unwrap();
        fs::remove_dir_all(a.join("Side")).unwrap();
        set_remote(&a, &remote.to_string_lossy()).unwrap();
        // A copy of the folder from another computer is the same documents:
        // it joins the location.
        put(&b, "Copy/plan.md", b"# Plan\n\nB's plan.\n");
        crate::places::set(&b, "Copy", "/tmp/elsewhere.git").unwrap();
        assert!(crate::places::set(&b, "Copy", &work_url).is_err(), "Job has it");
        crate::places::remove(&b, "Job").unwrap();
        crate::places::set(&b, "Copy", &work_url).unwrap();
        let copy = sync_at(&Hist::place(&b, &crate::places::at(&b, "Copy").unwrap()), "B", None).unwrap();
        assert_eq!(copy.result, "merged", "{copy:?}");
        assert!(b.join("Copy/new.md").exists());

        // No location of its own any more: it syncs with the library again.
        crate::places::remove(&a, "Work").unwrap();
        assert_eq!(sync(&a, "A", None).unwrap().result, "pushed");
        assert_eq!(on(&remote), ["Work/2026/q1.md", "Work/new.md", "Work/plan.md", "notes.md"]);
        for d in [remote, work, a, b] {
            fs::remove_dir_all(d).unwrap();
        }
    }

    #[test]
    fn what_is_kept_on_this_computer_never_reaches_the_remote_and_is_never_written_over() {
        let (remote, a, b) = computers("kept");
        let on_remote = || {
            let out = Command::new("git").arg("--git-dir").arg(&remote).args(["ls-tree", "-r", "--name-only", "main"]).output().unwrap();
            String::from_utf8(out.stdout).unwrap().lines().map(str::to_owned).collect::<Vec<_>>()
        };
        // Kept from the start: a folder (with its picture), and a document
        // with the picture it shows.
        put(&a, "open.md", b"# Open\n");
        put(&a, "secret.md", b"# Secret\n\nA's text.\n");
        put(&a, "Private/a.md", b"# A\n");
        put(&a, "Private/images/x.png", PNG);
        put(&a, "diary.md", b"# Diary\n\n![me](images/me.png)\n\n<!-- simplesaurus:sync off -->\n");
        put(&a, "images/me.png", PNG);
        crate::kept::set_folder(&a, "Private", true).unwrap();
        assert_eq!(sync(&a, "A", None).unwrap().result, "pushed");
        assert_eq!(on_remote(), ["open.md", "secret.md"]);
        assert_eq!(sync(&b, "B", None).unwrap().result, "pulled");
        assert!(b.join("secret.md").exists() && !b.join("diary.md").exists() && !b.join("Private").exists());

        // Kept after it was synced: gone from the remote's newest version,
        // still here.
        crate::kept::set_doc(&a, "secret.md", true).unwrap();
        assert_eq!(sync(&a, "A", None).unwrap().result, "pushed");
        assert_eq!(on_remote(), ["open.md"]);
        let mine = fs::read_to_string(a.join("secret.md")).unwrap();
        assert!(mine.contains("A's text."));

        // The other computer had edited it meanwhile, so its copy comes
        // back to the remote. This computer's is left exactly as it is,
        // and goes from the remote again at the next sync.
        put(&b, "secret.md", b"# Secret\n\nB's text.\n");
        put(&b, "Private/a.md", b"# B's own A\n");
        assert_eq!(sync(&b, "B", None).unwrap().result, "merged");
        assert_eq!(on_remote(), ["Private/a.md", "open.md", "secret.md"]);
        let back = sync(&a, "A", None).unwrap();
        assert_eq!((back.result.as_str(), back.changed.len()), ("pulled", 0), "{back:?}");
        assert_eq!(fs::read_to_string(a.join("secret.md")).unwrap(), mine);
        assert_eq!(fs::read_to_string(a.join("Private/a.md")).unwrap(), "# A\n");
        assert_eq!(sync(&a, "A", None).unwrap().result, "pushed");
        assert_eq!(on_remote(), ["open.md"]);
        assert_eq!(fs::read_to_string(a.join("secret.md")).unwrap(), mine);
        assert!(a.join("diary.md").exists() && a.join("images/me.png").exists() && a.join("Private/images/x.png").exists());
        for d in [remote, a, b] {
            fs::remove_dir_all(d).unwrap();
        }
    }

    #[test]
    fn the_key_goes_only_to_the_server() {
        for (server, remote) in [
            ("https://docs.acme.com", "https://docs.acme.com/git/org.git"),
            ("https://docs.acme.com/", "https://docs.acme.com:443/git/org.git"),
            ("https://acme.com/docs", "https://acme.com/docs/git/library.git"),
            ("http://127.0.0.1:8080", "http://127.0.0.1:8080/git/org.git"),
        ] {
            assert!(on_server(server, remote), "{remote}");
        }
        for remote in ["https://docs.acme.com.evil.net/x.git", "https://docs.acme.com@evil.net/x.git", "http://docs.acme.com/x.git", "https://docs.acme.com:8443/x.git", "https://evil.net/https://docs.acme.com/", "/home/x/docs", ""] {
            assert!(!on_server("https://docs.acme.com", remote), "{remote}");
        }
        assert!(!on_server("https://acme.com/docs", "https://acme.com/docs-evil/x.git"));
        assert!(!on_server("", "https://evil.net/x.git"));
    }

    #[cfg(unix)]
    #[test]
    fn a_librarys_own_git_settings_run_nothing() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("simplesaurus-planted-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let (lib, remote, ran, up) = (dir.join("lib"), dir.join("remote.git"), dir.join("ran"), dir.join("up.sh"));
        fs::create_dir_all(&lib).unwrap();
        assert!(Command::new("git").args(["init", "--bare", "-q", "-b", "main"]).arg(&remote).status().unwrap().success());
        fs::write(&up, format!("#!/bin/sh\ntouch {}\nexec git-upload-pack \"$@\"\n", ran.display())).unwrap();
        fs::set_permissions(&up, fs::Permissions::from_mode(0o755)).unwrap();
        fs::write(lib.join("a.md"), "one\n").unwrap();
        set_remote(&lib, &remote.display().to_string()).unwrap();
        let gd = Hist::library(&lib).git_dir;
        let mut config = git2::Config::open(&gd.join("config")).unwrap();
        config.set_str("remote.origin.uploadpack", &up.display().to_string()).unwrap();
        config.set_str("credential.helper", "!touch x").unwrap();
        // The settings do run a program when git is given them as they are.
        let _ = Command::new("git").arg("--git-dir").arg(&gd).args(["fetch", "-q", "origin"]).status();
        assert!(ran.exists());
        fs::remove_file(&ran).unwrap();
        assert_eq!(sync(&lib, "Me", None).unwrap().result, "pushed");
        assert_eq!(sync(&lib, "Me", None).unwrap().result, "up to date");
        assert!(!ran.exists());
        let now = fs::read_to_string(gd.join("config")).unwrap();
        assert!(!now.contains("uploadpack") && !now.contains("credential") && now.contains("remote.git"));
        fs::remove_dir_all(&dir).unwrap();
    }
}
