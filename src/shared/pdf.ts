// A PDF, across the bridge (issue 2088, DESIGN §5.37).
//
// `fs:read` answers TEXT, so a PDF's bytes have a channel of their own,
// `fs:readPdf`. It is narrower than `fs:read` in what it will open: the same
// read scope, and then only a file that is a PDF by name AND by content.
import type { FileReadRefusal } from './ipc/fs';

/** The most main will read for one PDF. A larger one gets the card, which says so. */
export const MAX_PDF_BYTES = 50 * 1024 * 1024;

export type PdfReadRefusal =
  | FileReadRefusal
  /** the name or the bytes say it is something else */
  | 'not-a-pdf'
  | 'too-large';

export type PdfReadResult =
  | { readonly ok: true; readonly bytes: Uint8Array }
  | { readonly ok: false; readonly reason: PdfReadRefusal };

/** Is this a PDF by name? */
export function isPdfFile(filePath: string): boolean {
  return /[.]pdf$/i.test(filePath);
}
