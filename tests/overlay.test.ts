// @vitest-environment jsdom
// Dialogs, menus and toasts from the keyboard (src/ui.ts): a dialog keeps
// Tab inside it and gives focus back, a menu's items are moved through
// with the arrow keys, and a message stays long enough to read.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ask, confirm, el, openOverlay, showMenu, toast, toastTime } from "../src/ui";
import { layoutNow, refusals, send } from "../src/layout-driver";
import { settingsSection } from "../src/layout/kinds";
import { onDocument } from "./on-screen";

// Each test starts with a library document on screen, as the layout has it:
// a window or menu is drawn only where the layout has a place for it.
beforeEach(() => {
  onDocument();
  refusals.length = 0;
});

const key = (k: string, o: KeyboardEventInit = {}) => document.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...o }));
afterEach(() => {
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe("a dialog", () => {
  const dialogWith = () => {
    const dialog = el("div", "dialog");
    const [first, last] = [el("button", undefined, "One"), el("button", undefined, "Two")];
    dialog.append(el("h2", undefined, "Share"), first, last);
    return { dialog, first, last };
  };

  it("keeps Tab inside it, both ways round", () => {
    const { dialog, first, last } = dialogWith();
    openOverlay(dialog, { window: { kind: "share" } });
    last.focus();
    key("Tab");
    expect(document.activeElement).toBe(first);
    key("Tab", { shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it("gives the keyboard back to what opened it", () => {
    const opener = el("button", undefined, "Open");
    document.body.append(opener);
    opener.focus();
    const { dialog, first } = dialogWith();
    const close = openOverlay(dialog, { window: { kind: "share" } });
    first.focus();
    close();
    expect(document.activeElement).toBe(opener);
  });

  it("leaves focus where closing put it on purpose", () => {
    const [opener, editor] = [el("button", undefined, "Open"), el("button", undefined, "Editor")];
    document.body.append(opener, editor);
    opener.focus();
    const { dialog, first } = dialogWith();
    const close = openOverlay(dialog, { window: { kind: "share" }, onClose: () => editor.focus() });
    first.focus();
    close();
    expect(document.activeElement).toBe(editor);
  });

  it("is a dialog named by its heading, to a screen reader", () => {
    const { dialog } = dialogWith();
    openOverlay(dialog, { window: { kind: "share" } });
    expect(dialog.getAttribute("role")).toBe("dialog");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(document.getElementById(dialog.getAttribute("aria-labelledby")!)?.textContent).toBe("Share");
  });

  it("asking before something is removed is the app's own, with the safe choice focused", async () => {
    const answer = confirm({ title: "Leave this part empty?", ok: "Remove", about: "archiveLink" });
    const dialog = document.querySelector(".confirm-dialog")!;
    expect(dialog.getAttribute("role")).toBe("alertdialog");
    expect(document.activeElement?.textContent).toBe("Cancel");
    key("Escape");
    expect(await answer).toBe(false);
  });

  it("asks for a name in the app's own dialog", async () => {
    const answer = ask({ title: "Name", value: "brief.pdf", ok: "Rename", window: { kind: "decision" } });
    const input = document.querySelector<HTMLInputElement>(".confirm-dialog input")!;
    expect(document.activeElement).toBe(input);
    input.value = "  The brief  ";
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(await answer).toBe("The brief");
  });
});

describe("a menu opened from a button", () => {
  const open = () => {
    const button = el("button", undefined, "⋮");
    document.body.append(button);
    button.focus();
    const ran: string[] = [];
    showMenu({ kind: "more" }, button, [{ label: "Rename…", run: () => ran.push("rename") }, { label: "Off", run: () => {}, disabled: true }, "sep", { label: "Remove", run: () => ran.push("remove"), danger: true }]);
    return { button, ran };
  };

  it("takes the keyboard, and the arrow keys move through what can be chosen", () => {
    open();
    expect(document.activeElement?.textContent).toBe("Rename…");
    key("ArrowDown");
    expect(document.activeElement?.textContent).toBe("Remove");
    key("ArrowDown");
    expect(document.activeElement?.textContent).toBe("Rename…");
    key("End");
    expect(document.activeElement?.textContent).toBe("Remove");
  });

  it("gives the keyboard back to its button when Escape closes it", () => {
    const { button } = open();
    key("Escape");
    expect(document.querySelector(".menu")).toBeNull();
    expect(document.activeElement).toBe(button);
  });
});

describe("a toast", () => {
  it("stays long enough to read: longer for a longer message", () => {
    vi.useFakeTimers();
    expect(toastTime("Moved to 2026")).toBe(2600);
    const long = "Couldn't reach the sharing server (the connection timed out). Your changes will be merged with everyone's when it's back.";
    toast(long);
    vi.advanceTimersByTime(2700);
    expect(document.querySelector(".toast")).not.toBeNull();
    vi.advanceTimersByTime(toastTime(long));
    expect(document.querySelector(".toast")).toBeNull();
    expect(toastTime("x".repeat(1000))).toBe(10000);
  });
});

describe("what is drawn follows the layout", () => {
  const dialog = (name: string) => {
    const d = el("div", `dialog ${name}`);
    d.append(el("h2", undefined, name), el("button", undefined, "OK"));
    return d;
  };
  const drawn = () => [...document.querySelectorAll(".dialog-overlay .dialog")].map((d) => d.classList[1]);

  it("draws a window the layout has a place for, and tells the layout when it closes", () => {
    const close = openOverlay(dialog("export"), { window: { kind: "export" } });
    expect(layoutNow().windows).toEqual([{ kind: "export" }]);
    expect(drawn()).toEqual(["export"]);
    close();
    expect(layoutNow().windows).toEqual([]);
    expect(drawn()).toEqual([]);
  });

  it("draws nothing the layout has no place for, says so, and still runs the window's clean-up", async () => {
    let closed = 0;
    openOverlay(dialog("templates"), { window: { kind: "templates" }, onClose: () => closed++ });
    expect(drawn()).toEqual([]);
    expect(layoutNow().windows).toEqual([]);
    expect(refusals.length).toBe(1);
    await Promise.resolve();
    expect(closed).toBe(1);
  });

  it("closes the open window when another takes its place, so two never sit one on the other", () => {
    let closed = 0;
    openOverlay(dialog("export"), { window: { kind: "export" }, onClose: () => closed++ });
    openOverlay(dialog("settings"), { window: { kind: "settings", section: settingsSection("general") } });
    expect(drawn()).toEqual(["settings"]);
    expect(closed).toBe(1);
    expect(layoutNow().windows.map((w) => w.kind)).toEqual(["settings"]);
  });

  it("stacks a window on the one it is opened from, and closing the lower one closes both", () => {
    const close = openOverlay(dialog("settings"), { window: { kind: "settings", section: settingsSection("help") } });
    openOverlay(dialog("licences"), { window: { kind: "licences" } });
    expect(drawn()).toEqual(["settings", "licences"]);
    close();
    expect(drawn()).toEqual([]);
    expect(layoutNow().windows).toEqual([]);
  });

  it("takes every window and the menu away when the screen changes, with nothing told to close them", () => {
    openOverlay(dialog("export"), { window: { kind: "export" } });
    send({ kind: "back", tab: { kind: "all" } });
    expect(drawn()).toEqual([]);
    const button = el("button", undefined, "Sort");
    document.body.append(button);
    showMenu({ kind: "sort" }, button, [{ label: "Last edited", run: () => {} }]);
    expect(document.querySelectorAll(".menu").length).toBe(1);
    send({ kind: "openGuide" });
    expect(document.querySelectorAll(".menu").length).toBe(0);
  });

  it("opens a menu only on a screen that has it, and one menu at a time", () => {
    const button = el("button", undefined, "⋮");
    document.body.append(button);
    showMenu({ kind: "sort" }, button, [{ label: "Last edited", run: () => {} }]);
    expect(document.querySelectorAll(".menu").length).toBe(0);
    showMenu({ kind: "more" }, button, [{ label: "Export…", run: () => {} }]);
    showMenu({ kind: "mode" }, button, [{ label: "Editing", run: () => {} }]);
    expect(document.querySelectorAll(".menu").length).toBe(1);
    expect(layoutNow().menu).toEqual({ kind: "mode" });
    key("Escape");
    expect(document.querySelectorAll(".menu").length).toBe(0);
    expect(layoutNow().menu).toBeNull();
  });

  it("closes the top window on Escape, but not the welcome", () => {
    openOverlay(dialog("export"), { window: { kind: "export" } });
    key("Escape");
    expect(drawn()).toEqual([]);
    send({ kind: "back", tab: { kind: "all" } });
    const close = openOverlay(dialog("welcome"), { window: { kind: "welcome" }, modal: true });
    key("Escape");
    expect(drawn()).toEqual(["welcome"]);
    close();
    expect(drawn()).toEqual([]);
  });

  it("sends a question's yes to the machine as its answer, and no takes only the question away", async () => {
    openOverlay(dialog("settings"), { window: { kind: "settings", section: settingsSection("local-ai") } });
    const no = confirm({ title: "Delete the model?", ok: "Delete", about: "deleteModel" });
    expect(layoutNow().windows.map((w) => w.kind)).toEqual(["settings", "confirm"]);
    [...document.querySelectorAll<HTMLButtonElement>(".confirm-dialog button")].find((b) => b.textContent === "Cancel")!.click();
    expect(await no).toBe(false);
    expect(drawn()).toEqual(["settings"]);
    const yes = confirm({ title: "Delete the model?", ok: "Delete", about: "deleteModel" });
    [...document.querySelectorAll<HTMLButtonElement>(".confirm-dialog button")].find((b) => b.textContent === "Delete")!.click();
    expect(await yes).toBe(true);
    expect(layoutNow().windows.map((w) => w.kind)).toEqual(["settings"]);
  });
});
