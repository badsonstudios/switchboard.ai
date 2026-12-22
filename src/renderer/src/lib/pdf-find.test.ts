import { describe, expect, it } from 'vitest';
import { MATCH_CAP } from './document-find';
import type { PdfPageText } from './pdf-document';
import { MAX_FIND_PAGES, itemsOf, searchPdf } from './pdf-find';

const pdf = (...pages: string[]) => ({
  pages: pages.length,
  text: async (n: number): Promise<PdfPageText> => ({ text: pages[n - 1], starts: [0], content: { items: [], styles: {}, lang: null } }),
});
const on = (): AbortSignal => new AbortController().signal;

describe('searchPdf (issue 2088)', () => {
  it('finds a term on every page, in order, and says where', async () => {
    const r = await searchPdf(pdf('one Fee here', 'nothing', 'a fee and a FEE'), { term: 'fee' }, on());
    expect(r.hits).toEqual([
      { page: 1, from: 4, to: 7 },
      { page: 3, from: 2, to: 5 },
      { page: 3, from: 12, to: 15 },
    ]);
    expect(r.truncated).toBe(false);
    expect(r.matches.map((m) => m.text.slice(m.offset, m.offset + m.length))).toEqual(['Fee', 'fee', 'FEE']);
  });

  it('honours match case and whole word', async () => {
    const doc = pdf('fee fees FEE');
    expect((await searchPdf(doc, { term: 'fee', caseSensitive: true }, on())).hits).toHaveLength(2);
    expect((await searchPdf(doc, { term: 'fee', wholeWord: true }, on())).hits).toHaveLength(2);
  });

  it('keeps only the words around a match, not the page', async () => {
    const r = await searchPdf(pdf(`${'x'.repeat(5000)} needle ${'y'.repeat(5000)}`), { term: 'needle' }, on());
    expect(r.matches[0].text.length).toBeLessThan(500);
    expect(r.matches[0].text.slice(r.matches[0].offset)).toMatch(/^needle/);
  });

  it('answers nothing for an empty term', async () => {
    expect((await searchPdf(pdf('a'), { term: '  ' }, on())).hits).toEqual([]);
  });

  it('stops at the cap and says there are more', async () => {
    const r = await searchPdf(pdf('a '.repeat(MATCH_CAP + 1)), { term: 'a' }, on());
    expect(r.hits).toHaveLength(MATCH_CAP);
    expect(r.truncated).toBe(true);
  });

  it('stops reading after so many pages and says there may be more', async () => {
    let read = 0;
    const endless = {
      pages: MAX_FIND_PAGES + 5,
      text: async (): Promise<PdfPageText> => {
        read += 1;
        return { text: '', starts: [], content: { items: [], styles: {}, lang: null } };
      },
    };
    expect((await searchPdf(endless, { term: 'a' }, on())).truncated).toBe(true);
    expect(read).toBe(MAX_FIND_PAGES);
  });

  it('gives up when a newer search starts', async () => {
    const stop = new AbortController();
    const running = searchPdf(pdf('a', 'a'), { term: 'a' }, stop.signal);
    stop.abort();
    expect(await running).toEqual({ matches: [], hits: [], truncated: true });
  });

  it('is not left waiting by a document that was closed under it', async () => {
    const stop = new AbortController();
    const closed = { pages: 1, text: () => new Promise<PdfPageText>(() => {}) };
    const running = searchPdf(closed, { term: 'a' }, stop.signal);
    stop.abort();
    expect((await running).truncated).toBe(true);
  });
});

describe('itemsOf', () => {
  it('splits a match over the pieces of text it covers', () => {
    // "idem" + "potency " + "key", the break after "potency" being the page's own
    expect(itemsOf({ from: 2, to: 14 }, [0, 4, 12], [4, 7, 3])).toEqual([
      { item: 0, from: 2, to: 4 },
      { item: 1, from: 0, to: 7 },
      { item: 2, from: 0, to: 2 },
    ]);
  });
});
