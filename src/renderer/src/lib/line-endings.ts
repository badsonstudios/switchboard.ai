// Which line endings a file uses, for the editor's status bar (E43 step 2).
//
// Read from the text main sent, not from Monaco: a model normalises a mixed file
// to one ending as it is created, and "mixed" is the answer worth showing.

export type LineEndings = 'LF' | 'CRLF' | 'mixed';

/** The file's line endings, or null for a file with only one line. */
export function lineEndingsOf(text: string): LineEndings | null {
  let lf = false;
  let crlf = false;
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) {
    if (i > 0 && text[i - 1] === '\r') crlf = true;
    else lf = true;
    if (lf && crlf) return 'mixed';
  }
  return crlf ? 'CRLF' : lf ? 'LF' : null;
}
