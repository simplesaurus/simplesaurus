// The Claude button in a document's bar (shown when Claude Code and the
// Simplesaurus skill are on this computer): "Request review" starts an
// agent that leaves notes and suggested edits; "Address suggestions" starts
// one that deals with them, going back to the session that wrote the
// document when there is one (agents.rs). While an agent works the button
// says so, with Stop; what it writes appears in the document as any
// agent's edits do (agent-edits.ts).

import { invoke } from "@tauri-apps/api/core";
import { addressPrompt, authorSession, reviewPrompt, type DocRef } from "./ai-prompts";
import { errorText, showMenu, toast, toolButton } from "./ui";

/** How start_claude_agent's error begins when Claude Code won't work in the folder. */
const UNTRUSTED = "Claude Code hasn't been allowed to work in";
import { stripReview } from "./review/format";
import { settings } from "./settings";


type Task = "review" | "address";
interface Running {
  id: string;
  task: Task;
  /** The doc it works on (an agent outlives the screen that started it). */
  doc: string;
}

/** Agents started from this window, by document id. */
const running = new Map<string, Running>();
let ready: Promise<boolean> | null = null;
const agentsReady = () => (ready ??= invoke<boolean>("claude_agents_ready").catch(() => false));

const WORKING = { review: "Claude is reviewing", address: "Claude is addressing suggestions" };
const DONE = {
  review: "Claude has finished reviewing: its notes and suggested edits are in the margin.",
  address: "Claude has finished addressing the notes and suggestions.",
};

/** Notes and suggested edits in a file, for the menu. */
const hasReview = (md: string) => stripReview(md) !== md;

export interface AiButtonContext {
  library: () => Promise<string>;
  /** The open document's id (null before it has one). */
  docId: () => string | null;
  /** Its title, once the editor is up. */
  title: () => string;
  /** The open document's text as its file holds it. */
  text: () => string;
  /** Save what's typed, so the agent reads it. */
  flush: () => Promise<void>;
}

/** The button, hidden until Claude is found to be set up. */
export function claudeButton(c: AiButtonContext): HTMLButtonElement {
  const b = toolButton("", "Claude", "Ask Claude to review this document or to deal with its notes and suggestions", () => open()) as HTMLButtonElement;
  b.classList.add("claude-button");
  b.hidden = true;
  // Shown when Claude is set up and the button is on (Settings → Claude).
  let found = false;
  const place = () => {
    b.hidden = !found || !settings.claudeButton;
    if (!b.isConnected && found) window.removeEventListener("simplesaurus:claude-button", place);
  };
  window.addEventListener("simplesaurus:claude-button", place);
  void agentsReady().then((ok) => {
    found = ok;
    place();
    if (ok) watch();
  });

  const label = (text: string) => (b.querySelector("span")!.textContent = text);
  const show = () => {
    const r = current();
    b.classList.toggle("working", !!r);
    label(r ? `${WORKING[r.task]}…` : "Claude");
    b.title = r ? `${WORKING[r.task]}. Its changes appear as it makes them; open the menu to stop it.` : "Ask Claude to review this document or to deal with its notes and suggestions";
  };
  const current = () => {
    const id = c.docId();
    return id ? running.get(id) : undefined;
  };

  // How each agent is getting on: every few seconds while one runs.
  let timer = 0;
  const watch = () => {
    clearTimeout(timer);
    show();
    if (!running.size) return;
    timer = window.setTimeout(async () => {
      if (!b.isConnected) return;
      for (const r of [...running.values()]) {
        const s = await invoke<{ state: string } | null>("claude_agent_state", { id: r.id }).catch(() => null);
        if (!s || s.state === "done") {
          running.delete(r.doc);
          toast(DONE[r.task]);
        } else if (s.state === "blocked") b.title = `Claude is waiting for an answer. Open it in a terminal with: claude attach ${r.id}`;
      }
      watch();
    }, 4000);
  };

  const start = async (task: Task) => {
    const docId = c.docId();
    if (!docId) return;
    await c.flush();
    const d: DocRef = { id: c.docId() ?? docId, title: c.title() };
    const md = c.text();
    const author = task === "address" ? authorSession(md) : null;
    const library = await c.library();
    const begin = (resume: string | null) =>
      invoke<{ id: string; copy: boolean; resumed: boolean }>("start_claude_agent", {
        library,
        name: `${task === "review" ? "Review" : "Address suggestions"}: ${d.title}`.slice(0, 80),
        prompt: task === "review" ? reviewPrompt(d) : addressPrompt(d, !!resume),
        resume,
      });
    let untrusted = false;
    try {
      // The session that wrote it may have been started in a folder Claude
      // Code won't work in unasked (it never keeps the home folder's trust):
      // then a new session, in the library, deals with them.
      const started = await begin(author).catch((e) => {
        if (!author || !errorText(e).includes(UNTRUSTED)) throw e;
        untrusted = true;
        return begin(null);
      });
      running.set(d.id, { id: started.id, task, doc: d.id });
      toast(
        task === "review"
          ? "Claude is reviewing this document. Its notes and suggested edits will appear in the margin."
          : started.resumed
            ? started.copy
              ? "The session that wrote this document is busy, so a copy of it is dealing with the notes and suggestions."
              : "The session that wrote this document is dealing with the notes and suggestions."
            : untrusted
              ? "The session that wrote this document was started in a folder Claude Code hasn't been allowed to work in, so a new session is dealing with the notes and suggestions."
              : "Claude is dealing with the notes and suggestions.",
      );
    } catch (e) {
      toast(errorText(e));
    }
    watch();
  };

  const open = () => {
    const r = current();
    if (r) {
      showMenu(b, [
        {
          label: "Stop Claude",
          run: () =>
            void invoke("stop_claude_agent", { id: r.id })
              .then(() => {
                running.delete(r.doc);
                toast("Stopped. What Claude changed so far stays; undo it in History if you need to.");
                watch();
              })
              .catch((e) => toast(errorText(e))),
        },
      ]);
      return;
    }
    const pending = hasReview(c.text());
    showMenu(b, [
      { label: "Request review", hint: "Claude leaves notes and suggested edits", run: () => void start("review") },
      {
        label: "Address suggestions",
        hint: authorSession(c.text()) ? "Goes back to the Claude session that wrote it" : "Claude deals with each note and suggestion",
        disabled: pending ? false : "There are no notes or suggested edits to address",
        run: () => void start("address"),
      },
    ]);
  };

  return b;
}
