//! Merging two versions of a document that both changed since a common
//! version (two computers edited it while apart).
//!
//! Line by line, as diff3 does: a change made on one side only is taken;
//! where both sides changed the same lines differently, this side's text
//! stays and the other side's change is offered as a Simplesaurus suggestion,
//! to accept or reject in the app. Nothing is lost, and there are no
//! conflict markers for anyone to untangle.

fn enc(s: &str) -> String {
    // As review/format.ts: safe inside an inline HTML comment.
    s.replace("&#45;", "&amp;#45;").replace("--", "-&#45;").replace('\n', " ").trim_end_matches('-').to_owned() + if s.ends_with('-') { "&#45;" } else { "" }
}

/// Longest-common-subsequence matches between `a` and `b`: for each line of
/// `a`, the line of `b` it is matched with.
fn matches(a: &[&str], b: &[&str]) -> Vec<Option<usize>> {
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
}

/// Merge `ours` and `theirs`, both descended from `base`.
pub fn merge3(base: &str, ours: &str, theirs: &str) -> Merged {
    if ours == theirs || theirs == base {
        return Merged { text: ours.to_owned(), conflicts: 0 };
    }
    if ours == base {
        return Merged { text: theirs.to_owned(), conflicts: 0 };
    }
    let b: Vec<&str> = base.lines().collect();
    let o: Vec<&str> = ours.lines().collect();
    let t: Vec<&str> = theirs.lines().collect();
    let mo = matches(&b, &o);
    let mt = matches(&b, &t);
    let mut out: Vec<String> = Vec::new();
    let mut conflicts = 0;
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
            out.extend(tc.iter().map(|s| s.to_string()));
        } else if tc == bc || oc == tc {
            out.extend(oc.iter().map(|s| s.to_string()));
        } else {
            conflicts += 1;
            out.extend(suggest(oc, tc));
        }
        match stable {
            Some(_) => {
                out.push(b[bi].to_string());
                i = bi + 1;
                j = oj + 1;
                k = tk + 1;
            }
            None => break,
        }
    }
    let mut text = out.join("\n");
    if ours.ends_with('\n') {
        text.push('\n');
    }
    Merged { text, conflicts }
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
    !t.is_empty() && !t.starts_with("```") && !t.starts_with('|') && !t.starts_with("<!--") && !t.starts_with("    ")
}

/// Where both sides changed the same lines: ours, with theirs offered as
/// suggestions (word by word when the lines pair up).
fn suggest(ours: &[&str], theirs: &[&str]) -> Vec<String> {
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
    let mut out: Vec<String> = ours.iter().map(|s| s.to_string()).collect();
    for t in theirs.iter().filter(|t| !t.trim().is_empty()) {
        if !out.last().is_some_and(|l| l.trim().is_empty()) {
            out.push(String::new());
        }
        if plain(t) {
            let (lead, text) = split_lead(t);
            out.push(format!("{lead}<!--add: {}-->", enc(text)));
        } else {
            out.push(t.to_string());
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
}
