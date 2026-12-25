# Simplesaurus style guide

How the app's interface looks and reads. Check new UI against this before
adding it; if something here is wrong, change this file in the same edit.

The look is quiet and flat, close to Google Docs: white or near-white
surfaces, grey text for anything secondary, one teal for what matters, round
shapes, no borders on controls. The document is the loudest thing on screen.

The colours are the website's, which come from the plesiosaur logo: Deep
Teal `#0f4c5c`, Lagoon `#5fb3b3` and Off-White `#f4f8f7`. Deep Teal is the
accent in light mode and Lagoon in dark mode; Off-White is the background
behind pages and bands. The website is the `site/` folder of the media repository: change a brand colour in both places.

## Colour

Use the tokens at the top of `src/style.css`, never raw colours. Every token
has a dark-mode value, so a token-only rule works in both themes.

| Token | Use |
|---|---|
| `--text` | Body text and labels on buttons that aren't primary. |
| `--muted` | Secondary text, icons, idle toolbar buttons. |
| `--faint` | Hints, disabled text. |
| `--accent` | The primary button, links, selected state, focus rings. Only one primary action per area. |
| `--on-accent` | Text and icons on an `--accent` or `--danger` fill. White in light mode, near-black teal in dark mode (Lagoon is too light for white text). Never hard-code `#fff`. |
| `--accent-soft` | Background of a selected or switched-on control (with `--accent` text). |
| `--surface` / `--surface-2` | Panels, menus, dialogs / tonal buttons and chips. |
| `--hover` | Translucent overlay for hover on anything. |
| `--border` | Dividers, input fields, cards. Not buttons. |
| `--danger` | Destructive actions and errors only. |
| `--suggest`, `--suggest-del`, `--note-bg` | Suggestion and comment marks in the document; `--suggest` also says "good" (Connected, reads like human writing). A soft fill of one is `color-mix(in srgb, var(--suggest) 12%, transparent)`, never the light value written out: that fill doesn't change with the theme. |
| `--logo`, `--lagoon` | The logo (`ICON.logo`): its body and its flippers. The sea theme's plesiosaurs are drawn in them too. |
| `--agent` | An agent editing the open document: its cursor, badge and the highlight on what it just added. |
| `--warning` | Something to look at again, not an error: a sentence that may need a source, a source not cited yet, a source that reads partly like AI writing. |

Accent-coloured text means "selected" or "this is a link". Don't use it to make an
ordinary button stand out.

## Skins

Settings → Appearance → Skin draws the window another way (`src/skins.ts`, a
stylesheet each in `src/skins/`). A skin paints and never lays out: colours,
`--corner`, `box-shadow` and `outline`, never a border, padding, size, weight
or letter spacing, so a screen right in one is right in all
(`node scripts/skin-check.mjs` compares every box). Its own rules take their
colours from tokens, so that a colour scheme works over it. The rest of this
file is the Simplesaurus skin. Write `border-radius: min(8px, var(--corner))`,
not `8px`.

## Buttons

Five kinds. Pick one; don't invent a sixth.

| Kind | Class | Looks | When |
|---|---|---|---|
| Primary | `primary` | Accent fill, white text, pill | The main action of a dialog or panel: Save, Insert, **+ New**. At most one per area. |
| Secondary | `secondary` | Grey (`--surface-2`) fill, `--text` text, pill, no border | Other actions that need to look like buttons: Check all sources for AI, Check for uncited claims, Choose a file…, Replace. |
| Text | `text-button` | Accent text, no fill until hover | Inline actions in a line of text or a list row: Restore, Edit as text, a link to Settings. |
| Ghost | `ghost` | `--muted` text, no fill until hover | Cancel, Not now, Pause, Delete in a list. Quiet ways out. |
| Icon | `icon-button`, `source-icon`, `tool-button` | `--muted` icon, round hover | Toolbars, panel close ✕, the corner buttons. |

Rules:

- **No outlined buttons.** No `border` on a button. (The old `.outline`
  class, accent text in a grey border, was removed for this reason.)
  A button that is a card or a tab (a template's thumbnail, a document's
  card, a folder tab, an export style) keeps its `--border` edge: that is
  the card's or the tab's, which would vanish on a white page without it.
- **Shape:** pills, `border-radius: 18px` (14px at 28px height). Rows of list
  actions and the find bar's small square toggles may use 6px.
- **Hover:** add `--hover` on top; for filled buttons use
  `box-shadow: inset 0 0 0 100vmax var(--hover)` so the fill darkens
  instead of being replaced.
- **On / pressed:** `--accent-soft` fill with `--accent` text, plus
  `aria-pressed` or `aria-current`.
- **Pressed:** buttons act when pressed, not when let go
  (`installFastPress` in ui.ts, for every button outside the editor), and
  shrink a little while held down (style.css), so a click always shows at
  once. Something draggable keeps acting on click (a press may be the start
  of a drag): give it a head start on hover instead (see Loading).
- **Busy:** an action that takes a while shows on its button: make the
  button with `iconButton`/`toolButton`, or wire it with `onPress`, and
  return the action's promise. The button dims and ignores clicks until
  it's done (`aria-busy`).
- **Disabled:** `--faint` text and no hover. A primary button's fill turns grey
  (`--surface-2`) too, so it doesn't look ready to press.
- **Danger:** `primary danger` for a confirm-to-delete button, `danger-text`
  for a text button. Never a red outline.
- **Destructive actions ask once** (a dialog or a confirm step) unless
  undoable.
- **Corner buttons** (files, attachments, citations): the icon only, no fill,
  border or shadow, no count.
- **Sizes:** 14px text in dialogs and settings; 13px in side panels and bars,
  with `padding: 5px 14px`.

## Type

- **Fonts ship with the app** (Inter for the UI; Arimo and Source Serif 4
  for documents; `@fontsource-variable` packages, imported in main.ts), so
  they're the same on every computer and nothing is looked up among the
  computer's own fonts: in WebKitGTK each font named but not installed
  slowed the first frame. So each list is the shipped font, then only a
  generic family (`sans-serif`, `serif`) for characters it hasn't got. A
  new font: ship it too.
- **Interface fonts:** lay out for Inter. The others in Settings → Appearance →
  Interface font (`src/ui-fonts.ts`) are scaled so that the interface's words
  take no more room than in Inter. After changing the list, run
  `node scripts/ui-fonts.mjs`, then `node scripts/ui-font-check.mjs`. A font
  under the OFL with a Reserved Font Name is shipped as its maker's own
  file, unchanged, with its licence (`src/fonts/`).
- **UI:** `--font-ui` (Inter), 14px. Panels 13–13.5px, captions 12–12.5px.
- **Section labels in panels:** 12px, uppercase, `letter-spacing: 0.04em`,
  `--muted`.
- **Document fonts** (`--font-doc`, `--font-serif`, `--font-sans`) are for the
  page only, never for UI. The editor's text is in `--font-doc` at
  `--doc-size`, which Settings → Appearance → Document font sets
  (`src/doc-fonts.ts`, at their own widths, each sized so its small letters
  stand as tall as Arimo's at 15px). After changing the list, run
  `node scripts/ui-fonts.mjs`.
- Weight 500 for buttons and selected items. Never bold UI text for emphasis.

## Surfaces

| Thing | Radius | Shadow | Notes |
|---|---|---|---|
| Menu | 8px | `--shadow-pop` | Items full width, 8px 18px padding, `--hover` on hover. |
| Dialog | 10px | `--shadow-pop` | Over `.dialog-overlay`; actions bottom right, primary last; ghost Cancel. |
| Floating card (join request, hand-cite card, find bar) | 10–12px | `--shadow-pop` | |
| Bottom bar (claims) | pill | `--shadow-pop` | Short label plus text buttons. |
| Side panel | none | none | Divided from the page by `--border`; header = title + muted subtitle, then actions, ✕ at the far right. |
| Toast | 6px | `--shadow-pop` | Dark in both themes, bottom left, one sentence. |
| Card in settings | 10px | none | `1px solid var(--border)`. |

**Scrolling:** a panel, list, dialog or menu that scrolls just sets
`overflow: auto`. The shared `::-webkit-scrollbar` rule (style.css, under
base) gives every scroller a thin scrollbar in `--scrollbar` that takes its
own room beside the content, so it never covers text (WebKitGTK and macOS
otherwise draw it over the right edge). Don't set `scrollbar-width` or
`scrollbar-color` on it: either turns the shared rule off (WebKitGTK then
draws an overlay scrollbar that hides until the pointer comes near). The
one exception: a row that hides its scrollbar on purpose (`.doc-bar`,
`.folder-row`, whose scrollbar would sit between the tabs and their line,
and the formatting bar at phone width).
A scroller whose width the page's layout hangs on (`.home-scroll`,
`.editor-root`) uses `overflow-y: scroll`, so its scrollbar's room is
always there and the page doesn't shift when the content stops scrolling;
`scrollbar-gutter` reserves nothing in WebKitGTK. A bar that scrolls
sideways (tabs, a toolbar, a strip of cards) goes in `SIDE_BARS` in ui.ts:
over it the wheel scrolls the bar and never the page, even at its end.
Tables and code in a document are not bars: the page keeps scrolling there.

## The sea theme

Settings → Appearance → Sea theme (`src/sea.ts`, `src/sea.css`) is the one
place the app is allowed to be loud, and only when asked: at Off, the
default, none of its code or styles is loaded and everything above holds.
Its rules:

- Decorations go in the `.sea` layer, which takes no clicks and is hidden
  from screen readers. Nothing in a document is moved or resized, and the
  page stays `--page`: the water's colour is behind it (`--canvas`).
- A level has everything the level below has (`SCENES` in sea.ts;
  `tests/sea.test.ts` checks it).
- Until the last level nothing is drawn over a document: the layer is
  cut away where the open document's page is and over each thumbnail on
  the home page (`COVERS`, `clipAround`). The last
  level is meant to be too much, and covers it.
- Only `transform`, `translate`, `rotate` and `opacity` are animated, and
  with reduced motion nothing moves at all. It keeps moving while a
  document is typed in: some typing speed at the higher levels was chosen
  over a sea that holds still.
- Its colours are tokens in sea.css (`--sea-water`, `--sea-ink`), with
  dark values, mixed from the brand's colours.

A setting that is an amount, like this one, is a slider (`.sea-slider`):
the browser's own range input in `--accent`, with the name of the step it
is on under it.

## Progress and state

- Long work shows progress where it was started: a thin bar plus
  "Checking 3 of 7…". Never announce a result before the work has finished.
- Status chips (AI check result, "Not cited") are small `--surface-2` or
  `--accent-soft` pills, 11.5–12px.
- Errors say what happened and what to do, in one line, with a text button
  to fix it when there is one ("Download it in Settings → Local AI").

## Loading

Assume whatever is loading is huge and slow to come
([PHILOSOPHY.md](PHILOSOPHY.md)).

- A click changes the screen at once: the new screen's frame (bars,
  buttons, panels) appears straight away, and grey placeholder bars
  (`placeholder()` in `ui.ts`) stand where its content is still coming.
  Never leave a click with no visible answer while work runs.
- Work that holds the window up (opening a long document) starts after
  `await nextPaint()`, so the change that started it is drawn first.
- Placeholders pulse gently, and not at all with reduced motion.
- **Make it ahead where the pointer says what's next.** `whenPointerRests`
  (ui.ts) runs a cheap "prepare" when the pointer rests on something for
  80 ms or presses it: a document card makes that document's screen
  (`prepare` in app.ts), a Settings button the Settings window. Only what
  takes a few milliseconds to make: never the document itself, which would
  hold the window up while the pointer passes.
- **The frame, then the content.** A panel or dialog goes on screen as the
  button is pressed, with placeholder lines; what it shows (versions, an
  attachment, a section of Settings) is fetched or made after that frame is
  drawn. Nothing that can wait goes before the first frame: not a call to
  the backend, not taking the old screen down (going home shows the home
  page as last drawn, then closes the editor).

## Words

- Sentence case everywhere: "Check all sources for AI", not "Check All Sources For AI".
- Buttons are verbs: Cite, Open, Remove, Check for uncited claims. While running, a
  button names how to stop: "Stop checking claims".
- Plain, short, no jargon: "sentences that may need a source", not "uncited
  claim detections". Name the setting's real path: Settings → Local AI.
- Tooltips (`title`) explain what a button does in one sentence.
- No exclamation marks, no "Oops", no emoji in UI text.
- The app is **Simplesaurus**. No other name appears anywhere.

## Checking a change

- Look at it in light and dark (`data-theme` on `:root`).
- Look at it at phone width (`max-width: 600px` rules).
- Look at it in WebKitGTK as well as Chromium: the app runs on WebKitGTK.
- Keyboard: every control reachable by Tab, with the 2px `--accent` focus
  ring. A dialog made with `openOverlay` keeps Tab inside it and
  gives focus back when it closes; a menu made with `showMenu` takes the
  arrow keys. Use them, not the browser's own `confirm` or `prompt`
  (`confirm` and `ask` in ui.ts).
- Names: every control says what it is to a screen reader. A button whose
  text is a symbol (✕, ⋮, +), a switch, and a field with only a
  placeholder each need an `aria-label` (`iconButton` sets one; a
  Settings row names its control by its title).
- Motion: anything that slides or scrolls smoothly has a rule under
  `prefers-reduced-motion` (style.css) or uses `scrolling()` (ui.ts).
- `npm test` checks what can be counted in `style.css` (`tests/style-rules.test.ts`):
  the two dark blocks the same, and no token used that isn't defined.
