// Jira issues as private sources: the JSON Jira's REST API returns (or a
// tool passes on) turned into plain text, verbatim, with nothing fetched.

/** Atlassian Document Format (Jira's rich text) as plain text. */
export function adfText(node: unknown): string {
  if (typeof node === "string") return node;
  if (!node || typeof node !== "object") return "";
  const n = node as { type?: string; text?: string; content?: unknown[]; attrs?: { text?: string; shortName?: string; url?: string } };
  if (n.type === "text") return n.text ?? "";
  if (n.type === "hardBreak") return "\n";
  if (n.type === "mention" || n.type === "emoji") return n.attrs?.text ?? n.attrs?.shortName ?? "";
  if (n.type === "inlineCard") return n.attrs?.url ?? "";
  const inner = (n.content ?? []).map(adfText);
  if (n.type === "listItem") return `- ${inner.join("").trim()}\n`;
  if (n.type === "codeBlock") return `\n${inner.join("")}\n\n`;
  const block = ["paragraph", "heading", "blockquote", "bulletList", "orderedList", "table", "tableRow", "panel", "rule"].includes(n.type ?? "");
  return inner.join(n.type === "tableRow" ? " | " : "") + (block ? "\n\n" : "");
}

/** A Jira issue as returned by its REST API (or a tool that passes that
 *  JSON on): the text of the record, verbatim, for a private source. */
export function jiraText(raw: string): { text: string; title: string; date?: string } | null {
  let j: unknown;
  try {
    j = JSON.parse(raw);
  } catch {
    return null;
  }
  const issue = (j as { issues?: unknown[] }).issues?.[0] ?? j;
  const { key, fields } = issue as { key?: string; fields?: Record<string, unknown> };
  if (!fields || typeof fields !== "object") return null;
  const f = fields as {
    summary?: string; status?: { name?: string }; issuetype?: { name?: string }; priority?: { name?: string }; created?: string;
    assignee?: { displayName?: string }; reporter?: { displayName?: string }; description?: unknown;
    comment?: { comments?: { author?: { displayName?: string }; created?: string; body?: unknown }[] };
  };
  const meta = [f.issuetype?.name, f.status?.name && `Status: ${f.status.name}`, f.priority?.name && `Priority: ${f.priority.name}`, f.reporter?.displayName && `Reporter: ${f.reporter.displayName}`, f.assignee?.displayName && `Assignee: ${f.assignee.displayName}`].filter(Boolean).join(" · ");
  const comments = (f.comment?.comments ?? []).map((c) => `Comment by ${c.author?.displayName ?? "someone"}${c.created ? `, ${c.created.slice(0, 10)}` : ""}:\n\n${adfText(c.body).trim()}`);
  const title = `${key ? `${key}: ` : ""}${f.summary ?? ""}`.trim();
  const text = [`# ${title}`, meta, adfText(f.description).trim(), ...comments].filter(Boolean).join("\n\n").replace(/\n{3,}/g, "\n\n");
  return { text, title, date: f.created?.slice(0, 4) };
}

