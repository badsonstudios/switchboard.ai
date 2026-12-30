// A session's own schedules (issue 2377), from Claude's frames to "is one still set".
// The shapes are READ from the CLI 2.1.332, not captured: see `claude-schedules.ts`.
import { describe, expect, it } from 'vitest';
import { sessionSchedulesOf, type SessionSchedule } from '../../shared/session-schedules';
import { claudeEvents } from '../providers/claude-events';
import { schedules, sessionCronsOf } from '../providers/claude-schedules';
import { StreamSchedules } from './stream-schedules';

const DAY = 24 * 60 * 60_000;
const HOUR = 60 * 60_000;
const made = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  type: 'user',
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't', content: 'Scheduled' }] },
  tool_use_result: { id: 'job1', humanSchedule: 'Every 5 minutes', recurring: true, ...over },
});
const deleted = (id: unknown): Record<string, unknown> => ({
  type: 'assistant',
  message: { role: 'assistant', content: [{ type: 'tool_use', id: 't', name: 'CronDelete', input: { id } }] },
});

describe('schedules', () => {
  it('a recurring one lasts what the CLI says, or its own seven days; one that never ends has no end', () => {
    expect(schedules(made({ maxAgeMs: DAY }), 1000)).toEqual([{ type: 'schedule', op: 'set', id: 'job1', until: 1000 + DAY + HOUR }]);
    expect(schedules(made(), 1000)).toEqual([{ type: 'schedule', op: 'set', id: 'job1', until: 1000 + 7 * DAY + HOUR }]);
    expect(schedules(made({ maxAgeMs: 0, durable: true }), 1000)).toEqual([{ type: 'schedule', op: 'set', id: 'job1', durable: true }]);
  });

  it('a one-time one is over some time after it fires', () => {
    expect(schedules(made({ recurring: false, nextFireAt: 5000 }), 1000)).toEqual([{ type: 'schedule', op: 'set', id: 'job1', until: 5000 + HOUR }]);
    expect(schedules(made({ recurring: false }), 1000)).toEqual([{ type: 'schedule', op: 'set', id: 'job1' }]);
  });

  it('a delete is read off the call, and other tools and odd frames are left out', () => {
    expect(schedules(deleted('job1'))).toEqual([{ type: 'schedule', op: 'gone', id: 'job1' }]);
    expect(schedules(deleted(5))).toEqual([]);
    for (const odd of ['text', null, undefined, 7, { id: 'x' }, { id: '', humanSchedule: 'x', recurring: true }]) {
      expect(schedules({ type: 'user', tool_use_result: odd })).toEqual([]);
    }
    expect(schedules({ type: 'assistant', message: null })).toEqual([]);
  });

  it('come out of the translator that every frame goes through', () => {
    const read = claudeEvents.createTranslator({});
    expect((read(made()) ?? []).filter((e) => e.type === 'schedule')).toMatchObject([{ op: 'set', id: 'job1' }]);
    expect((read(deleted('job1')) ?? []).filter((e) => e.type === 'schedule')).toMatchObject([{ op: 'gone', id: 'job1' }]);
  });

  it('the list of a Stop hook: none is an empty list, and a CLI that sends none is not', () => {
    expect(sessionCronsOf({ session_crons: [{ id: 'a' }, { id: 'b' }] })).toEqual(['a', 'b']);
    expect(sessionCronsOf({ session_crons: [] })).toEqual([]);
    expect(sessionCronsOf({})).toBeUndefined();
  });

  it('...and one with an entry we cannot read is not known, so it takes no schedule away (issue 2432)', () => {
    for (const odd of [{ id: 5 }, { id: '' }, { taskId: 'job1' }, null]) {
      expect(sessionCronsOf({ session_crons: [odd] })).toBeUndefined();
      expect(sessionCronsOf({ session_crons: [{ id: 'a' }, odd] })).toBeUndefined();
    }
  });
});

describe('StreamSchedules', () => {
  const world = (kept: SessionSchedule[] = []) => {
    const w = { now: 1000, card: kept, s: undefined as unknown as StreamSchedules };
    w.s = new StreamSchedules({ kept: () => w.card, keep: (_id, list) => void (w.card = list), now: () => w.now });
    return w;
  };
  const set = (id: string, until?: number, durable?: true) =>
    ({ type: 'schedule', op: 'set', id, ...(until === undefined ? {} : { until }), ...(durable ? { durable } : {}) }) as const;

  it('is set until it is deleted, or has run out', () => {
    const w = world();
    expect(w.s.isSet('l')).toBe(false);
    w.s.ingest('l', set('a', 5000));
    expect([w.s.isSet('l'), w.s.isSet('other')]).toEqual([true, false]);
    w.now = 5000;
    expect(w.s.isSet('l')).toBe(false);
    w.s.ingest('l', set('b'));
    expect(w.s.isSet('l')).toBe(true);
    w.s.ingest('l', { type: 'schedule', op: 'gone', id: 'b' });
    expect(w.s.isSet('l')).toBe(false);
  });

  it('the list at the end of a turn is the last word, but for one kept in the project’s file', () => {
    const w = world();
    w.s.ingest('l', set('fired', 9000));
    w.s.listed('l', []);
    expect(w.s.isSet('l')).toBe(false);
    w.s.ingest('l', set('file', 9000, true));
    w.s.listed('l', []);
    expect(w.s.isSet('l')).toBe(true);
    // one that we never saw set, or whose time we had wrong
    w.now = 9000;
    w.s.listed('l', ['new']);
    w.now = 999_999;
    expect(w.s.isSet('l')).toBe(true);
  });

  it('one that only the list names is over after a day: nothing else may ever take it off (issue 2432)', () => {
    const w = world();
    w.s.listed('l1', ['wakeup']);
    expect(w.card).toEqual([{ id: 'wakeup', until: 1000 + DAY, listed: true }]);
    // the app was closed at its time, and the CLI dropped it without a turn
    w.s.forgetSession('l1');
    w.now = 1000 + HOUR;
    w.s.opened('l2', true);
    expect(w.s.isSet('l2')).toBe(true);
    w.now = 1000 + DAY;
    expect(w.s.isSet('l2')).toBe(false);
    // still on the list by then: it is set after all
    w.s.listed('l2', ['wakeup']);
    expect(w.s.isSet('l2')).toBe(true);
    // one whose end we know keeps it
    w.s.ingest('l2', set('month', 30 * DAY));
    w.s.listed('l2', ['month']);
    expect(w.card).toEqual([{ id: 'month', until: 30 * DAY }]);
  });

  it('...a day after the LAST list that names it, also over a restart (issue 2432)', () => {
    const w = world();
    for (let day = 0; day < 3; day++) {
      w.s.listed(`l${day}`, ['daily']);
      w.now += 20 * HOUR;
      expect(w.s.isSet(`l${day}`)).toBe(true);
      // it ran, and that turn's list names it again
      w.s.listed(`l${day}`, ['daily']);
      w.now += 23 * HOUR;
      expect(w.s.isSet(`l${day}`)).toBe(true);
      w.s.forgetSession(`l${day}`);
      w.card = sessionSchedulesOf(JSON.parse(JSON.stringify(w.card)))!;
      w.s.opened(`l${day + 1}`, true);
      expect(w.s.isSet(`l${day + 1}`)).toBe(true);
    }
    w.now += HOUR;
    expect(w.s.isSet('l3')).toBe(false);
  });

  it('is on the card, and set again with the conversation; a new conversation has none', () => {
    const w = world();
    w.s.ingest('l1', set('a', 5000));
    expect(w.card).toEqual([{ id: 'a', until: 5000 }]);
    w.s.forgetSession('l1');
    expect([w.s.isSet('l1'), w.card.length]).toEqual([false, 1]);
    w.s.ingest('l1', set('late')); // a frame still draining
    expect([w.s.isSet('l1'), w.card.length]).toEqual([false, 1]);
    w.s.opened('l2', true);
    expect(w.s.isSet('l2')).toBe(true);
    w.s.opened('l3', false);
    expect([w.s.isSet('l3'), w.card]).toEqual([false, []]);
  });
});

it('ragged ones are dropped when they are read back', () => {
  for (const raw of [undefined, 'x', [], [null, { id: '' }, { id: 5 }]]) expect(sessionSchedulesOf(raw)).toBeUndefined();
  expect(sessionSchedulesOf([{ id: 'a', until: 'soon', durable: 1 }, { id: 'b', until: 5, durable: true }])).toEqual([{ id: 'a' }, { id: 'b', until: 5, durable: true }]);
});
