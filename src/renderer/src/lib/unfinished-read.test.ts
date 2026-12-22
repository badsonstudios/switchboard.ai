import { describe, expect, it } from 'vitest';
import { putAside } from './unfinished-read';

describe('a read that may have caught the file half written', () => {
  it('is used when main does not say so', () => {
    expect(putAside({ text: 'new' }, 'old')).toBe(false);
    expect(putAside({ text: '' }, null)).toBe(false);
  });

  it('is put aside when main does', () => {
    expect(putAside({ text: 'new', unfinished: true }, 'old')).toBe(true);
  });

  it('is shown if text was added at the end', () => {
    expect(putAside({ text: 'old new', unfinished: true }, 'old')).toBe(false);
  });

  it('never goes over unsaved text, over nothing, or as something that is not text', () => {
    expect(putAside({ text: 'old new', unfinished: true }, null)).toBe(true);
    expect(putAside({ text: 'old new', unfinished: true }, '')).toBe(true);
    expect(putAside({ text: 'old', unfinished: true, binary: true }, 'old')).toBe(true);
  });
});
