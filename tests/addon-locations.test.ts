// @vitest-environment jsdom
// A folder that syncs through an add-on (src/addons/locations.ts): what is
// asked of the add-on, in which order, and what it is never given.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { onHome } from "./on-screen";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn(async () => {}) }));

import { openUrl } from "@tauri-apps/plugin-opener";
import { addonHost } from "../src/addons/app";
import { asSent, bringingNote, locationSaid, openBridgeDialog, syncBridge, type Bridge } from "../src/addons/locations";
import { publishButton } from "../src/addons/publish-button";
import { ManifestError, parseManifest } from "../src/addons/manifest";

const manifest = (over: object = {}, location: object = {}) =>
  JSON.stringify({
    id: "wiki", name: "Wiki", version: "1.0.0", api: 4, main: "main.mjs", permissions: ["network", "location:sync"],
    contributes: { locations: [{ id: "space", title: "Our wiki", fields: [{ id: "site", label: "Site" }, { id: "token", label: "Token", secret: true }], ...location }] },
    ...over,
  });

const bridge: Bridge = { id: "b1", addon: "wiki", location: "space", title: "Our wiki: Eng", config: { space: "ENG" } };
type Change = { path: string; from: string | null; text: string | null; was: string | null };

let log: string[];
let changes: Change[];
let answers: Record<string, (p: Record<string, unknown>) => unknown>;
let sent: { path: string; text: string | null; shown: string | null }[];

beforeEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
  onHome();
  log = [];
  changes = [];
  sent = [];
  answers = { pull: () => ({ files: [] }), kept: () => ({}), push: (p) => ({ taken: (p.changes as Change[]).map((c) => ({ path: c.path, shown: c.text })) }) };
  vi.mocked(invoke).mockImplementation(async (cmd, args) => {
    if (cmd === "addons_list") return [];
    log.push(cmd);
    if (cmd === "bridge_secrets") return { token: "t" };
    if (cmd === "sync_location_now") return { result: "up to date", changed: [], with_suggestions: [] };
    if (cmd === "bridge_changes") return changes;
    if (cmd === "bridge_sent") return void sent.push(...(args as { files: typeof sent }).files);
    if (cmd === "bridge_add") return { ...bridge, id: "new" };
    return null;
  });
  vi.spyOn(addonHost, "location").mockImplementation(async (_id, method, params) => {
    log.push(`add-on ${method}`);
    return answers[method]!(params as Record<string, unknown>) as never;
  });
});

const doc = (path: string, text: string | null, from: string | null = null): Change => ({ path, from, text, was: null });
const button = async (name: string) => vi.waitFor(() => {
  const b = [...document.querySelectorAll("button")].find((x) => x.textContent === name);
  expect(b).toBeTruthy();
  return b!;
});

describe("a folder whose first documents are coming in", () => {
  it("says how many have come, then that they are being saved, then what an empty folder says", async () => {
    expect(bringingNote("Wiki", "None yet.")).toBeNull();
    let fetched!: (v: unknown) => void;
    let saved!: () => void;
    answers.pull = () => new Promise((r) => (fetched = r));
    const ok = vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation(async (cmd, args, o) => (cmd === "bridge_pulled" ? new Promise<void>((r) => (saved = r)) : ok(cmd, args, o)));
    const run = syncBridge("Wiki", bridge, false);
    await vi.waitFor(() => expect(log).toContain("add-on pull"));
    // Another add-on, another location, or nonsense changes nothing.
    addonHost.locationProgress!("other", { id: "b1", done: 1, total: 2 });
    addonHost.locationProgress!("wiki", { id: "b2", done: 1, total: 2 });
    addonHost.locationProgress!("wiki", { id: "b1", done: "x", total: 2 });
    expect(bringingNote("Wiki", "None yet.")).toBeNull();
    addonHost.locationProgress!("wiki", { id: "b1", done: 300, total: 1424 });
    const note = bringingNote("Wiki/Under", "None yet.")!;
    document.body.append(note);
    expect(note.textContent).toBe("Bringing in documents from Our wiki: Eng… 300 of 1,424");
    expect(bringingNote("Wikipedia", "")).toBeNull();
    addonHost.locationProgress!("wiki", { id: "b1", done: 1424, total: 1424 });
    expect(note.textContent).toContain("1,424 of 1,424");
    fetched({ files: [{ path: "A.md", text: "a\n" }] });
    await vi.waitFor(() => expect(note.textContent).toBe("Bringing in documents from Our wiki: Eng… Saving 1 here."));
    saved();
    await run;
    expect(note.textContent).toBe("None yet.");
    expect(bringingNote("Wiki", "None yet.")).toBeNull();
  });

  it("stops saying so when the add-on fails", async () => {
    answers.pull = () => {
      addonHost.locationProgress!("wiki", { id: "b1", done: 1, total: 9 });
      document.body.append(bringingNote("Wiki", "None yet.")!);
      throw new Error("Couldn't reach it.");
    };
    await expect(syncBridge("Wiki", bridge, false)).rejects.toThrow("Couldn't reach it.");
    expect(document.querySelector(".empty")!.textContent).toBe("None yet.");
  });
});

describe("one sync", () => {
  it("keeps what came before the add-on forgets it, then merges, then sends", async () => {
    answers.pull = () => ({ files: [{ path: "A.md", text: "a\n" }] });
    changes = [doc("B.md", "b\n")];
    await syncBridge("Wiki", bridge, false);
    expect(log).toEqual(["bridge_secrets", "add-on pull", "bridge_pulled", "add-on kept", "sync_location_now", "bridge_changes", "add-on push", "bridge_sent"]);
    expect(sent).toEqual([{ path: "B.md", from: null, text: "b\n", shown: "b\n" }]);
  });

  it("doesn't say a pull was kept when it couldn't be", async () => {
    answers.pull = () => ({ files: [{ path: "A.md", text: "a\n" }] });
    const ok = vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation(async (cmd, args, o) => {
      if (cmd === "bridge_pulled") throw new Error("disk full");
      return ok(cmd, args, o);
    });
    await expect(syncBridge("Wiki", bridge, false)).rejects.toThrow("disk full");
    expect(log).not.toContain("add-on kept");
  });

  it("records only what the add-on took, with how it is shown there", async () => {
    changes = [doc("A.md", "a\n"), doc("B.md", "b\n")];
    answers.push = () => ({ taken: [{ path: "A.md", shown: "a, there\n" }], messages: [{ path: "B.md", text: "someone is editing it" }] });
    await syncBridge("Wiki", bridge, false);
    expect(sent).toEqual([{ path: "A.md", from: null, text: "a\n", shown: "a, there\n" }]);
    expect(locationSaid("b1")).toEqual([{ path: "B.md", text: "someone is editing it" }]);
  });

  it("sends an edited document as the other side has it, with the edit", async () => {
    changes = [{ ...doc("B.md", "new $x$\n", "A.md"), was: "old $x$\n" }];
    const ok = vi.mocked(invoke).getMockImplementation()!;
    let asked: unknown;
    vi.mocked(invoke).mockImplementation(async (cmd, args, o) => (cmd === "bridge_outgoing" ? ((asked = args), "merged\n") : ok(cmd, args, o)));
    await syncBridge("Wiki", bridge, false);
    expect(asked).toMatchObject({ path: "A.md", was: asSent("old $x$\n", "standard"), text: asSent("new $x$\n", "standard") });
    expect(sent).toEqual([{ path: "B.md", from: "A.md", text: "new $x$\n", shown: "merged\n" }]);
  });

  it("holds back a document with a suggestion or a note in it", async () => {
    changes = [doc("A.md", "One <!--del-->two<!--/del--><!--add: three-->.\n"), doc("B.md", "> **Note on “one” (Ana):** why?\n"), doc("C.md", "c\n")];
    await syncBridge("Wiki", bridge, false);
    expect(sent.map((s) => s.path)).toEqual(["C.md"]);
    expect(locationSaid("b1").map((m) => m.path)).toEqual(["A.md", "B.md"]);
  });

  it("gives the add-on no hidden data, and records the document as it is here", async () => {
    const text = "# A\n\nText.\n\n<!-- simplesaurus:layout a4 -->\n";
    changes = [doc("A.md", text)];
    let given: unknown;
    answers.push = (p) => ((given = (p.changes as Change[])[0]!.text), { taken: [{ path: "A.md", shown: given }] });
    await syncBridge("Wiki", bridge, false);
    expect(given).toBe("# A\n\nText.\n");
    expect(sent[0]).toMatchObject({ text, shown: "# A\n\nText.\n" });
    const code = "```js\na()\n\n\n\nb()\n```\n\nAfter.\n";
    expect(asSent(code, "confluence")).toBe(code);
    expect(asSent("One[^a].\n\n[^a]: Two.\n", "confluence")).not.toContain("[^a]");
  });
});

describe("what needs a yes", () => {
  beforeEach(() => {
    changes = [doc("Old.md", null)];
    answers.push = (p) => (p.confirmed ? { taken: [{ path: "Old.md" }] } : { taken: [], ask: { title: "Delete 1 page?", lines: ["Old"], ok: "Delete" } });
  });

  it("waits when nobody pressed", async () => {
    await syncBridge("Wiki", bridge, false);
    expect(sent).toEqual([]);
    expect(document.querySelector('[role="alertdialog"]')).toBeNull();
    expect(locationSaid("b1")[0]!.text).toContain("Waiting for you: Delete 1 page?");
  });

  it("is asked when someone did, and sent only on yes", async () => {
    const no = syncBridge("Wiki", bridge, true);
    (await button("Cancel")).click();
    await no;
    expect(sent).toEqual([]);
    const yes = syncBridge("Wiki", bridge, true);
    (await button("Delete")).click();
    await yes;
    expect(sent).toEqual([{ path: "Old.md", from: null, text: null, shown: null }]);
  });
});

describe("a folder whose documents are published one by one", () => {
  let given: { path: string }[][];
  let flags: unknown[];
  beforeEach(() => {
    const addon = { dir: "/a", manifest: parseManifest(manifest({}, { publish: true }), "wiki") };
    vi.spyOn(addonHost, "on").mockReturnValue([addon] as never);
    given = [];
    flags = [];
    answers.push = (p) => {
      const all = p.changes as Change[];
      given.push(all);
      flags.push(p.publish);
      return { taken: all.map((c) => ({ path: c.path, shown: c.text })) };
    };
    // What the add-on took is no change any more.
    const ok = vi.mocked(invoke).getMockImplementation()!;
    vi.mocked(invoke).mockImplementation(async (cmd, args, o) => {
      if (cmd === "bridge_sent") changes = changes.filter((c) => !(args as { files: Change[] }).files.some((f) => f.path === c.path));
      if (cmd === "bridge_outgoing") return (args as { text: string }).text;
      if (cmd === "bridge_draft") {
        const path = (args as { id: string }).id.replace("Wiki/", "");
        const c = changes.find((x) => x.path === path);
        return c ? { folder: "Wiki", bridge, path, new: c.was === null } : null;
      }
      return ok(cmd, args, o);
    });
  });
  const edited = (path: string): Change => ({ path, from: null, text: "new\n", was: "old\n" });
  const open = (doc: string, save = async () => {}) => {
    const b = publishButton({ doc: () => doc, save });
    document.body.append(b.mark, b.button);
    b.look();
    return b;
  };

  it("sends no edit at a sync, pressed for or not, and says which are drafts", async () => {
    changes = [edited("A.md"), doc("B.md", "b\n")];
    await syncBridge("Wiki", bridge, false);
    await syncBridge("Wiki", bridge, true);
    expect(given).toEqual([]);
    expect(locationSaid("b1")).toEqual([{ path: null, text: "2 drafts aren't published: “A”, “B”. Open a draft to publish it." }]);
  });

  it("passes on a move with no edit, and a deletion, which aren't drafts", async () => {
    changes = [{ path: "New.md", from: "Old.md", text: "t\n", was: "t\n" }, { path: "Gone.md", from: null, text: null, was: "g\n" }, edited("A.md")];
    await syncBridge("Wiki", bridge, true);
    expect(given.flat().map((c) => c.path)).toEqual(["New.md", "Gone.md"]);
  });

  it("publishes the open document alone, saved first, and then has no button", async () => {
    changes = [edited("A.md"), edited("B.md"), { path: "Gone.md", from: null, text: null, was: "g\n" }];
    const save = vi.fn(async () => {});
    const b = open("Wiki/A.md", save);
    await vi.waitFor(() => expect(b.button.hidden).toBe(false));
    expect([b.button.textContent, b.mark.hidden]).toEqual(["Update", false]);
    b.button.click();
    expect(b.button.getAttribute("aria-busy")).toBe("true");
    await vi.waitFor(() => expect(b.button.hidden).toBe(true));
    expect(save).toHaveBeenCalled();
    expect(given.map((g) => g.map((c) => c.path))).toEqual([["A.md"]]);
    expect(flags).toEqual([true]);
    expect(changes.map((c) => c.path)).toEqual(["B.md", "Gone.md"]);
    expect(document.body.textContent).toContain("Published to Our wiki: Eng.");
  });

  it("keeps the draft and says why when it can't go out", async () => {
    changes = [doc("A.md", "a\n")];
    answers.push = () => ({ taken: [], messages: [{ path: "A.md", text: "someone changed it a moment ago." }] });
    const b = open("Wiki/A.md");
    await vi.waitFor(() => expect(b.button.textContent).toBe("Publish"));
    b.button.click();
    await vi.waitFor(() => expect(document.body.textContent).toContain("Not published: someone changed it a moment ago."));
    expect(b.button.hidden).toBe(false);
  });

  it("asks before what can't be undone, and publishes nothing on Cancel", async () => {
    changes = [edited("A.md")];
    answers.push = (p) => (p.confirmed ? { taken: [{ path: "A.md" }] } : { taken: [], ask: { title: "Replace a draft?", lines: ["A"], ok: "Send" } });
    const b = open("Wiki/A.md");
    await vi.waitFor(() => expect(b.button.hidden).toBe(false));
    b.button.click();
    (await button("Cancel")).click();
    await vi.waitFor(() => expect(document.body.textContent).toContain("Not published: Some changes weren't sent"));
    expect(changes).toHaveLength(1);
  });

  it("publishes a new page only after the page it goes under", async () => {
    changes = [doc("A.md", "a\n"), doc("A/B.md", "b\n")];
    const b = open("Wiki/A/B.md");
    await vi.waitFor(() => expect(b.button.hidden).toBe(false));
    b.button.click();
    await vi.waitFor(() => expect(document.body.textContent).toContain("Not published: publish “A” first"));
    expect(given).toEqual([]);
  });

  it("shows no button where changes go by themselves", async () => {
    vi.mocked(addonHost.on).mockReturnValue([{ dir: "/a", manifest: parseManifest(manifest(), "wiki") }] as never);
    changes = [edited("A.md")];
    const b = open("Wiki/A.md");
    await vi.waitFor(() => expect(vi.mocked(invoke).mock.calls.some(([c]) => c === "bridge_draft")).toBe(true));
    await new Promise((r) => setTimeout(r));
    expect(b.button.hidden).toBe(true);
    await syncBridge("Wiki", bridge, false);
    expect(given.flat().map((c) => c.path)).toEqual(["A.md"]);
    expect(flags).toEqual([undefined]);
  });
});

describe("connecting a folder", () => {
  it("makes the web addresses in a field's help links, opened in the browser", async () => {
    const help = "Make one at https://example.org/tokens. Not at http://example.org or javascript:alert(1).";
    const addon = { dir: "/a", manifest: parseManifest(manifest({}, { fields: [{ id: "token", label: "Token", secret: true, help }] }), "wiki") };
    openBridgeDialog(addon, addon.manifest.locations[0]!, vi.fn());
    const links = [...document.querySelectorAll<HTMLAnchorElement>(".sync-dialog a")];
    expect(links.map((a) => a.textContent)).toEqual(["https://example.org/tokens"]);
    expect(links[0]!.closest("label")!.textContent).toContain(help);
    links[0]!.click();
    await vi.waitFor(() => expect(openUrl).toHaveBeenCalledWith("https://example.org/tokens"));
  });

  it("keeps secrets apart from the rest, and says what is wrong in the form", async () => {
    const addon = { dir: "/a", manifest: parseManifest(manifest(), "wiki") };
    answers.connect = () => { throw new Error("The token was refused."); };
    openBridgeDialog(addon, addon.manifest.locations[0]!, vi.fn());
    const [site, token] = [...document.querySelectorAll<HTMLInputElement>(".sync-dialog input")];
    expect(token!.type).toBe("password");
    site!.value = "acme";
    token!.value = "s3cret";
    (await button("Connect")).click();
    await vi.waitFor(() => expect(document.querySelector('[role="status"]')!.textContent).toBe("The token was refused."));
    answers.connect = () => ({ title: "Our wiki: Eng", config: { site: "acme" }, folder: "Eng" });
    (await button("Connect")).click();
    await vi.waitFor(() => expect(log).toContain("bridge_add"));
    const args = vi.mocked(invoke).mock.calls.filter(([c]) => c === "bridge_add").at(-1)![1] as { folder: string; bridge: unknown; secrets: unknown };
    expect(args.folder).toBe("Eng");
    expect(args.secrets).toEqual({ token: "s3cret" });
    expect(JSON.stringify(args.bridge)).not.toContain("s3cret");
  });
});

describe("locations in addon.json", () => {
  it("are read, and refused without API 4, the permission or a proper form", () => {
    expect(parseManifest(manifest(), "wiki").locations[0]).toMatchObject({ id: "space", format: "standard", fields: [{ id: "site", secret: false }, { id: "token", secret: true }] });
    expect(() => parseManifest(manifest({ api: 3 }), "wiki")).toThrow(/API 4/);
    expect(() => parseManifest(manifest({ permissions: ["network"] }), "wiki")).toThrow(/location:sync/);
    expect(() => parseManifest(manifest({}, { fields: [{ id: "a", label: "A" }, { id: "a", label: "B" }] }), "wiki")).toThrow(ManifestError);
  });
});
