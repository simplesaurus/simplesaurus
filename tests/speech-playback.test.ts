// @vitest-environment jsdom
import { invoke } from "@tauri-apps/api/core";
import { expect, it, vi } from "vitest";
import { speak } from "../src/a11y/speech";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

it("holds the current sentence until native playback finishes, and never advances after stop", async () => {
  let finish!: (done: boolean) => void;
  const playback = () => new Promise<boolean>((resolve) => { finish = resolve; });
  vi.mocked(invoke).mockImplementationOnce(playback).mockImplementationOnce(playback).mockResolvedValue(undefined);
  const mark = vi.fn();
  const end = vi.fn();
  const reading = speak("First sentence. Then another. Last one.", mark, end);
  await Promise.resolve();
  expect(mark.mock.calls).toEqual([[0, 1]]);
  expect(invoke).toHaveBeenLastCalledWith("speak", { text: "First sentence." });
  finish(true);
  await Promise.resolve();
  expect(mark.mock.calls).toEqual([[0, 1], [2, 3]]);
  expect(invoke).toHaveBeenLastCalledWith("speak", { text: "Then another." });
  reading.stop();
  finish(true);
  await Promise.resolve();
  expect(mark).toHaveBeenCalledTimes(2);
  expect(end.mock.calls).toEqual([["stopped"]]);
});
