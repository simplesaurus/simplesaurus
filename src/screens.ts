// A document's screen made ahead of opening it (app.ts `prepare`,
// `showOpening`): whether the one made fits the document being opened.

export type DocRole = "host" | "edit" | "suggest" | "view";

/** A screen made ahead: for document `id` ("*": the next one opened,
 *  whatever its id turns out to be), built for `role`. */
export interface Made {
  id: string;
  builtIn: boolean;
  role: DocRole;
  /** Built for a file outside the library, which has no history, sharing or
   *  trash. */
  outside: boolean;
}

/** Whether the screen `made` ahead can be the screen of document `id`,
 *  opened by someone with `role` there. A screen's bar is built for a
 *  role (who may edit, suggest or only read), so one made before the
 *  document's place was known (a new document, which may land in the
 *  organisation's folder, or outside the library) fits only if the role
 *  turned out the same, and whether it is one of the library's;
 *  otherwise a fresh one is built. A guest's screen is never made ahead. */
export function screenFits(made: Made | null, want: { id: string; builtIn: boolean; role: DocRole; outside: boolean; guest: boolean }): boolean {
  return !!made && !want.guest && (made.id === want.id || made.id === "*") && made.builtIn === want.builtIn && made.role === want.role && made.outside === want.outside;
}
