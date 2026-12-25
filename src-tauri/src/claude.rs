//! "Connect to Claude" (Settings): lets Claude make documents here.
//!
//! Claude works through the `simplesaurus` command and the Simplesaurus skill, so
//! connecting checks the command the way an agent would run it (a login
//! shell, so the user's PATH), installs it if it's missing (the command is
//! built into the app; it runs on the Node.js that ships with the app, or
//! the computer's own when this copy has none), checks it sees the same library
//! as the app, and installs the skill for Claude Code. Both are built in at
//! compile time from the project's own copies.

use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// The skill, as shipped with this version of Simplesaurus.
pub(crate) const SKILL: &str = include_str!("../../skill/SKILL.md");
/// The skill's instructions for codebase guides, a file beside SKILL.md that
/// the skill tells Claude to read when it writes one (so the skill itself
/// stays short).
pub(crate) const GUIDE_SKILL: &str = include_str!("../../skill/codebase-guide.md");
const GUIDE_FILE: &str = "codebase-guide.md";
/// The second skill, on or off in Settings → Claude: diagrams in chat replies,
/// drawn with `simplesaurus diagram --art`.
pub(crate) const DIAGRAM_SKILL: &str = include_str!("../../skill/diagrams/SKILL.md");
/// Where Claude Code finds the diagram skill, under ~/.claude/skills. The
/// folder also says whether it's on: SKILL.md there is on; this file there
/// (and no SKILL.md) is off, chosen in Settings or by an agent with
/// `simplesaurus skill diagrams off`; neither is on, the default, until
/// Claude is connected. The command keeps the same rules (cli/skills.ts).
pub(crate) const DIAGRAM_SKILL_DIR: &str = "simplesaurus-diagrams";
/// The third skill, installed with the Simplesaurus skill: writing add-ons.
pub(crate) const ADDON_SKILL: &str = include_str!("../../skill/addons/SKILL.md");
pub(crate) const ADDON_SKILL_DIR: &str = "simplesaurus-addons";
const TURNED_OFF: &str = "turned-off";
const TURNED_OFF_TEXT: &str = "Diagrams in chat is turned off. Turn it on in Simplesaurus (Settings → Agents) or with: simplesaurus skill diagrams on\n";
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

/// Run a command line as an agent's shell would: a login shell, then, if
/// that fails, an interactive one. zsh reads ~/.zshrc only when
/// interactive, and that's where many people (and Claude Code's installer)
/// add ~/.local/bin, so an app started from the desktop finds neither
/// `claude` nor `simplesaurus` in a login shell alone. Claude Code's own
/// shell reads ~/.zshrc. On Windows, cmd (which reads the user's PATH from
/// the system).
pub(crate) fn shell(cmd: &str) -> Result<String, String> {
    if cfg!(windows) {
        let out = crate::quiet::quiet(Command::new("cmd")).args(["/C", cmd]).output().map_err(|e| format!("couldn't start cmd: {e}"))?;
        return result(&out.stdout, &out.stderr, out.status.success());
    }
    let sh = std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".into());
    let out = crate::quiet::quiet(Command::new(&sh)).args(["-lc", cmd]).stdin(Stdio::null()).output().map_err(|e| format!("couldn't start {sh}: {e}"))?;
    if out.status.success() {
        return result(&out.stdout, &out.stderr, true);
    }
    interactive(&sh, cmd).unwrap_or_else(|| result(&out.stdout, &out.stderr, false))
}

/// What a command printed, or its last line of errors.
fn result(stdout: &[u8], stderr: &[u8], ok: bool) -> Result<String, String> {
    if ok {
        Ok(String::from_utf8_lossy(stdout).trim().to_owned())
    } else {
        Err(String::from_utf8_lossy(stderr).trim().lines().last().unwrap_or("failed").to_owned())
    }
}

/// Marks where the command's own output starts, after whatever the
/// shell's startup files print.
const MARK: &str = "__simplesaurus_output__";

/// `cmd` in an interactive login shell, with no input (so nothing in
/// ~/.zshrc can wait for an answer) and at most 10 seconds. None if the
/// shell couldn't run it at all.
pub(crate) fn interactive(sh: &str, cmd: &str) -> Option<Result<String, String>> {
    let script = format!("printf '\\n%s\\n' {MARK}; {cmd}");
    let mut child = crate::quiet::quiet(Command::new(sh))
        .args(["-ilc", &script])
        .env("TERM", "dumb")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .ok()?;
    let started = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_)) => break,
            Ok(None) if started.elapsed() < Duration::from_secs(10) => std::thread::sleep(Duration::from_millis(20)),
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return None;
            }
        }
    }
    let out = child.wait_with_output().ok()?;
    let text = String::from_utf8_lossy(&out.stdout);
    let own = text.rsplit_once(MARK).map(|(_, after)| after.as_bytes().to_vec()).unwrap_or_default();
    Some(result(&own, &out.stderr, out.status.success()))
}

/// Where a program is, found as an agent's shell would find it.
pub(crate) fn find(program: &str) -> Result<String, String> {
    let found = shell(&if cfg!(windows) { format!("where {program}") } else { format!("command -v {program}") })?;
    found.lines().next().map(str::to_owned).filter(|l| !l.is_empty()).ok_or_else(|| format!("{program} not found"))
}

pub(crate) fn home() -> Result<PathBuf, String> {
    dirs::home_dir().ok_or_else(|| "no home folder".to_string())
}

const NODE: &str = if cfg!(windows) { "node.exe" } else { "node" };

/// The Node.js that ships with the app (scripts/fetch-node.mjs): next to it
/// (Windows), in ../lib/simplesaurus as the Linux packages install it, or in
/// a macOS app's Resources; in a
/// development build, where `npm run fetch:node` leaves it.
pub(crate) fn bundled_node() -> Option<PathBuf> {
    let mut places: Vec<PathBuf> = Vec::new();
    if let Some(dir) = std::env::current_exe().ok().and_then(|p| p.parent().map(PathBuf::from)) {
        places.push(dir.join(NODE));
        places.push(dir.join("../lib/simplesaurus").join(NODE));
        places.push(dir.join("../Resources").join(NODE));
    }
    if cfg!(debug_assertions) {
        places.push(PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../node-runtime")).join(NODE));
    }
    places.into_iter().find(|p| p.is_file())
}

/// Copy `from` to `to` unless it's there already (same size), under a new
/// name and then swapped, so a command running the old one is untouched.
fn copy_program(from: &Path, to: &Path) -> Result<(), String> {
    let size = |p: &Path| fs::metadata(p).map(|m| m.len()).ok();
    if size(to).is_some() && size(to) == size(from) {
        return Ok(());
    }
    let new = to.with_extension("new");
    fs::copy(from, &new).map_err(|e| e.to_string())?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&new, fs::Permissions::from_mode(0o755)).map_err(|e| e.to_string())?;
    }
    fs::rename(&new, to).map_err(|e| e.to_string())
}

/// Install the bundled command: the script under ~/.local/share/simplesaurus
/// and a `simplesaurus` launcher in ~/.local/bin that runs it with Node.js.
fn install_command() -> Result<(), String> {
    install_command_in(&home()?, bundled_node().as_deref(), crate::local_ai::helper_path().as_deref())
}

/// The command, installed in the home folder `home`. It runs on `bundled`
/// (the app's own Node.js), copied beside the script: the app may move or
/// update (an AppImage runs from a different place each time) and the
/// command must keep working. Without it, on the computer's own Node.js.
/// `helper` (the local AI program) is copied beside the script too, where
/// the command looks for it (cli/local-ai.ts `helperPath`): without it,
/// `simplesaurus source check-ai` and `simplesaurus claims` can't run for
/// anyone who installed the app from a package.
fn install_command_in(home: &Path, bundled: Option<&Path>, helper: Option<&Path>) -> Result<(), String> {
    let share = home.join(".local/share/simplesaurus");
    let bin = home.join(".local/bin");
    fs::create_dir_all(&share).and_then(|_| fs::create_dir_all(&bin)).map_err(|e| e.to_string())?;
    let node = match bundled {
        Some(from) => {
            let to = share.join(NODE);
            copy_program(from, &to)?;
            to.display().to_string()
        }
        None => find("node").map_err(|_| "Node.js isn't installed, and the simplesaurus command needs it".to_string())?,
    };
    fs::write(share.join("simplesaurus.mjs"), CLI).map_err(|e| e.to_string())?;
    if let Some(from) = helper {
        // Best effort: the command's other tools don't need it.
        let _ = copy_program(from, &share.join(if cfg!(windows) { "simplesaurus-ai.exe" } else { "simplesaurus-ai" }));
    }
    let script = share.join("simplesaurus.mjs");
    let launcher = bin.join("simplesaurus");
    // A shell script (Linux, macOS, and Git Bash on Windows, which Claude
    // Code uses there: it reads C:/ paths written with forward slashes).
    let slashes = |p: &str| if cfg!(windows) { p.replace('\\', "/") } else { p.to_owned() };
    fs::write(&launcher, format!("#!/bin/sh\nexec \"{}\" \"{}\" \"$@\"\n", slashes(&node), slashes(&script.display().to_string()))).map_err(|e| e.to_string())?;
    // And for cmd and PowerShell on Windows.
    if cfg!(windows) {
        fs::write(bin.join("simplesaurus.cmd"), format!("@echo off\r\n\"{node}\" \"{}\" %*\r\n", script.display())).map_err(|e| e.to_string())?;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&launcher, fs::Permissions::from_mode(0o755)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// At launch: the command brought up to date with this version, when the app
/// installed it (its launcher runs the script in ~/.local/share/simplesaurus).
/// Without this an agent goes on running the command of whichever version
/// was installed first, and what it writes lags the app. One the app didn't
/// install (a developer's `npm run install:cli`), or none, is left alone.
/// Whether it was brought up to date.
fn keep_command_in(home: &Path, bundled: Option<&Path>, helper: Option<&Path>) -> Result<bool, String> {
    let script = home.join(".local/share/simplesaurus/simplesaurus.mjs");
    let launcher = fs::read_to_string(home.join(".local/bin/simplesaurus")).unwrap_or_default();
    let shown = script.display().to_string();
    let ours = launcher.contains(&shown) || launcher.contains(&shown.replace('\\', "/"));
    if !ours || fs::read_to_string(&script).ok().as_deref() == Some(CLI) {
        return Ok(false);
    }
    install_command_in(home, bundled, helper)?;
    Ok(true)
}

/// Write a skill where Claude Code finds it, keeping a different older copy.
pub(crate) fn install_skill(dir: &Path, text: &str) -> Result<String, String> {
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

/// Write the files that go beside the Simplesaurus skill's SKILL.md.
fn install_skill_files(dir: &Path) -> Result<(), String> {
    let file = dir.join(GUIDE_FILE);
    if fs::read_to_string(&file).is_ok_and(|t| t == GUIDE_SKILL) {
        return Ok(());
    }
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    fs::write(&file, GUIDE_SKILL).map_err(|e| e.to_string())
}

/// Turn the diagram skill off: its SKILL.md and the older copy kept beside
/// it go, and the folder keeps a note that it was turned off, so connecting
/// and launching leave it out.
pub(crate) fn turn_off_skill(dir: &Path) -> Result<(), String> {
    for name in ["SKILL.md", "SKILL.md.bak"] {
        match fs::remove_file(dir.join(name)) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.to_string()),
            _ => {}
        }
    }
    fs::create_dir_all(dir).and_then(|_| fs::write(dir.join(TURNED_OFF), TURNED_OFF_TEXT)).map_err(|e| e.to_string())
}

/// Turn it on: the note goes and the skill is written.
pub(crate) fn turn_on_skill(dir: &Path) -> Result<(), String> {
    match fs::remove_file(dir.join(TURNED_OFF)) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.to_string()),
        _ => {}
    }
    install_skill(dir, DIAGRAM_SKILL).map(|_| ())
}

pub(crate) fn skill_on(dir: &Path) -> bool {
    !dir.join(TURNED_OFF).exists()
}

pub(crate) fn diagram_skill_dir() -> Result<PathBuf, String> {
    Ok(home()?.join(".claude/skills").join(DIAGRAM_SKILL_DIR))
}

/// Whether Diagrams in chat is on (the switch in Settings).
#[tauri::command(async)]
pub fn diagram_skill_on() -> Result<bool, String> {
    Ok(skill_on(&diagram_skill_dir()?))
}

/// At launch: the command the app installed brought up to date with this
/// version (`keep_command_in`); then for each agent that is connected (the
/// Simplesaurus skill is installed in its skills folder), bring it and the
/// files beside it up to date, and unless Diagrams in chat is turned off for it,
/// install the diagram skill or bring it up to date too.
#[tauri::command(async)]
pub fn keep_diagram_skill() -> Result<(), String> {
    // Best effort: the skills are still kept if it can't be written.
    if let Err(e) = keep_command_in(&home()?, bundled_node().as_deref(), crate::local_ai::helper_path().as_deref()) {
        eprintln!("the simplesaurus command couldn't be brought up to date: {e}");
    }
    for skills in crate::agent_targets::connected_skills_dirs() {
        keep_skills_in(&skills)?;
    }
    Ok(())
}

/// A connected agent's skills as this version has them (an edited one is
/// kept as SKILL.md.bak).
fn keep_skills_in(skills: &Path) -> Result<(), String> {
    let main = skills.join("simplesaurus");
    install_skill(&main, SKILL)?;
    install_skill_files(&main)?;
    install_skill(&skills.join(ADDON_SKILL_DIR), ADDON_SKILL)?;
    let dir = skills.join(DIAGRAM_SKILL_DIR);
    if skill_on(&dir) {
        install_skill(&dir, DIAGRAM_SKILL)?;
    }
    Ok(())
}

/// The switch in Settings: on writes the skill, off takes it out. Claude's
/// folder always follows it (it is where the switch is read from); the other
/// agents' only once they are connected.
#[tauri::command(async)]
pub fn set_diagram_skill(on: bool) -> Result<(), String> {
    let mut dirs = vec![diagram_skill_dir()?];
    for d in crate::agent_targets::connected_skills_dirs().into_iter().map(|d| d.join(DIAGRAM_SKILL_DIR)) {
        if !dirs.contains(&d) {
            dirs.push(d);
        }
    }
    for dir in dirs {
        if on { turn_on_skill(&dir)? } else { turn_off_skill(&dir)? }
    }
    Ok(())
}

/// Connect an agent whose skills live in `skills` (~/.claude/skills for
/// Claude Code; agent_targets.rs has the others): the command, as an agent
/// runs it, then the skill, then the diagram skill unless it's turned off.
pub(crate) fn connect_at(skills: &Path, library: String) -> Result<Connection, String> {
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
    // 2. The skill.
    let dir = skills.join("simplesaurus");
    let skill = install_skill(&dir, SKILL)?;
    install_skill_files(&dir)?;
    // The add-ons skill goes with it, always.
    install_skill(&skills.join(ADDON_SKILL_DIR), ADDON_SKILL)?;
    // The diagram skill goes with it, unless it's turned off: here, or for
    // Claude Code, where the switch in Settings is read from (an agent
    // connected after the switch was turned off gets it turned off too).
    let diagrams = skills.join(DIAGRAM_SKILL_DIR);
    let claude_diagrams = diagram_skill_dir()?;
    if diagrams != claude_diagrams && !skill_on(&claude_diagrams) {
        turn_off_skill(&diagrams)?;
    } else if skill_on(&diagrams) {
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
    #[cfg(unix)]
    fn an_interactive_shell_keeps_only_the_commands_output() {
        // Startup noise before the mark is dropped; the command's own output stays.
        let got = super::interactive("/bin/sh", "echo noise >&2; printf 'a\\nb'").unwrap();
        assert_eq!(got.as_deref(), Ok("a\nb"));
        assert!(super::interactive("/bin/sh", "exit 3").unwrap().is_err());
    }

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
    fn a_new_version_brings_every_skill_up_to_date() {
        let skills = std::env::temp_dir().join(format!("simplesaurus-keep-skills-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&skills);
        install_skill(&skills.join("simplesaurus"), "an older version's").unwrap();
        keep_skills_in(&skills).unwrap();
        for (dir, text) in [("simplesaurus", SKILL), (ADDON_SKILL_DIR, ADDON_SKILL), (DIAGRAM_SKILL_DIR, DIAGRAM_SKILL)] {
            assert_eq!(fs::read_to_string(skills.join(dir).join("SKILL.md")).unwrap(), text);
        }
        assert_eq!(fs::read_to_string(skills.join("simplesaurus/SKILL.md.bak")).unwrap(), "an older version's");
        fs::remove_dir_all(&skills).unwrap();
    }

    #[test]
    fn the_codebase_guide_instructions_go_beside_the_skill() {
        let dir = std::env::temp_dir().join(format!("simplesaurus-guide-skill-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        install_skill_files(&dir).unwrap();
        assert_eq!(fs::read_to_string(dir.join(GUIDE_FILE)).unwrap(), GUIDE_SKILL);
        fs::write(dir.join(GUIDE_FILE), "old").unwrap();
        install_skill_files(&dir).unwrap();
        assert_eq!(fs::read_to_string(dir.join(GUIDE_FILE)).unwrap(), GUIDE_SKILL);
        // The skill names the file it points to.
        assert!(SKILL.contains(GUIDE_FILE));
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_diagram_skill_is_on_until_turned_off_and_stays_off() {
        let dir = std::env::temp_dir().join(format!("simplesaurus-diagram-skill-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        assert!(skill_on(&dir), "on by default");
        turn_on_skill(&dir).unwrap();
        fs::write(dir.join("SKILL.md"), "edited").unwrap();
        turn_on_skill(&dir).unwrap();
        assert!(dir.join("SKILL.md.bak").is_file());
        fs::write(dir.join("notes.txt"), "mine").unwrap();
        turn_off_skill(&dir).unwrap();
        assert!(!skill_on(&dir));
        assert!(!dir.join("SKILL.md").exists() && !dir.join("SKILL.md.bak").exists());
        assert_eq!(fs::read_to_string(dir.join("notes.txt")).unwrap(), "mine");
        // Off twice is fine; on again writes the skill and drops the note.
        turn_off_skill(&dir).unwrap();
        turn_on_skill(&dir).unwrap();
        assert!(skill_on(&dir));
        assert_eq!(fs::read_to_string(dir.join("SKILL.md")).unwrap(), DIAGRAM_SKILL);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn the_command_runs_on_the_bundled_node_without_one_on_the_path() {
        let node = PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../node-runtime")).join(NODE);
        if !node.is_file() {
            eprintln!("skipped: run `npm run fetch:node` first");
            return;
        }
        let home = std::env::temp_dir().join(format!("simplesaurus-node-{}", std::process::id()));
        let _ = fs::remove_dir_all(&home);
        // (A stand-in for the local AI program: any file will do.)
        install_command_in(&home, Some(&node), Some(&node)).unwrap();
        let helper = home.join(".local/share/simplesaurus").join(if cfg!(windows) { "simplesaurus-ai.exe" } else { "simplesaurus-ai" });
        assert!(helper.is_file(), "the local AI program goes beside the command, where it looks for it");
        let copied = home.join(".local/share/simplesaurus").join(NODE);
        assert_eq!(fs::metadata(&copied).unwrap().len(), fs::metadata(&node).unwrap().len());
        let launcher = fs::read_to_string(home.join(".local/bin/simplesaurus")).unwrap();
        assert!(launcher.contains(&copied.display().to_string()));
        // Again: the copy is there already, and is kept.
        let before = fs::metadata(&copied).unwrap().modified().unwrap();
        install_command_in(&home, Some(&node), None).unwrap();
        assert_eq!(fs::metadata(&copied).unwrap().modified().unwrap(), before);
        // Runs with nothing but the system's own folders on the PATH.
        let out = Command::new(home.join(".local/bin/simplesaurus")).arg("help").env("PATH", "/usr/bin:/bin").env("HOME", &home).output().unwrap();
        assert!(out.status.success(), "{}", String::from_utf8_lossy(&out.stderr));
        assert!(String::from_utf8_lossy(&out.stdout).contains("simplesaurus"));
        fs::remove_dir_all(&home).unwrap();
    }

    #[test]
    fn the_command_the_app_installed_is_kept_up_to_date_and_no_other() {
        let home = std::env::temp_dir().join(format!("simplesaurus-keep-{}", std::process::id()));
        let _ = fs::remove_dir_all(&home);
        // (A stand-in for the bundled Node.js: any file will do.)
        fs::create_dir_all(&home).unwrap();
        let node = home.join("node-stand-in");
        fs::write(&node, "#!/bin/sh\n").unwrap();
        let script = home.join(".local/share/simplesaurus/simplesaurus.mjs");
        let launcher = home.join(".local/bin/simplesaurus");
        // None installed: none is made.
        assert!(!keep_command_in(&home, Some(&node), None).unwrap());
        assert!(!launcher.exists());
        // A developer's own: left as it is.
        fs::create_dir_all(launcher.parent().unwrap()).unwrap();
        let own = "#!/bin/sh\nexec node /src/cli/dist/simplesaurus.mjs \"$@\"\n";
        fs::write(&launcher, own).unwrap();
        assert!(!keep_command_in(&home, Some(&node), None).unwrap());
        assert_eq!(fs::read_to_string(&launcher).unwrap(), own);
        // The app's, from an older version: brought up to date, once.
        install_command_in(&home, Some(&node), None).unwrap();
        fs::write(&script, "// an older version").unwrap();
        assert!(keep_command_in(&home, Some(&node), None).unwrap());
        assert_eq!(fs::read_to_string(&script).unwrap(), CLI);
        assert!(!keep_command_in(&home, Some(&node), None).unwrap());
        fs::remove_dir_all(&home).unwrap();
    }

    #[test]
    fn the_command_turns_it_off_the_same_way() {
        let cli = include_str!("../../cli/skills.ts");
        assert!(cli.contains(&format!("\"{TURNED_OFF}\"")) && cli.contains(&format!("\"{DIAGRAM_SKILL_DIR}\"")));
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
        let r = super::connect_at(&super::home().unwrap().join(".claude/skills"), lib).unwrap();
        println!("command={} same_library={} skill={} path={} detail={}", r.command, r.same_library, r.skill, r.skill_path, r.detail);
    }
}
