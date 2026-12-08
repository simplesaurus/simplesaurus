// The welcome: shown once, the first time the app runs on a computer (no
// settings file yet: config.rs `first_run`). Three short steps, each with
// a default and a way out: your name; where your documents live; and how
// to start (a sample document, blank, a template or an import), with
// the AI agents found on the computer offered to connect.

import { invoke } from "@tauri-apps/api/core";
import { fromHtml, openOverlay, toast } from "./ui";
import { settings, update, libraryWasMoved } from "./settings";
import { bringIn, newDocument, openAllTemplates } from "./home";
import { pickForImport } from "./import";
import { KEYS } from "./a11y/registry";
import sample from "./docs/sample.md?raw";

type Start = "sample" | "blank" | "template" | "import";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export async function openWelcome(open: (id: string) => Promise<void>) {
  const library = await invoke<string>("library_path").catch(() => "");
  // (None offered while AI is disabled: Settings → General.)
  const agents = settings.aiOff ? [] : (await invoke<{ id: string; name: string; detected: boolean }[]>("list_agents").catch(() => [])).filter((a) => a.detected);
  const claude = agents.length > 0;
  const names = agents.length > 1 ? `${agents.slice(0, -1).map((a) => a.name).join(", ")} and ${agents[agents.length - 1].name}` : (agents[0]?.name ?? "");
  let step = 0;
  let start: Start = "sample";
  let connect = claude;

  const dialog = fromHtml(`
    <div class="dialog welcome" role="dialog" aria-label="Welcome to Simplesaurus">
      <div class="welcome-steps" aria-hidden="true"><span></span><span></span><span></span></div>
      <section class="welcome-step">
        <h2>Welcome to Simplesaurus</h2>
        <p>Write reports, notes and plans with citations and diagrams. Every document is a plain Markdown file on this computer.</p>
        <label class="field">Your name <small>shown on your notes, and to people you share a document with</small>
          <input class="welcome-name" type="text" autocomplete="name" placeholder="Your name" value="${esc(settings.shareName)}">
        </label>
        <div class="welcome-access">
          <h3>Keyboard, screen readers and larger text</h3>
          <p>Everything works from the keyboard, and with a screen reader's own commands. These keys work everywhere (they are also under F1, in Keyboard shortcuts):</p>
          <dl class="welcome-keys">${KEYS.map((k) => `<dt>${esc(k.keys)}</dt><dd>${esc(k.says)}</dd>`).join("")}</dl>
          <label class="check"><input type="checkbox" class="welcome-reader" ${settings.wholeDocument ? "checked" : ""}><span>I use a screen reader<small>keeps the whole of a long document in the page, so all of it can be read. Also in Settings → Editor → Accessibility.</small></span></label>
        </div>
      </section>
      <section class="welcome-step" hidden>
        <h2>Where your documents live</h2>
        <p>Simplesaurus keeps your documents in one folder, as files you can open with any app.</p>
        <div class="folder-picker"><code class="welcome-folder" title="${esc(library)}">${esc(library)}</code><button class="secondary welcome-change">Use a folder I already have…</button></div>
        <p class="welcome-hint">An Obsidian vault or any folder of Markdown files works: its files become your documents.</p>
      </section>
      <section class="welcome-step" hidden>
        <h2>How would you like to start?</h2>
        <div class="welcome-starts">
          <button class="welcome-start" data-start="sample"><b>A sample document</b><small>A short tour: a citation, a diagram and a suggestion</small></button>
          <button class="welcome-start" data-start="blank"><b>A blank document</b><small>Start writing straight away</small></button>
          <button class="welcome-start" data-start="template"><b>A template</b><small>Reports, essays, plans, notes and more</small></button>
          <button class="welcome-start" data-start="import"><b>Bring in my files</b><small>Markdown, text or Word files, or a folder</small></button>
        </div>
        <label class="check welcome-claude" ${claude ? "" : "hidden"}><input type="checkbox" class="welcome-claude-input" checked><span>Connect ${esc(names)}<small>so ${agents.length > 1 ? "they" : "it"} can write and edit documents here</small></span></label>
      </section>
      <footer class="dialog-foot">
        <button class="ghost welcome-skip">Skip</button>
        <span class="spacer"></span>
        <button class="ghost welcome-back" hidden>Back</button>
        <button class="primary welcome-next">Next</button>
      </footer>
    </div>`);
  const $ = <T extends HTMLElement>(sel: string) => dialog.querySelector<T>(sel)!;
  const steps = Array.from(dialog.querySelectorAll<HTMLElement>(".welcome-step"));
  const dots = Array.from(dialog.querySelectorAll<HTMLElement>(".welcome-steps span"));
  const name = $<HTMLInputElement>(".welcome-name");
  const next = $<HTMLButtonElement>(".welcome-next");
  const back = $<HTMLButtonElement>(".welcome-back");

  const show = () => {
    steps.forEach((s, i) => (s.hidden = i !== step));
    dots.forEach((d, i) => d.classList.toggle("on", i <= step));
    back.hidden = step === 0;
    next.textContent = step === steps.length - 1 ? "Start" : "Next";
    dialog.querySelectorAll<HTMLElement>(".welcome-start").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.start === start)));
    if (step === 0) name.focus();
  };

  // Saved as it goes: a skip keeps what was given (and writes the settings
  // file, so the welcome doesn't come back).
  const reader = $<HTMLInputElement>(".welcome-reader");
  const saveName = () => update({ ...(name.value.trim() !== settings.shareName ? { shareName: name.value.trim() } : {}), ...(reader.checked !== settings.wholeDocument ? { wholeDocument: reader.checked } : {}) });
  const close = openOverlay(dialog, { window: { kind: "welcome" }, modal: true, onClose: () => void saveName() });

  $(".welcome-change").addEventListener("click", async () => {
    const { open: pick } = await import("@tauri-apps/plugin-dialog");
    const picked = await pick({ directory: true, defaultPath: library, title: "Choose the folder of Markdown files to use" });
    if (typeof picked !== "string") return;
    try {
      const now = await invoke<string>("set_library_path", { path: picked });
      $(".welcome-folder").textContent = $(".welcome-folder").title = now;
      libraryWasMoved();
    } catch (e) {
      toast(`Couldn't use that folder: ${e}`);
    }
  });
  dialog.querySelectorAll<HTMLElement>(".welcome-start").forEach((b) =>
    b.addEventListener("click", () => {
      start = b.dataset.start as Start;
      show();
    }),
  );
  dialog.querySelectorAll<HTMLElement>(".welcome-start").forEach((b) => b.addEventListener("dblclick", () => next.click()));
  $<HTMLInputElement>(".welcome-claude-input").addEventListener("change", (e) => (connect = (e.target as HTMLInputElement).checked));
  name.addEventListener("keydown", (e) => e.key === "Enter" && next.click());
  back.addEventListener("click", () => ((step = Math.max(0, step - 1)), show()));
  $(".welcome-skip").addEventListener("click", () => close());
  next.addEventListener("click", async () => {
    if (step === 0) void saveName();
    if (step < steps.length - 1) {
      step++;
      return show();
    }
    close();
    if (connect) {
      const folder = $(".welcome-folder").textContent ?? library;
      void (async () => {
        const bad: string[] = [];
        for (const a of agents) {
          const r = await invoke<{ command: string; same_library: boolean }>("connect_agent", { id: a.id, library: folder }).catch(() => null);
          if (!r || r.command === "missing" || !r.same_library) bad.push(a.name);
        }
        toast(bad.length ? `${bad.join(", ")} couldn't be connected properly: see Settings → Agents` : `${names} ${agents.length > 1 ? "are" : "is"} connected`);
      })();
    }
    if (start === "sample") {
      const id = await invoke<string>("import_doc", { folder: "", name: "welcome.md", text: sample }).catch(() => null);
      if (id) await open(id);
    } else if (start === "blank") await newDocument(null);
    else if (start === "template") await openAllTemplates();
    else await bringIn(await pickForImport(false));
  });
  show();
}
