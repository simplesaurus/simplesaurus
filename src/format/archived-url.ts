// The Internet Archive's addresses: a copy names the page it is a copy of
// (format/archive.ts). Nothing imported, so anything can use it.

/** An archived copy: https://web.archive.org/web/<when>[flags]/<original>. */
export const ARCHIVED = /^https?:\/\/web\.archive\.org\/web\/(\d{4,14})([a-z]{2}_)?\/(.+)$/i;

export const isArchived = (url: string) => ARCHIVED.test(url.trim());

/** The page an address is a copy of; the address itself when it isn't one. */
export function originalOf(url: string): string {
  const m = ARCHIVED.exec(url.trim());
  if (!m) return url;
  // The archive writes "https:/x" for "https://x" in some links.
  return m[3].replace(/^(https?):\/(?!\/)/i, "$1://");
}

/** "…/web/20261116044838/…" -> [2026, 11, 16]. */
export function archivedOn(copy: string): [number, number, number] | null {
  const m = /\/web\/(\d{4})(\d{2})(\d{2})/.exec(copy);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}
