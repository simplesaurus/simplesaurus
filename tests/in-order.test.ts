import { describe, expect, it } from "vitest";
import { inOrder } from "../src/in-order";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("inOrder", () => {
  it("runs saves to one file one after another, in the order asked", async () => {
    const done: string[] = [];
    await Promise.all([
      inOrder("a", async () => { await wait(30); done.push("first"); }),
      inOrder("a", async () => { done.push("second"); }),
    ]);
    expect(done).toEqual(["first", "second"]);
  });

  it("goes on after a save that failed, and passes its error on", async () => {
    const failed = inOrder("b", async () => { throw new Error("disk"); });
    const next = inOrder("b", async () => "saved");
    await expect(failed).rejects.toThrow("disk");
    await expect(next).resolves.toBe("saved");
  });

  it("doesn't hold up other files", async () => {
    const done: string[] = [];
    await Promise.all([
      inOrder("c", async () => { await wait(30); done.push("c"); }),
      inOrder("d", async () => { done.push("d"); }),
    ]);
    expect(done).toEqual(["d", "c"]);
  });
});
