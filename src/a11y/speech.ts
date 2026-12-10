// Saying text aloud, with each word's turn reported so it can be marked.
// Browser voices report word boundaries. System voices only report when
// an utterance finishes, so they mark one spoken sentence at a time.
import { invoke } from "@tauri-apps/api/core";

export interface Word {
  text: string;
  /** Where it starts in the text said. */
  at: number;
}

/** The words of `text`, with where each starts. */
export function wordsOf(text: string): Word[] {
  return [...text.matchAll(/\S+/g)].map((m) => ({ text: m[0], at: m.index }));
}

export interface Speaking {
  stop(): void;
}

async function voices(): Promise<number> {
  const synth = window.speechSynthesis;
  if (!synth) return 0;
  if (synth.getVoices().length) return synth.getVoices().length;
  // (They arrive a moment after the first ask, in most browsers.)
  await new Promise<void>((done) => {
    const t = setTimeout(done, 400);
    synth.addEventListener?.("voiceschanged", () => (clearTimeout(t), done()), { once: true });
  });
  return synth.getVoices().length;
}

/** Say `text`. Mark the word or sentence [first, last] being spoken. `onEnd(why)` once, when it
 *  is over: said to the end, stopped, or why it couldn't be said. */
export function speak(text: string, mark: (first: number, last: number) => void, onEnd: (why: "done" | "stopped" | { failed: string }) => void): Speaking {
  const words = wordsOf(text);
  let over = false;
  let how: "browser" | "system" | null = null;
  const end = (why: "done" | "stopped" | { failed: string }) => {
    if (over) return;
    over = true;
    onEnd(why);
  };
  void (async () => {
    if ((await voices()) > 0 && !over) {
      how = "browser";
      const u = new SpeechSynthesisUtterance(text);
      u.lang = document.documentElement.lang || navigator.language;
      u.onboundary = (e) => {
        if (over || (e.name && e.name !== "word")) return;
        const i = words.findIndex((w, n) => e.charIndex >= w.at && e.charIndex < (words[n + 1]?.at ?? Infinity));
        if (i >= 0) mark(i, i);
      };
      u.onend = () => end("done");
      u.onerror = (e) => end(e.error === "canceled" || e.error === "interrupted" ? "stopped" : { failed: `The voice stopped: ${e.error}` });
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(u);
      return;
    }
    if (over) return;
    how = "system";
    // Each native call waits for playback. Never advance a highlight from
    // a guessing timer, or break a sentence into choppy one-word calls.
    try {
      let next = 0;
      for (const { segment, index } of new Intl.Segmenter(undefined, { granularity: "sentence" }).segment(text)) {
        const first = next;
        while (next < words.length && words[next]!.at < index + segment.length) next++;
        if (next === first) continue;
        mark(first, next - 1);
        const finished = await invoke<boolean>("speak", { text: segment.trim() });
        if (over || !finished) return end("stopped");
      }
      end("done");
    } catch (e) {
      end({ failed: String(e instanceof Error ? e.message : e).replace(/^Error: /, "") });
    }
  })();
  return {
    stop() {
      if (over) return;
      if (how === "browser") window.speechSynthesis.cancel();
      else if (how === "system") void invoke("speak_stop").catch(() => {});
      end("stopped");
    },
  };
}
