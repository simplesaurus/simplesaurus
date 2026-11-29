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
    updates_itself(URL, std::env::var("SIMPLESAURUS_NO_UPDATE").ok().as_deref())
}

/// The update address, unless this copy is updated by something else: a
/// package manager whose copy the app can't replace (the Nix package's is
/// in a read-only store) says so with SIMPLESAURUS_NO_UPDATE.
fn updates_itself<'a>(url: Option<&'a str>, no_update: Option<&str>) -> Option<&'a str> {
    if no_update.is_some_and(|v| !v.trim().is_empty() && v.trim() != "0") {
        return None;
    }
    url.map(str::trim).filter(|u| !u.is_empty())
}

/// A copy whose updates come from the package it was installed with.
fn managed() -> bool {
    URL.is_some_and(|u| !u.trim().is_empty()) && address().is_none()
}

/// The update found by the last check, waiting to be installed.
#[derive(Default)]
pub struct Pending(Mutex<Option<Update>>);

/// An update downloaded and checked, waiting to be installed. Only where
/// installing ends the app (`INSTALL_EXITS`).
#[derive(Default)]
pub struct Downloaded(Mutex<Option<(Update, Vec<u8>)>>);

/// On Windows the updater starts the new version's installer and exits the
/// app there and then (tauri-plugin-updater, `install_inner`). So there the
/// update is only downloaded when Update is pressed, and installed from
/// `update_restart`: after the window has saved, asked about a document
/// that isn't saved and ended sharing (updates.ts `restartForUpdate`),
/// which an exit in the middle of the download would skip.
const INSTALL_EXITS: bool = cfg!(windows);

#[derive(Serialize)]
pub struct Status {
    /// This copy checks for updates.
    enabled: bool,
    /// It doesn't because a package manager updates it (not: it was built
    /// without an update address).
    managed: bool,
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
    Status { enabled: address().is_some(), managed: managed(), version: app.package_info().version.to_string() }
}

/// A newer version, if there is one (none in a build without an address).
#[tauri::command]
pub async fn update_check(app: AppHandle, pending: State<'_, Pending>) -> Result<Option<Found>, String> {
    let Some(url) = address() else { return Ok(None) };
    let url = url.parse().map_err(|_| format!("The update address isn't a web address: {url}"))?;
    let checked = app.updater_builder().endpoints(vec![url]).and_then(|b| b.build()).map_err(|e| e.to_string())?.check().await;
    let update = match checked {
        Ok(update) => update,
        // The newest release has no package for this system (a copy built
        // from source for one no release is made for): nothing to offer.
        Err(tauri_plugin_updater::Error::TargetNotFound(_)) | Err(tauri_plugin_updater::Error::TargetsNotFound(_)) => None,
        Err(e) => return Err(format!("Couldn't check for updates: {e}")),
    };
    let found = update.as_ref().map(|u| Found { version: u.version.clone(), notes: u.body.clone() });
    *pending.0.lock().unwrap_or_else(|e| e.into_inner()) = update;
    Ok(found)
}

/// Download the update found by the last check, and install it where that
/// leaves the app running. True: installed, and a restart starts it.
/// False: downloaded and checked, and installed by `update_restart`
/// (`INSTALL_EXITS`). Progress goes to the window as `update-progress`
/// events: [bytes so far, total or null].
#[tauri::command]
pub async fn update_install(app: AppHandle, pending: State<'_, Pending>, downloaded: State<'_, Downloaded>) -> Result<bool, String> {
    let update = pending.0.lock().unwrap_or_else(|e| e.into_inner()).take().ok_or("There's no update waiting; check again.")?;
    let mut got = 0usize;
    let window = app.clone();
    let progress = move |chunk: usize, total: Option<u64>| {
        got += chunk;
        let _ = window.emit("update-progress", (got, total));
    };
    if INSTALL_EXITS {
        let bytes = update.download(progress, || {}).await.map_err(|e| format!("Couldn't download the update: {e}"))?;
        *downloaded.0.lock().unwrap_or_else(|e| e.into_inner()) = Some((update, bytes));
        return Ok(false);
    }
    update.download_and_install(progress, || {}).await.map_err(|e| format!("Couldn't install the update: {e}"))?;
    Ok(true)
}

/// Start the new version: installing it first where that ends the app
/// (the window has saved and asked by now).
#[tauri::command]
pub fn update_restart(app: AppHandle, downloaded: State<'_, Downloaded>) -> Result<(), String> {
    let waiting = downloaded.0.lock().unwrap_or_else(|e| e.into_inner()).take();
    if let Some((update, bytes)) = waiting {
        // A commit or sync under way finishes first (a commit cut short can
        // leave git's lock file behind): at most ten seconds, as closing
        // the window waits.
        let _history = crate::lock_within(&crate::HISTORY, std::time::Duration::from_secs(10));
        update.install(bytes).map_err(|e| format!("Couldn't install the update: {e}"))?;
    }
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

#[cfg(test)]
mod tests {
    use super::updates_itself;

    #[test]
    fn a_copy_a_package_manager_updates_never_checks_for_itself() {
        let url = Some("https://example.org/latest.json");
        assert_eq!(updates_itself(url, None), url);
        assert_eq!(updates_itself(url, Some("")), url);
        assert_eq!(updates_itself(url, Some("0")), url);
        assert_eq!(updates_itself(url, Some("1")), None);
        // Built without an address: never, whatever is set.
        assert_eq!(updates_itself(None, None), None);
        assert_eq!(updates_itself(Some("  "), None), None);
    }
}
