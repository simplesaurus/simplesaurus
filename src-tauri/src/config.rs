//! The app's settings: `config.json` in the computer's config folder, read
//! once and kept in memory (only the app writes it).
//!
//! The server's access key is not in that file where the computer has a
//! keychain (Keychain on macOS, Credential Manager on Windows, the Secret
//! Service on Linux): it is kept there, and the file says so
//! (`"serverKeyKept": "keychain"`). In memory, and to everything that
//! reads the settings, `serverKey` is the key as ever. Where there is no
//! keychain (a Linux session without one), the key stays in the file,
//! which only this user can read.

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
    let mut v = config_file()
        .and_then(|f| fs::read_to_string(f).ok())
        .and_then(|s| serde_json::from_str(&s).ok())
        .filter(Value::is_object)
        .unwrap_or_else(|| serde_json::json!({}));
    if key_from_keychain(&mut v, &keychain::Real) {
        // A key found in the file (from before 0.3.0) is now in the keychain: take it out of the file.
        if let Some(file) = config_file() {
            let _ = write_private(&file, serde_json::to_string_pretty(&for_file(&v, &keychain::Real)).unwrap());
        }
    }
    v
}

const KEY: &str = "serverKey";
const KEPT: &str = "serverKeyKept";
/// In memory only: the file says the keychain has the key, and it couldn't be read.
const UNREAD: &str = "keychain, unread";

/// Where the server's access key is kept outside the settings file.
pub(crate) mod keychain {
    pub trait Keychain {
        fn get(&self) -> Option<String>;
        /// Whether the key is now kept there.
        fn set(&self, key: &str) -> bool;
        fn delete(&self);
    }

    /// The computer's keychain.
    pub struct Real;

    #[cfg(not(test))]
    fn entry() -> Option<keyring::Entry> {
        keyring::Entry::new("Simplesaurus", "server access key").ok()
    }

    #[cfg(not(test))]
    impl Keychain for Real {
        fn get(&self) -> Option<String> {
            entry()?.get_password().ok().filter(|k| !k.is_empty())
        }
        fn set(&self, key: &str) -> bool {
            // Read back: a store that takes a secret and can't give it again doesn't hold it.
            entry().is_some_and(|e| e.set_password(key).is_ok() && e.get_password().is_ok_and(|k| k == key))
        }
        fn delete(&self) {
            if let Some(e) = entry() {
                let _ = e.delete_credential();
            }
        }
    }

    /// Tests never touch the computer's keychain: there is none.
    #[cfg(test)]
    impl Keychain for Real {
        fn get(&self) -> Option<String> {
            None
        }
        fn set(&self, _: &str) -> bool {
            false
        }
        fn delete(&self) {}
    }
}

/// The settings as read from the file, made whole: the key the file says
/// is in the keychain is put in. A key still in the file is moved to the
/// keychain if there is one; true then (the file needs writing without it).
fn key_from_keychain(v: &mut Value, chain: &dyn keychain::Keychain) -> bool {
    let in_file = v[KEY].as_str().unwrap_or("").to_owned();
    if v[KEPT] == "keychain" && in_file.is_empty() {
        match chain.get() {
            Some(k) => v[KEY] = k.into(),
            // The keychain couldn't be read just now (locked, or its service
            // not running): the key may well still be in it. Remembered, so
            // that saving the settings without a key doesn't remove it.
            None => v[KEPT] = UNREAD.into(),
        }
        return false;
    }
    if in_file.is_empty() || !chain.set(&in_file) {
        return false;
    }
    v[KEPT] = "keychain".into();
    true
}

/// The settings as written to the file: without the key, when the keychain
/// holds it. `v` is the whole settings, key and all.
fn for_file(v: &Value, chain: &dyn keychain::Keychain) -> Value {
    let mut out = v.clone();
    let key = v[KEY].as_str().unwrap_or("");
    if key.is_empty() && v[KEPT] == UNREAD {
        out[KEPT] = "keychain".into();
    } else if key.is_empty() {
        // No key any more (disconnected): none left behind in the keychain.
        if v[KEPT] == "keychain" {
            chain.delete();
        }
        out.as_object_mut().map(|o| o.remove(KEPT));
    } else if chain.get().as_deref() == Some(key) || chain.set(key) {
        out[KEY] = "".into();
        out[KEPT] = "keychain".into();
    } else {
        out.as_object_mut().map(|o| o.remove(KEPT));
    }
    out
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
    // (Where there is no keychain it holds the server's access key: no one else on the computer reads it.)
    let written = for_file(&v, &keychain::Real);
    write_private(&file, serde_json::to_string_pretty(&written).unwrap())?;
    // In memory the key stays, and the note of where it is kept follows the file.
    match written.get(KEPT) {
        Some(_) if v[KEPT] == UNREAD => {}
        Some(k) => v[KEPT] = k.clone(),
        None => {
            v.as_object_mut().map(|o| o.remove(KEPT));
        }
    }
    *cached = Some(v);
    Ok(())
}

/// App preferences (theme, fonts, ...). Opaque to the backend except for
/// `useCitoid`; the library folder is stored alongside but set separately.
#[tauri::command(async)]
pub fn get_settings() -> Value {
    let mut v = read_config();
    v.as_object_mut().map(|o| (o.remove("library"), o.remove("placeRemotes")));
    v
}

#[tauri::command(async)]
pub fn save_settings(settings: Value) -> Result<(), String> {
    update_config(|v| {
        if let (Some(dst), Some(src)) = (v.as_object_mut(), settings.as_object()) {
            for (k, val) in src {
                if k != "library" && k != "placeRemotes" {
                    dst.insert(k.clone(), val.clone());
                }
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::keychain::Keychain;
    use super::*;
    use std::cell::RefCell;

    /// A keychain that works (`Some`) or a computer without one (`None`).
    struct Fake(Option<RefCell<Option<String>>>);

    impl keychain::Keychain for Fake {
        fn get(&self) -> Option<String> {
            self.0.as_ref()?.borrow().clone()
        }
        fn set(&self, key: &str) -> bool {
            self.0.as_ref().map(|c| *c.borrow_mut() = Some(key.to_owned())).is_some()
        }
        fn delete(&self) {
            if let Some(c) = &self.0 {
                *c.borrow_mut() = None;
            }
        }
    }

    #[test]
    fn the_servers_key_is_kept_in_the_keychain_and_not_in_the_file() {
        let chain = Fake(Some(RefCell::new(None)));
        // A file from before, with the key in it: moved on first read, and the file is written without it.
        let mut v = serde_json::json!({ "serverKey": "plk_old", "theme": "dark" });
        assert!(key_from_keychain(&mut v, &chain));
        assert_eq!((chain.get().as_deref(), v[KEY].as_str()), (Some("plk_old"), Some("plk_old")));
        let file = for_file(&v, &chain);
        assert_eq!((file[KEY].as_str(), file[KEPT].as_str(), file["theme"].as_str()), (Some(""), Some("keychain"), Some("dark")));
        // Read again: whole, from the keychain; nothing to rewrite.
        let mut again = file.clone();
        assert!(!key_from_keychain(&mut again, &chain));
        assert_eq!(again[KEY].as_str(), Some("plk_old"));
        // A new key replaces it; disconnecting (no key) leaves none behind.
        again[KEY] = "plk_new".into();
        assert_eq!((for_file(&again, &chain)[KEY].as_str(), chain.get().as_deref()), (Some(""), Some("plk_new")));
        again[KEY] = "".into();
        let file = for_file(&again, &chain);
        assert_eq!((file.get(KEPT), chain.get()), (None, None));
    }

    #[test]
    fn without_a_keychain_the_key_stays_in_the_file() {
        let none = Fake(None);
        let mut v = serde_json::json!({ "serverKey": "plk_k" });
        assert!(!key_from_keychain(&mut v, &none));
        let file = for_file(&v, &none);
        assert_eq!((file[KEY].as_str(), file.get(KEPT)), (Some("plk_k"), None));
        // A keychain that has gone (the file says it held the key): no key, not a crash.
        let mut lost = serde_json::json!({ "serverKey": "", "serverKeyKept": "keychain" });
        assert!(!key_from_keychain(&mut lost, &none));
        assert_eq!(lost[KEY].as_str(), Some(""));
        // …and a save meanwhile neither forgets that the keychain has it nor removes it there.
        let held = Fake(Some(RefCell::new(Some("plk_there".into()))));
        let file = for_file(&lost, &held);
        assert_eq!((file[KEPT].as_str(), held.get().as_deref()), (Some("keychain"), Some("plk_there")));
    }
}
