//! `simplesaurus-ai`: the local AI tools, in a program of their own (see
//! lib.rs for why). Runs on this computer with the models downloaded in
//! Settings → Local AI.
//!
//!   simplesaurus-ai evaluate [--accurate]   text on stdin → the evaluation as JSON
//!   simplesaurus-ai claims                  JSON array of sentences on stdin →
//!                                           JSON array of chances (0–1)
//!   simplesaurus-ai serve                   for the app: one JSON request per
//!                                           line on stdin, one answer per line
//!                                           on stdout (below)
//!
//! The first two are for the command line (cli/local-ai.ts); errors go to
//! stderr, with exit status 1.
//!
//! `serve` requests are `{"id": 1, "cmd": "complete", "context": "…",
//! "max_tokens": 6}`, `{"id": 2, "cmd": "claims", "sentences": […]}`,
//! `{"id": 3, "cmd": "evaluate", "text": "…", "accurate": false}`,
//! `{"id": 4, "cmd": "warm", "model": "qwen-0.5b"}` and `{"id": 5, "cmd":
//! "unload", "model": "qwen-0.5b"}`; answers are `{"id": 1, "ok": …}` or
//! `{"id": 1, "err": "…"}`, in the order they finish. Each request runs on a
//! thread of its own (different models at once; one model a request at a
//! time). A newer "complete" makes an older one give up. Unloading the last
//! model ends the program, which frees its memory; so does the app closing
//! its stdin.

use serde_json::{json, Value};
use simplesaurus_ai::run::{claims, complete, evaluate, lower_priority, share_cores, LocalAi};
use std::io::{BufRead, Read, Write};
use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};

fn once(args: &[String], input: &str) -> Result<String, String> {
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
        _ => Err("usage: simplesaurus-ai evaluate [--accurate] < text, simplesaurus-ai claims < sentences.json, or simplesaurus-ai serve".into()),
    }
}

/// One `serve` request. `Ok(None)`: unloaded the last model, so stop.
fn answer(state: &LocalAi, req: &Value) -> Result<Option<Value>, String> {
    let s = |k: &str| req[k].as_str().ok_or(format!("{k} is missing"));
    Ok(Some(match s("cmd")? {
        "complete" => {
            let id = req["id"].as_u64().unwrap_or(0);
            json!(complete(state, s("context")?, req["max_tokens"].as_u64().unwrap_or(6).min(16) as usize, id)?)
        }
        "claims" => {
            let sentences: Vec<String> = serde_json::from_value(req["sentences"].clone()).map_err(|e| e.to_string())?;
            json!(claims(state, &sentences)?)
        }
        "evaluate" => json!(evaluate(state, s("text")?, req["accurate"].as_bool().unwrap_or(false))?),
        "warm" => json!(state.warm(s("model")?)?),
        "unload" => {
            if !state.unload(s("model")?) {
                return Ok(None);
            }
            Value::Null
        }
        other => return Err(format!("unknown command {other}")),
    }))
}

fn serve() {
    let state = Arc::new(LocalAi::default());
    let out = Arc::new(Mutex::new(std::io::stdout()));
    let send = |out: &Mutex<std::io::Stdout>, v: Value| {
        let mut o = out.lock().unwrap_or_else(|e| e.into_inner());
        let _ = writeln!(o, "{v}").and_then(|_| o.flush());
    };
    for line in std::io::stdin().lock().lines() {
        let Ok(line) = line else { break };
        let req: Value = match serde_json::from_str(&line) {
            Ok(v) => v,
            Err(e) => {
                send(&out, json!({ "id": null, "err": format!("not a request: {e}") }));
                continue;
            }
        };
        let id = req["id"].clone();
        // Before it starts: a prediction already running gives up.
        if req["cmd"] == "complete" {
            state.latest_completion.fetch_max(id.as_u64().unwrap_or(0), Ordering::Relaxed);
        }
        let (state, out) = (state.clone(), out.clone());
        // Counted from before its thread starts until it has answered.
        state.in_flight.fetch_add(1, Ordering::SeqCst);
        std::thread::spawn(move || {
            let answered = answer(&state, &req);
            state.in_flight.fetch_sub(1, Ordering::SeqCst);
            match answered {
                Ok(Some(v)) => send(&out, json!({ "id": id, "ok": v })),
                Ok(None) => {
                    send(&out, json!({ "id": id, "ok": null }));
                    std::process::exit(0);
                }
                Err(e) => send(&out, json!({ "id": id, "err": e })),
            }
        });
    }
}

fn main() {
    lower_priority();
    share_cores();
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.first().map(String::as_str) == Some("serve") {
        return serve();
    }
    let mut input = String::new();
    if let Err(e) = std::io::stdin().read_to_string(&mut input) {
        eprintln!("{e}");
        std::process::exit(1);
    }
    match once(&args, &input) {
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
        assert!(once(&args(&["guess"]), "").unwrap_err().starts_with("usage:"));
        assert!(once(&[], "").unwrap_err().starts_with("usage:"));
    }

    #[test]
    fn claims_needs_a_json_array() {
        let e = once(&args(&["claims"]), "not json").unwrap_err();
        assert!(e.contains("JSON array"), "{e}");
    }

    #[test]
    fn no_sentences_need_no_model() {
        assert_eq!(once(&args(&["claims"]), "[]").unwrap(), "[]");
    }

    #[test]
    fn short_text_is_refused_before_loading_a_model() {
        let e = once(&args(&["evaluate"]), "Too few words.").unwrap_err();
        assert!(e.starts_with("Too short"), "{e}");
    }

    #[test]
    fn serve_requests_are_checked() {
        let state = LocalAi::default();
        assert!(answer(&state, &json!({ "id": 1, "cmd": "guess" })).unwrap_err().contains("unknown command"));
        assert!(answer(&state, &json!({ "id": 1, "cmd": "complete" })).unwrap_err().contains("context"));
        // An unload while another request is being answered (a model being
        // read for it): not the time to stop.
        state.in_flight.store(2, std::sync::atomic::Ordering::SeqCst);
        assert!(answer(&state, &json!({ "id": 1, "cmd": "unload", "model": "qwen-0.5b" })).unwrap().is_some());
        // Unloading the last model (none loaded, nothing else running): time to stop.
        state.in_flight.store(1, std::sync::atomic::Ordering::SeqCst);
        assert_eq!(answer(&state, &json!({ "id": 1, "cmd": "unload", "model": "qwen-0.5b" })).unwrap(), None);
    }
}
