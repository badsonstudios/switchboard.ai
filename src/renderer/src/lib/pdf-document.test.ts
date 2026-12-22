import { describe, expect, it, vi } from 'vitest';

// pdf.js itself needs a browser; `e2e/file-formats.spec.ts` runs the real one
vi.mock('pdfjs-dist', () => ({}));
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: '' }));
import { MAX_PAGE_PIXELS, drawRatio, joinItems } from './pdf-document';

describe('drawRatio (issue 2088)', () => {
  it('is the screen’s own density for an ordinary page', () => {
    expect(drawRatio(800, 1100, 1.5)).toBe(1.5);
  });

  it('is less for a page that would need too large a canvas', () => {
    const ratio = drawRatio(16_000, 16_000, 2);
    expect(16_000 * ratio * 16_000 * ratio).toBeLessThanOrEqual(MAX_PAGE_PIXELS + 1);
  });

  it('survives a page with no area', () => {
    expect(drawRatio(0, 0, 1)).toBe(1);
  });
});

describe('joinItems', () => {
  it('makes a line break a space, so a phrase can cross it', () => {
    expect(joinItems([{ str: 'Idempotency', hasEOL: true }, { str: 'Key' }])).toEqual({
      text: 'Idempotency Key',
      starts: [0, 12],
    });
  });
});
