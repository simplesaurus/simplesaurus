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

/// Write the skill where Claude Code finds it, keeping a different older copy.
fn install_skill(dir: &Path) -> Result<String, String> {
    let file = dir.join("SKILL.md");
    let state = match fs::read_to_string(&file) {
        Ok(old) if old == SKILL => return Ok("current".into()),
        Ok(old) => {
            fs::write(dir.join("SKILL.md.bak"), old).map_err(|e| e.to_string())?;
            "updated"
        }
        Err(_) => "installed",
    };
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    fs::write(&file, SKILL).map_err(|e| e.to_string())?;
    Ok(state.into())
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
    let skill = install_skill(&dir)?;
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
        assert_eq!(install_skill(&dir).unwrap(), "installed");
        assert_eq!(install_skill(&dir).unwrap(), "current");
        fs::write(dir.join("SKILL.md"), "old").unwrap();
        assert_eq!(install_skill(&dir).unwrap(), "updated");
        assert_eq!(fs::read_to_string(dir.join("SKILL.md.bak")).unwrap(), "old");
        assert_eq!(fs::read_to_string(dir.join("SKILL.md")).unwrap(), SKILL);
        fs::remove_dir_all(&dir).unwrap();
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
