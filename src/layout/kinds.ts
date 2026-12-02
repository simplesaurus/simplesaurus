// Named kinds of string for the layout.
//
// A document's id, a folder's path, a source's id and a Settings section's
// id are all strings when the app runs. Here each one has its own type, so
// the compiler stops a folder's path being passed where a document's id is
// wanted. The types exist only while compiling: at run time each value is
// the plain string it always was.
//
// Each kind is made by the one function below it. Call these where a value
// first arrives (read from disk, from the native app, or typed in a test)
// and pass the typed value around from there.

declare const kind: unique symbol;
type Kind<Name extends string> = string & { readonly [kind]: Name };

/** A document's id: its path in the library, or its full path for a file
 *  outside the library. */
export type DocId = Kind<"DocId">;
export const docId = (text: string) => text as DocId;

/** A folder's path in the library, such as "2026/jan". */
export type FolderPath = Kind<"FolderPath">;
export const folderPath = (text: string) => text as FolderPath;

/** A source shown in the panel beside a document: its address or label. */
export type SourceId = Kind<"SourceId">;
export const sourceId = (text: string) => text as SourceId;

/** A section of the Settings window, such as "general" or "local-ai". The
 *  list of sections belongs to Settings; the layout only carries the id. */
export type SettingsSection = Kind<"SettingsSection">;
export const settingsSection = (text: string) => text as SettingsSection;
