//! Local AI tools: small language models that run on this computer (with
//! candle), downloaded on request from Settings → Local AI. Nothing the
//! user writes or reads is sent anywhere by these tools.
//!
//! - Text prediction: the next few words, as grey text (word-completion.ts).
//! - Citation prediction: how likely a sentence is to need a source
//!   (claims-check.ts), asked as a yes/no question.
//! - Source evaluator: how much a source's text reads like AI writing, by
//!   Fast-DetectGPT (Bao et al., ICLR 2024) with one model for sampling and
//!   scoring (the analytic form): how much more predictable each token was
//!   than the model expected, over the whole text.

mod qwen2;

use candle_core::{quantized::gguf_file, DType, Device, Tensor, D};
use serde::Serialize;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use crate::lock;
use std::sync::{Arc, Mutex};
use tauri::Emitter;
use tokenizers::Tokenizer;

pub struct ModelInfo {
    pub id: &'static str,
    pub name: &'static str,
    pub file: &'static str,
    pub url: &'static str,
    pub size: u64,
}

/// Qwen2.5 Instruct, quantised (Apache 2.0). All share one tokenizer.
pub const MODELS: &[ModelInfo] = &[
    ModelInfo {
        id: "qwen-0.5b",
        name: "Qwen2.5 0.5B",
        file: "qwen2.5-0.5b-instruct-q4_k_m.gguf",
        url: "https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/resolve/main/qwen2.5-0.5b-instruct-q4_k_m.gguf",
        size: 491_400_032,
    },
    ModelInfo {
        id: "qwen-1.5b",
        name: "Qwen2.5 1.5B",
        file: "qwen2.5-1.5b-instruct-q4_k_m.gguf",
        url: "https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/main/qwen2.5-1.5b-instruct-q4_k_m.gguf",
        size: 1_117_320_736,
    },
    ModelInfo {
        id: "qwen-7b",
        name: "Qwen2.5 7B",
        file: "Qwen2.5-7B-Instruct-Q4_K_M.gguf",
        url: "https://huggingface.co/bartowski/Qwen2.5-7B-Instruct-GGUF/resolve/main/Qwen2.5-7B-Instruct-Q4_K_M.gguf",
        size: 4_683_074_240,
    },
];
const TOKENIZER_URL: &str = "https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct/resolve/main/tokenizer.json";

fn info(id: &str) -> Result<&'static ModelInfo, String> {
    MODELS.iter().find(|m| m.id == id).ok_or_else(|| format!("unknown model {id}"))
}

/// Where models live: the app's data folder, never the library (which is
/// synced and kept in version history).
pub fn models_dir() -> Result<PathBuf, String> {
    let dir = dirs::data_dir().ok_or("no data folder")?.join("simplesaurus/models");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

struct Loaded {
    model: qwen2::ModelWeights,
    tokenizer: Tokenizer,
    /// The tokens the model's KV cache holds, when text prediction left it:
    /// the next prediction reads only what's new since (anything else that
    /// uses the model clears it).
    fed: Vec<u32>,
}

#[derive(Default)]
pub struct LocalAi {
    loaded: Mutex<HashMap<&'static str, Arc<Mutex<Loaded>>>>,
    downloads: Mutex<HashMap<String, Arc<AtomicBool>>>,
    /// Held while a model loads, so it is never loaded twice at once.
    loading: Mutex<()>,
    /// The newest text-prediction request: older ones give up.
    latest_completion: std::sync::atomic::AtomicU64,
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

#[tauri::command]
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
async fn fetch(url: &str, to: &std::path::Path, size: u64, stop: &AtomicBool, mut on: impl FnMut(u64)) -> Result<(), String> {
    use futures_util::StreamExt;
    use std::io::Write;
    let part = to.with_extension(format!("{}.part", to.extension().and_then(|e| e.to_str()).unwrap_or("")));
    let mut have = std::fs::metadata(&part).map(|m| m.len()).unwrap_or(0);
    if size > 0 && have > size {
        std::fs::remove_file(&part).ok();
        have = 0;
    }
    let client = reqwest::Client::builder().user_agent("Simplesaurus (local AI models)").build().map_err(|e| e.to_string())?;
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
#[tauri::command]
pub fn ai_cancel(state: tauri::State<'_, LocalAi>, id: String) {
    if let Some(stop) = lock(&state.downloads).get(&id) {
        stop.store(true, Ordering::Relaxed);
    }
}

/// Remove a model from this computer (and any half-finished download).
#[tauri::command]
pub fn ai_delete(state: tauri::State<'_, LocalAi>, id: String) -> Result<(), String> {
    let m = info(&id)?;
    let dir = models_dir()?;
    lock(&state.loaded).remove(m.id);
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

/// The model, loaded once and kept.
fn model(state: &LocalAi, id: &str) -> Result<Arc<Mutex<Loaded>>, String> {
    let m = info(id)?;
    let loaded = || lock(&state.loaded).get(m.id).cloned();
    if let Some(l) = loaded() {
        return Ok(l);
    }
    let _one = lock(&state.loading);
    if let Some(l) = loaded() {
        return Ok(l); // loaded while we waited
    }
    let dir = models_dir()?;
    let path = dir.join(m.file);
    if !path.is_file() {
        return Err(format!("{} isn't downloaded (Settings → Local AI).", m.name));
    }
    let mut f = std::fs::File::open(&path).map_err(|e| e.to_string())?;
    let content = gguf_file::Content::read(&mut f).map_err(|e| format!("{} can't be read ({e}); delete and download it again.", m.name))?;
    let model = qwen2::ModelWeights::from_gguf(content, &mut f, &Device::Cpu).map_err(|e| e.to_string())?;
    let tokenizer = Tokenizer::from_file(dir.join("tokenizer.json")).map_err(|e| e.to_string())?;
    let l = Arc::new(Mutex::new(Loaded { model, tokenizer, fed: Vec::new() }));
    lock(&state.loaded).insert(m.id, l.clone());
    Ok(l)
}

/// Load a model ahead of use (when its tool is on), so the first
/// prediction doesn't wait seconds for it. Nothing if it isn't downloaded.
#[tauri::command]
pub async fn ai_warm(state: tauri::State<'_, LocalAi>, id: String) -> Result<(), String> {
    let state: &LocalAi = &state;
    let m = info(&id)?;
    if !models_dir()?.join(m.file).is_file() {
        return Ok(());
    }
    tokio::task::block_in_place(|| in_background(|| model(state, &id).map(|_| ())))
}

/// Free a model's memory (no tool that's on uses it any more).
#[tauri::command]
pub fn ai_unload(state: tauri::State<'_, LocalAi>, id: String) {
    lock(&state.loaded).remove(id.as_str());
}

/// Leave the window a core: the model's threads (candle's) are one fewer
/// than the computer's cores. Called once, before any model is used.
pub fn share_cores() {
    if std::env::var_os("RAYON_NUM_THREADS").is_none() {
        let cores = num_cpus::get_physical().max(1);
        std::env::set_var("RAYON_NUM_THREADS", (cores - 1).max(1).to_string());
    }
}

/// Model work on a thread of its own at low priority, so the window (and
/// typing) comes first; candle's worker threads are started from it the
/// first time, and inherit the priority.
fn in_background<R: Send>(f: impl FnOnce() -> R + Send) -> R {
    std::thread::scope(|s| {
        s.spawn(|| {
            #[cfg(target_os = "linux")]
            // SAFETY: setpriority on this thread's own id; no memory involved.
            unsafe {
                libc::setpriority(libc::PRIO_PROCESS, libc::syscall(libc::SYS_gettid) as libc::id_t, 10);
            }
            f()
        })
        .join()
        .unwrap_or_else(|p| std::panic::resume_unwind(p))
    })
}

fn encode(t: &Tokenizer, text: &str) -> Result<Vec<u32>, String> {
    Ok(t.encode(text, false).map_err(|e| e.to_string())?.get_ids().to_vec())
}

// ------------------------------------------------------------ text prediction

/// How much of the text before the cursor text prediction reads.
const CONTEXT_CHARS: usize = 400;

/// How sure the model must be of a word to show it: the first word most.
const FIRST_MIN: f32 = 0.12;
const NEXT_MIN: f32 = 0.08;

/// The next few words after `context` (the text before the cursor), or ""
/// when the model has nothing confident to add. `id` is the request's
/// number: a newer request makes this one give up.
pub fn complete(state: &LocalAi, context: &str, max_tokens: usize, id: u64) -> Result<String, String> {
    let l = model(state, "qwen-0.5b")?;
    let mut l = lock(&l);
    let Loaded { model, tokenizer, fed } = &mut *l;
    // The last few hundred characters: plenty for the next few words, and
    // reading is most of the work (on a laptop's processor, seconds for each
    // thousand characters). They start at a line's start where there is
    // one, so that while typing the text read begins in the same place each
    // time and what was read last time is reused.
    let cut = context.char_indices().rev().nth(CONTEXT_CHARS).map(|(i, _)| i).unwrap_or(0);
    let start = if cut == 0 { 0 } else { context[cut..].find('\n').map(|i| cut + i + 1).filter(|&i| i < context.len()).unwrap_or(cut) };
    let mut ids = encode(tokenizer, &context[start..])?;
    if ids.is_empty() {
        return Ok(String::new());
    }
    // What the cache already holds of this text; at least one token is read.
    let same = fed.iter().zip(&ids).take_while(|(a, b)| a == b).count().min(ids.len() - 1);
    model.truncate_kv_cache(same).map_err(|e| e.to_string())?;
    fed.truncate(same);
    let mut out: Vec<u32> = Vec::new();
    let mut pos = same;
    let mut input = ids[same..].to_vec();
    for _ in 0..max_tokens {
        if state.latest_completion.load(Ordering::Relaxed) != id {
            return Ok(String::new());
        }
        let x = Tensor::new(input.as_slice(), &Device::Cpu).and_then(|t| t.unsqueeze(0)).map_err(|e| e.to_string())?;
        let logits = model.forward(&x, pos).and_then(|t| t.squeeze(0)).and_then(|t| t.to_dtype(DType::F32));
        let logits = match logits {
            Ok(l) => l,
            Err(e) => {
                fed.clear();
                model.clear_kv_cache();
                return Err(e.to_string());
            }
        };
        pos += input.len();
        fed.extend_from_slice(&input);
        let probs = candle_nn::ops::softmax(&logits, 0).map_err(|e| e.to_string())?;
        let next = probs.argmax(0).and_then(|t| t.to_scalar::<u32>()).map_err(|e| e.to_string())?;
        let p = probs.get(next as usize).and_then(|t| t.to_scalar::<f32>()).map_err(|e| e.to_string())?;
        // Only a confident guess is worth showing: the first word needs it most.
        if p < if out.is_empty() { FIRST_MIN } else { NEXT_MIN } {
            break;
        }
        let piece = tokenizer.decode(&[next], false).map_err(|e| e.to_string())?;
        if piece.contains('\n') || next >= 151_643 {
            break;
        }
        out.push(next);
        ids.push(next);
        input = vec![next];
        let text = tokenizer.decode(&out, false).map_err(|e| e.to_string())?;
        if text.trim_end().ends_with(['.', '!', '?', ';', ':']) {
            break;
        }
    }
    tokenizer.decode(&out, false).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn ai_complete(state: tauri::State<'_, LocalAi>, context: String, max_tokens: Option<usize>) -> Result<String, String> {
    let id = state.latest_completion.fetch_add(1, Ordering::Relaxed) + 1;
    let state: &LocalAi = &state;
    // The model is synchronous: run it off the async threads.
    tokio::task::block_in_place(|| in_background(|| complete(state, &context, max_tokens.unwrap_or(6).min(16), id)))
}

// -------------------------------------------------------- citation prediction

/// For each sentence, the chance (0–1) that a careful writer would support
/// it with a source.
pub fn claims(state: &LocalAi, sentences: &[String]) -> Result<Vec<f32>, String> {
    let l = model(state, "qwen-1.5b")?;
    let mut l = lock(&l);
    let Loaded { model, tokenizer, fed } = &mut *l;
    fed.clear();
    let yes = tokenizer.token_to_id("Yes").ok_or("tokenizer has no Yes")?;
    let no = tokenizer.token_to_id("No").ok_or("tokenizer has no No")?;
    let mut out = Vec::with_capacity(sentences.len());
    for s in sentences {
        let prompt = format!(
            "<|im_start|>system\nYou check writing for claims that need a citation.<|im_end|>\n<|im_start|>user\nDoes this sentence state a fact that a careful writer would support with a source (a statistic, a finding, a historical fact, a claim about others)? Opinions, instructions, definitions and the writer's own plans or results don't need one. Answer Yes or No.\n\nSentence: {}<|im_end|>\n<|im_start|>assistant\n",
            s.chars().take(600).collect::<String>()
        );
        let ids = encode(tokenizer, &prompt)?;
        model.clear_kv_cache();
        let x = Tensor::new(ids.as_slice(), &Device::Cpu).and_then(|t| t.unsqueeze(0)).map_err(|e| e.to_string())?;
        let logits = model.forward(&x, 0).and_then(|t| t.squeeze(0)).and_then(|t| t.to_dtype(DType::F32)).map_err(|e| e.to_string())?;
        let p = candle_nn::ops::softmax(&logits, 0).map_err(|e| e.to_string())?;
        let get = |i: u32| p.get(i as usize).and_then(|t| t.to_scalar::<f32>()).map_err(|e| e.to_string());
        let (py, pn) = (get(yes)?, get(no)?);
        out.push(if py + pn > 0.0 { py / (py + pn) } else { 0.0 });
    }
    Ok(out)
}

#[tauri::command]
pub async fn ai_claims(state: tauri::State<'_, LocalAi>, sentences: Vec<String>) -> Result<Vec<f32>, String> {
    let state: &LocalAi = &state;
    tokio::task::block_in_place(|| in_background(|| claims(state, &sentences)))
}

// ------------------------------------------------------------ source evaluator

#[derive(Serialize)]
pub struct Passage {
    pub text: String,
    pub score: f32,
}

#[derive(Serialize)]
pub struct Evaluation {
    /// Fast-DetectGPT's criterion over all the text read: around 0 or below
    /// for typical human writing, higher the more it reads like AI.
    pub score: f32,
    /// "human", "some" or "much" (thresholds from calibration: see MAINTENANCE.md).
    pub verdict: &'static str,
    pub words: usize,
    /// The passages that read most like AI, highest first.
    pub passages: Vec<Passage>,
    pub model: &'static str,
}

/// Sums for one piece of text: (log-likelihood − expected, variance, tokens).
fn discrepancy(l: &mut Loaded, text: &str) -> Result<(f32, f32, usize), String> {
    let ids = encode(&l.tokenizer, text)?;
    let ids: Vec<u32> = ids.into_iter().take(512).collect();
    if ids.len() < 8 {
        return Ok((0.0, 0.0, ids.len()));
    }
    let e = |e: candle_core::Error| e.to_string();
    l.model.clear_kv_cache();
    l.fed.clear();
    let input = Tensor::new(ids.as_slice(), &Device::Cpu).and_then(|t| t.unsqueeze(0)).map_err(e)?;
    let logits = l.model.forward_all(&input, 0).and_then(|t| t.squeeze(0)).and_then(|t| t.to_dtype(DType::F32)).map_err(e)?;
    let logits = logits.narrow(0, 0, ids.len() - 1).map_err(e)?;
    let lp = candle_nn::ops::log_softmax(&logits, D::Minus1).map_err(e)?;
    let p = lp.exp().map_err(e)?;
    let labels = Tensor::new(&ids[1..], &Device::Cpu).and_then(|t| t.unsqueeze(1)).map_err(e)?;
    let ll = lp.gather(&labels, 1).and_then(|t| t.sum_all()).and_then(|t| t.to_scalar::<f32>()).map_err(e)?;
    let mu = (&p * &lp).and_then(|t| t.sum(D::Minus1)).map_err(e)?;
    let ex2 = (&p * lp.sqr().map_err(e)?).and_then(|t| t.sum(D::Minus1)).map_err(e)?;
    let var = (ex2 - mu.sqr().map_err(e)?).and_then(|t| t.sum_all()).and_then(|t| t.to_scalar::<f32>()).map_err(e)?;
    let mu = mu.sum_all().and_then(|t| t.to_scalar::<f32>()).map_err(e)?;
    Ok((ll - mu, var, ids.len()))
}

/// Score bands, from calibration on human (Wikipedia) and AI text with the
/// 1.5B model: every human sample scored below −0.25.
pub fn verdict(score: f32) -> &'static str {
    if score >= 1.0 {
        "much"
    } else if score >= 0.0 {
        "some"
    } else {
        "human"
    }
}

/// Split text into passages of a few sentences (about 120 words each).
fn passages(text: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    for para in text.split("\n\n").map(str::trim).filter(|p| !p.is_empty()) {
        for sentence in para.split_inclusive(['.', '!', '?']) {
            cur.push_str(sentence);
            if cur.split_whitespace().count() >= 120 {
                out.push(std::mem::take(&mut cur).trim().to_owned());
            }
        }
        if cur.split_whitespace().count() >= 60 {
            out.push(std::mem::take(&mut cur).trim().to_owned());
        } else if !cur.is_empty() {
            cur.push(' ');
        }
    }
    if cur.split_whitespace().count() >= 30 {
        out.push(cur.trim().to_owned());
    }
    out
}

pub fn evaluate(state: &LocalAi, text: &str, accurate: bool) -> Result<Evaluation, String> {
    let id = if accurate { "qwen-7b" } else { "qwen-1.5b" };
    let words = text.split_whitespace().count();
    if words < 150 {
        return Err("Too short to judge: at least 150 words are needed.".into());
    }
    let l = model(state, id)?;
    let mut l = lock(&l);
    // About the first 1,500 words: enough to judge, and a minute at most.
    let mut parts = passages(text);
    let mut total = 0;
    parts.retain(|p| {
        total += p.split_whitespace().count();
        total <= 1500
    });
    let (mut num, mut var) = (0.0f32, 0.0f32);
    let mut scored = Vec::new();
    for p in parts {
        let (n, v, tokens) = discrepancy(&mut l, &p)?;
        num += n;
        var += v;
        if tokens >= 40 && v > 0.0 {
            scored.push(Passage { score: n / v.sqrt(), text: p });
        }
    }
    let score = if var > 0.0 { num / var.sqrt() } else { 0.0 };
    scored.sort_by(|a, b| b.score.total_cmp(&a.score));
    scored.truncate(3);
    Ok(Evaluation { score, verdict: verdict(score), words, passages: scored, model: info(id)?.name })
}

#[tauri::command]
pub async fn ai_evaluate(state: tauri::State<'_, LocalAi>, text: String, accurate: Option<bool>) -> Result<Evaluation, String> {
    let state: &LocalAi = &state;
    tokio::task::block_in_place(|| in_background(|| evaluate(state, &text, accurate.unwrap_or(false))))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn passages_are_a_few_sentences_each() {
        let s = "This is a sentence of ten words, give or take. ".repeat(40);
        let p = passages(&s);
        assert!(p.len() >= 2, "{}", p.len());
        assert!(p.iter().all(|x| x.split_whitespace().count() >= 30));
    }

    #[test]
    fn verdict_bands() {
        assert_eq!(verdict(-1.5), "human");
        assert_eq!(verdict(0.4), "some");
        assert_eq!(verdict(2.2), "much");
    }

    /// A prediction that reuses what the last one read gives the same words
    /// as one read from scratch (needs the 0.5B model downloaded).
    #[test]
    #[ignore]
    fn reused_reading_predicts_the_same() {
        let state = LocalAi::default();
        let fresh = |text: &str| {
            let l = model(&state, "qwen-0.5b").unwrap();
            let mut l = lock(&l);
            l.model.clear_kv_cache();
            l.fed.clear();
            drop(l);
            let id = state.latest_completion.load(Ordering::Relaxed);
            complete(&state, text, 6, id).unwrap()
        };
        let reuse = |text: &str| complete(&state, text, 6, state.latest_completion.load(Ordering::Relaxed)).unwrap();
        let base = "Data masking replaces sensitive values with realistic but fictional ones. ".repeat(20);
        let texts = [format!("{base}It is used"), format!("{base}It is used to protect"), format!("{base}Masking is"), format!("{base}It is used to protect personal")];
        let t = std::time::Instant::now();
        let expected: Vec<String> = texts.iter().map(|x| fresh(x)).collect();
        let from_scratch = t.elapsed();
        reuse(&texts[0]);
        let t = std::time::Instant::now();
        let got: Vec<String> = texts.iter().map(|x| reuse(x)).collect();
        eprintln!("from scratch {from_scratch:?}, reusing {:?}: {got:?}", t.elapsed());
        assert_eq!(got, expected);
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

    /// The calibration set through the app's own path (passages, combined):
    /// CAL=~/.cache/simplesaurus-dev/aical cargo test --release calibration -- --ignored --nocapture
    #[test]
    #[ignore]
    fn calibration() {
        let state = LocalAi::default();
        let root = std::path::PathBuf::from(std::env::var("CAL").unwrap());
        for kind in ["human", "ai"] {
            let mut files: Vec<_> = std::fs::read_dir(root.join(kind)).unwrap().flatten().map(|e| e.path()).collect();
            files.sort();
            for f in files {
                let text = std::fs::read_to_string(&f).unwrap();
                let t = std::time::Instant::now();
                let e = evaluate(&state, &text, std::env::var("ACCURATE").is_ok()).unwrap();
                println!("{kind:5} {:6.2} {:5} {:4.1}s {}", e.score, e.verdict, t.elapsed().as_secs_f32(), f.file_name().unwrap().to_string_lossy());
            }
        }
    }

    /// With the models downloaded (to this computer's models folder):
    /// cargo test --release local_ai -- --ignored --nocapture
    #[test]
    #[ignore]
    fn the_models_work() {
        let state = LocalAi::default();
        let human = "Tides are the periodic rise and fall of sea level caused by the gravitational forces exerted by the Moon and the Sun, combined with the rotation of the Earth. ".repeat(1)
            + &std::fs::read_to_string(std::env::var("HUMAN").unwrap_or_default()).unwrap_or_default();
        state.latest_completion.store(1, Ordering::Relaxed);
        for ctx in ["Data masking replaces sensitive values with", "The main reason we chose PostgreSQL over MySQL was", "Thank you for your email. I will get back to you", "In this report we look at how the cache behaves under", "The results show that the new algorithm is significantly", "Photosynthesis is the process by which plants convert", "We met on Tuesday to discuss the"] {
            let t = std::time::Instant::now();
            let c = complete(&state, ctx, 6, 1).unwrap();
            println!("complete: {ctx} ⟶ {c:?} ({:.2}s)", t.elapsed().as_secs_f32());
        }
        let p = claims(&state, &["Most data breaches start with stolen passwords.".into(), "Click Save to keep your changes.".into()]).unwrap();
        println!("claims: {p:?}");
        assert!(p[0] > 0.5 && p[1] < 0.2);
        if human.split_whitespace().count() >= 150 {
            let e = evaluate(&state, &human, false).unwrap();
            println!("human: {} {}", e.score, e.verdict);
        }
    }
}
