// Who is writing a file now, per file (E43 step 6c, issue 2108).
import { describe, expect, it } from 'vitest';
import { FileHolders } from './file-holders';

const core = { session: 'card-1', name: 'ledger-core' };
const web = { session: 'card-2', name: 'web' };

describe('FileHolders', () => {
  it('names every session on a file, and says which files changed', () => {
    const h = new FileHolders();
    expect(h.set('l1', core, ['/a', '/b'])).toEqual(['/a', '/b']);
    expect(h.set('l2', web, ['/a'])).toEqual(['/a']);
    expect(h.of('/a')).toEqual([core, web]);
    expect(h.set('l1', core, ['/b'])).toEqual(['/a']);
    expect(h.of('/a')).toEqual([web]);
  });

  it('done is done, whatever the session is called by then', () => {
    const h = new FileHolders();
    h.set('l1', core, ['/a']);
    expect(h.set('l1', { session: 'l1', name: '' }, [])).toEqual(['/a']);
    expect(h.of('/a')).toEqual([]);
    expect(h.set('l1', core, [])).toEqual([]);
  });
});
