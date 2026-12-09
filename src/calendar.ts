// Quick notes from your calendar.
//
// With a calendar link in Settings → Calendar, the calendar is fetched now
// and every 15 minutes (calendar.rs, off the window), and what's on is
// looked at every half minute. While an event is on (a meeting, a class),
// the home page's templates start with a note for it, titled with the date
// and the event's name, made in the quick-notes folder. It goes away when
// the event ends.
//
// How the note reads is `quickNoteText`: change it there.

import { invoke } from "@tauri-apps/api/core";
import { happeningAt, parseCalendar, type CalendarEvent, type Happening } from "./ics";
import { settings } from "./settings";

const FETCH_EVERY_MS = 15 * 60_000;
const LOOK_EVERY_MS = 30_000;

export const DEFAULT_QUICK_NOTES_FOLDER = "Quick Notes";

let events: CalendarEvent[] = [];
/** The link `events` came from. */
let fetchedFrom = "";
/** How the last fetch went, for Settings. */
let status: { ok: boolean; text: string } | null = null;
let now: Happening | null = null;
let started = false;

/** What is on now, if anything (the latest to start, when several are). */
export const onNow = (): Happening | null => now;

/** The quick-notes folder, as set (or its default). */
export const quickNotesFolder = () => settings.quickNotesFolder.trim().replace(/^\/+|\/+$/g, "") || DEFAULT_QUICK_NOTES_FOLDER;

/** "Found 214 events. On now: …", or why the calendar couldn't be read. */
export function calendarStatus(): string {
  if (!settings.calendarUrl.trim()) return "";
  if (!status) return "Reading the calendar…";
  if (!status.ok) return status.text;
  return now ? `${status.text} On now: ${now.summary}, until ${clock(now.end)}.` : `${status.text} Nothing on right now.`;
}

const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

/** Fetch the calendar again (a new link in Settings, or the timer). */
export async function refreshCalendar(): Promise<void> {
  const url = settings.calendarUrl.trim();
  if (!url) {
    events = [];
    fetchedFrom = "";
    status = null;
    look();
    return;
  }
  try {
    const ics = await invoke<string>("fetch_calendar", { url });
    if (settings.calendarUrl.trim() !== url) return; // changed meanwhile
    events = parseCalendar(ics);
    fetchedFrom = url;
    status = { ok: true, text: `Found ${events.length} event${events.length === 1 ? "" : "s"}.` };
  } catch (e) {
    // Offline: what was read last stands, if it was this calendar.
    if (fetchedFrom !== url) events = [];
    status = { ok: false, text: String(e) };
  }
  look();
  window.dispatchEvent(new Event("simplesaurus:calendar-status"));
}

/** See what's on now; tell the home page when that changed. */
function look() {
  const on = events.length ? (happeningAt(events, Date.now())[0] ?? null) : null;
  const key = (h: Happening | null) => (h ? `${h.uid} ${h.start} ${h.summary}` : "");
  if (key(on) === key(now)) return;
  now = on;
  window.dispatchEvent(new Event("simplesaurus:calendar"));
}

/** Start watching the calendar (once, after the settings are read). */
export function startCalendar() {
  if (started) return;
  started = true;
  void refreshCalendar();
  setInterval(() => void refreshCalendar(), FETCH_EVERY_MS);
  setInterval(look, LOOK_EVERY_MS);
}

/** The date as the note's title has it: 2026-12-06. */
function isoDate(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** The note for an event: its title is the date and the event's name. */
export function quickNoteText(h: Happening): string {
  const name = h.summary.replace(/\s+/g, " ").trim();
  const where = h.location ? ` · **Where:** ${h.location.replace(/\s+/g, " ")}` : "";
  return `# ${isoDate(h.start)} ${name}\n\n**Date:** ${isoDate(h.start)} · **Time:** ${clock(h.start)}–${clock(h.end)}${where}\n\n## Notes\n\n\n\n## Actions\n\n- [ ] \n`;
}

/** Make the note for what's on (or find the one already made), returning its id. */
export async function makeQuickNote(h: Happening): Promise<string> {
  return invoke<string>("create_quick_note", { folder: quickNotesFolder(), text: quickNoteText(h) });
}
