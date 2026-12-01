const BLANK = /\r?\n\r?\n/;
const toLf = (s: string): string => s.replace(/\r\n/g, "\n");
const toCrlf = (s: string): string => toLf(s).replace(/\n/g, "\r\n");

function split(text: string): { head: string; body: string; blank: boolean } {
  const m = BLANK.exec(text);
  if (!m) return { head: text, body: "", blank: false };
  return { head: text.slice(0, m.index), body: text.slice(m.index + m[0].length), blank: true };
}

/**
 * The editor holds LF text while raw messages use CRLF. Headers are normalised to CRLF; a body that
 * only differs by line endings keeps its original bytes, so a header edit cannot corrupt a CRLF
 * body such as a multipart upload. `edited` is false when nothing but line endings changed.
 */
export function reconcileDraft(
  originalRaw: string,
  editedText: string,
): { text: string; edited: boolean } {
  const orig = split(originalRaw);
  const edit = split(editedText);
  const sameHead = toCrlf(orig.head) === toCrlf(edit.head);
  const sameBody = toLf(orig.body) === toLf(edit.body);
  if (sameHead && sameBody && orig.blank === edit.blank) {
    return { text: originalRaw, edited: false };
  }
  const body = sameBody ? orig.body : edit.body;
  return {
    text: toCrlf(edit.head) + (edit.blank ? "\r\n\r\n" : "") + body,
    edited: true,
  };
}
