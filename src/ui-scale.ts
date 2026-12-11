// Zoom the desktop webview rather than stretching the DOM: pointer events,
// selection rectangles and the page fitter then all use the same CSS pixels.
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { inOrder } from "./in-order";

export const UI_SCALES = [75, 90, 100, 125, 150, 175, 200] as const;
export type UiScale = (typeof UI_SCALES)[number];
export const uiScale = (value: unknown): UiScale => UI_SCALES.find((scale) => scale === value) ?? 100;

// Browser guests have an IPC shim but no native webview to zoom.
export const canScaleUi = () => "__TAURI_INTERNALS__" in window && !document.documentElement.classList.contains("guest");
let applied: UiScale = 100;

export async function applyUiScale(percent: UiScale) {
  if (!canScaleUi()) return;
  await inOrder("ui-scale", async () => {
    if (applied === percent) return;
    await getCurrentWebview().setZoom(percent / 100);
    applied = percent;
    window.dispatchEvent(new Event("simplesaurus:ui-scale"));
  });
}

// A native child is placed in window logical units. The OS already accounts
// for display scaling, so only undo the main webview's CSS-to-window zoom.
export function nativeBounds(rect: DOMRect) {
  const factor = applied / 100;
  return { x: rect.left * factor, y: rect.top * factor, width: Math.max(1, rect.width * factor), height: Math.max(1, rect.height * factor) };
}
