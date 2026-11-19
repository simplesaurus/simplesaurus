// "Check for AI writing" (Settings → Local AI → Source evaluator): how much
// of a source's text reads like AI-generated writing, by Fast-DetectGPT on
// a model on this computer (local_ai/ in the backend). Shown as a warning
// sign with the passages that scored highest, never as a verdict. Results
// are remembered on this computer, per source.

import { invoke } from "@tauri-apps/api/core";
import { htmlToText } from "./extract";
import { sourceIdentity } from "./citestyle";
import { settings, update } from "./settings";

/** Can a check run? The evaluator turns itself on when its model is here
 *  (pressing the button is asking for it); otherwise, why not. */
export async function evaluatorReady(): Promise<true | string> {
  if (document.documentElement.classList.contains("guest")) return "Checking sources runs on the computer that shared this document.";
  const id = settings.aiEvaluatorAccurate ? "qwen-7b" : "qwen-1.5b";
  const models = (await invoke<{ id: string; downloaded: boolean }[] | null>("ai_models").catch(() => null)) ?? [];
  if (!models.some((m) => m.id === id && m.downloaded)) return "The source evaluator's model isn't downloaded yet.";
  if (!settings.aiSourceEvaluator) await update({ aiSourceEvaluator: true });
  return true;
}

/** Settings, open on Local AI (to download the evaluator's model). */
export function openLocalAiSettings() {
  try {
    localStorage.setItem("simplesaurus-settings-section", "local-ai");
  } catch {
    /* opens where it was */
  }
  document.querySelector<HTMLButtonElement>("button[title='Settings']")?.click();
}

/** "Not ready" as a message with the way to fix it. */
export function notReady(message: string): HTMLElement {
  const box = el("div", "eval-meta eval-not-ready");
  box.append(message, " ");
  if (!document.documentElement.classList.contains("guest")) {
    const b = el("button", "text-button", "Download it in Settings → Local AI");
    b.addEventListener("click", () => {
      document.querySelector(".cite-dialog-overlay")?.remove();
      openLocalAiSettings();
    });
    box.append(b);
  }
  return box;
}

export interface Evaluation {
  score: number;
  verdict: "human" | "some" | "much";
  words: number;
  passages: { text: string; score: number }[];
  model: string;
  /** When it was checked (ms). */
  at?: number;
}

const STORE = "simplesaurus:source-evaluations";

function remembered(): Record<string, Evaluation> {
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? "{}");
  } catch {
    return {};
  }
}

export function rememberedEvaluation(url: string): Evaluation | null {
  return remembered()[`${sourceIdentity(url)}|${settings.aiEvaluatorAccurate ? "7b" : "1.5b"}`] ?? null;
}

function remember(url: string, e: Evaluation) {
  try {
    const all = remembered();
    all[`${sourceIdentity(url)}|${settings.aiEvaluatorAccurate ? "7b" : "1.5b"}`] = e;
    localStorage.setItem(STORE, JSON.stringify(all));
  } catch {
    /* not remembered */
  }
}

/** A source's readable text: what `simplesaurus source add` kept, else the page now. */
export async function sourceText(url: string): Promise<string> {
  const saved = await invoke<{ text: string } | null>("saved_source", { url }).catch(() => null);
  if (saved?.text && saved.text.split(/\s+/).length > 150) return saved.text.replace(/⟦[^⟧]*⟧/g, " ");
  const page = await invoke<{ url: string; content_type: string; html: string }>("fetch_page", { url });
  if (!page.html) throw new Error("This source isn't a web page Simplesaurus can read (a PDF or a file), so it can't be checked.");
  return htmlToText(page.html, page.url).text.replace(/⟦[^⟧]*⟧/g, " ");
}

export async function evaluateSource(url: string): Promise<Evaluation> {
  const text = await sourceText(url);
  const e = await invoke<Evaluation>("ai_evaluate", { text, accurate: settings.aiEvaluatorAccurate });
  e.at = Date.now();
  remember(url, e);
  return e;
}

const VERDICT = {
  human: { head: "Reads like typical human writing", tone: "ok" },
  some: { head: "Some of this reads like AI-generated text", tone: "warn" },
  much: { head: "Much of this reads like AI-generated text", tone: "bad" },
} as const;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** The check's button and its result, for the citation window and the
 *  source panel. `url()` is the source's address when pressed. */
export function evaluatorBox(url: () => string): HTMLElement {
  const box = el("div", "eval-box");
  const run = el("button", "secondary eval-run", "Check for AI writing");
  run.title = "Estimate how much of this source reads like AI-generated text, on this computer";
  const out = el("div", "eval-out");
  box.append(run, out);

  const show = (e: Evaluation) => {
    const v = VERDICT[e.verdict];
    out.replaceChildren();
    const head = el("div", `eval-head ${v.tone}`, v.head);
    const meta = el("div", "eval-meta", `Score ${e.score.toFixed(2)} (below 0 is typical of human writing) · ${e.words.toLocaleString()} words · ${e.model}${e.at ? ` · checked ${new Date(e.at).toLocaleDateString()}` : ""}`);
    out.append(head, meta);
    if (e.verdict !== "human" && e.passages.length) {
      const d = el("details", "eval-passages");
      d.append(el("summary", undefined, "Passages that read most like AI"));
      for (const p of e.passages) {
        const q = el("blockquote", undefined, p.text.length > 400 ? `${p.text.slice(0, 400)}…` : p.text);
        q.title = `Score ${p.score.toFixed(2)}`;
        d.append(q);
      }
      out.append(d);
    }
    out.append(el("p", "eval-caveat", "A warning sign to look closer, not proof. Detectors misjudge some human writing (especially by non-native English writers, and very formulaic text), and AI text that was edited can pass as human. Weigh it with who published the source and whether its claims check out."));
    run.textContent = "Check again";
  };

  run.addEventListener("click", async () => {
    const u = url().trim();
    if (!/^https?:\/\//.test(u)) {
      out.replaceChildren(el("div", "eval-meta", "Only web pages can be checked: add the source's address first."));
      return;
    }
    const ready = await evaluatorReady();
    if (ready !== true) return void out.replaceChildren(notReady(ready));
    run.disabled = true;
    const was = run.textContent;
    run.textContent = "Checking… (up to a minute)";
    out.replaceChildren();
    try {
      show(await evaluateSource(u));
    } catch (err) {
      out.replaceChildren(el("div", "eval-meta", String(err).replace(/^Error: /, "")));
      run.textContent = was;
    }
    run.disabled = false;
  });

  // A source checked before shows its result straight away.
  queueMicrotask(() => {
    const u = url().trim();
    const before = u ? rememberedEvaluation(u) : null;
    if (before) show(before);
  });
  return box;
}
