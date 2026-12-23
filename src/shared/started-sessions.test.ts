import { describe, expect, it } from 'vitest';
import {
  closeBlockOf,
  closeCardResultOf,
  MAX_KEPT_NEWS,
  REPORT_SUMMARY_CAP,
  keptNewsOf,
  startPrompt,
  startedSessionsOnOf,
  startedByOf,
  startedStateOf,
  type StartedBy,
} from './started-sessions';

const link: StartedBy = { cardId: 'card-orch', name: 'Orchestrator', at: '2026-12-11T10:00:00.000Z' };

describe('startedByOf', () => {
  it('reads back what was saved', () => {
    expect(startedByOf({ ...link })).toEqual(link);
    expect(startedByOf({ ...link, reported: 'failed' })).toEqual({ ...link, reported: 'failed' });
  });

  it('drops a ragged link whole, and an outcome it does not know', () => {
    for (const bad of [null, 'x', [], {}, { cardId: '', name: 'a', at: 'b' }, { cardId: 'c', name: 5, at: 'b' }]) {
      expect(startedByOf(bad)).toBeUndefined();
    }
    expect(startedByOf({ ...link, reported: 'finished' })).toEqual(link);
  });

  it('keeps what a starter is owed, and that it was told of an end (issue 1821)', () => {
    const owed = { ...link, reported: 'done', untold: 'Merged.', toldEnded: true };
    expect(startedByOf(owed)).toEqual(owed);
    // an empty report is still an owed report
    expect(startedByOf({ ...link, reported: 'done', untold: '' })).toEqual({ ...link, reported: 'done', untold: '' });
    // a summary past the cap is cut to it; anything else of the wrong shape is dropped
    expect(startedByOf({ ...link, untold: 'x'.repeat(9_000) })?.untold).toHaveLength(4_000);
    expect(startedByOf({ ...link, untold: 7, toldEnded: 'yes' })).toEqual(link);
  });

  it('keeps that a starter was told its worker sat idle (issue 1864)', () => {
    expect(startedByOf({ ...link, toldIdle: true })).toEqual({ ...link, toldIdle: true });
    expect(startedByOf({ ...link, toldIdle: 'yes' })).toEqual(link);
  });
});

describe('keptNewsOf (issue 1865)', () => {
  it('reads back a report and a stop, and drops ragged entries and unknown outcomes', () => {
    const report = { cardId: 'w1', name: 'T-1', reported: 'done' as const, untold: 'Merged.' };
    expect(keptNewsOf([report, { cardId: 'w2', name: 'T-2' }])).toEqual([report, { cardId: 'w2', name: 'T-2' }]);
    expect(keptNewsOf([null, 'x', [], { cardId: '', name: 'a' }, { cardId: 'w', name: 5 }])).toEqual([]);
    expect(keptNewsOf([{ cardId: 'w', name: 'n', reported: 'maybe', untold: 3 }])).toEqual([{ cardId: 'w', name: 'n' }]);
    for (const bad of [undefined, null, 'x', {}]) expect(keptNewsOf(bad)).toEqual([]);
  });

  it('caps the summary and the list; the newest are kept', () => {
    expect(keptNewsOf([{ cardId: 'w', name: 'n', untold: 'x'.repeat(9_000) }])[0].untold).toHaveLength(REPORT_SUMMARY_CAP);
    const many = Array.from({ length: MAX_KEPT_NEWS + 2 }, (_, i) => ({ cardId: `w${i}`, name: '' }));
    const kept = keptNewsOf(many);
    expect(kept).toHaveLength(MAX_KEPT_NEWS);
    expect(kept[0].cardId).toBe('w2');
  });
});

describe('startedSessionsOnOf (issue 1922)', () => {
  it('keeps the switch as it was set', () => {
    expect(startedSessionsOnOf(true)).toBe(true);
    expect(startedSessionsOnOf(false)).toBe(false);
  });

  it('reads the old count: any count is on, whatever it was; the old Off is off', () => {
    // what 0.8.155 and older stored: the default, a raised one, the highest
    for (const count of [1, 4, 10, 12, 999]) expect(startedSessionsOnOf(count)).toBe(true);
    // the old Off, and what the old reader floored to it
    for (const off of [0, -4, 0.5]) expect(startedSessionsOnOf(off)).toBe(false);
  });

  it('is on when nothing usable was saved, as the old default 4 was', () => {
    for (const none of [undefined, null, '4', 'off', NaN, Infinity, {}]) expect(startedSessionsOnOf(none)).toBe(true);
  });
});

describe('startPrompt', () => {
  it('puts the task first, untouched, and the contract after it', () => {
    const p = startPrompt('Orchestrator', 'Fix ticket 12.\nThen stop.');
    expect(p.startsWith('Fix ticket 12.\nThen stop.\n\n[switchboard: this session was started by another session, "Orchestrator"')).toBe(true);
    expect(p).toContain('report_to_orchestrator');
    expect(p).toContain('EXACTLY ONCE');
    expect(p.endsWith(']')).toBe(true);
  });
});

describe('startedStateOf', () => {
  it('a report wins over everything', () => {
    expect(startedStateOf({ ...link, reported: 'blocked' }, 'working', true)).toBe('blocked');
    expect(startedStateOf({ ...link, reported: 'done' }, undefined, false)).toBe('done');
  });

  it('without one: ended when its process is gone, else what the session is doing', () => {
    expect(startedStateOf(link, 'working', false)).toBe('ended');
    expect(startedStateOf(link, 'crashed', true)).toBe('ended');
    expect(startedStateOf(link, 'working', true)).toBe('working');
    expect(startedStateOf(link, 'starting', true)).toBe('working');
    expect(startedStateOf(link, 'needs-permission', true)).toBe('waiting');
    expect(startedStateOf(link, 'needs-input', true)).toBe('waiting');
    expect(startedStateOf(link, 'done', true)).toBe('idle');
    expect(startedStateOf(link, 'idle', true)).toBe('idle');
  });
});

describe('closeBlockOf (#1844)', () => {
  it('a session that reported or ended may be closed for its starter', () => {
    expect(closeBlockOf({ ...link, reported: 'done' }, 'idle', true)).toBeNull();
    expect(closeBlockOf({ ...link, reported: 'failed' }, 'done', true)).toBeNull();
    expect(closeBlockOf(link, 'suspended', false)).toBeNull();
    expect(closeBlockOf(link, undefined, false)).toBeNull();
    expect(closeBlockOf(link, 'crashed', true)).toBeNull();
  });

  it('one that is running without a report may not', () => {
    for (const status of ['idle', 'done']) {
      expect(closeBlockOf(link, status, true)).toBe('running');
    }
  });

  it('one in the middle of a turn may not, even after its report (it was given more to do)', () => {
    for (const status of ['working', 'starting']) {
      expect(closeBlockOf(link, status, true)).toBe('working');
      expect(closeBlockOf({ ...link, reported: 'done' }, status, true)).toBe('working');
    }
  });

  it('one with a question or an approval waiting may not, report or no report', () => {
    expect(closeBlockOf(link, 'needs-input', true)).toBe('waiting');
    expect(closeBlockOf({ ...link, reported: 'done' }, 'needs-permission', true)).toBe('waiting');
    // a card with no process has nothing waiting, whatever its last status was
    expect(closeBlockOf(link, 'needs-permission', false)).toBeNull();
  });
});

describe('closeCardResultOf (#1844)', () => {
  it('reads what the window answers, and nothing it did not say', () => {
    expect(closeCardResultOf({ requestId: 'r', closed: true })).toEqual({ requestId: 'r', closed: true });
    expect(closeCardResultOf({ requestId: 'r', closed: false, notClosed: 'pinned', extra: 1 })).toEqual({
      requestId: 'r',
      closed: false,
      notClosed: 'pinned',
    });
    expect(closeCardResultOf({ requestId: 'r', closed: true, worktree: { pending: true, folder: '/wt' } })?.worktree).toEqual({
      pending: true,
      folder: '/wt',
    });
    expect(closeCardResultOf({ requestId: 'r', closed: true, worktree: { removed: false, why: 'nonsense' } })?.worktree).toEqual({
      removed: false,
      why: 'failed',
    });
    for (const why of ['unsaved', 'no-branch', 'locked', 'links-out', 'folder-left']) {
      expect(closeCardResultOf({ requestId: 'r', closed: true, worktree: { removed: false, why } })?.worktree).toEqual({ removed: false, why });
    }
    expect(closeCardResultOf(null)).toBeUndefined();
    expect(closeCardResultOf({ requestId: 3, closed: true })).toBeUndefined();
    expect(closeCardResultOf({ requestId: 'r' })).toBeUndefined();
  });
});
