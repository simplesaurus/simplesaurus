//! The commands the window calls through generated code (src/bindings.ts)
//! instead of by name as text: a renamed command, or a changed argument or
//! result, then fails the window's type check. A trial with four commands;
//! every other command is still in `generate_handler!` (lib.rs).
//!
//! A command here needs `#[specta::specta]` under `#[tauri::command]`, and
//! `specta::Type` derived on the types it takes and gives.

use tauri::ipc::Invoke;
use tauri_specta::Builder;

/// The commands with bindings, and their names (the last part of each path).
macro_rules! typed {
    ($($($part:ident)::+),* $(,)?) => {
        (tauri_specta::collect_commands![$($($part)::+),*], [$(stringify!($($part)::+)),*])
    };
}

fn commands() -> (tauri_specta::Commands<tauri::Wry>, Vec<&'static str>) {
    let (commands, paths) = typed![crate::cite::cite_url, crate::library::list_trash, crate::problems::problem_report, crate::search::search_docs];
    (commands, paths.iter().map(|p| p.rsplit("::").next().unwrap_or(p).trim()).collect())
}

pub fn builder() -> Builder<tauri::Wry> {
    // Whole numbers too wide for a JavaScript number (u64, usize) are typed
    // `number`, which is what the window gets either way: the ones sent are
    // times in milliseconds and counts, far below where a number loses them.
    Builder::new().commands(commands().0).dangerously_cast_bigints_to_number().disable_serde_phases()
}

/// Answers the commands with bindings; `rest` (Tauri's `generate_handler!`)
/// answers the others. Chosen by name first, because a handler takes the
/// call whole: one that doesn't know the command can't hand it on.
pub fn handler<F>(typed: &Builder<tauri::Wry>, rest: F) -> impl Fn(Invoke<tauri::Wry>) -> bool + Send + Sync + 'static + use<F>
where
    F: Fn(Invoke<tauri::Wry>) -> bool + Send + Sync + 'static,
{
    let names = commands().1;
    // Boxed: the handler's own type borrows the builder (in name only).
    let typed: Box<dyn Fn(Invoke<tauri::Wry>) -> bool + Send + Sync> = Box::new(typed.invoke_handler());
    move |invoke| if names.contains(&invoke.message.command()) { typed(invoke) } else { rest(invoke) }
}

/// Where the bindings are kept: beside the window's code.
#[cfg(any(debug_assertions, test))]
const FILE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../src/bindings.ts");

/// The bindings as they should be now.
#[cfg(any(debug_assertions, test))]
fn generated(builder: &Builder<tauri::Wry>) -> Result<String, String> {
    let scratch = std::env::temp_dir().join(format!("simplesaurus-bindings-{}.ts", std::process::id()));
    builder.export(specta_typescript::Typescript::default(), &scratch).map_err(|e| e.to_string())?;
    let text = std::fs::read_to_string(&scratch).map_err(|e| e.to_string());
    let _ = std::fs::remove_file(&scratch);
    text
}

/// Write the bindings, if they changed (an unchanged file is left alone, so
/// the dev server doesn't reload the window at every start).
#[cfg(debug_assertions)]
pub fn export(builder: &Builder<tauri::Wry>) -> Result<(), String> {
    let text = generated(builder)?;
    if std::fs::read_to_string(FILE).ok().as_deref() != Some(text.as_str()) && std::path::Path::new(FILE).parent().is_some_and(|d| d.is_dir()) {
        std::fs::write(FILE, text).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Set SIMPLESAURUS_WRITE_BINDINGS=1 to write the file instead.
    #[test]
    fn the_bindings_file_matches_the_commands() {
        let text = generated(&builder()).unwrap();
        if std::env::var_os("SIMPLESAURUS_WRITE_BINDINGS").is_some() {
            std::fs::write(FILE, &text).unwrap();
        }
        assert!(std::fs::read_to_string(FILE).ok().as_deref() == Some(text.as_str()), "src/bindings.ts is out of date: run the app in a debug build, or this test with SIMPLESAURUS_WRITE_BINDINGS=1");
    }

    #[test]
    fn the_names_are_the_commands_own() {
        assert_eq!(commands().1, ["cite_url", "list_trash", "problem_report", "search_docs"]);
    }
}
