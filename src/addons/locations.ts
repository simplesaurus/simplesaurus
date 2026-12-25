// Folders that sync with somewhere that isn't git, through an add-on
// (`contributes.locations`, API 4; what is asked is in protocol.ts).
//
// The folder syncs with a repository on this computer (bridges.rs), as any
// folder with a location does, and the add-on carries changes between that
// and the other side. One sync is:
//
//   ask the add-on what changed there -> put it in the repository
//   sync the folder with the repository (merging, as for any location)
//   take what changed here to the add-on -> record what it took
//
// The add-on is only given documents of the folders connected through it.
// What needs a yes (a page deleted, a comment losing its place) is asked
// when the person pressed Sync now; a sync that runs by itself says that it
// waits, and leaves it.
//
// A kind of location with `publish` keeps what is edited here as a draft:
// a sync brings changes in, and a document goes out only when its Publish or
// Update button is pressed (publish-button.ts, publishDocument).

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { addonHost, loadAddons } from "./app";
import type { Addon } from "./host";
import type { LocationKind } from "./manifest";
import { compatFor, forTarget, type Target } from "../format/targets";
import { RE_ANY } from "../review/format";
import { REVIEW_QUOTE } from "../review/file-form";
import { cleanMarkdown } from "../format/meta";
import { openExternal } from "../open-external";
import { confirm, el, errorText, openOverlay, toast } from "../ui";
import { syncSummary, type SyncOutcome } from "../sync-summary";

/** What a folder is connected to (bridges.rs). */
export interface Bridge {
  id: string;
  addon: string;
  location: string;
  title: string;
  config: unknown;
}

/** Something an add-on says about a sync. */
export interface Said {
  path: string | null;
  text: string;
}

interface Change {
  path: string;
  from: string | null;
  text: string | null;
  /** Its text when the two sides last agreed; null: it is new. */
  was: string | null;
}

interface Asked {
  title: string;
  lines: string[];
  ok: string;
}

// ------------------------------------------- what an add-on answers, checked

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const items = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(isObj) : []);
const str = (v: unknown, max = 300) => (typeof v === "string" ? v.slice(0, max) : "");

export const saidIn = (answer: unknown): Said[] =>
  (isObj(answer) ? items(answer.messages) : []).map((m) => ({ path: typeof m.path === "string" ? m.path : null, text: str(m.text) })).filter((m) => m.text).slice(0, 100);

function filesIn(answer: unknown): { path: string; text: string | null }[] {
  return (isObj(answer) ? items(answer.files) : []).map((f) => {
    if (typeof f.path !== "string" || (typeof f.text !== "string" && f.text !== null)) throw new Error("the add-on gave a document without a path or text");
    return { path: f.path, text: f.text };
  });
}

function askIn(answer: unknown): Asked | null {
  const a = isObj(answer) && isObj(answer.ask) ? answer.ask : null;
  return a ? { title: str(a.title, 120) || "Send these changes?", lines: (Array.isArray(a.lines) ? a.lines : []).map((l) => str(l)).filter(Boolean).slice(0, 20), ok: str(a.ok, 30) || "Send" } : null;
}

// --------------------------------------------------------------- one sync

const said = new Map<string, Said[]>();
/** What was said in a location's last sync, by its id. */
export const locationSaid = (id: string): Said[] => said.get(id) ?? [];

/** Suggested edits and notes are for the people working on it here. */
const unresolved = (text: string) => REVIEW_QUOTE.test(text) || RE_ANY.test(text.replace(/<!--cite: narrative-->|<!--fig:[^>]*-->/g, ""));

/** Stands for an empty line in a code block (a private-use character). */
const EMPTY = "\ue5a7";

/** A document as another place gets it: nothing only Simplesaurus reads.
 *  Cleaning closes up runs of empty lines, which a code block must keep. */
export function asSent(text: string, format: string): string {
  const held = text.replace(/^( {0,3})(`{3,}|~{3,})[^\n]*\n[\s\S]*?^ {0,3}\2[ \t]*$/gm, (block) => block.replace(/\n(?=\n)/g, `\n${EMPTY}`));
  return forTarget(cleanMarkdown(held), compatFor(format as Target)).replaceAll(EMPTY, "");
}

// ---------------------------------------------- documents on their way in

/** A pull that brings documents in: how many of how many are fetched, as the
 *  add-on counts them (location/progress), then `saving` them here. */
interface Bringing {
  addon: string;
  folder: string;
  from: string;
  done: number;
  total: number;
  saving: boolean;
}
const bringing = new Map<string, Bringing>();
const watching = new Set<() => void>();
const changed = () => watching.forEach((f) => f());

function startBringing(folder: string, b: Bridge) {
  const from = addonLocations().find((l) => l.addon.manifest.id === b.addon && l.kind.id === b.location)?.kind.title ?? b.title;
  bringing.set(b.id, { addon: b.addon, folder, from, done: 0, total: 0, saving: false });
  changed();
}

/** Pulls under way, by location: what a count that arrives is about. */
const pulling = new Map<string, { folder: string; b: Bridge }>();
function progressed(addon: string, params: unknown) {
  if (!isObj(params) || typeof params.id !== "string") return;
  const now = pulling.get(params.id);
  const [done, total] = [Number(params.done), Number(params.total)];
  // (An add-on speaks only of its own.)
  if (now?.b.addon !== addon || !(total > 0) || !(done >= 0)) return;
  if (!bringing.has(params.id)) startBringing(now.folder, now.b);
  Object.assign(bringing.get(params.id)!, { done: Math.min(Math.floor(done), Math.floor(total)), total: Math.floor(total) });
  changed();
}

/** What an empty folder says while its first documents come in, kept up to
 *  date; null when none are on their way. `after` is what it says if they
 *  stop coming and it is still empty. */
export function bringingNote(folder: string, after: string): HTMLElement | null {
  const mine = () => [...bringing.values()].find((x) => folder === x.folder || folder.startsWith(`${x.folder}/`));
  if (!mine()) return null;
  const note = el("div", "empty");
  const draw = () => {
    const x = mine();
    const n = (v: number) => v.toLocaleString("en");
    note.textContent = !x ? after : `Bringing in documents from ${x.from}…${x.saving ? ` Saving ${n(x.total)} here.` : x.total ? ` ${n(x.done)} of ${n(x.total)}` : ""}`;
    // (Until then even off the screen: the home page is put away and brought back.)
    if (!x) watching.delete(draw);
  };
  watching.add(draw);
  draw();
  return note;
}

const kindOf = (b: Bridge) => addonLocations().find((l) => l.addon.manifest.id === b.addon && l.kind.id === b.location)?.kind;

/** Whether changes made here wait to be published, document by document. */
export const publishes = (b: Bridge) => kindOf(b)?.publish === true;

/** What a sync did, in a sentence. */
export const bridgeSummary = (b: Bridge, r: SyncOutcome) =>
  r.result === "pushed" && publishes(b) ? "Synced. Your changes are drafts on this computer until you publish them." : syncSummary(r);

const syncedNow = new Set<() => void>();
/** Runs `f` after each sync with an add-on; gives what stops it. */
export function onBridgeSynced(f: () => void): () => void {
  syncedNow.add(f);
  return () => void syncedNow.delete(f);
}

const running = new Map<string, Promise<SyncOutcome>>();

/** Sync a folder that goes through an add-on. `asked`: the person pressed
 *  for it, so a question can be put to them. */
export function syncBridge(folder: string, b: Bridge, asked: boolean, only?: string): Promise<SyncOutcome> {
  const before = running.get(b.id);
  // One at a time; a press while one runs by itself is another after it.
  if (before && !asked) return before;
  const run = (before ?? Promise.resolve()).catch(() => {}).then(() => once(folder, b, asked, only));
  running.set(b.id, run);
  const done = () => void (running.get(b.id) === run && running.delete(b.id));
  run.then(done, done);
  return run;
}

async function once(folder: string, b: Bridge, asked: boolean, only?: string): Promise<SyncOutcome> {
  // (Here, not as this file loads: it and app.ts import each other.)
  addonHost.locationProgress = progressed;
  pulling.set(b.id, { folder, b });
  try {
    return await sync(folder, b, asked, only);
  } finally {
    pulling.delete(b.id);
    if (bringing.delete(b.id)) changed();
    syncedNow.forEach((f) => f());
  }
}

async function sync(folder: string, b: Bridge, asked: boolean, only?: string): Promise<SyncOutcome> {
  await loadAddons();
  const secrets = await invoke<unknown>("bridge_secrets", { id: b.id });
  const about = { id: b.id, location: b.location, config: b.config, secrets };
  const now: Said[] = [];

  const got = await addonHost.location<unknown>(b.addon, "pull", about);
  now.push(...saidIn(got));
  const files = filesIn(got);
  const x = bringing.get(b.id);
  if (x && files.length) {
    Object.assign(x, { saving: true, total: files.length });
    changed();
  }
  if (files.length) await invoke("bridge_pulled", { id: b.id, files });
  // Only now: had that failed, the next pull must give them again.
  await addonHost.location(b.addon, "kept", { id: b.id, location: b.location });

  const outcome = await invoke<SyncOutcome>("sync_location_now", { folder });
  if (outcome.result !== "busy") {
    const all = await invoke<Change[]>("bridge_changes", { id: b.id });
    const ready: Change[] = [];
    const { go, drafts, wait } = publishes(b) ? toPublish(all, only) : { go: all, drafts: [], wait: null };
    if (wait) now.push(wait);
    if (drafts.length) now.push({ path: null, text: draftsNote(drafts) });
    for (const c of go) {
      if (c.text !== null && unresolved(c.text)) now.push({ path: c.path, text: "not sent: it has suggestions or notes to resolve first." });
      else ready.push(c);
    }
    if (ready.length) now.push(...(await push(b, about, ready, asked)));
  }
  said.set(b.id, now);
  return outcome;
}

const plain = (path: string) => path.replace(/\.md$/, "");

/** Which changes go out where documents are published one by one: `only`, if
 *  it was pressed for; one moved with its text as it was, which is no edit;
 *  and at a sync, those deleted here (the add-on asks first). */
function toPublish(all: Change[], only?: string): { go: Change[]; drafts: Change[]; wait: Said | null } {
  const moved = (c: Change) => c.text !== null && c.from !== null && c.text === c.was;
  const drafts = all.filter((c) => c.text !== null && !moved(c) && c.path !== only);
  let go = all.filter((c) => (c.text === null ? only === undefined : !drafts.includes(c)));
  // A new page goes under the page whose folder it is in, so after it.
  const above = only?.includes("/") && go.some((c) => c.path === only && c.was === null) ? `${only.slice(0, only.lastIndexOf("/"))}.md` : null;
  if (!above || !drafts.some((c) => c.path === above && c.was === null)) return { go, drafts, wait: null };
  go = go.filter((c) => c.path !== only);
  return { go, drafts, wait: { path: only!, text: `publish “${plain(above)}” first: this page goes under it.` } };
}

function draftsNote(drafts: Change[]): string {
  const names = drafts.slice(0, 5).map((c) => `“${plain(c.path)}”`).join(", ");
  const more = drafts.length > 5 ? ` and ${drafts.length - 5} more` : "";
  return `${drafts.length === 1 ? "1 draft isn't" : `${drafts.length} drafts aren't`} published: ${names}${more}. Open a draft to publish it.`;
}

/** A document whose changes wait to be published (bridges.rs `draft`). */
export interface Draft {
  folder: string;
  bridge: Bridge;
  /** Its path in the folder. */
  path: string;
  /** It isn't on the other side yet. */
  new: boolean;
}

/** The draft a document is, or null: nothing to publish, or a folder that
 *  sends changes by itself. */
export async function draftOf(doc: string): Promise<Draft | null> {
  const d = await invoke<Draft | null>("bridge_draft", { id: doc });
  if (!d) return null;
  await loadAddons();
  return publishes(d.bridge) ? d : null;
}

/** Publish one document. Gives what stopped it, or null: it is there. */
export async function publishDocument(d: Draft): Promise<string | null> {
  const r = await syncBridge(d.folder, d.bridge, true, d.path);
  if (r.result === "busy") return "The document was being saved. Try again in a moment.";
  const left = await invoke<Change[]>("bridge_changes", { id: d.bridge.id });
  if (!left.some((c) => c.path === d.path)) return null;
  const all = locationSaid(d.bridge.id);
  return all.find((m) => m.path === d.path)?.text ?? all.find((m) => m.path === null && m.text.startsWith("Some changes weren't sent"))?.text ?? "It wasn't published.";
}

async function push(b: Bridge, about: object, ready: Change[], asked: boolean): Promise<Said[]> {
  const format = kindOf(b)?.format ?? "standard";
  const send = async (list: Change[], confirmed: boolean) => {
    const out = async (c: Change) => {
      if (c.text === null) return null;
      const text = asSent(c.text, format);
      // Only what was edited here: the rest as that side has it (bridges.rs).
      return c.was === null ? text : invoke<string>("bridge_outgoing", { id: b.id, path: c.from ?? c.path, was: asSent(c.was, format), text });
    };
    const changes = await Promise.all(list.map(async (c) => ({ path: c.path, from: c.from, text: await out(c) })));
    const answer = await addonHost.location<unknown>(b.addon, "push", { ...about, changes, confirmed, ...(publishes(b) ? { publish: true } : {}) });
    const taken = new Map((isObj(answer) ? items(answer.taken) : []).map((t) => [t.path, t.shown]));
    const files = list.flatMap((c, i) => {
      if (!taken.has(c.path)) return [];
      const shown = taken.get(c.path);
      return [{ path: c.path, from: c.from, text: c.text, shown: c.text === null ? null : typeof shown === "string" ? shown : changes[i]!.text }];
    });
    if (files.length) await invoke("bridge_sent", { id: b.id, files });
    return { answer, left: list.filter((c) => !taken.has(c.path)) };
  };
  const first = await send(ready, false);
  const ask = askIn(first.answer);
  if (!ask || !first.left.length) return saidIn(first.answer);
  if (!asked) return [...saidIn(first.answer), { path: null, text: `Waiting for you: ${ask.title} Press Sync now to answer.` }];
  const list = el("ul", "confirm-text");
  list.append(...ask.lines.map((l) => el("li", undefined, l)));
  const yes = await confirm({ title: ask.title, body: [list], ok: ask.ok, about: "sendToLocation" });
  if (!yes) return [...saidIn(first.answer), { path: null, text: "Some changes weren't sent: you chose not to." }];
  return saidIn((await send(first.left, true)).answer);
}

/** Its folder was disconnected: the add-on forgets it too. */
export function bridgeRemoved(b: Bridge) {
  said.delete(b.id);
  void addonHost.location(b.addon, "removed", { id: b.id, location: b.location }).catch(() => {});
}

// ------------------------------------------------------------ by itself

const EVERY_MS = 5 * 60_000;
const told = new Map<string, string>();

async function syncAll(only?: string) {
  const all = await invoke<{ folder: string; bridge?: Bridge | null }[] | null>("sync_locations").catch(() => null);
  for (const l of all ?? []) {
    if (!l.bridge || (only !== undefined && l.folder !== only)) continue;
    const { id, title } = l.bridge;
    try {
      await syncBridge(l.folder, l.bridge, false);
      told.delete(id);
    } catch (e) {
      // Said once, until it works again.
      const why = errorText(e);
      if (told.get(id) !== why) toast(`Couldn't sync “${l.folder}” with ${title}: ${why}`);
      told.set(id, why);
      said.set(id, [{ path: null, text: why }]);
    }
  }
}

/** Keep the folders connected through add-ons in step: at start, every five
 *  minutes, and when the app has just synced one with changes made here. */
export function startLocations() {
  void syncAll();
  setInterval(() => void syncAll(), EVERY_MS);
  void listen<{ folder: string; outcome: { Ok?: SyncOutcome } }>("place-synced", (e) => {
    const r = e.payload.outcome.Ok?.result;
    if (r === "pushed" || r === "merged") void syncAll(e.payload.folder);
  });
}

// ---------------------------------------------------------- a new one

/** The kinds of location the add-ons turned on have. */
export const addonLocations = (): { addon: Addon; kind: LocationKind }[] => addonHost.on().flatMap((addon) => addon.manifest.locations.map((kind) => ({ addon, kind })));

/** A field's help, its https addresses as links that open in the browser
 *  (where to make a token, say). */
function helpText(help: string): HTMLElement {
  const said = el("span");
  for (const [i, part] of help.split(/(https:\/\/[^\s<>"]*[^\s<>".,;:!?)])/).entries()) {
    if (i % 2 === 0) {
      said.append(part);
      continue;
    }
    const a = el("a", undefined, part);
    a.href = part;
    a.addEventListener("click", (e) => {
      e.preventDefault();
      void openExternal(part);
    });
    said.append(a);
  }
  return said;
}

/** The form that connects a new folder. It stays open while the add-on
 *  checks what was typed, since a wrong token is put right here. */
export function openBridgeDialog(addon: Addon, kind: LocationKind, settled: () => void) {
  const dialog = el("div", "dialog sync-dialog");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-label", `Connect ${kind.title}`);
  const field = (label: string, help: string, set: (i: HTMLInputElement) => void) => {
    const input = el("input");
    input.setAttribute("aria-label", label);
    input.spellcheck = false;
    set(input);
    const l = el("label", "sync-field");
    l.append(el("span", undefined, label), input, ...(help ? [helpText(help)] : []));
    dialog.append(l);
    return input;
  };
  dialog.append(
    el("h2", undefined, `Connect ${kind.title}`),
    el("p", "dialog-help", kind.publish
      ? `Its documents go in a new folder of your library, through the add-on ${addon.manifest.name}. Changes made there come in by themselves. Yours are drafts on this computer until you publish them.`
      : `Its documents go in a new folder of your library and are kept in step both ways, through the add-on ${addon.manifest.name}.`),
  );
  const inputs = kind.fields.map((f) => ({
    f,
    input: field(f.optional ? `${f.label} (optional)` : f.label, f.help, (i) => {
      i.placeholder = f.placeholder;
      i.type = f.secret ? "password" : "text";
      i.autocomplete = "off";
    }),
  }));
  const name = field("Folder", "", (i) => (i.placeholder = kind.title));
  const status = el("p", "dialog-help");
  status.setAttribute("role", "status");
  const foot = el("footer", "dialog-foot");
  const cancel = el("button", "ghost", "Cancel");
  const go = el("button", "primary", "Connect");
  foot.append(el("span", "spacer"), cancel, go);
  dialog.append(status, foot);
  let open = true;
  const close = openOverlay(dialog, { window: { kind: "syncLocation" }, onClose: () => (open = false) });
  cancel.addEventListener("click", close);
  dialog.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target instanceof HTMLInputElement) go.click();
  });
  go.addEventListener("click", () => {
    const missing = inputs.find(({ f, input }) => !f.optional && !input.value.trim());
    if (missing) return void missing.input.focus();
    const of = (secret: boolean) => Object.fromEntries(inputs.filter(({ f }) => f.secret === secret).map(({ f, input }) => [f.id, input.value.trim()]));
    const secrets = of(true);
    go.disabled = true;
    status.textContent = `Checking with ${kind.title}…`;
    void (async () => {
      try {
        const r = await addonHost.location<unknown>(addon.manifest.id, "connect", { location: kind.id, fields: of(false), secrets });
        if (!open) return; // cancelled while it was checked
        const a = isObj(r) ? r : {};
        const folder = (name.value.trim() || str(a.folder, 80) || kind.title).replace(/^\/+|\/+$/g, "");
        const bridge = await invoke<Bridge>("bridge_add", { folder, secrets, bridge: { addon: addon.manifest.id, location: kind.id, title: str(a.title, 120) || kind.title, config: a.config ?? {} } });
        // Before the folder is shown, so it never says it has no documents.
        startBringing(folder, bridge);
        close();
        settled();
        toast(`Bringing in ${bridge.title}…`);
        try {
          await syncBridge(folder, bridge, true);
          toast(`“${folder}” is in step with ${bridge.title}.`);
        } catch (e) {
          toast(`Couldn't sync “${folder}”: ${errorText(e)}`);
        }
        settled();
      } catch (e) {
        go.disabled = false;
        status.textContent = errorText(e);
        if (!open) toast(errorText(e));
      }
    })();
  });
  (inputs[0]?.input ?? name).focus();
}
