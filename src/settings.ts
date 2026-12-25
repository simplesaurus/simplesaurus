// Preferences, stored by the backend in ~/.config/simplesaurus/config.json.

import { syncSummary } from "./sync-summary";
import { applyPalette } from "./theme/palette";
import { BUILTIN_SCHEMES } from "./theme/builtin";
import { applyTheme, onSystemTheme, type ThemeChoice } from "./theme/appearance";
import { THEME_FORMATS, paletteOf, schemeFromFile, type StoredScheme } from "./theme/formats";
import { locationsBox } from "./sync-locations";
import { SKINS, applySkin, skinId, type SkinId } from "./skins";
import { UI_FONTS, uiFont, type UiFontId } from "./ui-fonts";
import { DOC_FONTS, docFont, type DocFontId } from "./doc-fonts";
import { applyDocFont, applyUiFont } from "./font-switch";
import { UI_SCALES, applyUiScale, canScaleUi, uiScale, type UiScale } from "./ui-scale";
import { inOrder } from "./in-order";
import { moveAttachmentFlags, movedKeys } from "./doc-moves";
import { confirm, el, onPress, openOverlay, placeholder, toast, errorText, closeAllOverlays } from "./ui";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { localAiSection, syncLocalAi } from "./local-ai-settings";
import { addonHost, addonPage, addonSection, addonsBox } from "./addons/app";
import { open } from "@tauri-apps/plugin-dialog";
import { STYLES, type CitationStyle } from "./citestyle";
import { layoutNow, send } from "./layout-driver";
import { settingsSection } from "./layout/kinds";
import { LAYOUTS, setDefaultLayout, type Layout } from "./format/meta";
import { calendarStatus, DEFAULT_QUICK_NOTES_FOLDER, refreshCalendar } from "./calendar";
import { checkForUpdate, showUpdateNotice, updateStatus } from "./updates";
import { PACKS } from "./word-packs";
import { hoverHints } from "./a11y/hints";
import { openExternal } from "./open-external";
import { PANDOC_PAGE, lookForPandoc } from "./pandoc";

export interface Settings {
  theme: ThemeChoice;
  /** Desktop interface size, as a percentage of the system scale. */
  uiScale: UiScale;
  /** How the window around a document is drawn (skins.ts). */
  skin: SkinId;
  /** The interface's font (ui-fonts.ts). */
  uiFont: UiFontId;
  /** Colour schemes added from files (theme/formats.ts), and the name of
   *  the one in use (null: Simplesaurus's own colours, by `theme`). */
  schemes: StoredScheme[];
  scheme: string | null;
  /** The documents' font (doc-fonts.ts). */
  docFont: DocFontId;
  /** Text size in documents, as a multiple of the default. */
  fontScale: number;
  /** Spelling, grammar and style checking (Harper, on this machine). */
  grammar: boolean;
  /** Suggest the rest of a word while typing (word-completion.ts). */
  wordCompletion: boolean;
  dialect: "british" | "american" | "australian" | "canadian";
  /** Words added with "Add to dictionary". */
  dictionary: string[];
  /** Word packs switched on: a field's words the checker knows (word-packs.ts). */
  wordPacks: string[];
  /** The home page: every document as a card under folder tabs, or the
   *  desk and its columns (home-desk.ts), for a large library. */
  homePage: "cards" | "desk";
  /** How the home page orders documents. */
  sortBy: "edited" | "opened" | "created";
  /** What is minimised on the desk (home-desk.ts): columns by folder, ""
   *  for the folders at the left, ":preview" for the preview. */
  deskSmall: string[];
  /** When each document was last opened (id -> ms). */
  opened: Record<string, number>;
  useCitoid: boolean;
  citationStyle: CitationStyle;
  /** Your name, as people you share a document with see it. */
  shareName: string;
  /** Keep a version history of the library (git, in .simplesaurus/history.git). */
  history: boolean;
  /** A git remote the history syncs with ("" for none). */
  historyRemote: string;
  /** A Simplesaurus Server, and this member's access key. */
  serverUrl: string;
  serverKey: string;
  /** The organisation on that server, as it last told us (null: none). */
  org: OrgInfo | null;
  /** Local AI tools (local-ai-settings.ts): each needs its model downloaded. */
  aiTextPrediction: boolean;
  aiCitationPrediction: boolean;
  aiSourceEvaluator: boolean;
  /** The source evaluator uses the 7B model rather than the 1.5B. */
  aiEvaluatorAccurate: boolean;
  /** What the word count includes besides the writer's own text (word-count.ts). */
  countCitations: boolean;
  countReferences: boolean;
  /** Look for a newer version once a day (updates.ts). */
  autoUpdate: boolean;
  /** A small map of the whole document beside it (minimap.ts). */
  minimap: boolean;
  /** The minimap names the main sections in its picture (minimap.ts). */
  /** The minimap was turned on once for a library from before it was on
   *  to begin with (0.3.0): every setting is saved together, so "off" in
   *  the file didn't say whether anyone chose it. */
  minimapOnce: boolean;
  minimapTitles: boolean;
  /** Which side of the window the minimap is on. */
  minimapSide: "left" | "right";
  /** Which side of a document each side panel is drawn on (side-panel.ts):
   *  the files tree, attachments, and the right-hand slot (a source, the
   *  citations list, version history). */
  filesSide: "left" | "right";
  attachmentsSide: "left" | "right";
  sourcesSide: "left" | "right";
  /** How wide the minimap may be (minimap.ts `MINIMAP_WIDTHS`). */
  minimapSize: "small" | "normal" | "large";
  /** The minimap marks notes, suggestions, flagged claims and find results along its edge. */
  minimapMarks: boolean;
  /** The minimap fades out until the pointer is over it or the document scrolls. */
  minimapFade: boolean;
  /** Every block of a document is kept drawn, for a screen reader (culling.ts). */
  wholeDocument: boolean;
  /** The popups that say what a button does when the pointer rests on it (a11y/hints.ts). */
  hoverHints: boolean;
  /** Show text beside top-bar icons when there is room. */
  toolbarLabels: boolean;
  /** What the developer views show on screen (dev-panel.ts). */
  devLayout: boolean;
  devContent: boolean;
  devSpeed: boolean;
  /** The room between lines of text in a document, on screen. */
  lineSpacing: "compact" | "normal" | "relaxed";
  /** How wide the text runs in the full-width layout. */
  textWidth: "narrow" | "normal" | "wide";
  /** Code blocks number their lines. */
  codeLineNumbers: boolean;
  /** Code blocks wrap a line too long to fit, where otherwise they scroll sideways. */
  codeWrap: boolean;
  /** Resting on "Figure 2" shows the figure (figure-preview.ts). */
  figurePreview: boolean;
  /** Handwriting's lines show how tall capitals and small letters are. */
  writingGuides: boolean;
  /** The Claude button in a document's bar: review, address suggestions (ai-actions.ts). */
  claudeButton: boolean;
  /** Which agent that button starts ("claude", "kiro"); "" or one not on
   *  this computer: the first that is (agents.rs `runnable_agents`). */
  docAgent: string;
  /** Claude puts big choices to the user as decisions (decisions/format.ts);
   *  read by the simplesaurus command from the settings file. */
  claudeDecisions: boolean;
  /** The command keeps an AI use line in documents Claude works on (format/ai-use.ts). */
  claudeAiUse: boolean;
  /** `simplesaurus check` asks for the author's own statement after the
   *  AI use line's sentence (format/ai-use.ts). */
  claudeAiStatement: boolean;
  /** Every AI feature is off, whatever its own setting says (Settings →
   *  General → Disable all AI): the local AI tools, the agent button,
   *  decisions and the AI use line, and their settings are not shown. The
   *  features' own settings are kept as they were chosen, for when AI is
   *  enabled again (`withoutAi`). */
  aiOff: boolean;
  /** Zen mode: a document with almost nothing around it (`withZen`). */
  zen: boolean;
  /** What Zen mode leaves on (ZEN_FEATURES); everything else it turns
   *  off while it is on, whatever its own setting says. */
  zenKeeps: ZenFeature[];
  /** The page layout of a document that stores none (format/meta.ts
   *  `setDefaultLayout`), and of the placeholder shown while one loads. */
  defaultLayout: Layout;
  /** How much of the plesiosaur's sea is around the documents (sea.ts):
   *  0, none, to 5, too much. */
  seaTheme: number;
  /** The add-ons turned on, by id (addons/host.ts): only these run. */
  addons: string[];
  /** Add-ons kept off the internet though they ask for it (addons/app.ts). */
  addonsOffline: string[];
  /** A calendar's iCal (.ics) link: while an event in it is on, the home
   *  page offers a note for it (calendar.ts). "" for none. */
  calendarUrl: string;
  /** The folder those notes go in ("" for "Quick Notes"). */
  quickNotesFolder: string;
}

/** The sea theme's levels, by name: a level is its place in the list. */
export const SEA_LEVELS = ["Off", "Shallows", "Reef", "Open sea", "Deep sea", "The abyss"];

/** A sea level from whatever the settings file holds: a whole number the
 *  list has, or 0. */
export const seaLevel = (v: unknown) => Math.min(SEA_LEVELS.length - 1, Math.max(0, Math.round(Number(v)) || 0));

const DEFAULTS: Settings = { theme: "system", uiScale: 100, skin: "simplesaurus", uiFont: "inter", schemes: [], scheme: null, wordPacks: [], addons: [], addonsOffline: [], docFont: "arimo", fontScale: 1, useCitoid: true, citationStyle: "apa", grammar: true, wordCompletion: true, dialect: "british", dictionary: [], homePage: "cards", sortBy: "edited", deskSmall: [], opened: {}, shareName: "", history: true, historyRemote: "", serverUrl: "", serverKey: "", org: null, aiTextPrediction: false, aiCitationPrediction: false, aiSourceEvaluator: false, aiEvaluatorAccurate: false, countCitations: true, countReferences: false, autoUpdate: true, minimap: true, minimapOnce: false, wholeDocument: false, hoverHints: true, toolbarLabels: true, minimapTitles: true, minimapSide: "right", filesSide: "left", attachmentsSide: "left", sourcesSide: "right", minimapSize: "normal", minimapMarks: true, minimapFade: false, lineSpacing: "normal", textWidth: "normal", codeLineNumbers: false, codeWrap: false, figurePreview: true, writingGuides: true, claudeButton: true, docAgent: "", claudeDecisions: true, claudeAiUse: true, claudeAiStatement: false, aiOff: false, zen: false, zenKeeps: [], defaultLayout: "page", seaTheme: 0, devLayout: false, devContent: false, devSpeed: false, calendarUrl: "", quickNotesFolder: "Quick Notes" };

/** The settings that turn an AI feature on. */
export const AI_FEATURES = ["aiTextPrediction", "aiCitationPrediction", "aiSourceEvaluator", "claudeButton", "claudeDecisions", "claudeAiUse", "claudeAiStatement"] as const satisfies readonly (keyof Settings)[];

/** The sections of Settings that are about AI: not shown while AI is disabled. */
const AI_SECTIONS: ReadonlySet<string> = new Set(["local-ai", "agents"]);

/** `chosen` as the app acts on it: with AI disabled, every AI feature is
 *  off. Only the one switch is stored; what it turns off is worked out
 *  here, so enabling AI again brings each feature back as it was chosen.
 *  (The simplesaurus command works it out the same way: cli `aiOff`.) */
export function withoutAi(chosen: Settings): Settings {
  if (!chosen.aiOff) return chosen;
  const off = { ...chosen };
  for (const k of AI_FEATURES) off[k] = false;
  return off;
}

/** What Zen mode turns off, each of which Settings → Zen mode can keep:
 *  its name there, and what it is. */
export const ZEN_FEATURES = {
  bar: ["Title bar", "The bar at the top of a document, with its name. Without it the bar appears when the pointer is at the top of the window, or when Tab reaches it. It stays while you use a touchscreen."],
  tools: ["Tools", "The buttons in the document's bar: Cite, Diagram, notes, Share, Export and the rest. Its menu (⋮) and the way back to your documents always stay."],
  formatting: ["Formatting bar", "The row of buttons for bold, lists, tables and the rest. Their keys and the / menu work without it."],
  status: ["Word count and saving", "The word count and the line that says how saving is going, under the title."],
  spelling: ["Spelling and grammar", "Underlines as you write, if you have them on."],
  completion: ["Word completion", "The rest of a word in grey, if you have it on."],
  popups: ["Pop-ups", "What appears when the pointer rests on something: a link's bar, a citation's card, a figure's preview, and the handle beside a paragraph."],
  minimap: ["Minimap", "The small picture of the document beside it, if you have it on."],
  corners: ["Attachments and citations", "The two buttons in the corners of the document that open them."],
  sea: ["Sea theme", "The sea around your documents, if you have it on."],
} as const satisfies Record<string, readonly [string, string]>;
export type ZenFeature = keyof typeof ZEN_FEATURES;

/** Whether Zen mode is on and has turned `feature` off. */
export const zenHides = (feature: ZenFeature, s: Settings = settings): boolean => s.zen && !s.zenKeeps.includes(feature);

/** `chosen` as the app acts on it in Zen mode: what Zen mode turns off is
 *  off, unless kept. Like `withoutAi`, only the mode and what it keeps are
 *  stored; every other setting stays as it was chosen for when the mode is
 *  left. (What has no setting of its own, such as the document's tools, is
 *  hidden by the stylesheet from `data-zen-hides`: applySettings.) */
export function withZen(chosen: Settings): Settings {
  if (!chosen.zen) return chosen;
  const s = { ...chosen };
  if (zenHides("spelling", chosen)) s.grammar = false;
  if (zenHides("completion", chosen)) Object.assign(s, { wordCompletion: false, aiTextPrediction: false });
  if (zenHides("popups", chosen)) s.figurePreview = false;
  if (zenHides("minimap", chosen)) s.minimap = false;
  if (zenHides("sea", chosen)) s.seaTheme = 0;
  return s;
}

/** The settings as the app acts on them, from those chosen. */
const acting = (chosen: Settings): Settings => withZen(withoutAi(chosen));

/** The settings as chosen, which is what is saved. */
let chosen: Settings = { ...DEFAULTS };
/** The settings as the app acts on them (`withoutAi`). */
export let settings: Settings = { ...DEFAULTS };
/** The settings as the person chose them, for a control that shows or
 *  changes a choice: `settings` is what they come to while Disable all AI
 *  or Zen mode is on, and must never be written back. */
export const chosenSettings = (): Readonly<Settings> => chosen;

/** Whether this computer can run the local AI tools (their program needs a
 *  processor with AVX2). When not, they stay off and Settings says why. */
export let aiSupported = true;

export async function loadSettings() {
  watchOrgSync();
  try {
    const [saved, supported] = await Promise.all([invoke<Partial<Settings>>("get_settings"), invoke<boolean>("ai_supported").catch(() => false)]);
    chosen = { ...DEFAULTS, ...saved, uiScale: uiScale(saved?.uiScale), uiFont: uiFont(saved?.uiFont), docFont: docFont(saved?.docFont), skin: skinId(saved?.skin) };
    if (!chosen.minimapOnce) {
      chosen.minimap = true;
      chosen.minimapOnce = true;
      void invoke("save_settings", { settings: { minimap: true, minimapOnce: true } }).catch(() => null);
    }
    aiSupported = supported;
    if (!supported) Object.assign(chosen, { aiTextPrediction: false, aiCitationPrediction: false, aiSourceEvaluator: false });
    settings = acting(chosen);
    // The tools' models load once the app has settled.
    setTimeout(() => syncLocalAi(settings), 4000);
  } catch {
    chosen = { ...DEFAULTS };
    settings = chosen;
  }
  await scaleWindow();
  // Before the first frame, if their files are in soon enough.
  await Promise.race([Promise.all([applyUiFont(settings.uiFont), applyDocFont(settings.docFont)]), new Promise((done) => setTimeout(done, 300))]);
  applySettings();
  window.dispatchEvent(new Event("simplesaurus:dev"));
}

/** Remember that a document was opened (for "Last opened" ordering).
 *  `from` is its previous id when a save renamed it. */
export async function recordOpened(id: string, from?: string) {
  const opened = { ...settings.opened };
  if (from && from !== id) {
    opened[id] = opened[from] ?? Date.now();
    delete opened[from];
    moveAttachmentFlags(from, id);
  } else opened[id] = Date.now();
  await update({ opened });
}

/** A document, or a folder with everything in it, moved from `from` to
 *  `to`, or went to the trash (null): what is remembered under its id
 *  (when it was last opened, its attachments panel) follows it. */
export async function docMoved(from: string, to: string | null) {
  if (from === to) return;
  moveAttachmentFlags(from, to);
  const opened = movedKeys(settings.opened, from, to);
  if (opened) await update({ opened });
}

export async function setDeskSmall(deskSmall: string[]) {
  await update({ deskSmall });
}

export async function setSortBy(sortBy: Settings["sortBy"]) {
  await update({ sortBy });
}

export async function setDictionary(words: string[]) {
  await update({ dictionary: [...new Set(words.map((w) => w.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)) });
}

export async function addToDictionary(word: string) {
  if (!settings.dictionary.includes(word)) await update({ dictionary: [...settings.dictionary, word] });
}

/** The member's organisation: its shared folder's name in the library, and
 *  what they may do there and on the server. */
export interface OrgInfo {
  organisation: string;
  folder: string;
  role: "edit" | "suggest" | "view";
  org_admin: boolean;
  server_admin: boolean;
  /** The label of the access key this computer uses ("Admin key", "Laptop");
   *  absent from servers before keys had labels. */
  key?: string | null;
}

/** How the organisation's folder last synced (not kept between runs).
 *  `keptHere`: changes on this computer the server won't take (a view
 *  member's), which stay here. */
export let orgStatus: { result: string; at: number; error?: string; keptHere?: boolean } | null = null;

type OrgOutcome = { result: string; kept_here?: boolean };
const noteOrgSync = (r: OrgOutcome) => (orgStatus = { result: r.result, at: Date.now(), keptHere: !!r.kept_here });

/** The organisation's folder, if this library has one, and whether `id` is in it. */
export const inOrgFolder = (id: string) => !!settings.org && id.startsWith(`${settings.org.folder}/`);

/** Join (or rejoin) the server's organisation: its folder in the library,
 *  and the member's role, which an admin may have changed. Offline, what we
 *  knew stands. */
export async function refreshOrg(): Promise<OrgInfo> {
  const org = await invoke<OrgInfo>("org_join");
  await update({ org });
  return org;
}

/** Note how the organisation's folder syncs (started by loadSettings, in the app). */
function watchOrgSync() {
  void listen<{ Ok?: OrgOutcome; Err?: string }>("org-synced", (e) => {
    if (e.payload.Ok) noteOrgSync(e.payload.Ok);
    else orgStatus = { result: "error", at: Date.now(), error: e.payload.Err };
    window.dispatchEvent(new CustomEvent("simplesaurus:org-sync"));
  });
}

/** Settings an open document doesn't draw: writing only these doesn't make
 *  it check and measure itself again (a save that renames the file records
 *  the new id in `opened`). A new setting redraws unless listed here. */
const QUIET: ReadonlySet<string> = new Set<keyof Settings>(["writingGuides", "uiScale", "uiFont", "toolbarLabels", "opened", "homePage", "sortBy", "deskSmall", "org", "serverUrl", "serverKey", "historyRemote", "minimap", "minimapOnce", "minimapTitles", "minimapSide", "minimapSize", "minimapMarks", "minimapFade", "filesSide", "attachmentsSide", "sourcesSide", "figurePreview", "claudeButton", "docAgent", "claudeDecisions", "claudeAiUse", "claudeAiStatement", "seaTheme", "devLayout", "devContent", "devSpeed", "calendarUrl", "quickNotesFolder"]);

export async function update(patch: Partial<Settings>) {
  if ("uiScale" in patch) patch = { ...patch, uiScale: uiScale(patch.uiScale) };
  chosen = { ...chosen, ...patch };
  settings = acting(chosen);
  if (Object.keys(patch).some((k) => k.startsWith("ai") || k.startsWith("zen"))) syncLocalAi(settings);
  // The Settings window made ahead shows every setting.
  ready = null;
  applySettings(Object.keys(patch).some((k) => !QUIET.has(k)));
  // The minimap is drawn beside the document, not in it: only it hears.
  if (Object.keys(patch).some((k) => k.startsWith("minimap") || k.startsWith("zen"))) window.dispatchEvent(new Event("simplesaurus:minimap"));
  // A code block measures itself again when the window's size changes: its
  // gutter and its wrapping change the room its lines have.
  if ("codeLineNumbers" in patch || "codeWrap" in patch) window.dispatchEvent(new Event("resize"));
  if ("homePage" in patch) window.dispatchEvent(new Event("simplesaurus:home-page"));
  // The side panels and their corner buttons move to their new sides.
  if ("filesSide" in patch || "attachmentsSide" in patch || "sourcesSide" in patch) window.dispatchEvent(new Event("simplesaurus:panel-sides"));
  if ("claudeButton" in patch || "docAgent" in patch || "aiOff" in patch) window.dispatchEvent(new Event("simplesaurus:claude-button"));
  if (Object.keys(patch).some((k) => k.startsWith("dev"))) window.dispatchEvent(new Event("simplesaurus:dev"));
  const saved = chosen;
  await Promise.all([inOrder("settings", () => invoke("save_settings", { settings: saved })), "uiScale" in patch && scaleWindow()]);
}

function scaleWindow() {
  return applyUiScale(settings.uiScale).catch((e) => toast(`Could not apply UI scale: ${errorText(e)}`));
}

// "System" follows the system as it changes.
onSystemTheme(() => applySettings(false));

/** Apply the settings to the window; `tell`: and to open documents. */
function applySettings(tell = true) {
  const root = document.documentElement;
  applyTheme(root, settings.theme);
  applySkin(root, settings.skin);
  // A colour scheme, if one is chosen, over the theme (which it sets to
  // its own light or dark).
  const scheme = schemeNamed(settings, settings.scheme);
  applyPalette(root, scheme ? paletteOf(scheme) : null);
  // An open document is measured again once it is drawn in the new font.
  void applyDocFont(settings.docFont).then((changed) => changed && window.dispatchEvent(new CustomEvent("simplesaurus:settings")));
  // The minimap draws its titles itself, so it is told.
  void applyUiFont(settings.uiFont).then((changed) => changed && window.dispatchEvent(new Event("simplesaurus:minimap")));
  root.dataset.lineSpacing = settings.lineSpacing;
  root.dataset.textWidth = settings.textWidth;
  root.dataset.wholeDocument = String(settings.wholeDocument);
  hoverHints(settings.hoverHints);
  root.dataset.toolbarLabels = String(settings.toolbarLabels);
  root.dataset.codeNumbers = String(settings.codeLineNumbers);
  root.dataset.codeWrap = String(settings.codeWrap);
  setDefaultLayout(settings.defaultLayout);
  // Zen mode: what it has turned off, for the stylesheet to hide.
  if (settings.zen) root.dataset.zenHides = (Object.keys(ZEN_FEATURES) as ZenFeature[]).filter((f) => zenHides(f)).join(" ");
  else delete root.dataset.zenHides;
  document.documentElement.style.setProperty("--font-scale", String(settings.fontScale));
  // The sea theme's code and styles come in only when it's on, or to take
  // it away again; the level is read once they're in (the newest wins).
  if (seaLevel(settings.seaTheme) || root.dataset.sea) void import("./sea").then((s) => s.setSea(seaLevel(settings.seaTheme)));
  // Open documents redraw their citations.
  if (tell) window.dispatchEvent(new CustomEvent("simplesaurus:settings"));
}

/** Whether a server at `address` would be talked to in the clear: an
 *  http:// address that isn't this computer. The access key goes with
 *  every sync, and live editing's text with it. */
export function unencrypted(address: string): boolean {
  try {
    const u = new URL(address.trim());
    return u.protocol === "http:" && !["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  } catch {
    return false;
  }
}

/** Settings → Calendar: the calendar's link, and the folder notes go in. */
function calendarRows(): HTMLElement[] {
  const url = el("input", "settings-input");
  url.placeholder = "https://… or webcal://… (.ics)";
  url.value = chosenSettings().calendarUrl;
  url.spellcheck = false;
  url.autocomplete = "off";
  const status = el("div", "sync-status", calendarStatus());
  const showStatus = () => (status.isConnected ? (status.textContent = calendarStatus()) : stopShowing());
  const stopShowing = () => ["simplesaurus:calendar", "simplesaurus:calendar-status"].forEach((e) => window.removeEventListener(e, showStatus));
  ["simplesaurus:calendar", "simplesaurus:calendar-status"].forEach((e) => window.addEventListener(e, showStatus));
  url.addEventListener("change", async () => {
    await update({ calendarUrl: url.value.trim() });
    status.textContent = calendarStatus();
    await refreshCalendar();
  });
  const urlBox = el("div", "sync-box");
  urlBox.append(url, status);

  const folder = el("input", "settings-input");
  folder.placeholder = DEFAULT_QUICK_NOTES_FOLDER;
  folder.value = chosenSettings().quickNotesFolder;
  folder.spellcheck = false;
  folder.addEventListener("change", () => void update({ quickNotesFolder: folder.value.trim().replace(/^\/+|\/+$/g, "") }));
  return [
    row("Calendar link", "The calendar's secret iCal address: in Google Calendar, Settings → your calendar → Secret address in iCal format; in Outlook, Publish a calendar → ICS. It is read every minute and sent nowhere else. Empty: no notes from a calendar.", urlBox),
    row("Quick notes folder", "Where notes for events are made, in your documents folder. A folder inside another is written like Uni/Notes.", folder),
  ];
}

/** The server: its address, this member's access key, and Connect. */
function serverBox(redraw: () => void): HTMLElement {
  const box = el("div", "sync-box");
  const url = el("input");
  url.placeholder = "https://simplesaurus.example.nz";
  url.setAttribute("aria-label", "Server address");
  url.value = settings.serverUrl;
  url.spellcheck = false;
  // Said as soon as the address is typed, before anything is sent to it.
  const plain = el("div", "sync-status warning", "This address isn't encrypted (http://): anyone on the network between here and the server can read your access key and your documents. Ask your admin for its https:// address.");
  const warn = () => (plain.hidden = !unencrypted(url.value));
  url.addEventListener("input", warn);
  warn();
  const key = el("input");
  key.type = "password";
  key.setAttribute("aria-label", "Access key");
  key.placeholder = "Access key (plk_…)";
  key.value = settings.serverKey;
  key.autocomplete = "off";
  const connect = el("button", "secondary", settings.org ? "Connect again" : "Connect");
  const status = el("div", "sync-status", settings.serverUrl ? "" : "Ask your organisation's admin for the address and your access key.");
  const save = () => update({ serverUrl: url.value.trim().replace(/\/+$/, ""), serverKey: key.value.trim() });
  url.addEventListener("change", () => void save());
  key.addEventListener("change", () => void save());
  onPress(connect, async () => {
    await save();
    if (!settings.serverUrl || !settings.serverKey) return void (status.textContent = "Enter the address and your access key.");
    status.textContent = "Connecting…";
    try {
      await invoke("server_check", { url: settings.serverUrl, key: settings.serverKey });
      const org = await refreshOrg();
      status.textContent = `Connected. ${org.organisation}'s documents are in the “${org.folder}” folder.`;
      void invoke("org_sync").catch(() => {});
      redraw();
    } catch (e) {
      status.textContent = String(e);
    }
  });
  const line = el("div", "sync-line");
  line.append(key, connect);

  // An invitation link: this computer gets a key of its own, and the
  // address and key above are filled in from it.
  const link = el("input");
  link.placeholder = "Invitation link (https://…/join#…)";
  link.setAttribute("aria-label", "Invitation link");
  link.spellcheck = false;
  link.autocomplete = "off";
  const computer = el("input");
  computer.setAttribute("aria-label", "A name for this computer");
  computer.placeholder = "A name for this computer";
  computer.title = "Your admin sees this name beside this computer's key";
  void invoke<string>("computer_name").then((n) => !computer.value && (computer.value = n), () => {});
  const join = el("button", "primary", "Join");
  const insecure = el("div", "sync-status warning", "This link's address isn't encrypted (http://): anyone on the network between here and the server can read your access key and your documents. Ask your admin for an https:// link.");
  const warnLink = () => (insecure.hidden = !unencrypted(link.value.split("/join#")[0] ?? ""));
  link.addEventListener("input", warnLink);
  warnLink();
  // A link that opened the app (pressed on the server's join page) is filled in: Join is still the member's press.
  const taken = () =>
    void invoke<string | null>("take_join_link", { peek: false }).then((l) => {
      if (!l || !link.isConnected) return;
      link.value = l;
      warnLink();
      status.textContent = "This is the invitation you opened. Name this computer and press Join.";
      join.focus();
    }, () => {});
  const onLink = () => (link.isConnected ? taken() : window.removeEventListener("simplesaurus:join-link", onLink));
  window.addEventListener("simplesaurus:join-link", onLink);
  // (Once the box is in the window: a link waiting when Settings is opened by hand.)
  setTimeout(taken, 100);
  onPress(join, async () => {
    if (!link.value.trim()) return void (status.textContent = "Paste the invitation link your admin sent you.");
    status.textContent = "Joining…";
    try {
      const me = await invoke<{ url: string; key: string }>("server_join", { link: link.value, computer: computer.value });
      await update({ serverUrl: me.url, serverKey: me.key });
      url.value = me.url;
      key.value = me.key;
      link.value = "";
      const org = await refreshOrg();
      status.textContent = `Joined. ${org.organisation}'s documents are in the “${org.folder}” folder.`;
      void invoke("org_sync").catch(() => {});
      redraw();
    } catch (e) {
      status.textContent = errorText(e);
    }
  });
  const joinLine = el("div", "sync-line");
  joinLine.append(computer, join);
  // Once connected, the link fields are behind a press: they are for a new start.
  const byLink = el("div", "sync-by-link");
  byLink.append(el("div", "sync-status", "I have a link: paste the invitation your admin sent. It works once."), link, insecure, joinLine);
  const byKey = el("details", "sync-by-key");
  byKey.open = !!settings.serverUrl;
  byKey.append(el("summary", undefined, "I have an address and an access key"), url, plain, line);
  const setup = el("div", "sync-status", "Setting up a server for your organisation? Section 17 of the guide (Settings → Help) says how to run one; setting it up prints the first admin's key, to enter with its address.");
  box.append(byLink, byKey, status, ...(settings.serverUrl ? [] : [setup]));
  return box;
}

const ROLE_TEXT = { edit: "You can edit its documents.", suggest: "Your changes to its documents are suggestions.", view: "You can read its documents but not change them." };

/** "Synced 2 minutes ago", "Offline: changes are waiting", … */
function orgSyncText(): string {
  if (!orgStatus) return "Syncs every minute and after each change.";
  const ago = Math.round((Date.now() - orgStatus.at) / 60000);
  const when = ago < 1 ? "just now" : `${ago} minute${ago === 1 ? "" : "s"} ago`;
  if (orgStatus.result === "offline") return `Offline ${when}: your changes wait on this computer and sync when the server is back.`;
  if (orgStatus.result === "error") return `Didn't sync ${when}: ${orgStatus.error ?? "the server refused"}.`;
  // A view member's own changes (made outside Simplesaurus, or saved before
  // viewers stopped saving) can't be sent: say so, rather than drop them.
  if (orgStatus.keptHere) return `Synced ${when}. Changes made to its documents on this computer stay here: you can view, not edit. Ask an admin to make you an editor to share them.`;
  return `Synced ${when}.`;
}

/** The organisation: who you are in it, its folder, how it syncs, and leaving. */
function orgBox(redraw: () => void): HTMLElement {
  const box = el("div", "sync-box");
  const org = settings.org;
  if (!org) {
    box.append(el("div", "sync-status", "Not connected. Once you are, the organisation's shared folder appears in your library and syncs with everyone else's."));
    return box;
  }
  const status = el("div", "sync-status", orgSyncText());
  const onSync = () => (status.isConnected ? (status.textContent = orgSyncText()) : window.removeEventListener("simplesaurus:org-sync", onSync));
  window.addEventListener("simplesaurus:org-sync", onSync);
  const now = el("button", "text-button", "Sync now");
  onPress(now, async () => {
    status.textContent = "Syncing…";
    await invoke<OrgOutcome>("org_sync").then(noteOrgSync, (e) => (orgStatus = { result: "error", at: Date.now(), error: String(e) }));
    status.textContent = orgSyncText();
  });
  const leave = el("button", "ghost", "Disconnect");
  onPress(leave, async () => {
    const ok = await confirm({
      title: `Disconnect from ${org.organisation}?`,
      body: [`Its documents stay in “${org.folder}” as your own, but stop syncing with everyone else's.`],
      ok: "Disconnect",
      about: "disconnectOrganisation",
    });
    if (!ok) return;
    await invoke("org_leave");
    await update({ org: null, serverKey: "" });
    redraw();
  });
  const actions = el("div", "sync-line");
  actions.append(now, leave);
  if (org.org_admin || org.server_admin) {
    const admin = el("button", "secondary", "Administer…");
    // The administration is a window of its own: Settings closes for it.
    onPress(admin, async () => {
      const { openAdmin } = await import("./admin");
      closeAllOverlays();
      await openAdmin();
    });
    actions.prepend(admin);
  }
  box.append(
    el("div", "org-name", `${org.organisation} · “${org.folder}” folder`),
    el("div", "sync-status", ROLE_TEXT[org.role] + (org.server_admin ? " You administer this server." : org.org_admin ? " You administer this organisation." : "") + (org.key ? ` Connected with the key “${org.key}”.` : "")),
    status,
    actions,
  );
  return box;
}

export { syncSummary };

/** The settings that are on or off. */
type Flag = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings];

/** An on/off switch for one setting. */
function toggle(key: Flag): HTMLElement {
  const label = document.createElement("label");
  label.className = "switch";
  label.innerHTML = `<input type="checkbox"><span></span>`;
  const box = label.querySelector("input")!;
  // (As chosen: a mode that has turned it off for now doesn't change it.)
  box.checked = chosen[key];
  box.addEventListener("change", () => update({ [key]: box.checked } as Partial<Settings>));
  return label;
}

/** Browser guests use the zoom control their browser provides. */
function uiScaleRow(): HTMLElement {
  const pick = document.createElement("select");
  pick.className = "settings-select";
  pick.replaceChildren(...UI_SCALES.map((n) => new Option(n === 100 ? "100% (default)" : `${n}%`, String(n))));
  pick.value = String(chosen.uiScale);
  pick.disabled = !canScaleUi();
  pick.addEventListener("change", () => void update({ uiScale: uiScale(Number(pick.value)) }));
  return row("UI scale", pick.disabled ? "Use your browser’s zoom to change the size of this window." : "Size of the whole app, including menus and buttons. 100% follows your display scale. Document zoom and exported files are unchanged.", pick);
}

/** The interface's font: a list of those that come with the app. */
function uiFontRow(): HTMLElement {
  const pick = document.createElement("select");
  pick.className = "settings-select";
  pick.replaceChildren(...UI_FONTS.map((f) => new Option(f.id === "inter" ? `${f.name} (default)` : f.name, f.id)));
  pick.value = chosen.uiFont;
  pick.addEventListener("change", () => void update({ uiFont: uiFont(pick.value) }));
  return row("Interface font", "For menus, buttons and panels.", pick);
}

/** The documents' font: a list of those that come with the app, the sans
 *  fonts then the serif ones. */
function docFontRow(): HTMLElement {
  const pick = document.createElement("select");
  pick.className = "settings-select";
  const group = (kind: "sans" | "serif", label: string) => {
    const g = document.createElement("optgroup");
    g.label = label;
    g.append(...DOC_FONTS.filter((f) => f.kind === kind).map((f) => new Option(f.id === "arimo" ? `${f.name} (default)` : f.name, f.id)));
    return g;
  };
  pick.replaceChildren(group("sans", "Sans serif"), group("serif", "Serif"));
  pick.value = chosen.docFont;
  pick.addEventListener("change", () => void update({ docFont: docFont(pick.value) }));
  return row("Document font", "For the text of every document while you write. An export uses its style's fonts.", pick);
}

/** The default page layout: a list of the layouts. */
function layoutPicker(): HTMLElement {
  const pick = document.createElement("select");
  pick.className = "settings-select";
  pick.replaceChildren(...LAYOUTS.map((l) => new Option(`${l.name}: ${l.hint.charAt(0).toLowerCase()}${l.hint.slice(1)}`, l.id)));
  pick.value = chosen.defaultLayout;
  pick.addEventListener("change", () => update({ defaultLayout: pick.value as Layout }));
  return pick;
}

/** The scheme of a name: one the person added, else one that comes with
 *  the app (theme/builtin.ts). */
const schemeNamed = (s: Settings, name: string | null) => (name === null ? undefined : (s.schemes.find((x) => x.name === name) ?? BUILTIN_SCHEMES.find((x) => x.name === name)));

/** The colour scheme: Simplesaurus's own, one that comes with it, or one
 *  added from a file. */
function schemePicker(): HTMLElement {
  const box = document.createElement("div");
  box.className = "scheme-picker";
  const pick = document.createElement("select");
  pick.className = "settings-select";
  const add = document.createElement("button");
  add.className = "secondary";
  add.textContent = "Add…";
  const remove = document.createElement("button");
  remove.className = "secondary";
  remove.textContent = "Remove";
  const said = document.createElement("div");
  said.className = "scheme-said";
  said.setAttribute("role", "status");
  const file = document.createElement("input");
  file.type = "file";
  file.hidden = true;
  file.accept = [...new Set(THEME_FORMATS.flatMap((f) => f.extensions))].join(",");
  const draw = () => {
    const group = (label: string, schemes: StoredScheme[]) => {
      const g = document.createElement("optgroup");
      g.label = label;
      g.append(...schemes.map((x) => new Option(x.name, x.name)));
      return g;
    };
    // (One added under an included scheme's name is shown once, as added.)
    const included = BUILTIN_SCHEMES.filter((b) => !chosen.schemes.some((x) => x.name === b.name));
    pick.replaceChildren(new Option("Simplesaurus", ""), group("Included", included), ...(chosen.schemes.length ? [group("Added", chosen.schemes)] : []));
    pick.value = schemeNamed(chosen, chosen.scheme) ? chosen.scheme! : "";
    // Only a scheme the person added can be removed.
    remove.hidden = !chosen.schemes.some((x) => x.name === chosen.scheme);
  };
  draw();
  pick.addEventListener("change", async () => {
    await update({ scheme: pick.value || null });
    draw();
  });
  add.addEventListener("click", () => file.click());
  file.addEventListener("change", async () => {
    const f = file.files?.[0];
    file.value = "";
    if (!f) return;
    try {
      const scheme = schemeFromFile(await f.text(), f.name);
      // (One of the same name is replaced.)
      await update({ schemes: [...chosen.schemes.filter((x) => x.name !== scheme.name), scheme], scheme: scheme.name });
      said.textContent = "";
    } catch (e) {
      said.textContent = e instanceof Error ? e.message : String(e);
    }
    draw();
  });
  remove.addEventListener("click", async () => {
    await update({ schemes: chosen.schemes.filter((x) => x.name !== chosen.scheme), scheme: null });
    draw();
  });
  box.append(pick, add, remove, file, said);
  return box;
}

/** A switch for one thing Zen mode can keep. */
function zenKeep(feature: ZenFeature): HTMLElement {
  const label = document.createElement("label");
  label.className = "switch";
  label.innerHTML = `<input type="checkbox"><span></span>`;
  const box = label.querySelector("input")!;
  box.checked = chosen.zenKeeps.includes(feature);
  box.addEventListener("change", () => update({ zenKeeps: (Object.keys(ZEN_FEATURES) as ZenFeature[]).filter((f) => (f === feature ? box.checked : chosen.zenKeeps.includes(f))) }));
  return label;
}

/** The switch for one word pack. */
function packToggle(id: string): HTMLElement {
  const label = document.createElement("label");
  label.className = "switch";
  label.innerHTML = `<input type="checkbox"><span></span>`;
  const box = label.querySelector("input")!;
  box.checked = chosen.wordPacks.includes(id);
  box.addEventListener("change", () => {
    const others = chosen.wordPacks.filter((p) => p !== id);
    void update({ wordPacks: box.checked ? [...others, id] : others });
  });
  return label;
}

export function citationStyleSelect(): HTMLSelectElement {
  const style = document.createElement("select");
  style.className = "settings-select";
  for (const s of STYLES) {
    const o = document.createElement("option");
    o.value = s.id;
    o.textContent = `${s.name} — ${s.example}`;
    style.append(o);
  }
  style.value = settings.citationStyle;
  style.addEventListener("change", () => update({ citationStyle: style.value as CitationStyle }));
  return style;
}

/** A segmented control for one setting. */
function choice<K extends keyof Settings>(key: K, options: [Settings[K], string][]): HTMLElement {
  const group = document.createElement("div");
  group.className = "segmented";
  group.setAttribute("role", "radiogroup");
  for (const [value, label] of options) {
    const b = document.createElement("button");
    b.textContent = label;
    b.setAttribute("role", "radio");
    const sync = () => b.setAttribute("aria-checked", String(chosen[key] === value));
    sync();
    b.addEventListener("click", async () => {
      await update({ [key]: value } as Partial<Settings>);
      group.querySelectorAll("button").forEach((x) => x.setAttribute("aria-checked", "false"));
      sync();
    });
    group.append(b);
  }
  return group;
}

/** The sea theme's slider: a step for each of SEA_LEVELS, the level's name
 *  under it. The sea changes as it's dragged. */
function seaSlider(): HTMLElement {
  const box = el("div", "sea-slider");
  const range = el("input");
  range.type = "range";
  range.min = "0";
  range.max = String(SEA_LEVELS.length - 1);
  range.step = "1";
  const name = el("div", "sea-slider-name");
  const show = (level: number) => {
    const called = SEA_LEVELS[level] ?? "";
    name.textContent = called;
    range.setAttribute("aria-valuetext", called);
  };
  range.value = String(seaLevel(chosen.seaTheme));
  show(seaLevel(chosen.seaTheme));
  range.addEventListener("input", () => {
    const level = seaLevel(range.value);
    show(level);
    if (level !== chosen.seaTheme) void update({ seaTheme: level });
  });
  box.append(range, name);
  return box;
}

/** Settings → Help: Open-source licences (licences.ts). */
function licencesButton(): HTMLElement {
  const b = el("button", "secondary", "Show licences");
  b.addEventListener("click", () => void import("./licences").then((l) => l.openLicences()));
  return b;
}

/** Settings → Help: Report a problem (report.ts). */
function reportButton(): HTMLElement {
  const b = el("button", "secondary", "Report a problem…");
  b.addEventListener("click", () => void import("./report").then((r) => r.openReportDialog()));
  return b;
}

/** Settings → What's new: each version's changes (whats-new.ts, loaded
 *  once the section is shown). */
function whatsNewBox(): HTMLElement {
  const box = el("div");
  box.append(placeholder("changelog-placeholder", [30, 90, 75, 0, 30, 85]));
  void Promise.all([import("./whats-new"), updateStatus().catch(() => ({ version: "" }))]).then(([w, s]) => box.replaceChildren(w.whatsNewList(s.version)));
  return box;
}

/** Settings → Updates: the version, Check now, and checking by itself. A copy
 *  built without an update address says it doesn't update itself.
 *  `whatsNew` shows Settings → What's new. */
function updatesBox(whatsNew: () => void): HTMLElement {
  const box = el("div");
  const status = el("p", "setting-detail update-status");
  const check = el("button", "secondary", "Check now");
  const version = el("div", "update-version");
  version.append(status, check);
  const see = el("button", "text-button", "See what's new");
  see.addEventListener("click", whatsNew);
  const whatsNewRow = row("What's new", "The changes in each version.", see);
  box.append(row("Version", null, version), whatsNewRow);
  status.textContent = "…";
  void updateStatus().then((s) => {
    if (!s.enabled) {
      status.textContent = s.managed
        ? `${s.version}. This copy is updated by the package it was installed with (Nix, for one): update it there.`
        : `${s.version}. This copy doesn't update itself: it's a development build or was built from source. Get new versions where you got this one.`;
      check.hidden = true;
      return;
    }
    status.textContent = s.version;
    box.insertBefore(row("Check for updates by itself", "Once a day, after Simplesaurus opens. It asks before installing anything.", toggle("autoUpdate")), whatsNewRow);
    onPress(check, async () => {
      status.textContent = `${s.version}: checking…`;
      try {
        const found = await checkForUpdate();
        if (found) {
          status.textContent = `${s.version}. Version ${found.version} is available.`;
          showUpdateNotice(found);
        } else status.textContent = `${s.version}, the latest version.`;
      } catch (e) {
        status.textContent = `${s.version}. ${e}`;
      }
    });
  });
  return box;
}

/** Settings → Import & export: whether Pandoc is here, and where to get it. */
function pandocBox(): HTMLElement {
  const box = el("div", "pandoc-box");
  const status = el("div", "setting-detail pandoc-status", "Looking for Pandoc…");
  status.setAttribute("role", "status");
  const get = el("a", "pandoc-get", "How to install Pandoc");
  get.href = PANDOC_PAGE;
  get.title = "Opens pandoc.org in your browser";
  get.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    void openExternal(PANDOC_PAGE);
  });
  const again = el("button", "text-button", "Look again");
  again.title = "Look for Pandoc again, after installing or updating it";
  const look = async (afresh: boolean) => {
    again.disabled = true;
    if (afresh) status.textContent = "Looking for Pandoc…";
    const p = await lookForPandoc(afresh);
    const ready = p.version !== null && !p.tooOld;
    status.textContent = ready ? `Pandoc ${p.version} is installed: the extra formats are in Import and Export.` : p.version ? `Pandoc ${p.version} is installed, but it is too old to use safely: 2.15 or later is needed.` : "Pandoc isn't installed.";
    get.textContent = p.version ? "How to update Pandoc" : "How to install Pandoc";
    get.hidden = ready;
    again.hidden = ready;
    again.disabled = false;
  };
  again.addEventListener("click", () => void look(true));
  box.append(status, get, again);
  void look(false);
  return box;
}

let rows = 0;
export function row(title: string, detail: string | null, control: HTMLElement): HTMLElement {
  const el = document.createElement("div");
  el.className = "setting";
  const text = document.createElement("div");
  const t = document.createElement("div");
  t.className = "setting-title";
  t.textContent = title;
  t.id = `setting-${++rows}`;
  text.append(t);
  // The row's control is named by its title (a switch is a bare checkbox,
  // and a set of choices says "Small" without saying of what), and
  // described by the line under it.
  const named = control.matches("input, select, textarea, [role=radiogroup]") ? control : control.querySelector<HTMLElement>("input, select, textarea, [role=radiogroup]");
  if (named && !named.hasAttribute("aria-label")) named.setAttribute("aria-labelledby", t.id);
  if (detail) {
    const d = document.createElement("div");
    d.className = "setting-detail";
    d.textContent = detail;
    d.id = `${t.id}-detail`;
    named?.setAttribute("aria-describedby", d.id);
    text.append(d);
  }
  el.append(text, control);
  return el;
}

/** A group of settings in a section of the Settings window. One with a name
 *  is listed under its section, and headed by it on the section's page. */
interface Group {
  id: string;
  name: string;
  rows: () => HTMLElement[];
}

interface Section {
  id: string;
  name: string;
  intro: string;
  groups: Group[];
  /** A new cluster of sections starts here: a gap above it in the list. */
  gap?: boolean;
  /** Listed under the one before it (an add-on's page, under Add-ons). */
  sub?: boolean;
}

/** A section's only group: no name, nothing listed under the section. */
const only = (rows: () => HTMLElement[]): Group => ({ id: "", name: "", rows });

/** Whether every word of `query` is somewhere in `texts`, whatever the case. */
export function matches(query: string, ...texts: string[]): boolean {
  const all = texts.join(" ").toLowerCase();
  return query.toLowerCase().split(/\s+/).every((w) => all.includes(w));
}

/** What a row of Settings says: its settings' names and descriptions. */
const rowText = (r: HTMLElement) => [...r.querySelectorAll(".setting-title, .setting-detail")].map((x) => x.textContent).join(" ");

/** What to do once the library folder has moved (app.ts: show the home page). */
let libraryMoved = () => {};
export const onLibraryMoved = (f: () => void) => void (libraryMoved = f);
/** The library folder was changed (the welcome): the home page follows. */
export const libraryWasMoved = () => libraryMoved();

/** The settings window, on `section` (or where it was last left). */
/** The Settings window, ready to show. Each section is made the first time
 *  it's shown; the library's path arrives a moment later. */
function buildSettings(section?: string) {
  let path = "";

  const dialog = document.createElement("div");
  dialog.className = "dialog settings-dialog";
  dialog.tabIndex = -1;
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-label", "Settings");

  const head = document.createElement("header");
  head.className = "settings-head";
  head.innerHTML = `<h2>Settings</h2>`;
  const closeBtn = document.createElement("button");
  closeBtn.className = "icon-button";
  closeBtn.title = "Close";
  closeBtn.innerHTML = `<svg viewBox="0 0 24 24" width="20" height="20"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round"/></svg>`;
  head.append(closeBtn);

  const folder = document.createElement("div");
  folder.className = "folder-picker";
  const code = document.createElement("code");
  code.textContent = "…";
  void invoke<string>("library_path").then((p) => {
    path = p;
    code.textContent = code.title = p;
  });
  const change = document.createElement("button");
  change.className = "secondary";
  change.textContent = "Change…";
  change.addEventListener("click", async () => {
    const picked = await open({ directory: true, defaultPath: path, title: "Choose where Simplesaurus keeps your Markdown files" });
    if (typeof picked !== "string") return;
    code.textContent = await invoke<string>("set_library_path", { path: picked });
    libraryMoved();
  });
  folder.append(code, change);

  // The skill's text, for agents Simplesaurus doesn't connect (Claude on the
  // web, a Claude project, anything else that reads a SKILL.md).
  const copySkill = document.createElement("div");
  copySkill.className = "claude-connect";
  const copyButton = document.createElement("button");
  copyButton.className = "secondary";
  copyButton.textContent = "Copy skill";
  const copied = document.createElement("p");
  copied.className = "claude-status";
  copySkill.append(copyButton, copied);
  copyButton.addEventListener("click", async () => {
    await navigator.clipboard.writeText(await invoke<string>("skill_text"));
    copied.className = "claude-status good";
    copied.textContent = "Skill copied: paste it into a Claude project's instructions, or save it as SKILL.md in another agent's skills folder.";
  });

  // The agent button in a document's bar: on or off, and which agent it starts
  // (only those it can start: agents.rs `runnable_agents`).
  const AGENT_NAMES: Record<string, string> = { claude: "Claude Code", kiro: "Kiro" };
  const agentButtonControl = document.createElement("div");
  agentButtonControl.className = "agent-button-setting";
  const which = document.createElement("select");
  which.setAttribute("aria-label", "Agent the button starts");
  which.hidden = true;
  const agentButton = toggle("claudeButton");
  // (The row's title names the first control, the list of agents: the switch says what it is itself.)
  agentButton.querySelector("input")!.setAttribute("aria-label", "Show the agent's button in documents");
  agentButtonControl.append(which, agentButton);
  void invoke<string[]>("runnable_agents")
    .catch(() => [] as string[])
    .then((list) => {
      which.replaceChildren(...list.map((id) => new Option(AGENT_NAMES[id] ?? id, id)));
      which.value = list.includes(settings.docAgent) ? settings.docAgent : (list[0] ?? "");
      which.hidden = list.length < 2;
    });
  which.addEventListener("change", () => update({ docAgent: which.value }));

  // Agents: every agent Simplesaurus knows how to connect to (skill/agents.json),
  // found on this computer (agent_targets.rs), each with its own Connect.
  type AgentStatus = { id: string; name: string; detected: boolean; skill: "none" | "outdated" | "current"; skill_path: string; docs: string };
  type Connected = { command: string; detail: string; same_library: boolean; skill_path: string; skill: string };
  const agentsControl = (): HTMLElement => {
    const box = document.createElement("div");
    box.className = "agent-list";
    const list = document.createElement("div");
    list.className = "agent-rows";
    const all = document.createElement("button");
    all.className = "secondary";
    const note = document.createElement("p");
    note.className = "claude-status";
    box.append(list, all, note);
    let agents: AgentStatus[] = [];
    const connectOne = async (a: AgentStatus): Promise<boolean> => {
      const r = await invoke<Connected>("connect_agent", { id: a.id, library: code.textContent ?? path });
      if (r.command === "missing") {
        note.className = "claude-status bad";
        note.textContent = `${a.name} can't use Simplesaurus yet: the simplesaurus command doesn't run (${r.detail}).`;
        return false;
      }
      const cmd = r.command === "installed" ? "Installed the simplesaurus command" : "The simplesaurus command works";
      const lib = r.same_library ? "and uses this library" : `but uses a different library (${r.detail}); set the same folder here or in its config`;
      const skill = { installed: "installed the skill", updated: "updated the skill (the old one is kept as SKILL.md.bak)", current: "the skill is up to date" }[r.skill] ?? r.skill;
      // Kiro's custom agents list the skills they load.
      const more = a.id === "kiro" ? " A custom Kiro agent also needs skill://~/.kiro/skills/*/SKILL.md in its resources." : "";
      note.className = r.same_library ? "claude-status good" : "claude-status bad";
      note.textContent = `${a.name}: ${cmd} ${lib}; ${skill} at ${r.skill_path}. Start a new ${a.name} session (or reload its skills) and ask it for a report or notes.${more}`;
      return r.same_library;
    };
    const draw = () => {
      list.replaceChildren();
      const todo = agents.filter((a) => a.detected && a.skill !== "current");
      for (const a of [...agents].sort((x, y) => Number(y.detected) - Number(x.detected))) {
        const line = document.createElement("div");
        line.className = "agent";
        const name = document.createElement("span");
        name.className = "agent-name";
        name.textContent = a.name;
        const state = document.createElement("span");
        state.className = "agent-state" + (a.skill === "current" ? " good" : "");
        state.textContent = a.skill === "current" ? "Connected" : a.skill === "outdated" ? "Older skill" : a.detected ? "Found" : "Not found";
        const b = document.createElement("button");
        b.className = "secondary";
        b.textContent = a.skill === "none" ? "Connect" : "Update";
        b.disabled = a.skill === "current";
        b.setAttribute("aria-label", `${b.textContent} ${a.name}`);
        b.addEventListener("click", async () => {
          b.disabled = true;
          note.className = "claude-status";
          note.textContent = `Connecting ${a.name}…`;
          try {
            await connectOne(a);
          } catch (e) {
            note.className = "claude-status bad";
            note.textContent = String(e);
          }
          await load();
        });
        line.append(name, state, b);
        list.append(line);
      }
      all.hidden = todo.length === 0;
      all.textContent = `Connect ${todo.map((a) => a.name).join(", ")}`;
    };
    const load = async () => {
      agents = await invoke<AgentStatus[]>("list_agents").catch(() => []);
      draw();
    };
    all.addEventListener("click", async () => {
      all.disabled = true;
      const todo = agents.filter((a) => a.detected && a.skill !== "current");
      let ok = 0;
      for (const a of todo) {
        note.className = "claude-status";
        note.textContent = `Connecting ${a.name}…`;
        try {
          if (await connectOne(a)) ok++;
        } catch (e) {
          note.className = "claude-status bad";
          note.textContent = `${a.name}: ${String(e)}`;
        }
      }
      if (ok === todo.length && todo.length > 1) {
        note.className = "claude-status good";
        note.textContent = `Connected ${todo.map((a) => a.name).join(", ")}. Start a new session in each (or reload its skills) and ask it for a report or notes.`;
      }
      all.disabled = false;
      await load();
    });
    note.textContent = "Looking for agents…";
    void load().then(() => {
      if (!agents.length) note.textContent = "Couldn't look for agents on this computer.";
      else if (note.textContent === "Looking for agents…") note.textContent = "";
    });
    return box;
  };

  // Diagrams in chat: a second skill, on unless turned off (here, or by an
  // agent with `simplesaurus skill diagrams off`). Its folder says which
  // (claude.rs), so the switch reads it each time Settings opens.
  const diagramSkill = document.createElement("label");
  diagramSkill.className = "switch";
  diagramSkill.innerHTML = `<input type="checkbox" aria-label="Diagrams in chat"><span></span>`;
  const diagramBox = diagramSkill.querySelector("input")!;
  diagramBox.disabled = true;
  void invoke<boolean>("diagram_skill_on")
    .then((on) => ((diagramBox.checked = on), (diagramBox.disabled = false)))
    .catch(() => {});
  diagramBox.addEventListener("change", async () => {
    const on = diagramBox.checked;
    diagramBox.disabled = true;
    try {
      await invoke("set_diagram_skill", { on });
      toast(on ? "Your connected agents will draw diagrams in chat with Simplesaurus" : "Diagram skill removed from your agents");
    } catch (e) {
      diagramBox.checked = !on;
      toast(`Couldn't ${on ? "install" : "remove"} the diagram skill: ${String(e)}`);
    } finally {
      diagramBox.disabled = false;
    }
  });

  // Your dictionary: words never marked as misspelt; add or remove them here.
  const dict = document.createElement("div");
  dict.className = "dictionary-editor";
  const drawDict = () => {
    dict.replaceChildren();
    const list = document.createElement("div");
    list.className = "dictionary-words";
    for (const w of settings.dictionary) {
      const chip = document.createElement("span");
      chip.className = "dictionary-word";
      chip.textContent = w;
      const x = document.createElement("button");
      x.title = `Remove “${w}”`;
      x.setAttribute("aria-label", x.title);
      x.textContent = "✕";
      x.addEventListener("click", async () => {
        await setDictionary(settings.dictionary.filter((d) => d !== w));
        drawDict();
      });
      chip.append(x);
      list.append(chip);
    }
    if (!settings.dictionary.length) list.textContent = "No words yet. Right-click an underlined word, or use its card, to add it.";
    const add = document.createElement("input");
    add.placeholder = "Add a word…";
    add.setAttribute("aria-label", "A word to add to your dictionary");
    add.spellcheck = false;
    add.addEventListener("keydown", async (e) => {
      if (e.key !== "Enter" || !add.value.trim()) return;
      await setDictionary([...settings.dictionary, ...add.value.split(/[\s,]+/)]);
      drawDict();
      (dict.querySelector("input") as HTMLInputElement | null)?.focus();
    });
    dict.append(list, add);
  };
  drawDict();

  const style = citationStyleSelect();

  // Your name, as people you share with see it (and on history versions).
  const nameBox = document.createElement("input");
  nameBox.className = "settings-input";
  nameBox.placeholder = "Your name";
  nameBox.value = settings.shareName;
  nameBox.addEventListener("change", () => void update({ shareName: nameBox.value.trim() }));

  // The sections, in the list on the left: each is a page, and one with
  // several groups of settings lists them under its name, as a code editor's
  // settings do (Editor → Minimap). `gap`: a new cluster of sections starts.
  const sections: Section[] = [
    {
      id: "general",
      name: "General",
      intro: "Where your documents are kept, and whether Simplesaurus uses AI.",
      groups: [
        only(() => [
          aiRow(),
          row("Documents folder", "Every document is a .md file here. Templates are in its Templates folder.", folder),
          row("Home page", "All documents shows every document as a card, with your folders as tabs. Desk and columns starts with what you were last working on and opens folders side by side, which suits a large library.", choice("homePage", [["cards", "All documents"], ["desk", "Desk and columns"]])),
        ]),
      ],
    },
    {
      id: "appearance",
      name: "Appearance",
      intro: "How Simplesaurus and your documents look on this computer. None of it changes a file or an export.",
      groups: [
        {
          id: "colours",
          name: "Colours",
          rows: () => [
            row("Theme", null, choice("theme", [["system", "System"], ["light", "Light"], ["dark", "Dark"]])),
            row("Colour scheme", `Other colours for Simplesaurus: one of the schemes that come with it, or your own from a ${THEME_FORMATS.map((f) => f.name).join(" or ")} scheme file (Add…). A scheme is light or dark itself, so it is used whatever Theme says. Colours too faint to read on the scheme's background are made stronger.`, schemePicker()),
          ],
        },
        {
          id: "fonts",
          name: "Fonts",
          rows: () => [uiFontRow(), docFontRow()],
        },
        {
          id: "window",
          name: "Window",
          rows: () => [
            uiScaleRow(),
            row("Skin", "How the window around your documents is drawn. Workbench looks like laboratory software: square corners, edged buttons, grey title bars.", choice("skin", SKINS.map((s) => [s.id, s.name]))),
            row("Sea theme", "How much of the plesiosaur's sea is around your documents. Off leaves Simplesaurus as it is. Each step adds more: bubbles and seaweed, then fish, then plesiosaurs. The last step is too much.", seaSlider()),
          ],
        },
      ],
    },
    {
      id: "editor",
      name: "Editor",
      intro: "How a document looks while you write, on this computer. None of it changes a file or an export.",
      groups: [
        {
          id: "text",
          name: "Text",
          rows: () => [
            row("Text size", "For every document, in any font (Settings → Appearance → Document font). Page layout is set per document, from its top bar.", choice("fontScale", [[0.875, "Small"], [1, "Default"], [1.125, "Large"], [1.25, "Larger"]])),
            row("Line spacing", "The room between lines of text. On A4 pages, fewer or more lines fit a page than will print: an export has its own line spacing.", choice("lineSpacing", [["compact", "Compact"], ["normal", "Default"], ["relaxed", "Relaxed"]])),
            row("Line width", "How far a line of text runs in the full-width layout. Pages keep their own width.", choice("textWidth", [["narrow", "Narrow"], ["normal", "Default"], ["wide", "Wide"]])),
          ],
        },
        {
          id: "pages",
          name: "Pages",
          rows: () => [
            row("Default page layout", "How a document is laid out when you haven't chosen a layout for it, and the shape of the page shown while a document loads. A document's own layout is set from its top bar and stays with its file.", layoutPicker()),
          ],
        },
        {
          id: "minimap",
          name: "Minimap",
          rows: () => [
            row("Show a minimap", "A small picture of the whole document beside it, with headings, figures, tables and notes marked. Click or drag it to move through the document. Also in a document's ⋮ menu.", toggle("minimap")),
            row("Side", "Which side of the page it is on: against the window's left edge, or beside the scrollbar on the right.", choice("minimapSide", [["left", "Left"], ["right", "Right"]])),
            row("Width", "The most room it takes. It is narrower, or hidden, when the window has less to spare.", choice("minimapSize", [["small", "Narrow"], ["normal", "Default"], ["large", "Wide"]])),
            row("Show section titles", "The main headings' words in the picture, to find a section at a glance. Off, the picture is shapes only, and the section under the pointer is named as you move over it.", toggle("minimapTitles")),
            row("Show marks", "Coloured marks along its edge for notes, suggestions, find results and sentences flagged as needing a source.", toggle("minimapMarks")),
            row("Fade when not in use", "The minimap stays out of sight until the pointer is over it or the document scrolls.", toggle("minimapFade")),
          ],
        },
        {
          id: "side-panels",
          name: "Side panels",
          rows: () => [
            row("Files", "The tree of your documents and folders, opened with the folder button in a bottom corner.", choice("filesSide", [["left", "Left"], ["right", "Right"]])),
            row("Attachments", "The brief, the rubric and the other files attached to a document, opened with the paperclip.", choice("attachmentsSide", [["left", "Left"], ["right", "Right"]])),
            row("Citations, sources and history", "The citations list, a source opened beside the document, and version history. They take turns in one panel.", choice("sourcesSide", [["left", "Left"], ["right", "Right"]])),
          ],
        },
        {
          id: "accessibility",
          name: "Accessibility",
          rows: () => [
            row("Keep the whole document in the page", "Turn this on if you use a screen reader. In a long document, the parts far from the screen are normally left undrawn to keep typing quick, and a screen reader can't find what isn't drawn: its list of headings would be short and reading from the top would skip. On, everything is drawn, and a very long document is slower to open. Documents laid out as pages are always whole.", toggle("wholeDocument")),
            row("Show top-bar labels", "Show text beside the top-bar icons, including the suggestion icon, when there is room. Turn this off for icons only.", toggle("toolbarLabels")),
            row("Show what a button does when the pointer rests on it", "The small popup with a button's name and its keys. Off, no popups appear; every button keeps its name for a screen reader, and Ctrl+E still shows it enlarged.", toggle("hoverHints")),
          ],
        },
        {
          id: "code",
          name: "Code blocks",
          rows: () => [
            row("Number lines", "A line number beside each line of a code block. Diagrams have none.", toggle("codeLineNumbers")),
            row("Wrap long lines", "A line too long for the page continues on the next. Off, the block scrolls sideways. Diagrams never wrap.", toggle("codeWrap")),
          ],
        },
        {
          id: "handwriting",
          name: "Handwriting",
          rows: () => [row("Show letter height guides", "Faint lines over each ruled line in the Handwriting window: one for the top of capitals, and a dashed one for the top of small letters. They don't go in the document.", toggle("writingGuides"))],
        },
        {
          id: "previews",
          name: "Previews",
          rows: () => [row("Preview figures", "Rest the pointer on a reference to a figure (“Figure 2”) to see the figure and its caption without scrolling to it.", toggle("figurePreview"))],
        },
      ],
    },
    {
      id: "writing",
      name: "Writing",
      intro: "Spelling, grammar and word completion, all on this computer, and what the word count includes.",
      groups: [
        {
          id: "checking",
          name: "Spelling and grammar",
          rows: () => [
            row("Check spelling and grammar", "Underlines problems as you write. Runs on this computer (Harper); nothing is sent anywhere.", toggle("grammar")),
            row("English", null, choice("dialect", [["british", "British"], ["american", "American"], ["australian", "Australian"], ["canadian", "Canadian"]])),
            row("Dictionary", "Words never marked as misspelt: names, product terms, identifiers. Remove one with ✕; add several at once, separated by spaces.", dict),
          ],
        },
        {
          id: "word-packs",
          name: "Word packs",
          // A field's words, so the checker doesn't underline them.
          rows: () => PACKS.map((p) => row(`${p.name} words`, `Not marked as misspelt: ${p.about.charAt(0).toLowerCase()}${p.about.slice(1)}`, packToggle(p.id))),
        },
        {
          id: "completion",
          name: "Completion",
          rows: () => [row("Complete words as you type", "Shows the rest of a word in grey; press Tab to take it. Words come from this document, your library and the dictionary.", toggle("wordCompletion"))],
        },
        {
          id: "word-count",
          name: "Word count",
          rows: () => [
            row("Count in-text citations", "The words of citations such as (Smith, 2024). Numbered styles have none to count. Also under the word count in a document's bar.", toggle("countCitations")),
            row("Count the reference list", "The words of the references at the end of a document.", toggle("countReferences")),
          ],
        },
      ],
    },
    {
      id: "zen",
      name: "Zen mode",
      intro: "A document with almost nothing around it, for writing without distraction. Turn it on here, from a document's ⋮ menu, or with Ctrl+Alt+Z. Everything it turns off comes back as you had it when you leave.",
      groups: [
        {
          id: "mode",
          name: "The mode",
          rows: () => [row("Zen mode", "On: an open document shows its text, its title and little else.", toggle("zen"))],
        },
        {
          id: "keeps",
          name: "Kept in Zen mode",
          rows: () => (Object.keys(ZEN_FEATURES) as ZenFeature[]).map((f) => row(ZEN_FEATURES[f][0], ZEN_FEATURES[f][1], zenKeep(f))),
        },
      ],
    },
    {
      id: "citations",
      name: "Citations",
      intro: "How sources are looked up and how citations read.",
      groups: [
        only(() => [
          row("Citation style", "How citations read in the editor and in exports. Files keep only the footnote marker. Hover a citation to switch between (Smith, 2024) and Smith (2024).", style),
          row("Look up URLs with Citoid", "Sends cited URLs to Wikipedia's citation service for authors, dates and titles. When off, Simplesaurus reads only the page itself.", toggle("useCitoid")),
        ]),
      ],
    },
    {
      id: "import-export",
      name: "Import & export",
      intro: "Import… on the home page brings files in as documents; Export in a document's bar makes a file of it. Both work without anything else installed.",
      groups: [only(() => [row("More formats with Pandoc", "Pandoc is a free program that converts documents. With it installed, Import also reads OpenDocument, rich text, EPUB, LaTeX, HTML and more, and Export also makes EPUB, OpenDocument, LaTeX and more. It runs on this computer; nothing is sent anywhere.", pandocBox())])],
    },
    {
      id: "history",
      name: "History & sync",
      gap: true,
      intro: "Earlier versions of every document, and keeping the library backed up and the same on every computer.",
      groups: [
        only(() => [
          row("Keep version history", "Saves a version of each document a minute after you stop typing and when you close it, on this computer (in the library's hidden .simplesaurus folder). See them with Version history in a document's ⋮ menu.", toggle("history")),
          row("Sync with", "Git locations: a GitHub or GitLab repository (make it private), your own server, or a folder on a drive. The library is backed up there and kept the same on every computer that syncs with it. A folder can have a location of its own (a work folder with the company's repository): it then syncs there and nowhere else. Uses this computer's git sign-in (an SSH key, or gh auth login).", locationsBox()),
        ]),
      ],
    },
    {
      id: "sharing",
      name: "Sharing",
      intro: "Working on a document with people on this network, in their browsers.",
      groups: [only(() => [row("Your name", "As people you work with see it, beside your cursor; and on the versions in a document's history.", nameBox)])],
    },
    {
      id: "organisation",
      name: "Organisation",
      intro: "Working together through a Simplesaurus Server: your organisation's shared folder is in everyone's library, kept in sync, and edited live when two people have a document open. It works offline too; changes sync when you're back.",
      groups: [
        only(() => {
          // Connecting or disconnecting redraws what's known of the organisation.
          const holder = el("div");
          const redraw = () => holder.replaceChildren(orgBox(redraw));
          redraw();
          return [row("Server", "The invitation link your admin sent you, or the server's address and your access key.", serverBox(redraw)), row("Your organisation", null, holder)];
        }),
      ],
    },
    {
      id: "calendar",
      name: "Calendar",
      intro: "Notes for what's on your calendar. From five minutes before a meeting, class or other event starts until it ends, the first template on the home page is a note for it, titled with the date and the event's name.",
      groups: [only(() => calendarRows())],
    },
    {
      id: "local-ai",
      name: "Local AI",
      gap: true,
      intro: "Writing tools that run small language models on this computer. Download a tool's model to use it; turn any of them off at any time.",
      groups: [only(() => [localAiSection(chosen, update)])],
    },
    {
      id: "addons",
      name: "Add-ons",
      intro: "Programs that add to Simplesaurus: new kinds of block, and commands for your documents and for agents.",
      groups: [only(() => [addonsBox(update)])],
    },
    {
      id: "agents",
      name: "Agents",
      intro: "Let AI coding agents write and review documents in your library.",
      groups: [
        {
          id: "connect",
          name: "Connecting",
          rows: () => [
            row("Connect your agents", "Simplesaurus looks for Claude Code, Kiro, Codex, Gemini CLI, GitHub Copilot, Cursor, Windsurf, Cline, OpenCode and Amp. Connect checks the simplesaurus command works (installing it if needed) and puts the Simplesaurus skill in the agent's skills folder, where it finds it in new sessions.", agentsControl()),
            row("Copy the skill", "For an agent not listed here: copies the Simplesaurus skill's text, to paste into its instructions or save as a SKILL.md in its skills folder.", copySkill),
          ],
        },
        {
          id: "documents",
          name: "In documents",
          rows: () => [
            row("Agent button", "Request review and Address suggestions in a document's bar: the agent reviews the document, leaving notes and suggested edits, or deals with them, in the background. Claude Code goes back to the session that wrote the document when there is one. Works with Claude Code and Kiro once connected; with both, choose which it starts.", agentButtonControl),
            row("Decisions", "When an agent plans software for you, it puts each big choice to you as a box of options to choose from. Off: the agent makes those choices itself and lists them in the plan for you to check.", toggle("claudeDecisions")),
            row("AI use line", "Documents an agent writes or reviews end with a line saying so, citing each session with a way to open it again. Only Claude Code sessions are recorded for now. Off: the simplesaurus command stops adding and updating it (lines already in documents stay).", toggle("claudeAiUse")),
            row("Ask for my AI statement", "After the AI use line's sentence you can say how you used the agent and that you checked its work, as journals and universities ask. On: an agent's checks list a document as waiting for you until you have written it.", toggle("claudeAiStatement")),
          ],
        },
        {
          id: "chat",
          name: "In chat",
          rows: () => [
            row("Diagrams in chat", "A second skill for the agents you have connected, installed with the Simplesaurus skill: when a picture would help in its replies (a flow, states, a sequence of calls, a tree, a chart), the agent draws it with the simplesaurus command, so the boxes and arrows line up. Off takes the skill out of each agent's skills folder and keeps it out.", diagramSkill),
          ],
        },
      ],
    },
    {
      id: "updates",
      name: "Updates",
      gap: true,
      intro: "New versions of Simplesaurus, downloaded and installed from here.",
      groups: [only(() => [updatesBox(() => show("whats-new"))])],
    },
    {
      id: "whats-new",
      name: "What's new",
      intro: "The changes in each version of Simplesaurus, newest first.",
      groups: [only(() => [whatsNewBox()])],
    },
    {
      id: "help",
      name: "Help",
      intro: "Something wrong? Tell us, and it gets looked at.",
      groups: [
        only(() => [
          row("Report a problem", "Opens a report to send from your mail app: what you were doing, the version and system, and recent errors. You see all of it first, and nothing is sent by itself.", reportButton()),
          row("Open-source licences", "Simplesaurus is free software under the GNU GPL, version 3 or later, built with hundreds of open-source packages. Their licences, and its own.", licencesButton()),
        ]),
      ],
    },
    {
      id: "developers",
      name: "Developers",
      gap: true,
      intro: "For people working on Simplesaurus itself: what the app is doing inside, written over the window while you use it. All off unless you turn them on. None of it can be pressed, and nothing is measured while it is off.",
      groups: [
        only(() => [
          row("Layout transitions", "Beside each button, the layout event it sends and what that would change, for every event the layout machine would act on now. In the corner: the layout before, the event that changed it, the layout now, and the events with no button of their own.", toggle("devLayout")),
          row("Content scheduler", "In the corner: what the layout on screen needs loaded, and the scheduler at work: its places for loads, each task and where it has got to, its last slices as a strip of bars, and the tasks that ended last, with how long each took.", toggle("devContent")),
          row("Speed", "In the corner: frames drawn each second and the longest gap between two, the size of the page, memory, and the slowest commands to the Native app.", toggle("devSpeed")),
        ]),
      ],
    },
  ];
  // Each installed add-on's own page, under Add-ons.
  const base = sections.slice();
  const withAddons = () => {
    const at = base.findIndex((x) => x.id === "addons") + 1;
    const pages = addonHost.addons.map((a) => ({
      id: addonSection(a.manifest.id),
      name: a.manifest.name,
      intro: a.manifest.description || `The ${a.manifest.name} add-on.`,
      groups: [only(() => addonPage(a.manifest.id, update, row))],
      sub: true,
    }));
    sections.splice(0, sections.length, ...base.slice(0, at), ...pages, ...base.slice(at));
  };
  withAddons();

  /** The sections shown: not the ones about AI while AI is disabled. */
  const listed = () => sections.filter((x) => !(settings.aiOff && AI_SECTIONS.has(x.id)));

  /** Settings → General's first row: every AI feature off, or back on. */
  function aiRow(): HTMLElement {
    const holder = el("div");
    const draw = () => {
      const off = settings.aiOff;
      const b = el("button", "secondary", off ? "Enable AI" : "Disable all AI");
      b.addEventListener("click", async () => {
        await update({ aiOff: !off });
        // The list of sections follows; this row says how things are now.
        drawNav();
        draw();
        mark();
        holder.querySelector("button")?.focus();
      });
      holder.replaceChildren(
        row(
          off ? "AI is disabled" : "AI features",
          off
            ? "The Local AI tools, the agent button, decisions and the AI use line are all off, and their settings are hidden. Enabling AI brings each back as you had it. Spelling, grammar and word completion never use AI and stay as they are."
            : "Turns off everything in Simplesaurus that uses AI and hides its settings: the Local AI tools (text prediction, claims that need a source, the source evaluator), the agent button, decisions and the AI use line. Each is kept as you had it for when you enable AI again.",
          b,
        ),
      );
    };
    draw();
    return holder;
  }

  const nav = document.createElement("nav");
  nav.className = "settings-nav";
  nav.setAttribute("aria-label", "Settings sections");
  const pane = document.createElement("div");
  pane.className = "settings-pane";

  // Each group's rows are made the first time they're shown, and kept.
  const made = new Map<string, HTMLElement[]>();
  const rowsOf = (sec: Section, g: Group): HTMLElement[] => {
    const key = `${sec.id}/${g.id}`;
    let rows = made.get(key);
    if (!rows) made.set(key, (rows = g.rows()));
    return rows;
  };
  const heading = (text: string, id: string) => {
    const h = document.createElement("h4");
    h.className = "settings-group";
    h.textContent = text;
    h.dataset.group = id;
    return h;
  };

  let shown = sections[0]!;
  /** The one place in the list marked as where you are: a group of the
   *  section shown, or the section itself when it has no groups listed. */
  const mark = (group?: string) => {
    const at = group ?? nav.querySelector<HTMLElement>(`.settings-nav-groups[data-id="${shown.id}"] button`)?.dataset.group;
    for (const b of nav.querySelectorAll("button")) {
      const mine = b.dataset.id === shown.id;
      const here = mine && (b.dataset.group ?? undefined) === at;
      b.setAttribute("aria-current", String(here));
      if (b.hasAttribute("aria-expanded")) b.setAttribute("aria-expanded", String(mine && !search.value.trim()));
    }
    for (const list of nav.querySelectorAll<HTMLElement>(".settings-nav-groups")) list.hidden = list.dataset.id !== shown.id || !!search.value.trim();
  };

  /** Show a section's page, at one of its groups when `group` is given. */
  const show = (id: string, group?: string) => {
    const sec = listed().find((x) => x.id === id) ?? sections[0]!;
    shown = sec;
    // The layout's Settings window follows (nothing, while this is only
    // being made ahead).
    send({ kind: "showSettingsSection", section: settingsSection(sec.id) });
    search.value = "";
    nav.classList.remove("searching");
    for (const b of nav.querySelectorAll(".no-match")) b.classList.remove("no-match");
    const title = document.createElement("h3");
    title.className = "settings-pane-title";
    title.textContent = sec.name;
    const intro = document.createElement("p");
    intro.className = "settings-pane-intro";
    intro.textContent = sec.intro;
    pane.replaceChildren(title, intro, ...sec.groups.flatMap((g) => [...(g.name ? [heading(g.name, g.id)] : []), ...rowsOf(sec, g)]));
    const to = group ? pane.querySelector<HTMLElement>(`.settings-group[data-group="${group}"]`) : null;
    // Its heading at the top of the pane (a first group: the section's own top).
    following = false;
    pane.scrollTop = to && to !== pane.querySelector(".settings-group") ? pane.scrollTop + to.getBoundingClientRect().top - pane.getBoundingClientRect().top - 12 : 0;
    mark(to ? group : undefined);
    try {
      localStorage.setItem("simplesaurus-settings-section", sec.id);
    } catch {
      /* no storage */
    }
  };

  // Scrolling the page marks the group now at its top. (Not the scroll a
  // press in the list made: a last, short group can't reach the top, and
  // the list would mark the one before it.)
  let following = true;
  let frame = 0;
  pane.addEventListener("scroll", () => {
    if (!following) return void (following = true);
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      if (search.value.trim()) return;
      const top = pane.getBoundingClientRect().top + 24;
      let at: string | undefined;
      for (const h of pane.querySelectorAll<HTMLElement>(".settings-group")) if (h.getBoundingClientRect().top <= top) at = h.dataset.group;
      mark(at);
    });
  });

  // Search: every setting whose name, description, section or group has all
  // the words typed, whichever section it is in.
  const search = document.createElement("input");
  search.type = "search";
  search.className = "settings-search";
  search.placeholder = "Search settings";
  search.setAttribute("aria-label", "Search settings");
  search.spellcheck = false;
  const find = () => {
    const q = search.value.trim();
    if (!q) return show(shown.id);
    const found: HTMLElement[] = [];
    const hit = new Set<string>();
    for (const sec of listed()) {
      for (const g of sec.groups) {
        const rows = rowsOf(sec, g).filter((r) => matches(q, sec.name, g.name, rowText(r) || sec.intro));
        if (!rows.length) continue;
        hit.add(sec.id);
        // Where they are, and a way there.
        const crumb = document.createElement("button");
        crumb.className = "settings-crumb";
        crumb.textContent = g.name ? `${sec.name} › ${g.name}` : sec.name;
        crumb.title = `Show ${crumb.textContent} in Settings`;
        crumb.addEventListener("click", () => show(sec.id, g.id || undefined));
        found.push(crumb, ...rows);
      }
    }
    const title = document.createElement("h3");
    title.className = "settings-pane-title";
    title.textContent = "Search";
    const intro = document.createElement("p");
    intro.className = "settings-pane-intro";
    intro.setAttribute("role", "status");
    const n = found.filter((x) => !x.classList.contains("settings-crumb")).length;
    intro.textContent = n ? `${n} ${n === 1 ? "result" : "results"} for “${q}”.` : `Nothing in Settings matches “${q}”.`;
    pane.replaceChildren(title, intro, ...found);
    pane.scrollTop = 0;
    nav.classList.add("searching");
    for (const b of nav.querySelectorAll("button")) {
      b.setAttribute("aria-current", "false");
      b.classList.toggle("no-match", !hit.has(b.dataset.id ?? ""));
    }
    mark("");
  };
  search.addEventListener("input", find);
  // Redirect typing before the browser inserts the first character. Keep
  // shortcuts, Space on a button, and controls' own editing keys intact.
  dialog.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1 || e.key === " ") return;
    if (e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.closest("input, textarea, select"))) return;
    search.focus();
  });
  // Escape empties the search first; the next closes Settings.
  search.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !search.value) return;
    e.stopPropagation();
    show(shown.id);
  });
  head.insertBefore(search, closeBtn);

  /** The list of sections on the left. */
  function drawNav() {
   nav.replaceChildren();
   for (const sec of listed()) {
    const b = document.createElement("button");
    b.textContent = sec.name;
    b.dataset.id = sec.id;
    if (sec.gap) b.classList.add("gap");
    if (sec.sub) b.classList.add("settings-nav-sub");
    b.addEventListener("click", () => show(sec.id));
    nav.append(b);
    const named = sec.groups.filter((g) => g.name);
    if (named.length < 2) continue;
    b.setAttribute("aria-expanded", "false");
    const list = document.createElement("div");
    list.className = "settings-nav-groups";
    list.dataset.id = sec.id;
    list.hidden = true;
    for (const g of named) {
      const c = document.createElement("button");
      c.textContent = g.name;
      c.dataset.id = sec.id;
      c.dataset.group = g.id;
      c.addEventListener("click", () => show(sec.id, g.id));
      list.append(c);
    }
    nav.append(list);
   }
  }
  drawNav();
  // Add-ons installed or removed: their pages follow, made again when shown.
  // Settings may be made ahead and shown later; once shown and closed, it
  // stops listening.
  let wasShown = false;
  const listening = () => {
    if (dialog.isConnected) return (wasShown = true);
    if (wasShown) {
      window.removeEventListener("simplesaurus:addons-changed", onAddons);
      window.removeEventListener("simplesaurus:settings-show", onShow);
    }
    return false;
  };
  const onAddons = () => {
    if (!listening() && wasShown) return;
    withAddons();
    for (const id of [...made.keys()]) if (id.startsWith("addon:")) made.delete(id);
    drawNav();
    if (shown.id.startsWith("addon:") && !sections.some((x) => x.id === shown.id)) show("addons");
  };
  window.addEventListener("simplesaurus:addons-changed", onAddons);
  function onShow(e: Event) {
    if (listening()) show(String((e as CustomEvent).detail));
  }
  window.addEventListener("simplesaurus:settings-show", onShow);
  let first = "general";
  try {
    first = section ?? localStorage.getItem("simplesaurus-settings-section") ?? first;
  } catch {
    /* no storage */
  }
  show(first);
  const body = document.createElement("div");
  body.className = "settings-body";
  body.append(nav, pane);

  dialog.append(head, body);
  return { dialog, closeBtn, show, section: () => shown.id };
}

/** Settings made ahead (prepareSettings), until shown or a setting changes. */
let ready: ReturnType<typeof buildSettings> | null = null;
let watching = false;

/** Make the Settings window ahead: the pointer is resting on a Settings button. */
export function prepareSettings() {
  if (!watching) {
    watching = true;
    window.addEventListener("simplesaurus:settings", () => (ready = null));
  }
  if (!ready && !document.querySelector(".settings-dialog")) ready = buildSettings();
}

export async function openSettings(section?: string) {
  if (layoutNow().windows.some((w) => w.kind === "settings")) return;
  const s = ready ?? buildSettings(section);
  ready = null;
  if (section) s.show(section);
  const app = document.getElementById("app");
  const wasInert = app?.inert ?? false;
  const close = openOverlay(s.dialog, {
    window: { kind: "settings", section: settingsSection(s.section()) },
    onClose: () => { if (app) app.inert = wasInert; },
  });
  if (app && s.dialog.isConnected) app.inert = true;
  s.closeBtn.addEventListener("click", close);
  s.closeBtn.focus();
}

/** An invitation link opened the app (now, or as it started): Settings →
 *  Organisation opens with it filled in. Started by the app once it is up. */
export function watchJoinLinks() {
  const show = () => {
    void openSettings("organisation").then(() => window.dispatchEvent(new Event("simplesaurus:join-link")));
  };
  void listen("join-link", show);
  void invoke<string | null>("take_join_link", { peek: true }).then((l) => l && show(), () => {});
}
