//! Add-ons: programs of their own that add blocks, commands and more to
//! Simplesaurus (src/addons/ says what they can do). This side only finds
//! them and runs them: each is started with Node.js, and the lines it
//! writes to its standard output reach the window as `addon-line` events,
//! where src/addons/host.ts reads them as protocol messages and answers;
//! the window's lines go back with `addon_send`.
//!
//! Add-ons live in the add-ons folder beside the settings, never in the
//! library: the library syncs, and a folder a colleague pushes must not be
//! able to start a program here. An add-on runs as the person running
//! Simplesaurus, so turning one on is installing a program, and Settings
//! says so.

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

/// Start the add-on `id` (already running: nothing to do).
#[tauri::command(async)]
pub fn addon_start(app: AppHandle, running: State<'_, Running>, id: String) -> Result<(), String> {
    let root = folder().ok_or("no settings folder")?;
    start(app, running.inner(), &root, &id, &node()?)
}

fn start(app: AppHandle, running: &Running, root: &Path, id: &str, node: &str) -> Result<(), String> {
    if !id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-') || id.is_empty() {
        return Err(format!("no add-on {id}"));
    }
    let mut all = running.0.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(p) = all.get_mut(id) {
        if matches!(p.child.try_wait(), Ok(None)) {
            return Ok(());
        }
        all.remove(id);
    }
    let dir = root.join(id);
    let manifest: serde_json::Value = serde_json::from_str(&fs::read_to_string(dir.join("addon.json")).map_err(|_| format!("no add-on {id}"))?).map_err(|_| "its addon.json isn't JSON".to_string())?;
    let program = program_in(&dir, manifest.get("main").and_then(|m| m.as_str()).unwrap_or(""))?;
    // Below the app's priority (quiet.rs), so typing comes first.
    let mut cmd = background(Command::new(node));
    cmd.arg(&program).current_dir(&dir).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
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
            std::thread::sleep(std::time::Duration::from_millis(50)); // the last of its log
            let log = log.lock().unwrap_or_else(|e| e.into_inner()).clone();
            let _ = app.emit("addon-exit", Exit { id, code, log });
        });
    }
    all.insert(id.to_owned(), Process { child, stdin, run });
    Ok(())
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
pub fn addon_stop(running: State<'_, Running>, id: String) {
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
