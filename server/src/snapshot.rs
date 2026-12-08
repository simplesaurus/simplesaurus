//! Backups of the server's own data: `simplesaurus-server backup`, Back up
//! now in the admin window, and one a day while the server runs.
//!
//! A backup is a folder `backup-<seconds since 1970>` holding the state
//! file, the documents kept open live (`rooms/`), and each repository (a
//! member's library, an organisation's shared folder) as one git bundle,
//! which git writes whole and consistent even while someone is pushing.
//! The newest [`KEPT`] are kept. They go in `SIMPLESAURUS_BACKUPS`, else
//! `backups/` inside the data folder: that protects against a mistake or
//! a damaged file, not against losing the disk, so the admin window says
//! which it is. `simplesaurus-server restore <backup>` makes a data
//! folder from one.

use std::path::{Path, PathBuf};
use std::process::Command;

/// How many backups are kept.
pub const KEPT: usize = 7;
/// A backup is made once this long has passed since the last (a day).
pub const EVERY: u64 = 24 * 60 * 60;

/// Where backups go, and whether that is outside the data folder.
pub fn place(data: &Path) -> (PathBuf, bool) {
    match std::env::var("SIMPLESAURUS_BACKUPS").ok().filter(|d| !d.trim().is_empty()) {
        Some(d) => (PathBuf::from(d), true),
        None => (data.join("backups"), false),
    }
}

/// A backup that was made.
#[derive(serde::Serialize, Clone, Debug)]
pub struct Made {
    /// When (seconds since 1970).
    pub at: u64,
    pub bytes: u64,
    /// How many repositories it holds.
    pub repositories: usize,
    #[serde(skip)]
    pub dir: PathBuf,
}

fn size(dir: &Path) -> u64 {
    let Ok(entries) = std::fs::read_dir(dir) else { return 0 };
    entries.flatten().map(|e| if e.path().is_dir() { size(&e.path()) } else { e.metadata().map(|m| m.len()).unwrap_or(0) }).sum()
}

fn copy_dir(from: &Path, to: &Path) -> Result<(), String> {
    let Ok(entries) = std::fs::read_dir(from) else { return Ok(()) };
    std::fs::create_dir_all(to).map_err(|e| e.to_string())?;
    for e in entries.flatten() {
        let (src, dst) = (e.path(), to.join(e.file_name()));
        if src.is_dir() {
            copy_dir(&src, &dst)?;
        } else {
            std::fs::copy(&src, &dst).map_err(|e| format!("{}: {e}", src.display()))?;
        }
    }
    Ok(())
}

/// The repositories under `data`: (kind folder, id, repository).
fn repositories(data: &Path) -> Vec<(&'static str, String, PathBuf)> {
    let mut out = Vec::new();
    for (kind, name) in [("libraries", "library.git"), ("orgs", "org.git")] {
        let Ok(entries) = std::fs::read_dir(data.join(kind)) else { continue };
        let mut ids: Vec<_> = entries.flatten().map(|e| e.file_name().to_string_lossy().into_owned()).collect();
        ids.sort();
        for id in ids {
            let repo = data.join(kind).join(&id).join(name);
            if repo.join("HEAD").exists() {
                out.push((kind, id, repo));
            }
        }
    }
    out
}

fn git(args: &[&std::ffi::OsStr]) -> Result<std::process::Output, String> {
    Command::new("git").args(args).output().map_err(|e| format!("git isn't installed on the server: {e}"))
}

/// The backups in `to`, oldest first: (when, folder).
pub fn list(to: &Path) -> Vec<(u64, PathBuf)> {
    let Ok(entries) = std::fs::read_dir(to) else { return Vec::new() };
    let mut all: Vec<(u64, PathBuf)> =
        entries.flatten().filter_map(|e| Some((e.file_name().to_str()?.strip_prefix("backup-")?.parse().ok()?, e.path()))).filter(|(_, p)| p.join("state.json").exists()).collect();
    all.sort();
    all
}

/// The newest backup in `to`, if there is one.
pub fn last(to: &Path) -> Option<Made> {
    let (at, dir) = list(to).pop()?;
    let repositories = ["libraries", "orgs"].iter().map(|k| std::fs::read_dir(dir.join(k)).map(|d| d.count()).unwrap_or(0)).sum();
    Some(Made { at, bytes: size(&dir), repositories, dir })
}

/// Back up `data` into `to`, at time `at`, and drop all but the newest [`KEPT`].
pub fn make(data: &Path, to: &Path, at: u64) -> Result<Made, String> {
    let state = data.join("state.json");
    if !state.exists() {
        return Err("There is nothing to back up yet: the server isn't set up.".into());
    }
    let dir = to.join(format!("backup-{at}"));
    let partial = to.join(format!("partial-{at}"));
    let _ = std::fs::remove_dir_all(&partial);
    std::fs::create_dir_all(&partial).map_err(|e| format!("{}: {e}", to.display()))?;
    let made = (|| {
        std::fs::copy(&state, partial.join("state.json")).map_err(|e| e.to_string())?;
        copy_dir(&data.join("rooms"), &partial.join("rooms"))?;
        let mut repositories = 0;
        for (kind, id, repo) in repositories_with_history(data)? {
            std::fs::create_dir_all(partial.join(kind)).map_err(|e| e.to_string())?;
            let bundle = partial.join(kind).join(format!("{id}.bundle"));
            let out = git(&["--git-dir".as_ref(), repo.as_os_str(), "bundle".as_ref(), "create".as_ref(), bundle.as_os_str(), "--all".as_ref()])?;
            if !out.status.success() {
                return Err(format!("{kind}/{id}: {}", String::from_utf8_lossy(&out.stderr).trim()));
            }
            repositories += 1;
        }
        Ok(repositories)
    })();
    let repositories = match made {
        Ok(n) => n,
        Err(e) => {
            let _ = std::fs::remove_dir_all(&partial);
            return Err(e);
        }
    };
    // Whole, then named: a backup that stopped half way is never listed.
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::rename(&partial, &dir).map_err(|e| e.to_string())?;
    let all = list(to);
    for (_, old) in all.iter().take(all.len().saturating_sub(KEPT)) {
        let _ = std::fs::remove_dir_all(old);
    }
    Ok(Made { at, bytes: size(&dir), repositories, dir })
}

/// The repositories that have anything in them (git won't bundle an empty one).
fn repositories_with_history(data: &Path) -> Result<Vec<(&'static str, String, PathBuf)>, String> {
    let mut out = Vec::new();
    for (kind, id, repo) in repositories(data) {
        let refs = git(&["--git-dir".as_ref(), repo.as_os_str(), "for-each-ref".as_ref(), "--count=1".as_ref()])?;
        if !refs.stdout.is_empty() {
            out.push((kind, id, repo));
        }
    }
    Ok(out)
}

/// Make a data folder at `data` from the backup `from`. `data` must not
/// hold a server already.
pub fn restore(from: &Path, data: &Path) -> Result<usize, String> {
    if !from.join("state.json").exists() {
        return Err(format!("{} isn't a backup: it has no state.json.", from.display()));
    }
    if data.join("state.json").exists() {
        return Err(format!("{} already holds a server. Restore into an empty folder, then point the server at it.", data.display()));
    }
    std::fs::create_dir_all(data).map_err(|e| e.to_string())?;
    std::fs::copy(from.join("state.json"), data.join("state.json")).map_err(|e| e.to_string())?;
    copy_dir(&from.join("rooms"), &data.join("rooms"))?;
    let mut restored = 0;
    for (kind, name) in [("libraries", "library.git"), ("orgs", "org.git")] {
        let Ok(entries) = std::fs::read_dir(from.join(kind)) else { continue };
        for e in entries.flatten() {
            let bundle = e.path();
            let Some(id) = bundle.file_name().and_then(|n| n.to_str()).and_then(|n| n.strip_suffix(".bundle")).map(str::to_owned) else { continue };
            let repo = data.join(kind).join(&id).join(name);
            std::fs::create_dir_all(repo.parent().unwrap()).map_err(|e| e.to_string())?;
            let out = git(&["clone".as_ref(), "--bare".as_ref(), "--quiet".as_ref(), bundle.as_os_str(), repo.as_os_str()])?;
            if !out.status.success() {
                return Err(format!("{kind}/{id}: {}", String::from_utf8_lossy(&out.stderr).trim()));
            }
            // As the server makes a repository (backup.rs), and not tied to the bundle.
            for args in [["remote", "remove", "origin"], ["config", "receive.denyNonFastForwards", "true"], ["config", "receive.denyDeletes", "true"], ["config", "core.logAllRefUpdates", "true"], ["config", "receive.fsckObjects", "true"]] {
                let mut all: Vec<&std::ffi::OsStr> = vec!["--git-dir".as_ref(), repo.as_os_str()];
                all.extend(args.iter().map(|a| a.as_ref() as &std::ffi::OsStr));
                let _ = git(&all);
            }
            restored += 1;
        }
    }
    Ok(restored)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(dir: &Path, args: &[&str]) -> String {
        let out = Command::new("git").current_dir(dir).args(args).env("GIT_AUTHOR_NAME", "T").env("GIT_AUTHOR_EMAIL", "t@example.com").env("GIT_COMMITTER_NAME", "T").env("GIT_COMMITTER_EMAIL", "t@example.com").output().unwrap();
        assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
        String::from_utf8_lossy(&out.stdout).trim().to_owned()
    }

    #[test]
    fn a_backup_holds_everything_and_restores_to_the_same_server() {
        let root = std::env::temp_dir().join(format!("simplesaurus-snapshot-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let (data, to) = (root.join("data"), root.join("backups"));
        std::fs::create_dir_all(data.join("rooms")).unwrap();
        std::fs::write(data.join("state.json"), "{\"orgs\":[],\"members\":[]}").unwrap();
        std::fs::write(data.join("rooms/a.bin"), b"live").unwrap();
        // An organisation's folder with a commit, and a library nobody has pushed to.
        let org = data.join("orgs/acme/org.git");
        std::fs::create_dir_all(&org).unwrap();
        run(&org, &["init", "--bare", "--quiet", "-b", "main"]);
        let work = root.join("work");
        std::fs::create_dir_all(&work).unwrap();
        run(&work, &["init", "--quiet", "-b", "main"]);
        std::fs::write(work.join("plan.md"), "# Plan\n").unwrap();
        run(&work, &["add", "."]);
        run(&work, &["commit", "--quiet", "-m", "one"]);
        run(&work, &["push", "--quiet", org.to_str().unwrap(), "main"]);
        let empty = data.join("libraries/abc/library.git");
        std::fs::create_dir_all(&empty).unwrap();
        run(&empty, &["init", "--bare", "--quiet", "-b", "main"]);

        let made = make(&data, &to, 1000).unwrap();
        assert_eq!((made.repositories, made.dir.join("orgs/acme.bundle").exists(), made.dir.join("rooms/a.bin").exists()), (1, true, true));
        assert_eq!(last(&to).map(|m| (m.at, m.repositories)), Some((1000, 1)));
        // Only the newest are kept, and a half-made one is never listed.
        for at in 1001..1010 {
            make(&data, &to, at).unwrap();
        }
        std::fs::create_dir_all(to.join("partial-2000")).unwrap();
        assert_eq!(list(&to).iter().map(|b| b.0).collect::<Vec<_>>(), (1003..1010).collect::<Vec<_>>());

        // Restored into an empty folder: the same state, live documents and history; never over a server.
        let again = root.join("restored");
        assert_eq!(restore(&last(&to).unwrap().dir, &again), Ok(1));
        assert_eq!(std::fs::read(again.join("state.json")).unwrap(), std::fs::read(data.join("state.json")).unwrap());
        assert_eq!(std::fs::read(again.join("rooms/a.bin")).unwrap(), b"live");
        let restored = again.join("orgs/acme/org.git");
        assert_eq!(run(&restored, &["rev-parse", "main"]), run(&org, &["rev-parse", "main"]));
        assert_eq!(run(&restored, &["config", "receive.denyDeletes"]), "true");
        assert!(restore(&last(&to).unwrap().dir, &again).is_err() && restore(&root.join("nothing"), &root.join("x")).is_err());
        std::fs::remove_dir_all(&root).unwrap();
    }
}
