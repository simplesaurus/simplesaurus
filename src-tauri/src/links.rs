//! Links between documents kept working when documents' paths change (a
//! move, a folder renamed, a new title renaming the file), in Obsidian's
//! formats: `[[Name]]`, `[[folder/Name|shown]]`, `[[Name#Heading]]`,
//! `![[Name]]`, and Markdown links `[text](relative/Name.md#Heading)`. The
//! command line's copy is cli/links.ts; both run tests/link-vectors.json.
//! The rules are in MAINTENANCE.md ("Links between documents").

use crate::library::{Staged, DOC_WRITES};
use regex::{Captures, Regex};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::Path;
use std::sync::LazyLock;

// ------------------------------------------------------------- the text

/// Where links may be: the text outside fenced code, code spans and HTML
/// comments (the app's hidden blocks, notes), as byte ranges.
fn open_ranges(text: &str) -> Vec<(usize, usize)> {
    static CLOSE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^ {0,3}(`+|~+)[ \t]*$").unwrap());
    static OPEN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^ {0,3}(`{3,}|~{3,})(.*)$").unwrap());
    let b = text.as_bytes();
    let mut open = Vec::new();
    let mut fence: Option<(u8, usize)> = None;
    let mut comment = false;
    let mut at = 0;
    while at < b.len() {
        let nl = text[at..].find('\n').map(|n| at + n);
        let end = nl.map_or(b.len(), |n| n + 1);
        let line_end = nl.unwrap_or(b.len());
        let line = &text[at..line_end];
        if let Some((ch, len)) = fence {
            if let Some(m) = CLOSE.captures(line) {
                let run = m[1].as_bytes();
                if run[0] == ch && run.len() >= len {
                    fence = None;
                }
            }
            at = end;
            continue;
        }
        if !comment {
            if let Some(m) = OPEN.captures(line) {
                let run = m[1].as_bytes();
                if !(run[0] == b'`' && m[2].contains('`')) {
                    fence = Some((run[0], run.len()));
                    at = end;
                    continue;
                }
            }
        }
        // Within the line: comments (which may run on) and code spans.
        let mut i = at;
        let mut from = at;
        while i < line_end {
            if comment {
                match text[i..line_end].find("-->") {
                    None => i = line_end,
                    Some(c) => {
                        i += c + 3;
                        comment = false;
                        from = i;
                    }
                }
                continue;
            }
            // Bytes, not `text[i..]`: `i` steps a byte at a time, so it can be
            // inside a character wider than one byte ("·", "é").
            if b[i..].starts_with(b"<!--") {
                if i > from {
                    open.push((from, i));
                }
                comment = true;
                i += 4;
                continue;
            }
            if b[i] == b'`' {
                let run = |at: usize| b[at..].iter().take_while(|&&c| c == b'`').count();
                let n = run(i);
                let mut j = i + n;
                let mut close = None;
                while j < line_end {
                    if b[j] == b'`' {
                        let k = run(j);
                        if k == n {
                            close = Some(j);
                            break;
                        }
                        j += k;
                    } else {
                        j += 1;
                    }
                }
                let Some(close) = close else {
                    i += n;
                    continue;
                };
                if i > from {
                    open.push((from, i));
                }
                i = close + n;
                from = i;
                continue;
            }
            i += 1;
        }
        if !comment && line_end > from {
            open.push((from, end));
        }
        at = end;
    }
    open
}

static LINK: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(!?)\[\[([^\[\]|#\n]*)(#[^\[\]|\n]*)?(\|[^\[\]\n]*)?\]\]|(!?)\[([^\[\]\n]*)\]\((?:<([^<>\n]*)>|([^()<>\s]+))((?:[ \t]+"[^"\n]*")?)\)"#).unwrap()
});

// ---------------------------------------------------------- resolving

#[derive(Clone, Copy, PartialEq)]
enum Style {
    Name,
    Root,
    Relative,
}

fn folder_of(id: &str) -> &str {
    id.rsplit_once('/').map_or("", |(f, _)| f)
}

fn without_md(id: &str) -> &str {
    if id.len() >= 3 && id.is_char_boundary(id.len() - 3) && id[id.len() - 3..].eq_ignore_ascii_case(".md") {
        &id[..id.len() - 3]
    } else {
        id
    }
}

fn stem_of(id: &str) -> &str {
    without_md(id.rsplit_once('/').map_or(id, |(_, n)| n))
}

fn has_md(p: &str) -> bool {
    without_md(p).len() != p.len()
}

/// A library's ids, looked up the ways links name documents.
struct Ids {
    by_lower: HashMap<String, String>,
    by_stem: HashMap<String, Vec<String>>,
}

impl Ids {
    fn new<'a>(ids: impl IntoIterator<Item = &'a str>) -> Self {
        let mut me = Ids { by_lower: HashMap::new(), by_stem: HashMap::new() };
        for id in ids {
            me.by_lower.insert(id.to_lowercase(), id.to_owned());
            me.by_stem.entry(stem_of(id).to_lowercase()).or_default().push(id.to_owned());
        }
        me
    }

    /// By file name anywhere: the only one, else the only one in `folder`.
    fn name(&self, stem: &str, folder: &str) -> Option<String> {
        let all = self.by_stem.get(&stem.to_lowercase())?;
        if all.len() == 1 {
            return Some(all[0].clone());
        }
        let folder = folder.to_lowercase();
        let here: Vec<_> = all.iter().filter(|id| folder_of(id).to_lowercase() == folder).collect();
        (here.len() == 1).then(|| here[0].clone())
    }

    /// By its path from the library's folder (without .md).
    fn root(&self, p: &str) -> Option<String> {
        self.by_lower.get(&format!("{p}.md").to_lowercase()).cloned()
    }

    /// By the end of its path ("b/plan" finds "a/b/plan"), when only one ends so.
    fn suffix(&self, p: &str) -> Option<String> {
        let end = format!("/{p}.md").to_lowercase();
        let found: Vec<_> = self.by_lower.values().filter(|id| id.to_lowercase().ends_with(&end)).collect();
        (found.len() == 1).then(|| found[0].clone())
    }

    /// By a path relative to `folder`.
    fn relative(&self, folder: &str, p: &str) -> Option<String> {
        self.root(&join_path(folder, p)?)
    }
}

/// `p` taken from `folder`, ".." and "." resolved; None if it leaves the library.
fn join_path(folder: &str, p: &str) -> Option<String> {
    let mut parts: Vec<&str> = if folder.is_empty() { vec![] } else { folder.split('/').collect() };
    for part in p.split('/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            _ => parts.push(part),
        }
    }
    Some(parts.join("/"))
}

/// `to` relative to `folder`.
fn relative_path(folder: &str, to: &str) -> String {
    let a: Vec<&str> = if folder.is_empty() { vec![] } else { folder.split('/').collect() };
    let b: Vec<&str> = to.split('/').collect();
    let mut i = 0;
    while i < a.len() && i + 1 < b.len() && a[i] == b[i] {
        i += 1;
    }
    let mut out: Vec<&str> = vec![".."; a.len() - i];
    out.extend(&b[i..]);
    out.join("/")
}

/// How a wikilink's target finds its document, and which it finds.
fn wiki_target(t: &str, folder: &str, ids: &Ids) -> (Style, Option<String>) {
    if !t.contains('/') {
        return (Style::Name, ids.name(t, folder));
    }
    if t.starts_with("./") || t.starts_with("../") {
        return (Style::Relative, ids.relative(folder, t));
    }
    (Style::Root, ids.root(t).or_else(|| ids.suffix(t)))
}

/// How a Markdown link's path (decoded, without .md) finds its document.
fn markdown_target(p: &str, folder: &str, ids: &Ids) -> (Style, Option<String>) {
    if let Some(rel) = ids.relative(folder, p) {
        return (Style::Relative, Some(rel));
    }
    if !p.contains('/') {
        return (Style::Name, ids.name(p, folder));
    }
    (Style::Root, ids.root(p))
}

/// The same link found the same way: what it finds now.
fn find_again(style: Style, p: &str, folder: &str, ids: &Ids, wiki: bool) -> Option<String> {
    match style {
        Style::Name => ids.name(p, folder),
        Style::Relative => ids.relative(folder, p),
        Style::Root if wiki => ids.root(p).or_else(|| ids.suffix(p)),
        Style::Root => ids.root(p),
    }
}

/// Percent-decoded, as JavaScript's decodeURIComponent (None where it throws).
fn decode(p: &str) -> Option<String> {
    let b = p.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' {
            let hex = p.get(i + 1..i + 3)?;
            out.push(u8::from_str_radix(hex, 16).ok().filter(|_| hex.bytes().all(|c| c.is_ascii_hexdigit()))?);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// `p` encoded as a link that encoded the characters in `encoded` did.
fn encode(p: &str, encoded: &HashSet<char>) -> String {
    let mut out = String::new();
    for c in p.chars() {
        if matches!(c, ' ' | '%' | '(' | ')' | '<' | '>') || encoded.contains(&c) {
            let mut buf = [0; 4];
            for byte in c.encode_utf8(&mut buf).bytes() {
                out.push_str(&format!("%{byte:02X}"));
            }
        } else {
            out.push(c);
        }
    }
    out
}

/// The characters a link's destination has percent-encoded.
fn encoded_chars(dest: &str) -> HashSet<char> {
    static RUN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?:%[0-9A-Fa-f]{2})+").unwrap());
    RUN.find_iter(dest).filter_map(|m| decode(m.as_str())).flat_map(|d| d.chars().collect::<Vec<_>>()).collect()
}

fn has_scheme(p: &str) -> bool {
    let mut chars = p.chars();
    if !chars.next().is_some_and(|c| c.is_ascii_alphabetic()) {
        return false;
    }
    for c in chars {
        if c == ':' {
            return true;
        }
        if !(c.is_ascii_alphanumeric() || matches!(c, '+' | '.' | '-')) {
            return false;
        }
    }
    false
}

/// Titles that documents had before a change, in lower case, to each one's
/// id then: a wikilink written with a title ("[[The plan]]", which no file
/// is named) is found by it when followed (`find`), and when that title
/// changes it is rewritten by file name, showing what it said, so it goes
/// on finding the document.
pub(crate) type Titles = HashMap<String, String>;

/// `text`, the document that was `doc`, with its links to documents whose
/// ids changed (`moves`: old id -> new id) rewritten, and its own relative
/// links recomputed if it moved itself. `ids`: every document's id before
/// the change. A link that finds the same document afterwards, the same
/// way, is left exactly as it is.
/// `anchors`: headings of one document (its id after the moves) whose link
/// names changed, old to new: "#old" on a link to it becomes "#new".
pub(crate) fn relink_with(text: &str, doc: &str, moves: &HashMap<String, String>, ids: &[String], anchors: Option<(&str, &HashMap<String, String>)>, titles: &Titles) -> String {
    let named = |target: &str, frag: &str| -> Option<String> {
        let (doc, names) = anchors?;
        if target != doc || frag.len() < 2 {
            return None;
        }
        let name = urlencoding::decode(&frag[1..]).map_or_else(|_| frag[1..].to_owned(), |n| n.into_owned());
        names.get(&name.to_lowercase()).map(|to| format!("#{to}"))
    };
    let moved = |id: &str| moves.get(id).cloned().unwrap_or_else(|| id.to_owned());
    let before = Ids::new(ids.iter().map(String::as_str));
    let after_ids: Vec<String> = ids.iter().map(|id| moved(id)).collect();
    let after = Ids::new(after_ids.iter().map(String::as_str));
    let from_before = folder_of(doc).to_owned();
    let doc_after = moved(doc);
    let from_after = folder_of(&doc_after).to_owned();

    // Where the stretch of text being rewritten starts in `text`.
    let base = std::cell::Cell::new(0usize);
    // Whether the link is in a table's row: a "|" added there would end
    // its cell.
    let in_row = |c: &Captures| text[..base.get() + c.get(0).map_or(0, |m| m.start())].rsplit('\n').next().unwrap_or("").trim_start().starts_with('|');
    let rewrite = |c: &Captures| -> String {
        let all = c[0].to_owned();
        let get = |i: usize| c.get(i).map_or("", |m| m.as_str());
        if let Some(raw) = c.get(2) {
            // A wikilink.
            let t = raw.as_str().trim();
            if t.is_empty() || t.get(..4).is_some_and(|f| f.eq_ignore_ascii_case("fig:")) {
                return all;
            }
            let p = without_md(t);
            let (style, was) = wiki_target(p, &from_before, &before);
            let Some(was) = was else {
                // No file has that name: the title a document had, if it changed.
                let Some(old) = titles.get(&p.trim().to_lowercase()).filter(|_| !p.contains('/')) else { return all };
                let target = moved(old);
                let r = relative_path(&from_after, without_md(&target));
                let out = [stem_of(&target).to_owned(), without_md(&target).to_owned()]
                    .into_iter()
                    .find(|w| wiki_target(w, &from_after, &after).1.as_deref() == Some(&target))
                    .unwrap_or(if r.starts_with("../") { r } else { format!("./{r}") });
                // What it said is kept as what it shows (not in a table's
                // row, where the file's name is shown).
                let shown = if !get(4).is_empty() { get(4).to_owned() } else if in_row(c) { String::new() } else { format!("|{t}") };
                return format!("{}[[{out}{}{shown}]]", get(1), get(3));
            };
            let target = moved(&was);
            if find_again(style, p, &from_after, &after, true).as_deref() == Some(&target) {
                return all;
            }
            // Written the way it was (a name, a relative path, a path from
            // the library's folder) where that finds the document from here;
            // where it would find another (a name two documents now share,
            // the nearer one winning), as a relative path, which finds only
            // the one.
            let r = relative_path(&from_after, without_md(&target));
            let relative = if r.starts_with("../") { r } else { format!("./{r}") };
            let ways: Vec<String> = match style {
                Style::Name => vec![stem_of(&target).to_owned(), without_md(&target).to_owned()],
                Style::Relative => vec![relative.clone()],
                Style::Root => vec![without_md(&target).to_owned()],
            };
            let out = ways.into_iter().find(|w| wiki_target(w, &from_after, &after).1.as_deref() == Some(&target)).unwrap_or(relative);
            return format!("{}[[{out}{}{}{}]]", get(1), if has_md(t) { ".md" } else { "" }, get(3), get(4));
        }
        // A Markdown link.
        let angle = c.get(7).map(|m| m.as_str());
        let dest = angle.unwrap_or_else(|| get(8));
        let (raw_path, frag) = dest.find('#').map_or((dest, ""), |h| (&dest[..h], &dest[h..]));
        if raw_path.is_empty() || has_scheme(raw_path) || raw_path.starts_with('/') {
            return all;
        }
        let Some(decoded) = decode(raw_path) else { return all };
        if !has_md(&decoded) {
            return all;
        }
        let p = without_md(&decoded);
        let (style, was) = markdown_target(p, &from_before, &before);
        let Some(was) = was else { return all };
        let target = moved(&was);
        let new_frag = named(&target, frag);
        // Left alone when it finds its document the way it did, and read as
        // a link is read (a path relative to this folder first) it finds it
        // too; then only a heading's changed link name is rewritten.
        // (Without the second check, a path from the library's folder was
        // left as it was when a document had moved to that same path under
        // this folder, and the link then went to that one.)
        let reads = |to: &str| markdown_target(without_md(to), &from_after, &after).1;
        if find_again(style, p, &from_after, &after, false).as_deref() == Some(&target) && reads(&decoded).as_deref() == Some(&target) {
            let Some(f) = new_frag else { return all };
            let written = if angle.is_some() { format!("<{raw_path}{f}>") } else { format!("{raw_path}{f}") };
            return format!("{}[{}]({written}{})", get(5), get(6), get(9));
        }
        let new_frag = new_frag.unwrap_or_else(|| frag.to_owned());
        let frag = new_frag.as_str();
        let r = relative_path(&from_after, &target);
        let relative = if decoded.starts_with("./") && !r.starts_with("../") { format!("./{r}") } else { r };
        // Written the way it was where that finds the document from here,
        // and otherwise as a relative path, which always does.
        let out = if style == Style::Root {
            target.clone()
        } else if style == Style::Name && after.name(stem_of(&target), &from_after).as_deref() == Some(&target) {
            target.rsplit_once('/').map_or(target.as_str(), |(_, n)| n).to_owned()
        } else {
            relative.clone()
        };
        let out = if reads(&out).as_deref() == Some(&target) { out } else { relative };
        let written = match angle {
            Some(_) => format!("<{out}{frag}>"),
            None => format!("{}{frag}", encode(&out, &encoded_chars(raw_path))),
        };
        format!("{}[{}]({written}{})", get(5), get(6), get(9))
    };

    let mut out = String::with_capacity(text.len());
    let mut at = 0;
    for (s, e) in open_ranges(text) {
        out.push_str(&text[at..s]);
        base.set(s);
        out.push_str(&LINK.replace_all(&text[s..e], &rewrite));
        at = e;
    }
    out.push_str(&text[at..]);
    out
}

// ------------------------------------------------------------ the library

/// Every document's id in the library (Templates too; nothing hidden, so not
/// the trash).
fn library_ids(root: &Path, dir: &str, depth: usize, out: &mut Vec<String>) {
    if depth > 8 {
        return;
    }
    let Ok(entries) = fs::read_dir(root.join(dir)) else { return };
    for e in entries.flatten() {
        let Some(name) = e.file_name().to_str().map(str::to_owned) else { continue };
        if name.starts_with('.') {
            continue;
        }
        let id = if dir.is_empty() { name.clone() } else { format!("{dir}/{name}") };
        let Ok(kind) = e.file_type() else { continue };
        if kind.is_dir() {
            library_ids(root, &id, depth + 1, out);
        } else if kind.is_file() && name.ends_with(".md") {
            out.push(id);
        }
    }
}

/// The documents now under `folder` (a folder's path), for a folder renamed.
pub(crate) fn ids_under(root: &Path, folder: &str) -> Vec<String> {
    let mut out = Vec::new();
    library_ids(root, folder, folder.split('/').count(), &mut out);
    out
}

// ---------------------------------------------------------- following

/// What a link leads to: the document, and the heading in it that the link
/// names (as the link has it, without its "#").
#[derive(serde::Serialize, Debug, PartialEq)]
pub struct Found {
    id: String,
    heading: Option<String>,
}

/// The only document among `ids` whose title is `title` (case ignored), or
/// the only one of them in `folder`: as a file name is found (`Ids::name`).
fn by_title(root: &Path, ids: &[String], title: &str, folder: &str) -> Option<String> {
    let want = title.trim().to_lowercase();
    if want.is_empty() {
        return None;
    }
    let titled = |id: &&String| crate::library::read_text(&root.join(id.as_str())).ok().and_then(|t| crate::library::title_of(&t)).is_some_and(|t| t.trim().to_lowercase() == want);
    let all: Vec<&String> = ids.iter().filter(titled).collect();
    if all.len() == 1 {
        return Some(all[0].clone());
    }
    let here: Vec<_> = all.iter().filter(|id| folder_of(id).eq_ignore_ascii_case(folder)).collect();
    (here.len() == 1).then(|| (*here[0]).clone())
}

/// Where a link written in document `from` leads. `link` is what a wikilink
/// has between its brackets ("Name", "folder/Name#Heading|shown") or, with
/// `wiki` false, a Markdown link's destination ("../Name.md#heading"). The
/// document is found as the links are kept by (`wiki_target`,
/// `markdown_target`). A wikilink no file name answers to is then read as a
/// title: a file's name is cut from its title, which is the name a person
/// sees and writes. (When that title changes, the link is rewritten by file
/// name: `Titles`.)
pub(crate) fn find(root: &Path, from: &str, link: &str, wiki: bool) -> Option<Found> {
    let link = if wiki { link.split('|').next().unwrap_or("") } else { link.trim().trim_start_matches('<').trim_end_matches('>') };
    let (path, heading) = link.split_once('#').map_or((link, None), |(p, h)| (p, Some(h)));
    let heading = heading.map(|h| if wiki { h.trim().to_owned() } else { decode(h).unwrap_or_else(|| h.to_owned()) }).filter(|h| !h.is_empty());
    let path = path.trim();
    if path.is_empty() {
        // "[[#Heading]]": a heading of this document.
        return heading.map(|h| Found { id: from.to_owned(), heading: Some(h) });
    }
    let mut all = Vec::new();
    library_ids(root, "", 0, &mut all);
    let ids = Ids::new(all.iter().map(String::as_str));
    let folder = folder_of(from);
    let id = if wiki {
        wiki_target(without_md(path), folder, &ids).1.or_else(|| by_title(root, &all, path, folder))
    } else {
        if has_scheme(path) || path.starts_with('/') || !has_md(path) {
            return None;
        }
        markdown_target(without_md(&decode(path)?), folder, &ids).1
    }?;
    Some(Found { id, heading })
}

/// Where a link in the open document leads (see `find`); null when it
/// finds no document.
#[tauri::command(async)]
pub fn find_link(from: String, link: String, wiki: bool) -> Result<Option<Found>, String> {
    Ok(find(&crate::library::library_dir()?, &from, &link, wiki))
}

/// Whether a document's links may need changing for these moves: it moved,
/// or it mentions a moved document's old or new name (a cheap check, so a
/// title change doesn't parse every document).
fn may_link(text: &str, moved: bool, moves: &HashMap<String, String>, titles: &Titles) -> bool {
    if moved || text.contains('%') {
        return true;
    }
    let t = text.to_lowercase();
    if titles.keys().any(|title| t.contains(title.as_str())) {
        return true;
    }
    moves.iter().flat_map(|(a, b)| [a, b]).any(|id| {
        let s = stem_of(id).to_lowercase();
        t.contains(&s) || t.contains(&s.replace(' ', "%20"))
    })
}

/// Rewrite one document's links, by the rules of saves: the new text is
/// staged first, then renamed into place under `DOC_WRITES` only if the file
/// still holds what was read (else read again, a few times at most), so it
/// never writes over a save or a sync's merge made meanwhile.
fn relink_file(file: &Path, doc: &str, moves: &HashMap<String, String>, ids: &[String], moved: bool, titles: &Titles) -> bool {
    for _ in 0..3 {
        let Ok(text) = fs::read_to_string(file) else { return false };
        if !may_link(&text, moved, moves, titles) {
            return false;
        }
        let next = relink_with(&text, doc, moves, ids, None, titles);
        if next == text {
            return false;
        }
        let Ok(staged) = Staged::new(file, next.as_bytes(), true) else { return false };
        let _one = crate::lock(&DOC_WRITES);
        if fs::read(file).ok().as_deref() == Some(text.as_bytes()) {
            return staged.finish().is_ok();
        }
    }
    false
}

/// After documents' paths changed on disk (`moves`: old id -> new id), keep
/// every link to them working, and the moved documents' own relative links.
/// Documents in the organisation's shared folder are changed only when a
/// moved document is in it (before or after): a private move never changes
/// everyone's text. Never fails what moved them. Returns the ids of the
/// documents rewritten. The window takes a rewritten open document in as an
/// outside change (watch.rs, doc-saves.ts `changedOnDisk`).
pub(crate) fn relink_library(root: &Path, moves: &[(String, String)]) -> Vec<String> {
    relink_library_titled(root, moves, &Titles::new())
}

/// `relink_library`, for moves that changed documents' titles too
/// (`titles`: each title before, in lower case, to its document's id then).
pub(crate) fn relink_library_titled(root: &Path, moves: &[(String, String)], titles: &Titles) -> Vec<String> {
    // Never fails what moved them, a bug here included: a panic would leave
    // the save or move that called this unanswered, and the window waiting
    // for it for ever. It is logged (lib.rs `run`'s panic hook) and the
    // links are left as they were.
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| relink_all(root, moves, titles))).unwrap_or_default()
}

/// `titles` without those some other document has now.
fn sole_titles(root: &Path, now: &[String], before: &[String], titles: &Titles) -> Titles {
    if titles.is_empty() {
        return Titles::new();
    }
    let mut kept = titles.clone();
    for (id, old) in now.iter().zip(before) {
        let Some(t) = crate::library::read_text(&root.join(id)).ok().and_then(|t| crate::library::title_of(&t)) else { continue };
        let t = t.trim().to_lowercase();
        if kept.get(&t).is_some_and(|owner| owner != old) {
            kept.remove(&t);
        }
    }
    kept
}

fn relink_all(root: &Path, moves: &[(String, String)], titles: &Titles) -> Vec<String> {
    let moves: HashMap<String, String> = moves.iter().filter(|(a, b)| a != b).cloned().collect();
    if moves.is_empty() && titles.is_empty() {
        return vec![];
    }
    let mut now = Vec::new();
    library_ids(root, "", 0, &mut now);
    let back: HashMap<&str, &str> = moves.iter().map(|(a, b)| (b.as_str(), a.as_str())).collect();
    let before: Vec<String> = now.iter().map(|id| back.get(id.as_str()).map_or_else(|| id.clone(), |a| (*a).to_owned())).collect();
    // A title another document has is that document's: a link written with
    // it may have been to either, so it is left as written. (A new document
    // passes through other documents' titles as its own is typed.)
    let titles = &sole_titles(root, &now, &before, titles);
    if moves.is_empty() && titles.is_empty() {
        return vec![];
    }
    let org = crate::history::org_folder(root);
    let under = |id: &str, folder: &str| id.starts_with(&format!("{folder}/"));
    let org_moved = org.as_deref().is_some_and(|o| moves.iter().any(|(a, b)| under(a, o) || under(b, o)));
    let mut changed = Vec::new();
    for (id, old) in now.iter().zip(&before) {
        if org.as_deref().is_some_and(|o| under(id, o)) && !org_moved {
            continue;
        }
        if relink_file(&root.join(id), old, &moves, &before, back.contains_key(id.as_str()), titles) {
            changed.push(id.clone());
        }
    }
    changed
}

/// After headings of `doc` changed their link names (`names`: old to new,
/// worked out by the window: headings.ts `anchorChanges`), keep links to
/// them from other documents working: "Doc.md#2-method" becomes
/// "Doc.md#3-method". The organisation's shared documents are changed only
/// when `doc` is one of them. Returns the ids of the documents rewritten.
pub(crate) fn reanchor_library(root: &Path, doc: &str, names: &HashMap<String, String>) -> Vec<String> {
    if names.is_empty() {
        return vec![];
    }
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let mut ids = Vec::new();
        library_ids(root, "", 0, &mut ids);
        let org = crate::history::org_folder(root);
        let under = |id: &str, folder: &str| id.starts_with(&format!("{folder}/"));
        let stem = stem_of(doc).to_lowercase();
        let none = HashMap::new();
        let mut changed = Vec::new();
        for id in &ids {
            if id == doc || org.as_deref().is_some_and(|o| under(id, o) && !under(doc, o)) {
                continue;
            }
            let file = root.join(id);
            for _ in 0..3 {
                let Ok(text) = fs::read_to_string(&file) else { break };
                let t = text.to_lowercase();
                if !t.contains('#') || !(t.contains(&stem) || t.contains(&stem.replace(' ', "%20")) || t.contains('%')) {
                    break;
                }
                let next = relink_with(&text, id, &none, &ids, Some((doc, names)), &Titles::new());
                if next == text {
                    break;
                }
                let Ok(staged) = Staged::new(&file, next.as_bytes(), true) else { break };
                let _one = crate::lock(&DOC_WRITES);
                if fs::read(&file).ok().as_deref() == Some(text.as_bytes()) {
                    if staged.finish().is_ok() {
                        changed.push(id.clone());
                    }
                    break;
                }
            }
        }
        changed
    }))
    .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn a_link_finds_its_document_by_file_name_then_by_title() {
        let root = library(
            "found",
            &[
                ("work/proving-it-works-options-an.md", "# Proving it works: options, and more\n\n## Costs\n"),
                ("work/notes.md", "# Notes\n"),
                ("plan.md", "# The plan\n"),
                ("a/same.md", "# Same\n"),
                ("b/same.md", "# Same\n"),
            ],
        );
        let found = |from: &str, link: &str, wiki: bool| find(&root, from, link, wiki).map(|f| (f.id, f.heading));
        let doc = |id: &str| Some((id.to_owned(), None));
        // By file name, as the links are kept by; then by title.
        assert_eq!(found("work/notes.md", "plan", true), doc("plan.md"));
        assert_eq!(found("work/notes.md", "The Plan", true), doc("plan.md"));
        assert_eq!(found("plan.md", "Proving it works: options, and more", true), doc("work/proving-it-works-options-an.md"));
        assert_eq!(found("plan.md", "Notes#Costs|shown", true), Some(("work/notes.md".into(), Some("Costs".into()))));
        assert_eq!(found("plan.md", "#Costs", true), Some(("plan.md".into(), Some("Costs".into()))));
        // Two of one name or title: the one beside the linking document.
        assert_eq!(found("plan.md", "Same", true), None);
        assert_eq!(found("a/x.md", "Same", true), doc("a/same.md"));
        assert_eq!(found("plan.md", "Nothing here", true), None);
        // A Markdown link: a path to a .md file from the linking document.
        assert_eq!(found("work/notes.md", "../plan.md#the%20end", false), Some(("plan.md".into(), Some("the end".into()))));
        assert_eq!(found("plan.md", "<work/notes.md>", false), doc("work/notes.md"));
        assert_eq!(found("plan.md", "https://example.com/plan.md", false), None);
        assert_eq!(found("plan.md", "picture.png", false), None);
    }

    #[test]
    fn links_to_a_heading_follow_its_new_name() {
        let root = library("anchors", &[
            ("paper.md", "# Paper\n\n## 1 Method\n"),
            ("notes.md", "See [m](paper.md#method), [r](<paper.md#results>), [o](other.md#method) and `[x](paper.md#method)`.\n"),
            ("other.md", "# Other\n\n## Method\n"),
        ]);
        let names: HashMap<String, String> = [("method".to_owned(), "1-method".to_owned()), ("results".to_owned(), "2-results".to_owned())].into();
        assert_eq!(reanchor_library(&root, "paper.md", &names), vec!["notes.md".to_owned()]);
        assert_eq!(fs::read_to_string(root.join("notes.md")).unwrap(), "See [m](paper.md#1-method), [r](<paper.md#2-results>), [o](other.md#method) and `[x](paper.md#method)`.\n");
        assert!(reanchor_library(&root, "paper.md", &names).is_empty());
        let _ = fs::remove_dir_all(&root);
    }

    /// The cases both copies run (tests/link-vectors.json).
    #[test]
    fn links_follow_a_document_to_its_new_path() {
        let file = Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/link-vectors.json");
        let v: serde_json::Value = serde_json::from_str(&fs::read_to_string(file).unwrap()).unwrap();
        for c in v["cases"].as_array().unwrap() {
            let ids: Vec<String> = c["ids"].as_array().unwrap().iter().map(|x| x.as_str().unwrap().to_owned()).collect();
            let moves: HashMap<String, String> = c["moves"].as_object().unwrap().iter().map(|(k, v)| (k.clone(), v.as_str().unwrap().to_owned())).collect();
            let titles: Titles = c["titles"].as_object().map(|t| t.iter().map(|(k, v)| (k.to_lowercase(), v.as_str().unwrap().to_owned())).collect()).unwrap_or_default();
            let got = relink_with(c["text"].as_str().unwrap(), c["doc"].as_str().unwrap(), &moves, &ids, None, &titles);
            assert_eq!(got, c["want"].as_str().unwrap(), "{}", c["name"]);
        }
    }

    fn library(tag: &str, files: &[(&str, &str)]) -> PathBuf {
        let root = std::env::temp_dir().join(format!("simplesaurus-links-{tag}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        for (id, text) in files {
            let f = root.join(id);
            fs::create_dir_all(f.parent().unwrap()).unwrap();
            fs::write(f, text).unwrap();
        }
        root
    }

    #[test]
    fn rewrites_the_documents_that_link_to_a_moved_one() {
        let root = library("moved", &[("work/plan.md", "# Plan\n\n[n](notes.md)\n"), ("notes.md", "[[plan]] [p](plan.md)\n"), ("other.md", "Nothing.\n")]);
        let mut changed = relink_library(&root, &[("plan.md".into(), "work/plan.md".into())]);
        changed.sort();
        assert_eq!(changed, ["notes.md", "work/plan.md"]);
        assert_eq!(fs::read_to_string(root.join("notes.md")).unwrap(), "[[plan]] [p](work/plan.md)\n");
        assert_eq!(fs::read_to_string(root.join("work/plan.md")).unwrap(), "# Plan\n\n[n](../notes.md)\n");
        assert_eq!(fs::read_to_string(root.join("other.md")).unwrap(), "Nothing.\n");
        assert!(fs::read_dir(&root).unwrap().flatten().all(|e| !e.file_name().to_string_lossy().ends_with(".saving")));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn leaves_the_trash_alone_and_the_organisations_folder_unless_the_move_is_in_it() {
        let root = library(
            "org",
            &[("project-plan.md", "# Project plan\n"), ("Templates/t.md", "[[plan]]\n"), (".trash/123-notes.md", "[[plan]]\n"), ("Acme/shared.md", "[[plan]]\n"), (".simplesaurus/org", "Acme")],
        );
        assert_eq!(relink_library(&root, &[("plan.md".into(), "project-plan.md".into())]), ["Templates/t.md"]);
        assert_eq!(fs::read_to_string(root.join("Templates/t.md")).unwrap(), "[[project-plan]]\n");
        assert_eq!(fs::read_to_string(root.join(".trash/123-notes.md")).unwrap(), "[[plan]]\n");
        assert_eq!(fs::read_to_string(root.join("Acme/shared.md")).unwrap(), "[[plan]]\n");
        fs::write(root.join("Acme/shared.md"), "[[Acme/project-plan]]\n").unwrap();
        fs::rename(root.join("project-plan.md"), root.join("Acme/project-plan.md")).unwrap();
        fs::create_dir_all(root.join("Acme/Plans")).unwrap();
        fs::rename(root.join("Acme/project-plan.md"), root.join("Acme/Plans/project-plan.md")).unwrap();
        assert_eq!(relink_library(&root, &[("Acme/project-plan.md".into(), "Acme/Plans/project-plan.md".into())]), ["Acme/shared.md"]);
        assert_eq!(fs::read_to_string(root.join("Acme/shared.md")).unwrap(), "[[Acme/Plans/project-plan]]\n");
        fs::remove_dir_all(root).unwrap();
    }
}
