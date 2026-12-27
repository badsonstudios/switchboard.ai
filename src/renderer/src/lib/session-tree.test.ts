// Who is drawn under whom (issue 2183): `lib/session-tree`, on its own.
import { describe, it, expect } from 'vitest';
import { drawnParents, isLineNode, lineNode, pmWork, reviewTargets, rootOf, sameWork, withoutCircles } from './session-tree';
import type { ItemSession, Job, JobItem, PmRecord } from '../../../shared/pm';

const by = (o: Record<string, string>): Map<string, string> => new Map(Object.entries(o));
const open = (...ids: string[]): Set<string> => new Set(ids);
const got = (m: ReadonlyMap<string, string>): Record<string, string> => Object.fromEntries(m);

const AT = '2026-12-23T10:00:00.000Z';
const ses = (cardId: string, purpose: 'work' | 'review'): ItemSession => ({ cardId, name: cardId, at: AT, purpose });
const item = (id: string, ...sessions: ItemSession[]): JobItem => ({
  id,
  title: id,
  stage: 'Working',
  history: [{ stage: 'Working', at: AT }],
  sessions,
});
const job = (id: string, ...items: JobItem[]): Job => ({
  id,
  text: id,
  folder: '/p',
  template: { id: 'code', name: 'Code', stages: ['Working', 'Done'] },
  atOnce: 5,
  overrides: {},
  state: 'running',
  startedAt: AT,
  items,
});
const record = (cardId: string, now?: Job, ...past: Job[]): PmRecord => ({ cardId, ...(now ? { job: now } : {}), past });

describe('drawnParents', () => {
  it('a session is under the one that started it, at any depth', () => {
    const p = drawnParents(open('a', 'b', 'c', 'd', 'mine'), by({ b: 'a', c: 'b', d: 'c' }));
    expect(got(p)).toEqual({ b: 'a', c: 'b', d: 'c' });
    expect(rootOf('d', p)).toBe('a');
    expect(rootOf('mine', p)).toBe('mine');
  });

  it('a review is under the worker session it reviews, not under the PM session that started both', () => {
    const p = drawnParents(open('pm', 'w', 'r'), by({ w: 'pm', r: 'pm' }), by({ r: 'w' }), open('pm'));
    expect(got(p)).toEqual({ w: 'pm', r: 'w' });
  });

  it('a review whose worker session is closed is under the PM session', () => {
    expect(got(drawnParents(open('pm', 'r'), by({ r: 'pm' }), by({ r: 'w' }), open('pm')))).toEqual({ r: 'pm' });
  });

  it('a closed starter: its sessions move up to what it was under, as far as it takes', () => {
    const chain = by({ b: 'a', c: 'b', d: 'c' });
    expect(got(drawnParents(open('a', 'c', 'd'), chain))).toEqual({ c: 'a', d: 'c' });
    expect(got(drawnParents(open('a', 'd'), chain))).toEqual({ d: 'a' });
    // nothing open above it: the top level
    expect(got(drawnParents(open('d'), chain))).toEqual({});
  });

  it('what a closed review started goes up to the worker session that review was under', () => {
    const p = drawnParents(open('pm', 'w', 'helper'), by({ w: 'pm', r: 'pm', helper: 'r' }), by({ r: 'w' }), open('pm'));
    expect(got(p)).toEqual({ w: 'pm', helper: 'w' });
  });

  it('a PM session is under nobody', () => {
    expect(got(drawnParents(open('a', 'pm', 'w'), by({ pm: 'a', w: 'pm' }), undefined, open('pm')))).toEqual({ w: 'pm' });
  });

  it('a circle, a session that started itself, and a starter nobody knows are all top level', () => {
    expect(got(drawnParents(open('a', 'b', 'c'), by({ a: 'b', b: 'a', c: 'a' })))).toEqual({ c: 'a' });
    expect(got(drawnParents(open('a'), by({ a: 'a' })))).toEqual({});
    expect(got(drawnParents(open('a'), by({ a: 'never-heard-of' })))).toEqual({});
    // a circle through sessions that are closed
    expect(got(drawnParents(open('a'), by({ a: 'x', x: 'y', y: 'x' })))).toEqual({});
    expect(got(drawnParents(open('a'), by({ a: 'x', x: 'a' })))).toEqual({});
    // a review and its worker session naming each other
    expect(got(drawnParents(open('w', 'r'), by({ w: 'r', r: 'z' }), by({ r: 'w' })))).toEqual({});
  });
});

describe('pmWork (issue 2256)', () => {
  const over = (i: JobItem): JobItem => ({ ...i, ending: { kind: 'done', at: AT } });

  it('a line for each item that has not ended, newest worker session first, and the sessions of the others', () => {
    const r = record(
      'pm',
      job('j', item('1', ses('w1', 'work'), ses('r1', 'review'), ses('w1b', 'work')), item('2'), over(item('3', ses('w3', 'work')))),
      job('before', over(item('1', ses('old', 'work'))))
    );
    const w = pmWork([r]).get('pm')!;
    expect(w.lines).toEqual([
      { key: 'j/1', work: ['w1b', 'w1'], cards: ['w1', 'r1', 'w1b'] },
      { key: 'j/2', work: [], cards: [] },
    ]);
    expect([...w.ended].sort()).toEqual(['old', 'w3']);
  });

  it('a session that went on from an ended item to a new one is on the new one', () => {
    const r = record('pm', job('j', over(item('1', ses('w', 'work'))), item('2', ses('w', 'work'))));
    const w = pmWork([r]).get('pm')!;
    expect(w.lines.map((l) => [l.key, l.work])).toEqual([['j/2', ['w']]]);
    expect(w.ended.size).toBe(0);
  });

  it('is the same while the items only move from stage to stage', () => {
    const at = (stage: string) => pmWork([record('pm', job('j', { ...item('1', ses('w', 'work')), stage }))]);
    expect(sameWork(at('Working'), at('QA'))).toBe(true);
    expect(sameWork(at('Working'), pmWork([record('pm', job('j', item('1')))]))).toBe(false);
    expect(pmWork([record('pm')]).size).toBe(0);
  });

  it('puts what is on an item under its worker session, and under the item itself with none open', () => {
    const w = pmWork([record('pm', job('j', item('1', ses('w', 'work'), ses('r', 'review'))))]);
    const at = (...ids: string[]) => got(drawnParents(open(...ids), by({ w: 'pm', r: 'pm' }), by({ r: 'w' }), open('pm'), by({ sent: 'w' }), w));
    expect(at('pm', 'w', 'r', 'sent')).toEqual({ w: 'pm', r: 'w', sent: 'w' });
    const line = lineNode('pm', 'j/1');
    expect(isLineNode(line)).toBe(true);
    expect(at('pm', 'r', 'sent')).toEqual({ [line]: 'pm', r: line, sent: line });
    // no PM, no line: each is where it would be without a job
    expect(at('r', 'sent')).toEqual({});
  });
});

describe('withoutCircles', () => {
  it('hands the same map back when there is none, and takes out only what is on one', () => {
    const fine = by({ b: 'a', c: 'b' });
    expect(withoutCircles(fine)).toBe(fine);
    expect(got(withoutCircles(by({ x: 'y', y: 'z', z: 'x', tail: 'x', b: 'a' })))).toEqual({ tail: 'x', b: 'a' });
  });
});

describe('reviewTargets', () => {
  it('the newest worker session of the item started before the review', () => {
    const r = record('pm', job('j', item('1', ses('w1', 'work'), ses('r1', 'review')), item('2', ses('w2', 'work'))));
    expect(got(reviewTargets([r]))).toEqual({ r1: 'w1' });
  });

  it('a first try and a retry: each review stays with the one it reviewed, and so does a second round', () => {
    const it1 = item(
      '1',
      ses('try', 'work'),
      ses('r1', 'review'),
      ses('r2', 'review'),
      ses('retry', 'work'),
      ses('r3', 'review')
    );
    expect(got(reviewTargets([record('pm', job('j', it1))]))).toEqual({ r1: 'try', r2: 'try', r3: 'retry' });
  });

  it('a review nothing was worked on before is with nobody', () => {
    expect(reviewTargets([record('pm', job('j', item('1', ses('r', 'review'), ses('w', 'work'))))]).size).toBe(0);
  });

  it('past jobs count too, their sessions may still be open; and a PM session with no job is fine', () => {
    const r = record('pm', job('now'), job('before', item('1', ses('w', 'work'), ses('r', 'review'))));
    expect(got(reviewTargets([r, record('other')]))).toEqual({ r: 'w' });
  });
});
