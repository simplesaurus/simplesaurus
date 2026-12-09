//! The agents Simplesaurus can connect to (Settings → Agents), found on this
//! computer and given the Simplesaurus skill.
//!
//! Every one of them reads the same Agent Skills format (agentskills.io): a
//! folder with a SKILL.md, found in the agent's own skills folder under the
//! home folder. What differs is only where that folder is and how the agent
//! shows it is installed, so each is a line in skill/agents.json (also read
//! by the command, cli/skills.ts, so the two can't disagree). The folders and
//! how each agent finds skills are from the agents' own documentation, linked
//! from each entry's `docs`.
//!
//! Connecting is what "Connect to Claude" always did (claude.rs `connect_at`):
//! check the `simplesaurus` command runs as an agent would run it, install it
//! if it's missing, install the skill, install the diagram skill unless it's
//! turned off. The agent button ("Request review") can start Claude Code
//! (agents.rs) and Kiro (kiro_agent.rs).

use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use crate::claude::{connect_at, home, interactive, shell, Connection, SKILL};

const REGISTRY: &str = include_str!("../../skill/agents.json");

#[derive(Deserialize)]
pub(crate) struct Target {
    pub id: String,
    pub name: String,
    /// The agent's skills folder, from the home folder, with `/` between parts.
    pub skills: String,
    /// Files or folders under the home folder that exist once the agent has run.
    #[serde(default)]
    pub paths: Vec<String>,
    /// Commands the agent installs.
    #[serde(default)]
    pub programs: Vec<String>,
    /// Start of the folder name of its editor extension (VS Code).
    #[serde(default)]
    pub extensions: Vec<String>,
    /// Its app in /Applications on a Mac.
    #[serde(default)]
    pub mac_apps: Vec<String>,
    #[serde(default)]
    pub docs: String,
}

pub(crate) fn targets() -> &'static [Target] {
    static TARGETS: OnceLock<Vec<Target>> = OnceLock::new();
    TARGETS.get_or_init(|| serde_json::from_str(REGISTRY).expect("skill/agents.json is valid (a test checks it)"))
}

fn under(home: &Path, rel: &str) -> PathBuf {
    rel.split('/').fold(home.to_path_buf(), |p, part| p.join(part))
}

fn skills_dir(home: &Path, t: &Target) -> PathBuf {
    under(home, &t.skills)
}

fn skill_file(home: &Path, t: &Target) -> PathBuf {
    skills_dir(home, t).join("simplesaurus").join("SKILL.md")
}

/// Whether what the agent leaves on disk is there: its folder, its Mac app,
/// or its extension in VS Code.
fn found_on_disk(home: &Path, t: &Target) -> bool {
    if t.paths.iter().any(|p| under(home, p).exists()) {
        return true;
    }
    if cfg!(target_os = "macos") && t.mac_apps.iter().any(|a| Path::new("/Applications").join(a).exists() || home.join("Applications").join(a).exists()) {
        return true;
    }
    if t.extensions.is_empty() {
        return false;
    }
    [".vscode/extensions", ".vscode-insiders/extensions", ".cursor/extensions"].iter().any(|root| {
        std::fs::read_dir(under(home, root)).into_iter().flatten().flatten().any(|e| {
            let name = e.file_name().to_string_lossy().to_lowercase();
            t.extensions.iter().any(|prefix| name.starts_with(prefix.as_str()))
        })
    })
}

/// Which of these commands are installed, asked of the user's shell in one go
/// (an interactive one first: ~/.zshrc is where many installers add their
/// folder to the PATH). Only real programs count, not aliases or functions.
fn programs_found(names: &[&str]) -> HashSet<String> {
    if names.is_empty() {
        return HashSet::new();
    }
    // The names are from skill/agents.json (a test keeps them to letters,
    // digits and hyphens), so they are safe in a command line.
    let list = names.join(" ");
    let cmd = if cfg!(windows) {
        format!("for %p in ({list}) do @where %p >nul 2>&1 && echo %p")
    } else {
        format!("for p in {list}; do case \"$(command -v \"$p\" 2>/dev/null)\" in /*) echo \"$p\";; esac; done; true")
    };
    let out = if cfg!(windows) {
        shell(&cmd).ok()
    } else {
        let sh = std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".into());
        interactive(&sh, &cmd).and_then(Result::ok).or_else(|| shell(&cmd).ok())
    };
    out.unwrap_or_default().lines().map(|l| l.trim().to_string()).filter(|l| !l.is_empty()).collect()
}

#[derive(Serialize)]
pub struct AgentStatus {
    pub id: String,
    pub name: String,
    /// Found on this computer.
    pub detected: bool,
    /// "none", "outdated" (a different version of the skill) or "current".
    pub skill: String,
    pub skill_path: String,
    pub docs: String,
}

fn statuses(home: &Path, on_path: impl FnOnce(&[&str]) -> HashSet<String>) -> Vec<AgentStatus> {
    let disk: Vec<bool> = targets().iter().map(|t| found_on_disk(home, t)).collect();
    // Ask the shell only about those the disk didn't settle.
    let unsettled: Vec<&str> = targets().iter().zip(&disk).filter(|(_, d)| !**d).flat_map(|(t, _)| t.programs.iter().map(String::as_str)).collect();
    let found = on_path(&unsettled);
    targets()
        .iter()
        .zip(disk)
        .map(|(t, on_disk)| {
            let file = skill_file(home, t);
            let skill = match std::fs::read_to_string(&file) {
                Ok(text) if text == SKILL => "current",
                Ok(_) => "outdated",
                Err(_) => "none",
            };
            AgentStatus {
                id: t.id.clone(),
                name: t.name.clone(),
                detected: on_disk || t.programs.iter().any(|p| found.contains(p)) || skill != "none",
                skill: skill.into(),
                skill_path: file.display().to_string(),
                docs: t.docs.clone(),
            }
        })
        .collect()
}

/// Each agent, whether it's on this computer, and whether it has the skill.
#[tauri::command(async)]
pub fn list_agents() -> Result<Vec<AgentStatus>, String> {
    Ok(statuses(&home()?, programs_found))
}

/// Connect one agent: the command, then the skill in its skills folder.
#[tauri::command(async)]
pub fn connect_agent(id: String, library: String) -> Result<Connection, String> {
    let t = targets().iter().find(|t| t.id == id).ok_or_else(|| format!("unknown agent “{id}”"))?;
    let home = home()?;
    let done = connect_at(&skills_dir(&home, t), library)?;
    // Kiro's agent button runs as a custom agent that may only use the command.
    if t.id == "kiro" && done.command != "missing" {
        crate::kiro_agent::install_agent(&home)?;
    }
    Ok(done)
}

/// The skills folders of agents that have the Simplesaurus skill installed.
pub(crate) fn connected_skills_dirs() -> Vec<PathBuf> {
    let Ok(home) = home() else { return Vec::new() };
    targets().iter().filter(|t| skill_file(&home, t).is_file()).map(|t| skills_dir(&home, t)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::claude::{ADDON_SKILL, ADDON_SKILL_DIR, DIAGRAM_SKILL, DIAGRAM_SKILL_DIR};
    use std::fs;

    fn temp(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("simplesaurus-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn the_list_is_valid() {
        let list: Vec<Target> = serde_json::from_str(REGISTRY).expect("skill/agents.json parses");
        let mut ids = HashSet::new();
        for t in &list {
            assert!(ids.insert(t.id.clone()), "{} twice", t.id);
            let relative = |p: &str| !p.is_empty() && !p.starts_with('/') && !p.contains('\\') && !p.split('/').any(|part| part.is_empty() || part == "." || part == "..");
            assert!(relative(&t.skills) && t.paths.iter().all(|p| relative(p)), "{}: paths are under the home folder", t.id);
            assert!(t.skills.ends_with("skills"), "{}: a skills folder", t.id);
            assert!(!t.paths.is_empty() || !t.programs.is_empty(), "{}: nothing to find it by", t.id);
            // They go into a shell command line.
            assert!(t.programs.iter().all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')), "{}: program names", t.id);
            assert!(t.docs.starts_with("https://"), "{}: where it says so", t.id);
        }
        // Claude Code's folder is the one the command and the app have always used.
        assert_eq!(list[0].id, "claude");
        assert_eq!(list[0].skills, ".claude/skills");
    }

    #[test]
    fn the_skills_are_valid_agent_skills() {
        // agentskills.io/specification: name = folder, lowercase and hyphens, description up to 1024.
        for (text, folder) in [(SKILL, "simplesaurus"), (DIAGRAM_SKILL, DIAGRAM_SKILL_DIR), (ADDON_SKILL, ADDON_SKILL_DIR)] {
            let front = text.strip_prefix("---\n").and_then(|t| t.split_once("\n---\n")).expect("frontmatter").0;
            let field = |key: &str| front.lines().find_map(|l| l.strip_prefix(&format!("{key}: "))).unwrap_or_else(|| panic!("{folder}: {key}"));
            assert_eq!(field("name"), folder);
            assert!(folder.len() <= 64 && folder.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-') && !folder.starts_with('-') && !folder.ends_with('-') && !folder.contains("--"));
            let d = field("description").chars().count();
            assert!(d > 0 && d <= 1024, "{folder}: description is {d} characters");
        }
    }

    #[test]
    fn the_command_reads_the_same_list() {
        assert!(include_str!("../../cli/skills.ts").contains("skill/agents.json"));
    }

    #[test]
    fn finds_an_agent_by_what_it_leaves_in_the_home_folder() {
        let home = temp("agents-disk");
        let by = |id: &str| targets().iter().find(|t| t.id == id).unwrap();
        assert!(!found_on_disk(&home, by("kiro")));
        fs::create_dir_all(home.join(".kiro")).unwrap();
        assert!(found_on_disk(&home, by("kiro")));
        // Gemini CLI's folder is shared with other tools, so only its own files count.
        fs::create_dir_all(home.join(".gemini/antigravity")).unwrap();
        assert!(!found_on_disk(&home, by("gemini")));
        fs::write(home.join(".gemini/settings.json"), "{}").unwrap();
        assert!(found_on_disk(&home, by("gemini")));
        // An editor extension.
        assert!(!found_on_disk(&home, by("cline")));
        fs::create_dir_all(home.join(".vscode/extensions/saoudrizwan.claude-dev-3.1.0")).unwrap();
        assert!(found_on_disk(&home, by("cline")));
        fs::remove_dir_all(&home).unwrap();
    }

    #[test]
    fn asks_the_shell_only_about_agents_the_disk_did_not_settle() {
        let home = temp("agents-status");
        fs::create_dir_all(home.join(".kiro")).unwrap();
        let mut asked: Vec<String> = Vec::new();
        let list = statuses(&home, |names| {
            asked = names.iter().map(|s| s.to_string()).collect();
            HashSet::from(["codex".to_string()])
        });
        assert!(!asked.iter().any(|p| p.starts_with("kiro")), "kiro is settled by its folder");
        assert!(asked.contains(&"codex".to_string()));
        let got = |id: &str| list.iter().find(|a| a.id == id).unwrap();
        assert!(got("kiro").detected && got("codex").detected, "by folder, and by command");
        assert!(!got("amp").detected);
        assert_eq!(got("kiro").skill, "none");
        // An installed skill: current, or another version of it; either way the agent is there.
        let file = skill_file(&home, targets().iter().find(|t| t.id == "amp").unwrap());
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(&file, SKILL).unwrap();
        assert_eq!(statuses(&home, |_| HashSet::new()).iter().find(|a| a.id == "amp").map(|a| (a.detected, a.skill.clone())), Some((true, "current".into())));
        fs::write(&file, "old").unwrap();
        assert_eq!(statuses(&home, |_| HashSet::new()).iter().find(|a| a.id == "amp").unwrap().skill, "outdated");
        fs::remove_dir_all(&home).unwrap();
    }

    #[test]
    #[cfg(unix)]
    fn finds_programs_on_the_path_and_not_what_is_not_there() {
        let found = programs_found(&["sh", "simplesaurus-no-such-program"]);
        assert!(found.contains("sh"));
        assert!(!found.contains("simplesaurus-no-such-program"));
        assert!(programs_found(&[]).is_empty());
    }

    /// Uses this computer's agents: cargo test live_agents -- --ignored --nocapture
    #[test]
    #[ignore]
    fn live_agents() {
        for a in list_agents().unwrap() {
            println!("{:<15} detected={:<5} skill={:<8} {}", a.name, a.detected, a.skill, a.skill_path);
        }
    }
}
