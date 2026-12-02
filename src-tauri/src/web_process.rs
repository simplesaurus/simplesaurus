//! When the window's web process is lost, start it again.
//!
//! WebKitGTK draws the window in a process of its own, and the system (or
//! WebKit, over a memory limit) can end it: on a computer out of memory it
//! is the first to go. Simplesaurus's window is drawn entirely by its page,
//! title bar and close button included, so without that process the window
//! is there but nothing of it can be seen, and it can't be closed. Loading
//! the page again starts a new process, and the window comes back, with
//! documents as they were last saved.
//!
//! A process lost again and again isn't started for ever: the window is
//! given the system's own title bar instead, which can close it.
//!
//! Linux only. On a Mac, Tauri reloads the page itself when this happens.

/// Lost this many times within `WITHIN`, the page isn't loaded again.
#[cfg(target_os = "linux")]
const TRIES: usize = 3;
#[cfg(target_os = "linux")]
const WITHIN: std::time::Duration = std::time::Duration::from_secs(60);

/// Watch the main window's web process, from setup.
pub fn recover(window: &tauri::WebviewWindow) {
    #[cfg(target_os = "linux")]
    {
        let frame = window.clone();
        let _ = window.with_webview(move |wv| {
            use webkit2gtk::WebViewExt;
            let lost = std::cell::RefCell::new(Vec::<std::time::Instant>::new());
            wv.inner().connect_web_process_terminated(move |view, reason| {
                let again = again(&mut lost.borrow_mut(), std::time::Instant::now());
                crate::freeze_log::web_process_lost(&format!("{reason:?}"), again);
                if again {
                    view.reload();
                } else {
                    let _ = frame.set_title("Simplesaurus has stopped: close this window and open it again");
                    let _ = frame.set_decorations(true);
                }
            });
        });
    }
    #[cfg(not(target_os = "linux"))]
    let _ = window;
}

/// Note a loss at `now`; whether to load the page again (not when it is
/// the last of `TRIES` within `WITHIN`).
#[cfg(target_os = "linux")]
fn again(lost: &mut Vec<std::time::Instant>, now: std::time::Instant) -> bool {
    lost.retain(|t| now.duration_since(*t) < WITHIN);
    lost.push(now);
    lost.len() < TRIES
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    #[test]
    fn a_lost_process_is_started_again_but_not_for_ever() {
        let start = Instant::now();
        let mut lost = Vec::new();
        assert!(again(&mut lost, start));
        assert!(again(&mut lost, start + Duration::from_secs(5)));
        assert!(!again(&mut lost, start + Duration::from_secs(10)), "the third within a minute");
    }

    #[test]
    fn losses_far_apart_are_each_started_again() {
        let start = Instant::now();
        let mut lost = Vec::new();
        for n in 0..10 {
            assert!(again(&mut lost, start + Duration::from_secs(n * 40)));
        }
    }
}
