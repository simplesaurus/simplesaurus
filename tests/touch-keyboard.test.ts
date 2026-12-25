// @vitest-environment jsdom
// The on-screen keyboard is asked for by a tap in a text field, and by
// nothing else (src/touch-keyboard.ts).
import { beforeAll, beforeEach, expect, it } from "vitest";
import { watchTouchKeyboard } from "../src/touch-keyboard";

let shown = 0;
beforeAll(() => watchTouchKeyboard(() => shown++));
beforeEach(() => {
  shown = 0;
  document.body.innerHTML = `
    <button id="button"><span id="icon"></span></button>
    <input id="input"><input id="box" type="checkbox"><input id="fixed" readonly><textarea id="area"></textarea>
    <div contenteditable="true"><p id="text">Text <a id="link" href="#x">link</a></p><div contenteditable="false" id="widget">Figure<button id="edit">Edit</button></div></div>
    <div contenteditable="false"><p id="read">Reading only</p></div>`;
});

function press(id: string, kind: "touch" | "mouse", click = true) {
  const at = document.getElementById(id)!;
  const e = new MouseEvent("pointerup", { bubbles: true });
  Object.defineProperty(e, "pointerType", { value: kind });
  at.dispatchEvent(e);
  if (click) at.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
  return shown;
}

it.each(["input", "area", "text"])("a tap on the %s asks for it", (id) => expect(press(id, "touch")).toBe(1));
it.each(["button", "icon", "box", "fixed", "link", "widget", "edit", "read"])("a tap on the %s doesn't", (id) => expect(press(id, "touch")).toBe(0));
it("scrolling over the text doesn't", () => expect(press("text", "touch", false)).toBe(0));
it("a mouse's click doesn't", async () => {
  await new Promise((r) => setTimeout(r, 550));
  expect(press("input", "mouse")).toBe(0);
});
