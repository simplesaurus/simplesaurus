// The on-screen keyboard comes up when a text field is tapped, and not when
// a button is. On Linux the system can't tell which it was, so the app says
// (src-tauri touch.rs has why); elsewhere the command does nothing.

import { invoke } from "@tauri-apps/api/core";

/** Kinds of `<input>` that aren't typed in. */
const NOT_TYPED = new Set(["button", "checkbox", "color", "file", "image", "radio", "range", "reset", "submit"]);

/** The field a press on `target` types in, if it does: not a button inside
 *  the document's text, nor a field that can't be changed. */
export function typedIn(target: EventTarget | null): HTMLElement | null {
  const at = target instanceof Element ? target.closest<HTMLElement>("input, textarea, button, a, select, [contenteditable]") : null;
  if (!at) return null;
  if (at instanceof HTMLInputElement) return at.readOnly || at.disabled || NOT_TYPED.has(at.type) ? null : at;
  if (at instanceof HTMLTextAreaElement) return at.readOnly || at.disabled ? null : at;
  const editable = at.getAttribute("contenteditable");
  return editable !== null && editable !== "false" ? at : null;
}

/** WebKitGTK follows a tap with a mouse's press and click of its own: within
 *  this long of the finger lifting (ms), they are the tap's. */
const TAP = 500;

export function watchTouchKeyboard(show: () => void = () => void invoke("show_touch_keyboard").catch(() => {})) {
  let lifted = -Infinity;
  const touched = (e: PointerEvent) => e.pointerType === "touch" && (lifted = e.timeStamp);
  addEventListener("pointerup", touched, true);
  // A click, so a scroll that starts on the text doesn't count.
  addEventListener("click", (e) => e.timeStamp - lifted < TAP && typedIn(e.target) && show(), true);
}
