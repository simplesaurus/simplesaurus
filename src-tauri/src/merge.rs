//! Merging two versions of a document that both changed since a common
//! version (two computers edited it while apart).
//!
//! Line by line, as diff3 does: a change made on one side only is taken;
//! where both sides changed the same lines differently, this side's text
//! stays and the other side's change is offered as a Simplesaurus suggestion,
//! to accept or reject in the app. Nothing is lost, and there are no
//! conflict markers for anyone to untangle.
//!
//! A fenced code block or a hidden comment block (a diagram's source, the
//! app's lists of archived links, attachments, sources' details and not-claims) is merged as
//! one unit, never with suggestions inside it: changed on both sides, this
//! side's stays, except that the app's lists take the lines of both.

use std::sync::LazyLock;

/// Text made safe inside an inline HTML comment, exactly as `enc` in
/// src/review/format.ts.
fn enc(s: &str) -> String {
    static NEWLINES: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"\n+").unwrap());
    let s = s.replace("&#45;", "&amp;#45;").replace("--", "-&#45;");
    let s = s.strip_suffix('-').map_or(s.clone(), |x| format!("{x}&#45;"));
    NEWLINES.replace_all(&s, " ").into_owned()
}

/// The hidden blocks that are lists, one entry a line: merged by taking
/// every line from both sides.
const LISTS: &[&str] = &["<!-- simplesaurus:archive", "<!-- simplesaurus:attachments", "<!-- simplesaurus:not-claims", "<!-- simplesaurus:sources"];

fn fence_marker(trimmed: &str) -> Option<&'static str> {
    ["```", "~~~"].into_iter().find(|f| trimmed.starts_with(f))
}

/// A text's lines, with each fenced code block and each comment block
/// spanning several lines made into one unit.
fn units(text: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut lines = text.lines();
    while let Some(line) = lines.next() {
        let t = line.trim_start();
        let fence = fence_marker(t);
        let comment = t.starts_with("<!--") && !t.contains("-->");
        let mut unit = line.to_owned();
        if fence.is_some() || comment {
            for next in lines.by_ref() {
                unit.push('\n');
                unit.push_str(next);
                let done = match fence {
                    Some(f) => next.trim_start().starts_with(f),
                    None => next.contains("-->"),
                };
                if done {
                    break;
                }
            }
        }
        out.push(unit);
    }
    out
}

fn is_block(unit: &str) -> bool {
    unit.contains('\n')
}

/// Both sides' versions of one of the app's lists: ours, then the lines
/// only theirs has.
fn union(ours: &str, theirs: &str) -> String {
    let body = |b: &str| -> Vec<String> { b.lines().skip(1).filter(|l| l.trim() != "-->").map(str::to_owned).collect() };
    let mut lines = body(ours);
    for l in body(theirs) {
        if !lines.contains(&l) {
            lines.push(l);
        }
    }
    format!("{}\n{}\n-->", ours.lines().next().unwrap_or_default(), lines.join("\n"))
}

/// Longest-common-subsequence matches between `a` and `b`: for each line of
/// `a`, the line of `b` it is matched with.
fn matches(a: &[String], b: &[String]) -> Vec<Option<usize>> {
    // The lines the two start and end with alike are matched as they
    // stand, and only what lies between is compared: the table below is
    // lines by lines, which for two copies of a long document that differ
    // in a few places (an agent's edit, a pause's typing) was hundreds of
    // megabytes and most of a second, on every merge.
    let start = a.iter().zip(b).take_while(|(x, y)| x == y).count();
    let end = a[start..].iter().rev().zip(b[start..].iter().rev()).take_while(|(x, y)| x == y).count();
    let (a_mid, b_mid) = (&a[start..a.len() - end], &b[start..b.len() - end]);
    let mut out: Vec<Option<usize>> = (0..start).map(Some).collect();
    out.extend(between(a_mid, b_mid).into_iter().map(|j| j.map(|j| j + start)));
    out.extend((0..end).map(|k| Some(b.len() - end + k)));
    out
}

/// `matches` for the part two texts don't share at their start and end.
fn between(a: &[String], b: &[String]) -> Vec<Option<usize>> {
    let (n, m) = (a.len(), b.len());
    let mut lcs = vec![vec![0u32; m + 1]; n + 1];
    for i in (0..n).rev() {
        for j in (0..m).rev() {
            lcs[i][j] = if a[i] == b[j] { lcs[i + 1][j + 1] + 1 } else { lcs[i + 1][j].max(lcs[i][j + 1]) };
        }
    }
    let mut out = vec![None; n];
    let (mut i, mut j) = (0, 0);
    while i < n && j < m {
        if a[i] == b[j] {
            out[i] = Some(j);
            i += 1;
            j += 1;
        } else if lcs[i + 1][j] >= lcs[i][j + 1] {
            i += 1;
        } else {
            j += 1;
        }
    }
    out
}

/// The result of a merge, and how many places needed a suggestion.
pub struct Merged {
    pub text: String,
    pub conflicts: usize,
    /// Each place both sides changed (for the conflict editor).
    pub clashes: Vec<Clash>,
}

/// A place both sides changed differently: the text before either change,
/// each side's, and what the merge wrote there (ours, with theirs as
/// suggestions). Line-based, without the trailing newline.
#[derive(serde::Serialize, serde::Deserialize, Clone, Debug, PartialEq)]
pub struct Clash {
    pub base: String,
    pub ours: String,
    pub theirs: String,
    pub merged: String,
}

/// Merge `ours` and `theirs`, both descended from `base`.
pub fn merge3(base: &str, ours: &str, theirs: &str) -> Merged {
    merge_by(base, ours, theirs, suggest)
}

/// The same, with our text alone where both changed the same lines.
pub fn merge3_ours(base: &str, ours: &str, theirs: &str) -> String {
    merge_by(base, ours, theirs, |ours, _| ours.to_vec()).text
}

/// The merge, with `clash` giving the lines where both sides changed the same.
fn merge_by(base: &str, ours: &str, theirs: &str, clash: impl Fn(&[String], &[String]) -> Vec<String>) -> Merged {
    if ours == theirs || theirs == base {
        return Merged { text: ours.to_owned(), conflicts: 0, clashes: vec![] };
    }
    if ours == base {
        return Merged { text: theirs.to_owned(), conflicts: 0, clashes: vec![] };
    }
    let (b, o, t) = (units(base), units(ours), units(theirs));
    let mo = matches(&b, &o);
    let mt = matches(&b, &t);
    let mut out: Vec<String> = Vec::new();
    let mut conflicts = 0;
    let mut clashes = Vec::new();
    let (mut i, mut j, mut k) = (0, 0, 0);
    loop {
        // The next base line both sides kept (in order): a stable point.
        let stable = (i..b.len()).find(|&x| matches!((mo[x], mt[x]), (Some(p), Some(q)) if p >= j && q >= k));
        let (bi, oj, tk) = match stable {
            Some(x) => (x, mo[x].unwrap(), mt[x].unwrap()),
            None => (b.len(), o.len(), t.len()),
        };
        let (bc, oc, tc) = (&b[i..bi], &o[j..oj], &t[k..tk]);
        if oc == bc {
            out.extend_from_slice(tc);
        } else if tc == bc || oc == tc {
            out.extend_from_slice(oc);
        } else {
            conflicts += 1;
            let merged = clash(oc, tc);
            clashes.push(Clash { base: bc.join("\n"), ours: oc.join("\n"), theirs: tc.join("\n"), merged: merged.join("\n") });
            out.extend(merged);
        }
        match stable {
            Some(_) => {
                out.push(b[bi].clone());
                i = bi + 1;
                j = oj + 1;
                k = tk + 1;
            }
            None => break,
        }
    }
    // Lines end as ours do (CRLF on Windows).
    let nl = if ours.contains("\r\n") { "\r\n" } else { "\n" };
    let mut text = out.join("\n").replace('\n', nl);
    if ours.ends_with('\n') {
        text.push_str(nl);
    }
    Merged { text, conflicts, clashes }
}

/// A line's Markdown lead ("## ", "- ", "> ", "1. ") and its text.
fn split_lead(line: &str) -> (&str, &str) {
    let trimmed = line.trim_start();
    let indent = line.len() - trimmed.len();
    let lead = ["###### ", "##### ", "#### ", "### ", "## ", "# ", "- [ ] ", "- [x] ", "- ", "* ", "> "].iter().find(|p| trimmed.starts_with(*p)).map(|p| p.len()).or_else(|| {
        let digits = trimmed.chars().take_while(|c| c.is_ascii_digit()).count();
        (digits > 0 && trimmed[digits..].starts_with(". ")).then_some(digits + 2)
    });
    let end = indent + lead.unwrap_or(0);
    (&line[..end], &line[end..])
}

/// Lines a suggestion can't sit inside: code fences, tables, comments, blank.
fn plain(line: &str) -> bool {
    let t = line.trim();
    !t.is_empty() && fence_marker(t).is_none() && !t.starts_with('|') && !t.starts_with("<!--") && !t.starts_with("    ")
}

/// Where both sides changed the same lines: ours, with theirs offered as
/// suggestions (word by word when the lines pair up).
fn suggest(ours: &[String], theirs: &[String]) -> Vec<String> {
    let pairs = ours.len() == theirs.len() && ours.iter().zip(theirs).all(|(o, t)| plain(o) && plain(t) && split_lead(o).0 == split_lead(t).0);
    if pairs {
        return ours
            .iter()
            .zip(theirs)
            .map(|(o, t)| {
                let (lead, ot) = split_lead(o);
                let tt = split_lead(t).1;
                format!("{lead}{}", word_suggestion(ot, tt))
            })
            .collect();
    }
    // Different shapes: keep ours, then theirs as suggested insertions
    // (each text line its own suggested paragraph).
    let mut out: Vec<String> = ours.to_vec();
    for t in theirs.iter().filter(|t| !t.trim().is_empty()) {
        // A block: one of the app's lists joins ours; any other block ours
        // also has (by its first line) stays as ours is.
        if is_block(t) {
            let head = t.lines().next().unwrap_or_default();
            if let Some(o) = out.iter_mut().find(|o| is_block(o) && o.lines().next() == Some(head)) {
                if LISTS.iter().any(|l| head.trim() == *l) {
                    *o = union(o, t);
                }
                continue;
            }
        }
        if !out.last().is_some_and(|l| l.trim().is_empty()) {
            out.push(String::new());
        }
        if plain(t) {
            let (lead, text) = split_lead(t);
            out.push(format!("{lead}<!--add: {}-->", enc(text)));
        } else {
            out.push(t.clone());
        }
    }
    out
}

/// One line changed both ways: the shared start and end stay, and the
/// middle is suggested from ours to theirs.
fn word_suggestion(ours: &str, theirs: &str) -> String {
    let ow: Vec<&str> = ours.split_inclusive(' ').collect();
    let tw: Vec<&str> = theirs.split_inclusive(' ').collect();
    let pre = ow.iter().zip(&tw).take_while(|(a, b)| a == b).count();
    let max_suf = ow.len().min(tw.len()) - pre;
    let suf = ow.iter().rev().zip(tw.iter().rev()).take(max_suf).take_while(|(a, b)| a == b).count();
    let start: String = ow[..pre].concat();
    let end: String = ow[ow.len() - suf..].concat();
    let o_mid: String = ow[pre..ow.len() - suf].concat();
    let t_mid: String = tw[pre..tw.len() - suf].concat();
    let mut s = start;
    if !o_mid.is_empty() {
        s.push_str(&format!("<!--del-->{o_mid}<!--/del-->"));
    }
    if !t_mid.is_empty() {
        s.push_str(&format!("<!--add: {}-->", enc(&t_mid)));
    }
    s.push_str(&end);
    s
}

#[cfg(test)]
mod tests {
    use super::*;

    const BASE: &str = "# Notes\n\nFirst paragraph.\n\nSecond paragraph.\n\nThird paragraph.\n";

    #[test]
    fn changes_to_different_parts_merge_silently() {
        let ours = BASE.replace("First paragraph.", "First paragraph, edited here.");
        let theirs = BASE.replace("Third paragraph.", "Third paragraph, edited there.");
        let m = merge3(BASE, &ours, &theirs);
        assert_eq!(m.conflicts, 0);
        assert_eq!(m.text, "# Notes\n\nFirst paragraph, edited here.\n\nSecond paragraph.\n\nThird paragraph, edited there.\n");
    }

    #[test]
    fn the_same_line_changed_both_ways_becomes_a_suggestion() {
        let ours = BASE.replace("Second paragraph.", "Second paragraph, our way.");
        let theirs = BASE.replace("Second paragraph.", "Second paragraph, their way.");
        let m = merge3(BASE, &ours, &theirs);
        assert_eq!(m.conflicts, 1);
        assert!(m.text.contains("Second paragraph, <!--del-->our <!--/del--><!--add: their -->way."), "{}", m.text);
    }

    #[test]
    fn headings_and_list_items_keep_their_markers() {
        let base = "## Plan\n\n- Write it\n";
        let m = merge3(base, "## Plan A\n\n- Write it\n", "## Plan B\n\n- Write it\n");
        assert!(m.text.starts_with("## Plan <!--del-->A<!--/del--><!--add: B-->"), "{}", m.text);
    }

    #[test]
    fn different_shapes_keep_ours_and_suggest_theirs() {
        let base = "# T\n\nOne.\n";
        let m = merge3(base, "# T\n\nOne, ours.\n", "# T\n\nOne -- theirs.\n\nAnd a new paragraph.\n");
        assert_eq!(m.conflicts, 1);
        assert!(m.text.contains("One, ours.\n\n<!--add: One -&#45; theirs.-->\n\n<!--add: And a new paragraph.-->"), "{}", m.text);
    }

    #[test]
    fn same_change_on_both_sides_is_not_a_conflict() {
        let ours = BASE.replace("First", "1st");
        assert_eq!(merge3(BASE, &ours, &ours).conflicts, 0);
    }

    #[test]
    fn encoding_matches_the_apps() {
        // Expected values from src/review/format.ts's enc.
        for (s, want) in [("x--", "x-&#45;"), ("a-", "a&#45;"), ("a---", "a-&#45;&#45;"), ("a\n\nb", "a b"), ("&#45;", "&amp;#45;"), ("one -- two\n", "one -&#45; two "), ("a-\n", "a- ")] {
            assert_eq!(enc(s), want, "{s:?}");
        }
    }

    #[test]
    fn code_blocks_get_no_suggestions_inside() {
        for fence in ["```", "~~~"] {
            let base = format!("# T\n\n{fence}rust\nlet a = 1;\n{fence}\n\nEnd.\n");
            let ours = base.replace("let a = 1;", "let a = 2;");
            let theirs = base.replace("let a = 1;", "let a = 3;");
            let m = merge3(&base, &ours, &theirs);
            assert_eq!(m.text, ours, "{fence}: ours stays, whole");
            assert_eq!(m.conflicts, 1);
            assert_eq!(m.clashes[0].theirs, format!("{fence}rust\nlet a = 3;\n{fence}"));
            // Only theirs changed the block; our edit to the prose still merges.
            let m = merge3(&base, &base.replace("End.", "The end."), &theirs);
            assert_eq!(m.text, theirs.replace("End.", "The end."));
            assert_eq!(m.conflicts, 0);
        }
    }

    #[test]
    fn hidden_blocks_stay_whole_and_lists_take_both_sides() {
        let base = "# T\n\nText.\n\n<!-- simplesaurus:diagram flow 00\nA -> B\n-->\n\n<!-- simplesaurus:attachments\n.attachments/a.pdf | A\n-->\n";
        let ours = base.replace("A -> B", "A -> C").replace(".attachments/a.pdf | A", ".attachments/a.pdf | A\n.attachments/o.pdf | Ours");
        let theirs = base.replace("A -> B", "A -> D").replace(".attachments/a.pdf | A", ".attachments/a.pdf | A\n.attachments/t.pdf | Theirs");
        let m = merge3(base, &ours, &theirs);
        assert_eq!(
            m.text,
            "# T\n\nText.\n\n<!-- simplesaurus:diagram flow 00\nA -> C\n-->\n\n<!-- simplesaurus:attachments\n.attachments/a.pdf | A\n.attachments/o.pdf | Ours\n.attachments/t.pdf | Theirs\n-->\n"
        );
        assert!(!m.text.contains("<!--add") && !m.text.contains("<!--del"), "{}", m.text);
    }

    #[test]
    fn a_long_document_changed_in_two_places_merges_at_once() {
        // 20,000 lines, one changed by each side: the table is of the two
        // changed lines, not of 20,000 by 20,000 (1.6 GB, twice).
        let line = |i: usize| format!("Line {i} of a long document.\n\n");
        let text = |a: &str, b: &str| (0..10_000).map(|i| if i == 100 { a.to_owned() } else if i == 9_000 { b.to_owned() } else { line(i) }).collect::<String>();
        let started = std::time::Instant::now();
        let m = merge3(&text(&line(100), &line(9_000)), &text("Ours.\n\n", &line(9_000)), &text(&line(100), "Theirs.\n\n"));
        assert_eq!(m.text, text("Ours.\n\n", "Theirs.\n\n"));
        assert_eq!(m.conflicts, 0);
        assert!(started.elapsed() < std::time::Duration::from_secs(2), "{:?}", started.elapsed());
    }

    #[test]
    fn matching_lines_is_the_same_with_and_without_the_shared_ends_taken_off() {
        let lines = |s: &str| s.split(' ').map(str::to_owned).collect::<Vec<_>>();
        for (a, b) in [("x x", "x"), ("y x", "x"), ("x y x", "x"), ("x y x", "z x"), ("x x", "z x"), ("p x q x", "r x"), ("a b c", "a c"), ("a b c d", "a x c d"), ("a a a", "a a"), ("a b a b", "b a"), ("m n", "m n"), ("", "a"), ("a", "")] {
            let (a, b) = (if a.is_empty() { vec![] } else { lines(a) }, if b.is_empty() { vec![] } else { lines(b) });
            assert_eq!(matches(&a, &b), between(&a, &b), "{a:?} {b:?}");
        }
    }

    #[test]
    fn a_paragraph_deleted_here_and_edited_there_comes_back_as_a_suggestion() {
        let base = "# T\n\nOne.\n\nTwo.\n";
        let m = merge3(base, "# T\n\nOne.\n", "# T\n\nOne.\n\nTwo, edited.\n");
        assert_eq!(m.text, "# T\n\nOne.\n\n<!--add: Two, edited.-->\n");
        assert_eq!(m.conflicts, 1);
        assert_eq!(m.clashes, [Clash { base: "\nTwo.".into(), ours: "".into(), theirs: "\nTwo, edited.".into(), merged: "\n<!--add: Two, edited.-->".into() }]);
    }

    #[test]
    fn a_table_row_changed_both_ways_keeps_theirs_after_the_table() {
        // A suggestion can't sit inside a table: theirs goes after it as it
        // is, which ends the table there (pinned here, not a judgement).
        let base = "| a | b |\n|---|---|\n| 1 | 2 |\n";
        let m = merge3(base, "| a | b |\n|---|---|\n| 1 | 3 |\n", "| a | b |\n|---|---|\n| 1 | 4 |\n");
        assert_eq!(m.text, "| a | b |\n|---|---|\n| 1 | 3 |\n\n| 1 | 4 |\n");
        assert_eq!(m.conflicts, 1);
        assert_eq!(m.clashes, [Clash { base: "| 1 | 2 |".into(), ours: "| 1 | 3 |".into(), theirs: "| 1 | 4 |".into(), merged: "| 1 | 3 |\n\n| 1 | 4 |".into() }]);
        // The conflict editor finds what the merge wrote in the text.
        assert!(m.text.contains(&m.clashes[0].merged));
    }

    #[test]
    fn ours_without_a_final_newline_stays_without_one() {
        let m = merge3("A.\n\nB.\n", "A, ours.\n\nB.", "A.\n\nB, theirs.\n");
        assert_eq!((m.text.as_str(), m.conflicts, m.clashes.len()), ("A, ours.\n\nB, theirs.", 0, 0));
        let m = merge3("A.\n\nB.\n", "A.\n\nB, ours.", "A.\n\nB, theirs.\n");
        assert_eq!(m.text, "A.\n\nB, <!--del-->ours.<!--/del--><!--add: theirs.-->");
        assert_eq!(m.clashes, [Clash { base: "B.".into(), ours: "B, ours.".into(), theirs: "B, theirs.".into(), merged: "B, <!--del-->ours.<!--/del--><!--add: theirs.-->".into() }]);
    }

    #[test]
    fn repeated_lines_are_told_apart_by_where_they_are() {
        let base = "Yes.\n\nNo.\n\nYes.\n\nNo.\n";
        let m = merge3(base, "Yes.\n\nNo.\n\nYes, ours.\n\nNo.\n", "Yes, theirs.\n\nNo.\n\nYes.\n\nNo.\n");
        assert_eq!((m.text.as_str(), m.conflicts, m.clashes.len()), ("Yes, theirs.\n\nNo.\n\nYes, ours.\n\nNo.\n", 0, 0));
        // Both change the second "Yes.": one clash, there.
        let m = merge3(base, "Yes.\n\nNo.\n\nYes, ours.\n\nNo.\n", "Yes.\n\nNo.\n\nYes, theirs.\n\nNo.\n");
        assert_eq!(m.text, "Yes.\n\nNo.\n\nYes, <!--del-->ours.<!--/del--><!--add: theirs.-->\n\nNo.\n");
        assert_eq!(m.clashes.iter().map(|c| c.base.as_str()).collect::<Vec<_>>(), ["Yes."]);
    }

    /// The merge's text as one side would read it: the other side's
    /// suggestions taken out, this side's kept.
    fn as_side(text: &str, ours: bool) -> String {
        let del = regex::Regex::new(r"(?s)<!--del-->(.*?)<!--/del-->").unwrap();
        let add = regex::Regex::new(r"<!--add: (.*?)-->").unwrap();
        let dec = |s: &str| s.replace("-&#45;", "--").replace("&#45;", "-").replace("&amp;#45;", "&#45;");
        if ours {
            add.replace_all(&del.replace_all(text, "$1"), "").into_owned()
        } else {
            add.replace_all(&del.replace_all(text, ""), |c: &regex::Captures| dec(&c[1])).into_owned()
        }
    }

    #[test]
    fn nothing_either_side_wrote_is_lost() {
        // (base, ours, theirs): each side's new lines must be in the merge,
        // as they are or as a suggestion.
        let cases: &[(&str, &str, &str)] = &[
            (BASE, &BASE.replace("First", "1st"), &BASE.replace("Third", "3rd")),
            (BASE, &BASE.replace("Second paragraph.", "Second, ours."), &BASE.replace("Second paragraph.", "Second, theirs.")),
            (BASE, &BASE.replace("Second paragraph.\n\n", ""), &BASE.replace("Second paragraph.", "Second, edited there.")),
            (BASE, &BASE.replace("Second paragraph.", "Second, edited here."), &BASE.replace("Second paragraph.\n\n", "")),
            ("# T\n\nOne.\n", "# T\n\nOne, ours.\n", "# T\n\nOne -- theirs.\n\nAnd a new paragraph.\n"),
            ("# T\n\nOne.\n", "# T\n\nOne.\n\n- a\n- b\n", "# T\n\nOne.\n\n> quoted\n"),
            ("## Plan\n\n- Write it\n", "## Plan A\n\n- Write it\n", "## Plan B\n\n- Write it, soon\n"),
            ("| a | b |\n|---|---|\n| 1 | 2 |\n", "| a | b |\n|---|---|\n| 1 | 3 |\n", "| a | b |\n|---|---|\n| 1 | 4 |\n"),
            ("A.\n\nB.\n", "A.\n\nB, ours.", "A.\n\nB, theirs.\n"),
            ("Yes.\n\nNo.\n\nYes.\n", "Yes, ours.\n\nNo.\n\nYes.\n", "Yes, theirs.\n\nNo.\n\nYes, theirs too.\n"),
            ("", "# Notes\n\nFrom B.\n", "# Notes\n\nFrom A.\n"),
            ("# T\n\n```js\nx\n```\n\nEnd.\n", "# T\n\n```js\nx\n```\n\nEnd, ours.\n", "# T\n\n```js\ny\n```\n\nEnd.\n"),
        ];
        for (base, ours, theirs) in cases {
            let m = merge3(base, ours, theirs);
            let old: Vec<&str> = base.lines().collect();
            for (side, text, mine) in [("ours", *ours, true), ("theirs", *theirs, false)] {
                let seen = as_side(&m.text, mine);
                let have: Vec<&str> = seen.lines().map(str::trim).collect();
                for line in text.lines().filter(|l| !l.trim().is_empty() && !old.contains(l)) {
                    assert!(have.contains(&line.trim()), "{side}'s {line:?} is lost from {:?}\n(base {base:?}, ours {ours:?}, theirs {theirs:?})", m.text);
                }
            }
            // Each place written as a clash is in the text.
            for c in &m.clashes {
                assert!(m.text.contains(&c.merged), "{:?} not in {:?}", c.merged, m.text);
            }
            assert_eq!(m.conflicts, m.clashes.len());
        }
    }

    #[test]
    fn windows_line_endings_are_kept() {
        let crlf = |s: &str| s.replace('\n', "\r\n");
        let ours = BASE.replace("First paragraph.", "First paragraph, edited here.");
        let theirs = BASE.replace("Third paragraph.", "Third paragraph, edited there.");
        let m = merge3(&crlf(BASE), &crlf(&ours), &crlf(&theirs));
        assert_eq!(m.text, crlf("# Notes\n\nFirst paragraph, edited here.\n\nSecond paragraph.\n\nThird paragraph, edited there.\n"));
        // A CRLF side against an LF base still lines up.
        let m = merge3(BASE, &crlf(&ours), &theirs);
        assert_eq!(m.conflicts, 0);
        assert!(m.text.ends_with("edited there.\r\n"), "{:?}", m.text);
    }
}
