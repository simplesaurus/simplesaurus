//! Add-ons: programs of their own that add blocks, commands and more to
//! Simplesaurus (src/addons/ says what they can do). This side only finds
//! them and runs them: each is started with Node.js, and the lines it
//! writes to its standard output reach the window as `addon-line` events,
//! where src/addons/host.ts reads them as protocol messages and answers;
//! the window's lines go back with `addon_send`.
//!
//! Add-ons live in the add-ons folder beside the settings, never in the
//! library: the library syncs, and a folder a colleague pushes must not be
//! able to start a program here.
//!
//! Each runs sandboxed, as the command runs them (cli/sandbox.ts says how
//! and why): Node.js's permission model lets it read its own folder, read
//! and write its data folder (<config>/simplesaurus/addon-data/<id>), and
//! reach the network only if its addon.json asks and the person hasn't
//! kept it offline, and nothing else; its environment has none of the
//! person's; and one whose folders hold a link isn't started.

use crate::quiet::background;
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, State};

/// The add-ons folder: <config>/simplesaurus/addons, as the command has it.
pub fn folder() -> Option<PathBuf> {
    dirs::config_dir().map(|d| d.join("simplesaurus").join("addons"))
}

/// An add-on's folder and its addon.json as written; the window checks it
/// (src/addons/manifest.ts), so the rules are in one place.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Entry {
    pub folder: String,
    pub dir: String,
    pub manifest: Option<String>,
}

/// Every folder in `root` that may be an add-on, by name.
pub fn list_in(root: &Path) -> Vec<Entry> {
    let Ok(entries) = fs::read_dir(root) else { return Vec::new() };
    let mut found: Vec<Entry> = entries
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        .filter_map(|e| {
            let folder = e.file_name().into_string().ok()?;
            if folder.starts_with('.') {
                return None;
            }
            Some(Entry { dir: e.path().display().to_string(), manifest: fs::read_to_string(e.path().join("addon.json")).ok(), folder })
        })
        .collect();
    found.sort_by(|a, b| a.folder.cmp(&b.folder));
    found
}

/// The add-ons folder, made if it isn't there, for Settings to show.
#[tauri::command(async)]
pub fn addons_folder() -> Option<String> {
    let f = folder()?;
    let _ = fs::create_dir_all(&f);
    Some(f.display().to_string())
}

#[tauri::command(async)]
pub fn addons_list() -> Vec<Entry> {
    folder().map(|f| list_in(&f)).unwrap_or_default()
}

/// The most of an add-on's panel page read.
const MAX_PAGE: u64 = 4 * 1024 * 1024;

/// An add-on's panel page (contributes.panel.page), a file inside its
/// folder, for the panel beside the document (src/addons/panel.ts).
#[tauri::command(async)]
pub fn addon_panel_page(id: String, page: String) -> Result<String, String> {
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-') {
        return Err("no such add-on".into());
    }
    let root = folder().ok_or("no settings folder")?;
    let file = program_in(&root.join(&id), &page).map_err(|e| e.replace("its program", "its panel page"))?;
    if fs::metadata(&file).map_err(|e| e.to_string())?.len() > MAX_PAGE {
        return Err("its panel page is larger than 4 MB".into());
    }
    fs::read_to_string(&file).map_err(|e| format!("couldn't read its panel page: {e}"))
}

/// The program `main` names, inside the add-on's folder `dir`: a relative
/// path with no "..", which once links are followed is still inside.
pub fn program_in(dir: &Path, main: &str) -> Result<PathBuf, String> {
    let rel = Path::new(main);
    if main.is_empty() || !rel.components().all(|c| matches!(c, Component::Normal(_))) {
        return Err(format!("its program {main} isn't a path inside its folder"));
    }
    let base = dir.canonicalize().map_err(|e| e.to_string())?;
    let program = base.join(rel).canonicalize().map_err(|_| format!("its program {main} isn't there"))?;
    if !program.starts_with(&base) || !program.is_file() {
        return Err(format!("its program {main} isn't a file inside its folder"));
    }
    Ok(program)
}

/// Its data folder, beside the add-ons.
pub fn data_dir(root: &Path, id: &str) -> PathBuf {
    root.parent().unwrap_or(root).join("addon-data").join(id)
}

/// The first link in `dir`, searched through.
pub fn link_in(dir: &Path) -> Option<PathBuf> {
    for e in fs::read_dir(dir).ok()?.flatten() {
        let t = e.file_type().ok()?;
        if t.is_symlink() {
            return Some(e.path());
        }
        if t.is_dir() {
            if let Some(l) = link_in(&e.path()) {
                return Some(l);
            }
        }
    }
    None
}

/// Node.js's arguments for the sandbox: as `sandboxArgs` in cli/sandbox.ts.
pub fn sandbox_args(dir: &Path, data: &Path, program: &Path, network: &[String]) -> Vec<String> {
    let mut args = vec![
        "--permission".into(),
        format!("--allow-fs-read={}", dir.display()),
        format!("--allow-fs-read={}", data.display()),
        format!("--allow-fs-write={}", data.display()),
    ];
    args.extend(network.iter().cloned());
    args.push(program.display().to_string());
    args
}

/// Whether Node.js `version` (as `node --version` says it) can keep a
/// program off the network: from 25. As `blocksNetwork` in cli/sandbox.ts.
pub fn blocks_network(version: &str) -> bool {
    let v = version.trim().trim_start_matches('v');
    v.split('.').next().and_then(|m| m.parse::<u32>().ok()).is_some_and(|m| m >= 25)
}

/// The network's part of the arguments, as `networkArgs` in cli/sandbox.ts:
/// --allow-net if it may connect and Node.js knows the flag; an error if it
/// may not connect and this Node.js can't stop it.
pub fn network_args(network: bool, version: &str) -> Result<Vec<String>, String> {
    if blocks_network(version) {
        return Ok(if network { vec!["--allow-net".into()] } else { vec![] });
    }
    if network {
        return Ok(vec![]);
    }
    Err(format!("it isn't allowed the internet, and the Node.js it would run with ({}) can't keep it off: that needs Node.js 25 or newer", version.trim()))
}

/// Whether the add-on asks for the network: it lists "network", or it was
/// written for API 1, when every add-on could (src/addons/manifest.ts).
pub fn asks_network(manifest: &serde_json::Value) -> bool {
    manifest.get("api").and_then(|a| a.as_u64()) == Some(1)
        || manifest.get("permissions").and_then(|p| p.as_array()).is_some_and(|p| p.iter().any(|x| x.as_str() == Some("network")))
}

/// Whether the person kept the add-on `id` offline, in its Settings page.
pub(crate) fn kept_offline(id: &str) -> bool {
    crate::config::read_config().get("addonsOffline").and_then(|o| o.as_array()).is_some_and(|o| o.iter().any(|x| x.as_str() == Some(id)))
}

/// What `node --version` says, asked once for each Node.js.
fn node_version(node: &str) -> String {
    static SEEN: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);
    let mut seen = SEEN.lock().unwrap_or_else(|e| e.into_inner());
    let seen = seen.get_or_insert_with(HashMap::new);
    if let Some(v) = seen.get(node) {
        return v.clone();
    }
    let v = background(Command::new(node)).arg("--version").stdin(Stdio::null()).output().map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string()).unwrap_or_default();
    seen.insert(node.to_owned(), v.clone());
    v
}

/// The add-on's environment: as `sandboxEnv` in cli/sandbox.ts.
pub fn sandbox_env(data: &Path) -> Vec<(String, String)> {
    let tmp = data.join("tmp").display().to_string();
    let home = data.display().to_string();
    let mut env = vec![("HOME".into(), home.clone()), ("USERPROFILE".into(), home), ("TMPDIR".into(), tmp.clone()), ("TMP".into(), tmp.clone()), ("TEMP".into(), tmp), ("NODE_OPTIONS".into(), String::new())];
    for k in ["SystemRoot", "SYSTEMROOT", "windir", "WINDIR", "LANG", "LC_ALL", "TZ"] {
        if let Ok(v) = std::env::var(k) {
            env.push((k.to_owned(), v));
        }
    }
    env
}

/// A real path as Node.js's --allow-fs-read takes it: on Windows without
/// the `\\?\` that canonicalize puts before a drive's paths.
fn real(p: &Path) -> Result<PathBuf, String> {
    let r = p.canonicalize().map_err(|e| e.to_string())?;
    let s = r.display().to_string();
    Ok(match s.strip_prefix(r"\\?\") {
        Some(rest) if !rest.starts_with("UNC\\") => PathBuf::from(rest),
        _ => r,
    })
}

/// The add-on's folders made ready: its data folder made, both as their
/// real paths, and refused if either holds a link.
pub(crate) fn prepare(dir: &Path, data: &Path) -> Result<(PathBuf, PathBuf), String> {
    fs::create_dir_all(data.join("tmp")).map_err(|e| format!("couldn't make its data folder: {e}"))?;
    let (dir, data) = (real(dir)?, real(data)?);
    for d in [&dir, &data] {
        if let Some(l) = link_in(d) {
            return Err(format!("it has a link in its folders ({}), which could reach outside them, so it isn't started", l.display()));
        }
    }
    Ok((dir, data))
}

/// The Node.js add-ons run with: the app's own, or the computer's.
fn node() -> Result<String, String> {
    crate::claude::bundled_node()
        .map(|p| p.display().to_string())
        .or_else(|| crate::claude::find("node").ok())
        .ok_or_else(|| "Node.js, which add-ons run with, isn't here".to_string())
}

struct Process {
    child: Child,
    stdin: ChildStdin,
    /** Which start this is, so a stopped one's end doesn't remove the next. */
    run: u64,
}

static RUNS: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

/// The add-ons running, by id.
#[derive(Default, Clone)]
pub struct Running(Arc<Mutex<HashMap<String, Process>>>);

impl Running {
    /// Stop every add-on (the app is closing).
    pub fn stop_all(&self) {
        let mut all = self.0.lock().unwrap_or_else(|e| e.into_inner());
        for (_, mut p) in all.drain() {
            let _ = p.child.kill();
            let _ = p.child.wait();
        }
    }

    /// Stop the add-on `id` at once (it is being replaced or removed).
    pub fn stop(&self, id: &str) {
        let taken = self.0.lock().unwrap_or_else(|e| e.into_inner()).remove(id);
        if let Some(mut p) = taken {
            let _ = p.child.kill();
            let _ = p.child.wait();
        }
    }
}

#[derive(Serialize, Clone)]
struct Line {
    id: String,
    line: String,
}

#[derive(Serialize, Clone)]
struct Exit {
    id: String,
    code: Option<i32>,
    /// The end of what it wrote to standard error.
    log: String,
}

/// The most of an add-on's log kept, from its end.
const LOG_KEEP: usize = 20_000;
/// The longest line passed on; a longer one is cut (the window then can't
/// read it, and the request it answered runs out of time).
const LINE_MAX: usize = 16 * 1024 * 1024;

/// Start the add-on `id` (already running: nothing to do). Gives its data
/// folder, which the window tells it of.
#[tauri::command(async)]
pub fn addon_start(app: AppHandle, running: State<'_, Running>, programs: State<'_, crate::addon_programs::Programs>, id: String) -> Result<String, String> {
    let root = folder().ok_or("no settings folder")?;
    start(app, running.inner(), programs.inner().clone(), &root, &id, &node()?)
}

fn start(app: AppHandle, running: &Running, programs: crate::addon_programs::Programs, root: &Path, id: &str, node: &str) -> Result<String, String> {
    if !id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-') || id.is_empty() {
        return Err(format!("no add-on {id}"));
    }
    let mut all = running.0.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(p) = all.get_mut(id) {
        if matches!(p.child.try_wait(), Ok(None)) {
            return Ok(real(&data_dir(root, id)).unwrap_or_else(|_| data_dir(root, id)).display().to_string());
        }
        all.remove(id);
    }
    let dir = root.join(id);
    let manifest: serde_json::Value = serde_json::from_str(&fs::read_to_string(dir.join("addon.json")).map_err(|_| format!("no add-on {id}"))?).map_err(|_| "its addon.json isn't JSON".to_string())?;
    let program = program_in(&dir, manifest.get("main").and_then(|m| m.as_str()).unwrap_or(""))?;
    let network = network_args(asks_network(&manifest) && !kept_offline(id), &node_version(node))?;
    let (dir, data) = prepare(&dir, &data_dir(root, id))?;
    // Below the app's priority (quiet.rs), so typing comes first; in its
    // sandbox, with an environment of its own.
    let mut cmd = background(Command::new(node));
    cmd.args(sandbox_args(&dir, &data, &program, &network)).env_clear().envs(sandbox_env(&data));
    cmd.current_dir(&dir).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = cmd.spawn().map_err(|e| format!("couldn't start it: {e}"))?;
    let stdin = child.stdin.take().ok_or("no input")?;
    let stdout = child.stdout.take().ok_or("no output")?;
    let mut stderr = child.stderr.take().ok_or("no log")?;
    let run = RUNS.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let log = Arc::new(Mutex::new(String::new()));
    {
        let log = log.clone();
        std::thread::spawn(move || {
            let mut buf = [0u8; 4096];
            while let Ok(n) = stderr.read(&mut buf) {
                if n == 0 {
                    break;
                }
                let mut l = log.lock().unwrap_or_else(|e| e.into_inner());
                l.push_str(&String::from_utf8_lossy(&buf[..n]));
                if l.len() > LOG_KEEP {
                    let cut = l.len() - LOG_KEEP;
                    let at = (cut..l.len()).find(|i| l.is_char_boundary(*i)).unwrap_or(l.len());
                    l.drain(..at);
                }
            }
        });
    }
    {
        let id = id.to_owned();
        let running = running.clone();
        std::thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            let mut raw = Vec::new();
            loop {
                raw.clear();
                match reader.by_ref().take(LINE_MAX as u64).read_until(b'\n', &mut raw) {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {
                        let line = String::from_utf8_lossy(&raw).trim_end_matches(['\n', '\r']).to_owned();
                        let _ = app.emit("addon-line", Line { id: id.clone(), line });
                    }
                }
            }
            // Its output closed: it stopped, or is stopping.
            // Taken out first (if this start is still the one there), and waited
            // for without the lock, so the window can still talk to the others.
            let mine = {
                let mut all = running.0.lock().unwrap_or_else(|e| e.into_inner());
                if all.get(&id).is_some_and(|p| p.run == run) { all.remove(&id) } else { None }
            };
            let code = mine.and_then(|Process { mut child, stdin, .. }| {
                drop(stdin);
                for _ in 0..40 {
                    if let Ok(Some(s)) = child.try_wait() {
                        return s.code();
                    }
                    std::thread::sleep(std::time::Duration::from_millis(50));
                }
                let _ = child.kill();
                child.wait().ok().and_then(|s| s.code())
            });
            programs.stop_addon(&id); // its programs stop with it
            std::thread::sleep(std::time::Duration::from_millis(50)); // the last of its log
            let log = log.lock().unwrap_or_else(|e| e.into_inner()).clone();
            let _ = app.emit("addon-exit", Exit { id, code, log });
        });
    }
    all.insert(id.to_owned(), Process { child, stdin, run });
    Ok(data.display().to_string())
}

/// Send the running add-on `id` one line.
#[tauri::command(async)]
pub fn addon_send(running: State<'_, Running>, id: String, line: String) -> Result<(), String> {
    let mut all = running.0.lock().unwrap_or_else(|e| e.into_inner());
    let p = all.get_mut(&id).ok_or_else(|| format!("{id} isn't running"))?;
    p.stdin.write_all(line.replace('\n', " ").as_bytes()).and_then(|_| p.stdin.write_all(b"\n")).and_then(|_| p.stdin.flush()).map_err(|e| format!("{id} stopped: {e}"))
}

/// Stop the add-on `id`: its input is closed, which tells it to finish
/// (the add-on library exits then), and after a moment it is ended.
#[tauri::command(async)]
pub fn addon_stop(running: State<'_, Running>, programs: State<'_, crate::addon_programs::Programs>, id: String) {
    programs.stop_addon(&id);
    let taken = running.0.lock().unwrap_or_else(|e| e.into_inner()).remove(&id);
    if let Some(Process { mut child, stdin, .. }) = taken {
        drop(stdin);
        for _ in 0..20 {
            if matches!(child.try_wait(), Ok(Some(_))) {
                return;
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        let _ = child.kill();
        let _ = child.wait();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp() -> PathBuf {
        let d = std::env::temp_dir().join(format!("ss-addons-{}-{}", std::process::id(), rand_suffix()));
        fs::create_dir_all(&d).unwrap();
        d
    }
    fn rand_suffix() -> u128 {
        std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()
    }

    #[test]
    fn lists_folders_with_their_manifests_skipping_hidden_ones() {
        let root = tmp();
        fs::create_dir_all(root.join("gantt")).unwrap();
        fs::write(root.join("gantt/addon.json"), "{}").unwrap();
        fs::create_dir_all(root.join("bare")).unwrap();
        fs::create_dir_all(root.join(".cache")).unwrap();
        fs::write(root.join("loose.json"), "{}").unwrap();
        let got = list_in(&root);
        assert_eq!(got.iter().map(|e| (e.folder.as_str(), e.manifest.as_deref())).collect::<Vec<_>>(), vec![("bare", None), ("gantt", Some("{}"))]);
        assert!(list_in(&root.join("none")).is_empty());
    }

    #[test]
    fn the_sandbox_gives_only_the_addons_folders_and_none_of_the_persons_environment() {
        let args = sandbox_args(Path::new("/a/probe"), Path::new("/a/data/probe"), Path::new("/a/probe/main.mjs"), &[]);
        assert_eq!(args, ["--permission", "--allow-fs-read=/a/probe", "--allow-fs-read=/a/data/probe", "--allow-fs-write=/a/data/probe", "/a/probe/main.mjs"]);
        let args = sandbox_args(Path::new("/a/probe"), Path::new("/a/data/probe"), Path::new("/a/probe/main.mjs"), &["--allow-net".into()]);
        assert_eq!(args[4..], ["--allow-net", "/a/probe/main.mjs"]);
        let env = sandbox_env(Path::new("/d"));
        assert!(env.iter().any(|(k, v)| k == "HOME" && v == "/d"));
        assert!(env.iter().all(|(k, _)| ["HOME", "USERPROFILE", "TMPDIR", "TMP", "TEMP", "NODE_OPTIONS", "SystemRoot", "SYSTEMROOT", "windir", "WINDIR", "LANG", "LC_ALL", "TZ"].contains(&k.as_str())), "{env:?}");
        assert_eq!(data_dir(Path::new("/c/simplesaurus/addons"), "gantt"), Path::new("/c/simplesaurus/addon-data/gantt"));
    }

    #[test]
    fn the_network_is_given_only_to_an_addon_that_asks_and_kept_off_where_nodejs_can() {
        // Node.js 25 and later keep it off unless --allow-net is given.
        assert_eq!(network_args(true, "v26.15.1").unwrap(), ["--allow-net"]);
        assert!(network_args(false, "v26.15.1").unwrap().is_empty());
        // Older ones can't, and don't know the flag.
        assert!(network_args(true, "v24.18.0").unwrap().is_empty());
        assert!(network_args(false, "v24.18.0").unwrap_err().contains("Node.js 25 or newer"));
        assert!(network_args(false, "").is_err());
        // API 1 add-ons could always connect; from API 2, only if they ask.
        assert!(asks_network(&serde_json::json!({ "api": 1, "permissions": [] })));
        assert!(!asks_network(&serde_json::json!({ "api": 2, "permissions": ["document:read"] })));
        assert!(asks_network(&serde_json::json!({ "api": 2, "permissions": ["network"] })));
    }

    #[cfg(unix)]
    #[test]
    fn an_addon_with_a_link_in_its_folders_isnt_prepared() {
        let root = tmp();
        let (dir, data) = (root.join("a"), root.join("data"));
        fs::create_dir_all(dir.join("lib")).unwrap();
        fs::write(root.join("secret"), "").unwrap();
        assert!(prepare(&dir, &data).is_ok());
        assert!(data.join("tmp").is_dir());
        std::os::unix::fs::symlink(root.join("secret"), dir.join("lib/notes")).unwrap();
        assert!(prepare(&dir, &data).unwrap_err().contains("has a link in its folders"));
    }

    #[test]
    fn a_program_must_be_a_file_inside_the_addons_folder() {
        let root = tmp();
        let dir = root.join("a");
        fs::create_dir_all(dir.join("lib")).unwrap();
        fs::write(dir.join("lib/main.mjs"), "").unwrap();
        fs::write(root.join("outside.mjs"), "").unwrap();
        assert!(program_in(&dir, "lib/main.mjs").unwrap().ends_with("lib/main.mjs"));
        for bad in ["../outside.mjs", "/etc/passwd", "lib", "", "lib/../../outside.mjs", "missing.mjs"] {
            assert!(program_in(&dir, bad).is_err(), "{bad}");
        }
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(root.join("outside.mjs"), dir.join("link.mjs")).unwrap();
            assert!(program_in(&dir, "link.mjs").is_err(), "a link out of the folder");
        }
    }
}
