// The model that reads handwritten equations, run off the page so writing
// stays smooth while it thinks (reader.ts starts it). First message: the
// model's files. Then strokes; the answer to each is its LaTeX.

import * as ort from "onnxruntime-web/wasm";
import wasm from "onnxruntime-web/ort-wasm-simd-threaded.wasm?url";
import { latexOf, likeliest } from "./decode";
import { modelInput, PER_POINT, type Spot } from "./strokes";

export type Ask = { kind: "model"; encoder: ArrayBuffer; decoder: ArrayBuffer; vocab: string[] } | { kind: "read"; id: number; strokes: Spot[][] };
export type Answer = { kind: "ready" } | { kind: "read"; id: number; tex: string } | { kind: "failed"; id?: number; error: string };

/** How many readings are followed at once. */
const TRIES = 3;

ort.env.wasm.wasmPaths = { wasm };
// More need shared memory, which the app's page isn't given.
ort.env.wasm.numThreads = 1;

let encoder: ort.InferenceSession;
let decoder: ort.InferenceSession;
let vocab: string[] = [];
/** The newest strokes asked about: older ones aren't worth finishing. */
let newest = 0;

async function read(id: number, strokes: Spot[][]): Promise<string> {
  const points = modelInput(strokes);
  const n = points.length / PER_POINT;
  if (!n) return "";
  const { memory, memory_mask } = await encoder.run({ points: new ort.Tensor("float32", points, [1, n, PER_POINT]), point_mask: new ort.Tensor("bool", new Uint8Array(n).fill(1), [1, n]) });
  if (!memory || !memory_mask) throw new Error("the model gave no answer");
  const ink = memory.data as Float32Array;
  const mask = memory_mask.data as Uint8Array;
  const many = <T extends Float32Array | Uint8Array>(one: T, times: number): T => {
    const all = new (one.constructor as new (n: number) => T)(one.length * times);
    for (let i = 0; i < times; i++) all.set(one, i * one.length);
    return all;
  };
  const tokens = await likeliest(
    async (written) => {
      // A turn for messages: newer strokes may have come.
      await new Promise((done) => setTimeout(done));
      const b = written.length;
      const { logits } = await decoder.run({
        previous_tokens: new ort.Tensor("int64", BigInt64Array.from(written.flat(), BigInt), [b, written[0]?.length ?? 0]),
        memory: new ort.Tensor("float32", many(ink, b), [b, ...memory.dims.slice(1)]),
        memory_mask: new ort.Tensor("bool", many(mask, b), [b, ...memory_mask.dims.slice(1)]),
      });
      return logits?.data as Float32Array;
    },
    TRIES,
    () => id !== newest,
  );
  return latexOf(tokens.map((t) => vocab[t] ?? ""));
}

/** One at a time: a session can't be asked twice at once. */
let turn: Promise<unknown> = Promise.resolve();
const say = (a: Answer) => self.postMessage(a);

self.onmessage = (e: MessageEvent<Ask>) => {
  const ask = e.data;
  if (ask.kind === "read") newest = ask.id;
  turn = turn.then(async () => {
    try {
      if (ask.kind === "model") {
        vocab = ask.vocab;
        encoder = await ort.InferenceSession.create(ask.encoder, { executionProviders: ["wasm"] });
        decoder = await ort.InferenceSession.create(ask.decoder, { executionProviders: ["wasm"] });
        return say({ kind: "ready" });
      }
      if (ask.id !== newest) return;
      const tex = await read(ask.id, ask.strokes);
      if (ask.id === newest) say({ kind: "read", id: ask.id, tex });
    } catch (err) {
      say({ kind: "failed", ...(ask.kind === "read" ? { id: ask.id } : {}), error: err instanceof Error ? err.message : String(err) });
    }
  });
};
