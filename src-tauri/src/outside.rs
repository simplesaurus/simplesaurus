//! Markdown files outside the library: opened where they are (a double
//! click, Open with, `simplesaurus-app file.md`) rather than copied in.
//!
//! Their id is their absolute path ("/home/ann/notes/plan.md"), which no
//! library id can be (those are relative). They're saved in place, never
//! renamed to match their title, and have no history: the library's
//! history is of the library's folder.
//!
//! Each one opened is listed, most recently opened first, in
//! `other-files.json` beside the settings: on this computer only, as the
//! paths are. Home's "Other files" tab shows the list. A file can only be
//! read or saved by its path while it's on the list, so a path the window
//! makes up can't reach any other file.

use std::fs;
use std::path::{Path, PathBuf};

use crate::library::{summary_of, DocSummary, Saved, Staged, DOC_WRITES};

/// At most this many are remembered; the oldest go first.
const KEEP: usize = 200;

fn list_file() -> Option<PathBuf> {
    dirs::config_dir().map(|d| d.join("simplesaurus").join("other-files.json"))
}

static LIST: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn load(file: &Path) -> Vec<String> {
    fs::read_to_string(file).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

fn store(file: &Path, list: &[String]) -> Result<(), String> {
    fs::create_dir_all(file.parent().ok_or("bad path")?).map_err(|e| e.to_string())?;
    crate::library::write_private(file, serde_json::to_string_pretty(list).unwrap())
}

/// Is this a Markdown file's name (.md or .markdown)?
pub(crate) fn is_markdown(p: &Path) -> bool {
    p.extension().and_then(|e| e.to_str()).is_some_and(|e| e.eq_ignore_ascii_case("md") || e.eq_ignore_ascii_case("markdown"))
}

/// Is this id a file outside the library (an absolute path)?
pub fn is_outside(id: &str) -> bool {
    Path::new(id).is_absolute()
}

/// Put a file at the top of the list (it was just opened); its id.
pub(crate) fn add(file: &Path) -> Result<String, String> {
    add_in(&list_file().ok_or("no config directory")?, file)
}

fn add_in(list: &Path, file: &Path) -> Result<String, String> {
    let id = file.to_string_lossy().into_owned();
    let _one = crate::lock(&LIST);
    let mut ids = load(list);
    ids.retain(|i| i != &id);
    ids.insert(0, id.clone());
    ids.truncate(KEEP);
    store(list, &ids)?;
    Ok(id)
}

/// The file an outside id is, if it's on the list.
/// Or one in a linked folder, which needn't have been opened before (linked.rs).
pub(crate) fn path(id: &str) -> Result<PathBuf, String> {
    crate::synced_folders::check_file(Path::new(id))?;
    if let Some((root, rel)) = crate::linked::doc(id) {
        return Ok(root.join(rel));
    }
    path_in(&list_file().ok_or("no config directory")?, id)
}

fn path_in(list: &Path, id: &str) -> Result<PathBuf, String> {
    let p = Path::new(id);
    if !p.is_absolute() || !is_markdown(p) || !load(list).iter().any(|i| i == id) {
        return Err(format!("not a file Simplesaurus has opened: {id}"));
    }
    Ok(p.to_path_buf())
}

/// The listed files that are still there, most recently opened first.
#[tauri::command(async)]
pub fn list_other_docs() -> Vec<DocSummary> {
    list_file().map(|f| list_in(&f)).unwrap_or_default()
}

fn list_in(list: &Path) -> Vec<DocSummary> {
    files_in(list).iter().map(|(id, path)| summary_of(id, path)).collect()
}

/// Each listed file that is still there: its id and where it is.
fn files_in(list: &Path) -> Vec<(String, PathBuf)> {
    load(list).into_iter().map(|id| (id.clone(), PathBuf::from(id))).filter(|(_, p)| p.is_file()).collect()
}

/// The same, for searching them (search.rs).
pub(crate) fn files() -> Vec<(String, PathBuf)> {
    list_file().map(|f| files_in(&f)).unwrap_or_default()
}

/// Take a file off the list (the file itself is left alone).
#[tauri::command(async)]
pub fn forget_other_doc(id: String) -> Result<(), String> {
    let list = list_file().ok_or("no config directory")?;
    let _one = crate::lock(&LIST);
    let mut ids = load(&list);
    ids.retain(|i| i != &id);
    store(&list, &ids)
}

/// A file's text as the window has it: no byte-order mark, and "\n" line
/// endings (cli/text-file.ts does the same for the command).
pub(crate) fn plain(text: &str) -> String {
    text.strip_prefix('\u{feff}').unwrap_or(text).replace("\r\n", "\n")
}

/// `text` (plain) in the form of `file`, the text it replaces: its mark, and
/// "\r\n" where most of its lines end so. Other programs, and Git, have the
/// file too: an edit changes only what it edits.
fn like_file(text: &str, file: &str) -> String {
    let crlf = file.matches("\r\n").count() * 2 > file.matches('\n').count();
    let mark = if file.starts_with('\u{feff}') { "\u{feff}" } else { "" };
    format!("{mark}{}", if crlf { text.replace('\n', "\r\n") } else { text.to_owned() })
}

/// The new contents of a file that isn't Simplesaurus's own (an outside one,
/// or one in a linked folder), ready to go over it: in the form it has, with
/// its permissions. Renaming over a file takes no leave to write it, so one
/// that is read-only is refused here.
pub(crate) fn staged_like(file: &Path, content: &str) -> Result<Staged, String> {
    let content = plain(content);
    let was = fs::read(file).ok();
    let was = was.as_deref().map(String::from_utf8_lossy).unwrap_or_default();
    let permissions = fs::metadata(file).ok().map(|m| m.permissions());
    if permissions.as_ref().is_some_and(fs::Permissions::readonly) {
        return Err("the file is read-only".into());
    }
    let staged = Staged::new(file, like_file(&content, &was).as_bytes(), true)?;
    if let Some(p) = permissions {
        let _ = fs::set_permissions(&staged.tmp, p);
    }
    Ok(staged)
}

/// Save an outside file where it is, under the same name. As a library
/// save does, nothing is written when the file changed since the window
/// last saw it (`found`) or has gone (`gone`). It keeps its permissions
/// and its line endings.
pub(crate) fn save(file: &Path, id: &str, content: String, base: Option<&str>) -> Result<Saved, String> {
    let staged = staged_like(file, &content)?;
    let _one = crate::lock(&DOC_WRITES);
    if base.is_some() && !file.exists() {
        return Ok(Saved { id: id.into(), found: None, gone: true });
    }
    if let (Some(base), Ok(found)) = (base, fs::read(file)) {
        let found = plain(&String::from_utf8_lossy(&found));
        if found != plain(base) && found != plain(&content) {
            return Ok(Saved { id: id.into(), found: Some(found), gone: false });
        }
    }
    staged.finish()?;
    Ok(Saved { id: id.into(), found: None, gone: false })
}

/// An outside file's text.
pub(crate) fn read(id: &str) -> Result<String, String> {
    match fs::read_to_string(path(id)?) {
        Ok(text) => Ok(plain(&text)),
        Err(e) if e.kind() == std::io::ErrorKind::InvalidData => Err("its text isn't UTF-8. Save it as UTF-8 in the program it came from, then open it again".into()),
        Err(e) => Err(e.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn files_are_listed_newest_first_and_only_listed_ones_can_be_reached() {
        let base = std::env::temp_dir().join(format!("simplesaurus-outside-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&base).unwrap();
        let list = base.join("other-files.json");
        let (a, b) = (base.join("a.md"), base.join("b.markdown"));
        fs::write(&a, "# Alpha\n\nText.\n").unwrap();
        fs::write(&b, "# Beta\n").unwrap();
        let ida = add_in(&list, &a).unwrap();
        let idb = add_in(&list, &b).unwrap();
        add_in(&list, &a).unwrap();
        let titles: Vec<String> = list_in(&list).iter().map(|d| serde_json::to_value(d).unwrap()["title"].as_str().unwrap().to_owned()).collect();
        assert_eq!(titles, ["Alpha", "Beta"]);
        assert_eq!(path_in(&list, &idb).unwrap(), b);
        // Not on the list, relative, or not Markdown: not reachable.
        fs::write(base.join("c.md"), "x").unwrap();
        assert!(path_in(&list, &base.join("c.md").to_string_lossy()).is_err());
        assert!(path_in(&list, "a.md").is_err());
        // A file that has gone isn't shown, but stays listed.
        fs::remove_file(&b).unwrap();
        assert_eq!(list_in(&list).len(), 1);
        assert_eq!(load(&list), [ida, idb]);
        fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn a_save_keeps_the_files_line_endings_and_mark_and_leaves_a_read_only_one_alone() {
        let dir = tempfile::tempdir().unwrap();
        let f = dir.path().join("Notes.md");
        let on_disk = || fs::read_to_string(&f).unwrap();
        // The window has it plain; the file isn't taken for changed by that.
        fs::write(&f, "\u{feff}# Old\r\n\r\nOne.\r\n").unwrap();
        let s = save(&f, "x", "# Old\n\nOne, two.\n".into(), Some("# Old\n\nOne.\n")).unwrap();
        assert!(s.found.is_none());
        assert_eq!(on_disk(), "\u{feff}# Old\r\n\r\nOne, two.\r\n");
        // And again, from what was just saved.
        assert!(save(&f, "x", "# Old\n".into(), Some("# Old\n\nOne, two.\n")).unwrap().found.is_none());
        // Changed by something else: told, in the window's form.
        fs::write(&f, "# Old\r\n\r\nTheirs.\r\n").unwrap();
        assert_eq!(save(&f, "x", "# Mine\n".into(), Some("# Old\n")).unwrap().found.as_deref(), Some("# Old\n\nTheirs.\n"));
        // A few such lines in a file of the other kind don't make it one.
        fs::write(&f, "a\r\nb\nc\nd\n").unwrap();
        save(&f, "x", "a\nb\n".into(), Some("a\nb\nc\nd\n")).unwrap();
        assert_eq!(on_disk(), "a\nb\n");
        let mut p = fs::metadata(&f).unwrap().permissions();
        p.set_readonly(true);
        fs::set_permissions(&f, p).unwrap();
        assert!(save(&f, "x", "new\n".into(), Some("a\nb\n")).err().unwrap().contains("read-only"));
        assert_eq!(on_disk(), "a\nb\n");
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn a_save_writes_in_place_under_the_same_name_and_keeps_permissions() {
        let base = std::env::temp_dir().join(format!("simplesaurus-outside-save-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&base).unwrap();
        let f = base.join("Notes.md");
        fs::write(&f, "# Old\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&f, fs::Permissions::from_mode(0o640)).unwrap();
        }
        let id = f.to_string_lossy().into_owned();
        let saved = save(&f, &id, "# A new title\n".into(), Some("# Old\n")).unwrap();
        assert_eq!(saved, Saved { id: id.clone(), found: None, gone: false });
        assert_eq!(fs::read_to_string(&f).unwrap(), "# A new title\n");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&f).unwrap().permissions().mode() & 0o777, 0o640);
        }
        // Changed elsewhere since: not written over.
        fs::write(&f, "# Edited elsewhere\n").unwrap();
        let saved = save(&f, &id, "# Mine\n".into(), Some("# A new title\n")).unwrap();
        assert_eq!(saved.found.as_deref(), Some("# Edited elsewhere\n"));
        fs::remove_file(&f).unwrap();
        assert!(save(&f, &id, "# Mine\n".into(), Some("# Edited elsewhere\n")).unwrap().gone);
        assert_eq!(fs::read_dir(&base).unwrap().count(), 0, "no staging file left behind");
        fs::remove_dir_all(&base).unwrap();
    }
}
