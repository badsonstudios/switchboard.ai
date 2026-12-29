// #1668: a "same failure again and again" row in the attention queue. It is
// queued (Events lists it, Ctrl+Space walks to it, the Needed filter keeps
// it), in the band of a returned review, and it counts as "needs you" the way
// that row does: a row with buttons on it, nothing blocked.
import { describe, it, expect } from 'vitest';
import { AttentionEvent, attentionQueue, callOf, callingCards, queueable } from './queue';

const ev = (kind: AttentionEvent['kind'], sessionId: string, minute: number, id: number): AttentionEvent => ({
  id,
  sessionId,
  kind,
  at: `2026-12-14T10:${String(minute).padStart(2, '0')}:00.000Z`,
});

describe('looping in the queue', () => {
  it('is queueable and a demand', () => {
    expect(queueable(ev('looping', 'a', 1, 1))).toBe(true);
    expect(callOf(ev('looping', 'a', 1, 1))).toBe('looping');
    expect([...callingCards([ev('looping', 'a', 1, 1)], (s) => `card-${s}`).keys()]).toEqual(['card-a']);
  });

  it('sits below a blocked or crashed session and above finished work', () => {
    const q = attentionQueue([
      ev('done', 'd', 1, 1),
      ev('looping', 'l', 2, 2),
      ev('crashed', 'c', 3, 3),
      ev('needs-permission', 'p', 4, 4),
    ]);
    expect(q.map((e) => e.kind)).toEqual(['needs-permission', 'crashed', 'looping', 'done']);
  });
});
