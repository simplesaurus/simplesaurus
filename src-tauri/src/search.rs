//! Searching the whole text of every document, for the home page's search
//! bar (src/library-search.ts has what can be asked for).
//!
//! What is searched is what a document says (`said`): its front matter,
//! hidden comments, link addresses and Markdown marks are left out, so
//! "bold text" is found in "**bold** text". Capitals, accents and the shape
//! of quotes and dashes don't matter unless asked for.
//!
//! A document's text is got ready once and kept until its file changes
//! (`ready`), so a search keeps up with typing. Dates and folders are the
//! window's to choose by, since it has them already.

use crate::file_cache::FileCache;
use crate::library::{doc_files, library_dir, shown_title, without_front_matter};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::ops::Range;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, LazyLock};
use unicode_normalization::UnicodeNormalization;

#[derive(Deserialize, Clone, Copy, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum How {
    /// Every word, anywhere in the document.
    All,
    Any,
    /// The words as written, next to each other.
    Phrase,
    /// A regular expression.
    Pattern,
}

#[derive(Deserialize, Clone, Copy, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum Place {
    Everywhere,
    Title,
    Text,
}

/// Something a document has in it.
#[derive(Deserialize, Clone, Copy, PartialEq, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum Thing {
    /// Notes and suggested edits.
    Notes,
    /// Tasks not ticked yet.
    Tasks,
    Citations,
    Images,
    Tables,
    Diagrams,
    Code,
}

const THINGS: [Thing; 7] = [Thing::Notes, Thing::Tasks, Thing::Citations, Thing::Images, Thing::Tables, Thing::Diagrams, Thing::Code];

#[derive(Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SearchQuery {
    words: String,
    how: How,
    place: Place,
    /// Words spelled nearly the same count too.
    typos: bool,
    match_case: bool,
    whole_words: bool,
    /// Only documents with all of these in them.
    contains: Vec<Thing>,
    /// Look only in these folders, and what is inside them; everywhere if empty.
    only_in: Vec<String>,
    /// Leave these folders out, and what is inside them.
    not_in: Vec<String>,
    /// Search the files outside the library instead (outside.rs).
    outside: bool,
}

impl SearchQuery {
    /// Is the document `id` in the folders chosen? The nearest choice above
    /// it counts, as in the window and the command (src/search-folders.ts).
    fn looks_in(&self, id: &str) -> bool {
        let mut folder = id;
        while let Some((above, _)) = folder.rsplit_once('/') {
            folder = above;
            if self.not_in.iter().any(|f| f == folder) {
                return false;
            }
            if self.only_in.iter().any(|f| f == folder) {
                return true;
            }
        }
        self.only_in.is_empty()
    }
}

/// A piece of a document's text with what was found in it.
#[derive(Serialize, Debug, specta::Type)]
pub struct Excerpt {
    before: String,
    found: String,
    after: String,
    /// How many times the same words are in the document before this.
    nth: u32,
}

#[derive(Serialize, Debug, specta::Type)]
pub struct Found {
    id: String,
    /// How good a match it is: more is better.
    score: f64,
    /// How many places in the text match.
    count: u32,
    excerpts: Vec<Excerpt>,
}

/// At most this many pieces of text for each document.
const EXCERPTS: usize = 3;

/// The newest search: an older one still under way stops.
static NEWEST: AtomicU64 = AtomicU64::new(0);

/// The documents that match, in no particular order. An error is a regular
/// expression that can't be read, in words.
#[tauri::command(async)]
#[specta::specta]
pub fn search_docs(query: SearchQuery) -> Result<Vec<Found>, String> {
    let mine = NEWEST.fetch_add(1, Ordering::Relaxed) + 1;
    let files = if query.outside { crate::outside::files() } else {
        // The linked folders are searched with the library (linked.rs).
        let mut all = doc_files(&library_dir()?);
        all.extend(crate::linked::files());
        all
    };
    let found = search_files(&files, &query, &|| NEWEST.load(Ordering::Relaxed) != mine);
    READY.tidy(files.len());
    found
}

fn search_files(files: &[(String, PathBuf)], query: &SearchQuery, stop: &(dyn Fn() -> bool + Sync)) -> Result<Vec<Found>, String> {
    let wanted = Wanted::new(query)?;
    // (Chosen before they are shared out, so that each thread has its part.)
    let files: Vec<_> = files.iter().filter(|(id, _)| query.outside || query.looks_in(id)).collect();
    let threads = std::thread::available_parallelism().map_or(2, |n| n.get()).min(8);
    let each = files.len().div_ceil(crate::quiet::leaving_a_core(threads)).max(1);
    Ok(std::thread::scope(|s| {
        let parts: Vec<_> = files
            .chunks(each)
            .map(|part| {
                let wanted = &wanted;
                s.spawn(move || {
                    crate::quiet::give_way();
                    part.iter()
                        .take_while(|_| !stop())
                        .filter_map(|(id, path)| {
                            let doc = ready(path)?;
                            wanted.look_in(id, &doc)
                        })
                        .collect::<Vec<_>>()
                })
            })
            .collect();
        parts.into_iter().flat_map(|p| p.join().unwrap_or_default()).collect()
    }))
}

/// A document as it is searched.
struct Doc {
    title: Side,
    body: Side,
    things: Vec<Thing>,
}

/// A text, and the same without accents or capitals, a character for each;
/// and where each line starts in both.
struct Side {
    text: String,
    plain: String,
    text_lines: Vec<usize>,
    plain_lines: Vec<usize>,
}

impl Side {
    fn new(text: String) -> Self {
        let plain = folded(&text, false);
        Side { text_lines: line_starts(&text, &text), plain_lines: line_starts(&text, &plain), plain, text }
    }
}

impl Doc {
    fn new(title: &str, markdown: &str) -> Self {
        Doc { title: Side::new(title.nfc().collect()), body: Side::new(said(markdown)), things: THINGS.into_iter().filter(|t| has(markdown, *t)).collect() }
    }
}

static READY: LazyLock<FileCache<Doc>> = LazyLock::new(Default::default);

/// The document at `path`, from when it was last searched if its file is
/// the same as it was then (file_cache.rs).
fn ready(path: &Path) -> Option<Arc<Doc>> {
    READY.get(path, |text| Doc::new(&shown_title(text, path), text))
}

// ------------------------------------------------------- what is asked for

/// One thing to look for: a word, a phrase, or a regular expression.
enum Look {
    Words { text: String, words: Vec<Vec<char>> },
    Pattern(Regex),
}

struct Wanted<'a> {
    query: &'a SearchQuery,
    looks: Vec<Look>,
    /// Documents with one of these are left out ("-word").
    without: Vec<Look>,
}

/// A place that matches: which of `looks` it is for, and whether it is
/// what was typed or only spelled nearly the same.
struct Hit {
    at: Range<usize>,
    look: usize,
    exact: bool,
}

impl<'a> Wanted<'a> {
    fn new(query: &'a SearchQuery) -> Result<Self, String> {
        let words = query.words.trim();
        let (mut looks, mut without) = (Vec::new(), Vec::new());
        match query.how {
            _ if words.is_empty() => {}
            How::Pattern => {
                let pattern = if query.whole_words { format!(r"\b(?:{words})\b") } else { words.to_owned() };
                let re = regex::RegexBuilder::new(&pattern).case_insensitive(!query.match_case).multi_line(true).build();
                looks.push(Look::Pattern(re.map_err(|_| "This isn't a regular expression that can be searched for".to_string())?));
            }
            How::Phrase => looks.extend(look_for(words.trim_matches('"'), query.match_case)),
            How::All | How::Any => {
                for (text, not) in parts(words) {
                    if let Some(look) = look_for(&text, query.match_case) {
                        if not { &mut without } else { &mut looks }.push(look);
                    }
                }
            }
        }
        Ok(Wanted { query, looks, without })
    }

    fn look_in(&self, id: &str, doc: &Doc) -> Option<Found> {
        let q = self.query;
        if !q.contains.iter().all(|t| doc.things.contains(t)) {
            return None;
        }
        // With capitals that matter, the text to compare is another one.
        let hay = |side: &'_ Side| if q.match_case { Some(folded(&side.text, true)) } else { None };
        let (title_case, body_case) = (hay(&doc.title), hay(&doc.body));
        let title_hay = title_case.as_deref().unwrap_or(&doc.title.plain);
        let body_hay = body_case.as_deref().unwrap_or(&doc.body.plain);
        let find = |look: &Look, typos: bool| {
            let in_title = if q.place == Place::Text { vec![] } else { look.find_in(&doc.title.text, title_hay, typos, q.whole_words) };
            let in_text = if q.place == Place::Title { vec![] } else { look.find_in(&doc.body.text, body_hay, typos, q.whole_words) };
            (in_title, in_text)
        };
        // (What is left out is left out as written, whatever the spelling.)
        if self.without.iter().any(|l| matches!(find(l, false), (a, b) if !a.is_empty() || !b.is_empty())) {
            return None;
        }

        let mut score = 0.0;
        let mut matched = 0;
        let mut hits: Vec<Hit> = Vec::new();
        for (look, l) in self.looks.iter().enumerate() {
            let (in_title, in_text) = find(l, q.typos);
            if in_title.is_empty() && in_text.is_empty() {
                continue;
            }
            matched += 1;
            score += match in_title.iter().any(|(_, exact)| *exact) {
                true => 10.0,
                false if !in_title.is_empty() => 4.0,
                false => 0.0,
            };
            let exact = in_text.iter().filter(|(_, exact)| *exact).count();
            score += (1.0 + exact as f64).ln() * 2.0 + (1.0 + (in_text.len() - exact) as f64).ln() * 0.5;
            hits.extend(in_text.into_iter().map(|(at, exact)| Hit { at, look, exact }));
        }
        let enough = if q.how == How::Any { matched > 0 || self.looks.is_empty() } else { matched == self.looks.len() };
        if !enough {
            return None;
        }
        hits.sort_by_key(|h| h.at.start);
        let (excerpts, together) = self.excerpts(doc, body_hay, &hits);
        // The words near each other are more likely what was meant.
        score += 3.0 * (matched.saturating_sub(1)).min(together.saturating_sub(1)) as f64;
        Some(Found { id: id.to_owned(), score, count: hits.len() as u32, excerpts })
    }

    /// The lines that say most of what was asked for, in the document's
    /// order, and how many of the looks the best of them has.
    fn excerpts(&self, doc: &Doc, hay: &str, hits: &[Hit]) -> (Vec<Excerpt>, usize) {
        let Side { text, plain, text_lines, plain_lines } = &doc.body;
        // The text the hits are places in, and its lines.
        let (source, starts) = match self.query.how {
            How::Pattern => (text.as_str(), text_lines.clone()),
            _ if self.query.match_case => (hay, line_starts(text, hay)),
            _ => (hay, plain_lines.clone()),
        };
        // Each line with hits: how many looks, how many of them exact, and
        // the hit to show (the first exact one).
        let mut lines: Vec<(usize, Vec<usize>, usize, &Hit)> = Vec::new();
        for h in hits {
            let line = starts.partition_point(|s| *s <= h.at.start).saturating_sub(1);
            match lines.last_mut() {
                Some((same, looks, exact, shown)) if *same == line => {
                    if !looks.contains(&h.look) {
                        looks.push(h.look);
                        *exact += usize::from(h.exact);
                    }
                    if h.exact && !shown.exact {
                        *shown = h;
                    }
                }
                _ => lines.push((line, vec![h.look], usize::from(h.exact), h)),
            }
        }
        let together = lines.iter().map(|l| l.1.len()).max().unwrap_or(0);
        lines.sort_by_key(|(line, looks, exact, _)| (std::cmp::Reverse((looks.len(), *exact)), *line));
        lines.truncate(EXCERPTS);
        lines.sort_by_key(|l| l.0);
        let excerpts = lines
            .iter()
            .map(|(line, _, _, h)| {
                let start = starts[*line];
                let end = starts.get(line + 1).map_or(source.len(), |next| next - 1);
                let chars = |r: Range<usize>| source[r].chars().count();
                // As it is written: a character for each of the source's.
                let written = &text[text_lines[*line]..];
                let (skip, long) = (chars(start..h.at.start), chars(h.at.clone()));
                let found: String = written.chars().skip(skip).take(long).collect();
                let before: String = written.chars().take(skip).collect();
                let after: String = written.chars().skip(skip + long).take(chars(h.at.end.min(end)..end)).collect();
                let same = folded(&found, false);
                let upto = &plain[plain_lines[*line]..];
                let upto = plain_lines[*line] + upto.char_indices().nth(skip).map_or(upto.len(), |(i, _)| i);
                let nth = doc.title.plain.matches(&same).count() + plain[..upto].matches(&same).count();
                Excerpt { before: last_chars(before.trim_start(), 45), found: found.replace('\n', " "), after: first_chars(after.trim_end(), 110), nth: nth as u32 }
            })
            .collect();
        (excerpts, together)
    }
}

/// The words and "quoted phrases" typed, and whether each has a "-" before
/// it, to leave out documents with it.
fn parts(typed: &str) -> Vec<(String, bool)> {
    static PART: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(^|\s)(-?)(?:["“”]([^"“”]+)["“”]?|(\S+))"#).unwrap());
    // One separator at a time, so each part has its own.
    PART.captures_iter(typed)
        .map(|c| (c.get(3).or(c.get(4)).map_or("", |m| m.as_str()).to_owned(), &c[2] == "-"))
        .filter(|(text, _)| text.chars().any(|c| !c.is_whitespace() && !"-\"“”".contains(c)))
        .collect()
}

fn look_for(text: &str, match_case: bool) -> Option<Look> {
    let text = folded(&text.split_whitespace().collect::<Vec<_>>().join(" ").nfc().collect::<String>(), match_case);
    let words = words_of(&text).map(|r| text[r].chars().collect()).collect();
    (!text.is_empty()).then_some(Look::Words { text, words })
}

// --------------------------------------------------------------- matching

/// Text to compare: a character for each of `text`'s, without its accent,
/// with straight quotes and plain dashes, and in lower case unless capitals
/// matter. (As `fold` in src/find-replace.ts.)
fn folded(text: &str, match_case: bool) -> String {
    text.chars()
        .map(|c| {
            let c = match c {
                _ if c.is_ascii() && !c.is_whitespace() => c,
                '‘' | '’' | '‚' | '‛' | '′' => '\'',
                '“' | '”' | '„' | '‟' | '″' => '"',
                '‐' | '‑' | '‒' | '–' | '—' | '―' => '-',
                _ if c.is_whitespace() => ' ',
                _ => std::iter::once(c).nfd().next().unwrap_or(c),
            };
            if match_case { c } else { c.to_lowercase().next().unwrap_or(c) }
        })
        .collect()
}

/// Where each line of `text` starts in `folded`, which has a character for
/// each of its (and spaces for its line breaks).
fn line_starts(text: &str, folded: &str) -> Vec<usize> {
    let mut at = 0;
    let mut out = vec![0];
    for (c, f) in text.chars().zip(folded.chars()) {
        at += f.len_utf8();
        if c == '\n' {
            out.push(at);
        }
    }
    out
}

/// Each run of letters and digits.
fn words_of(text: &str) -> impl Iterator<Item = Range<usize>> + '_ {
    let mut chars = text.char_indices().peekable();
    std::iter::from_fn(move || {
        let start = loop {
            let (i, c) = chars.next()?;
            if c.is_alphanumeric() {
                break i;
            }
        };
        while chars.next_if(|(_, c)| c.is_alphanumeric()).is_some() {}
        Some(start..chars.peek().map_or(text.len(), |(i, _)| *i))
    })
}

impl Look {
    /// Where it is, in order; and for each place whether it is as typed.
    /// `body` is the text as written and `hay` the same, folded.
    fn find_in(&self, body: &str, hay: &str, typos: bool, whole: bool) -> Vec<(Range<usize>, bool)> {
        let (text, words) = match self {
            Look::Pattern(re) => return re.find_iter(body).filter(|m| !m.is_empty()).map(|m| (m.range(), true)).collect(),
            Look::Words { text, words } => (text, words),
        };
        let in_word = |c: Option<char>| c.is_some_and(|c| c.is_alphanumeric() || c == '_');
        let mut out: Vec<(Range<usize>, bool)> = hay
            .match_indices(text.as_str())
            .map(|(i, m)| (i..i + m.len(), true))
            .filter(|(r, _)| !whole || !(in_word(hay[..r.start].chars().next_back()) || in_word(hay[r.end..].chars().next())))
            .collect();
        if typos && words.iter().any(|w| allowed(w.len()) > 0) {
            let theirs: Vec<Range<usize>> = words_of(hay).collect();
            // (A word in the text is compared once, however often it's used.)
            let mut known: HashMap<(usize, &str), bool> = HashMap::new();
            let mut near = |i: usize, w: &Range<usize>| {
                let word = &hay[w.clone()];
                *known.entry((i, word)).or_insert_with(|| nearly(&words[i], word, !whole))
            };
            let exact = out.len();
            for run in theirs.windows(words.len()) {
                if run.iter().enumerate().all(|(i, w)| near(i, w)) {
                    let at = run[0].start..run[run.len() - 1].end;
                    // (Both are in order: the first exact one ending after it starts.)
                    let next = out[..exact].partition_point(|(r, _)| r.end <= at.start);
                    if next == exact || out[next].0.start >= at.end {
                        out.push((at, false));
                    }
                }
            }
            out.sort_by_key(|(r, _)| r.start);
        }
        out
    }
}

/// How many mistakes a word of `n` letters may have. More than Find allows
/// (`allowedEdits` in src/find-replace.ts), as what is typed right is
/// listed first here: "tommorow" is two from "tomorrow".
fn allowed(n: usize) -> usize {
    match n {
        0..4 => 0,
        4..8 => 1,
        8..12 => 2,
        _ => 3,
    }
}

/// Is `word` the typed word, give or take a few mistakes (a letter missing,
/// added, wrong, or two swapped)? `begins`: or does it only begin with it,
/// so that "recieve" finds "received".
fn nearly(typed: &[char], word: &str, begins: bool) -> bool {
    let word: Vec<char> = word.chars().collect();
    let (n, k) = (typed.len(), allowed(typed.len()));
    if k == 0 {
        return word == typed;
    }
    // In a short word one mistake is a quarter of it: the first letter at
    // least is right ("test" isn't "best").
    if word.len() + k < n || word.len() > 64 || (n < 5 && word[0] != typed[0]) {
        return false;
    }
    let begins = begins && n >= 5;
    if !begins && word.len() > n + k {
        return false;
    }
    // Rows are letters of the text's word; columns of the typed one.
    let mut before = vec![0; n + 1];
    let mut last: Vec<usize> = (0..=n).collect();
    for j in 1..=word.len().min(n + k) {
        let mut row = vec![j; n + 1];
        for i in 1..=n {
            let wrong = usize::from(typed[i - 1] != word[j - 1]);
            row[i] = (last[i - 1] + wrong).min(last[i] + 1).min(row[i - 1] + 1);
            if i > 1 && j > 1 && typed[i - 1] == word[j - 2] && typed[i - 2] == word[j - 1] {
                row[i] = row[i].min(before[i - 2] + 1);
            }
        }
        if row[n] <= k && (begins || j == word.len()) {
            return true;
        }
        before = std::mem::replace(&mut last, row);
    }
    false
}

fn first_chars(s: &str, n: usize) -> String {
    let cut: String = s.chars().take(n).collect();
    if cut.len() < s.len() { format!("{}…", cut.trim_end()) } else { cut }
}

fn last_chars(s: &str, n: usize) -> String {
    let len = s.chars().count();
    if len <= n {
        return s.to_owned();
    }
    let cut: String = s.chars().skip(len - n).collect();
    // From the start of a word.
    format!("…{}", cut.split_once(' ').map_or(cut.as_str(), |(_, rest)| rest))
}

// ------------------------------------------------------- what a document says

macro_rules! re {
    ($pattern:expr) => {{
        static RE: LazyLock<Regex> = LazyLock::new(|| Regex::new($pattern).unwrap());
        &*RE
    }};
}

/// A document's words, a line for each of its lines: no front matter,
/// hidden comments, link addresses or Markdown marks, and without its title,
/// which is searched by itself. Code is as written, but for a drawing made
/// by hand (src/diagrams/ink.ts): dots, and the pen's places as numbers.
fn said(markdown: &str) -> String {
    let text = re!(r"(?s)[\u{200b}\u{2060}]?<!--.*?-->").replace_all(without_front_matter(markdown), "");
    let mut out = String::with_capacity(text.len());
    let mut fence: Option<char> = None;
    let mut ink = false;
    let mut titled = false;
    for line in text.lines() {
        let bare = line.trim();
        let mark = bare.chars().next().filter(|c| (*c == '`' || *c == '~') && bare.starts_with(&c.to_string().repeat(3)));
        if mark.is_some() && (fence.is_none() || fence == mark) {
            fence = if fence.is_none() { mark } else { None };
            ink = fence.is_some() && bare.trim_start_matches(['`', '~']).trim() == "drawing";
            continue;
        }
        if ink {
            continue;
        }
        if fence.is_some() {
            // (A diagram's words, without the lines of its boxes.)
            let drawn = |c: char| matches!(c, '\u{2500}'..='\u{25ff}');
            if bare.contains(drawn) {
                let words: Vec<&str> = bare.split(|c: char| c.is_whitespace() || drawn(c)).filter(|w| !w.is_empty()).collect();
                out.push_str(&words.join(" "));
            } else {
                out.push_str(bare);
            }
        } else if !titled && bare.starts_with("# ") {
            titled = true;
            continue;
        } else if !re!(r"^[\s|:-]+$").is_match(bare) {
            let l = re!(r"^(?:>\s?|#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?)+").replace(bare, "");
            // (Most lines have none of these, and looking for them in every
            // line of a library takes longer than the search.)
            let mut l = l.into_owned();
            let mut tidy = |marks: &[char], re: &Regex, to: &str| {
                if l.contains(marks) {
                    l = re.replace_all(&l, to).into_owned();
                }
            };
            tidy(&['['], re!(r"\[\^[^\]\s]+\]:?"), "");
            tidy(&['['], re!(r"!?\[([^\]]*)\]\([^)\s]*(?:\s+[^)]*)?\)"), "$1");
            tidy(&['*', '~', '`'], re!(r"\*\*|~~|`"), "");
            tidy(&['*', '_'], re!(r"(^|[\s(“])[*_](\S(?:[^*_]*\S)?)[*_]"), "$1$2");
            for (i, word) in l.split_whitespace().enumerate() {
                if i > 0 {
                    out.push(' ');
                }
                out.push_str(word);
            }
        }
        out.push('\n');
    }
    out.nfc().collect()
}

/// Does a document have one of these in it?
fn has(markdown: &str, thing: Thing) -> bool {
    // (A task or a table shown in a code block isn't one.)
    let outside_code = || {
        let mut fenced = false;
        markdown.lines().filter(move |l| {
            let fence = l.trim_start().starts_with("```") || l.trim_start().starts_with("~~~");
            fenced ^= fence;
            !fence && !fenced
        })
    };
    let a_line = |re: &Regex| outside_code().any(|l| re.is_match(l));
    let drawn = || re!(r"(?m)^── source ──|<!-- simplesaurus:diagram|^[ \t]*(?:```|~~~)[ \t]*(?:mermaid|diagram)").is_match(markdown);
    match thing {
        // As they are in files (src/review/file-form.ts), and the older form.
        Thing::Notes => a_line(re!(r"^\s*>[ \t]*\*\*(?:Suggested edit|Note on “)|<!--(?:add:|del-->|note:)")),
        Thing::Tasks => a_line(re!(r"^\s*(?:>\s*)*(?:[-*+]|\d+[.)])\s+\[ \]\s")),
        Thing::Citations => a_line(re!(r"\[\^[^\]\s]+\](?:[^:]|$)")),
        Thing::Images => a_line(re!(r"!\[[^\]]*\]\([^)]+\)|!\[\[[^\]]+\]\]")),
        Thing::Tables => a_line(re!(r"^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$")),
        Thing::Diagrams => drawn(),
        Thing::Code => re!(r"(?m)^[ \t]*(?:```|~~~)[ \t]*[A-Za-z]").is_match(markdown),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ask(words: &str) -> SearchQuery {
        SearchQuery { words: words.into(), how: How::All, place: Place::Everywhere, typos: false, match_case: false, whole_words: false, contains: vec![], only_in: vec![], not_in: vec![], outside: false }
    }
    fn look(q: &SearchQuery, text: &str) -> Option<Found> {
        Wanted::new(q).unwrap().look_in("a.md", &Doc::new(&crate::library::title_of(text).unwrap_or_default(), text))
    }
    fn hit(q: &SearchQuery, text: &str) -> bool {
        look(q, text).is_some()
    }

    const DOC: &str = "---\ntags: secret\n---\n# The parcel plan\n\nWe will **receive** the [parcel](https://example.com/hidden) at the café.[^1]\n\nIt’s *due* tomorrow.\n\n<!-- simplesaurus:layout a4 -->\n";

    #[test]
    fn words_are_found_anywhere_in_the_text_whatever_their_accents_and_marks() {
        for words in ["tomorrow", "parcel tomorrow", "CAFE", "it's due", "receive the parcel", "\"receive the parcel\"", "plan"] {
            assert!(hit(&ask(words), DOC), "{words}");
        }
        // Not the front matter, a link's address, hidden blocks or a missing word.
        for words in ["secret", "hidden", "layout", "parcel elephant", "\"parcel the receive\"", "tomorrow -café", "plan -\"the parcel\""] {
            assert!(!hit(&ask(words), DOC), "{words}");
        }
        assert!(hit(&ask("tomorrow -elephant"), DOC));
        assert!(hit(&ask("-elephant"), DOC));
        assert!(hit(&SearchQuery { how: How::Any, ..ask("parcel elephant") }, DOC));
        assert!(!hit(&SearchQuery { how: How::Any, ..ask("lion elephant") }, DOC));
        assert!(!hit(&SearchQuery { how: How::Phrase, ..ask("tomorrow parcel") }, DOC));
    }

    #[test]
    fn the_nearest_folder_chosen_says_whether_a_document_is_looked_in() {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Case {
            only_in: Vec<String>,
            not_in: Vec<String>,
            r#in: Vec<String>,
            out: Vec<String>,
        }
        let cases: Vec<Case> = serde_json::from_str(include_str!("../../tests/search-folders.json")).unwrap();
        for c in cases {
            let q = SearchQuery { only_in: c.only_in, not_in: c.not_in, ..ask("x") };
            for (ids, yes) in [(&c.r#in, true), (&c.out, false)] {
                for id in ids {
                    assert_eq!(q.looks_in(id), yes, "{id}: only {:?}, not {:?}", q.only_in, q.not_in);
                }
            }
        }
    }

    #[test]
    fn a_half_typed_phrase_or_dash_is_not_an_error() {
        for words in ["\"", "-", "\"receive the", "- parcel", "\"\""] {
            assert!(hit(&ask(words), DOC), "{words}");
        }
    }

    #[test]
    fn typos_are_allowed_only_when_asked_for() {
        assert!(!hit(&ask("recieve"), DOC));
        let typos = |w: &str| SearchQuery { typos: true, ..ask(w) };
        for words in ["recieve", "parsel", "tommorow", "parcle plan", "\"recieve the parcel\""] {
            assert!(hit(&typos(words), DOC), "{words}");
        }
        for words in ["elephant", "cat", "dae"] {
            assert!(!hit(&typos(words), DOC), "{words}");
        }
        assert!(nearly(&"recieve".chars().collect::<Vec<_>>(), "received", true));
        assert!(!nearly(&"recieve".chars().collect::<Vec<_>>(), "receiver's", false));
        assert!(!nearly(&"test".chars().collect::<Vec<_>>(), "best", true));
        // What is typed right comes before what is only near it.
        let exact = look(&typos("making"), "# A\n\nmaking\n").unwrap().score;
        assert!(exact > look(&typos("making"), "# A\n\nmasking\n").unwrap().score);
    }

    #[test]
    fn capitals_whole_words_and_places() {
        assert!(!hit(&SearchQuery { match_case: true, ..ask("Parcel") }, DOC));
        assert!(hit(&SearchQuery { match_case: true, ..ask("parcel") }, DOC));
        assert!(hit(&ask("parc"), DOC));
        assert!(!hit(&SearchQuery { whole_words: true, ..ask("parc") }, DOC));
        assert!(!hit(&SearchQuery { place: Place::Title, ..ask("tomorrow") }, DOC));
        assert!(!hit(&SearchQuery { place: Place::Text, ..ask("plan") }, DOC));
        // A title's match is worth more than one in the text.
        assert!(look(&ask("plan"), DOC).unwrap().score > look(&ask("tomorrow"), DOC).unwrap().score);
    }

    #[test]
    fn regular_expressions() {
        let re = |w: &str| SearchQuery { how: How::Pattern, ..ask(w) };
        assert!(hit(&re(r"^we will \w+ the"), DOC));
        assert!(!hit(&re(r"^parcel"), DOC));
        assert!(Wanted::new(&re("(")).is_err());
        assert!(look(&re("x*"), DOC).is_none());
    }

    #[test]
    fn excerpts_show_the_words_as_written_and_which_one_they_are() {
        let f = look(&ask("CAFE"), DOC).unwrap();
        assert_eq!((f.count, f.excerpts.len()), (1, 1));
        let e = &f.excerpts[0];
        assert_eq!((e.before.as_str(), e.found.as_str(), e.after.as_str(), e.nth), ("We will receive the parcel at the ", "café", ".", 0));
        // The title has the word too, so this is the document's second.
        assert_eq!(look(&ask("parcel"), DOC).unwrap().excerpts[0].nth, 1);
        // The line with both words is the one shown first in a long document.
        let long = format!("# T\n\n{}both alpha and beta\n\n{}", "alpha\n\n".repeat(5), "beta\n\n".repeat(5));
        assert!(look(&ask("alpha beta"), &long).unwrap().excerpts.iter().any(|e| e.before.starts_with("both") || e.after.ends_with("beta")));
        // Characters of several bytes before it, and a break in the phrase.
        let f = look(&ask("\"naïve plan\""), "# T\n\nŒuvre – “ﬁn” İstanbul: a naïve\nplan here\n").unwrap();
        assert_eq!(f.excerpts[0].found, "naïve plan");
    }

    #[test]
    fn a_diagrams_words_are_found_without_its_boxes() {
        // One made by hand has no words, only the pen's places.
        let ink = "# T\n\nBefore.\n\n```drawing\n⢀⡜\n── source ──\npen black 5: 1,2 3,4\n```\n\nBlack after.\n";
        assert_eq!(look(&ask("black"), ink).unwrap().excerpts.len(), 1);
        assert!(look(&ask("pen"), ink).is_none());
        let drawing = "# T\n\n```\n┌─────────┐    ┌───────┐\n│ Request │───▶│ Cache │\n└─────────┘    └───────┘\nlet a  = b;\n```\n";
        let e = &look(&ask("cache"), drawing).unwrap().excerpts[0];
        assert_eq!((e.before.as_str(), e.found.as_str(), e.after.as_str()), ("Request ", "Cache", ""));
        assert!(hit(&ask("\"let a  = b\""), "# T\n\n```\nlet a = b;\n```\n"));
    }

    #[test]
    fn what_a_document_contains() {
        let only = |t: Thing, text: &str| hit(&SearchQuery { contains: vec![t], ..ask("") }, text);
        for (thing, yes, no) in [
            (Thing::Tasks, "- [ ] Call Ann\n", "- [x] Call Ann\n\n```md\n- [ ] an example\n```\n"),
            (Thing::Notes, "Fast.\n\n> **Note on “Fast”:** Source?\n", "> **Note:** a quote\n"),
            (Thing::Notes, "Fast.\n\n> **Suggested edit:** delete “Fast.”\n", "Text.\n"),
            (Thing::Citations, "Said.[^1]\n\n[^1]: Ann\n", "[^1]: Ann\n"),
            (Thing::Images, "![A cat](cat.png)\n", "[A cat](cat.md)\n"),
            (Thing::Tables, "| a | b |\n|---|---|\n| 1 | 2 |\n", "---\n\na | b\n"),
            (Thing::Code, "```rust\nfn main() {}\n```\n", "```\nplain\n```\n"),
        ] {
            assert!(only(thing, yes), "{yes}");
            assert!(!only(thing, no), "{no}");
        }
        assert!(!hit(&SearchQuery { contains: vec![Thing::Tasks, Thing::Images], ..ask("") }, "- [ ] One\n"));
    }

    /// How long a search of a real library takes: set SIMPLESAURUS_SEARCH_IN
    /// to its folder (and _FOR to the words), and run with --nocapture.
    #[test]
    #[ignore]
    fn timing() {
        let files = doc_files(std::path::Path::new(&std::env::var("SIMPLESAURUS_SEARCH_IN").unwrap()));
        let words = std::env::var("SIMPLESAURUS_SEARCH_FOR").unwrap_or("the plan".into());
        // (The first search gets the documents ready.)
        for typos in [false, false, true] {
            let q = SearchQuery { typos, ..ask(&words) };
            let t = std::time::Instant::now();
            let found = search_files(&files, &q, &|| false).unwrap();
            println!("{} files, typos {typos}: {} found in {:?}", files.len(), found.len(), t.elapsed());
        }
    }
}
