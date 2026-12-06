//! Problem reports. What went wrong (a crash, an error in the window, a
//! save that failed) is kept in `problems.log` in the app's data folder, the
//! last 200 lines, in every build. Nothing is sent by itself: Settings →
//! Help → Report a problem shows the report (`problem_report`), the person
//! adds what they were doing, and their mail app sends it. After a crash the
//! next launch offers the same once (`take_crash`).
//!
//! The report has the version, the system and the log, with the paths to
//! the home and library folders replaced by `~` and `<library>`, so file
//! names inside them don't say who the person is. Key presses and document
//! text are never logged.

use crate::lock;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const KEEP: usize = 200;
/// Lines of the log a report carries (a mail link holds only so much).
const IN_REPORT: usize = 25;
const CRASHED: &str = "crashed";

static WRITE: Mutex<()> = Mutex::new(());

fn dir() -> Option<PathBuf> {
    dirs::data_dir().map(|d| d.join("simplesaurus"))
}

fn add(dir: &Path, text: &str) {
    let _guard = lock(&WRITE);
    let _ = std::fs::create_dir_all(dir);
    let file = dir.join("problems.log");
    let before = std::fs::read_to_string(&file).unwrap_or_default();
    let mut lines: Vec<String> = before.lines().filter(|l| !l.trim().is_empty()).map(str::to_owned).collect();
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    lines.push(format!("{secs} {}", text.replace('\n', " ").chars().take(600).collect::<String>()));
    let from = lines.len().saturating_sub(KEEP);
    let _ = std::fs::write(&file, lines[from..].join("\n") + "\n");
}

/// Something went wrong: keep a line about it.
pub fn note(text: &str) {
    if let Some(d) = dir() {
        add(&d, text);
    }
}

/// The app crashed: keep it, and offer a report at the next launch.
pub fn crashed(text: &str) {
    if let Some(d) = dir() {
        add(&d, &format!("crash: {text}"));
        let _ = std::fs::write(d.join(CRASHED), text);
    }
}

/// A problem in the window (an error, a failed save).
#[tauri::command(async)]
pub fn problem_note(text: String) {
    note(&text);
}

/// What the app crashed with last time, once (then forgotten).
#[tauri::command(async)]
pub fn take_crash() -> Option<String> {
    let file = dir()?.join(CRASHED);
    let text = std::fs::read_to_string(&file).ok()?;
    let _ = std::fs::remove_file(&file);
    Some(text)
}

/// The report, as it will be sent.
#[tauri::command(async)]
#[specta::specta]
pub fn problem_report() -> String {
    let log = dir().and_then(|d| std::fs::read_to_string(d.join("problems.log")).ok()).unwrap_or_default();
    let home = dirs::home_dir().map(|h| h.display().to_string());
    let library = crate::library::library_dir().ok().map(|l| l.display().to_string());
    report(&log, &system(), library.as_deref(), home.as_deref())
}

/// The system, as a person would name it.
fn system() -> String {
    let name = std::fs::read_to_string("/etc/os-release")
        .ok()
        .and_then(|t| t.lines().find_map(|l| l.strip_prefix("PRETTY_NAME=").map(|v| v.trim_matches('"').to_owned())));
    format!("{} ({})", name.unwrap_or_else(|| std::env::consts::OS.to_owned()), std::env::consts::ARCH)
}

fn report(log: &str, system: &str, library: Option<&str>, home: Option<&str>) -> String {
    let lines: Vec<&str> = log.lines().filter(|l| !l.trim().is_empty()).collect();
    let recent = &lines[lines.len().saturating_sub(IN_REPORT)..];
    let mut text = format!(
        "Simplesaurus {}\nSystem: {system}\n\nRecent problems ({}):\n{}\n",
        env!("CARGO_PKG_VERSION"),
        if recent.is_empty() { "none recorded".to_owned() } else { format!("the last {}", recent.len()) },
        recent.join("\n")
    );
    // The library first: it is usually inside the home folder.
    if let Some(l) = library.filter(|l| l.len() > 1) {
        text = text.replace(l, "<library>");
    }
    if let Some(h) = home.filter(|h| h.len() > 1) {
        text = text.replace(h, "~");
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_the_last_lines_and_hides_folders_in_the_report() {
        let d = std::env::temp_dir().join(format!("simplesaurus-problems-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        for i in 0..KEEP + 5 {
            add(&d, &format!("error {i}"));
        }
        let log = std::fs::read_to_string(d.join("problems.log")).unwrap();
        assert_eq!(log.lines().count(), KEEP);
        assert!(log.lines().next().unwrap().ends_with("error 5"));
        let r = report("1 save failed: /home/ann/Simplesaurus/plans/x.md\n2 error in /home/ann/.config/y\n", "Ubuntu 26.04 (x86_64)", Some("/home/ann/Simplesaurus"), Some("/home/ann"));
        assert!(r.contains("<library>/plans/x.md") && r.contains("~/.config/y") && !r.contains("/home/ann"));
        assert!(r.contains("System: Ubuntu 26.04 (x86_64)") && r.contains("the last 2"));
        assert!(report("", "x", None, None).contains("none recorded"));
        std::fs::remove_dir_all(&d).unwrap();
    }
}
