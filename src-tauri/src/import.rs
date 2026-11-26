//! Import: documents from outside the library (Markdown, text and Word
//! files, or a folder of them) become documents in it. The window reads
//! each file (`import_read`), turns a Word file into Markdown (src/import.ts),
//! and makes the document (`import_doc`). Only these kinds of file are read.

use crate::library::{free_name, library_dir, slugify, title_of, valid_folder, write_atomic};
use std::fs;
use std::path::{Path, PathBuf};

const KINDS: [&str; 4] = ["md", "markdown", "txt", "docx"];

fn importable(path: &Path) -> bool {
    path.extension().and_then(|e| e.to_str()).is_some_and(|e| KINDS.contains(&e.to_ascii_lowercase().as_str()))
}

/// The bytes of a file picked or dropped for import.
#[tauri::command(async)]
pub fn import_read(path: String) -> Result<tauri::ipc::Response, String> {
    let path = PathBuf::from(path);
    if !importable(&path) {
        return Err("Only Markdown, text and Word (.docx) files can be imported.".into());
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

#[cfg(test)]
mod tests {
    use super::*;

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
}
