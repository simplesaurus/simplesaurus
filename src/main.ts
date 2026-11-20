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
// All the styles, in this order (ours override the editor's), from the start.
import "@milkdown/crepe/theme/common/style.css";
import "@milkdown/crepe/theme/frame.css";
import "./style.css";
import { invoke } from "@tauri-apps/api/core";
import { loadSettings } from "./settings";
import { renderHome, setNav } from "./home";
import { installWindowFrame } from "./window";
import { installFastPress, nextPaint, placeholder } from "./ui";

/** A step of the launch, for the launch log (src-tauri launch_log.rs);
 *  `last` writes the launch's line. */
const launchStep = (name: string, last = false) => void invoke("launch_mark", { name, last }).catch(() => {});
launchStep("page-code");

const page = document.getElementById("app")!;
installWindowFrame();
installFastPress();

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
    .then(() => renderHome(page))
    .then(nextPaint)
    .then(() => launchStep("home-drawn"))
    .then(app)
    .then((a) => (launchStep("editor-code", true), a.start()));
}
