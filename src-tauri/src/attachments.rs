//! Attachments: an assignment brief, a marking rubric, a reading list…
//! kept beside the document they belong to. The files live in the
//! library's `.attachments` folder (synced and kept in version history like
//! the documents, but not shown as a folder), and a document lists its own
//! in a hidden block at its end:
//!
//!   <!-- simplesaurus:attachments
//!   .attachments/essay-brief-3f9a1c2e.pdf | Assignment brief | brief
//!   .attachments/rubric-77ab0d11.docx | Marking rubric
//!   -->
//!
//! Each file's text, read once when it's added (by the app, which can open
//! PDFs and Word files), is kept next to it as `<file>.txt`, for agents
//! (`simplesaurus attachments`) and for search.

use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

pub const DIR: &str = ".attachments";
/// Big enough for any brief; small enough not to bloat the library's history.
pub const MAX_BYTES: u64 = 25 * 1024 * 1024;

#[derive(serde::Serialize)]
pub struct Attachment {
    /// From the library: ".attachments/essay-brief-3f9a1c2e.pdf".
    pub path: String,
    /// The file's name as it was added: "Essay brief.pdf".
    pub name: String,
    pub size: u64,
}

/// "Essay Brief (final).pdf" → "essay-brief-final".
fn slug(stem: &str) -> String {
    let s: String = stem.to_lowercase().chars().map(|c| if c.is_alphanumeric() { c } else { '-' }).collect();
    let s = s.split('-').filter(|p| !p.is_empty()).collect::<Vec<_>>().join("-");
    let s: String = s.chars().take(40).collect();
    if s.is_empty() { "file".into() } else { s }
}

/// An attachment's place on disk, refusing anything outside `.attachments`.
pub fn resolve(library: &Path, rel: &str) -> Result<PathBuf, String> {
    let rel = rel.trim();
    let name = rel.strip_prefix(&format!("{DIR}/")).ok_or("not an attachment")?;
    if name.is_empty() || name.contains('/') || name.contains('\\') || name.starts_with('.') {
        return Err("not an attachment".into());
    }
    Ok(library.join(DIR).join(name))
}

/// Copy a file into the library's attachments. The same file added twice
/// (by content) is kept once.
pub fn add(library: &Path, source: &Path) -> Result<Attachment, String> {
    let meta = std::fs::metadata(source).map_err(|e| format!("Couldn't read the file: {e}"))?;
    if !meta.is_file() {
        return Err("That isn't a file.".into());
    }
    if meta.len() > MAX_BYTES {
        return Err(format!("That file is {} MB; attachments can be up to {} MB.", meta.len() / 1_048_576, MAX_BYTES / 1_048_576));
    }
    let bytes = std::fs::read(source).map_err(|e| format!("Couldn't read the file: {e}"))?;
    let hash = Sha256::digest(&bytes);
    let short: String = hash.iter().take(4).map(|b| format!("{b:02x}")).collect();
    let name = source.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "file".into());
    let stem = source.file_stem().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let ext = source.extension().map(|e| format!(".{}", e.to_string_lossy().to_lowercase())).unwrap_or_default();
    let file = format!("{}-{short}{ext}", slug(&stem));
    let dir = library.join(DIR);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let to = dir.join(&file);
    if !to.exists() {
        crate::library::write_atomic(&to, &bytes)?;
    }
    Ok(Attachment { path: format!("{DIR}/{file}"), name, size: meta.len() })
}

/// The attachments a document's text lists.
pub fn listed(markdown: &str) -> Vec<String> {
    let Some(start) = markdown.find("<!-- simplesaurus:attachments") else { return vec![] };
    let block = &markdown[start..];
    let block = &block[..block.find("-->").unwrap_or(block.len())];
    block.lines().skip(1).filter_map(|l| l.split('|').next()).map(|p| p.trim().to_owned()).filter(|p| p.starts_with(&format!("{DIR}/"))).collect()
}

#[tauri::command(async)]
pub fn attach_file(path: String) -> Result<Attachment, String> {
    add(&crate::library::library_dir()?, Path::new(&path))
}

/// The file's bytes (raw, not JSON: briefs can be megabytes).
#[tauri::command(async)]
pub fn read_attachment(path: String) -> Result<tauri::ipc::Response, String> {
    let file = resolve(&crate::library::library_dir()?, &path)?;
    let bytes = std::fs::read(&file).map_err(|_| "This attachment's file is missing (it may not have synced yet).".to_string())?;
    Ok(tauri::ipc::Response::new(bytes))
}

/// Keep the text read from an attachment, for agents and search.
#[tauri::command(async)]
pub fn save_attachment_text(path: String, text: String) -> Result<(), String> {
    let file = resolve(&crate::library::library_dir()?, &path)?;
    crate::library::write_atomic(&PathBuf::from(format!("{}.txt", file.display())), text)
}

/// Kinds of file that are only read by the app that opens them. Anything
/// else (a program, a script, a shortcut, a page) could run something, and
/// an attachment may have come from someone else.
const OPENS: &[&str] = &[
    "pdf", "txt", "md", "markdown", "csv", "tsv", "json", "rtf", "doc", "docx", "odt", "xls", "xlsx", "ods", "ppt", "pptx", "odp", "epub", "pages", "numbers", "key",
    "png", "jpg", "jpeg", "gif", "webp", "bmp", "tif", "tiff", "heic", "avif", "mp3", "m4a", "wav", "ogg", "flac", "mp4", "m4v", "mov", "webm", "mkv", "avi",
];

fn opens(file: &Path) -> bool {
    file.extension().and_then(|e| e.to_str()).is_some_and(|e| OPENS.contains(&e.to_ascii_lowercase().as_str()))
}

/// Open it in the computer's own app for that kind of file; one that might
/// run is shown in its folder instead, for the person to decide.
#[tauri::command(async)]
pub fn open_attachment(app: tauri::AppHandle, path: String) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let file = resolve(&crate::library::library_dir()?, &path)?;
    if !opens(&file) {
        return app.opener().reveal_item_in_dir(&file).map_err(|e| e.to_string());
    }
    app.opener().open_path(file.to_string_lossy(), None::<&str>).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn files_are_copied_once_and_kept_inside_the_folder() {
        let root = std::env::temp_dir().join(format!("simplesaurus-attach-{}", std::process::id()));
        std::fs::create_dir_all(&root).unwrap();
        let src = root.join("Essay Brief (final).PDF");
        std::fs::write(&src, b"%PDF-1.4 brief").unwrap();
        let a = add(&root, &src).unwrap();
        assert!(a.path.starts_with(".attachments/essay-brief-final-") && a.path.ends_with(".pdf"), "{}", a.path);
        assert_eq!(a.name, "Essay Brief (final).PDF");
        let b = add(&root, &src).unwrap();
        assert_eq!(a.path, b.path);
        assert_eq!(std::fs::read_dir(root.join(DIR)).unwrap().count(), 1);
        assert!(resolve(&root, &a.path).unwrap().is_file());
        for bad in ["../secret.md", ".attachments/../x.md", ".attachments/a/b.pdf", ".attachments/.hidden", "notes.md", ".attachments/"] {
            assert!(resolve(&root, bad).is_err(), "{bad}");
        }
        std::fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn a_document_lists_its_attachments() {
        let md = "# Essay\n\nText.\n\n<!-- simplesaurus:attachments\n.attachments/brief-1.pdf | Assignment brief | brief\n.attachments/rubric-2.docx | Rubric\n-->\n";
        assert_eq!(listed(md), vec![".attachments/brief-1.pdf", ".attachments/rubric-2.docx"]);
        assert!(listed("# None\n").is_empty());
    }

    #[test]
    fn only_documents_and_media_open() {
        for name in ["brief-12.pdf", "a.DOCX", "photo.jpeg"] {
            assert!(opens(Path::new(name)), "{name}");
        }
        for name in ["brief.exe", "brief.pdf.lnk", "a.bat", "a.command", "a.html", "a.docm", "a.desktop", "a", "a.pdf ", "a.exe."] {
            assert!(!opens(Path::new(name)), "{name}");
        }
    }
}
