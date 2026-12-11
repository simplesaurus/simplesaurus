// Agents started from the app's agent button: "Request review" and "Address
// suggestions". Claude Code's are here; Kiro's are in kiro_agent.rs. Claude's (src/ai-actions.ts writes what they are asked). Each runs as
// a Claude Code background session (`claude --bg`), so it appears in
// `claude agents`, and is shown at once in a terminal window of its own
// (`claude attach`), so what it does is seen as it does it. Closing that
// window leaves the session working. It may only run
// the simplesaurus command and read files: anything else is refused
// without asking (`--permission-mode dontAsk`), so it never stops to wait
// for a permission nobody is there to give.
//
// "Address suggestions" goes back to the session that wrote the document
// when it can (`--resume`). Claude Code continues a session under the same
// id only when it isn't running; a background session that has finished is
// stopped first (its conversation is kept). One that is busy or open in a
// terminal can't be continued as itself: Claude Code would start a copy
// that knows everything the original did. So the app asks first
// (`session_in_use`) and holds the request until the session is free
// (src/ai-actions.ts), unless the person asks for the copy.

use serde::Serialize;
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::OnceLock;

use crate::claude::{find, home, interactive, shell};

/// What the agent may do: the simplesaurus command, and reading.
const ALLOWED: &[&str] = &["Bash(simplesaurus *)", "Read", "Grep", "Glob"];

#[derive(Serialize)]
pub struct Started {
    /// The short id `claude agents` lists.
    pub id: String,
    /// Resumed as a copy, because the session was busy or open elsewhere.
    pub copy: bool,
    /// Resumed the session asked for (false: a new session).
    pub resumed: bool,
    /// Opened in a terminal window (false: none was found to open; it
    /// works unseen, and `claude attach <id>` shows it).
    pub shown: bool,
}

#[derive(Serialize)]
pub struct AgentState {
    /// Claude Code's word: "working", "blocked", "done", …
    pub state: String,
}

/// The agents the button can start: those on this computer with the
/// Simplesaurus skill installed, Claude Code first.
#[tauri::command(async)]
pub fn runnable_agents() -> Vec<String> {
    let mut out = Vec::new();
    if claude_ready() {
        out.push("claude".to_string());
    }
    if crate::kiro_agent::ready() {
        out.push("kiro".to_string());
    }
    out
}

/// Start an agent on a document: Claude Code (going back to `resume`, its
/// session, when it can) or Kiro (always a new session).
#[tauri::command(async)]
pub fn start_agent(agent: String, library: String, name: String, prompt: String, resume: Option<String>) -> Result<Started, String> {
    match agent.as_str() {
        "claude" => start_claude_agent(library, name, prompt, resume),
        "kiro" => crate::kiro_agent::start(&library, &prompt, login_path()),
        _ => Err(format!("Simplesaurus can't start {agent} from a document yet")),
    }
}

/// Why a Claude Code session can't be continued as itself now: "busy" (it
/// is working, or waiting for an answer) or "open" (in a terminal, doing
/// nothing). None when it can be.
#[tauri::command(async)]
pub fn session_in_use(session: String) -> Option<String> {
    in_use(&sessions(), &session).map(str::to_string)
}

fn in_use(sessions: &[Value], session: &str) -> Option<&'static str> {
    let text = |s: &Value, key: &str| s.get(key).and_then(Value::as_str).map(str::to_string);
    sessions
        .iter()
        .filter(|s| text(s, "sessionId").as_deref() == Some(session))
        .find_map(|s| match (text(s, "kind").as_deref(), text(s, "state").as_deref(), text(s, "status").as_deref()) {
            // Finished in the background: `start_claude_agent` stops it and it continues.
            (Some("background"), Some("done" | "failed"), _) => None,
            (Some("background"), ..) | (_, _, Some("busy")) => Some("busy"),
            _ => Some("open"),
        })
}

/// Where an agent the app started is up to; None once it's gone.
#[tauri::command(async)]
pub fn agent_state(agent: String, id: String) -> Option<AgentState> {
    match agent.as_str() {
        "claude" => claude_agent_state(id),
        "kiro" => crate::kiro_agent::state(&id),
        _ => None,
    }
}

#[tauri::command(async)]
pub fn stop_agent(agent: String, id: String) -> Result<(), String> {
    if !id.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err("not an agent id".into());
    }
    match agent.as_str() {
        "claude" => stop_claude_agent(id),
        "kiro" => crate::kiro_agent::stop(&id),
        _ => Err(format!("unknown agent “{agent}”")),
    }
}

/// Claude Code and the Simplesaurus skill are both there.
fn claude_ready() -> bool {
    claude_program().is_ok() && home().is_ok_and(|h| h.join(".claude/skills/simplesaurus/SKILL.md").is_file())
}

/// The user's PATH as a login shell has it, so the agent finds the
/// simplesaurus command (the app may have been started with less).
/// Found once: each takes a login shell, and the app asks after a running
/// agent every few seconds.
pub(crate) fn login_path() -> Option<String> {
    static PATH: OnceLock<Option<String>> = OnceLock::new();
    // Interactive first: a login shell alone may lack ~/.zshrc's additions (claude.rs `shell`).
    PATH.get_or_init(|| {
        if cfg!(windows) {
            return None;
        }
        let sh = std::env::var("SHELL").unwrap_or_else(|_| "/bin/sh".into());
        let cmd = "printf %s \"$PATH\"";
        interactive(&sh, cmd).and_then(Result::ok).or_else(|| shell(cmd).ok()).filter(|p| !p.is_empty())
    })
    .clone()
}

fn claude_program() -> Result<String, String> {
    static FOUND: OnceLock<String> = OnceLock::new();
    if let Some(p) = FOUND.get() {
        return Ok(p.clone());
    }
    let p = find("claude").map_err(|_| "Claude Code isn't installed on this computer (the claude command wasn't found).".to_string())?;
    Ok(FOUND.get_or_init(|| p).clone())
}

fn claude(args: &[&str], cwd: Option<&Path>) -> Result<std::process::Output, String> {
    let mut cmd = crate::quiet::quiet(Command::new(claude_program()?));
    cmd.args(args);
    if let Some(dir) = cwd {
        cmd.current_dir(dir);
    }
    if let Some(path) = login_path() {
        cmd.env("PATH", path);
    }
    cmd.output().map_err(|e| format!("couldn't start Claude Code: {e}"))
}

/// Claude Code's sessions, running and finished.
fn sessions() -> Vec<Value> {
    claude(&["agents", "--json", "--all"], None)
        .ok()
        .and_then(|o| serde_json::from_slice::<Value>(&o.stdout).ok())
        .and_then(|v| v.as_array().cloned())
        .unwrap_or_default()
}

/// The folder a session was started in, from its transcript
/// (~/.claude/projects/<folder>/<id>.jsonl): resuming must happen there.
fn session_folder(projects: &Path, session: &str) -> Option<PathBuf> {
    for dir in std::fs::read_dir(projects).ok()?.flatten() {
        let file = dir.path().join(format!("{session}.jsonl"));
        let Ok(text) = std::fs::read_to_string(&file) else { continue };
        for line in text.lines().take(200) {
            let cwd = serde_json::from_str::<Value>(line).ok().and_then(|v| v.get("cwd").and_then(Value::as_str).map(PathBuf::from));
            if let Some(cwd) = cwd.filter(|c| c.is_dir()) {
                return Some(cwd);
            }
        }
    }
    None
}

/// The short id in what `claude --bg` prints ("backgrounded · fa10e136 · name").
fn started_id(out: &str) -> Option<String> {
    let at = out.find("backgrounded · ")? + "backgrounded · ".len();
    let id: String = out[at..].chars().take_while(|c| c.is_ascii_hexdigit()).collect();
    (id.len() >= 8).then_some(id)
}

/// Start Claude Code on a document. `resume`: the session to go back to,
/// if it can be found on this computer; else a new session in the library.
fn start_claude_agent(library: String, name: String, prompt: String, resume: Option<String>) -> Result<Started, String> {
    let lib = PathBuf::from(&library);
    let projects = home()?.join(".claude/projects");
    let back = resume.filter(|s| s.chars().all(|c| c.is_ascii_hexdigit() || c == '-')).and_then(|s| session_folder(&projects, &s).map(|dir| (s, dir)));
    let mut args: Vec<String> = vec!["--bg".into()];
    let cwd = match &back {
        Some((session, dir)) => {
            // Finished in the background: stop it, so it continues as itself.
            for s in sessions() {
                let same = s.get("sessionId").and_then(Value::as_str) == Some(session.as_str());
                let finished = s.get("kind").and_then(Value::as_str) == Some("background") && matches!(s.get("state").and_then(Value::as_str), Some("done" | "failed"));
                if same && finished {
                    if let Some(short) = s.get("id").and_then(Value::as_str) {
                        let _ = claude(&["stop", short], None);
                    }
                }
            }
            args.extend(["--resume".into(), session.clone()]);
            dir.clone()
        }
        None => {
            args.extend(["--name".into(), name]);
            lib.clone()
        }
    };
    args.extend(["--permission-mode".into(), "dontAsk".into(), "--add-dir".into(), library.clone(), "--allowedTools".into()]);
    args.extend(ALLOWED.iter().map(|s| (*s).to_string()));
    args.extend(["--".into(), prompt]);
    let refs: Vec<&str> = args.iter().map(String::as_str).collect();
    let out = claude(&refs, Some(&cwd))?;
    let text = format!("{}\n{}", String::from_utf8_lossy(&out.stdout), String::from_utf8_lossy(&out.stderr));
    // src/ai-actions.ts matches how this begins, to start a new session instead.
    if text.contains("Workspace not trusted") {
        return Err(format!(
            "Claude Code hasn't been allowed to work in {} yet. Open a terminal there, run claude once and accept, then try again.",
            cwd.display()
        ));
    }
    let id = started_id(&text).ok_or_else(|| text.trim().lines().last().unwrap_or("Claude Code didn't start").to_string())?;
    let shown = show_in_terminal(&id);
    Ok(Started { id, copy: text.contains("started a copy"), resumed: back.is_some(), shown })
}

/// Terminal programs on Linux, most general first, each with what goes
/// between its name and the command to run in it.
const TERMINALS: &[(&str, &[&str])] = &[
    ("x-terminal-emulator", &["-e"]),
    ("gnome-terminal", &["--"]),
    ("ptyxis", &["--"]),
    ("kgx", &["-e"]),
    ("konsole", &["-e"]),
    ("xfce4-terminal", &["-x"]),
    ("ghostty", &["-e"]),
    ("kitty", &[]),
    ("alacritty", &["-e"]),
    ("wezterm", &["start", "--"]),
    ("foot", &[]),
    ("xterm", &["-e"]),
];

/// The program and arguments that open a terminal window running
/// `claude attach <id>`. `found`: where a program is, if it is on this computer.
fn terminal_command(os: &str, claude: &str, id: &str, found: &dyn Fn(&str) -> Option<String>) -> Option<(String, Vec<String>)> {
    match os {
        "macos" => {
            // (AppleScript's string, holding the shell's: the program's path quoted for both.)
            let line = format!("'{}' attach {id}", claude.replace('\'', "'\\''")).replace('\\', "\\\\").replace('"', "\\\"");
            let script = format!("tell application \"Terminal\"\nactivate\ndo script \"{line}\"\nend tell");
            Some(("osascript".into(), vec!["-e".into(), script]))
        }
        // `start` gives the new program a console window of its own.
        "windows" => Some(("cmd".into(), ["/C", "start", "Claude", "cmd", "/K", claude, "attach", id].map(String::from).to_vec())),
        _ => TERMINALS.iter().find_map(|(name, before)| {
            let program = found(name)?;
            let mut args: Vec<String> = before.iter().map(|s| (*s).to_string()).collect();
            args.extend([claude.to_string(), "attach".to_string(), id.to_string()]);
            Some((program, args))
        }),
    }
}

/// Open a terminal window on a session. False when none could be opened.
fn show_in_terminal(id: &str) -> bool {
    let Ok(claude) = claude_program() else { return false };
    // The terminals on this computer, asked for in one go (each question is a login shell).
    let here: Vec<String> = if cfg!(any(windows, target_os = "macos")) {
        Vec::new()
    } else {
        let names: Vec<&str> = TERMINALS.iter().map(|(name, _)| *name).collect();
        shell(&format!("for t in {}; do command -v \"$t\"; done; true", names.join(" "))).map(|out| out.lines().map(str::to_string).collect()).unwrap_or_default()
    };
    let found = |name: &str| here.iter().find(|p| Path::new(p).file_name().and_then(|f| f.to_str()) == Some(name)).cloned();
    let Some((program, args)) = terminal_command(std::env::consts::OS, &claude, id, &found) else { return false };
    let mut cmd = crate::quiet::quiet(Command::new(program));
    cmd.args(args).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
    if let Some(path) = login_path() {
        cmd.env("PATH", path);
    }
    match cmd.spawn() {
        Ok(mut child) => {
            // (Waited for, so it doesn't stay behind as a dead process.)
            std::thread::spawn(move || drop(child.wait()));
            true
        }
        Err(_) => false,
    }
}

fn claude_agent_state(id: String) -> Option<AgentState> {
    sessions()
        .into_iter()
        .find(|s| s.get("id").and_then(Value::as_str) == Some(id.as_str()))
        .map(|s| AgentState { state: s.get("state").and_then(Value::as_str).unwrap_or("working").to_string() })
}

fn stop_claude_agent(id: String) -> Result<(), String> {
    let out = claude(&["stop", &id], None)?;
    if out.status.success() { Ok(()) } else { Err(String::from_utf8_lossy(&out.stderr).trim().to_string()) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_session_working_or_open_is_in_use_and_a_finished_one_is_not() {
        let all: Vec<Value> = serde_json::from_str(
            r#"[
              {"sessionId":"a","kind":"background","state":"working"},
              {"sessionId":"b","kind":"background","state":"blocked","status":"idle"},
              {"sessionId":"c","kind":"background","state":"done"},
              {"sessionId":"d","kind":"interactive","status":"busy"},
              {"sessionId":"e","kind":"interactive","status":"idle"},
              {"sessionId":"f","kind":"background","state":"failed"}
            ]"#,
        )
        .unwrap();
        let got: Vec<_> = ["a", "b", "c", "d", "e", "f", "not-listed"].iter().map(|s| in_use(&all, s)).collect();
        assert_eq!(got, [Some("busy"), Some("busy"), None, Some("busy"), Some("open"), None, None]);
    }

    #[test]
    fn a_terminal_window_is_opened_on_the_session() {
        let only = |have: &'static str| move |name: &str| (name == have).then(|| format!("/usr/bin/{name}"));
        let args = |v: &[&str]| v.iter().map(|s| (*s).to_string()).collect::<Vec<_>>();
        assert_eq!(terminal_command("linux", "/bin/claude", "fa10e136", &only("gnome-terminal")), Some(("/usr/bin/gnome-terminal".into(), args(&["--", "/bin/claude", "attach", "fa10e136"]))));
        assert_eq!(terminal_command("linux", "/bin/claude", "fa10e136", &only("kitty")), Some(("/usr/bin/kitty".into(), args(&["/bin/claude", "attach", "fa10e136"]))));
        assert_eq!(terminal_command("linux", "/bin/claude", "fa10e136", &|_| None), None);
        let (program, mac) = terminal_command("macos", "/Users/a b/claude", "fa10e136", &|_| None).unwrap();
        assert_eq!(program, "osascript");
        assert!(mac[1].contains("do script \"'/Users/a b/claude' attach fa10e136\""), "{}", mac[1]);
        let (program, win) = terminal_command("windows", "C:\\x\\claude.exe", "fa10e136", &|_| None).unwrap();
        assert_eq!((program.as_str(), win.last().map(String::as_str)), ("cmd", Some("fa10e136")));
    }

    #[test]
    fn reads_the_id_claude_prints() {
        assert_eq!(started_id("Starting background service…\nbackgrounded · fa10e136 · ss-probe\n  claude agents").as_deref(), Some("fa10e136"));
        assert_eq!(started_id("note: … started a copy as 238c32cd.\nbackgrounded · 238c32cd\n").as_deref(), Some("238c32cd"));
        assert_eq!(started_id("Workspace not trusted."), None);
    }

    #[test]
    fn finds_the_folder_a_session_started_in() {
        let tmp = std::env::temp_dir().join(format!("ss-agents-{}", std::process::id()));
        let projects = tmp.join("projects");
        let work = tmp.join("work");
        std::fs::create_dir_all(projects.join("-work")).unwrap();
        std::fs::create_dir_all(&work).unwrap();
        let line = serde_json::json!({ "type": "user", "cwd": work.to_string_lossy() }).to_string();
        std::fs::write(projects.join("-work/5fa0040a-339a.jsonl"), format!("{{\"type\":\"summary\"}}\n{line}\n")).unwrap();
        assert_eq!(session_folder(&projects, "5fa0040a-339a"), Some(work));
        assert_eq!(session_folder(&projects, "00000000-0000"), None);
        let _ = std::fs::remove_dir_all(tmp);
    }
}
