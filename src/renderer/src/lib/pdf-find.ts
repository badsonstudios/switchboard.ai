// Find over every page of a PDF (issue 2088), not only the one on screen.
//
// The pages are read one after another through the worker, so a long document
// answers in a moment rather than at once, and a newer search stops an older one.
// One that was stopped answers with what it had: a closed PDF never answers, and
// the find bar must not be left waiting for it.
import type { FindQuery } from '../extensibility/contributions';
import { MATCH_CAP, matcher, type DocumentMatch, type DocumentSearchResult } from './document-find';
import type { OpenPdf } from './pdf-document';

/** Where a match is: characters `from` to `to` of the page's joined text. */
export interface PdfHit {
  readonly page: number;
  readonly from: number;
  readonly to: number;
}

export interface PdfSearch extends DocumentSearchResult {
  readonly hits: readonly PdfHit[];
}

/** The most pages one search reads; past it the answer says there may be more. */
export const MAX_FIND_PAGES = 2_000;
/** Text kept either side of a match for the results list. */
const AROUND = 200;

export async function searchPdf(
  pdf: Pick<OpenPdf, 'pages' | 'text'>,
  query: FindQuery,
  signal: AbortSignal
): Promise<PdfSearch> {
  const matches: DocumentMatch[] = [];
  const hits: PdfHit[] = [];
  const stopped = new Promise<null>((done) => {
    if (signal.aborted) done(null);
    signal.addEventListener('abort', () => done(null), { once: true });
  });
  const re = matcher(query.term, query);
  if (!re) return { matches, hits, truncated: false };
  for (let page = 1; page <= pdf.pages; page += 1) {
    if (page > MAX_FIND_PAGES) return { matches, hits, truncated: true };
    const read = await Promise.race([pdf.text(page), stopped]);
    if (!read || signal.aborted) return { matches, hits, truncated: true };
    const { text } = read;
    for (const found of text.matchAll(re)) {
      if (hits.length >= MATCH_CAP) return { matches, hits, truncated: true };
      const from = found.index;
      const to = from + found[0].length;
      const start = Math.max(0, from - AROUND);
      matches.push({ text: text.slice(start, to + AROUND), offset: from - start, length: to - from });
      hits.push({ page, from, to });
    }
  }
  return { matches, hits, truncated: false };
}

/** Which parts of which items a match covers. */
export function itemsOf(
  hit: Pick<PdfHit, 'from' | 'to'>,
  starts: readonly number[],
  lengths: readonly number[]
): { item: number; from: number; to: number }[] {
  const out: { item: number; from: number; to: number }[] = [];
  for (let i = 0; i < starts.length && starts[i] < hit.to; i += 1) {
    const from = Math.max(0, hit.from - starts[i]);
    const to = Math.min(lengths[i], hit.to - starts[i]);
    if (to > from) out.push({ item: i, from, to });
  }
  return out;
}
