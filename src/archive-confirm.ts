// Before anything goes to the Internet Archive: the backend checks the link
// from this machine (private address, login, credentials, workspace app,
// share link), then the person confirms with the exact address in view. A
// copy in the archive is public and effectively permanent.

import { el, openOverlay } from "./ui";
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
    let answer: { consent: boolean } | null = null;
    const dialog = el("div", `dialog archive-confirm ${check.verdict}`);
    dialog.setAttribute("role", "dialog");
    const title = { ok: "Archive this page publicly?", confirm: "This link may be private", blocked: "This link can't be archived" }[check.verdict];
    const lead = {
      ok: "The Internet Archive will keep a public copy of this page that anyone can find. It can't easily be removed.",
      confirm: "Anyone with the link can open it, but it's probably not meant to be public. Archiving publishes a copy anyone can find, and it can't easily be removed.",
      blocked: "It doesn't look like a public page, so Simplesaurus won't send it to the Internet Archive.",
    }[check.verdict];
    const foot = el("footer", "dialog-foot");
    const cancel = el("button", "ghost", check.verdict === "blocked" ? "OK" : "Cancel");
    foot.append(el("span", "spacer"), cancel);
    dialog.append(el("h2", undefined, title), el("p", "dialog-help", lead), el("code", "archive-url", url), el("p", "archive-reason", check.reason), foot);
    const close = openOverlay(dialog, { window: { kind: "confirm", about: "archiveLink" }, onClose: () => resolve(answer) });
    cancel.addEventListener("click", close);
    if (check.verdict !== "blocked") {
      const go = el("button", check.verdict === "confirm" ? "primary danger" : "primary", check.verdict === "confirm" ? "Archive publicly anyway" : "Archive publicly");
      go.addEventListener("click", () => {
        answer = { consent: check.verdict === "confirm" };
        close();
      });
      foot.append(go);
    }
    cancel.focus();
  });
}
