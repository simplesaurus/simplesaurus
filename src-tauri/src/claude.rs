//! "Connect to Claude" (Settings): lets Claude make documents here.
//!
//! Claude works through the `simplesaurus` command and the Simplesaurus skill, so
//! connecting checks the command the way an agent would run it (a login
//! shell, so the user's PATH), installs it if it's missing (the command is
//! built into the app; it needs Node.js), checks it sees the same library
//! as the app, and installs the skill for Claude Code. Both are built in at
//! compile time from the project's own copies.

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

/// The skill, as shipped with this version of Simplesaurus.
pub const SKILL: &str = include_str!("../../skill/SKILL.md");
/// The second skill, on or off in Settings → Claude: diagrams in chat replies,
/// drawn with `simplesaurus diagram --art`.
pub const DIAGRAM_SKILL: &str = include_str!("../../skill/diagrams/SKILL.md");
/// Where Claude Code finds the diagram skill, under ~/.claude/skills.
const DIAGRAM_SKILL_DIR: &str = "simplesaurus-diagrams";
/// The `simplesaurus` command (a single bundled script for Node.js).
const CLI: &str = include_str!("../../cli/dist/simplesaurus.mjs");

#[derive(Serialize)]
pub struct Connection {
    /// "found", "installed" or "missing".
    pub command: String,
    /// What the command answered, or why it couldn't run.
    pub detail: String,
    /// The command sees the app's library.
    pub same_library: bool,
    pub skill_path: String,
    /// The skill was written ("installed"), replaced an older one
    /// ("updated", the old one kept as SKILL.md.bak) or was current.
    pub skill: String,
}

/// Run a command line as an agent's shell would (login shell: user PATH).
fn shell(cmd: &str) -> Result<String, String> {
    let sh = std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".into());
    let out = Command::new(&sh).args(["-lc", cmd]).output().map_err(|e| format!("couldn't start {sh}: {e}"))?;
    let text = String::from_utf8_lossy(&out.stdout).trim().to_owned();
    if out.status.success() {
        Ok(text)
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().lines().last().unwrap_or("failed").to_owned())
    }
}

fn home() -> Result<PathBuf, String> {
    dirs::home_dir().ok_or_else(|| "no home folder".to_string())
}

/// Install the bundled command: the script under ~/.local/share/simplesaurus
/// and a `simplesaurus` launcher in ~/.local/bin that runs it with Node.js.
fn install_command() -> Result<(), String> {
    let node = shell("command -v node").map_err(|_| "Node.js isn't installed, and the simplesaurus command needs it".to_string())?;
    let home = home()?;
    let share = home.join(".local/share/simplesaurus");
    let bin = home.join(".local/bin");
    fs::create_dir_all(&share).and_then(|_| fs::create_dir_all(&bin)).map_err(|e| e.to_string())?;
    fs::write(share.join("simplesaurus.mjs"), CLI).map_err(|e| e.to_string())?;
    let launcher = bin.join("simplesaurus");
    fs::write(&launcher, format!("#!/bin/sh\nexec \"{node}\" \"{}\" \"$@\"\n", share.join("simplesaurus.mjs").display())).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&launcher, fs::Permissions::from_mode(0o755)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Write a skill where Claude Code finds it, keeping a different older copy.
fn install_skill(dir: &Path, text: &str) -> Result<String, String> {
    let file = dir.join("SKILL.md");
    let state = match fs::read_to_string(&file) {
        Ok(old) if old == text => return Ok("current".into()),
        Ok(old) => {
            fs::write(dir.join("SKILL.md.bak"), old).map_err(|e| e.to_string())?;
            "updated"
        }
        Err(_) => "installed",
    };
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    fs::write(&file, text).map_err(|e| e.to_string())?;
    Ok(state.into())
}

/// Take the diagram skill out: its SKILL.md and the older copy kept beside
/// it, then the folder if nothing else is in it (anything else is someone's
/// own and stays).
fn remove_skill(dir: &Path) -> Result<(), String> {
    for name in ["SKILL.md", "SKILL.md.bak"] {
        match fs::remove_file(dir.join(name)) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.to_string()),
            _ => {}
        }
    }
    if fs::read_dir(dir).map(|mut d| d.next().is_none()).unwrap_or(false) {
        fs::remove_dir(dir).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn diagram_skill_dir() -> Result<PathBuf, String> {
    Ok(home()?.join(".claude/skills").join(DIAGRAM_SKILL_DIR))
}

/// Whether the diagram skill is installed for Claude Code: the switch in
/// Settings shows what's on disk, so removing it by hand shows as off.
#[tauri::command(async)]
pub fn diagram_skill_installed() -> Result<bool, String> {
    Ok(diagram_skill_dir()?.join("SKILL.md").is_file())
}

/// Install (or update) the diagram skill, or take it out.
#[tauri::command(async)]
pub fn set_diagram_skill(on: bool) -> Result<(), String> {
    let dir = diagram_skill_dir()?;
    if on {
        install_skill(&dir, DIAGRAM_SKILL).map(|_| ())
    } else {
        remove_skill(&dir)
    }
}

#[tauri::command(async)]
pub fn connect_claude(library: String) -> Result<Connection, String> {
    // 1. The command, as an agent runs it.
    let mut command = "found";
    let answer = match shell("simplesaurus path") {
        Ok(a) => Ok(a),
        Err(_) => {
            install_command()?;
            command = "installed";
            shell("simplesaurus path")
        }
    };
    let (detail, same_library) = match answer {
        Ok(path) => {
            let same = Path::new(path.trim()) == Path::new(library.trim());
            (path, same)
        }
        Err(e) => {
            // Installed but not reachable: ~/.local/bin isn't on the PATH.
            let hint = if command == "installed" { " (installed in ~/.local/bin: add that folder to your PATH)" } else { "" };
            return Ok(Connection { command: "missing".into(), detail: format!("{e}{hint}"), same_library: false, skill_path: String::new(), skill: String::new() });
        }
    };
    // 2. The skill, for Claude Code.
    let dir = home()?.join(".claude/skills/simplesaurus");
    let skill = install_skill(&dir, SKILL)?;
    // The diagram skill, when it's on, is brought up to date with it.
    let diagrams = diagram_skill_dir()?;
    if diagrams.join("SKILL.md").is_file() {
        install_skill(&diagrams, DIAGRAM_SKILL)?;
    }
    Ok(Connection { command: command.into(), detail, same_library, skill_path: dir.join("SKILL.md").display().to_string(), skill })
}

#[tauri::command]
pub fn skill_text() -> String {
    SKILL.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn installs_and_updates_the_skill_keeping_the_old_one() {
        let dir = std::env::temp_dir().join(format!("simplesaurus-skill-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        assert_eq!(install_skill(&dir, SKILL).unwrap(), "installed");
        assert_eq!(install_skill(&dir, SKILL).unwrap(), "current");
        fs::write(dir.join("SKILL.md"), "old").unwrap();
        assert_eq!(install_skill(&dir, SKILL).unwrap(), "updated");
        assert_eq!(fs::read_to_string(dir.join("SKILL.md.bak")).unwrap(), "old");
        assert_eq!(fs::read_to_string(dir.join("SKILL.md")).unwrap(), SKILL);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_diagram_skill_comes_out_and_leaves_anything_else_in_its_folder() {
        let dir = std::env::temp_dir().join(format!("simplesaurus-diagram-skill-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        install_skill(&dir, DIAGRAM_SKILL).unwrap();
        fs::write(dir.join("SKILL.md"), "edited").unwrap();
        install_skill(&dir, DIAGRAM_SKILL).unwrap();
        assert!(dir.join("SKILL.md.bak").is_file());
        remove_skill(&dir).unwrap();
        assert!(!dir.exists(), "an emptied folder goes too");
        // Removing it again (by hand already) is fine.
        remove_skill(&dir).unwrap();
        // Someone's own file in the folder stays, with the folder.
        install_skill(&dir, DIAGRAM_SKILL).unwrap();
        fs::write(dir.join("notes.txt"), "mine").unwrap();
        remove_skill(&dir).unwrap();
        assert!(!dir.join("SKILL.md").exists());
        assert_eq!(fs::read_to_string(dir.join("notes.txt")).unwrap(), "mine");
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_diagram_skill_names_itself_as_its_folder() {
        assert!(DIAGRAM_SKILL.starts_with(&format!("---\nname: {DIAGRAM_SKILL_DIR}\n")));
    }
}

#[cfg(test)]
mod live {
    /// Uses this machine's simplesaurus and ~/.claude: cargo test live_connect -- --ignored --nocapture
    #[test]
    #[ignore]
    fn live_connect() {
        let lib = dirs::home_dir().unwrap().join("Simplesaurus").display().to_string();
        let r = super::connect_claude(lib).unwrap();
        println!("command={} same_library={} skill={} path={} detail={}", r.command, r.same_library, r.skill, r.skill_path, r.detail);
    }
}
