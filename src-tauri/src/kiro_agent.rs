// Kiro agents started from the app's agent button ("Request review",
// "Address suggestions"), as agents.rs starts Claude Code's.
//
// Each runs `kiro-cli chat --v3 --no-interactive` (kiro.dev/docs/cli/headless)
// with the `simplesaurus` custom agent this file installs in ~/.kiro/agents.
// That agent's permission rules (kiro.dev/docs/permissions) allow the shell
// only for `simplesaurus …` and allow reading files; in a non-interactive run
// anything needing approval is refused, so it never waits for an answer
// nobody is there to give. Kiro splits compound commands (`a && b`) and
// checks each part, so `simplesaurus x; rm …` is refused too.
//
// Kiro has no list of background sessions like `claude agents`, so the app
// keeps the process it started and asks it whether it has finished. Its
// output (JSON lines) goes to a log under the app's cache, for when it goes
// wrong. It always starts a new session: the AI use line records Claude Code
// sessions only, so there is no Kiro session to go back to.

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Mutex, OnceLock};

use crate::agents::{AgentState, Started};
use crate::claude::{find, home};

/// The custom agent, as this version of Simplesaurus has it.
pub(crate) const KIRO_AGENT: &str = r#"{
  "name": "simplesaurus",
  "description": "Started by Simplesaurus to review a document or deal with its notes and suggestions. It may only run the simplesaurus command and read files.",
  "prompt": "You work on the user's Simplesaurus documents through the simplesaurus command, following the Simplesaurus skill. You can run no command except simplesaurus, and you change documents only through it.",
  "tools": ["read", "shell"],
  "permissions": {
    "rules": [
      { "capability": "shell", "match": ["simplesaurus *"], "effect": "allow" },
      { "capability": "fs_read", "effect": "allow" }
    ]
  },
  "resources": ["skill://~/.kiro/skills/*/SKILL.md"]
}
"#;

fn agent_file(home: &Path) -> PathBuf {
    home.join(".kiro").join("agents").join("simplesaurus.json")
}

/// Write the custom agent, unless it's there as this version has it.
pub(crate) fn install_agent(home: &Path) -> Result<(), String> {
    let file = agent_file(home);
    if fs::read_to_string(&file).is_ok_and(|t| t == KIRO_AGENT) {
        return Ok(());
    }
    fs::create_dir_all(file.parent().unwrap()).map_err(|e| e.to_string())?;
    fs::write(&file, KIRO_AGENT).map_err(|e| e.to_string())
}

fn program() -> Result<String, String> {
    static FOUND: OnceLock<String> = OnceLock::new();
    if let Some(p) = FOUND.get() {
        return Ok(p.clone());
    }
    let p = find("kiro-cli").map_err(|_| "Kiro CLI isn't installed on this computer (the kiro-cli command wasn't found).".to_string())?;
    Ok(FOUND.get_or_init(|| p).clone())
}

/// Kiro CLI and the Simplesaurus skill are both there.
pub(crate) fn ready() -> bool {
    program().is_ok() && home().is_ok_and(|h| h.join(".kiro/skills/simplesaurus/SKILL.md").is_file())
}

fn running() -> &'static Mutex<HashMap<String, Child>> {
    static RUNNING: OnceLock<Mutex<HashMap<String, Child>>> = OnceLock::new();
    RUNNING.get_or_init(Default::default)
}

fn log_dir() -> Result<PathBuf, String> {
    Ok(dirs::cache_dir().ok_or("no cache folder")?.join("simplesaurus").join("kiro-agents"))
}

/// The arguments for a run; the prompt goes on standard input.
fn args() -> Vec<&'static str> {
    vec!["chat", "--v3", "--no-interactive", "--agent", "simplesaurus", "--output-format", "stream-json"]
}

pub(crate) fn start(library: &str, prompt: &str, path: Option<String>) -> Result<Started, String> {
    install_agent(&home()?)?;
    let logs = log_dir()?;
    fs::create_dir_all(&logs).map_err(|e| e.to_string())?;
    let stamp = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let log = fs::File::create(logs.join(format!("{stamp}.jsonl"))).map_err(|e| e.to_string())?;
    let err = log.try_clone().map_err(|e| e.to_string())?;
    let mut cmd = crate::quiet::quiet(Command::new(program()?));
    cmd.args(args()).current_dir(library).stdin(Stdio::piped()).stdout(log).stderr(err);
    if let Some(p) = path {
        cmd.env("PATH", p);
    }
    // Its own process group, so Stop ends what it started too.
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        cmd.process_group(0);
    }
    let mut child = cmd.spawn().map_err(|e| format!("couldn't start Kiro: {e}"))?;
    {
        use std::io::Write;
        let mut stdin = child.stdin.take().ok_or("couldn't give Kiro its instructions")?;
        stdin.write_all(prompt.as_bytes()).map_err(|e| format!("couldn't give Kiro its instructions: {e}"))?;
    }
    let id = format!("{:x}", child.id());
    running().lock().unwrap().insert(id.clone(), child);
    Ok(Started { id, copy: false, resumed: false, shown: false })
}

pub(crate) fn state(id: &str) -> Option<AgentState> {
    let mut all = running().lock().unwrap();
    let child = all.get_mut(id)?;
    match child.try_wait() {
        Ok(None) => Some(AgentState { state: "working".into() }),
        _ => {
            all.remove(id);
            None
        }
    }
}

pub(crate) fn stop(id: &str) -> Result<(), String> {
    let Some(mut child) = running().lock().unwrap().remove(id) else { return Ok(()) };
    #[cfg(unix)]
    {
        // The whole group: kiro-cli and the commands it is running.
        unsafe { libc::kill(-(child.id() as i32), libc::SIGTERM) };
    }
    let _ = child.kill();
    let _ = child.wait();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_agent_may_only_run_the_command_and_read() {
        let v: serde_json::Value = serde_json::from_str(KIRO_AGENT).expect("valid JSON");
        assert_eq!(v["name"], "simplesaurus");
        let rules = v["permissions"]["rules"].as_array().unwrap();
        let shell: Vec<_> = rules.iter().filter(|r| r["capability"] == "shell").collect();
        assert_eq!(shell.len(), 1);
        assert_eq!(shell[0]["match"], serde_json::json!(["simplesaurus *"]));
        assert!(rules.iter().all(|r| r["effect"] == "allow" && ["shell", "fs_read"].contains(&r["capability"].as_str().unwrap())));
        assert!(!v["tools"].as_array().unwrap().iter().any(|t| t == "write" || t == "*" || t == "@builtin"));
    }

    #[test]
    fn installs_the_agent_once() {
        let home = std::env::temp_dir().join(format!("simplesaurus-kiro-agent-{}", std::process::id()));
        let _ = fs::remove_dir_all(&home);
        install_agent(&home).unwrap();
        assert_eq!(fs::read_to_string(agent_file(&home)).unwrap(), KIRO_AGENT);
        fs::write(agent_file(&home), "old").unwrap();
        install_agent(&home).unwrap();
        assert_eq!(fs::read_to_string(agent_file(&home)).unwrap(), KIRO_AGENT);
        fs::remove_dir_all(&home).unwrap();
    }

    #[test]
    fn runs_headless_with_the_agent() {
        let a = args();
        assert!(a.contains(&"--no-interactive") && a.contains(&"--v3"));
        assert!(!a.iter().any(|x| x.starts_with("--trust")), "nothing beyond the agent's own rules is trusted");
    }

    /// Starts Kiro on this computer, read-only: cargo test live_kiro -- --ignored --nocapture
    #[test]
    #[ignore]
    fn live_kiro() {
        let lib = home().unwrap().join("Simplesaurus").display().to_string();
        let prompt = "Run `simplesaurus path`, then try `ls /` (it should be refused), then stop. Change nothing.";
        let started = start(&lib, prompt, crate::agents::login_path()).unwrap();
        let t = std::time::Instant::now();
        while state(&started.id).is_some() {
            assert!(t.elapsed().as_secs() < 240, "still running");
            std::thread::sleep(std::time::Duration::from_millis(500));
        }
        let newest = fs::read_dir(log_dir().unwrap()).unwrap().flatten().max_by_key(|e| e.metadata().unwrap().modified().unwrap()).unwrap().path();
        let log = fs::read_to_string(newest).unwrap();
        assert!(log.contains("\"runFinished\""), "{log}");
        assert!(log.contains("/Simplesaurus"), "simplesaurus path ran");
        println!("{}", log.lines().filter(|l| l.contains("runFinished")).collect::<String>());
        // Stop on something already gone is fine.
        stop(&started.id).unwrap();
    }
}
