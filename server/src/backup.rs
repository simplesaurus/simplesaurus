//! Library backup: each member's library history, kept on the server as a
//! git repository the app syncs with (Settings → Sync with → Use the
//! sharing server). That gives a backup, the full version history, and the
//! same library on every computer the member signs in on.
//!
//! Each organisation's shared folder is a repository too
//! (`data/orgs/<id>/org.git`, at /git/org.git), which all its members sync
//! with; a member whose role is view may fetch from it but not push.
//!
//! Served over git's smart HTTP protocol by the computer's own `git
//! http-backend`, after the member's access key is checked: a member only
//! ever reaches their own library and their own organisation's folder.

use axum::{
    body::{to_bytes, Body},
    http::{header, HeaderMap, Method, StatusCode, Uri},
    response::{IntoResponse, Response},
};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use tokio::io::AsyncWriteExt;
use tokio::process::Command;

/// The biggest push accepted at once (a large first backup included).
pub const MAX_PUSH: usize = 1 << 30;

/// Where a member's library repository lives (made on first use), as
/// `library.git` inside it.
pub fn repo_root(data: &Path, member_hash: &str) -> PathBuf {
    data.join("libraries").join(&member_hash[..32.min(member_hash.len())])
}

/// Where an organisation's shared folder repository lives, as `org.git` inside it.
pub fn org_root(data: &Path, org: &str) -> PathBuf {
    data.join("orgs").join(org)
}

/// One repository to serve: under `root`, named `name` ("library.git",
/// "org.git"), for `member`; `may_push` false refuses changes.
pub struct Repo<'a> {
    pub root: PathBuf,
    pub name: &'a str,
    pub member: &'a str,
    pub may_push: bool,
}

/// Whether a git request is (part of) a push.
fn is_push(uri: &Uri) -> bool {
    uri.path().ends_with("/git-receive-pack") || uri.query().is_some_and(|q| q.split('&').any(|p| p == "service=git-receive-pack"))
}

async fn ensure_repo(root: &Path, name: &str) -> Result<(), String> {
    let repo = root.join(name);
    if repo.join("HEAD").exists() {
        return Ok(());
    }
    tokio::fs::create_dir_all(root).await.map_err(|e| e.to_string())?;
    let out = Command::new("git").args(["init", "--bare", "--quiet", "-b", "main"]).arg(&repo).output().await.map_err(|e| format!("git isn't installed on the server: {e}"))?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).into_owned());
    }
    // Keep everything: no pruning or rewriting from the client side. Check
    // what is pushed, so a malformed tree (a ".." entry, say) is refused.
    for (k, v) in [("receive.denyNonFastForwards", "true"), ("receive.denyDeletes", "true"), ("core.logAllRefUpdates", "true"), ("receive.fsckObjects", "true")] {
        let _ = Command::new("git").arg("--git-dir").arg(&repo).args(["config", k, v]).output().await;
    }
    Ok(())
}

/// Answer a git request for one repository.
pub async fn serve(repo: Repo<'_>, method: Method, uri: Uri, headers: HeaderMap, body: Body) -> Response {
    // /git/library.git/info/refs?service=… → PATH_INFO /library.git/info/refs
    let path_info = uri.path().strip_prefix("/git").unwrap_or("").to_owned();
    if !path_info.starts_with(&format!("/{}/", repo.name)) || path_info.contains("..") {
        return StatusCode::NOT_FOUND.into_response();
    }
    if !repo.may_push && is_push(&uri) {
        return (StatusCode::FORBIDDEN, "You can read this organisation's documents but not change them: your role is view.").into_response();
    }
    if let Err(e) = ensure_repo(&repo.root, repo.name).await {
        return (StatusCode::INTERNAL_SERVER_ERROR, e).into_response();
    }
    let (root, member) = (repo.root, repo.member);
    let body = match to_bytes(body, MAX_PUSH).await {
        Ok(b) => b,
        Err(_) => return (StatusCode::PAYLOAD_TOO_LARGE, "Too much at once").into_response(),
    };
    let h = |k: header::HeaderName| headers.get(k).and_then(|v| v.to_str().ok()).unwrap_or("").to_owned();
    let mut child = match Command::new("git")
        .arg("http-backend")
        .env_clear()
        .env("PATH", std::env::var("PATH").unwrap_or_default())
        .env("GIT_PROJECT_ROOT", &root)
        .env("GIT_HTTP_EXPORT_ALL", "1")
        .env("PATH_INFO", &path_info)
        .env("REQUEST_METHOD", method.as_str())
        .env("QUERY_STRING", uri.query().unwrap_or(""))
        .env("CONTENT_TYPE", h(header::CONTENT_TYPE))
        .env("CONTENT_LENGTH", body.len().to_string())
        .env("HTTP_CONTENT_ENCODING", h(header::CONTENT_ENCODING))
        .env("GIT_PROTOCOL", headers.get("git-protocol").and_then(|v| v.to_str().ok()).unwrap_or(""))
        // An authenticated user: http-backend then allows pushing.
        .env("REMOTE_USER", member)
        .env("REMOTE_ADDR", "127.0.0.1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
    {
        Ok(c) => c,
        Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, format!("git isn't installed on the server: {e}")).into_response(),
    };
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(&body).await;
    }
    let out = match child.wait_with_output().await {
        Ok(o) => o,
        Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()).into_response(),
    };
    cgi_response(&out.stdout)
}

/// A CGI program's output (headers, a blank line, the body) as a response.
fn cgi_response(raw: &[u8]) -> Response {
    let split = raw.windows(4).position(|w| w == b"\r\n\r\n").map(|i| (i, 4)).or_else(|| raw.windows(2).position(|w| w == b"\n\n").map(|i| (i, 2)));
    let Some((at, gap)) = split else { return (StatusCode::BAD_GATEWAY, "git gave no answer").into_response() };
    let head = String::from_utf8_lossy(&raw[..at]);
    let mut res = Response::builder();
    let mut status = StatusCode::OK;
    for line in head.lines() {
        let Some((k, v)) = line.split_once(':') else { continue };
        let (k, v) = (k.trim(), v.trim());
        if k.eq_ignore_ascii_case("Status") {
            status = v.split_whitespace().next().and_then(|c| c.parse().ok()).and_then(|c| StatusCode::from_u16(c).ok()).unwrap_or(StatusCode::OK);
        } else {
            res = res.header(k, v);
        }
    }
    res.status(status).body(Body::from(raw[at + gap..].to_vec())).unwrap_or_else(|_| StatusCode::BAD_GATEWAY.into_response())
}

#[cfg(test)]
mod tests {
    #[test]
    fn pushes_are_told_apart_from_fetches() {
        let u = |s: &str| s.parse::<super::Uri>().unwrap();
        assert!(super::is_push(&u("/git/org.git/info/refs?service=git-receive-pack")));
        assert!(super::is_push(&u("/git/org.git/git-receive-pack")));
        assert!(!super::is_push(&u("/git/org.git/info/refs?service=git-upload-pack")));
        assert!(!super::is_push(&u("/git/org.git/git-upload-pack")));
    }

    #[test]
    fn cgi_output_becomes_a_response() {
        let r = super::cgi_response(b"Status: 404 Not Found\r\nContent-Type: text/plain\r\n\r\nnope");
        assert_eq!(r.status(), 404);
        assert_eq!(r.headers()["content-type"], "text/plain");
    }

    #[tokio::test]
    async fn new_repositories_check_what_is_pushed() {
        let root = std::env::temp_dir().join(format!("simplesaurus-server-fsck-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        super::ensure_repo(&root, "org.git").await.unwrap();
        let out = std::process::Command::new("git").arg("--git-dir").arg(root.join("org.git")).args(["config", "receive.fsckObjects"]).output().unwrap();
        assert_eq!(String::from_utf8_lossy(&out.stdout).trim(), "true");
        std::fs::remove_dir_all(&root).unwrap();
    }
}
