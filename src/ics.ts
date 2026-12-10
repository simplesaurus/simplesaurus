// Reading an iCalendar (.ics) file, enough to say what is on now.
//
// Calendars from Google, Outlook, Apple and university timetables share one
// format (RFC 5545): VEVENT blocks with a start, an end and a name. Classes
// usually repeat (an RRULE: weekly, on these days, until the end of term),
// with some weeks skipped (EXDATE) or moved (a second VEVENT with the same
// UID and a RECURRENCE-ID). This reads those; the rarer rules (the second
// Tuesday of each month, by week number) are left out, and their events
// count only on the day they start.
//
// All-day events (holidays, due dates) aren't meetings and are left out.
// Cancelled events too.
//
// Pure: no window, no clock. calendar.ts feeds it the file and the time.

export interface CalendarEvent {
  uid: string;
  summary: string;
  location: string;
  /** The first occurrence's start and end, in ms. */
  start: number;
  end: number;
  /** The zone its times are in ("" for UTC or the computer's own). */
  zone: string;
  /** Wall-clock start: [year, month (1–12), day, hour, minute, second]. */
  wall: Wall;
  rule: Rule | null;
  /** Starts (ms) of occurrences skipped (EXDATE) or moved elsewhere (RECURRENCE-ID). */
  skip: Set<number>;
}

/** One occurrence of an event. */
export interface Happening {
  uid: string;
  summary: string;
  location: string;
  start: number;
  end: number;
}

type Wall = [number, number, number, number, number, number];

interface Rule {
  freq: "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
  interval: number;
  count: number | null;
  until: number | null;
  /** Weekdays, 0 = Sunday. */
  byDay: number[] | null;
  /** The day a week starts on, 0 = Sunday (WKST; Monday by default). */
  weekStart: number;
}

interface Prop {
  name: string;
  params: Record<string, string>;
  value: string;
}

const DAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const DAY_MS = 86_400_000;

/** The file's lines, with folded lines joined again (RFC 5545 3.1). */
function unfold(text: string): string[] {
  return text.replace(/\r\n|\r/g, "\n").replace(/\n[ \t]/g, "").split("\n");
}

function prop(line: string): Prop | null {
  // NAME;PARAM=a;PARAM="b:c":VALUE (a colon in a quoted parameter isn't the split).
  let quoted = false;
  let colon = -1;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') quoted = !quoted;
    else if (line[i] === ":" && !quoted) {
      colon = i;
      break;
    }
  }
  if (colon < 0) return null;
  const [name = "", ...rest] = line.slice(0, colon).split(";");
  const params: Record<string, string> = {};
  for (const p of rest) {
    const eq = p.indexOf("=");
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, "");
  }
  return { name: name.toUpperCase(), params, value: line.slice(colon + 1) };
}

/** A TEXT value, with its escapes undone. */
function text(v: string): string {
  return v.replace(/\\([nN,;\\])/g, (_, c: string) => (c === "n" || c === "N" ? "\n" : c)).trim();
}

/** How far `zone`'s clocks are ahead of UTC at `ms`, in ms (NaN for a zone
 *  this computer doesn't know, such as Outlook's "New Zealand Standard Time"). */
function zoneOffset(ms: number, zone: string): number {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(ms);
  } catch {
    return NaN;
  }
  const n = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  const wall = Date.UTC(n("year"), n("month") - 1, n("day"), n("hour") % 24, n("minute"), n("second"));
  return wall - Math.floor(ms / 1000) * 1000;
}

/** The instant a wall-clock time in `zone` is. "" or an unknown zone: this
 *  computer's own time. "UTC": UTC. */
export function wallToMs(w: Wall, zone: string): number {
  const [y, mo, d, h, mi, s] = w;
  if (zone === "UTC") return Date.UTC(y, mo - 1, d, h, mi, s);
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  const first = zone ? zoneOffset(guess, zone) : NaN;
  if (Number.isNaN(first)) return new Date(y, mo - 1, d, h, mi, s).getTime();
  // Once more at the answer, for a time near a change of clocks.
  const second = zoneOffset(guess - first, zone);
  return guess - second;
}

/** A DATE-TIME or DATE value: its wall clock, whether it is a date only, and its zone. */
function when(p: Prop): { wall: Wall; dateOnly: boolean; zone: string } | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/.exec(p.value.trim());
  if (!m) return null;
  const wall: Wall = [+m[1]!, +m[2]!, +m[3]!, +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)];
  return { wall, dateOnly: !m[4], zone: m[7] ? "UTC" : (p.params.TZID ?? "") };
}

/** "PT1H30M", "P1D" (DURATION) in ms. */
function duration(v: string): number {
  const m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(v.trim());
  if (!m) return 0;
  const ms = (+(m[2] ?? 0) * 7 + +(m[3] ?? 0)) * DAY_MS + +(m[4] ?? 0) * 3_600_000 + +(m[5] ?? 0) * 60_000 + +(m[6] ?? 0) * 1000;
  return m[1] === "-" ? -ms : ms;
}

function rule(v: string, zone: string): Rule | null {
  const parts = Object.fromEntries(v.split(";").map((kv) => kv.split("=") as [string, string]).map(([k, x]) => [k.toUpperCase(), x ?? ""]));
  const freq = parts.FREQ;
  if (freq !== "DAILY" && freq !== "WEEKLY" && freq !== "MONTHLY" && freq !== "YEARLY") return null;
  // Only plain weekdays ("MO,WE"): "2TU", the second Tuesday, isn't read.
  const days = parts.BYDAY ? parts.BYDAY.split(",") : null;
  if (days && days.some((d) => !DAYS.includes(d))) return null;
  // Rules that pick by month, week number or position aren't read.
  if (["BYMONTH", "BYWEEKNO", "BYYEARDAY", "BYSETPOS", "BYMONTHDAY", "BYHOUR", "BYMINUTE"].some((k) => k in parts)) return null;
  const until = parts.UNTIL ? when({ name: "UNTIL", params: {}, value: parts.UNTIL }) : null;
  return {
    freq,
    interval: Math.max(1, Number(parts.INTERVAL) || 1),
    count: parts.COUNT ? Math.max(0, Number(parts.COUNT) || 0) : null,
    // A date-only UNTIL takes in the whole of that day.
    until: until ? wallToMs(until.wall, until.zone || zone) + (until.dateOnly ? DAY_MS - 1 : 0) : null,
    byDay: days ? days.map((d) => DAYS.indexOf(d)) : null,
    weekStart: parts.WKST && DAYS.includes(parts.WKST) ? DAYS.indexOf(parts.WKST) : 1,
  };
}

/** The timed events in an iCalendar file. */
export function parseCalendar(ics: string): CalendarEvent[] {
  const events: CalendarEvent[] = [];
  /** Occurrences moved elsewhere: "uid start-ms". */
  const moved: [string, number][] = [];
  let props: Prop[] | null = null;
  let depth = 0;
  for (const line of unfold(ics)) {
    const p = prop(line);
    if (!p) continue;
    if (p.name === "BEGIN") {
      if (p.value.toUpperCase() === "VEVENT" && depth === 0) props = [];
      else if (props) depth++; // a VALARM inside the event
      continue;
    }
    if (p.name === "END") {
      if (props && depth > 0) depth--;
      else if (props && p.value.toUpperCase() === "VEVENT") {
        const e = event(props);
        if (e?.moved) moved.push(e.moved);
        if (e?.event) events.push(e.event);
        props = null;
      }
      continue;
    }
    if (props && depth === 0) props.push(p);
  }
  for (const [uid, at] of moved) for (const e of events) if (e.uid === uid && e.rule) e.skip.add(at);
  return events;
}

function event(props: Prop[]): { event: CalendarEvent | null; moved: [string, number] | null } | null {
  const get = (n: string) => props.find((p) => p.name === n);
  const uid = get("UID")?.value.trim() ?? "";
  const startProp = get("DTSTART");
  const start = startProp && when(startProp);
  const recurrence = get("RECURRENCE-ID");
  const recurrenceAt = recurrence && when(recurrence);
  const movedFrom: [string, number] | null = recurrenceAt && uid ? [uid, wallToMs(recurrenceAt.wall, recurrenceAt.zone)] : null;
  if (!start || start.dateOnly || text(get("STATUS")?.value ?? "").toUpperCase() === "CANCELLED") return { event: null, moved: movedFrom };
  const startMs = wallToMs(start.wall, start.zone);
  const endProp = get("DTEND");
  const endAt = endProp && when(endProp);
  const durationProp = get("DURATION");
  const endMs = endAt ? wallToMs(endAt.wall, endAt.zone) : durationProp ? startMs + duration(durationProp.value) : startMs;
  const skip = new Set<number>();
  for (const ex of props.filter((p) => p.name === "EXDATE")) {
    for (const v of ex.value.split(",")) {
      const w = when({ ...ex, value: v });
      if (w) skip.add(wallToMs(w.dateOnly ? [w.wall[0], w.wall[1], w.wall[2], ...start.wall.slice(3)] as Wall : w.wall, w.zone || start.zone));
    }
  }
  const rrule = get("RRULE");
  return {
    event: {
      uid,
      summary: text(get("SUMMARY")?.value ?? "") || "Untitled event",
      location: text(get("LOCATION")?.value ?? ""),
      start: startMs,
      end: Math.max(endMs, startMs),
      zone: start.zone,
      wall: start.wall,
      // A moved occurrence is one event on its own, never a rule.
      rule: rrule && !recurrence ? rule(rrule.value, start.zone) : null,
      skip,
    },
    moved: movedFrom,
  };
}

/** A day as a number (days since 1970), from a year, month and day. */
const dayNo = (y: number, m: number, d: number) => Math.round(Date.UTC(y, m - 1, d) / DAY_MS);
const fromDayNo = (n: number): [number, number, number] => {
  const d = new Date(n * DAY_MS);
  return [d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate()];
};
const weekday = (n: number) => (((n + 4) % 7) + 7) % 7; // 1970-01-01 was a Thursday

/** Whether the rule has an occurrence on day `n` (start day `s`). */
function onDay(r: Rule, s: number, n: number, first: Wall): boolean {
  if (n < s) return false;
  const [y, m, d] = fromDayNo(n);
  const days = r.byDay ?? (r.freq === "WEEKLY" ? [weekday(s)] : null);
  if (days && !days.includes(weekday(n))) return false;
  switch (r.freq) {
    case "DAILY":
      return (n - s) % r.interval === 0;
    case "WEEKLY": {
      const weekOf = (x: number) => x - ((weekday(x) - r.weekStart + 7) % 7);
      return Math.round((weekOf(n) - weekOf(s)) / 7) % r.interval === 0;
    }
    case "MONTHLY":
      return (days ? true : d === first[2]) && ((y - first[0]) * 12 + (m - first[1])) % r.interval === 0;
    case "YEARLY":
      return (days ? m === first[1] : m === first[1] && d === first[2]) && (y - first[0]) % r.interval === 0;
  }
}

/** The occurrence on day `n`, if the rule has one there and it isn't
 *  skipped, past UNTIL, or (with COUNT) after the last. */
function occurrenceOn(e: CalendarEvent, r: Rule, n: number): Happening | null {
  const s = dayNo(e.wall[0], e.wall[1], e.wall[2]);
  if (!onDay(r, s, n, e.wall)) return null;
  const [y, m, d] = fromDayNo(n);
  const start = wallToMs([y, m, d, e.wall[3], e.wall[4], e.wall[5]], e.zone);
  if (r.until !== null && start > r.until) return null;
  if (r.count !== null) {
    // Count the occurrences up to this one (a term's worth of days, or a
    // few years: cheap enough once a minute).
    let upTo = 0;
    for (let x = s; x <= n && upTo <= r.count; x++) if (onDay(r, s, x, e.wall)) upTo++;
    if (upTo > r.count) return null;
  }
  if (e.skip.has(start)) return null;
  return { uid: e.uid, summary: e.summary, location: e.location, start, end: start + (e.end - e.start) };
}

/** Every event on at `now` (start ≤ now < end), latest start first. With
 *  `lead` (ms), those about to start too: start − lead ≤ now < end. */
export function happeningAt(events: CalendarEvent[], now: number, lead = 0): Happening[] {
  const on: Happening[] = [];
  for (const e of events) {
    const length = e.end - e.start;
    if (length <= 0 || e.start - lead > now) continue;
    if (!e.rule) {
      if (now < e.end) on.push({ uid: e.uid, summary: e.summary, location: e.location, start: e.start, end: e.end });
      continue;
    }
    if (e.rule.until !== null && e.rule.until < now - length) continue;
    // The days an occurrence that is still on could have started: today in
    // the event's own zone, back as far as the event lasts.
    // (With a lead, one starting just after midnight is tomorrow's.)
    const today = wallDay(now + lead, e.zone);
    const back = Math.ceil(length / DAY_MS) + 1;
    for (let n = today; n >= today - back; n--) {
      const o = occurrenceOn(e, e.rule, n);
      if (o && o.start - lead <= now && now < o.end) {
        on.push(o);
        break;
      }
    }
  }
  return on.sort((a, b) => b.start - a.start);
}

/** The day `ms` falls on in `zone`, as a day number. */
function wallDay(ms: number, zone: string): number {
  const off = zone === "UTC" ? 0 : zone ? zoneOffset(ms, zone) : NaN;
  const local = Number.isNaN(off) ? ms - new Date(ms).getTimezoneOffset() * 60_000 : ms + off;
  return Math.floor(local / DAY_MS);
}
