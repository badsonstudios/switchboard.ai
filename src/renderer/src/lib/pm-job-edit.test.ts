// What the form of a running job holds: the changes, and nothing else (issue 2194).
import { describe, expect, it } from 'vitest';
import type { Job } from '../../../shared/pm';
import { NO_RULES, type ProjectRules } from '../../../shared/pm-rules';
import { changesFrom, jobEditOf, noChanges, rulesDiffer, shownDraft, shownOwnBranch, unreadIn, withRule, withoutCommand, type JobChanges } from './pm-job-edit';
import { withCommand, withOverride, type JobDraft } from './pm-job-draft';

const job = (over: Partial<Job> = {}): Job => ({
  id: 'j', text: 'Tickets', folder: '/r', template: { id: 'code', name: 'Code', stages: ['Queued', 'Done'] },
  atOnce: 5, overrides: {}, state: 'running', startedAt: '2026-12-24T10:00:00Z', items: [],
  start: { command: '/start {item}' }, finish: '/finish', ...over,
});
/** one thing done in the form */
const did = (j: Job, c: JobChanges, f: (d: JobDraft) => JobDraft): JobChanges => changesFrom(j, c, f(shownDraft(j, c)));
const rules = (over: Partial<ProjectRules>): ProjectRules => ({ ...NO_RULES, ...over });

describe('the changes', () => {
  it('nothing was touched: the form shows the job, and there is nothing to ask', () => {
    const j = job({ overrides: { whenDone: 'keep' } });
    expect(shownDraft(j, noChanges())).toEqual({
      text: 'Tickets', atOnce: '5', overrides: { whenDone: 'keep' }, startCommand: '/start {item}', finishCommand: '/finish', wrapUpCommand: '',
    });
    expect(jobEditOf(j, noChanges())).toBeNull();
  });

  it('one box is one change; put back, it is none', () => {
    const j = job();
    const typed = did(j, noChanges(), (d) => withCommand(d, 'startCommand', '/other '));
    expect(jobEditOf(j, typed)).toEqual({ startCommand: '/other' });
    expect(jobEditOf(j, did(j, typed, (d) => withCommand(d, 'startCommand', '/start {item}')))).toBeNull();
    expect(jobEditOf(j, did(j, noChanges(), (d) => withCommand(d, 'finishCommand', '')))).toEqual({ finishCommand: '' });
    // only a space more is the same command
    expect(jobEditOf(j, did(j, noChanges(), (d) => ({ ...d, startCommand: '/start {item} ' })))).toBeNull();
  });

  it('a command that can not be read any more: untouched it stays, and "none" is a change like any other', () => {
    const j = job({ start: { command: '' }, unread: { start: '7' } });
    expect(unreadIn(j, noChanges())).toEqual({ startCommand: '7' });
    expect(jobEditOf(j, did(j, noChanges(), (d) => withCommand(d, 'finishCommand', '/tidy')))).toEqual({ finishCommand: '/tidy' });
    const none = withoutCommand(j, noChanges(), 'startCommand');
    expect(jobEditOf(j, none)).toEqual({ startCommand: '' });
    expect(unreadIn(j, none)).toEqual({});
    // another change in the form keeps that
    expect(jobEditOf(j, did(j, none, (d) => ({ ...d, atOnce: '3' })))).toEqual({ startCommand: '', atOnce: 3 });
    // typed and rubbed out again is none too
    const typed = did(j, noChanges(), (d) => withCommand(d, 'startCommand', '/a'));
    expect(jobEditOf(j, typed)).toEqual({ startCommand: '/a' });
    expect(jobEditOf(j, did(j, typed, (d) => withCommand(d, 'startCommand', '')))).toEqual({ startCommand: '' });
  });

  it('a choice is a change of that choice alone, and "Settings:" hands it back', () => {
    const j = job({ overrides: { whenDone: 'keep' } });
    const more = did(j, noChanges(), (d) => withOverride(d, 'whenFailed', 'close-keep'));
    expect(jobEditOf(j, more)).toEqual({ overrides: { whenFailed: 'close-keep' } });
    const back = did(j, more, (d) => withOverride(d, 'whenDone', undefined));
    expect(jobEditOf(j, back)).toEqual({ overrides: { whenFailed: 'close-keep', whenDone: null } });
    expect(shownDraft(j, back).overrides).toEqual({ whenFailed: 'close-keep' });
    expect(jobEditOf(j, did(j, back, (d) => withOverride(withOverride(d, 'whenFailed', undefined), 'whenDone', 'keep')))).toBeNull();
  });

  it('what moved on the job meanwhile is shown, and is not put back', () => {
    const typed = did(job(), noChanges(), (d) => withCommand(d, 'startCommand', '/other'));
    const moved = job({ atOnce: 2, finish: '/tidy', overrides: { whenDone: 'keep' } });
    expect(shownDraft(moved, typed)).toMatchObject({ atOnce: '2', startCommand: '/other', finishCommand: '/tidy', overrides: { whenDone: 'keep' } });
    expect(jobEditOf(moved, typed)).toEqual({ startCommand: '/other' });
    // somebody else made the same change
    expect(jobEditOf(job({ start: { command: '/other' } }), typed)).toBeNull();
  });

  it('who makes the worktree goes with a start command, and with none it is nothing', () => {
    const j = job();
    expect(jobEditOf(j, { ownBranch: true, overrides: {} })).toEqual({ ownBranch: true });
    expect(jobEditOf(j, { ownBranch: false, overrides: {} })).toBeNull();
    expect(jobEditOf(j, { ownBranch: true, startCommand: '', overrides: {} })).toEqual({ startCommand: '' });
    // another change in the form keeps it
    expect(did(j, { ownBranch: true, overrides: {} }, (d) => ({ ...d, atOnce: '3' }))).toEqual({ ownBranch: true, atOnce: '3', overrides: {} });
  });
});

describe('the project’s rules beside it', () => {
  const differs = (r: ProjectRules | undefined, j = job(), c = noChanges()) => rulesDiffer(r, shownDraft(j, c), shownOwnBranch(j, c));

  it('says each command that is another one, and nothing where the rules have none', () => {
    expect(differs(undefined)).toEqual([]);
    expect(differs(rules({ startCommand: '/start {item}' }))).toEqual([]);
    expect(differs(rules({ startCommand: '/new', wrapUpCommand: '/wrap' }))).toEqual([
      { field: 'startCommand', command: '/new' },
      { field: 'wrapUpCommand', command: '/wrap' },
    ]);
    expect(differs(rules({ startCommand: '/start {item}', ownBranch: true }))).toEqual([
      { field: 'startCommand', command: '/start {item}', onlyOwnBranch: true },
    ]);
  });

  it('taking it takes what the rules say of it, and the line goes', () => {
    const r = rules({ startCommand: '/new', ownBranch: true, finishCommand: '/tidy' });
    const j = job();
    const one = withRule(j, noChanges(), r, 'startCommand');
    expect(jobEditOf(j, one)).toEqual({ startCommand: '/new', ownBranch: true });
    expect(differs(r, j, one).map((d) => d.field)).toEqual(['finishCommand']);
    const both = withRule(j, one, r, 'finishCommand');
    expect(jobEditOf(j, both)).toEqual({ startCommand: '/new', ownBranch: true, finishCommand: '/tidy' });
    expect(differs(r, j, both)).toEqual([]);
  });
});
