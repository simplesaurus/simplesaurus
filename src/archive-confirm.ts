// Before anything goes to the Internet Archive: the backend checks the link
// from this machine (private address, login, credentials, workspace app,
// share link), then the person confirms with the exact address in view. A
// copy in the archive is public and effectively permanent.

import { invoke } from "@tauri-apps/api/core";

export interface PublicCheck {
  verdict: "ok" | "confirm" | "blocked";
  reason: string;
}

/** Resolves to `null` if not to archive, or to whether a share-link
 *  confirmation was given (passed on to the backend as consent). */
export async function confirmArchive(url: string): Promise<{ consent: boolean } | null> {
  const check = await invoke<PublicCheck>("check_public", { url });
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "dialog-overlay";
    const dialog = document.createElement("div");
    dialog.className = `dialog archive-confirm ${check.verdict}`;
    dialog.setAttribute("role", "dialog");
    const title = { ok: "Archive this page publicly?", confirm: "This link may be private", blocked: "This link can't be archived" }[check.verdict];
    const lead = {
      ok: "The Internet Archive will keep a public copy of this page that anyone can find. It can't easily be removed.",
      confirm: "Anyone with the link can open it, but it's probably not meant to be public. Archiving publishes a copy anyone can find, and it can't easily be removed.",
      blocked: "It doesn't look like a public page, so Simplesaurus won't send it to the Internet Archive.",
    }[check.verdict];
    const h2 = document.createElement("h2");
    h2.textContent = title;
    const p = document.createElement("p");
    p.className = "dialog-help";
    p.textContent = lead;
    const addr = document.createElement("code");
    addr.className = "archive-url";
    addr.textContent = url;
    const why = document.createElement("p");
    why.className = "archive-reason";
    why.textContent = check.reason;
    const foot = document.createElement("footer");
    foot.className = "dialog-foot";
    const spacer = document.createElement("span");
    spacer.className = "spacer";
    const cancel = document.createElement("button");
    cancel.className = "ghost";
    cancel.textContent = check.verdict === "blocked" ? "OK" : "Cancel";
    foot.append(spacer, cancel);
    let go: HTMLButtonElement | null = null;
    if (check.verdict !== "blocked") {
      go = document.createElement("button");
      go.className = check.verdict === "confirm" ? "primary danger" : "primary";
      go.textContent = check.verdict === "confirm" ? "Archive publicly anyway" : "Archive publicly";
      foot.append(go);
    }
    dialog.append(h2, p, addr, why, foot);
    overlay.append(dialog);
    const done = (v: { consent: boolean } | null) => {
      overlay.remove();
      resolve(v);
    };
    cancel.addEventListener("click", () => done(null));
    go?.addEventListener("click", () => done({ consent: check.verdict === "confirm" }));
    overlay.addEventListener("mousedown", (e) => e.target === overlay && done(null));
    overlay.addEventListener("keydown", (e) => e.key === "Escape" && done(null));
    document.body.append(overlay);
    cancel.focus();
  });
}
