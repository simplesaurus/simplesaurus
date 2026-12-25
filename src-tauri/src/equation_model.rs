//! The model that reads handwritten equations as LaTeX (ink2latex, by Kazi
//! Abu Rousan): downloaded when the person asks for it in the Equation
//! window, kept beside the local AI tools' models, and run by the window
//! itself (src/equations/worker.ts), so this only fetches and hands over its
//! files. Its weights are CC BY-NC-SA 4.0 (non-commercial), so they are never
//! shipped with the app.

use crate::local_ai::fetch;
use crate::lock;
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::Emitter;

/// One commit of its repository, so the files can't change under us.
const FROM: &str = "https://raw.githubusercontent.com/aburousan/ink2latex/9c7e01ecc67e8d3d8c52542e63f1ba4a99b4fdaa/demo/models/";

struct File {
    name: &'static str,
    size: u64,
    sha256: &'static str,
}
const FILES: &[File] = &[
    File { name: "vocab.json", size: 3103, sha256: "5bb5b43c9c92bc72028a50f8f5a02aad637d0803ee21eec45b8f9e1820696577" },
    File { name: "decoder.onnx", size: 17_643_308, sha256: "559be7d00c9256699eb9a9f9cafb7b0b497b02e9301998bdcc240b27b16af2f5" },
    File { name: "encoder.onnx", size: 22_130_786, sha256: "6d1c9ecea0b16c166c4a5bcd6aa651d84e155de63269f2b723813f2cfe9befde" },
];

/// The download going on, if any: its switch to stop it.
#[derive(Default)]
pub struct EquationModel(Mutex<Option<Arc<AtomicBool>>>);

#[derive(Serialize)]
pub struct Status {
    size: u64,
    /// Bytes here already, of a download that stopped too.
    done: u64,
    downloaded: bool,
    downloading: bool,
}

fn dir() -> Result<PathBuf, String> {
    let dir = simplesaurus_ai::models_dir()?.join("ink2latex");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn length(path: &Path) -> u64 {
    std::fs::metadata(path).map(|m| m.len()).unwrap_or(0)
}

/// What is in `dir` of a file: whole, or part of it.
fn have(dir: &Path, f: &File) -> u64 {
    match length(&dir.join(f.name)) {
        0 => length(&part_of(dir, f)).min(f.size),
        n => n,
    }
}

fn part_of(dir: &Path, f: &File) -> PathBuf {
    dir.join(format!("{}.part", f.name))
}

fn whole(dir: &Path, f: &File) -> bool {
    length(&dir.join(f.name)) == f.size
}

/// Whether the file is the one expected; one that isn't is deleted, so the
/// next try fetches it again.
fn checked(path: &Path, f: &File) -> Result<(), String> {
    let bytes = std::fs::read(path).map_err(|e| e.to_string())?;
    if format!("{:x}", Sha256::digest(&bytes)) == f.sha256 {
        return Ok(());
    }
    std::fs::remove_file(path).ok();
    Err("What was downloaded isn't the model that was expected, so it was deleted. Try again.".into())
}

#[tauri::command(async)]
pub fn equation_model(state: tauri::State<'_, EquationModel>) -> Result<Status, String> {
    let dir = dir()?;
    Ok(Status {
        size: FILES.iter().map(|f| f.size).sum(),
        done: FILES.iter().map(|f| have(&dir, f)).sum(),
        downloaded: FILES.iter().all(|f| whole(&dir, f)),
        downloading: lock(&state.0).is_some(),
    })
}

/// Download it, carrying on where an earlier try stopped. The bytes so far
/// arrive as "equation-model" events; this returns when it is finished or
/// was stopped.
#[tauri::command]
pub async fn equation_model_download(app: tauri::AppHandle, state: tauri::State<'_, EquationModel>) -> Result<(), String> {
    let dir = dir()?;
    let stop = Arc::new(AtomicBool::new(false));
    {
        let mut now = lock(&state.0);
        if now.is_some() {
            return Ok(());
        }
        *now = Some(stop.clone());
    }
    let result = async {
        let mut before = 0;
        for f in FILES {
            let to = dir.join(f.name);
            if !whole(&dir, f) {
                let mut last = std::time::Instant::now();
                fetch(&format!("{FROM}{}", f.name), &to, f.size, &stop, |done| {
                    if last.elapsed().as_millis() > 200 {
                        last = std::time::Instant::now();
                        let _ = app.emit("equation-model", before + done);
                    }
                })
                .await?;
                checked(&to, f)?;
            }
            before += f.size;
        }
        Ok(())
    }
    .await;
    *lock(&state.0) = None;
    match result {
        Err(e) if e == "cancelled" => Ok(()),
        other => other,
    }
}

/// Stop the download (it carries on from there next time).
#[tauri::command(async)]
pub fn equation_model_stop(state: tauri::State<'_, EquationModel>) {
    if let Some(stop) = lock(&state.0).as_ref() {
        stop.store(true, Ordering::Relaxed);
    }
}

/// Take it off this computer.
#[tauri::command(async)]
pub fn equation_model_delete() -> Result<(), String> {
    let dir = dir()?;
    for f in FILES {
        for path in [dir.join(f.name), part_of(&dir, f)] {
            if path.exists() {
                std::fs::remove_file(path).map_err(|e| e.to_string())?;
            }
        }
    }
    Ok(())
}

/// One of its files, for the window to run.
#[tauri::command(async)]
pub fn equation_model_file(name: String) -> Result<tauri::ipc::Response, String> {
    let f = FILES.iter().find(|f| f.name == name).ok_or("no such file")?;
    std::fs::read(dir()?.join(f.name)).map(tauri::ipc::Response::new).map_err(|_| "The model isn't on this computer.".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_file_that_isnt_the_one_expected_is_deleted() {
        let dir = std::env::temp_dir().join(format!("ss-equation-model-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("vocab.json");
        std::fs::write(&path, b"something else").unwrap();
        assert!(checked(&path, &FILES[0]).is_err());
        assert!(!path.exists());
        std::fs::write(&path, b"abc").unwrap();
        let abc = File { name: "vocab.json", size: 3, sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad" };
        assert!(checked(&path, &abc).is_ok() && whole(&dir, &abc));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn part_of_a_download_counts_towards_it() {
        let dir = std::env::temp_dir().join(format!("ss-equation-part-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(part_of(&dir, &FILES[1]), b"12345").unwrap();
        assert_eq!(have(&dir, &FILES[1]), 5);
        assert!(!whole(&dir, &FILES[1]));
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
