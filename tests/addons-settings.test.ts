// @vitest-environment jsdom
// Settings → Add-ons (src/addons/app.ts addonsBox): what is installed, what
// can be, and updates beside the add-ons they are for.

import { beforeEach, expect, test, vi } from "vitest";

const manifest = (id: string, version: string) => JSON.stringify({ id, name: `The ${id}`, version, api: 1, main: "main.mjs", description: "", permissions: [], contributes: { commands: [{ id: "go", title: "Go" }] } });
const listed = (id: string, version: string) => ({ id, name: `The ${id}`, version, description: "", author: "", source: "https://example.com/s", package: "https://example.com/p.zip", sha256: "a".repeat(64) });

let catalogue: () => Promise<string>;
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn((cmd: string) => {
    if (cmd === "addons_catalogue") return catalogue();
    if (cmd === "addons_list") return Promise.resolve([{ folder: "graphs", dir: "/a/graphs", manifest: manifest("graphs", "1.0.0") }, { folder: "bad", dir: "/a/bad", manifest: "{" }]);
    return Promise.resolve(cmd === "addons_examples" ? [] : null);
  }),
}));

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

const button = (box: HTMLElement, name: string) => [...box.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === name);

beforeEach(() => vi.resetModules());

async function open() {
  const { addonsBox } = await import("../src/addons/app");
  const box = addonsBox(() => {});
  await vi.waitFor(() => expect(box.querySelector(".switch")).not.toBeNull());
  return box;
}

test("an update goes beside its add-on, without drawing its switch again", async () => {
  let answer!: (json: string) => void;
  catalogue = () => new Promise((done) => (answer = done));
  const box = await open();
  const before = box.querySelector(".switch");
  expect(box.querySelector(".placeholder")).not.toBeNull();
  answer(JSON.stringify({ addons: [listed("graphs", "1.1.0"), listed("protein", "2.0.0")] }));
  await vi.waitFor(() => expect(button(box, "Install: The protein")).toBeTruthy());
  expect(button(box, "Update to 1.1.0: The graphs")!.closest(".addon-item")!.querySelector(".switch")).toBe(before);
  expect(button(box, "Install: The graphs")).toBeUndefined();
  expect(box.querySelector(".addon-broken")!.textContent).toContain("Not working");
  expect(box.querySelector(".placeholder")).toBeNull();
});

test("a list that can't be read says so, and Look again reads it again", async () => {
  catalogue = () => Promise.reject(new Error("offline"));
  const box = await open();
  await vi.waitFor(() => expect(box.textContent).toContain("can't be reached now (offline)"));
  catalogue = () => Promise.resolve(JSON.stringify({ addons: [listed("graphs", "1.0.0")] }));
  button(box, "Look again")!.click();
  await vi.waitFor(() => expect(box.textContent).toContain("You have every add-on on the list."));
});
