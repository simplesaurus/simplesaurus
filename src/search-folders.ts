// Which folders a search looks in: the ones chosen, and the ones left out.
// Shared by the search bar (library-search.ts) and `simplesaurus search`;
// the app's backend has the same rule (search.rs `Folders`), and both are
// held to the same cases (tests/search-folders.json).
//
// Only what the person chose is kept. A folder inside a chosen one goes by
// it, unless it is chosen itself: the nearest choice counts, so "only Work,
// not Work/Old" and "not Work, only Work/Plans" both mean what they say.

export interface FolderChoice {
  /** Look only in these, and what is inside them; everywhere if empty. */
  onlyIn: string[];
  /** Leave these out, and what is inside them. */
  notIn: string[];
}

export const anyFolder = (): FolderChoice => ({ onlyIn: [], notIn: [] });

/** Is the document `id` ("Work/Plans/roof.md") to be looked in? */
export function inChosen(id: string, { onlyIn, notIn }: FolderChoice): boolean {
  for (let at = id.lastIndexOf("/"); at > 0; at = id.lastIndexOf("/", at - 1)) {
    const folder = id.slice(0, at);
    if (notIn.includes(folder)) return false;
    if (onlyIn.includes(folder)) return true;
  }
  return !onlyIn.length;
}
