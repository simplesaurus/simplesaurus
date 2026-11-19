// Start-up. The home page comes first, from a small part of the code; the
// editor and everything around it (app.ts: most of the code) loads once the
// home page is drawn, usually before the first click. A click that needs it
// sooner still changes the screen at once (STYLE.md: Loading).

// First: in a browser that opened a share link, it stands in for the backend.
import { guestToken } from "./guest-shim";
// All the styles, in this order (ours override the editor's), from the start.
import "@milkdown/crepe/theme/common/style.css";
import "@milkdown/crepe/theme/frame.css";
import "./style.css";
import { loadSettings } from "./settings";
import { renderHome, setNav } from "./home";
import { installWindowFrame } from "./window";
import { installFastPress, nextPaint, placeholder } from "./ui";

const page = document.getElementById("app")!;
installWindowFrame();
installFastPress();

let loaded = false;
let loading: Promise<typeof import("./app")> | null = null;
const app = () => (loading ??= import("./app").then((a) => ((loaded = true), a)));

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
  void loadSettings()
    .then(() => renderHome(page))
    .then(nextPaint)
    .then(app)
    .then((a) => a.start());
}
