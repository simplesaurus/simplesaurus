// An add-on's addon.json: who it is, what it adds and what it may do.
//
// An add-on is a folder in the add-ons folder beside the settings
// (<config>/simplesaurus/addons/<id>/), never in the library: the library
// syncs, and a document folder a colleague pushes must not be able to put a
// program on this computer. The folder holds addon.json and the program,
// which Simplesaurus starts with Node.js and talks to over its standard
// input and output (protocol.ts).
//
//   {
//     "id": "gantt",
//     "name": "Gantt charts",
//     "version": "0.1.0",
//     "api": 2,
//     "main": "main.mjs",
//     "permissions": ["document:read", "document:edit"],
//     "contributes": {
//       "blocks": [{ "language": "gantt", "title": "Gantt chart", "example": "Design: 2027-01-04 -> 2027-01-15" }],
//       "commands": [{ "id": "sort", "title": "Sort tasks by start" }],
//       "skill": "skill.md",
//       "panel": { "title": "Plan", "page": "panel.html" }
//     },
//     "programs": [
//       { "id": "plan-tool", "file": "bin/plan-tool", "why": "Lays out plans", "access": ["document-folder"] }
//     ]
//   }
//
// `programs` (API 3) are the programs it may start (programs.ts): each a
// file in its folder or a command the computer has, run in a sandbox of
// their own, and shown to the person before the add-on is turned on.

// `contributes.locations` (API 4) are kinds of place a folder can sync with
// through the add-on (locations.ts):
//
//   "locations": [{
//     "id": "space", "title": "Confluence", "hint": "Pages in a space", "format": "confluence",
//     "fields": [
//       { "id": "site", "label": "Site", "placeholder": "acme.atlassian.net" },
//       { "id": "token", "label": "API token", "secret": true }
//     ]
//   }]

/** The protocol's version this Simplesaurus speaks. An add-on asks for one
 *  (`api`); one asking for a later version than this isn't started.
 *  2 (0.3.4): the network is a permission. An add-on for API 1 was always
 *  allowed it, so it is taken to ask for it (`parseManifest`).
 *  3: an add-on may start the programs its addon.json names (`programs`).
 *  4: an add-on may be what a folder syncs through (`locations`). */
export const API_VERSION = 4;

/** The add-on library's version (addons/sdk.mjs `SDK_VERSION`), counted up
 *  whenever it learns something new to pass on, such as an option. An
 *  add-on carries its own copy of the library, which falls behind the one
 *  shipped here without anything failing: an option it doesn't know is
 *  dropped. It says its version when it starts, so an older one is said. */
export const SDK_VERSION = 6;

/** What to say when an add-on's library (`initialize`'s answer `sdk`) is
 *  older than this Simplesaurus's; null when it isn't, or it has none. */
export function sdkBehind(name: string, answer: unknown): string | null {
  const sdk = typeof answer === "object" && answer !== null ? (answer as { sdk?: unknown }).sdk : undefined;
  if (typeof sdk !== "number" || sdk >= SDK_VERSION) return null;
  return `${name}: its copy of the add-on library (sdk.mjs, version ${sdk}) is older than this Simplesaurus's (version ${SDK_VERSION}), so options added since are dropped without a word. Copy sdk.mjs from the example add-on over it.`;
}

/** What an add-on may ask Simplesaurus for, each shown when it is turned on. */
export const PERMISSIONS = {
  "document:read": "Read the open document",
  "document:edit": "Change the open document",
  "notify": "Show messages",
  // Only the folders a person connects through it (locations.ts).
  "location:sync": "Read and change the documents in folders you connect through it",
  // Not Simplesaurus's to answer but the sandbox's (cli/sandbox.ts): the
  // program may open connections, to the internet and to this computer.
  // The person can still keep it off in its Settings page (`addonsOffline`).
  "network": "Reach the internet",
} as const;
export type Permission = keyof typeof PERMISSIONS;

export interface BlockKind {
  /** The code block's language, as written after its ```. */
  language: string;
  /** Its name in the / menu. */
  title: string;
  /** What a new block starts with. */
  example: string;
}

export interface AddonCommand {
  /** Unique in the add-on: `simplesaurus addon <add-on> <id>`. */
  id: string;
  title: string;
  /** What the agents' skill says it does. */
  description: string;
}

/** A page the add-on draws in the panel beside the document (panel.ts). */
export interface PanelPage {
  /** Its name on its button and at its top. */
  title: string;
  /** The HTML file, a path inside the add-on's folder. */
  page: string;
}

/** One thing the form for a new location asks. */
export interface LocationField {
  id: string;
  label: string;
  placeholder: string;
  help: string;
  /** Kept in the computer's keychain, and typed as a password is. */
  secret: boolean;
  optional: boolean;
}

/** A kind of place a folder can sync with through the add-on (API 4). */
export interface LocationKind {
  id: string;
  /** Its name in the cloud locations menu, which adds "…". */
  title: string;
  hint: string;
  /** What its documents are written for, as in the Export window
   *  (format/targets.ts): "confluence" has no footnotes, say. */
  format: string;
  /** Changes made here are drafts until the person publishes that document
   *  (its Publish or Update button); a sync only brings changes in. */
  publish: boolean;
  fields: LocationField[];
}

/** What a program may reach beyond its own folders (programs.ts). */
export const ACCESS = {
  "document-folder": "read and change the files in the open document's folder",
} as const;
export type Access = keyof typeof ACCESS;

/** A program an add-on may start (API 3): a file in its folder, or a
 *  command found on the computer's own path (not in anyone's home). */
export interface Program {
  id: string;
  /** A path inside the add-on's folder; or null, when `command` is given. */
  file: string | null;
  /** A command's name, looked for in the system's folders of programs. */
  command: string | null;
  /** Why the add-on needs it, shown to the person. */
  why: string;
  access: Access[];
}

export interface Manifest {
  id: string;
  name: string;
  version: string;
  api: number;
  /** The program, a path inside the add-on's folder. */
  main: string;
  description: string;
  permissions: Permission[];
  blocks: BlockKind[];
  commands: AddonCommand[];
  /** A file in the folder with what agents should know, if any. */
  skill: string | null;
  panel: PanelPage | null;
  /** The programs it may start (API 3); none before. */
  programs: Program[];
  /** What a folder can sync with through it (API 4); none before. */
  locations: LocationKind[];
}

/** Ids, block languages and command ids: lower case, digits and dashes. */
const NAME = /^[a-z][a-z0-9-]{0,39}$/;

/** Languages Simplesaurus itself draws or colours; an add-on can't take them. */
export const RESERVED_LANGUAGES = new Set([
  "text", "diff", "bar", "line", "progress", "flow", "state", "sequence", "tree", "layers", "timeline", "drawing",
  "math", "latex", "tex", "markdown", "md",
]);

export class ManifestError extends Error {}

/** A path inside the add-on's folder, written with "/": no "..", not absolute. */
function inside(field: string, p: unknown): string {
  if (typeof p !== "string" || !p.trim()) throw new ManifestError(`${field} is missing`);
  const parts = p.replace(/\\/g, "/").split("/");
  if (/^[a-zA-Z]:/.test(p) || p.startsWith("/") || p.startsWith("\\") || parts.some((s) => s === ".." || s === ""))
    throw new ManifestError(`${field} must be a path inside the add-on's folder`);
  return parts.join("/");
}

function text(field: string, v: unknown, max = 200): string {
  if (typeof v !== "string" || !v.trim()) throw new ManifestError(`${field} is missing`);
  if (v.length > max) throw new ManifestError(`${field} is longer than ${max} characters`);
  return v.trim();
}

function list(field: string, v: unknown): unknown[] {
  if (v === undefined) return [];
  if (!Array.isArray(v)) throw new ManifestError(`${field} must be a list`);
  return v;
}

function obj(field: string, v: unknown): Record<string, unknown> {
  if (typeof v !== "object" || v === null || Array.isArray(v)) throw new ManifestError(`${field} must be an object`);
  return v as Record<string, unknown>;
}

/** The manifest in `json`, checked, for the add-on in the folder `folder`
 *  (whose name must be its id). Throws ManifestError saying what is wrong. */
export function parseManifest(json: string, folder: string): Manifest {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new ManifestError("addon.json isn't JSON");
  }
  const m = obj("addon.json", raw);
  const id = text("id", m.id, 40);
  if (!NAME.test(id)) throw new ManifestError("id must be lower-case letters, digits and dashes, starting with a letter");
  if (id !== folder) throw new ManifestError(`its folder must be called ${id}`);
  const api = m.api;
  if (typeof api !== "number" || !Number.isInteger(api) || api < 1) throw new ManifestError("api must be a whole number from 1");
  if (api > API_VERSION) throw new ManifestError(`it needs a newer Simplesaurus (add-on API ${api}; this one has ${API_VERSION})`);
  const permissions = list("permissions", m.permissions).map((p) => {
    if (typeof p !== "string" || !(p in PERMISSIONS)) throw new ManifestError(`unknown permission: ${String(p)}`);
    return p as Permission;
  });
  // Add-ons written for API 1 could always reach the internet, and were installed on that understanding.
  if (api === 1 && !permissions.includes("network")) permissions.push("network");
  const c = m.contributes === undefined ? {} : obj("contributes", m.contributes);
  const languages = new Set<string>();
  const blocks = list("contributes.blocks", c.blocks).map((b, i) => {
    const o = obj(`contributes.blocks[${i}]`, b);
    const language = text(`contributes.blocks[${i}].language`, o.language, 40);
    if (!NAME.test(language)) throw new ManifestError(`block language ${language} must be lower-case letters, digits and dashes`);
    if (RESERVED_LANGUAGES.has(language)) throw new ManifestError(`block language ${language} is Simplesaurus's own`);
    if (languages.has(language)) throw new ManifestError(`block language ${language} is given twice`);
    languages.add(language);
    return { language, title: text(`contributes.blocks[${i}].title`, o.title, 60), example: typeof o.example === "string" ? o.example : "" };
  });
  const ids = new Set<string>();
  const commands = list("contributes.commands", c.commands).map((x, i) => {
    const o = obj(`contributes.commands[${i}]`, x);
    const cid = text(`contributes.commands[${i}].id`, o.id, 40);
    if (!NAME.test(cid)) throw new ManifestError(`command id ${cid} must be lower-case letters, digits and dashes`);
    if (ids.has(cid)) throw new ManifestError(`command ${cid} is given twice`);
    ids.add(cid);
    const title = text(`contributes.commands[${i}].title`, o.title, 60);
    return { id: cid, title, description: typeof o.description === "string" && o.description.trim() ? o.description.trim() : title };
  });
  const progIds = new Set<string>();
  const programs = list("programs", m.programs).map((x, i): Program => {
    if (api < 3) throw new ManifestError("programs needs add-on API 3");
    const o = obj(`programs[${i}]`, x);
    const pid = text(`programs[${i}].id`, o.id, 40);
    if (!NAME.test(pid)) throw new ManifestError(`program id ${pid} must be lower-case letters, digits and dashes`);
    if (progIds.has(pid)) throw new ManifestError(`program ${pid} is given twice`);
    progIds.add(pid);
    if ((o.file === undefined) === (o.command === undefined)) throw new ManifestError(`program ${pid} needs a file or a command (one of them)`);
    const command = o.command === undefined ? null : text(`programs[${i}].command`, o.command, 60);
    if (command !== null && !/^[A-Za-z0-9][A-Za-z0-9._+-]*$/.test(command)) throw new ManifestError(`program ${pid}: command must be a program's name, not a path`);
    const access = list(`programs[${i}].access`, o.access).map((a) => {
      if (typeof a !== "string" || !(a in ACCESS)) throw new ManifestError(`program ${pid}: unknown access ${String(a)}`);
      return a as Access;
    });
    return {
      id: pid,
      file: o.file === undefined ? null : inside(`programs[${i}].file`, o.file),
      command,
      why: text(`programs[${i}].why`, o.why, 200),
      access: [...new Set(access)],
    };
  });
  const kinds = new Set<string>();
  const locations = list("contributes.locations", c.locations).map((x, i): LocationKind => {
    if (api < 4) throw new ManifestError("contributes.locations needs add-on API 4");
    if (!permissions.includes("location:sync")) throw new ManifestError("contributes.locations needs the permission location:sync");
    const o = obj(`contributes.locations[${i}]`, x);
    const lid = text(`contributes.locations[${i}].id`, o.id, 40);
    if (!NAME.test(lid)) throw new ManifestError(`location id ${lid} must be lower-case letters, digits and dashes`);
    if (kinds.has(lid)) throw new ManifestError(`location ${lid} is given twice`);
    kinds.add(lid);
    const names = new Set<string>();
    const fields = list(`contributes.locations[${i}].fields`, o.fields).map((y, j): LocationField => {
      const at = `contributes.locations[${i}].fields[${j}]`;
      const f = obj(at, y);
      const fid = text(`${at}.id`, f.id, 40);
      if (!NAME.test(fid)) throw new ManifestError(`field id ${fid} must be lower-case letters, digits and dashes`);
      if (names.has(fid)) throw new ManifestError(`field ${fid} is given twice`);
      names.add(fid);
      const said = (k: string) => (typeof f[k] === "string" ? f[k].slice(0, 200) : "");
      return { id: fid, label: text(`${at}.label`, f.label, 60), placeholder: said("placeholder"), help: said("help"), secret: f.secret === true, optional: f.optional === true };
    });
    return { id: lid, title: text(`contributes.locations[${i}].title`, o.title, 40), hint: typeof o.hint === "string" ? o.hint.slice(0, 120) : "", format: typeof o.format === "string" ? o.format : "standard", publish: o.publish === true, fields };
  });
  return {
    programs,
    locations,
    id,
    name: text("name", m.name, 60),
    version: text("version", m.version, 40),
    api,
    main: inside("main", m.main),
    description: typeof m.description === "string" ? m.description.trim() : "",
    permissions: [...new Set(permissions)],
    blocks,
    commands,
    skill: c.skill === undefined ? null : inside("contributes.skill", c.skill),
    panel:
      c.panel === undefined
        ? null
        : (() => {
            const p = obj("contributes.panel", c.panel);
            const page = inside("contributes.panel.page", p.page);
            if (!/\.html?$/i.test(page)) throw new ManifestError("contributes.panel.page must be an .html file");
            return { title: text("contributes.panel.title", p.title, 40), page };
          })(),
  };
}

/** The add-on, of those given, that draws code blocks in `language`. */
export function blockOwner<T extends { manifest: Manifest }>(addons: T[], language: string): T | undefined {
  const lang = language.trim().toLowerCase();
  return addons.find((a) => a.manifest.blocks.some((b) => b.language === lang));
}
