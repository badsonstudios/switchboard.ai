import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import path from 'path';
import {
  AT_ONCE_MAX,
  BUILT_IN_STAGE_TEMPLATES,
  PAST_JOBS_READ_MAX,
  PM_SETTINGS_DEFAULTS,
  PM_SETTINGS_KEYS,
  changePmSettings,
  effectivePolicy,
  jobOf,
  jobOverridesOf,
  jobRunning,
  pmDefaults,
  pmRecordsOf,
  pmSettingsOf,
  resetPmSettings,
  roundOf,
  stageNamed,
  stageOnStart,
  stageSnippet,
  stageTemplatesOf,
  stageTrail,
  stagesToReport,
  templateProblem,
  unusableOverrides,
  webAddressOf,
  wentBack,
  workerOf,
  type Job,
  type PmSettings,
} from './pm';

const AT = '2026-12-22T10:00:00.000Z';

describe('rounds', () => {
  const been = (...stages: string[]) => ({ stage: stages.at(-1)!, history: stages.map((stage) => ({ stage, at: AT })) });
  const rounds = (...stages: string[]): string => stageTrail(been(...stages)).map((s) => `${s.stage} ${s.round}`).join(', ');

  it('a round is the Nth time at that stage, and a stage reached for the first time is at its first', () => {
    expect(rounds('Ingest', 'Plan', 'Implement', 'QA', 'Implement', 'QA', 'Code review')).toBe(
      'Ingest 1, Plan 1, Implement 1, QA 1, Implement 2, QA 2, Code review 1'
    );
    expect(roundOf(been('Ingest', 'Plan', 'Implement', 'QA', 'Implement'))).toBe(2);
  });

  it('a jump back over several stages raises only those it comes to again', () => {
    expect(rounds('Plan', 'Implement', 'QA', 'PR', 'Plan', 'QA', 'PR')).toBe('Plan 1, Implement 1, QA 1, PR 1, Plan 2, QA 2, PR 2');
  });

  it('going back to a stage that was skipped is the first time there', () => {
    expect(roundOf(been('Working', 'PR', 'QA'))).toBe(1);
    expect(wentBack(been('Working', 'PR', 'QA'))).toBe(false);
  });

  it('it went back, wherever it is now', () => {
    expect(wentBack(been('Working', 'QA', 'Working', 'QA', 'PR'))).toBe(true);
    expect(wentBack(been('Working', 'QA', 'PR'))).toBe(false);
  });

  it('a record with no history, or one that does not name its stage, is at its first round', () => {
    expect(roundOf({ stage: 'QA', history: [] })).toBe(1);
    expect(roundOf({ stage: 'QA', history: [{ stage: 'Working', at: AT }] })).toBe(1);
    expect(stageTrail({ history: [] })).toEqual([]);
  });
});

describe('the line for a skill', () => {
  const code = BUILT_IN_STAGE_TEMPLATES[0].stages;

  it('names the stages somebody working on the item has to report', () => {
    expect(stagesToReport(code)).toEqual(['Working', 'QA', 'PR']);
    expect(stagesToReport(['Ingest', 'Plan', 'Done'])).toEqual(['Ingest', 'Plan']);
    // nothing between the two: never the last one all the same
    expect(stagesToReport(['Queued', 'Done'])).toEqual(['Queued']);
  });

  it('is one line, for every stage or for one, with the name a session sees', () => {
    for (const line of [stageSnippet(code), stageSnippet(code, 'QA')]) {
      expect(line).toContain('`mcp__switchboard__set_item_stage`');
      expect(line).toContain('If there is no such tool, skip this.');
      expect(line).not.toContain('\n');
    }
    expect(stageSnippet(code)).toContain('"Working", "QA", "PR"');
    expect(stageSnippet(code, 'QA')).toContain('set to "QA"');
  });

  it('the manual quotes it as it is', () => {
    const page = readFileSync(path.join(__dirname, '../../docs/manual/33-project-rules.md'), 'utf8');
    expect(page).toContain(stageSnippet(code));
    expect(page).toContain(stageSnippet(code, 'QA'));
  });
});

function job(over: Partial<Job> = {}): Job {
  return {
    id: 'job-1',
    text: 'Do the next two tickets',
    folder: '/repo',
    template: { id: 'code', name: 'Code', stages: ['Queued', 'Working', 'QA', 'PR', 'Done'] },
    atOnce: 5,
    overrides: {},
    state: 'running',
    startedAt: AT,
    items: [
      {
        id: '12',
        title: 'Fix it',
        link: 'https://example.com/12',
        stage: 'QA',
        history: [
          { stage: 'Queued', at: AT },
          { stage: 'Working', at: AT },
          { stage: 'QA', at: AT },
        ],
        sessions: [
          { cardId: 'c-1', name: 'T-12', at: AT, purpose: 'work' },
          { cardId: 'c-2', name: 'Review', at: AT, purpose: 'review' },
        ],
        pr: 'https://example.com/pull/3',
        needsYou: { reason: 'pick a colour', at: AT },
      },
    ],
    ...over,
  };
}

describe('the settings as the owner decided them', () => {
  it('defaults', () => {
    expect(PM_SETTINGS_DEFAULTS).toEqual({
      stageTemplates: BUILT_IN_STAGE_TEMPLATES,
      defaultTemplate: 'code',
      atOnce: 5,
      pm: { model: 'opus', effort: 'high' },
      worker: { model: 'opus', effort: 'high' },
      light: { model: 'sonnet', effort: 'medium' },
      mergePolicy: 'merge-on-green',
      qa: { mode: 'reviewer', maxRounds: 3 },
      workerMode: 'same',
      slowDown: { on: true, percent: 90 },
      sleepFinished: true,
      boardLayout: 'list',
      whenDone: 'close-remove',
      whenFailed: 'keep',
    });
  });

  it('three stage templates ship', () => {
    expect(BUILT_IN_STAGE_TEMPLATES.map((t) => [t.name, t.stages.join(' > ')])).toEqual([
      ['Code', 'Queued > Working > QA > PR > Done'],
      ['General', 'Queued > Working > Review > Done'],
      ['Simple', 'Queued > Working > Done'],
    ]);
  });
});

/** A usable value for every setting, none of them the default. */
const OTHER: PmSettings = {
  stageTemplates: [{ id: 'mine', name: 'Mine', stages: ['Ingest', 'Shipped'] }],
  defaultTemplate: 'mine',
  atOnce: 2,
  pm: { model: 'sonnet', effort: 'low' },
  worker: { model: 'haiku', effort: '' },
  light: { model: 'haiku', effort: 'low' },
  mergePolicy: 'leave-branch',
  qa: { mode: 'self', maxRounds: 1 },
  workerMode: 'ask',
  slowDown: { on: false, percent: 70 },
  sleepFinished: false,
  boardLayout: 'columns',
  whenDone: 'keep',
  whenFailed: 'close-keep',
};

describe('reading and changing the settings', () => {
  it('every setting is changed, read back and reset by its own key, and touches no other', () => {
    for (const key of PM_SETTINGS_KEYS) {
      // the default has to be one of the list, so here it is another built-in one
      const value = key === 'defaultTemplate' ? 'simple' : OTHER[key];
      const { settings, refused } = changePmSettings(pmDefaults(), { [key]: value });
      expect(refused, key).toEqual([]);
      expect(settings, key).toEqual({ ...pmDefaults(), [key]: value, ...(key === 'stageTemplates' ? { defaultTemplate: 'mine' } : {}) });
      expect(pmSettingsOf(JSON.parse(JSON.stringify(settings))), key).toEqual(settings);
      if (key !== 'stageTemplates') expect(resetPmSettings(settings, [key]), key).toEqual(pmDefaults());
    }
  });

  it('a value that is not usable is named, and the setting keeps what it had', () => {
    const held = changePmSettings(pmDefaults(), OTHER).settings;
    const bad = {
      stageTemplates: [OTHER.stageTemplates[0], { id: 'x', name: 'Broken', stages: ['One'] }],
      defaultTemplate: 7,
      atOnce: 'many',
      pm: 'opus',
      worker: null,
      light: [],
      mergePolicy: 'yolo',
      qa: 3,
      workerMode: 'root',
      slowDown: true,
      sleepFinished: 'yes',
      boardLayout: 'pie',
      whenDone: 'explode',
      whenFailed: '',
      nonsense: 1,
    };
    const { settings, refused } = changePmSettings(held, bad);
    expect(refused).toEqual(PM_SETTINGS_KEYS);
    expect(settings).toEqual(held);
  });

  it('half a value is as bad as none: the unusable part is refused, a part left out keeps what it had', () => {
    for (const [key, v] of [
      ['qa', { mode: 'bogus' }],
      ['qa', { mode: 'self', maxRounds: 'x' }],
      ['slowDown', { on: 'yes' }],
      ['worker', { model: 4 }],
    ] as const) {
      expect(changePmSettings(pmDefaults(), { [key]: v })).toEqual({ settings: pmDefaults(), refused: [key] });
    }
    expect(changePmSettings(pmDefaults(), { qa: { maxRounds: 2 } }).settings.qa).toEqual({ mode: 'reviewer', maxRounds: 2 });
  });

  // issue 2248
  it('the default template is always one of the list, and stays the same one when the list is put in another order', () => {
    const list = pmDefaults().stageTemplates;
    // from before there was one to name: the first, which is what the job form started on
    expect(pmSettingsOf({ stageTemplates: [list[2], list[0]] }).defaultTemplate).toBe('simple');
    expect(pmSettingsOf({ stageTemplates: list, defaultTemplate: 'gone' }).defaultTemplate).toBe('code');
    const moved = changePmSettings(pmDefaults(), { stageTemplates: [list[1], list[0], list[2]] }).settings;
    expect(moved.defaultTemplate).toBe('code');
    expect(changePmSettings(moved, { defaultTemplate: 'gone' })).toEqual({ settings: moved, refused: ['defaultTemplate'] });
    // deleted: the first one takes its place
    const without = changePmSettings(moved, { stageTemplates: [list[1], list[2]] }).settings;
    expect(without.defaultTemplate).toBe('general');
    expect(resetPmSettings(without, ['defaultTemplate']).defaultTemplate).toBe('general');
    expect(resetPmSettings(without).defaultTemplate).toBe('code');
  });

  it('numbers are held in range rather than refused', () => {
    expect(changePmSettings(pmDefaults(), { atOnce: 500 }).settings.atOnce).toBe(AT_ONCE_MAX);
    expect(changePmSettings(pmDefaults(), { atOnce: 0 }).settings.atOnce).toBe(1);
    expect(changePmSettings(pmDefaults(), { slowDown: { percent: 3 } }).settings.slowDown).toEqual({ on: true, percent: 50 });
  });

  it('off disk: what cannot be read is its default, whatever the file holds', () => {
    for (const raw of [undefined, null, 7, 'x', [], { atOnce: {}, qa: { mode: 'no', maxRounds: 'x' } }]) {
      expect(pmSettingsOf(raw)).toEqual(pmDefaults());
    }
  });

  it('the defaults cannot be changed through what is handed out', () => {
    const a = pmDefaults();
    a.stageTemplates[0].stages.push('Oops');
    a.qa.maxRounds = 9;
    expect(pmDefaults().qa.maxRounds).toBe(3);
    expect(pmDefaults().stageTemplates[0].stages).toHaveLength(5);
  });

  it('resetting the templates brings the shipped ones back and keeps the user’s own', () => {
    const held = {
      ...pmDefaults(),
      stageTemplates: [
        { id: 'code', name: 'My code', stages: ['A', 'B'] },
        { id: 'mine', name: 'Simple', stages: ['Ingest', 'Shipped'] },
      ],
    };
    const { stageTemplates } = resetPmSettings(held, ['stageTemplates']);
    expect(stageTemplates.slice(0, 3)).toEqual(BUILT_IN_STAGE_TEMPLATES);
    // it had taken a shipped name, so it is told apart rather than lost
    expect(stageTemplates[3]).toEqual({ id: 'mine', name: 'Simple (own)', stages: ['Ingest', 'Shipped'] });
  });

  it('a reset of the templates never drops one of the user own', () => {
    const own = (id: string, name: string) => ({ id, name, stages: ['A', 'B'] });
    const two = { ...pmDefaults(), stageTemplates: [own('x', 'Code (own)'), own('y', 'Code')] };
    expect(resetPmSettings(two, ['stageTemplates']).stageTemplates.map((t) => t.name)).toEqual([
      'Code', 'General', 'Simple', 'Code (own)', 'Code (own 2)',
    ]);
    // no room for the three: nothing moves
    const full = { ...pmDefaults(), defaultTemplate: 'o4', stageTemplates: Array.from({ length: 30 }, (_, n) => own(`o${n}`, `Mine ${n}`)) };
    expect(resetPmSettings(full, ['stageTemplates'])).toEqual(full);
  });
});

describe('stage templates', () => {
  const t = (over: object) => ({ id: 'a', name: 'A', stages: ['One', 'Two'], ...over });

  it('says what is wrong with one being edited', () => {
    expect(templateProblem(t({}))).toBeNull();
    expect(templateProblem(t({ name: '  ' }))).toBe('no-name');
    expect(templateProblem(t({ name: 'x'.repeat(61) }))).toBe('name-too-long');
    expect(templateProblem(t({}), [t({ id: 'b', name: 'a' })])).toBe('name-taken');
    expect(templateProblem(t({}), [t({})])).toBeNull(); // itself is not another
    expect(templateProblem(t({ stages: ['One'] }))).toBe('too-few-stages');
    expect(templateProblem(t({ stages: Array.from({ length: 13 }, (_, i) => `s${i}`) }))).toBe('too-many-stages');
    expect(templateProblem(t({ stages: ['One', ' '] }))).toBe('empty-stage');
    expect(templateProblem(t({ stages: ['One', 'x'.repeat(41)] }))).toBe('stage-too-long');
    expect(templateProblem(t({ stages: ['One', 'one'] }))).toBe('repeated-stage');
  });

  it('a list off disk keeps the good ones', () => {
    expect(stageTemplatesOf([t({}), null, t({ name: 'Again' }), { id: 'c', name: 'C', stages: [1, 2] }, t({ id: 'd', name: 'D' })])).toEqual([
      t({}),
      t({ id: 'd', name: 'D' }),
    ]);
  });

  it('a stage is found whatever its case and spacing, and answers its own spelling', () => {
    expect(stageNamed(['Queued', 'In review'], ' in  REVIEW ')).toBe('In review');
    expect(stageNamed(['Queued'], 'Queue')).toBeUndefined();
    expect(stageNamed(['Queued'], 3)).toBeUndefined();
  });

  it('a started item leaves a waiting stage by itself, and no other first stage', () => {
    expect(stageOnStart(['Queued', 'Working', 'Done'], 'Queued')).toBe('Working');
    expect(stageOnStart(['Queued', 'Working', 'Done'], 'Working')).toBe('Working');
    expect(stageOnStart(['Ingest', 'Plan', 'Done'], 'Ingest')).toBe('Ingest');
    // never into the last stage: that would read as an ending
    expect(stageOnStart(['Queued', 'Done'], 'Queued')).toBe('Queued');
  });
});

describe('a job off disk', () => {
  it('comes back exactly as it was saved, a paused one and past ones included', () => {
    const past = job({ id: 'job-0', state: 'finished', finishedAt: AT, report: 'written', weekOk: AT });
    past.items[0].ending = { kind: 'failed', reason: 'three rounds', at: AT };
    past.items[0].after = {
      step: 'close',
      rule: 'close-remove',
      left: [
        { cardId: 'w', name: 'w', what: 'session', why: 'pinned' },
        { cardId: 'v', name: 'v', what: 'worktree', why: 'dirty', folder: '/wt/v' },
      ],
    };
    const now = job({
      state: 'paused',
      paused: { why: 'week', at: AT, percent: 91, resetsAt: AT },
      project: { id: 'p', name: 'Repo' },
      overrides: { mergePolicy: 'open-pr', qa: { mode: 'self', maxRounds: 2 } },
      noCi: true,
    });
    now.items[0].sessions = [{ cardId: 'w', name: 'w', at: AT, purpose: 'work', youAt: AT, folder: '/wt/w', built: true, wrapUp: true, asking: true, failed: 'died' }];
    const saved = [{ cardId: 'pm', job: now, past: [past] }];
    expect(pmRecordsOf(JSON.parse(JSON.stringify(saved)), () => true)).toEqual(saved);
  });

  it('whose week paused it, and the AI the PM was moved back from, are read back; a record without them is as it was (issue 2345)', () => {
    const paused = job({ state: 'paused', paused: { why: 'week', at: AT, percent: 91, resetsAt: AT, ai: 'codex' } });
    const saved = [
      { cardId: 'pm', job: paused, past: [], back: 'Codex' },
      { cardId: 'alone', past: [], back: 'Codex' },
      // as 0.9.0, 0.9.1 and 0.9.2 write it
      { cardId: 'old', past: [], standing: true },
    ];
    expect(pmRecordsOf(JSON.parse(JSON.stringify(saved)), () => true)).toEqual(saved);
    const broken = [{ cardId: 'pm', job: { ...paused, paused: { ...paused.paused, ai: 7 } }, past: [], back: { x: 1 } }];
    const [got] = pmRecordsOf(broken, () => true);
    expect(got).not.toHaveProperty('back');
    expect(got.job?.paused).toMatchObject({ why: 'week', percent: 91 });
    expect(got.job?.paused).not.toHaveProperty('ai');
  });

  // dropped, the job would go on by the merge policy in Settings, which nobody chose for it
  it('a start command that cannot be read is still one, so nothing is merged for it', () => {
    const back = (start: unknown): Job | undefined =>
      jobOf({ ...job(), start }) ?? undefined;
    expect(back({ command: '/start-ticket {item}', ownBranch: true })?.start).toEqual({
      command: '/start-ticket {item}',
      ownBranch: true,
    });
    expect(back({ command: 7, ownBranch: 'yes' })?.start).toEqual({ command: '' });
    expect(back(undefined)).not.toHaveProperty('start');
  });

  // dropped, the item's sessions would be closed before the project had finished with them
  it('a finish or wrap-up command that cannot be read is still one', () => {
    const back = jobOf({ ...job(), finish: '/finish {item}', wrapUp: '/wrap-up' });
    expect(back).toMatchObject({ finish: '/finish {item}', wrapUp: '/wrap-up' });
    const odd = jobOf({ ...job(), start: { command: ['/a'] }, finish: 7, wrapUp: null });
    expect(odd).toMatchObject({ finish: '', wrapUp: '' });
    // what is there is kept as text, across saves, for the user to see (issue 2194)
    expect(odd?.unread).toEqual({ start: '["/a"]', finish: '7', wrapUp: 'null' });
    expect(jobOf(JSON.parse(JSON.stringify(odd)))).toEqual(odd);
    expect(jobOf({ ...job(), finish: '' })?.unread).toEqual({ finish: '' });
    expect(jobOf({ ...job(), finish: '/a', unread: { finish: '7' } })).not.toHaveProperty('unread');
    const over = { ...job(), items: [], state: 'finished', finishedAt: AT, reportNote: 'It was closed.' };
    expect(jobOf({ ...over, report: 'owed' })?.reportNote).toBe('It was closed.');
    expect(jobOf(over)).not.toHaveProperty('reportNote');
    expect(jobOf(job())).not.toHaveProperty('finish');
    expect(jobOf(job())).not.toHaveProperty('wrapUp');
  });

  it('a pause nobody can read is the user’s own, and an unreadable closing is nothing to close', () => {
    expect(jobOf({ ...job(), state: 'paused', paused: { why: 'moon' } })?.paused).toEqual({ why: 'user', at: job().startedAt });
    expect(jobOf({ ...job(), paused: { why: 'week', at: AT } })?.paused).toBeUndefined();
    const raw = job();
    raw.items[0].ending = { kind: 'done', at: AT };
    const read = (after: unknown) => jobOf({ ...raw, items: [{ ...raw.items[0], after }] })?.items[0].after;
    expect(read({ step: 'close', rule: 'remove everything', left: [] })).toBeUndefined();
    expect(read({ step: 'boom', rule: 'close-remove', left: [] })).toBeUndefined();
    expect(read({ step: 'over', rule: 'keep', left: [null, { cardId: 'w', what: 'session', why: 'dirty' }] })).toEqual({ step: 'over', rule: 'keep', left: [] });
    // and an item that has not ended has nothing after its ending
    expect(jobOf({ ...job(), items: [{ ...job().items[0], after: { step: 'close', rule: 'close-remove', left: [] } }] })?.items[0].after).toBeUndefined();
  });

  it('is dropped when it is not one, and never throws', () => {
    for (const raw of [null, 3, [], {}, job({ id: '../x' }), job({ startedAt: 'soon' }), { ...job(), template: null }, { ...job(), text: 1 }]) {
      expect(jobOf(raw)).toBeUndefined();
    }
    for (const raw of [null, 'x', {}, [null, 4, {}, { cardId: 7 }]]) expect(pmRecordsOf(raw, () => true)).toEqual([]);
  });

  it('keeps the job and drops the parts of it that are ragged', () => {
    const raw = JSON.parse(JSON.stringify(job())) as Record<string, unknown> & { items: Record<string, unknown>[] };
    raw.atOnce = 'lots';
    raw.overrides = { mergePolicy: 'yolo', workerMode: 'plan' };
    raw.items[0].link = 'javascript:alert(1)';
    raw.items[0].pr = 'file:///etc/passwd';
    raw.items[0].history = [{ stage: 'Nowhere', at: AT }, { stage: 'qa', at: AT }, { stage: 'QA', at: 'never' }, null];
    raw.items[0].sessions = [{ cardId: '' }, { cardId: 'c-9', at: AT, purpose: 'nap' }];
    raw.items[0].needsYou = { reason: '', at: AT };
    raw.items.push({ id: '12', title: 'the same id again' }, { id: '', title: 'x' }, { id: '13', title: 'Stands', stage: 'Gone' });
    const got = jobOf(raw)!;
    expect(got.atOnce).toBe(5);
    expect(got.overrides).toEqual({ workerMode: 'plan' });
    expect(got.items).toEqual([
      {
        id: '12',
        title: 'Fix it',
        stage: 'QA',
        history: [{ stage: 'QA', at: AT }],
        sessions: [{ cardId: 'c-9', name: '', at: AT, purpose: 'work' }],
      },
      { id: '13', title: 'Stands', stage: 'Queued', history: [], sessions: [] },
    ]);
  });

  it('the state follows the items: all ended is finished, one open is not', () => {
    const done = job();
    done.items[0].ending = { kind: 'done', at: AT };
    expect(jobOf(done)).toMatchObject({ state: 'finished', finishedAt: AT });
    expect(jobOf(job({ state: 'finished' }))?.state).toBe('running');
    // finished, and no item of it can be read: open again it could never end
    expect(jobOf(job({ state: 'finished', items: [] }))?.state).toBe('finished');
    expect(jobOf(job({ items: [] }))?.state).toBe('running');
  });

  it('records of cards that are gone are dropped, and past jobs are bounded', () => {
    const many = Array.from({ length: PAST_JOBS_READ_MAX + 5 }, (_, i) => job({ id: `job-${i}` }));
    const got = pmRecordsOf(
      [
        { cardId: 'gone', job: job(), past: [] },
        { cardId: 'pm', past: many },
      ],
      (id) => id === 'pm'
    );
    expect(got).toHaveLength(1);
    expect(got[0].past.map((j) => j.id)).toEqual(many.slice(5).map((j) => j.id));
  });

  it('which worker session has the item, and whether a job is under way', () => {
    expect(workerOf(job().items[0])?.cardId).toBe('c-1');
    expect(jobRunning(undefined)).toBe(false);
    expect(jobRunning({ cardId: 'pm', past: [job()] })).toBe(false);
    expect(jobRunning({ cardId: 'pm', job: job({ state: 'paused' }), past: [] })).toBe(true);
    expect(jobRunning({ cardId: 'pm', job: job({ state: 'finished' }), past: [] })).toBe(false);
  });
});

describe('the policy of one job', () => {
  it('a job overrides what it chose, and follows Settings for the rest', () => {
    const p = effectivePolicy({ ...pmDefaults(), workerMode: 'plan' }, { overrides: { whenDone: 'keep' } });
    expect(p).toMatchObject({ whenDone: 'keep', whenFailed: 'keep', workerMode: 'plan', mergePolicy: 'merge-on-green', mergeFellBack: false });
  });

  it('"merge on green CI" waits for the user where there is no CI, and only that policy does', () => {
    expect(effectivePolicy(pmDefaults(), { overrides: {}, noCi: true })).toMatchObject({ mergePolicy: 'open-pr', mergeFellBack: true });
    expect(effectivePolicy(pmDefaults(), { overrides: { mergePolicy: 'leave-branch' }, noCi: true })).toMatchObject({
      mergePolicy: 'leave-branch',
      mergeFellBack: false,
    });
  });

  // Issue 2145: its command makes the pull request and merges it
  it('with a start command that command decides, whatever Settings or the job say and whether or not there is CI', () => {
    const start = { command: '/start-ticket {item}' };
    expect(effectivePolicy(pmDefaults(), { overrides: { mergePolicy: 'open-pr' }, noCi: true, start })).toMatchObject({
      mergePolicy: 'start-command',
      mergeFellBack: false,
      qaByStartCommand: true,
    });
    const chose = { overrides: { qa: { mode: 'self' as const, maxRounds: 1 } }, start };
    expect(effectivePolicy(pmDefaults(), chose)).toMatchObject({ qaByStartCommand: false, qa: { mode: 'self' } });
    expect(effectivePolicy(pmDefaults(), { overrides: {} }).qaByStartCommand).toBe(false);
  });

  it('what becomes of an item goes by the setting, also with a start command that makes its own worktrees (issue 2194)', () => {
    const own = { command: '/start-ticket {item}', ownBranch: true as const };
    const p = (overrides: object, start: object = own) => effectivePolicy(pmDefaults(), { overrides, start } as never);
    // which worktree may go is a question of who made it, and that is asked where it is removed (`ItemCloser`)
    expect(p({ whenFailed: 'close-remove' })).toMatchObject({ whenDone: 'close-remove', whenFailed: 'close-remove' });
    expect(p({ whenDone: 'keep' })).toMatchObject({ whenDone: 'keep', whenFailed: 'keep' });
  });

  it('overrides from the window: only the keys a job may choose', () => {
    expect(jobOverridesOf({ atOnce: 3, boardLayout: 'columns', worker: { model: 'haiku' } })).toEqual({
      worker: { model: 'haiku', effort: 'high' },
    });
    expect(jobOverridesOf('x')).toEqual({});
    expect(unusableOverrides(undefined)).toEqual([]);
    expect(unusableOverrides({ mergePolicy: 'open-pr', worker: { model: 'haiku' }, other: 1 })).toEqual([]);
    expect(unusableOverrides({ mergePolicy: 'x', qa: { mode: 'self', maxRounds: 'y' } })).toEqual(['mergePolicy', 'qa']);
    expect(unusableOverrides('x')).toEqual(['overrides']);
  });
});

it('a link is an http or https address and nothing else', () => {
  expect(webAddressOf(' https://example.com/a?b=1 ')).toBe('https://example.com/a?b=1');
  for (const v of ['', 'example.com', 'javascript:alert(1)', 'file:///x', 'https://a b', 7, `https://x/${'a'.repeat(600)}`]) {
    expect(webAddressOf(v)).toBeUndefined();
  }
});

it('the tool constants import nothing: the bus child runs them under plain Node', () => {
  expect(readFileSync(path.join(__dirname, 'pm-tools.ts'), 'utf8')).not.toMatch(/^\s*import\b/m);
});
