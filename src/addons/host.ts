// Add-ons in the window: which are installed and turned on, starting each
// when first needed (addons.rs runs the program), and answering what it
// asks about the open document (protocol.ts).
//
// An add-on starts only once it is turned on in Settings → Add-ons, where
// its permissions are shown: a folder dropped in the add-ons folder runs
// nothing by itself. One that stops is started again when next needed; one
// that stops three times in a minute is left stopped until Simplesaurus is
// opened again, and says so.

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getVersion } from "@tauri-apps/api/app";
import { API_VERSION, ManifestError, sdkBehind, blockOwner, parseManifest, type Manifest } from "./manifest";
import { Connection, allowed, documentHandlers, type RenderResult, type RenderWant, type RunResult, type Theme } from "./protocol";
import { programHandlers, type Runner, type Started } from "./programs";

export interface Addon {
  dir: string;
  manifest: Manifest;
}

export interface BrokenAddon {
  folder: string;
  error: string;
}

/** The open document, as add-ons see it: set by the app as documents open. */
export interface OpenDocument {
  name: string;
  read: () => string;
  write: (text: string) => void;
}

interface Hooks {
  /** The add-ons turned on, by id (Settings → Add-ons). */
  on: () => readonly string[];
  theme: () => Theme;
  notify: (message: string) => void;
}

type Entry = { folder: string; dir: string; manifest: string | null };

/** The add-ons in what addons_list gave, checked; and the folders that
 *  aren't working add-ons, with why. */
export function readEntries(entries: Entry[]): { addons: Addon[]; broken: BrokenAddon[] } {
  const addons: Addon[] = [];
  const broken: BrokenAddon[] = [];
  const languages = new Map<string, string>();
  for (const e of entries) {
    if (e.manifest === null) {
      broken.push({ folder: e.folder, error: "it has no addon.json" });
      continue;
    }
    try {
      const manifest = parseManifest(e.manifest, e.folder);
      // Two add-ons can't both draw one language: the first by id keeps it.
      const taken = manifest.blocks.find((b) => languages.has(b.language));
      if (taken) throw new ManifestError(`${languages.get(taken.language)} already draws ${taken.language} blocks`);
      for (const b of manifest.blocks) languages.set(b.language, manifest.name);
      addons.push({ dir: e.dir, manifest });
    } catch (err) {
      broken.push({ folder: e.folder, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return { addons, broken };
}

const CRASHES = 3;
const CRASH_WINDOW_MS = 60_000;

/** The app's runner: programs are started, fed and stopped by
 *  addon_programs.rs, which reads the add-on's addon.json itself. */
const appRunner = (id: string, document: () => string | null): Runner => ({
  start: (req) => invoke<Started>("addon_program_start", { id, program: req.program.id, args: req.args, cwd: req.cwd, document: document() }),
  write: (handle, data) => invoke("addon_program_write", { id, handle, data }),
  close: (handle) => invoke("addon_program_close", { id, handle }),
  kill: (handle) => invoke("addon_program_kill", { id, handle }),
});

class Process {
  connection: Connection | null = null;
  /** Its programs' requests (programs.ts), and the count of those running. */
  programs: ReturnType<typeof programHandlers> | null = null;
  private starting: Promise<Connection> | null = null;
  private crashes: number[] = [];
  /** Why it was left stopped, if it was. */
  gaveUp: string | null = null;

  constructor(
    readonly addon: Addon,
    private readonly host: AddonHost,
  ) {}

  get id() {
    return this.addon.manifest.id;
  }

  /** The running add-on's connection, started if need be. */
  ready(): Promise<Connection> {
    if (this.gaveUp) return Promise.reject(new Error(this.gaveUp));
    if (this.connection && !this.connection.isClosed) return Promise.resolve(this.connection);
    return (this.starting ??= this.start().finally(() => (this.starting = null)));
  }

  private async start(): Promise<Connection> {
    const id = this.id;
    this.programs = programHandlers(this.addon.manifest, appRunner(id, () => this.host.documentName()), () => this.host.documentName() !== null);
    const c = new Connection(
      (line) => void invoke("addon_send", { id, line }).catch((e) => c.close(String(e))),
      { ...allowed(this.addon.manifest.permissions, this.host.handlers(this.addon)), ...this.programs.handlers },
      (method, params) => {
        // To its panel page, if open (panel.ts).
        if (method === "panel/post") this.host.panelPosted(id, (params as { data?: unknown }).data);
        // How far a pull has come (locations.ts).
        else if (method === "location/progress") this.host.locationProgress?.(id, params);
      },
    );
    this.connection = c;
    try {
      // Started in its sandbox (addons.rs); `storage` is its data folder.
      const storage = await invoke<string>("addon_start", { id });
      const hello = await c.request("initialize", { api: API_VERSION, app: { name: "Simplesaurus", version: await getVersion().catch(() => "0.0.0") }, theme: this.host.hooks.theme(), storage });
      const behind = sdkBehind(this.addon.manifest.name, hello);
      // Said once a session, to whoever is writing it.
      if (behind && !this.host.saidBehind.has(id)) {
        this.host.saidBehind.add(id);
        this.host.hooks.notify(behind);
      }
      return c;
    } catch (e) {
      // Not started, or started and not answering: stopped, and the next
      // need starts it afresh.
      const why = e instanceof Error ? e.message : String(e);
      c.close(why);
      if (this.connection === c) this.connection = null;
      this.host.stopping.add(id);
      await invoke("addon_stop", { id }).catch(() => {});
      throw new Error(`${this.addon.manifest.name} didn't start: ${why}`);
    }
  }

  /** Its program stopped: `log` is the end of what it wrote to its log. */
  exited(code: number | null, log: string) {
    const why = `${this.addon.manifest.name} stopped${code ? ` (exit ${code})` : ""}`;
    this.connection?.close(log.trim() ? `${why}: ${log.trim().split("\n").at(-1)}` : why);
    this.connection = null;
    if (this.host.stopping.has(this.id)) return void this.host.stopping.delete(this.id);
    const now = Date.now();
    this.crashes = [...this.crashes.filter((t) => now - t < CRASH_WINDOW_MS), now];
    if (this.crashes.length >= CRASHES) {
      this.gaveUp = `${this.addon.manifest.name} kept stopping, so it is off until Simplesaurus is opened again`;
      this.host.hooks.notify(this.gaveUp);
    }
  }

  async stop() {
    this.host.stopping.add(this.id);
    this.connection?.close(`${this.addon.manifest.name} was turned off`);
    this.connection = null;
    await invoke("addon_stop", { id: this.id }).catch(() => {});
  }
}

export class AddonHost {
  addons: Addon[] = [];
  broken: BrokenAddon[] = [];
  private readonly processes = new Map<string, Process>();
  readonly stopping = new Set<string>();
  /** The add-ons whose old library (sdkBehind) has been said this session. */
  readonly saidBehind = new Set<string>();
  private doc: OpenDocument | null = null;
  private listening: Promise<void> | null = null;

  constructor(readonly hooks: Hooks) {}

  /** Read the add-ons folder again. */
  async load(): Promise<void> {
    this.listening ??= this.listen();
    const found = readEntries(await invoke<Entry[]>("addons_list"));
    this.addons = found.addons;
    this.broken = found.broken;
    for (const [id, p] of this.processes) if (!this.addons.some((a) => a.manifest.id === id && a.dir === p.addon.dir)) await this.turnedOff(id);
  }

  private async listen() {
    await listen<{ id: string; line: string }>("addon-line", (e) => this.processes.get(e.payload.id)?.connection?.receive(e.payload.line));
    await listen<{ id: string; code: number | null; log: string }>("addon-exit", (e) => this.processes.get(e.payload.id)?.exited(e.payload.code, e.payload.log));
    // Its programs' output and end (addon_programs.rs), told to it.
    await listen<{ id: string; handle: string; stream: string; data: string }>("addon-program-output", (e) => {
      const { id, ...params } = e.payload;
      this.processes.get(id)?.connection?.notify("process/output", params);
    });
    await listen<{ id: string; handle: string; code: number | null }>("addon-program-exit", (e) => {
      const p = this.processes.get(e.payload.id);
      p?.programs?.ended(e.payload.handle);
      p?.connection?.notify("process/exit", { handle: e.payload.handle, code: e.payload.code });
    });
  }

  /** The add-ons that are turned on. */
  on(): Addon[] {
    const on = this.hooks.on();
    return this.addons.filter((a) => on.includes(a.manifest.id));
  }

  /** An add-on was turned off in Settings: stop it if it's running. */
  async turnedOff(id: string) {
    const p = this.processes.get(id);
    this.processes.delete(id);
    await p?.stop();
  }

  setDocument(doc: OpenDocument | null) {
    this.doc = doc;
  }

  /** The open document's id, for its programs' folder. */
  documentName(): string | null {
    return this.doc?.name ?? null;
  }

  handlers(addon: Addon) {
    return documentHandlers(
      { name: () => this.doc?.name ?? null, read: () => this.doc!.read(), write: (t) => this.doc!.write(t) },
      (m) => this.hooks.notify(`${addon.manifest.name}: ${m}`),
      addon.manifest.blocks.map((b) => b.language),
    );
  }

  private process(addon: Addon): Process {
    let p = this.processes.get(addon.manifest.id);
    if (!p) this.processes.set(addon.manifest.id, (p = new Process(addon, this)));
    return p;
  }

  /** The add-on, turned on, that draws `language` blocks. */
  blockAddon(language: string): Addon | undefined {
    return blockOwner(this.on(), language);
  }

  /** Draw a block, in the window's theme unless told (an export is light). */
  async render(language: string, source: string, theme: Theme = this.hooks.theme(), want: RenderWant[] = []): Promise<RenderResult> {
    const addon = this.blockAddon(language);
    if (!addon) return { error: `No add-on draws ${language} blocks` };
    const c = await this.process(addon).ready();
    return c.request<RenderResult>("block/render", { language: language.trim().toLowerCase(), source, theme, ...(want.length ? { want } : {}) });
  }

  private readonly panels = new Map<string, (data: unknown) => void>();

  /** Its panel page is open: what its add-on posts goes to `to`. Returns
   *  the unsubscribe. */
  onPanelPost(id: string, to: (data: unknown) => void): () => void {
    this.panels.set(id, to);
    return () => {
      if (this.panels.get(id) === to) this.panels.delete(id);
    };
  }

  /** Told how far an add-on's pull has come (locations.ts). */
  locationProgress: ((id: string, params: unknown) => void) | null = null;

  panelPosted(id: string, data: unknown) {
    this.panels.get(id)?.(data);
  }

  /** Its panel page asks its add-on (started if need be). */
  async panelAsk(id: string, data: unknown): Promise<unknown> {
    const addon = this.on().find((a) => a.manifest.id === id);
    if (!addon) throw new Error(`The add-on ${id} isn't turned on`);
    const c = await this.process(addon).ready();
    return c.request("panel/message", { data, document: this.doc?.name ?? null }, 5 * 60_000);
  }

  /** Ask an add-on about a location (locations.ts). */
  async location<T>(id: string, method: string, params: unknown): Promise<T> {
    const addon = this.on().find((a) => a.manifest.id === id);
    if (!addon) throw new Error(`the add-on ${this.addons.find((a) => a.manifest.id === id)?.manifest.name ?? id} isn't turned on (Settings → Add-ons)`);
    const c = await this.process(addon).ready();
    return c.request<T>(`location/${method}`, params, 5 * 60_000);
  }

  /** Run an add-on's command on the open document. */
  async run(id: string, command: string, args: string[] = []): Promise<RunResult> {
    const addon = this.on().find((a) => a.manifest.id === id);
    if (!addon) throw new Error(`The add-on ${id} isn't turned on`);
    const c = await this.process(addon).ready();
    return c.request<RunResult>("command/run", { command, args, document: this.doc?.name ?? null }, 5 * 60_000);
  }
}
