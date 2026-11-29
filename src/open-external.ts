// Opening a link from a document outside the app: the computer's browser,
// mail or telephone program.

/** Whether `url` is an address to hand to another program: a web page, a
 *  mail address or a telephone number. Anything else a document's author
 *  can put in a link (`javascript:`, `file:`, `data:`) is opened nowhere. */
export function mayOpen(url: string): boolean {
  try {
    return ["http:", "https:", "mailto:", "tel:"].includes(new URL(url).protocol);
  } catch {
    return false;
  }
}

/** Open `url` outside the app. A guest in a browser has no app to ask: a
 *  new tab there. */
export async function openExternal(url: string) {
  if (!mayOpen(url)) return;
  try {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
  } catch {
    window.open(url, "_blank", "noopener");
  }
}
