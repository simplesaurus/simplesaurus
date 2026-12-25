//! The library: a folder of Markdown files.
//!
//! Every document is `<slug>.md` inside the library folder
//! (`~/Documents/Simplesaurus`) or a folder in it; its id is its path from
//! there. Templates live in `Templates/`, with ids `Templates/<slug>.md`.
//! Deleted files are moved to `.trash/` rather than removed.

use crate::config::{read_config, update_config};
use crate::file_cache::FileCache;
use crate::{images, trash, watch};
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::io::Write;
use std::sync::{Arc, LazyLock, PoisonError, RwLock};
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Serialize)]
pub struct DocSummary {
    id: String,
    title: String,
    preview: String,
    /// The start of the file, for the page thumbnail on the home screen.
    head: String,
    modified: u64,
    /// When the file was created (its modified time where the filesystem
    /// doesn't record creation).
    created: u64,
    /// Kept on this computer: left out of sync (kept.rs).
    kept: bool,
}

const TEMPLATES: &str = "Templates";

/// The built-in templates, added to every library (once each: a removed
/// template stays removed).
const STARTER_TEMPLATES: &[(&str, &str)] = &[
    ("architecture-plan.md", include_str!("../templates/architecture-plan.md")),
    ("blog-benchmark.md", include_str!("../templates/blog-benchmark.md")),
    ("blog-bug-hunt.md", include_str!("../templates/blog-bug-hunt.md")),
    ("blog-how-we-built-it.md", include_str!("../templates/blog-how-we-built-it.md")),
    ("blog-lessons-learned.md", include_str!("../templates/blog-lessons-learned.md")),
    ("blog-rewrite-or-migration.md", include_str!("../templates/blog-rewrite-or-migration.md")),
    ("blog-tutorial.md", include_str!("../templates/blog-tutorial.md")),
    ("case-study.md", include_str!("../templates/case-study.md")),
    ("codebase-guide.md", include_str!("../templates/codebase-guide.md")),
    ("decision-record.md", include_str!("../templates/decision-record.md")),
    ("essay.md", include_str!("../templates/essay.md")),
    ("explainer.md", include_str!("../templates/explainer.md")),
    ("how-to.md", include_str!("../templates/how-to.md")),
    ("investigation.md", include_str!("../templates/investigation.md")),
    ("jira-ticket.md", include_str!("../templates/jira-ticket.md")),
    ("lab-report.md", include_str!("../templates/lab-report.md")),
    ("lecture-notes.md", include_str!("../templates/lecture-notes.md")),
    ("literature-review.md", include_str!("../templates/literature-review.md")),
    ("meeting-notes.md", include_str!("../templates/meeting-notes.md")),
    ("memo.md", include_str!("../templates/memo.md")),
    ("merge-request.md", include_str!("../templates/merge-request.md")),
    ("options-shortlist.md", include_str!("../templates/options-shortlist.md")),
    ("postmortem.md", include_str!("../templates/postmortem.md")),
    ("product-requirements.md", include_str!("../templates/product-requirements.md")),
    ("project-plan.md", include_str!("../templates/project-plan.md")),
    ("proposal.md", include_str!("../templates/proposal.md")),
    ("reading-notes.md", include_str!("../templates/reading-notes.md")),
    ("reflection.md", include_str!("../templates/reflection.md")),
    ("research-proposal.md", include_str!("../templates/research-proposal.md")),
    ("retrospective.md", include_str!("../templates/retrospective.md")),
    ("review.md", include_str!("../templates/review.md")),
    ("spike-report.md", include_str!("../templates/spike-report.md")),
    ("status-report.md", include_str!("../templates/status-report.md")),
];

/// Earlier versions of built-in templates. A library copy still identical
/// to one of these was never edited, so it is upgraded (or, for a template
/// that was renamed, replaced by its successor).
const OLD_TEMPLATES: &[(&str, &str, Option<&str>)] = &[
    ("code-review.md", include_str!("../templates/old/code-review.md"), Some("review.md")),
    ("decision-record.md", include_str!("../templates/old/decision-record.md"), None),
    ("meeting-notes.md", include_str!("../templates/old/meeting-notes.md"), None),
    ("spike-report.md", include_str!("../templates/old/spike-report.md"), None),
    ("status-report.md", include_str!("../templates/old/status-report.md"), None),
    // Before the plain-English pass (unopus), 20 November 2026.
    ("decision-record.md", include_str!("../templates/old/decision-record-2.md"), None),
    ("essay.md", include_str!("../templates/old/essay.md"), None),
    ("jira-ticket.md", include_str!("../templates/old/jira-ticket.md"), None),
    ("merge-request.md", include_str!("../templates/old/merge-request.md"), None),
    ("proposal.md", include_str!("../templates/old/proposal.md"), None),
    ("reflection.md", include_str!("../templates/old/reflection.md"), None),
    ("review.md", include_str!("../templates/old/review.md"), None),
];

/// Bring a library's templates up to date with this version's built-ins.
/// `Templates/.builtin` lists the built-ins already offered, so a template
/// the user removed isn't brought back; unedited old versions are upgraded.
fn update_templates(templates: &Path) -> Result<(), String> {
    let existed = templates.exists();
    fs::create_dir_all(templates).map_err(|e| e.to_string())?;
    let record = templates.join(".builtin");
    let mut offered: Vec<String> = match fs::read_to_string(&record) {
        Ok(t) => t.lines().map(str::to_owned).filter(|l| !l.is_empty()).collect(),
        // A library from before the record was given the whole old set when
        // its Templates folder was made; a new library, nothing yet.
        Err(_) if existed => OLD_TEMPLATES.iter().map(|(n, _, _)| (*n).to_owned()).collect(),
        Err(_) => Vec::new(),
    };
    for (name, old, renamed) in OLD_TEMPLATES {
        let path = templates.join(name);
        if fs::read_to_string(&path).is_ok_and(|t| t == *old) {
            match renamed {
                Some(_) => fs::remove_file(&path).map_err(|e| e.to_string())?,
                None => offered.retain(|n| n != name),
            }
        }
    }
    for (name, body) in STARTER_TEMPLATES {
        if offered.iter().any(|n| n == name) {
            continue;
        }
        let path = templates.join(name);
        if !path.exists() || OLD_TEMPLATES.iter().any(|(n, old, _)| n == name && fs::read_to_string(&path).is_ok_and(|t| t == *old)) {
            write_atomic(&path, body)?;
        }
        offered.push((*name).to_owned());
    }
    let text = offered.join("\n") + "\n";
    if fs::read_to_string(&record).ok().as_deref() != Some(text.as_str()) {
        write_atomic(&record, text)?;
    }
    Ok(())
}

/// Write a file whole: to a hidden file beside it, then renamed over it, so
/// a crash or a full disk never leaves it half written.
/// Commands that write run off the main thread (`async`), so a disk slow to
/// confirm a write doesn't freeze the window; each write has its own hidden
/// file, and the window keeps saves to one file in order.
pub(crate) fn write_atomic(path: &Path, bytes: impl AsRef<[u8]>) -> Result<(), String> {
    write_whole(path, bytes.as_ref(), true)
}

/// `write_atomic` without waiting for the disk to confirm it: for files the
/// app can make again (the page map), where a lost write costs nothing.
pub(crate) fn write_cache(path: &Path, bytes: impl AsRef<[u8]>) -> Result<(), String> {
    write_whole(path, bytes.as_ref(), false)
}

/// `write_atomic` for a file only this person may read (the settings, which
/// hold the server's access key): on Unix, readable and writable by its
/// owner alone, whatever the umask. Its folder is made so too.
pub(crate) fn write_private(path: &Path, bytes: impl AsRef<[u8]>) -> Result<(), String> {
    let staged = Staged::new(path, bytes.as_ref(), true)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&staged.tmp, fs::Permissions::from_mode(0o600)).map_err(|e| staged.failed(e))?;
        if let Some(dir) = path.parent() {
            let _ = fs::set_permissions(dir, fs::Permissions::from_mode(0o700));
        }
    }
    staged.finish()
}

fn write_whole(path: &Path, bytes: &[u8], confirm: bool) -> Result<(), String> {
    Staged::new(path, bytes, confirm)?.finish()
}

/// One at a time: reading what a document's file holds and the write that
/// depends on it (the window's saves, sync's merges), so neither writes over
/// a change the other made in between. Held only for a read and a rename,
/// never while waiting for the disk.
pub(crate) static DOC_WRITES: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// A file's new contents in a hidden file beside it (confirmed on disk when
/// asked), to be renamed over it with `finish`; dropped unfinished, the
/// hidden file goes.
pub(crate) struct Staged {
    pub(crate) tmp: PathBuf,
    path: PathBuf,
}

impl Staged {
    pub(crate) fn new(path: &Path, bytes: &[u8], confirm: bool) -> Result<Self, String> {
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let name = path.file_name().ok_or("not a file")?.to_string_lossy();
        let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let staged = Staged { tmp: path.with_file_name(format!(".{name}.{n}.saving")), path: path.to_path_buf() };
        let write = || -> std::io::Result<()> {
            let mut f = fs::File::create(&staged.tmp)?;
            f.write_all(bytes)?;
            if confirm {
                f.sync_all()?;
            }
            Ok(())
        };
        write().map_err(|e| staged.failed(e))?;
        Ok(staged)
    }

    /// Rename it into place.
    pub(crate) fn finish(self) -> Result<(), String> {
        fs::rename(&self.tmp, &self.path).map_err(|e| self.failed(e))
    }

    fn failed(&self, e: std::io::Error) -> String {
        format!("Couldn't save {}: {e}", self.path.display())
    }
}

impl Drop for Staged {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.tmp);
    }
}

/// The user's chosen library folder, once loaded from the config file.
static LIBRARY: RwLock<Option<PathBuf>> = RwLock::new(None);

fn default_library() -> Result<PathBuf, String> {
    let base = dirs::document_dir()
        .or_else(dirs::home_dir)
        .ok_or("could not find a home directory")?;
    Ok(base.join("Simplesaurus"))
}

pub(crate) fn library_dir() -> Result<PathBuf, String> {
    if let Some(dir) = LIBRARY.read().unwrap_or_else(PoisonError::into_inner).clone() {
        return Ok(dir);
    }
    let from_config = read_config()["library"].as_str().map(PathBuf::from).filter(|p| p.is_absolute());
    let Some(dir) = from_config else {
        // The default, found once and then written into the settings: the
        // simplesaurus command reads the library's folder from there, and
        // can't ask the system where Documents is (on Windows it may have
        // been moved, to OneDrive say), so without this the command and
        // the app could each make a library of their own.
        let dir = open_library(default_library()?)?;
        if !cfg!(test) {
            let _ = crate::config::update_config(|v| v["library"] = serde_json::json!(dir.to_string_lossy()));
        }
        return Ok(dir);
    };
    open_library(dir)
}

/// Make `dir` the library: made if need be, and its built-in templates
/// brought up to date (new ones added, unedited old ones upgraded; edits
/// and removals stick). Once at startup and when the library moves.
fn open_library(dir: PathBuf) -> Result<PathBuf, String> {
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    update_templates(&dir.join(TEMPLATES))?;
    *LIBRARY.write().unwrap_or_else(PoisonError::into_inner) = Some(dir.clone());
    Ok(dir)
}

fn is_plain_md_name(name: &str) -> bool {
    name.ends_with(".md") && name.len() > 3 && !name.starts_with('.') && !name.contains(['/', '\\'])
}

/// A folder inside the library, as a path relative to it ("2026/jan"), or
/// "" for the library itself. Every part is a plain name: nothing hidden,
/// no "..", so a folder can never lead outside the library; Templates is the
/// templates' own folder, not one for documents.
pub(crate) fn valid_folder(folder: &str) -> bool {
    folder.is_empty()
        || (folder.split('/').count() <= 8
            && folder.split('/').enumerate().all(|(i, part)| {
                !part.is_empty() && !part.starts_with('.') && !part.contains(['\\', ':']) && part.trim() == part && part.len() <= 80 && !(i == 0 && part == TEMPLATES)
            }))
}

/// Resolve an id (`x.md`, `2026/jan/x.md` or `Templates/x.md`) to a path,
/// refusing anything else so ids can never escape the library folder.
pub(crate) fn valid_id(id: &str) -> bool {
    if let Some(name) = id.strip_prefix("Templates/") {
        return is_plain_md_name(name);
    }
    let (folder, name) = id.rsplit_once('/').unwrap_or(("", id));
    valid_folder(folder) && is_plain_md_name(name)
}

pub(crate) fn doc_path(id: &str) -> Result<PathBuf, String> {
    if !valid_id(id) {
        return Err(format!("invalid document id: {id}"));
    }
    Ok(library_dir()?.join(id))
}

/// The folder an id lives in, with a trailing slash ("", "2026/jan/" or
/// "Templates/"), for building sibling ids.
fn folder_of(id: &str) -> String {
    id.rsplit_once('/').map(|(f, _)| format!("{f}/")).unwrap_or_default()
}

/// Every document's file under `dir` (an id prefix `prefix`), in subfolders
/// too, leaving out hidden folders and, at the top, Templates.
fn each_doc(dir: &Path, prefix: &str, depth: usize, found: &mut impl FnMut(String, PathBuf)) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()).map(str::to_owned) else { continue };
        if name.starts_with('.') {
            continue;
        }
        // (What the folder's listing says it is, without asking the disk
        // about each file; a link is followed.)
        let is_dir = entry.file_type().map_or(false, |t| if t.is_symlink() { path.is_dir() } else { t.is_dir() });
        if is_dir {
            if depth < 8 && !(prefix.is_empty() && name == TEMPLATES) && valid_folder(&format!("{prefix}{name}")) {
                each_doc(&path, &format!("{prefix}{name}/"), depth + 1, found);
            }
            continue;
        }
        if !name.ends_with(".md") {
            continue;
        }
        found(format!("{prefix}{name}"), path);
    }
}

fn collect_docs(dir: &Path, prefix: &str, depth: usize, out: &mut Vec<DocSummary>) {
    each_doc(dir, prefix, depth, &mut |id, path| out.push(summary_of(&id, &path)));
}

/// Every document's id and file, as the home page lists them (search.rs).
pub(crate) fn doc_files(root: &Path) -> Vec<(String, PathBuf)> {
    let mut out = Vec::new();
    each_doc(root, "", 0, &mut |id, path| out.push((id, path)));
    out
}

/// A document's title as the app shows it: its file's name without one.
pub(crate) fn shown_title(text: &str, path: &Path) -> String {
    title_of(text).unwrap_or_else(|| {
        let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        name.strip_suffix(".md").or_else(|| name.strip_suffix(".markdown")).unwrap_or(&name).to_owned()
    })
}

/// A document's card on the home page: its title (its file's name without
/// one), the start of its text, and its times.
pub(crate) fn summary_of(id: &str, path: &Path) -> DocSummary {
    let card = |text: &str| Card { title: shown_title(text, path), preview: preview_of(text), head: without_front_matter(text).chars().take(1500).collect() };
    let of = CARDS.get(path, card).unwrap_or_else(|| Arc::new(card("")));
    DocSummary {
        id: id.to_owned(),
        title: of.title.clone(),
        preview: of.preview.clone(),
        head: of.head.clone(),
        modified: modified_ms(path),
        created: created_ms(path),
        kept: false,
    }
}

/// What a document's card says of its text.
struct Card {
    title: String,
    preview: String,
    head: String,
}

static CARDS: LazyLock<FileCache<Card>> = LazyLock::new(Default::default);
/// Each document's words (`words_in`).
static WORDS: LazyLock<FileCache<Vec<(String, u32)>>> = LazyLock::new(Default::default);

/// The words of the whole library with how often each is used, most used
/// first: what word completion suggests from.
#[tauri::command(async)]
pub fn library_words() -> Result<Vec<(String, u32)>, String> {
    let files = doc_files(&library_dir()?);
    WORDS.tidy(files.len());
    let docs: Vec<_> = files.iter().filter_map(|(_, path)| WORDS.get(path, words_in)).collect();
    let mut counts: std::collections::HashMap<&str, u32> = Default::default();
    for (w, n) in docs.iter().flat_map(|d| d.iter()) {
        *counts.entry(w).or_default() += n;
    }
    let mut out: Vec<_> = counts.into_iter().collect();
    out.sort_unstable_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(b.0)));
    out.truncate(20_000);
    Ok(out.into_iter().map(|(w, n)| (w.to_owned(), n)).collect())
}

/// A document's words and how often it has each: those of five letters or
/// more (shorter ones aren't worth completing), outside hidden comments and
/// links.
fn words_in(text: &str) -> Vec<(String, u32)> {
    static SKIP: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"(?s)<!--.*?-->|\]\([^)]*\)|<https?://[^>]*>|https?://\S+|`[^`\n]*`").unwrap());
    static WORD: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"\p{L}[\p{L}\p{M}'’-]*\p{L}").unwrap());
    let text = SKIP.replace_all(text, " ");
    let mut counts: std::collections::HashMap<&str, u32> = Default::default();
    for w in WORD.find_iter(&text).map(|w| w.as_str()).filter(|w| (5..=40).contains(&w.chars().count())) {
        *counts.entry(w).or_default() += 1;
    }
    counts.into_iter().map(|(w, n)| (w.to_owned(), n)).collect()
}

/// Every folder in the library (relative paths, parents before children),
/// including empty ones.
fn collect_folders(dir: &Path, prefix: &str, depth: usize, out: &mut Vec<String>) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    let mut names: Vec<String> = entries.flatten().filter(|e| e.path().is_dir()).filter_map(|e| e.file_name().to_str().map(str::to_owned)).collect();
    names.sort_by_key(|n| n.to_lowercase());
    for name in names {
        let folder = format!("{prefix}{name}");
        // (An `images` folder with no documents holds a folder's images: not a folder to show.)
        if name.starts_with('.') || !valid_folder(&folder) || depth >= 8 || crate::images::only_images(&dir.join(&name)) {
            continue;
        }
        out.push(folder.clone());
        collect_folders(&dir.join(&name), &format!("{folder}/"), depth + 1, out);
    }
}

#[tauri::command(async)]
pub fn list_folders() -> Result<Vec<String>, String> {
    let mut out = Vec::new();
    collect_folders(&library_dir()?, "", 0, &mut out);
    Ok(out)
}

/// Make a folder (and its parents) in the library; returns its path.
/// A name every system can hold, for a folder being made or renamed (a
/// library syncs between Windows, macOS and Linux): none of the characters
/// Windows refuses, no dot or space at the end (Windows drops it, so the
/// folder on disk isn't the one asked for) and not a name Windows keeps for
/// a device (CON, NUL, COM1, …, with or without an extension). Folders
/// already in a library stay usable whatever their names (`valid_folder`).
/// The names Windows keeps for devices.
const DEVICES: [&str; 22] = ["con", "prn", "aux", "nul", "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8", "com9", "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9"];

fn portable_name(part: &str) -> bool {
    let stem = part.split('.').next().unwrap_or(part).trim_end().to_ascii_lowercase();
    !part.chars().any(|c| c.is_control() || "<>:\"|?*\\".contains(c)) && !part.ends_with(['.', ' ']) && !DEVICES.contains(&stem.as_str())
}

const NOT_A_FOLDER_NAME: &str = "A folder name can't be empty, start with a dot, be Templates, end with a dot, use < > : \" | ? * or be a name Windows keeps for itself (CON, NUL, COM1…).";

#[tauri::command(async)]
pub fn create_folder(path: String) -> Result<String, String> {
    // In a linked folder (linked.rs): its parent is there already.
    if crate::outside::is_outside(&path) {
        let path = path.trim().trim_end_matches('/');
        let (parent, name) = path.rsplit_once('/').ok_or(NOT_A_FOLDER_NAME)?;
        if !portable_name(name) || name.starts_with('.') {
            return Err(NOT_A_FOLDER_NAME.into());
        }
        let (root, within) = crate::linked::folder(parent)?;
        crate::linked::folder(path)?;
        fs::create_dir_all(root.join(within).join(name)).map_err(|e| e.to_string())?;
        return Ok(path.to_owned());
    }
    let path = path.trim().trim_matches('/').to_owned();
    if path.is_empty() || !valid_folder(&path) || !path.split('/').all(portable_name) {
        return Err(NOT_A_FOLDER_NAME.into());
    }
    fs::create_dir_all(library_dir()?.join(&path)).map_err(|e| e.to_string())?;
    Ok(path)
}

/// Rename a folder (the last part of its path); returns its new path.
#[tauri::command(async)]
pub fn rename_folder(path: String, name: String) -> Result<String, String> {
    rename_folder_in(&library_dir()?, &path, &name)
}

/// The organisation's shared folder, or a folder holding it: never renamed
/// or deleted here, which would take it from everyone (history.rs).
fn holds_org_folder(root: &Path, path: &str) -> bool {
    crate::history::org_folder(root).is_some_and(|f| f == path || f.starts_with(&format!("{path}/")))
}

const ORG_FOLDER_STAYS: &str = "The organisation's folder can't be renamed or deleted here: it is everyone's.";

fn rename_folder_in(root: &Path, path: &str, name: &str) -> Result<String, String> {
    let path = path.trim_matches('/').to_owned();
    if holds_org_folder(root, &path) {
        return Err(ORG_FOLDER_STAYS.into());
    }
    let name = name.trim().replace('/', "-");
    let parent = path.rsplit_once('/').map(|(p, _)| p.to_owned()).unwrap_or_default();
    let to = if parent.is_empty() { name.clone() } else { format!("{parent}/{name}") };
    if path.is_empty() || !valid_folder(&path) || name.is_empty() || !valid_folder(&to) || !portable_name(&name) {
        return Err(NOT_A_FOLDER_NAME.into());
    }
    relocate_folder(root, &path, &to)
}

/// A folder at a new path, by a rename or a move: with everything in it,
/// what is kept beside it (side files), and the links to its documents.
/// Both paths are valid folder paths; `to` is refused if something is there.
fn relocate_folder(root: &Path, path: &str, to: &str) -> Result<String, String> {
    // (Where case makes no difference, "notes" is there when "Notes" is
    // being renamed to it: the folder itself.)
    let itself = || root.join(to).canonicalize().is_ok_and(|a| root.join(path).canonicalize().is_ok_and(|b| a == b));
    if to != path && root.join(to).exists() && !itself() {
        let name = to.rsplit('/').next().unwrap_or(to);
        return Err(format!("There is already a folder called {name} there."));
    }
    fs::rename(root.join(path), root.join(to)).map_err(|e| e.to_string())?;
    side_files_moved(root, path, Some(to));
    // Links to the documents inside keep working (links.rs).
    let moves: Vec<_> = crate::links::ids_under(root, to).into_iter().map(|id| (format!("{path}{}", &id[to.len()..]), id)).collect();
    crate::links::relink_library(root, &moves);
    Ok(to.to_owned())
}

/// Move a folder into another ("" for the library itself), with everything
/// in it; returns its new path. Never into itself or a folder inside it.
#[tauri::command(async)]
pub fn move_folder(path: String, into: String) -> Result<String, String> {
    move_folder_in(&library_dir()?, &path, &into)
}

fn move_folder_in(root: &Path, path: &str, into: &str) -> Result<String, String> {
    let path = path.trim_matches('/').to_owned();
    let into = into.trim_matches('/').to_owned();
    if holds_org_folder(root, &path) {
        return Err("The organisation's folder can't be moved here: it is everyone's.".into());
    }
    if path.is_empty() || !valid_folder(&path) || !root.join(&path).is_dir() {
        return Err("That isn't a folder in the library.".into());
    }
    if !into.is_empty() && (!valid_folder(&into) || !root.join(&into).is_dir()) {
        return Err("That isn't a folder in the library.".into());
    }
    if into == path || into.starts_with(&format!("{path}/")) {
        return Err("A folder can't be moved into itself.".into());
    }
    let name = path.rsplit('/').next().unwrap_or(&path);
    let to = if into.is_empty() { name.to_owned() } else { format!("{into}/{name}") };
    // Where it already is: nothing to do.
    if to == path {
        return Ok(to);
    }
    // What it would be there: a folder the library can hold ("Templates"
    // at the top is the templates' own), with nothing in it too deep to
    // be found again.
    if !valid_folder(&to) || to.split('/').count() + folders_below(&root.join(&path), 0) > 8 {
        return Err("It can't be moved there: its folders would be too deep, or its name is one Simplesaurus uses.".into());
    }
    // A folder that syncs to a location of its own keeps to itself: not
    // inside another such folder, nor inside the organisation's (as
    // `places::set` refuses to make one there).
    let under = |p: &str, folder: &str| p == folder || p.starts_with(&format!("{folder}/"));
    let places = crate::places::all(root);
    if places.iter().any(|p| under(&p.folder, &path)) && (places.iter().any(|p| under(&to, &p.folder)) || crate::history::org_folder(root).is_some_and(|o| under(&to, &o))) {
        return Err("It has a sync location of its own, so it can't go inside a folder that syncs somewhere else. Remove its location first.".into());
    }
    relocate_folder(root, &path, &to)
}

/// How many levels of folders are inside `dir` (hidden ones aside).
fn folders_below(dir: &Path, depth: usize) -> usize {
    if depth > 8 {
        return depth;
    }
    let Ok(entries) = fs::read_dir(dir) else { return 0 };
    entries
        .flatten()
        .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()) && !e.file_name().to_string_lossy().starts_with('.'))
        .map(|e| 1 + folders_below(&e.path(), depth + 1))
        .max()
        .unwrap_or(0)
}

/// Give a document a new title, which renames its file as a save does;
/// returns its new id. Its first top-level heading takes the title, or one
/// is added at the top when it has none.
#[tauri::command(async)]
pub fn rename_doc(id: String, title: String) -> Result<String, String> {
    rename_doc_in(&library_dir()?, &id, &title)
}

fn rename_doc_in(root: &Path, id: &str, title: &str) -> Result<String, String> {
    if !valid_id(id) || id.starts_with("Templates/") {
        return Err(format!("invalid document id: {id}"));
    }
    let title = title.trim().replace(['\n', '\r'], " ");
    if title.is_empty() {
        return Err("A document needs a name.".into());
    }
    let text = fs::read_to_string(root.join(id)).map_err(|e| e.to_string())?;
    let saved = save_doc_in(root, id, retitled(&text, &title), Some(&text))?;
    if saved.found.is_some() || saved.gone {
        return Err("The document changed while it was being renamed. Try again.".into());
    }
    Ok(saved.id)
}

/// A copy of a document beside it, titled "… (copy)"; returns the copy's id.
#[tauri::command(async)]
pub fn duplicate_doc(id: String) -> Result<String, String> {
    duplicate_doc_in(&library_dir()?, &id)
}

fn duplicate_doc_in(root: &Path, id: &str) -> Result<String, String> {
    if !valid_id(id) || id.starts_with("Templates/") {
        return Err(format!("invalid document id: {id}"));
    }
    let text = fs::read_to_string(root.join(id)).map_err(|e| e.to_string())?;
    let title = format!("{} (copy)", title_of(&text).unwrap_or_else(|| "Untitled".into()));
    let folder = id.rfind('/').map_or("", |at| &id[..at]);
    let dir = if folder.is_empty() { root.to_path_buf() } else { root.join(folder) };
    let name = free_name(&dir, &slugify(&title), None);
    write_atomic(&dir.join(&name), retitled(&text, &title))?;
    Ok(if folder.is_empty() { name } else { format!("{folder}/{name}") })
}

/// `markdown` with `title` as its title: in place of its first `# ` line
/// (outside front matter and code), or as a new first line.
fn retitled(markdown: &str, title: &str) -> String {
    let body = without_front_matter(markdown);
    let front = &markdown[..markdown.len() - body.len()];
    let mut fence = false;
    let mut out = String::with_capacity(markdown.len() + title.len());
    let mut done = false;
    for line in body.split_inclusive('\n') {
        let t = line.trim_start();
        if t.starts_with("```") || t.starts_with("~~~") {
            fence = !fence;
        }
        if !done && !fence && t.starts_with("# ") {
            let end = if line.ends_with("\r\n") { "\r\n" } else if line.ends_with('\n') { "\n" } else { "" };
            out.push_str(&format!("# {title}{end}"));
            done = true;
        } else {
            out.push_str(line);
        }
    }
    if done {
        format!("{front}{out}")
    } else {
        format!("{front}# {title}\n\n{body}")
    }
}

/// Delete a folder: it moves, with everything in it, to the library's
/// .trash folder (never erased), like a deleted document.
#[tauri::command(async)]
pub fn delete_folder(path: String) -> Result<(), String> {
    delete_folder_in(&library_dir()?, &path)
}

fn delete_folder_in(root: &Path, path: &str) -> Result<(), String> {
    let path = path.trim_matches('/').to_owned();
    if path.is_empty() || !valid_folder(&path) {
        return Err("That isn't a folder in the library.".into());
    }
    if holds_org_folder(root, &path) {
        return Err(ORG_FOLDER_STAYS.into());
    }
    trash::put(root, &path)
}

/// Move a document into another folder ("" for the library itself); returns
/// its new id. A document of the same name there is never overwritten.
#[tauri::command(async)]
pub fn move_doc(id: String, folder: String) -> Result<String, String> {
    move_doc_in(&library_dir()?, &id, &folder)
}

fn move_doc_in(root: &Path, id: &str, folder: &str) -> Result<String, String> {
    if !valid_id(id) {
        return Err(format!("invalid document id: {id}"));
    }
    let from = root.join(id);
    let folder = folder.trim_matches('/').to_owned();
    if id.starts_with("Templates/") || !valid_folder(&folder) {
        return Err("That can't be moved there.".into());
    }
    let dir = root.join(&folder);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let name = from.file_name().and_then(|n| n.to_str()).unwrap_or_default().to_owned();
    let new_name = free_name(&dir, name.trim_end_matches(".md"), None);
    let to_id = if folder.is_empty() { new_name.clone() } else { format!("{folder}/{new_name}") };
    if folder == folder_of(id).trim_end_matches('/') {
        return Ok(id.to_owned());
    }
    // Its images from this computer go with it (images.rs).
    let text = fs::read_to_string(&from).map_err(|e| e.to_string())?;
    let (moved, old) = images::carry(root, id, &to_id, &text);
    let to = dir.join(&new_name);
    fs::rename(&from, &to).map_err(|e| e.to_string())?;
    if moved != text {
        write_atomic(&to, moved)?;
    }
    images::tidy(root, &old);
    side_files_moved(root, id, Some(&to_id));
    // Links to it, and its own relative links, keep working (links.rs).
    crate::links::relink_library(root, &[(id.to_owned(), to_id.clone())]);
    Ok(to_id)
}

fn today() -> String {
    date_of(SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0))
}

/// Seconds since 1970 (UTC) as a date, "2026-11-19": Howard Hinnant's
/// civil-from-days, to avoid a date crate for one string.
pub(crate) fn date_of(secs: i64) -> String {
    let z = secs.div_euclid(86400) + 719468;
    let era = z.div_euclid(146097);
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{y:04}-{m:02}-{d:02}")
}

fn created_ms(path: &Path) -> u64 {
    fs::metadata(path)
        .and_then(|m| m.created())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or_else(|| modified_ms(path))
}

fn modified_ms(path: &Path) -> u64 {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Remove inline HTML comments (suggestions, notes) and the invisible U+200B
/// that can precede them, leaving the text other viewers would show.
fn strip_inline_comments(line: &str) -> String {
    static RE: std::sync::LazyLock<regex::Regex> =
        std::sync::LazyLock::new(|| regex::Regex::new(r"\u{200b}?<!--.*?-->").unwrap());
    RE.replace_all(line, "").into_owned()
}

/// The text after YAML front matter (Obsidian's Properties), as
/// `withoutFrontMatter` in src/format/meta.ts finds it: "---" on the first
/// line, then a key ("tags:") or a comment, up to a line "---" or "...".
pub(crate) fn without_front_matter(markdown: &str) -> &str {
    let markdown = markdown.strip_prefix('\u{feff}').unwrap_or(markdown);
    let mut lines = markdown.split_inclusive('\n');
    let Some(first) = lines.next() else { return markdown };
    if first.trim_end_matches(['\r', '\n']).trim_end_matches([' ', '\t']) != "---" {
        return markdown;
    }
    let mut at = first.len();
    let mut opened = false;
    for line in lines {
        let text = line.trim_end_matches(['\r', '\n']);
        let bare = text.trim_end_matches([' ', '\t']);
        if bare == "---" || bare == "..." {
            return markdown[at + line.len()..].trim_start_matches(['\r', '\n', ' ', '\t']);
        }
        if !opened {
            // The first line inside: a comment or "key:", else it's a rule.
            let key = !text.starts_with([' ', '\t', '#', ':', '-'])
                && text.match_indices(':').any(|(i, _)| text[i + 1..].chars().next().is_none_or(|c| c == ' ' || c == '\t'));
            if !(text.starts_with('#') || key) {
                return markdown;
            }
            opened = true;
        }
        at += line.len();
    }
    markdown
}

/// The first `# Heading`, or failing that the first non-empty line (after
/// any front matter: a `title:` property isn't the title).
pub(crate) fn title_of(markdown: &str) -> Option<String> {
    let markdown = &without_front_matter(markdown).lines().map(strip_inline_comments).collect::<Vec<_>>().join("\n");
    let lines = || markdown.lines().map(str::trim).filter(|l| !l.is_empty());
    lines()
        .find_map(|l| l.strip_prefix("# ").map(str::to_owned))
        .or_else(|| lines().next().map(|l| l.trim_start_matches('#').trim().to_owned()))
        .filter(|t| !t.is_empty())
}

/// A short plain-text excerpt of the body, skipping the title line.
fn preview_of(markdown: &str) -> String {
    let markdown = without_front_matter(markdown);
    let mut out = String::new();
    let mut skipped_title = false;
    let mut in_fence = false;
    let mut in_maths = false;
    let mut in_comment = false;
    for line in markdown.lines() {
        let stripped = if line.trim_start().starts_with("<!--") && !line.contains("-->") { line.to_owned() } else { strip_inline_comments(line) };
        let line = stripped.trim();
        // (An empty line kept by the editor is a line of only <br />.)
        if line.is_empty() || line == "<br />" {
            continue;
        }
        // Code blocks (including diagrams) and HTML comments (diagram
        // sources) don't make useful previews.
        if !in_maths && (line.starts_with("```") || line.starts_with("~~~")) {
            in_fence = !in_fence;
            continue;
        }
        // Blocks of maths too: a line of only `$$` opens and closes one
        // (src/format/maths.ts). Maths in a line stays as written.
        if !in_fence && line.len() >= 2 && line.bytes().all(|b| b == b'$') {
            in_maths = !in_maths;
            continue;
        }
        if in_comment || line.starts_with("<!--") {
            in_comment = !line.ends_with("-->");
            continue;
        }
        if in_fence || in_maths || line.starts_with("[^") {
            continue;
        }
        if !skipped_title && line.starts_with("# ") {
            skipped_title = true;
            continue;
        }
        let clean: String = line
            .trim_start_matches(['#', '>', '-', '*', '+', ' '])
            .chars()
            .filter(|c| !matches!(c, '*' | '_' | '`'))
            .collect();
        if clean.is_empty() {
            continue;
        }
        if !out.is_empty() {
            out.push(' ');
        }
        out.push_str(&clean);
        if out.chars().count() > 180 {
            break;
        }
    }
    out.chars().take(180).collect()
}

pub(crate) fn slugify(title: &str) -> String {
    let mut slug = String::new();
    for c in title.chars() {
        if c.is_alphanumeric() {
            slug.extend(c.to_lowercase());
        } else if !slug.ends_with('-') && !slug.is_empty() {
            slug.push('-');
        }
    }
    let slug: String = slug.trim_end_matches('-').chars().take(60).collect();
    // Windows keeps some names for devices: git there can't add "con.md".
    if DEVICES.contains(&slug.as_str()) { format!("{slug}-1") } else if slug.is_empty() { "untitled".into() } else { slug }
}

/// A free `<slug>.md` name, appending `-2`, `-3`, ... on collision.
/// `current` is treated as free so a document can keep its own name.
pub(crate) fn free_name(dir: &Path, slug: &str, current: Option<&str>) -> String {
    let mut n = 1;
    loop {
        let name = if n == 1 { format!("{slug}.md") } else { format!("{slug}-{n}.md") };
        if Some(name.as_str()) == current || !dir.join(&name).exists() {
            return name;
        }
        n += 1;
    }
}

/// Whether a file's name was made from the title it had (`was`; none:
/// "untitled"), with or without a number after it. A file named any other
/// way (a note made in another program, a file renamed by hand) was named
/// by its owner. The command's rule is the same (cli/core.ts `namedForTitle`).
pub(crate) fn named_for_title(current: &str, was: Option<&str>) -> bool {
    let slug = was.map(slugify).unwrap_or_else(|| "untitled".into());
    let stem = current.strip_suffix(".md").unwrap_or(current);
    // (The number the app adds counts up from 2: "notes-2024" is a name
    // someone chose.)
    // ("con.md": named before slugs left devices' names alone.)
    stem == slug || (DEVICES.contains(&stem) && format!("{stem}-1") == slug) || stem.strip_prefix(slug.as_str()).and_then(|r| r.strip_prefix('-')).is_some_and(|n| !n.starts_with('0') && n.parse::<u32>().is_ok_and(|n| (2..100).contains(&n)))
}

/// Where the page maps are, one `<id with / as __>.json` per document.
const PAGE_MAPS: &str = ".simplesaurus-pages";

/// The app's page layout of a document (see main.ts), for `simplesaurus pages`:
/// in the library's hidden .simplesaurus-pages folder.
#[tauri::command(async)]
pub fn save_page_map(id: String, json: String) -> Result<(), String> {
    doc_path(&id)?; // a valid document id
    let dir = library_dir()?.join(PAGE_MAPS);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let file = dir.join(format!("{}.json", id.replace('/', "__")));
    if fs::read_to_string(&file).ok().as_deref() == Some(json.as_str()) {
        return Ok(());
    }
    write_cache(&file, json)
}

/// A document's files kept beside it under its path (clashes waiting, in
/// `.simplesaurus/conflicts/`; its page map) follow it when its path
/// changes: a new title, a move, its folder renamed, the trash and back.
/// `from` and `to` are a document's ids or a folder's paths (everything
/// inside follows); `to` None: it is gone for good. Never fails what moved
/// the document: a side file that can't follow is left where it was.
pub(crate) fn side_files_moved(root: &Path, from: &str, to: Option<&str>) {
    if Some(from) == to {
        return;
    }
    crate::conflicts::moved(root, from, to);
    let dir = root.join(PAGE_MAPS);
    let (from, to) = (from.replace('/', "__"), to.map(|t| t.replace('/', "__")));
    let Ok(entries) = fs::read_dir(&dir) else { return };
    for e in entries.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        let Some(stem) = name.strip_suffix(".json") else { continue };
        let Some(rest) = stem.strip_prefix(&from).filter(|r| r.is_empty() || r.starts_with("__")) else { continue };
        let _ = match &to {
            Some(to) => fs::rename(e.path(), dir.join(format!("{to}{rest}.json"))),
            None => fs::remove_file(e.path()),
        };
    }
}

/// Kept documents (shared through a server and kept open while their owner
/// is away): the text as the owner left it, so changes made to the file
/// meanwhile can be merged with everyone else's on return. One file per
/// document in the library's hidden .simplesaurus-kept folder, on this
/// computer only (the history leaves dot-folders out).
fn kept_file(id: &str) -> Result<PathBuf, String> {
    doc_path(id)?; // a valid document id
    Ok(library_dir()?.join(".simplesaurus-kept").join(format!("{}.md", id.replace('/', "__"))))
}

#[tauri::command(async)]
pub fn kept_baseline(id: String) -> Result<Option<String>, String> {
    match fs::read_to_string(kept_file(&id)?) {
        Ok(text) => Ok(Some(text)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

/// Remember the text a kept document was left with (None: it isn't kept any more).
#[tauri::command(async)]
pub fn set_kept(id: String, text: Option<String>) -> Result<(), String> {
    let file = kept_file(&id)?;
    match text {
        Some(text) => {
            fs::create_dir_all(file.parent().unwrap_or(&file)).map_err(|e| e.to_string())?;
            write_atomic(&file, text)
        }
        None => match fs::remove_file(&file) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
            _ => Ok(()),
        },
    }
}

#[tauri::command(async)]
pub fn library_path() -> Result<String, String> {
    Ok(library_dir()?.display().to_string())
}

/// Point the library at another folder and remember the choice.
#[tauri::command(async)]
pub fn set_library_path(app: tauri::AppHandle, path: String) -> Result<String, String> {
    let dir = PathBuf::from(&path);
    if !dir.is_absolute() {
        return Err("choose an absolute folder path".into());
    }
    update_config(|v| v["library"] = serde_json::json!(dir))?;
    watch::watch(app, open_library(dir)?);
    library_path()
}

/// A document someone asked to open (`simplesaurus open`) before the window
/// was ready.
#[tauri::command(async)]
pub fn take_open_request() -> Option<String> {
    watch::take_open_request(&library_dir().ok()?)
}

#[tauri::command(async)]
pub fn list_docs(templates: bool) -> Result<Vec<DocSummary>, String> {
    let root = library_dir()?;
    let mut docs = Vec::new();
    // Templates/ has no folders of its own: collect_docs won't go deeper.
    if templates {
        collect_docs(&root.join(TEMPLATES), "Templates/", 0, &mut docs);
    } else {
        collect_docs(&root, "", 0, &mut docs);
    }
    if !templates {
        CARDS.tidy(docs.len());
    }
    let kept = crate::kept::Kept::of(&root);
    for d in &mut docs {
        d.kept = kept.has(&d.id);
    }
    docs.sort_by_key(|d| std::cmp::Reverse(d.modified));
    Ok(docs)
}

/// Keep a document or a folder on this computer (left out of sync), or
/// sync it again (kept.rs).
#[tauri::command(async)]
pub fn keep_here(path: String, folder: bool, on: bool) -> Result<(), String> {
    let root = library_dir()?;
    if folder {
        return crate::kept::set_folder(&root, &path, on);
    }
    doc_path(&path)?;
    crate::kept::set_doc(&root, &path, on)
}

/// Is this document kept on this computer, itself or by its folder?
#[tauri::command(async)]
pub fn doc_kept(id: String) -> Result<bool, String> {
    doc_path(&id)?;
    Ok(crate::kept::doc_is(&library_dir()?, &id))
}

/// The folders kept on this computer, each ending in "/": everything in
/// one is kept with it.
#[tauri::command(async)]
pub fn kept_folders() -> Result<Vec<String>, String> {
    Ok(crate::kept::Kept::of(&library_dir()?).folders)
}

/// A document's text, without the byte-order mark many Windows programs
/// (Notepad before 2019, PowerShell 5, Excel) put at the start of a UTF-8
/// file: left in, it hides the first line's `# ` and the title with it.
/// The next save writes the file without it.
pub(crate) fn read_text(path: &Path) -> std::io::Result<String> {
    let mut text = fs::read_to_string(path)?;
    if text.starts_with('\u{feff}') {
        text.drain(..'\u{feff}'.len_utf8());
    }
    Ok(text)
}

#[tauri::command(async)]
pub fn read_doc(id: String) -> Result<String, String> {
    // A file outside the library, opened where it is (outside.rs).
    if crate::outside::is_outside(&id) {
        return crate::outside::read(&id);
    }
    read_text(&doc_path(&id)?).map_err(|e| e.to_string())
}

/// A new document's text from a template: the date filled in, and the
/// template's own name-and-category line left behind.
fn from_template(body: &str, date: &str) -> String {
    let lines: Vec<&str> = body.lines().filter(|l| !l.trim_start().starts_with("<!-- simplesaurus:template")).collect();
    let mut out = lines.join("\n").replace("{{date}}", date).replace("\n\n\n", "\n\n");
    if body.ends_with('\n') {
        out.push('\n');
    }
    out
}

/// Write a new document in `dir`, named from its title; its file's name.
fn new_doc_in(dir: &Path, body: String) -> Result<String, String> {
    let slug = title_of(&body).map(|t| slugify(&t)).unwrap_or_else(|| "untitled".into());
    let name = free_name(dir, &slug, None);
    write_atomic(&dir.join(&name), body)?;
    Ok(name)
}

/// Create a document, optionally from a template (`{{date}}` is filled in),
/// optionally as a new template itself. Returns the new id.
#[tauri::command(async)]
pub fn create_doc(template: Option<String>, as_template: bool, today: Option<String>, folder: Option<String>) -> Result<String, String> {
    let root = library_dir()?;
    let body = match &template {
        Some(t) => read_text(&doc_path(t)?).map_err(|e| e.to_string())?,
        None => String::new(),
    };
    // The window passes its local date; the fallback is UTC, which can be a
    // day out (in New Zealand it usually is).
    let date = today.filter(|d| d.len() == 10).unwrap_or_else(self::today);
    let body = if as_template { body } else { from_template(&body, &date) };
    // A new document goes in the folder being looked at.
    let folder = folder.unwrap_or_default();
    if !as_template && crate::outside::is_outside(&folder) {
        // In a linked folder, beside what is there (linked.rs).
        let (linked, rel) = crate::linked::folder(&folder)?;
        let name = new_doc_in(&linked.join(&rel), body)?;
        return Ok(crate::linked::id_of(&linked, &if rel.is_empty() { name } else { format!("{rel}/{name}") }));
    }
    let folder = folder.trim_matches('/').to_owned();
    if !valid_folder(&folder) {
        return Err(format!("invalid folder: {folder}"));
    }
    let (dir, prefix) = if as_template {
        (root.join(TEMPLATES), "Templates/".to_owned())
    } else if folder.is_empty() {
        (root, String::new())
    } else {
        (root.join(&folder), format!("{folder}/"))
    };
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(format!("{prefix}{}", new_doc_in(&dir, body)?))
}

/// What a save did: the document's (possibly new) id, or, when its file
/// had changed since the window last saw it, what it holds now.
#[derive(serde::Serialize, Debug, PartialEq)]
pub struct Saved {
    pub id: String,
    /// The file's text when it was neither `base` nor the new text: then
    /// nothing was written, and the window merges this in.
    pub found: Option<String>,
    /// The file the window last saw isn't there any more (renamed, moved or
    /// deleted outside the app): nothing was written.
    pub gone: bool,
}

/// Headings of a document changed their link names (a new number): links
/// to them from other documents follow (links.rs). `names`: old to new.
#[tauri::command(async)]
pub fn heading_links(id: String, names: std::collections::HashMap<String, String>) -> Result<Vec<String>, String> {
    // (A file outside the library has no documents that link to it by id.)
    if crate::outside::is_outside(&id) {
        return Ok(vec![]);
    }
    doc_path(&id)?;
    let root = library_dir()?;
    Ok(crate::links::reanchor_library(&root, &id, &names))
}

/// Save a document and rename its file to match its title. `base` is what
/// the window last knew was in the file.
#[tauri::command(async)]
pub fn save_doc(id: String, content: String, base: Option<String>) -> Result<Saved, String> {
    // A file outside the library: saved where it is, under its own name,
    // with no history (outside.rs).
    if let Some((root, rel)) = crate::outside::is_outside(&id).then(|| crate::linked::doc(&id)).flatten() {
        // In a linked folder: named from its title as a library document
        // is, or every note started there would stay "untitled" (linked.rs).
        let saved = save_doc_now(&root, &rel, content, base.as_deref(), true)?;
        return Ok(Saved { id: crate::linked::id_of(&root, &saved.id), ..saved });
    }
    if crate::outside::is_outside(&id) {
        return crate::outside::save(&crate::outside::path(&id)?, &id, content, base.as_deref());
    }
    // The document open live: its saves are kept (sync.rs `Live`).
    let live = crate::lock(&crate::LIVE).as_ref().is_some_and(|l| l.path == id);
    let text = if live { Some(content.clone()) } else { None };
    let saved = save_doc_in(&library_dir()?, &id, content, base.as_deref())?;
    // A version is due once the library has been quiet: told here as well
    // as by the folder watcher, so history doesn't depend on the watcher
    // having started.
    if saved.found.is_none() && !saved.gone {
        crate::COMMITTER.touch();
    }
    if let (Some(text), None, false) = (text, &saved.found, saved.gone) {
        if let Some(l) = crate::lock(&crate::LIVE).as_mut() {
            l.saved(&id, &saved.id, text.as_bytes());
        }
    }
    Ok(saved)
}

fn save_doc_in(root: &Path, id: &str, content: String, base: Option<&str>) -> Result<Saved, String> {
    // Its title as it was: links written with it are kept working too.
    let titled = read_text(&root.join(id)).ok().and_then(|t| title_of(&t));
    let now = title_of(&content);
    let saved = save_doc_now(root, id, content, base, false)?;
    if saved.found.is_none() && !saved.gone {
        // A new title: links to the document keep working (links.rs), those
        // by its file's name when that changed with it, and those written
        // with the title it had. After the save's lock is let go: each
        // rewrite takes it in turn.
        let titles: crate::links::Titles = titled.filter(|t| now.as_deref() != Some(t.as_str())).map(|t| (t.trim().to_lowercase(), id.to_owned())).into_iter().collect();
        if saved.id != id || !titles.is_empty() {
            crate::links::relink_library_titled(root, &[(id.to_owned(), saved.id.clone())], &titles);
        }
    }
    Ok(saved)
}

/// `theirs`: a file other programs have too, which keeps its line endings and
/// permissions (outside.rs).
fn save_doc_now(root: &Path, id: &str, content: String, base: Option<&str>, theirs: bool) -> Result<Saved, String> {
    if !valid_id(id) {
        return Err(format!("invalid document id: {id}"));
    }
    let old = root.join(id);
    let dir = old.parent().ok_or("bad path")?.to_path_buf();
    let current = old.file_name().and_then(|n| n.to_str()).unwrap_or_default().to_owned();
    let slug = title_of(&content).map(|t| slugify(&t)).unwrap_or_else(|| "untitled".into());
    // Named from its title, as long as the name it has was made from the
    // title it had: a folder of notes from elsewhere (an Obsidian vault)
    // keeps its names.
    // (The title it had: in the file, or in what the window last saw of
    // it, when something else has since written the new title there.)
    let was = read_text(&old).ok().and_then(|t| title_of(&t));
    let seen = base.and_then(title_of);
    let new_name = if named_for_title(&current, was.as_deref()) || (base.is_some() && named_for_title(&current, seen.as_deref())) { free_name(&dir, &slug, Some(&current)) } else { current.clone() };
    let new = dir.join(&new_name);
    let new_id = format!("{}{new_name}", folder_of(id));
    let staged = if theirs { crate::outside::staged_like(&old, &content)? } else { Staged::new(&old, content.as_bytes(), true)? };
    let _one = crate::lock(&DOC_WRITES);
    // Changed since the window saw it (an agent, sync, a text editor): not
    // written over; the window merges what's there with its own.
    // Gone since (renamed, moved or deleted outside the app): not made
    // again under its old name, beside wherever it went; the window asks.
    if base.is_some() && !old.exists() {
        return Ok(Saved { id: id.into(), found: None, gone: true });
    }
    if let (Some(base), Ok(found)) = (base, fs::read(&old)) {
        let same = |text: &str| if theirs { crate::outside::plain(&String::from_utf8_lossy(&found)) == crate::outside::plain(text) } else { found == text.as_bytes() };
        if !same(base) && !same(&content) {
            let text = String::from_utf8_lossy(&found);
            let text = if theirs { crate::outside::plain(&text) } else { text.into_owned() };
            return Ok(Saved { id: id.into(), found: Some(text), gone: false });
        }
    }
    staged.finish()?;
    if new != old {
        fs::rename(&old, &new).map_err(|e| e.to_string())?;
        side_files_moved(root, id, Some(&new_id));
    }
    Ok(Saved { id: new_id, found: None, gone: false })
}

#[tauri::command(async)]
pub fn delete_doc(id: String) -> Result<(), String> {
    doc_path(&id)?; // a valid document id
    trash::put(&library_dir()?, &id)
}

/// A document made and then left without ever being changed: its file is
/// removed, as if it had never been made (not to the trash: there is
/// nothing of anyone's in it). Only while the file still holds `text`,
/// what it was made with: anything written to it since (an agent, sync,
/// another editor) is kept. Whether it was removed.
#[tauri::command(async)]
pub fn discard_new_doc(id: String, text: String) -> Result<bool, String> {
    if let Some((root, rel)) = crate::outside::is_outside(&id).then(|| crate::linked::doc(&id)).flatten() {
        return Ok(discard_new_in(&root, &rel, &text));
    }
    doc_path(&id)?; // a valid document id
    Ok(discard_new_in(&library_dir()?, &id, &text))
}

fn discard_new_in(root: &Path, id: &str, text: &str) -> bool {
    let path = root.join(id);
    let _one = crate::lock(&DOC_WRITES);
    if !read_text(&path).is_ok_and(|found| found == text) || fs::remove_file(&path).is_err() {
        return false;
    }
    side_files_moved(root, id, None);
    true
}

#[tauri::command(async)]
#[specta::specta]
pub fn list_trash() -> Result<Vec<trash::Item>, String> {
    Ok(trash::list(&library_dir()?))
}

#[tauri::command(async)]
pub fn restore_trash(name: String) -> Result<String, String> {
    trash::restore(&library_dir()?, &name)
}

/// Delete one item for good.
#[tauri::command(async)]
pub fn purge_trash(name: String) -> Result<(), String> {
    trash::purge(&library_dir()?, &name)
}

#[tauri::command(async)]
pub fn empty_trash() -> Result<(), String> {
    trash::empty(&library_dir()?)
}

#[cfg(test)]
mod discard_tests {
    use super::*;

    #[test]
    fn a_new_document_left_unchanged_is_removed_and_a_changed_one_is_kept() {
        let dir = std::env::temp_dir().join(format!("simplesaurus-discard-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let root = dir.as_path();
        fs::write(root.join("untitled.md"), "").unwrap();
        assert!(discard_new_in(root, "untitled.md", ""));
        assert!(!root.join("untitled.md").exists());

        // Written to since it was made (by an agent, say): kept.
        fs::write(root.join("plan.md"), "# Plan\n\nA line from elsewhere.\n").unwrap();
        assert!(!discard_new_in(root, "plan.md", "# Plan\n"));
        assert!(root.join("plan.md").exists());

        // Already gone: nothing to remove.
        assert!(!discard_new_in(root, "gone.md", ""));
        let _ = fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
mod folder_tests {
    use super::*;

    #[test]
    fn ids_stay_inside_the_library() {
        for ok in ["a.md", "2026/jan/a.md", "Templates/t.md", "Work notes/a.md"] {
            assert!(valid_id(ok), "{ok}");
        }
        for bad in ["../a.md", "2026/../../a.md", ".trash/a.md", "a/.hidden/b.md", "/etc/a.md", "a//b.md", "Templates/x/t.md", "a\\b.md", "a.txt"] {
            assert!(!valid_id(bad), "{bad}");
        }
        assert!(valid_folder("") && valid_folder("2026/jan"));
        assert!(!valid_folder("Templates") && !valid_folder("..") && !valid_folder("a/../b") && !valid_folder(" a"));
    }

    #[test]
    fn sibling_ids_keep_their_folder() {
        assert_eq!(folder_of("2026/jan/a.md"), "2026/jan/");
        assert_eq!(folder_of("a.md"), "");
        assert_eq!(folder_of("Templates/t.md"), "Templates/");
    }

    #[test]
    fn documents_and_folders_are_found_at_any_depth() {
        let d = std::env::temp_dir().join(format!("simplesaurus-folders-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        for f in ["2026/jan", "2026/feb", "Empty", ".trash", "Templates"] {
            fs::create_dir_all(d.join(f)).unwrap();
        }
        for f in ["top.md", "2026/year.md", "2026/jan/a.md", ".trash/old.md", "Templates/t.md"] {
            fs::write(d.join(f), "# T\n").unwrap();
        }
        let mut docs = Vec::new();
        collect_docs(&d, "", 0, &mut docs);
        let mut ids: Vec<_> = docs.iter().map(|x| x.id.clone()).collect();
        ids.sort();
        assert_eq!(ids, ["2026/jan/a.md", "2026/year.md", "top.md"]);
        let mut folders = Vec::new();
        collect_folders(&d, "", 0, &mut folders);
        assert_eq!(folders, ["2026", "2026/feb", "2026/jan", "Empty"]);
        fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn a_title_windows_keeps_for_a_device_gets_a_name_every_system_can_hold() {
        for t in ["CON", "nul", "Aux", "LPT9"] {
            let low = t.to_lowercase();
            assert_eq!(slugify(t), format!("{low}-1"));
            assert!(named_for_title(&format!("{low}-1.md"), Some(t)) && named_for_title(&format!("{low}.md"), Some(t)));
        }
        assert_eq!((slugify("console").as_str(), slugify("COM10").as_str()), ("console", "com10"));
    }

    #[test]
    fn a_documents_words_are_counted_outside_links_and_comments() {
        let mut w = words_in("Caching caching Caching <!--hidden-->[linked](https://a.example/address) `inline` tiny");
        w.sort();
        assert_eq!(w, [("Caching".into(), 2), ("caching".into(), 1), ("linked".into(), 1)]);
    }

    fn library(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("simplesaurus-save-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn a_save_never_writes_over_another_document() {
        let d = library("clash");
        fs::write(d.join("plan.md"), "# Plan\n\nThe other one.\n").unwrap();
        fs::write(d.join("notes.md"), "# Notes\n").unwrap();
        // Retitled to a title another document has: a name of its own.
        assert_eq!(save_doc_in(&d, "notes.md", "# Plan\n\nMine.\n".into(), None).unwrap().id, "plan-2.md");
        assert_eq!(fs::read_to_string(d.join("plan.md")).unwrap(), "# Plan\n\nThe other one.\n");
        assert_eq!(fs::read_to_string(d.join("plan-2.md")).unwrap(), "# Plan\n\nMine.\n");
        assert!(!d.join("notes.md").exists());
        // Saved again with the same title: it keeps its own name.
        assert_eq!(save_doc_in(&d, "plan-2.md", "# Plan\n\nMine, more.\n".into(), None).unwrap().id, "plan-2.md");
        assert_eq!(fs::read_to_string(d.join("plan.md")).unwrap(), "# Plan\n\nThe other one.\n");
        assert!(save_doc_in(&d, "../x.md", "# X\n".into(), None).is_err());
        fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn a_save_never_writes_over_a_change_it_has_not_seen() {
        let d = library("unseen");
        let t0 = "# Plan\n\nFirst.\n";
        fs::write(d.join("plan.md"), t0).unwrap();
        // An agent adds a line after the window last read the file.
        fs::write(d.join("plan.md"), "# Plan\n\nFirst.\n\nAn agent's line.\n").unwrap();
        let saved = save_doc_in(&d, "plan.md", "# Plan\n\nFirst. Typed.\n".into(), Some(t0)).unwrap();
        assert_eq!(saved, Saved { id: "plan.md".into(), found: Some("# Plan\n\nFirst.\n\nAn agent's line.\n".into()), gone: false });
        assert_eq!(fs::read_to_string(d.join("plan.md")).unwrap(), "# Plan\n\nFirst.\n\nAn agent's line.\n");
        // Nothing left behind beside it.
        assert_eq!(fs::read_dir(&d).unwrap().count(), 1);
        // Saved over what it saw (or with the same text): written, and a new
        // title still renames it.
        let saved = save_doc_in(&d, "plan.md", "# Plan\n\nFirst.\n\nAn agent's line. Typed.\n".into(), Some("# Plan\n\nFirst.\n\nAn agent's line.\n")).unwrap();
        assert_eq!(saved.found, None);
        assert_eq!(fs::read_to_string(d.join("plan.md")).unwrap(), "# Plan\n\nFirst.\n\nAn agent's line. Typed.\n");
        let text = "# Plans\n\nRetitled.\n";
        fs::write(d.join("plan.md"), text).unwrap();
        assert_eq!(save_doc_in(&d, "plan.md", text.into(), Some("# Plan\n")).unwrap(), Saved { id: "plans.md".into(), found: None, gone: false });
        fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn a_document_gone_from_its_file_is_not_saved_back_under_its_old_name() {
        let d = library("gone");
        fs::write(d.join("plan.md"), "# Plan\n").unwrap();
        // Renamed outside the app (an agent's new title) while open.
        fs::rename(d.join("plan.md"), d.join("goals.md")).unwrap();
        let saved = save_doc_in(&d, "plan.md", "# Plan\n\nTyped.\n".into(), Some("# Plan\n")).unwrap();
        assert_eq!(saved, Saved { id: "plan.md".into(), found: None, gone: true });
        assert!(!d.join("plan.md").exists(), "not made again");
        assert_eq!(fs::read_dir(&d).unwrap().count(), 1, "nothing left beside it");
        // Saved with no file seen (the person chose to keep it here): written.
        assert_eq!(save_doc_in(&d, "plan.md", "# Plan\n\nTyped.\n".into(), None).unwrap().gone, false);
        assert_eq!(fs::read_to_string(d.join("plan.md")).unwrap(), "# Plan\n\nTyped.\n");
        fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn duplicating_a_document_puts_a_retitled_copy_beside_it() {
        let d = library("duplicate-doc");
        let root = d.as_path();
        fs::create_dir_all(root.join("Work")).unwrap();
        fs::write(root.join("Work/plan.md"), "# Plan\n\nText.\n").unwrap();
        let id = duplicate_doc_in(root, "Work/plan.md").unwrap();
        assert!(id.starts_with("Work/") && id != "Work/plan.md", "{id}");
        assert_eq!(fs::read_to_string(root.join(&id)).unwrap(), "# Plan (copy)\n\nText.\n");
        assert_eq!(fs::read_to_string(root.join("Work/plan.md")).unwrap(), "# Plan\n\nText.\n");
        let again = duplicate_doc_in(root, "Work/plan.md").unwrap();
        assert_ne!(again, id);
        assert!(duplicate_doc_in(root, "../x.md").is_err());
        fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn renaming_a_document_changes_its_title_and_file() {
        assert_eq!(retitled("# Old\n\nText\n", "New"), "# New\n\nText\n");
        assert_eq!(retitled("---\na: 1\n---\n```\n# not\n```\n# Old\n", "New"), "---\na: 1\n---\n```\n# not\n```\n# New\n");
        assert_eq!(retitled("Just text\n", "New"), "# New\n\nJust text\n");
        let d = library("rename-doc");
        fs::write(d.join("plan.md"), "# Plan\n\nHere.\n").unwrap();
        assert_eq!(rename_doc_in(&d, "plan.md", "Goals").unwrap(), "goals.md");
        assert_eq!(fs::read_to_string(d.join("goals.md")).unwrap(), "# Goals\n\nHere.\n");
        assert!(rename_doc_in(&d, "goals.md", "  ").is_err());
        fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn moving_or_renaming_never_overwrites() {
        let d = library("move");
        fs::create_dir_all(d.join("Work")).unwrap();
        fs::write(d.join("plan.md"), "# Plan\n\nHere.\n").unwrap();
        fs::write(d.join("Work/plan.md"), "# Plan\n\nThere.\n").unwrap();
        assert_eq!(move_doc_in(&d, "plan.md", "Work").unwrap(), "Work/plan-2.md");
        assert_eq!(fs::read_to_string(d.join("Work/plan.md")).unwrap(), "# Plan\n\nThere.\n");
        assert_eq!(fs::read_to_string(d.join("Work/plan-2.md")).unwrap(), "# Plan\n\nHere.\n");
        // A folder renamed onto one that exists is refused, and nothing moves.
        fs::create_dir_all(d.join("Home")).unwrap();
        assert!(rename_folder_in(&d, "Work", "Home").is_err());
        assert!(d.join("Work/plan.md").exists());
        assert_eq!(rename_folder_in(&d, "Work", "Office").unwrap(), "Office");
        assert!(d.join("Office/plan-2.md").exists());
        fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn a_folder_moves_into_another_with_everything_in_it_and_links_follow() {
        let d = library("move-folder");
        fs::create_dir_all(d.join("Work/drafts")).unwrap();
        fs::create_dir_all(d.join("Archive")).unwrap();
        fs::write(d.join("Work/plan.md"), "# Plan\n\nHere.\n").unwrap();
        fs::write(d.join("Work/drafts/idea.md"), "# Idea\n").unwrap();
        fs::write(d.join("index.md"), "# Index\n\n[The plan](Work/plan.md)\n").unwrap();
        // Into itself, into a folder inside it, into one that isn't there: refused, nothing moves.
        assert!(move_folder_in(&d, "Work", "Work").is_err());
        assert!(move_folder_in(&d, "Work", "Work/drafts").is_err());
        assert!(move_folder_in(&d, "Work", "Nowhere").is_err());
        assert!(move_folder_in(&d, "Nowhere", "Archive").is_err());
        // Not where its folders would be too deep to be found again, nor
        // to the top under the templates' name.
        fs::create_dir_all(d.join("a/b/c/d/e/f/g")).unwrap();
        fs::create_dir_all(d.join("Deep/one/two")).unwrap();
        assert!(move_folder_in(&d, "Deep", "a/b/c/d/e/f").is_err());
        assert!(move_folder_in(&d, "Deep", "a/b/c/d").is_ok());
        fs::create_dir_all(d.join("a/Templates")).unwrap();
        assert!(move_folder_in(&d, "a/Templates", "").is_err());
        // A folder with a sync location of its own never goes inside another.
        fs::create_dir_all(d.join("Mine")).unwrap();
        fs::create_dir_all(d.join("Theirs")).unwrap();
        fs::write(d.join("Mine").join(crate::places::MARK), "abc123\n").unwrap();
        fs::write(d.join("Theirs").join(crate::places::MARK), "def456\n").unwrap();
        assert!(move_folder_in(&d, "Mine", "Theirs").is_err());
        assert!(move_folder_in(&d, "Mine", "a").is_ok());
        fs::remove_dir_all(d.join("a")).unwrap();
        fs::remove_dir_all(d.join("Theirs")).unwrap();
        assert!(d.join("Work/plan.md").exists());
        // Where it already is: itself, and nothing changes.
        assert_eq!(move_folder_in(&d, "Work", "").unwrap(), "Work");
        assert_eq!(move_folder_in(&d, "Work/drafts", "Work").unwrap(), "Work/drafts");
        // Into another folder.
        assert_eq!(move_folder_in(&d, "Work", "Archive").unwrap(), "Archive/Work");
        assert!(d.join("Archive/Work/plan.md").exists());
        assert!(d.join("Archive/Work/drafts/idea.md").exists());
        assert!(!d.join("Work").exists());
        assert!(fs::read_to_string(d.join("index.md")).unwrap().contains("(Archive/Work/plan.md)"));
        // One of the same name there is never joined or overwritten.
        fs::create_dir_all(d.join("drafts")).unwrap();
        assert!(move_folder_in(&d, "Archive/Work/drafts", "").is_err());
        assert!(d.join("Archive/Work/drafts/idea.md").exists());
        // Back out to the library itself.
        assert_eq!(move_folder_in(&d, "Archive/Work", "").unwrap(), "Work");
        assert!(d.join("Work/drafts/idea.md").exists());
        assert!(fs::read_to_string(d.join("index.md")).unwrap().contains("(Work/plan.md)"));
        fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn links_follow_a_move_a_folder_rename_and_a_new_title() {
        let d = library("links");
        let read = |id: &str| fs::read_to_string(d.join(id)).unwrap();
        fs::write(d.join("plan.md"), "# Plan\n\n[Notes](notes.md)\n").unwrap();
        fs::write(d.join("notes.md"), "# Notes\n\n[[plan#Goals]] [the plan](plan.md) `[[plan]]`\n").unwrap();
        // Moved (dragged onto a folder's tab, or Move to…).
        assert_eq!(move_doc_in(&d, "plan.md", "Work").unwrap(), "Work/plan.md");
        assert_eq!(read("notes.md"), "# Notes\n\n[[plan#Goals]] [the plan](Work/plan.md) `[[plan]]`\n");
        assert_eq!(read("Work/plan.md"), "# Plan\n\n[Notes](../notes.md)\n");
        // Its folder renamed.
        assert_eq!(rename_folder_in(&d, "Work", "Office").unwrap(), "Office");
        assert_eq!(read("notes.md"), "# Notes\n\n[[plan#Goals]] [the plan](Office/plan.md) `[[plan]]`\n");
        // A new title renames the file.
        let saved = save_doc_in(&d, "Office/plan.md", "# Project plan\n\n[Notes](../notes.md)\n".into(), None).unwrap();
        assert_eq!(saved.id, "Office/project-plan.md");
        assert_eq!(read("notes.md"), "# Notes\n\n[[project-plan#Goals]] [the plan](Office/project-plan.md) `[[plan]]`\n");
        fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn a_file_named_by_its_owner_keeps_its_name() {
        // (The same cases as the command's: tests/cli.test.ts.)
        assert!(named_for_title("plan.md", Some("Plan")) && named_for_title("plan-2.md", Some("Plan")) && named_for_title("untitled.md", None));
        assert!(!named_for_title("notes-2024.md", Some("Notes")) && !named_for_title("notes-1.md", Some("Notes")));
        assert!(!named_for_title("Meeting Notes.md", Some("Meeting Notes")) && !named_for_title("2026-12-07.md", None) && !named_for_title("plan-final.md", Some("Plan")));
        let d = library("owner-names");
        let root = d.as_path();
        fs::write(root.join("Meeting Notes.md"), "# Meeting Notes\n").unwrap();
        fs::write(root.join("plan.md"), "# Plan\n").unwrap();
        assert_eq!(save_doc_in(root, "Meeting Notes.md", "# Monday\n".into(), None).unwrap().id, "Meeting Notes.md");
        assert_eq!(save_doc_in(root, "plan.md", "# Plan B\n".into(), None).unwrap().id, "plan-b.md");
    }

    #[test]
    fn a_link_written_with_a_title_follows_a_new_title() {
        let d = library("title-links");
        let read = |id: &str| fs::read_to_string(d.join(id)).unwrap();
        fs::write(d.join("the-plan.md"), "# The plan\n").unwrap();
        fs::write(d.join("notes.md"), "# Notes\n\n[[The plan]] and [[the plan#Goals|its goals]].\n").unwrap();
        // Found by title, as written.
        assert!(crate::links::find(&d, "notes.md", "The plan", true).is_some());
        // A new title that renames the file.
        let saved = save_doc_in(&d, "the-plan.md", "# The project plan\n".into(), None).unwrap();
        assert_eq!(saved.id, "the-project-plan.md");
        assert_eq!(read("notes.md"), "# Notes\n\n[[the-project-plan|The plan]] and [[the-project-plan#Goals|its goals]].\n");
        assert!(crate::links::find(&d, "notes.md", "the-project-plan|The plan", true).is_some());
        // And one that doesn't (the same letters, so the same file name).
        fs::write(d.join("notes.md"), "# Notes\n\n[[The project plan]]\n").unwrap();
        let saved = save_doc_in(&d, "the-project-plan.md", "# The Project Plan!\n".into(), None).unwrap();
        assert_eq!(saved.id, "the-project-plan.md");
        assert_eq!(read("notes.md"), "# Notes\n\n[[the-project-plan|The project plan]]\n");
        // A save that changes no title rewrites nothing.
        fs::write(d.join("notes.md"), "# Notes\n\n[[The Project Plan!]]\n").unwrap();
        save_doc_in(&d, "the-project-plan.md", "# The Project Plan!\n\nMore.\n".into(), None).unwrap();
        assert_eq!(read("notes.md"), "# Notes\n\n[[The Project Plan!]]\n");
        // A title another document has too carries no links: a link written
        // with it may be to the other (a new document passes through other
        // documents' titles as its own is typed).
        fs::write(d.join("other.md"), "# Shared\n").unwrap();
        fs::write(d.join("new.md"), "# Shared\n").unwrap();
        fs::write(d.join("notes.md"), "# Notes\n\n[[Shared]]\n").unwrap();
        save_doc_in(&d, "new.md", "# Shared and more\n".into(), None).unwrap();
        assert_eq!(read("notes.md"), "# Notes\n\n[[Shared]]\n");
        fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn the_organisations_folder_is_neither_renamed_nor_deleted_here() {
        let d = library("org-folder");
        crate::history::set_org_folder(&d, Some("Acme")).unwrap();
        fs::create_dir_all(d.join("Acme/notes")).unwrap();
        fs::create_dir_all(d.join("Mine")).unwrap();
        assert!(rename_folder_in(&d, "Acme", "Other").is_err());
        assert!(delete_folder_in(&d, "Acme").is_err());
        assert!(d.join("Acme/notes").is_dir());
        // A folder inside it, or any other, still can be.
        assert_eq!(rename_folder_in(&d, "Acme/notes", "minutes").unwrap(), "Acme/minutes");
        assert_eq!(rename_folder_in(&d, "Mine", "Ours").unwrap(), "Ours");
        assert!(delete_folder_in(&d, "Ours").is_ok());
        fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn side_files_follow_a_document_wherever_it_goes() {
        let d = library("side");
        let map = |id: &str| d.join(".simplesaurus-pages").join(format!("{}.json", id.replace('/', "__")));
        // Clashes waiting and a page map, for a document and one beside it.
        let note = |id: &str| {
            let clash = crate::merge::Clash { base: "b".into(), ours: "o".into(), theirs: "t".into(), merged: id.into() };
            crate::conflicts::record(&d, id, "Sam", vec![clash]).unwrap();
            fs::create_dir_all(d.join(".simplesaurus-pages")).unwrap();
            fs::write(map(id), id).unwrap();
        };
        let has = |id: &str| crate::conflicts::get(&d, id).map(|r| r.path) == Some(id.to_owned()) && map(id).exists();
        let gone = |id: &str| crate::conflicts::get(&d, id).is_none() && !map(id).exists();
        fs::write(d.join("plan.md"), "# Plan\n").unwrap();
        fs::write(d.join("other.md"), "# Other\n").unwrap();
        note("plan.md");
        note("other.md");

        // A new title.
        assert_eq!(save_doc_in(&d, "plan.md", "# Goals\n".into(), Some("# Plan\n")).unwrap().id, "goals.md");
        assert!(has("goals.md") && gone("plan.md"), "after a new title");
        // Into a folder.
        assert_eq!(move_doc_in(&d, "goals.md", "Work").unwrap(), "Work/goals.md");
        assert!(has("Work/goals.md") && gone("goals.md"), "after a move");
        // The folder renamed.
        assert_eq!(rename_folder_in(&d, "Work", "Office").unwrap(), "Office");
        assert!(has("Office/goals.md") && gone("Work/goals.md"), "after the folder's new name");
        // To the trash and back, alone and in its folder.
        crate::trash::put(&d, "Office/goals.md").unwrap();
        assert!(gone("Office/goals.md"));
        assert_eq!(crate::trash::restore(&d, &crate::trash::list(&d)[0].name).unwrap(), "Office/goals.md");
        assert!(has("Office/goals.md"), "after the trash and back");
        crate::trash::put(&d, "Office").unwrap();
        assert!(gone("Office/goals.md"));
        assert_eq!(crate::trash::restore(&d, &crate::trash::list(&d)[0].name).unwrap(), "Office");
        assert!(has("Office/goals.md"), "after its folder went to the trash and back");
        // Deleted for good: they go too. The other document's stay throughout.
        crate::trash::put(&d, "Office").unwrap();
        crate::trash::purge(&d, &crate::trash::list(&d)[0].name).unwrap();
        assert_eq!(crate::conflicts::list(&d).iter().map(|r| r.path.as_str()).collect::<Vec<_>>(), ["other.md"]);
        assert_eq!(fs::read_dir(d.join(".simplesaurus-pages")).unwrap().count(), 1);
        assert!(has("other.md"));
        fs::remove_dir_all(&d).unwrap();
    }
}

#[cfg(test)]
mod template_tests {
    use super::*;

    fn dir(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("simplesaurus-templates-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        d
    }

    #[test]
    fn a_new_library_gets_every_template() {
        let d = dir("new");
        update_templates(&d).unwrap();
        for (name, body) in STARTER_TEMPLATES {
            assert_eq!(fs::read_to_string(d.join(name)).unwrap(), *body);
        }
        fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn old_libraries_are_upgraded_keeping_edits_and_removals() {
        let d = dir("old");
        fs::create_dir_all(&d).unwrap();
        // The old set: one edited, one removed, the rest untouched.
        for (name, old, _) in OLD_TEMPLATES {
            fs::write(d.join(name), old).unwrap();
        }
        fs::write(d.join("meeting-notes.md"), "# My own meeting notes\n").unwrap();
        fs::remove_file(d.join("status-report.md")).unwrap();
        update_templates(&d).unwrap();
        assert_eq!(fs::read_to_string(d.join("meeting-notes.md")).unwrap(), "# My own meeting notes\n");
        assert!(!d.join("status-report.md").exists(), "a removed template stays removed");
        assert!(!d.join("code-review.md").exists(), "renamed: the unedited old copy goes");
        assert!(d.join("review.md").exists() && d.join("essay.md").exists());
        let spike = STARTER_TEMPLATES.iter().find(|(n, _)| *n == "spike-report.md").unwrap().1;
        assert_eq!(fs::read_to_string(d.join("spike-report.md")).unwrap(), spike, "unedited: upgraded");
        // Removing a new template after this sticks too.
        fs::remove_file(d.join("essay.md")).unwrap();
        update_templates(&d).unwrap();
        assert!(!d.join("essay.md").exists());
        fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn every_old_version_left_unedited_becomes_the_current_one() {
        for (i, (name, old, renamed)) in OLD_TEMPLATES.iter().enumerate() {
            let d = dir(&format!("each-old-{i}"));
            fs::create_dir_all(&d).unwrap();
            fs::write(d.join(name), old).unwrap();
            fs::write(d.join(".builtin"), format!("{name}\n")).unwrap();
            update_templates(&d).unwrap();
            let now = fs::read_to_string(d.join(renamed.unwrap_or(name))).unwrap();
            let current = STARTER_TEMPLATES.iter().find(|(n, _)| n == &renamed.unwrap_or(name)).unwrap().1;
            assert_eq!(now, current, "{name}");
            fs::remove_dir_all(&d).unwrap();
        }
    }

    #[test]
    fn documents_from_templates_lose_the_template_line() {
        let out = from_template("# Essay\n\n<!-- simplesaurus:template name=\"Essay\" category=\"Study\" -->\n\n**Date:** {{date}}\n", "2026-11-18");
        assert_eq!(out, "# Essay\n\n**Date:** 2026-11-18\n");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn title_prefers_h1() {
        assert_eq!(title_of("intro\n\n# Spike: Redis\nbody").as_deref(), Some("Spike: Redis"));
        assert_eq!(title_of("## Notes\nx").as_deref(), Some("Notes"));
        assert_eq!(title_of("\n\n"), None);
    }

    #[test]
    fn titles_and_previews_skip_front_matter() {
        let md = "---\ntitle: Not this\n# a comment\ntags: [a]\n---\n\n# Real title\n\nBody text.\n";
        assert_eq!(title_of(md).as_deref(), Some("Real title"));
        assert_eq!(preview_of(md), "Body text.");
        assert_eq!(title_of("---\ntags: [a]\n---\nFirst line\n").as_deref(), Some("First line"));
        // A rule at the top followed by a blank line or a sentence isn't front matter.
        assert_eq!(without_front_matter("---\n\nText\n---\n"), "---\n\nText\n---\n");
        assert_eq!(without_front_matter("---\nJust words\n---\n"), "---\nJust words\n---\n");
        assert_eq!(without_front_matter("---\n---\nx"), "x");
    }

    #[test]
    fn today_is_iso() {
        let t = today();
        assert_eq!(t.len(), 10);
        assert!(t.starts_with("20"));
    }

    #[test]
    fn preview_skips_code_comments_and_footnotes() {
        assert_eq!(preview_of("# T\n\n<br />\n\nWords.\n\n<br />\n"), "Words.");
        let md = "# T\n\nIntro text.\n\n```text\n┌─┐\n```\n\nMore[^a].\n\n[^a]: Source\n\n<!-- simplesaurus:diagram flow 00\nA -> B\n-->\n";
        assert_eq!(preview_of(md), "Intro text. More[^a].");
    }

    #[test]
    fn preview_skips_maths_blocks_and_keeps_inline_maths_as_written() {
        let md = "# T\n\nArea $A = \\pi r^2$ costs $5.\n\n$$\n\\int_0^1 x\\,dx\n$$\n\nAfter.\n\n$$$ is not a block.\n";
        assert_eq!(preview_of(md), "Area $A = \\pi r^2$ costs $5. After. $$$ is not a block.");
    }

    #[test]
    fn titles_and_previews_ignore_suggestions_and_notes() {
        let md = "# Old<!--add:  new-->\n\n\u{200b}<!--note: hmm-->Body<!--/note--> <!--del-->gone<!--/del-->text.";
        assert_eq!(title_of(md).as_deref(), Some("Old"));
        assert_eq!(preview_of(md), "Body gonetext.");
    }

    #[test]
    fn slugs() {
        assert_eq!(slugify("Spike: Redis vs. Valkey!"), "spike-redis-vs-valkey");
        assert_eq!(slugify("🔥🔥"), "untitled");
        // The command (cli/core.ts slugify) is tested with the same titles.
        assert_eq!(slugify("हिन्दी नोट्स"), "हिन-दी-नोट-स");
        assert_eq!(slugify("Ⓐ test"), "ⓐ-test");
    }

    #[test]
    fn rejects_path_escapes() {
        assert!(!valid_id("../x.md"));
        assert!(!valid_id(".trash.md"));
        assert!(!valid_id("notes.txt"));
        assert!(!valid_id("Templates/../x.md"));
        assert!(valid_id("Other/x.md"), "documents can be in folders");
        assert!(valid_id("spike.md"));
        assert!(valid_id("Templates/spike.md"));
    }

    #[test]
    fn writes_at_once_to_one_file_each_land_whole() {
        let d = std::env::temp_dir().join(format!("simplesaurus-together-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        let file = d.join("a.md");
        let texts: Vec<String> = (0..8).map(|i| format!("{i}").repeat(100_000)).collect();
        std::thread::scope(|s| {
            for (i, t) in texts.iter().enumerate() {
                let file = &file;
                s.spawn(move || if i % 2 == 0 { write_atomic(file, t) } else { write_cache(file, t) }.unwrap());
            }
        });
        let got = fs::read_to_string(&file).unwrap();
        assert!(texts.contains(&got), "a mix of writes");
        assert_eq!(fs::read_dir(&d).unwrap().count(), 1, "a hidden file left behind");
        fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn new_folder_names_work_on_every_system() {
        for ok in ["Notes", "2026", "Acme Ltd", "École", "con artist", "console", "v1.2", "COM10"] {
            assert!(portable_name(ok), "{ok}");
        }
        for bad in ["CON", "nul", "Aux.txt", "com1", "LPT9.md", "trail.", "space ", "a:b", "x?", "<y>", "a|b", "q\"", "star*"] {
            assert!(!portable_name(bad), "{bad}");
        }
    }

    #[test]
    fn a_byte_order_mark_does_not_hide_the_title() {
        let d = std::env::temp_dir().join(format!("simplesaurus-bom-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        fs::write(d.join("notes.md"), "\u{feff}# Notes\n\nFrom Notepad.\n").unwrap();
        assert_eq!(read_text(&d.join("notes.md")).unwrap(), "# Notes\n\nFrom Notepad.\n");
        assert_eq!(title_of("\u{feff}# Notes\n\nFrom Notepad.\n").as_deref(), Some("Notes"));
        assert_eq!(without_front_matter("\u{feff}---\ntags: [a]\n---\nBody\n"), "Body\n");
        fs::remove_dir_all(&d).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_private_file_is_readable_by_its_owner_alone() {
        use std::os::unix::fs::PermissionsExt;
        let d = std::env::temp_dir().join(format!("simplesaurus-private-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(d.join("config")).unwrap();
        let file = d.join("config/config.json");
        // Over one written before (readable by everyone), too.
        fs::write(&file, "{}").unwrap();
        fs::set_permissions(&file, fs::Permissions::from_mode(0o644)).unwrap();
        write_private(&file, r#"{"serverKey":"k"}"#).unwrap();
        assert_eq!(fs::metadata(&file).unwrap().permissions().mode() & 0o777, 0o600);
        assert_eq!(fs::metadata(d.join("config")).unwrap().permissions().mode() & 0o777, 0o700);
        assert_eq!(fs::read_to_string(&file).unwrap(), r#"{"serverKey":"k"}"#);
        fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn a_linked_folders_document_keeps_its_line_endings_and_permissions_and_a_librarys_is_as_before() {
        let dir = tempfile::tempdir().unwrap();
        let d = dir.path();
        fs::write(d.join("plan.md"), "# Plan\r\n\r\nOne.\r\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(d.join("plan.md"), fs::Permissions::from_mode(0o600)).unwrap();
        }
        // A new title renames it too.
        let s = save_doc_now(d, "plan.md", "# Goals\n\nOne.\n".into(), Some("# Plan\n\nOne.\n"), true).unwrap();
        assert_eq!((s.id.as_str(), s.found), ("goals.md", None));
        assert_eq!(fs::read_to_string(d.join("goals.md")).unwrap(), "# Goals\r\n\r\nOne.\r\n");
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(d.join("goals.md")).unwrap().permissions().mode() & 0o777, 0o600);
        }
        // A new one has nothing to be like.
        save_doc_now(d, "new.md", "# New\n".into(), None, true).unwrap();
        assert_eq!(fs::read_to_string(d.join("new.md")).unwrap(), "# New\n");
        // The library's own: written as it is given.
        fs::write(d.join("own.md"), "# Own\r\n").unwrap();
        save_doc_now(d, "own.md", "# Own\n\nx\n".into(), Some("# Own\r\n"), false).unwrap();
        assert_eq!(fs::read_to_string(d.join("own.md")).unwrap(), "# Own\n\nx\n");
    }

    #[test]
    fn atomic_writes_replace_the_file_and_leave_nothing_behind() {
        let d = std::env::temp_dir().join(format!("simplesaurus-atomic-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        write_atomic(&d.join("a.md"), "one").unwrap();
        write_atomic(&d.join("a.md"), b"two").unwrap();
        assert_eq!(fs::read_to_string(d.join("a.md")).unwrap(), "two");
        assert_eq!(fs::read_dir(&d).unwrap().count(), 1);
        assert!(write_atomic(&d.join("missing/a.md"), "x").is_err());
        fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn dates_from_seconds() {
        assert_eq!(date_of(0), "1970-01-01");
        assert_eq!(date_of(951_782_400), "2000-02-29");
        assert_eq!(date_of(1_795_046_400), "2026-11-19");
    }
}
