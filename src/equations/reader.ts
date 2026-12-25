// Handwritten equations read as LaTeX: the model's files from the backend
// (equation_model.rs) and the worker that runs it, which lives only while an
// Equation window is open, so its memory is given back.

import { invoke } from "@tauri-apps/api/core";
import type { Answer, Ask } from "./worker";
import type { Spot } from "./strokes";

export interface ModelStatus {
  size: number;
  done: number;
  downloaded: boolean;
  downloading: boolean;
}
export const modelStatus = () => invoke<ModelStatus>("equation_model");
export const downloadModel = () => invoke<void>("equation_model_download");
export const stopDownload = () => invoke<void>("equation_model_stop");
export const deleteModel = () => invoke<void>("equation_model_delete");
export const MODEL_CREDIT = "ink2latex by Kazi Abu Rousan, trained on Google's MathWriting, free for non-commercial use (CC BY-NC-SA 4.0)";

export interface Reader {
  /** Read these; an earlier reading not finished is dropped. */
  read: (strokes: Spot[][]) => void;
  /** Nothing is being asked any more (the paper was cleared). */
  forget: () => void;
  close: () => void;
}

export function openReader(o: { onRead: (tex: string) => void; onReady: () => void; onError: (why: string) => void }): Reader {
  const worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
  let asked = 0;
  let closed = false;
  const send = (a: Ask, give: Transferable[] = []) => !closed && worker.postMessage(a, give);
  worker.onmessage = (e: MessageEvent<Answer>) => {
    const a = e.data;
    if (closed) return;
    if (a.kind === "ready") o.onReady();
    else if (a.kind === "failed") o.onError(a.error);
    else if (a.id === asked) o.onRead(a.tex);
  };
  worker.onerror = (e) => !closed && o.onError(e.message || "it couldn't be started");
  const file = async (name: string) => new Uint8Array(await invoke<ArrayBuffer>("equation_model_file", { name })).buffer;
  void (async () => {
    try {
      const [vocab, encoder, decoder] = await Promise.all([file("vocab.json"), file("encoder.onnx"), file("decoder.onnx")]);
      const { tokens } = JSON.parse(new TextDecoder().decode(vocab)) as { tokens: string[] };
      send({ kind: "model", encoder, decoder, vocab: tokens }, [encoder, decoder]);
    } catch (e) {
      if (!closed) o.onError(String(e));
    }
  })();
  return {
    read: (strokes) => void send({ kind: "read", id: ++asked, strokes }),
    forget: () => void asked++,
    close: () => {
      closed = true;
      worker.terminate();
    },
  };
}
