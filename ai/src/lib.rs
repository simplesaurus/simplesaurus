//! Simplesaurus's local AI tools: small language models that run on this
//! computer, downloaded on request from Settings → Local AI. Nothing the
//! user writes or reads is sent anywhere by them.
//!
//! - Text prediction: the next few words, as grey text (word-completion.ts).
//! - Citation prediction: how likely a sentence is to need a source
//!   (claims-check.ts), asked as a yes/no question.
//! - Source evaluator: how much a source's text reads like AI writing, by
//!   Fast-DetectGPT (Bao et al., ICLR 2024) with one model for sampling and
//!   scoring (the analytic form).
//!
//! The models run in their own program, `simplesaurus-ai` (main.rs, with the
//! `run` feature), not in the app: it's built for processors with AVX2
//! (several times faster), which the app itself can't require; the app
//! starts it only while a tool is on, at low priority, and stopping it frees
//! all its memory. This library without `run` is the models' list and where
//! they live, for the app's downloads.

use std::path::PathBuf;

#[cfg(feature = "run")]
mod qwen2;
#[cfg(feature = "run")]
pub mod run;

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
pub const TOKENIZER_URL: &str = "https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct/resolve/main/tokenizer.json";

pub fn info(id: &str) -> Result<&'static ModelInfo, String> {
    MODELS.iter().find(|m| m.id == id).ok_or_else(|| format!("unknown model {id}"))
}

/// Where models live: the app's data folder, never the library (which is
/// synced and kept in version history).
pub fn models_dir() -> Result<PathBuf, String> {
    let dir = dirs::data_dir().ok_or("no data folder")?.join("simplesaurus/models");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

/// Whether this computer's processor can run the models: the program is
/// built for x86-64 processors with AVX2 and FMA (most since 2013; not the
/// Celeron and Pentium Silver/N-series of many budget laptops). Other
/// processors (ARM) run them as they are.
pub fn supported() -> bool {
    #[cfg(target_arch = "x86_64")]
    {
        std::arch::is_x86_feature_detected!("avx2") && std::arch::is_x86_feature_detected!("fma")
    }
    #[cfg(not(target_arch = "x86_64"))]
    {
        true
    }
}
