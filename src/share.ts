// Sharing an open document on the local network: the host's Share dialog,
// letting people in by their join code, the people in the document, and the guest's join screen.
// The wire is in collab.ts; the server in src-tauri/src/share.rs.

import { invoke } from "@tauri-apps/api/core";
import type { Node } from "@milkdown/kit/prose/model";
import { prosemirrorToYDoc } from "y-prosemirror";
import * as Y from "yjs";
import { ShareConnection, colourFor, type Control, type Person, type Role } from "./collab";
import { settings, update } from "./settings";

type Links = { address?: string; port?: number; host: string; view: string; suggest: string; edit: string; host_socket?: string; kept?: boolean };

// Kept documents (shared through a server, kept open while their owner is
// away): the text as the owner left it, so changes made to the file while
// away can be merged with everyone else's on return. In this app's storage.
const KEPT_KEY = "simplesaurus-kept";
function keptAll(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(KEPT_KEY) ?? "{}");
  } catch {
    return {};
  }
}
/** The text a kept document had when its owner last left it. */
export const keptBaseline = (id: string): string | undefined => keptAll()[id];
export function setKept(id: string, text: string | null) {
  const all = keptAll();
  if (text === null) delete all[id];
  else all[id] = text;
  try {
    localStorage.setItem(KEPT_KEY, JSON.stringify(all));
  } catch {
    /* no storage */
  }
}

/** Sharing through a sharing server (Settings), rather than this network. */
export const viaServer = () => !!(settings.serverUrl && settings.serverKey);

const ROLE_NAME: Record<Role, string> = { host: "Host", edit: "Can edit", suggest: "Can suggest", view: "Can view" };
const ROLE_VERB: Record<Role, string> = { host: "host", edit: "edit", suggest: "suggest edits", view: "view" };

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";

/** Round badges for the people in a document (in the document bar). */
export function avatars(people: { name: string; colour: string; title?: string }[]): HTMLElement {
  const box = el("div", "share-avatars");
  for (const p of people) {
    const a = el("span", "share-avatar", initials(p.name));
    a.style.background = p.colour;
    a.title = p.title ?? p.name;
    box.append(a);
  }
  return box;
}

/** The people (by Yjs awareness) currently in the document, other than me. */
export function presentPeople(conn: ShareConnection): { name: string; colour: string; title: string }[] {
  const out: { name: string; colour: string; title: string }[] = [];
  conn.awareness.getStates().forEach((s, client) => {
    if (client === conn.doc.clientID || !s.user) return;
    out.push({ name: s.user.name, colour: s.user.color, title: `${s.user.name} · ${ROLE_NAME[(s.user.role as Role) ?? "edit"]}` });
  });
  return out;
}

// ------------------------------------------------------------------ host

export class HostShare {
  people: Person[] = [];
  /** Links whose guests need the host to enter their code. */
  verify: Record<"edit" | "suggest" | "view", boolean> = { edit: true, suggest: true, view: false };
  private listeners = new Set<() => void>();
  private admitting = new Map<string, (r: { ok: boolean; name?: string; role?: Role }) => void>();

  private constructor(
    readonly id: string,
    readonly links: Links,
    readonly conn: ShareConnection,
    readonly server = false,
  ) {}

  /** Kept open on the server while this app is away. */
  get kept() {
    return !!this.links.kept;
  }

  /** Start sharing the document `id`, whose current content is `doc`;
   *  `keep`: keep it open on the server when this app leaves. */
  static async start(id: string, title: string, doc: Node, keep = false): Promise<HostShare> {
    // Through the sharing server: links that work from any network.
    // Otherwise a server on this computer, for this network.
    const server = viaServer();
    const links = await invoke<Links>(server ? "server_share_open" : "share_start", { id, title, keep: server && keep });
    let share: HostShare | null = null;
    const ydoc = prosemirrorToYDoc(doc, "prosemirror");
    const name = settings.shareName || "Host";
    const socket = links.host_socket ?? `ws://127.0.0.1:${links.port}/s/${links.host}/ws`;
    const conn = new ShareConnection(`${socket}?name=${encodeURIComponent(name)}`, (c) => share?.control(c), ydoc);
    conn.awareness.setLocalStateField("user", { name, color: colourFor(ydoc.clientID), role: "host" });
    conn.markSynced();
    share = new HostShare(id, links, conn, server);
    conn.awareness.on("change", () => share!.changed());
    return share;
  }

  /** Back to a document kept open on the server: its document comes from
   *  the server (with everyone's changes since); `fallback` seeds it if the
   *  server has none. */
  static async rejoin(id: string, title: string, fallback: Node): Promise<HostShare> {
    const links = await invoke<Links>("server_share_open", { id, title, keep: true });
    let share: HostShare | null = null;
    const name = settings.shareName || "Host";
    const conn = new ShareConnection(`${links.host_socket}?name=${encodeURIComponent(name)}`, (c) => share?.control(c));
    conn.awareness.setLocalStateField("user", { name, color: colourFor(conn.doc.clientID), role: "host" });
    const synced = await Promise.race([conn.whenSynced().then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 4000))]);
    if (!synced) {
      // The server has nothing yet: start from this computer's copy.
      Y.applyUpdate(conn.doc, Y.encodeStateAsUpdate(prosemirrorToYDoc(fallback, "prosemirror")));
      conn.markSynced();
    }
    share = new HostShare(id, links, conn, true);
    conn.awareness.on("change", () => share!.changed());
    return share;
  }

  /** Leave a kept document: it stays open on the server for the others. */
  leave() {
    this.conn.close();
  }

  onChange(f: () => void) {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  }

  private changed() {
    for (const f of this.listeners) f();
  }

  /** Let in the person waiting with this code (they tell you it). */
  admit(code: string): Promise<{ ok: boolean; name?: string; role?: Role }> {
    return new Promise((resolve) => {
      this.admitting.set(code, resolve);
      this.conn.sendControl({ type: "admit", code });
      setTimeout(() => this.admitting.get(code) === resolve && (this.admitting.delete(code), resolve({ ok: false })), 4000);
    });
  }

  /** Whether a link's guests need a code; turning it off lets in anyone waiting on it. */
  setVerify(role: "edit" | "suggest" | "view", on: boolean) {
    this.verify[role] = on;
    this.conn.sendControl({ type: "verify", role, on });
  }

  remove(id: number) {
    this.conn.sendControl({ type: "remove", id });
  }

  async stop() {
    this.conn.close();
    await invoke(this.server ? "server_share_close" : "share_stop", { id: this.id }).catch(() => {});
  }

  private control(c: Control) {
    if (c.type === "admit-result") {
      const done = this.admitting.get(c.code);
      this.admitting.delete(c.code);
      done?.(c);
    }
    if (c.type === "peers") {
      this.people = c.people;
      this.changed();
    }
  }
}

/** The Share dialog: links to copy, who's in, and Stop sharing. */
export function openShareDialog(opts: {
  title: string;
  current: HostShare | null;
  start: (keep: boolean) => Promise<HostShare>;
  stop: () => Promise<boolean | void>;
}) {
  document.querySelector(".share-dialog-overlay")?.remove();
  const overlay = el("div", "dialog-overlay share-dialog-overlay");
  const dialog = el("div", "dialog share-dialog");
  overlay.append(dialog);
  const close = () => {
    unsubscribe?.();
    overlay.remove();
    document.removeEventListener("keydown", onKey);
  };
  const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
  document.addEventListener("keydown", onKey);
  overlay.addEventListener("mousedown", (e) => e.target === overlay && close());
  let unsubscribe: (() => void) | null = null;

  const draw = (share: HostShare | null) => {
    dialog.replaceChildren();
    dialog.append(el("h2", undefined, `Share “${opts.title}”`));
    if (!share) {
      dialog.append(
        el("p", "share-lead", "People on the same network as you can open this document in their browser while you have it open here. Each link gives its own access. With “Code” on, someone who opens that link gets a two-digit code; when they tell you it, enter it here to let them in."),
      );
      const nameRow = el("label", "share-name");
      nameRow.append(el("span", undefined, "Your name, as others see it"));
      const name = el("input");
      name.value = settings.shareName;
      name.placeholder = "Host";
      name.addEventListener("change", () => void update({ shareName: name.value.trim() }));
      nameRow.append(name);
      // Through a server, the document can stay open after this app closes.
      const keepRow = el("label", "share-keep");
      const keep = el("input");
      keep.type = "checkbox";
      keepRow.append(keep, el("span", undefined, "Keep it open when I close it: people can keep working, and the document is kept on the server until you stop sharing."));
      keepRow.hidden = !viaServer();
      const start = el("button", "primary", "Start sharing");
      start.addEventListener("click", async () => {
        start.disabled = true;
        start.textContent = "Starting…";
        await update({ shareName: name.value.trim() });
        try {
          draw(await opts.start(keep.checked));
        } catch (e) {
          start.disabled = false;
          start.textContent = "Start sharing";
          dialog.append(el("p", "share-error", String(e)));
        }
      });
      const actions = el("div", "dialog-actions");
      const cancel = el("button", undefined, "Cancel");
      cancel.addEventListener("click", close);
      actions.append(cancel, start);
      dialog.append(nameRow, keepRow, actions);
      return;
    }
    for (const role of ["edit", "suggest", "view"] as const) {
      const row = el("div", "share-link");
      const label = el("div", "share-link-label");
      label.append(el("strong", undefined, ROLE_NAME[role]), el("span", undefined, role === "edit" ? "Change the document directly" : role === "suggest" ? "Edits become suggestions you accept or reject" : "Read and follow along"));
      const url = el("input", "share-link-url");
      url.readOnly = true;
      url.value = share.links[role];
      url.addEventListener("focus", () => url.select());
      const copy = el("button", undefined, "Copy");
      copy.addEventListener("click", async () => {
        await navigator.clipboard.writeText(share.links[role]);
        copy.textContent = "Copied";
        setTimeout(() => (copy.textContent = "Copy"), 1500);
      });
      // Verification for this link: guests need their code entered.
      const verify = el("label", "share-verify");
      const box = el("input");
      box.type = "checkbox";
      box.checked = share.verify[role];
      box.addEventListener("change", () => share.setVerify(role, box.checked));
      verify.title = "People who open this link need you to enter their code";
      verify.append(box, "Code");
      row.append(label, url, verify, copy);
      dialog.append(row);
    }
    // Letting people in: they tell you the code their browser shows.
    const admit = el("div", "share-admit");
    const code = el("input", "share-code");
    code.inputMode = "numeric";
    code.maxLength = 2;
    code.placeholder = "00";
    code.setAttribute("aria-label", "Join code");
    const letIn = el("button", "primary", "Let in");
    const result = el("span", "share-admit-result");
    const tryCode = async () => {
      const c = code.value.replace(/\D/g, "");
      if (c.length !== 2) return code.focus();
      letIn.disabled = true;
      const r = await share.admit(c);
      letIn.disabled = false;
      result.className = `share-admit-result ${r.ok ? "ok" : "bad"}`;
      result.textContent = r.ok ? `${r.name} is in (${ROLE_NAME[r.role ?? "edit"].toLowerCase()})` : `No one is waiting with ${c}`;
      code.value = "";
      code.focus();
    };
    code.addEventListener("input", () => {
      code.value = code.value.replace(/\D/g, "").slice(0, 2);
      result.textContent = "";
    });
    code.addEventListener("keydown", (e) => e.key === "Enter" && void tryCode());
    letIn.addEventListener("click", () => void tryCode());
    const admitLabel = el("div", "share-link-label");
    admitLabel.append(el("strong", undefined, "Let someone in"), el("span", undefined, "The code they see after opening a link"));
    admit.append(admitLabel, code, letIn, result);
    dialog.append(admit);
    setTimeout(() => code.focus());
    dialog.append(el("p", "share-note", share.server ? `Links work from any network, through ${settings.serverUrl.replace(/^https?:\/\//, "")}. Links with “Code” on need you to enter each person's code; with it off, anyone who has the link gets in. Sharing stops when you close this document.` : `Links with “Code” on need you to enter each person's code; with it off, anyone on your network who has the link gets in. The connection isn't encrypted, so share on networks you trust. Sharing stops when you close this document.`));
    const people = el("div", "share-people");
    const drawPeople = () => {
      people.replaceChildren(el("h3", undefined, "People"));
      const list = share.people;
      if (!list.length) people.append(el("p", "share-empty", "No one has joined yet."));
      for (const p of list) {
        const row = el("div", "share-person");
        row.append(avatars([{ name: p.name, colour: colourFor(p.id * 7) }]), el("span", "share-person-name", p.name), el("span", "share-person-role", ROLE_NAME[p.role]));
        const rm = el("button", undefined, "Remove");
        rm.addEventListener("click", () => share.remove(p.id));
        row.append(rm);
        people.append(row);
      }
    };
    drawPeople();
    unsubscribe?.();
    unsubscribe = share.onChange(drawPeople);
    const actions = el("div", "dialog-actions");
    const stop = el("button", "danger", "Stop sharing");
    stop.addEventListener("click", async () => {
      // false: the host changed their mind (people are still in).
      if ((await opts.stop()) !== false) close();
    });
    const done = el("button", "primary", "Done");
    done.addEventListener("click", close);
    actions.append(stop, done);
    dialog.append(people, actions);
  };
  draw(opts.current);
  document.body.append(overlay);
}

// ----------------------------------------------------------------- guest

export type GuestSession = { conn: ShareConnection; role: Exclude<Role, "host">; title: string };

const NAME_KEY = "simplesaurus-guest-name";
/** A guest's pass back into a kept document, by link. */
const passKey = (token: string) => `simplesaurus-pass-${token}`;

/** The guest's first screen: name, wait for the host, then the document. */
export function joinScreen(app: HTMLElement, token: string, open: (s: GuestSession) => Promise<void>, ended: (why: string) => void) {
  const page = el("div", "join-page");
  const card = el("div", "join-card");
  page.append(card);
  app.replaceChildren(page);
  const message = (title: string, text: string) => {
    card.replaceChildren(el("h1", undefined, title), el("p", undefined, text));
  };

  void fetch(`/s/${token}/info`)
    .then((r) => (r.ok ? r.json() : Promise.reject()))
    .then((info: { title: string; role: Exclude<Role, "host"> }) => {
      document.title = `${info.title} · Simplesaurus`;
      card.replaceChildren();
      card.append(el("div", "join-brand", "Simplesaurus"), el("h1", undefined, info.title), el("p", "join-role", `You've been invited to ${ROLE_VERB[info.role]}.`));
      const label = el("label", "join-name");
      label.append(el("span", undefined, "Your name"));
      const name = el("input");
      try {
        name.value = localStorage.getItem(NAME_KEY) ?? "";
      } catch {
        /* no storage */
      }
      name.placeholder = "So others know who's here";
      label.append(name);
      const join = el("button", "primary", "Join");
      const go = () => {
        const n = name.value.trim();
        if (!n) return name.focus();
        try {
          localStorage.setItem(NAME_KEY, n);
        } catch {
          /* no storage */
        }
        message("Connecting…", "");
        const proto = location.protocol === "https:" ? "wss:" : "ws:";
        let opened = false;
        let pass = "";
        try {
          pass = localStorage.getItem(passKey(token)) ?? "";
        } catch {
          /* no storage */
        }
        const conn = new ShareConnection(`${proto}//${location.host}/s/${token}/ws?name=${encodeURIComponent(n)}${pass ? `&pass=${pass}` : ""}`, (c) => {
          if (c.type === "admitted" && !opened) {
            opened = true;
            // What the lookups through the host need: proof of being let in.
            (window as unknown as { __simplesaurusSession?: string }).__simplesaurusSession = c.session;
            // In a kept document: come back later without a new code.
            try {
              if (c.pass) localStorage.setItem(passKey(token), c.pass);
            } catch {
              /* no storage */
            }
            conn.awareness.setLocalStateField("user", { name: n, color: colourFor(conn.doc.clientID), role: c.role });
            void conn.whenSynced().then(() => open({ conn, role: c.role as GuestSession["role"], title: c.title }));
          }
          if (c.type === "waiting") {
            card.replaceChildren(
              el("div", "join-brand", "Simplesaurus"),
              el("h1", undefined, "Your code"),
              el("div", "join-code", c.code),
              el("p", undefined, "Tell the person sharing this document your code. You'll be let in when they enter it; this page opens the document by itself."),
              el("div", "join-spinner"),
            );
          }
          if (c.type === "removed") ended("The host removed you from this document.");
          if (c.type === "full") message("This document is full", "Too many people are in it right now. Try again later.");
          if (c.type === "ended") {
            if (opened) ended("The host stopped sharing this document.");
            else message("This document isn't shared any more", "Ask the host for a new link.");
          }
        });
      };
      join.addEventListener("click", go);
      name.addEventListener("keydown", (e) => e.key === "Enter" && go());
      card.append(label, join);
      name.focus();
    })
    .catch(() => message("This link doesn't work any more", "The document isn't being shared. Ask the host for a new link."));
}

/** Before something that ends sharing while people are in the document:
 *  "Sam and Kim are still here…". Resolves true to go ahead. */
export function confirmEndSharing(people: Person[], action: string): Promise<boolean> {
  return new Promise((resolve) => {
    const overlay = el("div", "dialog-overlay share-dialog-overlay");
    const dialog = el("div", "dialog share-dialog share-confirm");
    dialog.setAttribute("role", "alertdialog");
    const names = people.map((p) => p.name);
    const who =
      names.length === 1 ? names[0] : names.length === 2 ? `${names[0]} and ${names[1]}` : `${names.slice(0, 2).join(", ")} and ${names.length - 2} other${names.length > 3 ? "s" : ""}`;
    const list = el("div", "share-confirm-people");
    list.append(avatars(people.slice(0, 6).map((p) => ({ name: p.name, colour: colourFor(p.id * 7), title: `${p.name} · ${ROLE_NAME[p.role]}` }))));
    const done = (go: boolean) => {
      overlay.remove();
      document.removeEventListener("keydown", onKey, true);
      resolve(go);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        done(false);
      }
    };
    document.addEventListener("keydown", onKey, true);
    overlay.addEventListener("mousedown", (e) => e.target === overlay && done(false));
    const keep = el("button", "primary", "Keep sharing");
    const end = el("button", "danger", "Stop sharing");
    keep.addEventListener("click", () => done(false));
    end.addEventListener("click", () => done(true));
    const actions = el("div", "dialog-actions");
    actions.append(end, keep);
    dialog.append(
      el("h2", undefined, `${who} ${names.length === 1 ? "is" : "are"} still in this document`),
      list,
      el("p", "share-lead", `${action === "stop sharing" ? "If you stop sharing," : `If you ${action}, sharing stops and`} ${names.length === 1 ? "they" : "everyone"} will be disconnected. Their changes so far are saved.`),
      actions,
    );
    overlay.append(dialog);
    document.body.append(overlay);
    keep.focus();
  });
}
