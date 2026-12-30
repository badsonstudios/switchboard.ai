import { expect, it } from 'vitest';
import { LastTurnFailed } from './last-turn';

const end = (over: object = {}) => ({ type: 'turn-end' as const, failed: false, label: 'x', ...over });

it('knows the last turn failed, until one ends well, was stopped, or was refused something', () => {
  const t = new LastTurnFailed();
  expect(t.has('a')).toBe(false);
  t.turnEnded('a', end({ failed: true }), false);
  expect([t.has('a'), t.has('b')]).toEqual([true, false]);
  t.turnEnded('a', end(), false);
  expect(t.has('a')).toBe(false);
  // Claude calls a stopped turn a failed one
  t.turnEnded('a', end({ failed: true }), true);
  expect(t.has('a')).toBe(false);
  t.turnEnded('a', end({ failed: true, refused: { by: 'user', what: 'x' } }), false);
  expect(t.has('a')).toBe(false);
  t.turnEnded('a', end({ failed: true }), false);
  t.ended('a');
  expect(t.has('a')).toBe(false);
});
