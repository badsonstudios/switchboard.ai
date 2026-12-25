import { describe, expect, it } from 'vitest';
import { requestFields } from './request-fields';

describe('everything a request says', () => {
  it('has a text as it is, however long, and every other setting beside it', () => {
    const command = `${'a'.repeat(5000)}\nend`;
    expect(requestFields({ command, run_in_background: true, timeout: 5 })).toEqual([
      { name: 'command', text: command },
      { name: 'run_in_background', text: 'true' },
      { name: 'timeout', text: '5' },
    ]);
  });

  it('goes into lists and objects, and names where each text stands', () => {
    const edits = [{ old_string: 'a\nb', new_string: '' }, 'odd'];
    expect(requestFields({ edits, more: { deep: null } })).toEqual([
      { name: 'edits[0].old_string', text: 'a\nb' },
      { name: 'edits[0].new_string', text: '""' },
      { name: 'edits[1]', text: 'odd' },
      { name: 'more.deep', text: 'null' },
    ]);
  });

  it('says what is empty, and nothing for a request with no fields', () => {
    expect(requestFields({ allowed: [], opts: {} })).toEqual([
      { name: 'allowed', text: '[]' },
      { name: 'opts', text: '{}' },
    ]);
    expect(requestFields({})).toEqual([]);
  });
});
