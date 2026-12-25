// The home page's search bar, and the settings that open at the left when it
// is pressed: how the words are matched, dates, and what a document has in
// it. Made once and moved to each home page drawn (home.ts draws it again
// whenever the library changes), so what is being typed, and the cursor,
// stay as they were.
//
// The settings are a sidebar beside the documents, not over them: on the desk
// they take the place of the folders (home-desk.ts), at the same width, so
// nothing moves. They stay open while something is searched for, and the
// results are beside them. With nothing searched for, a click elsewhere puts them away (once
// it has done what it was for, so what was pressed doesn't move first).

import { chainOf, trail } from "./linked";
import { ICON } from "./icons";
import { el, h, iconButton } from "./ui";
import { emptySearch, forgetSearches, isChanged, isSearching, keepSearch, recentSearches, THINGS, UNITS, type DateOf, type Search, type Unit, type When } from "./library-search";
import type { How, Place, Thing } from "./bindings";

const HOW: Record<How, string> = { all: "All of the words", any: "Any of the words", phrase: "The exact phrase", pattern: "A regular expression" };
const PLACES: Record<Place, string> = { everywhere: "in titles and text", title: "in titles only", text: "in text only" };
const DATES: Record<DateOf, string> = { edited: "Last edited", created: "Created", opened: "Last opened" };
const WHENS: Record<When["kind"], string> = { any: "any time", today: "today", last: "in the last…", between: "between dates…" };

const byName = new Intl.Collator();

export interface SearchBar {
  bar: HTMLElement;
  panel: HTMLElement;
  now: () => Search;
  /** Change what is searched for, as if it was chosen in the panel. */
  set: (patch: Partial<Search>) => void;
  /** The words were used (a result was opened): keep them. */
  used: () => void;
  focus: () => void;
  /** The library's folders, to choose from. */
  folders: (all: string[]) => void;
  /** Put both in a page just drawn, the cursor where it was. */
  keepFocus: (place: () => void) => void;
}

export function searchBar(changed: (s: Search) => void, toResults: () => void): SearchBar {
  let search = emptySearch();

  const box = h("input", { type: "search", placeholder: "Search", spellcheck: false, autocomplete: "off" });
  box.setAttribute("aria-label", "Search documents");
  const fold = h("button", { class: "icon-button small search-fold", type: "button", html: '<svg viewBox="0 0 24 24" width="18" height="18"><path d="M4 7h10M18 7h2M4 17h2M10 17h10" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="none"/><circle cx="16" cy="7" r="2.2" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="8" cy="17" r="2.2" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>' });
  const bar = h("div", { class: "search", role: "search" }, h("span", { class: "search-icon", html: ICON.search }), box, fold);
  const panel = h("section", { class: "search-panel", id: "search-panel", hidden: true });
  panel.setAttribute("aria-label", "Search settings");
  fold.setAttribute("aria-controls", panel.id);

  // ------------------------------------------------------------- controls

  const select = <K extends string>(name: string, choices: Record<K, string>, choose: (k: K) => void) => {
    const s = h("select", { class: "search-select" }, ...(Object.keys(choices) as K[]).map((k) => h("option", { value: k, textContent: choices[k] })));
    s.setAttribute("aria-label", name);
    s.addEventListener("change", () => choose(s.value as K));
    return s;
  };
  const chip = (label: string, title: string, press: () => void) => {
    const b = h("button", { class: "search-chip", type: "button", textContent: label, title });
    b.addEventListener("click", press);
    return b;
  };
  /** One of a list of things that are on or off. */
  const toggle = (label: string, title: string, press: () => void) => {
    const b = chip(label, title, press);
    b.className = "search-toggle";
    return b;
  };
  const how = select("Which words", HOW, (k) => set({ how: k }));
  const place = select("Where to look", PLACES, (k) => set({ place: k }));
  const typos = toggle("Allow typos", "Find words spelled nearly the same: “recieve” finds “receive”", () => set({ typos: !search.typos }));
  const matchCase = toggle("Match case", "Capitals must be the same", () => set({ matchCase: !search.matchCase }));
  const wholeWords = toggle("Whole words", "“plan” doesn't find “planning”", () => set({ wholeWords: !search.wholeWords }));

  const dateOf = select("Which date", DATES, (k) => set({ dateOf: k }));
  // Going from one kind of date to another and back keeps what was typed.
  const last = { n: 7, unit: "days" as Unit };
  const between = { from: "", to: "" };
  const whenIs = (kind: When["kind"]): When => (kind === "last" ? { kind, ...last } : kind === "between" ? { kind, ...between } : { kind });
  const when = select("When", WHENS, (k) => {
    set({ when: whenIs(k) });
    (k === "last" ? lastN : k === "between" ? from : null)?.focus();
  });
  const lastN = h("input", { type: "number", class: "search-number", min: "1", max: "999", value: String(last.n) });
  lastN.setAttribute("aria-label", "How many");
  lastN.addEventListener("input", () => {
    last.n = Math.floor(Number(lastN.value));
    set({ when: whenIs("last") });
  });
  const unit = select("Hours, days, weeks, months or years", Object.fromEntries(UNITS.map((u) => [u, u])) as Record<Unit, string>, (u) => {
    last.unit = u;
    set({ when: whenIs("last") });
  });
  unit.value = last.unit;
  const dateField = (name: string, end: "from" | "to") => {
    const i = h("input", { type: "date", class: "search-date" });
    i.setAttribute("aria-label", name);
    i.addEventListener("input", () => {
      between[end] = i.value;
      set({ when: whenIs("between") });
    });
    return i;
  };
  const from = dateField("From this day", "from");
  const to = dateField("To this day", "to");
  const lastPart = h("span", { class: "search-part" }, lastN, unit);
  const betweenPart = h("span", { class: "search-part" }, from, h("span", { textContent: "and" }), to);

  const things = (Object.keys(THINGS) as Thing[]).map((t) => ({
    thing: t,
    chip: chip(THINGS[t], `Only documents with ${THINGS[t].toLowerCase()} in them`, () => set({ contains: search.contains.includes(t) ? search.contains.filter((c) => c !== t) : [...search.contains, t] })),
  }));

  // Folders: those chosen, each a chip that takes it away again, and a list
  // to choose from. The list is in the panel, with a field to narrow it: a
  // synced Confluence space can have hundreds.
  let library: string[] = [];
  let byDepth: string[] = [];
  const chosen = h("span", { class: "search-part" });
  const choose = chip("Choose folders", "Look only in some folders, or leave some out", () => openList(list.hidden));
  const narrow = h("input", { type: "search", class: "search-narrow", placeholder: "Find a folder", spellcheck: false, autocomplete: "off" });
  narrow.setAttribute("aria-label", "Find a folder");
  const rows = h("ul", { class: "search-folder-rows" });
  const list = h("div", { class: "search-folders", id: "search-folders", hidden: true }, narrow, rows);
  choose.setAttribute("aria-controls", list.id);
  narrow.addEventListener("input", () => drawRows());
  const openList = (open: boolean) => {
    list.hidden = !open;
    choose.setAttribute("aria-expanded", String(open));
    if (!open) return;
    narrow.value = "";
    drawRows();
    narrow.focus();
  };
  /** Choose `folder` for one of the two lists, or for neither. */
  const mark = (folder: string, as: "onlyIn" | "notIn" | null) => {
    const without = (all: string[]) => all.filter((f) => f !== folder);
    const next = { onlyIn: without(search.onlyIn), notIn: without(search.notIn) };
    if (as) next[as] = [...next[as], folder];
    set(next);
  };
  const ROWS = 100;
  function drawRows() {
    const typed = narrow.value.trim().toLowerCase();
    // Until a name is typed, the folders nearest the top come first: only so
    // many are drawn, and one big folder's would fill them all.
    const fit = typed ? library.filter((f) => f.toLowerCase().includes(typed)) : byDepth;
    const pick = (folder: string, as: "onlyIn" | "notIn", label: string) => {
      const b = chip(label, "", () => {
        mark(folder, search[as].includes(folder) ? null : as);
        // (Drawn again: the keyboard stays on the button pressed.)
        [...rows.querySelectorAll<HTMLElement>("button")].find((x) => x.dataset.folder === folder && x.dataset.as === as)?.focus();
      });
      Object.assign(b.dataset, { folder, as });
      b.removeAttribute("title");
      b.setAttribute("aria-label", `${label}: ${folder}`);
      on(b, search[as].includes(folder));
      return b;
    };
    const top = rows.scrollTop;
    rows.replaceChildren(
      ...fit.slice(0, ROWS).map((f) => h("li", {}, h("span", { class: "search-folder", textContent: trail(f), title: f }), pick(f, "onlyIn", "Only"), pick(f, "notIn", "Leave out"))),
      ...(fit.length > ROWS ? [h("li", { class: "search-hint", textContent: `${fit.length - ROWS} more: type part of a name to find one` })] : []),
      ...(fit.length ? [] : [h("li", { class: "search-hint", textContent: library.length ? "No folder has that name" : "The library has no folders yet" })]),
    );
    rows.scrollTop = top;
  }
  function drawChosen() {
    const one = (folder: string, label: string) => {
      const b = chip(`${label} ${trail(folder)} ✕`, `${label} ${trail(folder)}: press to take this away`, () => {
        mark(folder, null);
        choose.focus();
      });
      b.classList.add("search-chosen");
      b.setAttribute("aria-label", `${label} ${folder}: take away`);
      return b;
    };
    chosen.replaceChildren(...search.onlyIn.map((f) => one(f, "Only")), ...search.notIn.map((f) => one(f, "Not")));
    chosen.hidden = !chosen.childElementCount;
    if (!list.hidden) drawRows();
  }

  const clear = h("button", { class: "text-button", type: "button", textContent: "Clear settings" });
  clear.addEventListener("click", () => {
    set({ ...emptySearch(), words: search.words });
    box.focus();
  });
  const recent = h("div", { class: "search-row" });
  const row = (label: string, ...controls: Node[]) => h("div", { class: "search-row" }, h("span", { class: "search-label", textContent: label }), h("div", { class: "search-controls" }, ...controls));
  const hint = h("span", { class: "search-hint" });
  const close = iconButton("✕", "Close search settings", () => {
    show(false);
    // (Coming to the box opens them: the keyboard goes to what opens them.)
    fold.focus();
  });
  close.classList.add("small");
  panel.append(
    h(
      "div",
      { class: "search-panel-inner" },
      h("div", { class: "search-top" }, h("h2", { textContent: "Search settings" }), close),
      recent,
      row("Match", how, place, typos, matchCase, wholeWords),
      row("Folders", chosen, choose, list),
      row("Date", dateOf, when, lastPart, betweenPart),
      row("Contains", ...things.map((t) => t.chip)),
      h("div", { class: "search-foot" }, hint, clear),
    ),
  );

  // -------------------------------------------------------------- drawing

  const on = (b: HTMLElement, yes: boolean) => b.setAttribute("aria-pressed", String(yes));
  function draw() {
    if (box.value !== search.words) box.value = search.words;
    how.value = search.how;
    place.value = search.place;
    const pattern = search.how === "pattern";
    on(typos, search.typos && !pattern);
    typos.disabled = pattern;
    on(matchCase, search.matchCase);
    on(wholeWords, search.wholeWords);
    dateOf.value = search.dateOf;
    when.value = search.when.kind;
    lastPart.hidden = search.when.kind !== "last";
    betweenPart.hidden = search.when.kind !== "between";
    for (const t of things) on(t.chip, search.contains.includes(t.thing));
    drawChosen();
    clear.hidden = !isChanged(search);
    hint.textContent = search.how === "all" || search.how === "any" ? "“In quotes” finds a phrase. -word leaves out documents with that word." : "";
    const open = !panel.hidden;
    const name = `${open ? "Hide" : "Show"} search settings${isChanged(search) ? " (changed)" : ""}`;
    fold.title = name;
    fold.setAttribute("aria-label", name);
    fold.setAttribute("aria-expanded", String(open));
    fold.classList.toggle("on", isChanged(search));
    drawRecent();
  }
  const recentRow = (w: string) => {
    const b = chip(w, `Search for ${w} again`, () => (set({ words: w }), box.focus()));
    b.className = "search-again";
    b.prepend(h("span", { class: "search-icon", html: ICON.search }));
    return b;
  };
  function drawRecent() {
    const words = search.words ? [] : recentSearches();
    recent.hidden = !words.length;
    if (recent.hidden) return recent.replaceChildren();
    const forget = h("button", { class: "ghost small", type: "button", textContent: "Forget", title: "Forget the recent searches" });
    forget.addEventListener("click", () => {
      forgetSearches();
      drawRecent();
    });
    recent.replaceChildren(
      el("span", "search-label", "Recent"),
      h("div", { class: "search-controls" }, ...words.map((w) => recentRow(w)), forget),
    );
  }

  function set(patch: Partial<Search>) {
    search = { ...search, ...patch };
    draw();
    changed(search);
  }
  const show = (open: boolean) => {
    if (panel.hidden === !open) return;
    panel.hidden = !open;
    if (!open) openList(false);
    draw();
  };

  // ---------------------------------------------------------------- keys

  box.addEventListener("input", () => set({ words: box.value }));
  // Pressed or come to with Tab: the settings open. (Not when the bar is
  // only put in a page drawn again: `keepFocus`.)
  let moving = false;
  box.addEventListener("focus", () => !moving && show(true));
  box.addEventListener("pointerdown", () => show(true));
  fold.addEventListener("click", () => {
    show(panel.hidden);
    if (!panel.hidden) box.focus();
  });
  // Anywhere in the bar is the box.
  bar.addEventListener("click", (e) => !(e.target as Element).closest("button, input") && box.focus());
  box.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== "ArrowDown") return;
    e.preventDefault();
    if (e.key === "Enter") keepSearch(search.words);
    if (isSearching(search)) toResults();
  });
  // Escape: the settings go first, then the words.
  const escape = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    if (!list.hidden) {
      openList(false);
      choose.focus();
    } else if (!panel.hidden) {
      box.focus();
      show(false);
    } else if (search.words) set({ words: "" });
    else box.blur();
  };
  bar.addEventListener("keydown", escape);
  panel.addEventListener("keydown", escape);
  document.addEventListener("click", (e) => {
    const t = e.target as Node;
    // (A button that its own press took away, a recent search, was in here.)
    if (panel.hidden || isSearching(search) || !t.isConnected || bar.contains(t) || panel.contains(t)) return;
    show(false);
  });
  draw();

  return {
    bar,
    panel,
    now: () => search,
    set,
    used: () => keepSearch(search.words),
    focus: () => {
      box.focus();
      box.select();
    },
    folders: (all) => {
      // (Told each time the home page is drawn; there may be 10,000.)
      const sorted = [...all].sort(byName.compare);
      if (sorted.length === library.length && sorted.every((f, i) => f === library[i])) return;
      library = sorted;
      const depth = (f: string) => chainOf(f).length;
      byDepth = sorted.map((f) => ({ f, d: depth(f) })).sort((a, b) => a.d - b.d).map((x) => x.f);
      // One that has gone (renamed, or removed) can't be looked in.
      const still = (chosen: string[]) => chosen.filter((f) => all.includes(f));
      search = { ...search, onlyIn: still(search.onlyIn), notIn: still(search.notIn) };
      draw();
    },
    keepFocus: (put) => {
      const had = document.activeElement;
      const held = had instanceof HTMLElement && (bar.contains(had) || panel.contains(had)) ? had : null;
      const at = held === box ? ([box.selectionStart, box.selectionEnd] as const) : null;
      put();
      if (!held) return;
      moving = true;
      held.focus();
      moving = false;
      if (at) box.setSelectionRange(...at);
    },
  };
}
