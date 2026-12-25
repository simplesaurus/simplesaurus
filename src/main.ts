// Start-up. The home page comes first, from a small part of the code; the
// editor and everything around it (app.ts: most of the code) loads once the
// home page is drawn, usually before the first click. A click that needs it
// sooner still changes the screen at once (STYLE.md: Loading).

// First: in a browser that opened a share link, it stands in for the backend.
import { guestToken } from "./guest-shim";
// The fonts, shipped with the app (STYLE.md: Type): the same on every
// computer, and nothing to look for among the computer's own fonts, which
// in WebKitGTK made the first frame of a launch take up to a second.
import "@fontsource-variable/inter/wght.css";
import "@fontsource-variable/arimo/wght.css";
import "@fontsource-variable/arimo/wght-italic.css";
import "@fontsource-variable/source-serif-4/wght.css";
import "@fontsource-variable/source-serif-4/wght-italic.css";
// All the styles, in this order (ours override the editor's), from the start:
// Crepe's common/style.css without latex.css (KaTeX's styles and fonts load
// with KaTeX, for a document with maths: maths-render.ts) and without the
// features the app leaves off (crepe.ts).
import "@milkdown/crepe/theme/common/prosemirror.css";
import "@milkdown/crepe/theme/common/reset.css";
import "@milkdown/crepe/theme/common/block-edit.css";
import "@milkdown/crepe/theme/common/code-mirror.css";
import "@milkdown/crepe/theme/common/cursor.css";
import "@milkdown/crepe/theme/common/link-tooltip.css";
import "@milkdown/crepe/theme/common/list-item.css";
import "@milkdown/crepe/theme/common/placeholder.css";
import "@milkdown/crepe/theme/common/table.css";
import "@milkdown/crepe/theme/common/top-bar.css";
import "@milkdown/crepe/theme/common/diff.css";
import "@milkdown/crepe/theme/frame.css";
import "./ui-fonts.css";
import "./doc-fonts.css";
import "./style.css";
import "./skins/workbench.css";
import { invoke } from "@tauri-apps/api/core";
import { loadSettings, openSettings, watchJoinLinks } from "./settings";
import { announcer } from "./a11y/announce";
import { watchRegions } from "./a11y/regions";
import { watchReading } from "./a11y/read-aloud";
import { watchUnnamed } from "./a11y/names";
import { renderHome, setNav } from "./home";
import { startCalendar } from "./calendar";
import { installWindowFrame } from "./window";
import { installFastPress, installSideScroll, nextPaint, placeholder } from "./ui";
import { watchForFreezes } from "./freeze-log";
import { startDevPanel } from "./dev-panel";
import { guardLinks } from "./link-guard";
import { watchFinger } from "./finger";
import { watchTouchKeyboard } from "./touch-keyboard";

/** A step of the launch, for the launch log (src-tauri launch_log.rs);
 *  `last` writes the launch's line. */
const launchStep = (name: string, last = false) => void invoke("launch_mark", { name, last }).catch(() => {});
launchStep("page-code");
// In builds made on this computer: freezes logged to freeze.log.
// Before anything else listens for a press (link-guard.ts).
guardLinks();
if (!guestToken) void watchForFreezes();
if (!guestToken) startDevPanel();
// A session being recorded (scripts/slow-pc.sh): everything done, timed.
if (!guestToken)
  void invoke<boolean>("record_watch").then(
    (on) => void (on && import("./record").then((r) => r.record())),
    () => {},
  );

const page = document.getElementById("app")!;
installWindowFrame();
installFastPress();
installSideScroll();
if (!guestToken) watchTouchKeyboard();
watchFinger();

/** The interface's and documents' fonts loaded (files in the app, so a
 *  moment), for the first frame to be drawn with them; at most 300 ms. */
const fontsReady = () =>
  Promise.race([
    Promise.all(['500 1em "Inter Variable"', '1em "Arimo Variable"'].map((f) => document.fonts.load(f))).catch(() => {}),
    new Promise((done) => setTimeout(done, 300)),
  ]);

let loaded = false;
let loading: Promise<typeof import("./app")> | null = null;
/** The editor's code a step at a time, with a pause after each in which a
 *  press waiting meanwhile is answered: a browser compiles and runs each
 *  step's code in one go, and all of it at once held the window up for a
 *  third of a second after launch (longer on a slow computer). The steps
 *  name only the app's own dependencies; the last is the app. */
const EDITOR_STEPS = [
  () => import("@milkdown/kit/prose/view"),
  () => import("@milkdown/kit/core"),
  // Crepe's heaviest parts first, through its own entry points: code blocks
  // (CodeMirror) and maths (KaTeX); then the rest of Crepe.
  () => import("@milkdown/crepe/feature/code-mirror"),
  () => import("@milkdown/crepe/feature/latex"),
  () => import("@milkdown/crepe"),
  () => import("yjs"),
];
const app = () =>
  (loading ??= (async () => {
    for (const step of EDITOR_STEPS) {
      await step();
      await new Promise((done) => setTimeout(done));
    }
    const a = await import("./app");
    loaded = true;
    return a;
  })());

// A guest: the app (share.ts) shows the way in.
if (guestToken) void app();
else {
  // Until the app is in (it takes these over): a document's page with
  // placeholder lines at once, then the document.
  const waiting = () => {
    if (!loaded) page.replaceChildren(placeholder("doc-placeholder", [55, 100, 96, 98, 64]));
  };
  setNav({
    open: (id) => (waiting(), app().then((a) => a.openEditor(id))),
    guide: () => (waiting(), app().then((a) => a.openGuide())),
    home: () => renderHome(page),
  });
  void Promise.all([loadSettings(), fontsReady()])
    .then(() => launchStep("settings-fonts"))
    .then(() => renderHome(page, () => launchStep("docs-listed")))
    .then(nextPaint)
    .then(() => launchStep("home-drawn"))
    .then(app)
    .then((a) => (launchStep("editor-code", true), a.start()))
    // For a screen reader and the keyboard: the announcer's regions, and F6 between the parts of the window.
    .then(() => (announcer(), watchRegions(), watchReading(), watchUnnamed()))
    // An invitation link that opened the app: Settings → Organisation, with it filled in.
    .then(() => watchJoinLinks())
    // Once launching is over: just updated? (What's new) A newer version?
    // (at most once a day) And Claude Code's diagram skill, kept up to date
    // while it's on.
    .then(() =>
      setTimeout(() => {
        void Promise.all([import("./updates"), import("./whats-new")]).then(async ([u, w]) => {
          const s = await u.updateStatus().catch(() => null);
          if (s) w.noticeAfterUpdate(s.version, () => void openSettings("whats-new"));
          await u.checkAfterLaunch();
        });
        void invoke("keep_diagram_skill").catch(() => {});
        void invoke("keep_addon_skills").catch(() => {});
        startCalendar();
      }, 4000),
    );
}
