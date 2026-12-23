// The window's copy of the PM records (issue 2144): what a push may cost, and
// which of a pull and a push wins.
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PmRecord } from '../../../shared/pm';
import { sessionStore } from '../store/session-store';
import { boardLayoutKey, initPmRecords, pmRecordFor, resetPmRecordsForTest, setPmRecord } from './pm-records';
import { uiGet, uiSet } from './ui-state';

const rec = (cardId: string, text?: string): PmRecord =>
  ({ cardId, past: [], ...(text ? { job: { id: 'j', text, items: [] } } : {}) }) as unknown as PmRecord;

afterEach(() => resetPmRecordsForTest());

describe('the window’s PM records', () => {
  it('a job that moves does not touch the sessions store, so the list is not drawn again', () => {
    setPmRecord({ cardId: 'a', record: rec('a', 'one') });
    expect([...sessionStore.getPmCards()]).toEqual(['a']);
    const told = vi.fn();
    const off = sessionStore.subscribe(told);
    setPmRecord({ cardId: 'a', record: rec('a', 'two') });
    expect(pmRecordFor('a')?.job?.text).toBe('two');
    expect(told).not.toHaveBeenCalled();
    // a card becoming one, or stopping being one, does change the order
    setPmRecord({ cardId: 'b', record: rec('b') });
    setPmRecord({ cardId: 'b' });
    expect(told).toHaveBeenCalledTimes(2);
    off();
  });

  it('one that did not move is the same object, whatever the others do', () => {
    setPmRecord({ cardId: 'a', record: rec('a', 'one') });
    const held = pmRecordFor('a');
    setPmRecord({ cardId: 'b', record: rec('b', 'x') });
    expect(pmRecordFor('a')).toBe(held);
  });

  it('a push that landed before the first pull is the newer one', () => {
    setPmRecord({ cardId: 'a', record: rec('a', 'pushed') });
    initPmRecords([rec('a', 'pulled'), rec('b', 'pulled')]);
    expect(pmRecordFor('a')?.job?.text).toBe('pushed');
    expect(pmRecordFor('b')?.job?.text).toBe('pulled');
  });

  it('the board’s layout goes with the role', () => {
    setPmRecord({ cardId: 'a', record: rec('a') });
    uiSet(boardLayoutKey('a'), 'columns');
    setPmRecord({ cardId: 'a' });
    expect(uiGet(boardLayoutKey('a'), null)).toBeNull();
    expect(pmRecordFor('a')).toBeUndefined();
  });
});
