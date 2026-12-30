// What `worker-sleep.ts` is told of a session (issue 2377): each fact alone keeps it
// awake, and a message is on the disk before anything goes on.
import { describe, expect, it } from 'vitest';
import type { CardSleep } from '../../shared/worker-sleep';
import { isAtWork, keepSleep, onlyScheduled, windowSaysOf, type WorkFacts } from './sleep-facts';

const none: WorkFacts = {
  background: () => [],
  workers: () => [],
  wakeupDue: () => undefined,
  scheduled: () => false,
  continues: () => null,
  owedReview: () => false,
};

describe('isAtWork', () => {
  it('nothing to come: it may sleep', () => {
    expect(isAtWork('l', none)).toBe(false);
    expect(isAtWork('l', { ...none, workers: () => [{ state: 'done' }, { state: 'failed' }, { state: 'stopped' }] })).toBe(false);
  });

  it.each<[string, Partial<WorkFacts>]>([
    ['a command in the background', { background: () => [{}] }],
    ['a subagent that runs', { workers: () => [{ state: 'done' }, { state: 'running' }] }],
    ['a wake-up it set itself', { wakeupDue: () => 5 }],
    ['a schedule of its own', { scheduled: () => true }],
    ['a message for when the limit resets', { continues: () => ({}) }],
    ['a review that is out, or not dealt with', { owedReview: () => true }],
  ])('%s keeps it awake', (_what, over) => {
    expect(isAtWork('l', { ...none, ...over })).toBe(true);
  });

  it('asks about this session', () => {
    expect(isAtWork('l', { ...none, scheduled: (id) => id === 'l' })).toBe(true);
    expect(isAtWork('other', { ...none, scheduled: (id) => id === 'l' })).toBe(false);
  });
});

describe('onlyScheduled (issue 2432)', () => {
  it.each<[string, Partial<WorkFacts>]>([
    ['a wake-up', { wakeupDue: () => 5 }],
    ['a schedule', { scheduled: () => true }],
  ])('%s and nothing else', (_what, set) => {
    expect(onlyScheduled('l', none)).toBe(false);
    expect(onlyScheduled('l', { ...none, ...set })).toBe(true);
    expect(onlyScheduled('l', { ...none, wakeupDue: () => 5, scheduled: () => true })).toBe(true);
    for (const more of [{ background: () => [{}] }, { workers: () => [{ state: 'running' }] }, { continues: () => ({}) }, { owedReview: () => true }]) {
      expect(onlyScheduled('l', { ...none, ...set, ...more })).toBe(false);
    }
  });
});

it('the window: on screen before unsent, and no answer is not a clear one', () => {
  expect(windowSaysOf(null)).toBeNull();
  expect(windowSaysOf({ shown: true, unsent: true })).toBe('shown');
  expect(windowSaysOf({ shown: true, unsent: false })).toBe('shown');
  expect(windowSaysOf({ shown: false, unsent: true })).toBe('draft');
  expect(windowSaysOf({ shown: false, unsent: false })).toBe('clear');
});

it('a sleep is on the disk before it is answered, and a card that is gone writes nothing', () => {
  const did: string[] = [];
  const store = (there: boolean) => ({
    setCardSleep: (_c: string, s: CardSleep | undefined) => (did.push(`set ${s?.at}`), there),
    save: () => void did.push('save'),
  });
  expect(keepSleep(store(true), 'w', { at: 'T' })).toBe(true);
  expect(did.splice(0)).toEqual(['set T', 'save']);
  expect(keepSleep(store(false), 'w', { at: 'T' })).toBe(false);
  expect(did).toEqual(['set T']);
});
