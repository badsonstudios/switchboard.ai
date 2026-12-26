// What the job form sends, and the words it keeps (issue 2143, part B).
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { JOB_TEXT_MAX, pmDefaults, unusableOverrides, type Job, type JobOverrides } from '../../../shared/pm';
import { NO_RULES, UNREAD_RULES } from '../../../shared/pm-rules';
import {
  draftTemplate,
  dropJobDraft,
  emptyDraft,
  handDraftTo,
  jobHandedBack,
  jobProblem,
  jobRequestOf,
  loadJobDraft,
  resetJobDraftsForTest,
  saveJobDraft,
  settleJobDrafts,
  undelivered,
  withOverride,
  withCommand,
  endingProblem,
  type JobDraft,
} from './pm-job-draft';
import { uiAll, uiSetSoon } from './ui-state';

const S = pmDefaults();
const draft = (over: Partial<JobDraft> = {}): JobDraft => ({ ...emptyDraft(), text: 'do 1 and 2', folder: '/r', ...over });

/** as it is kept: where it works is asked afresh (issue 2193) */
const kept = (over: Partial<JobDraft> = {}): JobDraft => {
  const d = draft(over);
  delete d.folder;
  return d;
};

/** a job given to a new card and never begun: it was for one project, and stays so */
const owed = (over: Partial<JobDraft> = {}): JobDraft => ({ ...draft(over), sent: true });

beforeEach(() => {
  vi.useRealTimers();
  resetJobDraftsForTest();
});

describe('the request', () => {
  it('sends the text, the first template and the setting\'s number, and no choice nobody made', () => {
    expect(jobRequestOf(draft({ text: '  do 1 and 2 \n' }), S)).toEqual({ text: 'do 1 and 2', templateId: 'code', atOnce: 5 });
  });

  it('sends every choice that was made, in a shape main can read', () => {
    const chosen: Required<JobOverrides> = {
      mergePolicy: 'open-pr',
      qa: { mode: 'self', maxRounds: 2 },
      workerMode: 'ask',
      whenDone: 'keep',
      whenFailed: 'close-keep',
      worker: { model: 'sonnet', effort: 'high' },
      light: { model: 'haiku', effort: 'low' },
    };
    let d = draft({ templateId: 'simple', atOnce: '3' });
    for (const k of Object.keys(chosen) as (keyof JobOverrides)[]) d = withOverride(d, k, chosen[k]);
    const r = jobRequestOf(d, S);
    expect(r).toEqual({ text: 'do 1 and 2', templateId: 'simple', atOnce: 3, overrides: chosen });
    expect(unusableOverrides(r.overrides)).toEqual([]);
  });

  it('a choice handed back to Settings is not sent', () => {
    const d = withOverride(withOverride(draft(), 'mergePolicy', 'open-pr'), 'mergePolicy', undefined);
    expect(jobRequestOf(d, S)).not.toHaveProperty('overrides');
  });

  it('a template that left Settings is the default one, never a dead name', () => {
    expect(jobRequestOf(draft({ templateId: 'gone' }), S).templateId).toBe('code');
    expect(jobRequestOf(draft({ templateId: 'gone' }), { ...S, defaultTemplate: 'general' }).templateId).toBe('general');
  });
});

describe('the start command (issue 2145)', () => {
  const rules = { ...NO_RULES, startCommand: '/start-ticket {item}' };

  it('what the form showed is sent, so a file that changes meanwhile changes nothing', () => {
    expect(jobRequestOf(draft(), S, rules)).toMatchObject({ startCommand: '/start-ticket {item}', ownBranch: false });
    expect(jobRequestOf(draft(), S, { ...rules, ownBranch: true }).ownBranch).toBe(true);
    expect(jobRequestOf(draft(), S, { ...NO_RULES }).startCommand).toBe('');
    // no rules were read: main reads them
    expect(jobRequestOf(draft(), S)).not.toHaveProperty('startCommand');
  });

  it('typed back to the project’s own, it is the project’s own again', () => {
    expect(withCommand(withCommand(draft(), 'startCommand', '/other', rules), 'startCommand', '/start-ticket {item}', rules)).toEqual(draft());
  });

  it('one typed for the job is sent, and so is "none"', () => {
    expect(jobRequestOf(withCommand(draft(), 'startCommand', ' /other 1 ', rules), S, rules).startCommand).toBe('/other 1');
    expect(jobRequestOf(withCommand(draft(), 'startCommand', '', rules), S, rules).startCommand).toBe('');
  });


  it('one that cannot be sent stops the start, and says which way', () => {
    const problem = (typed: string) => jobProblem(withCommand(draft(), 'startCommand', typed, rules), S, true, rules);
    expect(problem('start-ticket')).toBe('command-not-a-command');
    expect(problem('/permissions')).toBe('command-settings-command');
    expect(problem('')).toBeNull();
  });
});

describe('what a project does differently (issue 2248)', () => {
  it('its template, else the default one, with or without a start command, and never over one the user picked', () => {
    const settings = { ...S, defaultTemplate: 'general' };
    for (const startCommand of ['', '/start-ticket {item}']) {
      const named = (d: JobDraft, template = ''): string => draftTemplate(d, settings, { ...NO_RULES, startCommand, template }).name;
      expect(named(draft())).toBe('General');
      expect(named(draft(), 'SIMPLE')).toBe('Simple');
      expect(named(draft(), 'gone')).toBe('General');
      expect(named(draft({ templateId: 'code' }), 'Simple')).toBe('Code');
    }
    // in no project
    expect(draftTemplate(draft(), settings).name).toBe('General');
  });

  it('its choices are sent as the form showed them, under the ones made for the job', () => {
    const rules = { ...NO_RULES, mergePolicy: 'open-pr' as const, qaRounds: 2 };
    expect(jobRequestOf(draft(), S, rules).overrides).toEqual({ mergePolicy: 'open-pr', qa: { mode: 'reviewer', maxRounds: 2 } });
    const own = withOverride(draft(), 'mergePolicy', 'merge-on-green');
    expect(jobRequestOf(own, S, rules).overrides).toMatchObject({ mergePolicy: 'merge-on-green', qa: { maxRounds: 2 } });
    expect(jobRequestOf(draft(), S, NO_RULES)).not.toHaveProperty('overrides');
    // a start command checks its own work: rounds alone start no reviewer beside it
    expect(jobRequestOf(draft({ startCommand: '/go' }), S, rules).overrides).toEqual({ mergePolicy: 'open-pr' });
    expect(jobRequestOf(draft(), S, { ...UNREAD_RULES }).overrides).toEqual({ mergePolicy: 'open-pr' });
  });
});

describe('the finish and wrap-up commands (issue 2145)', () => {
  const rules = { ...NO_RULES, finishCommand: '/finish {item}', wrapUpCommand: '/wrap-up' };

  it('are sent as they were shown, or as typed for this job, or as none', () => {
    expect(jobRequestOf(draft(), S, rules)).toMatchObject({ startCommand: '', finishCommand: '/finish {item}', wrapUpCommand: '/wrap-up' });
    const own = withCommand(withCommand(draft(), 'finishCommand', '', rules), 'wrapUpCommand', '/mine', rules);
    expect(jobRequestOf(own, S, rules)).toMatchObject({ finishCommand: '', wrapUpCommand: '/mine' });
    expect(withCommand(own, 'finishCommand', '/finish {item}', rules)).not.toHaveProperty('finishCommand');
    expect(jobRequestOf(draft(), S)).not.toHaveProperty('finishCommand');
  });

  it('one that cannot be used stops the start, and says which', () => {
    const bad = withCommand(draft(), 'wrapUpCommand', '/wrap-up {item}', rules);
    expect(jobProblem(bad, S, true, rules)).toBe('ending-command');
    expect(endingProblem(bad, rules)).toEqual({ field: 'wrapUpCommand', what: 'no-item-here' });
    expect(endingProblem(withCommand(draft(), 'finishCommand', 'finish', rules), rules)).toEqual({ field: 'finishCommand', what: 'not-a-command' });
    expect(jobProblem(draft(), S, true, rules)).toBeNull();
  });
});

describe('what stops a start', () => {
  it.each([
    [draft({ folder: undefined }), true, 'no-folder'],
    [draft({ folder: undefined }), false, null],
    [draft({ text: ' \n ' }), true, 'no-text'],
    [draft({ text: 'x'.repeat(JOB_TEXT_MAX + 1) }), true, 'too-long'],
    [draft({ atOnce: '' }), true, 'at-once'],
    [draft({ atOnce: '0' }), true, 'at-once'],
    [draft({ atOnce: '21' }), true, 'at-once'],
    [draft({ atOnce: '2.5' }), true, 'at-once'],
    [draft({ atOnce: '20' }), true, null],
  ] as const)('%#', (d, needsFolder, problem) => {
    expect(jobProblem(d, S, needsFolder)).toBe(problem);
  });
});

describe('the words', () => {
  it('are kept per form, and an empty one leaves nothing behind', () => {
    saveJobDraft(draft());
    saveJobDraft(draft({ text: 'mine' }), 'a');
    expect([loadJobDraft()?.text, loadJobDraft('a')?.text]).toEqual(['do 1 and 2', 'mine']);
    saveJobDraft(emptyDraft());
    dropJobDraft('a');
    expect([loadJobDraft(), loadJobDraft('a')]).toEqual([undefined, undefined]);
  });

  it('go with the card they were given to, and a card still starting keeps them', () => {
    saveJobDraft(draft());
    handDraftTo('new-card', draft());
    expect(loadJobDraft()).toBeUndefined();
    expect(loadJobDraft('new-card')).toMatchObject({ text: 'do 1 and 2', sent: true });
    // not listed yet, then listed and starting
    expect(undelivered([])).toBeUndefined();
    expect(undelivered([{ id: 'new-card', status: 'starting' }])).toBeUndefined();
  });

  it('are NOT offered again while main is still setting the model: the job would run twice', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const live = [{ id: 'c', status: 'idle', liveId: 'l' }];
    handDraftTo('c', draft());
    vi.setSystemTime(Date.now() + 60_000);
    expect(undelivered(live)).toBeUndefined();
    expect(loadJobDraft('c')).toBeDefined();
    // main never said a word about it
    vi.setSystemTime(Date.now() + 61_000);
    expect(undelivered(live)).toEqual({ cardId: 'c', draft: owed() });
  });

  it.each([
    ['was closed since', [{ id: 'other' }]],
    ['is still there', [{ id: 'c', status: 'idle', liveId: 'l' }]],
  ])('of a job its session would not take come back to + PM when that session %s', (_why, cards) => {
    handDraftTo('c', draft({ atOnce: '2' }));
    jobHandedBack('c', 'do 1 and 2');
    // its own form is open with them: one place at a time
    expect(undelivered(cards, ['c'])).toBeUndefined();
    expect(undelivered(cards)).toEqual({ cardId: 'c', draft: owed({ atOnce: '2' }) });
  });

  it('go when main has the job on record, though the news of it was missed', () => {
    const job = { id: 'j' } as unknown as Job;
    for (const id of ['ran', 'over', 'empty', 'own']) saveJobDraft({ ...draft(), ...(id === 'own' ? {} : { sent: true }) }, id);
    settleJobDrafts([
      { cardId: 'ran', job, past: [] },
      { cardId: 'over', past: [job] },
      { cardId: 'empty', past: [] },
      { cardId: 'own', job, past: [] },
    ]);
    expect(['ran', 'over', 'empty', 'own'].map((id) => !!loadJobDraft(id))).toEqual([false, false, true, true]);
  });

  it('come back to + PM when the card never started', () => {
    handDraftTo('c', draft());
    const cards = [{ id: 'c', status: 'not-started' }];
    // with the project they were for, and still owed until they are started again
    expect(undelivered(cards)).toEqual({ cardId: 'c', draft: owed() });
    expect(undelivered(cards)?.draft.folder).toBe('/r');
    expect(loadJobDraft()).toBeUndefined();
  });

  it('are kept without the folder, and one an older version saved with them is not read', () => {
    const d = withOverride(draft({ atOnce: '2', templateId: 'simple' }), 'mergePolicy', 'open-pr');
    saveJobDraft(d);
    expect(JSON.stringify(uiAll())).not.toContain('/r');
    expect(loadJobDraft()).toEqual({ ...kept({ atOnce: '2', templateId: 'simple' }), overrides: { mergePolicy: 'open-pr' } });
    uiSetSoon('pmJobDraft.new', { text: 'old', folder: '/app', overrides: {} });
    expect(loadJobDraft()).toEqual({ text: 'old', overrides: {} });
  });

  it('come back when the card never appeared, or was closed', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    handDraftTo('c', draft());
    vi.setSystemTime(Date.now() + 121_000);
    expect(undelivered([{ id: 'other' }])?.draft.text).toBe('do 1 and 2');
  });

  it('come back after the app quit first: no card given a job in this run is still starting', () => {
    saveJobDraft({ ...draft(), sent: true }, 'c');
    expect(undelivered([{ id: 'c', status: 'suspended' }])?.draft.text).toBe('do 1 and 2');
  });

  it('that are not for the project asked about are passed over, and stay', () => {
    saveJobDraft({ ...draft({ folder: '/web' }), sent: true }, 'w');
    saveJobDraft({ ...draft({ folder: '/app', text: 'the app one' }), sent: true }, 'a');
    expect(undelivered([], [], (d) => d.folder === '/app')?.cardId).toBe('a');
    expect(undelivered([], [], (d) => d.folder === '/x')).toBeUndefined();
    expect(loadJobDraft('w')?.folder).toBe('/web');
  });

  it('typed into a session\'s own form are never offered to a new one, and go with the session', () => {
    saveJobDraft(draft(), 'open');
    saveJobDraft(draft(), 'closed');
    expect(undelivered([])).toBeUndefined();
    expect(loadJobDraft('closed')).toBeDefined();
    expect(undelivered([{ id: 'open' }])).toBeUndefined();
    expect(loadJobDraft('open')).toBeDefined();
    expect(loadJobDraft('closed')).toBeUndefined();
  });
});
