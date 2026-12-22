// Text files as other programs write them: Notepad's byte order mark and
// CRLF line endings, PowerShell's UTF-16. The command works on plain text
// (no mark, "\n") and writes a document back in the form its file had, so
// an edit changes only what it edits.

const BOM = "\ufeff";

/** The text in `bytes`: UTF-8, or UTF-16 when it starts with that mark
 *  (what `>` and Out-File write in Windows PowerShell). No mark is kept. */
export function decodeText(bytes: Uint8Array): string {
  const [a, b] = bytes;
  const as = a === 0xff && b === 0xfe ? "utf-16le" : a === 0xfe && b === 0xff ? "utf-16be" : "utf-8";
  return new TextDecoder(as).decode(bytes);
}

/** A document's text without its file's form. */
export const plainText = (text: string): string => (text.startsWith(BOM) ? text.slice(1) : text).replaceAll("\r\n", "\n");

/** `text` (plain) in the form of `file`, the text it replaces: its byte
 *  order mark, and CRLF where most of its lines end so. */
export function likeFile(text: string, file: string): string {
  const crlf = file.split("\r\n").length - 1;
  const lines = file.split("\n").length - 1;
  return (file.startsWith(BOM) ? BOM : "") + (crlf * 2 > lines ? text.replaceAll("\n", "\r\n") : text);
}

/** Whether piped text looks as if letters were lost on the way: Windows
 *  PowerShell 5.1 sends "?" for every letter outside ASCII unless told
 *  otherwise. Only a guess, for a warning: "??" or a "?" inside a word, in
 *  text with nothing but ASCII in it, web addresses aside. */
export function questionMarksForLetters(text: string): boolean {
  // eslint-disable-next-line no-control-regex
  if (/[^\x00-\x7f]/.test(text)) return false;
  return /\?{2,}|[a-z]\?[a-z]/i.test(text.replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, " "));
}
