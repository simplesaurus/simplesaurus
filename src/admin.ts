// Administering the Simplesaurus Server (Settings → Organisation →
// Administer), for its admins: how the server is, its organisations, their
// members and roles, each member's access keys (labelled, switched on or
// off), and the documents open live. A server admin sees
// everything; an organisation admin, their own organisation. It shows names,
// sizes and dates, never documents or their titles (server/src/admin.rs).

import { invoke } from "@tauri-apps/api/core";
import { confirm, el, errorText, onPress, openOverlay, placeholder, showMenu, toast } from "./ui";

type Role = "edit" | "suggest" | "view";

interface Overview {
  version: string;
  uptime: number;
  server_admin: boolean;
  data_bytes: number;
  free_bytes: number | null;
  organisations: number;
  members: number;
  live_documents: number;
  people_live: number;
  warnings: string[];
}

interface Org {
  id: string;
  name: string;
  members: number;
  folder_bytes: number;
  last_change: number;
}

/** One of a member's access keys: never the key itself. */
interface Key {
  id: string;
  label: string;
  enabled: boolean;
  created: number;
  last_used: number;
}

interface Member {
  name: string;
  org: string;
  organisation: string;
  role: Role;
  org_admin: boolean;
  server_admin: boolean;
  last_seen: number;
  library_bytes: number;
  library_last_sync: number;
  /** Absent from servers before keys had labels. */
  keys?: Key[];
}

interface Live {
  id: string;
  kind: "organisation" | "link";
  organisation: string;
  member: string;
  people: number;
}

const ask = <T,>(method: string, path: string, body?: unknown) => invoke<T>("server_admin", { method, path: `/api/admin/${path}`, body });

const ROLES: [Role, string][] = [
  ["edit", "Can edit"],
  ["suggest", "Can suggest"],
  ["view", "Can view"],
];

/** 1.2 GB, 340 MB, 12 KB. */
export function bytes(n: number): string {
  const units = ["bytes", "KB", "MB", "GB", "TB"];
  let i = 0;
  while (n >= 1000 && i < units.length - 1) {
    n /= 1000;
    i++;
  }
  return i === 0 ? `${n} bytes` : `${n < 10 ? n.toFixed(1) : Math.round(n)} ${units[i]}`;
}

/** "Never", "Just now", "5 minutes ago", "3 days ago", "12 Mar". `secs`: since 1970. */
export function ago(secs: number, now = Date.now()): string {
  if (!secs) return "Never";
  const m = Math.round((now / 1000 - secs) / 60);
  if (m < 1) return "Just now";
  if (m < 60) return `${m} minute${m === 1 ? "" : "s"} ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? "" : "s"} ago`;
  const d = Math.round(h / 24);
  if (d < 14) return `${d} day${d === 1 ? "" : "s"} ago`;
  return new Date(secs * 1000).toLocaleDateString(undefined, { day: "numeric", month: "short", year: d > 300 ? "numeric" : undefined });
}

/** "3 days", "5 hours", for how long the server has been up. */
function uptime(secs: number): string {
  const d = Math.floor(secs / 86400);
  const h = Math.floor(secs / 3600);
  return d ? `${d} day${d === 1 ? "" : "s"}` : h ? `${h} hour${h === 1 ? "" : "s"}` : `${Math.max(1, Math.floor(secs / 60))} minutes`;
}

/** "Admin key", "Laptop, Phone", "2 keys, 1 off": a member's keys at a glance. */
export function keysSummary(keys: { label: string; enabled: boolean }[]): string {
  if (!keys.length) return "No keys";
  const off = keys.filter((k) => !k.enabled).length;
  if (keys.length <= 2) return keys.map((k) => (k.enabled ? k.label : `${k.label} (off)`)).join(", ");
  return `${keys.length} keys${off ? `, ${off} off` : ""}`;
}

/** A new access key, shown once, with Copy. */
async function showKey(name: string, key: string, label?: string) {
  const dialog = el("div", "dialog confirm-dialog admin-key-dialog");
  const code = el("code", "admin-key", key);
  const copy = el("button", "secondary", "Copy");
  onPress(copy, async () => {
    await navigator.clipboard.writeText(key);
    copy.textContent = "Copied";
  });
  const done = el("button", "primary", "Done");
  const actions = el("div", "dialog-actions");
  actions.append(copy, done);
  dialog.append(
    el("h2", undefined, label ? `${name}'s key “${label}”` : `${name}'s access key`),
    el("p", undefined, "Give it to them privately. They enter it in Settings → Organisation, with this server's address. It's shown only now: if it's lost, make a new one."),
    code,
    actions,
  );
  const close = openOverlay(dialog, { window: { kind: "memberKey" }, modal: true });
  onPress(done, () => close());
}

/** The admin screen. */
export async function openAdmin() {
  const dialog = el("div", "dialog admin-dialog");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-label", "Server administration");
  const head = el("div", "admin-head");
  const closeBtn = el("button", "ghost", "Close");
  head.append(el("h2", undefined, "Server administration"), closeBtn);
  const tabs = el("nav", "admin-tabs");
  const pane = el("div", "admin-pane");
  dialog.append(head, tabs, pane);
  const close = openOverlay(dialog, { window: { kind: "admin" } });
  onPress(closeBtn, () => close());

  let overview: Overview | null = null;
  const sections: [string, () => Promise<HTMLElement>][] = [
    ["Overview", overviewPane],
    ["Members", membersPane],
    ["Organisations", orgsPane],
    ["Live documents", livePane],
  ];
  const show = async (i: number) => {
    tabs.querySelectorAll("button").forEach((b, j) => b.setAttribute("aria-current", String(i === j)));
    pane.replaceChildren(placeholder("admin-placeholder", [40, 100, 90, 95, 60]));
    try {
      const content = await sections[i][1]();
      if (tabs.querySelector(`button[aria-current="true"]`) === tabs.children[i]) pane.replaceChildren(content);
    } catch (e) {
      pane.replaceChildren(el("p", "admin-error", `Couldn't reach the server: ${errorText(e)}`));
    }
  };
  const redraw = () => void show([...tabs.children].findIndex((b) => b.getAttribute("aria-current") === "true"));
  sections.forEach(([name], i) => {
    const b = el("button", "admin-tab", name);
    onPress(b, () => show(i));
    tabs.append(b);
  });
  void show(0);

  // ------------------------------------------------------------ overview

  async function overviewPane(): Promise<HTMLElement> {
    overview = await ask<Overview>("GET", "overview");
    const o = overview;
    // Organisations are a server admin's to see and add.
    (tabs.children[2] as HTMLElement).hidden = !o.server_admin;
    const box = el("div", "admin-overview");
    for (const w of o.warnings) box.append(el("p", "admin-warning", w));
    const grid = el("dl", "admin-stats");
    const stat = (label: string, value: string) => grid.append(el("dt", undefined, label), el("dd", undefined, value));
    stat("Version", o.version);
    stat("Running for", uptime(o.uptime));
    stat("Data stored", bytes(o.data_bytes));
    stat("Free space", o.free_bytes === null ? "Unknown" : bytes(o.free_bytes));
    if (o.server_admin) stat("Organisations", String(o.organisations));
    stat("Members", String(o.members));
    stat("Open live", o.live_documents ? `${o.live_documents} document${o.live_documents === 1 ? "" : "s"}, ${o.people_live} ${o.people_live === 1 ? "person" : "people"}` : "None");
    box.append(grid, el("p", "admin-note", "Back up the server's data folder regularly: it holds every organisation's documents and every member's library."));
    return box;
  }

  // ------------------------------------------------------------- members

  async function membersPane(): Promise<HTMLElement> {
    const [members, orgs] = await Promise.all([ask<Member[]>("GET", "members"), ask<Org[]>("GET", "orgs")]);
    const serverAdmin = overview?.server_admin ?? false;
    const box = el("div", "admin-members");

    // Add a member: their name, organisation (server admins), role.
    const form = el("form", "admin-add");
    const name = el("input");
    name.placeholder = "Name";
    name.setAttribute("aria-label", "New member's name");
    name.required = true;
    const org = el("select");
    org.setAttribute("aria-label", "Organisation");
    for (const o of orgs) org.append(new Option(o.name, o.id));
    org.hidden = orgs.length < 2;
    const role = el("select");
    role.setAttribute("aria-label", "Role");
    for (const [r, label] of ROLES) role.append(new Option(label, r));
    const label = el("input");
    label.placeholder = "Key label (optional)";
    label.setAttribute("aria-label", "Their first key's label");
    const add = el("button", "primary", "Add member");
    add.type = "submit";
    form.append(name, org, role, label, add);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      void (async () => {
        try {
          const r = await ask<{ key: string }>("POST", "members", { name: name.value.trim(), org: org.value, role: role.value, label: label.value.trim() || undefined });
          await showKey(name.value.trim(), r.key, label.value.trim() || "Key 1");
          redraw();
        } catch (err) {
          toast(errorText(err));
        }
      })();
    });

    const table = el("table", "admin-table");
    const head = el("tr");
    for (const t of ["Name", ...(orgs.length > 1 ? ["Organisation"] : []), "Role", "Keys", "Last seen", "Own library", ""]) head.append(el("th", undefined, t));
    table.append(head);
    for (const m of members) {
      const tr = el("tr");
      const who = el("td");
      who.append(el("span", undefined, m.name));
      if (m.server_admin) who.append(el("span", "admin-badge", "Server admin"));
      else if (m.org_admin) who.append(el("span", "admin-badge", "Admin"));
      tr.append(who);
      if (orgs.length > 1) tr.append(el("td", undefined, m.organisation));
      const roleCell = el("td");
      const pick = el("select");
      pick.setAttribute("aria-label", `${m.name}'s role`);
      for (const [r, label] of ROLES) pick.append(new Option(label, r));
      pick.value = m.role;
      pick.addEventListener("change", () => void ask("PATCH", `members/${encodeURIComponent(m.name)}`, { role: pick.value }).then(() => toast(`${m.name}: ${pick.selectedOptions[0].text.toLowerCase()}`), (e) => toast(errorText(e))));
      roleCell.append(pick);
      const keysCell = el("td");
      const keysBtn = el("button", "text-button", m.keys ? keysSummary(m.keys) : "Keys…");
      keysBtn.title = `${m.name}'s access keys`;
      keysBtn.setAttribute("aria-expanded", "false");
      onPress(keysBtn, () => toggleKeys(m.name, tr, keysBtn));
      keysCell.append(keysBtn);
      tr.append(roleCell, keysCell, el("td", undefined, ago(m.last_seen)), el("td", undefined, m.library_bytes ? `${bytes(m.library_bytes)} · synced ${ago(m.library_last_sync).toLowerCase()}` : "Not backed up here"));
      const actions = el("td", "admin-row-actions");
      const more = el("button", "icon-button", "⋯");
      more.title = `More for ${m.name}`;
      more.setAttribute("aria-label", more.title);
      onPress(more, () =>
        showMenu({ kind: "member" }, more, [
          { label: "Keys…", run: () => toggleKeys(m.name, tr, keysBtn) },
          { label: m.org_admin ? "Stop being an admin" : "Make an admin of the organisation", disabled: m.server_admin && !serverAdmin, run: () => void ask("PATCH", `members/${encodeURIComponent(m.name)}`, { org_admin: !m.org_admin }).then(redraw, (e) => toast(errorText(e))) },
          ...(serverAdmin ? [{ label: m.server_admin ? "Stop being a server admin" : "Make a server admin", run: () => void ask("PATCH", `members/${encodeURIComponent(m.name)}`, { server_admin: !m.server_admin }).then(redraw, (e) => toast(errorText(e))) }] : []),
          "sep",
          {
            label: "Remove…",
            danger: true,
            run: () =>
              void (async () => {
                if (!(await confirm({ title: `Remove ${m.name}?`, body: ["Their key stops working. The organisation's documents stay; their own library's backup stays on the server until removed from its data folder."], ok: "Remove", cls: "danger", about: "removeMember" }))) return;
                await ask("DELETE", `members/${encodeURIComponent(m.name)}`).then(redraw, (e) => toast(errorText(e)));
              })(),
          },
        ]),
      );
      actions.append(more);
      tr.append(actions);
      table.append(tr);
    }
    box.append(form, table);
    return box;
  }

  // ----------------------------------------------------------------- keys

  /** A member's keys, in a row under theirs (the administration already
   *  sits over Settings: a window more would be one too many): each key's
   *  label (edited in place), a switch, when it was last used, Remove; and
   *  Add key. A switch flips at the press, and flips back if the server
   *  says no. Pressing the member's keys again folds the row away. */
  function toggleKeys(member: string, row: HTMLTableRowElement, button: HTMLElement) {
    const open = row.nextElementSibling?.classList.contains("admin-keys-row");
    if (open) {
      row.nextElementSibling!.remove();
      button.setAttribute("aria-expanded", "false");
      return;
    }
    button.setAttribute("aria-expanded", "true");
    const keysRow = el("tr", "admin-keys-row");
    const cell = el("td");
    cell.colSpan = row.children.length;
    keysRow.append(cell);
    row.after(keysRow);
    const list = el("div", "admin-keys");
    list.append(placeholder("admin-placeholder", [80, 70]));
    const form = el("form", "admin-add");
    const label = el("input");
    label.placeholder = "New key's label: Laptop, Phone…";
    label.setAttribute("aria-label", `A label for ${member}'s new key`);
    const add = el("button", "secondary", "Add key");
    add.type = "submit";
    form.append(label, add);
    cell.append(el("p", "admin-note", `${member}'s keys. A key switched off stops working until it's switched on again. Label each one so you know whose it is and where it's used.`), list, form);
    const path = `members/${encodeURIComponent(member)}`;

    const draw = async () => {
      const all = await ask<Member[]>("GET", "members");
      const keys = all.find((m) => m.name === member)?.keys ?? [];
      const table = el("table", "admin-table");
      const head = el("tr");
      for (const t of ["Key", "On", "Made", "Last used", ""]) head.append(el("th", undefined, t));
      table.append(head);
      for (const k of keys) {
        const tr = el("tr");
        const sw = el("label", "switch");
        sw.innerHTML = `<input type="checkbox"><span></span>`;
        const box = sw.querySelector("input")!;
        box.checked = k.enabled;
        box.setAttribute("aria-label", `“${k.label}” switched on`);
        box.addEventListener("change", () => {
          const on = box.checked;
          void ask("PATCH", `${path}/keys/${k.id}`, { enabled: on }).then(
            () => toast(`${member}'s key “${k.label}” is ${on ? "on" : "off"}`),
            (e) => {
              box.checked = !on;
              toast(errorText(e));
            },
          );
        });
        const onCell = el("td");
        onCell.append(sw);
        // The label: edited where it is (Enter or leaving the field saves it).
        const name = el("input", "admin-key-label");
        name.value = k.label;
        name.setAttribute("aria-label", `Label of the key “${k.label}”`);
        name.addEventListener("keydown", (e) => {
          if (e.key === "Enter") name.blur();
          if (e.key === "Escape") {
            name.value = k.label;
            name.blur();
          }
        });
        name.addEventListener("change", () => {
          const to = name.value.trim();
          if (!to || to === k.label) return void (name.value = k.label);
          void ask("PATCH", `${path}/keys/${k.id}`, { label: to }).then(
            () => (k.label = to),
            (e) => {
              name.value = k.label;
              toast(errorText(e));
            },
          );
        });
        const nameCell = el("td");
        nameCell.append(name);
        const remove = el("button", "ghost", "Remove");
        remove.title = `Remove the key “${k.label}”`;
        onPress(remove, async () => {
          if (!(await confirm({ title: `Remove ${member}'s key “${k.label}”?`, body: ["It stops working for good. To stop it for a while, switch it off instead."], ok: "Remove", cls: "danger", about: "removeKey" }))) return;
          await ask("DELETE", `${path}/keys/${k.id}`).then(draw, (e) => toast(errorText(e)));
        });
        const removeCell = el("td", "admin-row-actions");
        removeCell.append(remove);
        tr.append(nameCell, onCell, el("td", undefined, ago(k.created)), el("td", undefined, ago(k.last_used)), removeCell);
        table.append(tr);
      }
      list.replaceChildren(keys.length ? table : el("p", "admin-note", "No keys: add one so they can connect."));
    };
    draw().catch((e) => list.replaceChildren(el("p", "admin-error", `Couldn't reach the server: ${errorText(e)}`)));

    form.addEventListener("submit", (e) => {
      e.preventDefault();
      void (async () => {
        try {
          const r = await ask<{ key: string; label: string }>("POST", `${path}/keys`, { label: label.value.trim() || undefined });
          label.value = "";
          await showKey(member, r.key, r.label);
          await draw();
          button.textContent = keysSummary((await ask<Member[]>("GET", "members")).find((m) => m.name === member)?.keys ?? []);
        } catch (err) {
          toast(errorText(err));
        }
      })();
    });
  }

  // ------------------------------------------------------- organisations

  async function orgsPane(): Promise<HTMLElement> {
    const orgs = await ask<Org[]>("GET", "orgs");
    const box = el("div", "admin-orgs");
    const form = el("form", "admin-add");
    const name = el("input");
    name.placeholder = "Organisation's name";
    name.setAttribute("aria-label", "New organisation's name");
    name.required = true;
    const add = el("button", "primary", "Add organisation");
    add.type = "submit";
    form.append(name, add);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      void ask("POST", "orgs", { name: name.value.trim() }).then(
        () => {
          toast(`Added ${name.value.trim()}. Add its first member in Members, and make them its admin.`);
          redraw();
        },
        (err) => toast(errorText(err)),
      );
    });
    const table = el("table", "admin-table");
    const head = el("tr");
    for (const t of ["Organisation", "Members", "Shared folder", "Last change"]) head.append(el("th", undefined, t));
    table.append(head);
    for (const o of orgs) {
      const tr = el("tr");
      tr.append(el("td", undefined, o.name), el("td", undefined, String(o.members)), el("td", undefined, o.folder_bytes ? bytes(o.folder_bytes) : "Empty"), el("td", undefined, ago(o.last_change)));
      table.append(tr);
    }
    box.append(form, table);
    return box;
  }

  // ---------------------------------------------------------------- live

  async function livePane(): Promise<HTMLElement> {
    const rooms = await ask<Live[]>("GET", "live");
    const box = el("div", "admin-live");
    if (!rooms.length) {
      box.append(el("p", "admin-note", "No documents are open live right now."));
      return box;
    }
    box.append(el("p", "admin-note", "Documents being edited together right now. Their titles aren't shown: admins don't see what's in them."));
    const table = el("table", "admin-table");
    const head = el("tr");
    for (const t of ["Organisation", "What", "People", ""]) head.append(el("th", undefined, t));
    table.append(head);
    for (const r of rooms) {
      const tr = el("tr");
      const end = el("button", "ghost", "Close");
      onPress(end, async () => {
        if (!(await confirm({ title: "Close this document for everyone?", body: ["The people in it are told it closed; their copies keep everything they wrote."], ok: "Close it", about: "closeForEveryone" }))) return;
        await ask("DELETE", `live/${r.id}`).then(redraw, (e) => toast(errorText(e)));
      });
      const action = el("td");
      action.append(end);
      tr.append(el("td", undefined, r.organisation), el("td", undefined, r.kind === "organisation" ? "A document in the shared folder" : `Shared by ${r.member} with a link`), el("td", undefined, String(r.people)), action);
      table.append(tr);
    }
    box.append(table);
    return box;
  }
}
