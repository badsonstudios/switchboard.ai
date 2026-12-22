// Which dropped keys are worth explaining (E43 step 6c, issue 2108).
import { describe, expect, it } from 'vitest';
import { changesText } from './monaco-refused-key';

const key = (k: string, held: 'ctrlKey' | 'metaKey' | 'altKey' | null = null) => ({
  key: k,
  ctrlKey: held === 'ctrlKey',
  metaKey: held === 'metaKey',
  altKey: held === 'altKey',
  shiftKey: false,
});

describe('changesText', () => {
  it.each([key('z', 'ctrlKey'), key('Y', 'ctrlKey'), key('v', 'metaKey'), key('Backspace'), key('Delete'), key('Enter'), key('/', 'ctrlKey'), key(']', 'ctrlKey'), key('Backspace', 'ctrlKey'), key('ArrowUp', 'altKey'), { ...key('K', 'ctrlKey'), shiftKey: true }])(
    '%j would',
    (e) => expect(changesText(e)).toBe(true)
  );
  // a letter is not here: Monaco reports typing itself
  it.each([key('c', 'ctrlKey'), key('f', 'ctrlKey'), key('ArrowDown'), key('Escape'), key('Enter', 'altKey'), key('a'), key('k', 'ctrlKey')])(
    '%j would not',
    (e) => expect(changesText(e)).toBe(false)
  );
});
