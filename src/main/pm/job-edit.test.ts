// The settings a job goes by, what it remembers of a change that its PM has not
// heard of, and the words for that (issue 2194). The moments are in `job-resume.test`.
import { describe, expect, it } from 'vitest';
import { sameSettings, settingsTold, withSettings } from './job-edit';
import { changedLines, editWords } from './job-edit-news';
import { addItems, linkSession, newJob, noCommandReason, pauseJob, takenUp } from './job-record';
import { jobOf, jobSettings, pmDefaults, ranInOwnTree, type Job, type JobSettings } from '../../shared/pm';

const AT = '2026-12-24T10:00:00.000Z';
const TEMPLATE = { id: 'simple', name: 'Simple', stages: ['Queued', 'Working', 'Done'] };
const job = (over: Partial<Job> = {}): Job => ({
  ...newJob({ text: 'Tickets', folder: '/repo', template: TEMPLATE, atOnce: 5, overrides: {}, startedAt: AT }),
  ...over,
});
const commanded = (over: Partial<Job> = {}): Job =>
  job({ start: { command: '/start {item}' }, finish: '/finish {item}', wrapUp: '/wrap-up', ...over });
interface Edit {
  startCommand?: string;
  finishCommand?: string;
  wrapUpCommand?: string;
  atOnce?: number;
  overrides?: JobSettings['overrides'];
}
/** The settings of a job with this change in them, as version 0.8.167 made them; '' takes a command away. */
const edited = (j: Job, e: Edit): JobSettings => {
  const { start, finish, wrapUp, ...rest } = jobSettings(j);
  const [s, f, w] = [e.startCommand ?? start?.command, e.finishCommand ?? finish, e.wrapUpCommand ?? wrapUp];
  return {
    ...rest,
    ...(e.atOnce !== undefined ? { atOnce: e.atOnce } : {}),
    overrides: { ...rest.overrides, ...e.overrides },
    ...(s ? { start: { ...start, command: s } } : {}),
    ...(f ? { finish: f } : {}),
    ...(w ? { wrapUp: w } : {}),
  };
};

describe('what the job remembers until the PM session has been told', () => {
  it('the first of several changes, across a save, and not after it was told', () => {
    const j = commanded();
    const once = withSettings(j, edited(j, { startCommand: '/b' }));
    const twice = withSettings(once, edited(once, { startCommand: '', atOnce: 2 }));
    expect(twice).not.toHaveProperty('start');
    expect(twice.editedFrom).toEqual(jobSettings(j));
    const read = jobOf(JSON.parse(JSON.stringify(twice)));
    expect(read).toEqual(twice);
    expect(settingsTold(read!)).not.toHaveProperty('editedFrom');
    expect(settingsTold(j)).toBeUndefined();
  });

  it('a record from before this is read as it was', () => {
    const j = commanded();
    expect(jobOf(JSON.parse(JSON.stringify(j)))).toEqual(j);
    expect(jobOf({ ...j, editedFrom: 'x' })).not.toHaveProperty('editedFrom');
  });

  it('a session from before this, whose command made its own worktree, is still known to be one after a change', () => {
    const j = commanded({ start: { command: '/start {item}', ownBranch: true } });
    const items = addItems(j, [{ id: 'a', title: 'A' }, { id: 'b', title: 'B' }], AT);
    if (!items.ok) throw new Error(items.reason);
    const began = linkSession(items.job, 'a', { cardId: 'w', name: 'w', at: AT, purpose: 'work' });
    if (!began.ok) throw new Error(began.reason);
    const next = jobOf(JSON.parse(JSON.stringify(withSettings(began.job, edited(began.job, { startCommand: '' })))))!;
    expect(next.items.map((i) => ranInOwnTree(next, i))).toEqual([true, false]);
    // ...and one that is in a folder switchboard knows is not
    const there = linkSession(items.job, 'b', { cardId: 'v', name: 'v', at: AT, purpose: 'work', folder: '/wt/b' });
    expect(there.ok && ranInOwnTree(there.job, there.item)).toBe(false);
  });

  it('settings are compared by what they say, not by the order they are written in', () => {
    const a = job({ overrides: { qa: { mode: 'self', maxRounds: 1 }, whenDone: 'keep' } });
    const b = job({ overrides: { whenDone: 'keep', qa: { maxRounds: 1, mode: 'self' } } });
    expect(sameSettings(a, b)).toBe(true);
    expect(sameSettings(a, { ...b, atOnce: 4 })).toBe(false);
  });
});

describe('the words', () => {
  const settings = pmDefaults();
  const after = (j: Job, edit: Edit): Job => withSettings(j, edited(j, edit));

  it('names the old and the new of each thing, and nothing that is the same', () => {
    const j = commanded();
    expect(changedLines(settings, j, after(j, { startCommand: '/other {item}', atOnce: 2 }))).toEqual([
      'Start command: was /start {item}. NOW: /other {item}.',
      'Worker sessions at once: was 5. NOW: 2.',
    ]);
    expect(changedLines(settings, j, after(j, { finishCommand: '', wrapUpCommand: '/tidy' }))).toEqual([
      'Finish command: was /finish {item}. NOW: none.',
      'Wrap-up command: was /wrap-up. NOW: /tidy.',
    ]);
  });

  it('a start command that goes brings back what it decided', () => {
    const j = commanded();
    const lines = changedLines(settings, j, after(j, { startCommand: '' })).join('\n');
    expect(lines).toContain('NOW: none, so worker sessions follow the worker brief');
    expect(lines).toContain('Merge: was the start command decides. NOW: merge once CI is green.');
    expect(lines).toContain('Who checks an item: was the start command\'s own workflow. NOW: a separate worker session');
  });

  it('a choice that comes to the same is no news', () => {
    const j = job();
    expect(editWords(settings, j, after(j, { overrides: { mergePolicy: settings.mergePolicy } }))).toBeUndefined();
  });

  it('what moved in Settings meanwhile is not put down as a change of the user’s', () => {
    const j = job();
    const next = after(j, { atOnce: 2 });
    expect(changedLines({ ...settings, mergePolicy: 'leave-branch' }, j, next)).toEqual(['Worker sessions at once: was 5. NOW: 2.']);
  });

  it('the number at once is the project’s, also where it is not what the job began with', () => {
    const j = job();
    const next = after(j, { startCommand: '/start {item}' });
    expect(changedLines(settings, j, next, 2).join('\n')).not.toContain('at once');
    const words = editWords(settings, j, next, 2)!;
    expect(words).toMatch(/Worker sessions at once[^\n]*2/);
    expect(words).not.toMatch(/Worker sessions at once[^\n]*5/);
  });

  it('says what running sessions keep, that a retry gets the change, and gives every setting as it is now', () => {
    const j = commanded();
    const words = editWords(settings, j, after(j, { startCommand: '/other {item}' }))!;
    expect(words).toContain('keeps what it was started with: leave it alone');
    expect(words).toContain('the retry of an item that began under the old settings');
    expect(words).toContain('- Start command: /other {item}. It replaces the worker brief');
    expect(words.match(/\/start \{item\}/g)).toHaveLength(1);
    expect(words).toContain(STILL);
  });
  const STILL = 'wait'; // no items yet: it goes on waiting

  it('a paused job: it takes this in and starts nothing', () => {
    const j = pauseJob(commanded(), { why: 'user', at: AT });
    expect(editWords(settings, j, after(j, { startCommand: '/other' }))).toContain('start nothing yet: the user has PAUSED your work on this project');
  });
});

describe('an item that waits for a command Claude does not have', () => {
  const session = (cardId: string) => ({ cardId, name: cardId, at: AT, purpose: 'work' as const });
  const stuck = (): Job => {
    const j = addItems(commanded({ start: { command: '/typo {item}' } }), [{ id: '12', title: 'x' }, { id: '13', title: 'y' }], AT);
    if (!j.ok) throw new Error(j.reason);
    const linked = linkSession(j.job, '12', session('w1'), 'typo');
    if (!linked.ok) throw new Error(linked.reason);
    return linked.job;
  };

  it('its reason says that the command can be changed', () => {
    expect(noCommandReason('typo')).toContain('Project settings');
    expect(noCommandReason('typo')).not.toContain('start a new job');
  });

  it('is named when the command is another one, and only then', () => {
    const j = stuck();
    const next = withSettings(j, edited(j, { startCommand: '/start {item}' }));
    const words = editWords(pmDefaults(), j, next);
    expect(words).toContain('Nobody works on "12"');
    expect(words).not.toContain('"13"');
    expect(editWords(pmDefaults(), j, withSettings(j, edited(j, { atOnce: 1 })))).not.toContain('Nobody works on');
  });

  it('loses its mark once it is started with the other one, or the user types in the session it had', () => {
    const j = stuck();
    const next = withSettings(j, edited(j, { startCommand: '/start {item}' }));
    const again = linkSession(next, '12', session('w2'));
    expect(again.ok && again.item.needsYou).toBeUndefined();
    expect(takenUp(next, 'w1')?.items[0].needsYou).toBeUndefined();
    // the words of an older version of the app are known too, and somebody else's are left alone
    const old = structuredClone(next);
    old.items[0].needsYou!.reason = 'Claude has no command /typo in this project, so nothing was sent to the worker session. Something else.';
    expect(takenUp(old, 'w1')?.items[0].needsYou).toBeUndefined();
    old.items[0].needsYou!.reason = 'Sign in to the registry';
    expect(takenUp(old, 'w1')).toBeUndefined();
  });
});
