//! Updating Simplesaurus: the app asks the release address whether there's a
//! newer version, downloads it, checks it was signed with the release key
//! (the public half is in tauri.conf.json), installs it and restarts.
//!
//! The address is fixed when a release is built (`SIMPLESAURUS_UPDATE_URL`,
//! scripts/release.mjs). A build without one, such as a development build
//! or one made from source, never checks. RELEASING.md has the steps.

use serde::Serialize;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_updater::{Update, UpdaterExt};

/// Where releases are listed (the update manifest, `latest.json`).
const URL: Option<&str> = option_env!("SIMPLESAURUS_UPDATE_URL");

/// A published release, which checks for updates.
pub fn is_release() -> bool {
    address().is_some()
}

fn address() -> Option<&'static str> {
    URL.map(str::trim).filter(|u| !u.is_empty())
}

/// The update found by the last check, waiting to be installed.
#[derive(Default)]
pub struct Pending(Mutex<Option<Update>>);

#[derive(Serialize)]
pub struct Status {
    /// This copy checks for updates.
    enabled: bool,
    version: String,
}

#[derive(Serialize)]
pub struct Found {
    version: String,
    /// What's new, as the release says.
    notes: Option<String>,
}

#[tauri::command]
pub fn update_status(app: AppHandle) -> Status {
    Status { enabled: address().is_some(), version: app.package_info().version.to_string() }
}

/// A newer version, if there is one (none in a build without an address).
#[tauri::command]
pub async fn update_check(app: AppHandle, pending: State<'_, Pending>) -> Result<Option<Found>, String> {
    let Some(url) = address() else { return Ok(None) };
    let url = url.parse().map_err(|_| format!("The update address isn't a web address: {url}"))?;
    let checked = app.updater_builder().endpoints(vec![url]).and_then(|b| b.build()).map_err(|e| e.to_string())?.check().await;
    let update = match checked {
        Ok(update) => update,
        // The newest release has no package for this system yet (the Windows
        // installer is added after the Linux packages): nothing to offer.
        Err(tauri_plugin_updater::Error::TargetNotFound(_)) | Err(tauri_plugin_updater::Error::TargetsNotFound(_)) => None,
        Err(e) => return Err(format!("Couldn't check for updates: {e}")),
    };
    let found = update.as_ref().map(|u| Found { version: u.version.clone(), notes: u.body.clone() });
    *pending.0.lock().unwrap_or_else(|e| e.into_inner()) = update;
    Ok(found)
}

/// Download and install the update found by the last check. Progress goes
/// to the window as `update-progress` events: [bytes so far, total or null].
#[tauri::command]
pub async fn update_install(app: AppHandle, pending: State<'_, Pending>) -> Result<(), String> {
    let update = pending.0.lock().unwrap_or_else(|e| e.into_inner()).take().ok_or("There's no update waiting; check again.")?;
    let mut got = 0usize;
    let window = app.clone();
    update
        .download_and_install(
            move |chunk, total| {
                got += chunk;
                let _ = window.emit("update-progress", (got, total));
            },
            || {},
        )
        .await
        .map_err(|e| format!("Couldn't install the update: {e}"))
}

/// Start the new version.
#[tauri::command]
pub fn update_restart(app: AppHandle) {
    close_on_restart();
    app.restart();
}

/// Mark every open file (but stdin, stdout and stderr) to close when the
/// new version starts: otherwise it inherits them, and an AppImage's old
/// runtime, which waits for its pipe to close, keeps running beside it.
#[cfg(unix)]
fn close_on_restart() {
    let Ok(fds) = std::fs::read_dir("/proc/self/fd").or_else(|_| std::fs::read_dir("/dev/fd")) else { return };
    for fd in fds.flatten().filter_map(|e| e.file_name().to_str()?.parse::<i32>().ok()).filter(|fd| *fd > 2) {
        // SAFETY: only flags on descriptors this process holds; the process
        // exits straight after starting the new one.
        unsafe {
            let flags = libc::fcntl(fd, libc::F_GETFD);
            if flags >= 0 {
                libc::fcntl(fd, libc::F_SETFD, flags | libc::FD_CLOEXEC);
            }
        }
    }
}

#[cfg(not(unix))]
fn close_on_restart() {}
