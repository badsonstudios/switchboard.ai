import { describe, expect, it } from 'vitest';
import type { Job } from '../../shared/pm';
import { addItems, endItem, itemIn, itemOfSession, linkSession, moveStage, newJob, noSuchItem, updateItem } from './job-record';

const T0 = '2026-12-22T10:00:00.000Z';
const T1 = '2026-12-22T11:00:00.000Z';

function start(): Job {
  return newJob({
    text: 'Two tickets',
    folder: '/repo',
    template: { id: 'code', name: 'Code', stages: ['Queued', 'Working', 'QA', 'PR', 'Done'] },
    atOnce: 5,
    overrides: {},
    startedAt: T0,
  });
}

function withItems(...titles: string[]): Job {
  const v = addItems(start(), titles.map((title) => ({ title })), T0);
  if (!v.ok) throw new Error(v.reason);
  return v.job;
}

/** The refusal's sentence. */
function why(v: { ok: true } | { ok: false; reason: string }): string {
  if (v.ok) throw new Error('that was not refused');
  return v.reason;
}
function job(v: { ok: true; job: Job } | { ok: false; reason: string }): Job {
  if (!v.ok) throw new Error(v.reason);
  return v.job;
}

describe('add_items', () => {
  it('gives each an id, the first stage and a link, and leaves the job it was given alone', () => {
    const before = start();
    const v = addItems(before, [{ title: ' Fix\nit ', id: '#12', link: 'https://x.test/12' }, { title: 'Next' }, { title: 'Number', id: 7 }], T0);
    expect(v).toMatchObject({
      ok: true,
      items: [
        { id: '#12', title: 'Fix it', link: 'https://x.test/12', stage: 'Queued', history: [{ stage: 'Queued', at: T0 }], sessions: [] },
        { id: '2', title: 'Next' },
        { id: '7', title: 'Number' },
      ],
    });
    expect(before.items).toHaveLength(0);
  });

  it('skips a number that is taken', () => {
    const v = addItems(start(), [{ title: 'a', id: '2' }, { title: 'b' }, { title: 'c' }], T0);
    expect(job(v).items.map((i) => i.id)).toEqual(['2', '3', '4']);
  });

  it('all or none, and says which one and why', () => {
    expect(why(addItems(start(), [], T0))).toContain('at least one');
    expect(why(addItems(start(), 'x', T0))).toContain('list');
    expect(why(addItems(start(), [{ title: 'ok' }, 'x'], T0))).toContain('item 2 in the list');
    expect(why(addItems(start(), [{ title: ' ' }], T0))).toContain('no title');
    expect(why(addItems(start(), [{ title: 'a', id: 'x'.repeat(41) }], T0))).toContain('longer than 40');
    expect(why(addItems(start(), [{ title: 'a', id: '12' }, { title: 'b', id: '#12' }], T0))).toContain('already an item');
    expect(why(addItems(start(), [{ title: 'a', link: 'ticket 4' }], T0))).toContain('http');
    expect(why(addItems(withItems('one'), Array.from({ length: 200 }, () => ({ title: 'x' })), T0))).toContain('at most 200');
  });
});

describe('moving an item', () => {
  it('forwards and backwards, each arrival with its time', () => {
    let j = withItems('one');
    j = job(moveStage(j, '1', 'qa', T0));
    j = job(moveStage(j, '1', 'Working', T1));
    expect(j.items[0]).toMatchObject({ stage: 'Working' });
    expect(j.items[0].history.map((h) => h.stage)).toEqual(['Queued', 'QA', 'Working']);
    // staying put is not an arrival
    expect(job(moveStage(j, '1', 'Working', T1)).items[0].history).toHaveLength(3);
  });

  it('a stage the job does not have is refused, with the ones it has', () => {
    expect(why(moveStage(withItems('one'), '1', 'Testing', T0))).toBe(
      '"Testing" is not a stage of this job. Its stages are: Queued, Working, QA, PR, Done'
    );
    expect(why(moveStage(withItems('one'), '1', undefined, T0))).toContain('Its stages are');
  });

  it('an item that is not there is refused, with the ones that are', () => {
    expect(why(moveStage(withItems('one', 'two'), '9', 'QA', T0))).toBe('there is no item "9" in this job. Its items are: 1, 2');
    expect(noSuchItem(start(), '9')).toContain('no items yet');
    expect(itemIn(withItems('one'), '#1')?.title).toBe('one');
    expect(itemIn(withItems('one'), 1)?.title).toBe('one');
    expect(itemIn(withItems('one'), {})).toBeUndefined();
  });
});

describe('update_item', () => {
  it('changes what was given, and "" clears what can be cleared', () => {
    let j = job(updateItem(withItems('one'), '1', { stage: 'PR', pr: 'https://x.test/pull/1', needs_you: 'merge it', title: 'Uno' }, T1));
    expect(j.items[0]).toMatchObject({ title: 'Uno', stage: 'PR', pr: 'https://x.test/pull/1', needsYou: { reason: 'merge it', at: T1 } });
    j = job(updateItem(j, '1', { pr: '', needs_you: '' }, T1));
    expect(j.items[0].pr).toBeUndefined();
    expect(j.items[0].needsYou).toBeUndefined();
    expect(j.items[0].stage).toBe('PR');
  });

  it('one bad field and nothing is changed', () => {
    const j = withItems('one');
    expect(why(updateItem(j, '1', { stage: 'QA', pr: 'pull 4' }, T1))).toContain('"pr"');
    expect(why(updateItem(j, '1', { title: '' }, T1))).toContain('title');
    expect(why(updateItem(j, '1', { needs_you: 4 }, T1))).toContain('needs_you');
    expect(why(updateItem(j, '1', {}, T1))).toContain('at least one of');
    expect(j.items[0].stage).toBe('Queued');
  });
});

describe('ending an item', () => {
  it('done stands at the last stage; the job is finished with its last item', () => {
    let j = job(updateItem(withItems('one', 'two'), '1', { needs_you: 'x' }, T0));
    j = job(endItem(j, '1', 'done', undefined, T1));
    expect(j.items[0]).toMatchObject({ stage: 'Done', ending: { kind: 'done', at: T1 } });
    expect(j.items[0].needsYou).toBeUndefined();
    expect(j.state).toBe('running');
    j = job(endItem(j, '2', 'cancelled', 'not wanted', T1));
    expect(j.items[1]).toMatchObject({ stage: 'Queued', ending: { kind: 'cancelled', reason: 'not wanted' } });
    expect(j).toMatchObject({ state: 'finished', finishedAt: T1 });
  });

  it('failed and cancelled need a reason; the ending is one of three; it happens once', () => {
    const j = withItems('one');
    expect(why(endItem(j, '1', 'failed', '  ', T0))).toContain('say why');
    expect(why(endItem(j, '1', 'finished', 'x', T0))).toContain('done, failed, cancelled');
    const ended = job(endItem(j, '1', 'done', '', T0));
    expect(why(endItem(ended, '1', 'failed', 'x', T1))).toContain('already ended (done)');
    expect(why(moveStage(ended, '1', 'QA', T1))).toContain('already ended');
    expect(why(updateItem(ended, '1', { needs_you: 'x' }, T1))).toContain('already ended');
    // its pull request can still be put right
    expect(job(updateItem(ended, '1', { pr: 'https://x.test/1' }, T1)).items[0].pr).toBe('https://x.test/1');
  });

  it('a finished job is open again when an item is added', () => {
    const ended = job(endItem(withItems('one'), '1', 'done', '', T0));
    const again = job(addItems(ended, [{ title: 'one more' }], T1));
    expect(again.state).toBe('running');
    expect(again.finishedAt).toBeUndefined();
  });
});

describe('the worker session of an item', () => {
  const s = (cardId: string, purpose: 'work' | 'review' = 'work') => ({ cardId, name: cardId, at: T1, purpose });

  it('takes it off the waiting stage; a reviewer moves nothing', () => {
    const j = job(linkSession(withItems('one'), '1', s('w')));
    expect(j.items[0].stage).toBe('Working');
    expect(job(linkSession(withItems('one'), '1', s('r', 'review'))).items[0].stage).toBe('Queued');
    expect(itemOfSession(j, 'w')?.id).toBe('1');
    expect(itemOfSession(j, 'x')).toBeUndefined();
    expect(itemOfSession(undefined, 'w')).toBeUndefined();
  });

  it('a second one is added, and a card is never listed twice', () => {
    let j = job(linkSession(withItems('one'), '1', s('w')));
    j = job(linkSession(j, '1', s('w2')));
    j = job(linkSession(j, '1', s('w')));
    expect(j.items[0].sessions.map((x) => x.cardId)).toEqual(['w2', 'w']);
  });
});
