//! Programs an add-on starts (add-on API 3; src/addons/programs.ts says what
//! they may do). The add-on can't start one itself, so it asks the window,
//! which asks here. This side checks the request against the add-on's own
//! addon.json, read here and not taken from the window, and starts the
//! program in a sandbox of its own, as the simplesaurus command does
//! (cli/programs.ts; both are kept the same by their tests):
//!
//!   Linux  bubblewrap: the computer's folders read-only, every home folder
//!          and /run/user hidden, an empty /tmp, the add-on's folders
//!          read-only, and only the program's own home (and the document's
//!          folder, with that access) writable; the network only if the
//!          add-on may.
//!
//! A program's home (<config>/addon-programs/<id>) is apart from the add-on's
//! data folder, which the add-on reads: a link a program made there would
//! let the add-on read what it points to (Node.js follows links).
//!   Mac    sandbox-exec with a profile saying the same.
//!   Windows none yet, so programs aren't started there.
//!
//! Its output reaches the window as `addon-program-output` events and its
//! end as `addon-program-exit`. Every program of an add-on stops with it.

use crate::quiet::background;
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, State};

/// The most programs one add-on may have running at once (programs.ts MAX_RUNNING).
const MAX_RUNNING: usize = 8;
const MAX_ARGS: usize = 256;
const MAX_ARG: usize = 32 * 1024;

struct Running {
    addon: String,
    child: Child,
    stdin: Option<ChildStdin>,
}

/// The programs running, by handle.
#[derive(Default, Clone)]
pub struct Programs(Arc<Mutex<HashMap<String, Running>>>);

impl Programs {
    /// Stop every program the add-on `id` started (it stopped, or is stopping).
    pub fn stop_addon(&self, id: &str) {
        let mut all = self.0.lock().unwrap_or_else(|e| e.into_inner());
        for (_, mut r) in all.extract_if(|_, r| r.addon == id) {
            let _ = r.child.kill();
            let _ = r.child.wait();
        }
    }

    pub fn stop_all(&self) {
        let mut all = self.0.lock().unwrap_or_else(|e| e.into_inner());
        for (_, mut r) in all.drain() {
            let _ = r.child.kill();
            let _ = r.child.wait();
        }
    }
}

/// Where and how a program runs.
#[derive(Debug, Clone)]
pub struct Sandbox {
    pub linux: bool,
    pub addon_dir: PathBuf,
    /// The add-on's data folder, read-only.
    pub data: PathBuf,
    /// The program's own home.
    pub own: PathBuf,
    pub doc_folder: Option<PathBuf>,
    pub network: bool,
    pub cwd: PathBuf,
    pub home: Option<PathBuf>,
}

/// A program's home: beside the add-ons' data folders, never inside one.
pub fn program_home(root: &Path, id: &str) -> PathBuf {
    root.parent().unwrap_or(root).join("addon-programs").join(id)
}

/// The folders a command is looked for in: the computer's own, never a home.
pub fn system_path() -> Vec<&'static str> {
    let linux = ["/usr/local/bin", "/usr/bin", "/bin", "/usr/local/sbin", "/usr/sbin", "/sbin"];
    if cfg!(target_os = "macos") { ["/opt/homebrew/bin", "/opt/local/bin"].into_iter().chain(linux).collect() } else { linux.to_vec() }
}

/// The program to run and the words before its arguments: a script is run
/// with the interpreter its #! line names (a package may not keep the
/// file's "can be run" mark). As `resolveProgram` in cli/programs.ts.
pub fn resolve_program(program: &serde_json::Value, addon_dir: &Path) -> Result<Vec<String>, String> {
    if let Some(cmd) = program.get("command").and_then(|c| c.as_str()) {
        if cmd.is_empty() || cmd.contains('/') || cmd.contains('\\') {
            return Err(format!("{cmd} isn't a program's name"));
        }
        return system_path()
            .into_iter()
            .map(|d| Path::new(d).join(cmd))
            .find(|p| p.exists())
            .map(|p| vec![p.display().to_string()])
            .ok_or_else(|| format!("{cmd} isn't installed on this computer (looked in {})", system_path().join(", ")));
    }
    let rel = program.get("file").and_then(|f| f.as_str()).unwrap_or("");
    let file = crate::addons::program_in(addon_dir, rel).map_err(|e| e.replace("its program", "its program file"))?;
    let mut head = [0u8; 256];
    let n = fs::File::open(&file).and_then(|mut f| f.read(&mut head)).map_err(|e| e.to_string())?;
    let first = String::from_utf8_lossy(&head[..n]).lines().next().unwrap_or("").to_owned();
    let Some(line) = first.strip_prefix("#!") else { return Ok(vec![file.display().to_string()]) };
    let mut words = line.split_whitespace();
    let interp = words.next().filter(|i| i.starts_with('/')).ok_or_else(|| format!("its program {rel} names no interpreter on its #! line"))?;
    let mut out = vec![interp.to_owned()];
    out.extend(words.next().map(str::to_owned));
    out.push(file.display().to_string());
    Ok(out)
}

/// The program's environment: none of the person's. As `programEnv`.
pub fn program_env(b: &Sandbox) -> Vec<(String, String)> {
    let own = b.own.display().to_string();
    let mut env = vec![
        ("PATH".into(), system_path().join(":")),
        ("HOME".into(), own.clone()),
        ("TMPDIR".into(), format!("{own}/tmp")),
        ("TERM".into(), "dumb".into()),
    ];
    for k in ["USER", "LOGNAME", "LANG", "LC_ALL", "TZ"] {
        if let Ok(v) = std::env::var(k) {
            env.push((k.to_owned(), v));
        }
    }
    env
}

/// The system's own folders at the top of the disk. Any other there may be
/// someone's files: a second drive at /data, /srv. As `SYSTEM`.
const SYSTEM: [&str; 19] = ["bin", "boot", "dev", "etc", "gnu", "lib", "lib32", "lib64", "libx32", "nix", "opt", "proc", "run", "sbin", "snap", "sys", "tmp", "usr", "var"];

fn not_the_systems() -> std::io::Result<Vec<String>> {
    let mut out = Vec::new();
    for d in fs::read_dir("/")? {
        let d = d?;
        let name = d.file_name().to_string_lossy().into_owned();
        if d.file_type()?.is_dir() && !SYSTEM.contains(&name.as_str()) {
            out.push(format!("/{name}"));
        }
    }
    out.sort();
    Ok(out)
}

/// bubblewrap's arguments for `cmd` in `b`. `others`: the folders at the
/// top of the disk that aren't the system's. As `bwrapArgs`.
pub fn bwrap_args(b: &Sandbox, cmd: &[String], exists: impl Fn(&str) -> bool, others: &[String]) -> Vec<String> {
    let s = |p: &Path| p.display().to_string();
    let mut a: Vec<String> = ["--die-with-parent", "--new-session", "--unshare-all"].map(String::from).to_vec();
    if b.network {
        a.push("--share-net".into());
    }
    a.extend(["--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--tmpfs", "/tmp"].map(String::from));
    let mut hide: Vec<String> = ["/home", "/root", "/run/user", "/media", "/mnt", "/var/home"].map(String::from).to_vec();
    if let Some(h) = b.home.as_ref().map(|h| s(h)) {
        if h != "/" && !hide.iter().any(|x| h == *x || h.starts_with(&format!("{x}/"))) {
            hide.push(h);
        }
    }
    for o in others {
        if !hide.contains(o) {
            hide.push(o.clone());
        }
    }
    for h in hide {
        if exists(&h) {
            a.extend(["--tmpfs".into(), h]);
        }
    }
    a.extend(["--ro-bind".into(), s(&b.addon_dir), s(&b.addon_dir), "--ro-bind".into(), s(&b.data), s(&b.data), "--bind".into(), s(&b.own), s(&b.own)]);
    if let Some(d) = &b.doc_folder {
        a.extend(["--bind".into(), s(d), s(d)]);
    }
    a.extend(["--chdir".into(), s(&b.cwd), "--".into()]);
    a.extend(cmd.iter().cloned());
    a
}

/// A string in a sandbox profile.
fn sb(p: &Path) -> String {
    format!("\"{}\"", p.display().to_string().replace('\\', "\\\\").replace('"', "\\\""))
}

/// sandbox-exec's profile for `b` (a Mac): later rules win. As `macProfile`.
pub fn mac_profile(b: &Sandbox) -> String {
    let own: Vec<&PathBuf> = [&b.addon_dir, &b.data, &b.own].into_iter().chain(b.doc_folder.iter()).collect();
    let writable: Vec<&PathBuf> = [&b.own].into_iter().chain(b.doc_folder.iter()).collect();
    let mut p = vec![
        "(version 1)".to_owned(),
        "(allow default)".into(),
        "(deny file-write*)".into(),
        format!("(allow file-write* (subpath \"/dev\") {})", writable.iter().map(|w| format!("(subpath {})", sb(w))).collect::<Vec<_>>().join(" ")),
        // /private/var/folders: each person's temporary files and caches; /private/tmp: everyone's.
        "(deny file-read* (subpath \"/Users\") (subpath \"/Volumes\") (subpath \"/private/var/root\") (subpath \"/private/var/folders\") (subpath \"/private/tmp\"))".into(),
        format!("(allow file-read* {})", own.iter().map(|w| format!("(subpath {})", sb(w))).collect::<Vec<_>>().join(" ")),
        "(allow file-read-metadata)".into(),
    ];
    if !b.network {
        p.push("(deny network-outbound (remote ip))".into());
        p.push("(deny network-inbound (local ip))".into());
    }
    p.join("\n")
}

const BWRAP: [&str; 3] = ["/usr/bin/bwrap", "/usr/local/bin/bwrap", "/bin/bwrap"];

/// The program, its arguments and environment that start `cmd` in `b`.
pub fn launch(b: &Sandbox, cmd: &[String]) -> Result<(String, Vec<String>, Vec<(String, String)>), String> {
    let env = program_env(b);
    if cfg!(target_os = "linux") && b.linux {
        let bwrap = BWRAP.iter().find(|p| Path::new(p).exists()).ok_or("starting programs needs bubblewrap, which keeps them in a sandbox: install it (on Ubuntu or Debian: sudo apt install bubblewrap)")?;
        return Ok((bwrap.to_string(), bwrap_args(b, cmd, |p| Path::new(p).exists(), &not_the_systems().map_err(|e| e.to_string())?), env));
    }
    if cfg!(target_os = "macos") {
        let mut args = vec!["-p".to_owned(), mac_profile(b)];
        args.extend(cmd.iter().cloned());
        return Ok(("/usr/bin/sandbox-exec".into(), args, env));
    }
    Err("add-ons can't start programs on this system yet: there is no sandbox for them here".into())
}

#[derive(Serialize)]
pub struct Started {
    handle: String,
    cwd: String,
    document: Option<String>,
}

#[derive(Serialize, Clone)]
struct Output {
    id: String,
    handle: String,
    stream: &'static str,
    data: String,
}

#[derive(Serialize, Clone)]
struct Exit {
    id: String,
    handle: String,
    code: Option<i32>,
}

static HANDLES: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);

/// Text from a stream read in pieces: a character cut between two pieces is
/// kept for the next one.
fn take_text(pending: &mut Vec<u8>, piece: &[u8]) -> String {
    pending.extend_from_slice(piece);
    let good = match std::str::from_utf8(pending) {
        Ok(_) => pending.len(),
        Err(e) if e.error_len().is_none() => e.valid_up_to(), // cut short: wait for the rest
        Err(_) => pending.len(),                               // not UTF-8: pass it on as best we can
    };
    let text = String::from_utf8_lossy(&pending[..good]).into_owned();
    pending.drain(..good);
    text
}

/// Start the program `program` that the add-on `id` lists, with `args`, in
/// its data folder or (`cwd` "document-folder") the open document's folder.
#[tauri::command(async)]
pub fn addon_program_start(app: AppHandle, programs: State<'_, Programs>, id: String, program: String, args: Vec<String>, cwd: String, document: Option<String>) -> Result<Started, String> {
    let root = crate::addons::folder().ok_or("no settings folder")?;
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-') {
        return Err(format!("no add-on {id}"));
    }
    let dir = root.join(&id);
    let manifest: serde_json::Value = serde_json::from_str(&fs::read_to_string(dir.join("addon.json")).map_err(|_| format!("no add-on {id}"))?).map_err(|_| "its addon.json isn't JSON".to_string())?;
    if manifest.get("api").and_then(|a| a.as_u64()).unwrap_or(0) < 3 {
        return Err("starting programs needs add-on API 3".into());
    }
    let listed = manifest.get("programs").and_then(|p| p.as_array()).cloned().unwrap_or_default();
    let spec = listed.iter().find(|p| p.get("id").and_then(|i| i.as_str()) == Some(program.as_str())).ok_or_else(|| format!("{program} isn't one of the programs in addon.json"))?;
    let may_doc = spec.get("access").and_then(|a| a.as_array()).is_some_and(|a| a.iter().any(|x| x.as_str() == Some("document-folder")));
    if args.len() > MAX_ARGS || args.iter().any(|a| a.len() > MAX_ARG || a.contains('\0')) {
        return Err("too many args, or one too long".into());
    }
    let (addon_dir, data) = crate::addons::prepare(&dir, &crate::addons::data_dir(&root, &id))?;
    let doc_file = document.as_deref().map(crate::library::doc_path).transpose()?;
    let doc_folder = doc_file.as_ref().and_then(|f| f.parent()).map(|f| f.canonicalize().map_err(|e| e.to_string())).transpose()?;
    let own_dir = program_home(&root, &id);
    fs::create_dir_all(own_dir.join("tmp")).map_err(|e| format!("couldn't make the program's folder: {e}"))?;
    let own = own_dir.canonicalize().map_err(|e| e.to_string())?;
    let run_in = match cwd.as_str() {
        "home" => own.clone(),
        "document-folder" if !may_doc => return Err(format!("{program} hasn't \"document-folder\" in its access in addon.json")),
        "document-folder" => doc_folder.clone().ok_or("no document is open")?,
        _ => return Err("cwd is \"home\" or \"document-folder\"".into()),
    };
    let b = Sandbox {
        linux: true,
        addon_dir: addon_dir.clone(),
        data,
        own,
        doc_folder: if may_doc { doc_folder } else { None },
        network: crate::addons::asks_network(&manifest) && !crate::addons::kept_offline(&id),
        cwd: run_in.clone(),
        home: dirs::home_dir(),
    };
    let mut cmd = resolve_program(spec, &addon_dir)?;
    cmd.extend(args);
    let (file, argv, env) = launch(&b, &cmd)?;
    {
        let all = programs.0.lock().unwrap_or_else(|e| e.into_inner());
        if all.values().filter(|r| r.addon == id).count() >= MAX_RUNNING {
            return Err(format!("at most {MAX_RUNNING} programs may run at once"));
        }
    }
    let mut c = background(Command::new(&file));
    c.args(&argv).env_clear().envs(env).current_dir(&run_in).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped());
    let mut child = c.spawn().map_err(|e| format!("couldn't start {program}: {e}"))?;
    let handle = format!("p{}", HANDLES.fetch_add(1, std::sync::atomic::Ordering::Relaxed));
    let streams = [("stdout", child.stdout.take().map(|s| Box::new(s) as Box<dyn Read + Send>)), ("stderr", child.stderr.take().map(|s| Box::new(s) as Box<dyn Read + Send>))];
    let stdin = child.stdin.take();
    programs.0.lock().unwrap_or_else(|e| e.into_inner()).insert(handle.clone(), Running { addon: id.clone(), child, stdin });
    let mut readers = Vec::new();
    for (stream, s) in streams {
        let Some(mut s) = s else { continue };
        let (app, id, handle) = (app.clone(), id.clone(), handle.clone());
        readers.push(std::thread::spawn(move || {
            let mut buf = [0u8; 16 * 1024];
            let mut pending = Vec::new();
            while let Ok(n) = s.read(&mut buf) {
                if n == 0 {
                    break;
                }
                let data = take_text(&mut pending, &buf[..n]);
                if !data.is_empty() {
                    let _ = app.emit("addon-program-output", Output { id: id.clone(), handle: handle.clone(), stream, data });
                }
            }
        }));
    }
    {
        // Its output closed: wait for it, then say how it ended.
        let (programs, app, id, handle) = (programs.inner().clone(), app.clone(), id.clone(), handle.clone());
        std::thread::spawn(move || {
            for r in readers {
                let _ = r.join();
            }
            let taken = programs.0.lock().unwrap_or_else(|e| e.into_inner()).remove(&handle);
            let code = taken.and_then(|mut r| {
                drop(r.stdin.take());
                r.child.wait().ok().and_then(|s| s.code())
            });
            let _ = app.emit("addon-program-exit", Exit { id, handle, code });
        });
    }
    Ok(Started { handle, cwd: run_in.display().to_string(), document: if cwd == "document-folder" { doc_file.and_then(|f| f.file_name().map(|n| n.to_string_lossy().into_owned())) } else { None } })
}

fn with_program<T>(programs: &Programs, id: &str, handle: &str, f: impl FnOnce(&mut Running) -> T) -> Result<T, String> {
    let mut all = programs.0.lock().unwrap_or_else(|e| e.into_inner());
    let r = all.get_mut(handle).filter(|r| r.addon == id).ok_or("no such running program")?;
    Ok(f(r))
}

#[tauri::command(async)]
pub fn addon_program_write(programs: State<'_, Programs>, id: String, handle: String, data: String) -> Result<(), String> {
    with_program(&programs, &id, &handle, |r| r.stdin.as_mut().map(|i| i.write_all(data.as_bytes()).and_then(|_| i.flush())))?.transpose().map(|_| ()).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn addon_program_close(programs: State<'_, Programs>, id: String, handle: String) -> Result<(), String> {
    with_program(&programs, &id, &handle, |r| drop(r.stdin.take()))
}

#[tauri::command(async)]
pub fn addon_program_kill(programs: State<'_, Programs>, id: String, handle: String) -> Result<(), String> {
    with_program(&programs, &id, &handle, |r| {
        let _ = r.child.kill();
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sandbox() -> Sandbox {
        Sandbox {
            linux: true,
            addon_dir: "/cfg/addons/a".into(),
            data: "/cfg/addon-data/a".into(),
            own: "/cfg/addon-programs/a".into(),
            doc_folder: Some("/lib/Notes".into()),
            network: false,
            cwd: "/lib/Notes".into(),
            home: Some("/home/me".into()),
        }
    }

    #[test]
    fn bubblewrap_hides_every_home_and_gives_only_the_programs_folders() {
        let a = bwrap_args(&sandbox(), &["/bin/sh".into(), "x".into()], |p| ["/home", "/run/user", "/data"].contains(&p), &["/data".into(), "/home".into()]).join(" ");
        assert!(!a.contains("--share-net"));
        assert!(a.contains("--tmpfs /home --tmpfs /run/user --tmpfs /data --ro-bind"), "each once, before its own folders: {a}");
        assert!(a.contains("--ro-bind /cfg/addons/a /cfg/addons/a --ro-bind /cfg/addon-data/a /cfg/addon-data/a --bind /cfg/addon-programs/a /cfg/addon-programs/a --bind /lib/Notes /lib/Notes"), "{a}");
        assert!(a.ends_with("--chdir /lib/Notes -- /bin/sh x"), "{a}");
        let net = bwrap_args(&Sandbox { network: true, ..sandbox() }, &[], |_| false, &[]);
        assert!(net.contains(&"--share-net".to_string()));
    }

    #[test]
    fn a_macs_profile_keeps_homes_unread_and_the_network_off_unless_allowed() {
        let p = mac_profile(&sandbox());
        assert!(p.contains("(deny file-read* (subpath \"/Users\")"));
        assert!(p.contains("(subpath \"/private/var/folders\") (subpath \"/private/tmp\"))"), "{p}");
        assert!(p.contains("(allow file-write* (subpath \"/dev\") (subpath \"/cfg/addon-programs/a\") (subpath \"/lib/Notes\"))"), "{p}");
        assert!(p.contains("(deny network-outbound (remote ip))"));
        assert!(!mac_profile(&Sandbox { network: true, ..sandbox() }).contains("deny network"));
        assert_eq!(sb(Path::new("/a \"b\"")), "\"/a \\\"b\\\"\"");
    }

    #[test]
    fn its_environment_has_none_of_the_persons() {
        let env = program_env(&sandbox());
        assert!(env.iter().any(|(k, v)| k == "HOME" && v == "/cfg/addon-programs/a"));
        assert_eq!(program_home(Path::new("/c/simplesaurus/addons"), "a"), Path::new("/c/simplesaurus/addon-programs/a"));
        assert!(env.iter().all(|(k, _)| ["PATH", "HOME", "TMPDIR", "TERM", "USER", "LOGNAME", "LANG", "LC_ALL", "TZ"].contains(&k.as_str())), "{env:?}");
    }

    #[test]
    fn a_script_runs_with_its_interpreter_and_a_command_only_from_the_systems_folders() {
        let d = std::env::temp_dir().join(format!("ss-prog-{}", std::process::id()));
        fs::create_dir_all(d.join("bin")).unwrap();
        fs::write(d.join("bin/tool"), "#!/bin/sh\necho hi\n").unwrap();
        let got = resolve_program(&serde_json::json!({ "file": "bin/tool" }), &d).unwrap();
        assert_eq!(got[0], "/bin/sh");
        assert!(got[1].ends_with("bin/tool"));
        assert!(resolve_program(&serde_json::json!({ "file": "../x" }), &d).is_err());
        assert!(resolve_program(&serde_json::json!({ "command": "/bin/sh" }), &d).is_err());
        assert!(resolve_program(&serde_json::json!({ "command": "sh" }), &d).unwrap()[0].ends_with("/sh"));
        let _ = fs::remove_dir_all(d);
    }

    #[test]
    fn text_cut_inside_a_character_waits_for_the_rest() {
        let mut pending = Vec::new();
        let e = "é".as_bytes();
        assert_eq!(take_text(&mut pending, &[b'a', e[0]]), "a");
        assert_eq!(take_text(&mut pending, &[e[1], b'b']), "éb");
    }
}
