//! The app's settings: `config.json` in the computer's config folder.

use std::fs;
use std::path::PathBuf;

fn config_file() -> Option<PathBuf> {
    dirs::config_dir().map(|d| d.join("simplesaurus").join("config.json"))
}

pub(crate) fn read_config() -> serde_json::Value {
    config_file()
        .and_then(|f| fs::read_to_string(f).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .filter(serde_json::Value::is_object)
        .unwrap_or_else(|| serde_json::json!({}))
}

pub(crate) fn write_config(v: &serde_json::Value) -> Result<(), String> {
    let file = config_file().ok_or("no config directory")?;
    fs::create_dir_all(file.parent().unwrap()).map_err(|e| e.to_string())?;
    fs::write(&file, serde_json::to_string_pretty(v).unwrap()).map_err(|e| e.to_string())
}

/// App preferences (theme, fonts, ...). Opaque to the backend except for
/// `useCitoid`; the library folder is stored alongside but set separately.
#[tauri::command]
pub fn get_settings() -> serde_json::Value {
    let mut v = read_config();
    v.as_object_mut().map(|o| o.remove("library"));
    v
}

#[tauri::command]
pub fn save_settings(settings: serde_json::Value) -> Result<(), String> {
    let mut v = read_config();
    if let (Some(dst), Some(src)) = (v.as_object_mut(), settings.as_object()) {
        for (k, val) in src {
            if k != "library" {
                dst.insert(k.clone(), val.clone());
            }
        }
    }
    write_config(&v)
}

