//! An add-on's skill for agents, installed from its page in Settings beside
//! the Simplesaurus skill: in Claude Code's skills folder and every connected
//! agent's (agent_targets.rs), as `simplesaurus-addon-<id>/SKILL.md`. Its text
//! is the add-on's skill file (contributes.skill), with a header saying what
//! it is and the commands that run it, the same as `simplesaurus addon <id>
//! skill` gives (cli/addons.ts `skillText`).
//!
//! It is kept up to date at launch while installed, and taken out when the
//! add-on is removed.

use crate::addons::{folder, program_in};
use std::fs;
use std::path::{Path, PathBuf};

/// The most of an add-on's skill file put in an agent's instructions.
const MAX_SKILL: usize = 64 * 1024;

pub fn dir_name(id: &str) -> String {
    format!("simplesaurus-addon-{id}")
}

/// One line, at most `max` characters, for the skill's front matter.
fn line(s: &str, max: usize) -> String {
    s.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(max).collect()
}

/// The SKILL.md for the add-on in `dir`, from its addon.json and skill file.
pub fn skill_text(dir: &Path) -> Result<String, String> {
    let manifest: serde_json::Value = serde_json::from_str(&fs::read_to_string(dir.join("addon.json")).map_err(|e| format!("couldn't read its addon.json: {e}"))?).map_err(|_| "its addon.json isn't JSON".to_string())?;
    let s = |k: &str| manifest.get(k).and_then(|v| v.as_str()).unwrap_or("").trim().to_owned();
    let (id, name, description) = (s("id"), s("name"), s("description"));
    let c = manifest.get("contributes");
    let skill = c.and_then(|c| c.get("skill")).and_then(|v| v.as_str()).ok_or("it has no skill")?;
    let file = program_in(dir, skill)?;
    let mut own = fs::read_to_string(&file).map_err(|e| format!("couldn't read its skill: {e}"))?;
    if own.len() > MAX_SKILL {
        let mut at = MAX_SKILL;
        while !own.is_char_boundary(at) {
            at -= 1;
        }
        own.truncate(at);
    }
    let commands: Vec<String> = c
        .and_then(|c| c.get("commands"))
        .and_then(|v| v.as_array())
        .map(|list| {
            list.iter()
                .filter_map(|cmd| {
                    let cid = cmd.get("id")?.as_str()?;
                    let what = cmd.get("description").or(cmd.get("title")).and_then(|v| v.as_str()).unwrap_or("");
                    Some(format!("- `simplesaurus addon {id} {cid} --doc <doc> …`: {}", line(what, 200)))
                })
                .collect()
        })
        .unwrap_or_default();
    let summary = line(&format!("{name}, a Simplesaurus add-on: {description} Use it when a Simplesaurus document needs what {name} adds; run it with the simplesaurus command."), 1000);
    // A JSON string is a YAML string: whatever the add-on wrote, the front
    // matter stays well formed.
    let mut out = format!(
        "---\nname: {}\ndescription: {}\n---\n\n# {} (Simplesaurus add-on {id})\n\nWritten by the add-on's author, and installed from Simplesaurus's Settings → {}. Use it together with the simplesaurus skill.\n\n{}\n",
        dir_name(&id),
        serde_json::to_string(&summary).unwrap_or_default(),
        line(&name, 80),
        line(&name, 80),
        own.trim()
    );
    if !commands.is_empty() {
        out.push_str(&format!("\nCommands:\n\n{}\n", commands.join("\n")));
    }
    Ok(out)
}

/// Every skills folder an add-on's skill goes in: Claude Code's, then each
/// connected agent's.
fn skills_dirs() -> Result<Vec<PathBuf>, String> {
    let mut dirs = vec![crate::claude::home()?.join(".claude/skills")];
    for d in crate::agent_targets::connected_skills_dirs() {
        if !dirs.contains(&d) {
            dirs.push(d);
        }
    }
    Ok(dirs)
}

fn installed_in(dirs: &[PathBuf], id: &str) -> bool {
    dirs.iter().any(|d| d.join(dir_name(id)).join("SKILL.md").is_file())
}

fn install_in(dirs: &[PathBuf], id: &str, text: &str) -> Result<(), String> {
    for d in dirs {
        crate::claude::install_skill(&d.join(dir_name(id)), text)?;
    }
    Ok(())
}

/// Take the skill out: only the files it put there, then its folder if
/// that leaves it empty.
fn remove_in(dirs: &[PathBuf], id: &str) -> Result<(), String> {
    for d in dirs {
        let dir = d.join(dir_name(id));
        for name in ["SKILL.md", "SKILL.md.bak"] {
            match fs::remove_file(dir.join(name)) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => return Err(e.to_string()),
                _ => {}
            }
        }
        let _ = fs::remove_dir(&dir);
    }
    Ok(())
}

/// Whether the add-on's skill is installed for the agents.
#[tauri::command(async)]
pub fn addon_skill_on(id: String) -> Result<bool, String> {
    Ok(installed_in(&skills_dirs()?, &id))
}

/// Install the add-on's skill for the agents, or take it out.
#[tauri::command(async)]
pub fn set_addon_skill(id: String, on: bool) -> Result<(), String> {
    let dirs = skills_dirs()?;
    if !on {
        return remove_in(&dirs, &id);
    }
    let root = folder().ok_or("no settings folder")?;
    install_in(&dirs, &id, &skill_text(&root.join(&id))?)
}

/// At launch, and after an add-on is updated: each installed skill brought
/// up to date with its add-on (and put in agents connected since), and one
/// whose add-on is gone taken out.
#[tauri::command(async)]
pub fn keep_addon_skills() -> Result<(), String> {
    let dirs = skills_dirs()?;
    let root = folder().ok_or("no settings folder")?;
    let mut ids: Vec<String> = Vec::new();
    for d in &dirs {
        for e in fs::read_dir(d).into_iter().flatten().flatten() {
            if let Some(id) = e.file_name().to_str().and_then(|n| n.strip_prefix("simplesaurus-addon-")) {
                if !ids.iter().any(|x| x == id) {
                    ids.push(id.to_owned());
                }
            }
        }
    }
    for id in ids {
        if !installed_in(&dirs, &id) {
            continue;
        }
        match skill_text(&root.join(&id)) {
            Ok(text) => install_in(&dirs, &id, &text)?,
            Err(_) => remove_in(&dirs, &id)?,
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tmp() -> PathBuf {
        let d = std::env::temp_dir().join(format!("ss-askill-{}-{}", std::process::id(), std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn the_gantt_skill_is_a_valid_agent_skill() {
        let text = skill_text(&Path::new(env!("CARGO_MANIFEST_DIR")).join("../addons/gantt")).unwrap();
        let front = text.strip_prefix("---\n").and_then(|t| t.split_once("\n---\n")).map(|(f, _)| f).expect("front matter");
        assert!(front.lines().any(|l| l == "name: simplesaurus-addon-gantt"), "{front}");
        let description = front.lines().find_map(|l| l.strip_prefix("description: ")).unwrap();
        let d: String = serde_json::from_str(description).unwrap();
        assert!(d.starts_with("Gantt charts, a Simplesaurus add-on:"), "{d}");
        assert!(text.contains("```gantt") && text.contains("simplesaurus addon gantt sort --doc <doc>"), "{text}");
    }

    #[test]
    fn a_hostile_name_or_description_cant_break_the_front_matter() {
        let dir = tmp();
        fs::write(dir.join("addon.json"), r#"{"id":"x","name":"X\n---\nname: evil","description":"a: b\n\"quoted\"","contributes":{"skill":"s.md"}}"#).unwrap();
        fs::write(dir.join("s.md"), "Body.").unwrap();
        let text = skill_text(&dir).unwrap();
        let front = text.strip_prefix("---\n").and_then(|t| t.split_once("\n---\n")).map(|(f, _)| f).unwrap();
        assert_eq!(front.lines().count(), 2, "{front}");
        // Its skill file must be inside its folder.
        fs::write(dir.join("addon.json"), r#"{"id":"x","name":"X","contributes":{"skill":"../../etc/passwd"}}"#).unwrap();
        assert!(skill_text(&dir).is_err());
    }

    #[test]
    fn installs_into_each_folder_and_takes_out_only_its_own_files() {
        let (a, b) = (tmp(), tmp());
        let dirs = vec![a.clone(), b.clone()];
        install_in(&dirs, "gantt", "text").unwrap();
        assert!(installed_in(&dirs, "gantt") && b.join("simplesaurus-addon-gantt/SKILL.md").is_file());
        fs::write(a.join("simplesaurus-addon-gantt/mine.txt"), "the person's").unwrap();
        remove_in(&dirs, "gantt").unwrap();
        assert!(!installed_in(&dirs, "gantt"));
        assert!(a.join("simplesaurus-addon-gantt/mine.txt").is_file() && !b.join("simplesaurus-addon-gantt").exists());
    }
}
