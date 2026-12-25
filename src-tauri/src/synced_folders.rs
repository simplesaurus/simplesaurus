//! Local folders maintained by a separate sync client. No library copy,
//! reconciliation or deletion. Only native pickers grant access to files.
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
};
use tauri_plugin_dialog::DialogExt;

#[derive(Clone, Serialize, Deserialize)]
struct Bookmark {
    folder: PathBuf,
    marker: String,
    #[serde(default)]
    vault: bool,
}
#[derive(Serialize)]
pub struct Shortcut {
    name: String,
    path: PathBuf,
}
#[derive(Serialize)]
pub struct Location {
    path: PathBuf,
    available: bool,
    /// An Obsidian vault: its notes are opened one at a time.
    vault: bool,
}
#[derive(Serialize)]
pub struct Locations {
    providers: Vec<Shortcut>,
    vaults: Vec<PathBuf>,
    folders: Vec<Location>,
}
const UNAVAILABLE: &str = "Location unavailable";
static LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());
fn config() -> Result<PathBuf, String> {
    Ok(dirs::config_dir()
        .ok_or("No configuration directory")?
        .join("simplesaurus/synced-folders.json"))
}
fn load() -> Result<Vec<Bookmark>, String> {
    load_at(&config()?)
}
fn load_at(path: &Path) -> Result<Vec<Bookmark>, String> {
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| e.to_string()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(e) => Err(e.to_string()),
    }
}
impl Bookmark {
    fn available(&self) -> bool {
        self.folder
            .join(format!(".simplesaurus-location-{}", self.marker))
            .is_file()
            && fs::read_dir(&self.folder).is_ok()
    }
}
/// The local folders added whose documents are shown with the library's
/// (linked.rs), but for Obsidian vaults: those that are there now, and those
/// that aren't.
pub(crate) fn there_or_not() -> (Vec<PathBuf>, Vec<PathBuf>) {
    let (there, not): (Vec<_>, Vec<_>) = load().unwrap_or_default().into_iter().filter(|b| !b.vault).partition(Bookmark::available);
    let folders = |all: Vec<Bookmark>| all.into_iter().map(|b| b.folder).collect();
    (folders(there), folders(not))
}
/// Those that are there now.
pub(crate) fn shown() -> Vec<PathBuf> {
    there_or_not().0
}
// Also catches an unmounted volume whose empty mountpoint still exists.
// Never create a directory, recreate a marker, or interpret absence as deletion.
pub(crate) fn check_file(file: &Path) -> Result<(), String> {
    if load()?
        .iter()
        .any(|b| file.starts_with(&b.folder) && !b.available())
    {
        return Err(UNAVAILABLE.into());
    }
    Ok(())
}
fn providers(home: &Path) -> Vec<Shortcut> {
    let mut found = Vec::new();
    let mut add = |name: &str, path: PathBuf| {
        if path.is_dir() && !found.iter().any(|s: &Shortcut| s.path == path) {
            found.push(Shortcut {
                name: name.into(),
                path,
            });
        }
    };
    for name in ["Dropbox", "OneDrive", "Google Drive", "iCloudDrive"] {
        add(
            if name == "iCloudDrive" {
                "iCloud Drive"
            } else {
                name
            },
            home.join(name),
        );
    }
    // macOS File Provider roots may include the account name.
    #[cfg(target_os = "macos")]
    {
        add(
            "iCloud Drive",
            home.join("Library/Mobile Documents/com~apple~CloudDocs"),
        );
        if let Ok(entries) = fs::read_dir(home.join("Library/CloudStorage")) {
            for e in entries.flatten() {
                let n = e.file_name();
                let n = n.to_string_lossy();
                for (prefix, provider) in [
                    ("GoogleDrive", "Google Drive"),
                    ("OneDrive", "OneDrive"),
                    ("Dropbox", "Dropbox"),
                ] {
                    if n == prefix || n.starts_with(&format!("{prefix}-")) {
                        add(provider, e.path());
                    }
                }
            }
        }
    }
    #[cfg(windows)]
    for name in ["OneDrive", "OneDriveCommercial", "OneDriveConsumer"] {
        if let Some(path) = std::env::var_os(name) {
            add("OneDrive", path.into());
        }
    }
    found
}
// Obsidian records known vaults in its per-user settings. No disk crawl.
fn known_vaults(config: &Path) -> Vec<PathBuf> {
    let bytes = match fs::read(config.join("obsidian/obsidian.json")) {
        Ok(b) => b,
        Err(_) => return vec![],
    };
    let data: serde_json::Value = serde_json::from_slice(&bytes).unwrap_or_default();
    let mut paths: Vec<_> = data["vaults"]
        .as_object()
        .into_iter()
        .flat_map(|v| v.values())
        .filter_map(|entry| entry["path"].as_str())
        .map(PathBuf::from)
        .filter(|p| p.is_absolute() && p.join(".obsidian").is_dir())
        .collect();
    paths.sort();
    paths.dedup();
    paths
}

#[derive(Serialize)]
#[serde(untagged)]
pub enum OpenNote {
    Editable(String),
    Vault {
        name: String,
        text: String,
        session: String,
    },
}
const LIMIT: usize = 4 * 1024 * 1024;
struct VaultEdit {
    session: String,
    file: PathBuf,
    bookmark: Bookmark,
    base: String,
}
// The webview gets a handle, never authority to write a path of its choice.
static VAULT_EDIT: std::sync::Mutex<Option<VaultEdit>> = std::sync::Mutex::new(None);
fn vault_text(file: &Path) -> Result<String, String> {
    use std::io::Read;
    let mut bytes = Vec::new();
    fs::File::open(file)
        .and_then(|f| f.take(LIMIT as u64 + 1).read_to_end(&mut bytes))
        .map_err(|e| e.to_string())?;
    if bytes.len() > LIMIT {
        return Err("Vault notes are limited to 4 MiB".into());
    }
    String::from_utf8(bytes).map_err(|_| "This note isn't UTF-8 text".into())
}
impl VaultEdit {
    fn validate(&self) -> Result<(), String> {
        if !self.bookmark.available() {
            return Err(UNAVAILABLE.into());
        }
        let file = &self.file;
        if file.canonicalize().ok().as_ref() != Some(file)
            || !file.starts_with(&self.bookmark.folder)
            || !file.is_file()
            || !crate::outside::is_markdown(file)
        {
            return Err("The note moved or is no longer a regular Markdown file".into());
        }
        if vault_text(file)? != self.base {
            return Err(
                "The note changed on disk. Nothing was saved. Copy your edits before reopening it."
                    .into(),
            );
        }
        Ok(())
    }
    fn save(&mut self, text: String) -> Result<(), String> {
        use std::io::Write;
        if text.len() > LIMIT {
            return Err("Vault notes are limited to 4 MiB".into());
        }
        self.validate()?;
        if text == self.base {
            return Ok(());
        }
        let perms = fs::metadata(&self.file)
            .map_err(|e| e.to_string())?
            .permissions();
        if perms.readonly() {
            return Err("The note is read-only".into());
        }
        let mut tmp = tempfile::NamedTempFile::new_in(self.file.parent().ok_or("No folder")?)
            .map_err(|e| e.to_string())?;
        tmp.write_all(text.as_bytes())
            .and_then(|_| tmp.as_file().set_permissions(perms))
            .and_then(|_| tmp.as_file().sync_all())
            .map_err(|e| e.to_string())?;
        // Check again after staging, immediately before atomic replacement.
        self.validate()?;
        tmp.persist(&self.file).map_err(|e| e.to_string())?;
        self.base = text;
        Ok(())
    }
}
#[tauri::command(async)]
pub fn save_vault_note(session: String, text: String) -> Result<(), String> {
    let mut held = crate::lock(&VAULT_EDIT);
    held.as_mut()
        .filter(|v| v.session == session)
        .ok_or("Reopen the vault note before saving")?
        .save(text)
}
#[tauri::command(async)]
pub fn close_vault_note(session: String) {
    let mut held = crate::lock(&VAULT_EDIT);
    if held.as_ref().is_some_and(|v| v.session == session) {
        *held = None;
    }
}
#[tauri::command(async)]
pub fn synced_folder_choices() -> Result<Locations, String> {
    Ok(Locations {
        vaults: dirs::config_dir()
            .map(|d| known_vaults(&d))
            .unwrap_or_default(),
        providers: dirs::home_dir().map(|h| providers(&h)).unwrap_or_default(),
        folders: load()?
            .into_iter()
            .map(|b| Location {
                available: b.available(),
                vault: b.vault,
                path: b.folder,
            })
            .collect(),
    })
}
// Forget only the local bookmark, even if the drive is unplugged. Never
// delete the folder, notes or marker (it may have synced to another machine).
fn forget_at(config: &Path, folder: &Path) -> Result<(), String> {
    let mut all = load_at(config)?;
    // (As it was linked, or as the window writes it: linked.rs.)
    let is = |b: &Bookmark| b.folder == folder || crate::linked::written(&b.folder) == folder.to_string_lossy();
    if !all.iter().any(is) {
        return Ok(());
    }
    all.retain(|b| !is(b));
    crate::library::write_private(config, serde_json::to_vec(&all).map_err(|e| e.to_string())?)
}
#[tauri::command(async)]
pub fn forget_synced_folder(folder: PathBuf) -> Result<(), String> {
    let _lock = crate::lock(&LOCK);
    forget_at(&config()?, &folder)
}
#[tauri::command(async)]
pub fn choose_synced_folder(
    app: tauri::AppHandle,
    start: Option<String>,
) -> Result<Option<PathBuf>, String> {
    let mut picker = app
        .dialog()
        .file()
        .set_title("Choose a folder to add to Simplesaurus");
    if let Some(start) = start {
        picker = picker.set_directory(start);
    }
    let Some(folder) = picker.blocking_pick_folder() else {
        return Ok(None);
    };
    let folder = folder
        .into_path()
        .map_err(|e| e.to_string())?
        .canonicalize()
        .map_err(|e| e.to_string())?;
    let root = crate::library::library_dir()?
        .canonicalize()
        .map_err(|e| e.to_string())?;
    if root.starts_with(&folder)
        || (folder.starts_with(&root) && !folder.join(".obsidian").is_dir())
    {
        return Err("Choose a folder outside your Simplesaurus library".into());
    }
    let _lock = crate::lock(&LOCK);
    let mut all = load()?;
    if let Some(b) = all.iter().find(|b| b.folder == folder) {
        return if b.available() {
            Ok(Some(folder))
        } else {
            Err(UNAVAILABLE.into())
        };
    }
    let marker = format!("{:032x}", rand::random::<u128>());
    fs::File::create_new(folder.join(format!(".simplesaurus-location-{marker}")))
        .map_err(|e| format!("Couldn't add this folder: {e}"))?;
    all.push(Bookmark {
        folder: folder.clone(),
        marker,
        vault: folder.ancestors().any(|p| p.join(".obsidian").is_dir()),
    });
    let path = config()?;
    fs::create_dir_all(path.parent().unwrap()).map_err(|e| e.to_string())?;
    crate::library::write_private(&path, serde_json::to_vec(&all).map_err(|e| e.to_string())?)?;
    Ok(Some(folder))
}
#[tauri::command(async)]
pub fn open_synced_markdown(
    app: tauri::AppHandle,
    folder: PathBuf,
) -> Result<Option<OpenNote>, String> {
    let all = load()?;
    let b = all
        .iter()
        .find(|b| b.folder == folder)
        .ok_or("Unknown location")?;
    if !b.available() {
        return Err(UNAVAILABLE.into());
    }
    let Some(file) = app
        .dialog()
        .file()
        .set_directory(&folder)
        .add_filter("Markdown", &["md", "markdown"])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    if !b.available() {
        return Err(UNAVAILABLE.into());
    }
    let file = file
        .into_path()
        .map_err(|e| e.to_string())?
        .canonicalize()
        .map_err(|e| e.to_string())?;
    if !file.starts_with(&folder) || !file.is_file() || !crate::outside::is_markdown(&file) {
        return Err("Choose a Markdown file inside this folder".into());
    }
    if b.vault
        || file
            .ancestors()
            .skip(1)
            .any(|p| p.join(".obsidian").is_dir())
    {
        let text = vault_text(&file)?;
        let session = format!("{:032x}", rand::random::<u128>());
        let name = file
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned();
        *crate::lock(&VAULT_EDIT) = Some(VaultEdit {
            session: session.clone(),
            file,
            bookmark: b.clone(),
            base: text.clone(),
        });
        return Ok(Some(OpenNote::Vault {
            name,
            text,
            session,
        }));
    }
    let root = crate::library::library_dir()?
        .canonicalize()
        .map_err(|e| e.to_string())?;
    if let Ok(rel) = file.strip_prefix(root) {
        let id = rel.to_string_lossy().replace('\\', "/");
        return if crate::library::valid_id(&id) {
            Ok(Some(OpenNote::Editable(id)))
        } else {
            Err("Not a library document".into())
        };
    }
    crate::outside::add(&file).map(OpenNote::Editable).map(Some)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn discovers_registered_present_vaults_and_reads_obsidian_syntax_verbatim() {
        let base = std::env::temp_dir().join(format!("ss-vault-{}", rand::random::<u64>()));
        let vault = base.join("Notes");
        fs::create_dir_all(vault.join(".obsidian")).unwrap();
        fs::create_dir_all(base.join("obsidian")).unwrap();
        fs::write(base.join("obsidian/obsidian.json"), serde_json::to_vec(&serde_json::json!({"vaults": {"a": {"path": vault}, "b": {"path": base.join("missing")}, "c": {"path": vault} }})).unwrap()).unwrap();
        assert_eq!(known_vaults(&base), [vault.clone()]);
        let note = vault.join("α.md");
        let original = "\u{feff}---\r\ntags: [work]\r\n---\r\n[[Page|alias]] ![[image.png]] ^block\r\n> [!tip] Hello\r\n```dataview\r\nLIST\r\n```\r\n";
        fs::write(&note, original).unwrap();
        assert!(vault_text(&note).unwrap() == original);
        assert_eq!(fs::read(&note).unwrap(), original.as_bytes());
        fs::write(&note, [255]).unwrap();
        assert!(vault_text(&note).is_err());
        fs::File::create(&note)
            .unwrap()
            .set_len(4 * 1024 * 1024 + 1)
            .unwrap();
        assert!(vault_text(&note).is_err());
        fs::remove_dir_all(base).unwrap();
    }
    #[test]
    fn vault_saves_preserve_bytes_and_refuse_stale_or_unavailable_targets() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().canonicalize().unwrap();
        let marker = folder.join(".simplesaurus-location-test");
        fs::write(&marker, "").unwrap();
        let file = folder.join("note.md");
        let original = "\u{feff}---\r\ntags: [work]\r\n---\r\n[[Page|alias]] ![[pic.png]]<span>Old</span>\r\n```dataview\r\nLIST\r\n```";
        fs::write(&file, original).unwrap();
        let mut edit = VaultEdit {
            session: "test".into(),
            file: file.clone(),
            base: original.into(),
            bookmark: Bookmark {
                folder,
                marker: "test".into(),
                vault: true,
            },
        };
        let next = original.replace("Old", "New");
        edit.save(next.clone()).unwrap();
        assert_eq!(fs::read(&file).unwrap(), next.as_bytes());
        edit.save(next.replace("New", "Again")).unwrap();
        fs::write(&file, "External edit").unwrap();
        assert!(edit.save("Stale".into()).is_err());
        assert_eq!(fs::read(&file).unwrap(), b"External edit");
        fs::remove_file(&file).unwrap();
        assert!(edit.save("Recreate".into()).is_err());
        assert!(!file.exists());
        fs::remove_file(marker).unwrap();
        assert_eq!(edit.save("Offline".into()).unwrap_err(), UNAVAILABLE);
    }
    #[test]
    fn forgetting_keeps_files_and_other_bookmarks_even_offline() {
        let d = tempfile::tempdir().unwrap();
        let config = d.path().join("bookmarks.json");
        let folder = d.path().join("online");
        fs::create_dir(&folder).unwrap();
        fs::write(folder.join("note.md"), "original").unwrap();
        let offline = d.path().join("offline");
        let all = [&folder, &offline].map(|p| Bookmark {
            folder: p.clone(),
            marker: "test".into(),
            vault: false,
        });
        fs::write(&config, serde_json::to_vec(&all).unwrap()).unwrap();
        forget_at(&config, &offline).unwrap();
        assert_eq!(load_at(&config).unwrap()[0].folder, folder);
        forget_at(&config, &folder).unwrap();
        assert!(load_at(&config).unwrap().is_empty());
        assert_eq!(fs::read(folder.join("note.md")).unwrap(), b"original");
        assert!(!offline.exists());
    }
    #[test]
    fn missing_and_replaced_mounts_are_unavailable_until_the_original_returns() {
        let home = std::env::temp_dir().join(format!("ss-cloud-test-{}", rand::random::<u64>()));
        let folder = home.join("Dropbox");
        fs::create_dir_all(&folder).unwrap();
        assert!(providers(&home)
            .iter()
            .any(|p| p.name == "Dropbox" && p.path == folder));
        assert!(!providers(&home)
            .iter()
            .any(|p| p.path == home.join("Google Drive")));
        let b = Bookmark {
            folder: folder.clone(),
            marker: "test".into(),
            vault: false,
        };
        fs::write(folder.join(".simplesaurus-location-test"), "").unwrap();
        fs::write(folder.join("note.md"), "my note").unwrap();
        assert!(b.available());
        let offline = home.join("unmounted");
        fs::rename(&folder, &offline).unwrap();
        assert!(!b.available());
        fs::create_dir(&folder).unwrap();
        assert!(!b.available());
        fs::remove_dir(&folder).unwrap();
        fs::rename(&offline, &folder).unwrap();
        assert!(b.available());
        assert_eq!(
            fs::read_to_string(folder.join("note.md")).unwrap(),
            "my note"
        );
        fs::remove_dir_all(home).unwrap();
    }
}
