import { describe, expect, it } from "vitest";
import { happeningAt, parseCalendar, wallToMs } from "../src/ics";

const cal = (...events: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", ...events, "END:VCALENDAR"].join("\r\n");
const ev = (...lines: string[]) => ["BEGIN:VEVENT", ...lines, "END:VEVENT"].join("\r\n");
const utc = (s: string) => Date.parse(s);
const on = (ics: string, at: string) => happeningAt(parseCalendar(ics), utc(at)).map((h) => h.summary);

describe("parseCalendar and happeningAt", () => {
  const meeting = cal(ev("UID:1", "SUMMARY:Stand-up", "LOCATION:Room 4\\, level 2", "DTSTART:20261206T210000Z", "DTEND:20261206T213000Z"));

  it("finds a one-off event while it is on, and not before or after", () => {
    expect(on(meeting, "2026-12-06T20:59:00Z")).toEqual([]);
    expect(on(meeting, "2026-12-06T21:00:00Z")).toEqual(["Stand-up"]);
    expect(on(meeting, "2026-12-06T21:29:59Z")).toEqual(["Stand-up"]);
    expect(on(meeting, "2026-12-06T21:30:00Z")).toEqual([]);
  });

  it("with a lead, finds an event that long before it starts, the one about to start first", () => {
    const lead = (ics: string, at: string) => happeningAt(parseCalendar(ics), utc(at), 5 * 60_000).map((h) => h.summary);
    expect(lead(meeting, "2026-12-06T20:54:59Z")).toEqual([]);
    expect(lead(meeting, "2026-12-06T20:55:00Z")).toEqual(["Stand-up"]);
    expect(lead(meeting, "2026-12-06T21:29:59Z")).toEqual(["Stand-up"]);
    expect(lead(meeting, "2026-12-06T21:30:00Z")).toEqual([]);
    // One meeting running up to the next: the next one's note, from five minutes before.
    const two = cal(ev("UID:a", "SUMMARY:First", "DTSTART:20261206T200000Z", "DTEND:20261206T210000Z"), ev("UID:b", "SUMMARY:Second", "DTSTART:20261206T210000Z", "DTEND:20261206T220000Z"));
    expect(lead(two, "2026-12-06T20:54:00Z")).toEqual(["First"]);
    expect(lead(two, "2026-12-06T20:56:00Z")).toEqual(["Second", "First"]);
    // A weekly event just after midnight (UTC), seen the evening before.
    const weekly = cal(ev("UID:c", "SUMMARY:Early", "DTSTART:20261207T000200Z", "DTEND:20261207T003000Z", "RRULE:FREQ=WEEKLY"));
    expect(lead(weekly, "2026-12-13T23:58:00Z")).toEqual(["Early"]);
    expect(lead(weekly, "2026-12-13T23:56:00Z")).toEqual([]);
  });

  it("undoes escapes and joins folded lines", () => {
    const folded = cal(ev("UID:2", "SUMMARY:A very long", "  name", "DTSTART:20261206T210000Z", "DURATION:PT1H"));
    expect(on(folded, "2026-12-06T21:10:00Z")).toEqual(["A very long name"]);
    expect(happeningAt(parseCalendar(meeting), utc("2026-12-06T21:10:00Z"))[0]?.location).toBe("Room 4, level 2");
  });

  it("reads times in a named zone", () => {
    // 10:00 in Auckland in December (NZDT, UTC+13) is 21:00 UTC the day before.
    const nz = cal(ev("UID:3", "SUMMARY:Lecture", "DTSTART;TZID=Pacific/Auckland:20261207T100000", "DTEND;TZID=Pacific/Auckland:20261207T110000"));
    expect(on(nz, "2026-12-06T21:30:00Z")).toEqual(["Lecture"]);
    expect(wallToMs([2026, 12, 7, 10, 0, 0], "Pacific/Auckland")).toBe(utc("2026-12-06T21:00:00Z"));
  });

  it("leaves out all-day and cancelled events, and alarms don't end the event", () => {
    const ics = cal(
      ev("UID:4", "SUMMARY:Holiday", "DTSTART;VALUE=DATE:20261206", "DTEND;VALUE=DATE:20261207"),
      ev("UID:5", "SUMMARY:Off", "STATUS:CANCELLED", "DTSTART:20261206T100000Z", "DTEND:20261206T110000Z"),
      ev("UID:6", "SUMMARY:Kept", "DTSTART:20261206T100000Z", "BEGIN:VALARM", "ACTION:DISPLAY", "END:VALARM", "DTEND:20261206T110000Z"),
    );
    expect(on(ics, "2026-12-06T10:30:00Z")).toEqual(["Kept"]);
  });

  describe("repeating events", () => {
    // A class Mondays and Wednesdays 14:00–15:00 UTC from Mon 2 Nov 2026, 8 times.
    const cls = (extra: string[] = [], rule = "FREQ=WEEKLY;BYDAY=MO,WE;COUNT=8") =>
      cal(ev("UID:c", "SUMMARY:SOFTENG 364", "DTSTART:20261102T140000Z", "DTEND:20261102T150000Z", `RRULE:${rule}`, ...extra));

    it("is on at each occurrence", () => {
      expect(on(cls(), "2026-11-02T14:30:00Z")).toEqual(["SOFTENG 364"]);
      expect(on(cls(), "2026-11-04T14:30:00Z")).toEqual(["SOFTENG 364"]);
      expect(on(cls(), "2026-11-05T14:30:00Z")).toEqual([]);
      expect(on(cls(), "2026-11-25T14:30:00Z")).toEqual(["SOFTENG 364"]); // the 8th
    });

    it("stops after COUNT and UNTIL", () => {
      expect(on(cls(), "2026-11-30T14:30:00Z")).toEqual([]); // would be the 9th
      expect(on(cls([], "FREQ=WEEKLY;BYDAY=MO;UNTIL=20261110T000000Z"), "2026-11-09T14:30:00Z")).toEqual(["SOFTENG 364"]);
      expect(on(cls([], "FREQ=WEEKLY;BYDAY=MO;UNTIL=20261110T000000Z"), "2026-11-16T14:30:00Z")).toEqual([]);
    });

    it("keeps to INTERVAL", () => {
      const fortnightly = cls([], "FREQ=WEEKLY;INTERVAL=2");
      expect(on(fortnightly, "2026-11-16T14:30:00Z")).toEqual(["SOFTENG 364"]);
      expect(on(fortnightly, "2026-11-09T14:30:00Z")).toEqual([]);
      expect(on(cls([], "FREQ=DAILY;INTERVAL=3"), "2026-11-05T14:30:00Z")).toEqual(["SOFTENG 364"]);
      expect(on(cls([], "FREQ=DAILY;INTERVAL=3"), "2026-11-04T14:30:00Z")).toEqual([]);
    });

    it("skips EXDATEs and occurrences moved elsewhere", () => {
      expect(on(cls(["EXDATE:20261104T140000Z"]), "2026-11-04T14:30:00Z")).toEqual([]);
      const moved = cls() + "\r\n" + cal(ev("UID:c", "RECURRENCE-ID:20261109T140000Z", "SUMMARY:SOFTENG 364 (moved)", "DTSTART:20261109T180000Z", "DTEND:20261109T190000Z"));
      expect(on(moved, "2026-11-09T14:30:00Z")).toEqual([]);
      expect(on(moved, "2026-11-09T18:30:00Z")).toEqual(["SOFTENG 364 (moved)"]);
    });

    it("keeps its wall-clock time across a change of clocks", () => {
      // 09:00 Auckland every Monday: NZST (UTC+12) in September, NZDT (UTC+13) from 27 Sep 2026.
      const weekly = cal(ev("UID:w", "SUMMARY:Tutorial", "DTSTART;TZID=Pacific/Auckland:20260914T090000", "DTEND;TZID=Pacific/Auckland:20260914T100000", "RRULE:FREQ=WEEKLY"));
      expect(on(weekly, "2026-09-13T21:30:00Z")).toEqual(["Tutorial"]); // 09:30 NZST
      expect(on(weekly, "2026-10-04T20:30:00Z")).toEqual(["Tutorial"]); // 09:30 NZDT
      expect(on(weekly, "2026-10-04T21:30:00Z")).toEqual([]); // 10:30 NZDT
    });
  });

  it("puts the latest to start first when two overlap", () => {
    const ics = cal(
      ev("UID:a", "SUMMARY:Long", "DTSTART:20261206T090000Z", "DTEND:20261206T170000Z"),
      ev("UID:b", "SUMMARY:Short", "DTSTART:20261206T100000Z", "DTEND:20261206T110000Z"),
    );
    expect(on(ics, "2026-12-06T10:30:00Z")).toEqual(["Short", "Long"]);
  });
});
