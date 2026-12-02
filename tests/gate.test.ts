// Which crates' Rust tests the gate runs (scripts/gate.mjs): those the
// change touches, so a change to the window alone doesn't wait for them.
import { describe, expect, it } from "vitest";
// @ts-expect-error a script, without types
import { cratesToTest, failedNoTest } from "../scripts/gate.mjs";

describe("the Rust tests the gate runs", () => {
  it("are those of each crate with a changed file, and none for a change to the window alone", () => {
    expect(cratesToTest(["src/app.ts", "tests/find.test.ts"])).toEqual([]);
    expect(cratesToTest(["src-tauri/src/lib.rs", "src/app.ts"])).toEqual(["src-tauri"]);
    expect(cratesToTest(["ai/src/main.rs"])).toEqual(["ai"]);
  });

  it("are the relay's and the server's together when either changed, as they share code", () => {
    expect(cratesToTest(["relay/src/lib.rs"])).toEqual(["relay", "server"]);
    expect(cratesToTest(["server/src/state.rs"])).toEqual(["relay", "server"]);
  });

  it("are every crate's when what changed can't be told", () => {
    expect(cratesToTest(null)).toEqual(["src-tauri", "relay", "server", "ai"]);
  });

  it("aren't set off by a file that only starts like a crate's folder", () => {
    expect(cratesToTest(["src-tauri-notes.md", "aid/x.rs"])).toEqual([]);
  });

  it("runs the tests again only when the run failed no test, never when one failed or there is no report", () => {
    expect(failedNoTest({ numTotalTests: 1033, numFailedTests: 0, numFailedTestSuites: 0 })).toBe(true);
    expect(failedNoTest({ numTotalTests: 1033, numFailedTests: 1, numFailedTestSuites: 1 })).toBe(false);
    expect(failedNoTest({ numTotalTests: 1033, numFailedTests: 0, numFailedTestSuites: 1 })).toBe(false);
    expect(failedNoTest({ numTotalTests: 0, numFailedTests: 0, numFailedTestSuites: 0 })).toBe(false);
    expect(failedNoTest(null)).toBe(false);
  });
});
