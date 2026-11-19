//! Citing code from this computer (the citation window's Code tab): a
//! file's text and where it lives in git, so the window can link the chosen
//! lines on GitHub or GitLab at the current commit.

use git2::{Repository, Status};
use serde::Serialize;
use std::path::Path;

#[derive(Serialize, Default)]
pub struct CodeFile {
    pub text: String,
    pub file_name: String,
    /// Path inside the repository ("src/masks.rs"); empty outside git.
    pub path: String,
    /// The repository's web address ("https://gitlab.example.com/dm/repo").
    pub web: Option<String>,
    /// "github", "gitlab" or "other": how line links are written.
    pub host_kind: String,
    /// The host's name for the reference ("GitHub", "gitlab.example.com").
    pub host_name: String,
    /// The repository's owner (group or user), as the author.
    pub owner: String,
    pub commit: String,
    /// The commit's date (YYYY-MM-DD).
    pub date: String,
    /// The file has changes not yet committed: the link shows the committed text.
    pub dirty: bool,
    /// The commit isn't on the remote yet: the link won't work until it's pushed.
    pub unpushed: bool,
}

/// "git@host:group/repo.git" or "https://host/group/repo.git" → the web address.
pub fn web_address(remote: &str) -> Option<String> {
    let r = remote.trim().trim_end_matches('/').trim_end_matches(".git");
    let (host, path) = if let Some(rest) = r.strip_prefix("git@") {
        rest.split_once(':')?
    } else if let Some(rest) = r.strip_prefix("ssh://") {
        let rest = rest.split_once('@').map(|(_, h)| h).unwrap_or(rest);
        let (h, p) = rest.split_once('/')?;
        (h.split(':').next().unwrap_or(h), p)
    } else if let Some(rest) = r.strip_prefix("https://").or_else(|| r.strip_prefix("http://")) {
        let rest = rest.split_once('@').map(|(_, h)| h).unwrap_or(rest);
        rest.split_once('/')?
    } else {
        return None;
    };
    (!host.is_empty() && !path.is_empty()).then(|| format!("https://{host}/{path}"))
}

#[tauri::command]
pub fn code_file(path: String) -> Result<CodeFile, String> {
    let file = Path::new(&path);
    let bytes = std::fs::read(file).map_err(|e| format!("Couldn't read {path}: {e}"))?;
    if bytes.len() > 2_000_000 || bytes.contains(&0) {
        return Err("That doesn't look like a text file.".into());
    }
    let mut out = CodeFile {
        text: String::from_utf8_lossy(&bytes).into_owned(),
        file_name: file.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
        host_kind: "other".into(),
        ..Default::default()
    };
    let Ok(repo) = Repository::discover(file.parent().unwrap_or(file)) else { return Ok(out) };
    let Some(workdir) = repo.workdir() else { return Ok(out) };
    let abs = file.canonicalize().map_err(|e| e.to_string())?;
    let rel = abs.strip_prefix(workdir.canonicalize().map_err(|e| e.to_string())?).map_err(|_| "outside the repository".to_string())?;
    out.path = rel.to_string_lossy().replace('\\', "/");
    if let Ok(head) = repo.head().and_then(|h| h.peel_to_commit()) {
        out.commit = head.id().to_string();
        let secs = head.time().seconds();
        let days = secs.div_euclid(86_400);
        // Days since 1970 → a date (Howard Hinnant's civil-from-days).
        let z = days + 719_468;
        let era = z.div_euclid(146_097);
        let doe = z - era * 146_097;
        let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
        let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
        let mp = (5 * doy + 2) / 153;
        let d = doy - (153 * mp + 2) / 5 + 1;
        let m = if mp < 10 { mp + 3 } else { mp - 9 };
        let y = yoe + era * 400 + i64::from(m <= 2);
        out.date = format!("{y:04}-{m:02}-{d:02}");
        // Pushed? The current branch's upstream has this commit.
        let upstream = (|| {
            let head_ref = repo.head().ok()?;
            let name = String::from_utf8_lossy(head_ref.shorthand_bytes()).into_owned();
            let branch = repo.find_branch(&name, git2::BranchType::Local).ok()?;
            branch.upstream().ok()?.get().target()
        })();
        out.unpushed = match upstream {
            Some(up) => repo.graph_ahead_behind(head.id(), up).map(|(ahead, _)| ahead > 0).unwrap_or(true),
            None => true,
        };
    }
    out.dirty = repo.status_file(rel).map(|s| s.intersects(Status::WT_MODIFIED | Status::INDEX_MODIFIED | Status::WT_NEW | Status::INDEX_NEW)).unwrap_or(false);
    // The remote "origin", else the first there is.
    let mut names: Vec<String> = vec!["origin".into()];
    if let Ok(list) = repo.remotes() {
        names.extend(list.iter().filter_map(|n| n.ok().flatten().map(str::to_owned)));
    }
    let remote = names.iter().find_map(|n| repo.find_remote(n).ok().and_then(|r| r.url().ok().map(str::to_owned)));
    if let Some(web) = remote.as_deref().and_then(web_address) {
        let host = web.trim_start_matches("https://").split('/').next().unwrap_or_default().to_owned();
        out.owner = web.trim_start_matches("https://").split('/').nth(1).unwrap_or_default().to_owned();
        (out.host_kind, out.host_name) = if host == "github.com" {
            ("github".into(), "GitHub".into())
        } else if host == "gitlab.com" {
            ("gitlab".into(), "GitLab".into())
        } else if host == "bitbucket.org" {
            ("other".into(), "Bitbucket".into())
        } else {
            // Self-hosted: most likely GitLab (its links use /-/blob/).
            ("gitlab".into(), host.clone())
        };
        out.web = Some(web);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    #[test]
    fn remotes_become_web_addresses() {
        for (remote, web) in [
            ("git@github.com:rust-lang/regex.git", "https://github.com/rust-lang/regex"),
            ("https://github.com/rust-lang/regex.git", "https://github.com/rust-lang/regex"),
            ("git@git.example.com:dm/core/datamasque.git", "https://git.example.com/dm/core/datamasque"),
            ("ssh://git@git.example.com:2222/dm/repo.git", "https://git.example.com/dm/repo"),
            ("https://oauth2:secret@gitlab.com/group/repo.git", "https://gitlab.com/group/repo"),
        ] {
            assert_eq!(super::web_address(remote).as_deref(), Some(web), "{remote}");
        }
        assert_eq!(super::web_address("/srv/git/repo.git"), None);
    }

    #[test]
    fn a_file_in_a_git_repository_with_a_gitlab_remote() {
        let dir = std::env::temp_dir().join(format!("simplesaurus-code-cite-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("src")).unwrap();
        std::fs::write(dir.join("src/main.rs"), "fn main() {}\n").unwrap();
        let git = |args: &[&str]| assert!(std::process::Command::new("git").args(args).current_dir(&dir).output().unwrap().status.success(), "{args:?}");
        git(&["init", "-q"]);
        git(&["-c", "user.name=T", "-c", "user.email=t@example.org", "add", "."]);
        git(&["-c", "user.name=T", "-c", "user.email=t@example.org", "commit", "-qm", "first"]);
        git(&["remote", "add", "origin", "git@gitlab.example.com:dm/tools/repo.git"]);
        let f = super::code_file(dir.join("src/main.rs").to_string_lossy().into_owned()).unwrap();
        assert_eq!(f.path, "src/main.rs");
        assert_eq!(f.web.as_deref(), Some("https://gitlab.example.com/dm/tools/repo"));
        assert_eq!((f.host_kind.as_str(), f.host_name.as_str(), f.owner.as_str()), ("gitlab", "gitlab.example.com", "dm"));
        assert_eq!(f.commit.len(), 40);
        assert!(!f.dirty && f.unpushed);
        std::fs::write(dir.join("src/main.rs"), "fn main() { changed(); }\n").unwrap();
        assert!(super::code_file(dir.join("src/main.rs").to_string_lossy().into_owned()).unwrap().dirty);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_file_in_this_repository() {
        let here = std::env::current_dir().unwrap().join("src/code_cite.rs");
        let f = super::code_file(here.to_string_lossy().into_owned()).unwrap();
        assert!(f.text.contains("Citing code from this computer"));
        assert_eq!(f.file_name, "code_cite.rs");
    }
}
