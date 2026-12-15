// Issue 1871: the rules behind "New since you last looked".
import { describe, it, expect, beforeEach } from 'vitest';
import {
  arrivedSince,
  getLeftAt,
  leftAtOnLeave,
  leftOffScrollTop,
  lineSide,
  newestSeq,
  placeLeftOff,
  resetLeftOffMemory,
  setLeftAt,
} from './left-off';

const seqs = (...n: number[]): { seq: number }[] => n.map((seq) => ({ seq }));

describe('placeLeftOff', () => {
  it('draws nothing without a position', () => {
    expect(placeLeftOff(null, seqs(1, 2, 3), seqs(1, 2, 3))).toBeNull();
  });

  it('draws nothing when nothing newer arrived', () => {
    expect(placeLeftOff(3, seqs(1, 2, 3), seqs(1, 2, 3))).toBeNull();
  });

  it('goes above the first newer block the view draws', () => {
    expect(placeLeftOff(2, seqs(1, 2, 3, 4), seqs(1, 2, 3, 4))).toEqual({ seq: 3, at: 'before' });
  });

  it('skips what the verbosity filter hides: newer blocks only of hidden kinds draw nothing', () => {
    // 3 and 4 arrived but the filter left none of them
    expect(placeLeftOff(2, seqs(1, 2), seqs(1, 2))).toBeNull();
    // 3 hidden, 4 shown: the line is above 4
    expect(placeLeftOff(2, seqs(1, 2, 4), seqs(1, 2, 4))).toEqual({ seq: 4, at: 'before' });
  });

  it('a first new block folded away puts the line on the row that stands for it', () => {
    // a folded reply under prompt 1: 2..5 hidden, 6 is the next prompt
    expect(placeLeftOff(3, seqs(1, 2, 3, 4, 5, 6), seqs(1, 6))).toEqual({ seq: 1, at: 'fold' });
    // a shut burst fold headed by 3, holding 4 and 5
    expect(placeLeftOff(3, seqs(1, 2, 3, 4, 5, 6), seqs(1, 2, 3, 6))).toEqual({ seq: 3, at: 'fold' });
  });

  it('nothing past `upTo` is news: what you watch arrive after coming back draws no line', () => {
    expect(placeLeftOff(2, seqs(1, 2, 5), seqs(1, 2, 5), 4)).toBeNull();
    expect(placeLeftOff(2, seqs(1, 2, 3, 5), seqs(1, 2, 3, 5), 4)).toEqual({ seq: 3, at: 'before' });
  });

  it('an evicted position (everything in the buffer is newer) goes above the first block', () => {
    expect(placeLeftOff(5, seqs(10, 11), seqs(10, 11))).toEqual({ seq: 10, at: 'before' });
  });
});

describe('leaving and coming back', () => {
  beforeEach(() => resetLeftOffMemory());

  it('remembers the newest block, or keeps an unread line', () => {
    expect(leftAtOnLeave(null, seqs(1, 7, 3))).toBe(7);
    expect(leftAtOnLeave(4, seqs(1, 7, 3))).toBe(4);
    expect(leftAtOnLeave(null, [])).toBeNull();
  });

  it('arrivedSince is true only for something newer', () => {
    expect(arrivedSince(null, seqs(1))).toBe(false);
    expect(arrivedSince(3, seqs(1, 2, 3))).toBe(false);
    expect(arrivedSince(3, seqs(1, 2, 3, 4))).toBe(true);
    expect(newestSeq([])).toBeNull();
  });

  it('forgets a position whose seq now holds a different block (the stream was replaced unseen)', () => {
    const was = [{ seq: 1, kind: 'user', turnId: 'u1' }, { seq: 2, kind: 'assistant', ts: 't2' }];
    setLeftAt('s', 2, was);
    expect(getLeftAt('s', was)).toBe(2);
    // the same block, still streaming: same identity
    expect(getLeftAt('s', [{ seq: 2, kind: 'assistant', ts: 't2' }, { seq: 3, kind: 'assistant' }])).toBe(2);
    // evicted at the cap: trusted
    expect(getLeftAt('s', [{ seq: 5, kind: 'assistant' }])).toBe(2);
    // a different block at seq 2: a different stream
    expect(getLeftAt('s', [{ seq: 1, kind: 'user', turnId: 'x' }, { seq: 2, kind: 'user', turnId: 'x2' }])).toBeNull();
  });

  it('keeps one position per session, in memory', () => {
    setLeftAt('a', 4);
    setLeftAt('b', 9);
    expect(getLeftAt('a')).toBe(4);
    expect(getLeftAt('b')).toBe(9);
    setLeftAt('a', null);
    expect(getLeftAt('a')).toBeNull();
    expect(getLeftAt('c')).toBeNull();
  });
});

describe('geometry', () => {
  it('puts the line a quarter of the way down the view', () => {
    // scrolled to 1000, the line 600px below the view's top, a 400px view
    expect(leftOffScrollTop(1000, 600, 400)).toBe(1500);
    // never above the top
    expect(leftOffScrollTop(0, 20, 400)).toBe(0);
  });

  it('tells above, in and below apart; an edge counts as out', () => {
    const view = { top: 100, bottom: 500 };
    expect(lineSide({ top: 80, bottom: 100 }, view)).toBe('above');
    expect(lineSide({ top: 90, bottom: 110 }, view)).toBe('in');
    expect(lineSide({ top: 300, bottom: 320 }, view)).toBe('in');
    expect(lineSide({ top: 500, bottom: 520 }, view)).toBe('below');
  });
});
