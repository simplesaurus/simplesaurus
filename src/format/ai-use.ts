// Which Claude sessions worked on a document, and the acknowledgement that
// says so. The `simplesaurus` command records each session that writes to a
// document (Claude Code tells it the session's id) in a hidden block:
//
//   <!-- simplesaurus:ai
//   5fa0040a-339a-4268-a666-606bb71ab8ed words=812 reviews=0 first=2026-11-30 last=2026-11-30 models=claude-opus-5-5
//   238c32cd-0b1e-4c55-9d3e-2a1f0e6c9b77 words=0 reviews=9 first=2026-11-30 last=2026-11-30 url=https://claude.ai/code/session_…
//   -->
//
// and keeps one paragraph in the text, at the end of the body, citing each:
//
//   *AI use:* Claude (Anthropic) drafted text in this document[^ai-5fa0040a] and reviewed it[^ai-238c32cd]. <the author's own words>
//
// It says what Claude did, never how much: the command sees only what is
// written through it. The first sentence is the command's and is kept up to
// date; whatever the author writes after it (how they used Claude, that
// they checked its work: what journals and universities ask for) is theirs
// and is kept. Each entry is an ordinary reference in the form APA gives
// for AI models, so it reads in whatever citation style is chosen:
//
//   Anthropic (2026). *Claude Opus 5.5* [Large language model]. Claude Code session 5fa0040a. <link> (accessed …)
//
// linking the session's page when it has a public one, and otherwise saying
// how to open it again (`claude --resume <id>`). The app
// reads the same block to send "Address suggestions" back to the session
// that wrote the document. No editor code here: the command imports it.

import { entryMarkdown, monthName } from "../citestyle";

export interface AiSession {
  id: string;
  /** Words it added to the text. */
  words: number;
  /** Notes and suggested edits it left. */
  reviews: number;
  first: string;
  last: string;
  url: string | null;
  /** The models that wrote (ids: claude-opus-5-5), in the order first seen. */
  models: string[];
}

const LINE = /^([0-9a-f-]{8,})((?:[ \t]+[a-z]+=\S+)*)[ \t]*$/;

export function parseAiSessions(body: string | undefined): AiSession[] {
  const out: AiSession[] = [];
  for (const raw of (body ?? "").split("\n")) {
    const m = LINE.exec(raw.trim());
    if (!m) continue;
    const kv = new Map([...m[2].matchAll(/([a-z]+)=(\S+)/g)].map((x) => [x[1], x[2]]));
    out.push({
      id: m[1],
      words: Number(kv.get("words")) || 0,
      reviews: Number(kv.get("reviews")) || 0,
      first: kv.get("first") ?? "",
      last: kv.get("last") ?? kv.get("first") ?? "",
      url: kv.get("url") ?? null,
      models: (kv.get("models") ?? "").split(",").filter(Boolean),
    });
  }
  return out;
}

export const aiSessionsBody = (list: AiSession[]) =>
  list.map((s) => `${s.id} words=${s.words} reviews=${s.reviews} first=${s.first} last=${s.last}${s.models.length ? ` models=${s.models.join(",")}` : ""}${s.url ? ` url=${s.url}` : ""}`).join("\n");

/** The list with this write by session `id` added in. */
export function recordSession(list: AiSession[], w: { id: string; words: number; reviews: number; date: string; url: string | null; model?: string | null }): AiSession[] {
  const old = list.find((s) => s.id === w.id);
  const models = [...(old?.models ?? []), ...(w.model && !old?.models.includes(w.model) ? [w.model] : [])];
  const s: AiSession = old
    ? { ...old, words: old.words + Math.max(0, w.words), reviews: old.reviews + Math.max(0, w.reviews), last: w.date, url: w.url ?? old.url, models }
    : { id: w.id, words: Math.max(0, w.words), reviews: Math.max(0, w.reviews), first: w.date, last: w.date, url: w.url, models };
  return old ? list.map((x) => (x === old ? s : x)) : [...list, s];
}

/** A public page for this session, if Claude Code gave one: a cloud or
 *  shared session's claude.ai/code address, in any of its variables. */
export function sessionUrl(env: Record<string, string | undefined>): string | null {
  for (const v of Object.values(env)) {
    const m = v && /https:\/\/claude\.ai\/code\/session_[A-Za-z0-9_-]+/.exec(v);
    if (m) return m[0];
  }
  return null;
}

export const aiKey = (s: AiSession) => `ai-${s.id.slice(0, 8)}`;

/** A model's name as people know it: claude-opus-5-5 → Claude Opus 5.5,
 *  claude-sonnet-4-5-20250929 → Claude Sonnet 4.5, fable → Claude Fable. */
export function modelName(id: string): string {
  const parts = id.toLowerCase().replace(/^claude-/, "").split("-").filter((p) => !/^\d{8}$/.test(p));
  const family = parts.filter((p) => !/^\d+$/.test(p)).map((p) => p[0].toUpperCase() + p.slice(1)).join(" ");
  const version = parts.filter((p) => /^\d+$/.test(p)).join(".");
  return ["Claude", family, version].filter(Boolean).join(" ");
}

/** The reference entry for a session: an ordinary entry (citestyle.ts), so
 *  it is cited in the chosen style like any other source. */
export function aiEntry(s: AiSession): string {
  const title = s.models.length ? [...new Set(s.models.map(modelName))].join(", ") : "Claude";
  const entry = entryMarkdown({ authors: ["Anthropic"], title, kind: "Large language model", container: `Claude Code session ${s.id.slice(0, 8)}`, date: s.first, url: s.url ?? "", accessed: dayMonth(s.last) });
  return s.url ? entry : `${entry.trimEnd()} Not public: open it again with \`claude --resume ${s.id}\`.`;
}

const dayMonth = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return y && m && d ? `${d} ${monthName(m - 1)} ${y}` : iso;
};

/** The sessions that wrote most of a document, most first: those that
 *  added at least a quarter of the words agents added. */
export function mainAuthors(list: AiSession[]): AiSession[] {
  const total = list.reduce((n, s) => n + s.words, 0);
  return list.filter((s) => s.words > 0 && s.words * 4 >= total).sort((a, b) => b.words - a.words);
}

/** The command's sentence: what each session did, citing it. */
export function aiStatement(list: AiSession[]): string | null {
  const wrote = list.filter((s) => s.words > 0);
  const reviewed = list.filter((s) => s.words === 0 && s.reviews > 0);
  const cite = (xs: AiSession[]) => xs.map((s) => `[^${aiKey(s)}]`).join("");
  const parts: string[] = [];
  if (wrote.length) parts.push(`drafted text in this document${cite(wrote)}`);
  if (reviewed.length) parts.push(`${wrote.length ? "reviewed it" : "reviewed this document"}${cite(reviewed)}`);
  return parts.length ? `*AI use:* Claude (Anthropic) ${parts.join(" and ")}.` : null;
}

/** The AI use paragraph, wherever it is. */
export const AI_LINE = /^\*AI use:\*[^\n]*$/m;
/** Its first sentence, the command's (up to the full stop after its last
 *  citation; model names with dots are in the entries, never here). */
export const AI_SENTENCE = /^\*AI use:\* Claude \(Anthropic\)[^.\n]*\./;

/** The author's own words after the command's sentence ("" if none). */
export const authorsPart = (paragraph: string) => paragraph.replace(AI_SENTENCE, "").trim();
