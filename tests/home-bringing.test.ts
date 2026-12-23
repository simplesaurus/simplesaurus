// @vitest-environment jsdom
// The home page while a folder's first documents come in from an add-on.
import { expect, it, vi } from "vitest";
import { onHome } from "./on-screen";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null), convertFileSrc: (p: string) => p, isTauri: () => false }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

import { invoke } from "@tauri-apps/api/core";
import { addonHost } from "../src/addons/app";
import { syncBridge } from "../src/addons/locations";
import { setCurrentFolder } from "../src/folder-tabs";
import { renderHome } from "../src/home";

it("says how many have come in the empty folder, and the usual words once none are coming", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.mocked(invoke).mockImplementation(async (cmd) => {
    if (cmd === "list_folders") return ["Wiki"];
    if (cmd === "sync_location_now") return { result: "up to date", changed: [], with_suggestions: [] };
    if (cmd === "bridge_secrets" || cmd === "bridge_pulled") return null;
    return []; // the home page's other lists
  });
  let fetched!: (v: unknown) => void;
  vi.spyOn(addonHost, "location").mockImplementation(async (_id, method) => (method === "pull" ? new Promise((r) => (fetched = r)) : {}) as never);
  const run = syncBridge("Wiki", { id: "b1", addon: "wiki", location: "space", title: "Our wiki", config: {} }, false);
  await vi.waitFor(() => expect(fetched).toBeTruthy());
  addonHost.locationProgress!("wiki", { id: "b1", done: 20, total: 50 });

  onHome();
  setCurrentFolder("Wiki");
  const app = document.body.appendChild(document.createElement("div"));
  await renderHome(app);
  const empty = () => document.querySelector(".empty")?.textContent;
  await vi.waitFor(() => expect(empty()).toBe("Bringing in documents from Our wiki… 20 of 50"));
  addonHost.locationProgress!("wiki", { id: "b1", done: 40, total: 50 });
  expect(empty()).toBe("Bringing in documents from Our wiki… 40 of 50");
  fetched({ files: [] });
  await run;
  expect(empty()).toMatch(/^No documents in this folder yet/);
});
