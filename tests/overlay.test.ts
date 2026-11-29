// @vitest-environment jsdom
// Dialogs, menus and toasts from the keyboard (src/ui.ts): a dialog keeps
// Tab inside it and gives focus back, a menu's items are moved through
// with the arrow keys, and a message stays long enough to read.
import { afterEach, describe, expect, it, vi } from "vitest";
import { ask, confirm, el, openOverlay, showMenu, toast, toastTime } from "../src/ui";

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
    openOverlay(dialog);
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
    const close = openOverlay(dialog);
    first.focus();
    close();
    expect(document.activeElement).toBe(opener);
  });

  it("leaves focus where closing put it on purpose", () => {
    const [opener, editor] = [el("button", undefined, "Open"), el("button", undefined, "Editor")];
    document.body.append(opener, editor);
    opener.focus();
    const { dialog, first } = dialogWith();
    const close = openOverlay(dialog, { onClose: () => editor.focus() });
    first.focus();
    close();
    expect(document.activeElement).toBe(editor);
  });

  it("is a dialog named by its heading, to a screen reader", () => {
    const { dialog } = dialogWith();
    openOverlay(dialog);
    expect(dialog.getAttribute("role")).toBe("dialog");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(document.getElementById(dialog.getAttribute("aria-labelledby")!)?.textContent).toBe("Share");
  });

  it("asking before something is removed is the app's own, with the safe choice focused", async () => {
    const answer = confirm({ title: "Remove this source?", ok: "Remove" });
    const dialog = document.querySelector(".confirm-dialog")!;
    expect(dialog.getAttribute("role")).toBe("alertdialog");
    expect(document.activeElement?.textContent).toBe("Cancel");
    key("Escape");
    expect(await answer).toBe(false);
  });

  it("asks for a name in the app's own dialog", async () => {
    const answer = ask({ title: "Name", value: "brief.pdf", ok: "Rename" });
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
    showMenu(button, [{ label: "Rename…", run: () => ran.push("rename") }, { label: "Off", run: () => {}, disabled: true }, "sep", { label: "Remove", run: () => ran.push("remove"), danger: true }]);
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
