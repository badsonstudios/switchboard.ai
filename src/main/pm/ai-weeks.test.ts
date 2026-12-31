// The week of an AI that is not Claude, out of what its sessions say (issue 2345).
import { expect, it } from 'vitest';
import type { EngineEvent } from '../sessions/engine-events';
import { AiWeeks } from './ai-weeks';

const WEEK = 7 * 24 * 60;
const RESET = '2027-01-05T10:00:00.000Z';
const usage = (limits?: object[]): EngineEvent => ({ type: 'usage', limits }) as unknown as EngineEvent;
const week = (usedPercent: number, over: object = {}): object => ({ id: 'secondary', usedPercent, windowMinutes: WEEK, resetsAt: RESET, ...over });

it('takes the weekly window and no other, for that AI alone', () => {
  const w = new AiWeeks();
  expect(w.of('codex')).toEqual([]);
  expect(w.ingest('codex', usage([{ id: 'primary', usedPercent: 99, windowMinutes: 300, resetsAt: RESET }, week(42)]))).toBe(true);
  expect(w.of('codex')).toEqual([{ state: 'allowed', window: 'seven_day', used: 0.42, resetsAt: Date.parse(RESET) }]);
  expect(w.of('mine')).toEqual([]);
  expect(w.ingest('codex', usage([week(100)]))).toBe(true);
  expect(w.of('codex')).toMatchObject([{ state: 'reached' }]);
});

it('the same again is no news', () => {
  const w = new AiWeeks();
  w.ingest('codex', usage([week(42)]));
  expect(w.ingest('codex', usage([week(42)]))).toBe(false);
});

it.each([
  ['no limits', usage()],
  ['no week among them', usage([{ id: 'primary', usedPercent: 99, windowMinutes: 300, resetsAt: RESET }])],
  ['no reset time', usage([week(99, { resetsAt: undefined })])],
  ['a reset time that is none', usage([week(99, { resetsAt: 'soon' })])],
  ['a number that is none', usage([week(NaN)])],
  ['another event', { type: 'turn-end', failed: false } as unknown as EngineEvent],
])('%s: nothing is known', (_what, ev) => {
  const w = new AiWeeks();
  expect(w.ingest('codex', ev)).toBe(false);
  expect(w.of('codex')).toEqual([]);
});
