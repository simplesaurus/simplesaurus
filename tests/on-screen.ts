// For tests that draw a window, a menu or a panel: the layout put on the
// screen that has a place for it (src/layout/step.ts decides what may open
// where), by events, so whatever an earlier test left drawn goes first.
import { layoutNow, send } from "../src/layout-driver";
import { docId, settingsSection } from "../src/layout/kinds";

/** The home page, with nothing on top. */
export function onHome() {
  for (let n = layoutNow().windows.length; n > 0; n--) send({ kind: "closeWindow" });
  send({ kind: "back", tab: { kind: "all" } });
  send({ kind: "showDocuments" });
}

/** A library document on screen, with nothing on top and no panels. */
export function onDocument(id = "notes.md") {
  onHome();
  send({ kind: "openDocument", doc: docId(id), place: "library" });
}

/** The Settings window open over the home page. */
export function inSettings(section = "help") {
  onHome();
  send({ kind: "openWindow", which: { kind: "settings", section: settingsSection(section) } });
}
