// Settings → Local AI: the tools that run language models on this
// computer (the simplesaurus-ai program, ai/), each with its model to download and
// a switch.

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { aiSupported, type Settings } from "./settings";
import { confirm, el, errorText } from "./ui";
import { deleteModel, downloadModel, MODEL_CREDIT, modelStatus } from "./equations/reader";

export interface ModelStatus {
  id: string;
  name: string;
  size: number;
  downloaded: boolean;
  downloading: boolean;
  partial: number;
}

type Progress = { id: string; done: number; total: number; state: "downloading" | "done" | "cancelled" | "failed"; error: string | null };

const gb = (n: number) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.round(n / 1e6)} MB`);

let models: ModelStatus[] = [];
/** Whether `models` has been asked for yet: until then, nothing is known
 *  to be missing (and no tool is turned off for it). */
let known = false;
/** Asked when a download finishes or a model is deleted. */
const listeners = new Set<() => void>();
export const onModelsChanged = (f: () => void) => (listeners.add(f), () => listeners.delete(f));

export async function refreshModels(): Promise<ModelStatus[]> {
  models = (await invoke<ModelStatus[] | null>("ai_models").catch(() => null)) ?? [];
  known = true;
  for (const f of listeners) f();
  return models;
}

/** Is this model on this computer? (Known after refreshModels.) */
export const hasModel = (id: string) => models.some((m) => m.id === id && m.downloaded);

/** Which model each tool uses. */
export const TOOL_MODEL = { text: "qwen-0.5b", claims: "qwen-1.5b", evaluator: "qwen-1.5b", evaluatorAccurate: "qwen-7b" } as const;


function switchFor(name: string, on: boolean, change: (on: boolean) => void): { label: HTMLLabelElement; box: HTMLInputElement } {
  const label = el("label", "switch");
  label.innerHTML = `<input type="checkbox"><span></span>`;
  const box = label.querySelector("input")!;
  // (The switch has no words of its own: named for a screen reader.)
  box.setAttribute("aria-label", name);
  box.checked = on;
  box.addEventListener("change", () => change(box.checked));
  return { label, box };
}

/** One model's download state and buttons. `usedBy` names the other tools
 *  that share it, so deleting it says what stops working. */
function modelControl(id: string, usedBy: string[], onChange: () => void): HTMLElement {
  const box = el("div", "ai-model");
  const line = el("div", "ai-model-line");
  const bar = el("div", "ai-progress");
  const fill = el("div", "ai-progress-fill");
  bar.append(fill);
  const note = el("div", "ai-model-note");
  box.append(line, bar, note);
  let live: { done: number; total: number } | null = null;
  let error = "";

  const draw = () => {
    const m = models.find((x) => x.id === id);
    line.replaceChildren();
    if (!m) return;
    const name = el("span", "ai-model-name", `${m.name} · ${gb(m.size)}`);
    line.append(name);
    const busy = m.downloading || !!live;
    bar.hidden = !busy && !(m.partial > 0 && !m.downloaded);
    const done = live?.done ?? m.partial;
    fill.style.width = `${Math.min(100, (done / m.size) * 100)}%`;
    const button = (text: string, cls: string, run: () => void) => {
      const b = el("button", cls, text);
      b.addEventListener("click", run);
      line.append(b);
    };
    if (m.downloaded) {
      line.append(el("span", "ai-model-state ok", "Downloaded"));
      button("Delete", "ghost", async () => {
        const also = usedBy.length ? [`It is also used by ${usedBy.join(" and ")}, which will stop working too.`] : [];
        if (!(await confirm({ title: `Delete ${m.name} from this computer?`, body: ["It can be downloaded again.", ...also], ok: "Delete", about: "deleteModel" }))) return;
        await invoke("ai_delete", { id });
        await refreshModels();
        onChange();
      });
    } else if (busy) {
      line.append(el("span", "ai-model-state", `${Math.round((done / m.size) * 100)}% · ${gb(done)} of ${gb(m.size)}`));
      button("Pause", "ghost", () => void invoke("ai_cancel", { id }));
    } else if (m.partial > 0) {
      line.append(el("span", "ai-model-state", `Paused at ${Math.round((m.partial / m.size) * 100)}%`));
      button("Resume", "primary", start);
      button("Delete", "ghost", async () => {
        await invoke("ai_delete", { id });
        await refreshModels();
      });
    } else {
      button(`Download`, "primary", start);
    }
    note.textContent = error;
    note.hidden = !error;
  };

  async function start() {
    error = "";
    live = { done: models.find((x) => x.id === id)?.partial ?? 0, total: 0 };
    draw();
    try {
      await invoke("ai_download", { id });
    } catch (e) {
      error = String(e);
    }
    live = null;
    await refreshModels();
    onChange();
  }

  void listen<Progress>("ai-download", (e) => {
    if (e.payload.id !== id || !box.isConnected) return;
    if (e.payload.state === "downloading") live = { done: e.payload.done, total: e.payload.total };
    if (e.payload.state === "failed") error = e.payload.error ?? "The download failed.";
    draw();
  });
  // Built before it's on screen: stop listening only once it has been shown and closed.
  let shown = false;
  const off = onModelsChanged(() => {
    if (box.isConnected) shown = true;
    else if (shown) return void off();
    draw();
  });
  draw();
  return box;
}

/** The model that reads handwritten equations: it has no switch, being used
 *  only in the Equation window (equations/), which offers it too. */
function equationTool(): HTMLElement {
  const card = el("section", "ai-tool");
  const head = el("div", "ai-tool-head");
  head.append(el("div", "ai-tool-title", "Handwritten equations"));
  const line = el("div", "ai-model-line");
  const note = el("div", "ai-model-note");
  note.hidden = true;
  const draw = async () => {
    const m = await modelStatus().catch(() => null);
    if (!m) return void (card.hidden = true);
    const b = el("button", m.downloaded ? "ghost" : "primary", m.downloaded ? "Delete" : m.downloading ? "Downloading…" : m.done ? "Resume" : "Download");
    b.disabled = m.downloading;
    b.addEventListener("click", () => {
      b.disabled = true;
      if (!m.downloaded) b.textContent = "Downloading…";
      note.hidden = true;
      void (m.downloaded ? deleteModel() : downloadModel())
        .catch((e) => {
          note.textContent = errorText(e);
          note.hidden = false;
        })
        .then(draw);
    });
    line.replaceChildren(el("span", "ai-model-name", `ink2latex · ${gb(m.size)}`), ...(m.downloaded ? [el("span", "ai-model-state ok", "Downloaded")] : []), b);
  };
  card.append(head, el("p", "ai-tool-what", `Turns an equation written by hand into LaTeX (Drawing → Equation). The model is ${MODEL_CREDIT}.`), line, note);
  void draw();
  return card;
}

/** The section's body. `settings`: as the person chose them (settings.ts `chosenSettings`), since
 *  every switch here shows and changes a choice. */
export function localAiSection(settings: Settings, update: (p: Partial<Settings>) => Promise<void>): HTMLElement {
  const wrap = el("div", "ai-tools");
  if (!aiSupported) {
    wrap.append(
      el("p", "ai-tool-what", "This computer's processor can't run the local AI tools. They need a processor with AVX2: most made since 2013 have it, but not the Celeron and Pentium Silver or N-series chips in many budget laptops."),
      el("p", "ai-tool-hint", "Everything else in Simplesaurus works as usual, including spelling and grammar, word completion and Check for uncited claims."),
      equationTool(),
    );
    return wrap;
  }
  const redraws: (() => void)[] = [];
  const redrawAll = () => redraws.forEach((f) => f());

  const tool = (o: {
    title: string;
    what: string;
    key: "aiTextPrediction" | "aiCitationPrediction" | "aiSourceEvaluator";
    model: string;
    shares: string[];
    extra?: HTMLElement[];
    lead?: HTMLElement[];
  }) => {
    const card = el("section", "ai-tool");
    const head = el("div", "ai-tool-head");
    const title = el("div", "ai-tool-title", o.title);
    const sw = switchFor(o.title, settings[o.key], (on) => void update({ [o.key]: on } as Partial<Settings>));
    head.append(title, sw.label);
    const what = el("p", "ai-tool-what", o.what);
    const hint = el("p", "ai-tool-hint");
    const sync = () => {
      if (!known) return;
      const ready = hasModel(o.model);
      sw.box.disabled = !ready;
      if (!ready && sw.box.checked) {
        sw.box.checked = false;
        void update({ [o.key]: false } as Partial<Settings>);
      }
      hint.textContent = ready ? "" : "Download its model to turn it on.";
      hint.hidden = ready;
    };
    redraws.push(sync);
    card.append(...(o.lead ?? []), head, what, modelControl(o.model, o.shares, redrawAll), hint, ...(o.extra ?? []));
    sync();
    wrap.append(card);
  };


  tool({
    title: "Text prediction",
    what: "Suggests the next few words in grey when you pause, from the text before the cursor. Press Tab to take them, or keep typing. Works with word completion (Settings → Writing): that finishes the word, this the phrase.",
    key: "aiTextPrediction",
    model: TOOL_MODEL.text,
    shares: [],
  });
  tool({
    title: "Citation prediction",
    what: "Adds the model's judgement to Check for uncited claims (⋮ menu): it also flags sentences that state a fact needing a source but don't look like one to the rules.",
    key: "aiCitationPrediction",
    model: TOOL_MODEL.claims,
    shares: ["the source evaluator"],
  });

  // The evaluator can use a larger model for a more careful judgement.
  const accurateRow = el("div", "ai-tool-option");
  const accurate = switchFor("Use the larger model", settings.aiEvaluatorAccurate, (on) => void update({ aiEvaluatorAccurate: on }));
  const accurateText = el("div");
  accurateText.append(el("div", "ai-tool-title small", "Use the larger model"), el("p", "ai-tool-what", "More accurate, especially on text from recent chatbots, but slower: up to a minute or two per source without a graphics card."));
  accurateRow.append(accurateText, accurate.label);
  const accurateModel = modelControl(TOOL_MODEL.evaluatorAccurate, [], () => {
    redrawAll();
  });
  redraws.push(() => {
    if (!known) return;
    const ready = hasModel(TOOL_MODEL.evaluatorAccurate);
    accurate.box.disabled = !ready;
    if (!ready && accurate.box.checked) {
      accurate.box.checked = false;
      void update({ aiEvaluatorAccurate: false });
    }
  });
  tool({
    title: "Source evaluator",
    what: "Check for AI writing: in the citation window and beside a source, it estimates how much of the source's text reads like AI-generated writing (Fast-DetectGPT). A warning sign to look closer, never proof: detectors misjudge some human writing, notably by non-native English writers, and lightly edited AI text can pass as human.",
    key: "aiSourceEvaluator",
    model: TOOL_MODEL.evaluator,
    shares: ["citation prediction"],
    extra: [accurateRow, accurateModel],
  });

  wrap.append(equationTool());
  const foot = el("p", "ai-tools-foot", "The other models are Qwen2.5 (Apache 2.0), downloaded from Hugging Face. All are kept in Simplesaurus's data folder, not your library, and run on this computer: nothing you write or read is sent anywhere.");
  wrap.append(foot);
  void refreshModels().then(redrawAll);
  return wrap;
}

/** Keep in memory the models of the tools that are on, and free the rest:
 *  the first prediction then doesn't wait for a model to load. */
export function syncLocalAi(s: Settings) {
  if (document.documentElement.classList.contains("guest")) return;
  const wanted = new Set<string>();
  if (s.aiTextPrediction) wanted.add(TOOL_MODEL.text);
  if (s.aiCitationPrediction) wanted.add(TOOL_MODEL.claims);
  if (s.aiSourceEvaluator) wanted.add(s.aiEvaluatorAccurate ? TOOL_MODEL.evaluatorAccurate : TOOL_MODEL.evaluator);
  for (const id of [TOOL_MODEL.text, TOOL_MODEL.claims, TOOL_MODEL.evaluatorAccurate]) {
    // The 7B is big: only kept loaded once it has been used (ai_evaluate loads it).
    if (wanted.has(id) && id !== TOOL_MODEL.evaluatorAccurate) void invoke("ai_warm", { id }).catch(() => {});
    else if (!wanted.has(id)) void invoke("ai_unload", { id }).catch(() => {});
  }
}
