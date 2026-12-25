// The sea theme (Settings → Appearance → Sea theme): the plesiosaur's sea
// around the documents, from none (0: the app as it always was) to far too
// much (5). settings.ts loads this file and its styles (sea.css) only once
// the level is above 0, so at 0 none of it is in the window.
//
// The decorations are in one layer over the window that takes no clicks
// (.sea, on <body>: above the app, under dialogs and menus), each moved by
// a CSS animation of its transform or opacity alone. Nothing in a document
// is moved or resized, so pages break where they did. SCENES says what each
// level has; a level has at least what the one below it has. Until the
// last level documents are left clear (COVERS): the layer is cut away
// where the open document's page is, and over the home page's thumbnails.
//
// It keeps moving while a document is typed in, and at the last level each
// key lets bubbles go. That costs typing some speed where the computer
// draws without a graphics card (measured 2026-12-04: about a third slower
// at the top level in Chromium drawn that way), which was chosen over a
// sea that holds still: the setting is off unless asked for.

import "./sea.css";

export type Kind = "bubbles" | "weeds" | "coral" | "rays" | "schools" | "plesiosaurs" | "ammonites" | "jellyfish" | "crabs" | "anglers" | "giants";
export type Scene = Record<Kind, number>;

const NONE: Scene = { bubbles: 0, weeds: 0, coral: 0, rays: 0, schools: 0, plesiosaurs: 0, ammonites: 0, jellyfish: 0, crabs: 0, anglers: 0, giants: 0 };

/** How many of each decoration a level has (index: the level). */
export const SCENES: Scene[] = [
  NONE,
  { ...NONE, bubbles: 6, weeds: 4 },
  { ...NONE, bubbles: 12, weeds: 8, coral: 2, rays: 3, schools: 1 },
  { ...NONE, bubbles: 18, weeds: 10, coral: 3, rays: 4, schools: 2, plesiosaurs: 1, ammonites: 2 },
  { ...NONE, bubbles: 28, weeds: 18, coral: 4, rays: 5, schools: 3, plesiosaurs: 2, ammonites: 3, jellyfish: 3 },
  { bubbles: 48, weeds: 30, coral: 6, rays: 6, schools: 6, plesiosaurs: 4, ammonites: 6, jellyfish: 6, crabs: 2, anglers: 1, giants: 1 },
];

/** The level from which: a press lets bubbles go, typing does, seaweed
 *  grows right across the bottom, the depth is shown, a plesiosaur follows
 *  the pointer, and the sea is drawn over the open document. Below COVERS
 *  the document is left clear: the sea is beside it, never on it. */
const POPS = 3;
const TYPING = 5;
const WIDE = 4;
const GAUGE = 4;
const FOLLOWER = 5;
const COVERS = 5;

/** A part of the window the sea isn't drawn in (px from the layer's corner). */
export interface Hole {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The layer's clip-path with `holes` cut out of it ("" for none): the
 *  whole layer one way round, each hole the other. */
export function clipAround(holes: Hole[]): string {
  if (!holes.length) return "";
  const px = (n: number) => `${Math.round(n)}px`;
  const cut = holes.map((h) => `${px(h.left)} ${px(h.top)}, ${px(h.left)} ${px(h.bottom)}, ${px(h.right)} ${px(h.bottom)}, ${px(h.right)} ${px(h.top)}, ${px(h.left)} ${px(h.top)}, 0 0`);
  return `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${cut.join(", ")})`;
}

const svg = (box: string, body: string) => `<svg viewBox="${box}" aria-hidden="true">${body}</svg>`;

/** A shell's spiral, from its middle outwards. */
const spiral = (() => {
  let d = "";
  for (let i = 0; i <= 60; i++) {
    const t = (i / 60) * Math.PI * 5.5;
    const r = 1.5 + t * 0.95;
    d += `${i ? "L" : "M"}${(20 + r * Math.cos(t)).toFixed(1)} ${(20 + r * Math.sin(t)).toFixed(1)}`;
  }
  return d;
})();

// The drawings, each facing right. `currentColor` is the layer's ink
// (sea.css); the logo's two colours are the plesiosaur's, as in the logo.
const ART = {
  weed: svg("0 0 24 100", `<path d="M12 100C4 84 20 72 12 56C4 40 20 28 12 6C18 28 26 42 16 58C8 72 22 86 14 100Z" fill="currentColor"/>`),
  coral: svg("0 0 60 60", `<path d="M30 60V34M30 46C22 42 18 34 18 22M30 40C38 36 44 28 44 16M18 30C12 28 10 22 10 14M44 26C50 24 52 20 52 12M30 34C30 26 28 18 30 6" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round"/>`),
  fish: svg("0 0 32 16", `<path d="M8 8L0 2L2 8L0 14ZM7 8C12 1 24 1 30 8C24 15 12 15 7 8Z" fill="currentColor"/>`),
  plesiosaur: svg(
    "0 0 244 108",
    `<path class="sea-flipper far" d="M150 66C162 80 164 94 154 102C146 92 140 80 138 68Z"/><path class="sea-flipper far" d="M100 72C108 86 108 98 98 104C92 94 88 84 86 74Z"/>` +
      `<path class="sea-body" d="M18 62C40 52 60 44 95 42C120 40 140 42 152 46C172 44 192 36 208 22C212 16 222 12 232 14C241 16 241 24 232 26C226 28 220 28 216 32C200 50 178 60 158 66C140 76 110 80 88 76C62 74 40 68 18 62Z"/>` +
      `<path class="sea-flipper" d="M140 68C150 84 150 98 138 104C132 92 128 80 126 70Z"/><path class="sea-flipper" d="M92 72C98 86 96 98 84 102C80 92 78 82 78 74Z"/><circle class="sea-eye" cx="229" cy="19" r="1.7"/>`,
  ),
  ammonite: svg("0 0 40 40", `<circle cx="20" cy="20" r="18.5" fill="currentColor" opacity="0.35"/><path d="${spiral}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>`),
  jellyfish: svg(
    "0 0 40 60",
    `<path d="M4 22C4 4 36 4 36 22C30 27 10 27 4 22Z" fill="currentColor"/><path class="sea-tentacles" d="M10 25C8 34 14 40 10 52M17 26C15 36 21 42 17 57M24 26C26 36 20 42 24 57M31 25C33 34 27 40 31 52" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>`,
  ),
  crab: svg(
    "0 0 48 32",
    `<path d="M14 15L8 10M34 15L40 10M14 21L5 25M15 24L8 30M34 21L43 25M33 24L40 30M20 12V6M28 12V6" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><ellipse cx="24" cy="19" rx="12" ry="8" fill="currentColor"/><circle cx="7" cy="8" r="4.5" fill="currentColor"/><circle cx="41" cy="8" r="4.5" fill="currentColor"/><circle cx="20" cy="5" r="1.8" fill="currentColor"/><circle cx="28" cy="5" r="1.8" fill="currentColor"/>`,
  ),
  angler: svg(
    "0 0 70 46",
    `<path d="M10 24L0 14L3 24L0 34ZM8 24C8 10 30 6 46 12C58 16 62 24 58 30C52 40 24 42 8 24Z" fill="currentColor"/><path d="M44 12C48 0 60 0 62 8" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><circle class="sea-lure" cx="62" cy="10" r="4"/><circle class="sea-eye" cx="45" cy="21" r="2.6"/><path class="sea-eye" d="M44 30l3-4 3 4 3-4 3 4Z"/>`,
  ),
};

/** Numbers from 0 up to 1 that are the same every time for a seed: a level
 *  always looks the same, and a test can count on it. */
function numbers(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A decoration: its class, its drawing, and the numbers its animation
 *  reads (sea.css), as custom properties on the element itself. */
function thing(cls: string, art: string, vars: Record<string, string>): HTMLElement {
  const e = document.createElement("span");
  e.className = cls;
  e.innerHTML = art;
  for (const [k, v] of Object.entries(vars)) e.style.setProperty(`--${k}`, v);
  return e;
}

/** Something that swims across the window: now and then, at this height,
 *  to the left when `back`. The first of a kind sets off as it is made, so
 *  moving the slider shows what the level added; the rest are spread out. */
function crossing(cls: string, art: string, at: number, rand: () => number, vars: Record<string, string>, seconds: [number, number]): HTMLElement {
  const dur = seconds[0] + rand() * (seconds[1] - seconds[0]);
  const back = rand() < 0.5;
  return thing(`sea-cross ${cls}${back ? " sea-back" : ""}`, `<span class="sea-bob">${art}</span>`, { ...vars, dur: `${dur.toFixed(1)}s`, delay: at === 0 ? `${(-dur * 0.04).toFixed(1)}s` : `${(-rand() * dur).toFixed(1)}s` });
}

/** The decorations of a level. */
export function scene(level: number): HTMLElement[] {
  const has = SCENES[level] ?? NONE;
  const rand = numbers(level * 7919);
  const between = (lo: number, hi: number) => lo + rand() * (hi - lo);
  // Beside the page, where a document's text isn't: the outer sixths.
  const beside = () => (rand() < 0.5 ? between(0, 14) : between(86, 100));
  const pct = (n: number) => `${n.toFixed(1)}%`;
  const px = (n: number) => `${Math.round(n)}px`;
  const out: HTMLElement[] = [];
  const add = (n: number, make: (i: number) => HTMLElement) => {
    for (let i = 0; i < n; i++) out.push(make(i));
  };

  add(has.rays, () => thing("sea-ray", "", { x: pct(between(5, 90)), w: px(between(70, 190)), tilt: `${between(10, 22).toFixed(1)}deg`, dur: `${between(7, 13).toFixed(1)}s`, delay: `${(-rand() * 10).toFixed(1)}s` }));
  add(has.giants, (i) => crossing("sea-plesiosaur sea-giant", ART.plesiosaur, i, rand, { y: pct(between(8, 30)), w: "88vw" }, [70, 90]));
  add(has.weeds, (i) => {
    const x = level >= WIDE && i % 3 ? between(0, 100) : beside();
    // Shorter under the page than beside it.
    const tall = x < 16 || x > 84 ? between(60, 110) + level * 8 : between(26, 56);
    return thing(`sea-weed${i % 2 ? " lagoon" : ""}`, ART.weed, { x: pct(x), h: px(tall), dur: `${between(3.5, 7).toFixed(1)}s`, delay: `${(-rand() * 7).toFixed(1)}s` });
  });
  add(has.coral, (i) => thing(`sea-coral${i % 2 ? "" : " lagoon"}`, ART.coral, { x: pct(beside()), h: px(between(34, 62)) }));
  add(has.ammonites, () => thing("sea-ammonite", ART.ammonite, { x: pct(between(2, 92)), y: pct(between(12, 80)), w: px(between(24, 44)), dur: `${between(26, 48).toFixed(1)}s`, delay: `${(-rand() * 40).toFixed(1)}s` }));
  add(has.jellyfish, () => thing("sea-jellyfish", ART.jellyfish, { x: pct(beside() * 0.9 + rand() * 6), w: px(between(34, 60)), dur: `${between(34, 60).toFixed(1)}s`, delay: `${(-rand() * 60).toFixed(1)}s`, sway: px(between(-60, 60)) }));
  add(has.schools, (i) => {
    const fish = Array.from({ length: 3 + Math.floor(rand() * 4) }, () => `<span class="sea-fish" style="--dx:${px(between(0, 90))};--dy:${px(between(0, 46))};--delay:${(-rand() * 2).toFixed(1)}s">${ART.fish}</span>`).join("");
    return crossing("sea-school", fish, i, rand, { y: pct(between(10, 82)), w: "120px", size: px(between(14, 24)) }, [34, 60]);
  });
  add(has.plesiosaurs, (i) => crossing("sea-plesiosaur", ART.plesiosaur, i, rand, { y: pct(between(12, 70)), w: px(between(150, 280)) }, [48, 80]));
  add(has.anglers, (i) => crossing("sea-angler", ART.angler, i, rand, { y: pct(between(70, 84)), w: "92px" }, [60, 80]));
  add(has.crabs, (i) => thing(`sea-crab${i % 2 ? " sea-back" : ""}`, ART.crab, { x: pct(i % 2 ? between(52, 70) : between(6, 24)), dur: `${between(9, 15).toFixed(1)}s` }));
  add(has.bubbles, () => {
    const dur = between(9, 20);
    return thing("sea-bubble", "", { x: pct(level < 2 ? beside() : between(0, 100)), size: px(between(4, 14)), dur: `${dur.toFixed(1)}s`, delay: `${(-rand() * dur).toFixed(1)}s`, sway: px(between(-28, 28)) });
  });
  return out;
}

/** "Depth 1,240 m" for how far a document or the home page is scrolled:
 *  four pixels to the metre, which makes a long document deeper than any
 *  sea. */
export const depthText = (scrolled: number) => `Depth ${Math.max(0, Math.round(scrolled / 4)).toLocaleString("en")} m`;

let level = 0;
let layer: HTMLElement | null = null;
/** What the level set going, to stop when it changes. */
const undo: (() => void)[] = [];

/** Whether the computer asks for less motion: then nothing swims or
 *  rises (sea.css), and presses and keys let no bubbles go. */
const still = () => !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** Show the sea at `to` (0 to 5): 0 takes all of it away. */
export function setSea(to: number) {
  to = Math.min(SCENES.length - 1, Math.max(0, Math.round(to) || 0));
  if (to === level) return;
  level = to;
  for (const stop of undo.splice(0)) stop();
  layer?.remove();
  layer = null;
  const root = document.documentElement;
  if (!to) return void delete root.dataset.sea;
  root.dataset.sea = String(to);
  const sea = (layer = document.createElement("div"));
  sea.className = "sea";
  sea.setAttribute("aria-hidden", "true");
  sea.append(...scene(to));
  document.body.append(sea);

  const on = <K extends keyof DocumentEventMap>(type: K, f: (e: DocumentEventMap[K]) => void) => {
    document.addEventListener(type, f, { capture: true, passive: true });
    undo.push(() => document.removeEventListener(type, f, { capture: true }));
  };
  // Where the layer's corner is in the window (inside the window's frame).
  let corner = sea.getBoundingClientRect();
  const measure = () => (corner = sea.getBoundingClientRect());
  window.addEventListener("resize", measure);
  undo.push(() => window.removeEventListener("resize", measure));

  // Below The abyss documents are left clear: the open one's column (the
  // page's width, the height of the part that scrolls) and each thumbnail
  // on the home page are cut out of the layer, and cut again when they
  // move or change size: the window resized, a panel opened beside the
  // page, another page layout, another screen, the home page scrolled.
  if (to < COVERS) {
    const PAGES = ".editor-root .ProseMirror, .doc-placeholder";
    const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => clear());
    let watched: Element[] = [];
    const clear = () => {
      measure();
      const pages = [...document.querySelectorAll(PAGES)].filter((p) => !p.closest(".parked"));
      const scrollers = pages.map((p) => p.closest(".editor-root"));
      const now = [...pages, ...scrollers.filter((r): r is Element => !!r)];
      if (sizes && (now.length !== watched.length || now.some((e, i) => e !== watched[i]))) {
        sizes.disconnect();
        for (const e of (watched = now)) sizes.observe(e);
      }
      const holes = pages.flatMap((p, i) => {
        const page = p.getBoundingClientRect();
        const within = scrollers[i]?.getBoundingClientRect();
        if (!page.width) return [];
        return [{ left: page.left - corner.left, right: page.right - corner.left, top: (within?.top ?? page.top) - corner.top, bottom: (within?.bottom ?? corner.bottom) - corner.top }];
      });
      // The home page's thumbnails are documents too: each one that shows,
      // as much of it as shows in the part that scrolls (and, for a
      // template, in its strip).
      const home = [...document.querySelectorAll(".home")].find((h) => !h.matches(".parked, .launch-frame")) ?? null;
      const frame = home?.querySelector(".home-scroll")?.getBoundingClientRect();
      if (home && frame) {
        for (const t of home.querySelectorAll(".thumb")) {
          const r = t.getBoundingClientRect();
          const strip = t.closest(".template-strip")?.getBoundingClientRect();
          const hole = { left: Math.max(r.left, strip?.left ?? r.left) - corner.left, right: Math.min(r.right, strip?.right ?? r.right) - corner.left, top: Math.max(r.top, frame.top) - corner.top, bottom: Math.min(r.bottom, frame.bottom) - corner.top };
          if (hole.right > hole.left && hole.bottom > hole.top) holes.push(hole);
        }
      }
      // Its cards come and go (documents listed, another folder's tab).
      if (home !== listed) {
        cards?.disconnect();
        if ((listed = home)) cards?.observe(home, { childList: true, subtree: true });
      }
      sea.style.clipPath = clipAround(holes);
    };
    // Once a frame, however often it is asked for (scrolling, cards drawn).
    let asked = 0;
    const soon = () => (asked ||= requestAnimationFrame(() => ((asked = 0), clear())));
    let listed: Element | null = null;
    const cards = typeof MutationObserver === "undefined" ? null : new MutationObserver(soon);
    // The thumbnails move as the home page scrolls, down or along a strip.
    on("scroll", (e) => e.target instanceof Element && e.target.closest(".home") && soon());
    undo.push(() => (cards?.disconnect(), cancelAnimationFrame(asked)));
    clear();
    // A screen arrives in steps (its frame, then the document): look again
    // as it does.
    let looks: number[] = [];
    const lookAgain = () => {
      looks.forEach(clearTimeout);
      looks = [0, 100, 300, 1000, 3000].map((ms) => window.setTimeout(clear, ms));
    };
    const app = document.getElementById("app");
    const screens = app && typeof MutationObserver !== "undefined" ? new MutationObserver(lookAgain) : null;
    if (app) screens?.observe(app, { childList: true });
    window.addEventListener("resize", clear);
    window.addEventListener("simplesaurus:settings", lookAgain);
    undo.push(() => (sizes?.disconnect(), screens?.disconnect(), looks.forEach(clearTimeout), window.removeEventListener("resize", clear), window.removeEventListener("simplesaurus:settings", lookAgain)));
  }

  /** Let `n` small bubbles go from a point of the window. */
  let live = 0;
  const pop = (x: number, y: number, n: number) => {
    if (still()) return;
    for (let i = 0; i < n && live < 40; i++) {
      const b = thing("sea-pop", "", { dx: `${Math.round((Math.random() - 0.5) * 50)}px`, rise: `${Math.round(50 + Math.random() * 70)}px`, size: `${Math.round(4 + Math.random() * 7)}px` });
      b.style.left = `${x - corner.left}px`;
      b.style.top = `${y - corner.top}px`;
      live++;
      const gone = () => (b.remove(), live--);
      b.addEventListener("animationend", gone, { once: true });
      // (Should its animation never end: the tab hidden, or no animations.)
      setTimeout(() => b.isConnected && gone(), 1500);
      sea.append(b);
    }
  };

  if (to >= POPS) on("pointerdown", (e) => pop(e.clientX, e.clientY, to + 1));

  if (to >= TYPING) {
    let last = 0;
    on("keydown", (e) => {
      // A character typed in a document, and not every one of a fast run.
      if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.timeStamp - last < 140) return;
      if (!(e.target instanceof Element) || !e.target.closest(".ProseMirror")) return;
      const sel = window.getSelection();
      if (!sel?.rangeCount) return;
      const range = sel.getRangeAt(0);
      const at = range.getClientRects()[0] ?? range.getBoundingClientRect();
      if (!at || (!at.top && !at.left)) return;
      last = e.timeStamp;
      pop(at.left, at.top, to >= FOLLOWER ? 3 : 1);
    });
  }

  if (to >= GAUGE) {
    const gauge = thing("sea-gauge", "", {});
    sea.append(gauge);
    const SCROLLERS = ".editor-root, .home-scroll";
    const read = (from?: Element | null) => (gauge.textContent = depthText((from ?? [...document.querySelectorAll(SCROLLERS)].find((s) => !s.closest(".parked")))?.scrollTop ?? 0));
    read();
    let waiting = false;
    on("scroll", (e) => {
      const from = e.target;
      if (waiting || !(from instanceof Element) || !from.matches(SCROLLERS)) return;
      waiting = true;
      requestAnimationFrame(() => ((waiting = false), read(from)));
    });
    // Another screen (a document opened, back to the home page): its depth.
    const app = document.getElementById("app");
    if (app && typeof MutationObserver !== "undefined") {
      const screens = new MutationObserver(() => read());
      screens.observe(app, { childList: true });
      undo.push(() => screens.disconnect());
    }
  }

  if (to >= FOLLOWER && !still()) {
    const pet = thing("sea-follower", `<span class="sea-plesiosaur sea-bob">${ART.plesiosaur}</span>`, {});
    sea.append(pet);
    // It swims a part of the way to the pointer each frame, and rests
    // when it gets there: no frames are asked for while nothing moves.
    let x = corner.width / 2, y = corner.height / 2, tx = x, ty = y, frame = 0;
    const step = () => {
      frame = 0;
      const dx = tx - x, dy = ty - y;
      x += dx * 0.06;
      y += dy * 0.06;
      pet.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
      if (Math.abs(dx) > 2) pet.classList.toggle("sea-back", dx < 0);
      if (Math.abs(dx) + Math.abs(dy) > 1) frame = requestAnimationFrame(step);
    };
    step();
    on("pointermove", (e) => {
      // Behind the pointer and a little under it, not on what it points at.
      tx = e.clientX - corner.left + (e.clientX - corner.left > x ? -70 : 70);
      ty = e.clientY - corner.top + 26;
      frame ||= requestAnimationFrame(step);
    });
    undo.push(() => cancelAnimationFrame(frame));
  }
}
