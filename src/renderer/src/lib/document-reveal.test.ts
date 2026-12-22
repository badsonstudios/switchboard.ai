import { describe, it, expect, afterEach, vi } from 'vitest';
import {
  REVEAL_TTL_MS,
  requestDocumentFocus,
  requestDocumentLine,
  resetDocumentLines,
  subscribeDocumentLine,
  takeDocumentFocus,
  takeDocumentLine,
} from './document-reveal';

describe('open a document and give it the keyboard (issue 2093)', () => {
  afterEach(() => resetDocumentLines());

  it('only the viewer of that file takes it, and only once', () => {
    requestDocumentFocus('C:/repo/a.ts', 1000);
    expect(takeDocumentFocus('C:/repo/b.ts', true, 1001)).toBe(false);
    expect(takeDocumentFocus('C:/repo/a.ts', true, 1001)).toBe(true);
    expect(takeDocumentFocus('C:/repo/a.ts', true, 1002)).toBe(false);
  });

  it('is given up, not kept for later, when the user is already typing elsewhere', () => {
    requestDocumentFocus('/repo/a.ts', 1000);
    expect(takeDocumentFocus('/repo/a.ts', false, 1001)).toBe(false);
    expect(takeDocumentFocus('/repo/a.ts', true, 1002)).toBe(false);
  });

  it('expires, and a newer request replaces the older', () => {
    requestDocumentFocus('/repo/a.ts', 1000);
    expect(takeDocumentFocus('/repo/a.ts', true, 1000 + REVEAL_TTL_MS + 1)).toBe(false);
    requestDocumentFocus('/repo/a.ts', 1000);
    requestDocumentFocus('/repo/b.ts', 1001);
    expect(takeDocumentFocus('/repo/a.ts', true, 1002)).toBe(false);
    expect(takeDocumentFocus('/repo/b.ts', true, 1002)).toBe(true);
  });

  it('tells a viewer already open', () => {
    const spy = vi.fn();
    const off = subscribeDocumentLine(spy);
    requestDocumentFocus('/repo/a.ts');
    expect(spy).toHaveBeenCalledTimes(1);
    off();
  });
});

describe('open a document at a line (#1384)', () => {
  afterEach(() => resetDocumentLines());

  it('the viewer of that path takes the line, once', () => {
    requestDocumentLine('/repo/src/a.ts', 42, 1000);
    expect(takeDocumentLine('/repo/src/a.ts', 1001)).toEqual({ line: 42 });
    // consumed: a later remount of the same viewer must not jump again
    expect(takeDocumentLine('/repo/src/a.ts', 1002)).toBeNull();
  });

  it('a viewer of a different file takes nothing', () => {
    requestDocumentLine('/repo/src/a.ts', 42, 1000);
    expect(takeDocumentLine('/repo/src/b.ts', 1001)).toBeNull();
    expect(takeDocumentLine('/repo/src/a.ts', 1001)).toEqual({ line: 42 });
  });

  it('matches across separator spellings, the way the viewer registry does', () => {
    requestDocumentLine('C:\\repo\\src\\a.ts', 7, 1000);
    expect(takeDocumentLine('C:/repo/src/a.ts', 1001)).toEqual({ line: 7 });
  });

  it('expires, so an untaken request cannot ambush a viewer opened much later', () => {
    requestDocumentLine('/repo/a.ts', 9, 1000);
    expect(takeDocumentLine('/repo/a.ts', 1000 + REVEAL_TTL_MS + 1)).toBeNull();
  });

  it('a newer request for the same file replaces the older', () => {
    requestDocumentLine('/repo/a.ts', 9, 1000);
    requestDocumentLine('/repo/a.ts', 30, 1001);
    expect(takeDocumentLine('/repo/a.ts', 1002)).toEqual({ line: 30 });
  });

  it('ignores nonsense lines', () => {
    requestDocumentLine('/repo/a.ts', 0, 1000);
    requestDocumentLine('/repo/a.ts', Number.NaN, 1000);
    requestDocumentLine('', 5, 1000);
    expect(takeDocumentLine('/repo/a.ts', 1001)).toBeNull();
  });

  it('carries a column with the line, and drops a nonsense column but keeps the line (#1795)', () => {
    requestDocumentLine('/repo/Program.cs', 12, 1000, 25);
    expect(takeDocumentLine('/repo/Program.cs', 1001)).toEqual({ line: 12, column: 25 });
    requestDocumentLine('/repo/Program.cs', 12, 1000, 0);
    expect(takeDocumentLine('/repo/Program.cs', 1001)).toEqual({ line: 12 });
    requestDocumentLine('/repo/Program.cs', 12, 1000, Number.NaN);
    expect(takeDocumentLine('/repo/Program.cs', 1001)).toEqual({ line: 12 });
  });

  it('announces each request, so an ALREADY-open viewer can take it', () => {
    const spy = vi.fn();
    const off = subscribeDocumentLine(spy);
    requestDocumentLine('/repo/a.ts', 3);
    expect(spy).toHaveBeenCalledTimes(1);
    off();
    requestDocumentLine('/repo/a.ts', 4);
    expect(spy).toHaveBeenCalledTimes(1);
  });
});
