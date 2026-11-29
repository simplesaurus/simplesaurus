//! Running the models (the `run` feature): loading them, text prediction,
//! citation prediction and the source evaluator. main.rs puts these behind
//! the helper program's commands.

use crate::{info, models_dir, qwen2};
use candle_core::{quantized::gguf_file, DType, Device, Tensor, D};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use tokenizers::Tokenizer;

/// A lock, even after a panic elsewhere left it poisoned.
fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

struct Loaded {
    model: qwen2::ModelWeights,
    tokenizer: Tokenizer,
    /// The tokens the model's KV cache holds, when text prediction left it:
    /// the next prediction reads only what's new since (anything else that
    /// uses the model clears it).
    fed: Vec<u32>,
}

/// The models in memory, and the newest text-prediction request.
#[derive(Default)]
pub struct LocalAi {
    loaded: Mutex<HashMap<&'static str, Arc<Mutex<Loaded>>>>,
    /// Held while a model loads, so it is never loaded twice at once.
    loading: Mutex<()>,
    /// The newest text-prediction request: older ones give up.
    pub latest_completion: AtomicU64,
    /// Requests being answered now (`serve` counts them, an unload among
    /// them): while another is, there is still work to do.
    pub in_flight: std::sync::atomic::AtomicUsize,
}

impl LocalAi {
    /// Load a model ahead of use (when its tool is on), so the first
    /// prediction doesn't wait seconds for it. Nothing if it isn't downloaded.
    pub fn warm(&self, id: &str) -> Result<(), String> {
        if !models_dir()?.join(info(id)?.file).is_file() {
            return Ok(());
        }
        model(self, id).map(|_| ())
    }

    /// Free a model's memory. Whether there is anything left to stay for:
    /// a model still loaded, or another request being answered. (A model
    /// is "loaded" only once it has been read, which takes seconds: an
    /// unload for another model arriving meanwhile used to find nothing
    /// loaded and end the program under the request that was loading.)
    pub fn unload(&self, id: &str) -> bool {
        let mut l = lock(&self.loaded);
        l.remove(id);
        !l.is_empty() || self.in_flight.load(Ordering::SeqCst) > 1
    }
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

/// Leave the window a core: the model's threads (candle's) are one fewer
/// than the computer's cores. Called once, before any model is used.
pub fn share_cores() {
    if std::env::var_os("RAYON_NUM_THREADS").is_none() {
        let cores = num_cpus::get_physical().max(1);
        std::env::set_var("RAYON_NUM_THREADS", (cores - 1).max(1).to_string());
    }
}

/// The app's window comes first: this process's threads (all started after
/// this, so they inherit it) run at low priority. Called first thing.
pub fn lower_priority() {
    #[cfg(target_os = "linux")]
    // SAFETY: setpriority on this thread's own id; no memory involved.
    unsafe {
        libc::setpriority(libc::PRIO_PROCESS, libc::syscall(libc::SYS_gettid) as libc::id_t, 10);
    }
    // macOS: the whole process (0 is "this one"). On Windows the app starts
    // the helper below normal priority (src-tauri/src/quiet.rs).
    #[cfg(target_os = "macos")]
    // SAFETY: setpriority on this process; no memory involved.
    unsafe {
        libc::setpriority(libc::PRIO_PROCESS, 0, 10);
    }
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
