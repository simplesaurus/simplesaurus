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

// ------------------------------------------------- moving with the document

/// An image link in a document: Markdown `![alt](src …)` or HTML
/// `<img … src="…">`; the address is group 2.
fn links() -> &'static regex::Regex {
    static RE: std::sync::OnceLock<regex::Regex> = std::sync::OnceLock::new();
    RE.get_or_init(|| regex::Regex::new(r#"(!\[[^\]]*\]\(\s*<?|<img\b[^>]*?\bsrc=")([^)\s>"]+)"#).unwrap())
}

/// Bring the images of document `from` (text `text`) to where it is moving,
/// `to`: each local image is copied into `images/` in the new folder. Returns
/// the text with any link that had to change rewritten, and the old images
/// (for [`tidy`] once the document has moved).
pub fn carry(library: &Path, from: &str, to: &str, text: &str) -> (String, Vec<PathBuf>) {
    let mut old = Vec::new();
    let dir = library.join(folder_of(to)).join(DIR);
    let out = links().replace_all(text, |c: &regex::Captures| {
        let (lead, src) = (&c[1], &c[2]);
        let keep = || format!("{lead}{src}");
        let Ok(path) = resolve(library, from, src) else { return keep() };
        let Ok(bytes) = std::fs::read(&path) else { return keep() };
        let Some(file) = path.file_name().and_then(|f| f.to_str()) else { return keep() };
        // The same name, unless a different image already has it there.
        let target = dir.join(file);
        let file = match std::fs::read(&target) {
            Ok(there) if there == bytes => file.to_owned(),
            Ok(_) => {
                let (stem, ext) = file.rsplit_once('.').unwrap_or((file, "png"));
                match save(library, to, &bytes, ext, stem) {
                    Ok(link) => link.trim_start_matches(&format!("{DIR}/")).to_owned(),
                    Err(_) => return keep(),
                }
            }
            Err(_) => {
                if std::fs::create_dir_all(&dir).and_then(|_| std::fs::copy(&path, &target)).is_err() {
                    return keep();
                }
                file.to_owned()
            }
        };
        if path != dir.join(&file) {
            old.push(path);
        }
        let link = format!("{DIR}/{}", file.replace(' ', "%20"));
        // A link that already reads that way stays exactly as written.
        if resolve(library, to, src).is_ok_and(|p| p == dir.join(&file)) { keep() } else { format!("{lead}{link}") }
    });
    (out.into_owned(), old)
}

/// Remove images left behind by a move that nothing else uses: no document
/// in their folder, and none in the trash (restoring it finds its images).
/// Only images in an `images` folder; other files are the person's own.
pub fn tidy(library: &Path, old: &[PathBuf]) {
    let texts = |dir: &Path| -> Vec<String> {
        std::fs::read_dir(dir)
            .map(|d| d.flatten().filter(|e| e.path().extension().is_some_and(|x| x == "md")).filter_map(|e| std::fs::read_to_string(e.path()).ok()).collect())
            .unwrap_or_default()
    };
    let trashed = texts(&library.join(".trash"));
    for path in old {
        let (Some(images), Some(name)) = (path.parent(), path.file_name().and_then(|f| f.to_str())) else { continue };
        if images.file_name().is_none_or(|n| n != DIR) || !path.starts_with(library) {
            continue;
        }
        let names = [name.to_owned(), name.replace(' ', "%20")];
        let used = |t: &String| names.iter().any(|n| t.contains(n.as_str()));
        if texts(images.parent().unwrap_or(library)).iter().any(used) || trashed.iter().any(used) {
            continue;
        }
        let _ = std::fs::remove_file(path);
        let _ = std::fs::remove_dir(images); // only if now empty
    }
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
    let (root, doc) = root_of(&header("doc"))?;
    save(&root, &doc, bytes, &header("ext"), &header("name"))
}

/// An image file from this computer (picked or dropped).
#[tauri::command(async)]
pub fn image_import(doc: String, path: String) -> Result<String, String> {
    let (root, doc) = root_of(&doc)?;
    import(&root, &doc, Path::new(&path))
}

/// Where a document's images are found from: the library, with the
/// document's id; for a file outside it (outside.rs), its own folder, with
/// a stand-in name there, so its images are beside it or below, as they
/// are for a library document.
fn root_of(doc: &str) -> Result<(PathBuf, String), String> {
    if crate::outside::is_outside(doc) {
        let file = crate::outside::path(doc)?;
        return Ok((file.parent().ok_or("bad path")?.to_path_buf(), "document.md".into()));
    }
    Ok((crate::library::library_dir()?, doc.to_owned()))
}

/// An image a document links to, as raw bytes.
#[tauri::command(async)]
pub fn image_read(doc: String, src: String) -> Result<tauri::ipc::Response, String> {
    let (root, doc) = root_of(&doc)?;
    let file = resolve(&root, &doc, &src)?;
    let bytes = std::fs::read(&file).map_err(|_| "This image's file is missing (it may not have synced yet).".to_string())?;
    Ok(tauri::ipc::Response::new(bytes))
}

/// The picture an Obsidian embed names ("![[chart.png]]"): the file at
/// that path from the document's folder if there is one, else from the top
/// of the library, else the file of that name nearest the top (hidden
/// folders left out), as Obsidian finds it anywhere in the vault.
pub fn find_named(library: &Path, doc: &str, name: &str) -> Result<PathBuf, String> {
    let beside = resolve(library, doc, name)?;
    if beside.is_file() {
        return Ok(beside);
    }
    let from_top = resolve(library, "document.md", name)?;
    if from_top.is_file() {
        return Ok(from_top);
    }
    let missing = || "This picture's file wasn't found in the library.".to_string();
    if name.contains('/') || name.contains('\\') {
        return Err(missing());
    }
    // A level at a time, so the one nearest the top is found.
    let mut level = vec![library.to_path_buf()];
    let mut seen = 0usize;
    while !level.is_empty() {
        let mut next = Vec::new();
        for dir in &level {
            let Ok(entries) = std::fs::read_dir(dir) else { continue };
            let mut entries: Vec<_> = entries.flatten().map(|e| e.path()).collect();
            entries.sort();
            for path in entries {
                let file_name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                if file_name.starts_with('.') {
                    continue;
                }
                seen += 1;
                if seen > 200_000 {
                    return Err(missing());
                }
                if path.is_symlink() {
                    continue;
                }
                if path.is_dir() {
                    next.push(path);
                } else if file_name.eq_ignore_ascii_case(name) {
                    return Ok(path);
                }
            }
        }
        level = next;
    }
    Err(missing())
}

/// The picture an embed names, as raw bytes.
#[tauri::command(async)]
pub fn image_find(doc: String, name: String) -> Result<tauri::ipc::Response, String> {
    // A file outside the library (outside.rs) has no library to look
    // through: its picture is beside it, or not found.
    let outside = crate::outside::is_outside(&doc);
    let (root, doc) = root_of(&doc)?;
    let file = if outside { resolve(&root, &doc, &name).ok().filter(|f| f.is_file()).ok_or("This picture's file wasn't found beside the document.")? } else { find_named(&root, &doc, &name)? };
    std::fs::read(&file).map(tauri::ipc::Response::new).map_err(|_| "This picture's file couldn't be read.".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_embedded_picture_is_found_beside_the_document_then_by_name_anywhere() {
        let lib = dir("embed");
        std::fs::create_dir_all(lib.join("notes/deep")).unwrap();
        std::fs::create_dir_all(lib.join("attachments")).unwrap();
        std::fs::create_dir_all(lib.join(".trash")).unwrap();
        std::fs::write(lib.join("attachments/Chart.png"), b"a").unwrap();
        std::fs::write(lib.join("notes/deep/chart.png"), b"b").unwrap();
        std::fs::write(lib.join(".trash/gone.png"), b"c").unwrap();
        // By name: the one nearest the top, whatever its case.
        assert_eq!(find_named(&lib, "notes/a.md", "chart.png").unwrap(), lib.join("attachments/Chart.png"));
        // Beside the document first; a path is from the document or the top.
        assert_eq!(find_named(&lib, "notes/deep/a.md", "chart.png").unwrap(), lib.join("notes/deep/chart.png"));
        assert_eq!(find_named(&lib, "notes/a.md", "attachments/Chart.png").unwrap(), lib.join("attachments/Chart.png"));
        // Not a hidden folder's, not a file that isn't a picture, not outside.
        assert!(find_named(&lib, "notes/a.md", "gone.png").is_err());
        assert!(find_named(&lib, "notes/a.md", "a.md").is_err());
        assert!(find_named(&lib, "notes/a.md", "../../etc/x.png").is_err());
    }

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
    fn images_move_with_their_document() {
        let lib = dir("carry");
        let w = |p: &str, b: &[u8]| {
            let p = lib.join(p);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, b).unwrap();
        };
        w("a/images/red-1.png", b"red");
        w("a/images/shared-2.png", b"shared");
        w("a/pics/my shot.jpg", b"shot");
        w("b/images/red-1.png", b"a different red");
        let text = "![Red](images/red-1.png) ![S](images/shared-2.png \"t\") <img src=\"pics/my%20shot.jpg\"> ![Web](https://x.org/a.png) ![Gone](images/none.png)";
        // Another document in a/ still uses shared-2.png.
        w("a/other.md", b"![S](images/shared-2.png)");
        w("a/report.md", text.as_bytes());

        let (out, old) = carry(&lib, "a/report.md", "b/report.md", text);
        // red-1.png clashed with a different image in b/: a new name.
        let red = regex::Regex::new(r"\(images/(red-[0-9a-f-]+\.png)\)").unwrap().captures(&out).unwrap()[1].to_owned();
        assert_ne!(red, "red-1.png");
        assert_eq!(std::fs::read(lib.join("b/images").join(&red)).unwrap(), b"red");
        assert_eq!(std::fs::read(lib.join("b/images/red-1.png")).unwrap(), b"a different red");
        // Same name free: the link is unchanged, the title kept.
        assert!(out.contains("![S](images/shared-2.png \"t\")"), "{out}");
        assert!(lib.join("b/images/shared-2.png").is_file());
        // Not under images/: copied in, link rewritten.
        assert!(out.contains("<img src=\"images/my%20shot.jpg\">"), "{out}");
        assert!(lib.join("b/images/my shot.jpg").is_file());
        // Web and missing images stay as written.
        assert!(out.contains("(https://x.org/a.png)") && out.contains("(images/none.png)"));

        std::fs::rename(lib.join("a/report.md"), lib.join("b/report.md")).unwrap();
        tidy(&lib, &old);
        assert!(!lib.join("a/images/red-1.png").exists(), "unused: removed");
        assert!(lib.join("a/images/shared-2.png").exists(), "still used by other.md");
        assert!(lib.join("a/pics/my shot.jpg").exists(), "not in an images folder: left alone");
        std::fs::remove_dir_all(&lib).unwrap();
    }

    #[test]
    fn an_image_a_trashed_document_uses_is_kept() {
        let lib = dir("tidy");
        std::fs::create_dir_all(lib.join("a/images")).unwrap();
        std::fs::create_dir_all(lib.join(".trash")).unwrap();
        std::fs::write(lib.join("a/images/x-1.png"), b"x").unwrap();
        std::fs::write(lib.join("a/images/y-2.png"), b"y").unwrap();
        std::fs::write(lib.join(".trash/1700000000-a-old.md"), "![X](images/x-1.png)").unwrap();
        tidy(&lib, &[lib.join("a/images/x-1.png"), lib.join("a/images/y-2.png")]);
        assert!(lib.join("a/images/x-1.png").exists());
        assert!(!lib.join("a/images/y-2.png").exists());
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
