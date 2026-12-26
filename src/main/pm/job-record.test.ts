import { describe, expect, it } from 'vitest';
import { roundOf, stageTrail, type Job } from '../../shared/pm';
import { addItems, endItem, folderGoneReason, itemIn, itemOfSession, jobInNewFolder, setFolderGone, lastWord, linkSession, moveStage, newJob, noSuchItem, updateItem } from './job-record';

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

  it('Ingest to Done with QA failing twice: every arrival is kept, and the rounds are counted', () => {
    const template = { id: 'own', name: 'Own', stages: ['Ingest', 'Plan', 'Implement', 'QA', 'Code review', 'PR', 'Done'] };
    let j = job(addItems({ ...start(), template }, [{ title: 'one' }], T0));
    const at = (): [string, number] => [j.items[0].stage, roundOf(j.items[0])];
    // the worker session has begun, and nothing is skipped over for it
    j = job(linkSession(j, '1', { cardId: 'w', name: 'w', at: T0, purpose: 'work' }));
    expect(at()).toEqual(['Ingest', 1]);
    const seen: [string, number][] = [];
    for (const stage of ['Plan', 'Implement', 'QA', 'Implement', 'QA', 'Implement', 'QA', 'Code review', 'PR']) {
      // it makes no difference which of the two sessions says it, or that both do
      j = job(moveStage(j, '1', stage, T1));
      j = job(updateItem(j, '1', { stage }, T1));
      seen.push(at());
    }
    j = job(endItem(j, '1', 'done', '', T1));
    seen.push(at());
    expect(seen).toEqual([
      ['Plan', 1],
      ['Implement', 1],
      ['QA', 1],
      ['Implement', 2],
      ['QA', 2],
      ['Implement', 3],
      ['QA', 3],
      ['Code review', 1],
      ['PR', 1],
      ['Done', 1],
    ]);
    expect(stageTrail(j.items[0]).map((s) => s.stage)).toEqual(['Ingest', ...seen.map(([stage]) => stage)]);
  });

  it.each([
    // nothing is guessed: with no report an item stands where its worker session's start put it
    [['Queued', 'Working', 'QA', 'PR', 'Done'], 'Working'],
    [['Queued', 'Plan', 'Implement', 'Done'], 'Plan'],
    [['Ingest', 'Plan', 'Done'], 'Ingest'],
    [['Queued', 'Done'], 'Queued'],
  ])('an item that never reports, in %j, stays at %s until it is Done', (stages, stays) => {
    let j = job(addItems({ ...start(), template: { id: 'o', name: 'O', stages } }, [{ title: 'one' }], T0));
    j = job(linkSession(j, '1', { cardId: 'w', name: 'w', at: T0, purpose: 'work' }));
    // everything else that can happen to it on the way
    j = job(updateItem(j, '1', { pr: 'https://x.test/pull/1', needs_you: 'look' }, T1));
    j = job(linkSession(j, '1', { cardId: 'r', name: 'r', at: T1, purpose: 'review' }));
    j = job(linkSession(j, '1', { cardId: 'w2', name: 'w2', at: T1, purpose: 'work' }));
    j = lastWord(j, 'w2', true, T1) ?? j;
    expect(j.items[0].stage).toBe(stays);
    expect(roundOf(j.items[0])).toBe(1);
    expect(job(endItem(j, '1', 'done', '', T1)).items[0].stage).toBe('Done');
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

describe('a folder that was moved (issue 2190)', () => {
  const where = (p: string): string | undefined => (p.startsWith('/repo') ? p.replace('/repo', '/new') : undefined);
  const built = (): Job => {
    let j = withItems('one', 'two');
    for (const [item, cardId, folder] of [
      ['1', 'a', '/repo'],
      ['2', 'b', '/trees/b'],
    ]) {
      j = job(linkSession(j, item, { cardId, name: cardId, at: T0, purpose: 'work', folder }));
    }
    return j;
  };

  it('the PM session moved: every folder in its job that has a new place follows', () => {
    const before = built();
    const after = jobInNewFolder(before, true, new Map([['pm', '/repo']]), where, T1)!;
    expect(after.folder).toBe('/new');
    expect(after.items.map((i) => i.sessions[0].folder)).toEqual(['/new', '/trees/b']);
    expect(before.folder).toBe('/repo');
  });

  it('only a worker session moved: the job stays, and that session is where it went', () => {
    const after = jobInNewFolder(built(), false, new Map([['a', '/repo']]), where, T1)!;
    expect(after.folder).toBe('/repo');
    expect(after.items[0].sessions[0].folder).toBe('/new');
    expect(jobInNewFolder(built(), false, new Map([['b', '/elsewhere']]), where, T1)).toBeUndefined();
  });

  it('an item that waited for that folder no longer does; one that waits for something else still does', () => {
    const waits = setFolderGone(built(), '1', [], '/repo', T0)!;
    expect(itemIn(waits, '1')?.needsYou?.reason).toBe(folderGoneReason('/repo'));
    const after = jobInNewFolder(waits, false, new Map([['a', '/repo']]), where, T1)!;
    expect(itemIn(after, '1')?.needsYou).toBeUndefined();
    // written by a version before the standing PM, in its words
    const old = built();
    itemIn(old, '1')!.needsYou = { reason: folderGoneReason('/repo', 'the PM session'), at: T0 };
    expect(itemIn(jobInNewFolder(old, false, new Map([['a', '/repo']]), where, T1)!, '1')?.needsYou).toBeUndefined();
    expect(itemIn(setFolderGone(old, '1', ['/repo'], undefined, T1)!, '1')?.needsYou).toBeUndefined();
    const asks = built();
    itemIn(asks, '1')!.needsYou = { reason: 'which colour?', at: T0 };
    const kept = jobInNewFolder(asks, false, new Map([['a', '/repo']]), where, T1)!;
    expect(itemIn(kept, '1')?.needsYou?.reason).toBe('which colour?');
  });
});
