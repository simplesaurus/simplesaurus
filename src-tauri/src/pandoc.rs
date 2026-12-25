//! Pandoc, when it is on this computer: more kinds of file to import and
//! to export to. Simplesaurus doesn't ship it and works the same without
//! it; Settings → Import & export says what it adds.
//!
//! **Importing** reads files from anywhere, so nothing in one may reach
//! this computer or the network: Pandoc runs with `--sandbox` (no
//! `\input`, no include, no fetching what an iframe names), on a copy
//! alone in a new folder, for at most a minute. (Writing out a file's own
//! images, `--extract-media`, had two holes before 3.1.6, CVE-2023-35936
//! and CVE-2023-38745; neither is open under `--sandbox`: Pandoc's
//! changelog, 3.1.4.)
//!
//! **Exporting** is sandboxed too, where it can be. Before 3.5 the sandbox
//! left out images written in the text as data; and Pandoc as Debian and
//! Ubuntu build it keeps the parts of an EPUB or OpenDocument file on
//! disk, which the sandbox hides from it. There it runs without. So the
//! window makes the text safe first (src/pandoc.ts `forPandoc`): no front
//! matter (which can name files to read), and no image but as data.

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// `--sandbox` came with this version.
const OLDEST: [u32; 3] = [2, 15, 0];
/// The sandbox reads images written as data from this one.
const SANDBOXED_DATA: [u32; 3] = [3, 5, 0];
/// The longest a conversion may take.
const LIMIT: Duration = Duration::from_secs(60);

/// What can be imported: a file's extension, and Pandoc's name for it.
const IMPORTS: &[(&str, &str)] = &[
    ("odt", "odt"),
    ("fodt", "fodt"),
    ("rtf", "rtf"),
    ("epub", "epub"),
    ("tex", "latex"),
    ("latex", "latex"),
    ("typ", "typst"),
    ("rst", "rst"),
    ("org", "org"),
    ("adoc", "asciidoc"),
    ("asciidoc", "asciidoc"),
    ("html", "html"),
    ("htm", "html"),
    ("ipynb", "ipynb"),
    ("textile", "textile"),
    ("mediawiki", "mediawiki"),
    ("dbk", "docbook"),
    ("fb2", "fb2"),
    ("opml", "opml"),
    ("pptx", "pptx"),
];

/// What can be exported to: Pandoc's name, the file's extension, and the
/// name for the Save dialog. The window's list is in src/pandoc.ts.
const EXPORTS: &[(&str, &str, &str)] = &[
    ("epub", "epub", "EPUB book"),
    ("odt", "odt", "OpenDocument text"),
    ("rtf", "rtf", "Rich text"),
    ("latex", "tex", "LaTeX"),
    ("typst", "typ", "Typst"),
    ("rst", "rst", "reStructuredText"),
    ("org", "org", "Org"),
    ("asciidoc", "adoc", "AsciiDoc"),
    ("mediawiki", "wiki", "MediaWiki"),
];

/// Pandoc's Markdown writer, set to what the editor reads: tables with
/// pipes, `$maths$`, footnotes. What none of those can hold (a table with
/// lists in its cells) comes as HTML, which the window turns into Markdown.
const MARKDOWN: &str = "markdown_strict+pipe_tables+footnotes+tex_math_dollars+strikeout+task_lists+backtick_code_blocks+fenced_code_blocks+intraword_underscores+escaped_line_breaks";
/// How the window's Markdown is read for an export.
const SOURCE: &str = "gfm+footnotes+tex_math_dollars-raw_html";
/// Between a file's title and its text, in what an import gives.
const TITLE_ENDS: &str = "%%simplesaurus-title-ends%%";

#[derive(Clone, Debug, PartialEq)]
struct Found {
    program: PathBuf,
    version: String,
    reads: Vec<String>,
    writes: Vec<String>,
}

/// What the window knows of Pandoc here.
#[derive(Serialize, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// Its version, when it is installed.
    version: Option<String>,
    /// Installed, but older than can be run safely.
    too_old: bool,
    /// The extensions it lets Import read, and the formats it lets Export write.
    imports: Vec<&'static str>,
    exports: Vec<&'static str>,
}

/// "3.1.11.1" as numbers to compare.
fn numbers(version: &str) -> [u32; 3] {
    let mut n = version.split('.').map(|p| p.parse().unwrap_or(0));
    [n.next().unwrap_or(0), n.next().unwrap_or(0), n.next().unwrap_or(0)]
}

impl Found {
    fn new_enough(&self) -> bool {
        numbers(&self.version) >= OLDEST
    }
    fn status(&self) -> Status {
        let ok = self.new_enough();
        let has = |list: &[String], f: &str| ok && list.iter().any(|x| x == f);
        Status {
            version: Some(self.version.clone()),
            too_old: !ok,
            imports: IMPORTS.iter().filter(|(_, f)| has(&self.reads, f)).map(|(e, _)| *e).collect(),
            exports: EXPORTS.iter().filter(|(f, ..)| has(&self.writes, f)).map(|(f, ..)| *f).collect(),
        }
    }
}

/// What a program answers to one question.
fn ask(program: &Path, arg: &str) -> Option<String> {
    let out = crate::quiet::quiet(Command::new(program)).arg(arg).stdin(Stdio::null()).output().ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

/// The Pandoc at `program`, if that is what it is.
fn probe(program: &Path) -> Option<Found> {
    let first = ask(program, "--version")?;
    let version = first.lines().next()?.strip_prefix("pandoc")?.trim_start_matches(".exe").trim().to_owned();
    if !version.starts_with(|c: char| c.is_ascii_digit()) {
        return None;
    }
    let list = |arg| ask(program, arg).map(|t| t.lines().map(|l| l.trim().to_owned()).collect()).unwrap_or_default();
    Some(Found { program: program.to_path_buf(), version, reads: list("--list-input-formats"), writes: list("--list-output-formats") })
}

/// Where Pandoc may be, without starting a shell to ask: the PATH, and
/// where its installers put it (an app started from the desktop has a
/// shorter PATH than a terminal, and one already open has the old one).
fn places() -> Vec<PathBuf> {
    let file = if cfg!(windows) { "pandoc.exe" } else { "pandoc" };
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).filter(|d| d.is_absolute()).collect()).unwrap_or_default();
    if cfg!(windows) {
        dirs.extend(["LOCALAPPDATA", "ProgramFiles"].iter().filter_map(std::env::var_os).map(|d| PathBuf::from(d).join("Pandoc")));
    } else {
        dirs.extend(["/usr/local/bin", "/opt/homebrew/bin", "/home/linuxbrew/.linuxbrew/bin"].map(PathBuf::from));
        dirs.extend(dirs::home_dir().map(|h| h.join(".local/bin")));
    }
    dirs.into_iter().map(|d| d.join(file)).filter(|p| p.is_file()).collect()
}

/// Pandoc on this computer, remembered once found. Not found, the usual
/// places are looked in every time (it may be installed while the app is
/// open), and a login shell is asked once, or when `thorough`.
fn found(thorough: bool) -> Option<Found> {
    static LAST: Mutex<(Option<Found>, bool)> = Mutex::new((None, false));
    let mut last = crate::lock(&LAST);
    if !thorough {
        if let Some(f) = last.0.as_ref().filter(|f| f.program.is_file()) {
            return Some(f.clone());
        }
    }
    let mut now = places().iter().find_map(|p| probe(p));
    if now.is_none() && (thorough || !last.1) {
        last.1 = true;
        now = crate::claude::find("pandoc").ok().map(PathBuf::from).filter(|p| p.is_absolute()).and_then(|p| probe(&p));
    }
    last.0 = now.clone();
    now
}

fn ready() -> Result<Found, String> {
    let f = found(false).ok_or("Pandoc isn't installed on this computer.")?;
    if f.new_enough() { Ok(f) } else { Err(format!("Pandoc {} is too old: this needs {}.{} or later.", f.version, OLDEST[0], OLDEST[1])) }
}

/// Pandoc's format for a file that Import reads with it, if it can.
fn format_of(f: &Found, path: &Path) -> Option<&'static str> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    let (_, format) = IMPORTS.iter().find(|(e, _)| *e == ext)?;
    (f.new_enough() && f.reads.iter().any(|r| r == format)).then_some(*format)
}

/// Whether Import can read this file with the Pandoc here.
pub fn reads(path: &Path) -> bool {
    // (Asked of every file in a folder: the extension first, which is quick.)
    let known = path.extension().and_then(|e| e.to_str()).is_some_and(|e| IMPORTS.iter().any(|(x, _)| x.eq_ignore_ascii_case(e)));
    known && found(false).is_some_and(|f| format_of(&f, path).is_some())
}

/// Run Pandoc in the folder `dir` with nothing to read but what is there.
fn run(program: &Path, dir: &Path, args: &[&str], limit: Duration) -> Result<(), String> {
    let said = dir.join("errors.txt");
    let errors = fs::File::create(&said).map_err(|e| e.to_string())?;
    let mut child = crate::quiet::background(Command::new(program))
        .args(args)
        .current_dir(dir)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(errors)
        .spawn()
        .map_err(|e| format!("Couldn't start Pandoc: {e}"))?;
    let started = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if started.elapsed() < limit => std::thread::sleep(Duration::from_millis(20)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("Pandoc took longer than {} seconds, so it was stopped.", limit.as_secs()));
            }
        }
    };
    if status.success() {
        return Ok(());
    }
    let why = fs::read(&said).map(|b| String::from_utf8_lossy(&b).trim().chars().take(300).collect::<String>()).unwrap_or_default();
    Err(if why.is_empty() { "Pandoc couldn't convert it.".into() } else { format!("Pandoc couldn't convert it: {why}") })
}

/// An image that was inside an imported file.
#[derive(Serialize, Debug)]
pub struct Image {
    /// Its address in the text.
    src: String,
    ext: String,
    base64: String,
}

/// An imported file as Markdown (the window finishes it: src/import.ts).
#[derive(Serialize, Debug)]
pub struct Converted {
    title: String,
    text: String,
    images: Vec<Image>,
}

fn images_in(root: &Path, dir: &Path, out: &mut Vec<Image>) {
    use base64::Engine;
    let Ok(entries) = fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let path = e.path();
        // (A link's own kind: one is never followed.)
        let Ok(kind) = e.file_type() else { continue };
        if kind.is_dir() {
            images_in(root, &path, out);
        } else if kind.is_file() {
            let (Ok(rel), Ok(bytes)) = (path.strip_prefix(root), fs::read(&path)) else { continue };
            out.push(Image {
                src: rel.to_string_lossy().replace('\\', "/"),
                ext: path.extension().map(|x| x.to_string_lossy().to_ascii_lowercase()).unwrap_or_default(),
                base64: base64::engine::general_purpose::STANDARD.encode(bytes),
            });
        }
    }
}

fn import_with(f: &Found, name: &str, bytes: &[u8]) -> Result<Converted, String> {
    let format = format_of(f, Path::new(name)).ok_or("Pandoc can't read this kind of file.")?;
    let dir = tempfile::tempdir().map_err(|e| e.to_string())?;
    let at = dir.path();
    fs::write(at.join("input"), bytes).map_err(|e| e.to_string())?;
    fs::write(at.join("template.txt"), format!("$title$\n{TITLE_ENDS}\n$body$\n")).map_err(|e| e.to_string())?;
    let args = ["--sandbox", "--quiet", "-f", format, "-t", MARKDOWN, "--wrap=none", "--markdown-headings=atx", "--standalone", "--template=template.txt", "--extract-media=media", "-o", "output.md", "input"];
    run(&f.program, at, &args, LIMIT)?;
    let all = fs::read_to_string(at.join("output.md")).map_err(|e| format!("Couldn't read what Pandoc made: {e}"))?;
    let all = all.replace("\r\n", "\n");
    let (title, text) = all.split_once(TITLE_ENDS).unwrap_or(("", &all));
    let mut images = Vec::new();
    images_in(at, &at.join("media"), &mut images);
    Ok(Converted { title: title.split_whitespace().collect::<Vec<_>>().join(" "), text: text.trim().to_owned(), images })
}

fn export_with(f: &Found, format: &str, title: &str, markdown: &str) -> Result<Vec<u8>, String> {
    if !EXPORTS.iter().any(|(x, ..)| *x == format) || !f.writes.iter().any(|w| w == format) {
        return Err(format!("This Pandoc can't write {format}."));
    }
    let dir = tempfile::tempdir().map_err(|e| e.to_string())?;
    let at = dir.path();
    fs::write(at.join("input.md"), markdown).map_err(|e| e.to_string())?;
    let name = format!("title={}", title.split_whitespace().collect::<Vec<_>>().join(" "));
    let mut args = vec!["--quiet", "-f", SOURCE, "-t", format, "--standalone", "-o", "output"];
    // The one title a document starts with is the file's title, and the
    // headings under it move up; without one, the file still has a name.
    if one_title(markdown) {
        args.push("--shift-heading-level-by=-1");
    } else {
        args.extend(["--metadata", &name]);
    }
    args.push("input.md");
    let started = Instant::now();
    let tried = (numbers(&f.version) >= SANDBOXED_DATA).then(|| run(&f.program, at, &[&["--sandbox"], &args[..]].concat(), LIMIT));
    match tried {
        Some(Ok(())) => {}
        // (Too slow in the sandbox is too slow out of it.)
        Some(Err(why)) if started.elapsed() >= LIMIT => return Err(why),
        _ => run(&f.program, at, &args, LIMIT)?,
    }
    fs::read(at.join("output")).map_err(|e| format!("Couldn't read what Pandoc made: {e}"))
}

/// Whether the text starts with a level 1 heading and has no other.
fn one_title(markdown: &str) -> bool {
    let mut fence: Option<&str> = None;
    let mut titles = 0;
    for line in markdown.lines() {
        let mark = ["```", "~~~"].into_iter().find(|m| line.trim_start().starts_with(m));
        match (fence, mark) {
            (None, Some(m)) => fence = Some(m),
            (Some(open), Some(m)) if open == m => fence = None,
            (None, None) if line.starts_with("# ") => titles += 1,
            _ => {}
        }
    }
    titles == 1 && markdown.trim_start().starts_with("# ")
}

/// Pandoc on this computer: whether it's there, and what it adds.
/// `again`: look for it afresh (Settings).
#[tauri::command(async)]
pub fn pandoc_status(again: bool) -> Status {
    found(again).map(|f| f.status()).unwrap_or_default()
}

/// A file's bytes (the request's body; its name in the `name` header) as Markdown.
#[tauri::command(async)]
pub fn pandoc_import(request: tauri::ipc::Request<'_>) -> Result<Converted, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("no file".into()) };
    let name = request.headers().get("name").and_then(|v| v.to_str().ok()).and_then(|v| urlencoding::decode(v).ok()).ok_or("no name")?;
    import_with(&ready()?, &name, bytes)
}

/// Convert an export's Markdown to `format`, ask where to save it, and
/// save it there. The path, or None if the person cancelled.
#[tauri::command(async)]
pub fn pandoc_export(app: tauri::AppHandle, name: String, title: String, format: String, markdown: String) -> Result<Option<String>, String> {
    use tauri_plugin_dialog::DialogExt;
    let bytes = export_with(&ready()?, &format, &title, &markdown)?;
    let (_, ext, kind) = EXPORTS.iter().find(|(f, ..)| *f == format).ok_or("unknown format")?;
    let Some(path) = app.dialog().file().set_file_name(format!("{name}.{ext}")).add_filter(*kind, &[*ext]).blocking_save_file() else { return Ok(None) };
    let path = path.into_path().map_err(|e| e.to_string())?;
    fs::write(&path, bytes).map_err(|e| format!("Couldn't save {}: {e}", path.display()))?;
    Ok(Some(path.display().to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn known(version: &str) -> Found {
        let all = |l: Vec<&str>| l.into_iter().map(str::to_owned).collect();
        Found { program: "pandoc".into(), version: version.into(), reads: all(vec!["odt", "latex", "html"]), writes: all(vec!["epub", "latex", "docx"]) }
    }

    #[test]
    fn it_offers_what_this_pandoc_can_do_and_nothing_when_it_is_too_old() {
        let s = known("3.5").status();
        assert_eq!((s.imports, s.exports, s.too_old), (vec!["odt", "tex", "latex", "html", "htm"], vec!["epub", "latex"], false));
        let s = known("2.9.2.1").status();
        assert!(s.too_old && s.imports.is_empty() && s.exports.is_empty());
        assert_eq!(s.version.as_deref(), Some("2.9.2.1"));
    }

    #[test]
    fn versions_are_compared_as_numbers() {
        for (v, ok) in [("1.19.2.4", false), ("2.9.2.1", false), ("2.14.2", false), ("2.15", true), ("2.17.1.1", true), ("3.10", true)] {
            assert_eq!(known(v).new_enough(), ok, "{v}");
        }
        assert!(numbers("3.10") > numbers("3.5"));
    }

    #[test]
    fn a_document_with_one_title_at_its_start_gives_it_to_the_file() {
        assert!(one_title("# Report\n\n## Part\n\n```sh\n# a comment\n```\n"));
        assert!(!one_title("# One\n\n# Two\n"));
        assert!(!one_title("Words.\n\n# Late\n"));
    }

    /// A stand-in that writes down how it was run and answers as Pandoc
    /// would: what is asked of the real one, without needing it here.
    #[cfg(unix)]
    fn stand_in(dir: &Path, body: &str) -> PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let p = dir.join("pandoc");
        let script = format!("#!/bin/sh\ncase \"$1\" in --version) echo 'pandoc 3.5'; exit;; --list-input-formats) printf 'odt\\nlatex\\n'; exit;; --list-output-formats) printf 'epub\\nlatex\\n'; exit;; esac\n{body}\n");
        fs::write(&p, script).unwrap();
        fs::set_permissions(&p, fs::Permissions::from_mode(0o755)).unwrap();
        // A test starting a program at this moment may hold the file open for
        // writing (it got every open file), and then it can't be run yet.
        while Command::new(&p).arg("--version").output().is_err_and(|e| e.kind() == std::io::ErrorKind::ExecutableFileBusy) {
            std::thread::sleep(Duration::from_millis(5));
        }
        p
    }

    #[cfg(unix)]
    #[test]
    fn a_file_is_imported_in_the_sandbox_with_its_title_text_and_images() {
        let dir = tempfile::tempdir().unwrap();
        let args = dir.path().join("args");
        let p = stand_in(dir.path(), &format!("echo \"$@\" > '{}'\nmkdir -p media/Pictures; printf PNG > media/Pictures/a.PNG\nprintf 'My\\n title\\n%s\\nText from %s ![](media/Pictures/a.PNG)\\n' '{TITLE_ENDS}' \"$(cat input)\" > output.md", args.display()));
        let f = probe(&p).unwrap();
        assert_eq!(f.version, "3.5");
        let c = import_with(&f, "Notes.ODT", b"file").unwrap();
        assert_eq!((c.title.as_str(), c.text.as_str()), ("My title", "Text from file ![](media/Pictures/a.PNG)"));
        assert_eq!((c.images[0].src.as_str(), c.images[0].ext.as_str(), c.images[0].base64.as_str()), ("media/Pictures/a.PNG", "png", "UE5H"));
        let ran = fs::read_to_string(&args).unwrap();
        assert!(ran.starts_with("--sandbox ") && ran.contains("-f odt") && ran.contains("--extract-media=media"), "{ran}");
        assert!(import_with(&f, "a.exe", b"x").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn an_export_turns_raw_html_off_and_says_what_went_wrong() {
        let dir = tempfile::tempdir().unwrap();
        let p = stand_in(dir.path(), "echo \"$@\" > output; cat input.md >> output");
        let f = probe(&p).unwrap();
        let out = String::from_utf8(export_with(&f, "latex", "T", "# One\n\nText.\n").unwrap()).unwrap();
        assert!(out.contains("-raw_html") && out.contains("-t latex") && out.contains("--shift-heading-level-by=-1") && out.ends_with("Text.\n"), "{out}");
        assert!(String::from_utf8(export_with(&f, "latex", "My notes", "Text.\n").unwrap()).unwrap().contains("--metadata title=My notes"));
        assert!(out.starts_with("--sandbox "), "{out}");
        assert!(export_with(&f, "docx", "T", "x").is_err());
        // One whose sandbox hides its own files, and one whose sandbox drops images, run without.
        let no_box = stand_in(&{ let d = dir.path().join("debian"); fs::create_dir(&d).unwrap(); d }, "[ \"$1\" = --sandbox ] && exit 97; echo \"$@\" > output");
        let debian = probe(&no_box).unwrap();
        assert!(!export_with(&debian, "epub", "T", "x").unwrap().starts_with(b"--sandbox"));
        assert!(!export_with(&Found { version: "3.1.3".into(), ..f.clone() }, "epub", "T", "x").unwrap().starts_with(b"--sandbox"));
        let bad = stand_in(&{ let d = dir.path().join("bad"); fs::create_dir(&d).unwrap(); d }, "echo 'no such thing' >&2; exit 1");
        assert_eq!(export_with(&probe(&bad).unwrap(), "epub", "T", "x").unwrap_err(), "Pandoc couldn't convert it: no such thing");
    }

    #[cfg(unix)]
    #[test]
    fn a_conversion_that_never_ends_is_stopped() {
        let dir = tempfile::tempdir().unwrap();
        let p = stand_in(dir.path(), "exec sleep 30");
        let started = Instant::now();
        assert!(run(&p, dir.path(), &["input"], Duration::from_millis(200)).unwrap_err().contains("stopped"));
        assert!(started.elapsed() < Duration::from_secs(10));
    }

    /// With a real Pandoc here: what the arguments above ask for, it does.
    /// (Passed over where there is none.)
    #[test]
    fn the_pandoc_on_this_computer_converts_both_ways() {
        let Some(f) = places().iter().find_map(|p| probe(p)).filter(Found::new_enough) else {
            return eprintln!("no Pandoc here: not tried");
        };
        let tex = br"\documentclass{article}\title{A title}\begin{document}\maketitle\section{One}Some \emph{text}, $x^2$.\footnote{A note.} \input{/etc/hostname}\end{document}";
        let c = import_with(&f, "a.tex", tex).unwrap();
        assert_eq!(c.title, "A title");
        assert!(c.text.contains("# One") && c.text.contains("$x^2$") && c.text.contains("[^1]: A note."), "{}", c.text);
        if let Ok(host) = fs::read_to_string("/etc/hostname") {
            assert!(host.trim().is_empty() || !c.text.contains(host.trim()), "read a file outside the sandbox");
        }
        let md = "# Report\n\nA claim.[^1]\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n![Dot](data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==)\n\n[^1]: Smith (2024).\n";
        for format in f.status().exports {
            assert!(!export_with(&f, format, "Report", md).unwrap().is_empty(), "{format}");
        }
    }
}
