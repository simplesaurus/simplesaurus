// @vitest-environment jsdom
// Buttons act when pressed (ui.ts installFastPress). A button inside a
// button, such as a folder tab's ⋯, is the one pressed.
import { describe, expect, it } from "vitest";
import { installFastPress } from "../src/ui";

describe("pressing a button", () => {
  it("presses the innermost one, once, and not the button around it", () => {
    installFastPress();
    const tab = document.createElement("button");
    const more = document.createElement("span");
    more.setAttribute("role", "button");
    tab.append("Work", more);
    document.body.append(tab);
    const pressed: string[] = [];
    tab.addEventListener("click", () => pressed.push("tab"));
    more.addEventListener("click", (e) => {
      e.stopPropagation();
      pressed.push("more");
    });
    const press = (el: HTMLElement) => {
      el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: 0 }));
      // The click from letting go: already acted on.
      el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, detail: 1 }));
    };
    press(more);
    expect(pressed).toEqual(["more"]);
    press(tab);
    expect(pressed).toEqual(["more", "tab"]);
  });
});
