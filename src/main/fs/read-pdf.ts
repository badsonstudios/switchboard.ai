// The bytes of a PDF for the page view (issue 2088, DESIGN §5.37).
//
// The scope is `fs:read`'s, decided on the real path. The rest is what makes
// this narrower than "read any file as bytes": the name is checked as asked for
// and again as resolved (`spec.pdf` can be a link to something else), and the
// bytes have to say PDF too.
import { MAX_PDF_BYTES, isPdfFile, type PdfReadResult } from '../../shared/pdf';
import { readWholeFile } from './doc-image';
import type { ReadScope } from './read-scope';

/** Readers accept some junk before the header; pdf.js looks this far for it. */
const HEADER_WITHIN = 1024;

export async function readPdf(
  target: unknown,
  deps: { scope: Pick<ReadScope, 'resolve'>; cap?: number }
): Promise<PdfReadResult> {
  if (typeof target === 'string' && !isPdfFile(target)) return { ok: false, reason: 'not-a-pdf' };
  const decision = deps.scope.resolve(target);
  if (!decision.ok) return decision;
  if (!isPdfFile(decision.path)) return { ok: false, reason: 'not-a-pdf' };
  const file = await readWholeFile(decision.path, deps.cap ?? MAX_PDF_BYTES);
  if (!file.ok) return { ok: false, reason: file.reason === 'not-an-image' ? 'unreadable' : file.reason };
  if (file.body.subarray(0, HEADER_WITHIN).indexOf('%PDF-', 0, 'latin1') < 0) {
    return { ok: false, reason: 'not-a-pdf' };
  }
  // A COPY, with memory of its own: a small Buffer is a slice of Node's shared
  // pool, and sending one across the bridge can send the whole pool.
  return { ok: true, bytes: new Uint8Array(file.body) };
}
