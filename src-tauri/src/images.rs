//! Images from this computer in a document: pasted, dropped or picked.
//!
//! Each image is copied into an `images` folder beside the document (in the
//! document's own folder), named after the file and its content
//! ("survey-results-3fa9c1e2.png", so the same image is kept once), and the
//! document links to it with a relative path: `![Survey results](images/
//! survey-results-3fa9c1e2.png)`. Any Markdown viewer shows it, it syncs and
//! is kept in version history with the documents, and an organisation's
//! shared folder takes its images along.
//!
//! The window can't read files itself: it asks for an image's bytes here,
//! and gets only image files inside the library.

use sha2::{Digest, Sha256};
use std::path::{Component, Path, PathBuf};

pub const DIR: &str = "images";
/// As for attachments: enough for any photo, small enough for history.
pub const MAX_BYTES: usize = 25 * 1024 * 1024;
pub const KINDS: &[&str] = &["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp"];

/// "Survey Results (final)" → "survey-results-final".
fn slug(stem: &str) -> String {
    let s: String = stem.to_lowercase().chars().map(|c| if c.is_alphanumeric() { c } else { '-' }).collect();
    let s = s.split('-').filter(|p| !p.is_empty()).collect::<Vec<_>>().join("-");
    let s: String = s.chars().take(40).collect();
    if s.is_empty() { "image".into() } else { s }
}

/// The folder a document is in, inside the library ("" at the top).
fn folder_of(doc: &str) -> &str {
    doc.rsplit_once('/').map(|(f, _)| f).unwrap_or("")
}

fn kind(ext: &str) -> Result<String, String> {
    let e = ext.trim_start_matches('.').to_lowercase();
    if KINDS.contains(&e.as_str()) {
        Ok(if e == "jpeg" { "jpg".into() } else { e })
    } else {
        Err(format!("Simplesaurus shows {} images; this is a .{e} file.", KINDS.iter().filter(|k| **k != "jpeg").map(|k| k.to_uppercase()).collect::<Vec<_>>().join(", ")))
    }
}

/// Keep an image for document `doc` (its id in the library): written once
/// by content into `images/` in the document's folder. Returns the link
/// from the document: "images/<name>-<hash>.<ext>".
pub fn save(library: &Path, doc: &str, bytes: &[u8], ext: &str, name: &str) -> Result<String, String> {
    if !crate::library::valid_id(doc) {
        return Err("invalid document".into());
    }
    let ext = kind(ext)?;
    if bytes.is_empty() {
        return Err("That image is empty.".into());
    }
    if bytes.len() > MAX_BYTES {
        return Err(format!("That image is {} MB; images can be up to {} MB.", bytes.len() / 1_048_576, MAX_BYTES / 1_048_576));
    }
    let short: String = Sha256::digest(bytes).iter().take(4).map(|b| format!("{b:02x}")).collect();
    let file = format!("{}-{short}.{ext}", slug(name));
    let dir = library.join(folder_of(doc)).join(DIR);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let to = dir.join(&file);
    if !to.exists() {
        crate::library::write_atomic(&to, bytes)?;
    }
    Ok(format!("{DIR}/{file}"))
}

/// Keep an image from a file on this computer (picked or dropped).
pub fn import(library: &Path, doc: &str, source: &Path) -> Result<String, String> {
    let meta = std::fs::metadata(source).map_err(|e| format!("Couldn't read the image: {e}"))?;
    if !meta.is_file() {
        return Err("That isn't a file.".into());
    }
    if meta.len() as usize > MAX_BYTES {
        return Err(format!("That image is {} MB; images can be up to {} MB.", meta.len() / 1_048_576, MAX_BYTES / 1_048_576));
    }
    let ext = source.extension().map(|e| e.to_string_lossy().into_owned()).unwrap_or_default();
    kind(&ext)?;
    let bytes = std::fs::read(source).map_err(|e| format!("Couldn't read the image: {e}"))?;
    let name = source.file_stem().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    save(library, doc, &bytes, &ext, &name)
}

/// The file an image link in document `doc` points to, if it is an image
/// inside the library: the link is relative to the document's folder, may
/// go up into other folders of the library, never out of it.
pub fn resolve(library: &Path, doc: &str, src: &str) -> Result<PathBuf, String> {
    let not = || "not an image in the library".to_string();
    let src = src.split(['?', '#']).next().unwrap_or("");
    let src = urlencoding::decode(src).map_err(|_| not())?;
    if src.is_empty() || src.contains(':') || src.starts_with('/') || src.starts_with('\\') || !crate::library::valid_id(doc) {
        return Err(not());
    }
    kind(Path::new(src.as_ref()).extension().and_then(|e| e.to_str()).unwrap_or(""))?;
    // Worked out by hand, so a path can't climb out through "..".
    let mut parts: Vec<String> = folder_of(doc).split('/').filter(|p| !p.is_empty()).map(str::to_owned).collect();
    for c in Path::new(src.as_ref()).components() {
        match c {
            Component::Normal(p) => parts.push(p.to_string_lossy().into_owned()),
            Component::ParentDir => {
                parts.pop().ok_or_else(not)?;
            }
            Component::CurDir => {}
            _ => return Err(not()),
        }
    }
    Ok(library.join(parts.join("/")))
}

/// Is this folder only images (an `images` folder with no documents)? The
/// home page doesn't list those as folders.
pub fn only_images(dir: &Path) -> bool {
    dir.file_name().is_some_and(|n| n == DIR) && std::fs::read_dir(dir).is_ok_and(|mut d| !d.any(|e| e.is_ok_and(|e| e.path().extension().is_some_and(|x| x == "md") || e.path().is_dir())))
}

// ---------------------------------------------------------------- commands

/// A pasted image: its bytes as the request's body (raw, not JSON); the
/// document, the file's extension and a name for it in the headers.
#[tauri::command(async)]
pub fn image_save(request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("no image".into()) };
    let header = |k: &str| request.headers().get(k).and_then(|v| v.to_str().ok()).map(|v| urlencoding::decode(v).map(|s| s.into_owned()).unwrap_or_default()).unwrap_or_default();
    save(&crate::library::library_dir()?, &header("doc"), bytes, &header("ext"), &header("name"))
}

/// An image file from this computer (picked or dropped).
#[tauri::command(async)]
pub fn image_import(doc: String, path: String) -> Result<String, String> {
    import(&crate::library::library_dir()?, &doc, Path::new(&path))
}

/// An image a document links to, as raw bytes.
#[tauri::command(async)]
pub fn image_read(doc: String, src: String) -> Result<tauri::ipc::Response, String> {
    let file = resolve(&crate::library::library_dir()?, &doc, &src)?;
    let bytes = std::fs::read(&file).map_err(|_| "This image's file is missing (it may not have synced yet).".to_string())?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("simplesaurus-images-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn an_image_is_kept_once_beside_its_document() {
        let lib = dir("save");
        let a = save(&lib, "2026/report.md", b"png bytes", "PNG", "Survey Results (final)").unwrap();
        assert!(a.starts_with("images/survey-results-final-") && a.ends_with(".png"), "{a}");
        assert!(lib.join("2026").join(&a).is_file());
        // The same image again: the same file, not a second one.
        assert_eq!(save(&lib, "2026/other.md", b"png bytes", "png", "Survey Results (final)").unwrap(), a);
        assert_eq!(std::fs::read_dir(lib.join("2026/images")).unwrap().count(), 1);
        // At the top of the library, and as JPEG.
        assert!(save(&lib, "notes.md", b"j", "jpeg", "").unwrap().starts_with("images/image-"));
        assert!(save(&lib, "notes.md", b"x", "exe", "x").is_err());
        assert!(save(&lib, "notes.md", b"", "png", "x").is_err());
        std::fs::remove_dir_all(&lib).unwrap();
    }

    #[test]
    fn links_resolve_inside_the_library_only() {
        let lib = Path::new("/lib");
        assert_eq!(resolve(lib, "2026/report.md", "images/a.png").unwrap(), Path::new("/lib/2026/images/a.png"));
        assert_eq!(resolve(lib, "2026/report.md", "../shared/b%20c.jpg").unwrap(), Path::new("/lib/shared/b c.jpg"));
        assert_eq!(resolve(lib, "report.md", "./images/a.png?v=2").unwrap(), Path::new("/lib/images/a.png"));
        for bad in ["../a.png", "../../etc/x.png", "/etc/x.png", "https://example.com/a.png", "data:image/png;base64,AA", "images/a.md", "C:\\x.png"] {
            assert!(resolve(lib, "report.md", bad).is_err(), "{bad}");
        }
        assert!(resolve(lib, "2026/report.md", "../../a.png").is_err());
    }

    #[test]
    fn an_images_folder_with_no_documents_isnt_a_folder() {
        let lib = dir("folders");
        save(&lib, "2026/report.md", b"x", "png", "a").unwrap();
        assert!(only_images(&lib.join("2026/images")));
        std::fs::write(lib.join("2026/images/notes.md"), "# Notes\n").unwrap();
        assert!(!only_images(&lib.join("2026/images")));
        assert!(!only_images(&lib.join("2026")));
        std::fs::remove_dir_all(&lib).unwrap();
    }
}
