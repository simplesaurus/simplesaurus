//! Describe a folder on disk as Tree-diagram source (one entry per line,
//! indented two spaces per level, folders ending in "/").

use ignore::WalkBuilder;
use std::collections::BTreeMap;
use std::path::Path;

/// Shown first in each folder, then capped with an "… N more" line.
const PER_FOLDER: usize = 25;
/// Hard cap on the whole diagram, so a home directory can't hang the app.
const TOTAL: usize = 400;
/// Skipped even when the folder has no .gitignore.
const ALWAYS_SKIP: &[&str] = &[".git", "node_modules", "target", "__pycache__", ".venv", "venv", "dist", "build", ".DS_Store"];

#[derive(Default)]
struct Dir {
    dirs: BTreeMap<String, Dir>,
    files: Vec<String>,
}

pub fn describe(root: &Path, max_depth: usize, include_hidden: bool) -> Result<String, String> {
    if !root.is_dir() {
        return Err(format!("{} is not a folder", root.display()));
    }
    let mut tree = Dir::default();
    let walker = WalkBuilder::new(root)
        .max_depth(Some(max_depth))
        .hidden(!include_hidden)
        .git_ignore(!include_hidden)
        .git_global(false)
        .git_exclude(!include_hidden)
        .ignore(!include_hidden)
        .require_git(false)
        .filter_entry(move |e| include_hidden || !ALWAYS_SKIP.contains(&e.file_name().to_string_lossy().as_ref()))
        .build();
    let mut seen = 0usize;
    for entry in walker.flatten() {
        if entry.depth() == 0 {
            continue;
        }
        seen += 1;
        if seen > TOTAL * 4 {
            break; // enough to fill the capped output
        }
        let rel = entry.path().strip_prefix(root).map_err(|e| e.to_string())?;
        let parts: Vec<String> = rel.components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect();
        let is_dir = entry.file_type().is_some_and(|t| t.is_dir());
        let mut node = &mut tree;
        for (i, part) in parts.iter().enumerate() {
            let last = i + 1 == parts.len();
            if last && !is_dir {
                node.files.push(part.clone());
            } else {
                node = node.dirs.entry(part.clone()).or_default();
            }
        }
    }

    let name = root.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| root.display().to_string());
    let mut out = vec![format!("{name}/")];
    let mut budget = TOTAL;
    emit(&tree, 1, &mut out, &mut budget);
    Ok(out.join("\n"))
}

fn emit(dir: &Dir, depth: usize, out: &mut Vec<String>, budget: &mut usize) {
    let indent = "  ".repeat(depth);
    let mut files = dir.files.clone();
    files.sort_by_key(|f| f.to_lowercase());
    let total = dir.dirs.len() + files.len();
    let mut shown = 0;
    // Folders in the order the command lists them (cli/simplesaurus.ts
    // `folderTree`): by name without regard to capitals, as the files are.
    let mut dirs: Vec<(&String, &Dir)> = dir.dirs.iter().collect();
    dirs.sort_by_key(|(name, _)| name.to_lowercase());
    for (name, child) in dirs {
        if shown == PER_FOLDER || *budget == 0 {
            break;
        }
        out.push(format!("{indent}{name}/"));
        shown += 1;
        *budget -= 1;
        emit(child, depth + 1, out, budget);
    }
    for f in &files {
        if shown == PER_FOLDER || *budget == 0 {
            break;
        }
        out.push(format!("{indent}{f}"));
        shown += 1;
        *budget -= 1;
    }
    if shown < total {
        out.push(format!("{indent}… {} more", total - shown));
    }
}

#[tauri::command(async)]
pub fn folder_tree(path: String, max_depth: usize, include_hidden: bool) -> Result<String, String> {
    describe(Path::new(&path), max_depth.clamp(1, 10), include_hidden)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn describes_folders_first_and_skips_junk() {
        let root = std::env::temp_dir().join(format!("simplesaurus-tree-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        for d in ["proj/src/util", "proj/node_modules/x", "proj/.git", "proj/logs"] {
            fs::create_dir_all(root.join(d)).unwrap();
        }
        for f in ["proj/README.md", "proj/src/main.rs", "proj/src/util/a.rs", "proj/.env", "proj/logs/x.log"] {
            fs::write(root.join(f), "").unwrap();
        }
        fs::write(root.join("proj/.gitignore"), "logs/\n").unwrap();

        let got = describe(&root.join("proj"), 5, false).unwrap();
        assert_eq!(got, "proj/\n  src/\n    util/\n      a.rs\n    main.rs\n  README.md");

        let shallow = describe(&root.join("proj"), 1, false).unwrap();
        assert_eq!(shallow, "proj/\n  src/\n  README.md");

        let all = describe(&root.join("proj"), 1, true).unwrap();
        assert!(all.contains(".env") && all.contains("logs/") && all.contains("node_modules/"));
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn caps_big_folders() {
        let root = std::env::temp_dir().join(format!("simplesaurus-big-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        for i in 0..40 {
            fs::write(root.join(format!("f{i:02}.txt")), "").unwrap();
        }
        let got = describe(&root, 2, false).unwrap();
        assert_eq!(got.lines().count(), 1 + PER_FOLDER + 1);
        assert!(got.ends_with("… 15 more"));
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn folders_are_in_order_whatever_their_capitals_as_the_command_lists_them() {
        let root = std::env::temp_dir().join(format!("simplesaurus-tree-order-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        for d in ["proj/src", "proj/Zed", "proj/apps"] {
            fs::create_dir_all(root.join(d)).unwrap();
            fs::write(root.join(d).join("a.txt"), "").unwrap();
        }
        let got = describe(&root.join("proj"), 5, false).unwrap();
        let order: Vec<&str> = got.lines().filter(|l| l.starts_with("  ") && !l.starts_with("    ")).map(str::trim).collect();
        assert_eq!(order, ["apps/", "src/", "Zed/"], "{got}");
        fs::remove_dir_all(&root).unwrap();
    }
}
