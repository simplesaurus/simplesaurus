// "Start agent here", from a document's or a folder's menu (the files tree
// and the home page): a terminal window opens in that folder of the
// library with the agent chosen in Settings → Agents running in it, to
// talk to as usual. Started from a document, the agent is first told
// which one. When the agent ends, the terminal's shell stays.

use std::path::{Path, PathBuf};
use std::process::Command;

use crate::claude::find;
use crate::library::{doc_path, library_dir, valid_folder};

/// What runs in the terminal: the agent's program, and its first words.
fn agent_command(agent: &str, doc: Option<(&str, &Path)>) -> Result<Vec<String>, String> {
    let first = doc.map(|(id, path)| {
        format!("We're working on the Simplesaurus document {id} ({}). Read it, then wait for what I ask.", path.display())
    });
    let mut argv = match agent {
        "claude" => vec![find("claude").map_err(|_| "Claude Code isn't installed on this computer (the claude command wasn't found).".to_string())?],
        "kiro" => vec![find("kiro-cli").map_err(|_| "Kiro CLI isn't installed on this computer (the kiro-cli command wasn't found).".to_string())?, "chat".into()],
        _ => return Err(format!("Simplesaurus can't start {agent} in a terminal yet")),
    };
    argv.extend(first);
    Ok(argv)
}

/// The terminals tried on Linux, in order, and how each is told to run a
/// program (its arguments before the program's own).
const LINUX_TERMINALS: &[(&str, &[&str])] = &[
    ("ptyxis", &["--new-window", "--"]),
    ("gnome-terminal", &["--"]),
    ("konsole", &["-e"]),
    ("xfce4-terminal", &["-x"]),
    ("kitty", &[]),
    ("alacritty", &["-e"]),
    ("wezterm", &["start", "--"]),
    ("foot", &[]),
    ("x-terminal-emulator", &["-e"]),
    ("xterm", &["-e"]),
];

/// The shell line that runs `argv` in `dir` and then leaves a shell open.
/// (sh's own arguments carry the paths and words, so nothing is quoted.)
fn in_dir_then_shell(dir: &Path, argv: &[String]) -> Vec<String> {
    let mut out = vec!["sh".into(), "-c".into(), r#"cd "$1" && shift && "$@"; exec "${SHELL:-sh}""#.into(), "sh".into(), dir.display().to_string()];
    out.extend(argv.iter().cloned());
    out
}

/// A string as one word for a POSIX shell.
fn sh_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', r"'\''"))
}

/// Wait for a started program in the background, so it leaves no zombie
/// (a terminal's launcher often ends at once, handing over to its server).
fn reap(mut child: std::process::Child) {
    std::thread::spawn(move || {
        let _ = child.wait();
    });
}

/// Whether Windows' command line takes these words as they are: a name with
/// one of these characters in it could be read as another command.
#[cfg_attr(not(windows), allow(dead_code))]
fn plain_for_cmd<'a>(mut words: impl Iterator<Item = &'a str>) -> bool {
    words.all(|w| !w.chars().any(|c| matches!(c, '&' | '|' | '<' | '>' | '^' | '%' | '!' | '"') || c.is_control()))
}

fn open_terminal(dir: &Path, argv: &[String]) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let line = format!("cd {} && {}", sh_quote(&dir.display().to_string()), argv.iter().map(|a| sh_quote(a)).collect::<Vec<_>>().join(" "));
        let script = format!("tell application \"Terminal\"\nactivate\ndo script \"{}\"\nend tell", line.replace('\\', "\\\\").replace('"', "\\\""));
        let child = crate::quiet::quiet(Command::new("osascript")).args(["-e", &script]).spawn().map_err(|e| format!("couldn't open Terminal: {e}"))?;
        reap(child);
        return Ok(());
    }
    #[cfg(windows)]
    {
        if !plain_for_cmd(argv.iter().map(String::as_str).chain([&*dir.to_string_lossy()])) {
            return Err("An agent can't be started here: the document's or folder's name has one of & | < > ^ % ! \" in it, which Windows' command line would misread. Rename it, then try again.".into());
        }
        // `start` opens a console window of its own, in `dir`.
        let words: Vec<String> = argv.iter().map(|a| format!("\"{}\"", a.replace('"', "'"))).collect();
        let mut cmd = crate::quiet::quiet(Command::new("cmd"));
        cmd.args(["/c", "start", "Simplesaurus agent", "/D"]).arg(dir).args(["cmd", "/k"]).args(words);
        reap(cmd.spawn().map_err(|e| format!("couldn't open a terminal: {e}"))?);
        return Ok(());
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let _ = sh_quote;
        let run = in_dir_then_shell(dir, argv);
        for (term, how) in LINUX_TERMINALS {
            let Ok(program) = find(term) else { continue };
            let mut cmd = crate::quiet::quiet(Command::new(program));
            cmd.args(*how).args(&run).current_dir(dir);
            if let Some(p) = crate::agents::login_path() {
                cmd.env("PATH", p);
            }
            if let Ok(child) = cmd.spawn() {
                reap(child);
                return Ok(());
            }
        }
        Err("No terminal program was found to open the agent in.".into())
    }
}

/// Open a terminal in `folder` of the library ("" for the library itself),
/// or in the folder of document `doc`, running `agent` (claude or kiro).
#[tauri::command(async)]
pub fn start_agent_here(agent: String, folder: String, doc: Option<String>) -> Result<(), String> {
    let root = library_dir()?;
    let (dir, doc): (PathBuf, Option<(String, PathBuf)>) = match doc {
        Some(id) => {
            let path = doc_path(&id)?;
            (path.parent().map(Path::to_path_buf).unwrap_or_else(|| root.clone()), Some((id, path)))
        }
        None => {
            let folder = folder.trim_matches('/');
            if !valid_folder(folder) {
                return Err(format!("invalid folder: {folder}"));
            }
            (root.join(folder), None)
        }
    };
    let argv = agent_command(&agent, doc.as_ref().map(|(id, p)| (id.as_str(), p.as_path())))?;
    open_terminal(&dir, &argv)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_terminal_runs_the_agent_in_the_folder_then_a_shell() {
        let run = in_dir_then_shell(Path::new("/lib/Work it"), &["/bin/claude".into(), "it's here".into()]);
        assert_eq!(run[..2], ["sh".to_string(), "-c".to_string()]);
        assert_eq!(run[3..], ["sh", "/lib/Work it", "/bin/claude", "it's here"].map(String::from));
        // The words reach the program as they are: run it with echo.
        let out = crate::quiet::quiet(Command::new(&run[0])).args(&run[1..3]).arg("sh").arg("/").args(["echo", "a b", "it's"]).env("SHELL", "true").output().unwrap();
        assert_eq!(String::from_utf8_lossy(&out.stdout), "a b it's\n");
        assert_eq!(sh_quote("it's"), r"'it'\''s'");
    }

    #[test]
    fn an_unknown_agent_is_refused() {
        assert!(agent_command("other", None).is_err());
    }

    #[test]
    fn a_name_that_windows_would_run_is_refused() {
        assert!(plain_for_cmd(["claude", "We're working on Notes/Plan (2).md. Read it."].into_iter()));
        for bad in ["plan&calc&.md", "a|b", "100%PATH%", "a^b", "a>b", "a\"b", "a\nb"] {
            assert!(!plain_for_cmd(["claude", bad].into_iter()), "{bad}");
        }
    }
}
