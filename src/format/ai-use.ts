// Which Claude sessions worked on a document, and the acknowledgement that
// says so. The `simplesaurus` command records each session that writes to a
// document (Claude Code tells it the session's id) in a hidden block:
//
//   <!-- simplesaurus:ai
//   5fa0040a-339a-4268-a666-606bb71ab8ed words=812 reviews=0 first=2026-11-30 last=2026-11-30
//   238c32cd-0b1e-4c55-9d3e-2a1f0e6c9b77 words=0 reviews=9 first=2026-11-30 last=2026-11-30 url=https://claude.ai/code/session_…
//   -->
//
// and keeps one line in the text, at the end of the body, citing each:
//
//   *AI use:* Claude (Anthropic) drafted this document[^ai-5fa0040a] and reviewed it[^ai-238c32cd].
//
// Each entry links to the session's page when it has a public one, and
// otherwise says how to open it again (`claude --resume <id>`). The app
// reads the same block to send "Address suggestions" back to the session
// that wrote the document. No editor code here: the command imports it.

export interface AiSession {
  id: string;
  /** Words it added to the text. */
  words: number;
  /** Notes and suggested edits it left. */
  reviews: number;
  first: string;
  last: string;
  url: string | null;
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
    });
  }
  return out;
}

export const aiSessionsBody = (list: AiSession[]) =>
  list.map((s) => `${s.id} words=${s.words} reviews=${s.reviews} first=${s.first} last=${s.last}${s.url ? ` url=${s.url}` : ""}`).join("\n");

/** The list with this write by session `id` added in. */
export function recordSession(list: AiSession[], w: { id: string; words: number; reviews: number; date: string; url: string | null }): AiSession[] {
  const old = list.find((s) => s.id === w.id);
  const s: AiSession = old
    ? { ...old, words: old.words + Math.max(0, w.words), reviews: old.reviews + Math.max(0, w.reviews), last: w.date, url: w.url ?? old.url }
    : { id: w.id, words: Math.max(0, w.words), reviews: Math.max(0, w.reviews), first: w.date, last: w.date, url: w.url };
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

const DATE = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  const months = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  return y && m && d ? `${d} ${months[m - 1]} ${y}` : iso;
};

/** The reference entry for a session. */
export function aiEntry(s: AiSession): string {
  const year = s.first.slice(0, 4) || "n.d.";
  const where = s.url ? `<${s.url}>` : `Not public; open it again with \`claude --resume ${s.id}\`.`;
  return `Anthropic (${year}). *Claude Code session ${s.id.slice(0, 8)}* [AI conversation], ${DATE(s.first)}. ${where}`;
}

/** The sessions that wrote most of a document, most first: those that
 *  added at least a quarter of the words agents added. */
export function mainAuthors(list: AiSession[]): AiSession[] {
  const total = list.reduce((n, s) => n + s.words, 0);
  return list.filter((s) => s.words > 0 && s.words * 4 >= total).sort((a, b) => b.words - a.words);
}

/** The acknowledgement: what each session did, citing it. `bodyWords` is
 *  how many words the text has now, to say "drafted this document" only
 *  when agents wrote most of it. */
export function aiStatement(list: AiSession[], bodyWords: number): string | null {
  const wrote = list.filter((s) => s.words > 0);
  const reviewed = list.filter((s) => s.words === 0 && s.reviews > 0);
  const cite = (xs: AiSession[]) => xs.map((s) => `[^${aiKey(s)}]`).join("");
  const parts: string[] = [];
  if (wrote.length) {
    const most = wrote.reduce((n, s) => n + s.words, 0) * 2 >= bodyWords;
    parts.push(`${most ? "drafted this document" : "drafted parts of this document"}${cite(wrote)}`);
  }
  if (reviewed.length) parts.push(`reviewed it${cite(reviewed)}`);
  return parts.length ? `*AI use:* Claude (Anthropic) ${parts.join(" and ")}.` : null;
}

/** The acknowledgement paragraph, wherever it is. */
export const AI_LINE = /^\*AI use:\*[^\n]*$/m;
