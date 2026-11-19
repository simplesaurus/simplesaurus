//! `simplesaurus-ai`: the app's local AI tools for the `simplesaurus` command
//! line (cli/), which is Node and can't run the models itself. It runs the
//! same functions as the app (local_ai/), on this computer, with the models
//! downloaded in Settings → Local AI. The app needn't be running.
//!
//!   simplesaurus-ai evaluate [--accurate]   text on stdin → the evaluation as JSON
//!   simplesaurus-ai claims                  JSON array of sentences on stdin →
//!                                           JSON array of chances (0–1)
//!
//! Errors go to stderr, with exit status 1.

use simplesaurus_lib::local_ai::{claims, evaluate, LocalAi};
use std::io::Read;

fn run(args: &[String], input: &str) -> Result<String, String> {
    let state = LocalAi::default();
    let json = |r: Result<String, serde_json::Error>| r.map_err(|e| e.to_string());
    match args.first().map(String::as_str) {
        Some("evaluate") => {
            let accurate = args[1..].iter().any(|a| a == "--accurate");
            json(serde_json::to_string(&evaluate(&state, input, accurate)?))
        }
        Some("claims") => {
            let sentences: Vec<String> = serde_json::from_str(input).map_err(|e| format!("claims reads a JSON array of sentences on stdin ({e})"))?;
            if sentences.is_empty() {
                return Ok("[]".into());
            }
            json(serde_json::to_string(&claims(&state, &sentences)?))
        }
        _ => Err("usage: simplesaurus-ai evaluate [--accurate] < text, or simplesaurus-ai claims < sentences.json".into()),
    }
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let mut input = String::new();
    if let Err(e) = std::io::stdin().read_to_string(&mut input) {
        eprintln!("{e}");
        std::process::exit(1);
    }
    match run(&args, &input) {
        Ok(out) => println!("{out}"),
        Err(e) => {
            eprintln!("{e}");
            std::process::exit(1);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(a: &[&str]) -> Vec<String> {
        a.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn unknown_command_shows_usage() {
        assert!(run(&args(&["guess"]), "").unwrap_err().starts_with("usage:"));
        assert!(run(&[], "").unwrap_err().starts_with("usage:"));
    }

    #[test]
    fn claims_needs_a_json_array() {
        let e = run(&args(&["claims"]), "not json").unwrap_err();
        assert!(e.contains("JSON array"), "{e}");
    }

    #[test]
    fn no_sentences_need_no_model() {
        assert_eq!(run(&args(&["claims"]), "[]").unwrap(), "[]");
    }

    #[test]
    fn short_text_is_refused_before_loading_a_model() {
        let e = run(&args(&["evaluate"]), "Too few words.").unwrap_err();
        assert!(e.starts_with("Too short"), "{e}");
    }
}
