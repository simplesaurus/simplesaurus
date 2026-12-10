// The agent button in a document's bar (shown when an agent it can start,
// Claude Code or Kiro, is on this computer with the Simplesaurus skill; it
// uses the one chosen in Settings → Agents): "Request review" starts an agent
// that leaves notes and suggested edits; "Address suggestions" starts one
// that deals with them, going back to the Claude Code session that wrote the
// document when there is one (agents.rs, kiro_agent.rs). While an agent works the button
// says so, with Stop; what it writes appears in the document as any
// agent's edits do (agent-edits.ts).

import { invoke } from "@tauri-apps/api/core";
import { addressPrompt, authorSession, reviewPrompt, type DocRef } from "./ai-prompts";
import { errorText, showMenu, toast, toolButton } from "./ui";
import { ICON } from "./icons";

/** How start_agent's error begins when Claude Code won't work in the folder. */
const UNTRUSTED = "Claude Code hasn't been allowed to work in";
import { stripReview } from "./review/format";
import { settings } from "./settings";


type Task = "review" | "address";
/** The agents the button can start, and what it calls them. */
const NAMES: Record<string, string> = { claude: "Claude", kiro: "Kiro" };
export const agentName = (id: string) => NAMES[id] ?? id;

interface Running {
  agent: string;
  id: string;
  task: Task;
  /** The doc it works on (an agent outlives the screen that started it). */
  doc: string;
}

/** Agents started from this window, by document id. */
const running = new Map<string, Running>();
let ready: Promise<string[]> | null = null;
/** The agents on this computer the button can start (agents.rs). */
export const runnableAgents = () => (ready ??= invoke<string[]>("runnable_agents").catch(() => [] as string[]).then((list) => (known = list)));
let known: string[] | null = null;
/** The one the button uses: the one chosen in Settings if it's here, else the first. */
const chosen = (list: string[]) => (list.includes(settings.docAgent) ? settings.docAgent : (list[0] ?? null));
/** The agent "Start agent here" would start: undefined while that is
 *  still being found out, null when there is none. */
export const agentToStart = (): string | null | undefined => (known ? chosen(known) : undefined);
/** That agent, once known. */
export const agentToStartSoon = async () => chosen(await runnableAgents());

const WORKING = { review: (n: string) => `${n} is reviewing`, address: (n: string) => `${n} is addressing suggestions` };
const DONE = {
  review: (n: string) => `${n} has finished reviewing: its notes and suggested edits are in the margin.`,
  address: (n: string) => `${n} has finished addressing the notes and suggestions.`,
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

/** The button, hidden until an agent it can start is found. */
export function agentButton(c: AiButtonContext) {
  const b = toolButton(ICON.agent, "Agent", "Ask an agent to review this document or to deal with its notes and suggestions", () => open()) as HTMLButtonElement;
  b.classList.add("claude-button");
  b.hidden = true;
  // Shown when an agent is set up and the button is on (Settings → Agents).
  let found: string[] = [];
  let agent: string | null = null;
  const place = () => {
    agent = chosen(found);
    b.hidden = !agent || !settings.claudeButton;
    show();
  };
  const show = () => {
    const r = current();
    const name = agentName(r?.agent ?? agent ?? "");
    b.classList.toggle("working", !!r);
    const label = r ? `${WORKING[r.task](name)}…` : name || "Agent";
    b.querySelector(".toolbar-label")!.textContent = label;
    b.setAttribute("aria-label", label);
    b.title = r ? `${WORKING[r.task](name)}. Its changes appear as it makes them; open the menu to stop it.` : `Ask ${name} to review this document or to deal with its notes and suggestions`;
  };
  const current = () => {
    const id = c.docId();
    return id ? running.get(id) : undefined;
  };

  // How each agent is getting on: every few seconds while one runs.
  let mounted = false;
  let timer = 0;
  const watch = () => {
    clearTimeout(timer);
    if (!mounted) return;
    show();
    if (!running.size) return;
    timer = window.setTimeout(async () => {
      if (!b.isConnected) return;
      for (const r of [...running.values()]) {
        const s = await invoke<{ state: string } | null>("agent_state", { agent: r.agent, id: r.id }).catch(() => null);
        if (!s || s.state === "done") {
          running.delete(r.doc);
          toast(DONE[r.task](agentName(r.agent)));
        } else if (s.state === "blocked" && r.agent === "claude") b.title = `Claude is waiting for an answer. Open it in a terminal with: claude attach ${r.id}`;
      }
      watch();
    }, 4000);
  };

  const start = async (task: Task) => {
    const docId = c.docId();
    const who = agent;
    if (!docId || !who) return;
    const name = agentName(who);
    await c.flush();
    const d: DocRef = { id: c.docId() ?? docId, title: c.title() };
    const md = c.text();
    // Only Claude Code sessions are recorded in a document (the AI use line).
    const author = task === "address" && who === "claude" ? authorSession(md) : null;
    const library = await c.library();
    const begin = (resume: string | null) =>
      invoke<{ id: string; copy: boolean; resumed: boolean }>("start_agent", {
        agent: who,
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
      running.set(d.id, { agent: who, id: started.id, task, doc: d.id });
      toast(
        task === "review"
          ? `${name} is reviewing this document. Its notes and suggested edits will appear in the margin.`
          : started.resumed
            ? started.copy
              ? "The session that wrote this document is busy, so a copy of it is dealing with the notes and suggestions."
              : "The session that wrote this document is dealing with the notes and suggestions."
            : untrusted
              ? "The session that wrote this document was started in a folder Claude Code hasn't been allowed to work in, so a new session is dealing with the notes and suggestions."
              : `${name} is dealing with the notes and suggestions.`,
      );
    } catch (e) {
      toast(errorText(e));
    }
    watch();
  };

  const open = () => {
    const r = current();
    if (r) {
      showMenu({ kind: "claude" }, b, [
        {
          label: `Stop ${agentName(r.agent)}`,
          run: () =>
            void invoke("stop_agent", { agent: r.agent, id: r.id })
              .then(() => {
                running.delete(r.doc);
                toast(`Stopped. What ${agentName(r.agent)} changed so far stays; undo it in History if you need to.`);
                watch();
              })
              .catch((e) => toast(errorText(e))),
        },
      ]);
      return;
    }
    const pending = hasReview(c.text());
    const name = agentName(agent ?? "");
    showMenu({ kind: "claude" }, b, [
      { label: "Request review", hint: `${name} leaves notes and suggested edits`, run: () => void start("review") },
      {
        label: "Address suggestions",
        hint: agent === "claude" && authorSession(c.text()) ? "Goes back to the Claude session that wrote it" : `${name} deals with each note and suggestion`,
        disabled: pending ? false : "There are no notes or suggested edits to address",
        run: () => void start("address"),
      },
    ]);
  };

  const mount = () => {
    mounted = true;
    window.addEventListener("simplesaurus:claude-button", place);
    void runnableAgents().then((list) => {
      if (!mounted) return;
      found = list;
      place();
      if (list.length) watch();
    });
    return () => {
      mounted = false;
      clearTimeout(timer);
      window.removeEventListener("simplesaurus:claude-button", place);
    };
  };
  return { button: b, mount };
}
