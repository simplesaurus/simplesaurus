// What Simplesaurus asks a Claude agent to do (ai-actions.ts starts it).
// Every request is self-contained: an agent resumed from earlier work (one
// that wrote the document, perhaps busy with something else since) must
// see at once that this is a new request, what it is about and where it
// ends, so it neither drops what it was doing nor mixes the two.

import { mainAuthors, parseAiSessions } from "./format/ai-use";
import { readMeta } from "./format/meta";

export interface DocRef {
  id: string;
  title: string;
}

const q = (id: string) => `"${id.replace(/(["\\$`])/g, "\\$1")}"`;

const TOOLS = "You can use the simplesaurus command and read files here; nothing else. Follow the Simplesaurus skill.";

export function reviewPrompt(doc: DocRef): string {
  const id = q(doc.id);
  return `[From Simplesaurus: the user pressed "Request review" on a document.]

Review the document “${doc.title}” (simplesaurus id ${id}) for the user.

1. Read it in full: \`simplesaurus read ${id}\`. Check \`simplesaurus attachments ${id}\` for an assignment brief or other attachment that sets the task, and read it with --read.
2. Review it as a careful editor and an expert in its subject would: are its claims right and supported (a claim with no source, a source that doesn't say what's claimed), is it clear and well ordered for its readers, is anything missing or not needed, do the diagrams show what the text says?
3. Put the review in the document, without rewriting it yourself: a note for a problem or a question (\`simplesaurus note ${id} --on "exact text" --text "…"\`), a suggested edit where you can give the exact words (\`simplesaurus suggest ${id} --replace "old" --with "new"\`, --delete, or --after … --insert). The user accepts or rejects each in the app. At most 15 items, the most important first; each note says why.
4. End with a short reply: the two or three things that matter most.

${TOOLS}`;
}

export function addressPrompt(doc: DocRef, resumed: boolean): string {
  const id = q(doc.id);
  return `[From Simplesaurus: the user pressed "Address suggestions" on a document${resumed ? " you wrote" : ""}.]

This is a new request, separate from anything else you were doing. If you were in the middle of other work, don't drop it or mix the two: finish the step you were on, deal with this request, then go back to it and say so.

The document: “${doc.title}” (simplesaurus id ${id}).${resumed ? " You wrote most of it earlier in this conversation: use what you know about why it says what it says." : ""}

1. List its notes and suggested edits: \`simplesaurus review ${id}\`. Read the document as well for context: \`simplesaurus read ${id}\`.
2. Each suggested edit: accept it (\`simplesaurus review ${id} accept <n>\`) if it makes the document better, or reject it (\`simplesaurus review ${id} reject <n>\`) if it would make it wrong or worse.
3. Each note: make the change it asks for (\`simplesaurus replace\`, or \`simplesaurus section ${id} "Heading" --write\`; cite sources as the skill says), then resolve it (\`simplesaurus review ${id} resolve <n>\`). A note only the user can answer, or one you disagree with, stays: say why in your reply.
4. The numbers after the one you acted on change: each command prints the list again.
5. Reply with what you changed, what you rejected and why, and what you left for the user.

${TOOLS}`;
}

/** The Claude session that wrote most of a document, if one did: where
 *  "Address suggestions" goes first. */
export function authorSession(md: string): string | null {
  return mainAuthors(parseAiSessions(readMeta(md, "ai").at(-1)?.body))[0]?.id ?? null;
}
