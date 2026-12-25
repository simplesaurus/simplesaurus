//! How long each launch took to get to each step, kept on this computer in
//! the app's data folder (`launch.log`, the last 50 launches; never sent
//! anywhere). When launching is slow on someone's computer, this file says
//! which step is slow there (MAINTENANCE.md: Launch time).
//!
//! The backend marks its own steps (process start, setup done, page
//! loaded); the window marks the rest (main.ts) and says when it's the last.

use crate::lock;
use std::sync::{Mutex, OnceLock};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

static START: OnceLock<Instant> = OnceLock::new();
static MARKS: Mutex<Vec<(String, f64)>> = Mutex::new(Vec::new());

/// How many launches the file keeps.
const KEEP: usize = 50;

/// The process has started (the first thing `run` does).
pub fn start() {
    START.get_or_init(Instant::now);
}

/// A step reached, timed from the start (a name without spaces).
pub fn mark(name: &str) {
    let ms = START.get().map(|t| t.elapsed().as_secs_f64() * 1000.0).unwrap_or(0.0);
    lock(&MARKS).push((name.to_owned(), ms));
}

/// A step the window has reached; `last`: the launch is done, so its line
/// is written.
#[tauri::command]
pub fn launch_mark(name: String, last: Option<bool>) {
    mark(&name);
    if last == Some(true) {
        let marks = std::mem::take(&mut *lock(&MARKS));
        let when = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
        // The step is noted here, in the order the steps came; the disk is
        // waited for elsewhere.
        std::thread::spawn(move || {
            if let Some(path) = dirs::data_dir().map(|d| d.join("simplesaurus/launch.log")) {
                let _ = std::fs::create_dir_all(path.parent().unwrap_or(&path));
                let before = std::fs::read_to_string(&path).unwrap_or_default();
                let _ = std::fs::write(&path, with_line(&before, &line(when, &marks), KEEP));
            }
        });
    }
}

/// One launch: when (seconds since 1970), then each step and its time in ms.
fn line(when: u64, marks: &[(String, f64)]) -> String {
    let steps: Vec<String> = marks.iter().map(|(name, ms)| format!("{name}={ms:.0}")).collect();
    format!("{when} {}", steps.join(" "))
}

/// `log` with `line` added at the end, keeping the last `keep` lines.
fn with_line(log: &str, line: &str, keep: usize) -> String {
    let mut lines: Vec<&str> = log.lines().filter(|l| !l.trim().is_empty()).collect();
    lines.push(line);
    let from = lines.len().saturating_sub(keep);
    lines[from..].join("\n") + "\n"
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_launch_is_one_line_of_steps() {
        let marks = [("process".to_owned(), 0.0), ("home-drawn".to_owned(), 812.4)];
        assert_eq!(line(1_800_000_000, &marks), "1800000000 process=0 home-drawn=812");
    }

    #[test]
    fn the_file_keeps_the_last_few() {
        let mut log = String::new();
        for i in 0..5 {
            log = with_line(&log, &format!("launch {i}"), 3);
        }
        assert_eq!(log, "launch 2\nlaunch 3\nlaunch 4\n");
    }
}
