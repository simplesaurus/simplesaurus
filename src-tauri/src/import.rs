//! Import: documents from outside the library (Markdown, text and Word
//! files, or a folder of them) become documents in it. The window reads
//! each file (`import_read`), turns a Word file into Markdown (src/import.ts),
//! and makes the document (`import_doc`). Only these kinds of file are read,
//! and those Pandoc adds where it is installed (pandoc.rs).

use crate::library::{free_name, library_dir, slugify, title_of, valid_folder, write_atomic};
use std::fs;
use std::path::{Path, PathBuf};

const KINDS: [&str; 4] = ["md", "markdown", "txt", "docx"];

fn importable(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| KINDS.contains(&e.to_ascii_lowercase().as_str())) || crate::pandoc::reads(path)
}

/// The bytes of a file picked or dropped for import.
#[tauri::command(async)]
pub fn import_read(path: String) -> Result<tauri::ipc::Response, String> {
    let path = PathBuf::from(path);
    if !importable(&path) {
        return Err("This kind of file can't be imported.".into());
    }
    fs::read(&path).map(tauri::ipc::Response::new).map_err(|e| format!("Couldn't read {}: {e}", path.display()))
}

/// The files in a folder that can be imported, as paths relative to it
/// (hidden folders and files left out), in a stable order.
#[tauri::command(async)]
pub fn import_list(dir: String) -> Result<Vec<String>, String> {
    let root = PathBuf::from(dir);
    let mut out = Vec::new();
    list_in(&root, &root, &mut out, 0);
    out.sort();
    Ok(out)
}

fn list_in(root: &Path, dir: &Path, out: &mut Vec<String>, depth: usize) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let path = e.path();
        if e.file_name().to_string_lossy().starts_with('.') {
            continue;
        }
        if path.is_dir() && depth < 8 {
            list_in(root, &path, out, depth + 1);
        } else if path.is_file() && importable(&path) {
            if let Ok(rel) = path.strip_prefix(root) {
                out.push(rel.to_string_lossy().replace('\\', "/"));
            }
        }
    }
}

/// Make a document holding `text` in `folder` (made if missing; "" for
/// none), named from its title, or from `name` (the file it came from) when
/// it has none. Returns its id.
#[tauri::command(async)]
pub fn import_doc(folder: String, name: String, text: String) -> Result<String, String> {
    import_doc_in(&library_dir()?, &folder, &name, &text)
}

pub(crate) fn import_doc_in(root: &Path, folder: &str, name: &str, text: &str) -> Result<String, String> {
    let folder = folder.trim_matches('/');
    if !valid_folder(folder) {
        return Err(format!("not a folder name Simplesaurus allows: {folder}"));
    }
    let dir = if folder.is_empty() { root.to_path_buf() } else { root.join(folder) };
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let stem = Path::new(name).file_stem().and_then(|s| s.to_str()).unwrap_or("imported");
    // Its title is its first heading; without one, the file's name.
    let headed = text.lines().any(|l| l.starts_with("# "));
    let slug = if headed { title_of(text).map(|t| slugify(&t)) } else { None }.unwrap_or_else(|| slugify(stem));
    let file = free_name(&dir, if slug.is_empty() { "imported" } else { &slug }, None);
    write_atomic(&dir.join(&file), text)?;
    Ok(if folder.is_empty() { file } else { format!("{folder}/{file}") })
}

/// A Markdown file the app was opened with ("Open with Simplesaurus", or a
/// double click): its id, and whether it's outside the library. One
/// outside is opened where it is and put on the list of other files
/// (outside.rs). `cwd` resolves a relative path.
pub fn launch_file(args: &[String], cwd: &Path) -> Option<(String, bool)> {
    let root = library_dir().ok()?;
    let (id, outside) = launch_file_in(&root, args, cwd)?;
    if outside {
        crate::outside::add(Path::new(&id)).ok()?;
    }
    Some((id, outside))
}

pub(crate) fn launch_file_in(root: &Path, args: &[String], cwd: &Path) -> Option<(String, bool)> {
    let arg = args.iter().skip(1).find(|a| crate::outside::is_markdown(Path::new(a.as_str())))?;
    let file = fs::canonicalize(cwd.join(arg)).ok()?;
    let lib = fs::canonicalize(root).ok()?;
    if let Ok(rel) = file.strip_prefix(&lib) {
        let id = rel.to_string_lossy().replace('\\', "/");
        if crate::library::valid_id(&id) {
            return Some((id, false));
        }
    }
    file.is_file().then(|| (file.to_string_lossy().into_owned(), true))
}

/// What the app was started with, for the window as it starts: the
/// document's id, and whether it is outside the library (outside.rs).
#[tauri::command(async)]
pub fn take_launch_file() -> Option<(String, bool)> {
    if TAKEN.swap(true, std::sync::atomic::Ordering::SeqCst) {
        return None;
    }
    let args: Vec<String> = std::env::args().collect();
    let from_args = std::env::current_dir().ok().and_then(|cwd| launch_file(&args, &cwd));
    // macOS hands the file over as an event instead (`opened`).
    from_args.or_else(|| crate::lock(&OPENED).take())
}

/// Whether the window has asked what it was started with.
static TAKEN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
/// A file the system opened the app with before the window asked.
static OPENED: std::sync::Mutex<Option<(String, bool)>> = std::sync::Mutex::new(None);

/// The arguments `launch_file` takes, from the addresses macOS gives the
/// app when a file is opened with it (Finder's Open With, a double click):
/// there the file is never a program argument. Only files; the first place
/// is the program's own name, as in `argv`.
pub(crate) fn file_args(urls: &[tauri::Url]) -> Vec<String> {
    std::iter::once(String::new()).chain(urls.iter().filter(|u| u.scheme() == "file").filter_map(|u| u.to_file_path().ok()).map(|p| p.to_string_lossy().into_owned())).collect()
}

/// The system opened the app with these addresses (macOS): the Markdown
/// file among them opens in the window, now if the window is up, else
/// when it asks (`take_launch_file`).
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn opened(app: &tauri::AppHandle, urls: &[tauri::Url]) {
    use tauri::{Emitter, Manager};
    let Some(found) = launch_file(&file_args(urls), Path::new("/")) else { return };
    if TAKEN.load(std::sync::atomic::Ordering::SeqCst) {
        let _ = app.emit("open-doc", found.0);
        if let Some(w) = app.get_webview_window("main") {
            let _ = w.unminimize();
            let _ = w.set_focus();
        }
    } else {
        *crate::lock(&OPENED) = Some(found);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn files_the_system_opens_the_app_with_become_launch_arguments() {
        let urls: Vec<tauri::Url> = ["file:///tmp/my%20notes/plan.md", "https://example.org/x.md", "file:///tmp/b.md"].iter().map(|u| u.parse().unwrap()).collect();
        // (The files only, each as a path: how a path is spelt is the system's.)
        let args = file_args(&urls);
        #[cfg(unix)]
        assert_eq!(args, ["", "/tmp/my notes/plan.md", "/tmp/b.md"]);
        assert!(args[0].is_empty() && args.len() <= 3 && !args.iter().any(|a| a.contains("example.org")), "{args:?}");
        assert_eq!(file_args(&[]), [""]);
    }

    #[test]
    fn imports_into_a_folder_named_by_title_or_file() {
        let root = std::env::temp_dir().join(format!("simplesaurus-import-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        assert_eq!(import_doc_in(&root, "", "x.md", "# Annual report\n\nText.\n").unwrap(), "annual-report.md");
        assert_eq!(import_doc_in(&root, "", "x.md", "# Annual report\n").unwrap(), "annual-report-2.md");
        assert_eq!(import_doc_in(&root, "Old notes/2024", "Meeting notes.txt", "No heading.\n").unwrap(), "Old notes/2024/meeting-notes.md");
        assert!(import_doc_in(&root, "../out", "a.md", "x").is_err());
        fs::write(root.join("Old notes/a.docx"), "").unwrap();
        fs::write(root.join("Old notes/.hidden.md"), "").unwrap();
        fs::write(root.join("Old notes/pic.png"), "").unwrap();
        assert_eq!(import_list(root.join("Old notes").display().to_string()).unwrap(), vec!["2024/meeting-notes.md", "a.docx"]);
        assert!(import_read(root.join("Old notes/pic.png").display().to_string()).is_err());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn a_launch_file_in_the_library_opens_by_its_id_and_one_outside_by_its_path() {
        let base = std::env::temp_dir().join(format!("simplesaurus-launch-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);
        let root = base.join("lib");
        fs::create_dir_all(root.join("notes")).unwrap();
        fs::write(root.join("notes/plan.md"), "# Plan\n").unwrap();
        fs::write(base.join("Elsewhere.md"), "# From the desktop\n").unwrap();
        let args = |a: &str| vec!["simplesaurus".to_string(), a.to_string()];
        assert_eq!(launch_file_in(&root, &args("lib/notes/plan.md"), &base), Some(("notes/plan.md".into(), false)));
        let outside = fs::canonicalize(base.join("Elsewhere.md")).unwrap().to_string_lossy().into_owned();
        assert_eq!(launch_file_in(&root, &args("Elsewhere.md"), &base), Some((outside, true)));
        assert!(!root.join("from-the-desktop.md").exists(), "not copied in");
        assert_eq!(launch_file_in(&root, &args("missing.md"), &base), None);
        assert_eq!(launch_file_in(&root, &["simplesaurus".to_string()], &base), None);
        fs::remove_dir_all(&base).unwrap();
    }
}
