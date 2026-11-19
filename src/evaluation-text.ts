// The source evaluator's wording (Check for AI writing), shared by the app
// (source-evaluator.ts) and the command line (cli/local-ai.ts), so both say
// the same thing.

export interface Evaluation {
  score: number;
  verdict: "human" | "some" | "much";
  words: number;
  passages: { text: string; score: number }[];
  model: string;
  /** When it was checked (ms). */
  at?: number;
}

export const VERDICT = {
  human: { head: "Reads like typical human writing", tone: "ok" },
  some: { head: "Some of this reads like AI-generated text", tone: "warn" },
  much: { head: "Much of this reads like AI-generated text", tone: "bad" },
} as const;

/** The line under the verdict, without the date. */
export const scoreLine = (e: Evaluation) => `Score ${e.score.toFixed(2)} (below 0 is typical of human writing) · ${e.words.toLocaleString()} words · ${e.model}`;

export const CAVEAT =
  "A warning sign to look closer, not proof. Detectors misjudge some human writing (especially by non-native English writers, and very formulaic text), and AI text that was edited can pass as human. Weigh it with who published the source and whether its claims check out.";
