// What the window remembers under a document's id follows it when the id
// changes (a new title, a move, its folder renamed) and goes when it goes to
// the trash. The backend does the same for the files kept beside a document
// (`side_files_moved` in library.rs). No imports: the home page uses it.

/** Where the attachments panel remembers, per document, that it was open. */
export const ATTACHMENTS_OPEN = "simplesaurus:attach-open";

/** Whether `id` is `from` (a document) or inside it (a folder). */
const under = (id: string, from: string) => id === from || id.startsWith(`${from}/`);

/** `keys` with every key under `from` moved to `to` (or dropped, null);
 *  null when no key was under `from`. */
export function movedKeys<T>(keys: Record<string, T>, from: string, to: string | null): Record<string, T> | null {
  if (!Object.keys(keys).some((k) => under(k, from))) return null;
  const out: Record<string, T> = {};
  for (const [k, v] of Object.entries(keys)) {
    if (!under(k, from)) out[k] = v;
    else if (to !== null) out[to + k.slice(from.length)] = v;
  }
  return out;
}

/** The attachments panel's open flags follow a move (see `movedKeys`). */
export function moveAttachmentFlags(from: string, to: string | null) {
  try {
    const moved = movedKeys(JSON.parse(localStorage.getItem(ATTACHMENTS_OPEN) ?? "{}"), from, to);
    if (moved) localStorage.setItem(ATTACHMENTS_OPEN, JSON.stringify(moved));
  } catch {
    /* not remembered */
  }
}
