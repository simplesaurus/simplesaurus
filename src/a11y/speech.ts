// Saying text aloud, with each word's turn reported so it can be marked.
// The browser's own voice where it has one (it says exactly which word it
// is on); else the computer's speech program, started by the app, with
// each word's turn worked out from how long words take to say.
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

/** How long each word takes at an ordinary reading-aloud pace (about 170
 *  words a minute), in milliseconds: longer words longer, a breath after a
 *  comma, more after a full stop. */
export function paced(words: Word[]): number[] {
  return words.map((w) => {
    const letters = w.text.replace(/[^\p{L}\p{N}]/gu, "").length;
    const pause = /[.!?]["')\]]?$/.test(w.text) ? 380 : /[,;:]$/.test(w.text) ? 180 : 0;
    return 170 + 42 * letters + pause;
  });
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

/** Say `text`. `onWord(i)` as word `i` begins; `onEnd(why)` once, when it
 *  is over: said to the end, stopped, or why it couldn't be said. */
export function speak(text: string, onWord: (index: number) => void, onEnd: (why: "done" | "stopped" | { failed: string }) => void): Speaking {
  const words = wordsOf(text);
  let over = false;
  let timers: ReturnType<typeof setTimeout>[] = [];
  let how: "browser" | "system" | null = null;
  const end = (why: "done" | "stopped" | { failed: string }) => {
    if (over) return;
    over = true;
    timers.forEach(clearTimeout);
    onEnd(why);
  };
  void (async () => {
    if ((await voices()) > 0 && !over) {
      how = "browser";
      const u = new SpeechSynthesisUtterance(text);
      u.lang = document.documentElement.lang || navigator.language;
      u.onboundary = (e) => {
        if (e.name && e.name !== "word") return;
        const i = words.findIndex((w, n) => e.charIndex >= w.at && e.charIndex < (words[n + 1]?.at ?? Infinity));
        if (i >= 0) onWord(i);
      };
      u.onend = () => end("done");
      u.onerror = (e) => end(e.error === "canceled" || e.error === "interrupted" ? "stopped" : { failed: `The voice stopped: ${e.error}` });
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(u);
      return;
    }
    if (over) return;
    how = "system";
    // The computer's speech program: it doesn't say which word it is on, so each is marked at its turn.
    let t = 250;
    paced(words).forEach((ms, i) => {
      timers.push(setTimeout(() => !over && onWord(i), t));
      t += ms;
    });
    try {
      const finished = await invoke<boolean>("speak", { text });
      end(finished ? "done" : "stopped");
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
