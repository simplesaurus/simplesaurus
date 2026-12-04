//! Freezes, for finding out why the window stops responding: in builds made
//! on this computer (development builds and the dash launcher's build), not
//! in published releases. Written to `freeze.log` in the app's data folder
//! (the last 1000 lines; never sent anywhere).
//!
//! Two watchers, as either side can freeze the window:
//! - here, the app's main thread (window events, and every command that
//!   isn't async), pinged every 200 ms; a ping that waits more than 300 ms
//!   is a freeze, logged with whether the thread was computing or waiting;
//! - in the window (freeze-log.ts), its script thread, by the same rule,
//!   with the commands still waiting and the last thing the user did; it
//!   also logs every command slower than 300 ms.

use crate::lock;
use std::sync::mpsc;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::AppHandle;

const KEEP: usize = 1000;
/// A wait longer than this is a freeze (about when a pause is noticed).
const FREEZE: Duration = Duration::from_millis(300);
const EVERY: Duration = Duration::from_millis(200);

static WRITE: Mutex<()> = Mutex::new(());

/// Freezes are logged by this build: not a published release.
pub fn enabled() -> bool {
    cfg!(debug_assertions) || !crate::updates::is_release()
}

/// The log's lines are kept here.
fn path() -> Option<std::path::PathBuf> {
    dirs::data_dir().map(|d| d.join("simplesaurus/freeze.log"))
}

/// Add a line, with the local time in front.
fn write(text: &str) {
    let Some(path) = path() else { return };
    let _guard = lock(&WRITE);
    let _ = std::fs::create_dir_all(path.parent().unwrap_or(&path));
    let before = std::fs::read_to_string(&path).unwrap_or_default();
    let mut lines: Vec<&str> = before.lines().filter(|l| !l.trim().is_empty()).collect();
    let line = format!("{} {}", now(), text.replace('\n', " "));
    lines.push(&line);
    let from = lines.len().saturating_sub(KEEP);
    let _ = std::fs::write(&path, lines[from..].join("\n") + "\n");
    eprintln!("freeze-log: {line}");
}

/// Local time, to the millisecond.
#[cfg(unix)]
fn now() -> String {
    let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default();
    let secs = t.as_secs() as libc::time_t;
    let mut tm: libc::tm = unsafe { std::mem::zeroed() };
    unsafe { libc::localtime_r(&secs, &mut tm) };
    format!(
        "{:04}-{:02}-{:02} {:02}:{:02}:{:02}.{:03}",
        tm.tm_year + 1900,
        tm.tm_mon + 1,
        tm.tm_mday,
        tm.tm_hour,
        tm.tm_min,
        tm.tm_sec,
        t.subsec_millis()
    )
}
#[cfg(not(unix))]
fn now() -> String {
    let t = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default();
    format!("{}.{:03}", t.as_secs(), t.subsec_millis())
}

/// What the main thread is doing, from the system (Linux): its state
/// (R running, S sleeping, D waiting on the disk) and, when waiting, what
/// it waits in.
fn main_thread_state() -> Option<String> {
    let task = format!("/proc/self/task/{}", std::process::id());
    let stat = std::fs::read_to_string(format!("{task}/stat")).ok()?;
    let state = stat.rsplit_once(')')?.1.split_whitespace().next()?.to_owned();
    let wchan = std::fs::read_to_string(format!("{task}/wchan")).unwrap_or_default();
    Some(if state == "R" || wchan.is_empty() || wchan == "0" { state } else { format!("{state}:{wchan}") })
}

/// Start watching the main thread, once.
pub fn watch(app: AppHandle) {
    std::thread::Builder::new()
        .name("freeze-watch".into())
        .spawn(move || loop {
            std::thread::sleep(EVERY);
            let (tx, rx) = mpsc::channel();
            let sent = Instant::now();
            if app.run_on_main_thread(move || { let _ = tx.send(()); }).is_err() {
                return;
            }
            if rx.recv_timeout(FREEZE).is_ok() {
                continue;
            }
            // Frozen: sample what it's doing until it answers.
            let mut seen: Vec<(String, u32)> = Vec::new();
            loop {
                if let Some(s) = main_thread_state() {
                    match seen.iter_mut().find(|(k, _)| *k == s) {
                        Some((_, n)) => *n += 1,
                        None => seen.push((s, 1)),
                    }
                }
                match rx.recv_timeout(Duration::from_millis(50)) {
                    Err(mpsc::RecvTimeoutError::Timeout) => continue,
                    Err(mpsc::RecvTimeoutError::Disconnected) => return,
                    Ok(()) => break,
                }
            }
            let ms = sent.elapsed().as_millis();
            let states: Vec<String> = seen.iter().map(|(s, n)| format!("{s}×{n}")).collect();
            let what = if seen.iter().all(|(s, _)| s == "R") { "computing" } else { "waiting at times" };
            write(&format!("backend main thread blocked {ms} ms ({what}; samples {})", states.join(" ")));
        })
        .ok();
}

/// From the window: start watching (returns false in a release, where the
/// window doesn't watch either).
/// Async: it writes a line to the log.
#[tauri::command(async)]
pub fn freeze_watch(app: AppHandle) -> bool {
    static STARTED: std::sync::Once = std::sync::Once::new();
    if !enabled() {
        return false;
    }
    STARTED.call_once(|| watch(app));
    write("window opened: watching for freezes");
    true
}

/// A panic, in every build: a command that panics never answers the window,
/// so this is what says why something stopped.
pub fn panicked(text: &str) {
    write(&format!("panic: {text}"));
}

/// The window's web process ended (web_process.rs), in every build: it is
/// why the window went blank, or came back at the last saved text.
pub fn web_process_lost(reason: &str, again: bool) {
    write(&format!("web process lost ({reason}): {}", if again { "page loaded again" } else { "lost too often, left for the system's title bar to close" }));
}

/// Whether this run records a session (`SIMPLESAURUS_RECORD` is set, as
/// scripts/slow-pc.sh sets it): the window then notes everything done in
/// it and how long the screen took to answer (record.ts). In any build,
/// since it is asked for.
#[tauri::command(async)]
pub fn record_watch() -> bool {
    std::env::var_os("SIMPLESAURUS_RECORD").is_some_and(|v| !v.is_empty())
}

/// Lines of a recorded session, from the window: written to the standard
/// error stream and nowhere else, so that recording a session on a slow
/// disk (scripts/slow-pc.sh) isn't itself slowed by it, nor adds to it.
#[tauri::command(async)]
pub fn record_note(lines: Vec<String>) {
    use std::io::Write;
    let mut out = std::io::stderr().lock();
    for line in lines {
        let _ = writeln!(out, "record: {}", line.replace('\n', " "));
    }
}

/// A line from the window's watcher.
#[tauri::command(async)]
pub fn freeze_note(text: String) {
    if enabled() {
        write(&text);
    }
}
