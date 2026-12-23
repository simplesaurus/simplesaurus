// What the home page's search bar can be asked for, and which documents
// answer it. The bar and the settings under it are search-bar.ts; the words
// are looked for in every document's whole text by the backend (search.rs),
// and dates and the order are worked out here, from what the home page
// already has.

import { commands, type Found, type SearchQuery, type Thing } from "./bindings";
import { inChosen } from "./search-folders";

export type DateOf = "edited" | "created" | "opened";
export const UNITS = ["hours", "days", "weeks", "months", "years"] as const;
export type Unit = (typeof UNITS)[number];
/** Which dates count. The days of "between" are as a date field gives
 *  them ("2026-12-17"), or "" for no limit at that end. */
export type When = { kind: "any" } | { kind: "today" } | { kind: "last"; n: number; unit: Unit } | { kind: "between"; from: string; to: string };

export interface Search extends Omit<SearchQuery, "outside"> {
  dateOf: DateOf;
  when: When;
}

export const emptySearch = (): Search => ({ words: "", how: "all", place: "everywhere", typos: false, matchCase: false, wholeWords: false, contains: [], onlyIn: [], notIn: [], dateOf: "edited", when: { kind: "any" } });

export const THINGS: Record<Thing, string> = { notes: "Notes and suggestions", tasks: "Unfinished tasks", citations: "Citations", images: "Images", tables: "Tables", diagrams: "Diagrams", code: "Code" };
const DATES: Record<DateOf, string> = { edited: "edited", created: "created", opened: "opened" };

// ------------------------------------------------------------------- dates

const midnight = (d: Date, days = 0) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime();
const dayOf = (s: string): Date | null => {
  const m = /^(\d{4,6})-(\d\d)-(\d\d)$/.exec(s);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
};

/** `n` months before `now`, at the same time of day: the last day of a
 *  shorter month, where that month hasn't got the day. */
function monthsBefore(now: Date, n: number): number {
  const d = new Date(now);
  d.setDate(1);
  d.setMonth(d.getMonth() - n);
  d.setDate(Math.min(now.getDate(), new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()));
  return d.getTime();
}

/** The times `when` means, from the first to before the last; null when
 *  any will do. */
export function spanOf(when: When, now = new Date()): { from: number; to: number } | null {
  switch (when.kind) {
    case "any":
      return null;
    case "today":
      return { from: midnight(now), to: Infinity };
    case "last": {
      if (!(when.n > 0)) return null;
      const hours = { hours: 1, days: 24, weeks: 168 };
      const from = when.unit === "months" ? monthsBefore(now, when.n) : when.unit === "years" ? monthsBefore(now, when.n * 12) : now.getTime() - when.n * hours[when.unit] * 3_600_000;
      // (Further back than dates go: everything.)
      return { from: Number.isNaN(from) ? -Infinity : from, to: Infinity };
    }
    case "between": {
      let [a, b] = [dayOf(when.from), dayOf(when.to)];
      if (!a && !b) return null;
      if (a && b && a > b) [a, b] = [b, a];
      return { from: a ? midnight(a) : -Infinity, to: b ? midnight(b, 1) : Infinity };
    }
  }
}

// ------------------------------------------------------------ what is asked

/** Does the backend have to look inside the documents? */
export const looksInside = (s: Search) => !!s.words.trim() || s.contains.length > 0;
/** Are documents left out by anything but the words? (Folders only say where
 *  a search looks: choosing them doesn't start one, so they can stay chosen
 *  between searches.) */
export const isFiltered = (s: Search) => s.contains.length > 0 || spanOf(s.when) !== null;
/** Whether the built-in documentation is no answer to it. (home.ts uses it as
 *  isFiltered only on this branch, to fit with home-many-documents.) */
export const leavesOutGuide = (s: Search) => isFiltered(s) || s.onlyIn.length > 0;
export const isSearching = (s: Search) => looksInside(s) || isFiltered(s);
/** Is anything under the bar other than as it starts? */
export const isChanged = (s: Search) => JSON.stringify({ ...s, words: "" }) !== JSON.stringify(emptySearch());

const day = (s: string) => dayOf(s)?.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) ?? "";

/** The search as it is for the files outside the library, which are in none
 *  of its folders. */
export const outsideLibrary = (s: Search): Search => ({ ...s, onlyIn: [], notIn: [] });

/** What the documents shown have in common, in words: "edited in the last
 *  7 days, with images". Empty when only words are searched for. */
export function described(s: Search): string {
  const said: string[] = [];
  const w = s.when;
  if (spanOf(w)) {
    const on = w.kind === "today" ? "today" : w.kind === "last" ? `in the last ${w.n === 1 ? w.unit.slice(0, -1) : `${w.n} ${w.unit}`}` : w.kind === "between" ? (!w.to ? `since ${day(w.from)}` : !w.from ? `up to ${day(w.to)}` : `between ${[w.from, w.to].sort().map(day).join(" and ")}`) : "";
    said.push(`${DATES[s.dateOf]} ${on}`);
  }
  if (s.contains.length) said.push(`with ${s.contains.map((t) => THINGS[t].toLowerCase()).join(" and ")}`);
  if (s.onlyIn.length) said.push(`in ${s.onlyIn.join(" and ")}`);
  if (s.notIn.length) said.push(`not in ${s.notIn.join(" or ")}`);
  return said.join(", ");
}

// --------------------------------------------------------------- answering

export interface Answer {
  found: Map<string, Found>;
  /** Nothing was as typed, so words spelled nearly the same were looked for. */
  near: boolean;
  /** Why nothing could be looked for (a regular expression that isn't one). */
  problem: string;
}

type Ask = (q: SearchQuery) => Promise<Found[]>;

/** Look inside the documents. When nothing has the words as typed, those
 *  spelled nearly the same are looked for, and the answer says so. */
export async function look(s: Search, outside: boolean, ask: Ask = (q) => commands.searchDocs(q)): Promise<Answer> {
  const { dateOf: _, when: __, ...query } = s;
  const answer = (found: Found[], near = false): Answer => ({ found: new Map(found.map((f) => [f.id, f])), near, problem: "" });
  try {
    const found = await ask({ ...query, outside });
    if (found.length || s.typos || s.how === "pattern" || !s.words.trim()) return answer(found);
    const near = await ask({ ...query, typos: true, outside });
    return answer(near, near.length > 0);
  } catch (e) {
    return { found: new Map(), near: false, problem: String(e).replace(/^Error:\s*/, "") };
  }
}

interface Dated {
  id: string;
  modified: number;
  created: number;
}

/** The documents that answer the search. `answer`: what `look` found, or
 *  null when nothing inside them was asked for. */
export function matching<D extends Dated>(docs: D[], s: Search, answer: Answer | null, opened: Record<string, number>, now = new Date()): D[] {
  const span = spanOf(s.when, now);
  const date = (d: D) => (s.dateOf === "created" ? d.created : s.dateOf === "opened" ? opened[d.id] : d.modified);
  return docs.filter((d) => {
    if (answer && !answer.found.has(d.id)) return false;
    if (!inChosen(d.id, s)) return false;
    if (!span) return true;
    const at = date(d);
    return at !== undefined && at >= span.from && at < span.to;
  });
}

// --------------------------------------------------------- recent searches

const RECENT = "simplesaurus:recent-searches";
const KEEP = 6;

export function recentSearches(): string[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(RECENT) ?? "[]");
    return Array.isArray(kept) ? kept.filter((w): w is string => typeof w === "string").slice(0, KEEP) : [];
  } catch {
    return [];
  }
}

/** Keep `words` as the latest search: one that was used, not each letter
 *  on the way to it. */
export function keepSearch(words: string) {
  const w = words.trim();
  if (w.length < 2) return;
  keepAll([w, ...recentSearches().filter((r) => r.toLowerCase() !== w.toLowerCase())].slice(0, KEEP));
}
export const forgetSearches = () => keepAll([]);
function keepAll(searches: string[]) {
  try {
    localStorage.setItem(RECENT, JSON.stringify(searches));
  } catch {
    /* not remembered */
  }
}
