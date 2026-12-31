// A no that ended the turn of a PM itself (issue 2345).
import { describe, expect, it, vi } from 'vitest';
import type { TurnEndEvent } from '../sessions/engine-events';
import { PmRefused, type PmRefusedDeps } from './pm-refused';

type Refused = NonNullable<TurnEndEvent['refused']>;
const no = (what = '"git fetch"', over: Partial<Refused> = {}): Refused => ({ by: 'user', what, ...over });
const end = (refused?: Refused, failed = false): TurnEndEvent => ({ type: 'turn-end', failed, label: 'x', ...(refused ? { refused } : {}) });

function world(over: Partial<PmRefusedDeps> = {}) {
  const w = { coming: false, stopped: false, sent: [] as string[], warn: vi.fn() };
  const r = new PmRefused({
    isPm: (id) => id === 's-pm',
    hasComing: () => w.coming,
    wasStopped: () => w.stopped,
    submit: (_id, text) => {
      w.sent.push(text);
      return true;
    },
    log: { warn: w.warn, info: () => {} },
    ...over,
  });
  /** the end of a turn, as `SessionManager` and `index.ts` run it */
  const turn = (refused?: Refused, id = 's-pm'): boolean => {
    const takes = refused !== undefined && r.takes(id, refused);
    r.turnEnded(id, end(refused));
    return r.send(id) && takes;
  };
  return { w, r, turn };
}

describe('a PM that was refused something', () => {
  it('is told once what it was and to go on with the rest, with the user’s own reason', () => {
    const { w, turn } = world();
    expect(turn(no('"git fetch"', { reason: 'not now' }))).toBe(true);
    expect(w.sent).toHaveLength(1);
    expect(w.sent[0]).toContain('the user said no to "git fetch"');
    expect(w.sent[0]).toContain('"not now"');
    expect(w.sent[0]).toContain('Go on with the rest of your work without it');
    expect(w.sent[0]).toContain('Do not try to get the same thing done another way');
  });

  it('is not told to go on with work that is paused', () => {
    const { w, turn } = world({ onHold: () => true });
    turn(no());
    expect(w.sent[0]).toContain('Your work is paused, so start nothing new. Finish your answer without it, and tell the user what is left undone');
    expect(w.sent[0]).not.toContain('Go on with the rest');
  });

  it('a second no in a row sends nothing: the user has the word', () => {
    const { w, turn } = world();
    turn(no());
    expect(turn(no())).toBe(false);
    expect(w.sent).toHaveLength(1);
    // a turn that ended by itself begins the count again
    turn();
    expect(turn(no())).toBe(true);
    expect(w.sent).toHaveLength(2);
  });

  it('nothing goes in while something else is on its way, and no other session is told', () => {
    const { w, turn } = world();
    w.coming = true;
    expect(turn(no())).toBe(false);
    w.coming = false;
    expect(turn(no(), 's-other')).toBe(false);
    expect(w.sent).toEqual([]);
  });

  it('with the user’s next message there already, that one goes on instead', () => {
    const { w, turn } = world();
    expect(turn(no('"git fetch"', { next: true }))).toBe(false);
    expect(w.sent).toEqual([]);
  });

  it('a stopped turn does not begin the count again', () => {
    const { w, r, turn } = world();
    turn(no());
    w.stopped = true;
    r.turnEnded('s-pm', end());
    w.stopped = false;
    expect(turn(no())).toBe(false);
  });

  it('what cannot be looked at, or sent, breaks nothing', () => {
    const { w, turn } = world({ hasComing: () => { throw new Error('x'); } });
    expect(turn(no())).toBe(false);
    expect(w.warn).toHaveBeenCalled();
    const lost = world({ submit: () => { throw new Error('x'); } });
    expect(lost.turn(no())).toBe(false);
  });
});
