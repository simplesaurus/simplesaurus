//! The app's settings: `config.json` in the computer's config folder, read
//! once and kept in memory (only the app writes it).

use crate::{library::write_private, lock};
use serde_json::Value;
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;

static CONFIG: Mutex<Option<Value>> = Mutex::new(None);
/// No settings file when the app started: its first run on this computer.
static FIRST_RUN: std::sync::OnceLock<bool> = std::sync::OnceLock::new();

/// Note whether this is the first run, before anything writes the settings.
pub(crate) fn note_first_run() {
    FIRST_RUN.get_or_init(|| config_file().is_some_and(|f| !f.exists()));
}

/// Whether the app is running for the first time here (the welcome shows).
#[tauri::command]
pub fn first_run() -> bool {
    FIRST_RUN.get().copied().unwrap_or(false)
}

fn config_file() -> Option<PathBuf> {
    dirs::config_dir().map(|d| d.join("simplesaurus").join("config.json"))
}

fn load() -> Value {
    config_file()
        .and_then(|f| fs::read_to_string(f).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .filter(Value::is_object)
        .unwrap_or_else(|| serde_json::json!({}))
}

pub(crate) fn read_config() -> Value {
    lock(&CONFIG).get_or_insert_with(load).clone()
}

/// Change the settings and save them (one change at a time).
pub(crate) fn update_config(change: impl FnOnce(&mut Value)) -> Result<(), String> {
    let mut cached = lock(&CONFIG);
    let mut v = cached.get_or_insert_with(load).clone();
    change(&mut v);
    let file = config_file().ok_or("no config directory")?;
    fs::create_dir_all(file.parent().unwrap()).map_err(|e| e.to_string())?;
    // (It holds the server's access key: no one else on the computer reads it.)
    write_private(&file, serde_json::to_string_pretty(&v).unwrap())?;
    *cached = Some(v);
    Ok(())
}

/// App preferences (theme, fonts, ...). Opaque to the backend except for
/// `useCitoid`; the library folder is stored alongside but set separately.
#[tauri::command]
pub fn get_settings() -> Value {
    let mut v = read_config();
    v.as_object_mut().map(|o| o.remove("library"));
    v
}

#[tauri::command(async)]
pub fn save_settings(settings: Value) -> Result<(), String> {
    update_config(|v| {
        if let (Some(dst), Some(src)) = (v.as_object_mut(), settings.as_object()) {
            for (k, val) in src {
                if k != "library" {
                    dst.insert(k.clone(), val.clone());
                }
            }
        }
    })
}
