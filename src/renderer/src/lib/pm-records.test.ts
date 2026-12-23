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

  it('a review started for an item moves the list; the item moving on does not (issue 2183)', () => {
    const job = (sessions: unknown[], stage: string): PmRecord =>
      ({ cardId: 'a', past: [], job: { id: 'j', items: [{ id: '1', stage, sessions }] } }) as unknown as PmRecord;
    const work = { cardId: 'w', name: 'w', purpose: 'work', startedAt: '2026-12-20T10:00:00.000Z' };
    const review = { cardId: 'r', name: 'r', purpose: 'review', startedAt: '2026-12-20T11:00:00.000Z' };
    setPmRecord({ cardId: 'a', record: job([work], 'Working') });
    expect(sessionStore.getReviews().size).toBe(0);
    setPmRecord({ cardId: 'a', record: job([work, review], 'QA') });
    expect([...sessionStore.getReviews()]).toEqual([['r', 'w']]);
    const told = vi.fn();
    const off = sessionStore.subscribe(told);
    setPmRecord({ cardId: 'a', record: job([work, review], 'PR') });
    expect(told).not.toHaveBeenCalled();
    off();
    setPmRecord({ cardId: 'a' });
    expect(sessionStore.getReviews().size).toBe(0);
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
