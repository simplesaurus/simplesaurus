// The one place the app speaks to a screen reader about something that
// happened: a message shown for a moment, a save that failed, where a jump
// landed. Two regions that are always in the page and empty until used
// (a region added already filled is often not read), one for news that
// can wait its turn and one for what must be heard now.

let regions: { polite: HTMLElement; now: HTMLElement } | null = null;

function make(live: "polite" | "assertive"): HTMLElement {
  const r = document.createElement("div");
  r.className = "sr-only";
  r.setAttribute("aria-live", live);
  r.setAttribute("aria-atomic", "true");
  r.setAttribute("role", live === "polite" ? "status" : "alert");
  document.body.append(r);
  return r;
}

/** Put the regions in the page (when the app starts, so they are there
 *  before the first thing is said). */
export function announcer() {
  if (typeof document === "undefined") return null;
  if (!regions?.polite.isConnected) regions = { polite: make("polite"), now: make("assertive") };
  return regions;
}

let pending: ReturnType<typeof setTimeout> | undefined;

/** Say `text`. `now`: over whatever is being read (a failure, a warning). */
export function announce(text: string, now = false) {
  const r = announcer();
  if (!r || !text) return;
  const region = now ? r.now : r.polite;
  // Emptied first, so the same words said twice are read twice.
  region.textContent = "";
  clearTimeout(pending);
  pending = setTimeout(() => (region.textContent = text), 40);
}

/** What was last said (for tests). */
export const lastSaid = () => regions?.now.textContent || regions?.polite.textContent || "";
