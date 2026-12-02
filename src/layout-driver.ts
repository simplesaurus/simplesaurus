// The layout the app is in, and the one way to change it.
//
// src/layout/ says what the layouts are and which follows which; it knows
// nothing of the page. This file holds the layout the window is in now.
// Whatever happens is sent here as an event, the machine works out the
// layout that follows, and whoever draws part of the frame hears of the
// change. Nothing here waits: sending an event is over before it returns.

import type { LayoutEvent } from "./layout/events";
import { initialLayout, type Layout } from "./layout/layout";
import { step } from "./layout/step";

type Heard = (now: Layout, was: Layout, by: LayoutEvent) => void;

let layout: Layout = initialLayout({ kind: "all" });
const hearers: Heard[] = [];

/** The layout now. */
export const layoutNow = (): Layout => layout;

/** Something happened: the layout that follows, which may be the same one. */
export function send(event: LayoutEvent): Layout {
  const was = layout;
  const next = step(was, event);
  if (next === was) return was;
  layout = next;
  for (const hear of [...hearers]) hear(next, was, event);
  return next;
}

/** Hear of every change of layout. Returns the way to stop. */
export function onLayout(hear: Heard): () => void {
  hearers.push(hear);
  return () => void hearers.splice(hearers.indexOf(hear), 1);
}

/** Put the machine in `to` without an event: where the app starts, and
 *  where the page knows a fact the machine was never sent. Nobody hears
 *  of it, since nothing on screen is meant to change. */
export function putLayout(to: Layout) {
  layout = to;
}
