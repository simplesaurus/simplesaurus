//! Installing add-ons: a package is a .zip of the add-on's folder (its
//! addon.json at the top, or inside one folder at the top, as a release's
//! zip often is). Settings → Add-ons installs one from a file, or from the
//! add-on list (src/addons/catalogue.ts): downloaded, and refused unless its
//! SHA-256 is the one the list gives.
//!
//! Nothing in a package is trusted: every name is checked to stay inside
//! the add-on's folder, links aren't written (the sandbox doesn't check
//! them: addons.rs), and its size is counted as it is unpacked, not as the
//! zip says, so a small zip can't fill the disk. It is unpacked beside the
//! add-ons and swapped in whole, so a failed install leaves the add-on that
//! was there as it was.

use crate::addons::{data_dir, folder, Running};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{Cursor, Read};
use std::path::{Component, Path, PathBuf};
use tauri::State;

/// The most a package may unpack to.
pub const MAX_UNPACKED: u64 = 100 * 1024 * 1024;
/// The most files a package may hold.
pub const MAX_FILES: usize = 5000;
/// The most a package may be, downloaded.
pub const MAX_DOWNLOAD: u64 = 50 * 1024 * 1024;

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 40 && id.starts_with(|c: char| c.is_ascii_lowercase()) && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

/// A file in a package, by its path inside the add-on's folder.
struct Entry {
    path: PathBuf,
    bytes: Vec<u8>,
}

/// A name in a zip as a path inside the folder: relative, with no "..",
/// nor anything a system reads as a drive or a device.
fn inside(name: &str) -> Option<PathBuf> {
    let name = name.replace('\\', "/");
    if name.starts_with('/') || name.contains(':') {
        return None;
    }
    let mut out = PathBuf::new();
    for part in name.split('/').filter(|p| !p.is_empty() && *p != ".") {
        let p = Path::new(part);
        if part == ".." || !matches!(p.components().next(), Some(Component::Normal(_))) || p.components().count() != 1 {
            return None;
        }
        out.push(part);
    }
    (!out.as_os_str().is_empty()).then_some(out)
}

/// The package's files, checked, with the folder at its top taken off if
/// all of them are in one. Its addon.json must be at the top then.
fn unpack(zip: &[u8]) -> Result<Vec<Entry>, String> {
    let mut archive = zip::ZipArchive::new(Cursor::new(zip)).map_err(|_| "it isn't a .zip".to_string())?;
    if archive.len() > MAX_FILES {
        return Err(format!("it has more than {MAX_FILES} files"));
    }
    let mut total = 0u64;
    let mut files = Vec::new();
    for i in 0..archive.len() {
        let mut f = archive.by_index(i).map_err(|e| format!("it can't be read: {e}"))?;
        if f.is_dir() {
            continue;
        }
        let name = f.name().map_err(|e| format!("it has a name that can't be read: {e}"))?.into_owned();
        if f.is_symlink() {
            return Err(format!("it holds a link ({name}), which isn't allowed"));
        }
        let path = inside(&name).ok_or_else(|| format!("it has a file outside its folder ({name})"))?;
        let mut bytes = Vec::new();
        // Counted as it is read: the size the zip gives can lie.
        let read = (&mut f).take(MAX_UNPACKED - total + 1).read_to_end(&mut bytes).map_err(|e| format!("it can't be read: {e}"))?;
        total += read as u64;
        if total > MAX_UNPACKED {
            return Err(format!("it unpacks to more than {} MB", MAX_UNPACKED / 1024 / 1024));
        }
        files.push(Entry { path, bytes });
    }
    checked(files)
}

/// A package's files as one add-on's: the folder around them all taken off,
/// its addon.json at the top, no name twice.
fn checked(mut files: Vec<Entry>) -> Result<Vec<Entry>, String> {
    // All in one folder (a release's zip of its source): that folder is the add-on's.
    let tops: std::collections::BTreeSet<_> = files.iter().filter_map(|e| e.path.components().next().map(|c| c.as_os_str().to_owned())).collect();
    if tops.len() == 1 && !files.iter().any(|e| e.path.components().count() == 1) {
        for e in &mut files {
            e.path = e.path.components().skip(1).collect();
        }
    }
    if !files.iter().any(|e| e.path == Path::new("addon.json")) {
        return Err("it has no addon.json at its top".into());
    }
    let mut seen = std::collections::HashSet::new();
    for e in &files {
        if !seen.insert(e.path.to_string_lossy().to_lowercase()) {
            return Err(format!("it has {} twice", e.path.display()));
        }
    }
    Ok(files)
}

/// What a package holds, for the window to check and ask about before it
/// is installed.
#[derive(Serialize, Debug)]
pub struct Inspected {
    /// Its addon.json, as written (checked by src/addons/manifest.ts).
    pub manifest: String,
    pub files: usize,
    pub bytes: u64,
    pub sha256: String,
}

#[cfg(test)]
pub fn inspect(zip: &[u8]) -> Result<Inspected, String> {
    Ok(described(&unpack(zip)?, hex(&Sha256::digest(zip))))
}

fn described(files: &[Entry], sha256: String) -> Inspected {
    let manifest = files.iter().find(|e| e.path == Path::new("addon.json")).map(|e| String::from_utf8_lossy(&e.bytes).into_owned()).unwrap_or_default();
    Inspected { manifest, files: files.len(), bytes: files.iter().map(|e| e.bytes.len() as u64).sum(), sha256 }
}

/// An add-on's folder (one being written, say) read as a package: with the
/// same rules, so a link in it is refused rather than followed.
fn from_folder(dir: &Path) -> Result<Vec<Entry>, String> {
    fn walk(dir: &Path, under: &Path, files: &mut Vec<Entry>, total: &mut u64) -> Result<(), String> {
        let mut entries: Vec<_> = fs::read_dir(dir).map_err(|e| format!("couldn't read it: {e}"))?.flatten().collect();
        entries.sort_by_key(|e| e.file_name());
        for e in entries {
            let name = e.file_name();
            // Not part of an add-on: version control and installed packages.
            if name == ".git" || name == "node_modules" {
                continue;
            }
            let t = e.file_type().map_err(|e| e.to_string())?;
            let path = under.join(&name);
            if t.is_symlink() {
                return Err(format!("it holds a link ({}), which isn't allowed", path.display()));
            }
            if t.is_dir() {
                walk(&e.path(), &path, files, total)?;
                continue;
            }
            if files.len() >= MAX_FILES {
                return Err(format!("it has more than {MAX_FILES} files"));
            }
            let bytes = fs::read(e.path()).map_err(|e| format!("couldn't read {}: {e}", path.display()))?;
            *total += bytes.len() as u64;
            if *total > MAX_UNPACKED {
                return Err(format!("it is more than {} MB", MAX_UNPACKED / 1024 / 1024));
            }
            files.push(Entry { path, bytes });
        }
        Ok(())
    }
    let mut files = Vec::new();
    walk(dir, Path::new(""), &mut files, &mut 0)?;
    checked(files)
}

/// The package at `path`: a .zip, or an add-on's folder. With the zip's SHA-256.
fn read_package(path: &str) -> Result<(Vec<Entry>, String), String> {
    if Path::new(path).is_dir() {
        return Ok((from_folder(Path::new(path))?, String::new()));
    }
    let zip = read_file(path)?;
    Ok((unpack(&zip)?, hex(&Sha256::digest(&zip))))
}

fn hex(b: &[u8]) -> String {
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// The id its addon.json gives.
fn id_of(files: &[Entry]) -> Result<String, String> {
    let m = files.iter().find(|e| e.path == Path::new("addon.json")).ok_or("it has no addon.json")?;
    let v: serde_json::Value = serde_json::from_slice(&m.bytes).map_err(|_| "its addon.json isn't JSON".to_string())?;
    let id = v.get("id").and_then(|i| i.as_str()).unwrap_or("");
    if !valid_id(id) {
        return Err("its addon.json has no usable id".into());
    }
    Ok(id.to_owned())
}

/// Install the package into `root` (the add-ons folder), replacing the add-on
/// with its id if there is one. `want`: the id it must have, if known.
#[cfg(test)]
pub fn install_in(root: &Path, zip: &[u8], want: Option<&str>) -> Result<String, String> {
    install_files(root, unpack(zip)?, want)
}

fn install_files(root: &Path, files: Vec<Entry>, want: Option<&str>) -> Result<String, String> {
    let id = id_of(&files)?;
    if want.is_some_and(|w| w != id) {
        return Err(format!("it is the add-on {id}, not {}", want.unwrap_or_default()));
    }
    fs::create_dir_all(root).map_err(|e| e.to_string())?;
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let new = root.join(format!(".installing-{id}-{stamp}"));
    let write = || -> std::io::Result<()> {
        for e in &files {
            let to = new.join(&e.path);
            if let Some(dir) = to.parent() {
                fs::create_dir_all(dir)?;
            }
            fs::write(&to, &e.bytes)?;
        }
        Ok(())
    };
    if let Err(e) = write() {
        let _ = fs::remove_dir_all(&new);
        return Err(format!("couldn't unpack it: {e}"));
    }
    let to = root.join(&id);
    let old = root.join(format!(".old-{id}-{stamp}"));
    let had = to.exists();
    if had {
        fs::rename(&to, &old).map_err(|e| {
            let _ = fs::remove_dir_all(&new);
            format!("couldn't replace the installed one: {e}")
        })?;
    }
    if let Err(e) = fs::rename(&new, &to) {
        if had {
            let _ = fs::rename(&old, &to);
        }
        let _ = fs::remove_dir_all(&new);
        return Err(format!("couldn't install it: {e}"));
    }
    if had {
        let _ = fs::remove_dir_all(&old);
    }
    Ok(id)
}

/// Remove the add-on `id` from `root`, and its data folder unless `keep_data`.
pub fn uninstall_in(root: &Path, id: &str, keep_data: bool) -> Result<(), String> {
    if !valid_id(id) {
        return Err(format!("no add-on {id}"));
    }
    let dir = root.join(id);
    if dir.exists() {
        fs::remove_dir_all(&dir).map_err(|e| format!("couldn't remove it: {e}"))?;
    }
    if !keep_data {
        for data in [data_dir(root, id), crate::addon_programs::program_home(root, id)] {
            if data.exists() {
                fs::remove_dir_all(&data).map_err(|e| format!("couldn't remove its data: {e}"))?;
            }
        }
    }
    Ok(())
}

fn read_file(path: &str) -> Result<Vec<u8>, String> {
    let meta = fs::metadata(path).map_err(|e| format!("couldn't read it: {e}"))?;
    if meta.len() > MAX_DOWNLOAD {
        return Err(format!("it is over {} MB", MAX_DOWNLOAD / 1024 / 1024));
    }
    fs::read(path).map_err(|e| format!("couldn't read it: {e}"))
}

/// What the package at `path` (a .zip or an add-on's folder) holds.
#[tauri::command(async)]
pub fn addon_inspect_file(path: String) -> Result<Inspected, String> {
    let (files, sha) = read_package(&path)?;
    Ok(described(&files, sha))
}

/// Whether installing `path` would copy a folder over itself: one in the
/// add-ons folder, or around it. A .zip may be anywhere, as it is read whole
/// first: the add-on list's are downloaded to the add-ons folder's .downloads.
fn over_itself(root: &Path, path: &Path) -> bool {
    path.is_dir() && (root.starts_with(path) || path.starts_with(root))
}

/// Install the package at `path` (a .zip, or an add-on's folder, copied).
#[tauri::command(async)]
pub fn addon_install_file(running: State<'_, Running>, path: String, id: Option<String>) -> Result<String, String> {
    let (files, _) = read_package(&path)?;
    let root = folder().ok_or("no settings folder")?;
    if over_itself(&root, Path::new(&path)) {
        return Err("it is already in the add-ons folder".into());
    }
    let found = id_of(&files)?;
    running.stop(id.as_deref().unwrap_or(&found));
    install_files(&root, files, id.as_deref())
}

/// In a development build only: the example add-ons in Simplesaurus's
/// source (addons/), for Settings to offer. None in a release.
#[tauri::command(async)]
pub fn addons_examples() -> Vec<String> {
    if !cfg!(debug_assertions) {
        return Vec::new();
    }
    let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../addons");
    let Ok(entries) = fs::read_dir(&dir) else { return Vec::new() };
    let mut out: Vec<String> = entries.flatten().filter(|e| e.path().join("addon.json").is_file()).filter_map(|e| e.path().canonicalize().ok()).map(|p| p.display().to_string()).collect();
    out.sort();
    out
}

#[tauri::command(async)]
pub fn addon_uninstall(running: State<'_, Running>, id: String, keep_data: bool) -> Result<(), String> {
    running.stop(&id);
    uninstall_in(&folder().ok_or("no settings folder")?, &id, keep_data)?;
    crate::addon_skills::set_addon_skill(id, false)
}

/// The add-on list's address: one file in a repository Simplesaurus keeps,
/// where an add-on is added by a pull request that is looked at first.
pub const CATALOGUE: &str = "https://raw.githubusercontent.com/simplesaurus/addons/main/index.json";

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent(concat!("Simplesaurus/", env!("CARGO_PKG_VERSION")))
        .timeout(std::time::Duration::from_secs(60))
        .https_only(true)
        .build()
        .map_err(|e| e.to_string())
}

/// Download `url` (https only), at most `max` bytes.
async fn download(url: &str, max: u64) -> Result<Vec<u8>, String> {
    use futures_util::StreamExt;
    let res = client()?.get(url).send().await.map_err(|e| format!("couldn't download it: {e}"))?;
    if !res.status().is_success() {
        return Err(format!("couldn't download it ({})", res.status()));
    }
    let mut body = Vec::new();
    let mut stream = res.bytes_stream();
    while let Some(chunk) = stream.next().await {
        body.extend_from_slice(&chunk.map_err(|e| format!("the download stopped: {e}"))?);
        if body.len() as u64 > max {
            return Err(format!("it is over {} MB", max / 1024 / 1024));
        }
    }
    Ok(body)
}

/// The add-on list, as written (src/addons/catalogue.ts reads it).
#[tauri::command]
pub async fn addons_catalogue() -> Result<String, String> {
    String::from_utf8(download(CATALOGUE, 5 * 1024 * 1024).await?).map_err(|_| "the add-on list isn't text".to_string())
}

/// Download a package the list gives, refused unless its SHA-256 is
/// `sha256`; kept in the add-ons folder's .downloads for `addon_inspect_file`
/// and `addon_install_file`. Gives its path.
#[tauri::command]
pub async fn addon_download(url: String, sha256: String) -> Result<String, String> {
    let zip = download(&url, MAX_DOWNLOAD).await?;
    let got = hex(&Sha256::digest(&zip));
    if !got.eq_ignore_ascii_case(sha256.trim()) {
        return Err("the download isn't the package the add-on list gives (its SHA-256 differs), so it wasn't installed".into());
    }
    let dir = folder().ok_or("no settings folder")?.join(".downloads");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(format!("{got}.zip"));
    fs::write(&path, &zip).map_err(|e| e.to_string())?;
    Ok(path.display().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use zip::write::SimpleFileOptions;

    fn zip_of(files: &[(&str, &str)]) -> Vec<u8> {
        let mut w = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for (name, body) in files {
            w.start_file(*name, SimpleFileOptions::default()).unwrap();
            w.write_all(body.as_bytes()).unwrap();
        }
        w.finish().unwrap().into_inner()
    }

    fn tmp() -> PathBuf {
        let d = std::env::temp_dir().join(format!("ss-pkg-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        fs::create_dir_all(&d).unwrap();
        d
    }

    const MANIFEST: &str = r#"{"id":"gantt","name":"Gantt","version":"1.0.0","api":1,"main":"main.mjs"}"#;

    #[test]
    fn names_must_stay_inside_the_folder() {
        assert_eq!(inside("lib/main.mjs"), Some(PathBuf::from("lib/main.mjs")));
        assert_eq!(inside("./a//b"), Some(PathBuf::from("a/b")));
        for bad in ["../x", "a/../../x", "/etc/passwd", "C:/x", "C:x", "a\\..\\..\\x", "", "./", "con:"] {
            assert_eq!(inside(bad), None, "{bad}");
        }
    }

    #[test]
    fn installs_replaces_and_removes_an_addon() {
        let root = tmp().join("addons");
        let id = install_in(&root, &zip_of(&[("addon.json", MANIFEST), ("main.mjs", "1"), ("lib/x.mjs", "x")]), None).unwrap();
        assert_eq!(id, "gantt");
        assert_eq!(fs::read_to_string(root.join("gantt/lib/x.mjs")).unwrap(), "x");
        // An update replaces the whole folder: a file it no longer has goes.
        install_in(&root, &zip_of(&[("addon.json", MANIFEST), ("main.mjs", "2")]), Some("gantt")).unwrap();
        assert_eq!(fs::read_to_string(root.join("gantt/main.mjs")).unwrap(), "2");
        assert!(!root.join("gantt/lib").exists());
        assert_eq!(fs::read_dir(&root).unwrap().count(), 1, "nothing left over beside it");
        // Its data folder is kept or removed, as asked.
        fs::create_dir_all(data_dir(&root, "gantt")).unwrap();
        uninstall_in(&root, "gantt", true).unwrap();
        assert!(!root.join("gantt").exists() && data_dir(&root, "gantt").exists());
        uninstall_in(&root, "gantt", false).unwrap();
        assert!(!data_dir(&root, "gantt").exists());
        assert!(uninstall_in(&root, "../x", false).is_err());
    }

    #[test]
    fn takes_off_one_folder_around_everything() {
        let root = tmp();
        install_in(&root, &zip_of(&[("gantt-1.0.0/addon.json", MANIFEST), ("gantt-1.0.0/main.mjs", "1")]), None).unwrap();
        assert!(root.join("gantt/main.mjs").is_file());
    }

    #[test]
    fn refuses_packages_that_reach_out_lie_or_are_not_addons() {
        let root = tmp();
        let refused = |files: &[(&str, &str)], why: &str| {
            let e = install_in(&root, &zip_of(files), None).unwrap_err();
            assert!(e.contains(why), "{e}");
        };
        refused(&[("addon.json", MANIFEST), ("../evil.mjs", "")], "outside its folder");
        refused(&[("main.mjs", "")], "no addon.json");
        refused(&[("addon.json", r#"{"id":"../x"}"#)], "no usable id");
        refused(&[("addon.json", MANIFEST), ("Main.mjs", ""), ("main.mjs", "")], "twice");
        assert!(install_in(&root, b"not a zip", None).unwrap_err().contains("isn't a .zip"));
        assert!(install_in(&root, &zip_of(&[("addon.json", MANIFEST)]), Some("other")).unwrap_err().contains("not other"));
        assert_eq!(fs::read_dir(&root).unwrap().count(), 0, "nothing written");
    }

    #[test]
    fn refuses_a_link_and_a_zip_bomb() {
        let mut w = zip::ZipWriter::new(Cursor::new(Vec::new()));
        w.start_file("addon.json", SimpleFileOptions::default()).unwrap();
        w.write_all(MANIFEST.as_bytes()).unwrap();
        w.add_symlink("notes", "/etc/passwd", SimpleFileOptions::default()).unwrap();
        let linked = w.finish().unwrap().into_inner();
        assert!(inspect(&linked).unwrap_err().contains("holds a link"));

        let mut w = zip::ZipWriter::new(Cursor::new(Vec::new()));
        w.start_file("addon.json", SimpleFileOptions::default()).unwrap();
        w.write_all(MANIFEST.as_bytes()).unwrap();
        w.start_file("big", SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated)).unwrap();
        let mb = vec![0u8; 1024 * 1024];
        for _ in 0..=(MAX_UNPACKED / mb.len() as u64) {
            w.write_all(&mb).unwrap();
        }
        let bomb = w.finish().unwrap().into_inner();
        assert!(bomb.len() < 1024 * 1024, "small as a zip: {}", bomb.len());
        assert!(inspect(&bomb).unwrap_err().contains("unpacks to more than"));
    }

    #[test]
    fn installs_from_a_folder_without_its_git_and_refuses_a_link_in_it() {
        let src = tmp().join("gantt");
        fs::create_dir_all(src.join(".git")).unwrap();
        fs::create_dir_all(src.join("lib")).unwrap();
        fs::write(src.join("addon.json"), MANIFEST).unwrap();
        fs::write(src.join("lib/x.mjs"), "x").unwrap();
        fs::write(src.join(".git/HEAD"), "ref").unwrap();
        let root = tmp().join("addons");
        install_files(&root, from_folder(&src).unwrap(), None).unwrap();
        assert!(root.join("gantt/lib/x.mjs").is_file());
        assert!(!root.join("gantt/.git").exists());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink("/etc/passwd", src.join("lib/notes")).unwrap();
            assert!(from_folder(&src).err().unwrap().contains("holds a link"));
        }
    }

    #[test]
    fn installs_a_download_kept_in_the_addons_folder_but_no_folder_from_there() {
        let root = tmp().join("addons");
        let zip = root.join(".downloads/abc.zip");
        fs::create_dir_all(zip.parent().unwrap()).unwrap();
        fs::write(&zip, zip_of(&[("addon.json", MANIFEST), ("main.mjs", "1")])).unwrap();
        assert!(!over_itself(&root, &zip));
        let (files, _) = read_package(zip.to_str().unwrap()).unwrap();
        install_files(&root, files, Some("gantt")).unwrap();
        assert!(root.join("gantt/main.mjs").is_file());
        assert!(over_itself(&root, &root.join("gantt")));
        assert!(over_itself(&root, root.parent().unwrap()));
        assert!(!over_itself(&root, &tmp()));
    }

    #[test]
    fn the_source_examples_are_offered_in_a_development_build() {
        // And never in a release build (the macOS packages' tests run as one).
        if cfg!(debug_assertions) {
            assert!(addons_examples().iter().any(|p| p.ends_with("gantt")));
        } else {
            assert!(addons_examples().is_empty());
        }
    }

    #[test]
    fn inspecting_gives_the_manifest_and_the_hash() {
        let zip = zip_of(&[("addon.json", MANIFEST), ("main.mjs", "12345")]);
        let i = inspect(&zip).unwrap();
        assert_eq!(i.manifest, MANIFEST);
        assert_eq!((i.files, i.bytes), (2, MANIFEST.len() as u64 + 5));
        assert_eq!(i.sha256, hex(&Sha256::digest(&zip)));
    }
}
