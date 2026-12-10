// The one byte formatter (#1744 folded the composer's copy into it). Pinned in
// its own file so the document viewer's card, the diff's notice, the composer's
// chip and its "the limit is about …" message all answer to the same table.
import { describe, it, expect } from 'vitest';
import { formatBytes } from './format-bytes';
import { MAX_ATTACHMENT_PAYLOAD_BYTES, MAX_ENCODED_FILE_BYTES } from '../../../shared/prompt-attachments';

describe('formatBytes', () => {
  it('says sizes the way a human does', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(999)).toBe('999 B');
    expect(formatBytes(1024)).toBe('1.0 KB');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(148_000)).toBe('145 KB');
    expect(formatBytes(9_000)).toBe('8.8 KB');
    expect(formatBytes(5_000_000)).toBe('4.8 MB');
    expect(formatBytes(3 * 1024 * 1024)).toBe('3.0 MB');
    expect(formatBytes(412 * 1024 * 1024)).toBe('412 MB');
    expect(formatBytes(-1)).toBe('—');
  });

  it('the composer’s two limits read the same as before the fold', () => {
    // The composer's old formatter said these, and its refusal message quotes
    // them. Both formatters agreed from 1 MB up to 10 MB (the old one kept a
    // decimal past that: "12.0 MB" where this says "12 MB"), and both limits
    // sit in that band, so the fold changes neither.
    expect(formatBytes(MAX_ENCODED_FILE_BYTES)).toBe('3.8 MB');
    expect(formatBytes(MAX_ATTACHMENT_PAYLOAD_BYTES)).toBe('5.0 MB');
  });
});
