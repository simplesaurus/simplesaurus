//! Local AI tools (Settings → Local AI): downloading the models, and
//! asking the helper program that runs them. The models and the program are
//! in the `simplesaurus-ai` crate (ai/ at the top of the repository; its
//! lib.rs says why they run apart from the app). The helper starts with the
//! first request, and stops when the last model is unloaded (no tool that's
//! on uses one), which frees all its memory.

use crate::lock;
use serde::Serialize;
use serde_json::{json, Value};
use simplesaurus_ai::{info, models_dir, MODELS, TOKENIZER_URL};
use std::collections::HashMap;
use std::io::{BufRead, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use tauri::Emitter;
use tokio::sync::oneshot;

const UNSUPPORTED: &str = "This computer's processor can't run the local AI tools: they need AVX2, which most processors since 2013 have, but not the Celeron and Pentium Silver/N-series of many budget laptops.";

type Waiting = Arc<Mutex<HashMap<u64, oneshot::Sender<Result<Value, String>>>>>;

/// The helper while it runs.
struct Running {
    child: Child,
    stdin: ChildStdin,
    /// Requests sent, by id, waiting for their answers.
    waiting: Waiting,
    /// Cleared when it stops (its output ends).
    alive: Arc<AtomicBool>,
}

#[derive(Default)]
pub struct LocalAi {
    downloads: Mutex<HashMap<String, Arc<AtomicBool>>>,
    helper: Mutex<Option<Running>>,
    /// Request ids. Text prediction's are in order, so the helper can tell
    /// the newest and let older ones give up.
    next: AtomicU64,
}

/// How long a download may send nothing before it counts as stopped.
const STALLED: std::time::Duration = std::time::Duration::from_secs(60);

/// Where the helper is: $SIMPLESAURUS_AI; next to the app (or in
/// ../lib/simplesaurus, as the Linux packages install it); in a development
/// build, where `npm run build:ai` leaves it.
pub(crate) fn helper_path() -> Option<PathBuf> {
    let exe = if cfg!(windows) { "simplesaurus-ai.exe" } else { "simplesaurus-ai" };
    let mut places: Vec<PathBuf> = std::env::var_os("SIMPLESAURUS_AI").map(PathBuf::from).into_iter().collect();
    if let Some(dir) = std::env::current_exe().ok().and_then(|p| p.parent().map(PathBuf::from)) {
        places.push(dir.join(exe));
        places.push(dir.join("../lib/simplesaurus").join(exe));
        // A macOS app's resources (tauri.macos.conf.json).
        places.push(dir.join("../Resources").join(exe));
    }
    if cfg!(debug_assertions) {
        places.push(PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../ai/target/release")).join(exe));
    }
    places.into_iter().find(|p| p.is_file())
}

fn start() -> Result<Running, String> {
    let path = helper_path().ok_or("The local AI tools aren't installed with this copy of Simplesaurus (the simplesaurus-ai program is missing).")?;
    let mut child = crate::quiet::background(Command::new(path))
        .arg("serve")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .spawn()
        .map_err(|e| format!("The local AI tools didn't start: {e}"))?;
    let stdin = child.stdin.take().ok_or("no stdin")?;
    let stdout = child.stdout.take().ok_or("no stdout")?;
    let waiting: Waiting = Arc::default();
    let alive = Arc::new(AtomicBool::new(true));
    let (w, a) = (waiting.clone(), alive.clone());
    std::thread::spawn(move || {
        for line in std::io::BufReader::new(stdout).lines() {
            let Ok(line) = line else { break };
            let Ok(v) = serde_json::from_str::<Value>(&line) else { continue };
            let Some(tx) = v["id"].as_u64().and_then(|id| lock(&w).remove(&id)) else { continue };
            let _ = tx.send(match v.get("err") {
                Some(e) => Err(e.as_str().unwrap_or("the local AI tools failed").to_owned()),
                None => Ok(v["ok"].clone()),
            });
        }
        a.store(false, Ordering::Relaxed);
        // Whatever was still waiting won't be answered.
        for (_, tx) in lock(&w).drain() {
            let _ = tx.send(Err("The local AI tools stopped unexpectedly; try again.".into()));
        }
    });
    Ok(Running { child, stdin, waiting, alive })
}

impl LocalAi {
    /// Send `req` to the helper (starting it if need be) and wait for its answer.
    async fn ask(&self, mut req: Value) -> Result<Value, String> {
        if !simplesaurus_ai::supported() {
            return Err(UNSUPPORTED.into());
        }
        let id = self.next.fetch_add(1, Ordering::Relaxed) + 1;
        req["id"] = json!(id);
        let answer = {
            let mut h = lock(&self.helper);
            if !h.as_ref().is_some_and(|r| r.alive.load(Ordering::Relaxed)) {
                if let Some(mut old) = h.take() {
                    let _ = old.child.kill();
                    let _ = old.child.wait();
                }
                *h = Some(start()?);
            }
            let r = h.as_mut().expect("started");
            let (tx, rx) = oneshot::channel();
            lock(&r.waiting).insert(id, tx);
            if let Err(e) = writeln!(r.stdin, "{req}").and_then(|_| r.stdin.flush()) {
                lock(&r.waiting).remove(&id);
                r.alive.store(false, Ordering::Relaxed);
                return Err(format!("The local AI tools stopped: {e}"));
            }
            rx
        };
        answer.await.map_err(|_| "The local AI tools stopped unexpectedly; try again.".to_owned())?
    }

    /// Free a model's memory in the helper, if it's running (the helper
    /// stops when none is left).
    fn unload(&self, id: &str) {
        let running = lock(&self.helper).as_ref().is_some_and(|r| r.alive.load(Ordering::Relaxed));
        if running {
            let req = json!({ "cmd": "unload", "model": id });
            // Answered or not, nothing waits on it.
            if let Some(r) = lock(&self.helper).as_mut() {
                let _ = writeln!(r.stdin, "{req}").and_then(|_| r.stdin.flush());
            }
        }
    }
}

/// Whether this computer can run the local AI tools (the helper needs AVX2).
#[tauri::command]
pub fn ai_supported() -> bool {
    simplesaurus_ai::supported()
}

#[derive(Serialize)]
pub struct ModelStatus {
    id: &'static str,
    name: &'static str,
    size: u64,
    downloaded: bool,
    downloading: bool,
    /// Bytes already on disk (a download in progress or paused).
    partial: u64,
}

#[tauri::command(async)]
pub fn ai_models(state: tauri::State<'_, LocalAi>) -> Result<Vec<ModelStatus>, String> {
    let dir = models_dir()?;
    let downloads = lock(&state.downloads);
    Ok(MODELS
        .iter()
        .map(|m| ModelStatus {
            id: m.id,
            name: m.name,
            size: m.size,
            downloaded: dir.join(m.file).is_file() && dir.join("tokenizer.json").is_file(),
            downloading: downloads.contains_key(m.id),
            partial: std::fs::metadata(dir.join(format!("{}.part", m.file))).map(|m| m.len()).unwrap_or(0),
        })
        .collect())
}

#[derive(Serialize, Clone)]
struct Progress {
    id: String,
    done: u64,
    total: u64,
    /// "downloading", "done", "cancelled" or "failed".
    state: &'static str,
    error: Option<String>,
}

/// Download `url` to `to`, resuming a `.part` file. `on` gets the bytes so far.
pub(crate) async fn fetch(url: &str, to: &std::path::Path, size: u64, stop: &AtomicBool, mut on: impl FnMut(u64)) -> Result<(), String> {
    use futures_util::StreamExt;
    use std::io::Write;
    let part = to.with_extension(format!("{}.part", to.extension().and_then(|e| e.to_str()).unwrap_or("")));
    let mut have = std::fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
    if size > 0 && have > size {
        std::fs::remove_file(&part).ok();
        have = 0;
    }
    // A connection that goes quiet (the lid closed, a changed network) is
    // given up after a minute, which leaves the part downloaded to carry
    // on from: without a limit the download sat at "downloading" for good,
    // and could be neither paused nor started again.
    let client = reqwest::Client::builder()
        .user_agent("Simplesaurus (local AI models)")
        .connect_timeout(std::time::Duration::from_secs(30))
        .read_timeout(STALLED)
        .build()
        .map_err(|e| e.to_string())?;
    let mut req = client.get(url);
    if have > 0 {
        req = req.header(reqwest::header::RANGE, format!("bytes={have}-"));
    }
    let resp = req.send().await.map_err(|e| format!("Couldn't reach the download: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("The download answered {}.", resp.status()));
    }
    // A server that ignores the range sends the whole file again.
    if resp.status() != reqwest::StatusCode::PARTIAL_CONTENT {
        have = 0;
    }
    let mut file = std::fs::OpenOptions::new().create(true).write(true).append(have > 0).truncate(have == 0).open(&part).map_err(|e| e.to_string())?;
    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        if stop.load(Ordering::Relaxed) {
            return Err("cancelled".into());
        }
        let chunk = chunk.map_err(|e| format!("The download stopped: {e}"))?;
        file.write_all(&chunk).map_err(|e| e.to_string())?;
        have += chunk.len() as u64;
        on(have);
    }
    file.flush().map_err(|e| e.to_string())?;
    if size > 0 && have != size {
        return Err(format!("The download ended early ({have} of {size} bytes). Try again to resume it."));
    }
    std::fs::rename(&part, to).map_err(|e| e.to_string())
}

/// Download a model (and the tokenizer, if missing). Progress arrives as
/// "ai-download" events; this returns when it's finished.
#[tauri::command]
pub async fn ai_download(app: tauri::AppHandle, state: tauri::State<'_, LocalAi>, id: String) -> Result<(), String> {
    let m = info(&id)?;
    let dir = models_dir()?;
    let stop = Arc::new(AtomicBool::new(false));
    {
        let mut d = lock(&state.downloads);
        if d.contains_key(&id) {
            return Ok(());
        }
        d.insert(id.clone(), stop.clone());
    }
    let emit = |done: u64, st: &'static str, error: Option<String>| {
        let _ = app.emit("ai-download", Progress { id: id.clone(), done, total: m.size, state: st, error });
    };
    let result = async {
        let tok = dir.join("tokenizer.json");
        if !tok.is_file() {
            fetch(TOKENIZER_URL, &tok, 0, &stop, |_| {}).await?;
        }
        let mut last = std::time::Instant::now();
        fetch(m.url, &dir.join(m.file), m.size, &stop, |done| {
            if last.elapsed().as_millis() > 250 {
                last = std::time::Instant::now();
                emit(done, "downloading", None);
            }
        })
        .await
    }
    .await;
    lock(&state.downloads).remove(&id);
    match result {
        Ok(()) => {
            emit(m.size, "done", None);
            Ok(())
        }
        Err(e) if e == "cancelled" => {
            emit(0, "cancelled", None);
            Ok(())
        }
        Err(e) => {
            emit(0, "failed", Some(e.clone()));
            Err(e)
        }
    }
}

/// Pause a download (it resumes where it stopped).
#[tauri::command(async)]
pub fn ai_cancel(state: tauri::State<'_, LocalAi>, id: String) {
    if let Some(stop) = lock(&state.downloads).get(&id) {
        stop.store(true, Ordering::Relaxed);
    }
}

/// Remove a model from this computer (and any half-finished download).
#[tauri::command(async)]
pub fn ai_delete(state: tauri::State<'_, LocalAi>, id: String) -> Result<(), String> {
    let m = info(&id)?;
    let dir = models_dir()?;
    state.unload(m.id);
    for f in [dir.join(m.file), dir.join(format!("{}.part", m.file))] {
        if f.exists() {
            std::fs::remove_file(f).map_err(|e| e.to_string())?;
        }
    }
    // The tokenizer goes with the last model.
    if !MODELS.iter().any(|m| dir.join(m.file).exists()) {
        std::fs::remove_file(dir.join("tokenizer.json")).ok();
    }
    Ok(())
}


/// Load a model ahead of use (when its tool is on), so the first
/// prediction doesn't wait seconds for it. Nothing if it isn't downloaded.
#[tauri::command]
pub async fn ai_warm(state: tauri::State<'_, LocalAi>, id: String) -> Result<(), String> {
    if !simplesaurus_ai::supported() || !models_dir()?.join(info(&id)?.file).is_file() {
        return Ok(());
    }
    state.ask(json!({ "cmd": "warm", "model": id })).await.map(|_| ())
}

/// Free a model's memory (no tool that's on uses it any more).
#[tauri::command(async)]
pub fn ai_unload(state: tauri::State<'_, LocalAi>, id: String) {
    state.unload(&id);
}

/// Text prediction: the next few words after `context`, or "".
#[tauri::command]
pub async fn ai_complete(state: tauri::State<'_, LocalAi>, context: String, max_tokens: Option<usize>) -> Result<String, String> {
    let v = state.ask(json!({ "cmd": "complete", "context": context, "max_tokens": max_tokens.unwrap_or(6) })).await?;
    Ok(v.as_str().unwrap_or_default().to_owned())
}

/// Citation prediction: for each sentence, the chance it needs a source.
#[tauri::command]
pub async fn ai_claims(state: tauri::State<'_, LocalAi>, sentences: Vec<String>) -> Result<Vec<f32>, String> {
    let v = state.ask(json!({ "cmd": "claims", "sentences": sentences })).await?;
    serde_json::from_value(v).map_err(|e| e.to_string())
}

/// The source evaluator: how much `text` reads like AI writing.
#[tauri::command]
pub async fn ai_evaluate(state: tauri::State<'_, LocalAi>, text: String, accurate: Option<bool>) -> Result<Value, String> {
    state.ask(json!({ "cmd": "evaluate", "text": text, "accurate": accurate.unwrap_or(false) })).await
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The app asking the helper: answers matched to requests, a newer
    /// prediction making an older one give up, and the helper ending when
    /// its last model is unloaded (needs `npm run build:ai` and the 0.5B
    /// model downloaded).
    #[tokio::test(flavor = "multi_thread")]
    #[ignore]
    async fn asks_the_helper() {
        let ai = LocalAi::default();
        let ctx = "Data masking replaces sensitive values with realistic but fictional ones. It is used";
        let (old, new) = tokio::join!(ai.ask(json!({ "cmd": "complete", "context": ctx })), async {
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
            ai.ask(json!({ "cmd": "complete", "context": ctx })).await
        });
        assert_eq!(old.unwrap(), json!(""), "the older prediction gave up");
        assert!(new.unwrap().as_str().unwrap().len() > 3);
        ai.unload("qwen-0.5b");
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        assert!(!lock(&ai.helper).as_ref().unwrap().alive.load(Ordering::Relaxed), "the helper ended");
        // And starts again when asked.
        assert!(ai.ask(json!({ "cmd": "complete", "context": ctx })).await.is_ok());
    }

    /// Pausing a download and resuming it gives the whole file (network).
    #[tokio::test]
    #[ignore]
    async fn downloads_pause_and_resume() {
        let dir = std::env::temp_dir().join(format!("simplesaurus-ai-dl-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let to = dir.join("tokenizer.json");
        let stop = AtomicBool::new(false);
        let r = fetch(TOKENIZER_URL, &to, 7_031_645, &stop, |done| {
            if done > 2_000_000 {
                stop.store(true, Ordering::Relaxed);
            }
        })
        .await;
        assert_eq!(r, Err("cancelled".into()));
        let part = std::fs::metadata(dir.join("tokenizer.json.part")).unwrap().len();
        assert!(part > 2_000_000 && part < 7_031_645, "{part}");
        let resumed = AtomicBool::new(false);
        let mut first = None;
        fetch(TOKENIZER_URL, &to, 7_031_645, &resumed, |done| {
            first.get_or_insert(done);
        })
        .await
        .unwrap();
        assert!(first.unwrap() > part, "resumed from {part}, first progress {first:?}");
        assert_eq!(std::fs::metadata(&to).unwrap().len(), 7_031_645);
        assert!(serde_json::from_str::<serde_json::Value>(&std::fs::read_to_string(&to).unwrap()).is_ok());
        std::fs::remove_dir_all(&dir).ok();
    }
}
