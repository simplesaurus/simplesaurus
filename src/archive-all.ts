// Archive every source at once (the citations list's "Archive all
// sources"). One link is archived from its own popup (link-popup.ts), which
// few people find; a document's sources are usually all wanted.
//
// Each address is still checked from this computer first (public-check),
// and only the ones that are plainly public pages go: one that may be
// private, or can't be archived, is left out and named, to be archived by
// itself from its link if it should be. Nothing goes before the person has
// seen the list and said yes: a copy in the archive is public and
// effectively permanent.

import { invoke } from "@tauri-apps/api/core";
import { el, openOverlay } from "./ui";
import type { PublicCheck } from "./archive-confirm";

/** The addresses to archive, of a document's sources: web pages, once
 *  each, without those that have a copy or are one. */
export function archivable(urls: (string | null | undefined)[], archived: (url: string) => string | null): string[] {
  const out = new Set<string>();
  for (const u of urls) if (u && /^https?:\/\//.test(u) && !u.includes("web.archive.org") && !archived(u)) out.add(u);
  return [...out];
}

export interface Checked {
  /** Plainly public: these are archived. */
  ok: string[];
  /** Left out, with why. */
  left: { url: string; reason: string }[];
}

/** Check each address from this computer. `step` is told as each is done;
 *  `stop` ends it early (what's left isn't archived). */
export async function checkAll(urls: string[], step: (done: number) => void, stop: () => boolean): Promise<Checked> {
  const out: Checked = { ok: [], left: [] };
  for (const [i, url] of urls.entries()) {
    if (stop()) break;
    try {
      const c = await invoke<PublicCheck>("check_public", { url });
      if (c.verdict === "ok") out.ok.push(url);
      else out.left.push({ url, reason: c.reason });
    } catch (e) {
      out.left.push({ url, reason: String(e).replace(/^Error:\s*/, "") });
    }
    step(i + 1);
  }
  return out;
}

/** Show what would be archived and what is left out. Resolves true to go ahead. */
export function confirmArchiveAll(c: Checked): Promise<boolean> {
  return new Promise((resolve) => {
    let answer = false;
    const n = c.ok.length;
    const dialog = el("div", "dialog archive-confirm archive-all");
    dialog.setAttribute("role", "dialog");
    const list = (urls: string[]) => {
      const ul = el("ul", "archive-all-list");
      for (const u of urls) ul.append(el("li", undefined, u));
      return ul;
    };
    dialog.append(el("h2", undefined, n ? `Archive ${n === 1 ? "this source" : `these ${n} sources`} publicly?` : "No sources to archive"));
    if (n) dialog.append(el("p", "dialog-help", "The Internet Archive will keep a public copy of each page that anyone can find. They can't easily be removed. Each takes up to a minute; you can keep working."), list(c.ok));
    if (c.left.length) {
      dialog.append(el("p", "archive-reason", `Left out (${c.left.length}): ${n ? "these don't look like public pages" : "none of them looks like a public page"}. To archive one anyway, rest the pointer on its link and choose Archive.`));
      const ul = el("ul", "archive-all-list left");
      for (const l of c.left) {
        const li = el("li", undefined, l.url);
        li.append(el("small", undefined, l.reason));
        ul.append(li);
      }
      dialog.append(ul);
    }
    const foot = el("footer", "dialog-foot");
    const cancel = el("button", "ghost", n ? "Cancel" : "OK");
    foot.append(el("span", "spacer"), cancel);
    if (n) {
      const go = el("button", "primary", n === 1 ? "Archive publicly" : `Archive all ${n} publicly`);
      go.addEventListener("click", () => {
        answer = true;
        close();
      });
      foot.append(go);
    }
    dialog.append(foot);
    const close = openOverlay(dialog, { window: { kind: "confirm", about: "archiveAll" }, onClose: () => resolve(answer) });
    cancel.addEventListener("click", close);
    cancel.focus();
  });
}
