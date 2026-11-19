//! Syncing the library's history with a git remote (GitHub, GitLab, a
//! company or home server, a folder): so a library can be backed up and
//! used on several computers, working offline in between.
//!
//! A sync: commit what changed here; fetch the remote; then
//! - the remote has nothing new: push;
//! - only the remote has changes: bring them into the library;
//! - both have: merge document by document (merge.rs). Edits to different
//!   places combine; where both computers changed the same lines, this
//!   computer's text stays and the other's is shown as suggestions. A
//!   document deleted on one side but edited on the other is kept.
//!
//! Fetching and pushing use the computer's own `git` command, so the
//! sign-in people already have for their remote (SSH keys, `gh auth
//! login`, a credential helper) just works. Everything else is done here.

use crate::{history, merge};
use git2::{ObjectType, Repository, Signature, Tree};
use serde::Serialize;
use std::collections::BTreeSet;
use std::fs;
use std::path::Path;
use std::process::Command;

const BRANCH: &str = "main";
const REMOTE_REF: &str = "refs/remotes/origin/main";

#[derive(Serialize, Debug, Default, Clone)]
pub struct Outcome {
    /// "pushed", "pulled", "merged", "up to date", "busy".
    pub result: String,
    /// Documents changed in the library by the sync.
    pub changed: Vec<String>,
    /// Documents where both sides changed the same lines (now suggestions).
    pub with_suggestions: Vec<String>,
}

/// Sign-in for the remote, when it is a Simplesaurus Server: its access key,
/// sent as a header for this sync only (never written into the URL or the
/// repository's settings).
static AUTH: std::sync::Mutex<Option<String>> = std::sync::Mutex::new(None);

fn git(root: &Path, args: &[&str]) -> Result<String, String> {
    let gd = root.join(history::DIR).join("history.git");
    let mut cmd = Command::new("git");
    if let Some(key) = AUTH.lock().unwrap().clone() {
        cmd.arg("-c").arg(format!("http.extraHeader=Authorization: Bearer {key}"));
    }
    let out = cmd
        .arg("--git-dir")
        .arg(&gd)
        .arg("--work-tree")
        .arg(root)
        .args(args)
        // Never wait for a password prompt nobody will see.
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_SSH_COMMAND", "ssh -o BatchMode=yes")
        .output()
        .map_err(|_| "Syncing needs git installed on this computer (git-scm.com).".to_string())?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).into_owned())
    } else {
        let err = String::from_utf8_lossy(&out.stderr);
        let last = err.lines().filter(|l| !l.trim().is_empty()).last().unwrap_or("git failed").trim().to_owned();
        Err(if err.contains("Authentication failed") || err.contains("could not read Username") || err.contains("Permission denied") {
            format!("The remote refused to let this computer in. Set up git's sign-in for it (an SSH key, or `gh auth login` for GitHub), then sync again. ({last})")
        } else {
            last
        })
    }
}

/// Point the history at `url` (empty: stop syncing).
pub fn set_remote(root: &Path, url: &str) -> Result<(), String> {
    let repo = history::open(root)?;
    let url = url.trim();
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

fn blob_text(repo: &Repository, tree: &Tree, path: &str) -> Option<String> {
    let e = tree.get_path(Path::new(path)).ok()?;
    if e.kind() != Some(ObjectType::Blob) {
        return None;
    }
    repo.find_blob(e.id()).ok().map(|b| String::from_utf8_lossy(b.content()).into_owned())
}

fn files(repo: &Repository, tree: &Tree) -> BTreeSet<String> {
    let mut out = BTreeSet::new();
    let _ = tree.walk(git2::TreeWalkMode::PreOrder, |dir, e| {
        if e.kind() == Some(ObjectType::Blob) {
            out.insert(format!("{dir}{}", e.name().unwrap_or("")));
        }
        git2::TreeWalkResult::Ok
    });
    let _ = repo;
    out
}

/// Sync now. `author` names this computer's person in a merge; `key` is the
/// access key when the remote is a Simplesaurus Server.
pub fn sync_with_key(root: &Path, author: &str, key: Option<&str>) -> Result<Outcome, String> {
    *AUTH.lock().unwrap() = key.map(str::to_owned);
    let r = sync(root, author);
    *AUTH.lock().unwrap() = None;
    r
}

/// Sync now. `author` names this computer's person in a merge.
pub fn sync(root: &Path, author: &str) -> Result<Outcome, String> {
    history::commit(root, author)?;
    let repo = history::open(root)?;
    if repo.find_remote("origin").is_err() {
        return Err("No remote to sync with: add one in Settings → History.".into());
    }
    git(root, &["fetch", "--quiet", "origin"])?;
    let local = repo.head().ok().and_then(|h| h.peel_to_commit().ok());
    let remote = repo.find_reference(REMOTE_REF).ok().and_then(|r| r.peel_to_commit().ok());
    let (local, remote) = match (local, remote) {
        (Some(l), Some(r)) => (l, r),
        // Nothing on the remote yet: send what we have.
        (Some(_), None) => {
            git(root, &["push", "--quiet", "origin", &format!("HEAD:{BRANCH}")])?;
            return Ok(Outcome { result: "pushed".into(), ..Default::default() });
        }
        (None, None) => return Ok(Outcome { result: "up to date".into(), ..Default::default() }),
        // No history here yet (a new computer): take the remote's, adding its
        // documents beside any already in the folder.
        (None, Some(r)) => {
            let theirs = r.tree().map_err(|e| e.to_string())?;
            let mut changed = Vec::new();
            for path in files(&repo, &theirs) {
                let file = root.join(&path);
                if file.exists() {
                    continue;
                }
                if let Some(dir) = file.parent() {
                    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
                }
                fs::write(&file, blob_text(&repo, &theirs, &path).unwrap_or_default()).map_err(|e| e.to_string())?;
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
    if base == Some(remote.id()) {
        git(root, &["push", "--quiet", "origin", &format!("HEAD:{BRANCH}")])?;
        return Ok(Outcome { result: "pushed".into(), ..Default::default() });
    }
    let ours = local.tree().map_err(|e| e.to_string())?;
    let theirs = remote.tree().map_err(|e| e.to_string())?;
    let base_tree = match base {
        Some(b) => Some(repo.find_commit(b).and_then(|c| c.tree()).map_err(|e| e.to_string())?),
        None => None,
    };
    let fast_forward = base == Some(local.id());

    // What each file becomes.
    let mut writes: Vec<(String, Option<String>)> = Vec::new();
    let mut with_suggestions = Vec::new();
    let all: BTreeSet<String> = files(&repo, &ours).union(&files(&repo, &theirs)).cloned().collect();
    for path in all {
        let o = blob_text(&repo, &ours, &path);
        let t = blob_text(&repo, &theirs, &path);
        let b = base_tree.as_ref().and_then(|bt| blob_text(&repo, bt, &path));
        let result = match (&b, &o, &t) {
            _ if o == t => continue,
            (_, _, _) if t == b => continue,     // only we changed it
            (_, _, _) if o == b => t.clone(),    // only they changed it (or deleted it)
            (_, Some(o), None) => Some(o.clone()), // deleted there, edited here: keep
            (_, None, Some(t)) => Some(t.clone()), // deleted here, edited there: keep
            (b, Some(o), Some(t)) => {
                let m = merge::merge3(b.as_deref().unwrap_or(""), o, t);
                if m.conflicts > 0 {
                    with_suggestions.push(path.clone());
                }
                Some(m.text)
            }
            (_, None, None) => continue,
        };
        if result != o {
            writes.push((path, result));
        }
    }

    // Edited while we were working it out? Then not now: next time.
    for (path, _) in &writes {
        let on_disk = fs::read_to_string(root.join(path)).ok();
        if on_disk != blob_text(&repo, &ours, path) {
            return Ok(Outcome { result: "busy".into(), ..Default::default() });
        }
    }
    for (path, text) in &writes {
        let file = root.join(path);
        match text {
            Some(t) => {
                if let Some(dir) = file.parent() {
                    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
                }
                fs::write(&file, t).map_err(|e| e.to_string())?;
            }
            None => {
                let _ = fs::remove_file(&file);
            }
        }
    }
    let changed: Vec<String> = writes.iter().map(|(p, _)| p.clone()).collect();

    // Record it: the remote's commit moved to, or a merge of both.
    let mut index = repo.index().map_err(|e| e.to_string())?;
    if fast_forward {
        repo.reference(&format!("refs/heads/{BRANCH}"), remote.id(), true, "sync: fast-forward").map_err(|e| e.to_string())?;
        repo.set_head(&format!("refs/heads/{BRANCH}")).map_err(|e| e.to_string())?;
        index.read_tree(&theirs).map_err(|e| e.to_string())?;
        index.write().map_err(|e| e.to_string())?;
        return Ok(Outcome { result: "pulled".into(), changed, with_suggestions });
    }
    index.add_all(["*"].iter(), git2::IndexAddOption::DEFAULT, None).map_err(|e| e.to_string())?;
    index.update_all(["*"].iter(), None).map_err(|e| e.to_string())?;
    index.write().map_err(|e| e.to_string())?;
    let tree = repo.find_tree(index.write_tree().map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    let name = if author.trim().is_empty() { "Simplesaurus" } else { author.trim() };
    let sig = Signature::now(name, "simplesaurus@localhost").map_err(|e| e.to_string())?;
    let msg = if with_suggestions.is_empty() {
        "Merged changes from another computer\n".to_owned()
    } else {
        format!("Merged changes from another computer (overlapping edits shown as suggestions)\n\n{}\n", with_suggestions.join("\n"))
    };
    repo.commit(Some("HEAD"), &sig, &sig, &msg, &tree, &[&local, &remote]).map_err(|e| e.to_string())?;
    git(root, &["push", "--quiet", "origin", &format!("HEAD:{BRANCH}")])?;
    Ok(Outcome { result: "merged".into(), changed, with_suggestions })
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
        assert_eq!(sync(&a, "A").unwrap().result, "pushed");
        // Computer B, a new computer, brings it down.
        set_remote(&b, &url).unwrap();
        let first = sync(&b, "B").unwrap();
        assert_eq!(first.result, "pulled", "{first:?}");
        assert_eq!(fs::read_to_string(b.join("notes.md")).unwrap(), "# Notes\n\nFirst.\n\nSecond.\n\nThird.\n");

        // Both edit offline: different places, and the same line.
        fs::write(a.join("notes.md"), "# Notes\n\nFirst, from A.\n\nSecond, A's way.\n\nThird.\n").unwrap();
        fs::write(a.join("only-a.md"), "# Only on A\n").unwrap();
        fs::write(b.join("notes.md"), "# Notes\n\nFirst.\n\nSecond, B's way.\n\nThird, from B.\n").unwrap();
        assert_eq!(sync(&a, "A").unwrap().result, "pushed");
        let m = sync(&b, "B").unwrap();
        assert_eq!(m.result, "merged");
        assert_eq!(m.with_suggestions, ["notes.md"]);
        let merged = fs::read_to_string(b.join("notes.md")).unwrap();
        assert!(merged.contains("First, from A."), "{merged}");
        assert!(merged.contains("Third, from B."), "{merged}");
        assert!(merged.contains("Second, <!--del-->B's <!--/del--><!--add: A's -->way."), "{merged}");
        assert!(b.join("only-a.md").exists());

        // A gets the merge back.
        let back = sync(&a, "A").unwrap();
        assert_eq!(back.result, "pulled");
        assert_eq!(fs::read_to_string(a.join("notes.md")).unwrap(), merged);
        assert_eq!(sync(&a, "A").unwrap().result, "up to date");
        for d in [remote, a, b] {
            fs::remove_dir_all(d).unwrap();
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
        assert!(sync_with_key(&a, "A", Some("plk_wrong")).is_err());
        assert_eq!(sync_with_key(&a, "A", Some(&key)).unwrap().result, "pushed");
        set_remote(&b, &url).unwrap();
        assert_eq!(sync_with_key(&b, "B", Some(&key)).unwrap().result, "pulled");
        fs::write(b.join("trip.md"), "# Trip\n\nFriday, early.\n").unwrap();
        assert_eq!(sync_with_key(&b, "B", Some(&key)).unwrap().result, "pushed");
        assert_eq!(sync_with_key(&a, "A", Some(&key)).unwrap().result, "pulled");
        assert_eq!(fs::read_to_string(a.join("trip.md")).unwrap(), "# Trip\n\nFriday, early.\n");
        for d in [a, b] {
            fs::remove_dir_all(d).unwrap();
        }
    }
}
