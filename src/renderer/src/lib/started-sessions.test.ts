// Which of a starter's sessions "Close finished worker sessions" takes (#1844), and
// that the starter's count stops counting a card once it is closed.
import { describe, expect, it } from 'vitest';
import { finishedWorkersOf, startedCountsFor } from './started-sessions';
import type { Job, JobItem } from '../../../shared/pm';
import type { StartedBy } from '../../../shared/started-sessions';

const by = (reported?: StartedBy['reported']): StartedBy => ({
  cardId: 'orch',
  name: 'Orchestrator',
  at: '2026-12-12T00:00:00Z',
  ...(reported ? { reported } : {}),
});

const links = new Map<string, StartedBy>([
  ['reported', by('done')],
  ['blocked-report', by('blocked')],
  ['suspended', by()],
  ['working', by()],
  ['idle', by()],
  ['asking', by('done')],
  ['someone-elses', { ...by('done'), cardId: 'other' }],
]);

const sessions = [
  { id: 'orch', status: 'idle', liveId: 'l0' },
  { id: 'reported', status: 'idle', liveId: 'l1' },
  { id: 'blocked-report', status: 'ended' },
  { id: 'suspended', status: 'suspended' },
  { id: 'working', status: 'working', liveId: 'l4' },
  { id: 'idle', status: 'idle', liveId: 'l5' },
  { id: 'asking', status: 'needs-permission', liveId: 'l6' },
  { id: 'someone-elses', status: 'idle', liveId: 'l7' },
];

describe('finishedWorkersOf', () => {
  it('takes the ones that reported or ended, in list order, and only this starter’s', () => {
    expect(finishedWorkersOf('orch', links, sessions)).toEqual(['reported', 'blocked-report', 'suspended']);
  });

  it('leaves one still running, and one with an approval waiting even after its report', () => {
    const got = finishedWorkersOf('orch', links, sessions);
    expect(got).not.toContain('working');
    expect(got).not.toContain('idle');
    expect(got).not.toContain('asking');
  });

  it('leaves one with a message that its session has not read (issue 2377)', () => {
    const read = sessions.map((s) => (s.id === 'reported' ? { ...s, unread: { count: 1 } } : s));
    expect(finishedWorkersOf('orch', links, read)).toEqual(['blocked-report', 'suspended']);
  });

  it('takes no session of a session it started, though the list draws those under it too (issue 2183)', () => {
    const deep = new Map<string, StartedBy>([
      ['w', by('done')],
      ['helper', { ...by('done'), cardId: 'w' }],
    ]);
    const open = [
      { id: 'w', status: 'idle', liveId: 'l1' },
      { id: 'helper', status: 'idle', liveId: 'l2' },
    ];
    expect(finishedWorkersOf('orch', deep, open)).toEqual(['w']);
    expect(finishedWorkersOf('orch', deep, [open[1]])).toEqual([]);
    expect(startedCountsFor('orch', deep, open)).toMatchObject({ total: 1 });
  });

  it('leaves one that ended without a report while its item is open: closing it would cancel the item (issue 2223)', () => {
    const on = (cardId: string, over: Partial<JobItem> = {}): JobItem =>
      ({ id: cardId, title: cardId, stage: 'Build', sessions: [{ cardId, purpose: 'work' }], ...over }) as JobItem;
    const take = (...items: JobItem[]): string[] => finishedWorkersOf('orch', links, sessions, [{ items: [] }, { items }] as unknown as Job[]);
    expect(take(on('suspended'), on('reported'))).toEqual(['reported', 'blocked-report']);
    // its item has ended, or another session has it by now
    expect(take(on('suspended', { ending: { kind: 'failed', reason: 'x', at: 'x' } }))).toContain('suspended');
    expect(
      take(on('suspended', { sessions: [{ cardId: 'suspended', purpose: 'work' }, { cardId: 'next', purpose: 'work' }] } as Partial<JobItem>))
    ).toContain('suspended');
  });

  it('is empty for a session that started none', () => {
    expect(finishedWorkersOf('nobody', links, sessions)).toEqual([]);
  });
});

describe('the starter’s count after its cards are closed', () => {
  it('one that sleeps counts by its report, never as ended, and can be closed with the finished ones (issue 2377)', () => {
    const one = new Map<string, StartedBy>([['a', by('done')]]);
    const open = [{ id: 'a', status: 'asleep' }];
    expect(startedCountsFor('orch', one, open)).toMatchObject({ total: 1, done: 1, ended: 0, open: 0 });
    expect(finishedWorkersOf('orch', one, open)).toEqual(['a']);
  });

  it('"ended, no report" goes when the ended cards are closed', () => {
    const two = new Map<string, StartedBy>([
      ['a', by()],
      ['b', by()],
    ]);
    const open = [
      { id: 'a', status: 'suspended' },
      { id: 'b', status: 'suspended' },
    ];
    expect(startedCountsFor('orch', two, open)).toMatchObject({ total: 2, ended: 2 });
    // closed: the cards are gone from the list (their links may linger in the window)
    expect(startedCountsFor('orch', two, [])).toMatchObject({ total: 0, ended: 0 });
    expect(startedCountsFor('orch', two, [open[0]])).toMatchObject({ total: 1, ended: 1 });
  });
});

// Issue 1869: the list's order reads who started whom, so the links are
// mirrored into the session store, and a change re-derives the order.
describe('the store’s mirror of who started whom', () => {
  it('follows every link made and dropped', async () => {
    const { initStarted, resetStartedForTest, setStartedBy } = await import('./started-sessions');
    const { sessionStore } = await import('../store/session-store');
    resetStartedForTest();
    expect(sessionStore.getStarters().size).toBe(0);
    initStarted([{ cardId: 'w1', startedBy: by() }]);
    expect([...sessionStore.getStarters()]).toEqual([['w1', 'orch']]);
    const before = sessionStore.getRailOrder();
    setStartedBy({ cardId: 'w2', startedBy: by() });
    expect(sessionStore.getStarters().get('w2')).toBe('orch');
    // a new derive, so the worktree sections are placed again
    expect(sessionStore.getRailOrder()).not.toBe(before);
    setStartedBy({ cardId: 'w1', startedBy: undefined });
    expect([...sessionStore.getStarters()]).toEqual([['w2', 'orch']]);
    resetStartedForTest();
    expect(sessionStore.getStarters().size).toBe(0);
  });
});
