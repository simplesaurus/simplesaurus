// Agents started from the app's agent button: "Request review" and "Address
// suggestions". Claude Code's are here; Kiro's are in kiro_agent.rs. Claude's (src/ai-actions.ts writes what they are asked). Each runs as
// a Claude Code background session (`claude --bg`), so it appears in
// `claude agents` and can be opened with `claude attach`. It may only run
// the simplesaurus command and read files: anything else is refused
// without asking (`--permission-mode dontAsk`), so it never stops to wait
// for a permission nobody is there to give.
//
// "Address suggestions" goes back to the session that wrote the document
// when it can (`--resume`). Claude Code continues a session under the same
// id only when it isn't running; a background session that has finished is
// stopped first (its conversation is kept), and one that is busy or open in
// a terminal is left alone: Claude Code then starts a copy that knows
// everything the original did.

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
                let finished = s.get("kind").and_then(Value::as_str) == Some("background") && s.get("state").and_then(Value::as_str) == Some("done");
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
    Ok(Started { id, copy: text.contains("started a copy"), resumed: back.is_some() })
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
