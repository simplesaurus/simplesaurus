// Laws of the record of AI use (src/format/ai-use.ts): which Claude
// sessions wrote to a document, kept in a hidden block, and the sentence
// in the text that says so. The command adds to the record on every write,
// from many sessions over weeks, so the list must come back from the file
// as it went in, a write must change only its own session's line, and the
// author's own words after the command's sentence must never be lost.
// An acknowledgement that named the wrong session, or dropped one, would
// be a false statement in someone's work. tests/cli-ai-use.test.ts checks
// the writes someone thought of; here fast-check makes the sessions and
// the order of the writes.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { AI_LINE, AI_SENTENCE, aiKey, aiSessionsBody, aiStatement, authorsPart, mainAuthors, parseAiSessions, recordSession, type AiSession } from "../src/format/ai-use";
import { parseMeta, writeMeta } from "../src/format/meta";
import { RUNS } from "./gen/runs";

const date = fc.tuple(fc.integer({ min: 2025, max: 2027 }), fc.integer({ min: 1, max: 12 }), fc.integer({ min: 1, max: 28 })).map(([y, m, d]) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`);
const model = fc.constantFrom("claude-opus-5-5", "claude-sonnet-4-5-20250929", "fable", "claude-haiku-4-5");
const url = fc.option(fc.constantFrom("https://claude.ai/code/session_01AbC-d_9", "https://claude.ai/code/session_xyz"), { nil: null });

const session: fc.Arbitrary<AiSession> = fc.record({ id: fc.uuid(), words: fc.nat({ max: 5000 }), reviews: fc.nat({ max: 40 }), first: date, last: date, url, models: fc.uniqueArray(model, { maxLength: 3 }) });
/** The sessions of one document: no two with the same id. */
const sessions = fc.uniqueArray(session, { selector: (s) => s.id, maxLength: 5 });

/** A write through the command: by a session already there or a new one. */
const write = fc.record({ who: fc.nat({ max: 6 }), words: fc.integer({ min: -5, max: 900 }), reviews: fc.integer({ min: -2, max: 9 }), date, url, model: fc.option(model, { nil: null }) });
const ids = ["5fa0040a-339a-4268-a666-606bb71ab8ed", "238c32cd-0b1e-4c55-9d3e-2a1f0e6c9b77", "0aa0040a-0000-4268-a666-606bb71ab8ed"];

describe("the laws of the record of AI use", () => {
  it("the list of sessions is read back from its hidden block as it was written", () => {
    fc.assert(
      fc.property(sessions, (list) => {
        expect(parseAiSessions(aiSessionsBody(list))).toEqual(list);
        expect(parseAiSessions(parseMeta(writeMeta("ai", "", aiSessionsBody(list)))?.body)).toEqual(list);
        expect(aiSessionsBody(list).split("\n").filter(Boolean).length).toBe(list.length);
      }),
      { numRuns: RUNS },
    );
  });

  it("a write changes its own session's line and no other: one line a session, words and reviews only ever added, the first day kept and the last day the day of the write, each model named once; and a write of nothing, made twice, is as made once", () => {
    fc.assert(
      fc.property(sessions, fc.array(write, { minLength: 1, maxLength: 5 }), (start, writes) => {
        let list = start;
        for (const w of writes) {
          const id = list[w.who]?.id ?? ids[w.who % ids.length] ?? "";
          const before = list.find((s) => s.id === id);
          const after = recordSession(list, { ...w, id });
          const now = after.find((s) => s.id === id);
          const nothing = { ...w, id, words: 0, reviews: 0 };
          expect({
            // The others are as they were, in their places.
            others: after.filter((s) => s.id !== id),
            order: after.map((s) => s.id),
            now,
            // Still a list the file gives back.
            read: parseAiSessions(aiSessionsBody(after)),
            twice: recordSession(recordSession(after, nothing), nothing),
          }).toEqual({
            others: list.filter((s) => s.id !== id),
            order: before ? list.map((s) => s.id) : [...list.map((s) => s.id), id],
            now: {
              id,
              words: (before?.words ?? 0) + Math.max(0, w.words),
              reviews: (before?.reviews ?? 0) + Math.max(0, w.reviews),
              first: before?.first ?? w.date,
              last: w.date,
              url: w.url ?? before?.url ?? null,
              models: [...new Set([...(before?.models ?? []), ...(w.model ? [w.model] : [])])],
            },
            read: after,
            twice: recordSession(after, nothing),
          });
          list = after;
        }
      }),
      { numRuns: RUNS },
    );
  });

  it("the sentence cites every session that wrote or reviewed, once, writers first, and no session that did neither; whatever the author wrote after it is theirs, and is read back", () => {
    const own = fc.constantFrom("", "I checked every claim.", "Claude drafted section 2. I rewrote it.", "Used for grammar only (v2.1).");
    fc.assert(
      fc.property(sessions, own, (list, words) => {
        const sentence = aiStatement(list);
        const wrote = list.filter((s) => s.words > 0);
        const reviewed = list.filter((s) => s.words === 0 && s.reviews > 0);
        expect(sentence === null).toBe(!wrote.length && !reviewed.length);
        if (sentence === null) return;
        const cited = [...sentence.matchAll(/\[\^([^\]]+)\]/g)].map((m) => m[1]);
        expect(cited).toEqual([...wrote, ...reviewed].map(aiKey));
        // The command finds its own sentence again, and the author's words after it.
        const paragraph = `${sentence}${words ? ` ${words}` : ""}`;
        expect(AI_LINE.exec(`Text.\n\n${paragraph}\n`)?.[0]).toBe(paragraph);
        expect(AI_SENTENCE.exec(paragraph)?.[0]).toBe(sentence);
        expect(authorsPart(paragraph)).toBe(words);
      }),
      { numRuns: RUNS },
    );
  });

  it("the main authors are the sessions that added a quarter or more of the words agents added, the one that added most first", () => {
    fc.assert(
      fc.property(sessions, (list) => {
        const total = list.reduce((n, s) => n + s.words, 0);
        const main = mainAuthors(list);
        expect(new Set(main)).toEqual(new Set(list.filter((s) => s.words > 0 && s.words >= total / 4)));
        expect(main.map((s) => s.words)).toEqual(main.map((s) => s.words).sort((a, b) => b - a));
        expect(main.length).toBeLessThanOrEqual(4);
      }),
      { numRuns: RUNS },
    );
  });
});
